import type { RecordStore } from "../contract";
import type { ConnectionRecord } from "../ipc/generated/ConnectionRecord";
import { kindOf, zoneOf, type Kind, type Zone } from "./kinds";

/** Turns texts or pairs into small numbers, so that counting needs no hashing. */
class Numbers<T extends string | number> {
  readonly #ids = new Map<T, number>();
  readonly values: T[] = [];

  of(value: T): number {
    let id = this.#ids.get(value);
    if (id === undefined) {
      id = this.values.length;
      this.#ids.set(value, id);
      this.values.push(value);
    }
    return id;
  }

  get size(): number {
    return this.values.length;
  }
}

/** More than there can be. Small, because engines hash 32-bit numbers faster. */
const APPS = 2 ** 16;
const COUNTRIES = 2 ** 10;

/** A record with everything about it that does not depend on the playhead. */
export interface Row {
  record: ConnectionRecord;
  readonly kind: Kind;
  readonly zone: Zone;
  readonly app: number;
  readonly endpoint: number;
  /** One endpoint of one app. */
  readonly contact: number;
  /** A place is known, even if it names no country. */
  readonly located: boolean;
  /** `-1` without a country, as are the three numbers below. */
  readonly country: number;
  /** One app in one country. */
  readonly visit: number;
  /** One endpoint in one country. */
  readonly spot: number;
  /** One endpoint of one app in one country. */
  readonly stop: number;
}

/**
 * Keeps a row per record from one revision of a store to the next. An update
 * looks at every record once and only builds rows for those that changed.
 */
export class Catalog {
  readonly #store: RecordStore;
  #rows = new Map<number, Row>();
  #list: Row[] = [];
  #countries = new Map<string, string | null>();
  #apps = new Numbers<string>();
  #endpoints = new Numbers<string>();
  #codes = new Numbers<string>();
  #contacts = new Numbers<number>();
  #visits = new Numbers<number>();
  #spots = new Numbers<number>();
  #stops = new Numbers<number>();
  /** Some record names a place the store does not know yet. */
  #waiting = false;
  /** Rows built so far. Tells tests how much work an update was. */
  built = 0;

  constructor(store: RecordStore) {
    this.#store = store;
  }

  get rows(): readonly Row[] {
    return this.#list;
  }

  get sizes() {
    return {
      apps: this.#apps.size,
      countries: this.#codes.size,
      endpoints: this.#endpoints.size,
      contacts: this.#contacts.size,
      visits: this.#visits.size,
      spots: this.#spots.size,
      stops: this.#stops.size,
    };
  }

  appId(app: number): string {
    return this.#apps.values[app]!;
  }

  countryCode(country: number): string {
    return this.#codes.values[country]!;
  }

  update(): void {
    const { records } = this.#store;
    // Numbers of forgotten endpoints are not reused, so start over at times.
    const crowded = this.#contacts.size > 2 * records.size + 1000;
    if (this.#placesChanged() || crowded) this.#clear();

    const list: Row[] = [];
    for (const [id, record] of records) {
      let row = this.#rows.get(id);
      if (!row) {
        row = this.#build(record);
        this.#rows.set(id, row);
      } else if (row.record !== record) {
        if (sameIdentity(row.record, record)) {
          row.record = record;
        } else {
          row = this.#build(record);
          this.#rows.set(id, row);
        }
      }
      list.push(row);
    }
    this.#list = list;
    if (this.#rows.size > records.size) {
      for (const id of this.#rows.keys()) {
        if (!records.has(id)) this.#rows.delete(id);
      }
    }
  }

  /** Learns the places. Whether that changes a row that was built before. */
  #placesChanged(): boolean {
    let changed = false;
    for (const [id, { countryCode }] of this.#store.places) {
      const known = this.#countries.get(id);
      if (known === countryCode) continue;
      changed ||= known !== undefined || this.#waiting;
      this.#countries.set(id, countryCode);
    }
    return changed;
  }

  #clear(): void {
    this.#rows = new Map();
    this.#apps = new Numbers();
    this.#endpoints = new Numbers();
    this.#codes = new Numbers();
    this.#contacts = new Numbers();
    this.#visits = new Numbers();
    this.#spots = new Numbers();
    this.#stops = new Numbers();
    this.#waiting = false;
  }

  #build(record: ConnectionRecord): Row {
    this.built += 1;
    const app = this.#apps.of(record.appId);
    const endpoint = this.#endpoints.of(record.endpointId);
    const contact = this.#contacts.of(endpoint * APPS + app);
    const { placeId } = record;
    const code = placeId === null ? undefined : this.#countries.get(placeId);
    if (placeId !== null && code === undefined) this.#waiting = true;
    const country = code ? this.#codes.of(code) : -1;
    return {
      record,
      kind: kindOf(record),
      zone: zoneOf(record.scope),
      app,
      endpoint,
      contact,
      located: code !== undefined,
      country,
      visit: code ? this.#visits.of(app * COUNTRIES + country) : -1,
      spot: code ? this.#spots.of(endpoint * COUNTRIES + country) : -1,
      stop: code ? this.#stops.of(contact * COUNTRIES + country) : -1,
    };
  }
}

/** Whether every field a `Row` is computed from is unchanged. */
function sameIdentity(a: ConnectionRecord, b: ConnectionRecord): boolean {
  return (
    a.appId === b.appId &&
    a.endpointId === b.endpointId &&
    a.placeId === b.placeId &&
    a.scope === b.scope &&
    a.direction === b.direction &&
    a.remotePort === b.remotePort &&
    a.localPort === b.localPort
  );
}

/** Answers "is this number new?" and forgets everything at `reset`. */
export class Tally {
  #marks = new Uint32Array(256);
  #round = 0;

  reset(size: number): void {
    if (this.#marks.length < size) {
      this.#marks = new Uint32Array(size * 2);
      this.#round = 0;
    }
    this.#round += 1;
  }

  first(id: number): boolean {
    if (this.#marks[id] === this.#round) return false;
    this.#marks[id] = this.#round;
    return true;
  }
}
