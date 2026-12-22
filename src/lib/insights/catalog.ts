import type { RecordStore } from "../contract";
import type { ConnectionRecord } from "../ipc/generated/ConnectionRecord";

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

/** A country or company, and what a record is one of within it. */
export interface Cell {
  readonly group: number;
  /** One app in one group. */
  readonly visit: number;
  /** One endpoint in one group. */
  readonly spot: number;
  /** One endpoint of one app in one group. */
  readonly stop: number;
}

/** A record with everything about it that does not depend on the playhead. */
export interface Row {
  record: ConnectionRecord;
  readonly app: number;
  readonly endpoint: number;
  /** One endpoint of one app. */
  readonly contact: number;
  /** A place is known, even if it names no country. */
  readonly located: boolean;
  readonly country: Cell | null;
  readonly company: Cell | null;
}

/** Gives out the numbers of all countries, or of all companies. */
export class Groups {
  readonly #keys = new Numbers<string>();
  readonly #visits = new Numbers<number>();
  readonly #spots = new Numbers<number>();
  readonly #stops = new Numbers<number>();
  readonly #most: number;

  /** `most`: more than there can be. */
  constructor(most: number) {
    this.#most = most;
  }

  cell(key: string, app: number, endpoint: number, contact: number): Cell {
    const group = this.#keys.of(key);
    return {
      group,
      visit: this.#visits.of(app * this.#most + group),
      spot: this.#spots.of(endpoint * this.#most + group),
      stop: this.#stops.of(contact * this.#most + group),
    };
  }

  key(group: number): string {
    return this.#keys.values[group]!;
  }

  get sizes() {
    return {
      groups: this.#keys.size,
      visits: this.#visits.size,
      spots: this.#spots.size,
      stops: this.#stops.size,
    };
  }
}

const newCountries = () => new Groups(2 ** 10);
const newCompanies = () => new Groups(2 ** 17);

/**
 * Keeps a row per record from one revision of a store to the next. An update
 * looks at every record once and only builds rows for those that changed.
 */
export class Catalog {
  readonly #store: RecordStore;
  #rows = new Map<number, Row>();
  #list: Row[] = [];
  /** Country by place. */
  readonly #codes = new Map<string, string | null>();
  #apps = new Numbers<string>();
  #endpoints = new Numbers<string>();
  #contacts = new Numbers<number>();
  countries = newCountries();
  companies = newCompanies();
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
      endpoints: this.#endpoints.size,
      contacts: this.#contacts.size,
    };
  }

  appId(app: number): string {
    return this.#apps.values[app]!;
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
      const known = this.#codes.get(id);
      if (known === countryCode) continue;
      changed ||= known !== undefined || this.#waiting;
      this.#codes.set(id, countryCode);
    }
    return changed;
  }

  #clear(): void {
    this.#rows = new Map();
    this.#apps = new Numbers();
    this.#endpoints = new Numbers();
    this.#contacts = new Numbers();
    this.countries = newCountries();
    this.companies = newCompanies();
    this.#waiting = false;
  }

  #build(record: ConnectionRecord): Row {
    this.built += 1;
    const { appId, endpointId, placeId, company } = record;
    const app = this.#apps.of(appId);
    const endpoint = this.#endpoints.of(endpointId);
    const contact = this.#contacts.of(endpoint * APPS + app);
    const code = placeId === null ? undefined : this.#codes.get(placeId);
    if (placeId !== null && code === undefined) this.#waiting = true;
    return {
      record,
      app,
      endpoint,
      contact,
      located: code !== undefined,
      country: code ? this.countries.cell(code, app, endpoint, contact) : null,
      company: company
        ? this.companies.cell(company, app, endpoint, contact)
        : null,
    };
  }
}

/** Whether every field a `Row` is computed from is unchanged. */
function sameIdentity(a: ConnectionRecord, b: ConnectionRecord): boolean {
  return (
    a.appId === b.appId &&
    a.endpointId === b.endpointId &&
    a.placeId === b.placeId &&
    a.company === b.company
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
