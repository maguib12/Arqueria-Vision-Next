import test from "node:test";
import assert from "node:assert/strict";
import { loadBowEquipmentDetector, equipmentModelAvailabilityError } from "../src/equipment-model-loader.js";

const manifest = { modelId: "compound-v1", version: "1.0.0", bow: "compuesto", modelFile: "weights.onnx",
  input: { colorSpace: "RGB", boxCoordinates: "normalized-xyxy" }, classes: [{ id: 0, component: "string" }] };
const response = (body, ok = true, status = 200) => ({ ok, status, json: async () => body });

test("bloquea la carga cuando no existe el manifiesto", async () => {
  await assert.rejects(() => loadBowEquipmentDetector({ bow: "compuesto", fetchImpl: async () => response({}, false, 404), runtimeFactory: async () => ({ detect: async () => [] }) }), /no instalado/);
});
test("requiere un runtime real y manifiesto de la modalidad seleccionada", async () => {
  await assert.rejects(() => loadBowEquipmentDetector({ bow: "compuesto", fetchImpl: async () => response(manifest) }), /runtime de inferencia/);
  await assert.rejects(() => loadBowEquipmentDetector({ bow: "recurvo", fetchImpl: async () => response(manifest), runtimeFactory: async () => ({ detect: async () => [] }) }), /model-modality-mismatch/);
});
test("entrega al runtime el archivo del modelo y devuelve detector validado", async () => {
  let runtimeArgs;
  const detector = await loadBowEquipmentDetector({ bow: "compuesto", baseUrl: "https://example.test/models/equipment",
    fetchImpl: async url => { assert.equal(url, "https://example.test/models/equipment/compuesto/manifest.json"); return response(manifest); },
    runtimeFactory: async args => { runtimeArgs = args; return { detect: async () => [] }; } });
  assert.equal(runtimeArgs.modelUrl, "https://example.test/models/equipment/compuesto/weights.onnx");
  assert.equal(detector.bow, "compuesto");
});
test("rechaza rutas de pesos inseguras y no habilita inferencia", async () => {
  await assert.rejects(() => loadBowEquipmentDetector({ bow: "compuesto", fetchImpl: async () => response({ ...manifest, modelFile: "../other.onnx" }), runtimeFactory: async () => ({ detect: async () => [] }) }), /archivo de modelo/);
  const state = equipmentModelAvailabilityError(new Error("sin pesos"));
  assert.equal(state.detectionsEnabled, false);
  assert.match(state.policy, /fail-closed/);
});
