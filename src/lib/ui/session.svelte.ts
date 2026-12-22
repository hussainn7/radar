import { SvelteMap } from "svelte/reactivity";
import type {
  AppRow,
  Backend,
  ClockMode,
  DerivedView,
  EndpointRow,
  GlobePick,
  GlobeScene,
  Millis,
  RouteView,
} from "../contract";
import type { ActivityBucket } from "../ipc/generated/ActivityBucket";
import type { App } from "../ipc/generated/App";
import type { Direction } from "../ipc/generated/Direction";
import type { EngineMessage } from "../ipc/generated/EngineMessage";
import type { Gap } from "../ipc/generated/Gap";
import type { HandsOff } from "../ipc/generated/HandsOff";
import type { Mode } from "../ipc/generated/Mode";
import type { Origin } from "../ipc/generated/Origin";
import type { Place } from "../ipc/generated/Place";
import type { Recap } from "../ipc/generated/Recap";
import type { Settings } from "../ipc/generated/Settings";
import type { Status } from "../ipc/generated/Status";
import { dataByApp } from "../insights/traffic";
import { companyLogo, demoLogo, programLogo, type Picture } from "../logos";
import { AppColors } from "../palette";
import { createPlaybackClock, createRecordStore, deriveView } from "../state";
import {
  filteredView,
  isFiltering,
  NOBODY,
  type Choices,
  type Reach,
  type ScopeChoice,
} from "./filters";
import { formatCount, formatDuration, formatTime } from "./format";
import { headline } from "./headline";
import type { Host } from "./host";
import { inspect, routeSelection, type Selection } from "./inspect";
import { createAliases, Names } from "./names";
import { settleOrder } from "./order";
import { RECAP_MS, RECAP_STEPS, trackRecap, type RecapTrack } from "./recap";
import { groupStart, isService, servicesLast } from "./services";
import { countUpTo, newStarts } from "./timeline";
import { describeFailure, errorText, gapReason } from "./wording";

/** Live needs no more; scrubbing and replay are derived every frame. */
const LIVE_VIEW_MS = 100;
/** How often the calm order of the app list is made exact. */
const EXACT_ORDER_MS = 3000;
/** A pointer that rests longer than this no longer holds the list. */
const HOLD_MS = 4000;
/** Silence from the native side that is worth mentioning. */
const SILENCE_MS = 5000;
/** How long the engine may take to confirm a run. */
const CONFIRM_MS = 5000;
/** Width of a window with room for the insights next to the globe. */
const ROOMY_PX = 1180;

/**
 * - `browse`: live or paused, with the app list and the whole history.
 * - `running`: a Hands Off minute is being recorded.
 * - `recap`: that minute is played in a few seconds.
 * - `replay`: that minute can be scrubbed.
 */
export type Stage = "browse" | "running" | "recap" | "replay";
export type Panel = "settings" | "shortcuts";
/** What the arcs are coloured by. */
export type ColorBy = "app" | "direction";
export type GlobeState = "pending" | "ready" | "noWebgl" | "failed";
export const SPEEDS = [1, 4, 12] as const;

export interface Notice {
  text: string;
  /** Text from the native side. May name files, so it can be concealed. */
  detail: string | null;
}

const NOTHING: DerivedView = {
  at: 0,
  apps: [],
  endpoints: [],
  routes: [],
  totals: {
    apps: 0,
    endpoints: 0,
    connections: 0,
    unmapped: 0,
    routesOmitted: 0,
  },
  gap: null,
};

/**
 * Everything the interface shows, and the one loop that keeps it current.
 * Messages change the store at once; a frame publishes them, so any number of
 * messages costs one update.
 */
