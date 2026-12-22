# Collector

`radar_collector::SystemCollector` lists the sockets of this Mac once a second,
with the process that owns each. It needs no elevated privileges, makes no
network requests and reads no traffic. The capability probe opens one loopback UDP
socket connected to itself, sends nothing, and looks for it under its own PID.

It combines two sources:

- **Sockets** come from one long-running `/usr/bin/nettop` in CSV mode.
- **Identity** (start time and executable) comes from the kernel's process
  table, asked by PID.

Everything below was measured on 22 December 2026 on one Apple silicon Mac with
macOS 15.7.9, as a normal user. Other macOS versions have not been tested.

## Methods compared

| Method | Other users' processes | Counters | Interface | QUIC labelled | Cost of a sample |
| --- | --- | --- | --- | --- | --- |
| `nettop`, streaming | yes | yes | yes | yes | 2 % of a core idle, 5 % on a busy Mac, under 10 MB |
| `nettop -L 1`, started each time | yes | yes | yes | yes | 0.5 to 1.0 s, 0.45 s of CPU (input was not an idle terminal) |
| `lsof -i` | **no** (0 of 12) | no | no | no | 85 to 190 ms |
| `netstat -anv` | yes | yes | no | no | 10 to 30 ms |
| `libproc` descriptors | **no** (0 of 175, access denied) | no | no | no | under 70 ms |

Nettop and `netstat` agreed on the PID of all 371 sockets that could be matched
one to one. `netstat` listed about 50 more, nearly all in `TIME_WAIT`, which are
connections that are already over. Only nettop named the interface and QUIC.

`netstat` reads `net.inet.tcp.pcblist_n`. That is cheaper, but its layout is not
in the SDK, and its text output is meant for people. It is the best fallback if
Apple removes nettop. Nettop itself uses a private framework, so there is no
supported native API with the same coverage.

### Process identity

| Question | Own processes | Other users' processes |
| --- | --- | --- |
| Start time by `proc_pidinfo(PROC_PIDTBSDINFO)` | 931 of 931 | **0 of 181**, access denied |
| Start time by `sysctl(KERN_PROC_PID)` | 931 of 931 | 181 of 181 |
| Path by `proc_pidpath` | 927 of 931 | 181 of 181 |

Where both start times were available they were equal. The collector uses
`sysctl`, as `ps` does, at about 20 µs for a start time and path together.

## Design

### Nettop runs on a terminal of its own

Three measurements led to this, and `src/nettop.rs` depends on all of them:

| Setup | Result |
| --- | --- |
| Output into a pipe | Written in 16 KiB blocks. The end of each sample waits for later samples. |
| Output to a pseudo-terminal | Written line by line. A whole sample arrives in 1 to 12 ms. |
| Input from `/dev/null` or a closed pipe | **Nettop spins at 100 % CPU.** |
| Input from an idle terminal or open pipe | About 2 % CPU. |
| Parent killed, output was a pipe | Nettop ended after 0.5 s, at its next write. |
| Parent killed, plain pseudo-terminal | **Nettop never ended and spun at 133 % CPU.** |
| Parent killed, *controlling* terminal | Nettop ended after 13 ms, from the hangup signal. |

The last case also holds under `nohup`, because the ignored hangup signal is
reset before nettop starts. It is started by absolute path with an argument list
and only `LC_ALL=C` in its environment, never through a shell.

### When a sample is complete

Nettop prints a header, then all rows, and nothing at the end. Waiting for the
next header would deliver every sample one interval late. A sample is instead
complete when nettop has been silent for 40 ms *and* none of its threads is
running or waiting for a processor.

Silence alone is not enough. With twice as many busy processes as cores, pauses
of up to 34 ms appeared in the middle of samples. Nettop had a runnable thread in
every one that was checked. Between samples it was asleep in 7 of 10 checks; when
it is not, the sample is only delivered a little later.

Delivery takes 46 to 48 ms after the header (median), 121 ms at worst with a load
average of 61. If rows ever do arrive after their sample was delivered, that run
of nettop falls back to waiting for headers.

`complete` is `false` if nettop ended in the middle, a line exceeded 1 KiB, there
were more than 16,384 sockets, or the list was empty, which a running Mac never
is.

### Time

`time` is read when the header arrives. Nettop has gathered the sockets slightly
before, so a connection can have closed up to 5 ms before a sample that still
lists it. The three clocks are:

| Field | Clock | While asleep |
| --- | --- | --- |
| `wall_ms` | system time | runs, can be adjusted |
| `continuous_ms` | `CLOCK_MONOTONIC_RAW`, equal to `mach_continuous_time` | runs |
| `awake_ms` | `CLOCK_UPTIME_RAW`, equal to `mach_absolute_time` | stands still |

Nettop accepts only whole seconds; with `-s 0.5` it printed nothing. Intervals are
rounded up. The first two samples are closer together than the rest, because
nettop counts from its launch and not from its first output. On a busy Mac they
were 24 to 275 ms apart.

### Reading the rows

Columns are found by their title. A missing title is `UnsupportedFormat`, and so
is a sample in which no socket can be read. A single unreadable row is skipped,
and the sockets after it have no owner until the next process row, because it may
have named a new process. Unspecified addresses become `None`, and IPv4-mapped
addresses become IPv4, so that one address is one endpoint.

### Reused PIDs

The start time of every PID is read again in every sample. The path is kept only
while the start time and name stay the same. A process that started after the
sample was read does not own its rows. If the owner has exited, what was known
about it stays.

### Stopping and failing

`stop` wakes the thread through a pipe. The thread kills nettop, closes the
terminal and then reaps it. The order matters: with the terminal still open,
reaping hung. If the channel is full, a sample is dropped and `seq` still counts.

If nettop ends, or delivers no sample for ten seconds awake (five intervals if
that is longer), it is restarted after 0.25, 0.5 and 1 s. Then
`Failed` is sent. Thirty good samples reset the count. An unknown format is not
retried.

## Blind spots

| What the user is told | Evidence |
| --- | --- |
| Connections between two samples can be missed | Seen of 6 each: 1 for 50 ms, 2 for 300 ms, 6 for 600 ms. None of 31 that were open for 100 ms right after a sample. |
| The exact closing moment is unknown | Follows from sampling. |
| Unconnected UDP has no remote address | A socket used with `sendto` was listed as `*:*`. |
| Name lookups appear under mDNSResponder | 240 lookups by one process: none of its own sockets appeared, mDNSResponder had them. |
| Work done by macOS services appears under the service | nsurlsessiond, which runs background downloads for apps, had sockets of its own. |
| A VPN, relay or proxy hides the destination | Follows from how they work: the socket ends there. |
| No website names or content | Nettop does not report them. |

No socket without an owner was seen, so none is claimed. `TIME_WAIT` connections
are mostly absent; those that appear are reported as closed. Paths are missing for a few processes; in that case
`executable` is `None`.

## Run it again

```sh
# Totals only. Prints no address, name or path.
cargo run --release -p radar-collector --example probe

# Also connect to a public host, sample for longer, or list every socket.
cargo run --release -p radar-collector --example probe -- --public --seconds 30
cargo run --release -p radar-collector --example probe -- --show-addresses

# Tests, then those that run the real nettop.
cargo test -p radar-collector
cargo test -p radar-collector -- --ignored
```

The output of `--show-addresses` is private. Do not paste it into an issue.
