import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { createPermissionDecider } from '../security/permissions.mjs';
import { paseoPermissionBinding } from '../integrations/harnesses/paseo-permissions.js';
import { nativeAdapter } from '../integrations/harnesses/native-adapters.js';

const scope = { missionId: 'synthetic-mission', executionId: 'synthetic-execution', requestId: 'synthetic-request',
  operation: 'file.read', resource: 'src/example.js' };
const request = (extra = {}) => ({ ...scope, expiresAt: 2000, ...extra });
function fixture() {
  let current = 1000;
  const decider = createPermissionDecider({ now: () => current });
  const issue = (effect = 'allow', overrides = {}) => decider.issueAuthorization({
    effect, scope: { ...scope }, notBefore: 900, expiresAt: 1800, ...overrides });
  const decide = (authorization, extra = {}) => decider.decide({ request: request(), authorization, native: 'permitted', ...extra });
  return { decider, issue, decide, setTime: value => { current = value; } };
}
test('exact explicit authorization permits once and emits only sanitized immutable records', () => {
  const f = fixture(), authorization = f.issue();
  const result = f.decide(authorization);
  assert.deepEqual(result, { sequence: 1, decision: 'allow', reason: 'scoped-authorization' });
  assert(Object.isFrozen(result));
  assert.deepEqual(Object.keys(authorization), []);
  assert.equal(f.decide(authorization).decision, 'deny');
  assert(!JSON.stringify(result).includes(scope.missionId));
  assert(!JSON.stringify(result).includes(scope.resource));
});
test('missing authorization requires the owner and permits a later explicit authorization', () => {
  const f = fixture();
  assert.equal(f.decide(undefined).decision, 'require-owner');
  assert.equal(f.decide(f.issue()).decision, 'allow');
});
test('mission, execution, request, operation and resource scope cannot be reused elsewhere', () => {
  for (const extra of [{missionId:'other'}, {executionId:'other'}, {requestId:'other'},
    {operation:'file.write'}, {resource:'src/other.js'}]) {
    const f = fixture();
    const result = f.decide(f.issue(), { request: request(extra) });
    assert.equal(result.decision, 'deny');
    assert.equal(result.reason, 'authorization-out-of-scope');
  }
});
test('active denial takes precedence regardless of allow order or token omission', () => {
  for (const first of ['allow', 'deny']) {
    const f = fixture();
    f.issue(first);
    const token = f.issue(first === 'allow' ? 'deny' : 'allow');
    assert.equal(f.decide(token).reason, 'explicit-denial');
  }
  const f = fixture(); f.issue('deny');
  assert.equal(f.decide(undefined).reason, 'explicit-denial');
});
test('expired, future, forged, copied and foreign-issuer authorizations cannot grant', () => {
  for (const bounds of [{notBefore:500,expiresAt:1000}, {notBefore:1100,expiresAt:1500}]) {
    const f = fixture(); assert.equal(f.decide(f.issue('allow',bounds)).reason, 'authorization-expired');
  }
  for (const counterfeit of [{}, null, 'synthetic-token', JSON.parse(JSON.stringify(fixture().issue())), fixture().issue()]) {
    const f = fixture(); assert.equal(f.decide(counterfeit).decision, 'deny');
  }
  const f = fixture();
  assert.equal(f.decide(f.issue(), {request:request({expiresAt:1000})}).reason,'request-expired');
});
test('grant consumption precedes execution and duplicate evaluations cannot grant twice', () => {
  const f = fixture(), authorization = f.issue();
  const outcomes = Array.from({length:10}, () => f.decide(authorization));
  assert.equal(outcomes.filter(item => item.decision === 'allow').length,1);
  assert(outcomes.slice(1).every(item => item.decision === 'deny'));
  // Reissuing a token cannot reopen a consumed native request ID.
  assert.equal(f.decide(f.issue()).reason,'request-replayed');
});
test('native denial is terminal, native approval remains with owner, unknown native state denies', () => {
  const f = fixture(), authorization = f.issue();
  assert.equal(f.decide(authorization,{native:'denied'}).reason,'native-restriction');
  assert.equal(f.decide(authorization).decision,'deny');
  const g = fixture(), token = g.issue();
  assert.equal(g.decide(token,{native:'approval-required'}).reason,'native-approval-required');
  for (const native of [undefined,null,'unknown','bypass',true]) assert.equal(g.decide(token,{native}).decision,'deny');
});
test('unknown operations, ambiguous resources, extra scope and accessor data fail closed', () => {
  const invalid = [null, {}, request({operation:'process.exec'}), request({resource:'../escape'}),
    request({resource:'src//example.js'}), request({resource:'/absolute'}), request({resource:'src/./example.js'}),
    request({resource:'src/%2e%2e/example'}), request({resource:'src\\example'}), request({resource:'src/*'}),
    request({permissions:'unrestricted'}), {...request(), expiresAt:Infinity}];
  for (const candidate of invalid) {
    const f = fixture(); assert.equal(f.decide(f.issue(), {request:candidate}).decision,'deny');
  }
  const f = fixture();
  const accessor = request(); Object.defineProperty(accessor,'resource',{enumerable:true,get(){throw new Error('sensitive-input');}});
  assert.deepEqual(f.decide(undefined,{request:accessor}),{sequence:1,decision:'deny',reason:'invalid-request'});
  for (const input of [null, false, {}, {request:request(),native:'permitted',escalate:true}]) assert.equal(f.decider.decide(input).decision,'deny');
  assert.throws(() => f.issue('allow',{scope:{...scope,operation:'process.exec'}}),/^Error: invalid permission authorization$/);
});
test('issuance snapshots scope and invalid or regressing clocks permanently fail closed', () => {
  const f = fixture(), original = {...scope};
  const token = f.issue('allow',{scope:original}); original.resource='changed';
  assert.equal(f.decide(token).decision,'allow');
  f.setTime(999); assert.equal(f.decide(token).reason,'clock-untrusted');
  f.setTime(1001); assert.equal(f.decide(token).reason,'clock-untrusted');
  assert.throws(() => f.issue(), /invalid permission authorization/);
  for (const invalid of [NaN, Infinity, -1, '1000']) {
    const g=fixture(), authorization=g.issue(); g.setTime(invalid);
    assert.equal(g.decide(authorization).reason,'clock-untrusted');
  }
});

