import test from "node:test";
import assert from "node:assert/strict";
import { validateAthleteSplitIsolation, validateCaptureFingerprintIsolation, validateSessionEventIsolation, validateSequenceLinkIntegrity, validateCaptureTimeBounds, validateSequenceVideoIntegrity } from "../src/dataset-split.js";
import {
  buildTemporalWindows,
  comparePhaseAnnotations,
  validatePhaseAdjudication,
  archiveAdjudicationRevision
} from "../src/temporal-dataset.js";

const phases = ["preparation","elevation","opening","anchor","aim","release","followThrough"];
const makeFrames = count => Array.from({length:count},(_,i)=>({timestampMs:i*100,videoTimeMs:i*100}));
const makeNormalized = count => ({
  frames:Array.from({length:count},()=>({
    status:"normalized",
    landmarks:Array.from({length:33},()=>({x:0.5,y:0.5,z:0,visibility:1}))
  }))
});
const makeAdjudicatedSequence = () => {
  const approved = Object.fromEntries(phases.map((phase,i)=>[phase,{frameStart:i*3,frameEnd:i*3+1}]));
  return {
    id:"seq-1",athleteId:"athlete-1",bow:"recurvo",cameraView:"lateral-left",
    frames:makeFrames(40),
    phaseIntervals:{phases:{preparation:{frameStart:30,frameEnd:31}}},
    phaseAdjudication:{phases:approved,approvedBy:"coach-1",decision:"adjudicated"}
  };
};

test("temporal windows preserve original frame indices and masks",()=>{
  const sequence={id:"s",frames:makeFrames(12),phaseIntervals:{phases:{preparation:{frameStart:2,frameEnd:5}}}};
  const result=buildTemporalWindows(sequence,makeNormalized(12),{windowSize:8,stride:4});
  assert.equal(result.status,"ready");
  assert.deepEqual(result.windows.map(w=>[w.frameStart,w.frameEnd]),[[0,7],[4,11]]);
  assert.equal(result.windows[0].frames[2].label,"preparation");
  assert.equal(result.windows[0].frames[0].labelMask,false);
  assert.equal(result.windows[1].frames[0].frameIndex,4);
});

test("adjudicated windows use only coach-approved labels",()=>{
  const sequence=makeAdjudicatedSequence();
  const result=buildTemporalWindows(sequence,makeNormalized(40),{windowSize:32,stride:16,labelSource:"adjudicated"});
  assert.equal(result.status,"ready");
  assert.equal(result.labelSource,"adjudicated");
  assert.equal(result.windows[0].frames[0].label,"preparation");
  assert.equal(result.windows[0].frames[30].label,null);
  assert.equal(result.windows[0].frames[31].label,null);
});

test("adjudicated export blocks incomplete approvals",()=>{
  const sequence=makeAdjudicatedSequence();
  delete sequence.phaseAdjudication.phases.release;
  const result=buildTemporalWindows(sequence,makeNormalized(40),{windowSize:32,stride:16,labelSource:"adjudicated"});
  assert.equal(validatePhaseAdjudication(sequence).status,"partial");
  assert.equal(result.status,"blocked");
  assert.ok(result.errors.includes("adjudication-not-complete"));
});

test("adjudication rejects overlapping and unknown phase intervals",()=>{
  const sequence=makeAdjudicatedSequence();
  sequence.phaseAdjudication.phases.elevation.frameStart=1;
  sequence.phaseAdjudication.phases.extra={frameStart:25,frameEnd:26};
  const report=validatePhaseAdjudication(sequence);
  assert.equal(report.status,"blocked");
  assert.ok(report.errors.some(x=>x.startsWith("overlapping-intervals:")));
  assert.ok(report.errors.includes("unknown-phase:extra"));
});

test("annotator comparison calculates inclusive IoU and boundary deltas",()=>{
  const result=comparePhaseAnnotations(
    {preparation:{frameStart:0,frameEnd:9}},
    {preparation:{frameStart:5,frameEnd:14}},
    20
  );
  assert.equal(result.status,"compared");
  assert.equal(result.phases[0].intersection,5);
  assert.equal(result.phases[0].union,15);
  assert.equal(result.phases[0].iou,0.3333);
  assert.equal(result.phases[0].startDelta,5);
  assert.equal(result.phases[0].endDelta,5);
});


