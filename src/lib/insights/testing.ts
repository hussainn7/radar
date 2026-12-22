import type { Millis, NameBook, RecordStore } from "../contract";
import type { ActivityBucket } from "../ipc/generated/ActivityBucket";
import type { App } from "../ipc/generated/App";
import type { ConnectionRecord } from "../ipc/generated/ConnectionRecord";
import type { GroupActivity } from "../ipc/generated/GroupActivity";
import type { Place } from "../ipc/generated/Place";
import type { Status } from "../ipc/generated/Status";

/** A store whose contents a test sets directly. */
export class FakeStore implements RecordStore {
  revision = 1;
  now: Millis = 0;
  historyStart: Millis = 0;
  status: Status | null = STATUS;
  handsOff: RecordStore["handsOff"] = { state: "idle" };
  gaps: RecordStore["gaps"] = [];
  activity: readonly ActivityBucket[] = [];
  readonly records = new Map<number, ConnectionRecord>();
  readonly apps = new Map<string, App>();
  readonly places = new Map<string, Place>();

  apply(): boolean {
    throw new Error("a fake store takes no messages");
  }

  /** Adds or replaces records and publishes them. */
  put(...records: ConnectionRecord[]): this {
    for (const record of records) {
      this.records.set(record.id, record);
      if (!this.apps.has(record.appId)) {
        const name = record.appId.split(":").at(-1) ?? record.appId;
        this.apps.set(record.appId, {
          id: record.appId,
          name,
          kind: "app",
          alias: null,
        });
      }
    }
    this.revision += 1;
    return this;
  }
}

export const STATUS: Status = {
  mode: "live",
  phase: { phase: "collecting" },
  observedApps: 0,
  activeEndpoints: 0,
  attributedConnections: 0,
  activeConnections: 0,
  socketsWithoutRemote: 0,
  droppedSamples: 0,
  geo: {
    kind: "ready",
    name: "Test places",
    built: null,
    attribution: null,
    imported: false,
  },
  history: { kind: "memoryOnly" },
  capabilities: null,
};

export function fakeStore(change: Partial<FakeStore> = {}): FakeStore {
  const store = Object.assign(new FakeStore(), change);
  for (const code of ["DE", "IE", "JP", "US"]) {
    store.places.set(code, place(code, code));
  }
  return store;
}

export function place(id: string, countryCode: string | null): Place {
  const label = `Somewhere in ${countryCode ?? "the sea"}`;
  return { id, label, countryCode, lat: 0, lon: 0, precision: "region" };
}

let nextId = 1;

export function record(
  change: Partial<ConnectionRecord> = {},
): ConnectionRecord {
  const id = change.id ?? nextId++;
  const endpointId = change.endpointId ?? `198.51.100.${id % 250}`;
  return {
    id,
    appId: "app:Harbor",
    pid: 501,
    processName: "Harbor Helper",
    attribution: "verified",
    transport: "tcp",
    direction: "outgoing",
    state: "established",
    endpointId,
    remoteIp: endpointId,
    remotePort: 443,
    localPort: 50_000,
    interface: "en0",
    scope: "public",
    placeId: null,
    company: null,
    firstSeen: 0,
    preexisting: false,
    ended: null,
    counters: { bytesIn: 1, bytesOut: 1, reliable: true },
    source: "synthetic",
    ...change,
  };
}

export type Group = [key: string, bytesIn: number, bytesOut: number];

/** A bucket of five seconds. Its totals are the sums of `apps` unless given. */
export function bucket(
  start: Millis,
  apps: Group[],
  change: Partial<ActivityBucket> = {},
  countries: Group[] = [],
  companies: Group[] = [],
): ActivityBucket {
  return {
    start,
    durationMs: 5000,
    observedMs: 5000,
    bytesIn: apps.reduce((sum, [, down]) => sum + down, 0),
    bytesOut: apps.reduce((sum, [, , up]) => sum + up, 0),
    newConnections: 0,
    openConnections: apps.length,
    endpoints: apps.length,
    apps: apps.map(group),
    countries: countries.map(group),
    companies: companies.map(group),
    ...change,
  };
}

function group([key, bytesIn, bytesOut]: Group): GroupActivity {
  const none = { newConnections: 0, openConnections: 1, endpoints: 1 };
  return { key, bytesIn, bytesOut, ...none };
}

const regions = new Intl.DisplayNames("en", { type: "region" });

/** What the interface passes in, with aliases while `concealed`. */
export function fakeNames(
  apps: ReadonlyMap<string, App>,
  concealed = false,
): NameBook {
  const aliases = (noun: string) => {
    const known: string[] = [];
    return (id: string) => {
      if (!known.includes(id)) known.push(id);
      return `${noun} ${known.indexOf(id) + 1}`;
    };
  };
  if (concealed) {
    return {
      concealed,
      app: aliases("App"),
      endpoint: aliases("Address"),
      company: aliases("Company"),
      place: () => "Region hidden",
      country: aliases("Country"),
      flag: () => null,
    };
  }
  return {
    concealed,
    app: (id) => apps.get(id)?.name ?? "Unknown app",
    endpoint: (id) => id,
    company: (name) => name,
    place: ({ label }) => label,
    country: (code) => regions.of(code) ?? code,
    flag: (code) =>
      String.fromCodePoint(
        ...[...code].map((letter) => 0x1f1a5 + letter.charCodeAt(0)),
      ),
  };
}
