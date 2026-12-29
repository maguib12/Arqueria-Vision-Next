import {webcrypto} from "node:crypto";
import test from "node:test";
import assert from "node:assert/strict";
import {createEquipmentAnnotation,validateEquipmentAnnotation,buildEquipmentTrainingExport,buildEquipmentTrainingPackage,buildEquipmentQuarantinePackage,findNearestSequenceFrameIndex,findNearestSequenceFrame,auditEquipmentDataset,auditSequenceIntegrity,auditAnnotationGeometry,EQUIPMENT_CLASSES,verifySourceVideoProvenance} from "../src/equipment-annotation-dataset.js";
const make=(bow="recurvo",status="approved")=>createEquipmentAnnotation({bow,athleteId:"ath-1",sequenceId:"seq-1",frameIndex:12,timestampMs:400,view:"lateral-left",
 image:{id:"frame-12",width:1920,height:1080},annotatorId:"coach-1",status,
 objects:[{id:"obj-1",class:"string",box:{x1:.2,y1:.1,x2:.8,y2:.9},keypoints:[{name:"upper-tip",x:.3,y:.4,visibility:"visible"},{name:"lower-tip",x:.7,y:.6,visibility:"visible"}]}]});
test("verifies source video bytes against stored and sequence SHA-256 before export",async()=>{
 const bytes=new TextEncoder().encode("original-video-bytes");
 const digest=await webcrypto.subtle.digest("SHA-256",bytes);
 const hash=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,"0")).join("");
 const video={videoSha256:hash,blob:new Blob([bytes])};
 assert.equal(await verifySourceVideoProvenance({videoSha256:hash},video,webcrypto),hash);
 assert.equal(await verifySourceVideoProvenance({videoSha256:"f".repeat(64)},video,webcrypto),null);
 assert.equal(await verifySourceVideoProvenance({videoSha256:hash},{...video,blob:new Blob(["tampered"])},webcrypto),null);
 assert.equal(await verifySourceVideoProvenance({videoSha256:hash},{...video,videoSha256:"f".repeat(64)},webcrypto),null);
 assert.equal(await verifySourceVideoProvenance({videoSha256:hash},{...video,blob:null},webcrypto),null);
});
test("accepts normalized human-reviewed annotation",()=>{
 const a=make();assert.equal(validateEquipmentAnnotation(a).status,"ready");
});
test("blocks invalid boxes, modality classes and missing keypoints",()=>{
 const a=make();a.objects[0].box={x1:.9,y1:.1,x2:.2,y2:.8};
 assert.equal(validateEquipmentAnnotation(a).status,"blocked");
 a.objects[0].box={x1:.1,y1:.1,x2:.9,y2:.9};a.objects[0].class="cam";
 assert.ok(validateEquipmentAnnotation(a).errors.some(x=>x.includes("class-not-allowed")));
});
test("exports only approved annotations and separates bow modality",()=>{
 const recurve=make("recurvo"),compound=make("compuesto");
 const payload=buildEquipmentTrainingExport([recurve,compound],{bow:"recurvo",partition:"train"});
 assert.equal(payload.annotations.length,1);assert.equal(payload.annotations[0].bow,"recurvo");
 assert.deepEqual(payload.classes,EQUIPMENT_CLASSES.recurvo);
});
test("does not export draft labels as ground truth",()=>{
 const draft=make("compuesto","draft");
 const payload=buildEquipmentTrainingExport([draft],{bow:"compuesto",partition:"validation"});
 assert.equal(payload.annotations.length,0);assert.equal(payload.manifest.reviewRequiredCount,1);
});

test("rejects keypoints outside normalized frame and duplicate object ids",()=>{
 const a=make();a.objects[0].keypoints[0].x=1.2;
 assert.ok(validateEquipmentAnnotation(a).errors.some(x=>x.startsWith("invalid-keypoint")));
 const b=make();b.objects.push({...b.objects[0]});
 assert.ok(validateEquipmentAnnotation(b).errors.includes("missing-or-duplicate-object-id"));
});
test("approved annotations validate as ready only with valid keypoints",()=>{
 const a=make("recurvo","approved");
 assert.equal(validateEquipmentAnnotation(a).status,"ready");
 a.objects[0].keypoints=[];
 assert.ok(validateEquipmentAnnotation(a).errors.some(x=>x.startsWith("insufficient-keypoints")));
});

