import test from 'node:test';
import { createHash } from 'node:crypto';
import { canonical } from '../core/evidence-provenance.mjs';
import assert from 'node:assert/strict';
import { createEvidenceHandoff as create, verifyEvidenceHandoff as verify } from '../core/evidence-handoff.mjs';
const A='a'.repeat(40),B='b'.repeat(40),C='c'.repeat(40),SHA='1'.repeat(64);
const source = () => ({kind:'aee.verification.manifest',version:1,candidate:A,criteria:[{id:'input',class:'mandatory'}],evidence:[{id:'unit',kind:'test',activity:'unit tests',covers:['input'],result:'pass',scope:'content',inputs:[{path:'core/a.mjs',sha256:SHA}],environment:{node:'v22'}}]});
const make = (extra={}) => create({sourceMission:'source',targetMission:'target',targetCandidate:B,sourceManifest:source(),evidenceIds:['unit'],reason:'Prospective technical continuity',now:1,...extra});
const obs = () => ({files:new Map([['core/a.mjs',SHA]]),changes:new Map(),environment:{node:'v22'},now:2});
test('technical handoff preserves source/target, reuses only applicable content, transfers no authority',()=>{
 const h=make(),r=verify(h,{sourceManifest:source(),targetMission:'target',targetCandidate:B,observations:obs()});
 assert.equal(r.status,'verified');assert.equal(r.admission,false);assert.equal(r.qualificationTransferred,false);assert.equal(r.plan.evidence[0].status,'reusable');
 const changed=obs();changed.files.set('core/a.mjs','2'.repeat(64));
 assert.notEqual(verify(h,{sourceManifest:source(),targetMission:'target',targetCandidate:B,observations:changed}).plan.evidence[0].status,'reusable');
});
test('target/source/tamper mismatch refuses; missing observations never manufacture applicability',()=>{
 const h=make();
 assert.equal(verify({...h,reason:'changed'},{sourceManifest:source(),targetMission:'target',targetCandidate:B}).status,'refused');
 assert.equal(verify(h,{sourceManifest:source(),targetMission:'foreign',targetCandidate:B}).status,'refused');
 assert.equal(verify(h,{sourceManifest:{...source(),candidate:C},targetMission:'target',targetCandidate:B}).status,'refused');
 const r=verify(h,{sourceManifest:source(),targetMission:'target',targetCandidate:B});assert.equal(r.status,'refused');assert.match(r.reason,/fresh.*observations/);
});
test('review/gate/unknown payloads are not carried; structural controls remain mandatory',()=>{
 for(const kind of ['review','gate','security','other']) {const m=source();m.evidence[0].kind=kind;assert.throws(()=>make({sourceManifest:m}),/technical evidence/);}
 const m=source();m.evidence[0].kind='structural';const h=make({sourceManifest:m});const r=verify(h,{sourceManifest:m,targetMission:'target',targetCandidate:B,observations:obs()});assert.equal(r.plan.evidence[0].status,'mandatory');
 const bad=source();bad.evidence[0].acceptance={verdict:'pass'};assert.throws(()=>make({sourceManifest:bad}),/technical evidence/);
});
test('prospective lineage refuses cycles and requires bound predecessor receipt',()=>{
 const first=make(),m={...source(),candidate:B};
 const next=create({sourceMission:'target',targetMission:'next',targetCandidate:C,sourceManifest:m,evidenceIds:['unit'],previous:first,reason:'Second handoff',now:3});
 assert.deepEqual(next.lineage,['source','target','next']);
 assert.equal(verify(next,{sourceManifest:m,targetMission:'next',targetCandidate:C,observations:obs()}).status,'refused');
 assert.equal(verify(next,{sourceManifest:m,targetMission:'next',targetCandidate:C,observations:obs(),previous:first}).status,'verified');
 assert.throws(()=>create({sourceMission:'target',targetMission:'source',targetCandidate:C,sourceManifest:m,evidenceIds:['unit'],previous:first,reason:'cycle'}),/circular/);
});


test('valid content digests cannot substitute foreign predecessors or undocumented payloads', () => {
 const first=make(),m={...source(),candidate:B};
 const next=create({sourceMission:'target',targetMission:'next',targetCandidate:C,sourceManifest:m,evidenceIds:['unit'],previous:first,reason:'continuity',now:3});
 const rehash = value => { const { fingerprint,...body }=value;return {...body,fingerprint:createHash('sha256').update(canonical(body)).digest('hex')}; };
 const sourceChanged=rehash({...next,source:{...next.source,candidate:A,manifestSha256:createHash('sha256').update(canonical(source())).digest('hex')}});
 assert.equal(verify(sourceChanged,{sourceManifest:source(),targetMission:'next',targetCandidate:C,observations:obs(),previous:first}).status,'refused');
 const lineageChanged=rehash({...next,lineage:['alien','target','next'],source:{...next.source,originMission:'alien'}});
 assert.equal(verify(lineageChanged,{sourceManifest:m,targetMission:'next',targetCandidate:C,observations:obs(),previous:first}).status,'refused');
 const payload=rehash({...next,source:{...next.source,acceptance:{verdict:'pass'}}});
 assert.equal(verify(payload,{sourceManifest:m,targetMission:'next',targetCandidate:C,observations:obs(),previous:first}).status,'refused');
});
