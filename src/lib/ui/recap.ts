import type { Millis, RecordStore } from "../contract";
import type { Recap } from "../ipc/generated/Recap";
import type { RecapApp } from "../ipc/generated/RecapApp";
import { countUpTo } from "./timeline";

/** How long the minute takes when it is played as a recap. */
export const RECAP_MS = 5000;
/** Steps of the recap when motion is reduced. */
export const RECAP_STEPS = 5;

/** When each endpoint and country of the interval was first observed in it. */
export interface RecapTrack {
  all: number[];
  countries: number[];
  apps: ReadonlyMap<string, number[]>;
}

export interface RankedApp {
  app: RecapApp;
  /** Endpoints observed up to the playhead. */
  endpoints: number;
}

/** Follows the counting rules of the engine's recap. */
export function trackRecap(
  store: RecordStore,
  { startedAt, endedAt }: Pick<Recap, "startedAt" | "endedAt">,
): RecapTrack {
  const countries = new Map<string, number>();
  const all = new Map<string, number>();
  const apps = new Map<string, Map<string, number>>();
  for (const record of store.records.values()) {
    const last = record.ended ? record.ended.lastSeen : store.now;
    if (record.scope === "loopback") continue;
    if (record.firstSeen > endedAt || last < startedAt) continue;
    const at = Math.max(record.firstSeen, startedAt);
    let app = apps.get(record.appId);
    if (!app) apps.set(record.appId, (app = new Map()));
    keepEarliest(app, record.endpointId, at);
    keepEarliest(all, record.endpointId, at);
    const place = record.placeId && store.places.get(record.placeId);
    if (place && place.countryCode) {
      keepEarliest(countries, place.countryCode, at);
    }
  }
  return {
    all: sorted(all),
    countries: sorted(countries),
    apps: new Map([...apps].map(([id, times]) => [id, sorted(times)])),
  };
}

function keepEarliest(times: Map<string, number>, id: string, at: number) {
  const known = times.get(id);
  if (known === undefined || at < known) times.set(id, at);
}

function sorted(times: Map<string, number>): number[] {
  return [...times.values()].sort((a, b) => a - b);
}

/**
 * The ranking as it stood at `at`. At the end it is the engine's own, which
 * stays right even if part of the minute has left the history.
 */
export function rankAt(
  recap: Recap,
  track: RecapTrack,
  at: Millis,
): RankedApp[] {
  if (at >= recap.endedAt) {
    return recap.apps.map((app) => ({ app, endpoints: app.endpoints }));
  }
  return recap.apps
    .map((app) => ({
      app,
      endpoints: Math.min(
        app.endpoints,
        countUpTo(track.apps.get(app.appId) ?? [], at),
      ),
    }))
    .filter((row) => row.endpoints > 0)
    .sort((a, b) => b.endpoints - a.endpoints);
}

/** The totals as they stood at `at`, by the same rule. */
export function totalsAt(
  recap: Recap,
  track: RecapTrack,
  at: Millis,
): { endpoints: number; countries: number } {
  const { endpoints, countries } = recap;
  if (at >= recap.endedAt) return { endpoints, countries };
  return {
    endpoints: Math.min(endpoints, countUpTo(track.all, at)),
    countries: Math.min(countries, countUpTo(track.countries, at)),
  };
}

/** Endpoints known from before that were connected again during the minute. */
export function returningEndpoints(app: RecapApp): number {
  return Math.max(
    0,
    app.endpoints - app.newEndpoints - app.preexistingEndpoints,
  );
}
