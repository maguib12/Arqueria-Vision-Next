import test from "node:test";
import assert from "node:assert/strict";
import { buildShotPhaseIntervals, validateShotTiming } from "../src/video-phase.js";

const frames = Array.from({ length: 11 }, (_, index) => ({ timestampMs: 5000 + index * 1000 }));

test("validates manually marked shot interval in source-video seconds", () => {
  assert.equal(validateShotTiming({ durationSeconds: 10, shotStartSeconds: 4, shotEndSeconds: 5 }).valid, true);
  assert.deepEqual(validateShotTiming({ durationSeconds: 10, shotStartSeconds: 5, shotEndSeconds: 4 }).errors, ["shot-start-must-precede-end"]);
  assert.equal(validateShotTiming({ durationSeconds: 10, shotStartSeconds: 9, shotEndSeconds: 11 }).valid, false);
});

test("maps the shot window into before, during and after inclusive frame intervals", () => {
  const result = buildShotPhaseIntervals(frames, { durationSeconds: 10, shotStartSeconds: 4, shotEndSeconds: 5 });
  assert.equal(result.status, "ready");
  assert.deepEqual(
    Object.fromEntries(Object.entries(result.phases).map(([key, value]) => [key, [value.startFrame, value.endFrame]])),
    { before: [0, 3], during: [4, 5], after: [6, 10] }
  );
  assert.equal(result.phases.during.source, "manual-video-time");
});

test("blocks missing, empty or non-monotonic pose timestamps", () => {
  assert.equal(buildShotPhaseIntervals([], { durationSeconds: 10, shotStartSeconds: 4, shotEndSeconds: 5 }).status, "blocked");
  assert.deepEqual(buildShotPhaseIntervals([{ timestampMs: 1 }, { timestampMs: 0 }], { durationSeconds: 10, shotStartSeconds: 4, shotEndSeconds: 5 }).errors, ["frame-timestamps-not-monotonic"]);
});
