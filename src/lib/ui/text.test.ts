import { describe, expect, it } from "vitest";
import {
  formatBytes,
  formatCoordinates,
  formatCount,
  formatDuration,
  formatShare,
} from "./format";
import { headline, type Facts } from "./headline";
import { createAliases, Names } from "./names";
import { APPS, HARBOR, PLACES, T0, app, connection } from "./testing";
import {
  interfaceName,
  lastObserved,
  trafficKind,
  unmappedReason,
} from "./wording";

describe("numbers", () => {
  it("read as a person would write them", () => {
    expect(formatDuration(999)).toBe("1 s");
    expect(formatDuration(60_000)).toBe("1 min");
    expect(formatDuration(3_725_000)).toBe("1 h 2 min");
    expect(formatCount(1, "app")).toBe("1 app");
    expect(formatCount(12_000, "address")).toBe("12,000 addresses");
    expect(formatCount(3, "country")).toBe("3 countries");
    expect(formatBytes(999)).toBe("999 bytes");
    expect(formatBytes(999_600)).toBe("1.0 MB");
    expect(formatCoordinates(-33.44, 2.3)).toBe("33.4° S, 2.3° E");
  });

  it("never round coverage up to all", () => {
    expect(formatShare(999, 1000)).toBe("99%");
    expect(formatShare(1000, 1000)).toBe("100%");
  });
});

describe("wording", () => {
  it("keeps the bounds of an ending apart within one second", () => {
    const ended = { lastSeen: T0 + 100, missingAt: T0 + 900 };
    expect(lastObserved(connection({ ended }), T0)).toMatch(
      /^Closed between \S+\.1 and \S+\.9$/,
    );
  });

  it("puts the date in front of times on another day", () => {
    const ended = { lastSeen: T0, missingAt: T0 + 1000 };
    const later = T0 + 3 * 24 * 3600 * 1000;
    expect(lastObserved(connection({ ended }), later)).toMatch(/1 Jan, /);
  });

  it("names tunnels and reasons", () => {
    expect(interfaceName("utun4")).toBe("utun4, a tunnel interface");
    expect(unmappedReason("public", { kind: "missing" })).toBe(
      "No map data yet",
    );
  });

  it("guesses the kind of traffic from the port that was called", () => {
    expect(trafficKind(connection())).toBe("Web (secure port)");
    const called = { direction: "incoming", localPort: 22 } as const;
    expect(trafficKind(connection({ ...called, remotePort: 443 }))).toBe(
      "Remote login",
    );
    expect(trafficKind(connection({ remotePort: 4242 }))).toBe(
      "Something else",
    );
    expect(trafficKind(connection({ remotePort: null }))).toBe("Kind unknown");
  });
});

describe("names", () => {
  const known = new Map(APPS.map((app) => [app.id, app]));
  known.set(
    "tool",
    app("tool", "App", { kind: "commandLine", alias: "toold" }),
  );
  const names = (concealed: boolean) =>
    new Names(concealed, createAliases(), known);

  it("write IPv6 with a port unambiguously", () => {
    const record = connection({ remoteIp: "2001:db8::1" });
    expect(names(false).remote(record)).toBe("[2001:db8::1]:443");
  });

  it("tell the technical name only when nothing is hidden", () => {
    expect(names(false).technical("tool")).toBe("toold");
    expect(names(false).technical(HARBOR)).toBeNull();
    expect(names(false).technical("never seen")).toBeNull();
    expect(names(true).technical("tool")).toBeNull();
  });

  it("replace names in a sentence without touching the aliases", () => {
    const hidden = names(true);
    expect(hidden.app(HARBOR)).toBe("App 1");
    expect(hidden.sentence("Harbor and Quill met App.")).toBe(
      "App 1 and App 2 met App 3.",
    );
    expect(names(false).sentence("Harbor.")).toBe("Harbor.");
  });

  it("know countries and flags, and hide both", () => {
    expect(names(false).country("DE")).toBe("Germany");
    expect(names(false).flag("DE")).toBe("🇩🇪");
    expect(names(false).country("not a code")).toBe("not a code");
    expect(names(false).flag("not a code")).toBeNull();
    const hidden = names(true);
    expect(hidden.country("JP")).toBe("Country 1");
    expect(hidden.place(PLACES[1]!)).toBe("Country 1");
    expect(hidden.country("DE")).toBe("Country 2");
    expect(hidden.flag("DE")).toBeNull();
    expect(hidden.mark(HARBOR)).toBe("1");
  });
});

describe("the headline", () => {
  const totals = {
    apps: 23,
    endpoints: 86,
    connections: 120,
    unmapped: 0,
    routesOmitted: 0,
  };
  const facts: Facts = {
    phase: "collecting",
    view: { gap: null, totals },
    contacts: { companies: [], countries: 7 },
    current: true,
    filtering: false,
    app: null,
    company: (name) => name.toUpperCase(),
  };
  const say = (change: Partial<Facts>) =>
    headline({ ...facts, ...change })
      .map(({ text }) => text)
      .join("");
  const seeing = (change: Partial<typeof totals>) => ({
    view: { ...facts.view, totals: { ...totals, ...change } },
  });

  it("is one plain sentence about what is on display", () => {
    expect(say({})).toBe("23 apps are talking to 86 addresses in 7 countries");
    const one = seeing({ apps: 1, endpoints: 1 });
    expect(say({ ...one, contacts: { companies: [], countries: 1 } })).toBe(
      "1 app is talking to 1 address in 1 country",
    );
    const nowhere = { companies: [], countries: 0 };
    expect(say({ app: "Harbor", contacts: nowhere })).toBe(
      "Harbor is talking to 86 addresses",
    );
    expect(say({ filtering: true })).toMatch(/^23 matching apps are/);
    expect(say(seeing({ endpoints: 0 }))).toBe(
      "Radar sees no connections outside this Mac right now",
    );
    expect(say({ ...seeing({ endpoints: 0 }), app: "Harbor" })).toBe(
      "Radar sees no connections of Harbor outside this Mac right now",
    );
  });

  it("speaks of companies where they are known", () => {
    const about = (companies: string[], app: string | null = null) =>
      say({ app, contacts: { companies, countries: 2 } });
    expect(about(["a", "b"])).toBe(
      "23 apps are talking to 2 companies in 2 countries",
    );
    expect(about(["a", "b"], "Harbor")).toBe(
      "Harbor is talking to 2 companies in 2 countries",
    );
    // A single one is named, by the name that privacy allows.
    expect(about(["a"], "Harbor")).toBe(
      "Harbor is talking to A in 2 countries",
    );
  });

  it("speaks of the past, of gaps and of failures as such", () => {
    expect(say({ current: false })).toMatch(/^23 apps were talking to 86/);
    expect(say({ current: false, ...seeing({ endpoints: 0 }) })).toBe(
      "Radar saw no connections outside this Mac",
    );
    const gap = { start: T0 - 1, end: T0 + 1, reason: "sleep" } as const;
    expect(say({ view: { ...facts.view, gap } })).toBe(
      "Nothing is known about this moment: the Mac was asleep",
    );
    expect(say({ phase: "failed" })).toBe("Radar is not watching right now");
    expect(say({ phase: null })).toBe("Getting ready to watch");
  });
});
