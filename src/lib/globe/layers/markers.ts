import {
  CustomBlending,
  DoubleSide,
  GLSL3,
  OneFactor,
  OneMinusSrcAlphaFactor,
  RawShaderMaterial,
} from "three";
import { HUB_LIFT, HUB_RING, type OriginFrame } from "../arc";
import { clamp } from "../easing";
import type { Vec3 } from "../geo";
import { PIN_GLSL, dropAt, pinScale, stemOf, type Drop } from "../pin";
import { blend, COLORS, type Rgb } from "../style";
import { InstanceLayer } from "./instances";
import { glslColor, HEADER, type FrameUniforms } from "./shared";

/** Size of the hub's drawing where one Earth radius is this many pixels. */
export const hubSize = (perUnit: number): number =>
  clamp((HUB_RING * perUnit) / 30, 0.7, 1.8);

const KIND = { pin: 0, house: 1, hub: 2 } as const;

/** Map pins and the origin, in one draw call. The origin comes last, on top. */
export class MarkerLayer extends InstanceLayer {
  private readonly drop: Drop = { lift: 0, squash: 1, size: 1 };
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
        { name: "aState", size: 4 },
        { name: "aColor", size: 4 },
      ],
      capacity + 1,
    );
  }

  setOrigin(frame: OriginFrame): void {
    this.origin = frame;
  }

  /**
   * `radius` is that of the head, in CSS pixels. `focus` is 0 dimmed, 1 normal,
   * 2 selected.
   */
  write(
    index: number,
    place: Vec3,
    radius: number,
    presence: number,
    focus: number,
    color: Rgb,
  ): void {
    const { drop } = this;
    dropAt(presence, drop);
    const head = radius * drop.size * pinScale(focus);
    const stem = stemOf(radius) === 0 ? 0 : (stemOf(radius) / radius) * head;
    const lift = drop.lift * (24 + 2 * radius);
    this.put(index, place, 1, head, KIND.pin);
    const at = this.offset(index) + 8;
    const { data } = this;
    data[at] = focus;
    data[at + 1] = lift;
    data[at + 2] = drop.squash;
    data[at + 3] = stem;
    data[at + 4] = color[0];
    data[at + 5] = color[1];
    data[at + 6] = color[2];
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
      if (neutral) this.put(count, axis, 1 + HUB_LIFT, 1, KIND.hub);
      else this.put(count, axis, 1, 1, KIND.house);
    } else {
      this.clear(count);
    }
    this.commit(count + 1);
  }

  private put(
    index: number,
    normal: Vec3,
    height: number,
    size: number,
    kind: number,
  ): void {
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
    data[at] = 1;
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
      ${PIN_GLSL}
      in vec2 aCorner;
      in vec4 aCentre;   // point, size
      in vec4 aNormal;   // normal, kind
      in vec4 aState;    // focus, lift, squash, stem
      in vec4 aColor;
      out vec2 vLocal;
      out vec3 vPoint;
      flat out float vKind;
      flat out vec4 vSize;   // head or scale; stem or ring; lift or tilt; squash
      flat out vec4 vColor;  // colour, focus

      void main() {
        vec3 centre = aCentre.xyz;
        vec3 normal = aNormal.xyz;
        float facing = dot(normal, normalize(uEye - centre));
        vec4 clip = uMatrix * vec4(centre, 1.0);
        float perUnit = uLens.z / clip.w;
        vKind = aNormal.w;
        vColor = vec4(aColor.rgb, aState.x);

        vec2 up = vec2(0.0, 1.0);
        vec2 low;
        vec2 high;
        bool there = aCentre.w > 0.0;
        if (vKind > 1.5) {
          float ring = ${HUB_RING} * perUnit;
          float scale = clamp(ring / 30.0, 0.7, 1.8);
          float tilt = max(0.34, abs(facing));
          vSize = vec4(scale, ring * 1.16 + 3.0, tilt, 1.0);
          float side = max(vSize.y, 34.0 * scale) + 5.0;
          low = vec2(-side, -vSize.y * tilt - 14.0 * scale);
          high = vec2(side, max(vSize.y * tilt, 52.0 * scale) + 5.0);
        } else {
          // Pins shrink away as the ground they stand on turns out of sight.
          float shown = smoothstep(0.0, 0.13, facing);
          there = there && shown > 0.0;
          up = pinUp(normal);
          if (vKind > 0.5) {
            float scale = 1.12 * clamp(sqrt(uGlobe.x / 340.0), 0.8, 1.6) * shown;
            vSize = vec4(scale, 0.0, 0.0, 1.0);
            low = vec2(-23.0, -9.0) * scale - 2.0;
            high = vec2(23.0, 39.0) * scale + 2.0;
          } else {
            float grow = shown * uGlobe.z;
            float head = aCentre.w * grow;
            vSize = vec4(head, aState.w * grow, aState.y * uGlobe.z, aState.z);
            low = vec2(-1.35 * head - 5.0, -1.35 * head - 5.0);
            high = vec2(1.35 * head + 5.0, vSize.y + vSize.z + 1.35 * head + 5.0);
          }
        }
        vLocal = mix(low, high, 0.5 * aCorner + 0.5);
        vec2 across = vec2(up.y, -up.x);
        vec2 pixels = toPixels(clip) + across * vLocal.x + up * vLocal.y;
        vPoint = centre + (uRight * vLocal.x + uUp * vLocal.y) / perUnit;
        gl_Position = there ? fromPixels(pixels) : vec4(2.0, 2.0, 2.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      ${HEADER}
      in vec2 vLocal;
      in vec3 vPoint;
      flat in float vKind;
      flat in vec4 vSize;
      flat in vec4 vColor;
      out vec4 outColor;

      const vec3 PAD = ${glslColor(COLORS.line)};
      const vec3 PAD_SIDE = ${glslColor(COLORS.panelRaised)};
      const vec3 PAD_LIGHT = ${glslColor(blend(COLORS.line, COLORS.textSoft, 0.4))};
      const vec3 SHELL = ${glslColor(blend(COLORS.text, COLORS.textSoft, 0.25))};
      const vec3 SHELL_SHADE = ${glslColor(blend(COLORS.textSoft, COLORS.line, 0.18))};
      const vec3 SCREEN = ${glslColor(COLORS.outgoing)};
      const vec3 ROOF = ${glslColor(COLORS.action)};
      const vec3 DOOR = ${glslColor(COLORS.notice)};

      float box(vec2 p, vec2 size, float corner) {
        vec2 q = abs(p) - size + corner;
        return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - corner;
      }
      float ellipse(vec2 p, vec2 r) {
        float a = length(p / r);
        return a * (a - 1.0) / max(length(p / (r * r)), 1e-4);
      }
      /** Around the origin, a wide below and b above, on each side. */
      float trapezoid(vec2 p, float a, float b, float h) {
        p.x = abs(p.x);
        return max(abs(p.y) - h, dot(p - vec2(a, -h), normalize(vec2(2.0 * h, a - b))));
      }
      /** A circle of radius r at height h, drawn out to a point at the origin. */
      float drop(vec2 p, float r, float h) {
        float TIP = 0.14 * r + min(0.5, 0.1 * r);
        p.y -= TIP;
        h -= TIP;
        p.x = abs(p.x);
        float b = (TIP - r) / h;
        float a = sqrt(max(0.0, 1.0 - b * b));
        float k = dot(p, vec2(-b, a));
        if (k < 0.0) return length(p) - TIP;
        if (k > a * h) return length(p - vec2(0.0, h)) - r;
        return dot(p, vec2(a, b)) - TIP;
      }
      /** A shape with an ink line around it. */
      vec4 inked(vec4 below, float d, float line, vec3 color) {
        return over(over(below, INK, fill(d - line)), color, fill(d));
      }

      vec4 pin() {
        float r = vSize.x;
        float stem = vSize.y;
        float lift = vSize.z;
        float shown = min(vColor.a, 1.0);
        // Everything shrinks with the pin, so nothing is left of it at the horizon.
        float line = min(0.26 * r, 2.0) * mix(0.6, 1.0, shown);
        vec4 color = vec4(0.0);

        float away = lift / (lift + 20.0);
        float ground = ellipse(vLocal, r * vec2(1.0, 0.42) * (1.0 - 0.5 * away) + min(1.0, 0.2 * r));
        color = over(color, INK, 0.32 * fill(ground));

        vec2 p = vLocal - vec2(0.0, lift);
        p *= vec2(1.0 / vSize.w, vSize.w);
        float d = stem > 0.0 ? drop(p, r, stem) : length(p) - r;
        float rim = 1.8 * smoothstep(1.7, 2.0, vColor.a);
        color = over(color, WHITE, fill(d - line - rim) * step(0.01, rim));
        vec3 shade = mix(vColor.rgb, INK, 0.24);
        vec2 q = p - vec2(0.0, stem);
        vec3 body = mix(shade, vColor.rgb, fill(length(q - vec2(-0.3, 0.32) * r) - 1.12 * r));
        if (stem > 0.0) body = mix(body, WHITE, fill(length(q) - 0.42 * r));
        color = inked(color, d, line, body);
        return color * mix(0.5, 1.0, shown);
      }

      vec4 house() {
        float s = vSize.x;
        vec2 p = vLocal / s;
        // Distances are in units of the drawing, so ink keeps its proportion.
        #define F(D) fill((D) * s)
        const float LINE = 1.9;
        vec4 color = over(vec4(0.0), INK, 0.32 * F(ellipse(p, vec2(17.0, 6.0))));
        float chimney = box(p - vec2(7.6, 24.0), vec2(2.4, 5.5), 0.8);
        color = over(over(color, INK, F(chimney - LINE)), SHELL_SHADE, F(chimney));
        float walls = box(p - vec2(0.0, 9.0), vec2(10.5, 9.0), 1.6);
        color = over(color, INK, F(walls - LINE));
        color = over(color, p.x > 4.5 ? SHELL_SHADE : SHELL, F(walls));
        float door = max(box(p - vec2(-1.5, 4.0), vec2(3.0, 7.0), 3.0), -p.y);
        color = over(over(color, INK, F(door - 1.2) * F(walls)), DOOR, F(door));
        vec2 q = vec2(abs(p.x), p.y - 16.0);
        float roof = max(dot(q - vec2(0.0, 13.0), vec2(0.66, 0.75)), -q.y) - 1.5;
        color = over(over(color, INK, F(roof - LINE)), ROOF, F(roof));
        float light = max(max(abs(q.y - 3.0) - 0.9, roof + 2.6), p.x);
        return over(color, WHITE, 0.55 * F(light));
        #undef F
      }

      vec4 hub() {
        float s = vSize.x;
        vec2 p = vLocal / s;
        #define F(D) fill((D) * s)
        const float LINE = 2.0;

        // The pad it hovers on. Its edge is as wide as the ring of arcs.
        vec2 pad = vec2(vSize.y, vSize.y * vSize.z) / s;
        float top = ellipse(p, pad);
        float under = ellipse(p + vec2(0.0, 6.5), pad);
        float thick = min(min(top, under), box(p + vec2(0.0, 3.25), vec2(pad.x, 3.25), 0.0));
        vec4 color = over(vec4(0.0), INK, F(thick - LINE));
        color = over(color, PAD_SIDE, F(thick));
        color = over(color, PAD_LIGHT, F(top));
        color = over(color, PAD, F(ellipse(p, pad - 3.2)));

        // The laptop, seen from the front and a little from above.
        color = over(color, INK, 0.35 * F(ellipse(p - vec2(0.0, 1.0), vec2(30.0, 7.0))));
        float lid = box(p - vec2(0.0, 28.0), vec2(22.0, 16.5), 5.0);
        color = over(over(color, INK, F(lid - LINE)), SHELL, F(lid));
        float glass = box(p - vec2(0.0, 28.5), vec2(18.3, 12.6), 2.8);
        color = over(color, INK, F(glass - 0.9));
        vec3 lit = mix(SCREEN, WHITE, 0.45 * F(abs(dot(p - vec2(-9.0, 28.0), vec2(0.88, 0.47))) - 3.2));
        color = over(color, lit, F(glass));
        vec2 e = vec2(abs(p.x), p.y);
        color = over(color, INK, F(ellipse(e - vec2(6.2, 31.4), vec2(1.9, 2.7))));
        vec2 m = e - vec2(0.0, 28.4);
        float mouth = m.y < -1.6 ? abs(length(m) - 5.4) : length(m - vec2(5.15, -1.6));
        color = over(color, INK, F(mouth - 1.05));
        color = over(color, ROOF, 0.75 * F(ellipse(e - vec2(11.6, 27.4), vec2(2.3, 1.6))));

        float deck = trapezoid(p - vec2(0.0, 6.2), 28.5, 23.0, 4.6) - 1.2;
        color = over(over(color, INK, F(deck - LINE)), SHELL, F(deck));
        color = over(color, SHELL_SHADE, F(max(deck, p.y - 3.6)));
        color = over(color, SHELL_SHADE, F(trapezoid(p - vec2(0.0, 7.6), 19.5, 18.5, 1.7) - 0.6));
        return color * inSight(vPoint);
        #undef F
      }

      void main() {
        vec4 color = vKind < 0.5 ? pin() : vKind < 1.5 ? house() : hub();
        outColor = color * uReveal;
      }
    `,
  });
