import {
  BufferGeometry,
  type DataTexture,
  Float32BufferAttribute,
  GLSL3,
  Mesh,
  RawShaderMaterial,
} from "three";
import { blend, COLORS, type Rgb } from "../style";
import { FIELD_GLSL, fieldUniforms } from "./field";
import { glslColor, HEADER, type FrameUniforms } from "./shared";

/** Three tones each: in the shade, normal, towards the light. */
const OCEAN = [COLORS.oceanShade, COLORS.ocean, COLORS.oceanLight] as const;
export const LAND = [COLORS.landShade, COLORS.land, COLORS.landLight] as const;
const ICE = [
  blend(COLORS.ice, COLORS.oceanShade, 0.55),
  blend(COLORS.ice, COLORS.ocean, 0.25),
  COLORS.ice,
] as const;

/** The thin air at the edge of the globe. */
const AIR = blend(COLORS.oceanLight, COLORS.outgoing, 0.55);

const tones = (colors: readonly Rgb[]): string =>
  `vec3[3](${colors.map(glslColor).join(", ")})`;

/**
 * Sky, stars and the globe in one triangle that covers the screen. The sphere
 * is traced per pixel and the coasts come from a map of distances, so every
 * edge is crisp at any zoom.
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
      const vec3 STAR = ${glslColor(COLORS.textSoft)};
      const vec3 AIR = ${glslColor(AIR)};
      const vec3 OCEAN[3] = ${tones(OCEAN)};
      const vec3 LAND[3] = ${tones(LAND)};
      const vec3 ICE[3] = ${tones(ICE)};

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
        vec3 color = mix(SKY, SKY_DEEP, smoothstep(0.2, 0.75, length(off)));
        // At most one star in each square, never close to its border.
        vec2 cell = floor(pixel / 84.0);
        vec3 r = random(cell + 7.0);
        if (r.z < 0.55) {
          float kind = fract(r.z * 37.0);
          vec2 at = (cell + 0.1 + 0.8 * r.xy) * 84.0;
          float star = fill(length(pixel - at) - mix(0.4, 0.9, kind));
          color = mix(color, STAR, star * mix(0.18, 0.5, kind));
        }
        return color;
      }

      vec3 globe(vec2 offset) {
        vec3 ray = normalize(uForward + (uRight * offset.x + uUp * offset.y) / uLens.z);
        float nearest = -dot(uEye, ray);
        float miss = min(1.0, length(uEye + ray * nearest));
        vec3 p = uEye + ray * (nearest - sqrt(1.0 - miss * miss));

        vec2 coast = field(p);
        // Degrees that one device pixel covers here.
        float w = max(length(vec2(dFdx(coast.x), dFdy(coast.x))), 0.004);
        float land = smoothstep(-0.7 * w, 0.7 * w, coast.x);
        float ice = land * smoothstep(-0.2, -0.1, coast.y - coast.x);

        vec3 ocean = toneAt(OCEAN, p);
        vec3 color = mix(ocean, OCEAN[2], 0.35 * smoothstep(-1.6, 0.0, coast.x));
        color = mix(color, toneAt(LAND, p), land);
        color = mix(color, toneAt(ICE, p), ice);
        // A fine light line along the coast.
        float shore = 1.0 - smoothstep(0.0, 1.5 * w, abs(coast.x));
        color = mix(color, toneAt(LAND, p) * 1.35, 0.55 * shore * (1.0 - ice));
        color = mix(ocean, color, uReveal);

        // Towards the edge one looks through more and more air.
        float rim = 1.0 - sqrt(1.0 - miss * miss);
        float light = 0.55 + 0.45 * dot(p, lightDirection());
        return mix(color, AIR, 0.75 * rim * rim * rim * light);
      }

      void main() {
        vec2 pixel = gl_FragCoord.xy / uPixelRatio;
        vec2 offset = pixel - uLens.xy;
        float radius = uGlobe.x;
        float beyond = length(offset) - radius;

        vec3 color = vec3(0.0);
        if (beyond > -1.0) {
          color = sky(pixel);
          float light = 0.6 + 0.4 * dot(offset / length(offset), vec2(-0.63, 0.78));
          float air = exp(-max(beyond, 0.0) / (0.045 * radius));
          color = mix(color, AIR, 0.42 * air * air * light + 0.1 * air * light);
        }
        if (beyond < 1.0) color = mix(color, globe(offset), fill(beyond));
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
