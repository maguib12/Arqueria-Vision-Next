import test from "node:test";import assert from "node:assert/strict";import{analyzeHandRoleTimeline}from"../src/hand-role-analysis.js";
const hand=(side="Right",x=.5)=>({handedness:side,confidence:.9,landmarks:Array.from({length:21},(_,i)=>({x:x+i*.001,y:.4+i*.001,z:0})),metrics:{thumbIndexTipDistance:.12,fingerJointAngles:{index:150}}});
const frame=(t,phase="preparation",hands=[hand()])=>({timestampMs:t,phase:{phase},landmarks:Array.from({length:33},(_,i)=>({x:.45+i*.001,y:.3+i*.001,z:0})),hands});
test("requires explicit role mapping and never guesses from handedness",()=>{assert.equal(analyzeHandRoleTimeline([frame(0)]).status,"insufficient");const x=analyzeHandRoleTimeline([frame(0),frame(100),frame(200)],{}, {handRoles:{Right:"string"}});assert.equal(x.groups[0].sampleCount,3);});
test("keeps bow and string hand roles separate",()=>{const x=analyzeHandRoleTimeline([frame(0,"preparation",[hand("Left"),hand("Right")])],{}, {handRoles:{Left:"bow",Right:"string"}});assert.equal(x.groups.find(g=>g.role==="bow").sampleCount,1);assert.equal(x.groups.find(g=>g.role==="string").sampleCount,1);});
test("normalizes hand-to-face distances by face width",()=>{const x=analyzeHandRoleTimeline([frame(0)],{}, {handRoles:{Right:"string"}});assert.ok(Number.isFinite(x.samples[0].values.wristToEyeHeadWidths));});
test("manual phase intervals override automatic phases",()=>{const x=analyzeHandRoleTimeline([frame(0),frame(100,"follow_through")],{anchor:{frameStart:1,frameEnd:1}},{handRoles:{Right:"string"}});assert.equal(x.samples[1].phaseKey,"anchor");assert.equal(x.samples[1].phaseSource,"manual");});
test("records release style and warns for trigger release",()=>{const x=analyzeHandRoleTimeline([frame(0)],{}, {handRoles:{Right:"string"},releaseStyle:"trigger"});assert.match(x.limitations.at(-1),/apertura de dedos no se interpreta/);});
test("ignores invalid timestamps and low confidence hands",()=>{const low=hand();low.confidence=.1;const x=analyzeHandRoleTimeline([frame(0),frame(100,"preparation",[low]),frame(100)],{}, {handRoles:{Right:"string"}});assert.equal(x.samples.length,1);});

test("classifies imported video hand metrics in before during and after phases",()=>{
 const frames=[frame(0),frame(100),frame(200)];
 const x=analyzeHandRoleTimeline(frames,{phases:{
  before:{frameStart:0,frameEnd:0},
  during:{frameStart:1,frameEnd:1},
  after:{frameStart:2,frameEnd:2}
 }},{handRoles:{Right:"string"}});
 assert.deepEqual(x.samples.map(sample=>sample.phaseKey),["before","during","after"]);
 assert.deepEqual(x.groups[0].phases.map(item=>item.key),["before","during","after"]);
});
