// A page for working on the globe alone. `npx vite`, then /globe.html with:
//
//   at=0…1       playhead in the demo recording (default 0.6)
//   play=1       runs the recording
//   busy=1       a made-up busy moment instead of the recording
//   presence=0…1 the same presence for every route
//   n=512        synthetic routes instead of the recording
//   by=direction colours by direction instead of by app
//   app=Harbor   isolates an app
//   select=0     selects the nth route and turns to it
//   origin=lat,lon   chooses an origin
//   lat, lon, zoom   camera change from the opening position
//   left, right, top, bottom   panel insets
//   reduced=1, still=1 (no rotation), frozen=1, stats=1

import type { GlobePick, GlobeView } from "../../contract";
import type { EngineMessage } from "../../ipc/generated/EngineMessage";
import { createGlobe } from "..";
import {
  baseView,
  busyLabels,
  busyRoutes,
  Fixture,
  stressColors,
  stressRoutes,
} from "./scenes";

const query = new URLSearchParams(location.search);
const number = (name: string, fallback = 0): number =>
  Number(query.get(name) ?? fallback);

const canvas = document.querySelector("canvas")!;
const log = document.querySelector("pre")!;

const response = await fetch("/fixtures/demo-messages.json");
const fixture = new Fixture((await response.json()) as EngineMessage[]);
const span = fixture.end - fixture.start;
let playhead = fixture.start + number("at", 0.6) * span;

const stress = number("n");
const busy = query.has("busy");
const view: GlobeView = baseView(
  stress
    ? stressRoutes(stress)
    : busy
      ? busyRoutes()
      : fixture.routes(playhead),
);
const presence = query.get("presence");
if (presence !== null) {
  view.routes = view.routes.map((route) => ({
    ...route,
    presence: Number(presence),
  }));
}
view.labels = busy ? busyLabels() : fixture.labels();
if (query.get("by") !== "direction") {
  view.colors = stress || busy ? stressColors() : fixture.colors.all;
}
const app = query.get("app");
if (app) {
  view.isolatedAppId =
    view.routes.find((route) => route.appId.includes(app))?.appId ?? app;
}
const origin = query.get("origin")?.split(",").map(Number);
if (origin) {
  const [lat = 0, lon = 0] = origin;
  view.origin = { kind: "chosen", label: "Chosen", lat, lon };
}

const inset = {
  left: number("left"),
  right: number("right"),
  top: number("top"),
  bottom: number("bottom"),
};
for (const side of ["left", "right"] as const) {
  if (!inset[side]) continue;
  const panel = document.createElement("div");
  panel.dataset["panel"] = side;
  panel.style.width = `${inset[side]}px`;
  if (side === "right") panel.style.inset = "0 0 0 auto";
  document.body.append(panel);
}

const globe = createGlobe(canvas, {
  reducedMotion: query.has("reduced"),
  autoRotate: !query.has("still"),
  frozen: query.has("frozen"),
  inset,
});
globe.setView(view);
globe.nudge({
  lat: number("lat"),
  lon: number("lon"),
  zoom: number("zoom", 1),
});

const describe = (pick: GlobePick): string => JSON.stringify(pick);
globe.onHover((pick, x, y) => {
  log.textContent = `${describe(pick)} ${x.toFixed(0)},${y.toFixed(0)}`;
});
globe.onSelect((pick) => {
  view.selectedRouteId =
    pick?.kind === "route"
      ? pick.id
      : pick?.kind === "place"
        ? (pick.routeIds[0] ?? null)
        : null;
  globe.setView(view);
  if (view.selectedRouteId) globe.focusRoute(view.selectedRouteId);
});

const selected = query.get("select");
if (selected !== null) {
  view.selectedRouteId = view.routes[Number(selected)]?.id ?? null;
  globe.setView(view);
  if (view.selectedRouteId) globe.focusRoute(view.selectedRouteId);
}

if (query.has("play")) {
  let previous = performance.now();
  const step = (now: number): void => {
    playhead += now - previous;
    previous = now;
    if (playhead > fixture.end) playhead = fixture.start;
    view.routes = fixture.routes(playhead);
    globe.setView(view);
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

if (query.has("stats")) {
  setInterval(() => {
    log.textContent = JSON.stringify(globe.takeStats());
  }, 2000);
}

Object.assign(window, { globe, view, fixture });
