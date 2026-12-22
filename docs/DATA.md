# Data

How Radar turns samples into what it shows, what the numbers mean, and where they
stop being exact. The words are those of
[`WORKING_AGREEMENT.md`](WORKING_AGREEMENT.md); the types are in
`crates/radar-protocol`.

## Model

A **sample** lists the sockets of one moment, about once a second. The engine
(`crates/radar-core`) compares each sample with the one before and keeps
**records**: one per connection, from the first sample that listed it to the last.
Everything else is derived from records and samples.

```
sample ──▶ engine ──▶ snapshot, then one delta per sample ──▶ store ──▶ view at the playhead
                │                                             (src/lib/state)
                └──▶ history files, only if switched on
```

A delta has a number. If one is missing, the store refuses the next and the page
asks for a snapshot. Applying all deltas to a snapshot gives the engine's own
state; a property test checks this for random histories.

### Time

Engine time is the wall clock at the first sample plus the continuous clock since,
in milliseconds since 1970. Setting the clock changes nothing until Radar is
restarted.

### When a connection begins and ends

| Field | Meaning |
| --- | --- |
| `first_seen` | First sample that listed it. It opened at some time after the sample before. |
| `preexisting` | It may be older than `first_seen`: it was in the first sample, the first after a gap, or came when some sockets were not tracked. |
| `last_seen` | Last sample that listed it. |
| `missing_at` | First complete sample that did not. It ended between the two; when exactly is unknown. |

A connection that opens and closes between two samples is never seen. An
incomplete sample can begin connections, but it only ends those that the system
lists as closed.

A socket is the same as before if protocol, both addresses, both ports and the
process agree. A process is its PID and start time, or PID and name where the
start time is missing. For TCP, which allows a complete address pair only once, an
owner that is missing in one of the samples does not make it another connection.
`Closing` counts as open until the system stops listing the socket.

### Gaps

If more than 2.5 intervals pass between two samples, the time between is a gap.

| Reason | When |
| --- | --- |
| `notCollecting` | Radar was closed, stopped or in demo mode. |
| `sleep` | The Mac slept for more than half of it. |
| `stalled` | Samples were late although the Mac was awake. |

Nothing is claimed about a gap. The view inside one is empty, connections found
after it are `preexisting`, and bytes that span it are dropped.

### Direction

- **Incoming** only if the same sample shows somebody listening on the local
  address and port: the same process, the same app, or `launchd`.
- **Outgoing** for TCP if nobody listens there and the ports look like a client:
  a remote port below 1024 and a local one from 1024, or a local one from 49152 and a
  remote one below. For UDP and QUIC only with a local port from 49152 and a remote
  one below 1024.
- **Unknown** otherwise. It is not guessed.

### Apps

The first rule that fits decides:

| Process | App |
| --- | --- |
| Part of a Simulator runtime | *Simulator*, all of them together, so that its copy of `apsd` does not look like that of the Mac |
| App installed in a simulated device | "Harbor (Simulator)", one for all devices |
| Inside an `.app` bundle | The outermost one, so helpers count as their app |
| Inside an `.xpc` bundle | The outermost one |
| Any other path | The executable |
| No path | The name. The system cuts names at 15 bytes, so such a name ends in "…" |
| No known owner | The group *Unattributed*, which has a row but is not counted as an app |

macOS runs an app that is still in quarantine from a random folder. Radar gives it
one identity by its name, so two such apps with the same name are one.

**Plain names.** Background services of macOS are shown by what they do: `apsd` is
"Push notifications", and `alias` keeps `apsd`. The table is
[`services.rs`](../crates/radar-core/src/services.rs). A name comes from the man
page of the service or, where it has none, from its framework and entitlements. A
service whose purpose neither tells keeps its technical name. Only programs in
folders that macOS protects from changes are looked up, so no other program can
borrow such a name.

