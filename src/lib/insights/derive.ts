import type { Millis, RecordStore } from "../contract";
import type { Gap } from "../ipc/generated/Gap";
import type { Recap } from "../ipc/generated/Recap";
import type { Transport } from "../ipc/generated/Transport";
import { Catalog, Tally, type Row } from "./catalog";
import { findFacts, type Contender, type Fact } from "./facts";
import type { Kind, Zone } from "./kinds";
import {
  bucketSpan,
  peaksOf,
  readTraffic,
  withRecap,
  type Flow,
  type Peak,
  type SpeedPoint,
  type Traffic,
} from "./traffic";

export interface InsightsQuery {
  store: RecordStore;
  /** Nothing observed later than this is used. */
  at: Millis;
  /** Only this interval counts if set. */
  range: { start: Millis; end: Millis } | null;
  /** Everything is about this app if set. */
  appId: string | null;
}

export interface Counts {
  /** Distinct remote addresses. */
  addresses: number;
  connections: number;
  countries: number;
  /** Connections that began while Radar was watching. */
  fresh: number;
}

export interface AppInsight extends Counts, Flow {
  appId: string;
  /** Whether `down` and `up` mean anything: none of its data may be counted. */
  counted: boolean;
}

export interface CountryInsight {
  code: string;
  addresses: number;
  connections: number;
  /** `null` where it is not known, which is always so for a single app. */
  bytes: number | null;
  /** Most addresses first. */
  apps: { appId: string; addresses: number; connections: number }[];
}

export interface Slice<Key extends string> {
  key: Key;
  connections: number;
}

/** Connections by how long they were observed. */
export interface Stay {
  /** `null` for the last, open-ended one. */
  underMs: number | null;
  /** Still observed at the playhead, so it lasts at least that long. */
  open: number;
  gone: number;
}

export interface Speed {
  stepMs: number;
  points: readonly SpeedPoint[];
  now: Flow | null;
  peak: { down: Peak | null; up: Peak | null };
}

export interface DataTotals extends Flow {
  since: Millis;
  until: Millis;
  watchedMs: number;
  /** Connections with reliable counters. Only their data is included. */
  counted: number;
}

/**
 * Why there are no speeds and amounts:
 * - `soon`: nothing was measured yet.
 * - `forgotten`: the playhead is older than what is kept about speeds.
 * - `uncounted`: macOS reported no reliable counters.
 */
export type NoData = "soon" | "forgotten" | "uncounted";

export interface Insights {
  appId: string | null;
  /** What the counts of apps, addresses and connections cover. */
  period: { start: Millis; end: Millis };
  /** The playhead is at the newest sample. */
  live: boolean;
  /** Set if the playhead is inside a gap: nothing is known about that moment. */
  gap: Gap | null;
  /** Nothing at all was observed, not even inside this Mac. */
  empty: boolean;
  /** Connections were left out, so every count is a minimum. */
  minimum: boolean;
  counts: Counts;
  /** Of all apps, also when one is chosen. */
  everyone: Counts;
  data: DataTotals | null;
  noData: NoData | null;
  /** Part of all counted data. Only for a chosen app. */
  dataShare: number | null;
  speed: Speed | null;
  /** All apps in no particular order. See `rankApps`. */
  apps: AppInsight[];
  /** In no particular order. See `rankCountries`. */
  countries: CountryInsight[];
  /** Most connections first, but `other` last. */
  kinds: Slice<Kind>[];
  zones: Slice<Zone>[];
  transports: Slice<Transport>[];
  started: { fresh: number; already: number };
  stays: Stay[];
  /** Internet addresses with and without a known place. */
  located: { known: number; unknown: number };
  facts: Fact[];
}

export const STAY_LIMITS = [10_000, 60_000, 600_000] as const;

/**
 * Everything the insights panel shows, from what was observed up to the
 * playhead. Asking again for the same moment returns the same object.
 *
 * Connections inside this Mac are left out of everything but `zones`, as in the
 * rest of Radar. A connection counts if any part of it lies in the period.
 */
export function deriveInsights(query: InsightsQuery): Insights {
  let engine = engines.get(query.store);
  if (!engine) {
    engine = new Engine(query.store);
    engines.set(query.store, engine);
  }
  return engine.derive(query);
}

const engines = new WeakMap<RecordStore, Engine>();

interface AppSum extends Counts {
  app: number;
  counted: number;
  longestMs: number;
  longestOpen: boolean;
}

interface CountrySum {
  code: string;
  addresses: number;
  connections: number;
  first: Millis;
  already: boolean;
  apps: Map<number, { addresses: number; connections: number }>;
}

