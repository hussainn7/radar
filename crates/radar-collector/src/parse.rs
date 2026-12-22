//! Turns the CSV byte stream of `nettop -L` into samples.
//!
//! A sample is a header line, then for each process one row (`name.pid`)
//! followed by a row per socket (`tcp4 local<->remote`). Nothing marks its
//! end, so the reader decides that and calls [`Decoder::finish`].

use radar_protocol::{
    CollectorError, Observation, ObservationSource, ProcessIdentity, RawCounters, SampleTime,
    SocketEndpoint, SocketState, Transport,
};
use std::net::IpAddr;

/// Real lines stay below 200 bytes.
const MAX_LINE: usize = 1024;
/// Far above any real Mac; keeps a runaway sample from exhausting memory.
pub const MAX_SOCKETS: usize = 16_384;

/// One sample, with processes known only by PID and name.
#[derive(Debug, Clone, PartialEq)]
pub struct Sample {
    pub time: SampleTime,
    pub complete: bool,
    pub observations: Vec<Observation>,
}

/// Where the needed columns are, found by name in the header.
#[derive(Debug, Clone, Copy, PartialEq)]
struct Columns {
    count: usize,
    name: usize,
    interface: usize,
    state: usize,
    bytes_in: usize,
    bytes_out: usize,
}

impl Columns {
    fn from_header(fields: &[&str]) -> Option<Self> {
        let find = |name: &str| fields.iter().position(|f| f.trim() == name);
        Some(Self {
            count: fields.len(),
            // The process or socket column has no title.
            name: find("")?,
            interface: find("interface")?,
            state: find("state")?,
            bytes_in: find("bytes_in")?,
            bytes_out: find("bytes_out")?,
        })
    }
}

#[derive(Default)]
pub struct Decoder {
    line: Vec<u8>,
    overlong: bool,
    columns: Option<Columns>,
    current: Option<Current>,
    late_rows: bool,
}

struct Current {
    sample: Sample,
    owner: Option<ProcessIdentity>,
    unreadable: usize,
}

impl Decoder {
    /// Consumes bytes read at `now` and appends the samples they complete.
    pub fn push(
        &mut self,
        bytes: &[u8],
        now: SampleTime,
        done: &mut Vec<Sample>,
    ) -> Result<(), CollectorError> {
        for chunk in bytes.split_inclusive(|&b| b == b'\n') {
            let (text, ends) = match chunk.strip_suffix(b"\n") {
                Some(text) => (text, true),
                None => (chunk, false),
            };
            if self.line.len() + text.len() > MAX_LINE {
                self.overlong = true;
                self.line.clear();
            }
            if !self.overlong {
                self.line.extend_from_slice(text);
            }
            if !ends {
                continue;
            }
            let line = std::mem::take(&mut self.line);
            if std::mem::take(&mut self.overlong) {
                self.skip_overlong_line();
            } else {
                self.read_line(&String::from_utf8_lossy(&line), now, done)?;
            }
            // Keep the allocation for the next line.
            self.line = line;
            self.line.clear();
        }
        Ok(())
    }

    /// Ends the current sample. `None` if there is none or a line is unfinished.
    pub fn finish(&mut self) -> Result<Option<Sample>, CollectorError> {
        if self.overlong || !self.line.is_empty() {
            return Ok(None);
        }
        self.close()
    }

    /// Ends the current sample although its end was not seen.
    pub fn cut_short(&mut self) -> Option<Sample> {
        let mut sample = self.close().ok()??;
        sample.complete = false;
        Some(sample)
    }

    pub fn has_open_sample(&self) -> bool {
        self.current.is_some()
    }

    /// Whether rows arrived after their sample had been finished. The reader
    /// was too eager and should wait for the next header from now on.
    pub fn saw_late_rows(&self) -> bool {
        self.late_rows
    }

