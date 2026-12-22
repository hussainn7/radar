import {
  BufferGeometry,
  type DataTexture,
  Float32BufferAttribute,
  GLSL3,
  Mesh,
  RawShaderMaterial,
} from "three";
import { blend, COLORS } from "../style";
import { FIELD_GLSL, fieldUniforms } from "./field";
import { glslColor, HEADER, type FrameUniforms } from "./shared";

/** Three tones each: in the shade, normal, towards the light. */
const OCEAN = [COLORS.oceanShade, COLORS.ocean, COLORS.oceanLight] as const;
export const LAND = [COLORS.landShade, COLORS.land, COLORS.landLight] as const;
const ICE = [
  blend(COLORS.ice, COLORS.oceanLight, 0.42),
  COLORS.ice,
  COLORS.text,
] as const;

/**
 * Sky, stars and the ball in one triangle that covers the screen. The sphere is
 * traced per pixel and the coasts come from a map of distances, so every edge
 * is crisp at any zoom. The land is drawn as pieces stuck on the ball: a side
 * below each of them and a light rim above, always as seen on the screen.
 */
export function createBody(uniforms: FrameUniforms, field: DataTexture): Mesh {
  const geometry = new BufferGeometry();
  geometry.setAttribute(
    "aCorner",
    new Float32BufferAttribute([-1, -1, 3, -1, -1, 3], 2),
  );
  geometry.setIndex([0, 1, 2]);
  const material = new RawShaderMaterial({
    glslVersion: GLSL3,
    uniforms: { ...uniforms, ...fieldUniforms(field) },
    depthTest: false,
    depthWrite: false,
    vertexShader: /* glsl */ `
      in vec2 aCorner;
      void main() { gl_Position = vec4(aCorner, 0.0, 1.0); }
    `,
    fragmentShader: /* glsl */ `
      ${HEADER}
      ${FIELD_GLSL}
      out vec4 outColor;

      const vec3 SKY = ${glslColor(COLORS.sky)};
      const vec3 SKY_DEEP = ${glslColor(COLORS.skyDeep)};
      const vec3 HALO = ${glslColor(COLORS.panel)};
      const vec3 STAR = ${glslColor(COLORS.textSoft)};
      const vec3 OCEAN[3] = vec3[3](${OCEAN.map(glslColor).join(", ")});
      const vec3 LAND[3] = vec3[3](${LAND.map(glslColor).join(", ")});
      const vec3 ICE[3] = vec3[3](${ICE.map(glslColor).join(", ")});
      const vec3 LAND_SIDE = ${glslColor(blend(COLORS.landShade, COLORS.ink, 0.12))};
      const vec3 ICE_SIDE = ${glslColor(blend(COLORS.ice, COLORS.ocean, 0.5))};

      float noise(vec2 p) {
        return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
      }
      vec3 random(vec2 cell) {
        vec3 p = fract(vec3(cell.xyx) * vec3(0.1031, 0.1030, 0.0973));
        p += dot(p, p.yxz + 33.33);
        return fract((p.xxy + p.yzz) * p.zyx);
      }

      vec3 sky(vec2 pixel) {
        vec2 off = (pixel - 0.5 * uViewport) / uViewport;
        vec3 color = mix(SKY, SKY_DEEP, smoothstep(0.3, 0.75, length(off)));
        // At most one star in each square, never close to its border.
        vec2 cell = floor(pixel / 104.0);
        vec3 r = random(cell + 7.0);
        if (r.z < 0.5) {
          vec2 at = (cell + 0.18 + 0.64 * r.xy) * 104.0;
          vec2 p = pixel - at;
          bool big = r.z < 0.09;
          float size = big ? 6.5 : mix(1.0, 2.0, fract(r.z * 37.0));
          // None is cut by the edge of the globe.
          size *= smoothstep(8.0, 20.0, length(at - uLens.xy) - 1.06 * uGlobe.x);
          // Four soft points, or a plain dot.
          vec2 q = abs(p);
          float star = big
            ? (pow(pow(q.x, 0.62) + pow(q.y, 0.62), 1.0 / 0.62) - size) * 0.6
            : length(p) - size;
          color = size <= 0.0 ? color : mix(color, STAR, fill(star) * (big ? 0.95 : 0.55));
        }
        return color;
      }

      vec3 tone(vec3 tones[3], float shade, float light) {
        return mix(mix(tones[1], tones[2], light), tones[0], shade);
      }

      vec3 ball(vec2 offset) {
        vec3 ray = normalize(uForward + (uRight * offset.x + uUp * offset.y) / uLens.z);
        float nearest = -dot(uEye, ray);
        float miss = min(1.0, length(uEye + ray * nearest));
        vec3 p = uEye + ray * (nearest - sqrt(1.0 - miss * miss));

        vec3 toLight = lightDirection();
        float lit = dot(p, toLight);
        float shade = shadeAt(p);
        float light = 0.55 * smoothstep(0.78, 0.95, lit);
        vec3 ocean = tone(OCEAN, shade, light);

        // Offsets along the surface that look the same everywhere.
        float near = sqrt(max(1.0, uGlobe.x / 340.0));
        float height = 0.0135 / near;
        vec3 upwards = normalize(uUp - 0.35 * uRight);
        vec2 here = field(p);
        vec2 middle = field(normalize(p + upwards * height * 0.5));
        vec2 bottom = field(normalize(p + upwards * height));
        vec2 thrown = field(normalize(p + upwards * height * 1.75));
        vec2 rim = field(normalize(p + toLight * height * 0.42));

        float w = max(length(vec2(dFdx(here.x), dFdy(here.x))), 0.004);
        #define LAND_AT(D) smoothstep(-0.6 * w, 0.6 * w, D)
        float top = LAND_AT(here.x);
        float below = max(middle.x, bottom.x);
        float side = LAND_AT(below);
        float icy = smoothstep(-0.2, -0.1, here.y - here.x);
        float icySide = smoothstep(-0.2, -0.1, max(middle.y, bottom.y) - below);

        vec3 color = ocean;
        // A light band of shallow water, then the shadow of the pieces.
        color = mix(color, tone(OCEAN, shade, 1.0), 0.45 * LAND_AT(here.x + 0.85 / near));
        color = mix(color, mix(OCEAN[0], INK, 0.22 * shade), 0.8 * LAND_AT(thrown.x));
        vec3 wall = mix(LAND_SIDE, ICE_SIDE, icySide);
        color = mix(color, mix(wall, INK, 0.2 * shade), side);
        vec3 ground = mix(tone(LAND, shade, light), tone(ICE, shade, light), icy);
        vec3 brim = mix(mix(LAND[2], LAND[1], shade), mix(ICE[2], ICE[1], shade), icy);
        ground = mix(brim, ground, LAND_AT(rim.x));
        color = mix(color, ground, top);
        return mix(ocean, color, uReveal);
      }

      /** A curved streak and a dot, as on a glazed ball. */
      float gloss(vec2 at) {
        float angle = atan(at.y, at.x);
        float reach = length(at);
        float a = abs(angle - 2.36) - 0.2;
        float streak = length(vec2(max(a, 0.0) * reach, reach - 0.9)) - 0.02;
        float point = length(at - 0.9 * vec2(cos(2.03), sin(2.03))) - 0.021;
        return min(streak, point);
      }

      void main() {
        vec2 pixel = gl_FragCoord.xy / uPixelRatio;
        vec2 offset = pixel - uLens.xy;
        float radius = uGlobe.x;
        float beyond = length(offset) - radius;

        vec3 color = vec3(0.0);
        if (beyond > -1.0) {
          color = sky(pixel);
          color = mix(color, HALO, fill(beyond - uGlobe.y - radius * 0.045));
          color = mix(color, INK, fill(beyond - uGlobe.y));
        }
        if (beyond < 1.0) {
          vec3 globe = ball(offset);
          globe = mix(globe, WHITE, 0.42 * fill(gloss(offset / radius) * radius));
          color = mix(color, globe, fill(beyond));
        }
        color += (noise(gl_FragCoord.xy) - 0.5) / 255.0;
        outColor = vec4(color, 1.0);
      }
    `,
  });
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 0;
  return mesh;
}
