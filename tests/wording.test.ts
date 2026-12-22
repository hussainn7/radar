// The rules of docs/WORKING_AGREEMENT.md for what the interface may say. This
// finds words, not meanings: a person still has to read new text.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

const rules: [string, RegExp][] = [
  [
    "hints at malice",
    /\b(malicious|malware|suspicious|threats?|attack(s|ers?)?|hack(s|ed|ers?)?|spy(ing|ware)?|intruders?|dangerous|unsafe|leak(s|ed|ing)?|phon(es|ing|ed) home)\b/i,
  ],
  [
    "claims to know what the user did",
    /\b(while you (were|are) (away|idle|gone|asleep)|you (were|are) (idle|away)|(when|while) nobody)\b/i,
  ],
  [
    "claims to be complete",
    /\b(every (connection|packet|byte) (your|this) mac|all (traffic|connections) (of|on|from) (your|this) mac|sees everything|nothing (escapes|is hidden))\b/i,
  ],
  [
    "claims an exact place",
    /\b(exact (location|address|place|city)|pinpoint|precise location|located (in|at)|physical location)\b/i,
  ],
];

function sources(directory: string): string[] {
  let entries;
  try {
    entries = readdirSync(directory, { recursive: true, encoding: "utf8" });
  } catch {
    return [];
  }
  return entries
    .filter((name) => /\.(svelte|ts)$/.test(name))
    .filter((name) => !/\.test\.ts$|(^|\/)testing\.ts$/.test(name))
    .map((name) => join(directory, name));
}

/** Comments may name what the text must not say. */
function visible(source: string): string {
  return source
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
}

function violations(source: string): string[] {
  // Text in markup may be wrapped anywhere.
  const text = visible(source).replace(/\s+/g, " ");
  return rules.flatMap(([rule, pattern]) => {
    const found = pattern.exec(text);
    return found ? [`${rule}: "${found[0]}"`] : [];
  });
}

const files = [
  "src/App.svelte",
  "index.html",
  ...sources("src/lib/ui"),
  ...sources("src/lib/insights"),
];

describe("wording", () => {
  test.each(files)("%s keeps to the rules", (file) => {
    expect(violations(readFileSync(file, "utf8"))).toEqual([]);
  });

  test("the description of the app keeps to the rules", () => {
    const { bundle } = JSON.parse(
      readFileSync("src-tauri/tauri.conf.json", "utf8"),
    );
    expect(violations(bundle.shortDescription)).toEqual([]);
    expect(violations(bundle.longDescription)).toEqual([]);
  });

  test("the rules find what they are for", () => {
    for (const text of [
      "<p>A suspicious\n  connection</p>",
      "Where did your Mac connect while you were away?",
      "Radar shows every connection this Mac makes.",
      "The server is located in Berlin.",
    ]) {
      expect(violations(text)).toHaveLength(1);
    }
    expect(violations("<!-- never say suspicious --><p>Fine</p>")).toEqual([]);
  });
});
