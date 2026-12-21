import test from "node:test";
import assert from "node:assert/strict";
import { buildVideoFrameSamplingPlan } from "../src/equipment-video-ingest.js";

test("creates a time-based sampling plan and includes the last frame", () => {
  assert.deepEqual(buildVideoFrameSamplingPlan(5, { intervalSeconds: 2 }), [0, 2, 4, 4.96]);
});

test("caps the number of sampled frames", () => {
  assert.deepEqual(buildVideoFrameSamplingPlan(20, { intervalSeconds: 1, maxFrames: 3 }), [0, 1, 19.96]);
});

test("rejects invalid duration, interval and frame limits", () => {
  assert.throws(() => buildVideoFrameSamplingPlan(0), /duración/);
  assert.throws(() => buildVideoFrameSamplingPlan(4, { intervalSeconds: 0 }), /intervalo/);
  assert.throws(() => buildVideoFrameSamplingPlan(4, { maxFrames: 1.5 }), /entero/);
});
