import type {
  AppRow,
  DerivedView,
  DeriveView,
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
  /** Countries each app of the view is connected to. */
  reach: Reach;
  /** What the services of macOS are connected to, all of them together. */
  services: { endpoints: number; countries: number };
}

export type Reach = ReadonlyMap<string, ReadonlySet<string>>;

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
    reach: reachOf(everyApp.endpoints),
    services: servicesOf(everyApp),
  };
}

function servicesOf({ apps, endpoints }: DerivedView) {
  const services = new Set(
    apps.filter(({ app }) => isService(app)).map(({ app }) => app.id),
  );
  const distinct = new Set<string>();
  const countries = new Set<string>();
  for (const { appId, endpointId, scope, place } of endpoints) {
    if (scope === "loopback" || !services.has(appId)) continue;
    distinct.add(endpointId);
    if (place?.countryCode) countries.add(place.countryCode);
  }
  return { endpoints: distinct.size, countries: countries.size };
}

function reachOf(endpoints: DerivedView["endpoints"]): Reach {
  const reach = new Map<string, Set<string>>();
  for (const { appId, place } of endpoints) {
    if (!place?.countryCode) continue;
    let countries = reach.get(appId);
    if (!countries) reach.set(appId, (countries = new Set()));
    countries.add(place.countryCode);
  }
  return reach;
}

/** Countries of one app, or of all of them together. */
export function countriesOf(reach: Reach, appId: string | null): number {
  if (appId !== null) return reach.get(appId)?.size ?? 0;
  return new Set([...reach.values()].flatMap((codes) => [...codes])).size;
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