export class Session {
  // Published by the loop.
  status = $state.raw<Status | null>(null);
  now = $state<Millis>(0);
  historyStart = $state<Millis>(0);
  revision = $state(0);
  gaps = $state.raw<readonly Gap[]>([]);
  activity = $state.raw<readonly ActivityBucket[]>([]);
  /** Sorted first sightings of connections that appeared while watching. */
  starts = $state.raw<readonly Millis[]>([]);
  view = $state.raw<DerivedView>(NOTHING);
  apps = $state.raw<readonly AppRow[]>([]);
  /** Who the apps of the view are connected to. */
  reach = $state.raw<Reach>({
    everyone: NOBODY,
    services: NOBODY,
    apps: new Map(),
  });
  /** Bytes by app, as far as they are remembered. Empty if none is counted. */
  data = $state.raw<ReadonlyMap<string, number>>(new Map());
  /** Whether the services of macOS are listed one by one. */
  servicesOpen = $state(false);
  hidden = $state.raw({ endpoints: 0, connections: 0 });
  playhead = $state<Millis>(0);
  clockMode = $state<ClockMode>("live");
  rate = $state(1);
  /** Whole seconds without a message, or 0 while they arrive. */
  silentFor = $state(0);
  /** A message was missed and the full state is awaited. */
  behind = $state(false);

  connectError = $state<string | null>(null);
  appVersion = $state("");
  settings = $state.raw<Settings>({
    origin: { kind: "neutral" },
    keepHistory: false,
    retentionDays: 7,
  });
  globeState = $state<GlobeState>("pending");
  reducedMotion = $state(false);

  // Choices.
  query = $state("");
  scope = $state<ScopeChoice>("all");
  direction = $state<Direction | null>(null);
  isolated = $state<string | null>(null);
  selection = $state.raw<Selection | null>(null);
  /** Grows when the keyboard should move to the inspector. */
  inspectorFocus = $state(0);
  panel = $state<Panel | null>(null);
  coverageOpen = $state(false);
  pickingOrigin = $state(false);
  privacy = $state(false);
  speed = $state<number>(4);
  colorBy = $state<ColorBy>("app");
  windowWidth = $state(0);
  /** `null` leaves it to the width of the window. */
  insightsChoice = $state<boolean | null>(null);
  /** The insights cover the globe. */
  stats = $state(false);

  // Hands Off.
  stage = $state<Stage>("browse");
  run = $state.raw<{ startedAt: Millis; endsAt: Millis } | null>(null);
  recap = $state.raw<Recap | null>(null);
  track = $state.raw<RecapTrack | null>(null);
  /** Stays available on the timeline until it leaves the history. */
  lastRecap = $state.raw<Recap | null>(null);

  busy = $state<"mode" | "geo" | "history" | null>(null);
  notice = $state.raw<Notice | null>(null);
  announcement = $state("");

  /** Set by the globe while it exists. */
  globe: GlobeScene | null = null;

