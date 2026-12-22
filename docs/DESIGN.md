# Design direction

Decided by Hussain on 2026-12-22. It replaces the first, instrument-like look.

> Kind of cartoonish, super easy to understand, and a lot of cool analytics and
> data.

Think of a bright toy globe floating in a night sky, with friendly panels around
it that explain, in plain words and big simple charts, what this Mac is doing.
Someone who has never heard of a port should understand every screen in five
seconds. Someone who has should find every detail one click deeper.

What does **not** change: only observed facts, the definitions in
`WORKING_AGREEMENT.md`, no hint of malice, no invented locations, keyboard
access, reduced motion, privacy mode, no web requests.

## Look

- **Flat, chunky, rounded.** Solid colour areas, two or three tone (cel)
  shading, thick strokes with round caps, big radii. No realism, no glass, no
  blur, no thin grey hairlines, no gradients inside panels.
- **Night-sky indigo background**, slightly lighter panels, candy colours for
  data. Tokens are in `src/theme.css`; use them, do not add new colours.
- **Type:** `ui-rounded` (SF Rounded, already on every Mac), heavy weights for
  numbers and headings, never below 12 px, tabular numerals.
- **Motion:** a small bounce when things appear (pins drop, bars grow, numbers
  roll), 150–350 ms, never looping for attention. All off with reduced motion.
- **Pictures explain:** real app icons in live mode, country flags (emoji, drawn
  locally by macOS), simple pictograms drawn as inline SVG.
- **One colour per app**, the same in the list, the globe and every chart. The
  list is therefore the legend. Ten slots, then a neutral tone.

## Words

Short, everyday, still exact.

| Instead of | Say |
| --- | --- |
| Active endpoints: 86 | 86 addresses right now |
| Outgoing / Incoming | Your Mac called out / Someone called in |
| Pre-existing | Already open |
| Unmapped | Location unknown |
| Attribution 94% | We know the app behind 94% of connections |
| Bytes in / out | Downloaded / Uploaded |
| TCP 443 | Web (secure port) · details show "TCP, port 443" |

The headline is a sentence: "**23 apps** are talking to **86 addresses** in
**7 countries**."

## Screen

```
┌──────────────────────────────────────────────────────────────────────────┐
│ ● Live     23 apps are talking to 86 addresses in 7 countries      ⚙ ? 🕶 │
│ ┌─Apps──────┐                                          ┌─Insights───────┐│
│ │ ▣ Browser │               toy globe                  │ speed ▁▂▅▇▅▂   ││
│ │ ▣ Mail    │            with fat arcs in              │ top countries  ││
│ │ ▣ Music   │             the app colours              │ what kind      ││
│ │ …         │                                          │ fun facts      ││
│ └───────────┘                                          └────────────────┘│
│ ┌─Timeline──────────────────────────────┐  ┌──────────┐                  │
│ │ ▂▃▅▂▁▃▆▇▃▂▁▂▃▅▂▁▃▆▇▃▂▁                │  │ Hands Off │                  │
│ └───────────────────────────────────────┘  └──────────┘                  │
└──────────────────────────────────────────────────────────────────────────┘
```

Pick an app and the whole screen becomes about it: its arcs, its countries, its
speed, its facts. The insights panel can be opened wide (a full "Stats" view)
and closed. All of it follows the playhead: rewind, and the charts rewind too.

## Analytics

Everything can be computed from what Radar already observes.

- **Speed:** downloaded and uploaded per second over the last minutes, total and
  per app. From reliable counters only, and it says so.
- **Totals:** data since Radar started watching. Not "today", not "ever".
- **Top apps** by data, addresses, countries or new connections (switchable).
- **Top countries** with flags; opening one shows which apps.
- **Kind of traffic** by well-known port: web, mail, time, push, name lookup,
  local devices, other. Marked as guessed from the port number.
- **Internet, home network, this Mac:** share by address scope.
- **New or already open**, and how long connections stay.
- **Fun facts**, one line each, true by definition: "Globetrotter: Harbor reached
  9 countries", "Chatterbox: most new connections", "Heavy lifter: most data",
  "Marathon: open the longest, at least 42 minutes".
- **Hands Off report:** the same numbers for exactly that minute.
