import { describe, expect, it } from "vitest";
import {
  deriveInsights,
  rankApps,
  rankCountries,
  type Insights,
  type InsightsQuery,
} from "./derive";
import { kindOf } from "./kinds";
import {
  bucket,
  fakeStore,
  place,
  record,
  type FakeStore,
  type Group,
} from "./testing";

const HARBOR = "app:Harbor";
const QUILL = "app:Quill";
const CLOCK = "app:clock";
const uncounted = { counters: null };

/** Half a minute of three apps, small enough to count by hand. */
function halfMinute(): FakeStore {
  const store = fakeStore({ now: 30_000 });
  store.activity = [
    bucket(0, [[HARBOR, 5000, 1000]], { observedMs: 4000 }, [
      ["DE", 5000, 1000],
    ]),
    bucket(5000, [
      [HARBOR, 20_000, 5000],
      [QUILL, 0, 0],
    ]),
    // 10,000 to 15,000 was not observed.
    bucket(15_000, [
      [HARBOR, 40_000, 0],
      [QUILL, 10_000, 5000],
    ]),
    bucket(20_000, [[QUILL, 0, 25_000]]),
    bucket(25_000, [[HARBOR, 0, 0]], { observedMs: 2000 }),
  ];
  return store.put(
    record({
      id: 1,
      appId: HARBOR,
      endpointId: "203.0.113.1",
      placeId: "DE",
      preexisting: true,
    }),
    record({
      id: 2,
      appId: HARBOR,
      endpointId: "203.0.113.1",
      placeId: "DE",
      remotePort: 80,
      firstSeen: 5000,
      ended: { lastSeen: 9000, missingAt: 10_000 },
    }),
    record({
      id: 3,
      appId: HARBOR,
      endpointId: "203.0.113.2",
      placeId: "JP",
      transport: "quic",
      firstSeen: 12_000,
    }),
    record({
      id: 4,
      appId: QUILL,
      endpointId: "203.0.113.2",
      placeId: "JP",
      remotePort: 993,
      firstSeen: 14_000,
      ended: { lastSeen: 25_000, missingAt: 26_000 },
    }),
    record({
      id: 5,
      appId: QUILL,
      endpointId: "203.0.113.3",
      firstSeen: 20_000,
    }),
    record({
      id: 6,
      appId: QUILL,
      endpointId: "192.168.1.9",
      scope: "private",
      remotePort: 631,
      firstSeen: 3000,
    }),
    record({
      id: 7,
      appId: HARBOR,
      endpointId: "127.0.0.1",
      scope: "loopback",
      firstSeen: 1000,
    }),
    record({
      id: 8,
      appId: CLOCK,
      endpointId: "203.0.113.4",
      placeId: "DE",
      transport: "udp",
      remotePort: 123,
      firstSeen: 25_000,
      ended: { lastSeen: 25_000, missingAt: 26_000 },
      ...uncounted,
    }),
  );
}

function derive(
  store: FakeStore,
  change: Partial<InsightsQuery> = {},
): Insights {
  return deriveInsights({
    store,
    at: store.now,
    range: null,
    appId: null,
    ...change,
  });
}

const byId = (insights: Insights, id: string) =>
  insights.apps.find((app) => app.appId === id);

