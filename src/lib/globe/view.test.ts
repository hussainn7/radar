import { describe, expect, it } from "vitest";
import { toLatLon, toVector, vec3 } from "./geo";
import { MAX_ZOOM, MIN_ZOOM, View, type Inset } from "./view";

const NO_INSET: Inset = { left: 0, right: 0, top: 0, bottom: 0 };

function makeView(
  pose = { lat: 24, lon: -34, zoom: 1 },
  inset = NO_INSET,
  headroom = 0,
) {
  const view = new View();
  view.update(pose, 1440, 900, inset, headroom);
  return view;
}

const project = (view: View, lat: number, lon: number) =>
  view.project(toVector(lat, lon), { x: 0, y: 0, depth: 0 });

describe("View", () => {
  it("shows the camera's own latitude and longitude in the middle", () => {
    const p = project(makeView(), 24, -34);
    expect(p.x).toBeCloseTo(720);
    expect(p.y).toBeCloseTo(450);
  });

  it("keeps north up and east right", () => {
    const view = makeView();
    expect(project(view, 30, -34).y).toBeLessThan(450);
    expect(project(view, 24, -20).x).toBeGreaterThan(720);
  });

  it("centres in what the panels leave", () => {
    const view = makeView(undefined, {
      left: 300,
      right: 100,
      top: 60,
      bottom: 120,
    });
    const p = project(view, 24, -34);
    expect(p.x).toBeCloseTo(300 + 1040 / 2);
    expect(p.y).toBeCloseTo(60 + 720 / 2);
    expect(view.radius).toBeLessThan(720 / 2);
  });

  it("keeps the globe a circle of `radius` when it is off centre", () => {
    const view = makeView(undefined, { ...NO_INSET, left: 500 });
    const { radius, centreX, centreY } = view;
    const out = vec3();
    for (let angle = 0; angle < 6.2; angle += 0.4) {
      const [c, s] = [Math.cos(angle), Math.sin(angle)];
      const hit = (r: number) =>
        view.surfaceAt(centreX + c * r, centreY + s * r, out);
      expect(hit(radius - 0.01)).toBe(true);
      expect(hit(radius + 0.01)).toBe(false);
    }
  });

  it.each([MIN_ZOOM, 1, 2.5, MAX_ZOOM])(
    "finds the surface point it projected, at zoom %s",
    (zoom) => {
      const view = makeView({ lat: -20, lon: 175, zoom });
      for (const [lat, lon] of [
        [-20, 175],
        [-10, -178],
        [-33.4, 160.6],
      ] as const) {
        const { x, y } = project(view, lat, lon);
        const out = vec3();
        expect(view.surfaceAt(x, y, out)).toBe(true);
        expect(toLatLon(out).lat).toBeCloseTo(lat, 6);
        expect(toLatLon(out).lon).toBeCloseTo(lon, 6);
      }
    },
  );

  it("writes a clip matrix that agrees with `project`", () => {
    const view = makeView(
      { lat: 40, lon: 100, zoom: 1.7 },
      { left: 280, right: 0, top: 40, bottom: 90 },
      1,
    );
    const m = new Float64Array(16) as unknown as number[];
    view.writeMatrix(m);
    const p = toVector(20, 80);
    const row = (i: number) =>
      m[i]! * p.x + m[i + 4]! * p.y + m[i + 8]! * p.z + m[i + 12]!;
    const w = row(3);
    const expected = view.project(p, { x: 0, y: 0, depth: 0 });
    expect(((row(0) / w + 1) / 2) * 1440).toBeCloseTo(expected.x, 6);
    expect(((1 - row(1) / w) / 2) * 900).toBeCloseTo(expected.y, 6);
    expect(w).toBeCloseTo(expected.depth, 9);
  });

  it("knows what the Earth hides", () => {
    const view = makeView({ lat: 0, lon: 0, zoom: 1 });
    expect(view.hides(toVector(0, 0))).toBe(false);
    expect(view.hides(toVector(0, 70))).toBe(false);
    expect(view.hides(toVector(0, 180))).toBe(true);
    expect(view.hides(toVector(0, 100))).toBe(true);
    // High above the far side, beyond the limb.
    const high = toVector(0, 100);
    expect(view.hides({ x: high.x * 1.3, y: 0, z: high.z * 1.3 })).toBe(false);
    // Above the near side.
    expect(view.hides({ x: 0, y: 0, z: 1.3 })).toBe(false);
  });

  it("never lets an arc reach the camera", () => {
    expect(
      makeView({ lat: 0, lon: 0, zoom: MAX_ZOOM }).distance,
    ).toBeGreaterThan(1.6);
  });

  it("copes with panels wider than the window", () => {
    const view = makeView(undefined, { ...NO_INSET, left: 900, right: 900 });
    expect(view.radius).toBeGreaterThan(0);
    expect(Number.isFinite(view.focal)).toBe(true);
  });
});
