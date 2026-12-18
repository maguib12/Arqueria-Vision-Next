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
