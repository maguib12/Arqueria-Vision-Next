import test from "node:test";
import assert from "node:assert/strict";
import { ArcheryDB } from "../src/db.js";

async function hash(blob){
 const digest=await globalThis.crypto.subtle.digest("SHA-256",await blob.arrayBuffer());
 return [...new Uint8Array(digest)].map(value=>value.toString(16).padStart(2,"0")).join("");
}
function fakeDatabase(videos){
 const rows=videos.map(row=>({...row}));
 return {
  rows,
  transaction(name,mode){
   assert.equal(mode,"readwrite");
   const tx={objectStore(){return{put(row){const index=rows.findIndex(x=>x.sequenceId===row.sequenceId);if(index<0)rows.push(row);else rows[index]={...row};}};}};
   queueMicrotask(()=>tx.oncomplete?.());
   return tx;
  }
 };
}

test("backfills SHA-256 fingerprints for legacy local videos without changing their content",async()=>{
 const blob=new Blob([Uint8Array.from([4,3,2,1])],{type:"video/mp4"});
 const database=fakeDatabase([{sequenceId:"legacy-sequence",athleteId:"archer-1",blob,size:blob.size}]);
 const db=new ArcheryDB();
 db.promise=Promise.resolve(database);
 db.getAll=async store=>store==="sequenceVideos"?database.rows.map(row=>({...row})): [];
 const updated=await db.backfillLegacyVideoFingerprints();
 assert.equal(updated,1);
 assert.equal(database.rows[0].videoSha256,await hash(blob));
 assert.equal(database.rows[0].size,blob.size);
 assert.equal(database.rows[0].blob,blob);
});

test("does not rewrite videos that already have a valid SHA-256 fingerprint",async()=>{
 const blob=new Blob([Uint8Array.from([7,8,9])],{type:"video/mp4"});
 const fingerprint=await hash(blob);
 const database=fakeDatabase([{sequenceId:"known-sequence",blob,size:blob.size,videoSha256:fingerprint}]);
 const db=new ArcheryDB();
 db.promise=Promise.resolve(database);
 db.getAll=async()=>database.rows.map(row=>({...row}));
 assert.equal(await db.backfillLegacyVideoFingerprints(),0);
 assert.equal(database.rows[0].videoSha256,fingerprint);
});
