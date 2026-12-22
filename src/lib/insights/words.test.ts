import { expect, it } from "vitest";
import type { App } from "../ipc/generated/App";
import type { Fact } from "./facts";
import { fakeNames } from "./testing";
import { FACT_ABOUT, factText } from "./words";

const apps = new Map(
  ["Harbor", "Quill", "Cadence"].map((name): [string, App] => [
    name,
    { id: name, name, kind: "app", alias: null },
  ]),
);
const NOON = new Date(2026, 11, 22, 12, 5).getTime();
const say = (fact: Fact, concealed = false) =>
  factText(fact, fakeNames(apps, concealed), NOON).replaceAll(" ", " ");

it.each<[Fact, string]>([
  [
    { kind: "globetrotter", appIds: ["Harbor"], countries: 9 },
    "Harbor reached 9 countries.",
  ],
  [
    { kind: "globetrotter", appIds: ["Harbor", "Quill"], countries: 3 },
    "Harbor and Quill reached 3 countries each.",
  ],
  [
    { kind: "heavyLifter", appIds: ["Harbor"], bytes: 3e6, share: 0.6 },
    "Harbor moved 3.0 MB, 60% of all data.",
  ],
  [
    {
      kind: "chatterbox",
      appIds: ["Harbor", "Quill", "Cadence"],
      connections: 12,
    },
    "Harbor and 2 others had 12 new connections each.",
  ],
  [
    { kind: "marathon", appIds: ["Quill"], ms: 125_000, open: true },
    "Quill has kept a connection for at least 2 min.",
  ],
  [
    { kind: "marathon", appIds: ["Quill", "Harbor"], ms: 125_000, open: true },
    "Quill and Harbor have kept a connection for at least 2 min.",
  ],
  [
    { kind: "marathon", appIds: ["Quill"], ms: 125_000, open: false },
    "Quill kept a connection for at least 2 min.",
  ],
  [
    { kind: "newestCountry", countries: ["JP"], at: NOON },
    "Japan, first seen at 12:05.",
  ],
  [
    { kind: "busiest", stepMs: 5000, perSecond: 2.5e6, at: NOON },
    "2.5 MB/s at 12:05.",
  ],
  [
    { kind: "quiet", appIds: ["Quill"], bytes: 0 },
    "Quill moved no data at all.",
  ],
  [
    { kind: "quiet", appIds: ["Quill"], bytes: 124 },
    "Quill moved only 124 bytes.",
  ],
])("says %o", (fact, expected) => {
  expect(say(fact)).toBe(expected);
});

it("uses the aliases while names are hidden", () => {
  expect(
    say({ kind: "newestCountry", countries: ["JP"], at: NOON }, true),
  ).toBe("Country 1, first seen at 12:05.");
  expect(say({ kind: "quiet", appIds: ["Quill"], bytes: 0 }, true)).toBe(
    "App 1 moved no data at all.",
  );
});

it("explains every fact in one sentence", () => {
  for (const about of Object.values(FACT_ABOUT)) {
    expect(about).toMatch(/^[A-Z][^.]*\.$/);
  }
});
