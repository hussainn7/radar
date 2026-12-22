import { describe, expect, it } from "vitest";
import type { DerivedView } from "../contract";
import type { ConnectionRecord } from "../ipc/generated/ConnectionRecord";
import {
  ALL,
  delta,
  demo,
  demoSnapshot,
  demoStore,
  record,
  snapshot,
  storeOf,
} from "./testing";
import { deriveView, presenceAt } from "./view";

describe("what counts at the playhead", () => {
  const open = record(1);
  const ended = record(2, {
    endpointId: "192.0.2.2",
    ended: { lastSeen: 15_000, missingAt: 16_000 },
  });
  const store = storeOf(snapshot([open, ended]));
  const ids = (at: number) =>
    deriveView(store, at, ALL).endpoints.flatMap((row) =>
      row.connections.map((c) => c.id),
    );

  it("starts at the first sighting", () => {
    expect(ids(9_999)).toEqual([]);
    expect(ids(10_000)).toEqual([1, 2]);
  });

  it("ends an ended record at its last sighting", () => {
    expect(ids(15_000)).toEqual([1, 2]);
    expect(ids(15_001)).toEqual([1]);
  });

  it("claims nothing beyond the newest sample", () => {
    expect(ids(20_000)).toEqual([1]);
    expect(ids(20_001)).toEqual([]);
  });

  it("agrees with the engine's own counts after every message", () => {
    for (let count = 1; count <= demo.length; count += 1) {
      const live = demoStore(count);
      const { totals } = deriveView(live, live.now, ALL);
      expect(totals).toMatchObject({
        apps: live.status?.observedApps,
        endpoints: live.status?.activeEndpoints,
        connections: live.status?.activeConnections,
      });
    }
  });

  it("gives the same answer later as it gave live", () => {
    const full = demoStore();
    for (let count = 1; count <= demo.length; count += 7) {
      const live = demoStore(count);
      const facts = (view: DerivedView) => ({
        apps: view.apps,
        totals: view.totals,
        rows: view.endpoints.map((r) => [
          r.id,
          r.firstSeen,
          r.connections.length,
        ]),
        routes: view.routes,
      });
      expect(facts(deriveView(full, live.now, ALL))).toEqual(
        facts(deriveView(live, live.now, ALL)),
      );
    }
  });
});

describe("presence", () => {
  it("rises after the first sighting", () => {
    const fresh = record(1);
    expect(presenceAt(fresh, 9_999)).toBe(0);
    expect(presenceAt(fresh, 10_000)).toBe(0);
    expect(presenceAt(fresh, 10_300)).toBeCloseTo(0.5);
    expect(presenceAt(fresh, 10_600)).toBe(1);
  });

  it("does not animate what was already open", () => {
    expect(presenceAt(record(1, { preexisting: true }), 10_000)).toBe(1);
  });

  it("falls over the window in which the connection closed", () => {
    const old = record(1, {
      firstSeen: 0,
      ended: { lastSeen: 15_000, missingAt: 17_000 },
    });
    expect(presenceAt(old, 15_000)).toBe(1);
    expect(presenceAt(old, 16_000)).toBeCloseTo(0.5);
    expect(presenceAt(old, 17_000)).toBe(0);
    const store = storeOf(snapshot([old]));
    const during = deriveView(store, 16_000, ALL);
    expect(during.endpoints).toEqual([]);
    expect(during.totals.connections).toBe(0);
    expect(during.routes).toMatchObject([{ connections: 1, presence: 0.5 }]);
    expect(deriveView(store, 17_000, ALL).routes).toEqual([]);
  });

  it("is undone exactly by going backwards", () => {
    const store = demoStore();
    const { startedAt, endedAt } =
      store.handsOff.state === "complete"
        ? store.handsOff.recap
        : { startedAt: 0, endedAt: -1 };
    const steps: number[] = [];
    for (let at = startedAt; at <= endedAt; at += 370) steps.push(at);
    expect(steps.length).toBeGreaterThan(100);
    const forward = steps.map((at) => deriveView(store, at, ALL));
    const backward = steps.toReversed().map((at) => deriveView(store, at, ALL));
    expect(backward.toReversed()).toEqual(forward);
  });
});

