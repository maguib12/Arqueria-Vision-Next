import test from "node:test";
import assert from "node:assert/strict";
import { buildVideoFrameSamplingPlan, computeAverageHash, computePixelDifference, hammingDistance, selectVisuallyDiverseFrames } from "../src/equipment-video-ingest.js";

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

test("pixel difference is normalized and detects luminance changes", () => {
  assert.equal(computePixelDifference(new Uint8Array([0, 0]), new Uint8Array([255, 255])), 1);
  assert.equal(computePixelDifference(new Uint8Array([10, 20]), new Uint8Array([10, 20])), 0);
  assert.throws(() => computePixelDifference([1], [1, 2]), /mismo tamaño/);
});

test("periodic sampling preserves frames even when the visual hash is unchanged", () => {
  const frames = [0, 1, 2, 3, 4, 5].map(index => ({
    index, timeSeconds: index * 0.5, visualHash: 123n, pixelSignature: new Uint8Array(256)
  }));
  const selected = selectVisuallyDiverseFrames(frames, { threshold: 5, maxSkipSeconds: 2 });
  assert.deepEqual(selected.map(frame => frame.index), [0, 4]);
  assert.equal(selected[1].selectionReason, "periodic-sample");
});

test("pixel-level visual changes can retain a frame even with a similar average hash", () => {
  const base = new Uint8Array(256);
  const changed = new Uint8Array(256);
  changed.fill(255);
  const selected = selectVisuallyDiverseFrames([
    { index: 0, timeSeconds: 0, visualHash: 9n, pixelSignature: base },
    { index: 1, timeSeconds: 0.5, visualHash: 9n, pixelSignature: changed }
  ], { threshold: 5, pixelDifferenceThreshold: 0.04 });
  assert.equal(selected.length, 2);
  assert.equal(selected[1].selectionReason, "visual-change");
  assert.equal(selected[1].pixelDifferenceScore, 1);
});
