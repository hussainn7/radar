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
import { COLORS, type Rgb } from "../style";
import { InstanceLayer } from "./instances";
import { glslColor, HEADER, type FrameUniforms } from "./shared";

const SEGMENTS = 80;

/** The flow repeats after this long, so its phase never loses precision. */
export const FLOW_PERIOD_MS = 240_000;
/** Travel in Earth radii per second. */
const SPEED = 0.34;
/** Balls that hop along together, the first one largest. */
const BALLS = 3;
/** From one ball to the next, and from one hop to the next, in Earth radii. */
const FOLLOW = 0.052;
const HOP = 0.2;
/** Pause between two groups, in Earth radii. */
const REST = 0.5;
/** Arcs longer than this carry two groups. */
const LONG = 1.5;

const DIRECTION_CODE: Record<Direction, number> = {
  outgoing: 0,
  incoming: 1,
  unknown: 2,
};

export interface ArcInstance {
  curve: ArcCurve;
  direction: Direction;
  color: Rgb;
  /** Of the ribbon without its casing, in CSS pixels. */
  width: number;
  /** 0 to 1, where in its cycle this arc starts. */
  seed: number;
  presence: number;
  /** 0 is dimmed, 1 is normal, 2 is selected. */
  focus: number;
}

/** Fields of an instance, for reading it back. */
export const ARC_FIELD = { presence: 8, focus: 9, color: 12 } as const;

/** Ribbons, and in a second draw call the balls that hop along them. */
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
    const all = { ...uniforms, ...own };
    super(
      [
        { ...strip(SEGMENTS), material: ribbonMaterial(all), renderOrder: 2 },
        { ...quads(2 * BALLS), material: ballMaterial(all), renderOrder: 3 },
      ],
      [
        { name: "aPlane", size: 4 },
        { name: "aShape", size: 4 },
        { name: "aState", size: 4 },
        { name: "aColor", size: 4 },
      ],
      capacity,
    );
    this.own = own;
  }

  setOrigin(frame: OriginFrame): void {
    this.own.uAxis.value = frame.axis;
    this.own.uLift.value = frame.lift;
    this.own.uSpread.value = frame.spread;
  }

  /** `flowMs` moves the balls. `still` shows arrowheads in their place. */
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
    const { curve, color } = arc;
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
    data[at++] = cyclesPerPeriod(curve);
    data[at++] = color[0];
    data[at++] = color[1];
    data[at++] = color[2];
    data[at] = arcLength(curve);
  }

  clear(index: number): void {
    this.data[this.offset(index) + ARC_FIELD.presence] = 0;
  }
}

/** Roughly, in Earth radii. */
const arcLength = ({ angle, height }: ArcCurve): number =>
  Math.max(0.22, angle * (1 + 0.6 * height));

/** A whole number, so that the flow repeats without a jump. */
function cyclesPerPeriod(curve: ArcCurve): number {
  const length = arcLength(curve);
  const groups = length > LONG ? 2 : 1;
  const way = Math.max(length + BALLS * FOLLOW, groups * REST) + REST;
  return Math.max(1, Math.round((FLOW_PERIOD_MS / 1000) * (SPEED / way)));
}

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

/** Several squares per instance. The second value also carries the number. */
function quads(count: number): { corners: number[]; index: number[] } {
  const corners: number[] = [];
  const index: number[] = [];
  for (let i = 0; i < count; i++) {
    const [low, high] = [4 * i - 1, 4 * i + 1];
    corners.push(-1, low, 1, low, -1, high, 1, high);
    index.push(...[0, 1, 2, 2, 1, 3].map((v) => 4 * i + v));
  }
  return { corners, index };
}

const material = (
  uniforms: RawShaderMaterial["uniforms"],
  vertexShader: string,
  fragmentShader: string,
) =>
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
    vertexShader: HEADER + ARC_GLSL + ARC_INPUT + vertexShader,
    fragmentShader: HEADER + fragmentShader,
  });

