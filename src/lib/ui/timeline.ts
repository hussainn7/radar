import type { Millis } from "../contract";
import type { ActivityBucket } from "../ipc/generated/ActivityBucket";
import type { ConnectionRecord } from "../ipc/generated/ConnectionRecord";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const STEPS = [
  SECOND,
  2 * SECOND,
  5 * SECOND,
  10 * SECOND,
  15 * SECOND,
  30 * SECOND,
  MINUTE,
  2 * MINUTE,
  5 * MINUTE,
  10 * MINUTE,
  15 * MINUTE,
  30 * MINUTE,
  HOUR,
  2 * HOUR,
  6 * HOUR,
  12 * HOUR,
  DAY,
  2 * DAY,
  7 * DAY,
];

export interface Extent {
  start: Millis;
  end: Millis;
}

/** The whole history. A very short one leaves room instead of huge bars. */
export function historyExtent(historyStart: Millis, now: Millis): Extent {
  return { start: Math.min(historyStart, now - MINUTE), end: now };
}

/** 0 to 1 across the extent. */
export function positionOf(at: Millis, { start, end }: Extent): number {
  if (end <= start) return 1;
  return Math.min(1, Math.max(0, (at - start) / (end - start)));
}

export function timeAt(position: number, { start, end }: Extent): Millis {
  return start + Math.min(1, Math.max(0, position)) * (end - start);
}

/** The smallest round step that keeps at most `count` of them in `span`. */
export function stepFor(span: number, count: number): number {
  return STEPS.find((step) => span / step <= count) ?? STEPS[STEPS.length - 1]!;
}

export interface Bin {
  start: Millis;
  count: number;
}

/**
 * Newly observed connections per bin. Connections that were already open are
 * left out: when they started is unknown. Bins sit on absolute multiples of the
 * width, so they do not flicker as the extent slides.
 */
export function binStarts(
  starts: readonly Millis[],
  extent: Extent,
  width: number,
): Bin[] {
  const bins: Bin[] = [];
  const base = Math.floor(extent.start / width) * width;
  for (let start = base; start < extent.end; start += width) {
    bins.push({ start, count: 0 });
  }
  for (const at of starts) {
    if (at < extent.start || at > extent.end) continue;
    const bin = bins[Math.floor((at - base) / width)] ?? bins[bins.length - 1];
    if (bin) bin.count += 1;
  }
  return bins;
}

export interface Load {
  start: Millis;
  bytesIn: number;
  bytesOut: number;
  /** The part of one app, when asked for. */
  appBytes: number;
}

/**
 * Observed data per bin. `width` must be a multiple of the length of a bucket.
 * Bins without a bucket are left out: nothing is known about them.
 */
export function binLoad(
  buckets: readonly ActivityBucket[],
  extent: Extent,
  width: number,
  appId: string | null,
): Load[] {
  const bins = new Map<Millis, Load>();
  for (const bucket of buckets) {
    if (bucket.start + bucket.durationMs <= extent.start) continue;
    if (bucket.start >= extent.end) break;
    const start = Math.floor(bucket.start / width) * width;
    let bin = bins.get(start);
    if (!bin) bins.set(start, (bin = { start, ...NO_LOAD }));
    bin.bytesIn += bucket.bytesIn;
    bin.bytesOut += bucket.bytesOut;
    const app = appId && bucket.apps.find(({ key }) => key === appId);
    if (app) bin.appBytes += app.bytesIn + app.bytesOut;
  }
  return [...bins.values()];
}

const NO_LOAD = { bytesIn: 0, bytesOut: 0, appBytes: 0 };

/** Sorted first sightings of connections that appeared while watching. */
export function newStarts(
  records: Iterable<ConnectionRecord>,
  appId?: string,
): Millis[] {
  const starts: Millis[] = [];
  for (const record of records) {
    if (appId !== undefined && record.appId !== appId) continue;
    if (!record.preexisting) starts.push(record.firstSeen);
  }
  return starts.sort((a, b) => a - b);
}

/** How many values of a sorted list are at most `limit`. */
export function countUpTo(sorted: readonly number[], limit: number): number {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (sorted[middle]! <= limit) low = middle + 1;
    else high = middle;
  }
  return low;
}

export function ticks(extent: Extent, count: number): Millis[] {
  const step = stepFor(extent.end - extent.start, count);
  const result: Millis[] = [];
  let at = Math.ceil(extent.start / step) * step;
  for (; at <= extent.end; at += step) result.push(at);
  return result;
}
