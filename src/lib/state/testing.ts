import type { RecordStore, ViewFilter } from "../contract";
import type { ActivityBucket } from "../ipc/generated/ActivityBucket";
import type { ConnectionRecord } from "../ipc/generated/ConnectionRecord";
import type { Delta } from "../ipc/generated/Delta";
import type { EngineMessage } from "../ipc/generated/EngineMessage";
import type { Snapshot } from "../ipc/generated/Snapshot";
import type { Status } from "../ipc/generated/Status";
import fixture from "../../../fixtures/demo-messages.json";
import { createRecordStore } from "./store";

/** One snapshot, then one delta per second. Hands Off runs in it. */
export const demo = fixture as unknown as EngineMessage[];
export const demoSnapshot = demo[0] as { type: "snapshot" } & Snapshot;

export const ALL: ViewFilter = {
  appId: null,
  scopes: null,
  direction: null,
  query: "",
};

export function demoStore(messages = demo.length): RecordStore {
  const store = createRecordStore();
  for (const message of demo.slice(0, messages)) {
    if (!store.apply(message)) throw new Error("the fixture has a missing seq");
  }
  return store;
}

const status: Status = {
  mode: "demo",
  phase: { phase: "collecting" },
  observedApps: 0,
  activeEndpoints: 0,
  attributedConnections: 0,
  activeConnections: 0,
  socketsWithoutRemote: 0,
  droppedSamples: 0,
  geo: { kind: "missing" },
  capabilities: null,
  history: { kind: "memoryOnly" },
};

export function record(
  id: number,
  change: Partial<ConnectionRecord> = {},
): ConnectionRecord {
  return {
    id,
    appId: "app:harbor",
    pid: 501,
    processName: "Harbor Helper",
    attribution: "verified",
    transport: "tcp",
    direction: "outgoing",
    state: "established",
    endpointId: "192.0.2.1",
    remoteIp: change.endpointId ?? "192.0.2.1",
    remotePort: 443,
    localPort: 50_000,
    interface: "en0",
    scope: "public",
    placeId: "p1",
    company: null,
    firstSeen: 10_000,
    preexisting: false,
    ended: null,
    counters: null,
    source: "synthetic",
    ...change,
  };
}

/** `n` counts buckets of five seconds from the start of time. */
export function bucket(
  n: number,
  change: Partial<ActivityBucket> = {},
): ActivityBucket {
  return {
    start: n * 5_000,
    durationMs: 5_000,
    observedMs: 5_000,
    bytesIn: 0,
    bytesOut: 0,
    newConnections: 0,
    openConnections: 0,
    endpoints: 0,
    apps: [],
    countries: [],
    companies: [],
    ...change,
  };
}

export function snapshot(
  connections: ConnectionRecord[],
  change: Partial<Snapshot> = {},
): EngineMessage {
  return {
    type: "snapshot",
    version: 1,
    seq: 1,
    now: 20_000,
    historyStart: 0,
    status,
    apps: [
      { id: "app:harbor", name: "Harbor", alias: null, kind: "app" },
      { id: "app:quill", name: "Quill", alias: null, kind: "app" },
    ],
    places: [
      {
        id: "p1",
        label: "Leinster, Ireland",
        countryCode: "IE",
        lat: 53.3,
        lon: -6.8,
        precision: "region",
      },
      {
        id: "p2",
        label: "Tokyo, Japan",
        countryCode: "JP",
        lat: 35.7,
        lon: 139.7,
        precision: "region",
      },
    ],
    connections,
    gaps: [],
    activity: [],
    handsOff: { state: "idle" },
    ...change,
  };
}

export function delta(seq: number, change: Partial<Delta> = {}): EngineMessage {
  return {
    type: "delta",
    seq,
    now: 20_000,
    historyStart: 0,
    status,
    apps: [],
    places: [],
    connections: [],
    counters: [],
    evicted: [],
    gaps: [],
    activity: [],
    handsOff: null,
    ...change,
  };
}

export function storeOf(...messages: EngineMessage[]): RecordStore {
  const store = createRecordStore();
  for (const message of messages) store.apply(message);
  return store;
}
