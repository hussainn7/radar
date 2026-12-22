// Redraws the coasts of the Earth in the rounded hand of a toy globe and writes
// them to src/assets/earth/land-50m.json. The input is Natural Earth data from
// the installed `world-atlas` package. No network. Run from the repository root:
//
//   node src/lib/globe/dev/build-coastline.mjs
//
// Every coast is painted on a small map of its own, blurred by a fixed distance
// on the ground, and traced again halfway up the blurred edge. That fills fjords
// and rounds capes, but keeps bays, peninsulas and the size of things. A few
// straits and isthmuses that people look for are kept open or closed by hand.
// Islands become dots of a size one can see, with room between them.

import { readFileSync, writeFileSync } from "node:fs";
import { feature, mesh } from "topojson-client";

const OUTPUT = "src/assets/earth/land-50m.json";
const UNITS_PER_DEGREE = 100;

/** Cells per degree of the maps the coasts are painted on. */
const CELLS = 12;
/** Radius of the brush, in degrees on the ground. */
const BRUSH = 0.42;
const SIMPLIFY = 0.03;

/** Islands smaller than this across become dots of this size. */
const DOT = 1.15;
/** Anything smaller than this is left out. */
const SPECK = 0.2;
/** Least water between two pieces of land, and between two dots. */
const CHANNEL = 0.42;
const DOT_ROOM = 2.6;
/** Lakes smaller than this, in square degrees, are filled in. */
const SMALLEST_LAKE = 4;

/** Water to keep open: half width in degrees, then a line of [lon, lat]. */
const STRAITS = [
  [0.3, [-7.2, 35.9], [-5.6, 35.95], [-4, 35.9]], // Gibraltar
  [0.3, [54.5, 26.2], [56.4, 26.65], [57.4, 25.4]], // Hormuz
  [0.28, [42.4, 14.4], [43.35, 12.6], [44.6, 12.1]], // Bab-el-Mandeb
  [0.26, [10.9, 57.6], [11.2, 56.6], [12.6, 56.1], [12.7, 55.3]], // Øresund
];
/** Land to keep together, in the same form. */
const ISTHMUSES = [
  [0.42, [-83.2, 9.3], [-81.2, 8.4], [-79.7, 9.1], [-77.8, 8.3]], // Panama
  [0.42, [99.3, 12.5], [99, 10.4], [99.2, 8.8], [100.3, 7]], // Kra
  [0.4, [32.6, 31], [32.5, 29.8]], // Suez
  [0.45, [-111.6, 26.4], [-110.2, 23.6]], // Baja California
];

/** Sea ice that lasts all year, roughly. Drawn by hand, not from data. */
const SEA_ICE = Array.from({ length: 48 }, (_, i) => {
  const lon = -180 + i * 7.5;
  const a = (lon * Math.PI) / 180;
  const wave =
    1.1 * Math.sin(3 * a + 0.6) + 0.7 * Math.sin(5 * a + 2) + Math.cos(a - 2.6);
  return [lon, 84.6 + wave];
});

const DEG = Math.PI / 180;

// ---------------------------------------------------------------------- input

const read = (name) =>
  JSON.parse(readFileSync(`node_modules/world-atlas/${name}.json`, "utf8"));

const landTopology = read("land-50m");
const land = feature(landTopology, landTopology.objects.land);
const polygons = (land.features ?? [land])
  .map((f) => f.geometry)
  .flatMap((g) => (g.type === "Polygon" ? [g.coordinates] : g.coordinates));

const wrapLon = (lon) => ((((lon + 180) % 360) + 360) % 360) - 180;

/** Longitudes that continue past the date line instead of jumping back. */
function unroll(ring) {
  const out = [[...ring[0]]];
  for (let i = 1; i < ring.length; i++) {
    const previous = out[i - 1][0];
    out.push([previous + wrapLon(ring[i][0] - ring[i - 1][0]), ring[i][1]]);
  }
  return out;
}

