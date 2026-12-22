# Privacy

Radar shows which addresses this Mac is connected to. That is sensitive: it says
which services you use and when. So Radar keeps it on this Mac and sends nothing.

Each claim names the check behind it. **[P]** is `scripts/privacy-check.sh`,
which runs in CI and fails the build. **[R]** is
`scripts/runtime-network-check.sh`, run by hand against a running app. **[T]** is
a test. When and with what result they last ran is in `docs/VERIFICATION.md`.

## What Radar reads

| What | From | Check |
| --- | --- | --- |
| Open sockets: process ID and name, protocol, state, local and remote address and port, interface, bytes so far | `/usr/bin/nettop`, once a second | [P] only this program is started |
| Start time and file path of the processes that own them | The kernel's process table | `crates/radar-collector/src/identity.rs` |
| Icons of the apps in the list | The app on disk. The page can only name an app that Radar already reported, never a path. | [P] no command takes a path |
| Approximate location of addresses | A database inside the app, or one you import | [P] no networking code |
| Its own settings and history | See below | |

The capability test at the start opens one UDP socket on 127.0.0.1, connected to
itself, and checks that nettop shows it. Nothing is sent through it. [P] any
other socket in the code fails.

## What Radar keeps

**In memory:** connections that ended within the last 30 minutes, and open ones;
at most 20,000 in total. It is gone when Radar quits. [T]
`crates/radar-verify/tests/memory.rs`, `load.rs`

**On disk**, in `~/Library/Application Support/com.hussainn7.radar`:

| File | When | Contents |
| --- | --- | --- |
| `settings.json` | After you change a setting | The settings, including the origin of the arcs if you set one |
| `geo/imported.mmdb` | If you import a database | A copy of that file, until you remove it in Settings |
| `history/*.jsonl` | **Only if you turn on "Keep history"** | Ended connections: app and where it is installed, process name and ID, addresses, ports, times, bytes, company, approximate place |

The settings and the history can be read by your user account only. History files
are deleted after the number of days you choose (7 at first, 30 at most) and are
limited to 64 MB in total. "Clear history" deletes them, and so does turning
history off. [T] `crates/radar-verify/tests/history.rs`

They are **not encrypted**. Other programs you run, administrators of this Mac
and anyone with a backup of it can read them.

macOS itself keeps a few files for every app with a web view, here in
`~/Library/WebKit/com.hussainn7.radar` and `~/Library/Caches/com.hussainn7.radar`.
Radar stores nothing there. macOS may also write a crash report if Radar crashes.
Radar neither reads nor sends those.

## What Radar never does

| Claim | Why you can believe it |
| --- | --- |
| No web requests, telemetry, crash reports, update checks or accounts | [P] The source and the built page contain no network calls and no address that could be fetched; the app contains no networking or TLS library. [R] |
| The page cannot reach the internet | Its content security policy allows only bundled files and messages to the app. [P] |
| The page cannot read files or start programs | It may call Radar's own commands and move its window. No command takes a path, an address or a program. [P] |
| No contents of traffic, no website names | nettop does not report them, and Radar has no other source. |
| No keyboard or mouse recording, also not in Hands Off | There is no code for it and macOS would ask for permission. Hands Off cannot tell whether you were at the Mac and does not say so. |
| No elevated rights | It runs as you, installs no helper, and never asks for a password. |
| It changes nothing | It does not block, close or redirect a connection. |
| It does not work out where you are | Arcs start at a neutral point unless you choose one. |
| Nothing from the demo in live counts | Each mode has its own engine. [T] `isolation.rs` |

## What to keep in mind

- **Locations are estimates** from a database, often of a data centre or VPN
  exit near you and not of whoever finally receives the data.
- **Screenshots and recordings show what is on the screen.** Turn on privacy mode
  first. It hides names, addresses and places in the window. It does not change
  what is stored.
- **Downloads are not private.** Fetching Radar from GitHub or through Homebrew
  tells them that you did. On the first start macOS may ask Apple about the
  signature.
- **nettop is not Radar.** Radar relies on macOS for what it reports.

## Check it yourself

Start the app with `open`, then:

```sh
scripts/privacy-check.sh
scripts/runtime-network-check.sh -s 300
```

The second looks about once a second for internet sockets of Radar, its nettop
and its WebKit helpers. A socket that lives shorter than that could be missed, and
name lookups happen in a macOS service. Two stricter tests:

- **Cut the connection.** Turn off Wi-Fi and unplug the network. Radar needs
  neither to start nor to run. There is only less to show.
- **Record every packet with its process.** This needs administrator rights,
  which is why it is not a script. Use Radar for a while; the list should stay
  empty:

  ```sh
  sudo tcpdump -i pktap,all -n -k NP -Q "proc = radar or eproc = radar or proc = nettop"
  ```
