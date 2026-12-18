import test from "node:test";
import assert from "node:assert/strict";
import { assessVideoPoseSynchronization } from "../src/video-sync.js";

const makeSequence=(times=[0,100,200])=>({
 id:"seq-1",videoPresent:true,
 frames:times.map((videoTimeMs,index)=>({timestampMs:5000+index*100,videoTimeMs}))
});
const makeVideo=(durationMs=300)=>({blob:new Blob(["video"]),durationMs});

test("accepts a stable pose-to-video clock offset within video duration",()=>{
 const report=assessVideoPoseSynchronization(makeSequence(),makeVideo());
 assert.equal(report.status,"clear");
 assert.equal(report.pairedFrameCount,3);
 assert.equal(report.medianClockOffsetMs,5000);
});

test("blocks a sequence marked as having video when its video record is missing",()=>{
 const report=assessVideoPoseSynchronization(makeSequence(),null);
 assert.equal(report.status,"blocked");
 assert.ok(report.issues.includes("video-record-missing"));
});

test("does not require video for legacy pose-only captures",()=>{
 const report=assessVideoPoseSynchronization({...makeSequence(),videoPresent:false},null);
 assert.equal(report.status,"not-applicable");
});

test("blocks pose timestamps that extend beyond the recorded video",()=>{
 const report=assessVideoPoseSynchronization(makeSequence([0,100,900]),makeVideo(300));
 assert.equal(report.status,"blocked");
 assert.ok(report.issues.includes("pose-timeline-exceeds-video-duration"));
});

test("blocks non-monotonic video-relative timestamps",()=>{
 const sequence=makeSequence([0,200,100]);
 const report=assessVideoPoseSynchronization(sequence,makeVideo(300));
 assert.equal(report.status,"blocked");
 assert.ok(report.issues.includes("video-times-not-monotonic"));
});

test("warns when the pose and video clocks do not maintain a stable offset",()=>{
 const sequence={id:"seq-1",videoPresent:true,frames:[
  {timestampMs:5000,videoTimeMs:0},
  {timestampMs:5100,videoTimeMs:100},
  {timestampMs:5200,videoTimeMs:130}
 ]};
 const report=assessVideoPoseSynchronization(sequence,makeVideo(300));
 assert.equal(report.status,"review");
 assert.ok(report.warnings.includes("pose-video-clock-offset-varies"));
});

test("warns when legacy frames do not contain video-relative timestamps",()=>{
 const sequence={id:"seq-1",videoPresent:true,frames:[
  {timestampMs:5000},{timestampMs:5100}
 ]};
 const report=assessVideoPoseSynchronization(sequence,makeVideo(300));
 assert.equal(report.status,"review");
 assert.ok(report.warnings.includes("video-pose-time-pairs-unavailable"));
});

test("blocks an empty or invalid video blob",()=>{
 const report=assessVideoPoseSynchronization(makeSequence(),{blob:new Blob([]),durationMs:300});
 assert.equal(report.status,"blocked");
 assert.ok(report.issues.includes("video-blob-missing-or-empty"));
});