const ARC_INPUT = /* glsl */ `
  in vec2 aCorner;
  in vec4 aPlane;   // tangent, angle
  in vec4 aShape;   // height, bow, width, seed
  in vec4 aState;   // presence, focus, direction, cycles
  in vec4 aColor;   // colour, length
  uniform float uGrown;
  uniform float uStatic;

  bool incoming() { return aState.z > 0.5 && aState.z < 1.5; }

  /** How much of the arc there is. It grows out of the end it comes from. */
  float grownTo() {
    float presence = aState.x * uGrown;
    return uStatic > 0.5 ? 1.0 : 1.0 - (1.0 - presence) * (1.0 - presence);
  }

  /** The point after a share of the way, in the direction of travel. */
  vec3 at(float travel) {
    float t = clamp(travel, 0.0, 1.0);
    return arcPoint(
      aPlane.xyz, aPlane.w, aShape.x, aShape.y, incoming() ? 1.0 - t : t
    );
  }
  vec2 seenAt(float travel) { return toPixels(uMatrix * vec4(at(travel), 1.0)); }

  vec2 headingAt(float travel) {
    vec2 along = seenAt(travel + 0.004) - seenAt(travel - 0.004);
    float size = length(along);
    return size > 1e-4 ? along / size : vec2(1.0, 0.0);
  }

  /** Emphasis changes the width as well. */
  float widthNow() {
    float shown = min(aState.y, 1.0);
    float hot = max(aState.y - 1.0, 0.0);
    return uGlobe.z * aShape.z * mix(0.5, 1.0, shown) * (1.0 + 0.35 * hot);
  }
  float casingNow() {
    return clamp(aShape.z * 0.42, 0.6, 1.9) * smoothstep(0.1, 0.6, aState.y);
  }
`;

const ribbonMaterial = (uniforms: RawShaderMaterial["uniforms"]) =>
  material(
    uniforms,
    /* glsl */ `
      out float vAcross;
      out vec2 vEnds;
      out float vAlong;
      out float vSheen;
      out vec3 vPoint;
      flat out vec4 vLine;    // half width, casing, white rim, dash period
      flat out vec4 vColor;   // colour, strength
      flat out vec2 vDirection;

      void main() {
        float presence = aState.x * uGrown;
        float grown = grownTo();
        float travel = aCorner.x * grown;
        vec3 p = at(travel);
        vec2 here = toPixels(uMatrix * vec4(p, 1.0));
        vec2 along = headingAt(travel);
        vec2 across = vec2(-along.y, along.x);

        float rim = 1.7 * smoothstep(1.7, 2.0, aState.y);
        float halfWidth = 0.5 * widthNow();
        float reach = halfWidth + casingNow() + rim + 1.0 / uPixelRatio;
        float cap = aCorner.x <= 0.0 ? -1.0 : aCorner.x >= 1.0 ? 1.0 : 0.0;
        vAcross = aCorner.y * reach;
        // The round ends stop where the pins stand, not behind them.
        vEnds = halfWidth + casingNow() + vec2(
          cap < 0.0 ? reach : -distance(here, seenAt(0.0)),
          cap > 0.0 ? reach : -distance(here, seenAt(grown))
        );
        vPoint = p;
        // Which side of the ribbon catches the light.
        vSheen = dot(across, normalize(vec2(-0.5, 0.86)));

        float period = aColor.w / max(1.0, floor(aColor.w / 0.105 + 0.5));
        vAlong = travel * aColor.w;
        vLine = vec4(halfWidth, casingNow(), rim, period);
        float shown = min(aState.y, 1.0);
        vColor = vec4(aColor.rgb, mix(0.42, 1.0, shown) * smoothstep(0.0, 0.12, presence));
        vDirection = vec2(aState.z, shown);
        gl_Position = presence > 0.0
          ? fromPixels(here + along * cap * reach + across * vAcross)
          : vec4(2.0, 2.0, 2.0, 1.0);
      }
    `,
    /* glsl */ `
      in float vAcross;
      in vec2 vEnds;
      in float vAlong;
      in float vSheen;
      in vec3 vPoint;
      flat in vec4 vLine;
      flat in vec4 vColor;
      flat in vec2 vDirection;
      out vec4 outColor;

      const vec3 SKY = ${glslColor(COLORS.sky)};

      void main() {
        float seen = inSight(vPoint);
        if (seen <= 0.0) discard;
        float halfWidth = vLine.x;

        // Distance to the line in the middle, with round ends.
        float beyond = max(0.0, max(vEnds.x, vEnds.y));
        float pixel = length(vec2(dFdx(vAlong), dFdy(vAlong))) * uPixelRatio;
        if (vDirection.x > 1.5) {
          float a = abs(fract(vAlong / vLine.w) - 0.5) * vLine.w / max(pixel, 1e-5);
          float dash = 0.5 * vLine.w / max(pixel, 1e-5) - 0.8 * halfWidth - vLine.y - 1.6;
          beyond = max(beyond, a - max(0.0, dash - halfWidth));
        }
        float d = length(vec2(max(0.0, beyond), vAcross)) - halfWidth;

        vec3 color = vColor.rgb;
        // A strip of light along the upper side makes the ribbon round.
        float side = vAcross * sign(vSheen) / halfWidth;
        float sheen = fill(abs(side - 0.4) * halfWidth - 0.2 * halfWidth);
        color = mix(color, WHITE, 0.45 * sheen * smoothstep(0.1, 0.5, abs(vSheen)) * vDirection.y);
        // The far shoulder of an arc recedes into the sky.
        float far = smoothstep(0.05, 0.75, dot(vPoint, uForward));
        color = mix(color, SKY, 0.5 * far);

        vec3 painted = mix(INK, color, fill(d));
        // Without a rim its white must not bleed into the edge.
        painted = mix(painted, WHITE, (1.0 - fill(d - vLine.y)) * min(vLine.z, 1.0));
        float alpha = fill(d - vLine.y - vLine.z) * vColor.a * uReveal * seen;
        outColor = vec4(painted * alpha, alpha);
      }
    `,
  );

