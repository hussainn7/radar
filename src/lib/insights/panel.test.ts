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

const picture: InsightsProps["picture"] = () => ({
  kind: "letter",
  text: "A",
  color: null,
});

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
    picture,
    companyPicture: picture,
    wide: false,
    reducedMotion: true,
    onApp,
    ...change,
  };
  return { ...render(InsightsPanel, props), store, onApp, props };
}

/** What is said about a block, found by its heading. */
const block = (heading: string) =>
  within(
    screen
      // A count may follow.
      .getByRole("heading", { name: (name) => name.startsWith(heading) })
      .closest("section")!,
  );

const text = () => document.body.textContent.replace(/\s+/g, " ");

/** Opens whatever can be opened without leaving the panel. */
async function openEverything() {
  for (const more of screen.queryAllByRole("button", { name: /^Show all/ })) {
    await user.click(more);
  }
  const seen: string[] = [];
  const keep = () => seen.push(document.body.innerHTML);
  const entries = screen
    .getAllByRole("button")
    .filter((button) => button.ariaExpanded !== null)
    .filter((button) => !button.ariaLabel?.startsWith("About"));
  for (const entry of entries) {
    await user.click(entry);
    keep();
  }
  for (const about of screen.getAllByRole("button", { name: /^About/ })) {
    await user.click(about);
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
      ...new Set(
        [...store.records.values()].flatMap(({ endpointId, company }) =>
          company ? [endpointId, company] : [endpointId],
        ),
      ),
    ];
  }

  function leaks(html: string, setup: ReturnType<typeof show>): string[] {
    const codes = [...setup.store.places.keys()].filter((code) =>
      new RegExp(`\\b${code}\\b`).test(html),
    );
    return [...secrets(setup).filter((s) => html.includes(s)), ...codes];
  }

  it.each([
    { wide: false, appId: null },
    { wide: true, appId: null },
    { wide: false, appId: HARBOR },
    { wide: true, appId: HARBOR },
  ])("puts nothing identifying into the page, %o", async (change) => {
    const { apps } = makeWorld({ minutes: 6 });
    const setup = show({ ...change, names: fakeNames(apps, true) });
    const html = await openEverything();
    expect(leaks(html, setup)).toEqual([]);
    expect(html).not.toMatch(FLAG);
    expect(html).toContain("App 1");
    expect(html).toContain("Company 1");
    expect(html).toContain("Country 1");
  });

  it("would be noticed by these tests", async () => {
    const setup = show();
    const html = await openEverything();
    expect(leaks(html, setup)).toContain("Harbor");
    expect(leaks(html, setup)).toContain("Germany");
    expect(leaks(html, setup)).toContain("Marmot Cloud");
    expect(html).toMatch(FLAG);
  });

  it("takes effect while everything is open", async () => {
    const setup = show({ wide: true });
    await openEverything();
    await setup.rerender({ names: fakeNames(setup.store.apps, true) });
    expect(leaks(document.body.innerHTML, setup)).toEqual([]);
    expect(document.body.innerHTML).not.toMatch(FLAG);
  });
});

describe("choosing an app", () => {
  it("reports the app of a row", async () => {
    const { onApp } = show({ wide: true });
    await user.click(screen.getByRole("button", { name: /^Harbor, / }));
    expect(onApp.mock.calls).toEqual([[HARBOR]]);
  });

  it("shows one app and lets go of it again", async () => {
    const { onApp } = show({ appId: DRIFTSYNC, wide: true });
    expect(screen.getByRole("heading", { name: "Driftsync" })).toBeTruthy();
    expect(text()).toMatch(/\d+% of all data/);

    const row = screen.getByRole("button", { name: /^Driftsync, / });
    expect(row.ariaPressed).toBe("true");
    await user.click(row);
    await user.click(screen.getByRole("button", { name: "All apps" }));
    expect(onApp.mock.calls).toEqual([[null], [null]]);
  });

  it("does not offer to open what is about this app only", () => {
    show({ appId: DRIFTSYNC });
    expect(
      block("Companies").queryAllByRole("button", { expanded: false }),
    ).toHaveLength(1); // The explanation.
    expect(block("Companies").getAllByRole("listitem").length).toBeGreaterThan(
      0,
    );
  });
});

