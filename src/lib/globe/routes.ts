import type { Origin } from "../ipc/generated/Origin";
import type { GlobePick, GlobeView, RouteView } from "../contract";
import {
  azimuth,
  newCurve,
  originFrame,
  sameOrigin,
  shapeArc,
  type OriginFrame,
} from "./arc";
import { approach, clamp } from "./easing";
import { toVector, vec3, type Vec3 } from "./geo";
import { LaneSpreader } from "./lanes";
import type { ArcInstance, ArcLayer } from "./layers/arcs";
import type { MarkerLayer } from "./layers/markers";
import { SlotTable } from "./slots";
import { COLORS, NEUTRAL, parseColor, type Rgb } from "./style";

/** Arcs to one place also differ in height, so they part from the side too. */
const STACK_STEP = 0.13;
const STACK_TOTAL = 0.7;
/** Radians between neighbouring arcs, less when there are very many. */
const LANE_GAP = 0.04;
const LANES_TOTAL = 5;
const EASE = 9;
/** Up to this many arcs and dots have their full size. */
const ROOMY_ARCS = 40;
const ROOMY_DOTS = 36;

const DIMMED = 0;
const ASIDE = 0.35;
const NORMAL = 1;
const HOVERED = 1.6;
const SELECTED = 2;

export interface RouteSlot extends ArcInstance {
  id: string;
  appId: string;
  placeId: string;
  connections: number;
  lat: number;
  lon: number;
  place: Vec3;
  /** Before lanes tilt it: the height that the distance alone gives. */
  baseHeight: number;
  azimuth: number;
  wantedBow: number;
  /** Extra height as a share of `baseHeight`, for routes to one place. */
  rise: number;
  wantedRise: number;
  wantedFocus: number;
}

export interface PlaceSlot {
  id: string;
  place: Vec3;
  /** That of the route that matters most here. */
  color: Rgb;
  /** Connections, each counted by its presence. */
  weight: number;
  radius: number;
  presence: number;
  focus: number;
  wantedFocus: number;
}

/**
 * The routes and places on screen. `apply` compares a view with what is there
 * and changes only that; `ease` moves the parts that are not a function of the
 * playhead, which are dimming and the spacing between arcs.
 */
export class RouteSet {
  readonly routes: RouteSlot[] = [];
  readonly places: PlaceSlot[] = [];
  readonly routeTable = new SlotTable();
  readonly placeTable = new SlotTable();
  frame: OriginFrame = originFrame({ kind: "neutral" });
  isolatedAppId: string | null = null;
  selectedRouteId: string | null = null;
  /** Whether anything hops along an arc. */
  flowing = false;
  /** Whether the last `apply` brought anything new. */
  changed = false;

  private origin: Origin | null = null;
  private hovered: GlobePick = null;
  private readonly lanes = new LaneSpreader();
  private readonly order: RouteSlot[] = [];
  /** Indices in the order of drawing: what matters most comes last. */
  private readonly routeOrder: number[] = [];
  private readonly placeOrder: number[] = [];
  private arrived = 1;
  private readonly leading: (RouteSlot | null)[] = [];
  private colors: GlobeView["colors"] = null;
  private readonly azimuths: number[] = [];
  private readonly offsets: number[] = [];
  private arcsDirty = true;
  private markersDirty = true;

  constructor(
    private readonly arcs: ArcLayer,
    private readonly markers: MarkerLayer,
  ) {}

  /** Returns whether the origin moved. */
  apply(view: GlobeView): boolean {
    const originMoved = !this.origin || !sameOrigin(this.origin, view.origin);
    if (originMoved) {
      this.origin = view.origin;
      this.frame = originFrame(view.origin);
      this.arcs.setOrigin(this.frame);
      this.markers.setOrigin(this.frame);
    }
    this.changed =
      originMoved ||
      this.isolatedAppId !== view.isolatedAppId ||
      this.selectedRouteId !== view.selectedRouteId;
    this.isolatedAppId = view.isolatedAppId;
    this.selectedRouteId = view.selectedRouteId;
    this.colors = view.colors;

    const before = this.routeTable.size;
    let reordered = originMoved;
    this.routeTable.begin();
    this.placeTable.begin();
    this.flowing = false;
    for (const place of this.places) place.weight = place.presence = 0;
    for (const route of view.routes) {
      if (this.applyRoute(route, originMoved)) reordered = true;
    }
    this.routeTable.sweep(this.freeRoute);
    this.placeTable.sweep(this.freePlace);
    if (reordered || this.routeTable.size !== before) {
      this.changed = true;
      this.assignLanes(originMoved);
    }
    if (this.changed) {
      this.resize();
      this.retarget();
      this.arcsDirty = this.markersDirty = true;
    }
    return originMoved;
  }

