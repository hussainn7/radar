import type { Millis, NameBook } from "../contract";
import type { GapReason } from "../ipc/generated/GapReason";
import type { GeoStatus } from "../ipc/generated/GeoStatus";
import type { Transport } from "../ipc/generated/Transport";
import type { AppMetric, CountryMetric, NoData } from "./derive";
import type { Fact } from "./facts";
import {
  amount,
  clock,
  duration,
  people,
  plural,
  share,
  speed,
  text,
} from "./format";
import type { Kind, Zone } from "./kinds";

export const KIND_LABEL: Record<Kind, string> = {
  web: "Web pages and apps",
  mail: "Mail",
  time: "Setting the clock",
  push: "Notifications",
  names: "Looking up names",
  files: "Sharing files",
  remote: "Remote login",
  calls: "Calls and streaming",
  nearby: "Devices nearby",
  other: "Something else",
};

export const ZONE_LABEL: Record<Zone, string> = {
  internet: "The internet",
  home: "Local network",
  mac: "Inside this Mac",
  other: "Other",
};

export const TRANSPORT_LABEL: Record<Transport, string> = {
  tcp: "TCP",
  udp: "UDP",
  quic: "QUIC",
  other: "Other",
};

export const TRANSPORT_NOTE: Record<Transport, string> = {
  tcp: "checks that everything arrives",
  udp: "quick notes, no receipt",
  quic: "a newer way to load web pages",
  other: "something rarer",
};

export const APP_METRICS: readonly (readonly [AppMetric, string])[] = [
  ["data", "Data"],
  ["addresses", "Addresses"],
  ["countries", "Countries"],
  ["fresh", "New"],
];

export const COUNTRY_METRICS: readonly (readonly [CountryMetric, string])[] = [
  ["addresses", "Addresses"],
  ["connections", "Connections"],
  ["data", "Data"],
];

/** How a number is defined, and what it cannot tell. One sentence each. */
export const ABOUT = {
  speed:
    "Data per second, averaged over 5 seconds, from connections macOS keeps a reliable count for, so the real speed can be higher.",
  data: "Everything counted while Radar was watching; what connections had carried before Radar began to watch, and during gaps, is missing, so the real amount can be higher.",
  apps: {
    data: "Downloaded and uploaded data that could be counted for each app, so the real amount can be higher.",
    addresses:
      "Different addresses each app was connected to; one service can use many addresses.",
    countries:
      "Countries of the addresses each app was connected to, as far as their location is known.",
    fresh:
      "Connections that began while Radar was watching; one web page can open dozens.",
  } satisfies Record<AppMetric, string>,
  countries:
    "Where the addresses are according to the location file on this Mac; a nearby copy of a service or a VPN can be the last stop Radar sees, not the final one.",
  kinds:
    "Guessed from the port number alone, by number of connections; Radar never looks inside them, and any app may use any port.",
  zones:
    "By the type of address: the local network is your home or office, and can be a VPN too; traffic inside this Mac never leaves it.",
  stays:
    "The time between the first and the last moment Radar saw each connection; it may have been open before or after that, so every time is an “at least”.",
  started:
    "“Already open” means that it was there when Radar started to watch, so nobody knows since when.",
  transports:
    "The way data is packed and delivered; it says nothing about what is inside.",
  share: "This app’s part of what Radar saw for all apps together.",
} as const;

export const FACT_TITLE: Record<Fact["kind"], string> = {
  globetrotter: "Globetrotter",
  heavyLifter: "Heavy lifter",
  chatterbox: "Chatterbox",
  marathon: "Marathon",
  newestCountry: "Newest country",
  busiest: "Busiest moment",
  quiet: "Quiet one",
};

export const FACT_ABOUT: Record<Fact["kind"], string> = {
  globetrotter:
    "The app whose addresses are in the most countries, counting only addresses with a known location.",
  heavyLifter:
    "The app with the most downloaded and uploaded data together, counting only what macOS keeps a reliable count for.",
  chatterbox:
    "The app that opened or received the most connections that began while Radar was watching.",
  marathon:
    "The connection with the longest time between the first and the last moment Radar saw it; it may have been open even longer.",
  newestCountry:
    "The country whose first connection came last while Radar was watching; it may have been contacted before that.",
  busiest:
    "The 5 seconds with the most data, downloaded and uploaded together.",
  quiet:
    "The app with the least data among those whose connections can all be counted.",
};

export function gapText(reason: GapReason, at: string): string {
  switch (reason) {
    case "sleep":
      return `This Mac was asleep at ${at}.`;
    case "stalled":
      return `Radar missed the moment at ${at}.`;
    case "notCollecting":
      return `Radar was not watching at ${at}.`;
  }
}

export function noDataText(why: NoData, app: string | null): string {
  switch (why) {
    case "soon":
      return "Still measuring. The first speeds show up after a few seconds.";
    case "forgotten":
      return "Radar remembers speeds for 30 minutes. This moment is older.";
    case "uncounted":
      return app === null
        ? "macOS did not say how much data is moving, so there is no speed to show."
        : `macOS did not say how much data ${app} is moving, so there is no speed to show.`;
  }
}

export function noCountryText(
  internetAddresses: number,
  geo: GeoStatus | undefined,
): string {
  if (internetAddresses === 0) return "No internet addresses so far.";
  switch (geo?.kind) {
    case "ready":
      return "None of these addresses is in the location file.";
    case "failed":
      return "The location file could not be read, so nothing can be placed. You can choose another one in Settings.";
    case "missing":
      return "There is no location file on this Mac yet, so nothing can be placed. You can add one in Settings.";
    case undefined:
      return "No location is known for these addresses.";
  }
}

/** One short sentence, true by the definition in `FACT_ABOUT`. */
export function factText(fact: Fact, names: NameBook, today: Millis): string {
  switch (fact.kind) {
    case "globetrotter": {
      const reached = plural(fact.countries, "country", "countries");
      return `${who(fact.appIds, names)} reached ${reached}${each(fact.appIds)}.`;
    }
    case "heavyLifter": {
      const moved = text(amount(fact.bytes));
      return fact.appIds.length > 1
        ? `${who(fact.appIds, names)} moved ${moved} each.`
        : `${who(fact.appIds, names)} moved ${moved}, ${share(fact.share, 1)} of all data.`;
    }
    case "chatterbox": {
      const made = plural(fact.connections, "new connection");
      return `${who(fact.appIds, names)} had ${made}${each(fact.appIds)}.`;
    }
    case "marathon": {
      const { appIds, open } = fact;
      const verb = !open
        ? "kept"
        : appIds.length > 1
          ? "have kept"
          : "has kept";
      return `${who(appIds, names)} ${verb} a connection for at least ${duration(fact.ms)}.`;
    }
    case "newestCountry": {
      const countries = people(
        fact.countries.map((code) => names.country(code)),
      );
      return `${countries}, first seen at ${clock(fact.at, today)}.`;
    }
    case "busiest":
      return `${text(speed(fact.perSecond))} at ${clock(fact.at, today)}.`;
    case "quiet": {
      const moved =
        fact.bytes === 0
          ? "moved no data at all"
          : `moved only ${text(amount(fact.bytes))}${each(fact.appIds)}`;
      return `${who(fact.appIds, names)} ${moved}.`;
    }
  }
}

function who(appIds: readonly string[], names: NameBook): string {
  return people(appIds.map((id) => names.app(id)));
}

function each(appIds: readonly string[]): string {
  return appIds.length > 1 ? " each" : "";
}
