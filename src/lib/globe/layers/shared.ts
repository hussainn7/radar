import { Vector2, Vector3 } from "three";
import { COLORS } from "../style";
import type { View } from "../view";

export const glslColor = (rgb: readonly number[]): string =>
  `vec3(${rgb.map((c) => c.toFixed(5)).join(", ")})`;

/** One set of uniform objects for every material, written once per frame. */
export class FrameUniforms {
  readonly uMatrix = { value: new Float32Array(16) };
  readonly uEye = { value: new Vector3() };
  readonly uRight = { value: new Vector3() };
  readonly uUp = { value: new Vector3() };
  readonly uForward = { value: new Vector3() };
  /** Optical centre from the bottom left, and focal length, in CSS pixels. */
  readonly uLens = { value: new Vector3() };
  readonly uViewport = { value: new Vector2(1, 1) };
  readonly uPixelRatio = { value: 1 };
  /** Apparent radius and outline in CSS pixels, and `View.detail`. */
  readonly uGlobe = { value: new Vector3(1, 1, 1) };
  /** 0 hides everything drawn on the sphere, 1 shows it. */
  readonly uReveal = { value: 1 };

  write(view: View): void {
    view.writeMatrix(this.uMatrix.value);
    this.uEye.value.copy(view.eye);
    this.uRight.value.copy(view.right);
    this.uUp.value.copy(view.up);
    this.uForward.value.copy(view.forward);
    this.uLens.value.set(view.centreX, view.height - view.centreY, view.focal);
    this.uViewport.value.set(view.width, view.height);
    this.uGlobe.value.set(view.radius, outlineWidth(view.radius), view.detail);
  }
}

/** The ink around the ball. Grows with it, but less. */
export const outlineWidth = (radius: number): number =>
  Math.min(9, 5.5 * (radius / 340) ** 0.5);

export const HEADER = /* glsl */ `
precision highp float;
precision highp int;

#define PI 3.141592653589793

uniform mat4 uMatrix;
uniform vec3 uEye;
uniform vec3 uRight;
uniform vec3 uUp;
uniform vec3 uForward;
uniform vec3 uLens;
uniform vec2 uViewport;
uniform float uPixelRatio;
uniform vec3 uGlobe;
uniform float uReveal;

const vec3 INK = ${glslColor(COLORS.ink)};
const vec3 WHITE = vec3(1.0);

/** Coverage of a shape from a signed distance in CSS pixels. */
float fill(float distance) {
  return clamp(0.5 - distance * uPixelRatio, 0.0, 1.0);
}

/** Paints over what is there. Colours are premultiplied. */
vec4 over(vec4 below, vec3 color, float cover) {
  return mix(below, vec4(color, 1.0), cover);
}

/** Clip position to CSS pixels, and pixels to clip units. */
vec2 toPixels(vec4 clip) { return clip.xy / clip.w * 0.5 * uViewport; }
vec4 fromPixels(vec2 pixels) {
  return vec4(pixels * 2.0 / uViewport, 0.0, 1.0);
}

/**
 * 0 where the Earth or its outline stands between the camera and p, 1 where it
 * does not. The edge is two device pixels wide, so arcs meet it without steps.
 */
float inSight(vec3 p) {
  vec3 ray = p - uEye;
  float reach = length(ray);
  ray /= reach;
  float nearest = -dot(uEye, ray);
  float miss = length(uEye + ray * nearest);
  float soft = 2.0 * nearest / (uLens.z * uPixelRatio);
  float beyond = smoothstep(-0.01, 0.03, reach - nearest);
  float edge = 1.0 + uGlobe.y / uGlobe.x;
  return 1.0 - beyond * (1.0 - smoothstep(edge - soft, edge, miss));
}
`;
