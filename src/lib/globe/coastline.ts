import asset from "../../assets/earth/land-50m.json";
import { DEG, toVector, vec3 } from "./geo";

/**
 * Lines as [lon, lat, lon, lat, …] in degrees. Longitudes go on past the date
 * line instead of jumping back, so a closed line ends where it began or, if it
 * runs around a pole, a full turn away.
 */
export type Lines = readonly Float32Array[];

export interface Earth {
  land: Lines;
  /** Antarctica, Greenland and the islands of the high Arctic. */
  ice: Lines;
  borders: Lines;
}

export const decodeEarth = (): Earth => ({
  land: decodeLines(asset.land.data, asset.unitsPerDegree),
  ice: decodeLines(asset.ice.data, asset.unitsPerDegree),
  borders: decodeLines(asset.borders.data, asset.unitsPerDegree),
});

export function decodeLines(base64: string, unitsPerDegree: number): Lines {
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
  const lines: Float32Array[] = [];
  while (at < bytes.length) {
    const line = new Float32Array(2 * next());
    let lon = 0;
    let lat = 0;
    for (let i = 0; i < line.length; i += 2) {
      lon += next();
      lat += next();
      line[i] = lon / unitsPerDegree;
      line[i + 1] = lat / unitsPerDegree;
    }
    lines.push(line);
  }
  return lines;
}

/** How far from a coast the field measures, in degrees on the ground. */
export const COAST_REACH = 1.5;

/**
 * A map of distances, from which a shader can draw a coast at any size with a
 * crisp edge, and everything that runs along it. Longitude goes across from
 * -180, latitude down from the north. Two bytes for each point: the distance to
 * the nearest coast, land above one half and water below, and the same for the
 * coasts of ice alone.
 */
export function distanceField(earth: Earth, width: number): Uint8Array {
  const height = width / 2;
  const solid = [...earth.land, ...earth.ice];
  const coast = distances(solid, width, height);
  const inside = windings(solid, width, height);
  const iceCoast = distances(earth.ice, width, height);
  const insideIce = windings(earth.ice, width, height);
  const field = new Uint8Array(2 * width * height);
  for (let i = 0; i < coast.length; i++) {
    field[2 * i] = signed(coast[i]!, inside[i]!);
    field[2 * i + 1] = signed(iceCoast[i]!, insideIce[i]!);
  }
  return field;
}

/** Unit vectors in pairs, one pair for each piece of the lines. */
export function segments(lines: Lines): Float32Array {
  const pieces = lines.reduce((sum, line) => sum + line.length / 2 - 1, 0);
  const out = new Float32Array(pieces * 6);
  const v = vec3();
  let at = 0;
  for (const line of lines) {
    for (let i = 2; i < line.length; i += 2) {
      for (let end = i - 2; end <= i; end += 2) {
        toVector(line[end + 1]!, line[end]!, v);
        out[at++] = v.x;
        out[at++] = v.y;
        out[at++] = v.z;
      }
    }
  }
  return out;
}

const signed = (squared: number, winding: number): number =>
  Math.round(
    127.5 + ((winding > 0 ? 127.5 : -127.5) * Math.sqrt(squared)) / COAST_REACH,
  );

/** Squared distance from each cell to the nearest line, up to the reach. */
function distances(lines: Lines, width: number, height: number): Float32Array {
  const reach = COAST_REACH;
  const cell = 360 / width;
  const out = new Float32Array(width * height).fill(reach * reach);
  for (const line of lines) {
    for (let k = 2; k < line.length; k += 2) {
      const ax = line[k - 2]!;
      const ay = line[k - 1]!;
      const bx = line[k]!;
      const by = line[k + 1]!;
      const low = Math.min(ay, by);
      const high = Math.max(ay, by);
      const from = Math.max(0, Math.ceil((90 - high - reach) / cell - 0.5));
      const to = Math.min(
        height - 1,
        Math.floor((90 - low + reach) / cell - 0.5),
      );
      for (let j = from; j <= to; j++) {
        const lat = 90 - (j + 0.5) * cell;
        const shrink = Math.cos(lat * DEG);
        const off = lat < low ? low - lat : lat > high ? lat - high : 0;
        const span = Math.sqrt(reach * reach - off * off) / shrink;
        const first = Math.ceil((Math.min(ax, bx) - span + 180) / cell - 0.5);
        const last = Math.min(
          first + width - 1,
          Math.floor((Math.max(ax, bx) + span + 180) / cell - 0.5),
        );
        const dx = (bx - ax) * shrink;
        const dy = by - ay;
        const squared = dx * dx + dy * dy;
        const y = lat - ay;
        for (let i = first; i <= last; i++) {
          const x = ((i + 0.5) * cell - 180 - ax) * shrink;
          const along = squared > 0 ? (x * dx + y * dy) / squared : 0;
          const t = along < 0 ? 0 : along > 1 ? 1 : along;
          const ex = t * dx - x;
          const ey = t * dy - y;
          const distance = ex * ex + ey * ey;
          const at = j * width + (((i % width) + width) % width);
          if (distance < out[at]!) out[at] = distance;
        }
      }
    }
  }
  return out;
}

/** How many of the closed lines go around each cell. */
function windings(lines: Lines, width: number, height: number): Int8Array {
  const cell = 360 / width;
  const out = new Int8Array(width * height);
  /** Everything east of a crossing changes by one, on this turn and later. */
  const cross = (ax: number, ay: number, bx: number, by: number): void => {
    const step = by < ay ? 1 : -1;
    const from = Math.ceil((90 - Math.max(ay, by)) / cell - 0.5);
    const to = Math.ceil((90 - Math.min(ay, by)) / cell - 0.5);
    for (let j = Math.max(0, from); j < Math.min(height, to); j++) {
      const lat = 90 - (j + 0.5) * cell;
      const lon = ax + ((lat - ay) / (by - ay)) * (bx - ax);
      const column = Math.ceil((lon + 180) / cell - 0.5);
      const turn = Math.floor(column / width);
      const row = j * width;
      out[row + column - turn * width]! += step;
      out[row]! -= step * turn;
    }
  };
  for (const line of lines) {
    for (let k = 2; k < line.length; k += 2) {
      cross(line[k - 2]!, line[k - 1]!, line[k]!, line[k + 1]!);
    }
    const lon = line[0]!;
    const lat = line[1]!;
    const end = line[line.length - 2]!;
    if (Math.abs(end - lon) < 180) continue;
    // Around a pole: close it along the edge of the map.
    const pole = lat < 0 ? -91 : 91;
    cross(end, lat, end, pole);
    cross(lon, pole, lon, lat);
  }
  for (let j = 0; j < height; j++) {
    let winding = 0;
    for (let i = j * width; i < (j + 1) * width; i++) {
      winding += out[i]!;
      out[i] = winding;
    }
  }
  return out;
}