test("rejects duplicate keypoint names within one object",()=>{
 const a=make();a.objects[0].keypoints[1].name=a.objects[0].keypoints[0].name;
 assert.ok(validateEquipmentAnnotation(a).errors.some(x=>x.startsWith("duplicate-keypoint-name")));
});

test("maps video-relative time to pose frames using the first pose timestamp as origin",()=>{
 const frames=[{timestampMs:82000},{timestampMs:82100},{timestampMs:82200},{timestampMs:82300}];
 assert.equal(findNearestSequenceFrameIndex(frames,0),0);
 assert.equal(findNearestSequenceFrameIndex(frames,145),1);
 assert.equal(findNearestSequenceFrameIndex(frames,260),3);
});
test("returns null when sequence timestamps cannot be mapped",()=>{
 assert.equal(findNearestSequenceFrameIndex([],100),null);
 assert.equal(findNearestSequenceFrameIndex([{timestampMs:NaN}],100),null);
 assert.equal(findNearestSequenceFrameIndex([{timestampMs:10}],-1),null);
});

test("audits approved component coverage and detects athlete split leakage",()=>{
 const first=make("recurvo"); first.datasetPartition="train";
 const second=make("recurvo"); second.id="ann-second"; second.datasetPartition="validation"; second.objects[0].id="obj-second"; second.sequenceId="seq-2";
 const report=auditEquipmentDataset([first,second],{bow:"recurvo"});
 assert.equal(report.annotationCount,2);
 assert.equal(report.approvedAnnotationCount,2);
 assert.equal(report.classes.string.approvedObjects,2);
 assert.equal(report.classes.string.athleteCount,1);
 assert.equal(report.partitionLeakage.length,1);
 assert.equal(report.trainingReadiness,"blocked");
});
test("dataset audit reports empty modality without inventing coverage",()=>{
 const report=auditEquipmentDataset([],{bow:"compuesto"});
 assert.equal(report.annotationCount,0);
 assert.equal(report.classes.cam,undefined);
 assert.equal(report.trainingReadiness,"empty");
});

test("recurvo y compuesto tienen taxonomías distintas y conservan clases heredadas",()=>{
 const recurve=make("recurvo"),compound=make("compuesto");
 assert.equal(validateEquipmentAnnotation(recurve).status,"ready");
 assert.equal(validateEquipmentAnnotation(compound).status,"ready");
 assert.ok(EQUIPMENT_CLASSES.recurvo.includes("stabilizer"));
 assert.ok(EQUIPMENT_CLASSES.compuesto.includes("upperCam"));
 assert.ok(EQUIPMENT_CLASSES.compuesto.includes("lowerCable"));
 assert.ok(!EQUIPMENT_CLASSES.recurvo.includes("upperCam"));
});

test("training package embeds original frame assets and links them by stable image id",()=>{
 const annotation=make("recurvo");
 annotation.image.assetDataUrl="data:image/jpeg;base64,/9j/4AAQ";
 const payload=buildEquipmentTrainingPackage([annotation],{bow:"recurvo",partition:"train"});
 assert.equal(payload.manifest.assetCount,1);
 assert.equal(payload.manifest.missingAssetCount,0);
 assert.equal(payload.assets[0].id,"frame-12");
 assert.equal(payload.annotations[0].image.assetId,"frame-12");
 assert.equal(payload.annotations[0].image.assetDataUrl,undefined);
});
test("training package reports missing image bytes instead of fabricating assets",()=>{
 const payload=buildEquipmentTrainingPackage([make("compuesto")],{bow:"compuesto",partition:"test"});
 assert.equal(payload.manifest.assetCount,0);
 assert.equal(payload.manifest.missingAssetCount,1);
 assert.deepEqual(payload.missingAssets,["frame-12"]);
});

