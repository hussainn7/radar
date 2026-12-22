import { fireEvent, screen } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import {
  HARBOR,
  QUILL,
  T0,
  bucket,
  cleanup,
  connection,
  row,
  slider,
  start,
  status,
  text,
} from "./testing";

afterEach(cleanup);

const user = userEvent.setup();
const press = (key: string, target: Element = document.body) =>
  fireEvent.keyDown(target, { key });

describe("pausing", () => {
  it("holds the display while collection continues, then catches up", async () => {
    const setup = await start();
    setup.backend.snapshot({ connections: [connection()] });
    setup.run(3);
    press(" ");
    setup.host.advance(16);

    setup.run(12, (second) => ({
      connections:
        second <= 2
          ? [connection({ appId: QUILL, firstSeen: T0 + 3000 + second * 1000 })]
          : [],
    }));
    // All of the screen is about the playhead, and says so.
    expect(text()).toMatch(/Looking back at \d\d:\d\d:\d\d/);
    expect(text()).toMatch(/1 app was talking to 1 address in 1 country/);
    expect(screen.queryByRole("treeitem", { name: /Quill/ })).toBeNull();
    expect(text()).toMatch(/1[23] s ago, 2 new since/);
    expect(setup.globe.options.frozen).toBe(true);

    press("l");
    setup.host.advance(120);
    expect(row(/Quill, 2 addresses/)).toBeTruthy();
    expect(text()).not.toMatch(/\d s ago/);
    expect(setup.globe.options.frozen).toBe(false);
  });

  it("resumes behind live, and reaches it when Live is pressed", async () => {
    const setup = await start();
    setup.backend.snapshot({ connections: [connection()] });
    setup.run(2);
    await user.click(screen.getByRole("button", { name: "Pause" }));
    setup.run(10);
    await user.click(screen.getByRole("button", { name: "Resume" }));
    setup.run(3);
    expect(text()).toMatch(/1\d s ago/);
    await user.click(screen.getByRole("button", { name: "Live" }));
    setup.host.advance(16);
    expect(text()).not.toMatch(/\d s ago/);
  });
});

