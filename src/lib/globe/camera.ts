import { approach, clamp, easeInOut, mix, smoothstep } from "./easing";
import {
  angleBetween,
  DEG,
  tangentTowards,
  toLatLon,
  toVector,
  vec3,
  wrapLon,
  type LatLon,
} from "./geo";
import { clampZoom, type CameraPose } from "./view";

/** Latitude limit: north stays up, and the poles never spin underfoot. */
const MAX_LAT = 78;
const FOLLOW = 20;
const GLIDE_DECAY = 3.4;
const ZOOM_FOLLOW = 12;
/** Degrees per second. One turn takes three minutes. */
const SPIN = 2;
const SPIN_RESUMES_AFTER = 5000;
/** Around a longitude to stay with, the rotation turns back this far from it. */
const SWAY = 30;

/** Input keeps the globe awake for this long. */
const REST_AFTER = 1200;

export const HOME: CameraPose = { lat: 24, lon: -34, zoom: 1 };

interface Flight {
  from: CameraPose;
  to: CameraPose;
  elapsed: number;
  duration: number;
}

/**
 * Where the camera is and where it is going. Owns no timer: `advance` receives
 * the elapsed time. Every input goes to a target that the pose follows.
 */
export class CameraRig {
  readonly pose: CameraPose = { ...HOME };
  private readonly target: CameraPose = { ...HOME };
  private readonly glide = { lat: 0, lon: 0 };
  private flight: Flight | null = null;
  private dragging = false;
  private spin = 0;
  /** 1 moves the camera west, as the Earth turns eastwards. */
  private heading = 1;
  private sinceInput = Infinity;

  /** Reduced motion: no glide, no flights, no lag. */
  immediate = false;
  /** Whether the idle rotation may run at all. */
  spinning = true;
  /** The idle rotation swings around this longitude, or goes all the way. */
  around: number | null = null;

  get flying(): boolean {
    return this.flight !== null;
  }

  /** The zoom that a flight without one of its own ends with. */
  get wantedZoom(): number {
    return this.flight ? this.pose.zoom : this.target.zoom;
  }

  /** Nothing moves but the slow rotation. */
  get idle(): boolean {
    return (
      this.flight === null &&
      !this.dragging &&
      this.glide.lat === 0 &&
      this.glide.lon === 0 &&
      this.sinceInput > REST_AFTER
    );
  }

  grab(): void {
    this.dragging = true;
    this.touch();
    this.glide.lat = this.glide.lon = 0;
  }

  /** Degrees since the previous call, and the milliseconds they took. */
  drag(lat: number, lon: number, ms: number): void {
    this.touch();
    this.turn(lat, lon);
    const weight = 1 - Math.exp(-ms / 40);
    const seconds = Math.max(ms, 1) / 1000;
    this.glide.lat = mix(this.glide.lat, lat / seconds, weight);
    this.glide.lon = mix(this.glide.lon, lon / seconds, weight);
  }

  /** `still` is how long the pointer rested before it was let go. */
  release(still: number): void {
    this.dragging = false;
    this.touch();
    if (still > 60 || this.immediate) this.glide.lat = this.glide.lon = 0;
    const limit = 160;
    this.glide.lat = clamp(this.glide.lat, -limit, limit);
    this.glide.lon = clamp(this.glide.lon, -limit, limit);
  }

  nudge(change: { lat?: number; lon?: number; zoom?: number }): void {
    this.touch();
    this.glide.lat = this.glide.lon = 0;
    this.turn(change.lat ?? 0, change.lon ?? 0);
    this.target.zoom = clampZoom(this.target.zoom * (change.zoom ?? 1));
  }

  /** Holds the idle rotation back, as any input does. */
  touch(): void {
    this.sinceInput = 0;
    this.spin = 0;
    if (!this.flight) return;
    this.flight = null;
    Object.assign(this.target, this.pose);
  }

  flyTo(to: LatLon & { zoom?: number }): void {
    this.touch();
    this.glide.lat = this.glide.lon = 0;
    const end = {
      lat: clamp(to.lat, -MAX_LAT, MAX_LAT),
      lon: to.lon,
      zoom: clampZoom(to.zoom ?? this.target.zoom),
    };
    if (this.immediate) {
      Object.assign(this.pose, end);
      Object.assign(this.target, end);
      return;
    }
    const angle = angleBetween(
      toVector(this.pose.lat, this.pose.lon),
      toVector(end.lat, end.lon),
    );
    this.flight = {
      from: { ...this.pose },
      to: end,
      elapsed: 0,
      duration: 700 + 900 * Math.sqrt(angle / Math.PI),
    };
  }

