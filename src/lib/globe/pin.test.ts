import { describe, expect, it } from "vitest";
import { toVector } from "./geo";
import { dropAt, pinHead, pinScale, stemOf, type Drop } from "./pin";
import { View } from "./view";

const drop = (presence: number): Drop =>
  dropAt(presence, { lift: 0, squash: 0, size: 0 });

describe("dropAt", () => {
  it("starts high and out of sight, and ends exactly on the ground", () => {
    expect(drop(0)).toMatchObject({ lift: 1, size: 0 });
    expect(drop(1)).toEqual({ lift: 0, squash: 1, size: 1 });
  });

  it("bounces, each time lower, and never goes below the ground", () => {
    const peaks: number[] = [];
    let before = drop(0).lift;
    let rising = false;
    for (let i = 1; i <= 400; i++) {
      const { lift } = drop(i / 400);
      expect(lift).toBeGreaterThanOrEqual(0);
      if (rising && lift < before) peaks.push(before);
      rising = lift > before;
      before = lift;
    }
    expect(peaks).toHaveLength(2);
    expect(peaks[0]).toBeGreaterThan(peaks[1]!);
  });

  it("looks the same at the same presence, whatever came before", () => {
    const forwards = [0.1, 0.5, 0.6, 0.9].map(drop);
    const backwards = [0.9, 0.6, 0.5, 0.1].map(drop).reverse();
    expect(backwards).toEqual(forwards);
  });
});

describe("the pin", () => {
  const view = new View();
  const inset = { left: 0, right: 0, top: 0, bottom: 0 };
  view.update({ lat: 0, lon: 0, zoom: 1 }, 1000, 1000, inset, 0);
  const head = (lat: number, lon: number) => {
    const place = toVector(lat, lon);
    const tip = view.project(place, { x: 0, y: 0, depth: 0 });
    const top = pinHead(view, place, 20, { x: 0, y: 0, depth: 0 });
    return { x: top.x - tip.x, y: top.y - tip.y };
  };

  it("stands upright in the middle and leans outwards at the edge", () => {
    expect(head(0, 0).x).toBeCloseTo(0);
    expect(head(0, 0).y).toBeCloseTo(-20);
    expect(head(0, 70).x).toBeGreaterThan(8);
    expect(head(0, -70).x).toBeLessThan(-8);
    expect(head(-70, 0).y).toBeLessThan(0);
  });

  it("is a dot when small, and grows with emphasis", () => {
    expect(stemOf(3)).toBe(0);
    expect(stemOf(8)).toBeGreaterThan(8);
    expect(pinScale(0)).toBeLessThan(pinScale(1));
    expect(pinScale(1)).toBe(1);
    expect(pinScale(2)).toBeGreaterThan(1);
  });
});
