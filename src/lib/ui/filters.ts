import type {
  AppRow,
  DerivedView,
  DeriveView,
  EndpointRow,
  Millis,
  RecordStore,
  ViewFilter,
} from "../contract";
import type { AddressScope } from "../ipc/generated/AddressScope";
import type { Direction } from "../ipc/generated/Direction";
import { isService } from "./services";

export type ScopeChoice = "all" | "public" | "private" | "local" | "unmapped";

const SCOPES: Record<
  Exclude<ScopeChoice, "all" | "unmapped">,
  ReadonlySet<AddressScope>
> = {
  public: new Set(["public"]),
  private: new Set(["private", "linkLocal", "multicast"]),
  local: new Set(["loopback"]),
};

export interface Choices {
  isolated: string | null;
  query: string;
  scope: ScopeChoice;
  direction: Direction | null;
}

export interface FilteredView {
  view: DerivedView;
  /** What search, scope and direction leave out, not what isolation dims. */
  hidden: { endpoints: number; connections: number };
  reach: Reach;
}

/** What one app, or several together, are connected to outside this Mac. */
export interface Contacts {
  endpoints: number;
  /** Those with the most addresses first. */
  companies: readonly string[];
  countries: number;
}

/** Also has the apps that isolation hides elsewhere. */
export interface Reach {
  everyone: Contacts;
  /** The services of macOS, all of them together. */
  services: Contacts;
  apps: ReadonlyMap<string, Contacts>;
}

export const NOBODY: Contacts = { endpoints: 0, companies: [], countries: 0 };

export function isFiltering(choices: Choices): boolean {
  return (
    choices.query.trim() !== "" ||
    choices.scope !== "all" ||
    choices.direction !== null
  );
}

export function filteredView(
  derive: DeriveView,
  store: RecordStore,
  at: Millis,
  choices: Choices,
): FilteredView {
  const { isolated: appId, scope, direction, query } = choices;
  const wanted: ViewFilter = {
    appId: null,
    scopes: scope === "all" || scope === "unmapped" ? null : SCOPES[scope],
    direction,
    query,
  };
  const everyApp = derive(store, at, wanted);
  // Derived again for one app: the limit on arcs then applies to it alone.
  const oneApp =
    appId === null || scope === "unmapped"
      ? everyApp
      : derive(store, at, { ...wanted, appId });
  const view = scope === "unmapped" ? onlyUnmapped(oneApp, appId) : oneApp;
  const hidden = { endpoints: 0, connections: 0 };
  if (isFiltering(choices)) {
    const everything = { appId, scopes: null, direction: null, query: "" };
    const { totals } = derive(store, at, everything);
    hidden.endpoints = totals.endpoints - view.totals.endpoints;
    hidden.connections = totals.connections - view.totals.connections;
  }
  return {
    view,
    hidden,
    reach: reachOf(everyApp),
  };
}

class Meeting {
  readonly #endpoints = new Set<string>();
  readonly #companies = new Map<string, number>();
  readonly #countries = new Set<string>();

  add({ endpointId, connections, place }: EndpointRow): void {
    this.#endpoints.add(endpointId);
    const company = connections[0]?.company;
    if (company) {
      this.#companies.set(company, (this.#companies.get(company) ?? 0) + 1);
    }
    if (place?.countryCode) this.#countries.add(place.countryCode);
  }

  sum(): Contacts {
    const companies = [...this.#companies].sort(
      ([a, more], [b, less]) => less - more || (a < b ? -1 : 1),
    );
    return {
      endpoints: this.#endpoints.size,
      companies: companies.map(([name]) => name),
      countries: this.#countries.size,
    };
  }
}

function reachOf({ apps, endpoints }: DerivedView): Reach {
  const services = new Set(
    apps.filter(({ app }) => isService(app)).map(({ app }) => app.id),
  );
  const everyone = new Meeting();
  const together = new Meeting();
  const each = new Map<string, Meeting>();
  for (const row of endpoints) {
    if (row.scope === "loopback") continue;
    everyone.add(row);
    if (services.has(row.appId)) together.add(row);
    let own = each.get(row.appId);
    if (!own) each.set(row.appId, (own = new Meeting()));
    own.add(row);
  }
  return {
    everyone: everyone.sum(),
    services: together.sum(),
    apps: new Map([...each].map(([id, meeting]) => [id, meeting.sum()])),
  };
}

/** Narrows a view of all apps to endpoints that have no place. */
function onlyUnmapped(view: DerivedView, appId: string | null): DerivedView {
  const apps = new Map(view.apps.map((row) => [row.app.id, row.app]));
  const rows = new Map<string, AppRow>();
  const distinct = new Set<string>();
  const endpoints: DerivedView["endpoints"] = [];
  let connections = 0;
  for (const endpoint of view.endpoints) {
    const app = apps.get(endpoint.appId);
    if (!app || endpoint.place || endpoint.scope === "loopback") continue;
    let row = rows.get(app.id);
    if (!row) {
      row = {
        app,
        endpoints: 0,
        connections: 0,
        incoming: 0,
        outgoing: 0,
        unmapped: 0,
      };
      rows.set(app.id, row);
    }
    row.endpoints += 1;
    row.unmapped += 1;
    row.connections += endpoint.connections.length;
    for (const { direction } of endpoint.connections) {
      if (direction === "incoming") row.incoming += 1;
      if (direction === "outgoing") row.outgoing += 1;
    }
    if (appId !== null && appId !== app.id) continue;
    endpoints.push(endpoint);
    distinct.add(endpoint.endpointId);
    connections += endpoint.connections.length;
  }
  return {
    ...view,
    apps: [...rows.values()],
    endpoints,
    routes: [],
    totals: {
      apps: appId === null ? rows.size : Number(rows.has(appId)),
      endpoints: distinct.size,
      connections,
      unmapped: distinct.size,
      routesOmitted: 0,
    },
  };
}
