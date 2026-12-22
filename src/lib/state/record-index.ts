import type { App } from "../ipc/generated/App";
import type { ConnectionRecord } from "../ipc/generated/ConnectionRecord";
import type { Place } from "../ipc/generated/Place";

/** A record with everything about it that does not depend on the playhead. */
export interface Entry {
  record: ConnectionRecord;
  /** Sort key: app name, app, address. Equal for one endpoint of one app. */
  readonly order: string;
  /** Lowercase text the query is matched against. */
  readonly search: string;
  readonly endpointRowId: string;
  /** `null` when the endpoint has no place, so there is nothing to draw. */
  readonly routeId: string | null;
  removed: boolean;
}

/**
 * Keeps records in display order, so a view is one linear pass. Sorting happens
 * once per change of the data and not once per frame while scrubbing.
 */
export class RecordIndex {
  readonly #entries = new Map<number, Entry>();
  #sorted: Entry[] = [];
  #added: Entry[] = [];
  #removed = false;

  set(
    record: ConnectionRecord,
    app: App | undefined,
    place: Place | undefined,
  ): void {
    const known = this.#entries.get(record.id);
    if (known && sameIdentity(known.record, record)) {
      known.record = record;
      return;
    }
    this.delete(record.id);
    const entry = createEntry(record, app, place);
    this.#entries.set(record.id, entry);
    this.#added.push(entry);
  }

  delete(id: number): void {
    const entry = this.#entries.get(id);
    if (!entry) return;
    entry.removed = true;
    this.#entries.delete(id);
    this.#removed = true;
  }

  clear(): void {
    this.#entries.clear();
    this.#sorted = [];
    this.#added = [];
    this.#removed = false;
  }

  /** All entries. Connections of one endpoint of one app are neighbours. */
  sorted(): readonly Entry[] {
    if (this.#removed) {
      this.#sorted = this.#sorted.filter((entry) => !entry.removed);
      this.#added = this.#added.filter((entry) => !entry.removed);
      this.#removed = false;
    }
    if (this.#added.length > 0) {
      this.#sorted.push(...this.#added.splice(0));
      this.#sorted.sort(compareEntries);
    }
    return this.#sorted;
  }
}

function compareEntries(a: Entry, b: Entry): number {
  if (a.order < b.order) return -1;
  if (a.order > b.order) return 1;
  return a.record.id - b.record.id;
}

/** Whether every field an `Entry` is computed from is unchanged. */
function sameIdentity(a: ConnectionRecord, b: ConnectionRecord): boolean {
  return (
    a.appId === b.appId &&
    a.endpointId === b.endpointId &&
    a.placeId === b.placeId &&
    a.company === b.company &&
    a.direction === b.direction &&
    a.processName === b.processName &&
    a.remotePort === b.remotePort &&
    a.localPort === b.localPort
  );
}

function createEntry(
  record: ConnectionRecord,
  app: App | undefined,
  place: Place | undefined,
): Entry {
  const name = app?.name ?? record.appId;
  return {
    record,
    order: `${name.toLowerCase()}\n${record.appId}\n${addressOrder(record.endpointId)}`,
    search: searchText(record, name, app?.alias ?? "", place),
    endpointRowId: `${record.appId}|${record.endpointId}`,
    routeId: place ? `${record.appId}|${place.id}|${record.direction}` : null,
    removed: false,
  };
}

/** Makes plain string comparison put 9.x before 10.x, and IPv4 before IPv6. */
function addressOrder(address: string): string {
  if (address.includes(":")) return `6${address}`;
  return `4${address
    .split(".")
    .map((part) => part.padStart(3, "0"))
    .join(".")}`;
}

function searchText(
  record: ConnectionRecord,
  appName: string,
  alias: string,
  place: Place | undefined,
): string {
  const address = record.remoteIp ?? record.endpointId;
  const host = address.includes(":") ? `[${address}]` : address;
  const parts = [appName, alias, record.processName ?? ""];
  parts.push(
    record.remotePort === null ? host : `${host}:${record.remotePort}`,
  );
  // The ephemeral local port of an outgoing connection would only add noise.
  if (record.direction === "incoming" && record.localPort !== null) {
    parts.push(`:${record.localPort}`);
  }
  if (place) parts.push(place.label);
  if (record.company) parts.push(record.company);
  return parts.join("\n").toLowerCase();
}
