import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { InsightsProps } from "../contract";
import { START, makeWorld, type WorldOptions } from "./dev/world";
import InsightsPanel from "./InsightsPanel.svelte";
import { STATUS, fakeNames, fakeStore, record } from "./testing";

// Svelte asks for them before a row slides to its new place. The test DOM has
// no animations.
Element.prototype.getAnimations ??= () => [];

afterEach(cleanup);

const user = userEvent.setup();
const HARBOR = "app:/Applications/Harbor";
const DRIFTSYNC = "app:/Applications/Driftsync";

function show(change: Partial<InsightsProps> = {}, options?: WorldOptions) {
  const store = change.store ?? makeWorld({ minutes: 6, ...options });
  const onApp = vi.fn();
  const props: InsightsProps = {
    store,
    revision: store.revision,
    at: store.now,
    range: null,
    appId: null,
    names: fakeNames(store.apps),
    color: () => "#44cdff",
    icon: () => null,
    wide: false,
    reducedMotion: true,
    onApp,
    ...change,
  };
  return { ...render(InsightsPanel, props), store, onApp, props };
}

/** What is said about a block, found by its heading. */
const block = (heading: string | RegExp) =>
  within(screen.getByRole("heading", { name: heading }).closest("section")!);

const text = () => document.body.textContent.replace(/\s+/g, " ");

/** Opens whatever can be opened without leaving the panel. */
async function openEverything() {
  for (const more of screen.queryAllByRole("button", { name: /^Show all/ })) {
    await user.click(more);
  }
  const seen: string[] = [];
  const keep = () => seen.push(document.body.innerHTML);
  const world = block("Where in the world?");
  const countries = world
    .getAllByRole("button")
    .filter((button) => button.ariaExpanded !== null);
  for (const country of countries) {
    await user.click(country);
    keep();
  }
  for (const about of screen.getAllByRole("button", { name: /^About/ })) {
    await user.click(about);
    keep();
  }
  for (const choice of screen.queryAllByRole("radio")) {
    await user.click(choice);
    keep();
  }
  return seen.join("\n");
}

describe("privacy", () => {
  const FLAG = /[\u{1f1e6}-\u{1f1ff}]/u;

  function secrets({ store }: ReturnType<typeof show>): string[] {
    const countries = [...store.places.keys()];
    const real = fakeNames(store.apps);
    return [
      ...[...store.apps.values()].flatMap(({ id, name }) => [id, name]),
      ...[...store.places.values()].map(({ label }) => label),
      ...countries.map((code) => real.country(code)),
      ...new Set([...store.records.values()].map((r) => r.endpointId)),
    ];
  }

  function leaks(html: string, setup: ReturnType<typeof show>): string[] {
    const codes = [...setup.store.places.keys()].filter((code) =>
      new RegExp(`\\b${code}\\b`).test(html),
    );
    return [...secrets(setup).filter((s) => html.includes(s)), ...codes];
  }

  const icon = (appId: string) => `icon:${appId}`;

  it.each([
    { wide: false, appId: null },
    { wide: true, appId: null },
    { wide: false, appId: HARBOR },
    { wide: true, appId: HARBOR },
  ])("puts nothing identifying into the page, %o", async (change) => {
    const { apps } = makeWorld({ minutes: 6 });
    const setup = show({ ...change, icon, names: fakeNames(apps, true) });
    const html = await openEverything();
    expect(leaks(html, setup)).toEqual([]);
    expect(html).not.toMatch(FLAG);
    expect(html).not.toContain("<img");
    expect(html).toContain("App 1");
    expect(html).toContain("Country 1");
  });

  it("would be noticed by these tests", async () => {
    const setup = show({ icon });
    const html = await openEverything();
    expect(leaks(html, setup)).toContain("Harbor");
    expect(leaks(html, setup)).toContain("Germany");
    expect(html).toMatch(FLAG);
    expect(html).toContain("<img");
  });

  it("takes effect while everything is open", async () => {
    const setup = show({ icon, wide: true });
    await openEverything();
    await setup.rerender({ names: fakeNames(setup.store.apps, true) });
    expect(leaks(document.body.innerHTML, setup)).toEqual([]);
    expect(document.body.innerHTML).not.toMatch(FLAG);
    expect(document.querySelector("img")).toBeNull();
  });
});

