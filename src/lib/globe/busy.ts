import type { RouteView } from "../contract";
import { DEG } from "./geo";

/** Below this the places are too spread out for one side to have most. */
const TOGETHER = 0.45;

/**
 * The longitude to look at to see most places, or `null` if they are all around
 * the globe. Every place counts once, so one busy app does not decide alone.
 */
export function busyLongitude(routes: readonly RouteView[]): number | null {
  const seen = new Set<string>();
  let x = 0;
  let y = 0;
  for (const { placeId, lon } of routes) {
    if (seen.has(placeId)) continue;
    seen.add(placeId);
    x += Math.cos(lon * DEG);
    y += Math.sin(lon * DEG);
  }
  if (seen.size === 0 || Math.hypot(x, y) / seen.size < TOGETHER) return null;
  return Math.atan2(y, x) / DEG;
}
