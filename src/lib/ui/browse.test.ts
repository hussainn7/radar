import { fireEvent, screen, within } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GlobeUnavailable } from "../contract";
import type { CollectorError, ConnectionRecord, Status } from "../ipc";
import {
  APPS,
  HARBOR,
  QUILL,
  T0,
  app,
  cleanup,
  connection,
  fact,
  row,
  start,
  status,
  text,
} from "./testing";

afterEach(cleanup);

const user = userEvent.setup();
const press = (key: string, target: Element = document.body) =>
  fireEvent.keyDown(target, { key });

async function showing(
  connections: ConnectionRecord[],
  change: { now?: number; status?: Status } = {},
  options: Parameters<typeof start>[0] = {},
) {
  const setup = await start(options);
  setup.backend.snapshot({ now: T0 + 60_000, connections, ...change });
  setup.host.advance(120);
  return setup;
}

const two = () => [
  connection({ remoteIp: "203.0.113.7" }),
  connection({ appId: QUILL, remoteIp: "203.0.113.8", placeId: "jp" }),
];

describe("isolation", () => {
  it("follows a click, a second click and Escape", async () => {
    const { globe, host } = await showing(two());
    expect(globe.arcs).toHaveLength(2);
    await user.click(row(/Harbor/));
    host.advance(16);
    expect(globe.view?.isolatedAppId).toBe(HARBOR);
    expect(globe.arcs).toEqual([`${HARBOR}>ie`]);
    expect(row(/203\.0\.113\.7, Leinster, Ireland/)).toBeTruthy();
    // The other app stays in the list.
    expect(row(/Quill/)).toBeTruthy();

    await user.click(row(/Harbor/));
    host.advance(16);
    expect(globe.view?.isolatedAppId).toBeNull();
    await user.click(row(/Quill/));
    press("Escape");
    host.advance(16);
    expect(globe.view?.isolatedAppId).toBeNull();
  });

  it("works through the list with the keyboard alone", async () => {
    const { host, globe } = await showing(two());
    row(/Harbor/).focus();
    await user.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(row(/Quill/));
    await user.keyboard("{Enter}");
    host.advance(16);
    await user.keyboard("{ArrowDown}{Enter}");
    host.advance(16);
    expect(globe.focusRoute).toHaveBeenCalled();
    // The inspector takes the keyboard and gives it back.
    const panel = screen.getByRole("complementary");
    expect(panel.contains(document.activeElement)).toBe(true);
    await user.keyboard("{Escape}");
    await Promise.resolve();
    expect(document.activeElement).toBe(row(/203\.0\.113\.8/));
    await user.keyboard("{ArrowLeft}{ArrowLeft}");
    host.advance(16);
    expect(globe.view?.isolatedAppId).toBeNull();
  });

  it("keeps the row of an isolated app whose connections all ended", async () => {
    const setup = await showing(two());
    await user.click(row(/Quill/));
    const ended = { lastSeen: T0 + 60_000, missingAt: T0 + 61_000 };
    const [, quill] = two();
    setup.backend.snapshot({
      now: T0 + 65_000,
      connections: [{ ...quill!, ended }],
    });
    setup.host.advance(120);
    expect(row(/Quill, No outside connections at this moment/)).toBeTruthy();
    expect(text()).toContain("No connections seen at this moment");
  });

  it("renders only the rows in sight of 10,000", async () => {
    const many = Array.from({ length: 10_000 }, (_, i) =>
      connection({ remoteIp: `10.${i >> 16}.${(i >> 8) & 255}.${i & 255}` }),
    );
    const { host } = await showing(many);
    await user.click(row(/Harbor, 10,000 addresses/));
    host.advance(16);
    const rows = screen.getAllByRole("treeitem");
    expect(rows.length).toBeLessThan(60);
    expect(rows[1]?.getAttribute("aria-setsize")).toBe("10000");
    await user.keyboard("{End}");
    expect(document.activeElement?.getAttribute("aria-posinset")).toBe("10000");
  });
});