class Engine {
  readonly #store: RecordStore;
  readonly #catalog: Catalog;
  #revision: number | null = null;
  #last: { query: InsightsQuery; result: Insights } | null = null;
  #traffic: { key: string; result: Traffic | null } | null = null;
  readonly #seen = {
    endpoints: new Tally(),
    contacts: new Tally(),
    visits: new Tally(),
    spots: new Tally(),
    stops: new Tally(),
    countries: new Tally(),
    internet: new Tally(),
    located: new Tally(),
    own: new Tally(),
  };

  constructor(store: RecordStore) {
    this.#store = store;
    this.#catalog = new Catalog(store);
  }

  derive(query: InsightsQuery): Insights {
    const { revision } = this.#store;
    if (this.#revision !== revision) {
      this.#revision = revision;
      this.#last = null;
      this.#traffic = null;
      this.#catalog.update();
    }
    if (this.#last && sameQuery(this.#last.query, query)) {
      return this.#last.result;
    }
    const result = this.#derive(query);
    this.#last = { query: { ...query }, result };
    return result;
  }

  #derive({ at, range, appId }: InsightsQuery): Insights {
    const store = this.#store;
    const start = range ? range.start : store.historyStart;
    const end = range ? Math.min(at, range.end) : at;
    const gap = store.gaps.find((g) => g.start < at && at < g.end) ?? null;
    const sums = this.#count(start, end, range !== null, appId);
    const read = this.#readTraffic(range ? range.start : null, end, appId);
    const recap = this.#recapOf(range, end);
    const traffic = recap ? withRecap(read, recap) : read;

    const own: Flow | null =
      traffic &&
      (appId === null
        ? traffic.total
        : (traffic.apps.get(appId) ?? { down: 0, up: 0 }));
    const moved = own !== null && own.down + own.up > 0;
    const measured = own !== null && (moved || sums.counted > 0);

    const apps = sums.apps.map((sum): AppInsight => {
      const id = this.#catalog.appId(sum.app);
      const flow = traffic?.apps.get(id);
      return {
        appId: id,
        addresses: sum.addresses,
        connections: sum.connections,
        countries: sum.countries,
        fresh: sum.fresh,
        down: flow?.down ?? 0,
        up: flow?.up ?? 0,
        counted:
          traffic !== null &&
          (sum.counted > 0 || (flow !== undefined && flow.down + flow.up > 0)),
      };
    });
    const totalBytes = traffic ? traffic.total.down + traffic.total.up : 0;
    const points = measured ? traffic!.points : [];

    return {
      appId,
      period: { start, end },
      minimum: recap?.truncated ?? false,
      live: at >= store.now,
      gap,
      empty: sums.zones.size === 0,
      counts: sums.counts,
      everyone: sums.everyone,
      data: measured
        ? {
            ...own!,
            since: traffic!.since,
            until: traffic!.until,
            watchedMs: traffic!.watchedMs,
            counted: sums.counted,
          }
        : null,
      noData: measured ? null : this.#whyNoData(traffic, sums.counts, end),
      dataShare:
        appId !== null && measured && totalBytes > 0
          ? (own!.down + own!.up) / totalBytes
          : null,
      speed: measured
        ? {
            stepMs: traffic!.stepMs,
            points,
            now: gap ? null : traffic!.now,
            peak: peaksOf(points),
          }
        : null,
      apps,
      countries: sums.countries.map((sum) => ({
        code: sum.code,
        addresses: sum.addresses,
        connections: sum.connections,
        bytes:
          appId === null && measured ? bytesFrom(traffic!, sum.code) : null,
        apps: [...sum.apps]
          .map(([app, of]) => ({ appId: this.#catalog.appId(app), ...of }))
          .sort(
            (a, b) =>
              b.addresses - a.addresses ||
              b.connections - a.connections ||
              compare(a.appId, b.appId),
          ),
      })),
      kinds: slices(sums.kinds, "other"),
      zones: slices(sums.zones, "other"),
      transports: slices(sums.transports, "other"),
      started: {
        fresh: sums.counts.fresh,
        already: sums.counts.connections - sums.counts.fresh,
      },
      stays: sums.stays,
      located: sums.located,
      facts: findFacts({
        apps: this.#contenders(apps, sums.apps),
        appId,
        countries: sums.countries.map(({ code, first, already }) => ({
          code,
          at: first,
          already,
        })),
        totalBytes,
        unlistedBytes: traffic?.unlisted ?? 0,
        points,
        stepMs: traffic?.stepMs ?? 0,
      }),
    };
  }

  /** One pass over all records. */
  #count(start: Millis, end: Millis, clipped: boolean, appId: string | null) {
    const { sizes, rows } = this.#catalog;
    const seen = this.#seen;
    seen.endpoints.reset(sizes.endpoints);
    seen.contacts.reset(sizes.contacts);
    seen.visits.reset(sizes.visits);
    seen.spots.reset(sizes.spots);
    seen.stops.reset(sizes.stops);
    seen.countries.reset(sizes.countries);
    seen.internet.reset(sizes.endpoints);
    seen.located.reset(sizes.endpoints);
    seen.own.reset(sizes.endpoints);

    const now = this.#store.now;
    const everyone = noCounts();
    const mine = noCounts();
    const byApp: AppSum[] = new Array(sizes.apps);
    const byCountry: CountrySum[] = new Array(sizes.countries);
    const apps: AppSum[] = [];
    const countries: CountrySum[] = [];
    const kinds = new Map<Kind, number>();
    const zones = new Map<Zone, number>();
    const transports = new Map<Transport, number>();
    const located = { known: 0, unknown: 0 };
    const stays: Stay[] = [...STAY_LIMITS, null].map((underMs) => ({
      underMs,
      open: 0,
      gone: 0,
    }));
    let counted = 0;

    for (const row of rows) {
      const { record } = row;
      const { firstSeen, ended } = record;
      if (firstSeen > end) continue;
      const lastSeen = ended ? ended.lastSeen : now;
      if (lastSeen < start) continue;
      const chosen = appId === null || record.appId === appId;
      if (chosen) increase(zones, row.zone);
      if (row.zone === "mac") continue;

      let app = byApp[row.app];
      if (!app) {
        app = newAppSum(row.app);
        byApp[row.app] = app;
        apps.push(app);
      }
      const fresh = !record.preexisting && firstSeen >= start;
      const reliable = record.counters?.reliable === true;
      const open = ended === null || lastSeen >= end;
      const from = clipped ? Math.max(firstSeen, start) : firstSeen;
      const ms = Math.max(0, Math.min(lastSeen, end) - from);

      app.connections += 1;
      everyone.connections += 1;
      if (seen.contacts.first(row.contact)) app.addresses += 1;
      if (seen.endpoints.first(row.endpoint)) everyone.addresses += 1;
      if (row.country >= 0) {
        if (seen.visits.first(row.visit)) app.countries += 1;
        if (seen.countries.first(row.country)) everyone.countries += 1;
      }
      if (fresh) {
        app.fresh += 1;
        everyone.fresh += 1;
      }
      if (reliable) app.counted += 1;
      if (ms > app.longestMs) {
        app.longestMs = ms;
        app.longestOpen = open;
      } else if (ms === app.longestMs) {
        app.longestOpen ||= open;
      }
      if (!chosen) continue;

      mine.connections += 1;
      if (fresh) mine.fresh += 1;
      if (reliable) counted += 1;
      if (seen.own.first(row.endpoint)) mine.addresses += 1;
      increase(kinds, row.kind);
      increase(transports, record.transport);
      const stay = stays[stayIndex(ms)]!;
      if (open) stay.open += 1;
      else stay.gone += 1;
      if (row.zone === "internet") {
        if (seen.internet.first(row.endpoint)) located.unknown += 1;
        if (row.located && seen.located.first(row.endpoint)) {
          located.known += 1;
          located.unknown -= 1;
        }
      }
      if (row.country >= 0) {
        let country = byCountry[row.country];
        if (!country) {
          country = newCountrySum(this.#catalog.countryCode(row.country));
          byCountry[row.country] = country;
          countries.push(country);
        }
        this.#addTo(country, row, fresh);
      }
    }
    mine.countries = countries.length;
    return {
      counts: mine,
      everyone,
      counted,
      apps,
      countries,
      kinds,
      zones,
      transports,
      stays,
      located,
    };
  }

  #addTo(country: CountrySum, row: Row, fresh: boolean): void {
    const { firstSeen } = row.record;
    country.connections += 1;
    if (this.#seen.spots.first(row.spot)) country.addresses += 1;
    if (firstSeen < country.first) {
      country.first = firstSeen;
      country.already = !fresh;
    } else if (firstSeen === country.first) {
      country.already ||= !fresh;
    }
    let app = country.apps.get(row.app);
    if (!app) {
      app = { addresses: 0, connections: 0 };
      country.apps.set(row.app, app);
    }
    app.connections += 1;
    if (this.#seen.stops.first(row.stop)) app.addresses += 1;
  }

  /** Stays the same while the playhead moves within one step. */
  #readTraffic(
    start: Millis | null,
    end: Millis,
    appId: string | null,
  ): Traffic | null {
    const { activity, now, historyStart } = this.#store;
    const [from, to] = bucketSpan(activity, start, end, now);
    const step = activity[to - 1]?.durationMs ?? 1;
    const key = `${from} ${to} ${Math.floor(end / step)} ${appId}`;
    if (this.#traffic?.key !== key) {
      const buckets = activity.slice(from, to);
      const result = readTraffic(buckets, historyStart, end, appId);
      this.#traffic = { key, result };
    }
    return this.#traffic.result;
  }

  /** The engine's summary, once the playhead is at the end of its minute. */
  #recapOf(range: InsightsQuery["range"], end: Millis): Recap | null {
    const { handsOff } = this.#store;
    if (!range || handsOff.state !== "complete") return null;
    const { recap } = handsOff;
    return range.start === recap.startedAt && end === recap.endedAt
      ? recap
      : null;
  }

  #whyNoData(traffic: Traffic | null, counts: Counts, end: Millis): NoData {
    const [first] = this.#store.activity;
    if (traffic === null && first && end < first.start) return "forgotten";
    return traffic === null || counts.connections === 0 ? "soon" : "uncounted";
  }

  /** Sockets without a known owner are no app that could win anything. */
  #contenders(
    apps: readonly AppInsight[],
    sums: readonly AppSum[],
  ): Contender[] {
    const contenders: Contender[] = [];
    apps.forEach((app, index) => {
      const kind = this.#store.apps.get(app.appId)?.kind;
      if (kind === undefined || kind === "unattributed") return;
      const { counted, longestMs, longestOpen } = sums[index]!;
      contenders.push({
        appId: app.appId,
        countries: app.countries,
        fresh: app.fresh,
        connections: app.connections,
        counted,
        bytes: app.counted ? app.down + app.up : null,
        longestMs,
        longestOpen,
      });
    });
    return contenders;
  }
}

