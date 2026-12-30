import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm, symlink, stat, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { admitDispatch, defaultBudgetPolicy, governanceAt, phaseCapacity, validateBudgetPolicy } from '../core/budget-gate.mjs';
import { applyGovernanceChange, planGovernanceChange, resolveGovernance, saveGovernanceConfig } from '../core/services/governance.mjs';
import { abandon, admit, begin, lifecycleEvents, readMission, status } from '../orchestration/native/mission.mjs';
import { telemetryReport } from '../core/services/telemetry.mjs';
import { budgetPreflight } from '../core/services/budget.mjs';
import { createHandlers } from '../cli/handlers.mjs';
import { loadRegistry } from '../cli/registry.mjs';
import { runCli } from '../cli/run.mjs';

const T = Date.parse('2026-12-28T12:00:00Z');
const iso = ms => new Date(ms).toISOString();
const snap = (used=10, at=T) => ({provider:'codex',source:'native',capturedAt:iso(at),windows:{fiveHour:{usedPercent:used,resetsAt:iso(T+18000000)},weekly:{usedPercent:20,resetsAt:iso(T+604800000)}}});
const policy = () => defaultBudgetPolicy();
const check = (p, used=30, opts={}) => admitDispatch({policy:p,phase:'execution',baseline:snap(),current:snap(used),now:T,...opts});
async function fixture(p=policy()) {
  const root=await mkdtemp(path.join(tmpdir(),'aee-g45-test-'));
  const dir=path.join(root,'mission');
  await begin(dir,{policy:p,snapshotCommand:[process.execPath,'-e','process.exit(1)'],baseline:snap()},{now:T});
  return {root,dir,cleanup:()=>rm(root,{recursive:true,force:true})};
}
test('new defaults are advisory estimates; explicit legacy policies remain strict',()=>{
  const p=policy();
  assert.equal(check(p).admit,true); assert.equal(check(p).warnings.length,1);
  assert.equal(check(p).deadline,null);
  const legacy={...p,deadline:iso(T+3600000)}; delete legacy.schemaVersion;delete legacy.budgetMode;
  assert.equal(check(legacy).admit,false);assert.equal(check(legacy).warnings,undefined);
  assert.throws(()=>validateBudgetPolicy({...legacy,budgetMode:'advisory'}),/versioned/);
});
test('advisory never waives freshness, source, reset, regression, correction or provider reserves',()=>{
  const p=policy();
  for(const current of [{...snap(),source:'manual'},snap(9),snap(10,T-120001),{...snap(),windows:{...snap().windows,fiveHour:{usedPercent:10,resetsAt:iso(T+18001000)}}},snap(92)]) assert.equal(check(p,10,{current}).admit,false);
  assert.equal(check(p,10,{phase:'correction',correctionsUsed:1}).admit,false);
  assert.equal(check({...p,userReserve:{fiveHour:50}},41).admit,false);
});
test('adaptive requires an explicit hard envelope and preserves equality refusal',()=>{
  const p=policy(); p.budgetMode='adaptive';
  assert.throws(()=>validateBudgetPolicy(p),/hard ceilings/);
  for(const w of Object.values(p.windows))w.hardCeiling=w.ceiling+10;
  assert.equal(check(p,30).admit,true);
  assert.equal(check(p,36).admit,false); // 26 consumed = 35-9 reserved
  assert.match(check(p,36).reasons.join(),/hard budget exhausted/);
  p.budgetMode='advisory';assert.equal(check(p,36).admit,false);
});
test('hard time is independent of budget mode and optional per mission and phase',()=>{
  const p=policy(); p.phaseDeadlines={execution:iso(T)};
  assert.equal(check(p).admit,false);
  assert.equal(check(p,10,{phase:'validation'}).admit,true);
  p.phaseDeadlines={};p.deadline=iso(T+60000);p.timeReserveMs.closure=60000;
  assert.equal(check(p).admit,false);assert.equal(check(p,10,{phase:'closure'}).admit,true);
  p.deadline=null;assert.equal(check(p).admit,true);
});
test('owner maintenance extends expired deadlines without rewriting base or refusal evidence',async()=>{
  const p=policy();p.budgetMode='strict';p.deadline=iso(T);
  const f=await fixture(p);
  try{
    assert.equal((await admit(f.dir,'execution',{now:T,snapshot:snap()})).admit,false);
    const history=await readFile(path.join(f.dir,'decisions.jsonl'),'utf8');
    const plan=planGovernanceChange({policy:p,changes:{deadline:iso(T+3600000)},reason:'Owner authorizes bounded maintenance',now:T});
    await assert.rejects(applyGovernanceChange({dir:f.dir,plan,now:T}),/owner authorization/);
    const changed=await applyGovernanceChange({dir:f.dir,plan,ownerAuthorized:true,now:T});
    assert.equal(changed.admission,false);
    const m=await readMission(f.dir);assert.equal(m.policy.deadline,iso(T));assert.equal(m.baseline.capturedAt,iso(T));
    assert.equal(await readFile(path.join(f.dir,'decisions.jsonl'),'utf8'),history);
    assert.equal(governanceAt(m.policy,T-1).deadline,iso(T));
    assert.equal((await admit(f.dir,'execution',{now:T,snapshot:snap()})).admit,true);
    assert.equal((await status(f.dir,{now:T})).remainingMs,3600000);
    assert.equal((await lifecycleEvents(f.dir,m)).at(-1).kind,'governance');
    await assert.rejects(applyGovernanceChange({dir:f.dir,plan,ownerAuthorized:true,now:T}),/stale/);
  }finally{await f.cleanup();}
});
test('owner adoption of legacy contracts is prospective; hard gates remain required',async()=>{
  const legacy=policy();delete legacy.schemaVersion;delete legacy.budgetMode;legacy.deadline=iso(T+3600000);
  const f=await fixture(legacy);
  try{
    const plan=planGovernanceChange({policy:legacy,changes:{budgetMode:'advisory',deadline:null},reason:'Explicit prospective adoption',now:T+1});
    await applyGovernanceChange({dir:f.dir,plan,ownerAuthorized:true,now:T+1});
    const m=await readMission(f.dir);assert.equal(m.policy.schemaVersion,undefined);assert.equal(m.requireFreeze,true);assert.deepEqual(m.gates,['validator','reviewer']);
    assert.equal(governanceAt(m.policy,T).budgetMode,'strict');assert.equal(governanceAt(m.policy,T+1).budgetMode,'advisory');
    assert.equal((await status(f.dir,{now:T+1})).remainingMs,null);
  }finally{await f.cleanup();}
});
test('adaptive allocation is deterministic and bounded by prior owner authority and reserve floors',async()=>{
  const p=policy();p.budgetMode='adaptive';p.allowAdaptiveAllocation=true;
  for(const w of Object.values(p.windows))w.hardCeiling=w.ceiling+10;
  const f=await fixture(p);
  try{
    const plan=planGovernanceChange({policy:p,changes:{windows:{fiveHour:{ceiling:30}}},reason:'Within preauthorized hard cap',now:T});
    assert.equal(plan.authorization,'preauthorized-adaptive');
    await applyGovernanceChange({dir:f.dir,plan,now:T});
    const m=await readMission(f.dir);
    const owner=planGovernanceChange({policy:m.policy,changes:{windows:{fiveHour:{hardCeiling:40}}},reason:'Larger hard cap requires owner',now:T});
    assert.equal(owner.authorization,'owner');await assert.rejects(applyGovernanceChange({dir:f.dir,plan:owner,now:T}),/owner/);
    assert.throws(()=>planGovernanceChange({policy:m.policy,changes:{windows:{fiveHour:{reserve:{closure:0}}}},reason:'Invalid reserve',now:T}),/floor/);
  }finally{await f.cleanup();}
});
test('tampering, unknown settings and terminal or busy mutation are refused',async()=>{
  const f=await fixture();
  try{
    assert.throws(()=>planGovernanceChange({policy:policy(),changes:{maxSnapshotAgeMs:999999},reason:'No',now:T}),/invalid/);
    const plan=planGovernanceChange({policy:policy(),changes:{deadline:iso(T+1000)},reason:'Owner',now:T});
    await assert.rejects(applyGovernanceChange({dir:f.dir,plan:{...plan,reason:'changed'},ownerAuthorized:true,now:T}),/changed/);
    await writeFile(path.join(f.dir,'transition.lock'),'');
    await assert.rejects(applyGovernanceChange({dir:f.dir,plan,ownerAuthorized:true,now:T}),/busy/);
    await rm(path.join(f.dir,'transition.lock'));
    await abandon(f.dir,{reason:'Synthetic terminal state',authorizedBy:'owner'});
    await assert.rejects(applyGovernanceChange({dir:f.dir,plan,ownerAuthorized:true,now:T}),/terminal/);
  }finally{await f.cleanup();}
});
test('configuration is explicit, persistent and provenance-bound; inherited protections cannot weaken',async()=>{
  const f=await fixture();
  try{
    await mkdir(path.join(f.root,'.aee'));
    const config={budgetMode:'strict',deadline:iso(T+3600000),windows:{fiveHour:{ceiling:30}}};
    assert.throws(()=>saveGovernanceConfig({base:f.root,config,expected:'absent'}),/owner/);
    assert.equal(saveGovernanceConfig({base:f.root,config,expected:'absent',ownerAuthorized:true}).status,'committed');
    const file=path.join(f.root,'governance.json');assert.equal((await stat(file)).mode&0o777,0o600);
    const resolved=resolveGovernance({userFile:file});assert.equal(resolved.policy.budgetMode,'strict');assert.equal(resolved.provenance.length,2);
    const project=path.join(f.root,'project.json');await writeFile(project,JSON.stringify({deadline:null}));
    assert.throws(()=>resolveGovernance({userFile:file,projectFile:project}),/hard deadline/);
    await symlink(file,path.join(f.root,'link.json'));assert.throws(()=>resolveGovernance({userFile:path.join(f.root,'link.json')}),/unsafe/);
    assert.equal(saveGovernanceConfig({base:f.root,config,expected:'absent',ownerAuthorized:true}).status,'refused');
    assert.equal(resolveGovernance().policy.budgetMode,'advisory');
  }finally{await f.cleanup();}
});
test('canonical CLI and agent service use the same exact-plan control; --yes is not owner authorization',async()=>{
  const f=await fixture();
  try{
    const handlers=createHandlers({home:f.root,env:{}}),registry=loadRegistry({handlers});
    const cli=async args=>{let out='';const code=await runCli(['--json',...args],{cwd:f.root,env:{},handlers,registry,io:{stdout:s=>out+=s,stderr:()=>{},stdinIsTTY:false,stderrIsTTY:false}});return{code,data:JSON.parse(out)};};
    const plan=planGovernanceChange({policy:policy(),changes:{deadline:null},reason:'Explicit owner adjustment',now:T});
    const file=path.join(f.root,'plan.json');await writeFile(file,JSON.stringify(plan));
    assert.notEqual((await cli(['governance','apply','--dir',f.dir,'--file',file,'--yes'])).code,0);
    const preview=await cli(['governance','apply','--dir',f.dir,'--file',file,'--dry-run']); assert.equal(preview.code,0,JSON.stringify(preview));
    assert.equal((await readMission(f.dir)).policy.overrides,undefined);
    const applied=await cli(['governance','apply','--dir',f.dir,'--file',file,'--owner-attested']);assert.equal(applied.code,0,JSON.stringify(applied));
    assert.equal((await cli(['governance','policy'])).code,0);
  }finally{await f.cleanup();}
});
test('canonical governance plan JSON round-trips with owner authorization and still requires attestation',async()=>{
  const f=await fixture();
  try{
    const handlers=createHandlers({home:f.root,env:{}}),registry=loadRegistry({handlers});
    const cli=async args=>{let out='';const code=await runCli(['--json',...args],{cwd:f.root,env:{},handlers,registry,io:{stdout:s=>out+=s,stderr:()=>{},stdinIsTTY:false,stderrIsTTY:false}});return{code,data:JSON.parse(out)};};
    const changes=path.join(f.root,'changes.json'),file=path.join(f.root,'serialized-plan.json');
    await writeFile(changes,JSON.stringify({changes:{deadline:null},reason:'Explicit JSON round-trip'}));
    const planned=await cli(['governance','plan','--dir',f.dir,'--file',changes]);
    assert.equal(planned.code,0,JSON.stringify(planned));
    assert.equal(planned.data.data.authorization,'owner');
    await writeFile(file,JSON.stringify(planned.data.data));
    assert.notEqual((await cli(['governance','apply','--dir',f.dir,'--file',file])).code,0);
    const applied=await cli(['governance','apply','--dir',f.dir,'--file',file,'--owner-attested']);
    assert.equal(applied.code,0,JSON.stringify(applied));
  }finally{await f.cleanup();}
});

