import test from "node:test";
import assert from "node:assert/strict";
import { analyzeHandPhaseTimeline } from "../src/hand-phase-analysis.js";
const hand=(side="Right",confidence=.9,offset=0)=>({handedness:side,confidence,metrics:{fingerJointAngles:{thumb:40+offset,index:150+offset,middle:145+offset,ring:140+offset,pinky:135+offset},thumbIndexTipDistance:.12+offset/100,indexMiddleTipDistance:.08,wristToMiddleMcpDistance:.2}});
const frame=(t,phase="preparation",hands=[hand()])=>({timestampMs:t,phase:{phase},hands});
test("groups hand metrics by image handedness and manual phase intervals",()=>{
 const frames=[frame(0),frame(100,"anclaje_apuntado"),frame(200,"anclaje_apuntado"),frame(300,"anclaje_apuntado")];
 const result=analyzeHandPhaseTimeline(frames,{phases:{anchor:{frameStart:1,frameEnd:3}}});
 const anchor=result.groups[0].phases.find(x=>x.key==="anchor");
 assert.ok(anchor);
 assert.equal(anchor.source,"manual");
 assert.equal(anchor.metrics.indexFlexionAngle.median,150);
});
test("keeps left and right hands in separate tracks",()=>{
 const result=analyzeHandPhaseTimeline([frame(0,"preparation",[hand("Left"),hand("Right")])]);
 assert.deepEqual(result.groups.map(x=>x.handedness).sort(),["Left","Right"]);
});
test("rejects low-confidence detections and invalid timestamps",()=>{
 const result=analyzeHandPhaseTimeline([frame(0),frame(100,"preparation",[hand("Right",.2)]),frame(100),frame(200)]);
 assert.equal(result.samples.length,2);
});
test("calculates per-second changes only across short continuous intervals",()=>{
 const result=analyzeHandPhaseTimeline([frame(0),frame(100,"preparation",[hand("Right",.9,10)]),frame(500,"preparation",[hand("Right",.9,20)])]);
 assert.equal(result.samples[1].rates.indexFlexionAngle,100);
 assert.equal(result.samples[2].rates.indexFlexionAngle,null);
 assert.equal(result.samples[2].continuousFromPrevious,false);
});
test("reports insufficient statistics for phases with fewer than three samples",()=>{
 const result=analyzeHandPhaseTimeline([frame(0),frame(100),frame(200,"elevacion")]);
 const prep=result.groups[0].phases.find(x=>x.key==="preparation");
 assert.equal(prep.metrics.indexFlexionAngle.status,"insufficient");
});
test("preserves automatic release as an unconfirmed candidate",()=>{
 const result=analyzeHandPhaseTimeline([frame(0,"suelta_candidata")]);
 assert.equal(result.groups[0].phases[0].key,"releaseEstimated");
 assert.match(result.groups[0].phases[0].label,/candidata/);
});
test("returns a useful empty result when no hand is detected",()=>{
 const result=analyzeHandPhaseTimeline([frame(0,"preparation",[])]);
 assert.equal(result.status,"insufficient");
 assert.deepEqual(result.groups,[]);
});

test("uses imported-video before, during and after intervals for hand metrics",()=>{
 const frames=[frame(0),frame(100),frame(200),frame(300),frame(400),frame(500)];
 const result=analyzeHandPhaseTimeline(frames,{phases:{
  before:{frameStart:0,frameEnd:1},during:{frameStart:2,frameEnd:3},after:{frameStart:4,frameEnd:5}
 }});
 assert.deepEqual(result.samples.map(sample=>sample.phaseKey),["before","before","during","during","after","after"]);
 assert.ok(result.samples.every(sample=>sample.phaseSource==="manual"));
});
