import { cleanup, render, screen } from "@testing-library/svelte";
import { flushSync } from "svelte";
import { vi } from "vitest";
import App from "../../App.svelte";
import {
  type Backend,
  type Bootstrap,
  type CreateGlobe,
  type GlobeOptions,
  type GlobePick,
  type GlobeScene,
  type GlobeView,
} from "../contract";
import type {
  ActivityBucket,
  App as AppInfo,
  ConnectionRecord,
  Delta,
  EngineMessage,
  Gap,
  HandsOff,
  Place,
  Recap,
  RecapApp,
  Settings,
  Snapshot,
  Status,
} from "../ipc";
import type { Host } from "./host";

export const T0 = Date.UTC(2026, 0, 1, 12, 0, 0);

/** Time moves only when a test says so. */
export class FakeHost implements Host {
  time = 1000;
  reduced = false;
  #frames = new Map<number, (now: number) => void>();
  #id = 0;

  now = () => this.time;

  frame(callback: (now: number) => void): () => void {
    const id = ++this.#id;
    this.#frames.set(id, callback);
    return () => this.#frames.delete(id);
  }

  watchReducedMotion(listener: (reduced: boolean) => void): () => void {
    listener(this.reduced);
    return () => {};
  }

  get pendingFrames(): number {
    return this.#frames.size;
  }

  /** Runs frames at about 60 per second. */
  advance(ms: number): void {
    const end = this.time + ms;
    do {
      this.time = Math.min(end, this.time + 16);
      const frames = [...this.#frames.values()];
      this.#frames.clear();
      for (const frame of frames) frame(this.time);
      flushSync();
    } while (this.time < end);
  }
}

export class FakeGlobe implements GlobeScene {
  view: GlobeView | null = null;
  options: Partial<GlobeOptions> = {};
  select: (pick: GlobePick) => void = () => {};
  hover: (pick: GlobePick, x: number, y: number) => void = () => {};
  resetCamera = vi.fn();
  focusRoute = vi.fn();
  nudge = vi.fn();
  dispose = vi.fn();

  setView(view: GlobeView) {
    this.view = view;
  }
  setOptions(options: Partial<GlobeOptions>) {
    Object.assign(this.options, options);
  }
  onHover(handler: FakeGlobe["hover"]) {
    this.hover = handler;
  }
  onSelect(handler: FakeGlobe["select"]) {
    this.select = handler;
  }
  takeStats() {
    const none = { p50: 0, p95: 0, p99: 0, max: 0 };
    return { frames: 0, drawCalls: 0, triangles: 0, ...none };
  }

  /** Apps with an arc that is more than a trace. */
  get arcs(): string[] {
    return (this.view?.routes ?? [])
      .filter(({ presence }) => presence > 0.05)
      .map(({ appId, placeId }) => `${appId}>${placeId}`)
      .sort();
  }
}

export function app(
  id: string,
  name: string,
  change: Partial<AppInfo> = {},
): AppInfo {
  return { id, name, alias: null, kind: "app", ...change };
}

export const APPS: AppInfo[] = [
  app("app:/Applications/Harbor.app", "Harbor"),
  app("app:/Applications/Quill.app", "Quill"),
];
export const [HARBOR, QUILL] = APPS.map(({ id }) => id) as [string, string];
export const PLACES: Place[] = [
  {
    id: "ie",
    label: "Leinster, Ireland",
    countryCode: "IE",
    lat: 53.3,
    lon: -6.8,
    precision: "region",
  },
  {
    id: "jp",
    label: "Tokyo, Japan",
    countryCode: "JP",
    lat: 35.7,
    lon: 139.7,
    precision: "city",
  },
];

let nextId = 1;

export function connection(
  change: Partial<ConnectionRecord> = {},
): ConnectionRecord {
  const id = nextId++;
  const remoteIp = change.remoteIp ?? `203.0.113.${id % 250}`;
  return {
    id,
    appId: HARBOR,
    pid: 74501,
    processName: "Harbor Helper",
    attribution: "verified",
    transport: "tcp",
    direction: "outgoing",
    state: "established",
    endpointId: remoteIp,
    remoteIp,
    remotePort: 443,
    localPort: 61234,
    interface: "en0",
    scope: "public",
    placeId: "ie",
    company: null,
    firstSeen: T0,
    preexisting: false,
    ended: null,
    counters: null,
    source: "synthetic",
    ...change,
  };
}

export function status(change: Partial<Status> = {}): Status {
  return {
    mode: "live",
    phase: { phase: "collecting" },
    observedApps: 1,
    activeEndpoints: 1,
    attributedConnections: 1,
    activeConnections: 1,
    socketsWithoutRemote: 0,
    droppedSamples: 0,
    geo: {
      kind: "ready",
      name: "Test places",
      built: null,
      attribution: null,
      imported: false,
    },
    capabilities: null,
    history: { kind: "memoryOnly" },
    ...change,
  };
}

export function recapOf(change: Partial<Recap>): Recap {
  const startedAt = change.startedAt ?? T0;
  return {
    startedAt,
    endedAt: startedAt + 60_000,
    observedMs: 60_000,
    gaps: [],
    apps: [],
    endpoints: 0,
    newEndpoints: 0,
    preexistingEndpoints: 0,
    bytesIn: 0,
    bytesOut: 0,
    countries: 0,
    truncated: false,
    highlight:
      "No connections to remote addresses were observed during this minute.",
    ...change,
  };
}

export function recapApp(
  appId: string,
  change: Partial<RecapApp> = {},
): RecapApp {
  return {
    appId,
    name: APPS.find(({ id }) => id === appId)?.name ?? "",
    endpoints: 1,
    newEndpoints: 1,
    preexistingEndpoints: 0,
    newConnections: 1,
    bytesIn: 0,
    bytesOut: 0,
    countries: 1,
    ...change,
  };
}

/** Five seconds of activity, as the engine counts it. */
export function bucket(change: Partial<ActivityBucket> = {}): ActivityBucket {
  return {
    start: T0,
    durationMs: 5000,
    observedMs: 5000,
    bytesIn: 0,
    bytesOut: 0,
    newConnections: 0,
    openConnections: 0,
    endpoints: 0,
    apps: [],
    countries: [],
    companies: [],
    ...change,
  };
}

type Call = [name: string, ...rest: unknown[]];

/** An engine whose every message is written by the test. */
export class ScriptedBackend implements Backend {
  readonly calls: Call[] = [];
  readonly failures = new Map<string, unknown>();
  settings: Settings = {
    origin: { kind: "neutral" },
    keepHistory: false,
    retentionDays: 7,
  };
  readonly icons = new Map<string, string>();
  imported = true;
  now = T0;
  status = status();
  #seq = 0;
  #listener: (message: EngineMessage) => void = () => {};

