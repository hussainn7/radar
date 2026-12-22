import { describe, expect, it } from "vitest";
import {
  angleBetween,
  dot,
  tangentTowards,
  toLatLon,
  toVector,
  vec3,
  wrapLon,
} from "./geo";

describe("coordinates", () => {
  it("puts north up and east to the right of the prime meridian", () => {
    expect(toVector(90, 0).y).toBeCloseTo(1);
    expect(toVector(0, 0).z).toBeCloseTo(1);
    expect(toVector(0, 90).x).toBeCloseTo(1);
  });

  it("returns to the same latitude and longitude", () => {
    for (const [lat, lon] of [
      [0, 0],
      [38, -78.5],
      [-36.9, 174.7],
      [71, -179.99],
      [-89.9, 12],
    ] as const) {
      const back = toLatLon(toVector(lat, lon));
      expect(back.lat).toBeCloseTo(lat, 9);
      expect(back.lon).toBeCloseTo(lon, 9);
    }
  });

  it("wraps longitudes", () => {
    expect(wrapLon(190)).toBe(-170);
    expect(wrapLon(-190)).toBe(170);
    expect(wrapLon(180)).toBe(-180);
    expect(wrapLon(725)).toBe(5);
  });
});

describe("angles and tangents", () => {
  it("measures tiny and nearly opposite angles", () => {
    const a = toVector(10, 20);
    expect(angleBetween(a, a)).toBe(0);
    expect(angleBetween(a, toVector(10, 20.0001))).toBeGreaterThan(1e-6);
    expect(angleBetween(a, toVector(-10, -160))).toBeCloseTo(Math.PI, 9);
  });

  it("crosses the date line the short way", () => {
    expect(angleBetween(toVector(0, 179), toVector(0, -179))).toBeCloseTo(
      (2 * Math.PI) / 180,
      9,
    );
    const tangent = tangentTowards(toVector(0, 179), toVector(0, -179), vec3());
    expect(dot(tangent, toVector(0, -91))).toBeCloseTo(1, 6);
  });

  it.each([
    ["identical", toVector(40, 10), toVector(40, 10)],
    ["antipodal", toVector(40, 10), toVector(-40, -170)],
    ["both at the pole", toVector(90, 0), toVector(90, 0)],
  ])("finds some unit tangent for %s points", (_, from, to) => {
    const tangent = tangentTowards(from, to, vec3());
    expect(dot(tangent, tangent)).toBeCloseTo(1, 9);
    expect(dot(tangent, from)).toBeCloseTo(0, 9);
  });
});
