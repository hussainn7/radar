use radar_protocol::{
    Observation, ObservationSource, ProcessIdentity, RawCounters, RawSnapshot, SampleTime,
    SocketEndpoint, SocketState, Transport,
};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

/// Fictional process: name, executable, PID.
struct Actor(&'static str, &'static str, u32);

const ACTORS: &[Actor] = &[
    Actor(
        "Harbor",
        "/Applications/Harbor.app/Contents/MacOS/Harbor",
        501,
    ),
    Actor(
        "Harbor Helper",
        "/Applications/Harbor.app/Contents/Frameworks/Harbor Helper.app/Contents/MacOS/Harbor Helper",
        507,
    ),
    Actor(
        "Tern Mail",
        "/Applications/Tern Mail.app/Contents/MacOS/Tern Mail",
        533,
    ),
    Actor(
        "Driftsync",
        "/Applications/Driftsync.app/Contents/MacOS/Driftsync",
        561,
    ),
    Actor(
        "Cadence",
        "/Applications/Cadence.app/Contents/MacOS/Cadence",
        588,
    ),
    Actor("Quill", "/Applications/Quill.app/Contents/MacOS/Quill", 612),
    Actor("almanacd", "/usr/libexec/almanacd", 214),
    Actor("fetchctl", "/usr/local/bin/fetchctl", 702),
];

#[derive(Clone, Copy)]
enum Remote {
    /// The same documentation address each time.
    Fixed(u16),
    /// Picks from a small pool, so addresses recur.
    Pool(u16, u16),
    /// A different IPv6 documentation address per event.
    Fresh,
    Private(u8),
    Loopback,
    /// The socket reported no remote address.
    Hidden,
}

/// A repeating connection: starts at `phase + k * period`, lasts `duration`.
struct Flow {
    actor: Option<usize>,
    period: u64,
    phase: u64,
    duration: u64,
    parallel: u64,
    remote: Remote,
    port: u16,
    transport: Transport,
    inbound: bool,
    counters: bool,
    rate: u64,
}

const ALWAYS: u64 = u64::MAX;

const fn flow(actor: usize, period: u64, phase: u64, duration: u64, remote: Remote) -> Flow {
    Flow {
        actor: Some(actor),
        period,
        phase,
        duration,
        parallel: 1,
        remote,
        port: 443,
        transport: Transport::Tcp,
        inbound: false,
        counters: true,
        rate: 900,
    }
}

const FLOWS: &[Flow] = &[
    // Long-lived connections that exist before the first sample.
    flow(0, ALWAYS, 0, ALWAYS, Remote::Fixed(3)),
    flow(2, ALWAYS, 0, ALWAYS, Remote::Fixed(17)),
    flow(2, ALWAYS, 0, ALWAYS, Remote::Fixed(0x8011)),
    Flow {
        rate: 22_000,
        ..flow(4, ALWAYS, 0, ALWAYS, Remote::Fixed(9))
    },
    flow(3, ALWAYS, 0, ALWAYS, Remote::Fixed(26)),
    flow(6, ALWAYS, 0, ALWAYS, Remote::Fixed(41)),
    flow(3, ALWAYS, 0, ALWAYS, Remote::Private(20)),
    Flow {
        port: 5000,
        ..flow(5, ALWAYS, 0, ALWAYS, Remote::Loopback)
    },
    // The browser opens bursts.
    Flow {
        parallel: 4,
        ..flow(1, 11, 2, 9, Remote::Pool(60, 40))
    },
    Flow {
        transport: Transport::Quic,
        parallel: 2,
        rate: 6_000,
        ..flow(1, 17, 5, 14, Remote::Fresh)
    },
    // Background work.
    Flow {
        parallel: 3,
        rate: 48_000,
        ..flow(3, 29, 8, 12, Remote::Fresh)
    },
    flow(2, 23, 4, 5, Remote::Pool(110, 6)),
    flow(4, 19, 7, 8, Remote::Pool(130, 14)),
    flow(5, 37, 12, 6, Remote::Fresh),
    Flow {
        transport: Transport::Udp,
        port: 123,
        counters: false,
        ..flow(6, 31, 3, 2, Remote::Pool(160, 5))
    },
    Flow {
        parallel: 6,
        rate: 90_000,
        ..flow(7, 53, 21, 15, Remote::Fresh)
    },
    // Incoming, because the local port is listening in the same process.
    Flow {
        inbound: true,
        port: 22000,
        ..flow(3, 27, 15, 10, Remote::Pool(190, 9))
    },
    Flow {
        inbound: true,
        port: 22000,
        ..flow(3, 41, 6, 13, Remote::Private(31))
    },
    // Awkward cases a real Mac produces.
    Flow {
        actor: None,
        ..flow(0, 43, 18, 7, Remote::Fixed(77))
    },
    Flow {
        transport: Transport::Udp,
        counters: false,
        ..flow(6, ALWAYS, 0, ALWAYS, Remote::Hidden)
    },
    // Listed by `DemoGeo` as unknown, so it stays unmapped.
    flow(5, 33, 9, 11, Remote::Fixed(250)),
];

