# Globe

`createGlobe` from `src/lib/globe` implements `GlobeScene` in
`src/lib/contract.ts`. It draws with Three.js on WebGL 2 and makes no requests.

## What it shows

- **Arcs** are relationships between an app and a place, not network routes.
  Cyan is outgoing, amber incoming, grey unknown. A brighter head travels the
  way the connection was opened. Unknown direction has no head, because a moving
  one would claim to know.
- **Neutral origin**: a ring above the north pole, clear of the surface. Arcs
  leave it towards the longitude of their place, rise, and fall along that
  meridian, so they hardly cross. Nothing on the surface marks an origin.
- **Chosen origin**: a ringed dot on the surface. Arcs are great circles whose
  height grows with distance. The same place as the origin shows a small loop;
  the exact antipode goes over the north pole.
- **Spacing**: arcs that leave in nearly the same direction are bowed sideways
  and stacked in height just enough to be told apart. The shape depends only on
  the current set of arcs, so replay in either direction ends up the same.
- **Presence** is applied as given: an arc grows out of the end it comes from
  and shrinks back to it. Only emphasis (isolation, selection, hover) and
  spacing ease over time.

## Using it

- The canvas needs a size from CSS. It is opaque; the background is `#07090c`.
- Labels are elements in a layer placed right after the canvas and inherit its
  font. The canvas's parent should be positioned. Put panels above both.
- `labels` is looked up by place id, then by route id.
- `onHover` and `onSelect` keep one handler each. Hover coordinates are CSS
  pixels from the canvas's top left. A click beside the globe selects `null`.
- Idle rotation stops while a route is selected or pointed at, and resumes five
  seconds after the last input.
- Reduced motion: no rotation, no glide, no heads. Arcs get stronger towards
  their destination instead, and camera moves are cuts with a short fade.

## How it is drawn

Four draw calls, whatever the number of routes: Earth and background, coast,
arcs, markers. Arc and marker instances are written in place; there is room for
512 routes and the buffers double when more arrive.

There is no depth buffer and no multisampling. Each shader works out whether the
Earth hides a point and smooths its own edges, so there is no z-fighting and
lines keep their width in pixels. The arc formula exists twice, in `arcPoint`
and `ARC_GLSL` in `arc.ts`, because picking runs on the CPU. Change both.

Frames are drawn only while something moves, and never while the page is hidden.

## Coastline data

`src/assets/earth/land-50m.json` (69 KB) is built from the 1:50m land polygons of
[Natural Earth](https://www.naturalearthdata.com/) 4.1.0, which are in the
**public domain**. They come from the `world-atlas` 2.0.2 package, which is under
the ISC licence. To rebuild it:

```sh
node src/lib/globe/dev/build-coastline.mjs
```

The script drops islands under 0.28° across, simplifies to 0.025° and rounds to
0.01° (about 1 km). The map has no borders, lakes or names.

## Development page

`npx vite`, then `/globe.html`. The options are listed at the top of
`src/lib/globe/dev/main.ts`, for example `?n=512`, `?app=Harbor`,
`?origin=52.5,13.4` or `?reduced=1`. It is not part of the build.

## Measured

2880 × 1800 pixels, headless, on an Apple M4 Pro GPU, 22 December 2026:

| | Frame interval p50 / p95 / p99 | GPU time p50 / p99 | Draw calls |
| --- | --- | --- | --- |
| Demo, Chrome (ANGLE Metal) | 16.7 / 16.8 / 16.8 ms | 1.0 / 2.0 ms | 4 |
| 512 routes, Chrome | 16.7 / 16.8 / 16.8 ms | 2.3 / 4.7 ms | 4 |
| 512 routes, new view every frame, Chrome | 16.7 / 16.8 / 16.8 ms | 1.8 / 4.6 ms | 4 |
| 512 routes, Playwright WebKit 26 | 17 / 19 / 21 ms | not available | 4 |

WebKit rounds its timers to 1 ms. Intel Macs and Safari 16.4 were not tested.

## Limits

- Places are approximate areas, so close zoom shows no more truth. Zoom stops
  at 5×.
- With several hundred routes the arcs near the neutral hub merge into a sheet.
  Isolating an app is the way to read them.
- From above about 37° latitude the hub is drawn in front of the polar region.
  `focusRoute` stays below that; dragging does not.
- At most ten labels are shown, and one without free space stays hidden.