  readonly names = $derived.by(
    () => new Names(this.privacy, this.#aliases, this.store.apps),
  );
  readonly roomy = $derived(this.windowWidth >= ROOMY_PX);
  readonly insights = $derived(this.insightsChoice ?? this.roomy);
  /** Colour by app id, or `null` to colour by direction. */
  readonly colors = $derived.by(() =>
    this.colorBy === "app" ? this.#appColors() : null,
  );
  readonly headline = $derived.by(() => {
    const { isolated, view, reach } = this;
    return headline({
      phase: this.connectError === null ? this.phase : "failed",
      view,
      contacts:
        isolated === null
          ? reach.everyone
          : (reach.apps.get(isolated) ?? NOBODY),
      current: this.clockMode === "live" && this.phase === "collecting",
      filtering: this.filtering && this.stage === "browse",
      app: isolated === null ? null : this.names.app(isolated),
      company: (name) => this.names.company(name),
    });
  });
  readonly filtering = $derived(isFiltering(this.#choices()));
  readonly mode = $derived<Mode | null>(this.status?.mode ?? null);
  readonly phase = $derived(this.status?.phase.phase ?? null);
  /** Before the first sample there is no time to show or to move through. */
  readonly empty = $derived(!this.status || this.historyStart === 0);
  readonly canStart = $derived(
    this.phase === "collecting" &&
      !this.behind &&
      this.busy === null &&
      (this.stage === "browse" || this.stage === "replay"),
  );
  /** Data newer than the playhead. */
  readonly waiting = $derived({
    ms: Math.max(0, this.now - this.playhead),
    connections:
      this.starts.length - countUpTo(this.starts, Math.floor(this.playhead)),
  });
  readonly inspection = $derived.by(() => {
    const { view, selection } = this;
    return selection ? inspect(this.store, selection, view.at) : null;
  });
  readonly selectedRouteId = $derived.by(() => {
    const { selection, view } = this;
    if (selection?.kind === "route") return selection.routeId;
    if (selection?.kind !== "endpoint") return null;
    return (
      view.endpoints.find(
        (row) =>
          row.appId === selection.appId &&
          row.endpointId === selection.endpointId,
      )?.routeId ?? null
    );
  });

  /** Not reactive: read it together with `revision`. */
  readonly store = createRecordStore();
  readonly #host: Host;
  readonly #clock = createPlaybackClock();
  readonly #aliases = createAliases();
  readonly #icons = new SvelteMap<string, string>();
  readonly #requestedIcons = new Set<string>();
  #palette = new AppColors();
  #paletteRevision = $state(0);
  #backend: Backend | null = null;
  #stopped = false;
  #cancelFrame = () => {};
  #unwatchMotion = () => {};

  #unpublished = false;
  #lastMessage: number | null = null;
  #handsOff: HandsOff = { state: "idle" };
  #dirty = true;
  #viewRevision = -1;
  #viewedAt = -Infinity;
  #orderedAt = -Infinity;
  #heldUntil = -Infinity;
  #recapFrom: number | null = null;
  #requestedAt: number | null = null;
  /** A run or recap the user has already left, whatever the engine says. */
  #left: Millis | "next" | null = null;

  constructor(host: Host) {
    this.#host = host;
  }

  /** Connects and starts the loop. Returns the clean-up. */
  start(backend: Promise<Backend>): () => void {
    this.#unwatchMotion = this.#host.watchReducedMotion((reduced) => {
      this.reducedMotion = reduced;
    });
    const loop = (hostMs: number) => {
      this.#frame(hostMs);
      this.#cancelFrame = this.#host.frame(loop);
    };
    this.#cancelFrame = this.#host.frame(loop);
    void this.#connect(backend);
    return () => this.#stop();
  }

  #stop(): void {
    this.#stopped = true;
    this.#cancelFrame();
    this.#unwatchMotion();
    void this.#backend?.disconnect().catch(() => {});
  }

  async #connect(pending: Promise<Backend>): Promise<void> {
    try {
      const backend = await pending;
      if (this.#stopped) return;
      this.#backend = backend;
      const { settings, appVersion } = await backend.connect((message) =>
        this.#receive(message),
      );
      if (this.#stopped) return void backend.disconnect().catch(() => {});
      this.settings = settings;
      this.appVersion = appVersion;
    } catch (error) {
      this.connectError = errorText(error);
      this.announce("Radar could not start.");
    }
  }

  #receive(message: EngineMessage): void {
    if (this.#stopped) return;
    this.#lastMessage = this.#host.now();
    if (!this.store.apply(message)) {
      this.behind = true;
      return;
    }
    this.behind = false;
    this.#unpublished = true;
  }

  // ------------------------------------------------------------- the loop

  #frame(hostMs: number): void {
    if (this.#unpublished) this.#publish();
    if (this.store.revision > 0) {
      this.#clock.sync(this.store.historyStart, this.store.now);
      this.#clock.tick(hostMs);
      this.#advanceRecap(hostMs);
      this.clockMode = this.#clock.mode;
      this.rate = this.#clock.rate;
      this.#refreshView(hostMs);
    }
    this.#watchSilence(hostMs);
    this.#watchRequest(hostMs);
  }

  #publish(): void {
    this.#unpublished = false;
    const store = this.store;
    const before = this.status;
    this.status = store.status;
    this.now = store.now;
    this.historyStart = store.historyStart;
    this.revision = store.revision;
    this.gaps = store.gaps;
    this.activity = store.activity;
    this.starts = newStarts(store.records.values());
    if (before && before.mode !== this.status?.mode) this.#enterMode();
    if (this.lastRecap && this.lastRecap.startedAt < store.historyStart) {
      this.lastRecap = null;
    }
    this.#announcePhase(before);
    this.#followHandsOff(before === null);
  }

