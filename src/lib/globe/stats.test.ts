import { expect, it } from "vitest";
import { FrameRecorder, percentile } from "./stats";

it("takes nearest-rank percentiles", () => {
  const sorted = Array.from({ length: 100 }, (_, i) => i + 1);
  expect(percentile(sorted, 0.5)).toBe(50);
  expect(percentile(sorted, 0.95)).toBe(95);
  expect(percentile(sorted, 0.99)).toBe(99);
  expect(percentile([7], 0.5)).toBe(7);
  expect(percentile([], 0.5)).toBe(0);
});

it("measures intervals and starts again after each reading", () => {
  const recorder = new FrameRecorder();
  for (const time of [0, 10, 20, 50]) recorder.record(time);
  expect(recorder.take()).toEqual({
    frames: 3,
    p50: 10,
    p95: 30,
    p99: 30,
    max: 30,
  });
  expect(recorder.take().frames).toBe(0);
  recorder.record(58);
  expect(recorder.take()).toMatchObject({ frames: 1, max: 8 });
});

it("does not count the time without frames", () => {
  const recorder = new FrameRecorder();
  recorder.record(0);
  recorder.record(16);
  recorder.pause();
  recorder.record(9000);
  recorder.record(9016);
  expect(recorder.take()).toMatchObject({ frames: 2, max: 16 });
});

it("keeps the newest frames when it is full", () => {
  const recorder = new FrameRecorder(4);
  let time = 0;
  recorder.record(time);
  for (const ms of [100, 100, 1, 2, 3, 4]) recorder.record((time += ms));
  expect(recorder.take()).toMatchObject({ frames: 6, max: 4 });
});
