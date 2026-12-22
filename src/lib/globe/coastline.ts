import asset from "../../assets/earth/land-50m.json";
import { toVector, vec3, wrapLon } from "./geo";

/** Closed rings as [lon, lat, lon, lat, …] in degrees. */
export type Rings = readonly Float32Array[];

export function decodeRings(
  base64: string = asset.data,
  unitsPerDegree: number = asset.unitsPerDegree,
): Rings {
  const bytes = atob(base64);
  let at = 0;
  const next = (): number => {
    let value = 0;
    let scale = 1;
    let byte = 128;
    while (byte >= 128) {
      byte = bytes.charCodeAt(at++);
      value += (byte % 128) * scale;
      scale *= 128;
    }
    return value % 2 === 1 ? -(value + 1) / 2 : value / 2;
  };
  const rings: Float32Array[] = [];
  while (at < bytes.length) {
    const ring = new Float32Array(2 * next());
    let lon = 0;
    let lat = 0;
    for (let i = 0; i < ring.length; i += 2) {
      lon += next();
      lat += next();
      ring[i] = lon / unitsPerDegree;
      ring[i + 1] = lat / unitsPerDegree;
    }
    rings.push(ring);
  }
  return rings;
}

/** Unit vectors in pairs, one pair for each piece of coast. */
export function coastSegments(rings: Rings): Float32Array {
  const pieces = rings.reduce((sum, ring) => sum + ring.length / 2 - 1, 0);
  const out = new Float32Array(pieces * 6);
  const v = vec3();
  let at = 0;
  for (const ring of rings) {
    for (let i = 2; i < ring.length; i += 2) {
      for (let end = i - 2; end <= i; end += 2) {
        toVector(ring[end + 1]!, ring[end]!, v);
        out[at++] = v.x;
        out[at++] = v.y;
        out[at++] = v.z;
      }
    }
  }
  return out;
}

/**
 * A ring for a flat map: longitudes continue past the date line instead of
 * jumping back. A ring around a pole is closed along the edge of the map.
 */
export function unrollRing(ring: Float32Array): Float32Array {
  const flat = Float32Array.from(ring);
  for (let i = 2; i < flat.length; i += 2) {
    flat[i] = flat[i - 2]! + wrapLon(ring[i]! - ring[i - 2]!);
  }
  const first = flat[0]!;
  const last = flat[flat.length - 2]!;
  if (Math.abs(last - first) < 180) return flat;
  const pole = flat[1]! < 0 ? -90 : 90;
  return Float32Array.from([...flat, last, pole, first, pole]);
}

/** Land as white on black, longitude across and latitude down from the north. */
export function rasterizeLand(rings: Rings, width: number): Uint8Array | null {
  const height = width / 2;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  context.fillStyle = "#fff";
  context.beginPath();
  for (const ring of rings) {
    const flat = unrollRing(ring);
    // Whatever leaves the map on one side comes back on the other.
    for (const shift of [-360, 0, 360]) {
      for (let i = 0; i < flat.length; i += 2) {
        const x = ((flat[i]! + shift + 180) / 360) * width;
        const y = ((90 - flat[i + 1]!) / 180) * height;
        if (i === 0) context.moveTo(x, y);
        else context.lineTo(x, y);
      }
      context.closePath();
    }
  }
  context.fill("evenodd");
  const { data } = context.getImageData(0, 0, width, height);
  const mask = new Uint8Array(width * height);
  for (let i = 0; i < mask.length; i++) mask[i] = data[i * 4 + 3]!;
  return mask;
}
