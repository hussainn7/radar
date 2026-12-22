import { beforeEach, describe, expect, it } from "vitest";
import type { GlobeView, RouteView } from "../contract";
import { ArcLayer } from "./layers/arcs";
import { MarkerLayer } from "./layers/markers";
import { FrameUniforms } from "./layers/shared";
import { NEUTRAL_COLOR } from "../palette";
import { crowding, RouteSet, seedOf } from "./routes";
import { COLORS } from "./style";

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
  colors: null,
  ...change,
});

const SEED = 7;
const PRESENCE = 8;
const FOCUS = 9;
const COLOR = 12;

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
/** Where a route is in the order of drawing. Its seed tells it apart. */
const position = (id: string): number => {
  const seed = Math.fround(set.route(id)!.seed);
  for (let i = 0; i < set.routeTable.high; i++) {
    const at = arcs.offset(i);
    if (arcs.data[at + SEED] === seed && arcs.data[at + PRESENCE]! > 0) {
      return i;
    }
  }
  throw new Error(`${id} is not drawn`);
};
const instance = (id: string, field: number) =>
  arcs.data[arcs.offset(position(id)) + field]!;
const colorOf = (id: string) => {
  const at = arcs.offset(position(id)) + COLOR;
  return [...arcs.data.subarray(at, at + 3)].map((v) => Math.round(v * 255));
};
const bytes = (hex: string) =>
  [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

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
    const [ribbon, balls] = arcs.meshes.map((mesh) => mesh.geometry);
    set.apply(view([route("a"), route("b", { placeId: "other", lon: 90 })]));
    settle();
    const before = instance("b", 0);
    set.apply(view([route("b", { placeId: "other", lon: 90 })]));
    settle();
    expect(arcs.data).toBe(data);
    expect(arcs.meshes[0]!.geometry).toBe(ribbon);
    expect(arcs.meshes[1]!.geometry).toBe(balls);
    expect(instance("b", 0)).toBe(before);
    // The place in the buffer that "a" left is empty.
    const drawn = [0, 1].map((i) => arcs.data[arcs.offset(i) + PRESENCE]);
    expect(drawn.sort()).toEqual([0, 1]);
  });

  it("grows beyond its capacity and keeps going", () => {
    const routes = Array.from({ length: 21 }, (_, i) =>
      route(`r${i}`, { placeId: `p${i}`, lon: i * 5 }),
    );
    set.apply(view(routes));
    settle();
    expect(set.routeTable.high).toBe(21);
    expect(arcs.data.length).toBe(32 * 16);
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

  it("takes the colour of the app, and a neutral one without an entry", () => {
    const colors = new Map([["app", "#ff5277"]]);
    const routes = [route("a"), route("b", { appId: "other", placeId: "q" })];
    set.apply(view(routes, { colors }));
    settle();
    expect(colorOf("a")).toEqual(bytes("#ff5277"));
    expect(colorOf("b")).toEqual(bytes(NEUTRAL_COLOR));
    expect(set.place("place")!.color).toBe(set.route("a")!.color);
  });

  it("notices a colour that changed inside the same map", () => {
    const colors = new Map([["app", "#ff5277"]]);
    const same = view([route("a")], { colors });
    set.apply(same);
    settle();
    set.apply(same);
    expect(set.changed).toBe(false);
    colors.set("app", "#4cc9ff");
    set.apply(same);
    settle();
    expect(set.changed).toBe(true);
    expect(colorOf("a")).toEqual(bytes("#4cc9ff"));
  });

  it("colours by direction without app colours", () => {
    const ids = ["outgoing", "incoming", "unknown"] as const;
    set.apply(view(ids.map((id) => route(id, { direction: id }))));
    for (const id of ids) expect(set.route(id)!.color).toBe(COLORS[id]);
  });

  it("gives a place the colour of the route that matters most there", () => {
    const colors = new Map([
      ["app", "#ff5277"],
      ["other", "#4cc9ff"],
    ]);
    const routes = [
      route("a", { connections: 1 }),
      route("b", { appId: "other", connections: 5 }),
    ];
    set.apply(view(routes, { colors }));
    expect(set.place("place")!.color).toBe(set.route("b")!.color);
    set.apply(view(routes, { colors, isolatedAppId: "app" }));
    expect(set.place("place")!.color).toBe(set.route("a")!.color);
  });

  it("draws the selected route last, over all others", () => {
    const routes = ["a", "b", "c"].map((id, i) =>
      route(id, { connections: 1 + i }),
    );
    set.apply(view(routes));
    settle();
    expect(position("c")).toBe(2);
    set.apply(view(routes, { selectedRouteId: "a" }));
    settle();
    expect(position("a")).toBe(2);
  });

  it("draws thinner arcs and smaller dots in a crowd", () => {
    const many = (count: number) =>
      Array.from({ length: count }, (_, i) =>
        route(`r${i}`, { placeId: `p${i}`, lon: i / 2 }),
      );
    set.apply(view(many(20)));
    const { width } = set.route("r0")!;
    const { radius } = set.place("p0")!;
    set.apply(view(many(400)));
    expect(set.route("r0")!.width).toBeLessThan(0.7 * width);
    expect(set.route("r0")!.width).toBeGreaterThan(0.8);
    expect(set.place("p0")!.radius).toBeLessThan(radius);
    expect(crowding(10, 40, 0.5)).toBe(1);
    expect(crowding(160, 40, 0.5)).toBe(0.5);
  });

  it("gives arcs with similar ids different rhythms", () => {
    const seeds = Array.from({ length: 64 }, (_, i) => seedOf(`route-${i}`));
    const tenths = new Set(seeds.map((seed) => Math.floor(seed * 10)));
    expect(tenths.size).toBe(10);
    const steps = seeds.slice(1).map((seed, i) => Math.abs(seed - seeds[i]!));
    const mean = steps.reduce((sum, step) => sum + step, 0) / steps.length;
    // One third for independent values.
    expect(mean).toBeGreaterThan(0.2);
    expect(seedOf("route-1")).toBe(seedOf("route-1"));
  });

  it("says whether a view brings anything new", () => {
    const routes = [route("a", { presence: 0.5 })];
    set.apply(view(routes));
    expect(set.changed).toBe(true);
    set.apply(view(routes.map((r) => ({ ...r }))));
    expect(set.changed).toBe(false);
    set.apply(view([route("a", { presence: 0.6 })]));
    expect(set.changed).toBe(true);
    set.apply(view([]));
    expect(set.changed).toBe(true);
  });

  it("lets the first dots come in without touching their presence", () => {
    set.setArrived(0);
    set.apply(view([route("a")]));
    settle();
    const size = () => markers.data[markers.offset(0) + 3]!;
    expect(size()).toBe(0);
    expect(set.reachable(set.place("place")!)).toBe(true);
    set.setArrived(1);
    set.upload();
    expect(size()).toBeGreaterThan(0);
  });
});
