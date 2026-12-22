// Independent checks of the playhead filter. Expected values come from the
// definitions in docs/WORKING_AGREEMENT.md, either worked out by hand or by the
// deliberately simple `count` below, never from the code under test.

import { describe, expect, it } from "vitest";
import fixture from "../fixtures/demo-messages.json";
import type { RecordStore, ViewFilter } from "../src/lib/contract";
import type { ConnectionRecord } from "../src/lib/ipc/generated/ConnectionRecord";
import type { EngineMessage } from "../src/lib/ipc/generated/EngineMessage";
import type { Snapshot } from "../src/lib/ipc/generated/Snapshot";
import { createRecordStore, deriveView } from "../src/lib/state";

const messages = fixture as unknown as EngineMessage[];
const template = messages[0] as { type: "snapshot" } & Snapshot;

const ALL: ViewFilter = {
  appId: null,
  scopes: null,
  direction: null,
  query: "",
};

const NOW = 1_000_000;

function connection(
  id: number,
  change: Partial<ConnectionRecord> = {},
): ConnectionRecord {
  const address = change.endpointId ?? "198.51.100.1";
  return {
    id,
    appId: "app:alpha",
    pid: 1,
    processName: "alpha",
    attribution: "verified",
    transport: "tcp",
    direction: "outgoing",
    state: "established",
    endpointId: address,
    remoteIp: address,
    remotePort: 443,
    localPort: 50_000,
    interface: "en0",
    scope: "public",
    placeId: null,
    company: null,
    firstSeen: 10_000,
    preexisting: false,
    ended: null,
    counters: null,
    source: "synthetic",
    ...change,
  };
}

function storeOf(
  connections: ConnectionRecord[],
  change: Partial<Snapshot> = {},
): RecordStore {
  const ids = [...new Set(connections.map((c) => c.appId))];
  const store = createRecordStore();
  // Frozen, so that a filter that changes the history throws.
  for (const record of connections) Object.freeze(record);
  store.apply({
    ...template,
    seq: 1,
    now: NOW,
    historyStart: 0,
    apps: ids.map((id) => ({
      id,
      name: id.slice(4),
      kind: "app",
      alias: null,
    })),
    places: [],
    connections,
    gaps: [],
    handsOff: { state: "idle" },
    ...change,
  });
  return store;
}

/** Observed at `at`: from the first sample that shows it to the last. */
function isObserved(record: ConnectionRecord, at: number, now: number) {
  return record.firstSeen <= at && at <= (record.ended?.lastSeen ?? now);
}

function count(store: RecordStore, at: number, matches = (_: unknown) => true) {
  const open = [...store.records.values()].filter(
    (r) => isObserved(r, at, store.now) && r.scope !== "loopback" && matches(r),
  );
  return {
    apps: new Set(open.map((r) => r.appId)).size,
    endpoints: new Set(open.map((r) => r.endpointId)).size,
    connections: open.length,
  };
}

function totals(store: RecordStore, at: number, filter = ALL) {
  const { apps, endpoints, connections } = deriveView(store, at, filter).totals;
  return { apps, endpoints, connections };
}

/**
 * 100 apps with 100 connections each. Connection c of app a goes to address
 * (7a + c) mod 500, which covers all 500 addresses. Each lives ten seconds,
 * starting at 37 ms steps.
 */
const crowd: ConnectionRecord[] = [];
for (let a = 0; a < 100; a++) {
  for (let c = 0; c < 100; c++) {
    const id = a * 100 + c + 1;
    const firstSeen = 1_000 + id * 37;
    crowd.push(
      connection(id, {
        appId: `app:app-${String(a).padStart(3, "0")}`,
        processName: `app-${a}`,
        endpointId: `2001:db8:4::${((7 * a + c) % 500).toString(16)}`,
        firstSeen,
        ended:
          id % 2 === 0
            ? { lastSeen: firstSeen + 10_000, missingAt: firstSeen + 11_000 }
            : null,
      }),
    );
  }
}