test("archives prior adjudication decisions without mutating the previous record",()=>{
  const previous={phases:{preparation:{frameStart:0,frameEnd:2}},approvedBy:"coach-a",decision:"adjudicated",revision:1,history:[]};
  const next={phases:{preparation:{frameStart:1,frameEnd:3}},approvedBy:"coach-b",decision:"consensus"};
  const result=archiveAdjudicationRevision(previous,next);
  assert.equal(previous.history.length,0);
  assert.equal(result.revision,2);
  assert.equal(result.history.length,1);
  assert.equal(result.history[0].approvedBy,"coach-a");
  assert.deepEqual(result.phases,next.phases);
});

test("initial adjudication starts revision one without a fake history entry",()=>{
  const result=archiveAdjudicationRevision(null,{phases:{},approvedBy:"coach-a",decision:"adjudicated"});
  assert.equal(result.revision,1);
  assert.deepEqual(result.history,[]);
});


test("archives a chain of adjudication revisions in chronological order",()=>{
  const first=archiveAdjudicationRevision(null,{phases:{preparation:{frameStart:0,frameEnd:1}},approvedBy:"coach-a",decision:"adjudicated"});
  const second=archiveAdjudicationRevision(first,{phases:{preparation:{frameStart:1,frameEnd:2}},approvedBy:"coach-b",decision:"adjudicated"});
  const third=archiveAdjudicationRevision(second,{phases:{preparation:{frameStart:2,frameEnd:3}},approvedBy:"coach-c",decision:"consensus"});
  assert.equal(third.revision,3);
  assert.deepEqual(third.history.map(item=>item.approvedBy),["coach-a","coach-b"]);
  assert.equal(third.approvedBy,"coach-c");
});


test("caps adjudication history at fifty archived revisions",()=>{
  let current=null;
  for(let i=0;i<55;i++)current=archiveAdjudicationRevision(current,{phases:{preparation:{frameStart:i,frameEnd:i}},approvedBy:"coach-"+i,decision:"adjudicated"});
  assert.equal(current.revision,55);
  assert.equal(current.history.length,50);
  assert.equal(current.history[0].approvedBy,"coach-4");
  assert.equal(current.history.at(-1).approvedBy,"coach-53");
});


test("blocks sequences whose athlete profile belongs to another split",()=>{
 const athletes=[{id:"a1",bow:"recurvo",datasetSplit:"train"},{id:"a2",bow:"recurvo",datasetSplit:"test"}];
 const sequences=[{id:"s1",athleteId:"a1",bow:"recurvo"},{id:"s2",athleteId:"a2",bow:"recurvo"}];
 const report=validateAthleteSplitIsolation(sequences,athletes,"train","recurvo");
 assert.equal(report.status,"blocked");
 assert.ok(report.issues.includes("athlete-partition-mismatch:a2:test"));
});

test("blocks unknown athlete references and duplicate sequence identifiers",()=>{
 const sequences=[{id:"same",athleteId:"missing",bow:"recurvo"},{id:"same",athleteId:"a1",bow:"recurvo"}];
 const report=validateAthleteSplitIsolation(sequences,[{id:"a1",bow:"recurvo",datasetSplit:"train"}],"train","recurvo");
 assert.ok(report.issues.includes("unknown-athlete:missing"));
 assert.ok(report.issues.includes("duplicate-sequence-id:same"));
});

test("warns when a partition has fewer than two athlete profiles",()=>{
 const report=validateAthleteSplitIsolation([{id:"s1",athleteId:"a1",bow:"recurvo"}],[{id:"a1",bow:"recurvo",datasetSplit:"validation"}],"validation","recurvo");
 assert.equal(report.status,"review");
 assert.ok(report.warnings.includes("fewer-than-two-athletes-for-generalization-check"));
});


test("blocks duplicate athlete profile identifiers",()=>{
 const report=validateAthleteSplitIsolation([{id:"s1",athleteId:"a1",bow:"recurvo"}],[{id:"a1",bow:"recurvo",datasetSplit:"train"},{id:"a1",bow:"recurvo",datasetSplit:"train"}],"train","recurvo");
 assert.ok(report.issues.includes("duplicate-athlete-profile-id:a1"));
});

test("blocks manually grouped profiles for one archer when split across partitions",()=>{
 const athletes=[{id:"a1",bow:"recurvo",datasetSplit:"train",athleteIdentityGroupId:"person-1"},{id:"a2",bow:"recurvo",datasetSplit:"test",athleteIdentityGroupId:"person-1"}];
 const report=validateAthleteSplitIsolation([{id:"s1",athleteId:"a1",bow:"recurvo"}],athletes,"train","recurvo");
 assert.equal(report.status,"blocked");
 assert.ok(report.issues.includes("identity-group-split-across-partitions:person-1:test,train"));
});