describe("gaps", () => {
  const gap = { start: 12_000, end: 18_000, reason: "sleep" as const };
  const store = storeOf(snapshot([record(1, { firstSeen: 5_000 })]));
  store.apply(delta(2, { gaps: [gap] }));

  it("claims nothing inside", () => {
    const view = deriveView(store, 15_000, ALL);
    expect(view.gap).toEqual(gap);
    expect(view).toMatchObject({ apps: [], endpoints: [], routes: [] });
    expect(view.totals).toEqual({
      apps: 0,
      endpoints: 0,
      connections: 0,
      unmapped: 0,
      routesOmitted: 0,
    });
  });

  it("keeps the samples at both edges", () => {
    for (const at of [12_000, 18_000]) {
      const view = deriveView(store, at, ALL);
      expect(view.gap).toBeNull();
      expect(view.totals.connections).toBe(1);
    }
  });
});

describe("rows and routes", () => {
  const records: ConnectionRecord[] = [
    record(1),
    record(2, { remotePort: 8443, firstSeen: 9_000 }),
    record(3, { direction: "incoming", localPort: 22_000 }),
    record(4, { endpointId: "192.0.2.10", placeId: "p2" }),
    record(5, { endpointId: "192.0.2.9", placeId: null }),
    record(6, {
      appId: "app:quill",
      processName: "Quill",
      endpointId: "192.0.2.1",
    }),
    record(7, {
      appId: "app:quill",
      processName: "Quill",
      endpointId: "127.0.0.1",
      scope: "loopback",
      placeId: null,
    }),
  ];
  const store = storeOf(snapshot(records));
  const at = 20_000;

  it("counts endpoints by address, whatever the port", () => {
    const view = deriveView(store, at, ALL);
    expect(view.apps).toMatchObject([
      {
        app: { name: "Harbor" },
        endpoints: 3,
        connections: 5,
        incoming: 1,
        outgoing: 4,
        unmapped: 1,
      },
      { app: { name: "Quill" }, endpoints: 1, connections: 1, unmapped: 0 },
    ]);
    // Both apps share one address, so the total is less than the sum.
    expect(view.totals).toEqual({
      apps: 2,
      endpoints: 3,
      connections: 6,
      unmapped: 1,
      routesOmitted: 0,
    });
  });

  it("lists loopback without counting it", () => {
    const view = deriveView(store, at, {
      ...ALL,
      scopes: new Set(["loopback"]),
    });
    expect(view.endpoints.map((r) => r.endpointId)).toEqual(["127.0.0.1"]);
    expect(view.apps).toMatchObject([{ endpoints: 0, connections: 0 }]);
    expect(view.totals).toMatchObject({ apps: 0, endpoints: 0 });
  });

  it("orders rows by app and address, not by arrival", () => {
    expect(deriveView(store, at, ALL).endpoints.map((row) => row.id)).toEqual([
      "app:harbor|192.0.2.1",
      "app:harbor|192.0.2.9",
      "app:harbor|192.0.2.10",
      "app:quill|127.0.0.1",
      "app:quill|192.0.2.1",
    ]);
  });

  it("aggregates routes by app, place and direction", () => {
    const { routes, endpoints } = deriveView(store, at, ALL);
    expect(
      routes.map((r) => [r.id, r.connections, r.endpoints, r.firstSeen]),
    ).toEqual([
      ["app:harbor|p1|outgoing", 2, 1, 9_000],
      ["app:harbor|p1|incoming", 1, 1, 10_000],
      ["app:harbor|p2|outgoing", 1, 1, 10_000],
      ["app:quill|p1|outgoing", 1, 1, 10_000],
    ]);
    expect(routes[0]).toMatchObject({ lat: 53.3, lon: -6.8, presence: 1 });
    expect(endpoints[0]).toMatchObject({
      routeId: "app:harbor|p1|outgoing",
      firstSeen: 9_000,
      lastSeen: at,
    });
    expect(endpoints[1]).toMatchObject({ routeId: null, place: null });
  });

  it("says how many routes the cap left out", () => {
    const view = deriveView(store, at, ALL, { maxRoutes: 1 });
    expect(view.routes.map((r) => r.id)).toEqual(["app:harbor|p1|outgoing"]);
    expect(view.totals.routesOmitted).toBe(3);
    const drawn = view.endpoints.filter((row) => row.routeId !== null);
    expect(drawn.map((row) => row.id)).toEqual(["app:harbor|192.0.2.1"]);
  });
});