test("incluye implementos específicos de recurvo y compuesto",()=>{
 assert.ok(EQUIPMENT_CLASSES.recurvo.includes("riser"));
 assert.ok(EQUIPMENT_CLASSES.recurvo.includes("arrow"));
 assert.ok(EQUIPMENT_CLASSES.recurvo.includes("clicker"));
 assert.ok(EQUIPMENT_CLASSES.recurvo.includes("plunger"));
 assert.ok(EQUIPMENT_CLASSES.recurvo.includes("fingerTab"));
 assert.ok(EQUIPMENT_CLASSES.compuesto.includes("upperCam"));
 assert.ok(EQUIPMENT_CLASSES.compuesto.includes("lowerCam"));
 assert.ok(EQUIPMENT_CLASSES.compuesto.includes("upperCable"));
 assert.ok(EQUIPMENT_CLASSES.compuesto.includes("lowerCable"));
 assert.ok(EQUIPMENT_CLASSES.compuesto.includes("peepSight"));
 assert.ok(EQUIPMENT_CLASSES.compuesto.includes("dLoop"));
 assert.ok(EQUIPMENT_CLASSES.compuesto.includes("releaseAid"));
 assert.ok(EQUIPMENT_CLASSES.compuesto.includes("cableSlide"));
 assert.ok(EQUIPMENT_CLASSES.compuesto.includes("idlerWheel"));
 assert.ok(EQUIPMENT_CLASSES.compuesto.includes("limbBolt"));
 assert.ok(!EQUIPMENT_CLASSES.recurvo.includes("upperCam"));
});

test("auditor cuenta anotaciones únicas por clase y detecta clases sin muestras",()=>{
 const first=make("recurvo"); first.datasetPartition="train";
 first.objects.push({...first.objects[0],id:"obj-2",class:"riser"});
 const report=auditEquipmentDataset([first],{bow:"recurvo"});
 assert.equal(report.classes.string.approvedObjects,1);
 assert.equal(report.classes.string.approvedAnnotations,1);
 assert.equal(report.classes.riser.approvedAnnotations,1);
 assert.equal(report.partitionCounts.train,1);
 assert.ok(report.missingTrainingClasses.includes("upperLimb"));
 assert.equal(report.trainingReadiness,"needs-curation");
});
test("auditor no cuenta dos objetos de la misma clase como dos anotaciones",()=>{
 const first=make("compuesto"); first.datasetPartition="train";
 first.objects.push({...first.objects[0],id:"obj-2"});
 const report=auditEquipmentDataset([first],{bow:"compuesto"});
 assert.equal(report.classes.string.approvedObjects,2);
 assert.equal(report.classes.string.approvedAnnotations,1);
});


test("training package links annotation to verified source-video fingerprint without embedding video",()=>{
 const annotation=make("recurvo");annotation.image.assetDataUrl="data:image/jpeg;base64,/9j/4AAQ";
 const hash="a".repeat(64);
 const payload=buildEquipmentTrainingPackage([annotation],{bow:"recurvo",partition:"train",sourceVideos:[{sequenceId:"seq-1",athleteId:"ath-1",videoSha256:hash,mimeType:"video/mp4",size:4096,durationMs:12000}]});
 assert.equal(payload.manifest.sourceVideoCount,1);assert.equal(payload.manifest.missingSourceVideoCount,0);
 assert.deepEqual(payload.annotations[0].sourceVideo,{id:"sha256:"+hash,sha256:hash,mimeType:"video/mp4",size:4096,durationMs:12000});
 assert.equal(JSON.stringify(payload).includes("blobDataUrl"),false);
 assert.equal(JSON.stringify(payload).includes("filePath"),false);
});
test("training package refuses source-video provenance with wrong athlete or invalid hash",()=>{
 const annotation=make("compuesto");
 const payload=buildEquipmentTrainingPackage([annotation],{bow:"compuesto",partition:"test",sourceVideos:[{sequenceId:"seq-1",athleteId:"ath-other",videoSha256:"not-a-hash"}]});
 assert.equal(payload.manifest.sourceVideoCount,0);assert.equal(payload.manifest.missingSourceVideoCount,1);
 assert.deepEqual(payload.missingSourceVideos,[annotation.id]);
 assert.equal(payload.annotations[0].sourceVideo,null);
});

