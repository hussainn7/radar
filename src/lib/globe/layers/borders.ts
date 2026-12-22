import {
  BufferGeometry,
  CustomBlending,
  type DataTexture,
  DoubleSide,
  Float32BufferAttribute,
  GLSL3,
  InstancedBufferGeometry,
  InstancedInterleavedBuffer,
  InterleavedBufferAttribute,
  Mesh,
  OneFactor,
  OneMinusSrcAlphaFactor,
  RawShaderMaterial,
} from "three";
import { blend } from "../style";
import { LAND } from "./body";
import { FIELD_GLSL, fieldUniforms } from "./field";
import { glslColor, HEADER, type FrameUniforms } from "./shared";

/** In CSS pixels. */
const WIDTH = 2.6;

/**
 * Soft lines between countries, one instance per piece. They grow in from
 * nothing as the globe comes near: from afar they would only be noise.
 */
export class BorderLayer {
  readonly mesh: Mesh<BufferGeometry, RawShaderMaterial>;
  private readonly uWidth = { value: 0 };

  /** `segments` holds unit vectors in pairs. */
  constructor(
    uniforms: FrameUniforms,
    field: DataTexture,
    segments: Float32Array,
  ) {
    const geometry = new InstancedBufferGeometry();
    geometry.setAttribute(
      "aCorner",
      new Float32BufferAttribute([0, -1, 1, -1, 0, 1, 1, 1], 2),
    );
    geometry.setIndex([0, 1, 2, 2, 1, 3]);
    const buffer = new InstancedInterleavedBuffer(segments, 6);
    geometry.setAttribute(
      "aFrom",
      new InterleavedBufferAttribute(buffer, 3, 0),
    );
    geometry.setAttribute("aTo", new InterleavedBufferAttribute(buffer, 3, 3));
    geometry.instanceCount = segments.length / 6;
    this.mesh = new Mesh(
      geometry,
      borderMaterial({
        ...uniforms,
        ...fieldUniforms(field),
        uWidth: this.uWidth,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 0.5;
  }

  /** 0 to 1. */
  set(strength: number): void {
    this.uWidth.value = WIDTH * strength;
    this.mesh.visible = strength > 0;
  }
}

const borderMaterial = (uniforms: RawShaderMaterial["uniforms"]) =>
  new RawShaderMaterial({
    glslVersion: GLSL3,
    uniforms,
    side: DoubleSide,
    depthTest: false,
    depthWrite: false,
    transparent: true,
    blending: CustomBlending,
    blendSrc: OneFactor,
    blendDst: OneMinusSrcAlphaFactor,
    vertexShader: /* glsl */ `
      ${HEADER}
      uniform float uWidth;
      in vec2 aCorner;
      in vec3 aFrom;
      in vec3 aTo;
      out vec2 vLocal;
      out vec3 vPoint;
      flat out float vLength;

      void main() {
        vPoint = mix(aFrom, aTo, aCorner.x);
        // The same for all four corners, or half a piece would stretch away.
        float facing = min(
          dot(aFrom, normalize(uEye - aFrom)),
          dot(aTo, normalize(uEye - aTo))
        );
        vec2 a = toPixels(uMatrix * vec4(aFrom, 1.0));
        vec2 b = toPixels(uMatrix * vec4(aTo, 1.0));
        vec2 along = b - a;
        vLength = length(along);
        along = vLength > 1e-4 ? along / vLength : vec2(1.0, 0.0);
        float reach = 0.5 * uWidth + 1.0;
        vLocal = vec2(mix(-reach, vLength + reach, aCorner.x), aCorner.y * reach);
        gl_Position = facing > 0.0
          ? fromPixels(a + along * vLocal.x + vec2(-along.y, along.x) * vLocal.y)
          : vec4(2.0, 2.0, 2.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      ${HEADER}
      ${FIELD_GLSL}
      uniform float uWidth;
      in vec2 vLocal;
      in vec3 vPoint;
      flat in float vLength;
      out vec4 outColor;

      const vec3 LIT = ${glslColor(blend(LAND[1], LAND[2], 0.85))};
      const vec3 SHADED = ${glslColor(blend(LAND[0], LAND[1], 0.6))};

      void main() {
        vec2 end = vec2(vLocal.x - clamp(vLocal.x, 0.0, vLength), vLocal.y);
        float line = fill(length(end) - 0.5 * uWidth);
        vec3 p = normalize(vPoint);
        vec3 color = mix(LIT, SHADED, shadeAt(p));
        // Only on land, and not quite to the coast.
        float alpha = line * smoothstep(0.02, 0.06, field(p).x) * uReveal;
        outColor = vec4(color * alpha, alpha);
      }
    `,
  });