test("does not flag one identity group assigned consistently to one partition",()=>{
 const athletes=[{id:"a1",bow:"recurvo",datasetSplit:"train",athleteIdentityGroupId:"person-1"},{id:"a2",bow:"recurvo",datasetSplit:"train",athleteIdentityGroupId:"person-1"}];
 const report=validateAthleteSplitIsolation([{id:"s1",athleteId:"a1",bow:"recurvo"},{id:"s2",athleteId:"a2",bow:"recurvo"}],athletes,"train","recurvo");
 assert.equal(report.issues.length,0);
});


test("checks identity-group leakage across bow modalities",()=>{
 const athletes=[{id:"recurvo",bow:"recurvo",datasetSplit:"train",athleteIdentityGroupId:"person-2"},{id:"compuesto",bow:"compuesto",datasetSplit:"test",athleteIdentityGroupId:"person-2"}];
 const report=validateAthleteSplitIsolation([{id:"s1",athleteId:"recurvo",bow:"recurvo"}],athletes,"train","recurvo");
 assert.ok(report.issues.includes("identity-group-split-across-partitions:person-2:test,train"));
});


test("blocks exact duplicate video fingerprints across dataset partitions",()=>{
 const athletes=[{id:"a1",datasetSplit:"train"},{id:"a2",datasetSplit:"test"}];
 const sequences=[{id:"s1",athleteId:"a1",videoPresent:true,videoSha256:"abc123"},{id:"s2",athleteId:"a2",videoPresent:true,videoSha256:"ABC123"}];
 const report=validateCaptureFingerprintIsolation(sequences,athletes);
 assert.equal(report.status,"blocked");
 assert.ok(report.issues.includes("duplicate-video-across-partitions:abc123:test,train"));
});

test("warns when a stored video has no fingerprint",()=>{
 const report=validateCaptureFingerprintIsolation([{id:"s1",athleteId:"a1",videoPresent:true,videoSha256:null}],[{id:"a1",datasetSplit:"train"}]);
 assert.equal(report.status,"review");
 assert.equal(report.videosWithoutFingerprint,1);
});

test("allows duplicate video files within the same partition",()=>{
 const athletes=[{id:"a1",datasetSplit:"train"},{id:"a2",datasetSplit:"train"}];
 const report=validateCaptureFingerprintIsolation([{id:"s1",athleteId:"a1",videoPresent:true,videoSha256:"same"},{id:"s2",athleteId:"a2",videoPresent:true,videoSha256:"same"}],athletes);
 assert.equal(report.issues.length,0);
});


test("blocks one manually grouped training event split across athletes partitions",()=>{
 const athletes=[{id:"a1",datasetSplit:"train"},{id:"a2",datasetSplit:"test"}];
 const sessions=[{id:"ss1",athleteId:"a1",eventGroupId:"event-1"},{id:"ss2",athleteId:"a2",eventGroupId:"event-1"}];
 const sequences=[{id:"q1",athleteId:"a1",sessionId:"ss1"},{id:"q2",athleteId:"a2",sessionId:"ss2"}];
 const report=validateSessionEventIsolation(sequences,sessions,athletes);
 assert.equal(report.status,"blocked");
 assert.ok(report.issues.includes("event-group-split-across-partitions:event-1:test,train"));
});

test("warns when a session has no manually assigned event group",()=>{
 const report=validateSessionEventIsolation([{id:"q1",athleteId:"a1",sessionId:"ss1"}],[{id:"ss1",athleteId:"a1"}],[{id:"a1",datasetSplit:"train"}]);
 assert.equal(report.status,"review");
 assert.ok(report.warnings.includes("sessions-without-event-group:1"));
});

test("blocks a sequence linked to a session owned by another athlete",()=>{
 const report=validateSessionEventIsolation([{id:"q1",athleteId:"a1",sessionId:"ss1"}],[{id:"ss1",athleteId:"a2",eventGroupId:"event-2"}],[{id:"a1",datasetSplit:"train"},{id:"a2",datasetSplit:"train"}]);
 assert.ok(report.issues.includes("session-athlete-mismatch:q1"));
});


test("validates sequence, athlete, session and shot references",()=>{
 const athletes=[{id:"a1",bow:"recurvo"}];
 const sessions=[{id:"ss1",athleteId:"a1",bow:"recurvo"}];
 const shots=[{id:"sh1",athleteId:"a1",sessionId:"ss1"}];
 const valid=validateSequenceLinkIntegrity([{id:"q1",athleteId:"a1",sessionId:"ss1",shotId:"sh1",bow:"recurvo"}],sessions,shots,athletes);
 assert.equal(valid.status,"review");
 assert.ok(valid.warnings.includes("sequence-shot-link-method-legacy-or-unspecified:q1"));
 assert.equal(valid.linkedShots,1);
});