/** Centre, and the diameter of a disc of the same area, in degrees. */
function measure(ring) {
  let [area, x, y] = [0, 0, 0];
  const [ox, oy] = ring[0];
  for (let i = 1; i < ring.length; i++) {
    const [ax, ay] = [ring[i - 1][0] - ox, ring[i - 1][1] - oy];
    const [bx, by] = [ring[i][0] - ox, ring[i][1] - oy];
    const c = ax * by - bx * ay;
    area += c;
    x += (ax + bx) * c;
    y += (ay + by) * c;
  }
  const centre = area
    ? [ox + x / (3 * area), oy + y / (3 * area)]
    : [...ring[0]];
  const ground = Math.abs(area / 2) * Math.cos(centre[1] * DEG);
  return { centre, area: ground, across: 2 * Math.sqrt(ground / Math.PI) };
}

const pieces = polygons
  .map((rings) => {
    const outer = unroll(rings[0]);
    const spansPole = Math.abs(outer.at(-1)[0] - outer[0][0]) > 180;
    const { centre, area, across } = measure(outer);
    // Everything about one piece of land goes on the same turn of the map.
    const turned = (ring, by) =>
      ring.map(([lon, lat]) => [lon + 360 * by, lat]);
    const home = spansPole ? 0 : -Math.round(centre[0] / 360);
    centre[0] += 360 * home;
    const holes = spansPole ? [] : rings.slice(1).map(unroll);
    return {
      outer: turned(outer, home),
      holes: holes.map((ring) =>
        turned(ring, Math.round((centre[0] - ring[0][0]) / 360)),
      ),
      centre,
      area: spansPole ? Infinity : area,
      across,
      spansPole,
    };
  })
  .sort((a, b) => b.area - a.area);

/** Greenland, Antarctica and the islands of the high Arctic. */
const isIce = ({ centre: [lon, lat], area, spansPole }) =>
  spansPole ||
  lat < -62 ||
  lat > 75.5 ||
  (area > 100 && lat > 68 && wrapLon(lon) > -60 && wrapLon(lon) < -20);

// ------------------------------------------------------------------- painting

/** A map of a part of the world: values at the centres of square cells. */
function newMap(west, south, east, north) {
  const width = Math.ceil((east - west) * CELLS);
  const height = Math.ceil((north - south) * CELLS);
  return {
    west,
    south,
    width,
    height,
    values: new Float32Array(width * height),
  };
}

const lonAt = (map, i) => map.west + (i + 0.5) / CELLS;
const latAt = (map, j) => map.south + (j + 0.5) / CELLS;

/** Fills rings by the even-odd rule. */
function paint(map, rings) {
  const crossings = [];
  for (let j = 0; j < map.height; j++) {
    const lat = latAt(map, j);
    crossings.length = 0;
    for (const ring of rings) {
      for (let k = 1; k < ring.length; k++) {
        const [ax, ay] = ring[k - 1];
        const [bx, by] = ring[k];
        if (ay > lat === by > lat) continue;
        crossings.push(ax + ((lat - ay) / (by - ay)) * (bx - ax));
      }
    }
    crossings.sort((a, b) => a - b);
    for (let k = 0; k + 1 < crossings.length; k += 2) {
      const from = Math.max(
        0,
        Math.ceil((crossings[k] - map.west) * CELLS - 0.5),
      );
      const to = Math.min(
        map.width - 1,
        Math.floor((crossings[k + 1] - map.west) * CELLS - 0.5),
      );
      for (let i = from; i <= to; i++) map.values[j * map.width + i] = 1;
    }
  }
}

function kernel(sigma) {
  const reach = Math.ceil(sigma * 3);
  const weights = Array.from({ length: 2 * reach + 1 }, (_, i) =>
    Math.exp(-((i - reach) ** 2) / (2 * sigma * sigma)),
  );
  const sum = weights.reduce((a, b) => a + b);
  return { reach, weights: weights.map((w) => w / sum) };
}