describe("companies", () => {
  const cloudy = () => [
    connection({ remoteIp: "203.0.113.7", company: "Google" }),
    connection({ remoteIp: "203.0.113.8", company: "Google" }),
    connection({ remoteIp: "203.0.113.9", company: "Otter Networks" }),
    connection({ remoteIp: "203.0.113.10", company: "Marmot Cloud" }),
    connection({ appId: QUILL, remoteIp: "203.0.113.11" }),
  ];

  it("are named in the headline and the list, the largest first", async () => {
    await showing(cloudy());
    expect(text()).toContain("2 apps are talking to 3 companies in 1 country");
    const harbor = row(/^Harbor, Google, Marmot Cloud \+1, 4 addresses$/);
    expect(harbor.textContent).toContain("Google, Marmot Cloud +1");
    expect(row(/^Quill, 1 address in 1 country$/)).toBeTruthy();
  });

  it("have a logo where there is one, and an initial otherwise", async () => {
    const { host } = await showing(cloudy());
    await user.click(row(/^Harbor/));
    host.advance(16);
    const google = row(/^203\.0\.113\.7, Google, Leinster, Ireland/);
    expect(google.querySelector(".mark svg")).not.toBeNull();
    const otter = row(/^203\.0\.113\.9, Otter Networks/);
    expect(otter.querySelector(".letter")?.textContent?.trim()).toBe("O");
  });

  it("are what an arc leads to when it is pointed at", async () => {
    const { globe, host } = await showing(cloudy());
    const [harbor, quill] = globe.view!.routes;
    globe.hover({ kind: "route", id: harbor!.id }, 10, 10);
    host.advance(16);
    const tip = () => document.querySelector(".tip")!.textContent;
    expect(tip()).toMatch(/Harbor\s+to Google, Otter Networks \+1/);
    globe.hover({ kind: "route", id: quill!.id }, 10, 10);
    host.advance(16);
    expect(tip()).toMatch(/Quill\s+1 connection/);
  });

  it("are found by the search and explained by the inspector", async () => {
    const { host } = await showing(cloudy());
    await user.type(screen.getByRole("textbox", { name: "Search" }), "otter");
    host.advance(16);
    expect(text()).toContain("4 addresses hidden by your filter");
    await user.click(row(/^Harbor, Otter Networks/));
    host.advance(16);
    await user.click(row(/^203\.0\.113\.9/));
    host.advance(16);
    expect(fact("Company")).toContain("Otter Networks");
    expect(fact("Company")).toContain("may host the service of someone else");
  });
});

