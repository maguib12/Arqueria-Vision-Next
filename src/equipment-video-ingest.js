/**
 * Local video frame sampling and visual-diversity filtering.
 * Frames are extracted in the browser; this module never uploads media.
 */
const DEFAULTS = Object.freeze({ intervalSeconds: 1, maxFrames: 240, maxDimension: 1280, quality: 0.86 });
const HASH_SIZE = 8;

export function buildVideoFrameSamplingPlan(durationSeconds, {
  intervalSeconds = DEFAULTS.intervalSeconds,
  maxFrames = DEFAULTS.maxFrames,
  includeLastFrame = true
} = {}) {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) throw new RangeError("La duración del video debe ser mayor que cero.");
  if (!Number.isFinite(intervalSeconds) || intervalSeconds <= 0) throw new RangeError("El intervalo debe ser mayor que cero.");
  if (!Number.isInteger(maxFrames) || maxFrames < 1) throw new RangeError("El máximo de fotogramas debe ser un entero positivo.");
  const times = [];
  for (let time = 0; time < durationSeconds && times.length < maxFrames; time += intervalSeconds) times.push(Number(time.toFixed(3)));
  if (includeLastFrame) {
    const last = Number(Math.max(0, durationSeconds - 0.04).toFixed(3));
    if (!times.length || last > times[times.length - 1] + 0.001) {
      if (times.length < maxFrames) times.push(last);
      else if (maxFrames > 1) times[times.length - 1] = last;
    }
  }
  return times;
}

/** 64-bit average hash from ImageData-like RGBA pixels (8x8 or any dimensions). */
export function computeAverageHash(imageData) {
  const { data, width, height } = imageData || {};
  if (!data || !Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || data.length < width * height * 4) {
    throw new TypeError("Se requiere ImageData RGBA válido.");
  }
  const gray = new Float64Array(HASH_SIZE * HASH_SIZE);
  let total = 0;
  for (let y = 0; y < HASH_SIZE; y += 1) {
    for (let x = 0; x < HASH_SIZE; x += 1) {
      const sx = Math.min(width - 1, Math.floor((x + 0.5) * width / HASH_SIZE));
      const sy = Math.min(height - 1, Math.floor((y + 0.5) * height / HASH_SIZE));
      const offset = (sy * width + sx) * 4;
      const value = 0.299 * data[offset] + 0.587 * data[offset + 1] + 0.114 * data[offset + 2];
      gray[y * HASH_SIZE + x] = value;
      total += value;
    }
  }
  const average = total / gray.length;
  let hash = 0n;
  for (let i = 0; i < gray.length; i += 1) if (gray[i] >= average) hash |= 1n << BigInt(i);
  return hash;
}

export function hammingDistance(hashA, hashB) {
  if (typeof hashA !== "bigint" || typeof hashB !== "bigint" || hashA < 0n || hashB < 0n) {
    throw new TypeError("Los hashes deben ser enteros BigInt no negativos.");
  }
  let value = hashA ^ hashB, distance = 0;
  while (value) { distance += Number(value & 1n); value >>= 1n; }
  return distance;
}

/** Keeps the first frame, then frames visually different from the last kept frame. */
export function selectVisuallyDiverseFrames(frames, { threshold = 5 } = {}) {
  if (!Array.isArray(frames)) throw new TypeError("Se requiere una lista de fotogramas.");
  if (!Number.isInteger(threshold) || threshold < 0 || threshold > 64) throw new RangeError("El umbral debe estar entre 0 y 64 bits.");
  const selected = [];
  let previousHash = null;
  for (const frame of frames) {
    if (typeof frame?.visualHash !== "bigint") throw new TypeError("Cada fotograma debe incluir visualHash.");
    const differenceScore = previousHash === null ? 64 : hammingDistance(previousHash, frame.visualHash);
    const isDuplicate = previousHash !== null && differenceScore <= threshold;
    const annotated = { ...frame, differenceScore, isDuplicate };
    if (!isDuplicate) { selected.push(annotated); previousHash = frame.visualHash; }
  }
  return selected;
}