/** Blurs by the same distance on the ground everywhere. */
function blur(map, degrees, around) {
  const { width, height, values } = map;
  const half = new Float32Array(values.length);
  const vertical = kernel(degrees * CELLS);
  for (let j = 0; j < height; j++) {
    for (let k = -vertical.reach; k <= vertical.reach; k++) {
      const weight = vertical.weights[k + vertical.reach];
      const row = Math.min(height - 1, Math.max(0, j + k)) * width;
      for (let i = 0; i < width; i++)
        half[j * width + i] += weight * values[row + i];
    }
  }
  for (let j = 0; j < height; j++) {
    const shrink = Math.max(0.06, Math.cos(latAt(map, j) * DEG));
    const { reach, weights } = kernel((degrees * CELLS) / shrink);
    for (let i = 0; i < width; i++) {
      let sum = 0;
      for (let k = -reach; k <= reach; k++) {
        const at = around
          ? (i + k + 4 * width) % width
          : Math.min(width - 1, Math.max(0, i + k));
        sum += weights[k + reach] * half[j * width + at];
      }
      values[j * width + i] = sum;
    }
  }
}

function distanceToSegment(x, y, ax, ay, bx, by) {
  const [dx, dy] = [bx - ax, by - ay];
  const length = dx * dx + dy * dy;
  const t = length ? ((x - ax) * dx + (y - ay) * dy) / length : 0;
  const s = Math.min(1, Math.max(0, t));
  return Math.hypot(ax + s * dx - x, ay + s * dy - y);
}

/** Degrees on the ground from a point to a line, or `limit` if farther. */
function distanceToLine(lon, lat, line, limit) {
  let best = limit;
  const shrink = Math.cos(lat * DEG);
  for (let k = 1; k < line.length; k++) {
    const [ax, ay] = line[k - 1];
    const [bx, by] = line[k];
    if (Math.min(ay, by) > lat + best || Math.max(ay, by) < lat - best)
      continue;
    const x1 = wrapLon(ax - lon) * shrink;
    const x2 = x1 + (bx - ax) * shrink;
    best = Math.min(best, distanceToSegment(0, lat, x1, ay, x2, by));
  }
  return best;
}

/** How fast the value changes across a blurred edge, per degree. */
const SLOPE = 1 / (Math.sqrt(2 * Math.PI) * BRUSH);

/** Opens or closes land along a line. */
function stroke(map, [halfWidth, ...line], open) {
  const reach = halfWidth + 1.6;
  for (let j = 0; j < map.height; j++) {
    const lat = latAt(map, j);
    if (line.every(([, y]) => Math.abs(y - lat) > reach + 2)) continue;
    for (let i = 0; i < map.width; i++) {
      const distance = distanceToLine(lonAt(map, i), lat, line, reach);
      if (distance >= reach) continue;
      const at = j * map.width + i;
      const edge = (distance - halfWidth) * SLOPE;
      map.values[at] = open
        ? Math.min(map.values[at], 0.5 + edge)
        : Math.max(map.values[at], 0.5 - edge);
    }
  }
}

/** Traces where the values pass one half, with the land on the left. */
function trace(map) {
  const { width, height, values } = map;
  const at = (i, j) =>
    i < 0 || j < 0 || i >= width || j >= height ? 0 : values[j * width + i];
  // Each edge between two neighbouring cells is crossed at most once.
  const next = new Map();
  const points = new Map();
  const cross = (i, j, down) => {
    const key = (j + 1) * 2 * (width + 2) + (i + 1) * 2 + (down ? 1 : 0);
    if (!points.has(key)) {
      const a = at(i, j);
      const b = down ? at(i, j + 1) : at(i + 1, j);
      const t = (0.5 - a) / (b - a);
      points.set(key, [
        lonAt(map, i + (down ? 0 : t)),
        latAt(map, j + (down ? t : 0)),
      ]);
    }
    return key;
  };
  for (let j = -1; j < height; j++) {
    for (let i = -1; i < width; i++) {
      const corners = [at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)];
      const inside = corners.map((v) => v > 0.5);
      if (inside.every(Boolean) || !inside.some(Boolean)) continue;
      const edges = [
        () => cross(i, j, false),
        () => cross(i + 1, j, true),
        () => cross(i, j + 1, false),
        () => cross(i, j, true),
      ];
      // Walking the square anticlockwise, the trace leaves the land where a
      // side goes from land to water, and enters where it goes back.
      const leaves = [];
      const enters = [];
      for (let side = 0; side < 4; side++) {
        const [a, b] = [inside[side], inside[(side + 1) % 4]];
        if (a && !b) leaves.push(side);
        if (!a && b) enters.push(side);
      }
      for (const from of leaves) {
        // With two crossings the nearer one keeps the pieces of land apart.
        const to =
          enters.length === 1
            ? enters[0]
            : enters.find((side) => side === (from + 3) % 4);
        next.set(edges[from](), edges[to]());
      }
    }
  }
  const rings = [];
  while (next.size > 0) {
    const [first] = next.keys();
    const ring = [];
    let key = first;
    while (next.has(key)) {
      ring.push(points.get(key));
      const following = next.get(key);
      next.delete(key);
      key = following;
    }
    ring.push([...ring[0]]);
    rings.push(ring);
  }
  return rings;
}

