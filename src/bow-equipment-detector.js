/**
 * Adapter contract for real bow-equipment detector runtimes.
 *
 * This module does not contain weights or perform image inference. A runtime
 * must be explicitly supplied and identify its model artifact and class map.
 * Its normalized predictions are validated before reaching BowEquipmentTracker.
 */
import { BOW_EQUIPMENT } from "./bow-equipment-tracking.js";

const VALID_BOWS = Object.freeze(["recurvo", "compuesto"]);
const finite = value => Number.isFinite(value);
const validBox = box => box && [box.x1, box.y1, box.x2, box.y2].every(finite) &&
  box.x1 >= 0 && box.y1 >= 0 && box.x2 <= 1 && box.y2 <= 1 &&
  box.x2 > box.x1 && box.y2 > box.y1;

export function validateEquipmentDetectorManifest(manifest, bow) {
  const errors = [];
  if (!VALID_BOWS.includes(bow)) errors.push("invalid-bow-modality");
  if (!manifest || typeof manifest !== "object") errors.push("missing-model-manifest");
  if (typeof manifest?.modelId !== "string" || !manifest.modelId.trim()) errors.push("missing-model-id");
  if (typeof manifest?.version !== "string" || !manifest.version.trim()) errors.push("missing-model-version");
  if (manifest?.bow !== bow) errors.push("model-modality-mismatch");
  if (manifest?.input?.colorSpace !== "RGB") errors.push("unsupported-input-color-space");
  if (manifest?.input?.boxCoordinates !== "normalized-xyxy") errors.push("unsupported-box-coordinate-format");
  if (!Array.isArray(manifest?.classes) || !manifest.classes.length) errors.push("missing-model-classes");
  else {
    const allowed = Object.keys(BOW_EQUIPMENT[bow]?.components || {});
    const names = new Set();
    for (const item of manifest.classes) {
      if (!item || typeof item.id !== "number" || !Number.isInteger(item.id) || item.id < 0 ||
          typeof item.component !== "string" || !allowed.includes(item.component)) {
        errors.push("invalid-model-class");
        continue;
      }
      if (names.has(item.id)) errors.push("duplicate-model-class-id");
      names.add(item.id);
    }
  }
  return { valid: errors.length === 0, errors };
}

export class BowEquipmentDetector {
  constructor({ bow, manifest, runtime, minConfidence = 0.5 }) {
    const validation = validateEquipmentDetectorManifest(manifest, bow);
    if (!validation.valid) throw new TypeError("Manifiesto del detector inválido: " + validation.errors.join(", "));
    if (!runtime || typeof runtime.detect !== "function") throw new TypeError("Se requiere un runtime real con método detect(frame).");
    if (!finite(minConfidence) || minConfidence < 0 || minConfidence > 1) throw new RangeError("Umbral de confianza inválido.");
    this.bow = bow;
    this.manifest = manifest;
    this.runtime = runtime;
    this.minConfidence = minConfidence;
    this.classMap = new Map(manifest.classes.map(item => [item.id, item.component]));
  }

  async detect(frame) {
    if (!frame || !finite(frame.width) || !finite(frame.height) || frame.width <= 0 || frame.height <= 0)
      throw new TypeError("Frame de imagen inválido.");
    const predictions = await this.runtime.detect(frame);
    if (!Array.isArray(predictions)) throw new TypeError("El runtime debe devolver un arreglo de predicciones.");
    const detections = [];
    const rejected = [];
    for (const prediction of predictions) {
      const component = this.classMap.get(prediction?.classId);
      if (!component) { rejected.push({ reason: "unknown-class-id" }); continue; }
      if (!finite(prediction.confidence) || prediction.confidence < this.minConfidence) {
        rejected.push({ reason: "confidence-below-threshold", classId: prediction.classId }); continue;
      }
      if (!validBox(prediction.box)) { rejected.push({ reason: "invalid-normalized-box", classId: prediction.classId }); continue; }
      if (!Array.isArray(prediction.anchors) || prediction.anchors.length < 2 ||
          prediction.anchors.some(point => !point || !finite(point.x) || !finite(point.y) ||
            point.x < 0 || point.x > 1 || point.y < 0 || point.y > 1)) {
        rejected.push({ reason: "invalid-anchors", classId: prediction.classId }); continue;
      }
      detections.push({
        component, confidence: prediction.confidence, box: { ...prediction.box },
        anchors: prediction.anchors.map(point => ({ x: point.x, y: point.y, confidence: finite(point.confidence) ? point.confidence : prediction.confidence })),
        source: "model-inference", modelId: this.manifest.modelId, modelVersion: this.manifest.version
      });
    }
    return {
      bow: this.bow, model: { id: this.manifest.modelId, version: this.manifest.version },
      detections, rejectedCount: rejected.length, rejected
    };
  }
}
