import test from "node:test";
import assert from "node:assert/strict";
import { ArcheryDB } from "../src/db.js";

const stores=["athletes","sessions","shots","poseSequences","sequenceVideos","syncChanges"];

function makeDatabase(data){
 const calls=[];
 return {
  calls,
  transaction(names,mode){
   calls.push({names:[...names],mode});
   const tx={};
   let remaining=0;
   let completed=false;
   const requests=[];
   tx.objectStore=(name)=>({
    getAll(){
     remaining++;
     const request={};
     requests.push({name,request});
     queueMicrotask(()=>{
      request.result=data[name]||[];
      request.onsuccess?.();
      remaining--;
      if(remaining===0&&!completed){
       completed=true;
       queueMicrotask(()=>tx.oncomplete?.());
      }
     });
     return request;
    }
   });
   return tx;
  }
 };
}

test("export reads the journal and all entity stores in one readonly transaction",async()=>{
 const event={changeId:1,store:"athletes",entityId:"athlete-1",operation:"upsert",changedAt:"2026-12-18T12:00:00.000Z",deviceId:"device-a"};
 const data={
  athletes:[{id:"athlete-1",name:"Arquero de prueba"}],
  sessions:[],shots:[],poseSequences:[],sequenceVideos:[],syncChanges:[event]
 };
 const database=makeDatabase(data);
 const db=new ArcheryDB();
 db.promise=Promise.resolve(database);
 const snapshot=await db.getSyncExportSnapshot();
 assert.deepEqual(snapshot.athletes,data.athletes);
 assert.deepEqual(snapshot.syncChanges,data.syncChanges);
 assert.equal(database.calls.length,1);
 assert.deepEqual(database.calls[0].names,stores);
 assert.equal(database.calls[0].mode,"readonly");
});

test("incremental package uses journal and records from the same snapshot",async()=>{
 const event={changeId:7,store:"athletes",entityId:"athlete-7",operation:"upsert",changedAt:"2026-12-18T12:00:00.000Z",deviceId:"device-a"};
 const row={id:"athlete-7",name:"Registro consistente"};
 const database=makeDatabase({
  athletes:[row],sessions:[],shots:[],poseSequences:[],sequenceVideos:[],syncChanges:[event]
 });
 const db=new ArcheryDB();
 db.promise=Promise.resolve(database);
 const result=await db.exportChangesSince(0);
 assert.equal(result.cursor.through,7);
 assert.equal(result.upserts.athletes.length,1);
 assert.deepEqual(result.upserts.athletes[0].record,row);
 assert.equal(database.calls.length,1);
 assert.equal(database.calls[0].mode,"readonly");
});


test("validates full backup v3 with video store and auxiliary databases",()=>{
 const db=new ArcheryDB();
 const backup={format:"arqueria-vision-backup",version:3,data:{athletes:[],sessions:[],shots:[],poseSequences:[],sequenceVideos:[]},auxiliaryDatabases:[{name:"arqueria-equipment-recurvo",version:3,stores:[{name:"equipmentAnnotations",keyPath:"id",autoIncrement:false,indexes:[],records:[]}]}]};
 assert.equal(db.validateBackup(backup),undefined);
 const incomplete={...backup};delete incomplete.auxiliaryDatabases;
 assert.throws(()=>db.validateBackup(incomplete),/bases auxiliares/);
});
