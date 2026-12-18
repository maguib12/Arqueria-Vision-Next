import test from "node:test";
import assert from "node:assert/strict";
import {createSyncChange,coalesceSyncChanges,getOrCreateDeviceId} from "../src/sync-journal.js";
const base=(changeId,store="athletes",entityId="a1",operation="upsert")=>({changeId,store,entityId,operation,changedAt:"2026-12-18T12:00:00.000Z",deviceId:"device-a"});
test("validates supported stores, identifiers, operations and device IDs",()=>{
 assert.equal(createSyncChange(base(1)).operation,"upsert");
 assert.throws(()=>createSyncChange({...base(1),store:"unknown"}),/Almacén/);
 assert.throws(()=>createSyncChange({...base(1),entityId:""}),/Identificador/);
 assert.throws(()=>createSyncChange({...base(1),operation:"patch"}),/Operación/);
 assert.throws(()=>createSyncChange({...base(1),deviceId:""}),/dispositivo/);
});
test("coalesces repeated writes to the latest event per entity",()=>{
 const r=coalesceSyncChanges([base(1),base(2,"athletes","a1","delete"),base(3,"sessions","s1")],0);
 assert.equal(r.changes.length,2);assert.equal(r.changes[0].operation,"delete");assert.equal(r.changes[1].entityId,"s1");assert.equal(r.through,3);
});
test("honors a per-device cursor and ignores older events",()=>{
 const r=coalesceSyncChanges([base(1),base(2,"shots","f1"),base(3,"shots","f1","delete")],1);
 assert.equal(r.after,1);assert.equal(r.through,3);assert.equal(r.changes.length,1);assert.equal(r.changes[0].operation,"delete");
});
test("keeps same IDs separate across entity stores",()=>{
 const r=coalesceSyncChanges([base(1,"sessions","same"),base(2,"shots","same")]);
 assert.equal(r.changes.length,2);
});
test("creates and persists one installation identity",()=>{
 const values=new Map();const storage={getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,v)};
 let i=0;const cryptoApi={randomUUID:()=> "device-"+(++i)};
 assert.equal(getOrCreateDeviceId(storage,cryptoApi),"device-1");assert.equal(getOrCreateDeviceId(storage,cryptoApi),"device-1");
});
test("rejects invalid cursors and timestamps",()=>{
 assert.throws(()=>coalesceSyncChanges([], -1),/Cursor/);
 assert.throws(()=>createSyncChange({...base(1),changedAt:"invalid"}),/Fecha/);
});

import {planSyncDeltaApply} from "../src/sync-journal.js";
const emptySyncData=()=>({athletes:[],sessions:[],shots:[],poseSequences:[],sequenceVideos:[]});
const deltaPackage=(events,upserts={},deletes=[])=>({format:"arqueria-vision-sync-delta",version:1,deviceId:"device-a",cursor:{after:0,through:Math.max(0,...events.map(x=>x.changeId)),changes:events},upserts:{athletes:[],sessions:[],shots:[],poseSequences:[],sequenceVideos:[],...upserts},deletes});
test("plans new rows and skips identical replay safely",()=>{
 const row={id:"a1",name:"Mateo"},e=base(1),d=deltaPackage([e],{athletes:[{...e,record:row}]});
 assert.equal(planSyncDeltaApply(d,emptySyncData(),0,"device-b").summary.addedCount,1);
 assert.equal(planSyncDeltaApply(d,{...emptySyncData(),athletes:[row]},0,"device-b").summary.unchangedCount,1);
});
test("never overwrites a different local record",()=>{
 const e=base(1),d=deltaPackage([e],{athletes:[{...e,record:{id:"a1",name:"Origen"}}]});
 const p=planSyncDeltaApply(d,{...emptySyncData(),athletes:[{id:"a1",name:"Local"}]},0,"device-b");
 assert.equal(p.summary.conflictCount,1);assert.equal(p.conflicts[0].reason,"different-local-record");assert.equal(p.additions.athletes.length,0);
});
test("does not automatically delete an existing local record",()=>{
 const e=base(1,"athletes","a1","delete"),d=deltaPackage([e],{},[{...e}]);
 const p=planSyncDeltaApply(d,{...emptySyncData(),athletes:[{id:"a1"}]},0,"device-b");
 assert.equal(p.summary.conflictCount,1);assert.equal(p.conflicts[0].reason,"local-record-exists");
});
test("accepts an idempotent tombstone when the record is already absent",()=>{
 const e=base(1,"athletes","a1","delete"),d=deltaPackage([e],{},[{...e}]);
 assert.equal(planSyncDeltaApply(d,emptySyncData(),0,"device-b").summary.unchangedCount,1);
});
test("rejects self-import, cursor gaps and malformed packages",()=>{
 const e=base(1),d=deltaPackage([e],{athletes:[{...e,record:{id:"a1"}}]});
 assert.throws(()=>planSyncDeltaApply(d,emptySyncData(),0,"device-a"),/mismo dispositivo/);
 const gapEvent=base(3),gapDelta={...deltaPackage([gapEvent],{athletes:[{...gapEvent,record:{id:"a1"}}]}),cursor:{after:2,through:3,changes:[gapEvent]}};assert.throws(()=>planSyncDeltaApply(gapDelta,emptySyncData(),1,"device-b"),/Faltan cambios/);
 assert.throws(()=>planSyncDeltaApply({...d,version:2},emptySyncData(),0,"device-b"),/compatible/);
});
test("recognizes packages already covered by the saved source cursor",()=>{
 const e=base(1),d=deltaPackage([e],{athletes:[{...e,record:{id:"a1"}}]});
 assert.equal(planSyncDeltaApply(d,emptySyncData(),1,"device-b").alreadyApplied,true);
});
test("supports overlapping packages by filtering events at or below the saved cursor",()=>{
 const a=base(1),b=base(2,"sessions","s1"),d=deltaPackage([a,b],{athletes:[{...a,record:{id:"a1"}}],sessions:[{...b,record:{id:"s1"}}]});
 const p=planSyncDeltaApply(d,{...emptySyncData(),athletes:[{id:"a1"}]},1,"device-b");
 assert.deepEqual(p.additions.sessions,[{id:"s1"}]);assert.equal(p.summary.addedCount,1);
});