/// The repeatable demo. One tick is one second.
#[derive(Debug, Clone, Copy)]
pub struct Scenario {
    seed: u64,
}

impl Default for Scenario {
    fn default() -> Self {
        Self { seed: 0x5241_4441 }
    }
}

impl Scenario {
    pub fn new(seed: u64) -> Self {
        Self { seed }
    }

    /// Sockets open at `tick`.
    pub fn observations(&self, tick: u64) -> Vec<Observation> {
        let mut out = vec![listener(3, 22000)];
        for (index, flow) in FLOWS.iter().enumerate() {
            let index = index as u64;
            if flow.period == ALWAYS {
                out.push(self.observe(flow, index, 0, 0, tick));
                continue;
            }
            if tick < flow.phase {
                continue;
            }
            let newest = (tick - flow.phase) / flow.period;
            let lookback = flow.duration / flow.period + 1;
            for event in newest.saturating_sub(lookback)..=newest {
                let start = flow.phase + event * flow.period;
                for lane in 0..flow.parallel {
                    // Lanes start and end a little apart so arcs do not blink
                    // in unison.
                    let hash = mix(self.seed ^ (index << 40) ^ (event << 8) ^ lane);
                    let begin = start + hash % 3;
                    let end = begin + flow.duration.saturating_sub(hash / 7 % 3).max(1);
                    if (begin..end).contains(&tick) {
                        out.push(self.observe(flow, index, event, lane, tick - begin));
                    }
                }
            }
        }
        out
    }

    /// Sample at `tick`, where tick 0 happened at `base`.
    pub fn snapshot(&self, tick: u64, base: SampleTime) -> RawSnapshot {
        let elapsed = tick * 1000;
        RawSnapshot {
            seq: tick,
            time: SampleTime {
                wall_ms: base.wall_ms + elapsed,
                continuous_ms: base.continuous_ms + elapsed,
                awake_ms: base.awake_ms + elapsed,
            },
            complete: true,
            observations: self.observations(tick),
        }
    }

    fn observe(&self, flow: &Flow, index: u64, event: u64, lane: u64, age: u64) -> Observation {
        let hash = mix(self.seed ^ (index << 32) ^ (event << 6) ^ lane);
        let remote = match flow.remote {
            Remote::Fixed(n) => Some(documentation_address(n)),
            Remote::Pool(base, size) => Some(documentation_address(
                base + (hash % u64::from(size)) as u16,
            )),
            Remote::Fresh => Some(fresh_address(index, event, lane)),
            Remote::Private(host) => Some(IpAddr::V4(Ipv4Addr::new(192, 168, 1, host))),
            Remote::Loopback => Some(IpAddr::V4(Ipv4Addr::LOCALHOST)),
            Remote::Hidden => None,
        };
        let ephemeral = 49_152 + (hash % 16_000) as u16;
        let (local_port, remote_port) = if flow.inbound {
            (flow.port, ephemeral)
        } else {
            (ephemeral, flow.port)
        };
        let local_ip = match remote {
            Some(IpAddr::V6(_)) => IpAddr::V6(Ipv6Addr::new(0x2001, 0xdb8, 0xffff, 0, 0, 0, 0, 7)),
            Some(ip) if ip.is_loopback() => ip,
            _ => IpAddr::V4(Ipv4Addr::new(192, 168, 1, 7)),
        };
        Observation {
            process: flow.actor.map(process),
            transport: flow.transport,
            local: SocketEndpoint {
                ip: Some(local_ip),
                port: Some(local_port),
                zone: None,
            },
            remote: SocketEndpoint {
                ip: remote,
                port: remote.map(|_| remote_port),
                zone: None,
            },
            state: (flow.transport == Transport::Tcp).then_some(if age == 0 && event > 0 {
                SocketState::Connecting
            } else {
                SocketState::Established
            }),
            interface: Some(if remote.is_some_and(|ip| ip.is_loopback()) {
                "lo0".into()
            } else {
                "en0".into()
            }),
            counters: flow.counters.then_some(RawCounters {
                bytes_in: 1_200 + flow.rate * age,
                bytes_out: 700 + flow.rate / 6 * age,
            }),
            source: ObservationSource::Synthetic,
        }
    }
}

