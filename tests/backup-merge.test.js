import test from "node:test";
import assert from "node:assert/strict";
import {planBackupMerge} from "../src/backup-merge.js";
const empty=()=>({athletes:[],sessions:[],shots:[],poseSequences:[],sequenceVideos:[]});
test("adds records absent on the receiving device without deleting existing records",()=>{
 const existing=empty();existing.athletes=[{id:"a1",name:"Ana"}];
 const incoming=empty();incoming.athletes=[{id:"a1",name:"Ana"},{id:"a2",name:"Luis"}];incoming.sessions=[{id:"s1",athleteId:"a2"}];
 const plan=planBackupMerge(existing,incoming);
 assert.equal(plan.summary.addedCount,2);assert.deepEqual(plan.additions.athletes.map(x=>x.id),["a2"]);assert.equal(plan.additions.sessions.length,1);
});
test("skips byte-equivalent logical records and reports changed records as conflicts",()=>{
 const existing=empty();existing.athletes=[{id:"a1",name:"Ana",bow:"recurvo"},{id:"a2",name:"Luis"}];
 const incoming=empty();incoming.athletes=[{bow:"recurvo",name:"Ana",id:"a1"},{id:"a2",name:"Luis cambiado"}];
 const plan=planBackupMerge(existing,incoming);
 assert.equal(plan.summary.unchangedCount,1);assert.equal(plan.summary.conflictCount,1);assert.deepEqual(plan.conflicts,[{store:"athletes",id:"a2"}]);assert.equal(plan.additions.athletes.length,0);
});
test("treats video records as identical only when a matching SHA-256 and size exist",()=>{
 const hash="a".repeat(64),existing=empty(),incoming=empty();
 existing.sequenceVideos=[{sequenceId:"q1",videoSha256:hash,size:100}];
 incoming.sequenceVideos=[{sequenceId:"q1",videoSha256:hash,size:100},{sequenceId:"q2",videoSha256:null,size:100}];
 const plan=planBackupMerge(existing,incoming);
 assert.equal(plan.summary.unchangedCount,1);assert.equal(plan.summary.addedCount,1);
});
test("reports divergent video blobs under the same sequence ID as a conflict",()=>{
 const existing=empty(),incoming=empty();existing.sequenceVideos=[{sequenceId:"q1",videoSha256:"a".repeat(64),size:100}];incoming.sequenceVideos=[{sequenceId:"q1",videoSha256:"b".repeat(64),size:100}];
 const plan=planBackupMerge(existing,incoming);assert.equal(plan.summary.conflictCount,1);assert.deepEqual(plan.conflicts,[{store:"sequenceVideos",id:"q1"}]);
});
test("rejects duplicate IDs inside an incoming store",()=>{
 const incoming=empty();incoming.athletes=[{id:"a1"},{id:"a1"}];
 assert.throws(()=>planBackupMerge(empty(),incoming),/duplicados/);
});
test("rejects missing stores and invalid identifiers",()=>{
 const incoming=empty();delete incoming.shots;
 assert.throws(()=>planBackupMerge(empty(),incoming),/shots/);
 const invalid=empty();invalid.sessions=[{athleteId:"a1"}];
 assert.throws(()=>planBackupMerge(empty(),invalid),/identificador/);
});