// ------------------------------------------------------------------ the coast

/** Douglas-Peucker, in degrees on the ground. */
function simplify(line) {
  const keep = line.map((_, i) => i === 0 || i === line.length - 1);
  const visit = (from, to) => {
    let [worst, index] = [SIMPLIFY, -1];
    for (let i = from + 1; i < to; i++) {
      const [x, y] = line[i];
      const s = Math.cos(y * DEG);
      const [a, b] = [line[from], line[to]];
      const d = distanceToSegment(x * s, y, a[0] * s, a[1], b[0] * s, b[1]);
      if (d > worst) [worst, index] = [d, i];
    }
    if (index < 0) return;
    keep[index] = true;
    visit(from, index);
    visit(index, to);
  };
  // A closed line needs a second fixed point.
  const middle = Math.floor(line.length / 2);
  keep[middle] = true;
  visit(0, middle);
  visit(middle, line.length - 1);
  return line.filter((_, i) => keep[i]);
}

const signedArea = (ring) =>
  ring
    .slice(1)
    .reduce((sum, [x, y], i) => sum + ring[i][0] * y - x * ring[i][1], 0) / 2;

/** Rings that are done, largest first. */
const done = [];

/** Their segments by squares of the map, to find what is near a point. */
const SQUARE = 2;
const squares = new Map();
const squareKey = (lon, lat) =>
  Math.floor((wrapLon(lon) + 180) / SQUARE) * 1000 + Math.floor(lat / SQUARE);

function nearestLand(lon, lat, limit) {
  const shrink = Math.max(0.05, Math.cos(lat * DEG));
  const across = Math.min(180, limit / shrink);
  let best = limit;
  for (let x = lon - across; x < lon + across + SQUARE; x += SQUARE) {
    for (let y = lat - limit; y < lat + limit + SQUARE; y += SQUARE) {
      for (const [ax, ay, bx, by] of squares.get(squareKey(x, y)) ?? []) {
        const from = wrapLon(ax - lon) * shrink;
        const to = from + (bx - ax) * shrink;
        best = Math.min(best, distanceToSegment(0, lat, from, ay, to, by));
      }
    }
  }
  return best;
}

function finish(traced, ice) {
  const ring = simplify(traced);
  done.push({ ring, ice });
  for (let i = 1; i < ring.length; i++) {
    const [ax, ay] = ring[i - 1];
    const [bx, by] = ring[i];
    const steps = Math.ceil(Math.hypot(bx - ax, by - ay) / SQUARE) + 1;
    let previous = null;
    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      const key = squareKey(ax + (bx - ax) * t, ay + (by - ay) * t);
      if (key === previous) continue;
      if (!squares.has(key)) squares.set(key, []);
      squares.get(key).push([ax, ay, bx, by]);
      previous = key;
    }
  }
}

/**
 * The traced ring closes along the edge of the map. Only the coast is wanted:
 * one line around the world that ends a full turn after it began.
 */
