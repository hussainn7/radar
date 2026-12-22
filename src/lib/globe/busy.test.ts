import { expect, it } from "vitest";
import type { RouteView } from "../contract";
import { busyLongitude } from "./busy";

let id = 0;
const at = (...longitudes: number[]): RouteView[] =>
  longitudes.map((lon) => ({
    id: `route ${++id}`,
    appId: "app",
    placeId: `at ${lon}`,
    lat: 10,
    lon,
    direction: "outgoing",
    connections: 1,
    endpoints: 1,
    presence: 1,
    firstSeen: 0,
  }));

it("looks at the middle of what is close together", () => {
  expect(busyLongitude(at(-120, -80))).toBeCloseTo(-100);
  expect(Math.abs(busyLongitude(at(170, -170))!)).toBeCloseTo(180);
});

it("counts a place once, however many apps are there", () => {
  expect(busyLongitude(at(0, 0, 0, 0, 40))).toBeCloseTo(20);
});

it("has no favourite side for places all around, or for none", () => {
  expect(busyLongitude(at(-120, 0, 120))).toBeNull();
  expect(busyLongitude([])).toBeNull();
});
