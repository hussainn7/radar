import type { Millis } from "../../contract";
import type { ActivityBucket } from "../../ipc/generated/ActivityBucket";
import type { App } from "../../ipc/generated/App";
import type { ConnectionRecord } from "../../ipc/generated/ConnectionRecord";
import type { GroupActivity } from "../../ipc/generated/GroupActivity";
import { FakeStore, place, record } from "../testing";

interface Habit {
  app: App;
  /** Connections opened per second, and how long they stay on average. */
  opens: number;
  stays: number;
  /** Bytes per second while busy, and how often and long it is busy. */
  down: number;
  up: number;
  every: number;
  busy: number;
  countries: string[];
  ports: number[];
  addresses: number;
  /** Connections that are already open at the start. */
  already: number;
}

const app = (name: string, kind: App["kind"] = "app"): App => ({
  id: `${kind === "app" ? "app:/Applications/" : "exe:/usr/bin/"}${name}`,
  name,
  kind,
  alias: null,
});

const HABITS: Habit[] = [
  // Name, opens, stays, down, up, every, busy, countries, ports, addresses, already
  habit(
    "Harbor",
    0.32,
    40,
    2.4e6,
    9e4,
    70,
    22,
    "US DE IE NL GB FR JP SE CA",
    [443],
    64,
    6,
  ),
  habit(
    "Cadence",
    0.02,
    420,
    9e5,
    1.5e4,
    30,
    9,
    "SE NL US",
    [443, 443, 4070],
    9,
    3,
  ),
  habit(
    "Driftsync",
    0.04,
    180,
    1.3e6,
    4.2e6,
    240,
    60,
    "US IE",
    [443, 22000],
    12,
    4,
  ),
  habit(
    "Tern Mail",
    0.03,
    25,
    1.2e5,
    3e4,
    60,
    4,
    "DE US",
    [993, 993, 465],
    6,
    2,
  ),
  habit("Quill", 0.015, 90, 8e4, 4e4, 20, 5, "US FR", [443, 5223], 8, 1),
  habit(
    "Palaver",
    0.02,
    300,
    3.5e5,
    3.1e5,
    400,
    130,
    "US BR DE",
    [443, 3478, 19302],
    10,
    1,
  ),
  habit("Lantern", 0.008, 600, 4e3, 2e3, 90, 6, "", [5353, 631, 7000], 5, 2),
  habit(
    "fetchctl",
    0.012,
    8,
    4e6,
    2e4,
    500,
    25,
    "SG AU US",
    [443, 80, 22],
    7,
    0,
    "commandLine",
  ),
  habit("almanacd", 0.012, 5, 60, 60, 60, 1, "US DE", [123], 4, 0, "system"),
  habit("resolverd", 0.3, 3, 900, 400, 2, 1, "US", [53, 853], 2, 1, "system"),
  habit("pushd", 0.001, 3000, 90, 90, 45, 2, "IE", [5223], 2, 2, "system"),
];

function habit(
  name: string,
  opens: number,
  stays: number,
  down: number,
  up: number,
  every: number,
  busy: number,
  countries: string,
  ports: number[],
  addresses: number,
  already: number,
  kind: App["kind"] = "app",
): Habit {
  return {
    app: app(name, kind),
    opens,
    stays,
    down,
    up,
    every,
    busy,
    countries: countries.split(" ").filter(Boolean),
    ports,
    addresses,
    already,
  };
}

function randomness(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 13), 0x297a2d39);
    mixed ^= mixed >>> 16;
    return (mixed >>> 0) / 2 ** 32;
  };
}

const COMPANIES = ["Marmot Cloud", "Puffin CDN", "Otter Networks"];
/** Nobody but the command line tool goes there, and not from the start. */
const LATE = "Lynx Systems";

interface Live {
  record: ConnectionRecord;
  habit: Habit;
  country: string | null;
  until: number;
  weight: number;
}

export interface WorldOptions {
  minutes?: number;
  /** Seconds from the start that were not observed. */
  gap?: [from: number, to: number];
  counters?: boolean;
  located?: boolean;
}

export const START: Millis = Date.UTC(2026, 11, 22, 13, 32, 0);

