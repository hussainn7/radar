import { describe, expect, it } from "vitest";
import { arcPoint, newCurve, originFrame, shapeArc } from "./arc";
import { toVector, vec3 } from "./geo";
import { arcDistance, segmentDistanceSquared } from "./pick";
import { View } from "./view";

const view = new View();
view.update(
  { lat: 20, lon: 0, zoom: 1 },
  1440,
  900,
  { left: 0, right: 0, top: 0, bottom: 0 },
  1,
);
const frame = originFrame({ kind: "neutral" });

function arcTo(lat: number, lon: number) {
  const curve = newCurve();
  shapeArc(frame, toVector(lat, lon), curve);
  const screenAt = (t: number) =>
    view.project(arcPoint(frame, curve, t, vec3()), { x: 0, y: 0, depth: 0 });
  return { curve, screenAt };
}

it("measures to the nearest point of a segment", () => {
  expect(segmentDistanceSquared(5, 3, 0, 0, 10, 0)).toBe(9);
  expect(segmentDistanceSquared(-3, 4, 0, 0, 10, 0)).toBe(25);
  expect(segmentDistanceSquared(1, 1, 1, 0, 1, 0)).toBe(1);
});

describe("arcDistance", () => {
  it("is almost zero on the drawn curve, between samples too", () => {
    const { curve, screenAt } = arcTo(-33, 18);
    for (const t of [0.013, 0.31, 0.5, 0.777, 0.99]) {
      const { x, y } = screenAt(t);
      expect(arcDistance(view, frame, curve, x, y, 8)).toBeLessThan(0.5);
    }
  });

  it("accepts a near miss and no more", () => {
    const { curve, screenAt } = arcTo(-10, 0);
    const { x, y } = screenAt(0.6);
    expect(arcDistance(view, frame, curve, x + 7, y, 8)).toBeCloseTo(7, 0);
    expect(arcDistance(view, frame, curve, x + 9, y, 8)).toBe(Infinity);
  });

  it("ignores what is behind the Earth", () => {
    const { curve, screenAt } = arcTo(0, 180);
    const hidden = screenAt(0.95);
    expect(arcDistance(view, frame, curve, hidden.x, hidden.y, 8)).toBe(
      Infinity,
    );
    const shown = screenAt(0.2);
    expect(arcDistance(view, frame, curve, shown.x, shown.y, 8)).toBeLessThan(
      0.5,
    );
  });
});