export type AppMetric = "data" | "addresses" | "countries" | "fresh";
export type CountryMetric = "addresses" | "connections" | "data";

export function appValue(app: AppInsight, metric: AppMetric): number {
  return metric === "data" ? app.down + app.up : app[metric];
}

export function countryValue(
  country: CountryInsight,
  metric: CountryMetric,
): number {
  return metric === "data" ? (country.bytes ?? 0) : country[metric];
}

/** Largest first, without those that have none. */
export function rankApps(
  apps: readonly AppInsight[],
  metric: AppMetric,
): AppInsight[] {
  return apps
    .filter((app) => appValue(app, metric) > 0)
    .sort(
      (a, b) =>
        appValue(b, metric) - appValue(a, metric) ||
        b.connections - a.connections ||
        compare(a.appId, b.appId),
    );
}

export function rankCountries(
  countries: readonly CountryInsight[],
  metric: CountryMetric,
): CountryInsight[] {
  return countries
    .filter((country) => countryValue(country, metric) > 0)
    .sort(
      (a, b) =>
        countryValue(b, metric) - countryValue(a, metric) ||
        b.connections - a.connections ||
        compare(a.code, b.code),
    );
}

function sameQuery(a: InsightsQuery, b: InsightsQuery): boolean {
  return (
    a.at === b.at &&
    a.appId === b.appId &&
    a.range?.start === b.range?.start &&
    a.range?.end === b.range?.end
  );
}