describe("counts", () => {
  it("leaves connections inside this Mac out of everything but the zones", () => {
    const insights = derive(halfMinute());
    expect(insights.counts).toEqual({
      connections: 7,
      addresses: 5,
      countries: 2,
      fresh: 6,
    });
    expect(insights.zones).toEqual([
      { key: "internet", connections: 6 },
      { key: "home", connections: 1 },
      { key: "mac", connections: 1 },
    ]);
  });

  it("counts an address once however many ports and apps use it", () => {
    const insights = derive(halfMinute());
    expect(byId(insights, HARBOR)).toMatchObject({
      addresses: 2,
      connections: 3,
      countries: 2,
      fresh: 2,
    });
    expect(byId(insights, QUILL)).toMatchObject({
      addresses: 3,
      connections: 3,
      countries: 1,
      fresh: 3,
    });
  });

  it("uses nothing that was observed after the playhead", () => {
    const insights = derive(halfMinute(), { at: 11_000 });
    expect(insights.live).toBe(false);
    expect(insights.counts).toEqual({
      connections: 3,
      addresses: 2,
      countries: 1,
      fresh: 2,
    });
    expect(insights.countries.map((country) => country.code)).toEqual(["DE"]);
    expect(insights.kinds).toEqual([
      { key: "web", connections: 2 },
      { key: "nearby", connections: 1 },
    ]);
    // 5,000 + 20,000 and 1,000 + 5,000: the third bucket ends too late.
    expect(insights.data).toMatchObject({ down: 25_000, up: 6000 });
  });

  it("counts only what lies in the range", () => {
    const range = { start: 10_000, end: 22_000 };
    const insights = derive(halfMinute(), { at: 21_000, range });
    // 2 ended before it and 8 began after it. 1 and 6 were open already.
    expect(insights.counts.connections).toBe(5);
    expect(insights.started).toEqual({ fresh: 3, already: 2 });
    expect(insights.period).toEqual({ start: 10_000, end: 21_000 });
    // Only the bucket from 15,000 to 20,000 lies inside.
    expect(insights.data).toMatchObject({
      down: 50_000,
      up: 5000,
      since: 15_000,
      until: 20_000,
    });
    // 1, 6 and 3 were seen for 11, 11 and 9 s of it, 4 for 7 s, 5 for 1 s.
    expect(insights.stays[0]).toEqual({ underMs: 10_000, open: 3, gone: 0 });
    expect(insights.stays[1]).toEqual({ underMs: 60_000, open: 2, gone: 0 });
  });

  it("ends with the range even if the playhead is past it", () => {
    const range = { start: 0, end: 11_000 };
    const insights = derive(halfMinute(), { at: 30_000, range });
    expect(insights.counts.connections).toBe(3);
    expect(insights.period.end).toBe(11_000);
  });

  it("takes the engine's sums at the end of a Hands Off minute", () => {
    const store = halfMinute();
    const app = {
      endpoints: 1,
      newEndpoints: 0,
      preexistingEndpoints: 1,
      newConnections: 0,
      countries: 1,
    };
    store.handsOff = {
      state: "complete",
      recap: {
        startedAt: 3000,
        endedAt: 23_000,
        observedMs: 15_000,
        gaps: [],
        apps: [
          { ...app, appId: HARBOR, name: "Harbor", bytesIn: 70, bytesOut: 2 },
          { ...app, appId: QUILL, name: "Quill", bytesIn: 20, bytesOut: 8 },
        ],
        endpoints: 2,
        newEndpoints: 0,
        preexistingEndpoints: 2,
        bytesIn: 90,
        bytesOut: 10,
        countries: 1,
        truncated: false,
        highlight: "",
      },
    };
    const range = { start: 3000, end: 23_000 };
    const done = derive(store, { at: 23_000, range });
    expect(done.data).toMatchObject({ down: 90, up: 10, watchedMs: 15_000 });
    expect(byId(done, QUILL)).toMatchObject({ down: 20, up: 8 });
    expect(derive(store, { at: 23_000, range, appId: QUILL }).dataShare).toBe(
      0.28,
    );
    // On the way there only whole steps can be added up.
    expect(derive(store, { at: 22_000, range }).data!.down).toBe(70_000);
  });

  it("tells how long connections were observed, and which still are", () => {
    // 1: 30 s, 2: 4 s, 3: 18 s, 4: 11 s, 5: 10 s, 6: 27 s, 8: once.
    expect(derive(halfMinute()).stays).toEqual([
      { underMs: 10_000, open: 0, gone: 2 },
      { underMs: 60_000, open: 4, gone: 1 },
      { underMs: 600_000, open: 0, gone: 0 },
      { underMs: null, open: 0, gone: 0 },
    ]);
  });

  it("splits by transport and by known location of internet addresses", () => {
    const insights = derive(halfMinute());
    expect(insights.transports).toEqual([
      { key: "tcp", connections: 5 },
      { key: "quic", connections: 1 },
      { key: "udp", connections: 1 },
    ]);
    expect(insights.located).toEqual({ known: 3, unknown: 1 });
  });

  it("counts a place without a country as located", () => {
    const store = fakeStore({ now: 1000 });
    store.places.set("sea", place("sea", null));
    store.put(record({ placeId: "sea" }));
    const insights = derive(store);
    expect(insights.located).toEqual({ known: 1, unknown: 0 });
    expect(insights.countries).toEqual([]);
  });
});