  #refreshView(hostMs: number): void {
    const at = this.#clock.playhead;
    const current =
      !this.#dirty &&
      at === this.view.at &&
      this.store.revision === this.#viewRevision;
    if (current) return;
    const early = hostMs - this.#viewedAt < LIVE_VIEW_MS;
    if (!this.#dirty && this.#clock.mode === "live" && early) return;

    this.#dirty = false;
    this.#viewRevision = this.store.revision;
    this.#viewedAt = hostMs;
    const { view, hidden, reach } = filteredView(
      deriveView,
      this.store,
      at,
      this.#choices(),
    );
    this.view = view;
    this.reach = reach;
    this.data = dataByApp(this.store, at, null);
    this.playhead = at;
    if (
      hidden.endpoints !== this.hidden.endpoints ||
      hidden.connections !== this.hidden.connections
    ) {
      this.hidden = hidden;
    }
    this.#orderApps(view.apps, hostMs);
  }

  /** What the list is sorted by: data, or addresses if none is counted. */
  sizeOf = ({ app, endpoints }: AppRow): number =>
    this.data.size > 0 ? (this.data.get(app.id) ?? 0) : endpoints;

  #orderApps(rows: AppRow[], hostMs: number): void {
    // The isolated app keeps its row while it has nothing open, so there is
    // always something to click to get back.
    const { isolated } = this;
    if (isolated !== null && !rows.some((row) => row.app.id === isolated)) {
      const app = this.store.apps.get(isolated);
      if (app) {
        const none = { endpoints: 0, connections: 0, unmapped: 0 };
        rows = [...rows, { app, ...none, incoming: 0, outgoing: 0 }];
      }
    }
    const exact = hostMs - this.#orderedAt >= EXACT_ORDER_MS;
    if (exact) this.#orderedAt = hostMs;
    this.apps = servicesLast(
      settleOrder(
        this.apps.map((row) => row.app.id),
        rows,
        hostMs < this.#heldUntil ? "held" : exact ? "exact" : "calm",
        this.sizeOf,
      ),
    );
    // Grouped services share the neutral tone of their heading. In colours of
    // their own, their arcs would have no legend while the group is closed.
    const listed = this.apps.slice(0, groupStart(this.apps) ?? undefined);
    this.#paint(listed.map((row) => row.app));
  }

  // ------------------------------------------------------ colours and icons

  /** Gives apps that are new here a colour. Known ones keep theirs. */
  #paint(apps: Iterable<App>): void {
    if (this.#palette.assign(apps)) this.#paletteRevision += 1;
  }

  #appColors(): ReadonlyMap<string, string> {
    void this.#paletteRevision;
    return new Map(this.#palette.all);
  }

  color = (appId: string): string => {
    void this.#paletteRevision;
    return this.#palette.of(appId);
  };

  /** Its icon in macOS, a logo, or an initial. In privacy mode a number. */
  picture = (appId: string): Picture => {
    const app = this.store.apps.get(appId);
    if (app && app.kind !== "unattributed" && !this.privacy) {
      void this.#requestIcon(appId);
      const url = this.#icons.get(appId);
      if (url !== undefined) return { kind: "image", url };
      const made = this.mode === "demo" ? demoLogo(app.name) : null;
      const logo = made ?? programLogo(app);
      if (logo) return { kind: "logo", logo };
    }
    const text = this.names.mark(appId);
    return { kind: "letter", text, color: this.color(appId) };
  };

  companyPicture = (name: string): Picture => {
    const find = this.mode === "demo" ? demoLogo : companyLogo;
    const logo = this.privacy ? null : find(name);
    return logo
      ? { kind: "logo", logo }
      : { kind: "letter", text: this.names.companyMark(name), color: null };
  };

  async #requestIcon(appId: string): Promise<void> {
    if (!this.#backend || this.#requestedIcons.has(appId)) return;
    this.#requestedIcons.add(appId);
    const icon = await this.#backend.appIcon(appId).catch(() => null);
    if (icon !== null) this.#icons.set(appId, icon);
  }

  #watchSilence(hostMs: number): void {
    const since = hostMs - (this.#lastMessage ?? hostMs);
    this.silentFor = since >= SILENCE_MS ? Math.floor(since / 1000) : 0;
  }

  #choices(): Choices {
    // A recording shows everything it observed, whatever was filtered before.
    return this.stage === "browse"
      ? {
          isolated: this.isolated,
          query: this.query,
          scope: this.scope,
          direction: this.direction,
        }
      : { isolated: this.isolated, query: "", scope: "all", direction: null };
  }

  // ------------------------------------------------------------ hands off

  async startHandsOff(): Promise<void> {
    if (!this.canStart || !this.#backend) return;
    if (this.stage === "replay") this.closeReplay();
    this.#left = null;
    this.run = null;
    this.#requestedAt = this.#host.now();
    this.#enterRunning();
    try {
      await this.#backend.startHandsOff();
    } catch (error) {
      this.#abandonRun("Hands Off could not start.", errorText(error));
    }
  }

  cancelHandsOff(): void {
    if (this.stage !== "running") return;
    this.#left = this.run?.startedAt ?? "next";
    this.#leaveRunning();
    this.announce("Hands Off cancelled.");
    this.#resetEngine();
  }

  /** Plays the minute of the open replay again. */
  playRecap(): void {
    if (this.recap) this.#beginRecap(this.recap);
  }

  skipRecap(): void {
    if (this.stage === "recap") this.#finishRecap();
  }

  openLastRecap(): void {
    if (this.stage !== "browse" || !this.lastRecap) return;
    this.#openRecap(this.lastRecap);
    this.#finishRecap();
  }

  closeReplay(): void {
    if (!this.recap) return;
    const fromEngine =
      this.#handsOff.state === "complete" &&
      this.#handsOff.recap.startedAt === this.recap.startedAt;
    this.#left = this.recap.startedAt;
    this.recap = null;
    this.track = null;
    this.stage = "browse";
    this.clearFocus();
    this.goLive();
    if (fromEngine) this.#resetEngine();
  }

  #resetEngine(): void {
    this.#backend?.resetHandsOff().catch((error: unknown) => {
      this.#complain("Hands Off could not be closed.", errorText(error));
    });
  }

  #followHandsOff(first: boolean): void {
    const next = this.store.handsOff;
    if (next === this.#handsOff) return;
    const before = this.#handsOff;
    this.#handsOff = next;

    if (next.state === "running") {
      if (this.#left === "next") this.#left = next.startedAt;
      if (this.#left === next.startedAt) return;
      this.#requestedAt = null;
      this.run = { startedAt: next.startedAt, endsAt: next.endsAt };
      if (this.stage !== "running") this.#enterRunning();
      const length = formatDuration(next.endsAt - next.startedAt);
      this.announce(
        `Hands Off is recording for ${length}. Leave the keyboard and mouse alone. Escape cancels.`,
      );
    } else if (next.state === "complete") {
      const { recap } = next;
      if (this.#left === recap.startedAt) return;
      if (this.recap?.startedAt === recap.startedAt) return;
      this.run = null;
      this.lastRecap = recap;
      this.#openRecap(recap);
      if (first) this.#finishRecap();
    } else {
      if (this.#left === "next") this.#left = null;
      if (this.stage === "running" && this.#requestedAt === null) {
        this.#leaveRunning();
      } else if (before.state === "complete" && this.recap) {
        this.closeReplay();
      }
    }
  }

  #enterRunning(): void {
    this.stage = "running";
    this.#dirty = true;
    this.recap = null;
    this.track = null;
    this.clearFocus();
    this.panel = null;
    this.stats = false;
    this.coverageOpen = false;
    this.pickingOrigin = false;
    this.notice = null;
    this.#clock.live();
  }

  #leaveRunning(): void {
    this.stage = "browse";
    this.run = null;
    this.#requestedAt = null;
    this.#dirty = true;
  }

  #abandonRun(text: string, detail: string | null): void {
    if (this.stage !== "running" || this.run) return;
    this.#leaveRunning();
    this.#complain(text, detail);
  }

  #watchRequest(hostMs: number): void {
    if (this.#requestedAt === null) return;
    if (hostMs - this.#requestedAt < CONFIRM_MS) return;
    this.#left = "next";
    this.#abandonRun("Hands Off did not start. Radar got no answer.", null);
    this.#resetEngine();
  }

  #openRecap(recap: Recap): void {
    this.recap = recap;
    this.track = trackRecap(this.store, recap);
    this.panel = null;
    this.stats = false;
    this.#paint(
      recap.apps.flatMap(({ appId }) => this.store.apps.get(appId) ?? []),
    );
    this.#beginRecap(recap);
  }

  #beginRecap(recap: Recap): void {
    this.stage = "recap";
    this.clearFocus();
    // Five seconds are too short to wait for the busy side to come around.
    this.globe?.resetCamera();
    this.#recapFrom = null;
    const range = { start: recap.startedAt, end: recap.endedAt };
    const rate = (range.end - range.start) / RECAP_MS;
    this.#clock.play({ range, rate, from: range.start });
    if (this.reducedMotion) this.#clock.pause();
  }

  #advanceRecap(hostMs: number): void {
    const { recap } = this;
    if (this.stage !== "recap" || !recap) return;
    if (!this.reducedMotion) {
      if (this.#clock.playhead >= recap.endedAt) this.#finishRecap();
      return;
    }
    // Reduced motion: a few still pictures instead of a sweep.
    this.#recapFrom ??= hostMs;
    const step = Math.floor(
      ((hostMs - this.#recapFrom) / RECAP_MS) * RECAP_STEPS,
    );
    if (step >= RECAP_STEPS) return this.#finishRecap();
    const length = recap.endedAt - recap.startedAt;
    this.#clock.seek(recap.startedAt + (length * (step + 1)) / RECAP_STEPS);
  }

  #finishRecap(): void {
    const { recap } = this;
    if (!recap) return;
    this.#clock.seek(recap.endedAt);
    this.stage = "replay";
    this.announce(this.names.sentence(recap.highlight));
  }

  // -------------------------------------------------------------- playback

  togglePlayback(): void {
    if (this.stage === "running" || this.empty) return;
    if (this.#clock.mode === "live") {
      this.#clock.pause();
      this.announce("Display paused. Radar keeps watching.");
    } else if (this.#clock.mode === "playing") {
      this.#clock.pause();
    } else if (this.stage === "replay") {
      this.#play(this.#clock.rate < 0 ? -1 : 1);
    } else {
      this.#clock.play();
    }
  }

  /** Runs the replay backwards, or forwards again. */
  toggleReverse(): void {
    if (this.stage !== "replay") return;
    this.#play(this.#clock.rate < 0 ? 1 : -1);
  }

  setSpeed(speed: number): void {
    this.speed = speed;
    if (this.stage === "replay" && this.#clock.mode === "playing") {
      this.#play(this.#clock.rate < 0 ? -1 : 1);
    }
  }

  #play(sign: 1 | -1): void {
    this.#clock.play({ rate: sign * this.speed });
  }

  seek(at: Millis): void {
    if (this.empty) return;
    if (this.stage === "recap") this.#finishRecap();
    this.#clock.seek(at);
  }

  step(ms: number): void {
    const at = this.#clock.playhead + ms;
    if (this.stage === "browse" && at >= this.store.now) this.goLive();
    else this.seek(at);
  }

  goLive(): void {
    if (this.recap) return this.closeReplay();
    if (this.#clock.mode !== "live") this.announce("Live.");
    this.#clock.live();
  }

  // ------------------------------------------------------------- selection

  setQuery(query: string): void {
    this.query = query;
    this.#dirty = true;
  }

  setScope(scope: ScopeChoice): void {
    this.scope = scope;
    this.#dirty = true;
  }

  setDirection(direction: Direction | null): void {
    this.direction = direction;
    this.#dirty = true;
  }

  clearFilters(): void {
    this.query = "";
    this.scope = "all";
    this.direction = null;
    this.#dirty = true;
  }

  toggleIsolated(appId: string): void {
    this.isolate(this.isolated === appId ? null : appId);
  }

  isolate = (appId: string | null): void => {
    this.isolated = appId;
    const app = appId === null ? undefined : this.store.apps.get(appId);
    if (app && isService(app)) this.servicesOpen = true;
    this.#dirty = true;
    this.announce(
      appId === null
        ? "Showing all apps."
        : `Showing only ${this.names.app(appId)}.`,
    );
  };

  /** `moveFocus` takes the keyboard along to the inspector. */
  selectEndpoint(row: EndpointRow, moveFocus: boolean): void {
    const { appId, endpointId } = row;
    this.#select({ kind: "endpoint", appId, endpointId });
    if (moveFocus) this.inspectorFocus += 1;
    if (row.routeId !== null) this.globe?.focusRoute(row.routeId);
  }

  pick(pick: GlobePick): void {
    if (this.stage === "running" || this.stage === "recap") return;
    if (this.pickingOrigin) return this.#pickOrigin(pick);
    if (pick?.kind === "route") {
      const route = this.route(pick.id);
      if (route) this.#select(routeSelection(route));
    } else if (pick?.kind === "place") {
      const only = pick.routeIds.length === 1 ? pick.routeIds[0] : undefined;
      const route = only === undefined ? undefined : this.route(only);
      this.#select(
        route
          ? routeSelection(route)
          : { kind: "place", placeId: pick.placeId },
      );
    } else {
      this.selection = null;
    }
  }

  place(id: string): Place | undefined {
    return this.store.places.get(id);
  }

  route(id: string): RouteView | undefined {
    return this.view.routes.find((route) => route.id === id);
  }

  #select(selection: Selection): void {
    this.selection = selection;
    this.panel = null;
    this.stats = false;
  }

  clearFocus(): void {
    this.selection = null;
    if (this.isolated !== null) this.#dirty = true;
    this.isolated = null;
  }

  openPanel(panel: Panel): void {
    if (this.stage === "running" || this.stage === "recap") return;
    this.panel = panel;
    this.selection = null;
    this.stats = false;
  }

  togglePanel(panel: Panel): void {
    if (this.panel === panel) this.closePanel();
    else this.openPanel(panel);
  }

  closePanel(): void {
    this.panel = null;
    this.selection = null;
  }

  /** The inspector and the settings use the same place, so they make room. */
  toggleInsights(): void {
    if (this.stage === "running" || this.stage === "recap") return;
    const shown = this.insights && !this.panel && !this.selection;
    this.insightsChoice = !shown;
    this.stats = false;
    this.closePanel();
  }

  toggleStats(): void {
    if (this.stage === "running" || this.stage === "recap") return;
    this.stats = !this.stats;
    this.closePanel();
  }

  /** Closes the top layer. Returns `false` if nothing was open. */
  escape(): boolean {
    if (this.pickingOrigin) this.pickingOrigin = false;
    else if (this.coverageOpen) this.coverageOpen = false;
    else if (this.stage === "running") this.cancelHandsOff();
    else if (this.stage === "recap") this.skipRecap();
    else if (this.panel || this.selection) this.closePanel();
    else if (this.stats) this.stats = false;
    else if (this.isolated !== null) this.toggleIsolated(this.isolated);
    else if (this.stage === "replay") this.closeReplay();
    else return false;
    return true;
  }

  togglePrivacy(): void {
    this.privacy = !this.privacy;
    if (this.privacy) {
      // The search text and past messages may hold the very names to hide.
      this.query = "";
      this.#dirty = true;
      this.announcement = "";
      this.announce("Names, addresses and places are hidden.");
    } else {
      this.announce("Names, addresses and places are shown.");
    }
  }

  // -------------------------------------------------------------- commands

  async setMode(mode: Mode): Promise<void> {
    await this.#command(
      "mode",
      mode === "demo" ? "The demo could not start." : "Live could not start.",
      (backend) => backend.setMode(mode),
    );
  }

  async clearHistory(): Promise<void> {
    await this.#command("history", "The history could not be cleared.", (b) =>
      b.clearHistory().then(() => {
        this.lastRecap = null;
        this.goLive();
        this.announce("History cleared.");
      }),
    );
  }

  async importGeoDatabase(): Promise<void> {
    await this.#command("geo", "The database could not be imported.", (b) =>
      b.importGeoDatabase().then((imported) => {
        if (imported) this.announce("Map data imported.");
      }),
    );
  }

  async removeGeoDatabase(): Promise<void> {
    await this.#command("geo", "The database could not be removed.", (b) =>
      b.removeGeoDatabase(),
    );
  }

  async #command(
    kind: NonNullable<Session["busy"]>,
    failure: string,
    action: (backend: Backend) => Promise<void>,
  ): Promise<void> {
    if (!this.#backend || this.busy) return;
    this.busy = kind;
    this.notice = null;
    try {
      await action(this.#backend);
    } catch (error) {
      this.#complain(failure, errorText(error));
    } finally {
      this.busy = null;
    }
  }

  async updateSettings(change: Partial<Settings>): Promise<void> {
    if (!this.#backend) return;
    const before = this.settings;
    this.settings = { ...before, ...change };
    this.notice = null;
    try {
      this.settings = await this.#backend.updateSettings(this.settings);
    } catch (error) {
      this.settings = before;
      this.#complain("The settings could not be saved.", errorText(error));
    }
  }

  startPickingOrigin(): void {
    this.pickingOrigin = true;
    this.announce(
      "Click the globe where the arcs should start. Escape cancels.",
    );
  }

  #pickOrigin(pick: GlobePick): void {
    const at =
      pick?.kind === "surface"
        ? pick
        : pick?.kind === "place"
          ? this.place(pick.placeId)
          : pick?.kind === "route"
            ? this.route(pick.id)
            : undefined;
    if (!at) return;
    this.pickingOrigin = false;
    this.setOrigin({ kind: "chosen", label: "", lat: at.lat, lon: at.lon });
  }

  setOrigin(origin: Origin): void {
    void this.updateSettings({ origin });
    this.announce(
      origin.kind === "neutral"
        ? "The arcs start at a neutral point."
        : "Starting point set.",
    );
  }

  // -------------------------------------------------------------- messages

  dismissNotice(): void {
    this.notice = null;
  }

  announce(text: string): void {
    this.announcement = text;
  }

  #complain(text: string, detail: string | null): void {
    this.notice = { text, detail };
  }

  #announcePhase(before: Status | null): void {
    const phase = this.status?.phase;
    if (!phase || before?.phase.phase === phase.phase) return;
    if (phase.phase === "failed") {
      this.announce(`${describeFailure(phase.error).title}.`);
    } else if (phase.phase === "stalled") {
      this.announce("No new data is arriving.");
    } else if (phase.phase === "collecting" && before) {
      this.announce(
        before.phase.phase === "stalled"
          ? "New data is arriving again."
          : "Radar is watching.",
      );
    }
  }

  /** Keeps the rows in place while someone points at or moves through them. */
  holdList(): void {
    this.#heldUntil = this.#host.now() + HOLD_MS;
  }

  releaseList(): void {
    this.#heldUntil = -Infinity;
  }

  /** The demo has its own apps and its own time, so nothing carries over. */
  #enterMode(): void {
    this.recap = null;
    this.track = null;
    this.lastRecap = null;
    this.#left = null;
    if (this.stage !== "browse") this.#leaveRunning();
    this.apps = [];
    this.#palette = new AppColors();
    this.#paletteRevision += 1;
    this.stats = false;
    this.clearFocus();
    this.#clock.live();
    // Turns to where the other data is, once it is there.
    this.globe?.resetCamera();
    this.announce(
      this.mode === "demo" ? "Demo with synthetic data." : "Live mode.",
    );
  }

  /** For assistive technology. Stays the same while time runs by itself. */
  describePlayhead(): string {
    if (this.clockMode === "live") return "Live";
    if (this.clockMode === "playing") return "Playing";
    const at = formatTime(this.playhead, this.now);
    const { gap, totals } = this.view;
    if (gap) return `${at}, nothing known: ${gapReason(gap.reason)}`;
    const open = `${formatCount(totals.endpoints, "address")} open`;
    return this.stage === "browse"
      ? `${at}, ${formatDuration(this.waiting.ms)} behind live, ${open}`
      : `${at}, ${open}`;
  }
}
