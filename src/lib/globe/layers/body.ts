import {
  BufferGeometry,
  type DataTexture,
  Float32BufferAttribute,
  GLSL3,
  Mesh,
  RawShaderMaterial,
} from "three";
import { COLORS } from "../style";
import { glslColor, HEADER, type FrameUniforms } from "./shared";

/**
 * Background and Earth in one triangle that covers the screen. Tracing the
 * sphere per pixel gives an exact limb at any zoom, and dithering keeps the
 * near-black tones from banding.
 */
export function createBody(uniforms: FrameUniforms, land: DataTexture): Mesh {
  const geometry = new BufferGeometry();
  geometry.setAttribute(
    "aCorner",
    new Float32BufferAttribute([-1, -1, 3, -1, -1, 3], 2),
  );
  geometry.setIndex([0, 1, 2]);
  const material = new RawShaderMaterial({
    glslVersion: GLSL3,
    uniforms: { ...uniforms, uLand: { value: land } },
    depthTest: false,
    depthWrite: false,
    vertexShader: /* glsl */ `
      in vec2 aCorner;
      void main() { gl_Position = vec4(aCorner, 0.0, 1.0); }
    `,
    fragmentShader: /* glsl */ `
      ${HEADER}
      uniform sampler2D uLand;
      out vec4 outColor;

      const vec3 BACKGROUND = ${glslColor(COLORS.background)};
      const vec3 SPHERE = ${glslColor(COLORS.sphere)};
      const vec3 EDGE = ${glslColor(COLORS.sphereEdge)};
      const vec3 LAND = ${glslColor(COLORS.land)};

      float noise(vec2 p) {
        return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
      }

      void main() {
        vec2 offset = (gl_FragCoord.xy / uPixelRatio - uLens.xy) / uLens.z;
        vec3 ray = normalize(uForward + uRight * offset.x + uUp * offset.y);
        float nearest = -dot(uEye, ray);
        float miss = length(uEye + ray * nearest);
        float cover = clamp((1.0 - miss) / fwidth(miss) + 0.5, 0.0, 1.0);

        vec3 color = BACKGROUND;
        if (cover > 0.0) {
          float facing = sqrt(max(0.0, 1.0 - miss * miss));
          vec3 p = uEye + ray * (nearest - facing);
          vec2 place = vec2(
            atan(p.x, p.z) / (2.0 * PI) + 0.5,
            0.5 - asin(clamp(p.y, -1.0, 1.0)) / PI
          );
          float land = texture(uLand, place).r;
          vec3 sphere = mix(SPHERE, LAND, land * smoothstep(0.0, 0.5, facing) * uReveal);
          sphere = mix(sphere, EDGE, pow(1.0 - facing, 3.0));
          color = mix(BACKGROUND, sphere, cover);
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
