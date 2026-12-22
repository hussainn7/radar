import type { Millis, RecordStore } from "../contract";
import type { Gap } from "../ipc/generated/Gap";
import type { Recap } from "../ipc/generated/Recap";
import { Catalog, Tally, type Cell, type Groups, type Row } from "./catalog";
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
  companies: number;
  countries: number;
}

export interface AppInsight extends Counts, Flow {
  appId: string;
  /** Whether `down` and `up` mean anything: none of its data may be counted. */
  counted: boolean;
}

/** A country, by its ISO code, or a company, by its name. */
export interface GroupInsight {
  key: string;
  addresses: number;
  connections: number;
  /** `null` where it is not known, which is always so for a single app. */
  bytes: number | null;
  /** Most addresses first. */
  apps: { appId: string; addresses: number; connections: number }[];
}

/** A company that was not seen before, and the app that contacted it first. */
export interface FirstContact {
  company: string;
  appId: string;
  at: Millis;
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
  data: DataTotals | null;
  noData: NoData | null;
  /** Part of all counted data. Only for a chosen app. */
  dataShare: number | null;
  speed: Speed | null;
  /** All apps in no particular order. See `rankApps`. */
  apps: AppInsight[];
  /** In no particular order. See `rankGroups`. */
  countries: GroupInsight[];
  companies: GroupInsight[];
  /** Newest first. */
  firstContacts: FirstContact[];
  /** Addresses on the internet, and how many of them are known better. */
  internet: { addresses: number; located: number; named: number };
}

