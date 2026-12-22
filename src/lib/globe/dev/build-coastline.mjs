// Builds src/assets/earth/land-50m.json from the Natural Earth data in the
// installed `world-atlas` package. No network. Run from the repository root:
//
//   node src/lib/globe/dev/build-coastline.mjs
//
// Steps: read the 1:50m land rings, drop islands too small to draw as more than
// a speck, simplify each ring on the sphere, quantise to 0.01 degrees, and store
// zigzag varint deltas as base64. `coastline.ts` reads the result.

import { readFileSync, writeFileSync } from "node:fs";
import { feature } from "topojson-client";

const TOLERANCE_DEGREES = 0.025;
const SMALLEST_ISLAND_DEGREES = 0.28;
const UNITS_PER_DEGREE = 100;
const OUTPUT = "src/assets/earth/land-50m.json";

const DEG = Math.PI / 180;

const toVector = ([lon, lat]) => [
  Math.cos(lat * DEG) * Math.sin(lon * DEG),
  Math.sin(lat * DEG),
  Math.cos(lat * DEG) * Math.cos(lon * DEG),
];

function distanceToChord(p, a, b) {
  const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const ap = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
  const length = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2;
  const dot = ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2];
  const t = length > 0 ? Math.min(1, Math.max(0, dot / length)) : 0;
  return Math.hypot(ap[0] - t * ab[0], ap[1] - t * ab[1], ap[2] - t * ab[2]);
}

/** Douglas-Peucker on chords, so long spans also stay close to the sphere. */
function simplify(points, vectors, keep, from, to) {
  let worst = 0;
  let index = -1;
  for (let i = from + 1; i < to; i++) {
    const distance = distanceToChord(vectors[i], vectors[from], vectors[to]);
    if (distance > worst) [worst, index] = [distance, i];
  }
  if (worst <= TOLERANCE_DEGREES * DEG) return;
  keep[index] = true;
  simplify(points, vectors, keep, from, index);
  simplify(points, vectors, keep, index, to);
}

function simplifyRing(ring) {
  const vectors = ring.map(toVector);
  const last = ring.length - 1;
  const keep = ring.map((_, i) => i === 0 || i === last);
  // A closed ring needs a second anchor: the point farthest from the first.
  let far = 0;
  let distance = 0;
  vectors.forEach((v, i) => {
    const d = Math.hypot(...v.map((c, axis) => c - vectors[0][axis]));
    if (d > distance) [distance, far] = [d, i];
  });
  keep[far] = true;
  const anchors = keep.flatMap((kept, i) => (kept ? [i] : []));
  for (let i = 1; i < anchors.length; i++) {
    simplify(ring, vectors, keep, anchors[i - 1], anchors[i]);
  }
  return ring.filter((_, i) => keep[i]);
}

function extentDegrees(ring) {
  const vectors = ring.map(toVector);
  let most = 0;
  for (const v of vectors) {
    most = Math.max(
      most,
      Math.hypot(...v.map((c, axis) => c - vectors[0][axis])),
    );
  }
  return most / DEG;
}

const topology = JSON.parse(
  readFileSync("node_modules/world-atlas/land-50m.json", "utf8"),
);
const land = feature(topology, topology.objects.land);
const rings = (land.features ?? [land])
  .map((f) => f.geometry)
  .flatMap((g) => (g.type === "Polygon" ? [g.coordinates] : g.coordinates))
  .flat()
  .filter((ring) => extentDegrees(ring) >= SMALLEST_ISLAND_DEGREES)
  .map(simplifyRing)
  .filter((ring) => ring.length >= 4);

const bytes = [];
function push(value) {
  let v = value < 0 ? -2 * value - 1 : 2 * value;
  while (v >= 128) {
    bytes.push((v % 128) + 128);
    v = Math.floor(v / 128);
  }
  bytes.push(v);
}

let points = 0;
for (const ring of rings) {
  const units = ring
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

writeFileSync(
  OUTPUT,
  JSON.stringify({
    source:
      "Natural Earth 4.1.0, 1:50m land (public domain), from world-atlas 2.0.2 (ISC)",
    generator: "src/lib/globe/dev/build-coastline.mjs",
    unitsPerDegree: UNITS_PER_DEGREE,
    rings: rings.length,
    points,
    data: Buffer.from(bytes).toString("base64"),
  }) + "\n",
);
console.log({ rings: rings.length, points, bytes: bytes.length });