describe("the inspector", () => {
  const time = (at: number) =>
    new Intl.DateTimeFormat("en-GB", { timeStyle: "medium" }).format(at);

  it("says how well each fact is known", async () => {
    const { globe, host } = await showing([
      connection({
        remoteIp: "203.0.113.7",
        preexisting: true,
        direction: "unknown",
        transport: "udp",
        state: null,
        attribution: "pidOnly",
        counters: { bytesIn: 1200, bytesOut: 300, reliable: false },
        ended: { lastSeen: T0 + 70_000, missingAt: T0 + 71_000 },
      }),
    ]);
    globe.select({ kind: "route", id: globe.view!.routes[0]!.id });
    host.advance(16);
    expect(screen.getByRole("heading", { level: 2 }).textContent).toContain(
      "Leinster, Ireland",
    );
    expect(fact("Address")).toBe("203.0.113.7:443");
    expect(fact("Kind")).toContain("UDP, port 443");
    expect(fact("First seen")).toBe(`Already open at ${time(T0)}`);
    expect(fact("Last seen")).toBe(
      `Closed between ${time(T0 + 70_000)} and ${time(T0 + 71_000)}`,
    );
    expect(fact("Where")).toContain("Approximate, region level");
    expect(fact("Where")).toContain("from the local database");
    expect(fact("Where")).toMatch(/CDN edge\) or a VPN exit/);
    expect(fact("Who called")).toContain("Who called is unknown");
    expect(fact("State")).toBe("Not reported");
    expect(fact("How we know")).toContain(
      "a reused number cannot be ruled out",
    );
    expect(fact("Data")).toContain("Not available");
    expect(text()).not.toContain("1.2 KB");
  });

  it("shows bytes only when they are reliable, and leaves them out if absent", async () => {
    const reliable = { bytesIn: 1_234_000, bytesOut: 300, reliable: true };
    const { globe, host } = await showing([
      connection({ remoteIp: "203.0.113.7", counters: reliable }),
      connection({ remoteIp: "203.0.113.8", placeId: "jp" }),
    ]);
    const routes = globe.view!.routes;
    globe.select({
      kind: "route",
      id: routes.find(({ placeId }) => placeId === "ie")!.id,
    });
    host.advance(16);
    expect(fact("Data")).toBe("1.2 MB downloaded, 300 bytes uploaded");
    expect(fact("Last seen")).toBe(`Still open at ${time(T0 + 60_000)}`);
    globe.select({
      kind: "route",
      id: routes.find(({ placeId }) => placeId === "jp")!.id,
    });
    host.advance(16);
    expect(fact("Data")).toBe("");
  });

  it("lists every connection of one arc", async () => {
    const { globe, host } = await showing([
      connection({ remoteIp: "203.0.113.7" }),
      connection({ remoteIp: "203.0.113.8", firstSeen: T0 + 5000 }),
      connection({
        remoteIp: "203.0.113.9",
        ended: { lastSeen: T0 + 9000, missingAt: T0 + 10_000 },
      }),
    ]);
    globe.select({ kind: "route", id: globe.view!.routes[0]!.id });
    host.advance(16);
    expect(text()).toContain("3 connections: 2 open, 1 earlier");
    const options = within(screen.getByRole("listbox")).getAllByRole("option");
    expect(options).toHaveLength(3);
    await user.click(options[1]!);
    expect(fact("Address")).toBe("203.0.113.8:443");
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("complementary")).toBeNull();
  });

  it("covers endpoints that are not on the globe, with the reason", async () => {
    const { host } = await showing([
      connection({ remoteIp: "192.168.1.9", scope: "private", placeId: null }),
      connection({ remoteIp: "203.0.113.250", placeId: null }),
      connection({
        remoteIp: null,
        endpointId: "unknown",
        scope: "unknown",
        placeId: null,
      }),
      connection({ remoteIp: "127.0.0.1", scope: "loopback", placeId: null }),
    ]);
    expect(text()).toContain("3 addresses not on the globe");
    await user.click(row(/Harbor, 3 addresses/));
    host.advance(16);
    expect(row(/192\.168\.1\.9, Local network, not on the globe/)).toBeTruthy();
    expect(row(/203\.0\.113\.250, Location unknown/)).toBeTruthy();
    expect(row(/Address not reported, Location unknown/)).toBeTruthy();
    expect(row(/127\.0\.0\.1, Inside this Mac/)).toBeTruthy();
    await user.click(row(/203\.0\.113\.250/));
    expect(fact("Where")).toContain("Radar does not guess");
  });
});

