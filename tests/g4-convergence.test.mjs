import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { defaultBudgetPolicy, admitDispatch } from '../core/budget-gate.mjs';
import { planGovernanceChange, applyGovernanceChange } from '../core/services/governance.mjs';
import { begin, admit, adoptContinuity, renew, readMission, freeze, recordGate, close, recover } from '../orchestration/native/mission.mjs';
import { digest, planRenewal, renewalEvent, resolveAccounting, evaluateAccountingAdmission, renewalConflicts } from '../orchestration/native/renewal.mjs';
import { telemetryReport } from '../core/services/telemetry.mjs';

const T=Date.now(),R=T+5*3600000,iso=n=>new Date(n).toISOString();
// Stable window identities for every observation; only explicit test deltas vary them.
const sample=(used=10,delta=0,captured=Date.now())=>({provider:'codex',source:'native',capturedAt:iso(captured),windows:{fiveHour:{usedPercent:used,resetsAt:iso(R+delta)},weekly:{usedPercent:20,resetsAt:iso(T+7*86400000)}}});
async function fixture(t,p=defaultBudgetPolicy()){
  const root=await mkdtemp(path.join(os.tmpdir(),'aee-g4-combined-'));t.after(()=>rm(root,{recursive:true,force:true}));
  return{root,dir:path.join(root,'mission'),budget:{policy:p,baseline:sample(),snapshotCommand:[process.execPath,'-e',`const s=${JSON.stringify(sample(50))}; s.capturedAt=new Date().toISOString(); process.stdout.write(JSON.stringify(s));`]}};
}
test('all governance modes retain fixed-anchor continuity, hard caps and independent hard time',()=>{
  for(const mode of ['strict','adaptive','advisory']){
    const p=defaultBudgetPolicy();p.budgetMode=mode;for(const w of Object.values(p.windows))w.hardCeiling=w.ceiling+15;
    const input={policy:p,phase:'execution',baseline:sample(10,0,T),current:sample(30,-1000,T+1),now:T+1,continuityVersion:2};
    assert.equal(admitDispatch(input).admit,mode!=='strict');
    assert.equal(admitDispatch({...input,current:sample(30,-2000,T+1)}).admit,false);
    assert.equal(admitDispatch({...input,current:sample(70,0,T+1)}).admit,false);
    p.deadline=iso(T);assert.equal(admitDispatch(input).admit,false);
  }
});
test('renewal recognizes bound non-execution governance intents and rejects unbound intent history',async t=>{
  for(const unbound of [false,true]){
    const f=await fixture(t);await begin(f.dir,f.budget);
    const plan=planGovernanceChange({policy:f.budget.policy,changes:{timeTargetsMs:{execution:60000}},reason:'Fixture owner estimate'});
    await applyGovernanceChange({dir:f.dir,plan,ownerAuthorized:true});
    if(unbound){
      const file=path.join(f.dir,'events.jsonl'),row=JSON.parse((await readFile(file,'utf8')).trim());
      row.data.before='f'.repeat(64);const{hash,...body}=row;row.hash=digest(body);await writeFile(file,JSON.stringify(row)+'\n');
    }
    const args={snapshot:sample(2,5*3600000,R+2000),now:R+2001};
    if(unbound)await assert.rejects(renew(f.dir,args),/ambiguous lifecycle/);
    else{const r=await renew(f.dir,args);assert.equal(r.status,'renewed');assert.equal(r.admission,false);}
  }
});
test('owner governance, prospective continuity, reporting and sealed recovery preserve gates and historical refusals',async t=>{
  const p=defaultBudgetPolicy();p.budgetMode='strict';p.deadline=iso(T-1);
  const f=await fixture(t,p),criteriaHash='4'.repeat(64);
  await begin(f.dir,f.budget,{criteriaHash});
  assert.equal((await admit(f.dir,'execution',{snapshot:sample(12,-1000)})).admit,false);
  const prefix=await readFile(path.join(f.dir,'decisions.jsonl'),'utf8');
  await adoptContinuity(f.dir,{version:2,authorizedBy:'owner',reason:'Fixture explicit prospective contract'});
  const plan=planGovernanceChange({policy:p,changes:{budgetMode:'advisory',deadline:null,windows:{fiveHour:{hardCeiling:35},weekly:{hardCeiling:15}}},reason:'Fixture maintenance preserves controls'});
  await applyGovernanceChange({dir:f.dir,plan,ownerAuthorized:true});
  assert.equal((await admit(f.dir,'execution',{snapshot:sample(30,-1000)})).admit,true);
  const report=await telemetryReport({dir:f.dir});assert.equal(report.data.budget.governance.budgetMode,'advisory');assert.equal(report.data.lifecycle.ownerAdjustments.count,1);
  const candidateRoot=path.join(f.root,'candidate');await mkdir(candidateRoot);await writeFile(path.join(candidateRoot,'input.txt'),'candidate\n');
  const run=promisify(execFile),git=async(...args)=>(await run('git',args,{cwd:candidateRoot})).stdout.trim();
  await git('init','-q');await git('add','input.txt');
  await git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-qm','fixture');
  const base=await git('rev-parse','HEAD'),candidate='COMBINED-FIXTURE';
  assert.equal((await freeze(f.dir,{root:candidateRoot,base,candidate,admitValidation:false,check:[process.execPath,'-e','console.log("fixture structural check")']})).ready,true);
  for(const role of ['validator','reviewer'])await recordGate(f.dir,{role,verdict:'pass',candidate});
  assert.equal((await admit(f.dir,'closure',{snapshot:sample(50,-1000)})).admit,false);
  assert.equal((await close(f.dir,{candidate,snapshot:null})).status,'blocked');
  const source=await readFile(path.join(f.dir,'decisions.jsonl'),'utf8');assert.ok(source.startsWith(prefix));
  const into=path.join(f.root,'recovered'),budget={policy:defaultBudgetPolicy(),snapshotCommand:f.budget.snapshotCommand};
  assert.equal((await recover(f.dir,{into,budget,candidate,criteriaHash,reason:'Explicit fixture new accounting episode',authorizedBy:'owner'})).status,'prepared');
  assert.equal(await readFile(path.join(f.dir,'decisions.jsonl'),'utf8'),source);
  assert.equal((await admit(into,'execution',{snapshot:sample(50)})).admit,true);
  assert.equal((await close(into,{candidate,snapshot:sample(51),admitClosure:true})).status,'closed');
  await writeFile(path.join(candidateRoot,'input.txt'),'changed\n');
  await assert.rejects(readMission(into),/candidate.*changed/);
});