test("quarantine package defers train validation and test split to external video-session pipeline",()=>{
 const annotation=make("recurvo");annotation.image.assetDataUrl="data:image/jpeg;base64,/9j/4AAQ";
 const hash="b".repeat(64);
 const payload=buildEquipmentQuarantinePackage([annotation],{bow:"recurvo",sourceVideos:[{sequenceId:"seq-1",athleteId:"ath-1",videoSha256:hash,mimeType:"video/mp4",size:4096,durationMs:12000}]});
 assert.equal(payload.partition,"quarantine");
 assert.equal(payload.splitUnit,"external-video-session");
 assert.equal(payload.annotations.length,1);
 assert.equal(payload.manifest.sourceVideoCount,1);
 assert.equal(Object.hasOwn(payload,"splitUnit")&&payload.splitUnit==="athlete",false);
});

test("source video lookup is isolated by sequence and athlete",()=>{
 const first=make("recurvo");first.athleteId="ath-1";
 const second=make("recurvo");second.id="ann-ath-2";second.athleteId="ath-2";second.objects[0].id="obj-ath-2";
 const hash1="c".repeat(64),hash2="d".repeat(64);
 const payload=buildEquipmentQuarantinePackage([first,second],{bow:"recurvo",sourceVideos:[
  {sequenceId:"seq-1",athleteId:"ath-1",videoSha256:hash1},
  {sequenceId:"seq-1",athleteId:"ath-2",videoSha256:hash2}
 ]});
 assert.equal(payload.manifest.sourceVideoCount,2);
 assert.equal(payload.annotations[0].sourceVideo.sha256,hash1);
 assert.equal(payload.annotations[1].sourceVideo.sha256,hash2);
});
test("three or more conflicting source-video records do not throw and remain unlinked",()=>{
 const annotation=make("compuesto"),hashes=["1","2","3"].map(char=>char.repeat(64));
 const payload=buildEquipmentQuarantinePackage([annotation],{bow:"compuesto",sourceVideos:hashes.map(videoSha256=>({sequenceId:"seq-1",athleteId:"ath-1",videoSha256}))});
 assert.equal(payload.manifest.sourceVideoCount,0);
 assert.equal(payload.manifest.missingSourceVideoCount,1);
 assert.equal(payload.annotations[0].sourceVideo,null);
});

test("conflicting hashes for the same sequence and athlete remain unlinked",()=>{
 const annotation=make("compuesto"),hash1="e".repeat(64),hash2="f".repeat(64);
 const payload=buildEquipmentQuarantinePackage([annotation],{bow:"compuesto",sourceVideos:[
  {sequenceId:"seq-1",athleteId:"ath-1",videoSha256:hash1},
  {sequenceId:"seq-1",athleteId:"ath-1",videoSha256:hash2}
 ]});
 assert.equal(payload.manifest.sourceVideoCount,0);
 assert.equal(payload.manifest.missingSourceVideoCount,1);
 assert.equal(payload.annotations[0].sourceVideo,null);
});
test("quarantine export is generated directly without assigning a training split",()=>{
 const annotation=make("recurvo");
 const payload=buildEquipmentQuarantinePackage([annotation],{bow:"recurvo"});
 assert.equal(payload.partition,"quarantine");
 assert.equal(payload.splitUnit,"external-video-session");
 assert.equal(payload.manifest.annotationCount,1);
});

test("quarantine export excludes approved annotations that still carry validation warnings",()=>{
 const annotation=make("recurvo");
 annotation.objects[0].occluded=true;
 const payload=buildEquipmentQuarantinePackage([annotation],{bow:"recurvo"});
 assert.equal(validateEquipmentAnnotation(annotation).status,"review");
 assert.equal(payload.annotations.length,0);
 assert.equal(payload.manifest.annotationCount,0);
 assert.equal(payload.manifest.reviewRequiredCount,1);
});


