import type {
  AppRow,
  DerivedView,
  DeriveView,
  EndpointRow,
  Millis,
  RouteView,
} from "../contract";
import type { ConnectionRecord } from "../ipc/generated/ConnectionRecord";
import type { Direction } from "../ipc/generated/Direction";
import { indexOf } from "./store";

/** Time an arc takes to appear after `firstSeen`. */
export const RISE_MS = 600;
export const DEFAULT_MAX_ROUTES = 300;

/** An endpoint with connections both ways links to the first of these. */
const DIRECTION_RANK: Record<Direction, number> = {
  outgoing: 0,
  incoming: 1,
  unknown: 2,
};

interface RouteGroup {
  view: RouteView;
  /** Connections and endpoints that are fading but no longer observed. */
  fading: number;
  fadingEndpoints: number;
  lastRow: string;
  lastFadingRow: string;
}

/**
 * Works out what was observed at `at`. A record counts from `firstSeen` through
 * `ended.lastSeen`, or through the store's `now` while it is open. Between
 * `lastSeen` and `missingAt` it may or may not have been open, so it is left
 * out of every row and count and only its arc fades.
 *
 * As in `Status`, loopback connections are left out of all counts and sockets
 * without an owner do not count as an app. Both get rows.
 */
export const deriveView: DeriveView = (store, at, filter, options = {}) => {
  const gap = store.gaps.find((g) => g.start < at && at < g.end) ?? null;
  const apps: AppRow[] = [];
  const endpoints: EndpointRow[] = [];
  const groups = new Map<string, RouteGroup>();
  const distinct = new Set<string>();
  const totals = {
    apps: 0,
    endpoints: 0,
    connections: 0,
    unmapped: 0,
    routesOmitted: 0,
  };
  const view: DerivedView = {
    at,
    apps,
    endpoints,
    routes: [],
    totals,
    gap,
  };
  if (gap) return view;

  const { appId, scopes, direction } = filter;
  const terms = filter.query.toLowerCase().split(/\s+/).filter(Boolean);
  const now = store.now;

  let appRow: AppRow | null = null;
  let countedRow = "";
  let row: Row | null = null;
  let rowRank = 0;

  for (const entry of indexOf(store).sorted()) {
    const { record, endpointRowId, routeId } = entry;
    if (record.firstSeen > at) continue;
    const observed = at <= (record.ended ? record.ended.lastSeen : now);
    if (!observed && !(record.ended && at < record.ended.missingAt)) continue;
    if (scopes && !scopes.has(record.scope)) continue;
    if (direction && record.direction !== direction) continue;
    if (!terms.every((term) => entry.search.includes(term))) continue;
    const app = store.apps.get(record.appId);
    if (!app) continue;
    const selected = appId === null || record.appId === appId;

    if (selected && routeId !== null) {
      addToRoute(groups, routeId, endpointRowId, record, at, observed);
    }
    if (!observed) continue;

    if (appRow?.app.id !== app.id) {
      appRow = {
        app,
        endpoints: 0,
        connections: 0,
        incoming: 0,
        outgoing: 0,
        unmapped: 0,
      };
      apps.push(appRow);
    }

    if (record.scope !== "loopback") {
      if (countedRow !== endpointRowId) {
        countedRow = endpointRowId;
        appRow.endpoints += 1;
        if (routeId === null) appRow.unmapped += 1;
        if (selected) {
          if (appRow.endpoints === 1 && app.kind !== "unattributed") {
            totals.apps += 1;
          }
          if (!distinct.has(record.endpointId)) {
            distinct.add(record.endpointId);
            totals.endpoints += 1;
            if (routeId === null) totals.unmapped += 1;
          }
        }
      }
      appRow.connections += 1;
      if (record.direction === "incoming") appRow.incoming += 1;
      if (record.direction === "outgoing") appRow.outgoing += 1;
      if (selected) totals.connections += 1;
    }
    if (!selected) continue;

    const lastSeen = record.ended ? record.ended.lastSeen : now;
    const rank = DIRECTION_RANK[record.direction];
    if (row === null || row.id !== endpointRowId) {
      row = {
        id: endpointRowId,
        appId: record.appId,
        endpointId: record.endpointId,
        scope: record.scope,
        place:
          record.placeId === null
            ? null
            : (store.places.get(record.placeId) ?? null),
        routeId,
        connections: [record],
        firstSeen: record.firstSeen,
        lastSeen,
      };
      rowRank = rank;
      endpoints.push(row);
      continue;
    }
    row.connections.push(record);
    row.firstSeen = Math.min(row.firstSeen, record.firstSeen);
    row.lastSeen = Math.max(row.lastSeen, lastSeen);
    if (rank < rowRank) {
      rowRank = rank;
      row.routeId = routeId;
    }
  }

  view.routes = finishRoutes(groups, store.places);
  const limit = Math.max(0, options.maxRoutes ?? DEFAULT_MAX_ROUTES);
  if (view.routes.length > limit) {
    totals.routesOmitted = view.routes.length - limit;
    view.routes.length = limit;
    // A row may only point at an arc that is drawn.
    const drawn = new Set(view.routes.map((route) => route.id));
    for (const endpoint of endpoints) {
      if (endpoint.routeId !== null && !drawn.has(endpoint.routeId)) {
        endpoint.routeId = null;
      }
    }
  }
  return view;
};