test('preflight exposes effective policy without implying correction or account guarantees',()=>{
  const p=policy(),decision=check(p);
  const view=budgetPreflight({policy:p,decision,now:T});
  assert.equal(view.phases.execution.governance.budgetMode,'advisory');
  assert.equal(view.phases.execution.deadline,null);assert.equal(view.phases.execution.windows.fiveHour.deadlineCrossesReset,null);
  assert.match(view.warning,/does not guarantee/);assert.equal(view.missionAttribution,'not-inferred');
});


test('omitted policy selects advisory only for new begin; reports preserve decision mode and unknown measurements',async()=>{
  const f=await fixture();
  try{
    const dir=path.join(f.root,'default');
    const m=await begin(dir,{snapshotCommand:[process.execPath,'-e','process.exit(1)'],baseline:snap()},{now:T});
    assert.equal(m.policy.budgetMode,'advisory');
    await admit(dir,'execution',{now:T,snapshot:snap(30)});
    const plan=planGovernanceChange({policy:m.policy,changes:{budgetMode:'strict'},reason:'Owner opts into strict policy',now:T+1});
    await applyGovernanceChange({dir,plan,ownerAuthorized:true,now:T+1});
    const report=await telemetryReport({dir});
    assert.equal(report.data.budget.governance.budgetMode,'advisory');
    assert.equal(report.data.budget.warnings.length,1);
    assert.equal(report.data.lifecycle.ownerAdjustments.count,1);
    assert.equal(report.data.duration.humanSupervision.status,'unavailable');
    assert.equal(report.data.quota.status,'unavailable');
    assert.equal((await status(dir,{now:T+1})).governance.budgetMode,'strict');
  }finally{await f.cleanup();}
});
test('partial deadline adjustments preserve other hard constraints and reject empty or over-cap plans',()=>{
  const p=policy();p.phaseDeadlines={execution:iso(T+1000),closure:iso(T+5000)};
  const plan=planGovernanceChange({policy:p,changes:{phaseDeadlines:{execution:iso(T+2000)}},reason:'Execution only',now:T});
  assert.equal(plan.after.closure.deadline,iso(T+5000));
  assert.throws(()=>planGovernanceChange({policy:p,changes:{windows:{}},reason:'No actual override',now:T}),/empty/);
  p.windows.fiveHour.hardCeiling=30;
  assert.throws(()=>planGovernanceChange({policy:p,changes:{windows:{fiveHour:{ceiling:31}}},reason:'Above hard cap',now:T}),/hard ceiling/);
});