/** An afternoon of a made-up Mac, observed once per second. */
export function makeWorld(options: WorldOptions = {}): FakeStore {
  const { minutes = 30, gap, counters = true, located = true } = options;
  const random = randomness(20261222);
  const store = new FakeStore();
  store.historyStart = START;
  const live: Live[] = [];
  const buckets: ActivityBucket[] = [];
  let id = 0;
  for (const { app } of HABITS) store.apps.set(app.id, app);

  const open = (habit: Habit, now: Millis, preexisting: boolean) => {
    id += 1;
    const slot = Math.floor(random() ** 1.8 * habit.addresses);
    const index = HABITS.indexOf(habit);
    const port = habit.ports[slot % habit.ports.length]!;
    const local = habit.countries.length === 0 || (slot === 4 && index < 3);
    const country = local
      ? null
      : habit.countries[slot % habit.countries.length]!;
    const known = located && country !== null && slot % 11 !== 7;
    if (known) store.places.set(country, place(country, country));
    const endpointId = local
      ? `192.168.1.${10 + slot}`
      : `203.0.113.${(index * 23 + slot) % 250}`;
    const company =
      habit.app.kind === "commandLine"
        ? LATE
        : COMPANIES[slot % COMPANIES.length]!;
    const udp = [123, 53, 3478, 19302, 5353].includes(port);
    const made = record({
      id,
      appId: habit.app.id,
      processName: habit.app.name,
      endpointId,
      remotePort: port,
      scope: local ? "private" : "public",
      placeId: known ? country : null,
      company: local || slot % 9 === 5 ? null : company,
      transport: udp ? "udp" : port === 443 && slot % 5 === 1 ? "quic" : "tcp",
      firstSeen: now,
      preexisting,
      counters:
        counters && port !== 123
          ? { bytesIn: 0, bytesOut: 0, reliable: true }
          : null,
    });
    store.records.set(id, made);
    live.push({
      record: made,
      habit,
      country: known ? country : null,
      until: now - 1000 * habit.stays * Math.log(1 - random() * 0.999),
      weight: 0.2 + random(),
    });
  };

  const end = (from: number, lastSeen: Millis, missingAt: Millis) => {
    const [gone] = live.splice(from, 1);
    store.records.set(gone!.record.id, {
      ...store.records.get(gone!.record.id)!,
      ended: { lastSeen, missingAt },
    });
  };

  for (let i = 0; i < 3; i += 1) {
    id += 1;
    store.records.set(
      id,
      record({
        id,
        appId: HABITS[4]!.app.id,
        endpointId: "127.0.0.1",
        scope: "loopback",
        remotePort: 5000 + i,
        firstSeen: START,
        preexisting: true,
      }),
    );
  }

  let fresh = true;
  for (let second = 0; second <= minutes * 60; second += 1) {
    const now = START + second * 1000;
    if (gap && second > gap[0] && second < gap[1]) continue;
    if (gap && second === gap[1]) {
      const before = START + gap[0] * 1000;
      store.gaps = [{ start: before, end: now, reason: "sleep" }];
      while (live.length > 0) end(0, before, now);
      fresh = true;
    }
    if (fresh) {
      for (const habit of HABITS) {
        for (let i = 0; i < habit.already; i += 1) open(habit, now, true);
      }
    }
    for (let i = live.length - 1; i >= 0; i -= 1) {
      if (live[i]!.until < now) end(i, now - 1000, now);
    }
    const before = id;
    for (const habit of HABITS) {
      if (random() < habit.opens) open(habit, now, false);
    }

    const step = Math.floor(now / 5000) * 5000;
    let bucket = buckets.at(-1);
    if (bucket?.start !== step) {
      bucket = {
        start: step,
        durationMs: 5000,
        observedMs: 0,
        bytesIn: 0,
        bytesOut: 0,
        newConnections: 0,
        openConnections: 0,
        endpoints: 0,
        apps: [],
        countries: [],
        companies: [],
      };
      buckets.push(bucket);
    }
    if (!fresh) bucket.observedMs += 1000;
    bucket.newConnections += id - before;
    bucket.openConnections = Math.max(bucket.openConnections, live.length);
    bucket.endpoints = new Set(live.map((l) => l.record.endpointId)).size;

    for (const habit of HABITS) {
      const mine = live.filter((l) => l.habit === habit);
      if (mine.length === 0) continue;
      const phase = (second + HABITS.indexOf(habit) * 37) % habit.every;
      const wave = Math.sin((Math.PI * phase) / habit.busy);
      const level =
        phase < habit.busy ? wave * (0.6 + 0.4 * random()) : 0.015 * random();
      const weights = mine.reduce((sum, l) => sum + l.weight, 0);
      for (const l of mine) {
        const part = fresh || !counters ? 0 : (level * l.weight) / weights;
        const down = Math.round(habit.down * part);
        const up = Math.round(habit.up * part);
        bucket.bytesIn += down;
        bucket.bytesOut += up;
        tally(bucket.apps, habit.app.id, down, up);
        if (l.country) tally(bucket.countries, l.country, down, up);
        const { company } = l.record;
        if (company) tally(bucket.companies, company, down, up);
      }
    }
    fresh = false;
    store.now = now;
  }
  store.activity = buckets;
  store.status = {
    ...store.status!,
    mode: "demo",
    geo: located ? store.status!.geo : { kind: "missing" },
  };
  return store;
}

function tally(
  groups: GroupActivity[],
  key: string,
  down: number,
  up: number,
): void {
  let group = groups.find((g) => g.key === key);
  if (!group) {
    group = {
      key,
      bytesIn: 0,
      bytesOut: 0,
      newConnections: 0,
      openConnections: 1,
      endpoints: 1,
    };
    groups.push(group);
  }
  group.bytesIn += down;
  group.bytesOut += up;
}