describe("choosing an app", () => {
  it("reports the app of a row", async () => {
    const { onApp } = show();
    await user.click(screen.getByRole("button", { name: /^Harbor, / }));
    expect(onApp.mock.calls).toEqual([[HARBOR]]);
  });

  it("shows one app and lets go of it again", async () => {
    const { onApp } = show({ appId: DRIFTSYNC, wide: true });
    expect(screen.getByRole("heading", { name: /^Driftsync/ })).toBeTruthy();
    expect(text()).toMatch(/\d+% of all data/);
    expect(text()).not.toContain("which apps are connected there");

    const row = screen.getByRole("button", { name: /^Driftsync, / });
    expect(row.ariaPressed).toBe("true");
    await user.click(row);
    await user.click(screen.getByRole("button", { name: "All apps" }));
    expect(onApp.mock.calls).toEqual([[null], [null]]);
  });

  it("compares apps by what is picked", async () => {
    show();
    const list = () =>
      block("Which apps talk the most?")
        .getAllByRole("button", { name: /, / })
        .map((button) => button.ariaLabel);
    expect(list()[0]).toMatch(/MB$/);
    await user.click(screen.getByRole("radio", { name: "Addresses" }));
    expect(list()[0]).toMatch(/^Harbor, \d+ addresses$/);
    await user.click(screen.getByRole("radio", { name: "New" }));
    expect(list()[0]).toMatch(/ new connections$/);
  });
});

describe("a country", () => {
  function twoApps() {
    const store = fakeStore({ now: 10_000 });
    const at = { placeId: "DE", ended: null };
    return store.put(
      record({ ...at, appId: "app:Harbor", endpointId: "203.0.113.1" }),
      record({ ...at, appId: "app:Harbor", endpointId: "203.0.113.2" }),
      record({ ...at, appId: "app:Quill", endpointId: "203.0.113.2" }),
      record({ ...at, placeId: "JP", endpointId: "203.0.113.3" }),
    );
  }

  it.each([false, true])(
    "tells its addresses and apps, wide: %s",
    async (w) => {
      const { onApp } = show({ store: twoApps(), wide: w });
      const world = block("Where in the world?");
      const germany = world.getByRole("button", {
        name: "Germany, 2 addresses",
      });
      expect(germany.ariaExpanded).toBe("false");
      await user.click(germany);
      expect(germany.ariaExpanded).toBe("true");
      const details = document.getElementById(
        germany.getAttribute("aria-controls")!,
      )!;
      expect(details.textContent.replace(/\s+/g, " ")).toContain(
        "2 addresses, 3 connections.",
      );
      const apps = within(details).getAllByRole("button");
      expect(
        apps.map((b) => b.textContent.replace(/\s+/g, " ").trim()),
      ).toEqual([
        expect.stringMatching(/Harbor 2 addresses$/),
        expect.stringMatching(/Quill 1 address$/),
      ]);
      await user.click(apps[1]!);
      expect(onApp.mock.calls).toEqual([["app:Quill"]]);

      await user.click(germany);
      expect(germany.ariaExpanded).toBe("false");
      expect(details.isConnected).toBe(false);
    },
  );
});

