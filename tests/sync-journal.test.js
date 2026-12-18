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
