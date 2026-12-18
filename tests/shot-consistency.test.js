import test from "node:test";import assert from "node:assert/strict";import{compareShotConsistency}from"../src/shot-consistency.js";
const frame=(t,angle)=>({timestampMs:t,metrics:{quality:"usable",metrics:{leftElbowAngle:{value:angle,confidence:.9},headPitchAngle:{value:12,confidence:.95}}},phase:{phase:"anclaje_apuntado",confidence:.8},landmarks:Array.from({length:33},(_,i)=>({x:.3+i*.002,y:.4+i*.001,z:0})),hands:[]});
const seq=(n,extra={})=>({id:"seq"+n,athleteId:"athlete",shotId:"shot"+n,bow:"recurvo",cameraView:"lateral-left",cameraFacingMode:"environment",captureSetup:{distanceCm:400,cameraHeightCm:120,downTiltDeg:5,framing:"full-body"},frames:[frame(0,100+n),frame(100,101+n),frame(200,102+n)],...extra});
test("compares at least three linked shots and reports robust dispersion",()=>{const r=compareShotConsistency([seq(1),seq(2),seq(3)]);assert.equal(r.status,"ready");const metric=r.groups[0].phases.flatMap(p=>p.metrics).find(m=>m.key==="leftElbowAngle");assert.ok(metric);assert.equal(metric.shotCount,3);assert.equal(metric.median,103);assert.equal(metric.mad,1);});
test("does not mix camera perspectives, capture setups or bow types",()=>{const r=compareShotConsistency([seq(1),seq(2),seq(3),seq(4,{cameraView:"frontal"}),seq(5,{captureSetup:{distanceCm:600,cameraHeightCm:120,downTiltDeg:5,framing:"full-body"}}),seq(6,{bow:"compuesto"})]);assert.equal(r.compatibleGroupCount,4);assert.equal(r.eligibleGroupCount,1);});
test("requires shot linkage and valid capture metadata",()=>{const unlinked=seq(1,{shotId:null}),noView=seq(2,{cameraView:null});const r=compareShotConsistency([unlinked,noView]);assert.equal(r.status,"no-compatible-sequences");assert.equal(r.excludedCount,2);});
test("does not compare repeatability without measured capture setup",()=>{const r=compareShotConsistency([seq(1,{captureSetup:{framing:"full-body"}}),seq(2,{captureSetup:{framing:"full-body"}}),seq(3,{captureSetup:{framing:"full-body"}})]);assert.equal(r.status,"capture-setup-unconfirmed");assert.equal(r.groups[0].eligible,false);});
test("does not declare a repeatability result with fewer than three shots",()=>{const r=compareShotConsistency([seq(1),seq(2)]);assert.equal(r.status,"insufficient-shots");assert.equal(r.groups[0].eligible,false);});
test("uses one summary per sequence rather than frame count weighting",()=>{const long=seq(1);long.frames=Array.from({length:100},(_,i)=>frame(i,100));const r=compareShotConsistency([long,seq(2),seq(3)]);const m=r.groups[0].phases.flatMap(p=>p.metrics).find(x=>x.key==="leftElbowAngle");assert.equal(m.perShot.length,3);});
test("preserves separate groups for hand role calibration and release style",()=>{const r=compareShotConsistency([seq(1),seq(2),seq(3),seq(4,{handRoleCalibration:{Left:"bow",Right:"string",releaseStyle:"fingers"}})]);assert.equal(r.compatibleGroupCount,2);});

test("keeps front and rear camera shots in separate repeatability groups",()=>{
 const r=compareShotConsistency([seq(1),seq(2),seq(3),seq(4,{cameraFacingMode:"user"}),seq(5,{cameraFacingMode:"user"}),seq(6,{cameraFacingMode:"user"})]);
 assert.equal(r.compatibleGroupCount,2);
 assert.deepEqual(r.groups.map(g=>g.cameraFacingMode).sort(),["environment","user"]);
 assert.equal(r.eligibleGroupCount,2);
});

test("compares imported video before during and after phases without merging them",()=>{
 const timing={phases:{
  before:{frameStart:0,frameEnd:0},
  during:{frameStart:1,frameEnd:1},
  after:{frameStart:2,frameEnd:2}
 }};
 const r=compareShotConsistency([seq(1,{phaseIntervals:timing}),seq(2,{phaseIntervals:timing}),seq(3,{phaseIntervals:timing})]);
 assert.equal(r.status,"ready");
 const phases=r.groups[0].phases.map(phase=>phase.phase);
 assert.deepEqual(phases,["before","during","after"]);
 for(const phase of r.groups[0].phases){
  const metric=phase.metrics.find(item=>item.key==="leftElbowAngle");
  assert.equal(metric.shotCount,3);
 }
});
