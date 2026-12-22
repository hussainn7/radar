import {
  CustomBlending,
  DoubleSide,
  GLSL3,
  OneFactor,
  OneMinusSrcAlphaFactor,
  RawShaderMaterial,
} from "three";
import { HUB_LIFT, type OriginFrame } from "../arc";
import { dotScale, dotSize } from "../dot";
import type { Vec3 } from "../geo";
import { COLORS, type Rgb } from "../style";
import { InstanceLayer } from "./instances";
import { glslColor, HEADER, type FrameUniforms } from "./shared";

/** Radius of the badge that marks this Mac, in CSS pixels. */
export const ORIGIN_RADIUS = 17;

const KIND = { dot: 0, origin: 1 } as const;

/** Places and the origin, in one draw call. The origin comes last, on top. */
export class MarkerLayer extends InstanceLayer {
  private origin: { axis: Vec3; neutral: boolean } | null = null;

  constructor(uniforms: FrameUniforms, capacity: number) {
    super(
      [
        {
          corners: [-1, -1, 1, -1, -1, 1, 1, 1],
          index: [0, 1, 2, 2, 1, 3],
          material: markerMaterial({ ...uniforms }),
          renderOrder: 4,
        },
      ],
      [
        { name: "aCentre", size: 4 },
        { name: "aNormal", size: 4 },
        { name: "aState", size: 2 },
        { name: "aColor", size: 3 },
      ],
      capacity + 1,
    );
  }

  setOrigin(frame: OriginFrame): void {
    this.origin = frame;
  }

  /** `radius` is in CSS pixels. `focus` is 0 dimmed, 1 normal, 2 selected. */
  write(
    index: number,
    place: Vec3,
    radius: number,
    presence: number,
    focus: number,
    color: Rgb,
  ): void {
    const size = radius * dotSize(presence) * dotScale(focus);
    let at = this.put(index, place, 1, size, KIND.dot);
    const { data } = this;
    data[at++] = focus;
    data[at++] = presence;
    data[at++] = color[0];
    data[at++] = color[1];
    data[at] = color[2];
  }

  clear(index: number): void {
    this.data[this.offset(index) + 3] = 0;
  }

  reservePlaces(count: number): void {
    this.reserve(count + 1);
  }

  commitPlaces(count: number): void {
    if (this.origin) {
      const { axis, neutral } = this.origin;
      const height = neutral ? 1 + HUB_LIFT : 1;
      this.put(count, axis, height, ORIGIN_RADIUS, KIND.origin);
    } else {
      this.clear(count);
    }
    this.commit(count + 1);
  }

  /** Returns where the rest of the instance goes. */
  private put(
    index: number,
    normal: Vec3,
    height: number,
    size: number,
    kind: number,
  ): number {
    const { data } = this;
    let at = this.offset(index);
    data[at++] = normal.x * height;
    data[at++] = normal.y * height;
    data[at++] = normal.z * height;
    data[at++] = size;
    data[at++] = normal.x;
    data[at++] = normal.y;
    data[at++] = normal.z;
    data[at++] = kind;
    return at;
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
      in vec2 aState;    // focus, presence
      in vec3 aColor;
      out vec2 vLocal;
      out vec3 vPoint;
      flat out vec4 vSize;   // kind; radius; focus; presence
      flat out vec3 vColor;

      void main() {
        vec3 centre = aCentre.xyz;
        vec4 clip = uMatrix * vec4(centre, 1.0);
        float perUnit = uLens.z / clip.w;
        float height = length(centre);
        // Dots shrink away as the ground they are on turns out of sight.
        float facing = dot(aNormal.xyz, normalize(uEye - centre));
        float shown = height > 1.01 ? 1.0 : smoothstep(0.0, 0.13, facing);
        float radius = aCentre.w * shown * (aNormal.w > 0.5 ? 1.0 : uGlobe.y);
        vSize = vec4(aNormal.w, radius, aState);
        vColor = aColor;
        vLocal = aCorner * (3.2 * radius + 3.0);
        vPoint = centre + (uRight * vLocal.x + uUp * vLocal.y) / perUnit;
        gl_Position = radius > 0.0
          ? fromPixels(toPixels(clip) + vLocal)
          : vec4(2.0, 2.0, 2.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      ${HEADER}
      in vec2 vLocal;
      in vec3 vPoint;
      flat in vec4 vSize;
      flat in vec3 vColor;
      out vec4 outColor;

      const vec3 BADGE = ${glslColor(COLORS.text)};
      const vec3 GLYPH = ${glslColor(COLORS.panel)};

      float box(vec2 p, vec2 size, float corner) {
        vec2 q = abs(p) - size + corner;
        return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - corner;
      }

      /** A dot in a soft light of its colour. A ring runs out as it arrives. */
      vec4 place() {
        float r = vSize.y;
        float shown = min(vSize.z, 1.0);
        float hot = max(vSize.z - 1.0, 0.0);
        float away = length(vLocal);
        float glow = 1.0 - smoothstep(r, 3.0 * r, away);
        vec4 color = vec4(vColor, 1.0) * glow * glow * 0.32 * shown;
        float wave = abs(away - r * (1.0 + 2.0 * vSize.w)) - 0.6;
        color = over(color, vColor, fill(wave) * (1.0 - vSize.w));
        color = over(color, INK, 0.75 * fill(away - r - 1.0));
        color = over(color, WHITE, hot * fill(away - r - 2.0));
        color = over(color, vColor, fill(away - r));
        color = over(color, WHITE, 0.9 * fill(away - 0.36 * r));
        return color * mix(0.4, 1.0, shown);
      }

      /** A laptop on a round badge. */
      vec4 origin() {
        float r = vSize.y;
        float s = r / ${ORIGIN_RADIUS.toFixed(1)};
        vec2 p = vLocal / s;
        #define F(D) fill((D) * s)
        float away = length(vLocal);
        float glow = 1.0 - smoothstep(r, 1.9 * r, away);
        vec4 color = vec4(BADGE, 1.0) * glow * glow * 0.3;
        color = over(color, BADGE, fill(away - r));
        float lid = box(p - vec2(0.0, 1.6), vec2(7.2, 5.2), 1.6);
        color = over(color, GLYPH, F(lid));
        color = over(color, BADGE, F(lid + 1.6));
        color = over(color, GLYPH, F(box(p - vec2(0.0, -5.6), vec2(9.6, 1.0), 1.0)));
        return color * inSight(vPoint);
        #undef F
      }

      void main() {
        outColor = (vSize.x < 0.5 ? place() : origin()) * uReveal;
      }
    `,
  });
