import type { GlobeView, RouteView } from "../../contract";
import type { EngineMessage } from "../../ipc/generated/EngineMessage";
import type { ConnectionRecord } from "../../ipc/generated/ConnectionRecord";
import type { Direction } from "../../ipc/generated/Direction";
import type { Place } from "../../ipc/generated/Place";
import { APP_COLORS, AppColors } from "../../palette";
import { toLatLon } from "../geo";

const RISE_MS = 900;

/** The demo recording, reduced to what the globe needs. */
export class Fixture {
  readonly places = new Map<string, Place>();
  readonly colors = new AppColors();
  private readonly records = new Map<number, ConnectionRecord>();
  readonly start: number;
  readonly end: number;

  constructor(messages: EngineMessage[]) {
    this.colors.assign(messages.flatMap(({ apps }) => apps));
    for (const message of messages) {
      for (const place of message.places) this.places.set(place.id, place);
      for (const record of message.connections) {
        this.records.set(record.id, record);
      }
    }
    this.start = messages[0]!.historyStart;
    this.end = messages.at(-1)!.now;
  }

  labels(): Map<string, string> {
    return new Map(
      [...this.places].map(([id, { countryCode, label }]) => [
        id,
        countryCode ? `${flag(countryCode)} ${label}` : label,
      ]),
    );
  }

  /** The routes at a playhead, as the state module would derive them. */
  routes(at: number): RouteView[] {
    const routes = new Map<string, RouteView>();
    for (const record of this.records.values()) {
      const place = this.places.get(record.placeId ?? "");
      if (!place) continue;
      const rise = record.preexisting
        ? 1
        : clamp01((at - record.firstSeen) / RISE_MS);
      const fall = record.ended
        ? clamp01(1 - (at - record.ended.missingAt) / RISE_MS)
        : 1;
      const presence = Math.min(rise, fall);
      if (presence <= 0) continue;
      const id = `${record.appId}|${place.id}|${record.direction}`;
      const route = routes.get(id);
      if (route) {
        route.connections++;
        route.endpoints++;
        route.presence = Math.max(route.presence, presence);
        continue;
      }
      routes.set(id, {
        id,
        appId: record.appId,
        placeId: place.id,
        lat: place.lat,
        lon: place.lon,
        direction: record.direction,
        connections: 1,
        endpoints: 1,
        presence,
        firstSeen: record.firstSeen,
      });
    }
    return [...routes.values()].sort((a, b) => b.connections - a.connections);
  }
}

const flag = (code: string): string =>
  String.fromCodePoint(...[...code].map((c) => 0x1f1a5 + c.charCodeAt(0)));

const clamp01 = (value: number): number => Math.max(0, Math.min(1, value));

/** App, direction (o, i, u), connections, then place, country and position. */
const BUSY = [
  "0 o 6 Frankfurt DE 50.1 8.7",
  "1 o 3 Frankfurt DE 50.1 8.7",
  "2 o 2 Amsterdam NL 52.4 4.9",
  "0 o 4 London GB 51.5 -0.1",
  "3 i 1 London GB 51.5 -0.1",
  "4 o 2 Paris FR 48.9 2.4",
  "1 o 1 Stockholm SE 59.3 18.1",
  "5 o 2 Dublin IE 53.3 -6.3",
  "2 o 1 Madrid ES 40.4 -3.7",
  "3 u 1 Warsaw PL 52.2 21",
  "4 o 1 Milan IT 45.5 9.2",
  "0 o 9 Ashburn US 39 -77.5",
  "1 o 5 Ashburn US 39 -77.5",
  "2 o 3 Ashburn US 39 -77.5",
  "0 o 4 San~Jose US 37.3 -121.9",
  "5 o 2 San~Jose US 37.3 -121.9",
  "3 o 2 Dallas US 32.8 -96.8",
  "4 i 1 Toronto CA 43.7 -79.4",
  "1 o 2 S\u00e3o~Paulo BR -23.5 -46.6",
  "5 u 1 Santiago CL -33.4 -70.7",
  "2 o 1 Johannesburg ZA -26.2 28",
  "0 o 2 Lagos NG 6.5 3.4",
  "3 o 3 Tokyo JP 35.7 139.7",
  "4 o 2 Singapore SG 1.35 103.8",
  "1 i 1 Mumbai IN 19.1 72.9",
  "5 o 1 Sydney AU -33.9 151.2",
  "2 o 2 Seoul KR 37.6 127",
  "0 o 1 Dubai AE 25.2 55.3",
].map((line) => line.split(" ").map((word) => word.replace("~", " ")));

export function busyRoutes(): RouteView[] {
  return BUSY.map(([app, way, connections, city, , lat, lon], i) => ({
    id: `busy-${i}`,
    appId: `app-${app}`,
    placeId: city!,
    lat: Number(lat),
    lon: Number(lon),
    direction: way === "o" ? "outgoing" : way === "i" ? "incoming" : "unknown",
    connections: Number(connections),
    endpoints: 1,
    presence: 1,
    firstSeen: 0,
  }));
}

export const busyLabels = (): ReadonlyMap<string, string> =>
  new Map(BUSY.map(([, , , city, code]) => [city!, `${flag(code!)} ${city}`]));

/** Evenly scattered synthetic places, several routes to some of them. */
export function stressRoutes(count: number): RouteView[] {
  const golden = Math.PI * (3 - Math.sqrt(5));
  const places = Math.ceil(count / 2.5);
  return Array.from({ length: count }, (_, i) => {
    const p = i % places;
    const y = 0.86 - (1.45 * (p + 0.5)) / places;
    const ring = Math.sqrt(1 - y * y);
    const { lat, lon } = toLatLon({
      x: ring * Math.cos(golden * p),
      y,
      z: ring * Math.sin(golden * p),
    });
    const kind = (i * 7919) % 10;
    const direction: Direction =
      kind < 7 ? "outgoing" : kind < 9 ? "incoming" : "unknown";
    return {
      id: `stress-${i}`,
      appId: `app-${i % 12}`,
      placeId: `stress-place-${p}`,
      lat,
      lon,
      direction,
      connections: 1 + ((i * 31) % 9),
      endpoints: 1,
      presence: 1,
      firstSeen: 0,
    };
  });
}

/** Two of the twelve apps have no colour of their own. */
export const stressColors = (): ReadonlyMap<string, string> =>
  new Map(APP_COLORS.map((color, i) => [`app-${i}`, color]));

export const baseView = (routes: RouteView[]): GlobeView => ({
  routes,
  origin: { kind: "neutral" },
  selectedRouteId: null,
  colors: null,
  isolatedAppId: null,
  labels: new Map(),
});
