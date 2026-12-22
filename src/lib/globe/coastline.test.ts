import { describe, expect, it } from "vitest";
import asset from "../../assets/earth/land-50m.json";
import {
  COAST_REACH,
  decodeEarth,
  distanceField,
  segments,
  type Lines,
} from "./coastline";

const earth = decodeEarth();
const WIDTH = 1024;
const field = distanceField(earth, WIDTH);

const at = (lat: number, lon: number, channel = 0): number => {
  const x = Math.floor(((lon + 180) / 360) * WIDTH);
  const y = Math.floor(((90 - lat) / 360) * WIDTH);
  return field[2 * (y * WIDTH + x) + channel]!;
};
/** Degrees from the coast, positive on land. */
const coast = (lat: number, lon: number): number =>
  (at(lat, lon) / 127.5 - 1) * COAST_REACH;

describe("the coastline asset", () => {
  it.each(["land", "ice", "borders"] as const)("decodes the %s", (kind) => {
    expect(earth[kind]).toHaveLength(asset[kind].count);
    const points = earth[kind].reduce((sum, line) => sum + line.length / 2, 0);
    expect(points).toBe(asset[kind].points);
  });

  it("closes every coast, or runs once around a pole", () => {
    const ends = (lines: Lines) =>
      lines.map((line) => [line.at(-2)! - line[0]!, line.at(-1)! - line[1]!]);
    for (const [lon, lat] of ends(earth.land)) {
      expect(lon).toBeCloseTo(0, 4);
      expect(lat).toBeCloseTo(0, 4);
    }
    const turns = ends(earth.ice).filter(([lon]) => Math.abs(lon!) > 1);
    expect(turns.map(([lon]) => Math.abs(lon!))).toEqual([360, 360]);
  });

  it("names its source", () => {
    expect(asset.source).toMatch(/Natural Earth.*public domain/);
  });
});

it("cuts lines into short pieces on the sphere", () => {
  const pieces = segments(earth.borders);
  const points = earth.borders.reduce((sum, line) => sum + line.length / 2, 0);
  expect(pieces.length / 6).toBe(points - earth.borders.length);
  for (let i = 0; i < pieces.length; i += 6) {
    const [ax, ay, az, bx, by, bz] = pieces.subarray(i, i + 6);
    expect(Math.hypot(ax!, ay!, az!)).toBeCloseTo(1, 5);
    // A longer chord would run visibly below the surface.
    expect(Math.hypot(ax! - bx!, ay! - by!, az! - bz!)).toBeLessThan(0.3);
  }
});

describe("distanceField", () => {
  it.each([
    ["Frankfurt", 50.1, 8.7],
    ["London", 51.5, -0.5],
    ["Tokyo", 36, 139.3],
    ["Nairobi", -1.3, 36.8],
    ["Chukotka, past the date line", 67, -175],
    ["Panama", 8.7, -80.5],
  ])("has land at %s", (_, lat, lon) => {
    expect(coast(lat, lon)).toBeGreaterThan(0);
  });

  it.each([
    ["the Atlantic", 30, -40],
    ["the Channel", 49.9, -2.5],
    ["the Strait of Gibraltar", 35.93, -5.6],
    ["the Red Sea", 20, 38.5],
    ["the Caspian Sea", 42, 50.5],
    ["the Pacific at the date line", 0, 179.9],
  ])("has water in %s", (_, lat, lon) => {
    expect(coast(lat, lon)).toBeLessThan(0);
  });

  it("covers both poles with ice, across the date line", () => {
    for (const lon of [-179.9, -90, 0, 90, 179.9]) {
      expect(at(89.9, lon)).toBe(255);
      expect(at(-89.9, lon)).toBe(255);
      expect(at(-89.9, lon, 1)).toBe(255);
    }
    expect(at(72, -40, 1)).toBeGreaterThan(200);
    expect(at(50, 10, 1)).toBeLessThan(128);
  });

  it("measures in degrees on the ground", () => {
    const square = Float32Array.of(9, 59, 11, 59, 11, 61, 9, 61, 9, 59);
    const one = distanceField({ land: [square], ice: [], borders: [] }, WIDTH);
    const read = (lat: number, lon: number): number => {
      const x = Math.round(((lon + 180) / 360) * WIDTH - 0.5);
      const y = Math.round(((90 - lat) / 360) * WIDTH - 0.5);
      return (one[2 * (y * WIDTH + x)]! / 127.5 - 1) * COAST_REACH;
    };
    expect(read(60, 10)).toBeCloseTo(0.5, 0);
    expect(read(60, 12.5)).toBeCloseTo(-0.75, 0);
    expect(read(60, 20)).toBeCloseTo(-COAST_REACH, 5);
  });
});