test("training package rejects reused image asset IDs with different frame bytes",()=>{
 const first=make("recurvo"),second=make("recurvo");
 second.id="ann-second";second.sequenceId="seq-2";second.image.assetDataUrl="data:image/jpeg;base64,/9j/DIFFERENT";
 first.image.assetDataUrl="data:image/jpeg;base64,/9j/4AAQ";
 assert.throws(()=>buildEquipmentTrainingPackage([first,second],{bow:"recurvo",partition:"quarantine"}),/Conflicto de imagen/);
});
test("training package deduplicates a repeated image asset ID only when bytes match",()=>{
 const first=make("recurvo"),second=make("recurvo");
 second.id="ann-second";second.sequenceId="seq-2";
 first.image.assetDataUrl="data:image/jpeg;base64,/9j/4AAQ";
 second.image.assetDataUrl=first.image.assetDataUrl;
 const payload=buildEquipmentTrainingPackage([first,second],{bow:"recurvo",partition:"quarantine"});
 assert.equal(payload.manifest.assetCount,1);
 assert.equal(payload.annotations.length,2);
});

test("nearest pose-frame mapping exposes temporal offset without hiding sparse matches",()=>{
 const frames=[{timestampMs:82000},{timestampMs:82100},{timestampMs:82200}];
 assert.deepEqual(findNearestSequenceFrame(frames,145),{index:1,deltaMs:45,relativeTimestampMs:100});
 assert.deepEqual(findNearestSequenceFrame(frames,900),{index:2,deltaMs:700,relativeTimestampMs:200});
 assert.equal(findNearestSequenceFrame(frames,-1),null);
});

test("sparse temporal frame mapping requires human confirmation before quarantine export",()=>{
 const annotation=make("recurvo");
 annotation.frameMapping={method:"nearest-pose-sample",deltaMs:700,relativePoseTimestampMs:200,reviewRequired:true};
 assert.equal(validateEquipmentAnnotation(annotation).status,"review");
 let payload=buildEquipmentQuarantinePackage([annotation],{bow:"recurvo"});
 assert.equal(payload.annotations.length,0);
 assert.equal(payload.manifest.reviewRequiredCount,1);
 annotation.frameMapping.reviewedAt="2026-12-28T00:00:00.000Z";
 annotation.frameMapping.reviewedBy="coach-1";
 assert.equal(validateEquipmentAnnotation(annotation).status,"ready");
 payload=buildEquipmentQuarantinePackage([annotation],{bow:"recurvo"});
 assert.equal(payload.annotations.length,1);
});

test("keypoints outside the normalized object box require review without being treated as invalid coordinates",()=>{
 const annotation=make("recurvo");
 annotation.objects[0].keypoints[0].x=0.1;
 const report=validateEquipmentAnnotation(annotation);
 assert.equal(report.status,"review");
 assert.ok(report.warnings.includes("keypoint-outside-object-box:obj-1:upper-tip"));
 assert.equal(report.errors.length,0);
});

test("dataset audit reports image dimensions, missing bytes, box-area bands and exact duplicate frames",()=>{
 const first=make("recurvo"),second=make("recurvo");
 second.id="ann-second";second.sequenceId="seq-2";second.image.id="frame-13";
 const shared="data:image/jpeg;base64,/9j/4AAQ";
 first.image.assetDataUrl=shared;second.image.assetDataUrl=shared;
 second.objects[0].id="obj-2";
 const third=make("recurvo");third.id="ann-third";third.sequenceId="seq-3";third.image.id="frame-14";
 const report=auditEquipmentDataset([first,second,third],{bow:"recurvo"});
 assert.equal(report.imageQuality.dimensionCount,3);
 assert.deepEqual(report.imageQuality.missingImageBytes,["ann-third"]);
 assert.equal(report.imageQuality.exactDuplicateContentGroups.length,1);
 assert.deepEqual(report.imageQuality.exactDuplicateContentGroups[0].annotationIds,[first.id,second.id]);
 assert.equal(report.imageQuality.boxAreaSummary.count,3);
 assert.equal(report.imageQuality.boxAreaSummary.max,0.48);
 assert.equal(report.imageQuality.boxAreaSummary.distribution.twentyPercentOrMore,3);
});