test("warns for legacy shot links without manual-link metadata",()=>{
 const report=validateSequenceLinkIntegrity([{id:"q1",athleteId:"a1",sessionId:"ss1",shotId:"sh1",bow:"recurvo"}],[{id:"ss1",athleteId:"a1",bow:"recurvo"}],[{id:"sh1",athleteId:"a1",sessionId:"ss1"}],[{id:"a1",bow:"recurvo"}]);
 assert.ok(report.warnings.includes("sequence-shot-link-method-legacy-or-unspecified:q1"));
});

test("accepts explicit manual shot-link metadata and multiple views of one shot",()=>{
 const sequences=[{id:"q1",athleteId:"a1",sessionId:"ss1",shotId:"sh1",shotLinkMethod:"manual",shotLinkedAt:"2026-01-02T10:00:00Z",bow:"recurvo"},{id:"q2",athleteId:"a1",sessionId:"ss1",shotId:"sh1",shotLinkMethod:"manual",shotLinkedAt:"2026-01-02T10:00:01Z",bow:"recurvo"}];
 const report=validateSequenceLinkIntegrity(sequences,[{id:"ss1",athleteId:"a1",bow:"recurvo"}],[{id:"sh1",athleteId:"a1",sessionId:"ss1"}],[{id:"a1",bow:"recurvo"}]);
 assert.equal(report.status,"clear");
 assert.equal(report.linkedShots,2);
});

test("blocks a sequence linked to a shot from another session",()=>{
 const athletes=[{id:"a1",bow:"recurvo"}];
 const sessions=[{id:"ss1",athleteId:"a1",bow:"recurvo"},{id:"ss2",athleteId:"a1",bow:"recurvo"}];
 const shots=[{id:"sh1",athleteId:"a1",sessionId:"ss2"}];
 const report=validateSequenceLinkIntegrity([{id:"q1",athleteId:"a1",sessionId:"ss1",shotId:"sh1",bow:"recurvo"}],sessions,shots,athletes);
 assert.ok(report.issues.includes("sequence-shot-session-mismatch:q1"));
});

test("blocks a shot whose athlete differs from its session owner",()=>{
 const report=validateSequenceLinkIntegrity([],[{id:"ss1",athleteId:"a1",bow:"recurvo"}],[{id:"sh1",athleteId:"a2",sessionId:"ss1"}],[{id:"a1",bow:"recurvo"},{id:"a2",bow:"compuesto"}]);
 assert.ok(report.issues.includes("shot-session-athlete-mismatch:sh1"));
});


test("blocks capture time bounds whose end precedes start",()=>{
 const report=validateCaptureTimeBounds([{id:"q1",captureStartedAt:"2026-01-02T10:00:00Z",captureEndedAt:"2026-01-02T09:59:00Z"}]);
 assert.equal(report.status,"blocked");
 assert.ok(report.issues.includes("capture-end-before-start:q1"));
});

test("warns for legacy sequences without wall-clock capture bounds",()=>{
 const report=validateCaptureTimeBounds([{id:"legacy"}]);
 assert.equal(report.status,"review");
 assert.equal(report.untimedSequences,1);
});

test("accepts valid capture bounds and checks capturedAt is inside them",()=>{
 const valid=validateCaptureTimeBounds([{id:"q1",captureStartedAt:"2026-01-02T10:00:00Z",captureEndedAt:"2026-01-02T10:00:10Z",capturedAt:"2026-01-02T10:00:05Z"}]);
 assert.equal(valid.status,"clear");
 const outside=validateCaptureTimeBounds([{id:"q2",captureStartedAt:"2026-01-02T10:00:00Z",captureEndedAt:"2026-01-02T10:00:10Z",capturedAt:"2026-01-02T10:00:15Z"}]);
 assert.ok(outside.warnings.includes("captured-at-outside-capture-window:q2"));
});


test("blocks orphaned video records and videos assigned to another athlete",()=>{
 const sequences=[{id:"q1",athleteId:"a1"}];
 const athletes=[{id:"a1"},{id:"a2"}];
 const videos=[
  {sequenceId:"missing",athleteId:"a1",blob:new Blob(["x"])},
  {sequenceId:"q1",athleteId:"a2",blob:new Blob(["x"])}
 ];
 const report=validateSequenceVideoIntegrity(sequences,videos,athletes);
 assert.equal(report.status,"blocked");
 assert.ok(report.issues.includes("orphan-video-record:missing"));
 assert.ok(report.issues.includes("video-athlete-mismatch:q1"));
});