/**
 * Everything the insights panel shows, from what was observed up to the
 * playhead. Asking again for the same moment returns the same object.
 *
 * Connections inside this Mac are left out, as in the rest of Radar. A
 * connection counts if any part of it lies in the period.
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
}

interface GroupSum {
  key: string;
  addresses: number;
  connections: number;
  apps: Map<number, { addresses: number; connections: number }>;
}

/** Counts by country or by company. */
class Grouping {
  readonly #seen = {
    groups: new Tally(),
    visits: new Tally(),
    spots: new Tally(),
    stops: new Tally(),
  };
  #groups!: Groups;
  #byNumber: GroupSum[] = [];
  sums: GroupSum[] = [];

  reset(groups: Groups): void {
    const { sizes } = groups;
    this.#groups = groups;
    this.#seen.groups.reset(sizes.groups);
    this.#seen.visits.reset(sizes.visits);
    this.#seen.spots.reset(sizes.spots);
    this.#seen.stops.reset(sizes.stops);
    this.#byNumber = new Array(sizes.groups);
    this.sums = [];
  }

  /** Whether the app was not counted in this group before. */
  visits(cell: Cell): boolean {
    return this.#seen.visits.first(cell.visit);
  }

  add(cell: Cell, app: number): void {
    let sum = this.#byNumber[cell.group];
    if (!sum) {
      const key = this.#groups.key(cell.group);
      sum = { key, addresses: 0, connections: 0, apps: new Map() };
      this.#byNumber[cell.group] = sum;
      this.sums.push(sum);
    }
    sum.connections += 1;
    if (this.#seen.spots.first(cell.spot)) sum.addresses += 1;
    let part = sum.apps.get(app);
    if (!part) sum.apps.set(app, (part = { addresses: 0, connections: 0 }));
    part.connections += 1;
    if (this.#seen.stops.first(cell.stop)) part.addresses += 1;
  }
}

class Engine {
  readonly #store: RecordStore;
  readonly #catalog: Catalog;
  #revision: number | null = null;
  #last: { query: InsightsQuery; result: Insights } | null = null;
  #traffic: { key: string; result: Traffic | null } | null = null;
  readonly #contacts = new Tally();
  readonly #own = new Tally();
  readonly #located = new Tally();
  readonly #named = new Tally();
  readonly #countries = new Grouping();
  readonly #companies = new Grouping();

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
    const sums = this.#count(start, end, appId);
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
    const totalBytes = traffic ? traffic.total.down + traffic.total.up : 0;
    const points = measured ? traffic!.points : [];
    // How much one app moved to whom is not kept.
    const byGroup = appId === null && measured ? traffic : null;

    return {
      appId,
      period: { start, end },
      minimum: recap?.truncated ?? false,
      live: at >= store.now,
      gap,
      empty: sums.empty,
      counts: sums.counts,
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
      apps: sums.apps.map(({ app, counted, ...counts }) => {
        const id = this.#catalog.appId(app);
        const flow = traffic?.apps.get(id) ?? { down: 0, up: 0 };
        return {
          ...counts,
          ...flow,
          appId: id,
          counted: traffic !== null && counted + flow.down + flow.up > 0,
        };
      }),
      countries: this.#groups(this.#countries.sums, byGroup?.countries),
      companies: this.#groups(this.#companies.sums, byGroup?.companies),
      firstContacts: sums.firstContacts,
      internet: sums.internet,
    };
  }

  #groups(
    sums: readonly GroupSum[],
    flows: ReadonlyMap<string, Flow> | undefined,
  ): GroupInsight[] {
    return sums.map(({ key, addresses, connections, apps }) => {
      const flow = flows?.get(key);
      return {
        key,
        addresses,
        connections,
        bytes: flows ? (flow ? flow.down + flow.up : 0) : null,
        apps: [...apps]
          .map(([app, of]) => ({ appId: this.#catalog.appId(app), ...of }))
          .sort(
            (a, b) =>
              b.addresses - a.addresses ||
              b.connections - a.connections ||
              compare(a.appId, b.appId),
          ),
      };
    });
  }

  /** One pass over all records. */
  #count(start: Millis, end: Millis, appId: string | null) {
    const catalog = this.#catalog;
    const { sizes, rows } = catalog;
    this.#contacts.reset(sizes.contacts);
    this.#own.reset(sizes.endpoints);
    this.#located.reset(sizes.endpoints);
    this.#named.reset(sizes.endpoints);
    this.#countries.reset(catalog.countries);
    this.#companies.reset(catalog.companies);

    const now = this.#store.now;
    const counts = noCounts();
    const internet = { addresses: 0, located: 0, named: 0 };
    const byApp: AppSum[] = new Array(sizes.apps);
    const apps: AppSum[] = [];
    /** The earliest row of every company, even from before the period. */
    const earliest: Row[] = new Array(catalog.companies.sizes.groups);
    let counted = 0;
    let empty = true;

    for (const row of rows) {
      const { record, company, country } = row;
      const { firstSeen, ended } = record;
      if (firstSeen > end) continue;
      const chosen = appId === null || record.appId === appId;
      if (chosen && company && isEarlier(row, earliest[company.group])) {
        earliest[company.group] = row;
      }
      if ((ended ? ended.lastSeen : now) < start) continue;
      if (chosen) empty = false;
      if (record.scope === "loopback") continue;

      let app = byApp[row.app];
      if (!app) {
        app = { ...noCounts(), app: row.app, counted: 0 };
        byApp[row.app] = app;
        apps.push(app);
      }
      const reliable = record.counters?.reliable === true;
      app.connections += 1;
      if (reliable) app.counted += 1;
      if (this.#contacts.first(row.contact)) app.addresses += 1;
      if (country && this.#countries.visits(country)) app.countries += 1;
      if (company && this.#companies.visits(company)) app.companies += 1;
      if (!chosen) continue;

      counts.connections += 1;
      if (reliable) counted += 1;
      const isPublic = record.scope === "public";
      if (this.#own.first(row.endpoint)) {
        counts.addresses += 1;
        if (isPublic) internet.addresses += 1;
      }
      if (isPublic && row.located && this.#located.first(row.endpoint)) {
        internet.located += 1;
      }
      if (isPublic && company && this.#named.first(row.endpoint)) {
        internet.named += 1;
      }
      if (country) this.#countries.add(country, row.app);
      if (company) this.#companies.add(company, row.app);
    }
    counts.countries = this.#countries.sums.length;
    counts.companies = this.#companies.sums.length;

    const firstContacts = earliest
      .flatMap(({ record }): FirstContact[] => {
        const { firstSeen: at, preexisting, company, appId } = record;
        return preexisting || at < start
          ? []
          : [{ company: company!, appId, at }];
      })
      .sort((a, b) => b.at - a.at || compare(a.company, b.company));
    return { counts, counted, apps, internet, empty, firstContacts };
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
}

export type Metric = "data" | "addresses";

export function appValue(app: AppInsight, metric: Metric): number {
  return metric === "data" ? app.down + app.up : app.addresses;
}

export function groupValue(group: GroupInsight, metric: Metric): number {
  return metric === "data" ? (group.bytes ?? 0) : group.addresses;
}

/** Largest first. Those with nothing to show come last. */
export function rankApps(
  apps: readonly AppInsight[],
  metric: Metric,
): AppInsight[] {
  return apps.toSorted(
    (a, b) =>
      appValue(b, metric) - appValue(a, metric) ||
      b.addresses - a.addresses ||
      b.connections - a.connections ||
      compare(a.appId, b.appId),
  );
}

export function rankGroups(
  groups: readonly GroupInsight[],
  metric: Metric,
): GroupInsight[] {
  return groups.toSorted(
    (a, b) =>
      groupValue(b, metric) - groupValue(a, metric) ||
      b.addresses - a.addresses ||
      b.connections - a.connections ||
      compare(a.key, b.key),
  );
}

/** Of two at the same moment, the one that was open already. */
function isEarlier({ record }: Row, than: Row | undefined): boolean {
  if (!than) return true;
  const { firstSeen, preexisting } = than.record;
  return (
    record.firstSeen < firstSeen ||
    (record.firstSeen === firstSeen && record.preexisting && !preexisting)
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
  return { addresses: 0, connections: 0, companies: 0, countries: 0 };
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
