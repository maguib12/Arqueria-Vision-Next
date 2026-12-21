import test from "node:test";
import assert from "node:assert/strict";
import {PoseLandmarkSmoother} from "../src/pose-smoothing.js";
test("suaviza jitter con puntos de confianza alta",()=>{const f=new PoseLandmarkSmoother({minCutoff:1,beta:0});f.update([{x:.2,y:.3,z:0,visibility:.9}],0);const p=f.update([{x:.4,y:.3,z:0,visibility:.9}],33)[0];assert.ok(p.x>.2&&p.x<.4);});
test("no inventa ni filtra puntos de baja confianza",()=>{const f=new PoseLandmarkSmoother();const p={x:.7,y:.2,z:0,visibility:.1};assert.deepEqual(f.update([p],0)[0],p);});
test("reinicia filtro después de una discontinuidad temporal",()=>{const f=new PoseLandmarkSmoother({minCutoff:1,beta:0});f.update([{x:.2,y:.3,z:0,visibility:1}],0);assert.equal(f.update([{x:.8,y:.3,z:0,visibility:1}],800)[0].x,.8);});
test("rechaza parámetros e inputs inválidos",()=>{assert.throws(()=>new PoseLandmarkSmoother({minCutoff:0}),/inválidos/);assert.throws(()=>new PoseLandmarkSmoother().update([],NaN),/inválidos/);});
