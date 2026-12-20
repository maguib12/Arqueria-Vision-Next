import test from "node:test";
import assert from "node:assert/strict";
import { BowEquipmentDetector, validateEquipmentDetectorManifest } from "../src/bow-equipment-detector.js";

const manifest = bow => ({
  modelId: "test-weights-001", version: "0.1.0", bow,
  input: { colorSpace: "RGB", boxCoordinates: "normalized-xyxy" },
  classes: [{ id: 0, component: "string" }, { id: 1, component: "sight" }]
});
const frame = { width: 1920, height: 1080, data: {} };
const prediction = (overrides = {}) => ({
  classId: 0, confidence: 0.95,
  box: { x1: 0.1, y1: 0.2, x2: 0.4, y2: 0.8 },
  anchors: [{ x: 0.12, y: 0.22 }, { x: 0.38, y: 0.78 }],
  ...overrides
});

test("el manifiesto exige modalidad, versión, formato y clases válidas", () => {
  assert.equal(validateEquipmentDetectorManifest(manifest("recurvo"), "recurvo").valid, true);
  assert.ok(validateEquipmentDetectorManifest(manifest("recurvo"), "compuesto").errors.includes("model-modality-mismatch"));
  const invalid = manifest("recurvo"); invalid.classes.push({ id: 0, component: "grip" });
  assert.ok(validateEquipmentDetectorManifest(invalid, "recurvo").errors.includes("duplicate-model-class-id"));
});
test("no permite crear detector sin runtime de inferencia", () => {
  assert.throws(() => new BowEquipmentDetector({ bow: "recurvo", manifest: manifest("recurvo") }), /runtime real/);
});
test("convierte predicciones válidas en detecciones compatibles con tracker y marca origen", async () => {
  const detector = new BowEquipmentDetector({ bow: "recurvo", manifest: manifest("recurvo"), runtime: { detect: async () => [prediction()] } });
  const result = await detector.detect(frame);
  assert.equal(result.detections.length, 1);
  assert.equal(result.detections[0].component, "string");
  assert.equal(result.detections[0].source, "model-inference");
  assert.equal(result.detections[0].modelId, "test-weights-001");
});
test("rechaza clase desconocida, baja confianza, caja y anclajes inválidos", async () => {
  const detector = new BowEquipmentDetector({ bow: "compuesto", manifest: manifest("compuesto"), runtime: { detect: async () => [
    prediction({ classId: 99 }), prediction({ confidence: 0.1 }),
    prediction({ box: { x1: 0.8, y1: 0.2, x2: 0.1, y2: 0.9 } }),
    prediction({ anchors: [{ x: 2, y: 0 }, { x: 0.2, y: 0.4 }] })
  ] } });
  const result = await detector.detect(frame);
  assert.equal(result.detections.length, 0);
  assert.equal(result.rejectedCount, 4);
});
test("rechaza frames inválidos y salidas no estructuradas del runtime", async () => {
  const detector = new BowEquipmentDetector({ bow: "recurvo", manifest: manifest("recurvo"), runtime: { detect: async () => ({}) } });
  await assert.rejects(() => detector.detect({ width: 0, height: 10 }), /Frame de imagen inválido/);
  await assert.rejects(() => detector.detect(frame), /arreglo de predicciones/);
});
