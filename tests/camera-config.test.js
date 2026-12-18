import test from "node:test";
import assert from "node:assert/strict";
import {cameraVideoConstraints} from "../src/camera.js";

test("requests the rear camera explicitly",()=>{
 const c=cameraVideoConstraints("environment");
 assert.equal(c.audio,false);
 assert.deepEqual(c.video.facingMode,{exact:"environment"});
 assert.equal(c.video.width.ideal,3840);
 assert.equal(c.video.height.ideal,2160);
 assert.deepEqual(c.video.frameRate,{ideal:30,max:60});
});
test("requests the front selfie camera explicitly",()=>{
 const c=cameraVideoConstraints("user");
 assert.deepEqual(c.video.facingMode,{exact:"user"});
});
test("rejects unsupported facing modes rather than silently choosing another camera",()=>{
 assert.throws(()=>cameraVideoConstraints("left"),/no válida/);
});

import {readCameraCaptureInfo} from "../src/camera.js";
test("records non-identifying camera resolution and frame rate",()=>{
 const info=readCameraCaptureInfo({getVideoTracks:()=>[{getSettings:()=>({facingMode:"environment",width:1920,height:1080,frameRate:30})}]},{videoWidth:1920,videoHeight:1080},"environment");
 assert.deepEqual(info,{requestedFacingMode:"environment",actualFacingMode:"environment",width:1920,height:1080,frameRate:30,aspectRatio:1.7778});
});
test("rejects a browser that silently activates the opposite camera",()=>{
 const stream={getVideoTracks:()=>[{getSettings:()=>({facingMode:"user",width:1280,height:720})}]};
 assert.throws(()=>readCameraCaptureInfo(stream,{videoWidth:1280,videoHeight:720},"environment"),/distinta de la solicitada/);
});
test("uses video dimensions when track settings omit resolution",()=>{
 const stream={getVideoTracks:()=>[{getSettings:()=>({facingMode:"user"})}]};
 const info=readCameraCaptureInfo(stream,{videoWidth:640,videoHeight:480},"user");
 assert.equal(info.width,640);assert.equal(info.height,480);assert.equal(info.frameRate,null);
});
test("allows browsers that do not expose facing mode in track settings",()=>{
 const info=readCameraCaptureInfo({getVideoTracks:()=>[{getSettings:()=>({width:640,height:480})}]},{videoWidth:640,videoHeight:480},"user");
 assert.equal(info.actualFacingMode,"unknown");
});
