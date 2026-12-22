import { fireEvent, screen } from "@testing-library/svelte";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it } from "vitest";
import { companyLogo } from "../logos";
import {
  APPS,
  HARBOR,
  PLACES,
  QUILL,
  T0,
  app,
  cleanup,
  connection,
  recapApp,
  recapOf,
  row,
  start,
  status,
  text,
  type Setup,
} from "./testing";

afterEach(cleanup);

const user = userEvent.setup();
const ICON = "data:image/png;base64,SGFyYm9y";
const SECRETS = [
  ...APPS.flatMap(({ id, name }) => [id, name]),
  ...PLACES.map(({ label }) => label),
  "Leinster",
  "Tokyo",
  "Harbor Helper",
  "harbord",
  "74501",
  "203.0.113.7",
  "2001:db8::42",
  "192.168.1.9",
  // Known for a logo as well as for a name.
  "Google",
  "Marmot Cloud",
  "/Users/someone",
  "51.5",
  "Ireland",
  "🇮🇪",
  "🇯🇵",
  ICON,
];

const mark = companyLogo("Google");
const logo = mark!.layers[0]![1];

function expectNothing({ globe }: Setup) {
  const html = document.documentElement.outerHTML + document.title;
  for (const secret of SECRETS) expect(html).not.toContain(secret);
  for (const input of document.querySelectorAll("input")) {
    for (const secret of SECRETS) expect(input.value).not.toContain(secret);
  }
  expect(html).not.toContain(logo);
  expect(globe.view?.labels.size).toBe(0);
  expect(globe.view?.origin).toEqual({ kind: "neutral" });
}

it("leaves no name, address or place in the document", async () => {
  const setup = await start();
  setup.backend.settings.origin = {
    kind: "chosen",
    label: "Home",
    lat: 51.5,
    lon: 0,
  };
  setup.unmount();
  const again = await start();
  again.backend.icons.set(HARBOR, ICON);
  await again.backend.updateSettings(setup.backend.settings);
  again.backend.snapshot({
    now: T0 + 5000,
    apps: [
      app(HARBOR, "Harbor", { alias: "harbord" }),
      ...APPS.filter(({ id }) => id !== HARBOR),
    ],
    connections: [
      connection({ remoteIp: "203.0.113.7", company: "Google" }),
      connection({ remoteIp: "192.168.1.9", scope: "private", placeId: null }),
      connection({
        appId: QUILL,
        remoteIp: "2001:db8::42",
        placeId: "jp",
        company: "Marmot Cloud",
      }),
    ],
    status: status({
      geo: { kind: "failed", reason: "/Users/someone/places.mmdb is damaged" },
    }),
  });
  again.host.advance(120);
  await again.settle();
  expect(document.body.outerHTML).toContain(ICON);
  await user.type(screen.getByRole("textbox", { name: "Search" }), "Harbor");
  again.host.advance(16);
  await user.click(row(/Harbor/));
  await user.click(screen.getByRole("button", { name: "Settings" }));
  expect(document.body.outerHTML).toContain("Harbor");
  expect(document.body.outerHTML).toContain("Google");
  expect(document.body.outerHTML).toContain(logo);
  expect(row(/Harbor/).textContent).toContain("harbord");

  await user.click(screen.getByRole("button", { name: "Privacy" }));
  again.host.advance(16);
  expectNothing(again);
  expect(text()).toContain("Hidden in privacy mode.");

  // Aliases stay the same from place to place.
  const isolated = row(/^App \d+, Company \d+, 2 addresses/);
  const alias = isolated.textContent?.match(/App \d+/)?.[0] ?? "";
  await user.click(row(/^Address \d+, Company \d+, Country \d+/));
  again.host.advance(16);
  expectNothing(again);
  expect(screen.getByRole("complementary").textContent).toContain(alias);
  expect(screen.getByRole("complementary").textContent).toContain("Hidden");

  const route = again.globe.view!.routes[0]!;
  again.globe.hover({ kind: "route", id: route.id }, 10, 10);
  again.host.advance(16);
  expect(document.querySelector(".tip")?.textContent).toMatch(
    /^\s*\d+\s+App \d+/,
  );
  expectNothing(again);

  // The result of Hands Off names apps in a sentence of its own.
  again.backend.sample({
    handsOff: { state: "running", startedAt: T0, endsAt: T0 + 60_000 },
  });
  again.host.advance(16);
  expectNothing(again);
  again.backend.sample(
    {
      handsOff: {
        state: "complete",
        recap: recapOf({
          apps: [recapApp(HARBOR, { endpoints: 2, preexistingEndpoints: 1 })],
          endpoints: 2,
          highlight: "Harbor contacted 1 new address during this minute.",
        }),
      },
    },
    55_000,
  );
  again.host.advance(2000);
  expectNothing(again);
  again.host.advance(4000);
  expectNothing(again);
  expect(text()).toContain(`${alias} contacted 1 new address`);

  fireEvent.keyDown(document.body, { key: "p" });
  again.host.advance(16);
  expect(text()).toContain("Harbor contacted 1 new address");
});
