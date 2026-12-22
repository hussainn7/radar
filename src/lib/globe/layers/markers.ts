import {
  CustomBlending,
  DoubleSide,
  GLSL3,
  OneFactor,
  OneMinusSrcAlphaFactor,
  RawShaderMaterial,
} from "three";
import { HUB_LIFT, HUB_RING, type OriginFrame } from "../arc";
import type { Vec3 } from "../geo";
import { COLORS } from "../style";
import { InstanceLayer } from "./instances";
import { glslColor, HEADER, type FrameUniforms } from "./shared";

const KIND = { place: 0, chosen: 1, hub: 2 } as const;
/** The origin always has the first instance; places follow. */
const FIRST_PLACE = 1;

/** Place dots and the origin's mark, in one draw call. */
export class MarkerLayer extends InstanceLayer {
  constructor(uniforms: FrameUniforms, capacity: number) {
    super(
      { corners: [-1, -1, 1, -1, -1, 1, 1, 1], index: [0, 1, 2, 2, 1, 3] },
      [
        { name: "aCentre", size: 4 },
        { name: "aNormal", size: 4 },
        { name: "aState", size: 2 },
      ],
      markerMaterial({ ...uniforms }),
      capacity + FIRST_PLACE,
      3,
    );
  }

  setOrigin(frame: OriginFrame): void {
    const { axis } = frame;
    const height = frame.neutral ? 1 + HUB_LIFT : 1;
    this.put(
      0,
      axis,
      height,
      frame.neutral ? HUB_RING : 5,
      frame.neutral ? KIND.hub : KIND.chosen,
      1,
      1,
    );
  }

  /** `radius` is in CSS pixels. `focus` is 0 dimmed, 1 normal, 2 selected. */
  write(
    index: number,
    place: Vec3,
    radius: number,
    presence: number,
    focus: number,
  ): void {
    this.put(
      index + FIRST_PLACE,
      place,
      1,
      radius,
      KIND.place,
      presence,
      focus,
    );
  }

  clear(index: number): void {
    this.data[this.offset(index + FIRST_PLACE) + 8] = 0;
  }

  reservePlaces(count: number): void {
    this.reserve(count + FIRST_PLACE);
  }

  commitPlaces(count: number): void {
    this.commit(count + FIRST_PLACE);
  }

  private put(
    index: number,
    normal: Vec3,
    height: number,
    radius: number,
    kind: number,
    presence: number,
    focus: number,
  ): void {
    const { data } = this;
    let at = this.offset(index);
    data[at++] = normal.x * height;
    data[at++] = normal.y * height;
    data[at++] = normal.z * height;
    data[at++] = radius;
    data[at++] = normal.x;
    data[at++] = normal.y;
    data[at++] = normal.z;
    data[at++] = kind;
    data[at++] = presence;
    data[at] = focus;
  }
}

const markerMaterial = (uniforms: RawShaderMaterial["uniforms"]) =>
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
      in vec4 aCentre;   // point, radius
      in vec4 aNormal;   // normal, kind
      in vec2 aState;    // presence, focus
      out vec2 vLocal;
      flat out float vRadius;
      flat out float vKind;
      flat out vec2 vState;
      flat out float vStrength;

      void main() {
        vec3 centre = aCentre.xyz;
        vec3 toEye = normalize(uEye - centre);
        bool hub = aNormal.w > 1.5;
        // Lie on the surface, but lean to the viewer so that dots near the limb
        // stay dots. The hub keeps its true plane.
        vec3 normal = hub ? aNormal.xyz : normalize(aNormal.xyz + 0.7 * toEye);
        vec3 a = normalize(cross(abs(normal.y) > 0.999 ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0), normal));
        vec3 b = cross(normal, a);

        vec4 clip = uMatrix * vec4(centre, 1.0);
        float pixel = clip.w / uLens.z;
        vRadius = hub ? aCentre.w / pixel : aCentre.w;
        float reach = vRadius + 8.0;
        vLocal = aCorner * reach;
        vKind = aNormal.w;
        vState = aState;
        float facing = dot(aNormal.xyz, toEye);
        vStrength = hub
          ? inSight(centre)
          : smoothstep(0.0, 0.22, facing) * mix(0.55, 1.0, smoothstep(0.1, 0.7, facing));
        vStrength *= uReveal * smoothstep(0.0, 0.7, aState.x);

        vec3 p = centre + (a * vLocal.x + b * vLocal.y) * pixel;
        gl_Position = vStrength > 0.0
          ? fromPixels(toPixels(uMatrix * vec4(p, 1.0)))
          : vec4(2.0, 2.0, 2.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      ${HEADER}
      in vec2 vLocal;
      flat in float vRadius;
      flat in float vKind;
      flat in vec2 vState;
      flat in float vStrength;
      out vec4 outColor;

      const vec3 MARKER = ${glslColor(COLORS.marker)};
      const vec3 GROUND = ${glslColor(COLORS.sphere)};

      void main() {
        float r = length(vLocal);
        // Local units per screen pixel along the radius, for strokes of even
        // width on tilted discs.
        float unit = max(fwidth(r) * uPixelRatio, 1e-4);
        float feather = 0.5 / uPixelRatio;
        #define DISC(R) (1.0 - smoothstep(-feather, feather, (r - (R)) / unit))
        #define RING(R, W) (1.0 - smoothstep((W) * 0.5 - feather, (W) * 0.5 + feather, abs(r - (R)) / unit))

        float hot = max(vState.y - 1.0, 0.0);
        float ink = 0.0;
        float gap = 0.0;
        if (vKind < 0.5) {
          ink = DISC(vRadius);
          gap = DISC(vRadius + 1.4) * 0.85;
          ink = max(ink, RING(vRadius + 4.0, 1.1) * hot * 0.9);
        } else if (vKind < 1.5) {
          ink = max(RING(vRadius, 1.3), DISC(1.5));
          gap = DISC(vRadius + 1.0) * 0.85;
        } else {
          ink = RING(vRadius, 1.5) * 0.95;
        }
        gap = max(0.0, gap - ink);
        float strength = vStrength * mix(0.16, 1.0, min(vState.y, 1.0));
        vec3 color = MARKER * ink + GROUND * gap;
        outColor = vec4(color, ink + gap) * strength;
      }
    `,
  });
