import { arcPoint, type ArcCurve, type OriginFrame } from "./arc";
import { vec3 } from "./geo";
import type { ScreenPoint, View } from "./view";

const SAMPLES = 40;

const point = vec3();
const screen: ScreenPoint = { x: 0, y: 0, depth: 0 };

/** Squared distance from (px, py) to the segment a–b. */
export function segmentDistanceSquared(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const length = dx * dx + dy * dy;
  const along = length > 0 ? ((px - ax) * dx + (py - ay) * dy) / length : 0;
  const t = along < 0 ? 0 : along > 1 ? 1 : along;
  const ex = ax + t * dx - px;
  const ey = ay + t * dy - py;
  return ex * ex + ey * ey;
}

/**
 * Pixels from (x, y) to the visible part of an arc, or infinity if that is more
 * than `limit`. Parts behind the Earth do not count.
 */
export function arcDistance(
  view: View,
  frame: OriginFrame,
  curve: ArcCurve,
  x: number,
  y: number,
  limit: number,
): number {
  let best = limit * limit;
  let found = false;
  let previousX = 0;
  let previousY = 0;
  let previousVisible = false;
  for (let i = 0; i <= SAMPLES; i++) {
    arcPoint(frame, curve, i / SAMPLES, point);
    view.project(point, screen);
    const near =
      i > 0 &&
      Math.min(previousX, screen.x) - limit <= x &&
      Math.max(previousX, screen.x) + limit >= x &&
      Math.min(previousY, screen.y) - limit <= y &&
      Math.max(previousY, screen.y) + limit >= y;
    const visible = !view.hides(point);
    if (near && visible && previousVisible) {
      const distance = segmentDistanceSquared(
        x,
        y,
        previousX,
        previousY,
        screen.x,
        screen.y,
      );
      if (distance <= best) {
        best = distance;
        found = true;
      }
    }
    previousX = screen.x;
    previousY = screen.y;
    previousVisible = visible;
  }
  return found ? Math.sqrt(best) : Infinity;
}