test('validated renewal reuses contract-2 continuity without overriding legacy, high-water, expiry or window controls',()=>{
  for(const version of [1,2]){
    const baseline=sample(10,0,T-5*3600000);baseline.windows.fiveHour.resetsAt=iso(T-10000);
    const mission={version:1,startedAt:baseline.capturedAt,task:'RENEWAL-FIXTURE',gates:['validator','reviewer'],policy:defaultBudgetPolicy(),baseline,prerequisites:{budget:'ready',snapshot:'ready'},continuityVersion:version,renewalVersion:1,observationVersion:1};
    const renewed=sample(2,0,T),plan=planRenewal(mission,[],{},renewed,T);
    assert.deepEqual(plan.renewed,['fiveHour']);
    const event=renewalEvent(mission,[],[],renewed,plan.renewed,T),events=[event];
    const state=resolveAccounting(mission,[],events,[]),current=sample(3,-1000,T+100);
    const evaluate=(reading,now=Date.parse(reading.capturedAt))=>evaluateAccountingAdmission(mission,[],state,reading,'execution',now,version);
    assert.equal(evaluate(current).admit,version===2);
    if(version===2){
      assert.deepEqual(renewalConflicts(events,current,mission,[],[],version,T+100),[], 'Closure shares the same versioned guard');
      for(const reading of [sample(3,-2000,T+100),sample(1,-1000,T+100),sample(3,-1000,T-1),sample(3,-1000,R-1000),sample(3,5*3600000,T+100)])assert.equal(evaluate(reading).admit,false);
      const weekly=sample(3,-1000,T+100);weekly.windows.weekly.resetsAt=iso(T+7*86400000-1000);assert.equal(evaluate(weekly).admit,false);
      const second=sample(1,5*3600000,R+1000),nextPlan=planRenewal(mission,[],state.windowBaselines,second,R+1000,[renewed],events,[]);
      const secondEvent=renewalEvent(mission,[],events,second,nextPlan.renewed,R+1000),nextState=resolveAccounting(mission,[],[...events,secondEvent],[]);
      assert.equal(evaluateAccountingAdmission(mission,[],nextState,sample(2,5*3600000-1000,R+1100),'execution',R+1100,version).admit,true,'Older retired renewal anchors do not block a genuine successor');
    }
  }
});
