import test from "node:test";
import assert from "node:assert/strict";
import {createEquipmentAnnotation,validateEquipmentAnnotation,buildEquipmentTrainingExport,findNearestSequenceFrameIndex} from "../src/equipment-annotation-dataset.js";
const make=(bow="recurvo",status="approved")=>createEquipmentAnnotation({bow,athleteId:"ath-1",sequenceId:"seq-1",frameIndex:12,timestampMs:400,view:"lateral-left",
 image:{id:"frame-12",width:1920,height:1080},annotatorId:"coach-1",status,
 objects:[{id:"obj-1",class:"string",box:{x1:.2,y1:.1,x2:.8,y2:.9},keypoints:[{name:"nock",x:.3,y:.4,visibility:"visible"},{name:"tip",x:.7,y:.6,visibility:"visible"}]}]});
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
 assert.deepEqual(payload.classes,["string","upperLimb","lowerLimb","grip","stabilizer","sight"]);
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
