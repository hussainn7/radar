import { expect, it } from "vitest";
import { ringSegment, runs, smooth } from "./shapes";

const numbers = (path: string) => path.match(/-?\d+(\.\d+)?/g)!.map(Number);

it("draws a line through every point without swinging past them", () => {
  const ys = [50, 50, 10, 10, 40, 0];
  const path = smooth(ys.map((y, index) => ({ x: index * 10, y })));
  const curves = path.split("C").slice(1).map(numbers);
  expect(curves).toHaveLength(ys.length - 1);
  curves.forEach(([, y1, , y2, x, y], index) => {
    const [low, high] = [ys[index]!, ys[index + 1]!].sort((a, b) => a - b);
    expect([x, y]).toEqual([(index + 1) * 10, ys[index + 1]]);
    for (const control of [y1!, y2!]) {
      expect(control).toBeGreaterThanOrEqual(low!);
      expect(control).toBeLessThanOrEqual(high!);
    }
  });
  expect(smooth([{ x: 0, y: 1 }])).toBe("");
});

it("splits a series where it stops being known", () => {
  const known = (value: number | null) => value !== null;
  expect(runs([1, 2, null, null, 3], known)).toEqual([
    { known: true, items: [1, 2] },
    { known: false, items: [null, null] },
    { known: true, items: [3] },
  ]);
  expect(runs([], known)).toEqual([]);
});

it("closes a ring that is all one thing", () => {
  const path = numbers(ringSegment(50, 40, 0, 1));
  const [startX, startY] = path;
  expect([startX, startY]).toEqual([50, 10]);
  // By way of the bottom, so that there is something to draw.
  expect(path).toEqual(expect.arrayContaining([90]));
  expect(path.slice(-2)).toEqual([50, 10]);
});