describe("counting at the playhead", () => {
  it("counts an address once, whatever the port or app", () => {
    const store = storeOf([
      connection(1),
      connection(2, { remotePort: 8_443 }),
      connection(3, { appId: "app:beta" }),
      connection(4, { appId: "app:beta", endpointId: "198.51.100.2" }),
    ]);
    expect(totals(store, NOW)).toEqual({
      apps: 2,
      endpoints: 2,
      connections: 4,
    });
    const rows = deriveView(store, NOW, ALL).apps;
    expect(rows.map((r) => [r.app.id, r.endpoints, r.connections])).toEqual([
      ["app:alpha", 1, 2],
      ["app:beta", 2, 2],
    ]);
  });

  it("lists loopback but leaves it out of the counts", () => {
    const store = storeOf([
      connection(1, { endpointId: "127.0.0.1", scope: "loopback" }),
      connection(2),
    ]);
    const view = deriveView(store, NOW, ALL);
    expect(view.endpoints).toHaveLength(2);
    expect(view.totals).toMatchObject({ endpoints: 1, connections: 1 });
  });

  it("claims nothing outside the samples that show a connection", () => {
    const store = storeOf([
      connection(1, {
        firstSeen: 10_000,
        ended: { lastSeen: 20_000, missingAt: 21_000 },
      }),
    ]);
    const observed = [9_999, 10_000, 20_000, 20_001, 21_000].map(
      (at) => totals(store, at).connections,
    );
    expect(observed).toEqual([0, 1, 1, 0, 0]);
  });

  it("claims nothing inside a gap", () => {
    const store = storeOf([connection(1)], {
      gaps: [{ start: 30_000, end: 90_000, reason: "sleep" }],
    });
    const view = deriveView(store, 60_000, ALL);
    expect(view.gap?.reason).toBe("sleep");
    expect(view.totals.connections).toBe(0);
    expect(view.routes).toEqual([]);
    expect(totals(store, 30_000).connections).toBe(1);
    expect(totals(store, 90_000).connections).toBe(1);
  });
});

describe("10,000 connections", () => {
  it("are counted exactly", () => {
    const store = storeOf(crowd.map((r) => ({ ...r, ended: null })));
    expect(totals(store, NOW)).toEqual({
      apps: 100,
      endpoints: 500,
      connections: 10_000,
    });
    expect(totals(store, NOW, { ...ALL, appId: "app:app-007" })).toEqual({
      apps: 1,
      endpoints: 100,
      connections: 100,
    });
  });

  it("agree with a simple count wherever the playhead is", () => {
    const store = storeOf(crowd);
    for (let at = 0; at < 400_000; at += 7_919) {
      expect(totals(store, at), `at ${at}`).toEqual(count(store, at));
    }
    for (const { firstSeen, ended } of crowd.slice(0, 20)) {
      for (const at of [firstSeen - 1, firstSeen, ended?.lastSeen ?? 0]) {
        expect(totals(store, at), `at ${at}`).toEqual(count(store, at));
      }
    }
  });

  it("give the same answer however often and in which order they are filtered", () => {
    const store = storeOf(crowd);
    const filters: ViewFilter[] = [
      ALL,
      { ...ALL, appId: "app:app-042" },
      { ...ALL, query: "2001:db8:4::1f3" },
      { ...ALL, query: "app-01" },
      { ...ALL, scopes: new Set(["private"]) },
      { ...ALL, direction: "incoming" },
    ];
    const at = 200_000;
    const first = filters.map((f) => JSON.stringify(deriveView(store, at, f)));
    for (let round = 1; round <= 30; round++) {
      const index = (round * 5) % filters.length;
      deriveView(store, round * 9_000, filters[(index + 1) % filters.length]!);
      expect(JSON.stringify(deriveView(store, at, filters[index]!))).toBe(
        first[index],
      );
    }
    expect(store.records.size).toBe(10_000);
    expect(
      totals(store, at, filters[3]).connections,
      "names app-010 to app-019",
    ).toBe(
      count(store, at, (r) =>
        (r as ConnectionRecord).appId.startsWith("app:app-01"),
      ).connections,
    );
  });

  it("are forgotten when the engine evicts them", () => {
    const store = storeOf(crowd);
    const base = messages.find((m) => m.type === "delta")!;
    store.apply({
      ...base,
      seq: 2,
      now: NOW,
      historyStart: 0,
      apps: [],
      places: [],
      connections: [],
      counters: [],
      gaps: [],
      handsOff: null,
      evicted: crowd.map((r) => r.id),
    } as EngineMessage);
    expect(store.records.size).toBe(0);
    expect(totals(store, NOW).connections).toBe(0);
    expect(deriveView(store, NOW, ALL).endpoints).toEqual([]);
  });
});

