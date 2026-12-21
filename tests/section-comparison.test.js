import test from "node:test";
import assert from "node:assert/strict";
import { buildSectionComparison, buildPhaseTrajectories, buildPhaseReferenceDeviation } from "../src/section-comparison.js";
const frame=(phase,value)=>({phase:{phase},metrics:{quality:"usable",metrics:{leftElbowAngle:{value,confidence:.9}}}});
const seq=(id,view="lateral-left",values=[30,32])=>({id,athleteId:"a",bow:"recurvo",cameraView:view,captureSetup:{distanceCm:300,cameraHeightCm:120,downTiltDeg:0,framing:"full-body"},frames:[frame("before",values[0]),frame("during",values[1])]});
test("compara medianas por video y separa perspectivas",()=>{const r=buildSectionComparison([seq("s1"),seq("s2","lateral-left",[40,42]),seq("s3","frontal")],{phase:"before"});assert.equal(r.status,"ready");assert.equal(r.groups.length,1);const g=r.groups.find(x=>x.cameraView==="lateral-left");assert.equal(g.videos.length,2);assert.equal(g.metrics[0].min,30);assert.equal(g.metrics[0].max,40);});
test("descarta métricas de baja confianza sin inventar datos",()=>{const s=seq("s1");s.frames=[{phase:{phase:"before"},metrics:{quality:"usable",metrics:{leftElbowAngle:{value:55,confidence:.2}}}}];const r=buildSectionComparison([s],{phase:"before"});assert.equal(r.status,"insufficient-data");assert.equal(r.groups.length,0);});
test("no mezcla configuraciones de captura distintas",()=>{const a=seq("a"),b=seq("b");b.captureSetup.distanceCm=450;const r=buildSectionComparison([a,b]);assert.equal(r.groups.length,0);});
test("alinea temporalmente una fase y produce curvas comparables",()=>{
 const make=(id,values)=>({id,athleteId:"a",bow:"recurvo",cameraView:"lateral-left",captureSetup:{distanceCm:300,cameraHeightCm:120,downTiltDeg:0,framing:"full-body"},phaseIntervals:{phases:{during:{frameStart:0,frameEnd:values.length-1}}},frames:values.map(value=>({metrics:{quality:"usable",metrics:{leftElbowAngle:{value,confidence:.9}}}}))});
 const r=buildPhaseTrajectories([make("a",[10,20,30,40]),make("b",[20,30,40,50])],{phase:"during",points:5});
 assert.equal(r.status,"ready");assert.equal(r.groups[0].metrics[0].videoCount,2);assert.equal(r.groups[0].metrics[0].mean[0],15);assert.equal(r.groups[0].metrics[0].mean[4],45);
});
test("no genera trayectoria con menos de tres muestras válidas",()=>{
 const s={id:"a",athleteId:"a",bow:"recurvo",frames:[{metrics:{metrics:{leftElbowAngle:{value:1,confidence:.9}}}},{metrics:{metrics:{leftElbowAngle:{value:2,confidence:.9}}}}]};
 assert.equal(buildPhaseTrajectories([s]).status,"insufficient-data");
});
test("compara tracks temporales reales contra una referencia elegida",()=>{
 const group={metrics:[{name:"leftElbowAngle",tracks:[{sequenceId:"ref",values:[10,20,30]},{sequenceId:"near",values:[12,18,31]},{sequenceId:"far",values:[20,30,40]}]}]};
 const r=buildPhaseReferenceDeviation(group,"leftElbowAngle","ref");
 assert.equal(r.status,"ready");assert.equal(r.comparisons[0].sequenceId,"near");
 assert.ok(Math.abs(r.comparisons[0].meanAbsoluteDeviation-5/3)<1e-9);
 assert.equal(r.comparisons[0].maxAbsoluteDeviation,2);assert.equal(r.comparisons[1].meanAbsoluteDeviation,10);
});
test("no selecciona una referencia inexistente",()=>{assert.equal(buildPhaseReferenceDeviation({metrics:[{name:"leftElbowAngle",tracks:[]}]},"leftElbowAngle","missing").status,"reference-unavailable");});

test("conserva unidades y no mezcla curvas de unidades incompatibles",()=>{
 const make=(id,unit,values)=>({id,bow:"recurvo",cameraView:"lateral-left",captureSetup:{distanceCm:300,cameraHeightCm:120,downTiltDeg:0,framing:"full-body"},phaseIntervals:{phases:{during:{frameStart:0,frameEnd:values.length-1}}},frames:values.map(value=>({metrics:{quality:"usable",metrics:{leftElbowAngle:{value,unit,confidence:.9}}}}))});
 const result=buildPhaseTrajectories([make("degrees","deg",[10,20,30]),make("other","rad",[1,2,3]),make("degrees-2","deg",[15,25,35])],{phase:"during",points:5});
 assert.equal(result.status,"ready");
 assert.equal(result.groups[0].metrics.length,1);
 assert.equal(result.groups[0].metrics[0].unit,"deg");
 assert.equal(result.groups[0].metrics[0].videoCount,2);
});
test("excluye del resumen por video métricas con unidades inconsistentes",()=>{
 const a=seq("a"),b=seq("b");
 a.frames.forEach(frame=>frame.metrics.metrics.leftElbowAngle.unit="deg");
 b.frames.forEach(frame=>frame.metrics.metrics.leftElbowAngle.unit="rad");
 const result=buildSectionComparison([a,b]);
 assert.equal(result.status,"insufficient-data");
});

test("integra métricas de manos y dedos sin mezclar unidades",()=>{
 const make=(id,offset)=>({id,athleteId:"a",bow:"recurvo",cameraView:"lateral-left",captureSetup:{distanceCm:300,cameraHeightCm:120,downTiltDeg:0,framing:"full-body"},phaseIntervals:{phases:{during:{frameStart:0,frameEnd:2}}},frames:[0,1,2].map(()=>({hands:[{handedness:"Right",confidence:.9,metrics:{fingerJointAngles:{index:145+offset},thumbIndexTipDistance:.12+offset/100,indexMiddleTipDistance:.08,wristToMiddleMcpDistance:.2}}]}))});
 const result=buildSectionComparison([make("a",0),make("b",5)],{phase:"during"});
 assert.equal(result.status,"ready");
 const flex=result.groups[0].metrics.find(item=>item.name==="rightHand.indexFlexionAngle");
 const distance=result.groups[0].metrics.find(item=>item.name==="rightHand.thumbIndexTipDistance");
 assert.equal(flex.unit,"deg");
 assert.equal(distance.unit,"normalized-3d-distance");
 assert.equal(flex.videoCount,2);
});
test("genera trayectorias de dedos solo con dos secuencias y muestras confiables",()=>{
 const make=(id,offset)=>({id,bow:"recurvo",cameraView:"lateral-left",phaseIntervals:{phases:{during:{frameStart:0,frameEnd:2}}},frames:[0,1,2].map(()=>({hands:[{handedness:"Left",confidence:.9,metrics:{fingerJointAngles:{middle:140+offset}}}]}))});
 const result=buildPhaseTrajectories([make("a",0),make("b",5)],{phase:"during",points:5});
 assert.equal(result.status,"ready");
 assert.equal(result.groups[0].metrics[0].name,"leftHand.middleFlexionAngle");
 assert.equal(result.groups[0].metrics[0].unit,"deg");
});
