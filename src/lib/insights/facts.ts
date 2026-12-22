import type { Millis } from "../contract";
import type { SpeedPoint } from "./traffic";

type Of<Kind extends Fact["kind"]> = Extract<Fact, { kind: Kind }>;

/** `appIds` and `countries` hold everyone who shares the first place. */
export type Fact =
  | { kind: "globetrotter"; appIds: string[]; countries: number }
  | { kind: "chatterbox"; appIds: string[]; connections: number }
  | { kind: "heavyLifter"; appIds: string[]; bytes: number; share: number }
  | { kind: "marathon"; appIds: string[]; ms: number; open: boolean }
  | { kind: "quiet"; appIds: string[]; bytes: number }
  | { kind: "newestCountry"; countries: string[]; at: Millis }
  | { kind: "busiest"; at: Millis; stepMs: number; perSecond: number };

/** What is compared about an app. */
export interface Contender {
  appId: string;
  countries: number;
  fresh: number;
  connections: number;
  /** Connections with reliable counters. */
  counted: number;
  /** `null` if none of its data could be counted. */
  bytes: number | null;
  /** Longest time one of its connections was observed. */
  longestMs: number;
  longestOpen: boolean;
}

export interface CountryStart {
  code: string;
  /** First observation. */
  at: Millis;
  /** It was already open then, so it began at some unknown time before. */
  already: boolean;
}

export interface FactSource {
  /** Apps that can be named. */
  apps: readonly Contender[];
  /** Restricts the facts to those about this app. */
  appId: string | null;
  countries: readonly CountryStart[];
  totalBytes: number;
  unlistedBytes: number;
  points: readonly SpeedPoint[];
  stepMs: number;
}

/** A first place shared by more than this says nothing about anyone. */
const MAX_TIED = 3;
const MIN_COUNTRIES = 2;
const MIN_NEW = 3;
const MIN_BYTES = 100_000;
const MIN_LONGEST_MS = 60_000;
const MIN_POINTS = 6;
const MIN_PEAK = 10_000;

/** Only what is true by its definition and tells something. */
export function findFacts(source: FactSource): Fact[] {
  const { apps, appId } = source;
  const facts: Fact[] = [];
  const mine = (ids: string[]) => appId === null || ids.includes(appId);

  const traveller = leaders(apps, (app) => app.countries);
  if (traveller && traveller.value >= MIN_COUNTRIES && mine(traveller.appIds)) {
    const { appIds, value } = traveller;
    facts.push({ kind: "globetrotter", appIds, countries: value });
  }

  const lifter = leaders(apps, (app) => app.bytes ?? 0);
  if (
    lifter &&
    lifter.value >= MIN_BYTES &&
    // An app that was left out of a list could otherwise be ahead.
    lifter.value - lifter.next > source.unlistedBytes &&
    mine(lifter.appIds)
  ) {
    const { appIds, value } = lifter;
    const share = value / source.totalBytes;
    facts.push({ kind: "heavyLifter", appIds, bytes: value, share });
  }

  const talker = leaders(apps, (app) => app.fresh);
  if (talker && talker.value >= MIN_NEW && mine(talker.appIds)) {
    const { appIds, value } = talker;
    facts.push({ kind: "chatterbox", appIds, connections: value });
  }

  const marathon = longest(
    appId === null ? apps : apps.filter((app) => app.appId === appId),
  );
  if (marathon) facts.push(marathon);

  const newest = newestCountry(source.countries);
  if (newest) facts.push(newest);

  const busiest = busiestMoment(source.points, source.stepMs);
  if (busiest) facts.push(busiest);

  const quiet = quietest(apps);
  if (quiet && source.unlistedBytes === 0 && mine(quiet.appIds)) {
    facts.push(quiet);
  }
  return facts;
}

/**
 * Who has the most, everyone who shares it, and the most of the rest. `null` if
 * too many share it or there is nobody to compare with.
 */
function leaders(
  apps: readonly Contender[],
  of: (app: Contender) => number,
): { appIds: string[]; value: number; next: number } | null {
  let value = 0;
  let next = 0;
  let appIds: string[] = [];
  for (const app of apps) {
    const own = of(app);
    if (own > value) {
      next = value;
      value = own;
      appIds = [app.appId];
    } else if (own === value) {
      appIds.push(app.appId);
    } else if (own > next) {
      next = own;
    }
  }
  if (value === 0 || next === 0 || appIds.length > MAX_TIED) return null;
  return { appIds, value, next };
}

/** Shared by many when they were all open from the start, which is a fact too. */
function longest(apps: readonly Contender[]): Of<"marathon"> | null {
  const ms = Math.max(0, ...apps.map((app) => app.longestMs));
  if (ms < MIN_LONGEST_MS) return null;
  const first = apps.filter((app) => app.longestMs === ms);
  return {
    kind: "marathon",
    appIds: first.map((app) => app.appId),
    ms,
    open: first.every((app) => app.longestOpen),
  };
}

/** Among apps of which every connection could be counted. */
function quietest(apps: readonly Contender[]): Of<"quiet"> | null {
  const known = apps.filter(
    (app) => app.bytes !== null && app.counted === app.connections,
  );
  if (known.length < 3) return null;
  const bytes = Math.min(...known.map((app) => app.bytes!));
  const last = known.filter((app) => app.bytes === bytes);
  if (last.length > MAX_TIED || last.length === known.length) return null;
  return { kind: "quiet", appIds: last.map((app) => app.appId), bytes };
}

/** `null` if one that was first seen later may in truth have come before. */
function newestCountry(countries: readonly CountryStart[]): Fact | null {
  const at = Math.max(...countries.map((country) => country.at));
  const last = countries.filter((country) => country.at === at);
  if (last.length > MAX_TIED || last.length === countries.length) return null;
  if (last.some((country) => country.already)) return null;
  return { kind: "newestCountry", countries: last.map((c) => c.code), at };
}

/** Only if it stands out: alone, and at least twice the average. */
function busiestMoment(
  points: readonly SpeedPoint[],
  stepMs: number,
): Fact | null {
  let observed = 0;
  let sum = 0;
  let perSecond = 0;
  let at: Millis | null = null;
  for (const { start, down, up } of points) {
    if (down === null || up === null) continue;
    const both = down + up;
    observed += 1;
    sum += both;
    if (both > perSecond) {
      perSecond = both;
      at = start;
    } else if (both === perSecond) {
      at = null;
    }
  }
  if (at === null || observed < MIN_POINTS || perSecond < MIN_PEAK) return null;
  if (perSecond < (2 * sum) / observed) return null;
  return { kind: "busiest", at, stepMs, perSecond };
}
