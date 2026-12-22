// Used by third-party-notices.sh. Prints Markdown, or fails with a list of
// licences that need a decision.

import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";

/** In order of preference when a package offers a choice. */
const PERMISSIVE = [
  "MIT",
  "MIT-0",
  "ISC",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "Zlib",
  "0BSD",
  "BSL-1.0",
  "Unicode-3.0",
  "Unicode-DFS-2016",
  "CC0-1.0",
  "Unlicense",
  "Apache-2.0",
  "Apache-2.0 WITH LLVM-exception",
];

/** How the file of one licence is usually called when there are several. */
const FILE_HINTS = {
  MIT: /mit/i,
  "MIT-0": /mit-?0/i,
  "Apache-2.0": /apache/i,
  "Apache-2.0 WITH LLVM-exception": /apache/i,
  "BSD-2-Clause": /bsd/i,
  "BSD-3-Clause": /bsd/i,
  "BSL-1.0": /bsl|boost/i,
  "CC0-1.0": /cc0/i,
  ISC: /isc/i,
  "MPL-2.0": /mpl/i,
  "Unicode-3.0": /unicode/i,
  Unlicense: /unlicense/i,
  Zlib: /zlib/i,
};

const LICENCE_FILE = /^(licen[cs]e|copying|unlicense|copyright)/i;

const [cratesFile, metadataFile, pageDirectory] = process.argv.slice(2);
const read = (path) => readFileSync(path, "utf8");

const exceptions = new Map();
for (const line of read("packaging/licence-exceptions.txt").split("\n")) {
  if (line === "" || line.startsWith("#")) continue;
  const [name, licence, reason] = line.split("\t");
  if (!reason) throw new Error(`An exception needs a reason: ${line}`);
  exceptions.set(`${name} ${licence}`, reason);
}

const problems = [];
const packages = [...crates(), ...modules()];
for (const item of packages) item.licences = choose(item);
if (problems.length > 0) {
  console.error("These licences need a decision:");
  for (const problem of problems) console.error(`  ${problem}`);
  process.exit(1);
}
process.stdout.write(render());

function crates() {
  const wanted = new Set(
    read(cratesFile)
      .split("\n")
      .filter(Boolean)
      .map((line) => line.split(" ").slice(0, 2).join(" ")),
  );
  const found = JSON.parse(read(metadataFile)).packages.filter(
    (p) => p.source && wanted.has(`${p.name} v${p.version}`),
  );
  const own = [...wanted].filter((name) => name.startsWith("radar-")).length;
  if (own === 0 || found.length + own !== wanted.size) {
    throw new Error(
      `cargo tree names ${wanted.size} crates, but only ${found.length + own} were found`,
    );
  }
  return found.map((p) => ({
    ecosystem: "cargo",
    name: p.name,
    version: p.version,
    expression: p.license,
    // Addresses in angle brackets are nobody's business here.
    authors: p.authors.map((a) => a.replace(/\s*<[^>]*>/, "")).filter(Boolean),
    directory: dirname(p.manifest_path),
    declaredFile: p.license_file,
    source: `https://crates.io/crates/${p.name}/${p.version}`,
  }));
}

