import type { NameBook } from "../contract";
import type { App } from "../ipc/generated/App";
import type { ConnectionRecord } from "../ipc/generated/ConnectionRecord";
import type { Place } from "../ipc/generated/Place";

const regions = new Intl.DisplayNames("en", { type: "region" });
const REGIONAL_A = 0x1f1e6;

/** Numbers handed out in order of first use and kept for the session. */
export class AliasBook {
  readonly #numbers = new Map<string, number>();
  readonly #noun: string;

  constructor(noun: string) {
    this.#noun = noun;
  }

  number(id: string): number {
    let number = this.#numbers.get(id);
    if (number === undefined) {
      number = this.#numbers.size + 1;
      this.#numbers.set(id, number);
    }
    return number;
  }

  get(id: string): string {
    return `${this.#noun} ${this.number(id)}`;
  }
}

/** Kept for the session, so an alias means the same after every toggle. */
export interface Aliases {
  apps: AliasBook;
  endpoints: AliasBook;
  countries: AliasBook;
  companies: AliasBook;
}

export function createAliases(): Aliases {
  return {
    apps: new AliasBook("App"),
    endpoints: new AliasBook("Address"),
    countries: new AliasBook("Country"),
    companies: new AliasBook("Company"),
  };
}

/** How many companies are named where there is room for one line. */
const NAMED = 2;

/**
 * The only way for a component to turn an app, address or place into text.
 * With `concealed` set, nothing it returns identifies any of them.
 */
export class Names implements NameBook {
  readonly concealed: boolean;
  readonly #aliases: Aliases;
  readonly #known: ReadonlyMap<string, App>;

  constructor(
    concealed: boolean,
    aliases: Aliases,
    known: ReadonlyMap<string, App>,
  ) {
    this.concealed = concealed;
    this.#aliases = aliases;
    this.#known = known;
  }

  app(id: string): string {
    if (this.concealed) return this.#aliases.apps.get(id);
    const app = this.#known.get(id);
    return app && app.kind !== "unattributed" ? app.name : "Unknown app";
  }

  /** What macOS calls an app that is shown under a plainer name. */
  technical(id: string): string | null {
    return this.concealed ? null : (this.#known.get(id)?.alias ?? null);
  }

  /** One or two characters for the tile of an app without an icon. */
  mark(id: string): string {
    if (this.concealed) return String(this.#aliases.apps.number(id));
    const app = this.#known.get(id);
    if (!app || app.kind === "unattributed") return "?";
    return initial(app.name);
  }

  company(name: string): string {
    return this.concealed ? this.#aliases.companies.get(name) : name;
  }

  /** For the tile of a company without a logo. */
  companyMark(name: string): string {
    return this.concealed
      ? String(this.#aliases.companies.number(name))
      : initial(name);
  }

  endpoint(endpointId: string): string {
    if (this.concealed) return this.#aliases.endpoints.get(endpointId);
    return endpointId === "unknown" ? "Address not reported" : endpointId;
  }

  /** Address and port of one connection. */
  remote(record: ConnectionRecord): string {
    const host = this.endpoint(record.endpointId);
    if (record.remotePort === null) return host;
    if (this.concealed) return `${host}, port ${record.remotePort}`;
    return host.includes(":")
      ? `[${host}]:${record.remotePort}`
      : `${host}:${record.remotePort}`;
  }

  place(place: Place): string {
    if (!this.concealed) return place.label;
    return place.countryCode ? this.country(place.countryCode) : "Hidden place";
  }

  country(code: string): string {
    if (this.concealed) return this.#aliases.countries.get(code);
    return isCountryCode(code) ? (regions.of(code) ?? code) : code;
  }

  flag(code: string): string | null {
    if (this.concealed || !isCountryCode(code)) return null;
    return String.fromCodePoint(
      ...[...code].map((letter) => REGIONAL_A + letter.charCodeAt(0) - 65),
    );
  }

  process(record: ConnectionRecord): string {
    if (this.concealed) return "Hidden";
    if (record.pid === null) return "Not reported";
    return `${record.processName ?? "Unnamed"}, PID ${record.pid}`;
  }

  /** Text from the native side that may quote a path, address or name. */
  detail(text: string): string {
    return this.concealed ? "Hidden in privacy mode." : text;
  }

  /** The first of several companies, and how many more there are. */
  companies(names: readonly string[]): string {
    const first = names.slice(0, NAMED).map((name) => this.company(name));
    const more = names.length - first.length;
    return first.join(", ") + (more > 0 ? ` +${more}` : "");
  }

  /** An engine sentence that may name apps. */
  sentence(text: string): string {
    if (!this.concealed) return text;
    const named = [...this.#known.values()]
      .filter((app) => app.name !== "" && text.includes(app.name))
      .sort((a, b) => b.name.length - a.name.length);
    // Split on names first, so an alias is never searched for another name.
    let parts: Array<string | { alias: string }> = [text];
    for (const app of named) {
      parts = parts.flatMap((part) =>
        typeof part === "string"
          ? part
              .split(app.name)
              .flatMap((piece, index) =>
                index === 0
                  ? [piece]
                  : [{ alias: this.#aliases.apps.get(app.id) }, piece],
              )
          : [part],
      );
    }
    return parts
      .map((part) => (typeof part === "string" ? part : part.alias))
      .join("");
  }
}

function initial(name: string): string {
  return [...name][0]?.toUpperCase() ?? "?";
}

function isCountryCode(code: string): boolean {
  return /^[A-Z]{2}$/.test(code);
}
