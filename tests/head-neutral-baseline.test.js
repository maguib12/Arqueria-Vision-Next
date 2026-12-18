import test from "node:test";
import assert from "node:assert/strict";
import { createHeadNeutralBaseline,compareHeadToNeutral,headBaselineKey } from "../src/head-neutral-baseline.js";
const frame=(overrides={})=>({metrics:{metrics:{
 eyeHeightRelativeToShoulders:{value:.3,confidence:.95},
 headTiltRelativeToShoulders:{value:2,confidence:.95},
 headPitchAngle:{value:8,confidence:.95},
 headForwardOffset:{value:.12,confidence:.95},
 eyeLineTilt:{value:1,confidence:.95},...overrides
}}});
const sample=(count=20,mutate=()=>({}))=>Array.from({length:count},(_,i)=>frame(Object.fromEntries(Object.entries(mutate(i)).map(([k,v])=>[k,{value:v,confidence:.95}]))));
test("creates robust baseline from enough stable neutral frames",()=>{
 const r=createHeadNeutralBaseline(sample(),{bow:"recurvo",view:"lateral-left"});
 assert.equal(r.status,"ready");assert.equal(r.baseline.frameCount,20);
 assert.equal(r.baseline.metrics.headForwardOffset.value,.12);
});
test("rejects an unstable neutral hold",()=>{
 const r=createHeadNeutralBaseline(sample(20,i=>({headForwardOffset:i%2?.2:0})),{view:"lateral-left"});
 assert.equal(r.status,"unstable");
});
test("requires sufficient sample count",()=>{
 const r=createHeadNeutralBaseline(sample(10),{view:"lateral-left"});
 assert.equal(r.status,"insufficient");
});
test("frontal baseline excludes forward-head projection",()=>{
 const r=createHeadNeutralBaseline(sample(),{view:"frontal"});
 assert.equal(r.status,"ready");assert.equal(r.baseline.metrics.headForwardOffset,undefined);
});
test("rejects unsupported top view",()=>{
 assert.equal(createHeadNeutralBaseline(sample(),{view:"superior"}).status,"unsupported-view");
});
test("ignores low-confidence metrics",()=>{
 const frames=sample().map(f=>({...f,metrics:{metrics:{...f.metrics.metrics,headPitchAngle:{value:5,confidence:.2}}}}));
 const r=createHeadNeutralBaseline(frames,{view:"lateral-left"});
 assert.equal(r.status,"insufficient");
 assert.ok(r.missing.includes("headPitchAngle"));
});
test("detects forward-head deviation against fixed neutral reference",()=>{
 const baseline=createHeadNeutralBaseline(sample(),{view:"lateral-left"}).baseline;
 const r=compareHeadToNeutral(frame({headForwardOffset:{value:.2,confidence:.95}}),baseline);
 assert.equal(r.status,"deviation-detected");
 assert.equal(r.changes.find(x=>x.metric==="headForwardOffset").delta,.08);
});
test("keeps small changes within reference",()=>{
 const baseline=createHeadNeutralBaseline(sample(),{view:"lateral-left"}).baseline;
 const r=compareHeadToNeutral(frame({headForwardOffset:{value:.14,confidence:.95}}),baseline);
 assert.equal(r.changes.find(x=>x.metric==="headForwardOffset").status,"within-reference");
});
test("reports no baseline and insufficient live metrics",()=>{
 assert.equal(compareHeadToNeutral(frame(),null).status,"no-baseline");
 assert.equal(compareHeadToNeutral({metrics:{metrics:{}}},{metrics:{eyeHeight:{value:.3}}}).status,"insufficient");
});
test("keys references by bow and camera view",()=>assert.equal(headBaselineKey("compuesto","lateral-right"),"compuesto|lateral-right"));

test("requires eye-height reference before saving a lateral baseline",()=>{
 const frames=sample().map(f=>({...f,metrics:{metrics:{...f.metrics.metrics,eyeHeightRelativeToShoulders:{value:.3,confidence:.2}}}}));
 const r=createHeadNeutralBaseline(frames,{view:"lateral-left"});
 assert.equal(r.status,"insufficient");
 assert.ok(r.missing.includes("eyeHeightRelativeToShoulders"));
});
test("baseline records modality and view separately",()=>{
 const r=createHeadNeutralBaseline(sample(),{bow:"compuesto",view:"lateral-right"});
 assert.equal(r.baseline.bow,"compuesto");assert.equal(r.baseline.view,"lateral-right");
});