  setHover(pick: GlobePick): void {
    this.hovered = pick;
    this.retarget();
    this.arcsDirty = this.markersDirty = true;
  }

  /** 0 to 1: scales the presence of every place, to let all dots come in. */
  setArrived(arrived: number): void {
    if (this.arrived === arrived) return;
    this.arrived = arrived;
    this.markersDirty = true;
  }

  /** Returns whether anything still eases. */
  ease(ms: number, immediate: boolean): boolean {
    let easing = false;
    for (let i = 0; i < this.routeTable.high; i++) {
      const slot = this.routes[i]!;
      if (this.routeTable.keyAt(i) === null) continue;
      if (
        slot.curve.bow === slot.wantedBow &&
        slot.rise === slot.wantedRise &&
        slot.focus === slot.wantedFocus
      ) {
        continue;
      }
      const bow = immediate
        ? slot.wantedBow
        : approach(slot.curve.bow, slot.wantedBow, EASE, ms, 0.0003);
      const rise = immediate
        ? slot.wantedRise
        : approach(slot.rise, slot.wantedRise, EASE, ms, 0.002);
      spreadArc(slot, bow, rise);
      slot.focus = immediate
        ? slot.wantedFocus
        : approach(slot.focus, slot.wantedFocus, EASE, ms, 0.004);
      easing = this.arcsDirty = true;
    }
    for (let i = 0; i < this.placeTable.high; i++) {
      const slot = this.places[i]!;
      if (this.placeTable.keyAt(i) === null) continue;
      if (slot.focus === slot.wantedFocus) continue;
      slot.focus = immediate
        ? slot.wantedFocus
        : approach(slot.focus, slot.wantedFocus, EASE, ms, 0.004);
      easing = this.markersDirty = true;
    }
    return easing;
  }

  /** Writes changed instances to the draw calls. */
  upload(): void {
    if (this.arcsDirty) {
      const count = this.routeTable.high;
      this.arcs.reserve(count);
      for (let i = 0; i < count; i++) {
        const index = this.routeOrder[i]!;
        if (this.routeTable.keyAt(index) === null) this.arcs.clear(i);
        else this.arcs.write(i, this.routes[index]!);
      }
      this.arcs.commit(count);
      this.arcsDirty = false;
    }
    if (this.markersDirty) {
      const count = this.placeTable.high;
      this.markers.reservePlaces(count);
      for (let i = 0; i < count; i++) {
        const index = this.placeOrder[i]!;
        const { place, radius, presence, focus, color } = this.places[index]!;
        if (this.placeTable.keyAt(index) === null) this.markers.clear(i);
        else {
          const there = presence * this.arrived;
          this.markers.write(i, place, radius, there, focus, color);
        }
      }
      this.markers.commitPlaces(count);
      this.markersDirty = false;
    }
  }

  /** The buffers are gone, as after a lost context. */
  invalidate(): void {
    this.arcsDirty = this.markersDirty = true;
  }

  route(id: string): RouteSlot | null {
    const index = this.routeTable.indexOf(id);
    return index === undefined ? null : this.routes[index]!;
  }

  place(id: string): PlaceSlot | null {
    const index = this.placeTable.indexOf(id);
    return index === undefined ? null : this.places[index]!;
  }

  /** Whether an isolated app or an absent connection takes it out of reach. */
  reachable(slot: RouteSlot | PlaceSlot): boolean {
    return slot.wantedFocus > DIMMED && slot.presence > 0.05;
  }