test('specific configuration cannot weaken inherited security, reserve, authority or hard-limit selections',async()=>{
  const f=await fixture();
  try{
    const user=path.join(f.root,'user.json'), project=path.join(f.root,'specific.json');
    const base={budgetMode:'strict',snapshotSources:['native'],timeReserveMs:{closure:60000},userReserve:{fiveHour:5},windows:{fiveHour:{hardCeiling:30}},phaseDeadlines:{validation:iso(T+5000)}};
    await writeFile(user,JSON.stringify(base));
    for(const patch of [{budgetMode:'advisory'},{snapshotSources:['native','manual']},{timeReserveMs:{closure:0}},{userReserve:{fiveHour:0}},{windows:{fiveHour:{hardCeiling:40}}},{windows:{fiveHour:{reserve:{closure:0}}}},{phaseDeadlines:{validation:null}},{allowAdaptiveAllocation:true}]){
      await writeFile(project,JSON.stringify(patch));
      assert.throws(()=>resolveGovernance({userFile:user,projectFile:project}),/cannot/);
    }
    await writeFile(project,JSON.stringify({timeReserveMs:{closure:120000}}));
    assert.equal(resolveGovernance({userFile:user,missionFile:project}).policy.timeReserveMs.closure,120000);
  }finally{await f.cleanup();}
});