test("blocks video records without a valid blob or with malformed SHA-256",()=>{
 const report=validateSequenceVideoIntegrity(
  [{id:"q1",athleteId:"a1"}],
  [{sequenceId:"q1",athleteId:"a1",blob:null,videoSha256:"not-a-sha256"}],
  [{id:"a1"}]
 );
 assert.equal(report.status,"blocked");
 assert.ok(report.issues.includes("video-record-missing-or-invalid-blob:q1"));
 assert.ok(report.issues.includes("video-fingerprint-invalid:q1"));
});

test("warns about missing fingerprints while accepting a valid local video blob",()=>{
 const report=validateSequenceVideoIntegrity(
  [{id:"q1",athleteId:"a1"}],
  [{sequenceId:"q1",athleteId:"a1",blob:new Blob(["video"])}],
  [{id:"a1"}]
 );
 assert.equal(report.status,"review");
 assert.equal(report.validVideoCount,1);
 assert.ok(report.warnings.includes("videos-without-sha256-fingerprint:1"));
});

test("accepts matching sequence, athlete, blob and SHA-256 metadata",()=>{
 const report=validateSequenceVideoIntegrity(
  [{id:"q1",athleteId:"a1"}],
  [{sequenceId:"q1",athleteId:"a1",blob:new Blob(["video"]),videoSha256:"a".repeat(64)}],
  [{id:"a1"}]
 );
 assert.equal(report.status,"clear");
 assert.equal(report.validVideoCount,1);
});


test("imported video phases flow into temporal windows without changing manual review phases",()=>{
 const sequence={
  id:"video-seq",athleteId:"archer-1",bow:"compuesto",cameraView:"lateral-left",
  frames:makeFrames(12),
  phaseIntervals:{phases:{
   before:{frameStart:0,frameEnd:2},
   during:{frameStart:4,frameEnd:6},
   after:{frameStart:8,frameEnd:10}
  }},
  videoShotTiming:{phaseFrameCoverage:{before:3,during:3,after:3}}
 };
 const result=buildTemporalWindows(sequence,makeNormalized(12),{windowSize:12,stride:12});
 assert.equal(result.status,"ready");
 assert.deepEqual(result.windows[0].frames.map(frame=>frame.label),[
  "before","before","before",null,"during","during","during",null,"after","after","after",null
 ]);
 assert.equal(result.windows[0].labelledFrameCount,9);
 assert.equal(result.windows[0].unlabelledFrameCount,3);
 assert.equal(result.annotationScope,"primary-annotator-raw-inclusive-frame-intervals-only");
});

test("empty imported video phases stay unlabelled instead of creating synthetic intervals",()=>{
 const sequence={
  id:"video-empty-phase",frames:makeFrames(8),
  phaseIntervals:{phases:{
   before:{frameStart:0,frameEnd:1},
   after:{frameStart:6,frameEnd:7}
  }},
  videoShotTiming:{phaseFrameCoverage:{before:2,during:0,after:2}}
 };
 const result=buildTemporalWindows(sequence,makeNormalized(8),{windowSize:8,stride:8});
 assert.equal(result.status,"ready");
 assert.deepEqual(result.windows[0].frames.map(frame=>frame.label),[
  "before","before",null,null,null,null,"after","after"
 ]);
 assert.equal(result.windows[0].labelledFrameCount,4);
});

test("coach adjudication remains limited to the seven manual review phases for imported videos",()=>{
 const sequence={
  id:"video-adjudication",frames:makeFrames(40),
  phaseIntervals:{phases:{
   before:{frameStart:0,frameEnd:4},
   during:{frameStart:15,frameEnd:19},
   after:{frameStart:30,frameEnd:34}
  }},
  phaseAdjudication:{
   phases:Object.fromEntries(phases.map((phase,index)=>[phase,{frameStart:index*3,frameEnd:index*3+1}])),
   approvedBy:"coach-video",decision:"adjudicated"
  }
 };
 const report=validatePhaseAdjudication(sequence);
 assert.equal(report.status,"complete");
 const result=buildTemporalWindows(sequence,makeNormalized(40),{windowSize:32,stride:16,labelSource:"adjudicated"});
 assert.equal(result.status,"ready");
 assert.equal(result.windows[0].frames[0].label,"preparation");
 assert.equal(result.windows[0].frames[15].label,"elevation");
 assert.equal(result.windows[0].frames[30].label,"followThrough");
 assert.equal(result.windows[0].frames[5].label,null);
});
