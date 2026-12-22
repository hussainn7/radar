import {
  CustomBlending,
  DoubleSide,
  GLSL3,
  OneFactor,
  OneMinusSrcAlphaFactor,
  RawShaderMaterial,
} from "three";
import type { Direction } from "../../ipc/generated/Direction";
import { ARC_GLSL, type ArcCurve, type OriginFrame } from "../arc";
import { COLORS } from "../style";
import { InstanceLayer } from "./instances";
import { glslColor, HEADER, type FrameUniforms } from "./shared";

const SEGMENTS = 80;

/** The flow repeats after this long, so its phase never loses precision. */
export const FLOW_PERIOD_MS = 240_000;
/** Travel in Earth radii per second. */
const SPEED = 0.3;
/** Length of the tail behind a head, in Earth radii. */
const TAIL = 0.62;
/** Pause between two heads, as a share of the arc. */
const REST = 0.35;

const DIRECTION_CODE: Record<Direction, number> = {
  outgoing: 0,
  incoming: 1,
  unknown: 2,
};

export interface ArcInstance {
  curve: ArcCurve;
  direction: Direction;
  /** Line width in CSS pixels. */
  width: number;
  /** 0 to 1, where in its cycle this arc starts. */
  seed: number;
  presence: number;
  /** 0 is dimmed, 1 is normal, 2 is selected. */
  focus: number;
}

export class ArcLayer extends InstanceLayer {
  private readonly own: {
    uAxis: { value: OriginFrame["axis"] };
    uLift: { value: number };
    uSpread: { value: number };
    uFlow: { value: number };
    uStatic: { value: number };
    uGrown: { value: number };
  };

  constructor(uniforms: FrameUniforms, capacity: number) {
    const own = {
      uAxis: { value: { x: 0, y: 1, z: 0 } },
      uLift: { value: 0 },
      uSpread: { value: 0 },
      uFlow: { value: 0 },
      uStatic: { value: 0 },
      uGrown: { value: 1 },
    };
    super(
      strip(SEGMENTS),
      [
        { name: "aPlane", size: 4 },
        { name: "aShape", size: 4 },
        { name: "aState", size: 4 },
      ],
      arcMaterial({ ...uniforms, ...own }),
      capacity,
      2,
    );
    this.own = own;
  }

  setOrigin(frame: OriginFrame): void {
    this.own.uAxis.value = frame.axis;
    this.own.uLift.value = frame.lift;
    this.own.uSpread.value = frame.spread;
  }

  /** `flowMs` moves the heads. `still` shows direction without movement. */
  setFlow(flowMs: number, still: boolean): void {
    this.own.uFlow.value = (flowMs % FLOW_PERIOD_MS) / FLOW_PERIOD_MS;
    this.own.uStatic.value = still ? 1 : 0;
  }

  /** 0 to 1: scales every presence, to let all arcs grow from a new origin. */
  setGrown(grown: number): void {
    this.own.uGrown.value = grown;
  }

  write(index: number, arc: ArcInstance): void {
    const { data } = this;
    const { curve } = arc;
    let at = this.offset(index);
    data[at++] = curve.tangent.x;
    data[at++] = curve.tangent.y;
    data[at++] = curve.tangent.z;
    data[at++] = curve.angle;
    data[at++] = curve.height;
    data[at++] = curve.bow;
    data[at++] = arc.width;
    data[at++] = arc.seed;
    data[at++] = arc.presence;
    data[at++] = arc.focus;
    data[at++] = DIRECTION_CODE[arc.direction];
    data[at] = cyclesPerPeriod(curve);
  }

  clear(index: number): void {
    this.data[this.offset(index) + 8] = 0;
  }
}

/** A whole number, so that the flow repeats without a jump. */
function cyclesPerPeriod(curve: ArcCurve): number {
  const length = arcLength(curve.angle, curve.height);
  const cycle = 1 + tailShare(length) + REST;
  const ms = ((cycle * length) / SPEED) * 1000;
  return Math.max(1, Math.round(FLOW_PERIOD_MS / ms));
}

const arcLength = (angle: number, height: number): number =>
  Math.max(0.22, angle * (1 + 0.6 * height));
const tailShare = (length: number): number => Math.min(0.6, TAIL / length);

function strip(segments: number): { corners: number[]; index: number[] } {
  const corners: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= segments; i++) {
    corners.push(i / segments, -1, i / segments, 1);
    if (i === segments) break;
    const v = i * 2;
    index.push(v, v + 2, v + 1, v + 1, v + 2, v + 3);
  }
  return { corners, index };
}

