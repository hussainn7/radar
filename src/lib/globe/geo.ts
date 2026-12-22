// The Earth is a unit sphere: +y is north, +z is 0°N 0°E, +x is 0°N 90°E.

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface LatLon {
  lat: number;
  lon: number;
}

export const DEG = Math.PI / 180;

export const vec3 = (x = 0, y = 0, z = 0): Vec3 => ({ x, y, z });

export function toVector(lat: number, lon: number, out: Vec3 = vec3()): Vec3 {
  const ring = Math.cos(lat * DEG);
  out.x = ring * Math.sin(lon * DEG);
  out.y = Math.sin(lat * DEG);
  out.z = ring * Math.cos(lon * DEG);
  return out;
}

export function toLatLon(v: Vec3): LatLon {
  return {
    lat: Math.atan2(v.y, Math.hypot(v.x, v.z)) / DEG,
    lon: Math.atan2(v.x, v.z) / DEG,
  };
}

/** Into [-180, 180). */
export function wrapLon(lon: number): number {
  return ((((lon + 180) % 360) + 360) % 360) - 180;
}

export const dot = (a: Vec3, b: Vec3): number =>
  a.x * b.x + a.y * b.y + a.z * b.z;

export function cross(a: Vec3, b: Vec3, out: Vec3 = vec3()): Vec3 {
  const x = a.y * b.z - a.z * b.y;
  const y = a.z * b.x - a.x * b.z;
  const z = a.x * b.y - a.y * b.x;
  out.x = x;
  out.y = y;
  out.z = z;
  return out;
}

const scratch = vec3();

/** Accurate for identical and antipodal unit vectors, unlike `acos`. */
export function angleBetween(a: Vec3, b: Vec3): number {
  cross(a, b, scratch);
  return Math.atan2(Math.hypot(scratch.x, scratch.y, scratch.z), dot(a, b));
}

/**
 * Unit tangent at `from` along the great circle to `to`. Identical and
 * antipodal points have no single great circle: those use the one through the
 * north pole, or through 0° longitude if `from` is a pole.
 */
export function tangentTowards(from: Vec3, to: Vec3, out: Vec3): Vec3 {
  if (rejectInto(from, to.x, to.y, to.z, out)) return out;
  if (rejectInto(from, 0, 1, 0, out)) return out;
  rejectInto(from, 0, 0, 1, out);
  return out;
}

function rejectInto(
  axis: Vec3,
  x: number,
  y: number,
  z: number,
  out: Vec3,
): boolean {
  const along = axis.x * x + axis.y * y + axis.z * z;
  const rx = x - axis.x * along;
  const ry = y - axis.y * along;
  const rz = z - axis.z * along;
  const length = Math.hypot(rx, ry, rz);
  if (length < 1e-5) return false;
  out.x = rx / length;
  out.y = ry / length;
  out.z = rz / length;
  return true;
}
