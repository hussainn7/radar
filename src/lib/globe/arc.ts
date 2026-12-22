import type { Origin } from "../ipc/generated/Origin";
import { smoothstep } from "./easing";
import {
  angleBetween,
  cross,
  dot,
  tangentTowards,
  toVector,
  vec3,
  type Vec3,
} from "./geo";

// One formula covers both origins. The direction turns from the origin's axis
// towards the place while the altitude follows
//
//   altitude(t) = (1 - t) * (lift + 4 * height * t)
//
// so it is `lift` at the origin and 0 at the place. A chosen origin has no lift:
// the arc is a great circle with a parabolic height. The neutral origin is a
// ring above the north pole: arcs leave it at `spread` radians from the axis,
// rise, and fall along the place's meridian. `ARC_GLSL` is the same formula for
// the vertex shader; keep the two together.

/** Distance of the neutral hub above the surface, in Earth radii. */
export const HUB_LIFT = 0.25;
/** Radius of the hub's ring, in Earth radii. */
export const HUB_RING = 0.036;

/** Below this angle an arc has no useful great circle, so it becomes a loop. */
const LOOP_ANGLE = 0.09;
const LOOP_WIDTH = 0.034;

export interface OriginFrame {
  /** Unit vector through the origin. */
  axis: Vec3;
  /** Tangents at the axis that azimuths are measured from and towards. */
  zero: Vec3;
  quarter: Vec3;
  lift: number;
  spread: number;
  neutral: boolean;
}

export interface ArcCurve {
  /** Unit tangent at the origin's axis, towards the place. */
  tangent: Vec3;
  /** Angle from the origin's axis to the place. */
  angle: number;
  height: number;
  /** Sideways displacement at the middle, in radians. Separates arcs. */
  bow: number;
}

export const newCurve = (): ArcCurve => ({
  tangent: vec3(0, 0, 1),
  angle: 0,
  height: 0,
  bow: 0,
});

export function originFrame(origin: Origin): OriginFrame {
  const neutral = origin.kind === "neutral";
  const axis = neutral ? vec3(0, 1, 0) : toVector(origin.lat, origin.lon);
  const zero = tangentTowards(axis, vec3(0, 1, 0), vec3());
  const height = 1 + HUB_LIFT;
  return {
    axis,
    zero,
    quarter: cross(axis, zero),
    lift: neutral ? Math.hypot(height, HUB_RING) - 1 : 0,
    spread: neutral ? Math.atan2(HUB_RING, height) : 0,
    neutral,
  };
}

export function sameOrigin(a: Origin, b: Origin): boolean {
  if (a.kind === "neutral" || b.kind === "neutral") return a.kind === b.kind;
  return a.lat === b.lat && a.lon === b.lon;
}

/** Sets everything but `bow`. `place` is a unit vector. */
export function shapeArc(
  frame: OriginFrame,
  place: Vec3,
  curve: ArcCurve,
): void {
  tangentTowards(frame.axis, place, curve.tangent);
  curve.angle = angleBetween(frame.axis, place);
  curve.height = arcHeight(curve.angle, frame.neutral);
}

/** Where the arc leaves the origin, around the axis. The sign matches `bow`. */
export const azimuth = (frame: OriginFrame, curve: ArcCurve): number =>
  Math.atan2(dot(curve.tangent, frame.quarter), dot(curve.tangent, frame.zero));

/** Grows with distance. Never zero, so that identical points show a loop. */
export function arcHeight(angle: number, neutral: boolean): number {
  if (neutral) return 0.085 + 0.15 * (angle / Math.PI);
  const nearby = 0.055 * (1 - smoothstep(0, 0.3, angle));
  return nearby + 0.29 * Math.sin(angle / 2) ** 1.1;
}

/** The point at `t`: 0 is the origin, 1 is the place, whatever the direction. */
export function arcPoint(
  frame: OriginFrame,
  curve: ArcCurve,
  t: number,
  out: Vec3,
): Vec3 {
  const { axis, lift, spread } = frame;
  const { tangent, angle, height, bow } = curve;
  const turn = spread + (angle - spread) * t;
  const c = Math.cos(turn);
  const s = Math.sin(turn);
  const loop = LOOP_WIDTH * (1 - smoothstep(0, LOOP_ANGLE, angle));
  const swing = bow * Math.sin(Math.PI * t) + loop * Math.sin(2 * Math.PI * t);
  const nx = axis.y * tangent.z - axis.z * tangent.y;
  const ny = axis.z * tangent.x - axis.x * tangent.z;
  const nz = axis.x * tangent.y - axis.y * tangent.x;
  const x = axis.x * c + tangent.x * s + nx * swing;
  const y = axis.y * c + tangent.y * s + ny * swing;
  const z = axis.z * c + tangent.z * s + nz * swing;
  const altitude = (1 - t) * (lift + 4 * height * t);
  const scale = (1 + altitude) / Math.hypot(x, y, z);
  out.x = x * scale;
  out.y = y * scale;
  out.z = z * scale;
  return out;
}

export const ARC_GLSL = /* glsl */ `
uniform vec3 uAxis;
uniform float uLift;
uniform float uSpread;

vec3 arcPoint(vec3 tangent, float angle, float height, float bow, float t) {
  float turn = mix(uSpread, angle, t);
  float loop = ${LOOP_WIDTH} * (1.0 - smoothstep(0.0, ${LOOP_ANGLE}, angle));
  float swing = bow * sin(PI * t) + loop * sin(2.0 * PI * t);
  vec3 direction = uAxis * cos(turn) + tangent * sin(turn)
    + cross(uAxis, tangent) * swing;
  float altitude = (1.0 - t) * (uLift + 4.0 * height * t);
  return normalize(direction) * (1.0 + altitude);
}
`;
