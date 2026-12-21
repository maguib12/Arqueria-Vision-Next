import test from "node:test";
import assert from "node:assert/strict";
import "fake-indexeddb/auto";
import { BowEquipmentTracker, BowEquipmentDatabase, BOW_EQUIPMENT, createEquipmentSample } from "../src/bow-equipment-tracking.js";
const detection=(component,x=.2,confidence=.95)=>({component,confidence,
  box:{x1:x,y1:.2,x2:x+.1,y2:.5},
  anchors:[{x,y:.2,confidence},{x:x+.1,y:.5,confidence}]});
test("modalidades usan bases de datos físicamente separadas",()=>{
 assert.notEqual(BOW_EQUIPMENT.recurvo.database,BOW_EQUIPMENT.compuesto.database);
});
test("el rastreador identifica componentes y exige confianza y anclajes",()=>{
 const tracker=new BowEquipmentTracker("recurvo");
 const result=tracker.update({timestampMs:100,detections:[
  detection("string"),detection("upperLimb"),detection("lowerLimb"),
  detection("grip"),detection("stabilizer"),detection("longStabilizer"),detection("sideStabilizer"),detection("sight"),
  detection("grip",.5,.4)
 ]});
 assert.equal(result.quality,"partial");assert.equal(result.observedCount,8);
 assert.equal(result.components.grip.confidence,.95);
});
test("no inventa coordenadas cuando el componente queda ocluido",()=>{
 const tracker=new BowEquipmentTracker("compuesto");
 tracker.update({timestampMs:0,detections:[detection("string")]});
 const result=tracker.update({timestampMs:50,detections:[]});
 assert.equal(result.components.string.status,"occluded");
 assert.equal(result.components.string.box,null);
 assert.equal(result.quality,"insufficient");
});
test("suaviza seguimiento continuo sin reemplazar observación real",()=>{
 const tracker=new BowEquipmentTracker("recurvo",{smoothingAlpha:.5});
 tracker.update({timestampMs:0,detections:[detection("grip",.2)]});
 const result=tracker.update({timestampMs:100,detections:[detection("grip",.4)]});
 assert.equal(result.components.grip.continuous,true);
 assert.ok(Math.abs(result.components.grip.box.x1-.3)<1e-9);
 assert.equal(result.components.grip.observed,true);
});
test("rechaza mezcla de modalidad al guardar",async()=>{
 const db=new BowEquipmentDatabase("recurvo");
 await assert.rejects(()=>db.put({id:"x",bow:"compuesto"}),/mezclar modalidades/);
});
test("guarda y recupera muestras solo en la base de su modalidad",async()=>{
 const tracker=new BowEquipmentTracker("compuesto");
 const tracking=tracker.update({timestampMs:20,detections:[detection("sight")]});
 const sample=createEquipmentSample({bow:"compuesto",athleteId:"a1",sequenceId:"s1",
  timestampMs:20,frameWidth:1920,frameHeight:1080,view:"lateral-left",tracking});
 const compound=new BowEquipmentDatabase("compuesto"),recurve=new BowEquipmentDatabase("recurvo");
 await compound.put(sample);
 assert.equal((await compound.byAthlete("a1")).length,1);
 assert.equal((await recurve.byAthlete("a1")).length,0);
});

test("calcula eje geométrico en píxeles corrigiendo la relación de aspecto",()=>{
 const tracker=new BowEquipmentTracker("recurvo");
 const result=tracker.update({timestampMs:10,frameWidth:1920,frameHeight:1080,
  detections:[detection("string",.2)]});
 const geometry=result.components.string.geometry;
 assert.equal(geometry.method,"2d-principal-axis");
 assert.equal(geometry.frameWidth,1920);
 assert.equal(geometry.frameHeight,1080);
 assert.ok(geometry.lengthPx>0);
 assert.ok(Number.isFinite(geometry.angleDeg));
 assert.equal(geometry.units,"pixels; not physical dimensions");
});

test("tracking compound accepts cables and cams but recurvo rejects them",()=>{
 const compound=new BowEquipmentTracker("compuesto");
 const result=compound.update({timestampMs:10,detections:[detection("upperCable"),detection("lowerCable"),detection("upperCam"),detection("lowerCam")]});
 assert.equal(result.components.upperCable.observed,true);assert.equal(result.components.lowerCam.observed,true);
 const recurvo=new BowEquipmentTracker("recurvo");
 const rejected=recurvo.update({timestampMs:10,detections:[detection("upperCable"),detection("upperCam")]});
 assert.equal(rejected.observedCount,0);assert.equal(rejected.quality,"insufficient");
});

test("recurvo y compuesto exponen componentes propios de cada modalidad",()=>{
 assert.ok(BOW_EQUIPMENT.recurvo.components.clicker);
 assert.ok(BOW_EQUIPMENT.recurvo.components.plunger);
 assert.equal(BOW_EQUIPMENT.recurvo.components.upperCam,undefined);
 assert.ok(BOW_EQUIPMENT.compuesto.components.upperCam);
 assert.ok(BOW_EQUIPMENT.compuesto.components.lowerCam);
 assert.ok(BOW_EQUIPMENT.compuesto.components.peepSight);
 assert.ok(BOW_EQUIPMENT.compuesto.components.dLoop);
 assert.ok(BOW_EQUIPMENT.compuesto.components.releaseAid);
});