**Names that say nothing.** An executable called `2.1.341`, `main` or `launcher` is
named after the nearest folder that says more: `…/quill/versions/2.1.341` is
"quill". Its id leaves the version out, so an update stays the same app. Folders
like `bin` or `build`, hashes, and the names of the user and of disks are passed
over. In temporary folders, or if nothing better is found, the file name stays.
Interpreters such as `node` and `python3.12` keep their own name, because which
script they run is not known.

## Counts

- Endpoints are distinct remote addresses. IPv4 addresses inside IPv6 ones count
  as the IPv4 address. A link-local address counts once per interface.
- Loopback is listed and never counted.
- Sockets without a remote address, mostly waiting UDP ones, are a number of
  their own (`sockets_without_remote`) and part of no other count.

### Bytes

Counters come from the system and count from the start of a socket.

- A record shows the counter as it is. It includes what was transferred before
  Radar looked.
- If a counter goes back, or exceeds 2^53 − 1, it is marked unreliable for the rest
  of the connection.

**Activity and recap** add up what was transferred between two samples, so they
are a lower bound:

| Case | Counted |
| --- | --- |
| Connection seen in both samples | The difference |
| New connection | Its first counter value, because it opened since the sample before |
| `preexisting` connection | Nothing for the first value, differences after it |
| Socket that went to another process, as when a child outlives its parent | Nothing for the first value under the new process |
| Counter became unreliable | Nothing from then on |
| Any difference across a gap | Nothing |
| Bytes after the last sample of a connection | Never seen |

### Activity

One bucket per 5 seconds, aligned to multiples of 5 seconds, for the newest 30
minutes (360 buckets). A stretch without samples has no bucket.

- `observed_ms` is the part of the bucket between samples without a gap. Divide by
  it for a rate. It is 0 in a bucket that has only had the first sample after a gap,
  or a sample exactly at its start; there is no rate then.
- Time and bytes between two samples on both sides of a boundary are divided in
  proportion. An app may therefore have bytes in the bucket before that of its
  first connection, with no connections there.
- `open_connections` is the most in one sample, `endpoints` and `new_connections`
  are for the whole bucket.
- The 32 busiest apps and countries are listed. The totals include the others.
  Endpoints without a country are in the totals only.
- Rows keep the app and country that were known at the time. Another location
  database changes the records at once, but no finished bucket.

Activity is kept in memory only. It is neither saved nor restored.

### Hands Off

The run lasts from a sample to exactly 60 seconds later. If no samples arrive, it
begins with the next one.

- A connection belongs to it if it was seen in it, both ends included.
- An endpoint is **new** for an app if no record in the history before the run has
  that pair. With less than one observed minute of history before, the summary says
  how short that was and that not everything marked new has to be. It never says
  "never before".
- Bytes are those between two samples of the run. The part between the last sample
  and the end is left out.
- `countries` counts the countries of the endpoints that have one.
- If connections were left out or forgotten because of the record limit, `truncated`
  is set and the summary calls every count a minimum.

## Places

A place is an area from a database on this Mac. It is not where the machine is:

- A database lists where an address block is registered or was measured. It can be
  wrong, and is out of date from the day it was made.
- Large services answer from a nearby data centre, and some addresses are in many
  countries at once.
- With a VPN or proxy, the address is that of its exit.
- An arc connects two points. It is not the route of the packets.

The bundled database (`assets/geo/README.md`) knows countries and first-level
regions, no cities. It has a place for 86 % of all IPv4 addresses; nearly all of the rest
is private, reserved or multicast space. The point of an area lies near its middle and stands
for all of it. Regions of the same name in one country cannot be told apart.

A second bundled file knows the **company**: the organisation that runs the network
an address belongs to, for 73,540 names. Many services rent space at Amazon, Google,
Microsoft or Cloudflare, so the company is not always who offers the service. About
70 familiar names replace the registered ones ("Meta" for "Facebook, Inc."); they are
in `tools/geodb/companies.tsv`. Of all others only the legal form is removed.

