/**
 * Local video frame sampling for equipment-dataset preparation.
 * Frames are extracted in the browser; this module never uploads media.
 */
const DEFAULTS = Object.freeze({ intervalSeconds: 1, maxFrames: 240, maxDimension: 1280, quality: 0.86 });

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

function waitForSeek(video, signal) {
  if (signal?.aborted) return Promise.reject(new DOMException("Extracción cancelada.", "AbortError"));
  if (Math.abs(video.currentTime - video._equipmentTargetTime) < 0.015 && video.readyState >= 2) return Promise.resolve();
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
  });
}

export async function sampleLocalVideoFrames(video, {
  intervalSeconds = DEFAULTS.intervalSeconds,
  maxFrames = DEFAULTS.maxFrames,
  maxDimension = DEFAULTS.maxDimension,
  quality = DEFAULTS.quality,
  signal,
  onProgress
} = {}) {
  if (!video || typeof video.addEventListener !== "function") throw new TypeError("Se requiere un elemento HTMLVideoElement.");
  if (!Number.isFinite(video.duration) || video.duration <= 0) throw new Error("El video todavía no tiene metadatos o no es válido.");
  if (!Number.isFinite(maxDimension) || maxDimension < 64) throw new RangeError("La dimensión máxima debe ser de al menos 64 píxeles.");
  if (!Number.isFinite(quality) || quality <= 0 || quality > 1) throw new RangeError("La calidad JPEG debe estar entre 0 y 1.");
  const times = buildVideoFrameSamplingPlan(video.duration, { intervalSeconds, maxFrames });
  const canvas = document.createElement("canvas");
  const scale = Math.min(1, maxDimension / Math.max(video.videoWidth, video.videoHeight));
  canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
  canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) throw new Error("No se pudo crear el contexto para extraer fotogramas.");
  const frames = [];
  for (let index = 0; index < times.length; index += 1) {
    if (signal?.aborted) throw new DOMException("Extracción cancelada.", "AbortError");
    const time = times[index];
    video._equipmentTargetTime = time;
    video.currentTime = time;
    await waitForSeek(video, signal);
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", quality));
    if (!blob) throw new Error("El navegador no pudo codificar el fotograma.");
    frames.push({ index, timeSeconds: time, width: canvas.width, height: canvas.height, mimeType: "image/jpeg", blob });
    onProgress?.({ completed: index + 1, total: times.length, timeSeconds: time });
  }
  delete video._equipmentTargetTime;
  return { sourceDurationSeconds: video.duration, sourceWidth: video.videoWidth, sourceHeight: video.videoHeight, frames };
}
