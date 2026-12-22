import { beforeEach, describe, expect, it } from "vitest";
import type { PlaybackClock } from "../contract";
import { createPlaybackClock } from "./clock";

const START = 1_000_000;
const NOW = 1_100_000;
const RANGE = { start: 1_020_000, end: 1_080_000 };

let clock: PlaybackClock;
beforeEach(() => {
  clock = createPlaybackClock();
  clock.sync(START, NOW);
  clock.tick(0);
});

describe("live", () => {
  it("follows the data", () => {
    expect(clock).toMatchObject({ mode: "live", playhead: NOW, range: null });
  });

  it("sweeps through the newest second and never passes it", () => {
    clock.sync(START, NOW + 1000);
    expect(clock.tick(250)).toBe(NOW + 250);
    expect(clock.tick(1000)).toBe(NOW + 1000);
    expect(clock.tick(5000)).toBe(NOW + 1000);
  });

  it("catches up when it lags", () => {
    clock.sync(START, NOW + 2000);
    let playhead = 0;
    for (let host = 16; host <= 1500; host += 16) playhead = clock.tick(host);
    expect(playhead).toBeGreaterThan(NOW + 1500);
  });

  it("jumps over a gap", () => {
    clock.sync(START, NOW + 60_000);
    expect(clock.playhead).toBe(NOW + 60_000);
  });

  it("goes back when the history is replaced by an older one", () => {
    clock.sync(0, 5_000);
    expect(clock.playhead).toBe(5_000);
  });
});

describe("paused", () => {
  it("stays while data keeps arriving", () => {
    clock.pause();
    for (let second = 1; second <= 60; second += 1) {
      clock.sync(START, NOW + second * 1000);
      clock.tick(second * 1000);
    }
    expect(clock).toMatchObject({ mode: "paused", playhead: NOW });
  });

  it("moves on only when its time leaves the history", () => {
    clock.seek(START + 10);
    clock.sync(START + 500, NOW + 500);
    expect(clock.playhead).toBe(START + 500);
  });

  it("seeks within the history", () => {
    clock.seek(NOW - 5);
    expect(clock).toMatchObject({ mode: "paused", playhead: NOW - 5 });
    clock.seek(0);
    expect(clock.playhead).toBe(START);
    clock.seek(Number.MAX_SAFE_INTEGER);
    expect(clock.playhead).toBe(NOW);
  });

  it("returns to live", () => {
    clock.play({ range: RANGE, rate: -4 });
    clock.pause();
    clock.live();
    expect(clock).toMatchObject({
      mode: "live",
      playhead: NOW,
      rate: 1,
      range: null,
    });
  });
});

describe("playing", () => {
  it("plays a range from its start and stops at its end", () => {
    clock.play({ range: RANGE });
    expect(clock).toMatchObject({ mode: "playing", playhead: RANGE.start });
    expect(clock.tick(1000)).toBe(RANGE.start + 1000);
    expect(clock.tick(500_000)).toBe(RANGE.end);
    expect(clock.mode).toBe("paused");
    clock.play();
    expect(clock).toMatchObject({ mode: "playing", playhead: RANGE.start });
  });

  it("plays backwards and stops at the start", () => {
    clock.play({ range: RANGE, rate: -2 });
    expect(clock.playhead).toBe(RANGE.end);
    expect(clock.tick(1000)).toBe(RANGE.end - 2000);
    expect(clock.tick(500_000)).toBe(RANGE.start);
    expect(clock.mode).toBe("paused");
  });

  it("turns round in place", () => {
    clock.play({ range: RANGE, from: RANGE.start + 10_000 });
    clock.tick(5000);
    clock.play({ rate: -1 });
    expect(clock.tick(8000)).toBe(RANGE.start + 12_000);
  });

  it("resumes at the same place and rate after a pause", () => {
    clock.play({ range: RANGE, rate: 4 });
    clock.tick(1000);
    clock.pause();
    clock.tick(9000);
    clock.play();
    expect(clock.tick(9500)).toBe(RANGE.start + 6000);
    expect(clock.rate).toBe(4);
  });

  it("clamps to the range", () => {
    clock.play({ range: RANGE, from: 0 });
    expect(clock.playhead).toBe(RANGE.start);
    clock.seek(NOW);
    expect(clock.playhead).toBe(RANGE.end);
    clock.play({ range: { start: RANGE.end, end: RANGE.start } });
    expect(clock.range).toEqual(RANGE);
  });

  it("keeps a range that is older than the history", () => {
    clock.play({ range: RANGE });
    clock.sync(RANGE.end + 1, NOW + 60_000);
    expect(clock.tick(1000)).toBe(RANGE.start + 1000);
  });

  it("waits for a range that is still being recorded", () => {
    clock.play({ range: { start: NOW - 1000, end: NOW + 59_000 } });
    expect(clock.tick(3000)).toBe(NOW);
    expect(clock.mode).toBe("playing");
    clock.sync(START, NOW + 1000);
    expect(clock.tick(3500)).toBe(NOW + 500);
  });

  it("becomes live when it catches up with the data", () => {
    clock.play({ from: NOW - 1000, rate: 2 });
    clock.tick(400);
    expect(clock).toMatchObject({ mode: "playing", playhead: NOW - 200 });
    clock.tick(600);
    expect(clock).toMatchObject({ mode: "live", playhead: NOW, rate: 1 });
  });

  it("ignores a host clock that goes backwards", () => {
    clock.play({ range: RANGE });
    clock.tick(1000);
    expect(clock.tick(400)).toBe(RANGE.start + 1000);
  });
});
