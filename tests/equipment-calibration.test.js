import test from "node:test";
import assert from "node:assert/strict";
import {createPlanarScaleCalibration,measureCalibratedDistance} from "../src/equipment-calibration.js";
const base={bow:"recurvo",view:"lateral-left",frameWidth:1920,frameHeight:1080,
 referenceStart:{x:.1,y:.5},referenceEnd:{x:.2,y:.5},knownLengthMm:100,referencePlane:"plano del arco",uncertaintyMm:1};
test("calibra escala planar usando referencia conocida",()=>{
 const c=createPlanarScaleCalibration(base);
 assert.ok(Math.abs(c.mmPerPixel-100/192)<1e-9);
 const m=measureCalibratedDistance({start:{x:.2,y:.5},end:{x:.3,y:.5},calibration:c,bow:"recurvo",view:"lateral-left",frameWidth:1920,frameHeight:1080});
 assert.ok(Math.abs(m.millimeters-100)<1e-8);
 assert.equal(m.dimension,"2D-planar");
});
test("rechaza referencia pequeña o inválida",()=>{
 assert.throws(()=>createPlanarScaleCalibration({...base,referenceEnd:{x:.101,y:.5}}),/pocos píxeles/);
 assert.throws(()=>createPlanarScaleCalibration({...base,bow:"otro"}),/Modalidad/);
});
test("no reutiliza calibración de otra modalidad, vista o resolución",()=>{
 const c=createPlanarScaleCalibration(base);
 assert.throws(()=>measureCalibratedDistance({start:base.referenceStart,end:base.referenceEnd,calibration:c,bow:"compuesto",view:"lateral-left",frameWidth:1920,frameHeight:1080}),/no corresponde/);
 assert.throws(()=>measureCalibratedDistance({start:base.referenceStart,end:base.referenceEnd,calibration:c,bow:"recurvo",view:"frontal",frameWidth:1920,frameHeight:1080}),/no corresponde/);
});
