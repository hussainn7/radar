// Writes src/assets/logos.json from logos.tsv and unpacked Simple Icons
// releases. See README.md.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const [releases, companyList] = process.argv.slice(2);
if (!releases) {
  console.error("usage: node build.mjs <folder with releases> [company list]");
  process.exit(1);
}

const NEWEST = "16.41.0";
const WHITE = "#ffffff";
const DARK = "#10131c";
/** A white glyph needs this contrast with its tile. */
const LEAST_CONTRAST = 2.2;
/** Darker brand colours would vanish on the dark panels. */
const TOO_DARK = 0.035;

/** Logos that only make sense in several colours. */
const COLOURFUL = {
  google: {
    tile: WHITE,
    box: 48,
    layers: [
      [
        "#ea4335",
        "M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z",
      ],
      [
        "#4285f4",
        "M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z",
      ],
      [
        "#fbbc05",
        "M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z",
      ],
      [
        "#34a853",
        "M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z",
      ],
    ],
  },
  microsoft: {
    tile: WHITE,
    box: 23,
    layers: [
      ["#f25022", "M1 1h10v10H1z"],
      ["#7fba00", "M12 1h10v10H12z"],
      ["#00a4ef", "M1 12h10v10H1z"],
      ["#ffb900", "M12 12h10v10H12z"],
    ],
  },
};

/** Where the colour of the release is not the one people know. */
const COLOURS = { nintendo: "#e60012", openai: "#000000" };

const catalogs = new Map();

/** Colours by slug. The packages are read as data, their code is not run. */
function catalog(release) {
  let known = catalogs.get(release);
  if (known) return known;
  const folder = release === NEWEST ? "data" : "_data";
  const file = join(root(release), folder, "simple-icons.json");
  const data = JSON.parse(readFileSync(file, "utf8"));
  known = new Map(
    (data.icons ?? data).map(({ title, slug, hex }) => [
      slug ?? slugOf(title),
      `#${hex.toLowerCase()}`,
    ]),
  );
  catalogs.set(release, known);
  return known;
}

function root(release) {
  return join(releases, `simple-icons-${release}`, "package");
}

/** The rule Simple Icons uses for titles without a slug of their own. */
function slugOf(title) {
  const words = { "+": "plus", ".": "dot", "&": "and" };
  return title
    .toLowerCase()
    .replace(/[+.&]/g, (sign) => words[sign])
    .normalize("NFD")
    .replace(/[^a-z\d]/g, "");
}

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const value = parseInt(hex.slice(at, at + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function draw(slug, release) {
  const colourful = COLOURFUL[slug];
  if (colourful) return colourful;
  const svg = readFileSync(join(root(release), "icons", `${slug}.svg`), "utf8");
  const paths = [
    ...svg.matchAll(/<path d="([MmLlHhVvCcSsQqTtAaZz\d\s,.-]+)"/g),
  ];
  if (paths.length !== 1) throw new Error(`${slug}: ${paths.length} paths`);
  const path = paths[0][1];
  const brand = COLOURS[slug] ?? catalog(release).get(slug);
  if (!brand) throw new Error(`${slug}: no colour`);
  const light = luminance(brand);
  if (light < TOO_DARK)
    return { tile: WHITE, box: 24, layers: [[brand, path]] };
  const glyph = 1.05 / (light + 0.05) >= LEAST_CONTRAST ? WHITE : DARK;
  return { tile: brand, box: 24, layers: [[glyph, path]] };
}

const logos = {};
const companies = {};
const programs = {};
const rows = readFileSync(join(here, "logos.tsv"), "utf8")
  .split("\n")
  .filter((line) => line && !line.startsWith("#"));
for (const row of rows) {
  const [slug, release, companyNames = "", programNames = ""] = row.split("\t");
  logos[slug] = draw(slug, release || NEWEST);
  const add = (names, index) => {
    for (const name of names.split(";").filter(Boolean)) {
      const key = name.toLowerCase();
      if (index[key]) throw new Error(`${name} is listed twice`);
      index[key] = slug;
    }
  };
  add(companyNames, companies);
  add(programNames, programs);
}

if (companyList) {
  const known = readFileSync(companyList, "utf8").toLowerCase().split("\n");
  for (const name of Object.keys(companies)) {
    const start = name.replace(/\*$/, "");
    const found = name.endsWith("*")
      ? known.some((entry) => entry.startsWith(start))
      : known.includes(name);
    if (!found) console.warn(`not in the database: ${name}`);
  }
}

for (const [slug, { layers }] of Object.entries(logos)) {
  const size = layers.reduce((sum, [, path]) => sum + path.length, 0);
  if (size > 6000) console.warn(`${slug}: ${size} characters`);
}
const target = join(here, "../../src/assets/logos.json");
const text = JSON.stringify({ logos, companies, programs });
writeFileSync(target, `${text}\n`);
console.log(`${Object.keys(logos).length} logos, ${text.length} bytes`);