    fn close(&mut self) -> Result<Option<Sample>, CollectorError> {
        let Some(Current {
            mut sample,
            unreadable,
            ..
        }) = self.current.take()
        else {
            return Ok(None);
        };
        if sample.observations.is_empty() {
            if unreadable > 0 {
                return Err(CollectorError::UnsupportedFormat(
                    "nettop listed sockets in an unknown form".into(),
                ));
            }
            // A running Mac always has sockets, so this is not proof that all
            // connections ended.
            sample.complete = false;
        }
        Ok(Some(sample))
    }

    fn skip_overlong_line(&mut self) {
        if let Some(current) = &mut self.current {
            current.owner = None;
            current.unreadable += 1;
            current.sample.complete = false;
        }
    }

    fn read_line(
        &mut self,
        line: &str,
        now: SampleTime,
        done: &mut Vec<Sample>,
    ) -> Result<(), CollectorError> {
        let line = line.trim_end_matches('\r');
        if line.is_empty() {
            return Ok(());
        }
        let fields: Vec<&str> = line.split(',').collect();
        if let Some(columns) = Columns::from_header(&fields) {
            done.extend(self.close()?);
            self.columns = Some(columns);
            self.current = Some(Current {
                sample: Sample {
                    time: now,
                    complete: true,
                    observations: Vec::new(),
                },
                owner: None,
                unreadable: 0,
            });
            return Ok(());
        }
        let Some(columns) = self.columns else {
            return Err(CollectorError::UnsupportedFormat(
                "nettop did not start with the expected column titles".into(),
            ));
        };
        match &mut self.current {
            Some(current) => current.read_row(&fields, columns),
            None => self.late_rows = true,
        }
        Ok(())
    }
}

impl Current {
    fn read_row(&mut self, fields: &[&str], columns: Columns) {
        let Some(row) = Row::new(fields, columns) else {
            return self.unreadable_row();
        };
        // A process whose own name contains the arrow ends up unreadable and
        // its sockets unattributed, which is better than misattributed.
        if !row.name.contains("<->") {
            self.owner = parse_process(&row.name);
            if self.owner.is_none() {
                self.unreadable_row();
            }
            return;
        }
        let Some((transport, local, remote)) = parse_socket(&row.name) else {
            return self.unreadable_row();
        };
        if self.sample.observations.len() == MAX_SOCKETS {
            self.sample.complete = false;
            return;
        }
        self.sample.observations.push(Observation {
            process: self.owner.clone(),
            transport,
            local,
            remote,
            state: parse_state(row.state),
            interface: (!row.interface.is_empty()).then(|| row.interface.into()),
            counters: row
                .bytes_in
                .parse()
                .ok()
                .zip(row.bytes_out.parse().ok())
                .map(|(bytes_in, bytes_out)| RawCounters {
                    bytes_in,
                    bytes_out,
                }),
            source: ObservationSource::Nettop,
        });
    }

    /// The row may have named a new process, so what follows has no known
    /// owner until the next process row.
    fn unreadable_row(&mut self) {
        self.owner = None;
        self.unreadable += 1;
    }
}

struct Row<'a> {
    name: String,
    interface: &'a str,
    state: &'a str,
    bytes_in: &'a str,
    bytes_out: &'a str,
}