Only public addresses are looked up. An address that is not in the database has no
place: it stays in the lists and is counted as not on the globe. Coordinates of
0, 0 are treated as missing.

An imported file must be a MaxMind DB with countries or cities, such as DB-IP or
GeoLite2. It is held in memory, so a city database of 120 MB takes that much.

## Limits

| What | Limit | Beyond it |
| --- | --- | --- |
| History in memory | 30 minutes; the saved period if history is saved | The oldest records go |
| Records | 20,000, open ones included | The oldest ended ones go first, those of a displayed Hands Off last. `history_start` moves up. |
| Records kept for a displayed Hands Off | Half of all | The oldest of them may go |
| Open sockets beyond the records | Not tracked | Counted in `active_connections` only; those that get room later are `preexisting` |
| Gaps | 1,000 | The oldest go, and the history before them |
| Counter updates | 1,000 per delta | Those waiting longest go first; with 10,000 busy sockets each is up to date every ten samples. Activity is not affected. |
| Activity | 360 buckets, 32 apps, 32 countries and 32 companies each | See above |
| Arcs drawn | 300 | The number left out is shown |

## Performance

`cargo run --release -p radar-core --example soak -- MINUTES` plays 10,000 open
sockets, of which 200 are replaced every second.

22 December 2026, Apple M4 Pro with 14 cores and 24 GB, macOS 15.7.9, while
other builds kept the load average between 17 and 35. An idle Mac is faster.

| | 30 minutes, three runs | 120 minutes |
| --- | --- | --- |
| One sample, median | 1.9 to 3.2 ms | 2.6 ms |
| 95 of 100 below | 3.3 to 11.5 ms | 5.3 ms |
| 99 of 100 below | 5.5 to 27 ms | 9.8 ms |
| Slowest | 25 to 118 ms | 252 ms |
| First sample | 14 to 15 ms | 22 ms |
| Resident memory at the end | 75 to 91 MiB | 91 MiB |

A snapshot of 20,000 records took 6 to 30 ms. After the first sample a delta had at
most 400 records, 1,000 counters and 200 evictions. Memory in use, measured with a
counting allocator, stayed at 17.9 MB from 30 minutes to six simulated hours; the
rest of the resident memory is held by the allocator. Activity adds about 7 % to the
instructions of a sample.

`deriveView` reads 10,000 records in under 2 ms (median, `src/lib/state/view.test.ts`).
Sorting happens when data changes, not while the playhead moves.

## History on disk

Off by default. If it is on, the app hands each delta to `HistoryStore`.

- Files are named `2026-12-22-0001.jsonl` by UTC day, in a folder only the user can
  open (0700; files 0600).
- A file begins with each session, each day and every 8 MB. All together stay
  within 64 MB, the oldest go first. Whole files are deleted once their day is
  older than the retention (1 to 30 days), checked at the start and with each new
  file.
- Saved are connections when they end, gaps, and at the end of a session what is
  still open. That includes addresses, ports, process names and app paths, as plain
  text. Places are looked up again when loading, so another database applies to old
  records too.
- After a crash, connections that were open are missing, and a last line that is
  cut off is skipped.

One JSON object per line; `type` says what it is:

| `type` | Fields |
| --- | --- |
| `session` | `version` (1), `id`, `from`. First line of a file. Files with one `id` belong together. |
| `app` | An `App`. Before the first connection that names it, in every file. |
| `connection` | A `ConnectionRecord`. Without `ended` it was open when the session stopped. |
| `gap` | A `Gap`. |
| `stop` | `at`. The session ended in order. |

A file of another version is ignored, and so is a line that cannot be read.
Restoring opens a `notCollecting` gap up to the first sample. If the clock was set
back since, what lies in the future is dropped.

The order of calls: `HistoryStore::load` and `Engine::restore` before the first
sample, `Engine::set_history_window` with the retention, `append` with every delta
of `ingest`, `finish` when collection stops.