function noCounts(): Counts {
  return { addresses: 0, connections: 0, countries: 0, fresh: 0 };
}

function newAppSum(app: number): AppSum {
  return {
    ...noCounts(),
    app,
    counted: 0,
    longestMs: 0,
    longestOpen: false,
  };
}

function newCountrySum(code: string): CountrySum {
  return {
    code,
    addresses: 0,
    connections: 0,
    first: Infinity,
    already: false,
    apps: new Map(),
  };
}

function stayIndex(ms: number): number {
  const index = STAY_LIMITS.findIndex((limit) => ms < limit);
  return index === -1 ? STAY_LIMITS.length : index;
}

function bytesFrom(traffic: Traffic, code: string): number {
  const flow = traffic.countries.get(code);
  return flow ? flow.down + flow.up : 0;
}

function increase<Key>(counts: Map<Key, number>, key: Key): void {
  counts.set(key, (counts.get(key) ?? 0) + 1);
}

function slices<Key extends string>(
  counts: ReadonlyMap<Key, number>,
  last: Key,
): Slice<Key>[] {
  return [...counts]
    .map(([key, connections]) => ({ key, connections }))
    .sort(
      (a, b) =>
        Number(a.key === last) - Number(b.key === last) ||
        b.connections - a.connections ||
        compare(a.key, b.key),
    );
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
