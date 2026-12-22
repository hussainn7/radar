import { describe, expect, it } from "vitest";
import { createRecordStore, indexOf } from "./store";
import {
  ALL,
  bucket,
  delta,
  demo,
  demoSnapshot,
  demoStore,
  record,
  snapshot,
  storeOf,
} from "./testing";
import { deriveView } from "./view";

describe("record store", () => {
  it("starts empty", () => {
    const store = createRecordStore();
    expect(store).toMatchObject({
      revision: 0,
      now: 0,
      status: null,
      handsOff: { state: "idle" },
    });
    expect(store.records.size).toBe(0);
  });

  it("applies the recorded session", () => {
    const store = demoStore();
    const last = demo.at(-1);
    expect(store.revision).toBe(demo.length);
    expect(store.now).toBe(last?.now);
    expect(store.status).toEqual(last?.status);
    expect(store.handsOff.state).toBe("complete");
    expect(store.records.size).toBeGreaterThan(demoSnapshot.connections.length);
  });

  it("refuses a delta before any snapshot", () => {
    const store = createRecordStore();
    expect(store.apply(delta(1))).toBe(false);
    expect(store.revision).toBe(0);
  });

  it("leaves the state unchanged when a message was missed", () => {
    const store = demoStore(3);
    const before = {
      revision: store.revision,
      now: store.now,
      status: store.status,
      records: structuredClone([...store.records]),
    };
    for (const index of [2, 4, 40]) {
      expect(store.apply(demo[index]!)).toBe(false);
    }
    expect({
      revision: store.revision,
      now: store.now,
      status: store.status,
      records: [...store.records],
    }).toEqual(before);
    expect(store.apply(demo[3]!)).toBe(true);
  });

  it("recovers with a new snapshot", () => {
    const store = demoStore(3);
    expect(store.apply(demo[9]!)).toBe(false);
    expect(store.apply(snapshot([record(1)], { seq: 50 }))).toBe(true);
    expect([...store.records.keys()]).toEqual([1]);
    expect([...store.apps.keys()]).toEqual(["app:harbor", "app:quill"]);
    expect(store.apply(delta(51))).toBe(true);
  });

  it("replaces records and counters without touching the old objects", () => {
    const first = record(1);
    const counters = { bytesIn: 5, bytesOut: 6, reliable: true };
    const store = storeOf(
      snapshot([first]),
      delta(2, {
        counters: [
          { id: 1, counters },
          { id: 99, counters },
        ],
      }),
    );
    expect(store.records.get(1)).toEqual({ ...first, counters });
    expect(first.counters).toBeNull();
    expect(store.records.has(99)).toBe(false);
    const row = deriveView(store, 20_000, ALL).endpoints[0];
    expect(row?.connections[0]).toBe(store.records.get(1));
  });

  it("evicts", () => {
    const store = storeOf(
      snapshot([record(1), record(2, { endpointId: "192.0.2.2" })]),
      delta(2, { evicted: [1, 77] }),
    );
    expect([...store.records.keys()]).toEqual([2]);
    const { endpoints } = deriveView(store, 20_000, ALL);
    expect(endpoints.map((row) => row.endpointId)).toEqual(["192.0.2.2"]);
  });

  it("follows an app that is renamed", () => {
    const store = storeOf(
      snapshot([record(1)]),
      delta(2, {
        apps: [{ id: "app:harbor", name: "Mooring", alias: null, kind: "app" }],
      }),
    );
    const search = (query: string) =>
      deriveView(store, 20_000, { ...ALL, query }).totals.connections;
    expect([search("mooring"), search("leinster")]).toEqual([1, 1]);
  });

  it("does not mistake a repeated app for a renamed one", () => {
    const store = storeOf(snapshot([record(1)]));
    const [before] = indexOf(store).sorted();
    const [app] = store.apps.values();
    const [place] = store.places.values();
    store.apply(delta(2, { apps: [{ ...app! }], places: [{ ...place! }] }));
    expect(indexOf(store).sorted()[0]).toBe(before);
  });

  it("replaces activity by start and keeps it in order", () => {
    const store = storeOf(
      snapshot([], { activity: [bucket(1), bucket(3, { bytesIn: 5 })] }),
    );
    const before = store.activity;
    store.apply(delta(2, { activity: [bucket(3, { bytesIn: 9 }), bucket(4)] }));
    expect(store.activity).toEqual([
      bucket(1),
      bucket(3, { bytesIn: 9 }),
      bucket(4),
    ]);
    expect(before).toHaveLength(2);
    const unchanged = store.activity;
    store.apply(delta(3));
    expect(store.activity).toBe(unchanged);
    store.apply(delta(4, { activity: [bucket(2)] }));
    expect(store.activity.map((b) => b.start)).toEqual([
      5_000, 10_000, 15_000, 20_000,
    ]);
    store.apply(snapshot([], { activity: [bucket(9)] }));
    expect(store.activity).toEqual([bucket(9)]);
  });

  it("keeps the newest 30 minutes of activity", () => {
    const store = storeOf(snapshot([]));
    for (let n = 0; n < 400; n += 1) {
      store.apply(delta(n + 2, { activity: [bucket(n)] }));
    }
    expect(store.activity).toHaveLength(360);
    expect(store.activity[0]).toEqual(bucket(40));
    // Time counts, not the number: here a gap has no buckets.
    store.apply(delta(402, { activity: [bucket(749)] }));
    expect(store.activity.map((b) => b.start / 5_000)).toEqual([
      ...Array.from({ length: 10 }, (_, n) => 390 + n),
      749,
    ]);
  });

  it("holds the same activity as the engine after the recorded session", () => {
    const store = demoStore();
    const expected = new Map(demoSnapshot.activity.map((b) => [b.start, b]));
    for (const message of demo.slice(1)) {
      for (const b of message.activity) expected.set(b.start, b);
    }
    expect(store.activity).toEqual([...expected.values()]);
    expect(store.activity.at(-1)?.start).toBe(store.now - (store.now % 5_000));
  });

  it("drops gaps with the history unless a recap still needs them", () => {
    const gap = { start: 5_000, end: 9_000, reason: "stalled" as const };
    const gone = storeOf(
      snapshot([], { gaps: [gap] }),
      delta(2, { historyStart: 9_001 }),
    );
    expect(gone.gaps).toEqual([]);
    const kept = storeOf(
      snapshot([], {
        gaps: [gap],
        handsOff: { state: "running", startedAt: 4_000, endsAt: 64_000 },
      }),
      delta(2, { historyStart: 9_001 }),
    );
    expect(kept.gaps).toEqual([gap]);
  });
});
