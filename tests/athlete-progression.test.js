import test from "node:test";
import assert from "node:assert/strict";
import {analyzeAthleteProgression} from "../src/athlete-progression.js";
const setup={distanceCm:400,cameraHeightCm:120,downTiltDeg:5,framing:"full-body"};
const frame=(value,confidence=.9)=>({metrics:{quality:"usable",metrics:{leftElbowAngle:{value,confidence},headPitchAngle:{value:12,confidence}}}});
const session=(n,extra={})=>({id:"s"+n,athleteId:"a1",startedAt:new Date(Date.UTC(2026,0,n)).toISOString(),...extra});
const sequence=(n,sessionId,values,extra={})=>({id:"q"+n,athleteId:"a1",sessionId,bow:"recurvo",cameraView:"lateral-left",cameraFacingMode:"environment",captureSetup:setup,frames:values.map(v=>frame(v)),...extra});
test("builds robust progression with one median per sequence and per session",()=>{
 const sessions=[session(1),session(2),session(3)];
 const sequences=[sequence(1,"s1",[10,11,12]),sequence(2,"s1",[12,13,14]),sequence(3,"s2",[14,15,16]),sequence(4,"s2",[16,17,18]),sequence(5,"s3",[18,19,20]),sequence(6,"s3",[20,21,22])];
 const r=analyzeAthleteProgression(sequences,sessions);
 assert.equal(r.status,"ready");const m=r.groups[0].metrics.find(x=>x.key==="leftElbowAngle");
 assert.equal(m.sessionCount,3);assert.equal(m.first,12);assert.equal(m.last,20);assert.equal(m.delta,8);assert.equal(m.slopePer30Days,120);
});
test("reports two-session change but does not estimate a trend",()=>{
 const r=analyzeAthleteProgression([sequence(1,"s1",[10,11,12]),sequence(2,"s2",[13,14,15])],[session(1),session(2)]);
 assert.equal(r.status,"two-session-change");assert.equal(r.groups[0].metrics[0].slopePer30Days,null);
});
test("does not mix camera, setup, bow or hand-role configurations",()=>{
 const sessions=[session(1),session(2),session(3)];
 const seqs=[sequence(1,"s1",[1,2,3]),sequence(2,"s2",[2,3,4]),sequence(3,"s3",[3,4,5]),sequence(4,"s1",[1,2,3],{cameraView:"frontal"}),sequence(5,"s2",[2,3,4],{bow:"compuesto"}),sequence(6,"s3",[3,4,5],{captureSetup:{...setup,distanceCm:500}})];
 const r=analyzeAthleteProgression(seqs,sessions,{handRoleCalibration:{Left:"bow",Right:"string",releaseStyle:"fingers"}});
 assert.equal(r.groups.length,4);assert.equal(r.eligibleGroupCount,1);
});
test("marks missing or incomplete capture setup as unconfirmed",()=>{
 const seqs=[1,2,3].map(n=>sequence(n,"s"+n,[n,n+1,n+2],{captureSetup:null}));
 const r=analyzeAthleteProgression(seqs,[session(1),session(2),session(3)]);
 assert.equal(r.status,"capture-setup-unconfirmed");assert.equal(r.groups[0].status,"capture-setup-unconfirmed");
});
test("requires a minimum of three sessions for robust slope",()=>{
 const r=analyzeAthleteProgression([sequence(1,"s1",[1,2,3]),sequence(2,"s2",[2,3,4])],[session(1),session(2)],{minSessions:2});
 assert.equal(r.groups[0].metrics[0].slopePer30Days,null);
});
test("excludes orphan and cross-athlete session links",()=>{
 const r=analyzeAthleteProgression([sequence(1,"missing",[1,2,3]),sequence(2,"s2",[1,2,3])],[session(2,{athleteId:"other"})]);
 assert.equal(r.excludedCount,2);assert.equal(r.status,"no-compatible-sequences");
});
test("requires three confident samples inside each sequence",()=>{
 const seq=sequence(1,"s1",[1,2,3]);seq.frames=[frame(1),frame(2,.2),frame(3,.2)];
 const r=analyzeAthleteProgression([seq,sequence(2,"s2",[2,3,4]),sequence(3,"s3",[3,4,5])],[session(1),session(2),session(3)]);
 const m=r.groups[0].metrics.find(x=>x.key==="leftElbowAngle");assert.equal(m.sessionCount,2);
});
test("does not estimate slope when dates are identical",()=>{
 const sessions=[session(1),session(1,{id:"s2"})];
 const r=analyzeAthleteProgression([sequence(1,"s1",[1,2,3]),sequence(2,"s2",[2,3,4])],sessions);
 assert.equal(r.groups[0].metrics[0].slopePer30Days,null);
});

test("does not mix longitudinal sessions captured with front and rear cameras",()=>{
 const sessions=[session(1),session(2),session(3)];
 const sequences=[sequence(1,"s1",[1,2,3]),sequence(2,"s2",[2,3,4]),sequence(3,"s3",[3,4,5]),sequence(4,"s1",[10,11,12],{cameraFacingMode:"user"}),sequence(5,"s2",[11,12,13],{cameraFacingMode:"user"}),sequence(6,"s3",[12,13,14],{cameraFacingMode:"user"})];
 const r=analyzeAthleteProgression(sequences,sessions);
 assert.equal(r.groups.length,2);assert.deepEqual(r.groups.map(g=>g.cameraFacingMode).sort(),["environment","user"]);
 assert.equal(r.eligibleGroupCount,2);
});