test("dataset audit summarizes temporal mapping gaps and human confirmations",()=>{
 const pending=make("recurvo");pending.id="ann-pending";pending.frameMapping={method:"nearest-pose-sample",deltaMs:220,relativePoseTimestampMs:500,reviewRequired:true};
 const reviewed=make("recurvo");reviewed.id="ann-reviewed";reviewed.sequenceId="seq-reviewed";reviewed.frameMapping={method:"nearest-pose-sample",deltaMs:40,relativePoseTimestampMs:600,reviewRequired:true,reviewedAt:"2026-12-28T00:00:00.000Z"};
 const unavailable=make("recurvo");unavailable.id="ann-unavailable";unavailable.sequenceId="seq-unavailable";unavailable.frameMapping={method:"unavailable",deltaMs:null,relativePoseTimestampMs:null,reviewRequired:true};
 const report=auditEquipmentDataset([pending,reviewed,unavailable],{bow:"recurvo"});
 assert.deepEqual(report.temporalMappingAudit,{mappedCount:3,unavailableCount:1,reviewPendingCount:2,reviewedCount:1,deltaCount:2,deltaMedianMs:130,deltaMaxMs:220});
});

test("sequence integrity audit detects timestamp disorder, gaps and video hash mismatch",()=>{
 const expected="a".repeat(64),actual="b".repeat(64);
 const report=auditSequenceIntegrity({id:"seq-check",videoSha256:expected,videoDurationMs:1200,sampleCount:4,frames:[{timestampMs:1000},{timestampMs:1100},{timestampMs:1100},{timestampMs:1600},{timestampMs:NaN}]},{videoRecord:{videoSha256:actual,durationMs:900,blob:{size:10}},gapThresholdMs:250});
 assert.equal(report.frameCount,5);
 assert.equal(report.sampleCountMismatch,true);
 assert.equal(report.durationDeltaMs,300);
 assert.ok(report.issues.includes("video-duration-mismatch"));
 assert.ok(report.issues.includes("sample-count-mismatch"));
 assert.equal(report.invalidTimestampCount,1);
 assert.equal(report.nonIncreasingCount,1);
 assert.equal(report.duplicateTimestampCount,1);
 assert.equal(report.largeGapCount,1);
 assert.equal(report.gapMaxMs,500);
 assert.equal(report.hashStatus,"mismatch");
 assert.ok(report.issues.includes("video-hash-mismatch"));
});
test("sequence integrity audit reports unverified hash without inventing a match",()=>{
 const report=auditSequenceIntegrity({id:"seq-no-hash",frames:[{timestampMs:0},{timestampMs:100}]});
 assert.equal(report.hashStatus,"unverified");
 assert.ok(report.issues.includes("missing-video-record"));
});
test("dataset audit summarizes endpoint warnings separately from blocked annotations",()=>{
 const annotation=make();
 annotation.objects[0].keypoints=[{name:"upper-tip",x:.3,y:.4,visibility:"visible"},{name:"other",x:.7,y:.6,visibility:"visible"}];
 const report=auditEquipmentDataset([annotation],{bow:"recurvo"});
 assert.equal(report.annotationQualityAudit.readyCount,0);
 assert.equal(report.annotationQualityAudit.reviewRequiredCount,1);
 assert.equal(report.annotationQualityAudit.blockedCount,0);
 assert.equal(report.annotationQualityAudit.warningCounts["missing-required-equipment-endpoints"],1);
});
test("required component endpoints are checked and missing endpoints require review",()=>{
 const annotation=make();
 annotation.objects[0].keypoints=[{name:"upper-tip",x:.3,y:.4,visibility:"visible"},{name:"other",x:.7,y:.6,visibility:"visible"}];
 const report=validateEquipmentAnnotation(annotation);
 assert.equal(report.status,"review");
 assert.ok(report.warnings.some(item=>item.startsWith("missing-required-equipment-endpoints:obj-1:lower-tip")));
});
test("all required endpoints present keeps annotation ready",()=>{
 const annotation=make();
 const report=validateEquipmentAnnotation(annotation);
 assert.equal(report.status,"ready");
});
test("geometry audit flags only near-identical boxes of the same class",()=>{
 const annotation=make();
 annotation.objects.push({id:"obj-duplicate",class:"string",box:{x1:.21,y1:.11,x2:.79,y2:.89},keypoints:[{name:"upper-tip",x:.31,y:.41,visibility:"visible"},{name:"lower-tip",x:.69,y:.59,visibility:"visible"}]});
 const report=auditAnnotationGeometry(annotation);
 assert.equal(report.duplicateLikeOverlapCount,1);
 assert.equal(report.duplicateLikeOverlaps[0].reason,"same-class-high-overlap");
 annotation.objects[1].class="riser";
 assert.equal(auditAnnotationGeometry(annotation).duplicateLikeOverlapCount,0);
});
test("dataset quality audit includes possible duplicate-object overlap summary",()=>{
 const annotation=make();
 annotation.objects.push({...annotation.objects[0],id:"obj-near-duplicate",box:{x1:.21,y1:.11,x2:.79,y2:.89}});
 const report=auditEquipmentDataset([annotation],{bow:"recurvo"});
 assert.equal(report.annotationQualityAudit.geometryAudit.duplicateLikeOverlapCount,1);
});


