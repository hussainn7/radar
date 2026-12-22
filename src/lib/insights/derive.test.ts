import { describe, expect, it } from "vitest";
import {
  deriveInsights,
  rankApps,
  rankGroups,
  type Insights,
  type InsightsQuery,
} from "./derive";
import { bucket, fakeStore, place, record, type FakeStore } from "./testing";

const HARBOR = "app:Harbor";
const QUILL = "app:Quill";
const CLOCK = "app:clock";
const uncounted = { counters: null };

/** Half a minute of three apps, small enough to count by hand. */
function halfMinute(): FakeStore {
  const store = fakeStore({ now: 30_000 });
  store.activity = [
    bucket(
      0,
      [[HARBOR, 5000, 1000]],
      { observedMs: 4000 },
      [["DE", 5000, 1000]],
      [["Marmot", 5000, 1000]],
    ),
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
      company: "Marmot",
      preexisting: true,
    }),
    record({
      id: 2,
      appId: HARBOR,
      endpointId: "203.0.113.1",
      placeId: "DE",
      company: "Marmot",
      remotePort: 80,
      firstSeen: 5000,
      ended: { lastSeen: 9000, missingAt: 10_000 },
    }),
    record({
      id: 3,
      appId: HARBOR,
      endpointId: "203.0.113.2",
      placeId: "JP",
      company: "Otter",
      transport: "quic",
      firstSeen: 12_000,
    }),
    record({
      id: 4,
      appId: QUILL,
      endpointId: "203.0.113.2",
      placeId: "JP",
      company: "Otter",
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
      company: "Marmot",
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
  it("leaves out connections inside this Mac", () => {
    const store = halfMinute();
    expect(derive(store).counts).toEqual({
      connections: 7,
      addresses: 5,
      companies: 2,
      countries: 2,
    });
    // They still are something that was observed.
    expect(derive(store, { at: 1000, appId: HARBOR }).empty).toBe(false);
  });

  it("counts an address once however many ports and apps use it", () => {
    const insights = derive(halfMinute());
    expect(byId(insights, HARBOR)).toMatchObject({
      addresses: 2,
      connections: 3,
      companies: 2,
      countries: 2,
    });
    expect(byId(insights, QUILL)).toMatchObject({
      addresses: 3,
      connections: 3,
      companies: 1,
      countries: 1,
    });
  });

  it("uses nothing that was observed after the playhead", () => {
    const insights = derive(halfMinute(), { at: 11_000 });
    expect(insights.live).toBe(false);
    expect(insights.counts).toEqual({
      connections: 3,
      addresses: 2,
      companies: 1,
      countries: 1,
    });
    expect(insights.countries.map(({ key }) => key)).toEqual(["DE"]);
    expect(insights.companies.map(({ key }) => key)).toEqual(["Marmot"]);
    expect(insights.firstContacts).toEqual([]);
    // 5,000 + 20,000 and 1,000 + 5,000: the third bucket ends too late.
    expect(insights.data).toMatchObject({ down: 25_000, up: 6000 });
  });

  it("counts only what lies in the range", () => {
    const range = { start: 10_000, end: 22_000 };
    const insights = derive(halfMinute(), { at: 21_000, range });
    // 2 ended before it and 8 began after it. 1 and 6 were open already.
    expect(insights.counts.connections).toBe(5);
    expect(insights.period).toEqual({ start: 10_000, end: 21_000 });
    // Only the bucket from 15,000 to 20,000 lies inside.
    expect(insights.data).toMatchObject({
      down: 50_000,
      up: 5000,
      since: 15_000,
      until: 20_000,
    });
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

  it("tells of how many internet addresses the place and company are known", () => {
    // 203.0.113.3 is in neither file, and 192.168.1.9 cannot be in one.
    const { internet } = derive(halfMinute());
    expect(internet).toEqual({ addresses: 4, located: 3, named: 3 });
  });

  it("counts a place without a country as located", () => {
    const store = fakeStore({ now: 1000 });
    store.places.set("sea", place("sea", null));
    store.put(record({ placeId: "sea" }));
    const insights = derive(store);
    expect(insights.internet.located).toBe(1);
    expect(insights.countries).toEqual([]);
  });
});

describe("rankings", () => {
  it("ranks apps by either measure, those without any last", () => {
    const { apps } = derive(halfMinute());
    const ids = (metric: Parameters<typeof rankApps>[1]) =>
      rankApps(apps, metric).map((app) => app.appId);
    // Harbor 65,000 + 6,000, Quill 10,000 + 30,000.
    expect(ids("data")).toEqual([HARBOR, QUILL, CLOCK]);
    expect(ids("addresses")).toEqual([QUILL, HARBOR, CLOCK]);
  });

  it("ranks countries and names the apps in each", () => {
    const { countries } = derive(halfMinute());
    expect(rankGroups(countries, "addresses")).toEqual([
      {
        key: "DE",
        addresses: 2,
        connections: 3,
        bytes: 6000,
        apps: [
          { appId: HARBOR, addresses: 1, connections: 2 },
          { appId: CLOCK, addresses: 1, connections: 1 },
        ],
      },
      {
        key: "JP",
        addresses: 1,
        connections: 2,
        bytes: 0,
        apps: [
          { appId: HARBOR, addresses: 1, connections: 1 },
          { appId: QUILL, addresses: 1, connections: 1 },
        ],
      },
    ]);
  });

  it("ranks companies and names the apps that contacted each", () => {
    const { companies } = derive(halfMinute());
    expect(rankGroups(companies, "data")).toEqual([
      {
        key: "Marmot",
        addresses: 2,
        connections: 3,
        bytes: 6000,
        apps: [
          { appId: HARBOR, addresses: 1, connections: 2 },
          { appId: CLOCK, addresses: 1, connections: 1 },
        ],
      },
      {
        key: "Otter",
        addresses: 1,
        connections: 2,
        bytes: 0,
        apps: [
          { appId: HARBOR, addresses: 1, connections: 1 },
          { appId: QUILL, addresses: 1, connections: 1 },
        ],
      },
    ]);
  });
});

describe("one app", () => {
  it("is about that app and tells its share of everything", () => {
    const insights = derive(halfMinute(), { appId: QUILL });
    expect(insights.counts).toEqual({
      connections: 3,
      addresses: 3,
      companies: 1,
      countries: 1,
    });
    expect(insights.data).toMatchObject({ down: 10_000, up: 30_000 });
    // 40,000 of 75,000 + 36,000
    expect(insights.dataShare).toBeCloseTo(40_000 / 111_000);
    // The others stay for comparison.
    expect(insights.apps).toHaveLength(3);
    // Data by country and company is only known for all apps together.
    expect(insights.countries[0]!.bytes).toBeNull();
    expect(insights.companies[0]!.bytes).toBeNull();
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

describe("first contacts", () => {
  const contacts = (...query: Parameters<typeof derive>) =>
    derive(...query).firstContacts;

  it("tells when a company appeared and which app went first", () => {
    // Marmot was open before Radar began to watch, so it is not new.
    expect(contacts(halfMinute())).toEqual([
      { company: "Otter", appId: HARBOR, at: 12_000 },
    ]);
    expect(contacts(halfMinute(), { at: 11_999 })).toEqual([]);
  });

  it("asks the same about a single app", () => {
    expect(contacts(halfMinute(), { appId: QUILL })).toEqual([
      { company: "Otter", appId: QUILL, at: 14_000 },
    ]);
    // Marmot is new to this app, though not to the Mac.
    expect(contacts(halfMinute(), { appId: CLOCK })).toEqual([
      { company: "Marmot", appId: CLOCK, at: 25_000 },
    ]);
  });

  it("does not call a company new that was seen before the interval", () => {
    const later = { start: 13_000, end: 30_000 };
    expect(contacts(halfMinute(), { range: later })).toEqual([]);
    const around = { start: 11_000, end: 30_000 };
    expect(contacts(halfMinute(), { range: around })).toHaveLength(1);
  });

  it("puts the newest first", () => {
    const store = halfMinute().put(
      record({ id: 20, company: "Wren", firstSeen: 28_000 }),
      record({ id: 21, company: "Ibex", firstSeen: 13_000 }),
    );
    expect(contacts(store).map(({ company }) => company)).toEqual([
      "Wren",
      "Ibex",
      "Otter",
    ]);
  });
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
    expect(insights.internet).toMatchObject({ addresses: 4, located: 4 });
  });

  it("follows a place that arrives late or changes its country", () => {
    const store = fakeStore({ now: 1000 });
    store.put(record({ placeId: "late" }));
    expect(derive(store).countries).toEqual([]);
    store.places.set("late", place("late", "FR"));
    store.revision += 1;
    expect(derive(store).countries[0]!.key).toBe("FR");
    store.places.set("late", place("late", "CH"));
    store.revision += 1;
    expect(derive(store).countries[0]!.key).toBe("CH");
  });
});
