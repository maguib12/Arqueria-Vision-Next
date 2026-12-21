/**
 * Temporal inventory of human-annotated bow components.
 * This is a reviewed-label track, not an automatic detector or tracker.
 */
export function buildEquipmentTracks(annotations, { bow, maxGapMs = 1500 } = {}) {
  if (!["recurvo", "compuesto"].includes(bow)) throw new TypeError("Modalidad de arco no válida.");
  if (!Number.isFinite(maxGapMs) || maxGapMs <= 0) throw new RangeError("El intervalo máximo debe ser positivo.");
  const selected = (annotations || []).filter(item =>
    item?.bow === bow && item?.review?.status === "approved" &&
    item?.sequenceId && Number.isFinite(item?.timestampMs)
  );
  const groups = new Map();
  for (const annotation of selected) {
    for (const object of annotation.objects || []) {
      const key = [annotation.athleteId, annotation.sequenceId, annotation.view, object.class].join("|");
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ annotationId: annotation.id, timestampMs: annotation.timestampMs,
        frameIndex: annotation.frameIndex, objectId: object.id, class: object.class,
        box: object.box, keypoints: object.keypoints || [] });
    }
  }
  const tracks = [...groups.entries()].map(([key, detections]) => {
    detections.sort((a, b) => a.timestampMs - b.timestampMs);
    const duplicateTimes = detections.some((item, index) => index > 0 &&
      item.timestampMs === detections[index - 1].timestampMs);
    const gaps = detections.slice(1).map((item, index) => item.timestampMs - detections[index].timestampMs);
    return {
      id: key, athleteId: key.split("|")[0], sequenceId: key.split("|")[1],
      view: key.split("|")[2], class: detections[0].class, detections,
      sampleCount: detections.length, firstTimestampMs: detections[0].timestampMs,
      lastTimestampMs: detections.at(-1).timestampMs,
      maxGapMs: gaps.length ? Math.max(...gaps) : 0,
      duplicateTimes,
      continuity: duplicateTimes ? "ambiguous" : gaps.some(gap => gap > maxGapMs) ? "gapped" : detections.length > 1 ? "reviewed-continuous" : "single-sample",
      provenance: "human-approved-annotations"
    };
  });
  return { status: tracks.length ? "ready" : "insufficient", tracks,
    limitations: [
      "Cada muestra procede de una anotación aprobada por una persona.",
      "La agrupación por clase no garantiza identidad física cuando hay varios componentes iguales.",
      "No se generan cajas, puntos ni posiciones entre fotogramas sin anotación.",
      "Este módulo no es un detector automático ni un modelo de seguimiento entrenado."
    ] };
}