describe("the timeline", () => {
  it("moves with the arrow keys only while it has focus", async () => {
    const setup = await start();
    const gone = connection({
      appId: QUILL,
      firstSeen: T0 + 1000,
      ended: { lastSeen: T0 + 4000, missingAt: T0 + 5000 },
    });
    setup.backend.snapshot({
      now: T0 + 20_000,
      connections: [connection(), gone],
    });
    setup.host.advance(16);
    press("ArrowLeft");
    setup.host.advance(16);
    expect(text()).not.toMatch(/\d s ago/);

    fireEvent.keyDown(slider(), { key: "ArrowLeft", shiftKey: true });
    for (let i = 0; i < 7; i += 1) press("ArrowLeft", slider());
    setup.host.advance(16);
    expect(text()).toContain("17 s ago");
    expect(row(/Quill/)).toBeTruthy();
    expect(slider().getAttribute("aria-valuetext")).toMatch(
      /17 s behind live, 2 addresses open/,
    );

    press("End", slider());
    setup.host.advance(120);
    expect(slider().getAttribute("aria-valuetext")).toBe("Live");
    expect(screen.queryByRole("treeitem", { name: /Quill/ })).toBeNull();
  });

  it("follows the pointer and returns to live at the right edge", async () => {
    const setup = await start();
    setup.backend.snapshot({ now: T0 + 120_000 });
    setup.host.advance(16);
    slider().getBoundingClientRect = () => new DOMRect(100, 0, 600, 60);
    slider().setPointerCapture = () => {};
    const point = (type: string, clientX: number) =>
      fireEvent(
        slider(),
        new MouseEvent(type, { clientX, button: 0, bubbles: true }),
      );
    point("pointerdown", 400);
    setup.host.advance(16);
    expect(text()).toContain("1 min ago");
    point("pointermove", 550);
    setup.host.advance(16);
    expect(text()).toContain("30 s ago");
    point("pointermove", 698);
    setup.host.advance(16);
    expect(text()).not.toMatch(/\d s ago/);
    point("pointerup", 698);
    point("pointermove", 300);
    setup.host.advance(16);
    expect(text()).not.toMatch(/\d s ago/);
  });

  it("shows data, or new connections if none is counted", async () => {
    const setup = await start();
    const app = { newConnections: 0, openConnections: 1, endpoints: 1 };
    setup.backend.snapshot({
      now: T0 + 60_000,
      connections: [connection({ firstSeen: T0 + 21_000 })],
      activity: [
        bucket({
          start: T0 + 20_000,
          bytesIn: 3_000_000,
          bytesOut: 1_000_000,
          apps: [{ key: HARBOR, bytesIn: 400_000, bytesOut: 0, ...app }],
        }),
      ],
    });
    setup.host.advance(120);
    const colors = () =>
      [...document.querySelectorAll("rect")].map((bar) =>
        bar.style.getPropertyValue("fill"),
      );
    expect(colors()).toEqual(["var(--download)", "var(--upload)"]);
    await user.click(row(/Harbor/));
    setup.host.advance(16);
    expect(colors()).toHaveLength(2);
    expect(colors()[1]).toBe("var(--line)");
    expect(text()).toContain("All others");

    setup.backend.snapshot({
      now: T0 + 60_000,
      connections: [connection({ firstSeen: T0 + 21_000 })],
      status: status({
        capabilities: {
          source: "lsof",
          osVersion: "15.6",
          sampleIntervalMs: 1000,
          ownProcesses: "yes",
          otherUsersProcesses: "no",
          processStartTime: "no",
          byteCounters: "no",
          tcp: "yes",
          udp: "yes",
          blindSpots: [],
        },
      }),
    });
    await user.click(row(/Harbor/));
    setup.host.advance(120);
    expect(colors()).toEqual(["var(--live)"]);
    expect(text()).toContain("New connections");
  });

  it("shows gaps with their reason and claims nothing inside them", async () => {
    const setup = await start();
    setup.backend.snapshot({
      now: T0 + 100_000,
      connections: [connection()],
      gaps: [
        { start: T0 + 20_000, end: T0 + 80_000, reason: "sleep" },
        { start: T0 + 85_000, end: T0 + 90_000, reason: "stalled" },
      ],
    });
    setup.host.advance(16);
    const gaps = screen.getByRole("list", { name: "Gaps in the history" });
    expect(gaps.textContent).toContain("the Mac was asleep");
    expect(gaps.textContent).toContain("samples were late or dropped");
    expect(screen.getByText("Mac was asleep")).toBeTruthy();

    press("PageDown", slider());
    setup.host.advance(16);
    expect(text()).toMatch(/Nothing is known between .*: the Mac was asleep/);
    expect(screen.queryByRole("tree")).toBeNull();
    expect(setup.globe.arcs).toEqual([]);
    expect(slider().getAttribute("aria-valuetext")).toContain("nothing known");
  });
});

describe("messages", () => {
  it("keeps the last state after a missed one and recovers", async () => {
    const setup = await start();
    setup.backend.snapshot({ connections: [connection()] });
    setup.run(1);
    setup.backend.lose();
    setup.backend.sample({ connections: [connection({ appId: QUILL })] });
    setup.host.advance(120);
    expect(text()).toContain("Missed an update");
    expect(row(/Harbor/)).toBeTruthy();
    expect(screen.queryByRole("treeitem", { name: /Quill/ })).toBeNull();
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Hands Off" })
        .disabled,
    ).toBe(true);

    setup.backend.snapshot({
      connections: [connection({ appId: QUILL, firstSeen: T0 })],
    });
    setup.host.advance(120);
    expect(text()).not.toContain("Missed an update");
    expect(row(/Quill/)).toBeTruthy();
  });

  it("mentions silence from the engine", async () => {
    const setup = await start();
    setup.backend.snapshot({ connections: [connection()] });
    setup.host.advance(4000);
    expect(text()).not.toContain("No update");
    setup.host.advance(3000);
    expect(text()).toMatch(/No update for \d s/);
  });

  it("stops its loop and disconnects when it is removed", async () => {
    const setup = await start();
    setup.backend.snapshot();
    setup.host.advance(16);
    setup.unmount();
    expect(setup.host.pendingFrames).toBe(0);
    expect(setup.backend.names()).toContain("disconnect");
    expect(setup.globe.dispose).toHaveBeenCalled();
  });

  it("keeps the rows of an app that has moved", async () => {
    const setup = await start();
    setup.backend.snapshot({ connections: [connection()] });
    setup.host.advance(120);
    await user.click(row(/Harbor/));
    setup.run(1);
    expect(setup.globe.view?.isolatedAppId).toBe(HARBOR);
  });
});
