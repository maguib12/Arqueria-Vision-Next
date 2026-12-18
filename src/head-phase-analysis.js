const METRICS = {
  headForwardOffset: { label: "Adelantamiento de cabeza", unit: "longitudes de torso" },
  headTiltRelativeToShoulders: { label: "Inclinación cabeza-hombros", unit: "°" },
  headPitchAngle: { label: "Inclinación adelante/atrás", unit: "°" },
  eyeHeightRelativeToShoulders: { label: "Altura ocular relativa", unit: "longitudes de torso" }
};

const PHASES = [
  ["before", "Antes del disparo"],
  ["during", "Durante el disparo"],
  ["after", "Después del disparo"],
  ["preparation", "Preparación"],
  ["elevation", "Elevación"],
  ["opening", "Apertura / tracción"],
  ["anchor", "Anclaje"],
  ["aim", "Apuntado / expansión"],
  ["release", "Suelta"],
  ["followThrough", "Seguimiento"]
];

const AUTO_PHASES = {
  preparation: "preparation",
  elevacion: "elevation",
  apertura: "opening",
  anclaje_apuntado: "anchorAimEstimated",
  suelta_candidata: "releaseEstimated",
  follow_through: "followThrough",
  indeterminado: "unknown"
};

const median = values => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

function phaseForFrame(index, frame, intervals) {
  for (const [key] of PHASES) {
    const interval = intervals?.[key];
    if (Number.isInteger(interval?.frameStart) && Number.isInteger(interval?.frameEnd) &&
        index >= interval.frameStart && index <= interval.frameEnd && interval.frameEnd >= interval.frameStart) {
      return { key, label: PHASES.find(([id]) => id === key)[1], source: "manual" };
    }
  }
  const automatic = frame?.phase?.phase;
  const key = AUTO_PHASES[automatic] || "unknown";
  const labels = {
    anchorAimEstimated: "Anclaje / apuntado (estimado)",
    releaseEstimated: "Suelta candidata (estimada)",
    unknown: "Sin fase identificada"
  };
  return {
    key,
    label: labels[key] || PHASES.find(([id]) => id === key)?.[1] || "Sin fase identificada",
    source: automatic && automatic !== "indeterminado" ? "automatic" : "none"
  };
}

/**
 * Summarize head metrics across a sequence. Manual frame intervals take precedence
 * over heuristic per-frame phase estimates; automatic estimates remain explicitly marked.
 */
export function analyzeHeadPhaseTimeline(frames, phaseIntervals = {}) {
  if (!Array.isArray(frames)) return { status: "invalid", reason: "frames-not-array", samples: [], phases: [], metrics: Object.keys(METRICS) };
  const intervals = phaseIntervals?.phases || phaseIntervals || {};
  const samples = [];
  let previousTimestamp = -Infinity;
  frames.forEach((frame, index) => {
    const timestampMs = frame?.timestampMs;
    if (!Number.isFinite(timestampMs) || timestampMs <= previousTimestamp) return;
    previousTimestamp = timestampMs;
    const phase = phaseForFrame(index, frame, intervals);
    const values = {};
    const baselineChanges = new Map((frame?.headBaselineComparison?.changes || []).map(item => [item.metric, item.delta]));
    for (const key of Object.keys(METRICS)) {
      const item = frame?.metrics?.metrics?.[key];
      values[key] = item && Number.isFinite(item.value) && Number.isFinite(item.confidence) && item.confidence >= 0.5
        ? item.value : null;
    }
    samples.push({
      frameIndex: index,
      timestampMs,
      phaseKey: phase.key,
      phaseLabel: phase.label,
      phaseSource: phase.source,
      values,
      baselineDeltas: Object.fromEntries(Object.keys(METRICS).map(key => [key, Number.isFinite(baselineChanges.get(key)) ? baselineChanges.get(key) : null]))
    });
  });

  const phaseOrder = new Map(PHASES.map(([key], index) => [key, index]));
  const groups = new Map();
  for (const sample of samples) {
    const id = sample.phaseKey;
    if (!groups.has(id)) groups.set(id, { key: id, label: sample.phaseLabel, source: sample.phaseSource, samples: [] });
    const group = groups.get(id);
    if (group.source !== sample.phaseSource) group.source = "mixed";
    group.samples.push(sample);
  }
  const phases = [...groups.values()].sort((a, b) =>
    (phaseOrder.get(a.key) ?? 99) - (phaseOrder.get(b.key) ?? 99) ||
    a.samples[0].frameIndex - b.samples[0].frameIndex
  ).map(group => {
    const summaries = {};
    for (const [key, definition] of Object.entries(METRICS)) {
      const values = group.samples.map(s => s.values[key]).filter(Number.isFinite);
      const deltas = group.samples.map(s => s.baselineDeltas[key]).filter(Number.isFinite);
      summaries[key] = values.length >= 3 ? {
        status: "available", sampleCount: values.length, median: Number(median(values).toFixed(3)),
        min: Number(Math.min(...values).toFixed(3)), max: Number(Math.max(...values).toFixed(3)),
        spread: Number((Math.max(...values) - Math.min(...values)).toFixed(3)),
        baselineMedianDelta: deltas.length >= 3 ? Number(median(deltas).toFixed(3)) : null,
        unit: definition.unit
      } : { status: "insufficient", sampleCount: values.length, unit: definition.unit, baselineMedianDelta: null };
    }
    return {
      key: group.key, label: group.label, source: group.source,
      frameStart: group.samples[0].frameIndex, frameEnd: group.samples.at(-1).frameIndex,
      sampleCount: group.samples.length, metrics: summaries
    };
  });
  const manualCount = samples.filter(s => s.phaseSource === "manual").length;
  const automaticCount = samples.filter(s => s.phaseSource === "automatic").length;
  return {
    status: samples.length ? "ready" : "insufficient",
    samples, phases, metrics: Object.keys(METRICS),
    phaseCoverage: { manual: manualCount, automatic: automaticCount, unclassified: samples.length - manualCount - automaticCount },
    limitations: [
      "Las fases automáticas proceden de heurísticas y no son ground truth.",
      "Las fases anclaje y apuntado no se distinguen con fiabilidad mediante pose corporal sola.",
      "Las métricas 2D dependen de perspectiva, calibración y visibilidad; no constituyen una evaluación clínica."
    ]
  };
}

export const HEAD_PHASE_METRICS = METRICS;
