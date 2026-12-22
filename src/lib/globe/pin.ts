import { clamp } from "./easing";
import type { Vec3 } from "./geo";
import type { ScreenPoint, View } from "./view";

// The shape of a map pin on the screen, in CSS pixels. Drawing and picking both
// use it: `PIN_GLSL` is the same formula for the vertex shader.

/** Heads smaller than this have no point: they are dots. */
const DOT_BELOW = 4.6;
const STEM = 1.85;
/** How far a pin leans outwards near the edge of the globe. */
const LEAN = 0.8;

/** Height of the middle of the head above the tip. */
export const stemOf = (head: number): number =>
  head < DOT_BELOW ? 0 : STEM * head;

/** `focus` is 0 dimmed, 1 normal, 2 selected. */
export const pinScale = (focus: number): number =>
  focus < 1 ? 0.6 + 0.4 * focus : 1 + 0.22 * (focus - 1);

/** Where the middle of the head of a pin at `place` is on the screen. */
export function pinHead(
  view: View,
  place: Vec3,
  stem: number,
  out: ScreenPoint,
): ScreenPoint {
  const { right, up } = view;
  const x = LEAN * (place.x * right.x + place.z * right.z);
  const y = LEAN * (place.x * up.x + place.y * up.y + place.z * up.z) + 1;
  const length = Math.hypot(x, y);
  view.project(place, out);
  out.x += (x / length) * stem;
  out.y -= (y / length) * stem;
  return out;
}

export const PIN_GLSL = /* glsl */ `
  /** Up along a pin that stands on the surface. */
  vec2 pinUp(vec3 normal) {
    return normalize(
      ${LEAN} * vec2(dot(normal, uRight), dot(normal, uUp)) + vec2(0.0, 1.0)
    );
  }
`;

export interface Drop {
  /** Height above the ground, from 1 to 0. */
  lift: number;
  /** Width; the height is its inverse. 1 except when it hits the ground. */
  squash: number;
  /** Size, from 0 to 1. */
  size: number;
}

/** When the pin touches the ground, as shares of the way to full presence. */
const FIRST = 0.55;
const SECOND = 0.84;

/**
 * A pin falls, bounces twice and stands. This depends on presence alone, which
 * depends on the playhead alone, so replaying backwards plays it backwards.
 */
export function dropAt(presence: number, out: Drop): Drop {
  const t = clamp(presence, 0, 1);
  out.lift =
    t < FIRST
      ? 1 - (t / FIRST) ** 2
      : t < SECOND
        ? 0.2 * hump(t, FIRST, SECOND)
        : 0.05 * hump(t, SECOND, 1);
  out.squash = 1 + 0.3 * near(t, FIRST) + 0.12 * near(t, SECOND);
  out.size = Math.min(1, t / 0.2);
  return out;
}

/** A parabola that is 0 at both ends and 1 between them. */
const hump = (t: number, from: number, to: number): number =>
  (4 * (t - from) * (to - t)) / (to - from) ** 2;

const near = (t: number, moment: number): number =>
  Math.max(0, 1 - Math.abs(t - moment) / 0.09) ** 2;
