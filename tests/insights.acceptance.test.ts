// Independent checks of the insights. Every expected value was worked out by
// hand from docs/WORKING_AGREEMENT.md, docs/DESIGN.md and the comments of
// ActivityBucket.

import { describe, expect, it } from "vitest";
import fixture from "../fixtures/demo-messages.json";
import type { RecordStore } from "../src/lib/contract";
import { deriveInsights } from "../src/lib/insights/derive";
import { kindOf } from "../src/lib/ui/kinds";
import type { ActivityBucket } from "../src/lib/ipc/generated/ActivityBucket";
import type { ConnectionRecord } from "../src/lib/ipc/generated/ConnectionRecord";
import type { EngineMessage } from "../src/lib/ipc/generated/EngineMessage";
import type { Snapshot } from "../src/lib/ipc/generated/Snapshot";
import { createRecordStore } from "../src/lib/state";

const template = (fixture as unknown as EngineMessage[])[0] as {
  type: "snapshot";
} & Snapshot;

const STEP = 5_000;
const NOW = 100_000;

let nextId = 1;
function connection(change: Partial<ConnectionRecord>): ConnectionRecord {
  return {
    id: nextId++,
    appId: "app:alpha",
    pid: 1,
    processName: "alpha",
    attribution: "verified",
    transport: "tcp",
    direction: "outgoing",
    state: "established",
    endpointId: "198.51.100.1",
    remoteIp: null,
    remotePort: 443,
    localPort: 50_000,
    interface: "en0",
    scope: "public",
    placeId: null,
    company: null,
    firstSeen: 10_000,
    preexisting: false,
    ended: null,
    counters: { bytesIn: 1, bytesOut: 1, reliable: true },
    source: "synthetic",
    ...change,
  };
}

function bucket(
  start: number,
  apps: Record<string, number>,
  change: Partial<ActivityBucket> = {},
): ActivityBucket {
  const group = (key: string, bytesIn: number) => ({
    key,
    bytesIn,
    bytesOut: 0,
    newConnections: 0,
    openConnections: 1,
    endpoints: 1,
  });
  return {
    start,
    durationMs: STEP,
    observedMs: STEP,
    bytesIn: Object.values(apps).reduce((a, b) => a + b, 0),
    bytesOut: 0,
    newConnections: 0,
    openConnections: 1,
    endpoints: 1,
    apps: Object.entries(apps).map(([key, bytes]) => group(key, bytes)),
    countries: [],
    companies: [],
    ...change,
  };
}

function storeOf(
  connections: ConnectionRecord[],
  activity: ActivityBucket[] = [],
  change: Partial<Snapshot> = {},
): RecordStore {
  const store = createRecordStore();
  store.apply({
    ...template,
    seq: 1,
    now: NOW,
    historyStart: 0,
    apps: [...new Set(connections.map((c) => c.appId))].map((id) => ({
      id,
      name: id.slice(4),
      kind: "app",
      alias: null,
    })),
    places: [],
    connections,
    gaps: [],
    activity,
    handsOff: { state: "idle" },
    ...change,
  });
  return store;
}

const ask = (
  store: RecordStore,
  change: Partial<Parameters<typeof deriveInsights>[0]> = {},
) => deriveInsights({ store, at: NOW, range: null, appId: null, ...change });

describe("counts", () => {
  const store = storeOf([
    connection({}),
    connection({ remotePort: 80 }),
    connection({ appId: "app:beta", firstSeen: 60_000 }),
    connection({
      appId: "app:beta",
      endpointId: "198.51.100.2",
      preexisting: true,
      ended: { lastSeen: 40_000, missingAt: 41_000 },
    }),
    connection({ endpointId: "127.0.0.1", scope: "loopback" }),
  ]);

  it("counts an address once, however many ports and apps use it", () => {
    const { counts, apps } = ask(store);
    expect(counts).toEqual({
      addresses: 2,
      connections: 4,
      companies: 0,
      countries: 0,
    });
    const of = (id: string) => apps.find((app) => app.appId === id);
    expect(of("app:alpha")).toMatchObject({ addresses: 1, connections: 2 });
    expect(of("app:beta")).toMatchObject({ addresses: 2, connections: 2 });
  });

  it("knows nothing that was observed after the playhead", () => {
    const { counts } = ask(store, { at: 59_999 });
    expect(counts).toMatchObject({ addresses: 2, connections: 3 });
    expect(ask(store, { at: 9_999 }).empty).toBe(true);
  });

  it("counts only what touches the interval of a replay", () => {
    // Over at 40,000 and not there yet at 60,000: only the first two are left.
    const range = { start: 40_001, end: 59_999 };
    const { counts } = ask(store, { at: 59_999, range });
    expect(counts).toMatchObject({ addresses: 1, connections: 2 });
  });
});