describe("rankings", () => {
  it("ranks apps by each measure and leaves out those without any", () => {
    const { apps } = derive(halfMinute());
    const ids = (metric: Parameters<typeof rankApps>[1]) =>
      rankApps(apps, metric).map((app) => app.appId);
    // Harbor 65,000 + 6,000, Quill 10,000 + 30,000.
    expect(ids("data")).toEqual([HARBOR, QUILL]);
    expect(ids("addresses")).toEqual([QUILL, HARBOR, CLOCK]);
    expect(ids("countries")).toEqual([HARBOR, QUILL, CLOCK]);
    expect(ids("fresh")).toEqual([QUILL, HARBOR, CLOCK]);
  });

  it("ranks countries and names the apps in each", () => {
    const { countries } = derive(halfMinute());
    expect(rankCountries(countries, "connections")).toEqual([
      {
        code: "DE",
        addresses: 2,
        connections: 3,
        bytes: 6000,
        apps: [
          { appId: HARBOR, addresses: 1, connections: 2 },
          { appId: CLOCK, addresses: 1, connections: 1 },
        ],
      },
      {
        code: "JP",
        addresses: 1,
        connections: 2,
        bytes: 0,
        apps: [
          { appId: HARBOR, addresses: 1, connections: 1 },
          { appId: QUILL, addresses: 1, connections: 1 },
        ],
      },
    ]);
    expect(rankCountries(countries, "data").map((c) => c.code)).toEqual(["DE"]);
  });
});

describe("one app", () => {
  it("is about that app and tells its share of everything", () => {
    const insights = derive(halfMinute(), { appId: QUILL });
    expect(insights.counts).toEqual({
      connections: 3,
      addresses: 3,
      countries: 1,
      fresh: 3,
    });
    expect(insights.everyone).toMatchObject({ connections: 7, addresses: 5 });
    expect(insights.data).toMatchObject({ down: 10_000, up: 30_000 });
    // 40,000 of 75,000 + 36,000
    expect(insights.dataShare).toBeCloseTo(40_000 / 111_000);
    expect(insights.kinds.map((slice) => slice.key)).toEqual([
      "mail",
      "nearby",
      "web",
    ]);
    // The others stay for comparison.
    expect(insights.apps).toHaveLength(3);
    // Data by country is only known for all apps together.
    expect(insights.countries[0]!.bytes).toBeNull();
  });

  it("does not take a missing app for a silent one if the list was cut", () => {
    const store = halfMinute();
    store.activity = [
      bucket(0, [[HARBOR, 10, 0]]),
      bucket(5000, [[HARBOR, 10, 0]], { bytesIn: 500 }),
      bucket(10_000, [[QUILL, 25, 0]], { bytesIn: 500 }),
    ];
    const { speed } = derive(store, { appId: QUILL, at: 15_000 });
    expect(speed!.points.map((point) => point.down)).toEqual([0, null, 5]);
  });

  it("is empty before the app was seen", () => {
    const insights = derive(halfMinute(), { appId: CLOCK, at: 20_000 });
    expect(insights.empty).toBe(true);
    expect(insights.data).toBeNull();
  });
});