function seekToTime(video, time, signal) {
  if (signal?.aborted) return Promise.reject(new DOMException("Extracción cancelada.", "AbortError"));
  if (Math.abs(video.currentTime - time) < 0.015 && video.readyState >= 2) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      video.removeEventListener("seeked", onSeeked);
      video.removeEventListener("error", onError);
      signal?.removeEventListener("abort", onAbort);
    };
    const onSeeked = () => { cleanup(); resolve(); };
    const onError = () => { cleanup(); reject(new Error("No se pudo leer el fotograma del video.")); };
    const onAbort = () => { cleanup(); reject(new DOMException("Extracción cancelada.", "AbortError")); };
    video.addEventListener("seeked", onSeeked, { once: true });
    video.addEventListener("error", onError, { once: true });
    signal?.addEventListener("abort", onAbort, { once: true });
    video.currentTime = time;
  });
}

export async function sampleLocalVideoFrames(video, {
  intervalSeconds = DEFAULTS.intervalSeconds,
  maxFrames = DEFAULTS.maxFrames,
  maxDimension = DEFAULTS.maxDimension,
  quality = DEFAULTS.quality,
  deduplicateSimilarFrames = false,
  duplicateThreshold = 5,
  signal,
  onProgress
} = {}) {
  if (!video || typeof video.addEventListener !== "function") throw new TypeError("Se requiere un elemento HTMLVideoElement.");
  if (!Number.isFinite(video.duration) || video.duration <= 0) throw new Error("El video todavía no tiene metadatos o no es válido.");
  if (!Number.isFinite(maxDimension) || maxDimension < 64) throw new RangeError("La dimensión máxima debe ser de al menos 64 píxeles.");
  if (!Number.isFinite(quality) || quality <= 0 || quality > 1) throw new RangeError("La calidad JPEG debe estar entre 0 y 1.");
  if (!Number.isInteger(duplicateThreshold) || duplicateThreshold < 0 || duplicateThreshold > 64) throw new RangeError("El umbral de duplicados debe estar entre 0 y 64.");
  const times = buildVideoFrameSamplingPlan(video.duration, { intervalSeconds, maxFrames });
  const canvas = document.createElement("canvas");
  const scale = Math.min(1, maxDimension / Math.max(video.videoWidth, video.videoHeight));
  canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
  canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) throw new Error("No se pudo crear el contexto para extraer fotogramas.");
  const hashCanvas = document.createElement("canvas");
  hashCanvas.width = HASH_SIZE; hashCanvas.height = HASH_SIZE;
  const hashContext = hashCanvas.getContext("2d", { alpha: false, willReadFrequently: true });
  if (!hashContext) throw new Error("No se pudo crear el contexto para analizar similitud visual.");
  const frames = [];
  for (let index = 0; index < times.length; index += 1) {
    if (signal?.aborted) throw new DOMException("Extracción cancelada.", "AbortError");
    const time = times[index];
    await seekToTime(video, time, signal);
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    hashContext.drawImage(video, 0, 0, HASH_SIZE, HASH_SIZE);
    const visualHash = computeAverageHash(hashContext.getImageData(0, 0, HASH_SIZE, HASH_SIZE));
    const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", quality));
    if (!blob) throw new Error("El navegador no pudo codificar el fotograma.");
    frames.push({ index, timeSeconds: time, width: canvas.width, height: canvas.height, mimeType: "image/jpeg", blob, visualHash });
    onProgress?.({ completed: index + 1, total: times.length, timeSeconds: time });
  }
  const selectedFrames = deduplicateSimilarFrames ? selectVisuallyDiverseFrames(frames, { threshold: duplicateThreshold }) : frames;
  return { sourceDurationSeconds: video.duration, sourceWidth: video.videoWidth, sourceHeight: video.videoHeight, sampledFrameCount: frames.length, duplicateFrameCount: frames.length - selectedFrames.length, frames: selectedFrames };
}
