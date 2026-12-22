import type { Millis, RecordStore } from "../contract";
import type { ActivityBucket } from "../ipc/generated/ActivityBucket";
import type { App } from "../ipc/generated/App";
import type { ConnectionRecord } from "../ipc/generated/ConnectionRecord";
import type { Delta } from "../ipc/generated/Delta";
import type { EngineMessage } from "../ipc/generated/EngineMessage";
import type { Gap } from "../ipc/generated/Gap";
import type { HandsOff } from "../ipc/generated/HandsOff";
import type { Place } from "../ipc/generated/Place";
import type { Snapshot } from "../ipc/generated/Snapshot";
import type { Status } from "../ipc/generated/Status";
import { RecordIndex } from "./record-index";

/** 30 minutes of them. The engine keeps as many. */
const MAX_BUCKETS = 360;

const indexes = new WeakMap<RecordStore, RecordIndex>();

/** The index kept by a store, or a new one for another implementation. */
export function indexOf(store: RecordStore): RecordIndex {
  const kept = indexes.get(store);
  if (kept) return kept;
  const index = new RecordIndex();
  for (const record of store.records.values()) {
    index.set(record, store.apps.get(record.appId), placeOf(store, record));
  }
  return index;
}

function placeOf(
  store: RecordStore,
  record: ConnectionRecord,
): Place | undefined {
  return record.placeId === null ? undefined : store.places.get(record.placeId);
}

function differs<T extends object>(known: T | undefined, next: T): boolean {
  if (known === undefined) return false;
  const keys = Object.keys(next) as (keyof T)[];
  return keys.some((key) => known[key] !== next[key]);
}

export function createRecordStore(): RecordStore {
  return new Store();
}

class Store implements RecordStore {
  revision = 0;
  now: Millis = 0;
  historyStart: Millis = 0;
  status: Status | null = null;
  handsOff: HandsOff = { state: "idle" };
  gaps: readonly Gap[] = [];
  activity: readonly ActivityBucket[] = [];
  readonly records = new Map<number, ConnectionRecord>();
  readonly apps = new Map<string, App>();
  readonly places = new Map<string, Place>();
  readonly #index = new RecordIndex();
  #seq: number | null = null;

  constructor() {
    indexes.set(this, this.#index);
  }

  apply(message: EngineMessage): boolean {
    if (message.type === "snapshot") {
      this.#reset(message);
    } else if (this.#seq !== null && message.seq === this.#seq + 1) {
      this.#advance(message);
    } else {
      return false;
    }
    this.#seq = message.seq;
    this.now = message.now;
    this.historyStart = message.historyStart;
    this.status = message.status;
    this.#dropOldGaps();
    this.revision += 1;
    return true;
  }

  #reset(snapshot: Snapshot): void {
    this.records.clear();
    this.apps.clear();
    this.places.clear();
    this.#index.clear();
    for (const app of snapshot.apps) this.apps.set(app.id, app);
    for (const place of snapshot.places) this.places.set(place.id, place);
    for (const record of snapshot.connections) this.#put(record);
    this.gaps = snapshot.gaps;
    this.activity = snapshot.activity;
    this.handsOff = snapshot.handsOff;
  }

  #advance(delta: Delta): void {
    // A known app or place that changes invalidates what was derived from it.
    // The engine also repeats unchanged ones that it had forgotten.
    let renamed = false;
    for (const app of delta.apps) {
      renamed ||= differs(this.apps.get(app.id), app);
      this.apps.set(app.id, app);
    }
    for (const place of delta.places) {
      renamed ||= differs(this.places.get(place.id), place);
      this.places.set(place.id, place);
    }
    if (renamed) {
      this.#index.clear();
      for (const record of this.records.values()) this.#put(record);
    }
    for (const record of delta.connections) this.#put(record);
    for (const { id, counters } of delta.counters) {
      const record = this.records.get(id);
      if (record) this.#put({ ...record, counters });
    }
    for (const id of delta.evicted) {
      this.records.delete(id);
      this.#index.delete(id);
    }
    if (delta.gaps.length > 0) this.gaps = [...this.gaps, ...delta.gaps];
    if (delta.activity.length > 0) this.#count(delta.activity);
    if (delta.handsOff) this.handsOff = delta.handsOff;
  }

  #count(changed: readonly ActivityBucket[]): void {
    const starts = new Set(changed.map((bucket) => bucket.start));
    const all = [
      ...this.activity.filter((bucket) => !starts.has(bucket.start)),
      ...changed,
    ].sort((a, b) => a.start - b.start);
    const newest = all[all.length - 1]!;
    const oldest = newest.start - (MAX_BUCKETS - 1) * newest.durationMs;
    this.activity = all.filter((bucket) => bucket.start >= oldest);
  }

  #put(record: ConnectionRecord): void {
    this.records.set(record.id, record);
    this.#index.set(record, this.apps.get(record.appId), placeOf(this, record));
  }

  /** Gaps of a displayed recap stay, like its records, however old it gets. */
  #dropOldGaps(): void {
    let start = this.historyStart;
    if (this.handsOff.state === "running") {
      start = Math.min(start, this.handsOff.startedAt);
    } else if (this.handsOff.state === "complete") {
      start = Math.min(start, this.handsOff.recap.startedAt);
    }
    if (this.gaps.some((gap) => gap.end < start)) {
      this.gaps = this.gaps.filter((gap) => gap.end >= start);
    }
  }
}