  /** Returns whether the lanes must be assigned again. */
  private applyRoute(route: RouteView, originMoved: boolean): boolean {
    const index = this.routeTable.claim(route.id);
    const slot = (this.routes[index] ??= newRouteSlot());
    const fresh = slot.id !== route.id;
    const moved = slot.lat !== route.lat || slot.lon !== route.lon;
    if (fresh) {
      slot.id = route.id;
      slot.seed = seedOf(route.id);
      // NaN marks a value that starts at its target instead of easing there.
      slot.focus = slot.wantedBow = Number.NaN;
    }
    if (fresh || moved || originMoved) {
      slot.lat = route.lat;
      slot.lon = route.lon;
      toVector(route.lat, route.lon, slot.place);
      shapeArc(this.frame, slot.place, slot.curve);
      slot.baseHeight = slot.curve.height;
      spreadArc(slot, slot.curve.bow, slot.rise);
      slot.azimuth = azimuth(this.frame, slot.curve);
    }
    const presence = clamp(route.presence, 0, 1);
    const color = this.colors
      ? parseColor(this.colors.get(route.appId))
      : COLORS[route.direction];
    if (
      slot.color !== color ||
      slot.presence !== presence ||
      slot.connections !== route.connections ||
      slot.direction !== route.direction
    ) {
      this.changed = true;
    }
    slot.appId = route.appId;
    slot.placeId = route.placeId;
    slot.direction = route.direction;
    slot.connections = route.connections;
    slot.presence = presence;
    slot.color = color;
    if (slot.direction !== "unknown" && slot.presence > 0) this.flowing = true;

    const at = this.placeTable.claim(route.placeId);
    const place = (this.places[at] ??= newPlaceSlot());
    if (place.id !== route.placeId) {
      place.id = route.placeId;
      place.focus = Number.NaN;
      place.weight = place.presence = 0;
    }
    toVector(route.lat, route.lon, place.place);
    place.weight += route.connections * slot.presence;
    place.presence = Math.max(place.presence, slot.presence);
    return fresh || moved;
  }

  private readonly freeRoute = (index: number): void => {
    this.routes[index]!.id = "";
  };

  private readonly freePlace = (index: number): void => {
    const place = this.places[index]!;
    place.id = "";
    place.focus = place.wantedFocus;
  };

  /** Arcs and dots grow with their connections, and shrink in a crowd. */
  private resize(): void {
    const arcs = crowding(this.routeTable.size, ROOMY_ARCS, 0.25);
    for (let i = 0; i < this.routeTable.high; i++) {
      const slot = this.routes[i]!;
      slot.width =
        arcs * clamp(1.6 + 0.35 * Math.log2(slot.connections), 1.6, 3);
    }
    const dots = crowding(this.placeTable.size, ROOMY_DOTS, 0.55);
    for (let i = 0; i < this.placeTable.high; i++) {
      const slot = this.places[i]!;
      slot.radius =
        dots * clamp(2.8 + 0.8 * Math.log2(1 + slot.weight), 3.4, 6.5);
    }
  }

  /** Spreads arcs that leave the origin in nearly the same direction. */
  private assignLanes(originMoved: boolean): void {
    const { order, azimuths, offsets } = this;
    order.length = 0;
    for (let i = 0; i < this.routeTable.high; i++) {
      if (this.routeTable.keyAt(i) !== null) order.push(this.routes[i]!);
    }
    order.sort(byAzimuth);
    const count = order.length;
    azimuths.length = offsets.length = count;
    for (let i = 0; i < count; i++) azimuths[i] = order[i]!.azimuth;
    const gap = Math.min(LANE_GAP, LANES_TOTAL / count);
    this.lanes.spread(azimuths, count, gap, offsets);
    for (let i = 0; i < count; i++) {
      const slot = order[i]!;
      const fresh = Number.isNaN(slot.wantedBow);
      const near = clamp(slot.curve.angle / 1.2, 0.08, 1);
      slot.wantedBow = clamp(offsets[i]! * near, -0.5, 0.5);
      slot.wantedRise = this.stackAt(i);
      if (fresh || originMoved) {
        spreadArc(slot, slot.wantedBow, slot.wantedRise);
      }
    }
  }

  /** Centred on 0 among the routes to the same place, next to each other. */
  private stackAt(i: number): number {
    const { placeId } = this.order[i]!;
    let first = i;
    while (first > 0 && this.order[first - 1]!.placeId === placeId) first--;
    let end = i + 1;
    while (this.order[end]?.placeId === placeId) end++;
    const step = Math.min(STACK_STEP, STACK_TOTAL / (end - first));
    return (i - first - (end - first - 1) / 2) * step;
  }