function aroundThePole(rings) {
  const longest = rings.reduce((a, b) => (b.length > a.length ? b : a));
  const coast = longest.filter(
    ([lon, lat]) => Math.abs(lon) < 180 - 0.4 / CELLS && lat > -89.5,
  );
  const first = coast.findIndex(
    ([lon], i) => i > 0 && Math.abs(lon - coast[i - 1][0]) > 180,
  );
  const line =
    first < 0 ? coast : [...coast.slice(first), ...coast.slice(0, first)];
  const turn = line[0][0] < line.at(-1)[0] ? 360 : -360;
  return [...line, [line[0][0] + turn, line[0][1]]];
}

function redraw(piece) {
  const { outer, holes, spansPole } = piece;
  const lons = outer.map(([lon]) => lon);
  const lats = outer.map(([, lat]) => lat);
  const margin = 3 * BRUSH + 0.6;
  let [west, east] = [Math.min(...lons), Math.max(...lons)];
  let [south, north] = [Math.min(...lats), Math.max(...lats)];
  const stretch = 1 / Math.max(0.1, Math.cos(Math.max(north, -south) * DEG));
  const rings = [outer, ...holes];
  if (spansPole) {
    // Close it along the edge of the map.
    west = -180;
    east = 180;
    south = -90;
    const flat = outer.map(([lon, lat]) => [lon, lat]);
    flat.push([flat.at(-1)[0], -91], [flat[0][0], -91], flat[0]);
    rings[0] = flat;
    for (const shift of [-360, 360]) {
      rings.push(flat.map(([lon, lat]) => [lon + shift, lat]));
    }
  } else {
    west -= margin * stretch;
    east += margin * stretch;
    south -= margin;
  }
  const map = newMap(west, south, east, Math.min(90, north + margin));
  paint(map, rings);
  blur(map, BRUSH, spansPole);
  if (piece.area > 500 && !spansPole) {
    const inside = ([, [lon, lat]]) =>
      lon > west && lon < east && lat > south && lat < north;
    for (const line of ISTHMUSES.filter(inside)) stroke(map, line, false);
    for (const line of STRAITS.filter(inside)) stroke(map, line, true);
    blur(map, 0.16, false);
  }
  if (!spansPole) {
    // Keep clear of what is there already.
    for (let j = 0; j < map.height; j++) {
      for (let i = 0; i < map.width; i++) {
        const at = j * map.width + i;
        if (map.values[at] < 0.35) continue;
        const free = nearestLand(lonAt(map, i), latAt(map, j), CHANNEL + 0.6);
        map.values[at] = Math.min(
          map.values[at],
          0.5 + (free - CHANNEL) * SLOPE,
        );
      }
    }
  }
  if (spansPole) {
    finish(aroundThePole(trace(map)), isIce(piece));
    return;
  }
  for (const ring of trace(map)) {
    const area = signedArea(ring) * Math.cos(measure(ring).centre[1] * DEG);
    if (area < 0 ? -area < SMALLEST_LAKE : area < 0.5) continue;
    finish(ring, isIce(piece));
  }
}

function dot(piece) {
  const [lon, lat] = piece.centre;
  const room = DOT / 2 + CHANNEL;
  if (nearestLand(lon, lat, room) < room) return;
  for (const { at } of dots) {
    const apart = Math.hypot(
      wrapLon(at[0] - lon) * Math.cos(lat * DEG),
      at[1] - lat,
    );
    if (apart < DOT_ROOM) return;
  }
  // Round, but not quite: a little longer one way, as if drawn by hand.
  const turn = (lon * 7 + lat * 13) % Math.PI;
  const radius = (Math.max(piece.across * 0.5 + 0.75, DOT) / 2) * 1.0;
  const ring = Array.from({ length: 25 }, (_, i) => {
    const a = (i / 24) * 2 * Math.PI;
    const r = radius * (1 + 0.13 * Math.cos(2 * (a - turn)));
    return [
      lon + (r * Math.cos(a)) / Math.cos(lat * DEG),
      lat + r * Math.sin(a),
    ];
  });
  ring[24] = [...ring[0]];
  dots.push({ at: [lon, lat], ring, ice: isIce(piece) });
}

