# Globe

`createGlobe` from `src/lib/globe` implements `GlobeScene` in
`src/lib/contract.ts`. It draws the Earth in a night sky with Three.js on WebGL 2
and makes no requests.

## What it shows

- **Arcs** are relationships between an app and a place, not network routes.
  They have the app's colour from `GlobeView.colors`, or a neutral one if the
  app has no entry. With `colors: null` they show the direction: `--outgoing`,
  `--incoming` or `--unknown`.
- **Direction** is movement: sparks run along the arc the way the connection was
  opened. An unknown direction is a dashed arc without sparks, because moving
  ones would claim to know.
- **Places** are dots. They grow with their connections and have the colour of
  the most important route there.
- **Neutral origin**: a badge with a laptop, above the north pole. Arcs leave it
  towards the longitude of their place and fall along that meridian, so they
  hardly cross. Nothing on the surface marks an origin.
- **Chosen origin**: the same badge on the surface. Arcs are great circles whose
  height grows with distance. The same place as the origin shows a small loop;
  the exact antipode goes over the north pole.
- **Presence** is applied as given: an arc grows out of the end it comes from,
  and a dot grows while a ring runs out from it. Both are functions of presence
  alone, so rewinding undoes them exactly. Only emphasis (isolation, selection,
  hover) and the spacing between arcs ease over time.
- **Crowds**: from 40 arcs and 36 places on, arcs and dots get smaller.

## Using it

- The canvas needs a size from CSS. It is opaque; the background is `--sky`.
- `style.ts` repeats the tokens of `src/theme.css` for the shaders. A test
  compares the two.
- Labels are elements in a layer placed right after the canvas. The canvas's
  parent should be positioned. Put panels above both.
- `labels` is looked up by place id, then by route id. A flag emoji at the start
  of a label gets its own box. The origin always says "Your Mac".
- `onHover` and `onSelect` keep one handler each. Hover coordinates are CSS
  pixels from the canvas's top left. A click beside the globe selects `null`.
- The globe turns to the first places it gets, unless someone moved it before.
  `resetCamera` does the same: to a chosen origin, or else to where most places
  are.
- Idle rotation swings around that side, or goes all the way when the places are
  spread around the globe. It stops while a route is selected or pointed at, and
  resumes five seconds after the last input.
- On opening, the globe rolls in for 0.9 seconds, then arcs and dots grow.
- Reduced motion: no opening, rotation, glide or sparks. Chevrons on the arcs
  show the direction, and camera moves are cuts with a short fade.

## How it is drawn

At most five draw calls, whatever the number of routes: sky and Earth, borders,
arcs, sparks, markers. Arc and marker instances are written in place;
there is room for 512 routes and the buffers double when more arrive.

The Earth is one full-screen triangle that traces the sphere for every pixel.
Coasts come from a texture of distances that is computed once at the start, so
their edges stay crisp at any zoom. Borders are thin lines that appear from about
1.1× zoom.

There is no depth buffer and no multisampling. Each shader works out whether the
Earth hides a point and smooths its own edges. One formula exists twice because
picking runs on the CPU: `arcPoint` and `ARC_GLSL` in `arc.ts`. Change both.

Frames are drawn only while something moves, and never while the page is hidden.
When only the rotation and the sparks move, there are 30 per second.

## Map data

`src/assets/earth/land-50m.json` (53 KB) holds the 1:50m land and country
polygons of [Natural Earth](https://www.naturalearthdata.com/) 4.1.0,
which are in the **public domain**. They come from the `world-atlas` 2.0.2
package, which is under the ISC licence. To rebuild it:

```sh
node src/lib/globe/dev/build-coastline.mjs
```

The script simplifies the lines by up to 0.06° and leaves out the smallest
islands and lakes. Nothing is moved or added. Only Antarctica, Greenland and the
islands of the high Arctic are drawn as ice; sea ice is not shown.

Borders follow Natural Earth, which shows who controls an area in fact. That
takes a side in disputed areas. To leave them out, remove `BorderLayer` from
`globe.ts`.

## Development page

`npx vite`, then `/globe.html`. The options are listed at the top of
`src/lib/globe/dev/main.ts`, for example `?busy=1`, `?n=512`, `?by=direction`,
`?presence=0.4`, `?origin=52.5,13.4` or `?reduced=1`. It is not part of the
build.

## Measured

2880 × 1800 pixels, headless, on an Apple M4 Pro, 22 December 2026, ten seconds
each. Chrome used "ANGLE Metal Renderer: Apple M4 Pro", Playwright WebKit "Apple
GPU". Other programs kept the processor and the graphics busy (load average
around 25 on 14 cores).

| | Interval p50 / p95 / p99, Chrome | The same, WebKit | Draw calls |
| --- | --- | --- | --- |
| 28 routes, dragging | 16.7 / 16.7 / 16.8 ms | 17 / 36 / 62 ms | 4 |
| 512 routes, dragging | 16.7 / 16.7 / 16.8 ms | 17 / 36 / 44 ms | 4 |
| 512 routes, all changing every frame | 16.7 / 16.7 / 16.8 ms | 17 / 34 / 53 ms | 4 |
| 512 routes, nobody there | 33.3 / 33.4 / 33.4 ms | 33 / 36 / 45 ms | 4 |
| Reduced motion, nobody there | no frames | no frames | 0 |

On this busy Mac WebKit missed frames, and with the whole interface it stopped
for up to 1.7 s now and then, at different moments in every run. Whether that
happens on a quiet Mac was not measured. WebKit rounds its timers to 1 ms. Intel
Macs and Safari 16.4 were not tested.

## Limits

- Places are approximate areas, so close zoom shows no more truth. Zoom stops
  at 5×.
- With several hundred routes the arcs near the neutral hub merge into a sheet.
  Isolating an app is the way to read them.
- From above about 37° latitude the hub is drawn in front of the polar region.
  `focusRoute` stays below that unless the camera is close; dragging does not.
- At most ten labels are shown, the origin's included, and one without free space
  stays hidden.