const ballMaterial = (uniforms: RawShaderMaterial["uniforms"]) =>
  material(
    uniforms,
    /* glsl */ `
      uniform float uFlow;
      out vec2 vLocal;
      flat out vec4 vBall;    // radius, casing, arrow, strength
      flat out vec3 vColor;

      void main() {
        float number = floor((aCorner.y + 2.0) / 4.0);
        vec2 corner = vec2(aCorner.x, aCorner.y - 4.0 * number);
        float group = floor(number / ${BALLS}.0);
        float ball = number - ${BALLS}.0 * group;
        float len = aColor.w;
        bool wide = len > ${LONG};
        bool arrow = uStatic > 0.5;

        // The way includes the pause, so the groups come at even intervals.
        float groups = wide ? 2.0 : 1.0;
        float way = max(len + ${(BALLS * FOLLOW).toFixed(3)}, groups * ${REST}) + ${REST};
        float travel = fract(uFlow * aState.w + aShape.w + 0.5 * group) * way / len
          - ball * ${FOLLOW} / len;
        // Not side by side on neighbouring arcs.
        if (arrow) travel = (wide ? 0.3 + 0.38 * group : 0.52) + 0.32 * (aShape.w - 0.5);

        float grown = grownTo();
        float ends = min(travel, grown - travel) * len;
        bool shown = aState.z < 1.5 && ends > 0.0
          && (group < 0.5 || wide) && (ball < 0.5 || (!arrow && aShape.z > 2.6));
        vec3 p = at(travel);
        float width = widthNow();
        float size = arrow
          ? 0.9 * width + 1.6
          : (0.5 * width + 1.7) * (1.0 - 0.21 * ball);
        // Balls pop out of one end and into the other.
        size *= arrow ? 1.0 : smoothstep(0.0, 0.07, ends);
        size *= smoothstep(0.45, 1.0, aState.y) * smoothstep(0.0, 0.5, aState.x * uGrown);

        vec2 along = headingAt(travel);
        vec2 outward = vec2(-along.y, along.x);
        vec2 lean = vec2(dot(p, uRight), dot(p, uUp)) + vec2(0.0, 0.25);
        outward *= clamp(3.0 * dot(outward, lean), -1.0, 1.0);
        float hop = arrow
          ? 0.0
          : abs(sin(PI * travel * len / ${HOP})) * 1.5 * width * smoothstep(2.0, 4.0, width);

        float casing = clamp(0.4 * width, 0.6, 1.8);
        float reach = size * (arrow ? 1.3 : 1.0) + casing + 1.0;
        vLocal = corner * reach;
        vBall = vec4(size, casing, arrow ? 1.0 : 0.0, inSight(p) * uReveal);
        // White leads. In a crowd the balls take the colour of their arc.
        vColor = arrow ? WHITE : mix(WHITE, aColor.rgb, ball > 0.5 ? 0.55 : 0.5 - 0.5 * smoothstep(2.4, 3.4, aShape.z));
        vec2 turned = arrow
          ? along * vLocal.x + vec2(-along.y, along.x) * vLocal.y
          : vLocal;
        vec2 centre = toPixels(uMatrix * vec4(p, 1.0)) + outward * hop;
        gl_Position = shown && size > 0.3
          ? fromPixels(centre + turned)
          : vec4(2.0, 2.0, 2.0, 1.0);
      }
    `,
    /* glsl */ `
      in vec2 vLocal;
      flat in vec4 vBall;
      flat in vec3 vColor;
      out vec4 outColor;

      /** A thick, round chevron that points along x. */
      float chevron(vec2 p, float size) {
        vec2 from = vec2(0.62, 0.0) * size;
        vec2 way = vec2(-1.0, 0.92) * size;
        vec2 q = vec2(p.x, abs(p.y)) - from;
        return length(q - way * clamp(dot(q, way) / dot(way, way), 0.0, 1.0)) - 0.27 * size;
      }

      void main() {
        float d = vBall.z > 0.5
          ? chevron(vLocal, vBall.x)
          : length(vLocal) - vBall.x;
        
        float alpha = fill(d - vBall.y) * vBall.w;
        outColor = vec4(mix(INK, vColor, fill(d)) * alpha, alpha);
      }
    `,
  );
