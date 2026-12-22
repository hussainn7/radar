import {
  CustomBlending,
  DoubleSide,
  Float32BufferAttribute,
  GLSL3,
  InstancedBufferGeometry,
  InstancedInterleavedBuffer,
  InterleavedBufferAttribute,
  MaxEquation,
  Mesh,
  OneFactor,
  RawShaderMaterial,
} from "three";
import { COLORS } from "../style";
import { glslColor, HEADER, type FrameUniforms } from "./shared";

/**
 * One instance per coastline segment, drawn as a quad of constant pixel width.
 *
 * Fragments are combined with MAX instead of being blended. Joints then do not
 * darken where two quads overlap, and dense coasts such as fjords stay as calm
 * as open ones.
 */
export function createCoast(
  uniforms: FrameUniforms,
  segments: Float32Array,
): Mesh {
  const geometry = new InstancedBufferGeometry();
  geometry.setAttribute(
    "aCorner",
    new Float32BufferAttribute([0, -1, 1, -1, 0, 1, 1, 1], 2),
  );
  geometry.setIndex([0, 1, 2, 2, 1, 3]);
  const buffer = new InstancedInterleavedBuffer(segments, 6);
  geometry.setAttribute("aFrom", new InterleavedBufferAttribute(buffer, 3, 0));
  geometry.setAttribute("aTo", new InterleavedBufferAttribute(buffer, 3, 3));
  geometry.instanceCount = segments.length / 6;

  const material = new RawShaderMaterial({
    glslVersion: GLSL3,
    uniforms: { ...uniforms },
    side: DoubleSide,
    depthTest: false,
    depthWrite: false,
    transparent: true,
    blending: CustomBlending,
    blendEquation: MaxEquation,
    blendSrc: OneFactor,
    blendDst: OneFactor,
    vertexShader: /* glsl */ `
      ${HEADER}
      in vec2 aCorner;
      in vec3 aFrom;
      in vec3 aTo;
      out float vAcross;
      out float vHalfWidth;
      out float vStrength;

      void main() {
        float facing = mix(
          dot(aFrom, normalize(uEye - aFrom)),
          dot(aTo, normalize(uEye - aTo)),
          aCorner.x
        );
        float front = smoothstep(0.0, 0.85, facing);
        vStrength = uReveal * mix(0.12, 0.66, front) * smoothstep(0.0, 0.06, facing);

        float radius = uLens.z / sqrt(dot(uEye, uEye) - 1.0);
        float zoomed = smoothstep(0.4, 1.6, radius / uViewport.y);
        vHalfWidth = 0.5 * mix(0.7, 0.9 + 0.35 * zoomed, front);

        vec2 a = toPixels(uMatrix * vec4(aFrom, 1.0));
        vec2 b = toPixels(uMatrix * vec4(aTo, 1.0));
        vec2 along = b - a;
        float size = length(along);
        along = size > 1e-4 ? along / size : vec2(1.0, 0.0);
        float reach = vHalfWidth + 0.75 / uPixelRatio;
        vAcross = aCorner.y * reach;
        // Half a hairline of overlap closes the joints.
        vec2 pixels = mix(a, b, aCorner.x)
          + along * (aCorner.x * 2.0 - 1.0) * 0.25
          + vec2(-along.y, along.x) * vAcross;
        gl_Position = fromPixels(pixels);
      }
    `,
    fragmentShader: /* glsl */ `
      ${HEADER}
      in float vAcross;
      in float vHalfWidth;
      in float vStrength;
      out vec4 outColor;

      const vec3 COAST = ${glslColor(COLORS.coast)};
      const vec3 GROUND = ${glslColor(COLORS.sphere)};

      void main() {
        float feather = 0.5 / uPixelRatio;
        float cover = 1.0 - smoothstep(vHalfWidth - feather, vHalfWidth + feather, abs(vAcross));
        outColor = vec4(mix(GROUND, COAST, cover * vStrength), 1.0);
      }
    `,
  });
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  return mesh;
}
