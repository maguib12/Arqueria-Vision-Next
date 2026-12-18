import test from "node:test";
import assert from "node:assert/strict";
import {cameraVideoConstraints} from "../src/camera.js";

test("requests the rear camera explicitly",()=>{
 const c=cameraVideoConstraints("environment");
 assert.equal(c.audio,false);
 assert.deepEqual(c.video.facingMode,{exact:"environment"});
 assert.equal(c.video.width.ideal,1280);
});
test("requests the front selfie camera explicitly",()=>{
 const c=cameraVideoConstraints("user");
 assert.deepEqual(c.video.facingMode,{exact:"user"});
});
test("rejects unsupported facing modes rather than silently choosing another camera",()=>{
 assert.throws(()=>cameraVideoConstraints("left"),/no válida/);
});
