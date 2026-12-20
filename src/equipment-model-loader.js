/**
 * Loads a modality-specific equipment model only when its manifest, artifact,
 * and a real inference runtime are available. No fallback or synthetic boxes.
 */
import { BowEquipmentDetector, validateEquipmentDetectorManifest } from "./bow-equipment-detector.js";

const validBow = bow => bow === "recurvo" || bow === "compuesto";
function safeModelFile(value) {
  return typeof value === "string" && value.trim() && !value.startsWith("/") &&
    !value.split("/").some(part => part === ".." || part === ".") && /\.(onnx|tflite)$/i.test(value);
}

export async function loadBowEquipmentDetector({ bow, baseUrl = "./models/equipment", fetchImpl = globalThis.fetch, runtimeFactory, minConfidence = 0.5 } = {}) {
  if (!validBow(bow)) throw new TypeError("Modalidad de arco no válida.");
  if (typeof fetchImpl !== "function") throw new TypeError("No hay una función fetch disponible para cargar el modelo.");
  if (typeof runtimeFactory !== "function") throw new TypeError("No hay un runtime de inferencia instalado; no se iniciará una detección simulada.");
  const manifestUrl = `${String(baseUrl).replace(/\/$/, "")}/${bow}/manifest.json`;
  const response = await fetchImpl(manifestUrl, { cache: "no-cache" });
  if (!response?.ok) throw new Error(`Modelo ${bow} no instalado: no se pudo cargar manifest.json (${response?.status ?? "sin respuesta"}).`);
  const manifest = await response.json();
  const validation = validateEquipmentDetectorManifest(manifest, bow);
  if (!validation.valid) throw new Error("Manifiesto del modelo inválido: " + validation.errors.join(", "));
  if (!safeModelFile(manifest.modelFile)) throw new Error("El manifiesto no declara un archivo de modelo ONNX/TFLite válido.");
  const modelUrl = new URL(manifest.modelFile, new URL(`${bow}/`, new URL(`${String(baseUrl).replace(/\/$/, "")}/`, globalThis.location?.href || "http://localhost/"))).href;
  const runtime = await runtimeFactory({ bow, manifest, modelUrl });
  if (!runtime || typeof runtime.detect !== "function") throw new TypeError("El runtime cargado no implementa detect(frame).");
  return new BowEquipmentDetector({ bow, manifest, runtime, minConfidence });
}

export function equipmentModelAvailabilityError(error) {
  return { available: false, detectionsEnabled: false, message: error instanceof Error ? error.message : String(error),
    policy: "fail-closed: no equipment detections without verified model weights and inference runtime" };
}
