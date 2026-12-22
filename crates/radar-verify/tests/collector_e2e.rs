//! The real collector on this Mac. Needs no privileges and no network, but
//! real time and a real process table, so it is ignored by default:
//! `cargo test -p radar-verify --test collector_e2e -- --ignored --test-threads=1`
#![cfg(target_os = "macos")]

use radar_protocol::{
    AddressScope, Attribution, Collector, ConnectionRecord, Direction, ObservationSource,
};
use radar_verify::processes::{descendants, wait_gone};
use radar_verify::session::Session;
use std::io::{BufRead, BufReader, Lines, Write};
use std::process::{Child, ChildStdout, Command, Stdio};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const SECOND: Duration = Duration::from_secs(1);

/// Nettop lists the sockets a few milliseconds before it writes the line that
/// dates the sample. So a bound can be wrong by that much: 5 ms were measured
/// at a load average of 37 on 14 cores. Radar shows whole seconds.
const RESOLUTION_MS: i64 = 50;

fn wall_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .expect("after 1970")
        .as_millis() as u64
}

struct Helper {
    child: Child,
    lines: Lines<BufReader<ChildStdout>>,
}

impl Helper {
    fn run(args: &[&str]) -> Self {
        let mut child = Command::new(env!("CARGO_BIN_EXE_radar-verify-helper"))
            .args(args)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .expect("the helper starts");
        let out = child.stdout.take().expect("piped");
        Self {
            child,
            lines: BufReader::new(out).lines(),
        }
    }

    fn line(&mut self) -> String {
        self.lines.next().expect("a line").expect("readable")
    }

    /// Returns the wall clock just before and just after the connection closed.
    fn close(&mut self) -> (u64, u64) {
        let before = wall_ms();
        writeln!(self.child.stdin.as_mut().expect("piped"), "close").expect("writable");
        assert_eq!(self.line(), "closed");
        (before, wall_ms())
    }

    fn pid(&self) -> u32 {
        self.child.id()
    }
}

