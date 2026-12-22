import { describe, expect, it } from "vitest";
import { CameraRig, flightPose, HOME } from "./camera";
import { angleBetween, toVector, wrapLon } from "./geo";
import type { CameraPose } from "./view";

const pose = (lat: number, lon: number, zoom = 1): CameraPose => ({
  lat,
  lon,
  zoom,
});

function run(rig: CameraRig, ms: number, step = 16): boolean {
  let moving = false;
  for (let t = 0; t < ms; t += step) moving = rig.advance(step);
  return moving;
}

function still(): CameraRig {
  const rig = new CameraRig();
  rig.spinning = false;
  return rig;
}

describe("flightPose", () => {
  it.each([
    [pose(21, -34), pose(35, 139)],
    [pose(0, 170), pose(-20, -170, 3)],
    [pose(10, 0), pose(-10, 180)],
    [pose(48, 10), pose(48, 10, 2)],
  ])("goes from one pose to the other, %#", (from, to) => {
    const out = pose(0, 0);
    flightPose(from, to, 0, out);
    expect(out.lat).toBeCloseTo(from.lat, 6);
    expect(wrapLon(out.lon - from.lon)).toBeCloseTo(0, 6);
    flightPose(from, to, 1, out);
    expect(out.lat).toBeCloseTo(to.lat, 6);
    expect(Math.abs(wrapLon(out.lon - to.lon + 90) - 90)).toBeCloseTo(0, 6);
    expect(out.zoom).toBeCloseTo(to.zoom, 6);
  });

  it("follows the great circle away from the poles", () => {
    const [from, to] = [pose(10, 0), pose(30, 70)];
    const out = pose(0, 0);
    flightPose(from, to, 0.5, out);
    const [a, m, b] = [from, out, to].map((p) => toVector(p.lat, p.lon));
    expect(angleBetween(a!, m!)).toBeCloseTo(angleBetween(m!, b!), 6);
    expect(angleBetween(a!, m!) * 2).toBeCloseTo(angleBetween(a!, b!), 6);
  });

  it("never swings the horizon around near a pole", () => {
    const [from, to] = [pose(40, 0), pose(40, 175)];
    const out = pose(0, 0);
    let previous = 0;
    for (let i = 1; i <= 100; i++) {
      flightPose(from, to, i / 100, out);
      expect(out.lat).toBeLessThan(60);
      expect(Math.abs(out.lon - previous)).toBeLessThan(4);
      previous = out.lon;
    }
  });
});

describe("CameraRig", () => {
  it("rotates slowly eastwards when left alone", () => {
    const rig = new CameraRig();
    expect(run(rig, 6000)).toBe(true);
    expect(rig.pose.lon).toBeLessThan(HOME.lon - 5);
    expect(rig.pose.lon).toBeGreaterThan(HOME.lon - 13);
    expect(rig.pose.lat).toBe(HOME.lat);
  });

  it("yields to input and resumes after a while", () => {
    const rig = new CameraRig();
    run(rig, 2000);
    rig.nudge({ lon: 10 });
    run(rig, 2000);
    const { lon } = rig.pose;
    run(rig, 2000);
    expect(rig.pose.lon).toBeCloseTo(lon, 1);
    run(rig, 6000);
    expect(rig.pose.lon).toBeLessThan(lon - 2);
  });

  it("comes to rest, so that rendering can stop", () => {
    const rig = still();
    rig.grab();
    rig.drag(1, 5, 16);
    rig.release(0);
    expect(run(rig, 100)).toBe(true);
    expect(run(rig, 5000)).toBe(false);
    expect(rig.pose.lon).toBeGreaterThan(HOME.lon + 5);
  });

  it("does not glide if the pointer rested before the release", () => {
    const rig = still();
    rig.grab();
    rig.drag(0, 5, 16);
    rig.release(200);
    run(rig, 3000);
    expect(rig.pose.lon).toBeCloseTo(HOME.lon + 5, 2);
  });

  it("keeps the poles and the zoom within limits", () => {
    const rig = still();
    rig.nudge({ lat: 500, zoom: 1000 });
    run(rig, 3000);
    expect(rig.pose.lat).toBe(78);
    expect(rig.pose.zoom).toBe(5);
    rig.nudge({ lat: -500, zoom: 1e-6 });
    run(rig, 3000);
    expect(rig.pose.lat).toBe(-78);
    expect(rig.pose.zoom).toBe(0.7);
  });

  it("flies, and lets input interrupt the flight", () => {
    const rig = still();
    rig.flyTo({ lat: 0, lon: 100 });
    run(rig, 3000);
    expect(rig.pose.lat).toBeCloseTo(0, 9);
    expect(rig.pose.lon).toBeCloseTo(100, 9);
    rig.flyTo({ lat: 0, lon: 0 });
    run(rig, 400);
    rig.touch();
    const { lon } = rig.pose;
    run(rig, 2000);
    expect(rig.pose.lon).toBeCloseTo(lon, 2);
    expect(rig.flying).toBe(false);
  });

  it("cuts instead of flying when motion is reduced", () => {
    const rig = still();
    rig.immediate = true;
    rig.flyTo({ lat: 12, lon: 34 });
    expect(rig.pose).toMatchObject({ lat: 12, lon: 34 });
    expect(rig.advance(16)).toBe(false);
  });

  it("does not depend on the frame rate", () => {
    const [a, b] = [still(), still()];
    for (const rig of [a, b]) rig.nudge({ lat: 20, lon: 30 });
    run(a, 160, 16);
    run(b, 160, 8);
    expect(a.pose.lon).toBeCloseTo(b.pose.lon, 6);
  });
});