describe("filters", () => {
  const mixed = () => [
    connection({ remoteIp: "203.0.113.7" }),
    connection({ remoteIp: "203.0.113.8", direction: "incoming" }),
    connection({
      appId: QUILL,
      remoteIp: "192.168.1.9",
      scope: "private",
      placeId: null,
    }),
  ];

  it("say how much they leave out", async () => {
    const { host } = await showing(mixed());
    expect(text()).not.toContain("hidden by");
    await user.type(screen.getByRole("textbox", { name: "Search" }), "quill");
    host.advance(16);
    expect(text()).toContain("2 addresses hidden by your filter");
    expect(screen.queryByRole("treeitem", { name: /Harbor/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Clear" }));
    host.advance(16);
    expect(row(/Harbor/)).toBeTruthy();
  });

  it("narrow by address and direction", async () => {
    const { host, globe } = await showing(mixed());
    await user.click(screen.getByRole("button", { name: "Filters" }));
    const address = screen.getByRole("combobox", { name: "Where" });
    await user.selectOptions(address, "Not on the globe");
    host.advance(16);
    expect(text()).toContain("2 addresses hidden by your filter");
    expect(row(/Quill, 1 address/)).toBeTruthy();
    expect(globe.arcs).toEqual([]);

    await user.selectOptions(address, "Everywhere");
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Who called" }),
      "Someone called in",
    );
    host.advance(16);
    expect(row(/Harbor, 1 address in 1 country/)).toBeTruthy();
    expect(text()).toContain("2 addresses hidden by your filter");

    // Closing the filters removes them: none works out of sight.
    await user.click(screen.getByRole("button", { name: "Filters" }));
    host.advance(16);
    expect(row(/Quill/)).toBeTruthy();
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("offer a way out when nothing matches", async () => {
    const { host } = await showing(mixed());
    await user.type(screen.getByRole("textbox", { name: "Search" }), "zzz");
    host.advance(16);
    expect(text()).toContain("Nothing matches");
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    host.advance(16);
    expect(row(/Harbor/)).toBeTruthy();
  });
});

describe("shortcuts", () => {
  it("do nothing while typing", async () => {
    const setup = await showing(two());
    press("/");
    const search = screen.getByRole("textbox", { name: "Search" });
    expect(document.activeElement).toBe(search);
    await user.keyboard("harbor lp?/ ");
    setup.host.advance(16);
    expect((search as HTMLInputElement).value).toBe("harbor lp?/ ");
    expect(setup.backend.names()).toEqual(["connect"]);
    expect(setup.globe.resetCamera).not.toHaveBeenCalled();
    expect(text()).not.toContain("Looking back");
    expect(screen.queryByRole("complementary")).toBeNull();

    // Escape empties the field first, then leaves it.
    await user.keyboard("{Escape}");
    expect((search as HTMLInputElement).value).toBe("");
    await user.keyboard("{Escape}");
    expect(document.activeElement).not.toBe(search);
  });

  it("leave combinations to the system", async () => {
    const setup = await showing(two());
    fireEvent.keyDown(document.body, { key: "r", metaKey: true });
    fireEvent.keyDown(document.body, { key: "h", metaKey: true });
    expect(setup.globe.resetCamera).not.toHaveBeenCalled();
    expect(setup.backend.names()).toEqual(["connect"]);
    press("r");
    expect(setup.globe.resetCamera).toHaveBeenCalledOnce();
  });

  it("turn the globe only while it has focus", async () => {
    const { globe } = await showing(two());
    press("ArrowLeft");
    expect(globe.nudge).not.toHaveBeenCalled();
    press("ArrowLeft", screen.getByRole("application"));
    expect(globe.nudge).toHaveBeenCalledWith({ lon: -8 });
  });

  it("open help, and Escape closes one layer at a time", async () => {
    const { host, globe } = await showing(two());
    await user.click(row(/Harbor/));
    press("?");
    host.advance(16);
    expect(text()).toContain("Keyboard shortcuts");
    press("Escape");
    host.advance(16);
    expect(screen.queryByRole("complementary")).toBeNull();
    expect(globe.view?.isolatedAppId).toBe(HARBOR);
    press("Escape");
    host.advance(16);
    expect(globe.view?.isolatedAppId).toBeNull();
  });
});

describe("states", () => {
  const failures: Array<[CollectorError["code"], RegExp]> = [
    ["unavailable", /lacks the tool/],
    ["permissionDenied", /did not let Radar look/],
    ["unsupportedFormat", /unknown format/],
    ["exited", /stopped unexpectedly/],
    ["io", /Reading from the system tool failed/],
  ];

  it.each(failures)(
    "explains %s and never shows the demo",
    async (code, title) => {
      const error = { code, detail: "exit status 71" } as CollectorError;
      const setup = await showing([], {
        status: status({ phase: { phase: "failed", error } }),
      });
      expect(text()).toMatch(title);
      expect(text()).toContain("Reported: exit status 71");
      expect(text()).not.toContain("DEMO");
      expect(setup.backend.names()).toEqual(["connect"]);
      await user.click(screen.getByRole("button", { name: "Try again" }));
      expect(setup.backend.calls.at(-1)).toEqual(["setMode", "live"]);
      await setup.settle();
      await user.click(
        screen.getByRole("button", { name: "Open the demo instead" }),
      );
      expect(setup.backend.calls.at(-1)).toEqual(["setMode", "demo"]);
    },
  );

  it("explains a failed connection to the engine", async () => {
    await start({ fails: ["connect", new Error("Protocol 9")] });
    expect(text()).toContain("Radar could not start");
    expect(text()).toContain("Protocol 9");
    expect(text()).not.toContain("DEMO");
  });

  it("tells starting, probing, quiet, offline and stalled apart", async () => {
    const setup = await start();
    expect(text()).toContain("Waiting for the first look.");
    const show = (
      change: Partial<Status>,
      connections: ConnectionRecord[] = [],
    ) => {
      setup.backend.snapshot({ status: status(change), connections });
      setup.host.advance(120);
      return text();
    };
    const none = { activeConnections: 0, activeEndpoints: 0, observedApps: 0 };
    expect(show({ ...none, phase: { phase: "starting" } })).toContain(
      "Checking this Mac",
    );
    expect(show(none)).toContain("All quiet so far");
    expect(
      show(none, [
        connection({ remoteIp: "::1", scope: "loopback", placeId: null }),
      ]),
    ).toContain("No outside connections at this moment");
    expect(show({ phase: { phase: "stalled" } }, two())).toContain(
      "No new data",
    );
    expect(row(/Harbor/)).toBeTruthy();
  });

  it("names no time and moves nowhere before the first sample", async () => {
    const setup = await start();
    const nothing = { now: 0, historyStart: 0, connections: [] };
    for (const phase of ["starting", "stopped"] as const) {
      setup.backend.snapshot({
        ...nothing,
        status: status({ phase: { phase } }),
      });
      setup.host.advance(120);
      press(" ");
      press("ArrowLeft", screen.getByRole("slider"));
      setup.host.advance(120);
      expect(text()).toContain("Nothing seen yet");
      expect(text()).not.toMatch(/\d\d:\d\d|Looking back/);
    }
  });

  it("marks the demo at all times", async () => {
    const setup = await showing(two(), { status: status({ mode: "demo" }) });
    const mark = () => text().includes("DEMO · synthetic data");
    expect(mark()).toBe(true);
    for (const key of ["p", "?", "Escape", " "]) {
      press(key);
      setup.host.advance(16);
      expect(mark()).toBe(true);
    }
    await user.click(screen.getByRole("button", { name: "Demo" }));
    expect(setup.backend.calls.at(-1)).toEqual(["setMode", "live"]);
    setup.backend.snapshot({ status: status({ mode: "live" }) });
    setup.host.advance(120);
    expect(mark()).toBe(false);
  });

  it("stays usable without WebGL and without a location database", async () => {
    const setup = await showing(
      [connection({ remoteIp: "203.0.113.7", placeId: null })],
      { status: status({ geo: { kind: "missing" } }) },
      { globeError: new GlobeUnavailable() },
    );
    expect(text()).toContain("it needs WebGL");
    expect(text()).toContain("nothing can be placed on the globe");
    await user.click(row(/Harbor/));
    setup.host.advance(16);
    await user.click(row(/203\.0\.113\.7, No map data yet/));
    expect(fact("Address")).toBe("203.0.113.7:443");
  });

  it("does not blame WebGL for another failure of the globe", async () => {
    const silent = vi.spyOn(console, "error").mockReturnValue();
    await showing(two(), {}, { globeError: new Error("shader") });
    expect(text()).toContain("The globe could not be drawn.");
    expect(text()).not.toContain("WebGL");
    expect(silent).toHaveBeenCalledOnce();
    silent.mockRestore();
  });

  it("explains coverage and blind spots", async () => {
    const setup = await showing(two(), {
      status: status({
        attributedConnections: 94,
        activeConnections: 100,
        socketsWithoutRemote: 3,
        droppedSamples: 2,
        capabilities: {
          source: "nettop",
          osVersion: "15.6",
          sampleIntervalMs: 1000,
          ownProcesses: "yes",
          otherUsersProcesses: "no",
          processStartTime: "partial",
          byteCounters: "yes",
          tcp: "yes",
          udp: "partial",
          blindSpots: ["Traffic inside a VPN looks like one connection."],
        },
      }),
    });
    const trigger = screen.getByRole("button", {
      name: "App known for 94% of connections",
    });
    await user.click(trigger);
    expect(text()).toContain(
      "94 of 100 open connections belong to an app we know.",
    );
    expect(text()).toContain("3 sockets showed no address");
    expect(text()).toContain("2 samples came too late");
    expect(text()).toContain("Traffic inside a VPN looks like one connection.");
    await user.keyboard("{Escape}");
    setup.host.advance(16);
    expect(text()).not.toContain("What it cannot see");
    expect(document.activeElement).toBe(trigger);
  });
});

describe("settings", () => {
  const open = () =>
    user.click(screen.getByRole("button", { name: "Settings" }));

  it("set the origin by a click on the globe or by typing", async () => {
    const setup = await showing(two());
    expect(setup.globe.view?.origin).toEqual({ kind: "neutral" });
    await open();
    expect(text()).toContain("Radar never works out where you are.");
    await user.click(screen.getByRole("button", { name: "Pick on the globe" }));
    setup.host.advance(16);
    setup.globe.select({ kind: "surface", lat: 48.85, lon: 2.35 });
    await setup.settle();
    expect(setup.globe.view?.origin).toMatchObject({ lat: 48.85, lon: 2.35 });

    await user.type(screen.getByLabelText("Latitude"), "95");
    await user.type(screen.getByLabelText("Longitude"), "10{Enter}");
    expect(text()).toContain("Latitude is −90 to 90");
    expect(setup.backend.settings.origin).toMatchObject({ lat: 48.85 });
    await user.clear(screen.getByLabelText("Latitude"));
    await user.type(screen.getByLabelText("Latitude"), "-33,4{Enter}");
    await setup.settle();
    expect(setup.backend.settings.origin).toMatchObject({
      lat: -33.4,
      lon: 10,
    });

    await user.click(
      screen.getByRole("button", { name: "Use the neutral point" }),
    );
    await setup.settle();
    expect(setup.backend.settings.origin).toEqual({ kind: "neutral" });
  });

  it("keep history only if asked, and clear it only when confirmed", async () => {
    const setup = await showing(two());
    await open();
    const keep = screen.getByRole<HTMLInputElement>("checkbox");
    expect(keep.checked).toBe(false);
    await user.click(keep);
    await setup.settle();
    expect(setup.backend.settings.keepHistory).toBe(true);
    expect(text()).toContain("Turning this off deletes the saved files.");
    const saving = (history: Status["history"]) => {
      setup.backend.sample({ status: status({ history }) });
      setup.host.advance(16);
      return text();
    };
    expect(saving({ kind: "saving" })).toContain("Saving history");
    expect(saving({ kind: "failed", reason: "Disk is full" })).toMatch(
      /could not be saved.*Disk is full/,
    );
    const days = screen.getByRole("spinbutton");
    await user.clear(days);
    await user.type(days, "90{Tab}");
    await setup.settle();
    expect(setup.backend.settings.retentionDays).toBe(30);

    await user.click(screen.getByRole("button", { name: "Clear history…" }));
    expect(setup.backend.names()).not.toContain("clearHistory");
    await user.click(screen.getByRole("button", { name: "Clear" }));
    expect(setup.backend.names()).toContain("clearHistory");
  });

  it("show the database and what it asks to be credited with", async () => {
    const attribution = "Contains data by Example, CC BY 4.0";
    const setup = await showing(two(), {
      status: status({
        geo: {
          kind: "ready",
          name: "City Lite",
          built: "2026-11",
          attribution,
          imported: true,
        },
      }),
    });
    await open();
    expect(text()).toContain("City Lite, built 2026-11");
    expect(text()).toContain(attribution);
    setup.backend.failures.set("importGeoDatabase", "Not a database");
    await user.click(screen.getByRole("button", { name: "Import…" }));
    await setup.settle();
    expect(text()).toContain("Not a database");
    await user.click(screen.getByRole("button", { name: "Remove" }));
    expect(setup.backend.names()).toContain("removeGeoDatabase");
  });
});

describe("colours", () => {
  it("are one per app, the same in the list and on the globe", async () => {
    const { globe, host } = await showing(two());
    const colors = globe.view!.colors!;
    expect(colors.size).toBe(2);
    expect(colors.get(HARBOR)).not.toBe(colors.get(QUILL));
    const tile = row(/Harbor/).querySelector<HTMLElement>(".letter")!;
    tile.style.color = colors.get(HARBOR)!;
    expect(tile.style.background).toBe(tile.style.color);

    await user.click(screen.getByRole("button", { name: "Filters" }));
    await user.click(screen.getByRole("radio", { name: "Direction" }));
    host.advance(16);
    expect(globe.view!.colors).toBeNull();
    expect(text()).toContain("Someone called in");
  });

  it("give way to the icon of the app, asked for once", async () => {
    const setup = await start();
    setup.backend.icons.set(HARBOR, "data:image/png;base64,AAAA");
    setup.backend.snapshot({ connections: two() });
    setup.host.advance(120);
    await setup.settle();
    setup.run(3);
    expect(row(/Harbor/).querySelector("img")?.src).toContain("AAAA");
    expect(row(/Quill/).querySelector(".letter")?.textContent).toContain("Q");
    const asked = setup.backend.calls.filter(([name]) => name === "appIcon");
    expect(asked).toHaveLength(2);
  });

  it("start over with the apps of the demo", async () => {
    const setup = await showing(two());
    const demo = app("demo", "Demo app");
    setup.backend.snapshot({
      status: status({ mode: "demo" }),
      apps: [demo],
      connections: [connection({ appId: demo.id })],
    });
    setup.host.advance(120);
    expect([...setup.globe.view!.colors!.keys()]).toEqual([demo.id]);
  });
});

describe("the services of macOS", () => {
  const MAIL = "app:/System/Applications/Mail.app";
  const system = { kind: "system" } as const;
  const SERVICES = [
    app("exe:/usr/libexec/almanacd", "almanacd", system),
    app("exe:/usr/libexec/chimed", "Clock sync", {
      ...system,
      alias: "chimed",
    }),
    app("exe:/usr/libexec/ledgerd", "ledgerd", system),
  ];
  const crowd = async () => {
    const setup = await start();
    const ips = ["203.0.113.1", "203.0.113.1", "203.0.113.2"];
    setup.backend.snapshot({
      now: T0 + 60_000,
      apps: [...APPS, app(MAIL, "Mail", system), ...SERVICES],
      connections: [
        ...SERVICES.map(({ id }, i) =>
          connection({ appId: id, remoteIp: ips[i]! }),
        ),
        connection({ appId: MAIL, remoteIp: "203.0.113.3" }),
        ...two(),
      ],
    });
    setup.host.advance(120);
    return setup;
  };
  const heading = () => row(/3 macOS services, 2 addresses in 1 country/);

  it("are one row below the apps people know, and count all the same", async () => {
    const { globe } = await crowd();
    expect(row(/Mail/)).toBeTruthy();
    expect(heading().getAttribute("aria-expanded")).toBe("false");
    expect(heading().getAttribute("aria-setsize")).toBe("4");
    expect(screen.queryByRole("treeitem", { name: /almanacd/ })).toBeNull();
    expect(text()).toContain("6 apps are talking to 5 addresses");
    expect(globe.arcs).toHaveLength(6);
  });

  it("open and close by pointer and by keyboard", async () => {
    const { host } = await crowd();
    await user.click(heading());
    host.advance(16);
    expect(row(/almanacd/).getAttribute("aria-level")).toBe("2");
    expect(row(/almanacd/).getAttribute("aria-setsize")).toBe("3");
    press("ArrowDown", heading());
    await Promise.resolve();
    host.advance(16);
    press("ArrowLeft", row(/almanacd/));
    await Promise.resolve();
    expect(document.activeElement).toBe(heading());
    press("ArrowLeft", heading());
    host.advance(16);
    expect(screen.queryByRole("treeitem", { name: /almanacd/ })).toBeNull();
  });

  it("are listed one by one and found by their technical name", async () => {
    const { host } = await crowd();
    await user.type(screen.getByLabelText("Search"), "chimed");
    host.advance(120);
    expect(row(/^Clock sync, 1 address in 1 country, chimed$/)).toBeTruthy();
    expect(screen.queryByRole("treeitem", { name: /services/ })).toBeNull();
  });
});

describe("the insights", () => {
  const column = () => screen.queryByRole("region", { name: "Insights" });
  const stats = () => screen.queryByRole("region", { name: "Stats" });

  async function resize(width: number) {
    window.innerWidth = width;
    await fireEvent(window, new Event("resize"));
  }
  afterEach(() => resize(1024));

  it("are there by themselves in a wide window, and with I", async () => {
    await showing(two());
    expect(column()).toBeNull();
    await resize(1280);
    expect(column()).not.toBeNull();
    await press("i");
    expect(column()).toBeNull();
    await press("i");
    expect(column()).not.toBeNull();
  });

  it("make room for the inspector", async () => {
    const { globe, host } = await showing(two());
    await resize(1280);
    globe.select({ kind: "route", id: globe.view!.routes[0]!.id });
    host.advance(16);
    expect(column()).toBeNull();
    press("Escape");
    host.advance(16);
    expect(column()).not.toBeNull();
  });

  it("open wide over the globe until Escape", async () => {
    const { host } = await showing(two());
    const button = screen.getByRole("button", { name: "Stats" });
    await user.click(button);
    host.advance(16);
    expect(stats()?.contains(document.activeElement)).toBe(true);
    press("Escape");
    await Promise.resolve();
    host.advance(16);
    expect(stats()).toBeNull();
    expect(document.activeElement).toBe(button);
  });
});