  private retarget(): void {
    const { leading, routeOrder, placeOrder } = this;
    for (let i = 0; i < this.placeTable.high; i++) {
      this.places[i]!.wantedFocus = DIMMED;
      leading[i] = null;
    }
    for (let i = 0; i < this.routeTable.high; i++) {
      if (this.routeTable.keyAt(i) === null) continue;
      const slot = this.routes[i]!;
      slot.wantedFocus = this.focusOf(slot);
      if (Number.isNaN(slot.focus)) slot.focus = slot.wantedFocus;
      const at = this.placeTable.indexOf(slot.placeId)!;
      const place = this.places[at]!;
      place.wantedFocus = Math.max(place.wantedFocus, slot.wantedFocus);
      const lead = leading[at];
      if (!lead || byImportance(slot, lead) > 0) {
        leading[at] = slot;
        place.color = slot.color;
      }
    }
    for (let i = 0; i < this.placeTable.high; i++) {
      const place = this.places[i]!;
      if (Number.isNaN(place.focus)) place.focus = place.wantedFocus;
    }
    fillOrder(routeOrder, this.routeTable.high);
    routeOrder.sort(this.routesByImportance);
    fillOrder(placeOrder, this.placeTable.high);
    placeOrder.sort(this.placesByDepth);
  }

  private readonly routesByImportance = (a: number, b: number): number =>
    byImportance(this.routes[a]!, this.routes[b]!);

  /** Pins farther south stand in front of those behind them. */
  private readonly placesByDepth = (a: number, b: number): number => {
    const [one, two] = [this.places[a]!, this.places[b]!];
    return (
      one.wantedFocus - two.wantedFocus ||
      two.place.y - one.place.y ||
      compare(one.id, two.id)
    );
  };

  private focusOf(slot: RouteSlot): number {
    if (slot.id === this.selectedRouteId) return SELECTED;
    if (this.isolatedAppId !== null && slot.appId !== this.isolatedAppId) {
      return DIMMED;
    }
    const { hovered } = this;
    if (hovered?.kind === "route" && hovered.id === slot.id) return HOVERED;
    if (hovered?.kind === "place" && hovered.placeId === slot.placeId) {
      return HOVERED;
    }
    return this.selectedRouteId !== null && this.route(this.selectedRouteId)
      ? ASIDE
      : NORMAL;
  }
}

function spreadArc(slot: RouteSlot, bow: number, rise: number): void {
  slot.curve.bow = bow;
  slot.rise = rise;
  slot.curve.height = slot.baseHeight * (1 + rise);
}

/** 1 with room for all, then falling with the number, as a power of it. */
export const crowding = (count: number, roomy: number, power: number): number =>
  Math.min(1, (roomy / Math.max(1, count)) ** power);

function fillOrder(order: number[], count: number): void {
  order.length = count;
  for (let i = 0; i < count; i++) order[i] = i;
}

const byImportance = (a: RouteSlot, b: RouteSlot): number =>
  a.wantedFocus - b.wantedFocus ||
  a.connections - b.connections ||
  compare(b.id, a.id);

const byAzimuth = (a: RouteSlot, b: RouteSlot): number =>
  a.azimuth - b.azimuth ||
  a.curve.angle - b.curve.angle ||
  compare(a.direction, b.direction) ||
  compare(a.id, b.id);

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** From the id, so an arc's rhythm is the same in every run. */
export function seedOf(id: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    hash = Math.imul(hash ^ id.charCodeAt(i), 0x01000193);
  }
  // FNV-1a alone gives neighbours to ids that differ only at their end, and
  // then arcs side by side would hop in step.
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  return ((hash ^ (hash >>> 16)) >>> 0) / 2 ** 32;
}

const newRouteSlot = (): RouteSlot => ({
  id: "",
  appId: "",
  placeId: "",
  lat: Number.NaN,
  lon: Number.NaN,
  place: vec3(),
  curve: newCurve(),
  baseHeight: 0,
  azimuth: 0,
  direction: "unknown",
  color: NEUTRAL,
  connections: 0,
  width: 1,
  seed: 0,
  presence: 0,
  focus: 0,
  wantedBow: 0,
  rise: 0,
  wantedRise: 0,
  wantedFocus: 0,
});

const newPlaceSlot = (): PlaceSlot => ({
  id: "",
  place: vec3(),
  color: NEUTRAL,
  weight: 0,
  radius: 2,
  presence: 0,
  focus: 0,
  wantedFocus: 0,
});
