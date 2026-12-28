import test from "node:test";
import assert from "node:assert/strict";
import { summarizeEquipmentModelProgress } from "../src/equipment-model-progress.js";
import { createEquipmentAnnotation } from "../src/equipment-annotation-dataset.js";

const annotation = (component, status = "approved", athleteId = "archer-1") => {
  const endpoints = component === "upperLimb" ? ["upper-tip", "limb-root"] : component === "lowerLimb" ? ["limb-root", "lower-tip"] : component === "arrow" ? ["arrow-nock", "arrow-tip"] : ["upper-tip", "lower-tip"];
  return createEquipmentAnnotation({
  bow: "recurvo", athleteId, sequenceId: "sequence-" + athleteId, frameIndex: 1, timestampMs: 10,
  view: "lateral-left", image: { id: "image-" + component + "-" + athleteId, width: 1280, height: 720 },
  annotatorId: "coach", status,
  objects: [{ id: "object-" + component + "-" + athleteId, class: component,
    box: { x1: .1, y1: .1, x2: .8, y2: .8 },
    keypoints: [{ name: endpoints[0], x: .2, y: .2, visibility: "visible" }, { name: endpoints[1], x: .7, y: .7, visibility: "visible" }] }]
  });
};

test("inicia en cero sin etiquetas aprobadas y nunca afirma entrenamiento sin pesos y runtime", () => {
  const result = summarizeEquipmentModelProgress([], "recurvo");
  assert.equal(result.dataPreparationPercent, 0);
  assert.equal(result.trainingProgressPercent, 0);
  assert.equal(result.modelReady, false);
  assert.equal(result.weightsInstalled, false);
});

test("cuenta solo objetos aprobados y aplica metas mayores a componentes finos", () => {
  const result = summarizeEquipmentModelProgress([
    annotation("string"), annotation("string", "draft", "archer-2"), annotation("upperLimb")
  ], "recurvo");
  assert.equal(result.approvedSamples, 2);
  assert.equal(result.classes.find(item => item.key === "string").target, 500);
  assert.equal(result.classes.find(item => item.key === "upperLimb").target, 200);
  assert.equal(result.trainingProgressPercent, 0);
});

test("no confunde preparación de datos con precisión ni habilita modelo por completar etiquetas", () => {
  const result = summarizeEquipmentModelProgress([], "recurvo", { weightsInstalled: false, runtimeInstalled: true });
  assert.equal(result.modelReady, false);
  assert.equal(result.trainingProgressPercent, 0);
  assert.match(result.note, /No mide precisión/);
});

test("rechaza modalidad desconocida", () => {
  assert.throws(() => summarizeEquipmentModelProgress([], "tradicional"), /Modalidad/);
});

test("recomienda componentes sin muestras y diversidad de atletas y perspectivas", () => {
  const result = summarizeEquipmentModelProgress([annotation("string")], "recurvo");
  assert.ok(result.recommendations.some(item => item.key === "upperLimb" && item.priority === "alta"));
  assert.ok(result.recommendations.some(item => item.key === "string" && item.message.includes("diversidad")));
  assert.ok(result.recommendations.some(item => item.key === "string" && item.message.includes("perspectivas")));
});
