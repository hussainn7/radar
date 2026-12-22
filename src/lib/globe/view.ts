import { clamp, smoothstep } from "./easing";
import { DEG, toVector, vec3, type Vec3 } from "./geo";

export interface Inset {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface CameraPose {
  lat: number;
  lon: number;
  zoom: number;
}

export interface ScreenPoint {
  x: number;
  y: number;
  /** Distance along the view axis. */
  depth: number;
}

/** Camera distance in Earth radii at zoom 1. A long lens keeps it calm. */
const DISTANCE = 6.5;
/** Globe radius as a share of the smaller free side. */
const FILL = 0.375;
/** How far below the centre the globe sits, to make room for the hub. */
const SINK = 0.14;
/** Panels never leave less than this many pixels to the globe. */
const SMALLEST_SIDE = 160;

/**
 * The camera, reduced to what drawing and picking need. The optical centre is
 * moved in the image plane, so the globe stays a circle wherever the panels put
 * it. All screen values are CSS pixels from the top left.
 */
export class View {
  width = 1;
  height = 1;
  centreX = 0;
  centreY = 0;
  focal = 1;
  /** Apparent radius of the globe. */
  radius = 1;
  /** Scale of arcs and dots: they grow with the globe, but much less. */
  detail = 1;
  distance = DISTANCE;
  readonly eye = vec3(0, 0, DISTANCE);
  readonly right = vec3(1, 0, 0);
  readonly up = vec3(0, 1, 0);
  readonly forward = vec3(0, 0, -1);

  /** `headroom` is 1 to leave space for the neutral hub, 0 to centre. */
  update(
    pose: CameraPose,
    width: number,
    height: number,
    inset: Inset,
    headroom: number,
  ): void {
    this.width = width;
    this.height = height;
    const freeWidth = Math.max(SMALLEST_SIDE, width - inset.left - inset.right);
    const freeHeight = Math.max(
      SMALLEST_SIDE,
      height - inset.top - inset.bottom,
    );
    const base = FILL * Math.min(freeWidth, freeHeight * 1.02);
    this.radius = base * pose.zoom;
    this.detail = clamp((this.radius / 340) ** 0.28, 0.75, 1.5);
    // Zooming both approaches and lengthens the lens, so that arcs above the
    // surface never reach the camera.
    this.distance = 1 + (DISTANCE - 1) * pose.zoom ** -0.6;
    this.focal = this.radius * Math.sqrt(this.distance ** 2 - 1);
    this.centreX = inset.left + (width - inset.left - inset.right) / 2;
    this.centreY =
      inset.top +
      (height - inset.top - inset.bottom) / 2 +
      base * SINK * headroom * (1 - smoothstep(1, 2.2, pose.zoom));

    const { lat, lon } = pose;
    toVector(lat, lon, this.forward);
    this.eye.x = this.forward.x * this.distance;
    this.eye.y = this.forward.y * this.distance;
    this.eye.z = this.forward.z * this.distance;
    this.forward.x *= -1;
    this.forward.y *= -1;
    this.forward.z *= -1;
    this.right.x = Math.cos(lon * DEG);
    this.right.y = 0;
    this.right.z = -Math.sin(lon * DEG);
    this.up.x = -Math.sin(lat * DEG) * Math.sin(lon * DEG);
    this.up.y = Math.cos(lat * DEG);
    this.up.z = -Math.sin(lat * DEG) * Math.cos(lon * DEG);
  }

  project(p: Vec3, out: ScreenPoint): ScreenPoint {
    const x = p.x - this.eye.x;
    const y = p.y - this.eye.y;
    const z = p.z - this.eye.z;
    const { right, up, forward } = this;
    const depth = forward.x * x + forward.y * y + forward.z * z;
    const scale = this.focal / depth;
    out.x = this.centreX + scale * (right.x * x + right.z * z);
    out.y = this.centreY - scale * (up.x * x + up.y * y + up.z * z);
    out.depth = depth;
    return out;
  }

  /** Whether the Earth hides `p`, which must not be inside it. */
  hides(p: Vec3): boolean {
    const x = p.x - this.eye.x;
    const y = p.y - this.eye.y;
    const z = p.z - this.eye.z;
    const length = Math.hypot(x, y, z);
    const nearest =
      -(this.eye.x * x + this.eye.y * y + this.eye.z * z) / length;
    // On the surface itself rounding must not decide, hence the margins.
    if (length <= nearest + 1e-6) return false;
    return this.distance ** 2 - nearest ** 2 < 1 - 1e-6;
  }

  /** The surface point under a pixel. Returns `false` beside the globe. */
  surfaceAt(x: number, y: number, out: Vec3): boolean {
    const a = (x - this.centreX) / this.focal;
    const b = (this.centreY - y) / this.focal;
    const { right, up, forward, eye } = this;
    let rx = forward.x + right.x * a + up.x * b;
    let ry = forward.y + right.y * a + up.y * b;
    let rz = forward.z + right.z * a + up.z * b;
    const length = Math.hypot(rx, ry, rz);
    rx /= length;
    ry /= length;
    rz /= length;
    const nearest = -(eye.x * rx + eye.y * ry + eye.z * rz);
    const miss = this.distance ** 2 - nearest ** 2;
    if (miss > 1) return false;
    const along = nearest - Math.sqrt(1 - miss);
    out.x = eye.x + rx * along;
    out.y = eye.y + ry * along;
    out.z = eye.z + rz * along;
    return true;
  }

  /** 1 where a surface point faces the camera, 0 at the limb, then negative. */
  facing(p: Vec3): number {
    const x = this.eye.x - p.x;
    const y = this.eye.y - p.y;
    const z = this.eye.z - p.z;
    return (p.x * x + p.y * y + p.z * z) / Math.hypot(x, y, z);
  }

  /** Degrees of turn that keep the surface under a pointer moving one pixel. */
  get degreesPerPixel(): number {
    return (this.distance - 1) / this.focal / DEG;
  }

  /**
   * Column-major clip matrix. Depth is constant: nothing uses a depth buffer,
   * because hiding behind a sphere is exact and soft when computed.
   */
  writeMatrix(out: number[] | Float32Array): void {
    const { right, up, forward } = this;
    const sx = (2 * this.focal) / this.width;
    const sy = (2 * this.focal) / this.height;
    const ox = (2 * this.centreX) / this.width - 1;
    const oy = 1 - (2 * this.centreY) / this.height;
    out[0] = sx * right.x + ox * forward.x;
    out[4] = sx * right.y + ox * forward.y;
    out[8] = sx * right.z + ox * forward.z;
    out[1] = sy * up.x + oy * forward.x;
    out[5] = sy * up.y + oy * forward.y;
    out[9] = sy * up.z + oy * forward.z;
    out[2] = out[6] = out[10] = out[14] = 0;
    out[3] = forward.x;
    out[7] = forward.y;
    out[11] = forward.z;
    out[12] = ox * this.distance;
    out[13] = oy * this.distance;
    out[15] = this.distance;
  }
}

export const MIN_ZOOM = 0.7;
export const MAX_ZOOM = 5;
export const clampZoom = (zoom: number): number =>
  clamp(zoom, MIN_ZOOM, MAX_ZOOM);
