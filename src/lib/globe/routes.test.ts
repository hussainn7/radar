import { beforeEach, describe, expect, it } from "vitest";
import type { GlobeView, RouteView } from "../contract";
import { ArcLayer } from "./layers/arcs";
import { MarkerLayer } from "./layers/markers";
import { FrameUniforms } from "./layers/shared";
import { RouteSet } from "./routes";

const route = (id: string, change: Partial<RouteView> = {}): RouteView => ({
  id,
  appId: "app",
  placeId: "place",
  lat: 50,
  lon: 8,
  direction: "outgoing",
  connections: 1,
  endpoints: 1,
  presence: 1,
  firstSeen: 0,
  ...change,
});

const view = (
  routes: RouteView[],
  change: Partial<GlobeView> = {},
): GlobeView => ({
  routes,
  origin: { kind: "neutral" },
  selectedRouteId: null,
  isolatedAppId: null,
  labels: new Map(),
  ...change,
});

const PRESENCE = 8;
const FOCUS = 9;

let arcs: ArcLayer;
let markers: MarkerLayer;
let set: RouteSet;

beforeEach(() => {
  const uniforms = new FrameUniforms();
  arcs = new ArcLayer(uniforms, 4);
  markers = new MarkerLayer(uniforms, 4);
  set = new RouteSet(arcs, markers);
});

const settle = () => {
  while (set.ease(16, false));
  set.upload();
};
const instance = (id: string, field: number) =>
  arcs.data[arcs.offset(set.routeTable.indexOf(id)!) + field]!;

describe("RouteSet", () => {
  it("writes presence as it is given, forwards and backwards", () => {
    for (const presence of [0.25, 0.5, 1, 0.5, 0.25]) {
      set.apply(view([route("a", { presence })]));
      set.upload();
      expect(instance("a", PRESENCE)).toBe(presence);
    }
  });

  it("changes instances in place", () => {
    const { data } = arcs;
    const { geometry } = arcs.mesh;
    set.apply(view([route("a"), route("b", { placeId: "other", lon: 90 })]));
    settle();
    const before = instance("b", 0);
    set.apply(view([route("b", { placeId: "other", lon: 90 })]));
    settle();
    expect(arcs.data).toBe(data);
    expect(arcs.mesh.geometry).toBe(geometry);
    expect(instance("b", 0)).toBe(before);
    expect(arcs.data[arcs.offset(0) + PRESENCE]).toBe(0);
  });

  it("grows beyond its capacity and keeps going", () => {
    const routes = Array.from({ length: 21 }, (_, i) =>
      route(`r${i}`, { placeId: `p${i}`, lon: i * 5 }),
    );
    set.apply(view(routes));
    settle();
    expect(set.routeTable.high).toBe(21);
    expect(arcs.data.length).toBe(32 * 12);
    expect(instance("r20", PRESENCE)).toBe(1);
  });

  it("does not bow a route that is alone, and fans several out", () => {
    set.apply(view([route("a")]));
    settle();
    expect(set.route("a")!.curve.bow).toBe(0);
    set.apply(view([route("a"), route("b"), route("c")]));
    settle();
    const bows = ["a", "b", "c"].map((id) => set.route(id)!.curve.bow);
    expect(bows[0]).toBeLessThan(0);
    expect(bows[1]).toBeCloseTo(0, 9);
    expect(bows[2]).toBeCloseTo(-bows[0]!, 9);
  });

  it("ends in the same shape whatever happened before", () => {
    const routes = [
      route("a"),
      route("b"),
      route("c", { lon: 9, placeId: "q" }),
    ];
    set.apply(view([...routes].reverse()));
    set.apply(view([routes[1]!]));
    set.apply(view(routes));
    settle();
    const other = new RouteSet(arcs, markers);
    other.apply(view(routes));
    for (const { id } of routes) {
      expect(set.route(id)!.curve).toEqual(other.route(id)!.curve);
    }
  });

  it("dims other apps gradually and brings them back", () => {
    const routes = [route("a"), route("b", { appId: "other", placeId: "q" })];
    set.apply(view(routes));
    set.apply(view(routes, { isolatedAppId: "app" }));
    set.ease(16, false);
    expect(set.route("b")!.focus).toBeGreaterThan(0);
    expect(set.route("b")!.focus).toBeLessThan(1);
    settle();
    expect(instance("a", FOCUS)).toBe(1);
    expect(instance("b", FOCUS)).toBe(0);
    expect(set.reachable(set.route("b")!)).toBe(false);
    set.apply(view(routes));
    set.ease(16, true);
    expect(set.route("b")!.focus).toBe(1);
  });

  it("starts a new route at its final emphasis instead of flashing", () => {
    set.apply(view([route("a")], { isolatedAppId: "app" }));
    set.apply(
      view([route("a"), route("b", { appId: "other", placeId: "q" })], {
        isolatedAppId: "app",
      }),
    );
    expect(set.route("b")!.focus).toBe(0);
    expect(set.place("q")!.focus).toBe(0);
  });

  it("puts the selected route forward and the rest aside", () => {
    set.apply(view([route("a"), route("b")], { selectedRouteId: "a" }));
    settle();
    expect(set.route("a")!.focus).toBe(2);
    expect(set.route("b")!.focus).toBeLessThan(1);
    expect(set.reachable(set.route("b")!)).toBe(true);
  });

  it("sizes a place by its connections", () => {
    set.apply(view([route("a")]));
    const small = set.place("place")!.radius;
    set.apply(view([route("a", { connections: 6 }), route("b")]));
    expect(set.place("place")!.radius).toBeGreaterThan(small);
  });

  it("reports when the origin moves and reshapes every arc", () => {
    const routes = [route("a")];
    expect(set.apply(view(routes))).toBe(true);
    expect(set.apply(view(routes))).toBe(false);
    const { angle } = set.route("a")!.curve;
    const origin = { kind: "chosen", label: "", lat: 0, lon: 0 } as const;
    expect(set.apply(view(routes, { origin }))).toBe(true);
    expect(set.route("a")!.curve.angle).not.toBe(angle);
    expect(set.apply(view(routes, { origin: { ...origin } }))).toBe(false);
  });
});
