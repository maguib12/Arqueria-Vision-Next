import test from "node:test";
import assert from "node:assert/strict";
import {decodeBackupVideos} from "../src/db.js";

function dataUrl(bytes,mime="video/mp4"){
 return "data:"+mime+";base64,"+Buffer.from(bytes).toString("base64");
}
function backup({bytes=Buffer.from("sample-video"),size,athleteId="athlete-1",sequenceAthleteId="athlete-1",videoCount=1,totalVideoBytes}={}){
 const payload=Buffer.from(bytes);
 return {
  manifest:{videoCount,totalVideoBytes:totalVideoBytes??payload.length},
  data:{
   poseSequences:[{id:"sequence-1",athleteId:sequenceAthleteId}],
   sequenceVideos:[{
    sequenceId:"sequence-1",athleteId,blobDataUrl:dataUrl(payload),
    mimeType:"video/mp4",size:size??payload.length
   }]
  }
 };
}

test("decodes an embedded video and preserves its sequence and athlete link",async()=>{
 const source=backup();
 const [video]=await decodeBackupVideos(source);
 assert.equal(video.sequenceId,"sequence-1");
 assert.equal(video.athleteId,"athlete-1");
 assert.equal(video.blob.size,Buffer.byteLength("sample-video"));
 assert.equal(video.blob.type,"video/mp4");
 assert.equal(video.blobDataUrl,undefined);
});

test("rejects a video whose decoded size differs from its record",async()=>{
 const source=backup({size:999});
 await assert.rejects(()=>decodeBackupVideos(source),/tamaño del video/);
});

test("rejects a video linked to another athlete's sequence",async()=>{
 const source=backup({athleteId:"athlete-2",sequenceAthleteId:"athlete-1"});
 await assert.rejects(()=>decodeBackupVideos(source),/no coincide con el arquero/);
});

test("rejects an incomplete video manifest",async()=>{
 const source=backup({videoCount:2});
 await assert.rejects(()=>decodeBackupVideos(source),/cantidad de videos/);
});

test("rejects invalid or non-Base64 video payloads",async()=>{
 const source=backup();
 source.data.sequenceVideos[0].blobDataUrl="https://example.com/video.mp4";
 await assert.rejects(()=>decodeBackupVideos(source),/Base64 válidos/);
});
