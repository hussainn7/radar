import { describe, expect, it } from "vitest";
import { LaneSpreader } from "./lanes";

function spread(bearings: number[], gap: number): number[] {
  const offsets: number[] = [];
  new LaneSpreader().spread(bearings, bearings.length, gap, offsets);
  return offsets;
}

describe("LaneSpreader", () => {
  it("leaves arcs with enough room alone", () => {
    expect(spread([], 0.1)).toEqual([]);
    expect(spread([1], 0.1)).toEqual([0]);
    expect(spread([-3, 0, 1, 2.9], 0.1)).toEqual([0, 0, 0, 0]);
  });

  it("fans arcs to one place out evenly around it", () => {
    const offsets = spread([1, 1, 1], 0.1);
    expect(offsets[0]).toBeCloseTo(-0.1);
    expect(offsets[1]).toBeCloseTo(0);
    expect(offsets[2]).toBeCloseTo(0.1);
  });

  it("keeps order and distance when groups run into each other", () => {
    const bearings = [0, 0, 0, 0.05, 0.06, 0.2, 1.5];
    const placed = spread(bearings, 0.1).map((o, i) => bearings[i]! + o);
    for (let i = 1; i < placed.length; i++) {
      expect(placed[i]! - placed[i - 1]!).toBeGreaterThanOrEqual(0.1 - 1e-9);
    }
    expect(placed[6]).toBe(1.5);
  });

  it("treats both sides of ±π as neighbours", () => {
    const [first, last] = spread([-Math.PI + 0.01, 0, Math.PI - 0.01], 0.1)
      .filter((_, i) => i !== 1)
      .map((o) => o);
    expect(first).toBeCloseTo(0.04);
    expect(last).toBeCloseTo(-0.04);
  });

  it("gives the same result when reused", () => {
    const spreader = new LaneSpreader();
    const offsets: number[] = [];
    spreader.spread([0, 0, 0, 0, 0], 5, 0.2, offsets);
    offsets.length = 2;
    spreader.spread([1, 1], 2, 0.1, offsets);
    expect(offsets).toEqual(spread([1, 1], 0.1));
  });
});
