import test from "node:test";
import assert from "node:assert/strict";
import { analyzeHeadPhaseTimeline } from "../src/head-phase-analysis.js";

const frame = (timestampMs, phase = "preparation", values = {}, deltas = {}) => ({
  timestampMs,
  phase: { phase, confidence: 0.5, method: "heuristic-v1" },
  metrics: { metrics: Object.fromEntries(Object.entries(values).map(([key, value]) => [key, { value, confidence: 0.9 }])) },
  headBaselineComparison: { changes: Object.entries(deltas).map(([metric, delta]) => ({ metric, delta })) }
});

test("groups frames by manual intervals before heuristic phase estimates", () => {
  const frames = [frame(0), frame(100, "elevacion"), frame(200, "apertura"), frame(300, "follow_through")];
  const result = analyzeHeadPhaseTimeline(frames, { phases: { preparation: { frameStart: 0, frameEnd: 1 }, opening: { frameStart: 2, frameEnd: 2 } } });
  assert.equal(result.samples[1].phaseKey, "preparation");
  assert.equal(result.samples[1].phaseSource, "manual");
  assert.equal(result.samples[2].phaseKey, "opening");
  assert.equal(result.samples[3].phaseKey, "followThrough");
});

test("retains a continuous timeline when no phase labels exist", () => {
  const result = analyzeHeadPhaseTimeline([frame(0, "indeterminado"), frame(100, "indeterminado")]);
  assert.equal(result.status, "ready");
  assert.equal(result.phases[0].key, "unknown");
  assert.equal(result.phaseCoverage.unclassified, 2);
});

test("rejects missing, duplicate and non-monotonic timestamps", () => {
  const result = analyzeHeadPhaseTimeline([frame(0), frame(0), frame(50), { phase: { phase: "preparation" } }, frame(40)]);
  assert.deepEqual(result.samples.map(x => x.timestampMs), [0, 50]);
});

test("low-confidence and absent metrics do not enter summaries", () => {
  const frames = [0, 1, 2].map(i => ({ ...frame(i * 100, "preparation", { headForwardOffset: i }), metrics: { metrics: { headForwardOffset: { value: i, confidence: i === 0 ? 0.2 : 0.9 } } } }));
  const result = analyzeHeadPhaseTimeline(frames);
  assert.equal(result.phases[0].metrics.headForwardOffset.status, "insufficient");
  assert.equal(result.phases[0].metrics.headForwardOffset.sampleCount, 2);
});

test("computes median, range and neutral-baseline delta with sufficient samples", () => {
  const frames = [1, 2, 3].map((value, i) => frame(i * 100, "preparation", { headForwardOffset: value }, { headForwardOffset: value / 10 }));
  const metric = analyzeHeadPhaseTimeline(frames).phases[0].metrics.headForwardOffset;
  assert.equal(metric.status, "available");
  assert.equal(metric.median, 2);
  assert.equal(metric.min, 1);
  assert.equal(metric.max, 3);
  assert.equal(metric.baselineMedianDelta, 0.2);
});

test("does not invent summaries for phases with fewer than three valid samples", () => {
  const result = analyzeHeadPhaseTimeline([frame(0, "elevacion", { headPitchAngle: 2 }), frame(100, "elevacion", { headPitchAngle: 3 })]);
  assert.equal(result.phases[0].metrics.headPitchAngle.status, "insufficient");
});

test("maps automatic release as candidate, not confirmed release", () => {
  const result = analyzeHeadPhaseTimeline([frame(0, "suelta_candidata")]);
  assert.equal(result.phases[0].key, "releaseEstimated");
  assert.match(result.phases[0].label, /candidata/);
});

test("uses imported-video before, during and after intervals as manual phase labels", () => {
  const frames = [frame(0), frame(100), frame(200), frame(300), frame(400), frame(500)];
  const result = analyzeHeadPhaseTimeline(frames, { phases: {
    before: { frameStart: 0, frameEnd: 1 },
    during: { frameStart: 2, frameEnd: 3 },
    after: { frameStart: 4, frameEnd: 5 }
  } });
  assert.deepEqual(result.samples.map(sample => sample.phaseKey), ["before", "before", "during", "during", "after", "after"]);
  assert.ok(result.samples.every(sample => sample.phaseSource === "manual"));
});