describe("rankings", () => {
  const labels = (heading: string) =>
    block(heading)
      .getAllByRole("button", { name: /, / })
      .map((button) => button.ariaLabel);

  it("go by data, and by addresses where none is counted", () => {
    show({ wide: true });
    for (const heading of ["Companies", "Apps", "Countries"]) {
      expect(labels(heading)[0]).toMatch(/, [\d.]+\u00a0(MB|GB)$/);
    }
    cleanup();
    show({ wide: true }, { counters: false });
    for (const heading of ["Companies", "Apps", "Countries"]) {
      expect(labels(heading)[0]).toMatch(/, \d+ addresses$/);
    }
  });

  it("show the rest on request", async () => {
    show();
    const before = labels("Countries").length;
    const more = block("Countries").getByRole("button", { name: /^Show all/ });
    await user.click(more);
    expect(labels("Countries").length).toBeGreaterThan(before);
    await user.click(more);
    expect(labels("Countries")).toHaveLength(before);
  });

  it("say for how many addresses the company is unknown", () => {
    const store = fakeStore({ now: 10_000 });
    store.put(
      record({ company: "Marmot Cloud" }),
      record(),
      record({ scope: "private" }),
    );
    show({ store });
    expect(text()).toContain("Company unknown for 1 of 2 internet addresses");
    cleanup();
    show({ store: fakeStore({ now: 10_000 }).put(record()) });
    expect(text()).toContain("No company is known for these addresses");
  });
});

describe("an entry", () => {
  function twoApps() {
    const store = fakeStore({ now: 10_000 });
    const at = { placeId: "DE", company: "Marmot Cloud" };
    return store.put(
      record({ ...at, appId: "app:Harbor", endpointId: "203.0.113.1" }),
      record({ ...at, appId: "app:Harbor", endpointId: "203.0.113.2" }),
      record({ ...at, appId: "app:Quill", endpointId: "203.0.113.2" }),
      record({ placeId: "JP", endpointId: "203.0.113.3" }),
    );
  }

  it.each([
    ["Countries", "Germany"],
    ["Companies", "Marmot Cloud"],
  ])("of %s opens to name its apps", async (heading, name) => {
    const { onApp } = show({ store: twoApps() });
    const entry = block(heading).getByRole("button", {
      name: `${name}, 2 addresses`,
    });
    expect(entry.ariaExpanded).toBe("false");
    await user.click(entry);
    expect(entry.ariaExpanded).toBe("true");
    const details = document.getElementById(
      entry.getAttribute("aria-controls")!,
    )!;
    const apps = within(details).getAllByRole("button");
    expect(apps.map((b) => b.textContent.replace(/\s+/g, " ").trim())).toEqual([
      expect.stringMatching(/Harbor 2 addresses$/),
      expect.stringMatching(/Quill 1 address$/),
    ]);
    await user.click(apps[1]!);
    expect(onApp.mock.calls).toEqual([["app:Quill"]]);

    await user.click(entry);
    expect(entry.ariaExpanded).toBe("false");
    expect(details.isConnected).toBe(false);
  });
});

describe("new companies", () => {
  it("names the app that made contact, and when", () => {
    show({ wide: true });
    const rows = block("New companies").getAllByRole("listitem");
    const said = rows.map((row) => row.textContent.replace(/\s+/g, " "));
    expect(said).toEqual([expect.stringMatching(/Lynx Systems.*fetchctl.*:/)]);
  });

  it("says so when there are none", () => {
    show({ wide: true, at: START + 5000 });
    expect(block("New companies").queryAllByRole("listitem")).toEqual([]);
    expect(text()).toContain("known when Radar began to watch");
  });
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
    expect(text()).toContain("No connections yet");
    expect(text()).toContain("Radar has watched for 4 s");
    expect(screen.queryByRole("heading", { name: "Companies" })).toBeNull();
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
    expect(text()).not.toContain("No connections yet");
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
    expect(text()).toContain("No connections of Quill seen");
  });

  it("shows no speed and no data without counters", () => {
    show({ wide: true }, { counters: false });
    expect(text()).toContain("macOS did not say how much data is moving");
    expect(text()).not.toMatch(/\d (KB|MB|GB)/);
  });

  it("knows nothing about a moment in a gap", () => {
    show({ at: START + 200_000 }, { gap: [120, 300] });
    expect(text()).toContain("This Mac was asleep at");
    expect(text().match(/Not known/g)).toHaveLength(2);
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
    expect(text()).toMatch(/\d\d:\d\d:\d\d to \d\d:\d\d:\d\d/);
    expect(text()).not.toMatch(/Since \d|min ago|before Radar started/);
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

it("moves nothing with reduced motion", async () => {
  const { rerender } = show({ wide: true });
  const bars = [...document.querySelectorAll(".track > span")];
  expect(bars.length).toBeGreaterThan(2);
  for (const bar of bars) expect(bar.classList).toContain("still");
  await rerender({ reducedMotion: false });
  expect(document.querySelector(".still")).toBeNull();
});