type Row = EndpointRow & { connections: ConnectionRecord[] };

function addToRoute(
  groups: Map<string, RouteGroup>,
  id: string,
  endpointRowId: string,
  record: ConnectionRecord,
  at: Millis,
  observed: boolean,
): void {
  let group = groups.get(id);
  if (!group) {
    group = {
      view: {
        id,
        appId: record.appId,
        placeId: record.placeId ?? "",
        lat: 0,
        lon: 0,
        direction: record.direction,
        connections: 0,
        endpoints: 0,
        presence: 0,
        firstSeen: record.firstSeen,
      },
      fading: 0,
      fadingEndpoints: 0,
      lastRow: "",
      lastFadingRow: "",
    };
    groups.set(id, group);
  }
  const { view } = group;
  view.presence = Math.max(view.presence, presenceAt(record, at));
  view.firstSeen = Math.min(view.firstSeen, record.firstSeen);
  if (observed) {
    view.connections += 1;
    if (group.lastRow !== endpointRowId) view.endpoints += 1;
    group.lastRow = endpointRowId;
  } else {
    group.fading += 1;
    if (group.lastFadingRow !== endpointRowId) group.fadingEndpoints += 1;
    group.lastFadingRow = endpointRowId;
  }
}

/** A function of the playhead only, so rewinding undoes it exactly. */
export function presenceAt(record: ConnectionRecord, at: Millis): number {
  if (at < record.firstSeen) return 0;
  let presence = 1;
  if (!record.preexisting) {
    const x = Math.min(1, (at - record.firstSeen) / RISE_MS);
    presence = x * x * (3 - 2 * x);
  }
  if (record.ended && at > record.ended.lastSeen) {
    const { lastSeen, missingAt } = record.ended;
    if (at >= missingAt) return 0;
    presence = Math.min(presence, (missingAt - at) / (missingAt - lastSeen));
  }
  return presence;
}

function finishRoutes(
  groups: Map<string, RouteGroup>,
  places: ReadonlyMap<string, { lat: number; lon: number }>,
): RouteView[] {
  const routes: RouteView[] = [];
  for (const { view, fading, fadingEndpoints } of groups.values()) {
    const place = places.get(view.placeId);
    if (!place) continue;
    view.lat = place.lat;
    view.lon = place.lon;
    // Keeps the weight of an arc while all of it fades.
    if (view.connections === 0) {
      view.connections = fading;
      view.endpoints = fadingEndpoints;
    }
    routes.push(view);
  }
  return routes.sort(
    (a, b) =>
      b.connections - a.connections ||
      a.firstSeen - b.firstSeen ||
      (a.id < b.id ? -1 : 1),
  );
}