import {validateSyncDeltaRelationships} from "../src/sync-journal.js";
const relationData=()=>({
 athletes:[{id:"a1"},{id:"a2"}],
 sessions:[{id:"s1",athleteId:"a1"}],
 shots:[{id:"f1",athleteId:"a1",sessionId:"s1"}],
 poseSequences:[{id:"p1",athleteId:"a1",sessionId:"s1",shotId:"f1"}],
 sequenceVideos:[{sequenceId:"p1",athleteId:"a1"}]
});
const relationEmpty=()=>({athletes:[],sessions:[],shots:[],poseSequences:[],sequenceVideos:[]});
test("validates incoming relationships using the union of local and delta rows",()=>{
 const local=relationData(),incoming=relationEmpty();
 incoming.poseSequences=[{id:"p2",athleteId:"a1",sessionId:"s1",shotId:"f1"}];
 incoming.sequenceVideos=[{sequenceId:"p2",athleteId:"a1"}];
 assert.equal(validateSyncDeltaRelationships(incoming,local),true);
});
test("rejects incoming orphan sessions, shots and sequences",()=>{
 assert.throws(()=>validateSyncDeltaRelationships({sessions:[{id:"s2",athleteId:"missing"}]},relationData()),/registro inexistente/);
 assert.throws(()=>validateSyncDeltaRelationships({shots:[{id:"f2",athleteId:"a1",sessionId:"missing"}]},relationData()),/registro inexistente/);
 assert.throws(()=>validateSyncDeltaRelationships({poseSequences:[{id:"p2",athleteId:"a1",sessionId:"missing"}]},relationData()),/registro inexistente/);
});
test("rejects cross-athlete and cross-session shot links",()=>{
 assert.throws(()=>validateSyncDeltaRelationships({shots:[{id:"f2",athleteId:"a2",sessionId:"s1"}]},relationData()),/arquero distinto/);
 assert.throws(()=>validateSyncDeltaRelationships({poseSequences:[{id:"p2",athleteId:"a1",sessionId:"s1",shotId:"f2"}],shots:[{id:"f2",athleteId:"a1",sessionId:"s2"}],sessions:[{id:"s2",athleteId:"a1"}]},relationData()),/sesiones distintas/);
});
test("rejects videos whose sequence is missing or belongs to another athlete",()=>{
 assert.throws(()=>validateSyncDeltaRelationships({sequenceVideos:[{sequenceId:"missing",athleteId:"a1"}]},relationData()),/registro inexistente/);
 assert.throws(()=>validateSyncDeltaRelationships({sequenceVideos:[{sequenceId:"p1",athleteId:"a2"}]},relationData()),/arquero distinto/);
});
test("allows legacy records without optional session or shot references",()=>{
 assert.equal(validateSyncDeltaRelationships({poseSequences:[{id:"legacy",athleteId:"a1"}],sequenceVideos:[{sequenceId:"legacy",athleteId:"a1"}]},relationData()),true);
});
test("delta planner rejects orphan records before applying them",()=>{
 const e=base(1,"poseSequences","p2"),d=deltaPackage([e],{poseSequences:[{...e,record:{id:"p2",athleteId:"missing",sessionId:"s1"}}]});
 assert.throws(()=>planSyncDeltaApply(d,relationData(),0,"device-b"),/registro inexistente/);
});

import {summarizeSyncStatus} from "../src/sync-journal.js";
test("summarizes local journal activity and per-entity counts",()=>{
 const status=summarizeSyncStatus({deviceId:"device-local",changes:[base(1),base(2,"sessions","s1"),base(3,"shots","f1"),base(4,"shots","f2")],cursors:[],conflicts:[]});
 assert.equal(status.deviceId,"device-local");assert.equal(status.lastChangeId,4);assert.equal(status.journalEventCount,4);
 assert.deepEqual(status.countsByStore,{athletes:1,sessions:1,shots:2,poseSequences:0,sequenceVideos:0});
});
test("orders received-device cursors by most recent sync and preserves cursor values",()=>{
 const status=summarizeSyncStatus({deviceId:"local",changes:[],cursors:[
  {deviceId:"device-old",lastChangeId:12,lastSyncAt:"2026-12-17T10:00:00.000Z"},
  {deviceId:"device-new",lastChangeId:25,lastSyncAt:"2026-12-18T10:00:00.000Z"}
 ],conflicts:[]});
 assert.equal(status.sources[0].deviceId,"device-new");assert.equal(status.sources[0].lastChangeId,25);
 assert.equal(status.sources[1].deviceId,"device-old");
});
test("counts unresolved conflicts but excludes resolved history",()=>{
 const status=summarizeSyncStatus({deviceId:"local",conflicts:[{status:"pending"},{status:"resolved"},{},null]});
 assert.equal(status.unresolvedConflictCount,2);
});
test("rejects malformed local device identity and state arrays",()=>{
 assert.throws(()=>summarizeSyncStatus({deviceId:""}),/Identificador/);
 assert.throws(()=>summarizeSyncStatus({deviceId:"local",changes:{}}),/Estado/);
});