const arcMaterial = (uniforms: RawShaderMaterial["uniforms"]) =>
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
      ${ARC_GLSL}
      in vec2 aCorner;
      in vec4 aPlane;   // tangent, angle
      in vec4 aShape;   // height, bow, width, seed
      in vec4 aState;   // presence, focus, direction, cycles
      uniform float uGrown;
      uniform float uStatic;
      out float vTravel;
      out float vAcross;
      out vec3 vPoint;
      flat out vec4 vShape;
      flat out vec4 vState;

      vec3 at(float t) {
        return arcPoint(aPlane.xyz, aPlane.w, aShape.x, aShape.y, t);
      }

      void main() {
        float presence = aState.x * uGrown;
        bool incoming = aState.z > 0.5 && aState.z < 1.5;
        // An arc grows out of the end it comes from, and shrinks back to it.
        float grown = uStatic > 0.5 ? 1.0 : 1.0 - pow(1.0 - presence, 2.0);
        float travel = aCorner.x * grown;
        float t = incoming ? 1.0 - travel : travel;

        vec3 p = at(t);
        float ahead = 0.004;
        vec2 before = toPixels(uMatrix * vec4(at(max(0.0, t - ahead)), 1.0));
        vec2 after = toPixels(uMatrix * vec4(at(min(1.0, t + ahead)), 1.0));
        vec2 along = after - before;
        float size = length(along);
        along = size > 1e-4 ? along / size : vec2(1.0, 0.0);

        float reach = 0.5 * (aShape.z + 2.0) + 1.0 / uPixelRatio;
        vTravel = travel;
        vAcross = aCorner.y * reach;
        vPoint = p;
        vShape = vec4(max(0.22, aPlane.w * (1.0 + 0.6 * aShape.x)), aShape.y, aShape.z, aShape.w);
        vState = vec4(presence, aState.yzw);
        gl_Position = presence > 0.0
          ? fromPixels(toPixels(uMatrix * vec4(p, 1.0)) + vec2(-along.y, along.x) * vAcross)
          : vec4(2.0, 2.0, 2.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      ${HEADER}
      uniform float uFlow;
      uniform float uStatic;
      in float vTravel;
      in float vAcross;
      in vec3 vPoint;
      flat in vec4 vShape;   // length, bow, width, seed
      flat in vec4 vState;   // presence, focus, direction, cycles
      out vec4 outColor;

      const vec3 OUTGOING = ${glslColor(COLORS.outgoing)};
      const vec3 INCOMING = ${glslColor(COLORS.incoming)};
      const vec3 UNKNOWN = ${glslColor(COLORS.unknown)};

      void main() {
        float seen = inSight(vPoint);
        if (seen <= 0.0) discard;

        float focus = vState.y;
        float shown = min(focus, 1.0);
        float hot = max(focus - 1.0, 0.0);
        bool known = vState.z < 1.5;
        vec3 color = vState.z < 0.5 ? OUTGOING : known ? INCOMING : UNKNOWN;

        float width = vShape.z;
        // Amber needs more ink than cyan to look equally strong on black.
        float strength = vState.z > 0.5 && known ? 0.6 : 0.48;
        float halfWidth = 0.5 * width * 0.78;
        if (!known) {
          strength = 0.5;
        } else if (uStatic > 0.5) {
          float toward = vTravel * vTravel;
          strength = mix(0.2, 1.0, toward);
          halfWidth = 0.5 * width * mix(0.6, 1.5, toward);
        } else {
          float tail = min(0.6, ${TAIL} / vShape.x);
          float cycle = 1.0 + tail + ${REST};
          float head = fract(uFlow * vState.w + vShape.w) * cycle;
          float behind = head - vTravel;
          float edge = fwidth(vTravel);
          float energy = behind > 0.0 ? pow(max(0.0, 1.0 - behind / tail), 1.6) : 0.0;
          // A short point at the front, a long taper behind.
          energy *= smoothstep(0.0, 5.0 * uPixelRatio * edge, behind);
          strength = mix(strength, 1.0, energy);
          halfWidth += 0.5 * (0.35 * width + 0.7) * energy;
          color = mix(color, vec3(1.0), 0.22 * energy);
        }
        strength = mix(strength, max(strength, 0.85), hot);
        halfWidth += 0.3 * hot;

        // Nearer is stronger. The far shoulder of an arc recedes.
        float near = dot(vPoint, -uForward);
        strength *= mix(0.34, 1.0, smoothstep(-0.75, 0.55, near));
        strength *= mix(0.1, 1.0, shown);
        strength *= smoothstep(0.0, 0.7, vState.x) * uReveal * seen;

        float feather = 0.5 / uPixelRatio;
        float cover = 1.0 - smoothstep(halfWidth - feather, halfWidth + feather, abs(vAcross));
        float alpha = cover * strength;
        outColor = vec4(color * alpha, alpha);
      }
    `,
  });