impl Drop for Helper {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn of(records: &[ConnectionRecord], pid: u32) -> Vec<ConnectionRecord> {
    records
        .iter()
        .filter(|r| r.pid == Some(pid))
        .cloned()
        .collect()
}

fn pair_is_attributed_and_bounded(address: &str) {
    let mut session = Session::start(SECOND).expect("the collector starts");
    session.next_sample();
    let opened_after = wall_ms();
    let mut helper = Helper::run(&["pair", address]);
    let ports: Vec<u16> = helper
        .line()
        .split(' ')
        .map(|p| p.parse().expect("a port"))
        .collect();
    let (server, client) = (ports[0], ports[1]);
    let pid = helper.pid();

    assert!(
        session.until(10 * SECOND, |r| of(r, pid).len() == 2),
        "both sockets of the pair are listed: {:?}",
        of(&session.engine.snapshot().connections, pid)
    );
    let records = of(&session.engine.snapshot().connections, pid);
    for record in &records {
        assert_eq!(record.scope, AddressScope::Loopback);
        assert_eq!(record.remote_ip.as_deref(), Some(address));
        assert_eq!(record.attribution, Attribution::Verified);
        assert_ne!(record.source, ObservationSource::Synthetic);
        assert!(!record.preexisting);
        assert!(record.first_seen >= opened_after);
        assert_eq!(record.ended, None);
        let name = record.process_name.as_deref().expect("a name");
        assert!(
            "radar-verify-helper".starts_with(name) && name.len() >= 12,
            "{name}"
        );
    }
    let side = |port| {
        records
            .iter()
            .find(|r| r.local_port == Some(port))
            .expect("a record for each side")
    };
    assert_eq!(side(server).remote_port, Some(client));
    assert_eq!(side(client).remote_port, Some(server));
    assert_eq!(side(server).direction, Direction::Incoming);
    assert_ne!(side(client).direction, Direction::Incoming);

    let (before, after) = helper.close();
    assert!(
        session.until(10 * SECOND, |r| of(r, pid)
            .iter()
            .all(|r| r.ended.is_some())),
        "the closed pair disappears"
    );
    for record in of(&session.engine.snapshot().connections, pid) {
        let ended = record.ended.expect("checked above");
        println!(
            "closed {} ms after last_seen, {} ms before missing_at",
            after as i64 - ended.last_seen as i64,
            ended.missing_at as i64 - before as i64
        );
        assert!(ended.last_seen as i64 <= after as i64 + RESOLUTION_MS);
        assert!(ended.missing_at as i64 >= before as i64 - RESOLUTION_MS);
    }
}

#[test]
#[ignore = "observes this Mac"]
fn an_ipv4_connection_is_attributed_and_its_end_is_bounded() {
    pair_is_attributed_and_bounded("127.0.0.1");
}

#[test]
#[ignore = "observes this Mac"]
fn an_ipv6_connection_is_attributed_and_its_end_is_bounded() {
    pair_is_attributed_and_bounded("::1");
}

/// A sample describes a moment just before it was read. If it is stamped late,
/// a connection that closed in between looks open after its end. Closing at
/// many moments around the next sample shows how late.
#[test]
#[ignore = "observes this Mac for about 90 seconds"]
fn the_bounds_hold_at_every_phase_of_the_interval() {
    let mut session = Session::start(SECOND).expect("the collector starts");
    let mut worst = i64::MIN;
    // A sample is known some 50 ms after its time, the next is due after 950.
    let phases = [0, 300, 600].into_iter().chain((880..1_040).step_by(8));
    for phase in phases {
        let mut helper = Helper::run(&["pair", "127.0.0.1"]);
        helper.line();
        let pid = helper.pid();
        assert!(session.until(10 * SECOND, |r| of(r, pid).len() == 2));
        std::thread::sleep(Duration::from_millis(phase));
        let (before, after) = helper.close();
        assert!(session.until(10 * SECOND, |r| {
            of(r, pid).iter().all(|r| r.ended.is_some())
        }));
        for record in of(&session.engine.snapshot().connections, pid) {
            let ended = record.ended.expect("checked above");
            let early = before as i64 - ended.missing_at as i64;
            let late = ended.last_seen as i64 - after as i64;
            println!(
                "phase {phase}: last_seen {late:+} ms, missing_at {:+} ms",
                -early
            );
            worst = worst.max(late).max(early);
        }
    }
    println!("largest violation of a bound: {worst} ms (negative: none)");
    assert!(worst <= RESOLUTION_MS, "a bound is wrong by {worst} ms");
}

#[test]
#[ignore = "observes this Mac"]
fn a_killed_process_loses_its_connections() {
    let mut session = Session::start(SECOND).expect("the collector starts");
    let mut helpers: Vec<Helper> = (0..5)
        .map(|_| Helper::run(&["pair", "127.0.0.1"]))
        .collect();
    let pids: Vec<u32> = helpers.iter_mut().map(|h| (h.line(), h.pid()).1).collect();
    let open = |records: &[ConnectionRecord]| {
        records
            .iter()
            .filter(|r| r.ended.is_none() && r.pid.is_some_and(|p| pids.contains(&p)))
            .count()
    };
    assert!(session.until(10 * SECOND, |r| open(r) == 10));
    drop(helpers);
    assert!(session.until(10 * SECOND, |r| open(r) == 0));
}

#[test]
#[ignore = "observes this Mac"]
fn the_probe_leaves_nothing_behind() {
    let report = radar_collector::SystemCollector::new()
        .probe()
        .expect("this Mac is supported");
    assert_ne!(report.source, ObservationSource::Synthetic);
    let left = descendants(std::process::id()).expect("ps");
    assert_eq!(left, []);
}

#[test]
#[ignore = "observes this Mac"]
fn nothing_runs_after_stop() {
    let mut session = Session::start(SECOND).expect("the collector starts");
    session.next_sample();
    let children = descendants(std::process::id()).expect("ps");
    session.handle.stop();
    let left = wait_gone(&children, Duration::ZERO).expect("ps");
    assert_eq!(left, [], "stop returned too early");
    // Safe to call twice.
    session.handle.stop();
}

#[test]
#[ignore = "observes this Mac"]
fn nothing_runs_after_drop() {
    let mut session = Session::start(SECOND).expect("the collector starts");
    session.next_sample();
    let children = descendants(std::process::id()).expect("ps");
    drop(session);
    let left = wait_gone(&children, Duration::ZERO).expect("ps");
    assert_eq!(left, [], "drop returned too early");
}

/// Nothing in the killed process can clean up, so its children must notice.
#[test]
#[ignore = "observes this Mac"]
fn nothing_runs_after_the_parent_was_killed() {
    let mut helper = Helper::run(&["collect"]);
    assert_eq!(helper.line(), "sampling");
    let children = descendants(helper.pid()).expect("ps");
    println!("children: {children:?}");
    helper.child.kill().expect("SIGKILL");
    helper.child.wait().expect("reaped");
    let left = wait_gone(&children, 5 * SECOND).expect("ps");
    assert_eq!(left, []);
}