  async connect(listener: (message: EngineMessage) => void) {
    this.#listener = listener;
    await this.#called("connect");
    const { settings } = this;
    return { protocolVersion: 1, appVersion: "1.2.3", settings } as Bootstrap;
  }
  disconnect = () => this.#called("disconnect");
  setMode = (mode: string) => this.#called("setMode", mode);
  startHandsOff = () => this.#called("startHandsOff");
  resetHandsOff = () => this.#called("resetHandsOff");
  clearHistory = () => this.#called("clearHistory");
  removeGeoDatabase = () => this.#called("removeGeoDatabase");

  async appIcon(appId: string) {
    await this.#called("appIcon", appId);
    return this.icons.get(appId) ?? null;
  }
  async importGeoDatabase() {
    await this.#called("importGeoDatabase");
    return this.imported;
  }
  async updateSettings(settings: Settings) {
    await this.#called("updateSettings", settings);
    this.settings = settings;
    return settings;
  }

  /** Names of the calls that change something. */
  names(): string[] {
    return this.calls
      .map(([name]) => name)
      .filter((name) => name !== "appIcon");
  }

  async #called(...call: Call): Promise<void> {
    this.calls.push(call);
    if (this.failures.has(call[0])) throw this.failures.get(call[0]);
  }

  snapshot(change: Partial<Snapshot> = {}): void {
    this.#seq += 1;
    if (change.status) this.status = change.status;
    if (change.now) this.now = change.now;
    this.#listener({
      type: "snapshot",
      version: 1,
      seq: this.#seq,
      now: this.now,
      historyStart: T0,
      status: this.status,
      apps: APPS,
      places: PLACES,
      connections: [],
      gaps: [],
      activity: [],
      handsOff: { state: "idle" },
      ...change,
    });
  }

  /** One more sample, a second later. */
  sample(change: Partial<Delta> = {}, elapsed = 1000): void {
    this.#seq += 1;
    this.now += elapsed;
    if (change.status) this.status = change.status;
    this.#listener({
      type: "delta",
      seq: this.#seq,
      now: this.now,
      historyStart: T0,
      status: this.status,
      apps: [],
      places: [],
      connections: [],
      counters: [],
      evicted: [],
      gaps: [],
      activity: [],
      handsOff: null,
      ...change,
    });
  }

  /** A message that never arrives. */
  lose(): void {
    this.#seq += 1;
    this.now += 1000;
  }

  handsOff(state: HandsOff): void {
    this.sample({ handsOff: state }, 0);
  }

  gap(gap: Gap): void {
    this.sample({ gaps: [gap] }, 0);
  }
}

export interface Setup {
  host: FakeHost;
  backend: ScriptedBackend;
  globe: FakeGlobe;
  /** Lets promises settle and draws one frame. */
  settle(): Promise<void>;
  /** Samples and host time move on together. */
  run(seconds: number, sample?: (second: number) => Partial<Delta>): void;
  unmount(): void;
}

// The insights animate their bars, which jsdom does not know.
Element.prototype.getAnimations ??= () => [];

export async function start(
  options: { globeError?: Error; reduced?: boolean; fails?: Call } = {},
): Promise<Setup> {
  const host = new FakeHost();
  host.reduced = options.reduced ?? false;
  const backend = new ScriptedBackend();
  if (options.fails)
    backend.failures.set(...(options.fails as [string, unknown]));
  const globe = new FakeGlobe();
  const createGlobe: CreateGlobe = () => {
    if (options.globeError) throw options.globeError;
    return globe;
  };
  const { unmount } = render(App, { backend, host, createGlobe });
  const settle = async () => {
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
    host.advance(16);
  };
  await settle();
  return {
    host,
    backend,
    globe,
    settle,
    unmount,
    run(seconds, sample = () => ({})) {
      for (let second = 1; second <= seconds; second += 1) {
        backend.sample(sample(second));
        host.advance(1000);
      }
    },
  };
}

export const row = (name: RegExp | string) =>
  screen.getByRole("treeitem", { name });

export const slider = () => screen.getByRole("slider");

/** Whether an element or one around it takes no input. */
export function isInert(element: Element | null): boolean {
  if (!element) return false;
  if ((element as HTMLElement).inert) return true;
  return isInert(element.parentElement);
}

export function text(): string {
  return document.body.textContent?.replace(/\s+/g, " ") ?? "";
}

/** The part of the panel on the right that belongs to one label. */
export function fact(label: string): string {
  const term = [...document.querySelectorAll("dt")].find(
    (dt) => dt.textContent?.trim() === label,
  );
  return (
    term?.nextElementSibling?.textContent?.replace(/\s+/g, " ").trim() ?? ""
  );
}

export { cleanup };
