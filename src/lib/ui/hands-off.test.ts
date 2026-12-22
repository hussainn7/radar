import { fireEvent, screen } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import {
  HARBOR,
  QUILL,
  T0,
  cleanup,
  connection,
  isInert,
  recapApp,
  recapOf,
  row,
  slider,
  start,
  status,
  text,
  type Setup,
} from "./testing";

afterEach(cleanup);

const user = userEvent.setup();
const press = (key: string) => fireEvent.keyDown(document.body, { key });
const button = () => screen.getByRole("button", { name: "Hands Off" });
const result = () => screen.queryByRole("region", { name: "Hands Off result" });

const old = connection({ remoteIp: "198.51.100.1", preexisting: true });
const early = connection({
  remoteIp: "198.51.100.2",
  placeId: "jp",
  firstSeen: T0 + 6000,
});
const late = connection({
  appId: QUILL,
  remoteIp: "198.51.100.3",
  firstSeen: T0 + 48_000,
});
const RECAP = recapOf({
  apps: [
    recapApp(HARBOR, {
      endpoints: 2,
      preexistingEndpoints: 1,
      countries: 2,
      bytesIn: 3_000_000,
      bytesOut: 100_000,
    }),
    recapApp(QUILL),
  ],
  countries: 2,
  bytesIn: 3_000_000,
  bytesOut: 200_000,
  endpoints: 3,
  newEndpoints: 2,
  preexistingEndpoints: 1,
  highlight: "Harbor contacted 1 new address in Tokyo, Japan.",
});

async function confirmRun({ backend, settle }: Setup) {
  await user.click(button());
  backend.handsOff({
    state: "running",
    startedAt: T0,
    endsAt: T0 + 60_000,
  });
  await settle();
}

/** Runs the whole minute up to the first frame of the recap. */
async function recorded(options: Parameters<typeof start>[0] = {}) {
  const setup = await start(options);
  setup.backend.snapshot({ connections: [old] });
  await setup.settle();
  await confirmRun(setup);
  setup.run(59, (second) => ({
    connections: second === 6 ? [early] : second === 48 ? [late] : [],
  }));
  setup.backend.sample({ handsOff: { state: "complete", recap: RECAP } });
  setup.host.advance(16);
  return setup;
}