describe("arcs", () => {
  const places = Array.from({ length: 50 }, (_, i) => ({
    id: `p${i}`,
    label: `Place ${i}`,
    countryCode: null,
    lat: i,
    lon: i,
    precision: "region" as const,
  }));

  it("left out by the limit are counted, and the rest stay in the list", () => {
    const store = storeOf(
      places.map((p, i) =>
        connection(i + 1, {
          endpointId: `198.51.100.${i + 1}`,
          placeId: p.id,
        }),
      ),
      { places },
    );
    const view = deriveView(store, NOW, ALL, { maxRoutes: 20 });
    expect(view.routes).toHaveLength(20);
    expect(view.totals.routesOmitted).toBe(30);
    expect(view.endpoints).toHaveLength(50);
    expect(view.totals.endpoints).toBe(50);
  });

  it("are undone by rewinding", () => {
    const store = storeOf(
      [
        connection(1, {
          placeId: "p1",
          firstSeen: 10_000,
          ended: { lastSeen: 20_000, missingAt: 21_000 },
        }),
      ],
      { places },
    );
    const at = [9_000, 10_100, 15_000, 20_500, 21_000];
    const presence = (t: number) =>
      deriveView(store, t, ALL).routes[0]?.presence ?? 0;
    const forwards = at.map(presence);
    const backwards = at.toReversed().map(presence).toReversed();
    expect(backwards).toEqual(forwards);
    expect([forwards[0], forwards[2], forwards[4]]).toEqual([0, 1, 0]);
  });
});

describe("the recorded demo", () => {
  /** The recap worked out again from the records, by the definitions. */
  it("has a recap that follows from its records", () => {
    const store = createRecordStore();
    let known: Set<string> | null = null;
    let checked = 0;
    for (const message of messages) {
      expect(store.apply(message)).toBe(true);
      const handsOff = message.handsOff;
      if (handsOff?.state === "running" && !known) {
        known = new Set(
          [...store.records.values()].map((r) => `${r.appId}|${r.endpointId}`),
        );
      }
      if (message.type !== "delta" || handsOff?.state !== "complete") continue;
      checked += 1;
      const { recap } = handsOff;
      const start = recap.startedAt;
      const end = recap.endedAt;
      expect(end - start).toBe(60_000);
      const seen = [...store.records.values()].filter(
        (r) =>
          r.scope !== "loopback" &&
          r.firstSeen <= end &&
          (r.ended?.lastSeen ?? store.now) >= start,
      );
      const distinct = (records: ConnectionRecord[]) =>
        new Set(records.map((r) => r.endpointId)).size;
      const isNew = (r: ConnectionRecord) =>
        !known!.has(`${r.appId}|${r.endpointId}`);
      expect(recap.endpoints).toBe(distinct(seen));
      expect(recap.newEndpoints).toBe(distinct(seen.filter(isNew)));
      expect(recap.preexistingEndpoints).toBe(
        distinct(seen.filter((r) => r.firstSeen <= start)),
      );
      expect(recap.apps.map((a) => a.appId).toSorted()).toEqual(
        [...new Set(seen.map((r) => r.appId))].toSorted(),
      );
      for (const app of recap.apps) {
        const own = seen.filter((r) => r.appId === app.appId);
        expect(app, app.name).toMatchObject({
          endpoints: distinct(own),
          newEndpoints: distinct(own.filter(isNew)),
          preexistingEndpoints: distinct(
            own.filter((r) => r.firstSeen <= start),
          ),
          newConnections: own.filter((r) => r.firstSeen > start).length,
        });
      }
      const order = recap.apps.map((a) => a.endpoints);
      expect(order).toEqual(order.toSorted((a, b) => b - a));
    }
    expect(checked).toBe(1);
  });

  it("contains nothing real", () => {
    const text = JSON.stringify(messages);
    const sources = new Set(text.match(/"source":"\w+"/g));
    expect([...sources]).toEqual(['"source":"synthetic"']);
    const reserved =
      /^(192\.0\.2\.|198\.51\.100\.|203\.0\.113\.|192\.168\.|127\.0\.0\.1$|2001:db8:)/;
    const addresses = new Set(
      [...text.matchAll(/"remoteIp":"([^"]+)"/g)].map((m) => m[1]!),
    );
    expect(addresses.size).toBeGreaterThan(20);
    expect([...addresses].filter((ip) => !reserved.test(ip))).toEqual([]);
  });
});

/** Not a check: `RADAR_TIMINGS=1 npx vitest run tests/state.acceptance.test.ts` */
it.runIf(process.env.RADAR_TIMINGS)("prints how long a view takes", () => {
  const store = storeOf(crowd);
  deriveView(store, 0, ALL);
  const times: number[] = [];
  for (let i = 0; i < 500; i++) {
    const query = i % 2 === 0 ? "" : "app-0";
    const started = performance.now();
    deriveView(store, 200_000 + i, { ...ALL, query });
    times.push(performance.now() - started);
  }
  times.sort((a, b) => a - b);
  console.log(
    `10,000 records: p50 ${times[250]!.toFixed(2)} ms, p95 ${times[475]!.toFixed(2)} ms, max ${times[499]!.toFixed(2)} ms`,
  );
});