describe("data", () => {
  it("adds up what was counted and divides by the time observed", () => {
    const store = storeOf(
      [connection({}), connection({ appId: "app:beta" })],
      [
        bucket(80_000, { "app:alpha": 5_000, "app:beta": 1_000 }),
        // Asleep for four of the five seconds.
        bucket(85_000, { "app:alpha": 2_000 }, { observedMs: 1_000 }),
        bucket(95_000, { "app:beta": 500 }),
      ],
    );
    const { data, speed } = ask(store);
    expect(data).toMatchObject({ down: 8_500, up: 0, watchedMs: 11_000 });
    expect(speed?.points).toEqual([
      { start: 80_000, down: 1_200, up: 0 },
      { start: 85_000, down: 2_000, up: 0 },
      // Nothing is known, which is not the same as nothing happened.
      { start: 90_000, down: null, up: null },
      { start: 95_000, down: 100, up: 0 },
    ]);
    const alpha = ask(store, { appId: "app:alpha" });
    expect(alpha.data).toMatchObject({ down: 7_000, up: 0 });
    expect(alpha.dataShare).toBeCloseTo(7_000 / 8_500);
  });

  it("does not take a missing row of a capped list for zero", () => {
    const capped = bucket(90_000, { "app:beta": 1_000 }, { bytesIn: 9_000 });
    const store = storeOf(
      [connection({}), connection({ appId: "app:beta" })],
      [capped, bucket(95_000, { "app:beta": 1_000 })],
    );
    const { speed } = ask(store, { appId: "app:alpha" });
    expect(speed?.points[0]?.down ?? null).toBeNull();
  });

  it("shows no speed inside a gap", () => {
    const store = storeOf(
      [connection({})],
      [bucket(50_000, { "app:alpha": 5_000 })],
      { gaps: [{ start: 55_000, end: 90_000, reason: "sleep" }] },
    );
    const inside = ask(store, { at: 56_000 });
    expect(inside.gap).not.toBeNull();
    expect(inside.speed?.now ?? null).toBeNull();
  });

  it("has none for connections whose counters cannot be trusted", () => {
    const store = storeOf([
      connection({ counters: { bytesIn: 9, bytesOut: 9, reliable: false } }),
    ]);
    expect(ask(store).data).toBeNull();
    expect(ask(store).noData).not.toBeNull();
  });
});

describe("companies", () => {
  const store = storeOf(
    [
      connection({ company: "Marmot", firstSeen: 1_000, preexisting: true }),
      connection({ company: "Marmot", appId: "app:beta", firstSeen: 5_000 }),
      connection({
        company: "Otter",
        appId: "app:beta",
        endpointId: "198.51.100.2",
        firstSeen: 7_000,
      }),
      connection({ endpointId: "198.51.100.3" }),
    ],
    [
      bucket(
        5_000,
        { "app:alpha": 10, "app:beta": 90 },
        {
          companies: [
            {
              key: "Otter",
              bytesIn: 60,
              bytesOut: 0,
              newConnections: 1,
              openConnections: 1,
              endpoints: 1,
            },
          ],
        },
      ),
    ],
  );

  it("counts each once and says how many addresses have none", () => {
    const { counts, companies, internet } = ask(store);
    expect(counts.companies).toBe(2);
    expect(internet).toEqual({ addresses: 3, located: 0, named: 2 });
    const marmot = companies.find(({ key }) => key === "Marmot");
    expect(marmot).toMatchObject({ addresses: 1, connections: 2, bytes: 0 });
    const otter = companies.find(({ key }) => key === "Otter");
    expect(otter).toMatchObject({ addresses: 1, connections: 1, bytes: 60 });
  });

  it("calls only those new that were not open when it began", () => {
    expect(ask(store).firstContacts).toEqual([
      { company: "Otter", appId: "app:beta", at: 7_000 },
    ]);
  });
});

describe("kinds of traffic", () => {
  it("goes by the port of the side that was called", () => {
    const of = (change: Partial<ConnectionRecord>) =>
      kindOf(connection(change));
    expect(of({ remotePort: 443 })).toBe("web");
    expect(of({ remotePort: 993 })).toBe("mail");
    expect(of({ remotePort: 40_000 })).toBe("other");
    // Port 443 of a caller says nothing about what it wants from us.
    expect(of({ direction: "incoming", remotePort: 443, localPort: 22 })).toBe(
      "remote",
    );
  });

  it("does not call a server on the internet a local device", () => {
    for (const remotePort of [631, 7000, 8009, 9100]) {
      const called = connection({ remotePort, scope: "public" });
      expect(kindOf(called)).not.toBe("nearby");
    }
  });
});
