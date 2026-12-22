# Working agreement

Radar is a read-only, local network monitor for macOS: a live 3D globe of the
connections this Mac exposes, plus **Hands Off**, a 60-second recording followed
by a replay.

Read `docs/DESIGN.md` for how it should look and speak.

## Definitions (use these words, with these meanings)

- **Endpoint**: a distinct remote *address*. Two ports on one address are one
  endpoint. All counts and rankings of "endpoints" use this.
- **Connection**: one socket of one process with one remote address and port.
- **New endpoint**: not observed for that app in the retained history before the
  interval. It does not mean "never contacted before".
- **Pre-existing**: already open in the first sample, or the first after a gap.
- **Ended**: missing from a complete sample. The closing moment is unknown; only
  the bounds `last_seen` and `missing_at` are.
- **Place**: an approximate area from the local database. A CDN edge or VPN exit
  is not proof of the final recipient. Arcs are relationships, not routes.

## Rules for the product

- Never imply malice, never claim the user was idle, never invent a location, a
  closing time or a number. If something is not known, say so.
- Live mode never falls back to synthetic data. Demo mode is labelled at all
  times and uses its own engine instance.
- No network requests, no elevation, no payload capture, no keyboard logging.
- Loopback is excluded from the endpoint counts but still listed.

## Ownership

| Area | Files |
| --- | --- |
| Lead | manifests, lockfiles, `crates/radar-protocol`, `crates/radar-fixture`, `src-tauri`, `src/lib/contract.ts`, `src/lib/ipc`, `src/lib/palette.ts`, `src/theme.css`, `docs/DESIGN.md`, `src/main.ts`, `docs/WORKING_AGREEMENT.md` |
| Collector | `crates/radar-collector`, `docs/COLLECTOR.md` |
| Data and replay | `crates/radar-core`, `src/lib/state`, `tools/geodb`, `assets/geo`, `docs/DATA.md` |
| Globe | `src/lib/globe`, `src/assets/earth`, `docs/GLOBE.md` |
| Interaction | `src/App.svelte`, `src/lib/ui`, `src/app.css` |
| Insights | `src/lib/insights` |
| Verification | `tests`, `crates/radar-verify`, `.github`, `packaging`, `scripts`, `docs/VERIFICATION.md`, `docs/PRIVACY.md` |

Edit only what you own. Ask the lead in your report for anything else.

## Code

- Rust 2024, `cargo fmt`, Clippy clean with `-D warnings`, no `unwrap` outside
  tests unless it cannot fail and says why.
- TypeScript strict, `npm run check`, `npm test`, Prettier.
- Small modules, comments only for what the code cannot say. No dead code.
- Tests are deterministic: no real network, no wall clock, no sleeps where a
  fake clock works.
