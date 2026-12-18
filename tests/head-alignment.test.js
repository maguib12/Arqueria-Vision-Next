import test from "node:test";
import assert from "node:assert/strict";
import { analyzeHeadAlignment } from "../src/head-alignment.js";
import { calculatePoseMetrics } from "../src/biomechanics.js";
const makePoints=()=>Array.from({length:33},()=>({x:.5,y:.5,z:0,visibility:1}));
test("measures eye height and eye-line angle",()=>{
 const p=makePoints();p[2]={x:.45,y:.2,visibility:1};p[5]={x:.55,y:.22,visibility:1};
 const r=analyzeHeadAlignment(p,"frontal");
 assert.equal(r.status,"available");
 assert.ok(r.metrics.eyeHeight);
 assert.ok(r.metrics.eyeLineTilt);
});
test("measures head tilt relative to shoulder line",()=>{
 const p=makePoints();p[2]={x:.45,y:.2,visibility:1};p[5]={x:.55,y:.24,visibility:1};
 p[11]={x:.4,y:.5,visibility:1};p[12]={x:.6,y:.5,visibility:1};
 const r=analyzeHeadAlignment(p,"frontal");
 assert.ok(r.metrics.headTiltRelativeToShoulders.value>0);
});
test("provides forward-head offset and pitch only in lateral view",()=>{
 const p=makePoints();p[0]={x:.68,y:.18,visibility:1};p[7]={x:.58,y:.2,visibility:1};
 p[11]={x:.5,y:.45,visibility:1};p[23]={x:.5,y:.85,visibility:1};
 const r=analyzeHeadAlignment(p,"lateral-left");
 assert.ok(Number.isFinite(r.metrics.headForwardOffset.value));
 assert.ok(Number.isFinite(r.metrics.headPitchAngle.value));
});
test("does not invent forward-head offset in frontal view",()=>{
 const p=makePoints();const r=analyzeHeadAlignment(p,"frontal");
 assert.equal(r.metrics.headForwardOffset,undefined);
});
test("does not calculate when eye landmarks are not visible",()=>{
 const p=makePoints();p[2].visibility=.1;p[5].visibility=.1;
 const r=analyzeHeadAlignment(p,"frontal");
 assert.equal(r.status,"partial");
 assert.equal(r.metrics.eyeHeight,undefined);
});
test("reports unavailable for incomplete landmark arrays",()=>{
 assert.equal(analyzeHeadAlignment([]).status,"unavailable");
});
test("reports missing lateral landmarks instead of fabricating forward offset",()=>{
 const p=makePoints();p[7].visibility=.1;p[8].visibility=.1;
 const r=analyzeHeadAlignment(p,"lateral-left");
 assert.equal(r.metrics.headForwardOffset,undefined);
 assert.ok(r.issues.includes("lateral-head-landmarks-not-visible"));
});

test("retains eye-height tracking when only one eye is visible",()=>{
 const p=makePoints();p[2].visibility=.9;p[5].visibility=.1;
 const r=analyzeHeadAlignment(p,"lateral-left");
 assert.ok(Number.isFinite(r.metrics.eyeHeight.value));
 assert.equal(r.metrics.eyeLineTilt,undefined);
});
test("exposes head metrics through the live biomechanics calculation",()=>{
 const p=makePoints();p[0]={x:.68,y:.18,visibility:1};p[7]={x:.58,y:.2,visibility:1};
 p[11]={x:.5,y:.45,visibility:1};p[23]={x:.5,y:.85,visibility:1};
 const r=calculatePoseMetrics(p,"lateral-left");
 assert.ok(r.metrics.headForwardOffset);
 assert.ok(r.metrics.headPitchAngle);
 assert.ok(r.metrics.eyeHeight);
});
