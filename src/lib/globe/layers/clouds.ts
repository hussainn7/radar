import {
  BufferGeometry,
  CustomBlending,
  DoubleSide,
  Float32BufferAttribute,
  GLSL3,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  OneFactor,
  OneMinusSrcAlphaFactor,
  RawShaderMaterial,
} from "three";
import { blend, COLORS } from "../style";
import { glslColor, HEADER, type FrameUniforms } from "./shared";

/** Latitude, longitude, size in Earth radii, and which of the shapes. */
const CLOUDS = [
  [38, -52, 0.13, 0],
  [-14, -28, 0.15, 1],
  [6, 62, 0.13, 0],
  [-38, -98, 0.14, 1],
  [26, 172, 0.15, 0],
  [-30, 88, 0.12, 1],
  [52, 108, 0.11, 1],
] as const;

/** Degrees per second, slower than the Earth turns. */
const DRIFT = 0.55;
/** Full turns take this long. */
export const DRIFT_PERIOD_MS = (360 / DRIFT) * 1000;

/**
 * A few clouds. They are drawn under arcs and pins, so they never hide one, and
 * go away one after the other when there is much to see.
 */
export class CloudLayer {
  readonly mesh: Mesh<BufferGeometry, RawShaderMaterial>;
  private readonly own = { uDrift: { value: 0 }, uCover: { value: 1 } };

  constructor(uniforms: FrameUniforms) {
    const geometry = new InstancedBufferGeometry();
    geometry.setAttribute(
      "aCorner",
      new Float32BufferAttribute([-1, -1, 1, -1, -1, 1, 1, 1], 2),
    );
    geometry.setIndex([0, 1, 2, 2, 1, 3]);
    geometry.setAttribute(
      "aCloud",
      new InstancedBufferAttribute(new Float32Array(CLOUDS.flat()), 4),
    );
    geometry.instanceCount = CLOUDS.length;
    this.mesh = new Mesh(geometry, cloudMaterial({ ...uniforms, ...this.own }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
  }

  /** `cover` is 0 for none to 1 for all of them. */
  set(driftMs: number, cover: number): void {
    this.own.uDrift.value =
      ((driftMs % DRIFT_PERIOD_MS) / DRIFT_PERIOD_MS) * 2 * Math.PI;
    this.own.uCover.value = cover;
    this.mesh.visible = cover > 0;
  }
}

const cloudMaterial = (uniforms: RawShaderMaterial["uniforms"]) =>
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
      in vec2 aCorner;
      in vec4 aCloud;
      uniform float uDrift;
      uniform float uCover;
      out vec2 vLocal;
      out vec3 vPoint;
      out vec2 vOffset;
      flat out vec4 vCloud;   // pixels per unit, shape, strength, shadow

      void main() {
        float lat = radians(aCloud.x);
        float lon = radians(aCloud.y) + uDrift;
        vec3 centre = 1.05 * vec3(cos(lat) * sin(lon), sin(lat), cos(lat) * cos(lon));
        float facing = dot(centre, normalize(uEye - centre));
        vec4 clip = uMatrix * vec4(centre, 1.0);
        float perUnit = uLens.z / clip.w;
        float size = aCloud.z * perUnit;

        float mine = float(gl_InstanceID) / ${CLOUDS.length}.0;
        float strength = smoothstep(mine, mine + ${(1 / CLOUDS.length).toFixed(4)}, uCover)
          * step(-0.6, facing);
        vCloud = vec4(size, aCloud.w, strength, 0.2 * smoothstep(0.05, 0.3, facing));
        vLocal = aCorner * vec2(1.3, 0.95) + vec2(0.12, -0.2);
        vec2 pixels = toPixels(clip) + vLocal * size;
        vOffset = pixels + 0.5 * uViewport - uLens.xy;
        vPoint = centre + (uRight * vLocal.x + uUp * vLocal.y) * aCloud.z;
        gl_Position = strength > 0.0 ? fromPixels(pixels) : vec4(2.0, 2.0, 2.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      ${HEADER}
      in vec2 vLocal;
      in vec3 vPoint;
      in vec2 vOffset;
      flat in vec4 vCloud;
      out vec4 outColor;

      const vec3 SHADE = ${glslColor(blend(COLORS.ice, COLORS.oceanLight, 0.38))};

      float puff(vec2 p, float x, float y, float r) { return length(p - vec2(x, y)) - r; }

      /** Puffs on a flat bottom, about two units wide. */
      float cloud(vec2 p) {
        if (vCloud.y > 0.5) p.x = -p.x;
        float d = puff(p, -0.62, -0.06, 0.29);
        d = min(d, puff(p, -0.2, 0.17, 0.42));
        d = min(d, puff(p, 0.3, 0.08, 0.35));
        d = min(d, puff(p, 0.7, -0.1, 0.25));
        vec2 q = abs(p - vec2(0.03, -0.2)) - vec2(0.78, 0.0);
        return min(d, length(max(q, 0.0)) - 0.15);
      }

      void main() {
        float size = vCloud.x;
        vec4 color = vec4(0.0);
        // Its shadow lies on the ball only.
        float ground = fill(length(vOffset) - uGlobe.x);
        color = over(color, INK, vCloud.w * ground * fill(cloud(vLocal + vec2(-0.2, 0.42)) * size));
        float d = cloud(vLocal);
        vec3 tone = mix(SHADE, WHITE, fill(cloud(vLocal - vec2(-0.07, 0.16)) * size));
        color = over(color, tone, fill(d * size) * inSight(vPoint));
        outColor = color * vCloud.z * uReveal;
      }
    `,
  });