describe("explanations", () => {
  it("open with the keyboard and close with Escape, and only they do", async () => {
    show();
    const outside = vi.fn();
    document.body.addEventListener("keydown", outside);
    const about = screen.getByRole("button", { name: "About “Speed”" });
    about.focus();
    await user.keyboard("{Enter}");
    expect(text()).toContain("averaged over 5 seconds");
    outside.mockClear();
    await user.keyboard("{Escape}");
    expect(text()).not.toContain("averaged over 5 seconds");
    expect(outside).not.toHaveBeenCalled();
    await user.keyboard("{Escape}");
    expect(outside).toHaveBeenCalledOnce();
    document.body.removeEventListener("keydown", outside);
  });

  it("close when the focus moves on", async () => {
    show();
    await user.click(screen.getByRole("button", { name: "About “Speed”" }));
    await user.tab();
    expect(text()).not.toContain("averaged over 5 seconds");
  });
});

describe("honest states", () => {
  it("says so when nothing was observed yet", () => {
    show({ store: fakeStore({ now: 4000 }) });
    expect(text()).toContain("Nobody has talked yet");
    expect(text()).toContain("Radar has watched for 4 s");
    expect(screen.queryByText("Fun facts")).toBeNull();
  });

  it("does not call it quiet when watching failed", () => {
    const store = fakeStore({ now: 4000 });
    store.status = {
      ...store.status!,
      phase: {
        phase: "failed",
        error: { code: "permissionDenied", detail: "" },
      },
    };
    show({ store });
    expect(text()).toContain("Radar is not watching right now");
    expect(text()).not.toContain("Nobody has talked yet");
  });

  it("says so when the chosen app was not seen yet", () => {
    const store = fakeStore({ now: 4000 });
    store.apps.set("app:Quill", {
      id: "app:Quill",
      name: "Quill",
      kind: "app",
      alias: null,
    });
    show({ appId: "app:Quill", store });
    expect(text()).toContain("Quill was quiet");
  });

  it("shows no speed and no data without counters", () => {
    show({ wide: true }, { counters: false });
    expect(text()).toContain("macOS did not say how much data is moving");
    expect(text()).not.toMatch(/\d (KB|MB|GB)/);
    expect(screen.queryByRole("radio", { name: "Data" })).toBeNull();
  });

  it("knows nothing about a moment in a gap", () => {
    show({ at: START + 200_000 }, { gap: [120, 300] });
    expect(text()).toContain("This Mac was asleep at");
    expect(text().match(/not known/g)).toHaveLength(2);
    expect(text()).not.toMatch(/downloading|uploading/);
  });

  it("says why there are no countries", () => {
    const store = makeWorld({ minutes: 1, located: false });
    show({ store });
    expect(text()).toContain("There is no location file on this Mac yet");
    for (const [geo, said] of [
      [STATUS.geo, "None of these addresses is in the location file"],
      [{ kind: "failed", reason: "/Users/someone" }, "could not be read"],
    ] as const) {
      cleanup();
      store.status = { ...STATUS, geo };
      show({ store });
      expect(text()).toContain(said);
      expect(text()).not.toContain("/Users/someone");
    }
  });

  it("marks demo data", async () => {
    const store = makeWorld({ minutes: 1 });
    store.status = STATUS;
    const { rerender } = show({ store });
    expect(screen.queryByText("Demo")).toBeNull();
    store.status = { ...STATUS, mode: "demo" };
    await rerender({ revision: store.revision + 1 });
    expect(screen.getByText("Demo")).toBeTruthy();
  });

  it("never looks past the playhead", async () => {
    const { rerender } = show({ at: START + 5000 });
    const early = text();
    await rerender({ at: START + 300_000 });
    const late = text();
    await rerender({ at: START + 5000 });
    expect(text()).toBe(early);
    expect(late).not.toBe(early);
  });

  it("names the interval of a replay instead of its age", () => {
    const range = { start: START + 60_000, end: START + 120_000 };
    show({ range, at: range.end });
    expect(text()).toContain("counted in this time");
    expect(text()).not.toMatch(/since \d|min ago|before Radar started/);
  });

  it("calls the numbers of a cut recap a minimum", () => {
    const store = makeWorld({ minutes: 3 });
    const range = { start: START + 60_000, end: START + 120_000 };
    const recap = {
      startedAt: range.start,
      endedAt: range.end,
      observedMs: 60_000,
      gaps: [],
      apps: [],
      endpoints: 0,
      newEndpoints: 0,
      preexistingEndpoints: 0,
      bytesIn: 0,
      bytesOut: 0,
      countries: 0,
      highlight: "",
    };
    store.handsOff = {
      state: "complete",
      recap: { ...recap, truncated: false },
    };
    show({ store, range, at: range.end });
    expect(text()).not.toContain("is a minimum");
    cleanup();
    store.handsOff = {
      state: "complete",
      recap: { ...recap, truncated: true },
    };
    // The host tells of every change with a new revision.
    store.revision += 1;
    show({ store, range, at: range.end });
    expect(text()).toContain("is a minimum");
  });
});