function paseoFixture() {
  const f = fixture(), calls = [];
  const binding = {missionId:scope.missionId,executionId:scope.executionId,agentId:'synthetic-agent',provider:'codex',
    providerSessionId:'synthetic-session',workspaceId:'synthetic-workspace',cwd:'/synthetic/workspace'};
  const state = {id:binding.agentId,provider:'codex',cwd:binding.cwd,workspaceId:binding.workspaceId,
    runtimeInfo:{provider:'codex',sessionId:binding.providerSessionId},
    pendingPermissions:[{id:scope.requestId,provider:'codex',kind:'tool',name:'synthetic-tool',input:{secret:'synthetic-private-input'}}]};
  const agent = {id:binding.agentId,refresh:async()=>{},current:()=>state,
    respondToPermission:async options=>{calls.push(options);}};
  const client={agents:{ref:id=>{assert.equal(id,binding.agentId);return agent;}},getConnectionState:()=>({status:'connected'})};
  const make = extra => paseoPermissionBinding({client,binding,decider:f.decider,...extra});
  return {...f,binding,state,agent,client,calls,make};
}
test('Paseo explicit denial addresses only the observed agent/request and never broadens permission', async () => {
  const f = paseoFixture(); f.issue('deny');
  const respond = f.make();
  const result = await respond({request:request()});
  assert.deepEqual(f.calls,[{requestId:scope.requestId,response:{behavior:'deny'}}]);
  assert.equal(result.response,'deny-submitted');
  assert(!JSON.stringify(result).includes('synthetic-private-input'));
  await assert.rejects(respond({request:request()}), /reconcile/);
  assert.equal(f.calls.length,1);
});
test('Paseo business allow and missing authorization send no native approval', async () => {
  for (const authorized of [false,true]) {
    const f = paseoFixture();
    const result = await f.make()({request:request(),authorization:authorized?f.issue():undefined});
    assert.equal(result.decision,'require-owner');
    assert.equal(result.response,'not-sent'); assert.equal(f.calls.length,0);
  }
});
test('Paseo mismatched mission, execution, session, provider, agent, workspace and pending request send nothing', async () => {
  for (const mutate of [f=>{f.state.runtimeInfo.sessionId='other';}, f=>{f.state.provider='claude';},
    f=>{f.state.id='other';}, f=>{f.state.workspaceId='other';}, f=>{f.state.cwd='/other';},
    f=>{f.state.pendingPermissions=[];}, f=>{f.state.pendingPermissions.push({...f.state.pendingPermissions[0]});},
    f=>{f.state.pendingPermissions[0].kind='mode';}]) {
    const f = paseoFixture(); f.issue('deny'); mutate(f);
    await assert.rejects(f.make()({request:request()}),/binding failed/); assert.equal(f.calls.length,0);
  }
  for (const extra of [{missionId:'other'},{executionId:'other'}]) {
    const f = paseoFixture(); await assert.rejects(f.make()({request:request(extra)}),/binding failed/); assert.equal(f.calls.length,0);
  }
});
test('Paseo drift while deciding is rejected; concurrent denials submit at most once', async () => {
  const f = paseoFixture(); f.issue('deny'); let refreshes=0;
  f.agent.refresh=async()=>{if(++refreshes===2)f.state.pendingPermissions[0].input={changed:true};};
  await assert.rejects(f.make()({request:request()}),/binding failed/); assert.equal(f.calls.length,0);
  const g = paseoFixture(); g.issue('deny'); const respond=g.make();
  const results=await Promise.allSettled([respond({request:request()}),respond({request:request()})]);
  assert.equal(g.calls.length,1); assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
});
test('Paseo timeout, abort and RPC failure are sanitized, bounded and never retried', async () => {
  for (const mode of ['timeout','abort','error']) {
    const f = paseoFixture(); f.issue('deny'); const controller=new AbortController();
    f.agent.respondToPermission=async options=>{
      f.calls.push(options);
      if(mode==='abort')controller.abort();
      if(mode==='error')throw new Error('synthetic-private-sdk-error');
      return new Promise(()=>{});
    };
    const respond=f.make({timeoutMs:20});
    await assert.rejects(respond({request:request(),signal:controller.signal}),error=>error.message==='Paseo permission binding failed; response outcome may be unknown; reconcile before retry');
    await assert.rejects(respond({request:request()}),/binding failed/); assert.equal(f.calls.length,1);
  }
});
test('native adapter remains usable without permission authority or a Paseo SDK', async () => {
  const calls=[];
  const adapter=nativeAdapter('claude',{run:async(command,args)=>{
    calls.push({command,args});
    return {stdout:JSON.stringify(args[0]==='auth'?{loggedIn:true,authMethod:'claude.ai'}:
      {subtype:'success',structured_output:{status:'completed',summary:'Synthetic native result',evidence:[]}}),stderr:''};
  }});
  const result=await adapter({prompt:'synthetic',cwd:'/synthetic/workspace',timeoutMs:1000});
  assert.equal(result.status,'completed'); assert.equal(calls.length,2);
  assert.deepEqual(calls[0],{command:'claude',args:['auth','status','--json']});
});