  /** Returns whether the camera still moves. */
  advance(ms: number): boolean {
    const { pose, target, glide, flight } = this;
    if (flight) {
      flight.elapsed += ms;
      const t = Math.min(1, flight.elapsed / flight.duration);
      flightPose(flight.from, flight.to, easeInOut(t), pose);
      Object.assign(target, pose);
      this.sinceInput = 0;
      if (t === 1) this.flight = null;
      return true;
    }

    if (!this.dragging && (glide.lat !== 0 || glide.lon !== 0)) {
      this.turn((glide.lat * ms) / 1000, (glide.lon * ms) / 1000);
      glide.lat = approach(glide.lat, 0, GLIDE_DECAY, ms, 0.2);
      glide.lon = approach(glide.lon, 0, GLIDE_DECAY, ms, 0.2);
    }

    this.sinceInput += ms;
    const maySpin = this.spinning && !this.dragging;
    this.turnBack();
    const wanted =
      maySpin && this.sinceInput > SPIN_RESUMES_AFTER ? SPIN * this.heading : 0;
    this.spin = approach(this.spin, wanted, wanted ? 0.9 : 6, ms, 0.01);
    this.turn(0, (-this.spin * ms) / 1000);

    const { lat, lon, zoom } = pose;
    if (this.immediate) {
      pose.lat = target.lat;
      pose.lon = target.lon;
      pose.zoom = target.zoom;
    } else {
      pose.lat = approach(lat, target.lat, FOLLOW, ms);
      pose.lon = approach(lon, target.lon, FOLLOW, ms);
      pose.zoom = approach(zoom, target.zoom, ZOOM_FOLLOW, ms, 0.0005);
    }
    const moved = pose.lat !== lat || pose.lon !== lon || pose.zoom !== zoom;
    const gliding = glide.lat !== 0 || glide.lon !== 0;
    // While the rotation is only held back, frames must go on to count down.
    return moved || gliding || maySpin || this.spin !== 0;
  }

  private turnBack(): void {
    if (this.around === null) {
      this.heading = 1;
      return;
    }
    const off = wrapLon(this.target.lon - this.around);
    if (off > SWAY) this.heading = 1;
    if (off < -SWAY) this.heading = -1;
  }

  private turn(lat: number, lon: number): void {
    this.target.lat = clamp(this.target.lat + lat, -MAX_LAT, MAX_LAT);
    this.target.lon += lon;
    // Keep the numbers small without a jump between pose and target.
    if (Math.abs(this.target.lon) > 720) {
      const whole = this.target.lon - wrapLon(this.target.lon);
      this.target.lon -= whole;
      this.pose.lon -= whole;
    }
  }
}

/** How long the globe takes to roll in when it opens. */
export const ENTRANCE_MS = 900;

/**
 * The pose while the globe rolls in, `t` from 0 to 1: it spins up to where it
 * belongs and grows a little too large before it settles.
 */
export function entrancePose(
  pose: CameraPose,
  t: number,
  out: CameraPose,
): CameraPose {
  const left = 1 - clamp(t, 0, 1);
  const overshoot = 1.3;
  out.lat = pose.lat;
  out.lon = pose.lon + 95 * left ** 3;
  out.zoom =
    pose.zoom * (1 - 0.6 * left ** 2 * ((overshoot + 1) * left - overshoot));
  return out;
}

const start = vec3();
const end = vec3();
const tangent = vec3();

/**
 * A point of a flight. It follows the great circle, but a great circle that
 * passes close to a pole would swing the horizon around, so there it gives way
 * to an even change of latitude and longitude.
 */
export function flightPose(
  from: CameraPose,
  to: CameraPose,
  t: number,
  out: CameraPose,
): void {
  const zoom = Math.exp(mix(Math.log(from.zoom), Math.log(to.zoom), t));
  const turn = wrapLon(to.lon - from.lon);
  const evenLat = mix(from.lat, to.lat, t);
  const evenLon = from.lon + turn * t;

  toVector(from.lat, from.lon, start);
  toVector(to.lat, to.lon, end);
  tangentTowards(start, end, tangent);
  // The highest latitude of a great circle is set by the tilt of its plane.
  const tilt = Math.abs(start.z * tangent.x - start.x * tangent.z);
  const highest = Math.acos(clamp(tilt, 0, 1)) / DEG;
  const even = smoothstep(50, 68, highest);

  const angle = angleBetween(start, end) * t;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const circle = toLatLon({
    x: start.x * c + tangent.x * s,
    y: start.y * c + tangent.y * s,
    z: start.z * c + tangent.z * s,
  });
  const circleLon = from.lon + sameTurn(circle.lon - from.lon, turn);
  out.lat = mix(circle.lat, evenLat, even);
  out.lon = mix(circleLon, evenLon, even);
  out.zoom = zoom;
}

/** Unwraps `delta` to the side that the whole turn takes. */
function sameTurn(delta: number, turn: number): number {
  const wrapped = wrapLon(delta);
  if (Math.abs(wrapped) < 1e-6 || Math.sign(wrapped) === Math.sign(turn)) {
    return wrapped;
  }
  return Math.abs(wrapped) < 90 ? wrapped : wrapped + 360 * Math.sign(turn);
}

/**
 * Where to look from to see a place at `lat` and the hub above the pole. From
 * too high up the hub would lie in front of the pole. From close up it is out
 * of the picture anyway, so the place itself comes to the middle.
 */
export function latitudeFacing(lat: number, zoom: number): number {
  const withHub = clamp(lat * 0.6 + 8, -25, 33);
  const close = smoothstep(1.1, 2.2, zoom);
  return withHub + (lat + 10 / zoom - withHub) * close;
}
