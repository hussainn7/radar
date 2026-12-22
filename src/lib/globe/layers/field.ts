import { type DataTexture, Vector2 } from "three";
import { COAST_REACH } from "../coastline";

export function fieldUniforms(field: DataTexture) {
  const { width, height } = field.image as { width: number; height: number };
  return {
    uField: { value: field },
    uFieldSize: { value: new Vector2(width, height) },
  };
}

/** What the ground looks like at a point of the sphere: coasts and light. */
export const FIELD_GLSL = /* glsl */ `
  uniform sampler2D uField;
  uniform vec2 uFieldSize;

  /**
   * Distances to the coast and to the coast of ice, in degrees. Smoothed with a
   * cubic B-spline, so that curves stay curves when one texel covers many
   * pixels.
   */
  vec2 field(vec3 p) {
    vec2 at = vec2(
      atan(p.x, p.z) / (2.0 * PI) + 0.5,
      0.5 - asin(clamp(p.y, -1.0, 1.0)) / PI
    ) * uFieldSize - 0.5;
    vec2 f = fract(at);
    at -= f;
    vec2 f2 = f * f;
    vec2 f3 = f2 * f;
    vec2 w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0;
    vec2 w1 = (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0;
    vec2 w3 = f3 / 6.0;
    vec2 w2 = 1.0 - w0 - w1 - w3;
    vec2 low = w0 + w1;
    vec2 high = w2 + w3;
    vec2 a = (at - 0.5 + w1 / low) / uFieldSize;
    vec2 b = (at + 1.5 + w3 / high) / uFieldSize;
    vec2 v =
      (textureLod(uField, a, 0.0).rg * low.x
        + textureLod(uField, vec2(b.x, a.y), 0.0).rg * high.x) * low.y
      + (textureLod(uField, vec2(a.x, b.y), 0.0).rg * low.x
        + textureLod(uField, b, 0.0).rg * high.x) * high.y;
    return (v * 2.0 - 1.0) * ${COAST_REACH.toFixed(1)};
  }

  /** The light stays where the viewer is, up and to the left. */
  vec3 lightDirection() {
    return -0.5 * uRight + 0.62 * uUp - 0.6 * uForward;
  }

  /** From the shade over the normal tone to the side in the light. */
  vec3 toneAt(vec3 tones[3], vec3 p) {
    float lit = 0.5 + 0.5 * dot(p, lightDirection());
    vec3 color = mix(tones[0], tones[1], smoothstep(0.15, 0.7, lit));
    return mix(color, tones[2], smoothstep(0.6, 1.05, lit));
  }
`;