impl<'a> Row<'a> {
    fn new(fields: &[&'a str], columns: Columns) -> Option<Self> {
        // Nettop does not quote, but only a process name can contain commas.
        let extra = fields.len().checked_sub(columns.count)?;
        let field = |column: usize| {
            let shift = if column > columns.name { extra } else { 0 };
            fields[column + shift].trim()
        };
        Some(Self {
            name: fields[columns.name..=columns.name + extra].join(","),
            interface: field(columns.interface),
            state: field(columns.state),
            bytes_in: field(columns.bytes_in),
            bytes_out: field(columns.bytes_out),
        })
    }
}

/// `name.pid`, where the name may itself contain dots, spaces or commas.
fn parse_process(text: &str) -> Option<ProcessIdentity> {
    let (name, pid) = text.rsplit_once('.')?;
    if !pid.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    Some(ProcessIdentity {
        pid: pid.parse().ok()?,
        start_time_ms: None,
        // Cutting a name at 15 characters can leave a space at its end.
        name: name.trim_end().into(),
        executable: None,
    })
}

fn parse_socket(text: &str) -> Option<(Transport, SocketEndpoint, SocketEndpoint)> {
    let (kind, addresses) = text.split_once(' ')?;
    let (local, remote) = addresses.split_once("<->")?;
    let transport = match kind.trim_end_matches(|c: char| c.is_ascii_digit()) {
        "tcp" => Transport::Tcp,
        "udp" => Transport::Udp,
        "quic" => Transport::Quic,
        _ => Transport::Other,
    };
    Some((transport, parse_endpoint(local)?, parse_endpoint(remote)?))
}

/// `192.0.2.1:443`, `2001:db8::1.443`, `fe80::1%en0.443`, `*:443`, `*.*`.
fn parse_endpoint(text: &str) -> Option<SocketEndpoint> {
    let text = text.trim();
    [':', '.'].into_iter().find_map(|separator| {
        let (host, port) = text.rsplit_once(separator)?;
        let port = match port {
            "*" => None,
            port => Some(port.parse().ok()?),
        };
        let (host, zone) = match host.split_once('%') {
            Some((host, zone)) => (host, Some(zone.into())),
            None => (host, None),
        };
        let ip = match host {
            "*" => None,
            // An IPv4-mapped address is the same endpoint as the IPv4 one.
            host => Some(host.parse::<IpAddr>().ok()?.to_canonical()),
        };
        Some(SocketEndpoint {
            ip: ip.filter(|ip| !ip.is_unspecified()),
            port,
            zone,
        })
    })
}

fn parse_state(text: &str) -> Option<SocketState> {
    Some(match text {
        "" => return None,
        "Listen" => SocketState::Listen,
        "SynSent" | "SynReceived" => SocketState::Connecting,
        "Established" => SocketState::Established,
        "FinWait1" | "FinWait2" | "CloseWait" | "Closing" | "LastAck" => SocketState::Closing,
        // Both sides are done. The system only keeps the address pair reserved.
        "TimeWait" | "Closed" => SocketState::Closed,
        _ => SocketState::Other,
    })
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use proptest::prelude::*;

    const HEADER: &str = ",interface,state,bytes_in,bytes_out,\n";
    const NOW: SampleTime = SampleTime {
        wall_ms: 1_800_000_000_000,
        continuous_ms: 5000,
        awake_ms: 4000,
    };

    /// An established connection owned by `pid`, for tests of other modules.
    pub fn observation(pid: u32, name: &str) -> Observation {
        let text = format!(
            "{HEADER}{name}.{pid},,,1,2,\n\
             tcp4 192.0.2.10:50000<->192.0.2.20:443,en0,Established,1,2,\n"
        );
        decode(&text).remove(0).observations.remove(0)
    }

    fn decode(text: &str) -> Vec<Sample> {
        let mut decoder = Decoder::default();
        let mut done = Vec::new();
        decoder
            .push(text.as_bytes(), NOW, &mut done)
            .expect("the format is known");
        done.extend(decoder.finish().expect("the format is known"));
        done
    }

    fn only(rows: &str) -> Observation {
        let mut samples = decode(&format!("{HEADER}{rows}"));
        assert_eq!(samples.len(), 1);
        assert_eq!(samples[0].observations.len(), 1, "{samples:?}");
        samples[0].observations.remove(0)
    }

    fn endpoint(ip: &str, port: Option<u16>, zone: Option<&str>) -> SocketEndpoint {
        SocketEndpoint {
            ip: (!ip.is_empty()).then(|| ip.parse().expect("a test address")),
            port,
            zone: zone.map(Into::into),
        }
    }

    fn owner(observation: &Observation) -> Option<(&str, u32)> {
        let process = observation.process.as_ref()?;
        Some((&process.name, process.pid))
    }

    #[test]
    fn reads_two_samples_from_a_recording() {
        let samples = decode(include_str!("../tests/data/two-samples.csv"));
        assert_eq!(samples.len(), 2);
        assert!(samples.iter().all(|s| s.complete && s.time == NOW));
        assert_eq!(samples[0].observations.len(), 14);
        assert_eq!(samples[1].observations.len(), 2);

        let first = &samples[0].observations[0];
        assert_eq!(owner(first), Some(("exampled", 101)));
        assert_eq!(first.transport, Transport::Tcp);
        assert_eq!(first.local, endpoint("192.0.2.10", Some(50001), None));
        assert_eq!(first.remote, endpoint("198.51.100.7", Some(443), None));
        assert_eq!(first.state, Some(SocketState::Established));
        assert_eq!(first.interface.as_deref(), Some("en0"));
        assert_eq!(
            first.counters,
            Some(RawCounters {
                bytes_in: 1200,
                bytes_out: 340
            })
        );
        assert_eq!(first.source, ObservationSource::Nettop);
    }

    #[test]
    fn finds_columns_by_name() {
        let samples = decode(include_str!("../tests/data/all-columns.csv"));
        let row = &samples[0].observations[0];
        assert_eq!(owner(row), Some(("Example, Inc. 2.0", 102)));
        assert_eq!(row.state, Some(SocketState::Established));
        assert_eq!(row.interface.as_deref(), Some("en0"));
        assert_eq!(
            row.counters.map(|c| (c.bytes_in, c.bytes_out)),
            Some((7, 8))
        );

        let shuffled = "bytes_out,state,,bytes_in,interface,\n\
                        2,,app.9,1,,\n\
                        2,Listen,tcp4 *:80<->*:*,1,lo0,\n";
        let row = &decode(shuffled)[0].observations[0];
        assert_eq!(owner(row), Some(("app", 9)));
        assert_eq!(row.state, Some(SocketState::Listen));
        assert_eq!(row.interface.as_deref(), Some("lo0"));
        assert_eq!(
            row.counters.map(|c| (c.bytes_in, c.bytes_out)),
            Some((1, 2))
        );
    }

    #[test]
    fn reads_unusual_process_names() {
        for (text, name, pid) in [
            ("com.example.very", "com.example.very", 5),
            ("Example App (Be ", "Example App (Be", 5),
            ("a,b,,c", "a,b,,c", 5),
            ("1.2.3", "1.2.3", 5),
            ("", "", 5),
            ("caf\u{e9}", "caf\u{e9}", 5),
        ] {
            let row = only(&format!("{text}.{pid},,,0,0,\nudp4 *:1<->*:*,,,0,0,\n"));
            assert_eq!(owner(&row), Some((name, pid)));
        }
    }

    #[test]
    fn a_row_after_an_unreadable_one_has_no_owner() {
        let socket = "tcp4 192.0.2.1:1<->192.0.2.2:2,en0,Established,0,0,\n";
        for broken in [
            "no-pid,,,0,0,\n",
            "name.12x,,,0,0,\n",
            "name.99999999999,,,0,0,\n",
            "too,few\n",
            "odd<->name.12,,,0,0,\n",
            "tcp6 nonsense<->more.443,,,0,0,\n",
        ] {
            let text = format!("{HEADER}good.1,,,0,0,\n{broken}{socket}next.2,,,0,0,\n{socket}");
            let samples = decode(&text);
            let owners: Vec<_> = samples[0].observations.iter().map(owner).collect();
            assert_eq!(owners, [None, Some(("next", 2))], "after {broken:?}");
            assert!(samples[0].complete);
        }
    }

    #[test]
    fn reads_every_address_form() {
        for (text, expected) in [
            ("192.0.2.1:443", endpoint("192.0.2.1", Some(443), None)),
            ("*:443", endpoint("", Some(443), None)),
            ("*:*", endpoint("", None, None)),
            ("*.*", endpoint("", None, None)),
            ("*.443", endpoint("", Some(443), None)),
            ("192.0.2.1:*", endpoint("192.0.2.1", None, None)),
            ("0.0.0.0:80", endpoint("", Some(80), None)),
            ("::.80", endpoint("", Some(80), None)),
            ("::1.80", endpoint("::1", Some(80), None)),
            ("2001:db8::5.443", endpoint("2001:db8::5", Some(443), None)),
            ("2001:db8::5.*", endpoint("2001:db8::5", None, None)),
            (
                "fe80::1%en0.1025",
                endpoint("fe80::1", Some(1025), Some("en0")),
            ),
            (
                "fe80::1%en0.7.53",
                endpoint("fe80::1", Some(53), Some("en0.7")),
            ),
            ("::ffff:192.0.2.1.80", endpoint("192.0.2.1", Some(80), None)),
        ] {
            assert_eq!(parse_endpoint(text), Some(expected), "{text}");
        }
        for text in [
            "",
            ":",
            ".",
            "*",
            "192.0.2.1",
            "192.0.2.1:65536",
            "192.0.2.1:-1",
            "example.com:443",
            "192.0.2.256:1",
            "2001:db8::zz.1",
        ] {
            assert_eq!(parse_endpoint(text), None, "{text}");
        }
    }

    #[test]
    fn maps_transports_and_states() {
        let kind = |k: &str| only(&format!("{k} *:1<->*:*,,,,,\n")).transport;
        assert_eq!(kind("tcp46"), Transport::Tcp);
        assert_eq!(kind("udp6"), Transport::Udp);
        assert_eq!(kind("quic4"), Transport::Quic);
        assert_eq!(kind("sctp4"), Transport::Other);

        assert_eq!(parse_state(""), None);
        assert_eq!(parse_state("SynSent"), Some(SocketState::Connecting));
        assert_eq!(parse_state("TimeWait"), Some(SocketState::Closed));
        assert_eq!(parse_state("Closed"), Some(SocketState::Closed));
        assert_eq!(parse_state("Unknown"), Some(SocketState::Other));
        assert_eq!(parse_state("listen"), Some(SocketState::Other));
    }

    #[test]
    fn counters_need_both_numbers() {
        for text in [
            ",",
            "1,",
            ",1",
            "-1,2",
            "1,99999999999999999999",
            "1.5 MiB,2",
        ] {
            let row = only(&format!("udp4 *:1<->*:*,,,{text},\n"));
            assert_eq!(row.counters, None, "{text}");
        }
    }

    #[test]
    fn repeated_rows_are_kept() {
        let row = "udp4 *:*<->*:*,,,,,\n";
        let samples = decode(&format!("{HEADER}app.1,,,,,\n{row}{row}"));
        assert_eq!(samples[0].observations.len(), 2);
    }

    #[test]
    fn unknown_formats_are_errors() {
        for text in [
            "usage: nettop\n",
            "time,name,state\n",
            ",interface,state,bytes_in,\n",
        ] {
            let pushed = Decoder::default().push(text.as_bytes(), NOW, &mut Vec::new());
            assert!(matches!(pushed, Err(CollectorError::UnsupportedFormat(_))));
        }
        let mut decoder = Decoder::default();
        let text = format!("{HEADER}app.1,,,0,0,\ntcp4 a -> b<->,,,0,0,\n");
        decoder
            .push(text.as_bytes(), NOW, &mut Vec::new())
            .expect("the header is fine");
        assert!(matches!(
            decoder.finish(),
            Err(CollectorError::UnsupportedFormat(_))
        ));
    }

    #[test]
    fn an_empty_or_interrupted_sample_proves_nothing() {
        assert!(!decode(HEADER)[0].complete);

        let mut decoder = Decoder::default();
        let text = format!("{HEADER}app.1,,,0,0,\nudp4 *:1<->*:*,,,0,0,\nudp4 *:2<");
        decoder
            .push(text.as_bytes(), NOW, &mut Vec::new())
            .expect("the format is known");
        assert_eq!(decoder.finish(), Ok(None));
        let sample = decoder.cut_short().expect("one sample was open");
        assert!(!sample.complete);
        assert_eq!(sample.observations.len(), 1);
        assert_eq!(decoder.cut_short(), None);
    }

    #[test]
    fn rows_after_the_end_of_a_sample_are_noticed() {
        let mut decoder = Decoder::default();
        let mut done = Vec::new();
        let row = b"udp4 *:1<->*:*,,,0,0,\n";
        decoder
            .push(HEADER.as_bytes(), NOW, &mut done)
            .and_then(|()| decoder.push(row, NOW, &mut done))
            .expect("the format is known");
        assert!(decoder.finish().is_ok_and(|s| s.is_some()));
        assert!(!decoder.saw_late_rows());
        assert_eq!(decoder.push(row, NOW, &mut done), Ok(()));
        assert!(decoder.saw_late_rows());
        assert!(done.is_empty());
    }

    #[test]
    fn lines_and_samples_are_bounded() {
        let row = "udp4 *:1<->*:*,,,0,0,\n";
        let long = "x".repeat(MAX_LINE * 3);
        let samples = decode(&format!("{HEADER}app.1,,,0,0,\n{long}\n{row}"));
        assert_eq!(owner(&samples[0].observations[0]), None);
        assert!(!samples[0].complete);

        let samples = decode(&format!("{HEADER}{}", row.repeat(MAX_SOCKETS + 5)));
        assert_eq!(samples[0].observations.len(), MAX_SOCKETS);
        assert!(!samples[0].complete);

        let mut decoder = Decoder::default();
        for _ in 0..100 {
            let _ = decoder.push(&[b'x'; 500], NOW, &mut Vec::new());
            assert!(decoder.line.capacity() <= 4 * MAX_LINE);
        }
    }

    proptest! {
        #[test]
        fn arbitrary_bytes_never_panic(
            chunks in prop::collection::vec(prop::collection::vec(any::<u8>(), 0..200), 0..20),
            header in any::<bool>(),
        ) {
            let mut decoder = Decoder::default();
            let mut done = Vec::new();
            if header {
                decoder.push(HEADER.as_bytes(), NOW, &mut done).expect("a valid header");
            }
            for chunk in chunks {
                let _ = decoder.push(&chunk, NOW, &mut done);
            }
            let _ = decoder.finish();
            let _ = decoder.cut_short();
        }

        /// Text made of the pieces the parser looks for reaches deeper than
        /// random bytes do.
        #[test]
        fn plausible_text_never_panics(
            text in r"(,|\.|:|\*|%|<->|\n|\r| |tcp4 |udp6 |quic|1|443|::|192\.0\.2\.1|en0|bytes_in|state|interface|bytes_out|é){0,80}"
        ) {
            let mut decoder = Decoder::default();
            let mut done = Vec::new();
            decoder.push(HEADER.as_bytes(), NOW, &mut done).expect("a valid header");
            let _ = decoder.push(text.as_bytes(), NOW, &mut done);
            let _ = decoder.finish();
        }

        #[test]
        fn chunk_boundaries_do_not_matter(cuts in prop::collection::vec(1usize..60, 1..60)) {
            let text = include_bytes!("../tests/data/two-samples.csv");
            let mut decoder = Decoder::default();
            let mut done = Vec::new();
            let mut rest = &text[..];
            for cut in cuts.iter().cycle() {
                if rest.is_empty() {
                    break;
                }
                let (chunk, tail) = rest.split_at((*cut).min(rest.len()));
                decoder.push(chunk, NOW, &mut done).expect("the format is known");
                rest = tail;
            }
            done.extend(decoder.finish().expect("the format is known"));
            prop_assert_eq!(done, decode(std::str::from_utf8(text).expect("UTF-8")));
        }
    }
}