function modules() {
  const names = new Set();
  const maps = readdirSync(pageDirectory, { recursive: true }).filter((file) =>
    file.endsWith(".map"),
  );
  if (maps.length === 0) throw new Error("The page has no source maps");
  for (const map of maps) {
    for (const source of JSON.parse(read(join(pageDirectory, map))).sources) {
      const match = /.*node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(source ?? "");
      if (match) names.add(match[1]);
    }
  }
  if (!names.has("svelte")) {
    throw new Error(
      "Svelte is missing, so the source maps were not understood",
    );
  }
  const locked = JSON.parse(read("package-lock.json")).packages;
  return [...names].map((name) => {
    const directory = `node_modules/${name}`;
    const entry = locked[directory];
    if (!entry) throw new Error(`${name} is not in package-lock.json`);
    const manifest = JSON.parse(read(join(directory, "package.json")));
    if (manifest.version !== entry.version) {
      throw new Error(`${name} is not the locked version. Run npm ci.`);
    }
    const author = manifest.author?.name ?? manifest.author;
    return {
      ecosystem: "npm",
      name,
      version: entry.version,
      expression: entry.license ?? manifest.license,
      authors: author ? [String(author).replace(/\s*[<(].*$/, "")] : [],
      directory,
      declaredFile: null,
      source: `https://www.npmjs.com/package/${name}/v/${entry.version}`,
    };
  });
}

/** The licences under which a package is used. */
function choose(item) {
  const id = `${item.ecosystem} ${item.name}`;
  if (!item.expression) {
    problems.push(`${id} ${item.version}: no licence is declared`);
    return [];
  }
  const acceptable = (licence) =>
    PERMISSIVE.includes(licence) || exceptions.has(`${id} ${licence}`);
  const options = alternatives(item.expression).filter((option) =>
    option.every(acceptable),
  );
  if (options.length === 0) {
    problems.push(`${id} ${item.version}: ${item.expression}`);
    return [];
  }
  const rank = (option) =>
    Math.max(
      ...option.map((l) => {
        const index = PERMISSIVE.indexOf(l);
        return index < 0 ? PERMISSIVE.length : index;
      }),
    );
  return options.sort((a, b) => rank(a) - rank(b))[0];
}

/**
 * Expands an SPDX expression to its alternatives, each a list of licences that
 * apply together. `/` is the old way to write OR.
 */
function alternatives(expression) {
  const tokens = expression
    .replaceAll("/", " OR ")
    .replaceAll(/[()]/g, " $& ")
    .trim()
    .split(/\s+/);
  let at = 0;
  const parseOr = () => {
    let left = parseAnd();
    while (tokens[at] === "OR") {
      at += 1;
      left = [...left, ...parseAnd()];
    }
    return left;
  };
  const parseAnd = () => {
    let left = parseOne();
    while (tokens[at] === "AND") {
      at += 1;
      const right = parseOne();
      left = left.flatMap((a) => right.map((b) => [...new Set([...a, ...b])]));
    }
    return left;
  };
  const parseOne = () => {
    if (tokens[at] === "(") {
      at += 1;
      const inner = parseOr();
      if (tokens[at] !== ")") throw new Error(`Unreadable: ${expression}`);
      at += 1;
      return inner;
    }
    let licence = tokens[at];
    if (!licence || licence === ")") {
      throw new Error(`Unreadable: ${expression}`);
    }
    at += 1;
    if (tokens[at] === "WITH") {
      licence += ` WITH ${tokens[at + 1]}`;
      at += 2;
    }
    return [[licence]];
  };
  const result = parseOr();
  if (at !== tokens.length) throw new Error(`Unreadable: ${expression}`);
  return result;
}

/** The texts to reproduce for a package. */
function texts(item) {
  const files = existsSync(item.directory) ? readdirSync(item.directory) : [];
  let chosen = files.filter((f) => LICENCE_FILE.test(f));
  if (item.declaredFile) chosen.push(item.declaredFile);
  // With one file per licence, take those of the licences in use.
  const hints = item.licences.map((l) => FILE_HINTS[l]).filter(Boolean);
  const matching = chosen.filter((f) => hints.some((h) => h.test(basename(f))));
  if (matching.length > 0) {
    const general = chosen.filter(
      (f) => !Object.values(FILE_HINTS).some((h) => h.test(basename(f))),
    );
    chosen = [...matching, ...general];
  }
  chosen.push(...files.filter((f) => /^notice/i.test(f)));
  const found = [...new Set(chosen)].sort().flatMap((file) => {
    try {
      const text = tidy(read(join(item.directory, file)));
      return text ? [text] : [];
    } catch (error) {
      // Some packages have a directory called "licenses".
      if (error.code === "EISDIR") return [];
      throw error;
    }
  });
  if (found.length > 0) return found;
  // The package has no text of its own, so use the standard one.
  const holders = item.authors.join(", ") || `the ${item.name} contributors`;
  return item.licences.map((licence) => {
    const path = `packaging/licenses/${licence}.txt`;
    if (!existsSync(path)) {
      throw new Error(
        `${item.name} has no licence text and ${path} is missing`,
      );
    }
    return tidy(
      read(path)
        .replace("<year> <copyright holders>", holders)
        .replace("<year> <owner>", holders),
    );
  });
}

function tidy(text) {
  return text
    .replaceAll("\r\n", "\n")
    .replaceAll(/[ \t]+$/gm, "")
    .replace(/^\n+|\n+$/g, "");
}

function render() {
  const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  packages.sort((a, b) =>
    compare(`${a.name} ${a.version}`, `${b.name} ${b.version}`),
  );
  const groups = new Map();
  for (const item of packages) {
    for (const text of texts(item)) {
      const key = createHash("sha256")
        .update(text.replaceAll(/\s+/g, " "))
        .digest("hex");
      const group = groups.get(key) ?? { text, items: [] };
      group.items.push(`${item.name} ${item.version}`);
      groups.set(key, group);
    }
  }
  const row = (p) =>
    `| [${p.name}](${p.source}) | ${p.version} | ${p.licences.join(" and ")} |`;
  const table = (ecosystem) =>
    [
      "| Package | Version | Used under |",
      "| --- | --- | --- |",
      ...packages.filter((p) => p.ecosystem === ecosystem).map(row),
    ].join("\n");
  const copyleft = packages.filter((p) =>
    p.licences.some((l) => !PERMISSIVE.includes(l)),
  );
  const parts = [
    "# Third-party notices",
    "Radar itself is under the MIT licence in `LICENSE`. This file lists what\n" +
      "ships inside the app besides it. It is generated by\n" +
      "`scripts/third-party-notices.sh`; do not edit it.",
    read("packaging/notices-data.md").trim(),
    `## Rust crates\n\n${table("cargo")}`,
    `## JavaScript packages\n\n${table("npm")}`,
  ];
  if (copyleft.length > 0) {
    parts.push(
      "## Source code of components under the Mozilla Public License\n\n" +
        "These are used without changes. Their source code is available under\n" +
        "the terms of the Mozilla Public License 2.0 at:\n\n" +
        copyleft
          .map((p) => `- ${p.name} ${p.version}: <${p.source}>`)
          .join("\n"),
    );
  }
  parts.push("## Licence texts");
  for (const { text, items } of groups.values()) {
    parts.push(`### ${items.join(", ")}\n\n${fence(text)}`);
  }
  return `${parts.join("\n\n")}\n`;
}

/** A code block whose fence is longer than any inside the text. */
function fence(text) {
  const longest = Math.max(
    2,
    ...[...text.matchAll(/`+/g)].map((match) => match[0].length),
  );
  const marks = "`".repeat(longest + 1);
  return `${marks}text\n${text}\n${marks}`;
}