describe("speed", () => {
  it("divides by the observed time and keeps holes", () => {
    const { speed } = derive(halfMinute());
    expect(speed!.points).toEqual([
      { start: 0, down: 1250, up: 250 },
      { start: 5000, down: 4000, up: 1000 },
      { start: 10_000, down: null, up: null },
      { start: 15_000, down: 10_000, up: 1000 },
      { start: 20_000, down: 0, up: 5000 },
      { start: 25_000, down: 0, up: 0 },
    ]);
    expect(speed!.peak).toEqual({
      down: { value: 10_000, start: 15_000 },
      up: { value: 5000, start: 20_000 },
    });
  });

  it("averages the current speed over at least one observed step", () => {
    // 2 s without data and 5 s with 25,000 bytes up.
    const { speed } = derive(halfMinute());
    expect(speed!.now!.down).toBe(0);
    expect(speed!.now!.up).toBeCloseTo(25_000 / 7);
  });

  it("knows no current speed in and right after a gap", () => {
    const store = halfMinute();
    store.gaps = [{ start: 9000, end: 16_000, reason: "sleep" }];
    const inside = derive(store, { at: 14_000 });
    expect(inside.gap).toEqual(store.gaps[0]);
    expect(inside.speed!.now).toBeNull();
    // What was known before it stays.
    expect(inside.data).toMatchObject({ down: 25_000 });
    expect(derive(store, { at: 16_000 }).speed!.now).toBeNull();
  });

  it("includes the bucket that is still filling only when live", () => {
    const store = halfMinute();
    store.now = 27_000;
    store.activity = [
      bucket(20_000, [[HARBOR, 1000, 0]]),
      bucket(25_000, [[HARBOR, 700, 0]], { observedMs: 2000 }),
    ];
    expect(derive(store).data!.down).toBe(1700);
    expect(derive(store).speed!.points).toHaveLength(1);
    expect(derive(store, { at: 26_999 }).data!.down).toBe(1000);
  });

  it("says why there is nothing to show", () => {
    const store = halfMinute();
    expect(derive(store, { at: 4000 }).noData).toBe("soon");
    expect(derive(store, { appId: CLOCK }).noData).toBe("uncounted");
    store.activity = store.activity.slice(3);
    store.revision += 1;
    const early = derive(store, { at: 12_000 });
    expect(early.noData).toBe("forgotten");
    expect(early.speed).toBeNull();
  });
});

describe("fun facts", () => {
  const MINUTE = 60_000;
  const kinds = (insights: Insights) => insights.facts.map((fact) => fact.kind);
  const fact = (insights: Insights, kind: string) =>
    insights.facts.find((found) => found.kind === kind);

  /** Harbor and Quill for ten minutes. */
  function tenMinutes(...groups: Group[]): FakeStore {
    const store = fakeStore({ now: 10 * MINUTE });
    store.activity = [bucket(0, groups)];
    return store.put(
      record({ appId: HARBOR, placeId: "DE", preexisting: true }),
      record({ appId: HARBOR, placeId: "JP", firstSeen: MINUTE }),
      record({ appId: QUILL, placeId: "DE", firstSeen: 3 * MINUTE }),
    );
  }

  it("finds nothing worth telling in half a minute", () => {
    expect(kinds(derive(halfMinute()))).toEqual([
      "globetrotter",
      "chatterbox",
      "newestCountry",
    ]);
  });

  it("names the leader, or everyone who shares the lead", () => {
    const store = tenMinutes();
    expect(fact(derive(store), "globetrotter")).toEqual({
      kind: "globetrotter",
      appIds: [HARBOR],
      countries: 2,
    });
    store.put(
      record({ appId: QUILL, placeId: "US", firstSeen: MINUTE }),
      record({ appId: CLOCK, placeId: "US", firstSeen: MINUTE }),
    );
    expect(fact(derive(store), "globetrotter")).toMatchObject({
      appIds: [HARBOR, QUILL],
    });
    // Everyone is first, so nobody is.
    store.put(record({ appId: CLOCK, placeId: "JP", firstSeen: MINUTE }));
    expect(fact(derive(store), "globetrotter")).toBeUndefined();
  });

  it("does not let an unknown owner win", () => {
    const store = tenMinutes();
    store.apps.set(HARBOR, {
      id: HARBOR,
      name: "Unattributed",
      kind: "unattributed",
      alias: null,
    });
    expect(kinds(derive(store))).not.toContain("globetrotter");
    expect(fact(derive(store), "marathon")).toMatchObject({ appIds: [QUILL] });
  });

  it("claims most data only if no unlisted app could have more", () => {
    const groups: Group[] = [
      [HARBOR, 300_000, 0],
      [QUILL, 100_000, 0],
    ];
    const store = tenMinutes(...groups);
    expect(fact(derive(store), "heavyLifter")).toEqual({
      kind: "heavyLifter",
      appIds: [HARBOR],
      bytes: 300_000,
      share: 0.75,
    });
    store.activity = [bucket(0, groups, { bytesIn: 700_000 })];
    store.revision += 1;
    expect(fact(derive(store), "heavyLifter")).toBeUndefined();
  });

  it("finds the longest connection, for one app too", () => {
    const store = tenMinutes();
    expect(fact(derive(store), "marathon")).toEqual({
      kind: "marathon",
      appIds: [HARBOR],
      ms: 10 * MINUTE,
      open: true,
    });
    expect(fact(derive(store, { appId: QUILL }), "marathon")).toMatchObject({
      appIds: [QUILL],
      ms: 7 * MINUTE,
    });
  });

  it("finds the newest country unless it may have been there before", () => {
    const store = tenMinutes();
    expect(fact(derive(store), "newestCountry")).toEqual({
      kind: "newestCountry",
      countries: ["JP"],
      at: MINUTE,
    });
    // Open in the first sample after a gap: it began at some unknown time.
    store.put(
      record({ placeId: "US", firstSeen: 5 * MINUTE, preexisting: true }),
    );
    expect(fact(derive(store), "newestCountry")).toBeUndefined();
  });

  it("finds the busiest moment if it stands out and is alone", () => {
    const store = tenMinutes();
    const busy = (...bytes: number[]) => {
      store.activity = bytes.map((b, i) => bucket(i * 5000, [[HARBOR, b, 0]]));
      store.revision += 1;
      return fact(derive(store), "busiest");
    };
    expect(busy(0, 0, 500_000, 0, 1000, 0)).toEqual({
      kind: "busiest",
      at: 10_000,
      stepMs: 5000,
      perSecond: 100_000,
    });
    expect(busy(0, 500_000, 500_000, 0, 0, 0)).toBeUndefined();
    expect(busy(4e5, 5e5, 4e5, 4e5, 4e5, 4e5)).toBeUndefined();
  });

  it("names the quietest of the apps that can be counted fully", () => {
    const store = tenMinutes(
      [HARBOR, 100, 0],
      [QUILL, 50, 0],
      ["app:Tern", 7, 0],
      [CLOCK, 1, 0],
    );
    store.put(
      record({ appId: "app:Tern" }),
      record({ appId: CLOCK }),
      record({ appId: CLOCK, ...uncounted }),
    );
    expect(fact(derive(store), "quiet")).toEqual({
      kind: "quiet",
      appIds: ["app:Tern"],
      bytes: 7,
    });
  });
});