describe("filters", () => {
  const store = demoStore();
  const at = demoSnapshot.now + 33_000;
  const harbor = "app:/Applications/Harbor.app";

  it("isolates one app but keeps the list of apps", () => {
    const all = deriveView(store, at, ALL);
    const one = deriveView(store, at, { ...ALL, appId: harbor });
    expect(one.apps).toEqual(all.apps);
    expect(one.totals.apps).toBe(1);
    expect(one.endpoints).toEqual(
      all.endpoints.filter((row) => row.appId === harbor),
    );
    expect(one.routes).toEqual(
      all.routes.filter((route) => route.appId === harbor),
    );
  });

  it("combines every filter", () => {
    const all = deriveView(store, at, ALL);
    const incoming = deriveView(store, at, {
      ...ALL,
      direction: "incoming",
      scopes: new Set(["private", "public"]),
      query: "drift 22000",
    });
    const expected = all.endpoints.flatMap((row) =>
      row.connections.filter(
        (c) =>
          c.direction === "incoming" &&
          c.appId.includes("Driftsync") &&
          c.localPort === 22_000,
      ),
    );
    expect(expected.length).toBeGreaterThan(0);
    expect(incoming.endpoints.flatMap((row) => row.connections)).toEqual(
      expected,
    );
    expect(
      deriveView(store, at, {
        ...ALL,
        direction: "incoming",
        appId: harbor,
      }).totals.connections,
    ).toBe(0);
    expect(
      deriveView(store, at, { ...ALL, scopes: new Set() }).endpoints,
    ).toEqual([]);
  });

  it("searches app, process, address, port and place in any case", () => {
    const one = storeOf(
      snapshot([
        record(1),
        record(2, { endpointId: "2001:db8::7", placeId: "p2" }),
      ]),
    );
    const found = (query: string) =>
      deriveView(one, 20_000, { ...ALL, query })
        .endpoints.flatMap((row) => row.connections)
        .map((c) => c.id);
    expect(found("  ")).toEqual([1, 2]);
    expect(found("HARBOR")).toEqual([1, 2]);
    expect(found("helper")).toEqual([1, 2]);
    expect(found("192.0.2.1:443")).toEqual([1]);
    expect(found("2001:DB8")).toEqual([2]);
    expect(found(":443 tokyo")).toEqual([2]);
    expect(found("ireland tokyo")).toEqual([]);
    expect(found("50000")).toEqual([]);
  });

  it("finds a service by its technical name too", () => {
    const one = storeOf(
      snapshot([record(1)]),
      delta(2, {
        connections: [record(2, { appId: "exe:/usr/libexec/almanacd" })],
        apps: [
          {
            id: "exe:/usr/libexec/almanacd",
            name: "Sun and moon times",
            alias: "almanacd",
            kind: "system",
          },
        ],
      }),
    );
    for (const query of ["almanacd", "moon"]) {
      const { endpoints } = deriveView(one, 20_000, { ...ALL, query });
      expect(endpoints.map((row) => row.appId)).toEqual([
        "exe:/usr/libexec/almanacd",
      ]);
    }
  });
});

describe("speed", () => {
  it("derives 10,000 records well within a frame", () => {
    const records = Array.from({ length: 10_000 }, (_, i) =>
      record(i + 1, {
        appId: i % 2 ? "app:harbor" : "app:quill",
        endpointId: `2001:db8::${(i >> 3).toString(16)}:${(i % 8) + 1}`,
        placeId: i % 3 ? "p1" : "p2",
        firstSeen: i,
      }),
    );
    const store = storeOf(snapshot(records));
    const filter = { ...ALL, query: "2001 443" };
    const times: number[] = [];
    for (let round = 0; round < 40; round += 1) {
      const start = performance.now();
      const view = deriveView(store, 20_000 - round, filter);
      times.push(performance.now() - start);
      expect(view.totals.connections).toBe(10_000);
    }
    times.sort((a, b) => a - b);
    const median = times[20]!;
    console.info(`deriveView, 10,000 records: median ${median.toFixed(2)} ms`);
    // About 2 ms on an M-series Mac. The margin is for busy CI machines.
    expect(median).toBeLessThan(40);
  });
});
