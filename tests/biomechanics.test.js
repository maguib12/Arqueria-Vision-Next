import test from "node:test";
import assert from "node:assert/strict";
import { calculatePoseMetrics } from "../src/biomechanics.js";

function pose({leftShoulderY=.3,rightShoulderY=.32,leftHipY=.62,rightHipY=.63}={}){
 const points=Array.from({length:33},()=>({x:.5,y:.5,z:0,visibility:0}));
 points[11]={x:.38,y:leftShoulderY,z:0,visibility:.95};
 points[12]={x:.62,y:rightShoulderY,z:0,visibility:.95};
 points[23]={x:.42,y:leftHipY,z:0,visibility:.95};
 points[24]={x:.58,y:rightHipY,z:0,visibility:.95};
 points[13]={x:.3,y:.42,z:0,visibility:.95};points[14]={x:.7,y:.44,z:0,visibility:.95};
 points[15]={x:.25,y:.5,z:0,visibility:.95};points[16]={x:.75,y:.52,z:0,visibility:.95};
 points[2]={x:.46,y:.18,z:0,visibility:.95};points[5]={x:.54,y:.18,z:0,visibility:.95};
 return points;
}

test("calcula elevación relativa de ambos hombros respecto a pelvis",()=>{
 const result=calculatePoseMetrics(pose(),"frontal",{bowSide:"left"});
 assert.equal(result.quality,"usable");
 assert.ok(Number.isFinite(result.metrics.leftShoulderRelativeHeight.value));
 assert.ok(Number.isFinite(result.metrics.rightShoulderRelativeHeight.value));
 assert.ok(Number.isFinite(result.metrics.shoulderMidpointToPelvisHeight.value));
});

test("identifica específicamente hombro del arco y lo compara con hombro de cuerda",()=>{
 const result=calculatePoseMetrics(pose({leftShoulderY:.27,rightShoulderY:.34}),"frontal",{bowSide:"left"});
 assert.ok(result.metrics.bowShoulderElevationVsStringShoulder.value>0);
 assert.ok(Number.isFinite(result.metrics.bowShoulderHeightRelativeToPelvis.value));
});

test("no informa métricas relativas si faltan puntos de pelvis",()=>{
 const points=pose();points[23].visibility=.1;points[24].visibility=.1;
 const result=calculatePoseMetrics(points,"frontal",{bowSide:"left"});
 assert.equal(result.metrics.leftShoulderRelativeHeight,undefined);
 assert.equal(result.metrics.bowShoulderHeightRelativeToPelvis,undefined);
});
