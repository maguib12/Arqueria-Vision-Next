import test from "node:test";
import assert from "node:assert/strict";
import { buildVideoFrameSamplingPlan, computeAverageHash, hammingDistance, selectVisuallyDiverseFrames } from "../src/equipment-video-ingest.js";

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

function imageData(values) {
  const data = new Uint8ClampedArray(values.length * 4);
  values.forEach((value, index) => { data[index * 4] = value; data[index * 4 + 1] = value; data[index * 4 + 2] = value; data[index * 4 + 3] = 255; });
  return { data, width: 8, height: 8 };
}

test("average hash is deterministic and distinguishes inverted luminance patterns", () => {
  const darkLeft = Array.from({ length: 64 }, (_, i) => i % 8 < 4 ? 0 : 255);
  const darkRight = Array.from({ length: 64 }, (_, i) => i % 8 < 4 ? 255 : 0);
  const a = computeAverageHash(imageData(darkLeft));
  const b = computeAverageHash(imageData(darkRight));
  assert.equal(computeAverageHash(imageData(darkLeft)), a);
  assert.equal(hammingDistance(a, b), 64);
});

test("visual diversity keeps the first frame and removes near-identical consecutive frames", () => {
  const frames = [
    { index: 0, visualHash: 0n },
    { index: 1, visualHash: 1n },
    { index: 2, visualHash: 0b1111n },
    { index: 3, visualHash: 0xffffn }
  ];
  const selected = selectVisuallyDiverseFrames(frames, { threshold: 2 });
  assert.deepEqual(selected.map(frame => frame.index), [0, 2, 3]);
  assert.equal(selected[0].differenceScore, 64);
  assert.equal(selected[1].differenceScore, 4);
});

test("visual diversity validates threshold and hash input", () => {
  assert.throws(() => selectVisuallyDiverseFrames([], { threshold: 65 }), /umbral/);
  assert.throws(() => selectVisuallyDiverseFrames([{ visualHash: "bad" }]), /visualHash/);
  assert.throws(() => computeAverageHash({ data: [], width: 8, height: 8 }), /ImageData/);
});
