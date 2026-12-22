// Interfaces between the parts of the interface. Owned by the lead: change it
// only by agreement, because state, globe and UI are built against it.

import type { ActivityBucket } from "./ipc/generated/ActivityBucket";
import type { AddressScope } from "./ipc/generated/AddressScope";
import type { App } from "./ipc/generated/App";
import type { ConnectionRecord } from "./ipc/generated/ConnectionRecord";
import type { Direction } from "./ipc/generated/Direction";
import type { EngineMessage } from "./ipc/generated/EngineMessage";
import type { Gap } from "./ipc/generated/Gap";
import type { HandsOff } from "./ipc/generated/HandsOff";
import type { Mode } from "./ipc/generated/Mode";
import type { Origin } from "./ipc/generated/Origin";
import type { Place } from "./ipc/generated/Place";
import type { Settings } from "./ipc/generated/Settings";
import type { Status } from "./ipc/generated/Status";
import type { Picture } from "./logos";

/** Engine time, milliseconds since the Unix epoch. */
export type Millis = number;

// ---------------------------------------------------------------- backend

export interface Bootstrap {
  protocolVersion: number;
  appVersion: string;
  settings: Settings;
}

/** Everything the interface may ask of the native side. */
export interface Backend {
  /** Messages start with a snapshot. The backend resynchronises by itself. */
  connect(onMessage: (message: EngineMessage) => void): Promise<Bootstrap>;
  disconnect(): Promise<void>;
  setMode(mode: Mode): Promise<void>;
  startHandsOff(): Promise<void>;
  /** Cancels a run or dismisses a finished recap. */
  resetHandsOff(): Promise<void>;
  clearHistory(): Promise<void>;
  updateSettings(settings: Settings): Promise<Settings>;
  /** Opens a native file dialog. Resolves to `false` if cancelled. */
  importGeoDatabase(): Promise<boolean>;
  removeGeoDatabase(): Promise<void>;
  /** Icon of an app the engine has reported, as a `data:` URL. */
  appIcon(appId: string): Promise<string | null>;
}

// ------------------------------------------------------------------ state

/** Applies engine messages and keeps the bounded history. Not reactive. */
export interface RecordStore {
  /** Returns `false` if a message was missed; the state is then unchanged. */
  apply(message: EngineMessage): boolean;
  /** Increases with every applied message. */
  readonly revision: number;
  readonly now: Millis;
  readonly historyStart: Millis;
  readonly status: Status | null;
  readonly handsOff: HandsOff;
  readonly gaps: readonly Gap[];
  readonly records: ReadonlyMap<number, ConnectionRecord>;
  readonly apps: ReadonlyMap<string, App>;
  readonly places: ReadonlyMap<string, Place>;
  /** Oldest first, one entry per bucket start. */
  readonly activity: readonly ActivityBucket[];
}

export interface ViewFilter {
  /** Isolates one app. `null` shows all. */
  appId: string | null;
  scopes: ReadonlySet<AddressScope> | null;
  direction: Direction | null;
  /** Case-insensitive match on app, process, address, port, place, company. */
  query: string;
}

export interface AppRow {
  app: App;
  /** Distinct remote endpoints open at the playhead. */
  endpoints: number;
  connections: number;
  incoming: number;
  outgoing: number;
  /** Of `endpoints`, how many have no place. */
  unmapped: number;
}

export interface EndpointRow {
  /** Stable: app and endpoint. */
  id: string;
  appId: string;
  endpointId: string;
  scope: AddressScope;
  place: Place | null;
  routeId: string | null;
  connections: readonly ConnectionRecord[];
  firstSeen: Millis;
  lastSeen: Millis;
}

/** What is true at one playhead position under one filter. */
export interface DerivedView {
  at: Millis;
  /** All apps at the playhead. Ignores `filter.appId` so the list stays put. */
  apps: AppRow[];
  endpoints: EndpointRow[];
  /** Aggregated and capped, most connections first. */
  routes: RouteView[];
  totals: {
    apps: number;
    endpoints: number;
    connections: number;
    unmapped: number;
    /** Routes left out by the cap. Shown to the user, never hidden. */
    routesOmitted: number;
  };
  /** Set if the playhead is inside a gap: nothing is known then. */
  gap: Gap | null;
}

export type DeriveView = (
  store: RecordStore,
  at: Millis,
  filter: ViewFilter,
  options?: { maxRoutes?: number },
) => DerivedView;

export type ClockMode = "live" | "paused" | "playing";

/**
 * Moves the playhead. Owns no timer: the caller passes host time, so tests can
 * use a fake clock.
 */
