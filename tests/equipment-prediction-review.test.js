import test from "node:test";
import assert from "node:assert/strict";
import {createEquipmentPredictionReview,summarizeEquipmentPredictionReviews} from "../src/equipment-prediction-review.js";
const prediction=(id="p1",cls="string",confidence=.87)=>({id,class:cls,confidence,athleteId:"a1",sequenceId:"s1",frameIndex:4,box:{x1:.1,y1:.2,x2:.3,y2:.4}});
test("creates a human review for a real prediction",()=>{
 const row=createEquipmentPredictionReview(prediction(),{bow:"recurvo",reviewerId:"coach",decision:"correct"});
 assert.equal(row.decision,"correct");assert.equal(row.predictedClass,"string");
});
test("requires valid decision, modality class, confidence and reviewer",()=>{
 assert.throws(()=>createEquipmentPredictionReview(prediction(),{bow:"recurvo",reviewerId:"coach",decision:"maybe"}),/Calificación/);
 assert.throws(()=>createEquipmentPredictionReview(prediction("p2","upperCam"),{bow:"recurvo",reviewerId:"coach",decision:"correct"}),/modalidad/);
 assert.throws(()=>createEquipmentPredictionReview(prediction("p3","string",1.5),{bow:"recurvo",reviewerId:"coach",decision:"correct"}),/Confianza/);
});
test("summarizes reviewed accuracy by class and excludes uncertain decisions",()=>{
 const rows=[
 createEquipmentPredictionReview(prediction("p1"),{bow:"recurvo",reviewerId:"coach",decision:"correct"}),
 createEquipmentPredictionReview(prediction("p2"),{bow:"recurvo",reviewerId:"coach",decision:"incorrect",correctedClass:"upperLimb"}),
 createEquipmentPredictionReview(prediction("p3"),{bow:"recurvo",reviewerId:"coach",decision:"uncertain"})
 ];
 const summary=summarizeEquipmentPredictionReviews(rows,{bow:"recurvo"});
 assert.equal(summary.total,3);assert.equal(summary.reviewedAccuracy,.5);
 assert.equal(summary.perClass.string.correct,1);assert.equal(summary.perClass.string.incorrect,1);
 assert.equal(summary.perClass.string.uncertain,1);
});