test('pinned SDK 0.22.4 routes denial through the real handle and session-message method',
  {skip: !process.env.AEE_PASEO_SDK_ROOT}, async () => {
    const require=createRequire(path.join(path.resolve(process.env.AEE_PASEO_SDK_ROOT),'package.json'));
    const entry=require.resolve('@getpaseo/client');
    const metadata=JSON.parse(await readFile(path.resolve(path.dirname(entry),'../package.json'),'utf8'));
    assert.equal(metadata.name,'@getpaseo/client'); assert.equal(metadata.version,'0.22.4');
    const {createPaseoApi}=await import(pathToFileURL(entry));
    const {DaemonClient}=await import(pathToFileURL(path.join(path.dirname(entry),'daemon-client.js')));
    const f=paseoFixture(), frames=[];
    const driver={
      getLastServerInfoMessage:()=>({serverId:'synthetic-server'}),
      fetchAgent:async ({agentId})=>{assert.equal(agentId,f.binding.agentId);return {agent:f.state};},
      respondToPermission:(agentId,requestId,response)=>DaemonClient.prototype.respondToPermission.call(
        {sendSessionMessage:frame=>frames.push(frame)},agentId,requestId,response),
    };
    const api=createPaseoApi(driver);
    try {
      f.issue('deny');
      const client={...api,getConnectionState:()=>({status:'connected'})};
      const respond=f.make({client});
      assert.equal((await respond({request:request()})).response,'deny-submitted');
      assert.deepEqual(frames,[{type:'agent_permission_response',agentId:f.binding.agentId,
        requestId:scope.requestId,response:{behavior:'deny'}}]);
      assert(!('sessionId' in frames[0])); // SDK limitation, not an atomic session receipt.
    } finally {await api.dispose();}
  });