fn process(actor: usize) -> ProcessIdentity {
    let Actor(name, executable, pid) = ACTORS[actor];
    ProcessIdentity {
        pid,
        start_time_ms: Some(1_760_000_000_000 + u64::from(pid) * 1_000),
        name: name.into(),
        executable: Some(executable.into()),
    }
}

fn listener(actor: usize, port: u16) -> Observation {
    Observation {
        process: Some(process(actor)),
        transport: Transport::Tcp,
        local: SocketEndpoint {
            ip: None,
            port: Some(port),
            zone: None,
        },
        remote: SocketEndpoint {
            ip: None,
            port: None,
            zone: None,
        },
        state: Some(SocketState::Listen),
        interface: None,
        counters: None,
        source: ObservationSource::Synthetic,
    }
}

/// Below 0x8000: one of the three IPv4 documentation blocks. Above: IPv6.
fn documentation_address(n: u16) -> IpAddr {
    if n >= 0x8000 {
        return IpAddr::V6(Ipv6Addr::new(0x2001, 0xdb8, 1, 0, 0, 0, 0, n & 0x7fff));
    }
    let host = (n % 254 + 1) as u8;
    IpAddr::V4(match n % 3 {
        0 => Ipv4Addr::new(192, 0, 2, host),
        1 => Ipv4Addr::new(198, 51, 100, host),
        _ => Ipv4Addr::new(203, 0, 113, host),
    })
}

fn fresh_address(index: u64, event: u64, lane: u64) -> IpAddr {
    IpAddr::V6(Ipv6Addr::new(
        0x2001,
        0xdb8,
        2,
        index as u16,
        (event >> 16) as u16,
        event as u16,
        0,
        lane as u16 + 1,
    ))
}

/// SplitMix64 finaliser.
pub(crate) fn mix(value: u64) -> u64 {
    let mut z = value.wrapping_add(0x9e37_79b9_7f4a_7c15);
    z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
    z ^ (z >> 31)
}

/// `count` distinct open connections in one sample, for load tests.
pub fn bulk_snapshot(count: usize, seq: u64, time: SampleTime) -> RawSnapshot {
    let observations = (0..count as u64)
        .map(|i| {
            let hash = mix(i);
            Observation {
                process: Some(process((hash % ACTORS.len() as u64) as usize)),
                transport: Transport::Tcp,
                local: SocketEndpoint {
                    ip: Some(IpAddr::V6(Ipv6Addr::new(
                        0x2001, 0xdb8, 0xffff, 0, 0, 0, 0, 7,
                    ))),
                    port: Some(1024 + (i % 60_000) as u16),
                    zone: None,
                },
                remote: SocketEndpoint {
                    ip: Some(IpAddr::V6(Ipv6Addr::new(
                        0x2001,
                        0xdb8,
                        3,
                        0,
                        0,
                        0,
                        (i >> 16) as u16,
                        i as u16,
                    ))),
                    port: Some(443),
                    zone: None,
                },
                state: Some(SocketState::Established),
                interface: Some("en0".into()),
                counters: Some(RawCounters {
                    bytes_in: hash % 1_000_000 + seq * 100,
                    bytes_out: hash % 90_000 + seq * 10,
                }),
                source: ObservationSource::Synthetic,
            }
        })
        .collect();
    RawSnapshot {
        seq,
        time,
        complete: true,
        observations,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn same_tick_gives_same_sample() {
        let scenario = Scenario::default();
        for tick in [0, 1, 59, 600, 86_400] {
            assert_eq!(scenario.observations(tick), scenario.observations(tick));
        }
    }

    #[test]
    fn only_reserved_addresses_are_used() {
        let scenario = Scenario::default();
        for tick in 0..600 {
            for ip in scenario
                .observations(tick)
                .iter()
                .filter_map(|o| o.remote.ip)
            {
                let ok = match ip {
                    IpAddr::V4(v4) => v4.is_documentation() || v4.is_private() || v4.is_loopback(),
                    IpAddr::V6(v6) => v6.segments()[..2] == [0x2001, 0xdb8],
                };
                assert!(ok, "{ip} is not reserved for documentation");
            }
        }
    }
}
