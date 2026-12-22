# Architecture

```
 nettop + libproc            one thread                       webview
┌────────────────┐  bounded ┌─────────────────────────┐ deltas ┌──────────────┐
│ radar-collector│ ───────▶ │ radar-session           │ ─────▶ │ src/lib/state│
│  RawSnapshot   │  drops   │  └ radar-core (Engine)  │ ◀───── │ src/lib/ui   │
└────────────────┘  if full │     history · places    │  acks  │ src/lib/globe│
┌────────────────┐          │     Hands Off · gaps    │        └──────────────┘
│ radar-fixture  │ ───────▶ │  separate demo engine   │
└────────────────┘          └─────────────────────────┘
```

| Part | Does | Does not |
| --- | --- | --- |
| `crates/radar-protocol` | Types, the `Collector` and `GeoLookup` traits. TypeScript types are generated from it. | Logic |
| `crates/radar-collector` | Reads what macOS exposes to a normal user. | Interpret, keep, or fill in missing facts |
| `crates/radar-core` | Turns samples into connection records, history, places, gaps and the Hands Off recap. | Use clocks, threads or a webview |
| `crates/radar-session` | Owns the engines on one thread. Back-pressure, start and stop, optional history files. | Know about Tauri |
| `crates/radar-fixture` | Deterministic demo and load data, only documentation addresses. | Appear in live mode |
| `src-tauri` | Window, commands, settings, files. | Offer shell or filesystem access to the page |
| `src/lib/state` | Applies messages, moves the playhead, filters. | Aggregate raw samples |
| `src/lib/globe` | Draws routes. | Decide what is true |
| `src/lib/ui` | Lists, inspector, timeline, Hands Off. | |

## Decisions

**One record per connection, filtered by a playhead.** Live, paused and replay
are the same view at different times. Pausing moves nothing on the native side,
and rewinding shows exactly what was recorded.

**Collection and aggregation are in Rust; the playhead filter is in
TypeScript.** Scrubbing needs an answer every frame. The page holds the same
bounded records the engine holds and only selects and counts them for one
instant. Sessions, places, gaps, counters and the recap come from Rust.

**Deltas, a window and a snapshot.** The page acknowledges every message. With
eight unanswered the native side stops sending, and continues with one complete
snapshot. The collector never waits: if the engine is behind, a sample is
dropped and counted.

**Engine time is monotonic.** It is the wall clock at the first sample plus the
continuous clock since. Clock corrections cannot reorder history, and sleep is
told apart from a stall by comparing the clocks with and without sleep.

**Demo mode has its own engine.** Switching stops live collection, which appears
as a gap in the live history. Nothing synthetic can reach a live count.

**The page has no reach.** Each command needs an explicit permission in
`src-tauri/capabilities/main.json`. None accepts a path, a program or an
address. File dialogs open on the native side. The content security policy
allows bundled files and IPC only.

## Measuring

`docs/VERIFICATION.md` has the numbers and how to repeat them.
