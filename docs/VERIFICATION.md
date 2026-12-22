# Verification

What is checked, how to repeat it, and what came out. Numbers without a date and
a machine are worth nothing, so each has both. What was **not** verified is
listed at the end and is as important as the rest.

## What is checked

| Question | Check | Runs in |
| --- | --- | --- |
| Do counts, history, gaps, Hands Off and activity follow the definitions? | `cargo test -p radar-verify` | CI |
| Does the interface compute the same from the same messages? Does its text keep to the rules? | `npm test` (`tests/`) | CI |
| Does the real collector name the right process, notice the end, and leave nothing running? | `cargo test -p radar-verify --test collector_e2e -- --ignored --test-threads=1` | CI, may fail |
| Could the app send anything? | `scripts/privacy-check.sh` | CI |
| Would that check notice? | `scripts/test-privacy-check.sh` breaks one thing at a time in a copy | CI |
| Does the running app open internet sockets? | `scripts/runtime-network-check.sh` | by hand |
| Are all shipped licences permissive and included? | `scripts/third-party-notices.sh` | CI |
| Is the disk image what it should be? | `scripts/package.sh` | CI, unsigned |
| How fast is the engine? | `cargo test --release -p radar-verify --test timing -- --ignored --nocapture` | by hand |
| How fast is the interface's state? | `RADAR_TIMINGS=1 npx vitest run tests` | by hand |
| How long do builds take? | `scripts/build-timings.sh` | by hand |
| Do processor time and memory stay flat? | `scripts/soak.sh -m 30` | by hand |
| How smooth is it in the packaged app? | `scripts/bench-webview.sh` | by hand, with the window in front |

The tests in `crates/radar-verify` and `tests` were written by someone who did
not write the code they test. Expected values were worked out by hand from
`docs/WORKING_AGREEMENT.md`, the documentation of `radar-protocol` and, for the
kinds of addresses, the IANA special-purpose registries, never copied from the
output of the engine. If one fails, first ask which of the two is wrong.

## Results

22 December 2026, version 0.1.0. Apple M4 Pro, 14 cores, 24 GB, macOS 15.7.9,
Rust 1.100.1, Node 24.21.0.

**This Mac was busy with other work**: the load average was between 15 and 50 on
14 cores. Every time below is worse than it would be alone.

### Behaviour

| Check | Result |
| --- | --- |
| Rust tests, all crates | 314 passed |
| Interface tests | 475 passed, 1 only prints timings and is skipped |
| Collector end to end, with the real nettop | 8 passed |
| Types, formatting, Clippy with warnings as errors | clean |
| Privacy check, on source, page and dependencies | passed |
| Seeded privacy violations | all 45 noticed |
| Licences | all permissive, except `option-ext` 0.2.0 (MPL-2.0, unmodified) |

**Ends of connections.** In 23 closings spread over the sampling interval the
true time was inside the reported bounds, except that `last_seen` was up to 5 ms
late when the Mac was busy: nettop collects the sockets slightly before it prints
them. The tests tolerate 50 ms.

**No nettop left behind** after stopping, after dropping the collector, and within
200 ms of killing the app with `SIGKILL` or `SIGTERM`.

### The app

The signed app from a disk image, started like any other app, with the real
connections of this Mac. The final image was built after a few small changes. Of
it only start, collection, saved history, sockets (20 s) and quitting were tried
again.

| Check | Result |
| --- | --- |
| `scripts/package.sh`, signed with a Developer ID | passed; the image has 10.7 MB |
| Architecture, minimum system, libraries | arm64 only, macOS 13.0, only system libraries |
| Hardened runtime | on, no entitlements |
| Internet sockets of Radar, nettop and its WebKit helpers | none in 92 looks over 60 s, during a Hands Off run |
| Live view, one app alone, Stats, privacy mode | as described; privacy mode showed no name, address or logo |
| Demo mode and back | labelled as demo; nothing of it left in live mode |
| "Keep history" on, "Clear history", off | file written for the user only; cleared at once; no file left after switching off |
| Starting point of the arcs, set and removed | saved and removed |
| Quit | no nettop left |

