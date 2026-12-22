import { describe, expect, it } from "vitest";
import asset from "../../assets/earth/land-50m.json";
import { coastSegments, decodeRings, unrollRing } from "./coastline";

const rings = decodeRings();

describe("the coastline asset", () => {
  it("decodes to what the generator wrote", () => {
    expect(rings).toHaveLength(asset.rings);
    const points = rings.reduce((sum, ring) => sum + ring.length / 2, 0);
    expect(points).toBe(asset.points);
    for (const ring of rings) {
      expect(ring[0]).toBe(ring.at(-2));
      expect(ring[1]).toBe(ring.at(-1));
      for (let i = 0; i < ring.length; i += 2) {
        expect(Math.abs(ring[i]!)).toBeLessThanOrEqual(180);
        expect(Math.abs(ring[i + 1]!)).toBeLessThanOrEqual(90);
      }
    }
  });

  it("names its source", () => {
    expect(asset.source).toMatch(/Natural Earth.*public domain/);
  });

  it("has no segment that cuts through the globe", () => {
    const segments = coastSegments(rings);
    for (let i = 0; i < segments.length; i += 6) {
      const [ax, ay, az, bx, by, bz] = segments.subarray(i, i + 6);
      expect(Math.hypot(ax! - bx!, ay! - by!, az! - bz!)).toBeLessThan(0.12);
    }
  });
});

describe("unrollRing", () => {
  it("continues past the date line", () => {
    const ring = Float32Array.of(179, 0, -179, 0, -179, 1, 179, 1, 179, 0);
    expect([...unrollRing(ring)]).toEqual([
      179, 0, 181, 0, 181, 1, 179, 1, 179, 0,
    ]);
  });

  it("closes a ring around the pole along the edge of the map", () => {
    const ring = Float32Array.of(0, -70, 120, -70, -120, -70, 0, -70);
    expect([...unrollRing(ring)]).toEqual([
      0, -70, 120, -70, 240, -70, 360, -70, 360, -90, 0, -90,
    ]);
  });
});