const dots = [];
for (const piece of pieces) {
  if (piece.spansPole || piece.across >= DOT) redraw(piece);
}
for (const piece of pieces) {
  if (piece.spansPole || piece.across >= DOT) continue;
  if (piece.across >= SPECK) dot(piece);
}
for (const { ring, ice } of dots) finish(ring, ice);
finish([...SEA_ICE, [180, SEA_ICE[0][1]]], true);

// -------------------------------------------------------------------- borders

/** Rounds a line without moving its ends. */
function relax(line) {
  const step = 0.12;
  const even = [line[0]];
  let carried = 0;
  for (let i = 1; i < line.length; i++) {
    const [ax, ay] = line[i - 1];
    const [bx, by] = line[i];
    const length = Math.hypot((bx - ax) * Math.cos(ay * DEG), by - ay);
    for (let s = step - carried; s < length; s += step) {
      even.push([ax + ((bx - ax) * s) / length, ay + ((by - ay) * s) / length]);
    }
    carried = (carried + length) % step;
  }
  even.push(line.at(-1));
  const { reach, weights } = kernel((BRUSH * 0.9) / step);
  return even.map((point, i) => {
    const room = Math.min(i, even.length - 1 - i);
    if (room === 0) return point;
    const span = Math.min(reach, room);
    let [x, y, sum] = [0, 0, 0];
    for (let k = -span; k <= span; k++) {
      const weight = weights[k + reach];
      x += weight * even[i + k][0];
      y += weight * even[i + k][1];
      sum += weight;
    }
    return [x / sum, y / sum];
  });
}

const lengthOf = (line) =>
  line.slice(1).reduce((sum, [x, y], i) => {
    const [ax, ay] = line[i];
    return sum + Math.hypot((x - ax) * Math.cos(y * DEG), y - ay);
  }, 0);

const countries = read("countries-50m");
const borders = mesh(countries, countries.objects.countries, (a, b) => a !== b)
  .coordinates.map(unroll)
  .filter((line) => lengthOf(line) > 0.8)
  .map((line) => simplify(relax(line)));

// --------------------------------------------------------------------- output

function encode(lines) {
  const bytes = [];
  const push = (value) => {
    let v = value < 0 ? -2 * value - 1 : 2 * value;
    while (v >= 128) {
      bytes.push((v % 128) + 128);
      v = Math.floor(v / 128);
    }
    bytes.push(v);
  };
  let points = 0;
  for (const line of lines) {
    const units = line
      .map((point) => point.map((c) => Math.round(c * UNITS_PER_DEGREE)))
      .filter((p, i, all) => i === 0 || p.some((c, k) => c !== all[i - 1][k]));
    push(units.length);
    let [lon, lat] = [0, 0];
    for (const [x, y] of units) {
      push(x - lon);
      push(y - lat);
      [lon, lat] = [x, y];
    }
    points += units.length;
  }
  return {
    count: lines.length,
    points,
    data: Buffer.from(bytes).toString("base64"),
  };
}

const rings = (ice) =>
  encode(done.filter((piece) => piece.ice === ice).map(({ ring }) => ring));

const asset = {
  source:
    "Natural Earth 4.1.0, 1:50m land and countries (public domain), from world-atlas 2.0.2 (ISC). Redrawn; the Arctic sea ice is an artist's impression.",
  generator: "src/lib/globe/dev/build-coastline.mjs",
  unitsPerDegree: UNITS_PER_DEGREE,
  land: rings(false),
  ice: rings(true),
  borders: encode(borders),
};
const text = JSON.stringify(asset) + "\n";
writeFileSync(process.argv[2] ?? OUTPUT, text);
console.log({
  bytes: text.length,
  ...Object.fromEntries(
    ["land", "ice", "borders"].map((k) => [
      k,
      [asset[k].count, asset[k].points],
    ]),
  ),
  dots: dots.length,
});
