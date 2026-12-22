# Contributing

Thank you for looking at Radar.

```sh
./dev          # checks the tools, then starts the app with hot reload
./dev check    # everything CI runs
```

- **Interface only:** `npm run dev`, then open
  `http://127.0.0.1:5273/?fixture`. It replays recorded demo messages without
  the native side.
- **Engine only:** `cargo test`. The default members never build a webview.
- **After changing `crates/radar-protocol`:** `cargo test -p radar-protocol`
  regenerates the TypeScript types in `src/lib/ipc/generated`. Commit them.
- **After changing the engine or the demo scenario:**
  `cargo run -p radar-core --example export_fixture > fixtures/demo-messages.json`

## Ground rules

Radar's value is that it says only what it knows.

- Every number has a definition in `docs/WORKING_AGREEMENT.md`. Use those words.
- Unknown stays unknown. No invented location, owner, direction or closing time.
- No text may suggest that a connection is malicious or that a person was idle.
- Radar makes no network requests, needs no elevated rights and only reads.
  Blocking traffic is out of scope for version 1.
- Never commit captured addresses, host names or recordings. Tests use the
  documentation ranges (`192.0.2.0/24`, `198.51.100.0/24`, `203.0.113.0/24`,
  `2001:db8::/32`).

Please run `./dev check` before opening a pull request.
