// Packs the coasts and borders of the Earth into src/assets/earth/land-50m.json.
// The input is Natural Earth data from the installed `world-atlas` package. No
// network. Run from the repository root:
//
//   node src/lib/globe/dev/build-coastline.mjs
//
// Detail that the globe cannot show is left out: lines are simplified, and the
// smallest islands and lakes are dropped. Nothing is moved or added.

import { readFileSync, writeFileSync } from "node:fs";
import { feature, mesh } from "topojson-client";

const OUTPUT = "src/assets/earth/land-50m.json";
const UNITS_PER_DEGREE = 50;
/** Largest error of a simplified line, in degrees on the ground. */
const TOLERANCE = 0.06;
/** Smaller pieces are left out, in square degrees on the ground. */
const SMALLEST_ISLAND = 0.03;
const SMALLEST_LAKE = 0.3;
const SHORTEST_BORDER = 0.5;
/** In degrees. */
const LONGEST_PIECE = 4;

const DEG = Math.PI / 180;

const read = (name) =>
  JSON.parse(readFileSync(`node_modules/world-atlas/${name}.json`, "utf8"));

const wrapLon = (lon) => ((((lon + 180) % 360) + 360) % 360) - 180;

/** Longitudes that continue past the date line instead of jumping back. */
function unroll(line) {
  const out = [[...line[0]]];
  for (let i = 1; i < line.length; i++) {
    const previous = out[i - 1][0];
    out.push([previous + wrapLon(line[i][0] - line[i - 1][0]), line[i][1]]);
  }
  return out;
}

/** Positive if the line goes anticlockwise, in square degrees on the ground. */
function area(ring) {
  let sum = 0;
  let lat = 0;
  for (let i = 1; i < ring.length; i++) {
    const [ax, ay] = ring[i - 1];
    const [bx, by] = ring[i];
    sum += (ax - ring[0][0]) * by - (bx - ring[0][0]) * ay;
    lat += ay / (ring.length - 1);
  }
  return (sum / 2) * Math.cos(lat * DEG);
}

function distanceToSegment(x, y, ax, ay, bx, by) {
  const [dx, dy] = [bx - ax, by - ay];
  const length = dx * dx + dy * dy;
  const t = length ? ((x - ax) * dx + (y - ay) * dy) / length : 0;
  const s = Math.min(1, Math.max(0, t));
  return Math.hypot(ax + s * dx - x, ay + s * dy - y);
}

/** Douglas-Peucker, in degrees on the ground. */
function simplify(line) {
  const keep = line.map((_, i) => i === 0 || i === line.length - 1);
  const visit = (from, to) => {
    let [worst, index] = [TOLERANCE, -1];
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

/** Adds points, so that a straight border does not cut through the ground. */
const bend = (line) =>
  line.flatMap(([x, y], i) => {
    if (i === 0) return [[x, y]];
    const [ax, ay] = line[i - 1];
    const parts = Math.ceil(Math.hypot(x - ax, y - ay) / LONGEST_PIECE);
    return Array.from({ length: parts }, (_, k) => [
      ax + ((x - ax) * (k + 1)) / parts,
      ay + ((y - ay) * (k + 1)) / parts,
    ]);
  });

/** Antarctica as one line around the world, westwards: land is on its left. */
function aroundThePole(ring) {
  const coast = ring
    .map(([lon, lat]) => [wrapLon(lon), lat])
    .filter(([lon, lat]) => lat > -89 && Math.abs(lon) < 179.99);
  const start = coast.findIndex(
    ([lon], i) => i > 0 && Math.abs(lon - coast[i - 1][0]) > 180,
  );
  const line =
    start < 0 ? coast : [...coast.slice(start), ...coast.slice(0, start)];
  if (line[0][0] < line.at(-1)[0]) line.reverse();
  return [...line, [line[0][0] - 360, line[0][1]]];
}

/** Greenland and the islands of the high Arctic. */
const underIce = ([lon, lat], size) =>
  lat > 75.5 || (size > 100 && lat > 68 && lon > -60 && lon < -20);

const land = [];
const ice = [];
const topology = read("land-50m");
const all = feature(topology, topology.objects.land);
for (const { geometry } of all.features ?? [all]) {
  const { type, coordinates } = geometry;
  for (const [first, ...lakes] of type === "Polygon"
    ? [coordinates]
    : coordinates) {
    if (Math.min(...first.map(([, lat]) => lat)) < -85) {
      ice.push(simplify(aroundThePole(first)));
      continue;
    }
    const outer = unroll(first);
    const size = area(outer);
    if (Math.abs(size) < SMALLEST_ISLAND) continue;
    if (size < 0) outer.reverse();
    const lons = outer.map(([lon]) => lon);
    const lats = outer.map(([, lat]) => lat);
    const middle = [
      wrapLon((Math.min(...lons) + Math.max(...lons)) / 2),
      (Math.min(...lats) + Math.max(...lats)) / 2,
    ];
    const cold = middle[1] < -62 || underIce(middle, Math.abs(size));
    const rings = cold ? ice : land;
    rings.push(simplify(outer));
    for (const lake of lakes.map(unroll)) {
      const water = area(lake);
      if (Math.abs(water) < SMALLEST_LAKE) continue;
      rings.push(simplify(water > 0 ? lake.reverse() : lake));
    }
  }
}

const lengthOf = (line) =>
  line.slice(1).reduce((sum, [x, y], i) => {
    const [ax, ay] = line[i];
    return sum + Math.hypot((x - ax) * Math.cos(y * DEG), y - ay);
  }, 0);

const countries = read("countries-50m");
const borders = mesh(countries, countries.objects.countries, (a, b) => a !== b)
  .coordinates.map(unroll)
  .filter((line) => lengthOf(line) > SHORTEST_BORDER)
  .map((line) => bend(simplify(line)));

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

const asset = {
  source:
    "Natural Earth 4.1.0, 1:50m land and countries (public domain), from world-atlas 2.0.2 (ISC). Simplified.",
  generator: "src/lib/globe/dev/build-coastline.mjs",
  unitsPerDegree: UNITS_PER_DEGREE,
  land: encode(land),
  ice: encode(ice),
  borders: encode(borders),
};
const text = JSON.stringify(asset) + "\n";
writeFileSync(process.argv[2] ?? OUTPUT, text);
console.log(`${text.length} bytes`);
for (const kind of ["land", "ice", "borders"]) {
  const { count, points } = asset[kind];
  console.log(`${kind}: ${count} lines, ${points} points`);
}
