/**
 * Converts a manually identified shot moment (seconds in the source video)
 * into inclusive frame intervals for the three supervised shot phases.
 * The shot interval is [shotStartSeconds, shotEndSeconds]; surrounding
 * frames are labelled preparation and follow-through. No phase is inferred.
 */
export const SHOT_PHASES = Object.freeze({
  before: { key: "before", label: "Antes del disparo" },
  during: { key: "during", label: "Durante el disparo" },
  after: { key: "after", label: "Después del disparo" }
});

export function validateShotTiming({ durationSeconds, shotStartSeconds, shotEndSeconds }) {
  const errors = [];
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) errors.push("invalid-video-duration");
  if (!Number.isFinite(shotStartSeconds) || shotStartSeconds < 0) errors.push("invalid-shot-start");
  if (!Number.isFinite(shotEndSeconds) || shotEndSeconds < 0) errors.push("invalid-shot-end");
  if (errors.length) return { valid: false, errors };
  if (shotStartSeconds >= shotEndSeconds) errors.push("shot-start-must-precede-end");
  if (shotEndSeconds > durationSeconds) errors.push("shot-interval-exceeds-video");
  if (shotStartSeconds > durationSeconds) errors.push("shot-start-exceeds-video");
  return { valid: errors.length === 0, errors };
}

export function buildShotPhaseIntervals(frames, timing) {
  if (!Array.isArray(frames) || !frames.length) {
    return { status: "blocked", errors: ["pose-frames-empty"], phases: {} };
  }
  const validation = validateShotTiming(timing || {});
  if (!validation.valid) return { status: "blocked", errors: validation.errors, phases: {} };
  const firstTimestamp = Number(frames[0]?.timestampMs);
  if (!Number.isFinite(firstTimestamp)) {
    return { status: "blocked", errors: ["frame-timestamps-unavailable"], phases: {} };
  }
  const relativeSeconds = frames.map(frame => (Number(frame?.timestampMs) - firstTimestamp) / 1000);
  if (relativeSeconds.some((value, index) => !Number.isFinite(value) || (index > 0 && value < relativeSeconds[index - 1]))) {
    return { status: "blocked", errors: ["frame-timestamps-not-monotonic"], phases: {} };
  }
  const indexes = {
    before: relativeSeconds.map((time, index) => time < timing.shotStartSeconds ? index : -1).filter(index => index >= 0),
    during: relativeSeconds.map((time, index) => time >= timing.shotStartSeconds && time <= timing.shotEndSeconds ? index : -1).filter(index => index >= 0),
    after: relativeSeconds.map((time, index) => time > timing.shotEndSeconds ? index : -1).filter(index => index >= 0)
  };
  const phases = {};
  for (const [key, phase] of Object.entries(SHOT_PHASES)) {
    const selected = indexes[key];
    phases[key] = selected.length
      ? { label: phase.label, startFrame: selected[0], endFrame: selected.at(-1), source: "manual-video-time", inclusive: true }
      : { label: phase.label, startFrame: null, endFrame: null, source: "manual-video-time", inclusive: true, status: "no-frames-in-range" };
  }
  return {
    status: "ready",
    source: "manual-video-time",
    timing: { ...timing },
    phases,
    frameCount: frames.length,
    limitations: [
      "Phase boundaries come from the user's manually entered video seconds; they are not automatically detected.",
      "Frame intervals depend on the timestamps of the extracted pose frames and may be empty when sampling is sparse."
    ]
  };
}
