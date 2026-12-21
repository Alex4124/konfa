import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { barLevel, createSilenceWatch, peakOf, SILENCE_SECONDS } from "./mic-level.ts";

describe("levels", () => {
  it("measures the loudest sample", () => {
    assert.equal(peakOf(new Float32Array([0, -0.5, 0.25])), 0.5);
    assert.equal(peakOf(new Float32Array(8)), 0);
  });
  it("fills the bar from quiet to loud", () => {
    assert.equal(barLevel(0), 0);
    assert.equal(barLevel(0.001), 0);
    assert.equal(barLevel(1), 1);
    assert.ok(barLevel(0.05) > 0.4 && barLevel(0.05) < 0.7);
  });
});

describe("createSilenceWatch", () => {
  const feed = (watch: (peak: number | null) => boolean, peak: number | null, times: number) => Array.from({ length: times }, () => watch(peak)).filter(Boolean).length;
  it("tells once about a microphone that gives nothing", () => {
    const watch = createSilenceWatch();
    assert.equal(feed(watch, 0, SILENCE_SECONDS - 1), 0);
    assert.equal(feed(watch, 0, 1), 1);
    assert.equal(feed(watch, 0, 60), 0);
  });
  it("does not mistake a quiet room for it", () => {
    assert.equal(feed(createSilenceWatch(), 0.0002, 60), 0);
  });
  it("starts over after a sound or a pause in measuring", () => {
    const watch = createSilenceWatch();
    feed(watch, 0, SILENCE_SECONDS - 1);
    watch(0.1);
    assert.equal(feed(watch, 0, SILENCE_SECONDS - 1), 0);
    watch(null);
    assert.equal(feed(watch, 0, SILENCE_SECONDS), 1);
  });
});