describe("a run", () => {
  it("counts down in engine time and makes everything else recede", async () => {
    const setup = await start();
    setup.backend.snapshot({ connections: [old] });
    await setup.settle();

    await user.click(button());
    expect(setup.backend.names()).toContain("startHandsOff");
    // Nothing is counted before the engine has confirmed the start.
    expect(document.querySelector(".left[aria-hidden]")?.textContent).toBe("–");
    setup.host.advance(3000);
    expect(document.querySelector(".left[aria-hidden]")?.textContent).toBe("–");

    setup.backend.handsOff({
      state: "running",
      startedAt: T0,
      endsAt: T0 + 60_000,
    });
    setup.host.advance(16);
    const left = () =>
      document.querySelector("section .left")?.textContent ?? "";
    expect(left()).toBe("60");
    expect(text()).toContain("Leave the keyboard and mouse alone.");
    expect(text()).not.toMatch(/idle|away/i);
    expect(isInert(screen.getByRole("tree"))).toBe(true);
    expect(isInert(slider())).toBe(true);

    // Host time alone moves nothing.
    setup.host.advance(5000);
    expect(left()).toBe("60");
    setup.run(1);
    expect(left()).toBe("59");
    setup.run(58, (second) => ({ connections: second === 5 ? [early] : [] }));
    expect(left()).toBe("1");
    expect(text()).toContain("2 addresses so far");
    expect(result()).toBeNull();
  });

  it("says so when samples stop, instead of counting on", async () => {
    const setup = await start();
    setup.backend.snapshot();
    await setup.settle();
    await confirmRun(setup);
    setup.backend.sample(
      { status: status({ phase: { phase: "stalled" } }) },
      0,
    );
    setup.host.advance(16);
    expect(text()).toContain("The countdown waits for it.");
  });

  it("is cancelled with Escape, whatever arrives afterwards", async () => {
    const setup = await start();
    setup.backend.snapshot({ connections: [old] });
    await setup.settle();
    await user.click(button());
    press("Escape");
    await setup.settle();
    expect(setup.backend.names()).toContain("resetHandsOff");

    // The confirmation crossed the cancellation.
    setup.backend.handsOff({
      state: "running",
      startedAt: T0,
      endsAt: T0 + 60_000,
    });
    setup.host.advance(16);
    expect(text()).not.toContain("Leave the keyboard");
    setup.backend.handsOff({ state: "idle" });
    await setup.settle();
    expect((button() as HTMLButtonElement).disabled).toBe(false);
    expect(document.activeElement).toBe(button());
  });

  it("reports a start that fails or is never confirmed", async () => {
    const setup = await start({
      fails: ["startHandsOff", { code: "busy", message: "Engine is busy." }],
    });
    setup.backend.snapshot();
    await setup.settle();
    await user.click(button());
    await setup.settle();
    expect(screen.getByRole("alert").textContent).toContain("Engine is busy.");

    setup.backend.failures.clear();
    await user.click(button());
    setup.host.advance(4900);
    expect(text()).toContain("Leave the keyboard");
    setup.host.advance(200);
    expect(screen.getByRole("alert").textContent).toContain("did not start");
  });

  it("starts with H, and only while collecting", async () => {
    const setup = await start();
    setup.backend.snapshot({
      status: status({ phase: { phase: "starting" } }),
    });
    await setup.settle();
    press("h");
    expect(setup.backend.names()).not.toContain("startHandsOff");
    setup.backend.sample({ status: status() });
    setup.host.advance(16);
    press("h");
    expect(setup.backend.names()).toContain("startHandsOff");
  });
});

