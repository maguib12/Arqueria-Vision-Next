import test from "node:test";
import assert from "node:assert/strict";
import {decodeSyncDeltaVideos} from "../src/db.js";

async function hash(bytes){
 const digest=await globalThis.crypto.subtle.digest("SHA-256",bytes);
 return [...new Uint8Array(digest)].map(value=>value.toString(16).padStart(2,"0")).join("");
}
function delta(bytes,metadata={}){
 const blob=new Blob([bytes],{type:"video/mp4"});
 return {upserts:{sequenceVideos:[{record:{sequenceId:"sequence-1",size:blob.size,mimeType:"video/mp4",blobDataUrl:"data:video/mp4;base64,"+Buffer.from(bytes).toString("base64"),...metadata}}]}};
}

test("decodes an incremental video and preserves its Blob",async()=>{
 const bytes=Uint8Array.from([0,1,2,3,4]);
 const result=await decodeSyncDeltaVideos(delta(bytes,{videoSha256:await hash(bytes)}));
 assert.equal(result.length,1);
 assert.equal(result[0].record.blob.size,bytes.length);
 assert.equal(result[0].record.blob.type,"video/mp4");
 assert.equal(result[0].record.blobDataUrl,undefined);
});

test("rejects an incremental video with a mismatched declared size",async()=>{
 await assert.rejects(()=>decodeSyncDeltaVideos(delta(Uint8Array.from([1,2,3]),{size:9})),/tamaño/);
});

test("rejects an incremental video with an incorrect SHA-256",async()=>{
 await assert.rejects(()=>decodeSyncDeltaVideos(delta(Uint8Array.from([1,2,3]),{videoSha256:"a".repeat(64)})),/SHA-256/);
});

test("rejects a malformed SHA-256 value",async()=>{
 await assert.rejects(()=>decodeSyncDeltaVideos(delta(Uint8Array.from([1,2,3]),{videoSha256:"invalid"})),/huella SHA-256/);
});
test("computes and stores a SHA-256 fingerprint when an incoming video has none",async()=>{
 const bytes=Uint8Array.from([9,8,7,6]);
 const result=await decodeSyncDeltaVideos(delta(bytes));
 assert.equal(result[0].record.videoSha256,await hash(bytes));
});
