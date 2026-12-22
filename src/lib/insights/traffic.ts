import type { Millis, RecordStore } from "../contract";
import type { ActivityBucket } from "../ipc/generated/ActivityBucket";
import type { GroupActivity } from "../ipc/generated/GroupActivity";
import type { Recap } from "../ipc/generated/Recap";

/** Bytes, or bytes per second. */
export interface Flow {
  down: number;
  up: number;
}

export interface SpeedPoint {
  start: Millis;
  /** Bytes per second. `null` where nothing was observed. */
  down: number | null;
  up: number | null;
}

export interface Peak {
  value: number;
  start: Millis;
}

export interface Traffic {
  stepMs: number;
  /** One per step without holes, oldest first, complete steps only. */
  points: readonly SpeedPoint[];
  /** Average over the newest seconds, or `null` if they were not observed. */
  now: Flow | null;
  /** First and last moment that is counted. */
  since: Millis;
  until: Millis;
  /** Time in between that was covered by samples. */
  watchedMs: number;
  /** Of all apps. */
  total: Flow;
  apps: ReadonlyMap<string, Flow>;
  countries: ReadonlyMap<string, Flow>;
  companies: ReadonlyMap<string, Flow>;
}

/** As many steps as the engine keeps. Bounds the fill after a long gap. */
const MAX_POINTS = 360;

/** Which buckets lie before the playhead and inside the range. */
export function bucketSpan(
  activity: readonly ActivityBucket[],
  start: Millis | null,
  end: Millis,
  now: Millis,
): [from: number, to: number] {
  let to = activity.length;
  // The newest bucket is still filling, but holds nothing later than `now`.
  while (to > 0 && Math.min(endOf(activity[to - 1]!), now) > end) to -= 1;
  let from = 0;
  if (start !== null) {
    while (from < to && activity[from]!.start < start) from += 1;
  }
  return [from, to];
}

export function readTraffic(
  buckets: readonly ActivityBucket[],
  historyStart: Millis,
  end: Millis,
  appId: string | null,
): Traffic | null {
  const first = buckets[0];
  const last = buckets.at(-1);
  if (!first || !last) return null;

  const total: Flow = { down: 0, up: 0 };
  const apps = new Map<string, Flow>();
  const countries = new Map<string, Flow>();
  const companies = new Map<string, Flow>();
  let watchedMs = 0;
  for (const bucket of buckets) {
    watchedMs += bucket.observedMs;
    total.down += bucket.bytesIn;
    total.up += bucket.bytesOut;
    addAll(apps, bucket.apps);
    addAll(countries, bucket.countries);
    addAll(companies, bucket.companies);
  }
  return {
    stepMs: last.durationMs,
    points: pointsOf(buckets, end, appId),
    now: currentRate(buckets, end, appId),
    since: Math.max(first.start, historyStart),
    until: Math.min(endOf(last), end),
    watchedMs,
    total,
    apps,
    countries,
    companies,
  };
}

/**
 * With the engine's own sums for a Hands Off minute. Steps rarely line up with
 * it, so adding up those inside would miss a few seconds at either end.
 */
export function withRecap(traffic: Traffic | null, recap: Recap): Traffic {
  return {
    stepMs: traffic?.stepMs ?? 0,
    points: traffic?.points ?? [],
    now: traffic?.now ?? null,
    countries: traffic?.countries ?? new Map(),
    companies: traffic?.companies ?? new Map(),
    since: recap.startedAt,
    until: recap.endedAt,
    watchedMs: recap.observedMs,
    total: { down: recap.bytesIn, up: recap.bytesOut },
    apps: new Map(
      recap.apps.map((app) => [
        app.appId,
        { down: app.bytesIn, up: app.bytesOut },
      ]),
    ),
  };
}

/** The fastest step in each direction. The first one if several are equal. */
export function peaksOf(points: readonly SpeedPoint[]): {
  down: Peak | null;
  up: Peak | null;
} {
  let down: Peak | null = null;
  let up: Peak | null = null;
  for (const point of points) {
    if (point.down !== null && point.down > (down?.value ?? 0)) {
      down = { value: point.down, start: point.start };
    }
    if (point.up !== null && point.up > (up?.value ?? 0)) {
      up = { value: point.up, start: point.start };
    }
  }
  return { down, up };
}