describe("kinds of traffic", () => {
  it.each([
    ["outgoing", 443, 50_000, "public", "web"],
    ["outgoing", 50_000, 443, "public", "other"],
    ["incoming", 50_000, 22, "private", "remote"],
    ["incoming", 443, 50_000, "public", "other"],
    ["unknown", 5353, 5353, "multicast", "nearby"],
    ["unknown", 50_000, 445, "private", "files"],
    ["outgoing", 7000, 50_000, "private", "nearby"],
    // Nothing on the internet is nearby.
    ["outgoing", 7000, 50_000, "public", "other"],
    ["outgoing", null, null, "private", "other"],
  ] as const)(
    "%s, remote %s, local %s, %s: %s",
    (direction, remotePort, localPort, scope, kind) => {
      expect(kindOf({ direction, remotePort, localPort, scope })).toBe(kind);
    },
  );
});

describe("repeated use", () => {
  it("returns the same result for the same moment", () => {
    const store = halfMinute();
    const first = derive(store);
    expect(derive(store)).toBe(first);
    expect(derive(store, { at: 20_000 })).not.toBe(first);
  });

  it("keeps the series while the playhead moves within a step", () => {
    const store = halfMinute();
    const { speed } = derive(store, { at: 20_100 });
    expect(derive(store, { at: 24_900 }).speed!.points).toBe(speed!.points);
  });

  it("sees changed, added and removed records after a new revision", () => {
    const store = halfMinute();
    derive(store);
    store.records.delete(8);
    store.put(
      record({
        id: 5,
        appId: QUILL,
        endpointId: "203.0.113.3",
        placeId: "US",
        firstSeen: 20_000,
      }),
      record({ id: 9, appId: CLOCK, endpointId: "203.0.113.9", placeId: "US" }),
    );
    const insights = derive(store);
    expect(insights.counts).toMatchObject({ connections: 7, countries: 3 });
    expect(insights.located).toEqual({ known: 4, unknown: 0 });
  });

  it("follows a place that arrives late or changes its country", () => {
    const store = fakeStore({ now: 1000 });
    store.put(record({ placeId: "late" }));
    expect(derive(store).countries).toEqual([]);
    store.places.set("late", place("late", "FR"));
    store.revision += 1;
    expect(derive(store).countries[0]!.code).toBe("FR");
    store.places.set("late", place("late", "CH"));
    store.revision += 1;
    expect(derive(store).countries[0]!.code).toBe("CH");
  });
});