test('a strict inherited allocation remains binding when a larger hard ceiling also exists',async()=>{
  const f=await fixture();
  try{
    const user=path.join(f.root,'user.json'),project=path.join(f.root,'project.json');
    await writeFile(user,JSON.stringify({budgetMode:'strict',windows:{fiveHour:{ceiling:25,hardCeiling:30}}}));
    await writeFile(project,JSON.stringify({windows:{fiveHour:{ceiling:29}}}));
    assert.throws(()=>resolveGovernance({userFile:user,projectFile:project}),/hard limit/);
    await writeFile(project,JSON.stringify({windows:{fiveHour:{ceiling:24}}}));
    assert.equal(resolveGovernance({userFile:user,projectFile:project}).policy.windows.fiveHour.ceiling,24);
  }finally{await f.cleanup();}
});
test('failed audit append cannot commit policy; failed policy replacement retains intent without claiming application',async t=>{
  const f=await fixture();let clock;
  try{
    const original=await readFile(path.join(f.dir,'mission.json'),'utf8');
    const plan=planGovernanceChange({policy:policy(),changes:{deadline:iso(T+1000)},reason:'Failure-path owner authorization',now:T});
    if(process.getuid?.()!==0){
      await chmod(path.join(f.dir,'events.jsonl'),0o400);
      await assert.rejects(applyGovernanceChange({dir:f.dir,plan,ownerAuthorized:true,now:T}),/EACCES|EPERM/);
      assert.equal(await readFile(path.join(f.dir,'mission.json'),'utf8'),original);
      await chmod(path.join(f.dir,'events.jsonl'),0o600);
    }else t.diagnostic('readonly-append branch unavailable as root; policy-write failure remains deterministic');
    clock=mock.method(Date,'now',()=>T); // synthetic fixture only; no real acquisition or lifecycle episode
    await writeFile(path.join(f.dir,`mission.json.${process.pid}.${T}.tmp`),'fixture collision');
    await assert.rejects(applyGovernanceChange({dir:f.dir,plan,ownerAuthorized:true,now:T}),/EEXIST/);
    assert.equal(await readFile(path.join(f.dir,'mission.json'),'utf8'),original);
    const report=await telemetryReport({dir:f.dir});
    assert.equal(report.data.lifecycle.governanceAuthorizations.count,1);
    assert.equal(report.data.lifecycle.ownerAdjustments.count,0);
    assert.equal((await lifecycleEvents(f.dir)).at(-1).data.status,'authorized-intent');
  }finally{clock?.mock.restore();await f.cleanup();}
});