function endOf(bucket: ActivityBucket): Millis {
  return bucket.start + bucket.durationMs;
}

function addAll(sums: Map<string, Flow>, groups: readonly GroupActivity[]) {
  for (const { key, bytesIn, bytesOut } of groups) {
    const sum = sums.get(key);
    if (sum) {
      sum.down += bytesIn;
      sum.up += bytesOut;
    } else {
      sums.set(key, { down: bytesIn, up: bytesOut });
    }
  }
}

/** Data of every app up to the playhead, or in a range. Quick to ask again. */
export function dataByApp(
  store: RecordStore,
  at: Millis,
  range: { start: Millis; end: Millis } | null,
): ReadonlyMap<string, number> {
  const { activity, now } = store;
  const end = range ? Math.min(at, range.end) : at;
  const [from, to] = bucketSpan(activity, range?.start ?? null, end, now);
  const key = `${from} ${to}`;
  const known = byApp.get(activity);
  if (known?.key === key) return known.data;
  const data = new Map<string, number>();
  for (const bucket of activity.slice(from, to)) {
    for (const { key: id, bytesIn, bytesOut } of bucket.apps) {
      data.set(id, (data.get(id) ?? 0) + bytesIn + bytesOut);
    }
  }
  byApp.set(activity, { key, data });
  return data;
}

const byApp = new WeakMap<
  readonly ActivityBucket[],
  { key: string; data: ReadonlyMap<string, number> }
>();

/**
 * What one bucket carried. An app that is missing from a list that was cut off
 * may have moved something, so its share is unknown and not zero.
 */
function bytesOf(bucket: ActivityBucket, appId: string | null): Flow | null {
  if (bucket.observedMs <= 0) return null;
  if (appId === null) return { down: bucket.bytesIn, up: bucket.bytesOut };
  let left = bucket.bytesIn + bucket.bytesOut;
  for (const app of bucket.apps) {
    if (app.key === appId) return { down: app.bytesIn, up: app.bytesOut };
    left -= app.bytesIn + app.bytesOut;
  }
  return left > 0 ? null : { down: 0, up: 0 };
}

function pointsOf(
  buckets: readonly ActivityBucket[],
  end: Millis,
  appId: string | null,
): SpeedPoint[] {
  const { durationMs: step } = buckets.at(-1)!;
  const stop = Math.floor(end / step) * step;
  const start = Math.max(buckets[0]!.start, stop - MAX_POINTS * step);
  const points: SpeedPoint[] = [];
  let next = 0;
  for (let at = start; at < stop; at += step) {
    while (next < buckets.length && buckets[next]!.start < at) next += 1;
    const bucket = buckets[next];
    const bytes = bucket?.start === at ? bytesOf(bucket, appId) : null;
    points.push({
      start: at,
      down: bytes && (bytes.down / bucket!.observedMs) * 1000,
      up: bytes && (bytes.up / bucket!.observedMs) * 1000,
    });
  }
  return points;
}

/** Goes back until one step's worth of time was observed, at most two steps. */
function currentRate(
  buckets: readonly ActivityBucket[],
  end: Millis,
  appId: string | null,
): Flow | null {
  let observed = 0;
  let down = 0;
  let up = 0;
  for (let i = buckets.length - 1; i >= 0; i -= 1) {
    const bucket = buckets[i]!;
    const { start, durationMs: step } = bucket;
    if (end - start > 2 * step) break;
    if (observed === 0 && end - endOf(bucket) >= step) break;
    const bytes = bytesOf(bucket, appId);
    if (!bytes) continue;
    observed += bucket.observedMs;
    down += bytes.down;
    up += bytes.up;
    if (observed >= step) break;
  }
  if (observed === 0) return null;
  return { down: (down / observed) * 1000, up: (up / observed) * 1000 };
}
