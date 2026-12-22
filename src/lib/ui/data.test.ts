import { describe, expect, it } from "vitest";
import type { AppRow } from "../contract";
import { createRecordStore } from "../state";
import { settleOrder } from "./order";
import { rankAt, returningEndpoints, totalsAt, trackRecap } from "./recap";
import {
  APPS,
  HARBOR,
  PLACES,
  QUILL,
  T0,
  app,
  bucket,
  connection,
  recapApp,
  recapOf,
  status,
} from "./testing";
import {
  binLoad,
  binStarts,
  countUpTo,
  historyExtent,
  stepFor,
  ticks,
} from "./timeline";

const counted = (name: string, endpoints: number): AppRow => ({
  app: app(name, name),
  endpoints,
  connections: endpoints,
  incoming: 0,
  outgoing: endpoints,
  unmapped: 0,
});
const size = (row: AppRow) => row.endpoints;
const order = (rows: AppRow[]) => rows.map((row) => row.app.id).join("");

describe("the order of apps", () => {
  const rows = [counted("a", 5), counted("b", 6), counted("c", 9)];

  it("changes only for a clear lead, unless it is made exact", () => {
    expect(order(settleOrder(["a", "b", "c"], rows, "calm", size))).toBe("cab");
    expect(order(settleOrder(["a", "b", "c"], rows, "exact", size))).toBe(
      "cba",
    );
    expect(order(settleOrder(["a", "b", "c"], rows, "held", size))).toBe("abc");
  });

  it("asks for a lead that fits the size", () => {
    const [a, b] = [counted("a", 1), counted("b", 1)];
    const by = (first: number, second: number) =>
      order(
        settleOrder(["a", "b"], [a!, b!], "calm", (row) =>
          row === a ? first : second,
        ),
      );
    expect(by(5_000_000, 5_400_000)).toBe("ab");
    expect(by(5_000_000, 5_600_000)).toBe("ba");
  });

  it("keeps ties and places newcomers", () => {
    const tied = [counted("a", 5), counted("b", 5), counted("d", 7)];
    expect(order(settleOrder(["b", "a"], tied, "calm", size))).toBe("dba");
    expect(order(settleOrder(["b", "a"], tied, "held", size))).toBe("bad");
    expect(order(settleOrder(["gone", "a"], tied, "exact", size))).toBe("dab");
  });
});

describe("the timeline", () => {
  it("shows the whole history, and at least a minute", () => {
    expect(historyExtent(T0, T0 + 20_000)).toEqual({
      start: T0 - 40_000,
      end: T0 + 20_000,
    });
    const end = T0 + 11 * 60_000;
    expect(historyExtent(T0, end)).toEqual({ start: T0, end });
    expect(stepFor(120_000, 100)).toBe(2000);
  });

  it("bins on absolute steps, so bars keep their height as time passes", () => {
    const starts = [T0 + 1000, T0 + 1500, T0 + 9000];
    const counts = (from: number) =>
      binStarts(starts, { start: from, end: from + 20_000 }, 2000)
        .filter((bin) => bin.count > 0)
        .map((bin) => [bin.start - T0, bin.count]);
    expect(counts(T0)).toEqual([
      [0, 2],
      [8000, 1],
    ]);
    expect(counts(T0 + 300)).toEqual(counts(T0));
  });

  it("adds up data, and says nothing about time without a bucket", () => {
    const apps = [
      {
        key: HARBOR,
        bytesIn: 30,
        bytesOut: 2,
        newConnections: 0,
        openConnections: 1,
        endpoints: 1,
      },
    ];
    const buckets = [
      bucket({ start: T0 - 5000, bytesIn: 999 }),
      bucket({ start: T0, bytesIn: 40, bytesOut: 5, apps }),
      bucket({ start: T0 + 5000, bytesIn: 10 }),
      bucket({ start: T0 + 20_000, bytesOut: 7 }),
    ];
    const extent = { start: T0, end: T0 + 30_000 };
    expect(binLoad(buckets, extent, 10_000, HARBOR)).toEqual([
      { start: T0, bytesIn: 50, bytesOut: 5, appBytes: 32 },
      { start: T0 + 20_000, bytesIn: 0, bytesOut: 7, appBytes: 0 },
    ]);
  });

  it("counts and marks inclusively", () => {
    expect(countUpTo([1, 2, 2, 5], 2)).toBe(3);
    expect(countUpTo([], 2)).toBe(0);
    expect(ticks({ start: T0, end: T0 + 60_000 }, 4)).toEqual([
      T0,
      T0 + 15_000,
      T0 + 30_000,
      T0 + 45_000,
      T0 + 60_000,
    ]);
  });
});

describe("the recap", () => {
  const store = createRecordStore();
  const at = T0 + 100_000;
  store.apply({
    type: "snapshot",
    version: 1,
    seq: 1,
    now: at + 60_000,
    historyStart: T0,
    status: status(),
    apps: APPS,
    places: PLACES,
    gaps: [],
    activity: [],
    handsOff: { state: "idle" },
    connections: [
      connection({ endpointId: "a", company: "Marmot" }),
      // Two connections to one endpoint are one endpoint, from the first on.
      connection({ endpointId: "b", firstSeen: at + 20_000, placeId: "jp" }),
      connection({
        endpointId: "b",
        firstSeen: at + 10_000,
        company: "Otter",
      }),
      connection({ appId: QUILL, endpointId: "b", firstSeen: at + 30_000 }),
      connection({ endpointId: "local", scope: "loopback" }),
      connection({
        endpointId: "before",
        ended: { lastSeen: at - 2000, missingAt: at - 1000 },
      }),
      connection({ endpointId: "after", firstSeen: at + 60_500 }),
    ],
  });
  const recap = recapOf({
    startedAt: at,
    endpoints: 2,
    countries: 2,
    apps: [
      recapApp(HARBOR, { endpoints: 2, preexistingEndpoints: 1 }),
      recapApp(QUILL),
    ],
  });
  const track = trackRecap(store, recap);

  it("counts as the engine does, so it ends on the engine's numbers", () => {
    expect(track.all).toEqual([at, at + 10_000]);
    expect(track.apps.get(HARBOR)).toEqual([at, at + 10_000]);
    expect(track.apps.get(QUILL)).toEqual([at + 30_000]);
    expect(track.countries).toEqual([at, at + 20_000]);
    expect(track.companies).toEqual([at, at + 10_000]);
    expect(track.companiesOf.get(HARBOR)).toEqual(["Marmot", "Otter"]);
    expect(track.companiesOf.has(QUILL)).toBe(false);
  });

  it("builds up with the playhead", () => {
    const counts = (ms: number) =>
      rankAt(recap, track, at + ms).map((row) => row.endpoints);
    expect(counts(0)).toEqual([1]);
    expect(counts(10_000)).toEqual([2]);
    expect(counts(30_000)).toEqual([2, 1]);
    const start = { endpoints: 1, countries: 1, companies: 1 };
    expect(totalsAt(recap, track, at)).toEqual(start);
    const end = { endpoints: 2, countries: 2, companies: 2 };
    expect(totalsAt(recap, track, at + 60_000)).toEqual(end);
    expect(returningEndpoints(recap.apps[0]!)).toBe(0);
  });
});