export interface PlaybackClock {
  readonly mode: ClockMode;
  readonly playhead: Millis;
  /** Negative values play backwards. */
  readonly rate: number;
  /** Bounds of the current replay, or `null` for the whole history. */
  readonly range: { start: Millis; end: Millis } | null;
  /** Tells the clock how far the data reaches. */
  sync(historyStart: Millis, now: Millis): void;
  /** Advances by the host time since the previous call. Returns the playhead. */
  tick(hostMs: number): Millis;
  pause(): void;
  live(): void;
  /** Pauses at `at`, clamped to the range or history. */
  seek(at: Millis): void;
  play(options?: {
    rate?: number;
    range?: { start: Millis; end: Millis };
    from?: Millis;
  }): void;
}

// ------------------------------------------------------------------ globe

/** One arc: every connection of one app to one place in one direction. */
export interface RouteView {
  id: string;
  appId: string;
  placeId: string;
  lat: number;
  lon: number;
  direction: Direction;
  connections: number;
  endpoints: number;
  /**
   * 0 to 1, a function of the playhead only: rises after the first connection
   * appears and falls after the last disappears, so rewinding undoes it.
   */
  presence: number;
  firstSeen: Millis;
}

export interface GlobeView {
  routes: readonly RouteView[];
  origin: Origin;
  selectedRouteId: string | null;
  /** Arc colour by app id. `null` colours by direction instead. */
  colors: ReadonlyMap<string, string> | null;
  /** Dims everything else. */
  isolatedAppId: string | null;
  /**
   * Text by place id, drawn near selected, hovered or isolated places. Empty in
   * privacy mode.
   */
  labels: ReadonlyMap<string, string>;
}

export interface GlobeOptions {
  reducedMotion: boolean;
  autoRotate: boolean;
  /** Freezes the rotation and flow, as while paused. */
  frozen: boolean;
  /** CSS pixels covered by panels, so the globe centres in what is left. */
  inset: { left: number; right: number; top: number; bottom: number };
}

export interface FrameStats {
  frames: number;
  p50: number;
  p95: number;
  p99: number;
  max: number;
  drawCalls: number;
  triangles: number;
}

export type GlobePick =
  | { kind: "route"; id: string }
  | { kind: "place"; placeId: string; routeIds: string[] }
  | { kind: "surface"; lat: number; lon: number }
  | null;

export interface GlobeScene {
  setView(view: GlobeView): void;
  setOptions(options: Partial<GlobeOptions>): void;
  resetCamera(): void;
  /** Turns the globe so the route's place faces the viewer. */
  focusRoute(id: string): void;
  /** Rotate by degrees or zoom by a factor, for keyboard control. */
  nudge(change: { lat?: number; lon?: number; zoom?: number }): void;
  /** `x` and `y` are CSS pixels from the top left of the canvas. */
  onHover(handler: (pick: GlobePick, x: number, y: number) => void): void;
  onSelect(handler: (pick: GlobePick) => void): void;
  /** Frame times since the previous call. */
  takeStats(): FrameStats;
  dispose(): void;
}

/** Throws `GlobeUnavailable` when WebGL is missing. */
export type CreateGlobe = (
  canvas: HTMLCanvasElement,
  options: GlobeOptions,
) => GlobeScene;

export class GlobeUnavailable extends Error {}

// --------------------------------------------------------------- insights

/**
 * Turns ids into text. In privacy mode nothing it returns identifies anything,
 * so components must never print a name, address or place any other way.
 */
export interface NameBook {
  readonly concealed: boolean;
  app(id: string): string;
  endpoint(id: string): string;
  /** Whose network an address belongs to. */
  company(name: string): string;
  place(place: Place): string;
  /** "Germany", or an alias. */
  country(code: string): string;
  /** Flag emoji, or `null` when concealed or unknown. */
  flag(code: string): string | null;
}

/** Properties of `src/lib/insights/InsightsPanel.svelte`. */
export interface InsightsProps {
  store: RecordStore;
  /** Same as `store.revision`; makes changes visible to Svelte. */
  revision: number;
  /** Insights describe what was observed up to the playhead, never after. */
  at: Millis;
  /** Set during a replay: only this interval counts. */
  range: { start: Millis; end: Millis } | null;
  /** Everything is about this app if set. */
  appId: string | null;
  names: NameBook;
  color: (appId: string) => string;
  /** What stands next to the name of an app. */
  picture: (appId: string) => Picture;
  companyPicture: (name: string) => Picture;
  /** `false`: a column of about 320 px. `true`: the full Stats view. */
  wide: boolean;
  reducedMotion: boolean;
  onApp: (appId: string | null) => void;
}
