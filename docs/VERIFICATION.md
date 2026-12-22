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
| Do processor time and memory stay flat? | `scripts/soak.sh -m 60` | by hand |

The tests in `crates/radar-verify` and `tests` were written by someone who did
not write the code they test. Expected values were worked out by hand from
`docs/WORKING_AGREEMENT.md`, the documentation of `radar-protocol` and, for the
kinds of addresses, the IANA special-purpose registries, never copied from the
output of the engine. If one fails, first ask which of the two is wrong.

## Results

22 December 2026, before the first commit of most of this code. Apple M4 Pro,
14 cores, 24 GB, macOS 15.7.9, Rust 1.100.1, Node 24.21.0.

**This Mac was very busy with other work** (load average between 25 and 330 on
14 cores), so every time below is worse than it would be alone and none is a
benchmark. They have to be measured again on a quiet Mac.

### Behaviour

| Check | Result |
| --- | --- |
| Acceptance tests of the engine and the location database | 91 passed |
| Collector end to end, with the real nettop | 8 passed |
| Interface state, insights and wording, `tests/` | 93 passed, 1 failed, see below |
| Privacy check, on source, page and dependencies | passed |
| Seeded privacy violations | all 45 noticed |
| Licences | all permissive, except `option-ext` 0.2.0 (MPL-2.0, unmodified) |

Failing on this date: the short description in `src-tauri/tauri.conf.json` claims
to know that the user was away.

**Ends of connections.** In 23 closings spread over the sampling interval the
true time was inside the reported bounds, except that `last_seen` was up to 5 ms
late when the Mac was busy: nettop collects the sockets slightly before it prints
them. The tests tolerate 50 ms.

**No nettop left behind** after stopping, after dropping the collector, and within
200 ms of killing the app with `SIGKILL` or `SIGTERM`.

### The app

These used a complete build in which the crate `radar-session`, which did not
exist yet, was replaced by a small stand-in in live mode. **They have to be
repeated with the real app.**

| Check | Result |
| --- | --- |
| `scripts/package.sh`, unsigned | passed; the image has 7.9 MB |
| Architecture, minimum system, libraries | arm64 only, macOS 13.0, only system libraries |
| Hardened runtime | on, no entitlements |
| Cask from that image | `brew style`: no offences |
| Internet sockets of Radar, nettop and its WebKit helpers | none in 75 looks over 45 s |

One minute of `scripts/soak.sh`, only to test the script. A minute says nothing
about growth.

| | CPU % p50 / p95 | Footprint MB p50 |
| --- | --- | --- |
| Radar | 5.6 / 6.0 | 38 |
| nettop | 2.5 / 3.6 | 10 |
| WebKit, page | 9.4 / 11.2 | 200 |
| WebKit, graphics | 7.3 / 9.1 | 267 |
| Everything together | 24.3 / 28.8 | 551 |

### Speed

10,000 open connections, of which 100 are replaced in every sample. Release
build, three runs of 200 samples, load average above 300.

| | p50 | p95 | max |
| --- | --- | --- | --- |
| Engine: take in one sample | 3.8 to 5.6 ms | 6.8 to 25.8 ms | 119 ms |
| Engine: complete snapshot | 2.9 to 4.0 ms | 5.5 to 15.8 ms | 87 ms |
| Interface: filter 10,000 records for one moment | 0.3 ms | 1.1 ms | 17 ms |

## Not verified

- **Build times and the long soak.** The scripts work in their short modes. The
  long runs need a quiet Mac.
- **The real app** as described above, including demo mode, history on disk as
  switched on in Settings, importing a database, and sleep during Hands Off.
- **Other Macs.** Only one Mac with one version of macOS was used. macOS 13 and
  14, and newer versions than 15, were not tried. Intel is not supported.
- **Signing, notarisation, Gatekeeper, a clean account.** No certificate was
  available. That part of `package.sh` and of `release.yml` has never run.
- **GitHub Actions.** The workflows pass `actionlint`, but never ran.
- **Homebrew installation.** The cask was checked for style, never installed.
- **Complete visibility.** Nobody compared Radar with a packet capture.
  Connections shorter than a second can be missed, see `docs/COLLECTOR.md`.
- **The packet capture in `docs/PRIVACY.md`.** It needs administrator rights. A
  look once a second can miss a short-lived socket.
- **Whether locations are right.** The tests check that the database is used
  honestly, not that its entries are true.
