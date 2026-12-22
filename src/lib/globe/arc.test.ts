import { describe, expect, it } from "vitest";
import type { Origin } from "../ipc/generated/Origin";
import {
  arcHeight,
  arcPoint,
  azimuth,
  HUB_LIFT,
  HUB_RING,
  newCurve,
  originFrame,
  shapeArc,
} from "./arc";
import { cross, dot, toVector, vec3, type Vec3 } from "./geo";

const NEUTRAL: Origin = { kind: "neutral" };
const chosen = (lat: number, lon: number): Origin => ({
  kind: "chosen",
  label: "",
  lat,
  lon,
});

function build(origin: Origin, lat: number, lon: number, bow = 0) {
  const frame = originFrame(origin);
  const curve = newCurve();
  const place = toVector(lat, lon);
  shapeArc(frame, place, curve);
  curve.bow = bow;
  return {
    place,
    curve,
    frame,
    at: (t: number) => arcPoint(frame, curve, t, vec3()),
  };
}

const altitude = (p: Vec3) => Math.hypot(p.x, p.y, p.z) - 1;

function expectSame(a: Vec3, b: Vec3) {
  expect(a.x).toBeCloseTo(b.x, 6);
  expect(a.y).toBeCloseTo(b.y, 6);
  expect(a.z).toBeCloseTo(b.z, 6);
}

const PLACES = [
  ["near", 53, -6],
  ["far", -33.6, 150],
  ["over the date line", 64, -179.5],
  ["north pole", 90, 0],
  ["south pole", -90, 0],
  ["identical", 52.5, 13.4],
  ["antipodal", -52.5, -166.6],
] as const;

describe.each([
  ["neutral", NEUTRAL],
  ["chosen", chosen(52.5, 13.4)],
])("an arc from a %s origin", (_, origin) => {
  it.each(PLACES)("%s: ends at the place, above ground", (_, lat, lon) => {
    for (const bow of [0, 0.3, -0.3]) {
      const { at, place } = build(origin, lat, lon, bow);
      expectSame(at(1), place);
      for (let i = 1; i < 50; i++) {
        const p = at(i / 50);
        expect(altitude(p)).toBeGreaterThan(0);
        expect(altitude(p)).toBeLessThan(0.45);
      }
    }
  });
});

describe("the chosen origin", () => {
  it("starts on the surface at the point", () => {
    expectSame(build(chosen(52.5, 13.4), -33, 18).at(0), toVector(52.5, 13.4));
  });

  it("follows the great circle", () => {
    const from = toVector(35.7, 139.7);
    const { at, place } = build(chosen(35.7, 139.7), 37.8, -122.4);
    const normal = cross(from, place);
    for (let t = 0; t <= 1; t += 0.1) {
      expect(dot(at(t), normal)).toBeCloseTo(0, 9);
    }
  });

  it("rises higher for greater distances", () => {
    let previous = 0;
    for (let degrees = 10; degrees <= 180; degrees += 10) {
      const height = arcHeight((degrees * Math.PI) / 180, false);
      expect(height).toBeGreaterThan(previous);
      previous = height;
    }
  });

  it("draws a loop, not a point, for the same place", () => {
    const { at } = build(chosen(38, -78.5), 38, -78.5);
    expect(altitude(at(0.5))).toBeGreaterThan(0.04);
    const [a, b] = [at(0.25), at(0.75)];
    expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeGreaterThan(0.03);
  });
});

describe("the neutral origin", () => {
  it("starts on a ring clear of the surface, on the side of the place", () => {
    const start = build(NEUTRAL, 10, 90).at(0);
    expect(start.x).toBeCloseTo(HUB_RING, 6);
    expect(start.y).toBeCloseTo(1 + HUB_LIFT, 6);
    expect(start.z).toBeCloseTo(0, 6);
  });

  it("keeps an arc on the meridian of its place", () => {
    const { at } = build(NEUTRAL, -33, 90);
    for (let t = 0; t <= 1; t += 0.1) expect(at(t).z).toBeCloseTo(0, 9);
  });

  it("uses longitude as azimuth, and bows towards larger ones", () => {
    const { curve, frame, at } = build(NEUTRAL, 0, 40, 0.1);
    expect(azimuth(frame, curve)).toBeCloseTo((40 * Math.PI) / 180, 9);
    const middle = at(0.5);
    expect(Math.atan2(middle.x, middle.z)).toBeGreaterThan(
      (40 * Math.PI) / 180,
    );
  });
});

it("bows towards larger azimuths from a chosen origin too", () => {
  const { curve, frame, at } = build(chosen(20, 30), 0, 60, 0.1);
  const middle = at(0.5);
  const turned = Math.atan2(
    dot(middle, frame.quarter),
    dot(middle, frame.zero),
  );
  expect(turned).toBeGreaterThan(azimuth(frame, curve));
});