describe("the recap", () => {
  it("compresses the minute into five seconds, then allows scrubbing", async () => {
    const { host, globe } = await recorded();
    const count = () => document.querySelector(".number")?.textContent?.trim();

    expect(result()).not.toBeNull();
    expect(count()).toBe("1");
    expect(row(/Harbor/)).toBeTruthy();
    expect(screen.queryByRole("treeitem", { name: /Quill/ })).toBeNull();
    expect(globe.arcs).toEqual([`${HARBOR}>ie`]);
    expect(globe.resetCamera).toHaveBeenCalledOnce();

    // 6 s of the minute are half a second of the recap.
    host.advance(700);
    expect(count()).toBe("2");
    expect(globe.arcs).toEqual([`${HARBOR}>ie`, `${HARBOR}>jp`]);
    // 48 s are four seconds.
    host.advance(3000);
    expect(count()).toBe("2");
    host.advance(500);
    expect(count()).toBe("3");
    expect(row(/Quill/)).toBeTruthy();
    expect(isInert(slider())).toBe(true);

    host.advance(900);
    expect(isInert(slider())).toBe(false);
    expect(text()).toContain(RECAP.highlight);
    expect(row(/Harbor, 2 addresses: 1 new, 1 already open/)).toBeTruthy();
    expect(text()).toContain("1 new · 2 countries · 3.1 MB");
    expect(text()).toContain("3.2 MB of data");
    expect(text()).not.toContain("Radar saw");
    expect(screen.getByRole("status").textContent).toBe(RECAP.highlight);
  });

  it("plays backwards, so arcs disappear again", async () => {
    const { host, globe } = await recorded();
    host.advance(5100);
    expect(globe.arcs).toHaveLength(3);
    await user.click(screen.getByRole("button", { name: "Reverse" }));
    // Four times real time: 4 s take the clock from 60 s to 44 s.
    host.advance(4000);
    expect(globe.arcs).toEqual([`${HARBOR}>ie`, `${HARBOR}>jp`]);
    host.advance(10_500);
    expect(globe.arcs).toEqual([`${HARBOR}>ie`]);
    host.advance(2000);
    expect(screen.getByRole("button", { name: "Play" })).toBeTruthy();

    await user.click(screen.getByRole("radio", { name: "12×" }));
    await user.click(screen.getByRole("button", { name: "Reverse" }));
    host.advance(5100);
    expect(globe.arcs).toHaveLength(3);
  });

  it("can be played again and closed, back to the newest data", async () => {
    const setup = await recorded();
    setup.host.advance(5100);
    // Collection went on meanwhile.
    const newer = connection({ appId: QUILL, firstSeen: T0 + 62_000 });
    setup.run(2, (second) => ({
      connections: second === 2 ? [newer] : [],
    }));

    await user.click(screen.getByRole("button", { name: "Play the recap" }));
    setup.host.advance(100);
    expect(document.querySelector(".number")?.textContent?.trim()).toBe("1");
    press("Escape");
    setup.host.advance(16);
    expect(document.querySelector(".number")?.textContent?.trim()).toBe("3");

    await user.click(screen.getByRole("button", { name: "Back to live" }));
    setup.host.advance(120);
    expect(setup.backend.names()).toContain("resetHandsOff");
    expect(result()).toBeNull();
    expect(row(/Quill, 2 addresses/)).toBeTruthy();
    // The engine still says complete until the reset is through.
    setup.run(1);
    expect(result()).toBeNull();

    // The interval stays on the timeline and opens again.
    setup.backend.handsOff({ state: "idle" });
    setup.host.advance(16);
    await user.click(screen.getByTitle("Open this recording again"));
    setup.host.advance(16);
    expect(result()).not.toBeNull();
    setup.run(1);
    expect(result()).not.toBeNull();
  });

  it("reads well with gaps, less than a minute, or nothing at all", async () => {
    const setup = await start();
    setup.backend.snapshot();
    await setup.settle();
    await confirmRun(setup);
    const gap = {
      start: T0 + 10_000,
      end: T0 + 40_000,
      reason: "sleep",
    } as const;
    setup.backend.sample(
      {
        gaps: [gap],
        handsOff: {
          state: "complete",
          recap: recapOf({ gaps: [gap], observedMs: 30_000 }),
        },
      },
      60_000,
    );
    setup.host.advance(5200);
    expect(document.querySelector(".number")?.textContent?.trim()).toBe("0");
    expect(text()).toContain(
      "No connections to remote addresses were observed",
    );
    expect(text()).toContain("Radar saw 30 s of 1 min.");
    expect(text()).toMatch(/Nothing is known between .* the Mac was asleep/);
    expect(screen.queryByRole("tree")).toBeNull();
    expect(text()).not.toContain("NaN");
  });

  it.each([
    [false, "The ranking is complete.", "a minimum"],
    [true, "so every count is a minimum.", "complete."],
  ])("says what a full memory left out (%s)", async (truncated, says, not) => {
    const setup = await start();
    setup.backend.snapshot({
      now: T0 + 90_000,
      historyStart: T0 + 30_000,
      handsOff: { state: "complete", recap: { ...RECAP, truncated } },
    });
    await setup.settle();
    expect(text()).toContain("so arcs may be missing.");
    expect(text()).toContain(says);
    expect(text()).not.toContain(not);
  });

  it("is a few still pictures when motion is reduced", async () => {
    const { host, globe } = await recorded({ reduced: true });
    const seen = new Set<number>();
    for (let i = 0; i < 300; i += 1) {
      seen.add(globe.view?.routes.length ?? -1);
      host.advance(16);
    }
    expect(globe.options.reducedMotion).toBe(true);
    expect(seen.size).toBeLessThanOrEqual(3);
    host.advance(400);
    expect(text()).toContain(RECAP.highlight);
  });

  it("opens as a replay when the window was reloaded meanwhile", async () => {
    const setup = await start();
    setup.backend.snapshot({
      now: T0 + 70_000,
      connections: [old, early, late],
      handsOff: { state: "complete", recap: RECAP },
    });
    await setup.settle();
    expect(isInert(slider())).toBe(false);
    expect(document.querySelector(".number")?.textContent?.trim()).toBe("3");
  });
});