describe("without seeing it", () => {
  it("gives every chart a text", () => {
    show({ wide: true });
    expect(document.querySelector("figcaption")!.textContent).toMatch(
      /^Speed over the last \d+ min\. Fastest download .+ at .+\. Fastest upload .+ at .+\.$/,
    );
    for (const chart of document.querySelectorAll("svg")) {
      expect(chart.closest("[aria-hidden='true']")).not.toBeNull();
    }
    expect(
      block("What kind of traffic?").getAllByRole("listitem")[0],
    ).toHaveProperty("textContent", expect.stringMatching(/\d+ connections?/));
    expect(text()).toMatch(/\d+ still open, \d+ gone/);
  });

  it("reads out the moment under the pointer, gaps included", async () => {
    const width = vi
      .spyOn(HTMLElement.prototype, "clientWidth", "get")
      .mockReturnValue(600);
    show({ at: START + 200_000 }, { gap: [120, 300] });
    const plot = document.querySelector(".plot")!;
    const point = (offsetX: number) =>
      fireEvent(
        plot,
        Object.assign(new Event("pointermove", { bubbles: true }), { offsetX }),
      );
    await point(1);
    expect(plot.querySelector(".tip")!.textContent).toMatch(/B\/s.*B\/s/s);
    await point(599);
    expect(plot.querySelector(".tip")!.textContent).toContain("Not watching");
    await fireEvent.pointerLeave(plot);
    expect(plot.querySelector(".tip")).toBeNull();
    width.mockRestore();
  });

  it("names every control", () => {
    show({ wide: true });
    for (const button of screen.getAllByRole("button")) {
      const name = button.ariaLabel ?? button.textContent;
      expect(name.trim()).not.toBe("");
      expect(name.trim()).not.toBe("?");
    }
  });
});

it("has one name for all traffic that is not named", () => {
  const store = fakeStore({ now: 10_000 });
  const ports = [443, 443, 443, 443, 993, 993, 993, 53, 53, 123, 9999, 9999];
  store.put(...ports.map((remotePort) => record({ remotePort })));
  show({ store });
  const rows = block("What kind of traffic?").getAllByRole("listitem");
  const said = rows.map((row) => row.textContent.replace(/\s+/g, " ").trim());
  expect(said).toEqual([
    expect.stringMatching(/^Web pages and apps 33% \(4 connections\)$/),
    expect.stringMatching(/^Mail 25%/),
    expect.stringMatching(/^Looking up names 17%/),
    expect.stringMatching(/^Something else 25% \(3 connections\)$/),
  ]);
});

it("moves nothing with reduced motion", async () => {
  const { rerender } = show({ wide: true });
  expect(document.querySelector(".strip")).toBeNull();
  const lists = [...document.querySelectorAll("ol, ul.all, .side ul")];
  expect(lists.length).toBeGreaterThan(2);
  for (const list of lists) expect(list.classList).toContain("still");
  await rerender({ reducedMotion: false });
  expect(document.querySelector(".strip")).not.toBeNull();
});