`scripts/soak.sh`, 50 minutes in two runs, with a reading every 5 seconds. The
window was covered by others for the whole time. 100 % is one core.

| | CPU % p50 / p95 | Footprint MB p50 | Growth, first 30 min | Growth, next 20 min |
| --- | --- | --- | --- | --- |
| Radar | 1.1 / 1.8 | 52 | +2.7 MB | -0.1 MB |
| nettop | 3.1 / 7.0 | 11 | -0.7 MB | |
| WebKit, page | 0.8 / 2.7 | 245 | +34.7 MB | -22.1 MB |
| WebKit, graphics | 0.0 / 0.1 | 52 | -1.4 MB | |
| Everything together | 5.3 / 9.9 | 372 | +35.6 MB | -31.5 MB |

The history had just been cleared, so it filled up during the first run. After
that the page went back to where it began.

### Smoothness

The whole interface in a headless Chrome at 2560 × 1640 pixels for 30 minutes,
with 10,000 made-up connections, of which 2,000 are open. Every second 40 begin,
40 end and 400 change. A script searches, isolates an app, opens it again and
moves the timeline without a break.

| Interval between frames | |
| --- | --- |
| p50 / p95, in every minute | 16.7 / 16.8 ms |
| p99, by minute | 16.8 to 117 ms |
| Longest | 2.1 s, once; otherwise up to 0.5 s |
| Memory of the page's code, after collection | 21.9 MB in the first minute, 24.4 MB in the last |

A build and other programs ran at the same time. Browsers without a window say
little about the packaged app, see below.

The drawing of the globe alone is measured in [GLOBE.md](GLOBE.md#measured).

### Speed

10,000 open connections, of which 100 are replaced in every sample. Release
build, three runs of 200 samples.

| | p50 | p95 | max |
| --- | --- | --- | --- |
| Engine: take in one sample | 4.8 to 6.3 ms | 7.6 to 14.1 ms | 40 ms |
| Engine: complete snapshot | 3.6 to 5.0 ms | 4.8 to 11.6 ms | 90 ms |
| Interface: filter 10,000 records for one moment | 0.3 ms | 1.8 to 6.2 ms | 105 ms |

### Build times

`scripts/build-timings.sh`, in a copy with its own target directory.

| Build | Median | Range | Runs |
| --- | --- | --- | --- |
| Clean `cargo build -p radar-app` | 69.9 s | | 1 |
| Edit `radar-core`, then `cargo check -p radar-core` | 0.44 s | 0.35 to 2.19 s | 5 |
| Edit `radar-core`, then `cargo build -p radar-app` | 4.84 s | 3.19 to 9.72 s | 5 |

## Not verified

- **Smoothness in the packaged app.** `scripts/bench-webview.sh` needs the window
  in front for a few minutes. It ran only with an older drawing of the globe.
- **The recap in the final packaged app.** The recording ran, but the window was
  covered. The recap was watched in an earlier build and in a browser.
- **A soak with the window in view.** During the 30 minutes above the window was
  covered, so it received everything but drew nothing.
- **Importing a database, and sleep during Hands Off,** were not tried in the
  packaged app. Tests cover both.
- **Notarisation, Gatekeeper, a clean account.** The image is signed but was
  never sent to Apple, so macOS blocks a downloaded copy at the first start.
- **Other Macs.** Only one Mac with one version of macOS was used. macOS 13 and
  14, and newer versions than 15, were not tried. Intel is not supported.
- **The release workflow.** The checks in `ci.yml` pass on GitHub, including an
  unsigned build. `release.yml` never ran.
- **Homebrew installation.** The cask was checked for style, never installed.
- **VoiceOver by ear.** Names and roles were read through the accessibility
  interface of macOS. Nobody listened to it.
- **Complete visibility.** Nobody compared Radar with a packet capture.
  Connections shorter than a second can be missed, see `docs/COLLECTOR.md`.
- **The packet capture in `docs/PRIVACY.md`.** It needs administrator rights. A
  look once a second can miss a short-lived socket.
- **Whether locations and companies are right.** The tests check that the
  database is used honestly, not that its entries are true.
