import test from "node:test";
import assert from "node:assert/strict";
import { ArcheryDB } from "../src/db.js";

const stores=["athletes","sessions","shots","poseSequences","sequenceVideos","syncChanges","syncCursors","syncConflicts"];

function makeSerializedDatabase(seed={}){
 const data={athletes:[],sessions:[],shots:[],poseSequences:[],sequenceVideos:[],syncChanges:[],syncCursors:[],syncConflicts:[],...seed};
 const calls=[],reads=[];
 let active=false;
 const queue=[];
 let nextChangeId=1;
 const keyFor=(name,row)=>name==="syncCursors"?row.deviceId:name==="syncConflicts"?"conflictId":name==="syncChanges"?"changeId":name==="sequenceVideos"?"sequenceId":"id";
 const startNext=()=>{
  if(active||!queue.length)return;
  active=true;
  const tx=queue.shift();
  tx._activate();
 };
 return {
  data,calls,reads,
  transaction(names,mode){
   calls.push({names:[...names],mode});
   if(mode!=="readwrite")throw new Error("Unexpected transaction mode");
   let pending=0,completionQueued=false,activated=false,hadRequests=false;
   const deferred=[];
   const tx={
    abort(){tx.onabort?.();},
    _activate(){
     activated=true;
     for(const operation of deferred.splice(0))operation();
     maybeComplete();
    },
    objectStore(name){
     return {
      get(key){
       const request={};
       const execute=()=>{
        hadRequests=true;pending++;
        queueMicrotask(()=>{
         request.result=data[name].find(row=>row[keyFor(name,row)]===key);
         reads.push({name,key,result:request.result});
         request.onsuccess?.();pending--;maybeComplete();
        });
       };
       if(activated)execute();else deferred.push(execute);
       return request;
      },
      getAll(){
       const request={};
       const execute=()=>{
        hadRequests=true;pending++;
        queueMicrotask(()=>{
         request.result=data[name].map(row=>({...row}));
         request.onsuccess?.();pending--;maybeComplete();
        });
       };
       if(activated)execute();else deferred.push(execute);
       return request;
      },
      put(row){
       const value={...row},key=keyFor(name,value),index=data[name].findIndex(item=>item[keyFor(name,item)]===key);
       if(index<0)data[name].push(value);else data[name][index]=value;
       return {};
      },
      add(row){
       const value={...row};
       if(name==="syncChanges")value.changeId=nextChangeId++;
       if(name==="syncConflicts")value.conflictId=data[name].length+1;
       data[name].push(value);return {};
      }
     };
    }
   };
   const maybeComplete=()=>{
    if(!activated||!hadRequests||pending||completionQueued)return;
    completionQueued=true;
    queueMicrotask(()=>{
     tx.oncomplete?.();
     active=false;
     startNext();
    });
   };
   queue.push(tx);startNext();return tx;
  }
 };
}

const event={changeId:1,store:"athletes",entityId:"athlete-1",operation:"upsert",changedAt:"2026-12-18T12:00:00.000Z",deviceId:"device-source"};
const row={id:"athlete-1",name:"Arquero sincronizado"};
const delta={
 format:"arqueria-vision-sync-delta",version:1,deviceId:"device-source",
 cursor:{after:0,through:1,changes:[event]},
 upserts:{athletes:[{...event,record:row}],sessions:[],shots:[],poseSequences:[],sequenceVideos:[]},
 deletes:[]
};

test("imports read cursor and local stores in one readwrite transaction",async()=>{
 const database=makeSerializedDatabase();
 const db=new ArcheryDB();db.promise=Promise.resolve(database);
 const result=await db.importSyncDelta(delta);
 assert.equal(result.addedCount,1);
 assert.equal(result.lastChangeId,1);
 assert.equal(database.calls.length,1);
 assert.deepEqual(database.calls[0].names,stores);
 assert.equal(database.calls[0].mode,"readwrite");
 assert.deepEqual(database.data.athletes,[row]);
 assert.equal(database.data.syncCursors[0].lastChangeId,1);
 assert.equal(database.data.syncChanges.length,1);
});

test("recognizes a delta already covered by the saved source cursor",async()=>{
 const database=makeSerializedDatabase({syncCursors:[{deviceId:"device-source",lastChangeId:1}]});
 const db=new ArcheryDB();db.promise=Promise.resolve(database);
 const result=await db.importSyncDelta(delta);
 assert.equal(result.alreadyApplied,true);
 assert.equal(result.lastChangeId,1);
 assert.equal(database.data.athletes.length,0);
 assert.equal(database.data.syncChanges.length,0);
});

test("concurrent duplicate imports are serialized and applied only once",async()=>{
 const database=makeSerializedDatabase();
 const db=new ArcheryDB();db.promise=Promise.resolve(database);
 const results=await Promise.all([db.importSyncDelta(delta),db.importSyncDelta(delta)]);
 assert.equal(results.filter(x=>x.addedCount===1).length,1);
 assert.equal(results.filter(x=>x.unchangedCount===1).length,1);
 assert.equal(database.data.athletes.length,1);
 assert.equal(database.data.syncCursors[0].lastChangeId,1);
 assert.equal(database.data.syncChanges.length,1);
 assert.equal(database.calls.length,2);
});
