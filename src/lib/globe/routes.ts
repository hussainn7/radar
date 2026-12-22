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

/** Arcs to one place also differ in height, so they part from the side too. */
const STACK_STEP = 0.13;
const STACK_TOTAL = 0.7;
/** Radians between neighbouring arcs, less when there are very many. */
const LANE_GAP = 0.04;
const LANES_TOTAL = 5;
const EASE = 9;

const DIMMED = 0;
const ASIDE = 0.35;
const NORMAL = 1;
const HOVERED = 1.6;
const SELECTED = 2;

export interface RouteSlot extends ArcInstance {
  id: string;
  appId: string;
  placeId: string;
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
  /** Whether any arc has a moving head. */
  flowing = false;

  private origin: Origin | null = null;
  private hovered: GlobePick = null;
  private readonly lanes = new LaneSpreader();
  private readonly order: RouteSlot[] = [];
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
    this.isolatedAppId = view.isolatedAppId;
    this.selectedRouteId = view.selectedRouteId;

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
    if (reordered || this.routeTable.size !== before)
      this.assignLanes(originMoved);
    this.retarget();
    this.arcsDirty = this.markersDirty = true;
    return originMoved;
  }

  setHover(pick: GlobePick): void {
    this.hovered = pick;
    this.retarget();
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
        if (this.routeTable.keyAt(i) === null) this.arcs.clear(i);
        else this.arcs.write(i, this.routes[i]!);
      }
      this.arcs.commit(count);
      this.arcsDirty = false;
    }
    if (this.markersDirty) {
      const count = this.placeTable.high;
      this.markers.reservePlaces(count);
      for (let i = 0; i < count; i++) {
        const { place, radius, presence, focus } = this.places[i]!;
        if (this.placeTable.keyAt(i) === null) this.markers.clear(i);
        else this.markers.write(i, place, radius, presence, focus);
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
    slot.appId = route.appId;
    slot.placeId = route.placeId;
    slot.direction = route.direction;
    slot.presence = clamp(route.presence, 0, 1);
    slot.width = clamp(1.15 + 0.3 * Math.log2(route.connections), 1.15, 2.4);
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
    place.radius = clamp(1.35 + 0.65 * Math.log2(1 + place.weight), 1.6, 5);
    return fresh || moved;
  }

  private readonly freeRoute = (index: number): void => {
    this.routes[index]!.id = "";
    this.arcs.clear(index);
  };

  private readonly freePlace = (index: number): void => {
    const place = this.places[index]!;
    place.id = "";
    place.focus = place.wantedFocus;
    this.markers.clear(index);
  };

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
    for (let i = 0; i < this.placeTable.high; i++) {
      this.places[i]!.wantedFocus = DIMMED;
    }
    for (let i = 0; i < this.routeTable.high; i++) {
      if (this.routeTable.keyAt(i) === null) continue;
      const slot = this.routes[i]!;
      slot.wantedFocus = this.focusOf(slot);
      if (Number.isNaN(slot.focus)) slot.focus = slot.wantedFocus;
      const place = this.place(slot.placeId)!;
      place.wantedFocus = Math.max(place.wantedFocus, slot.wantedFocus);
    }
    for (let i = 0; i < this.placeTable.high; i++) {
      const place = this.places[i]!;
      if (Number.isNaN(place.focus)) place.focus = place.wantedFocus;
    }
  }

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

const byAzimuth = (a: RouteSlot, b: RouteSlot): number =>
  a.azimuth - b.azimuth ||
  a.curve.angle - b.curve.angle ||
  compare(a.direction, b.direction) ||
  compare(a.id, b.id);

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** FNV-1a, so an arc's rhythm is the same in every run. */
function seedOf(id: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    hash = Math.imul(hash ^ id.charCodeAt(i), 0x01000193);
  }
  return (hash >>> 0) / 2 ** 32;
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
  weight: 0,
  radius: 2,
  presence: 0,
  focus: 0,
  wantedFocus: 0,
});
