import type { GlobeView, RouteView } from "../../contract";
import type { EngineMessage } from "../../ipc/generated/EngineMessage";
import type { ConnectionRecord } from "../../ipc/generated/ConnectionRecord";
import type { Direction } from "../../ipc/generated/Direction";
import type { Place } from "../../ipc/generated/Place";
import { toLatLon } from "../geo";

const RISE_MS = 900;

/** The demo recording, reduced to what the globe needs. */
export class Fixture {
  readonly places = new Map<string, Place>();
  private readonly records = new Map<number, ConnectionRecord>();
  readonly start: number;
  readonly end: number;

  constructor(messages: EngineMessage[]) {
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
    return new Map([...this.places].map(([id, place]) => [id, place.label]));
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

const clamp01 = (value: number): number => Math.max(0, Math.min(1, value));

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

export const baseView = (routes: RouteView[]): GlobeView => ({
  routes,
  origin: { kind: "neutral" },
  selectedRouteId: null,
  isolatedAppId: null,
  labels: new Map(),
});