test("dataset audit reports class balance and camera-view coverage descriptively",()=>{
 const first=make("recurvo");first.datasetPartition="train";
 const second=make("recurvo");second.id="ann-lateral-right";second.sequenceId="seq-2";second.view="lateral-right";second.objects[0].id="obj-right";
 second.objects.push({...second.objects[0],id:"obj-riser",class:"riser"});
 const report=auditEquipmentDataset([first,second],{bow:"recurvo"});
 assert.equal(report.version,4);
 assert.equal(report.classBalance.classCount,16);
 assert.equal(report.classBalance.classesWithApprovedObjects,2);
 assert.equal(report.classBalance.classesWithoutApprovedObjects,14);
 assert.equal(report.classBalance.minApprovedObjects,0);
 assert.equal(report.classBalance.maxApprovedObjects,2);
 assert.equal(report.classBalance.maxToMinRatio,null);
 assert.equal(report.classBalance.ratioUnavailableReason,"Al menos una clase no tiene objetos aprobados");
 assert.equal(report.classes.string.viewCounts["lateral-left"],1);
 assert.equal(report.classes.string.viewCounts["lateral-right"],1);
 assert.equal(report.classes.string.athleteObjectCounts["ath-1"],2);
 assert.equal(report.classes.string.sequenceObjectCounts["seq-1"],1);
 assert.equal(report.classes.string.sequenceObjectCounts["seq-2"],1);
 assert.deepEqual(report.viewCoverage.missingViews,["frontal","superior"]);
 assert.equal(report.viewCoverage.counts["lateral-left"],1);
 assert.equal(report.viewCoverage.counts["lateral-right"],1);
});

test("dataset audit reports per-class view gaps, athlete-session coverage and small-object pixel bands",()=>{
 const first=make("recurvo");first.image.width=1000;first.image.height=800;first.datasetPartition="train";
 const second=make("recurvo");second.id="ann-small";second.sequenceId="seq-2";second.view="lateral-right";second.image.width=1000;second.image.height=800;
 second.objects[0].id="obj-small";second.objects[0].box={x1:.1,y1:.1,x2:.105,y2:.10625};second.objects[0].keypoints=[{name:"upper-tip",x:.101,y:.101,visibility:"visible"},{name:"lower-tip",x:.104,y:.105,visibility:"visible"}];
 const report=auditEquipmentDataset([first,second],{bow:"recurvo"});
 assert.equal(report.version,4);
 assert.deepEqual(report.perClassViewCoverage.string.presentViews,["lateral-left","lateral-right"]);
 assert.deepEqual(report.perClassViewCoverage.string.missingViews,["frontal","superior"]);
 assert.equal(report.athleteSessionStats.length,2);
 assert.equal(report.imageQuality.smallObjectAudit.measuredObjectCount,2);
 assert.equal(report.imageQuality.smallObjectAudit.bands.under8px,1);
 assert.equal(report.imageQuality.smallObjectAudit.examples[0].objectId,"obj-small");
});
