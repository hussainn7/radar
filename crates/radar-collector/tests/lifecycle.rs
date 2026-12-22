//! Starting, stopping and failing, with shell scripts in place of nettop.

use radar_collector::SystemCollector;
use radar_protocol::{Collector, CollectorError, CollectorEvent, CollectorHandle, RawSnapshot};
use std::fs;
use std::io::{BufRead, BufReader};
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc::{Receiver, sync_channel};
use std::time::{Duration, Instant};
use tempfile::TempDir;

const SECOND: Duration = Duration::from_secs(1);
const PATIENCE: Duration = Duration::from_secs(20);
/// Set for the copy of this test program that `a_killed_parent` kills.
const HOLD: &str = "RADAR_TEST_HOLD";

/// A shell script that records each run as a line with its PID. `sample` and
/// `wait` are available to its body.
struct Fake {
    dir: TempDir,
}

impl Fake {
    fn new(body: &str) -> Self {
        let dir = tempfile::tempdir().expect("a temporary directory");
        let runs = dir.path().join("runs");
        let script = format!(
            "#!/bin/sh\n\
             echo $$ >> '{}'\n\
             row='tcp4 192.0.2.10:50001<->198.51.100.7:443,en0,Established,1,2,'\n\
             sample() {{ printf '%s\\n' ',interface,state,bytes_in,bytes_out,' \
             'app.1,,,1,2,' \"$row\"; }}\n\
             wait() {{ exec /bin/sleep 600; }}\n\
             {body}\n",
            runs.display()
        );
        let fake = Self { dir };
        fs::write(fake.program(), script).expect("a writable directory");
        fs::set_permissions(fake.program(), fs::Permissions::from_mode(0o755))
            .expect("our own file");
        fake
    }

    fn program(&self) -> PathBuf {
        self.dir.path().join("nettop")
    }

    fn collector(&self) -> SystemCollector {
        SystemCollector::with_program(self.program())
    }

    fn start(&self, room: usize) -> (Box<dyn CollectorHandle>, Receiver<CollectorEvent>) {
        let (events, received) = sync_channel(room);
        let handle = self
            .collector()
            .start(SECOND, events)
            .expect("the script can run");
        (handle, received)
    }

    fn runs(&self) -> Vec<i32> {
        fs::read_to_string(self.dir.path().join("runs"))
            .unwrap_or_default()
            .lines()
            .map(|pid| pid.parse().expect("a PID"))
            .collect()
    }

    fn assert_all_gone(&self) {
        for pid in self.runs() {
            assert!(!is_running(pid), "process {pid} is still there");
        }
    }
}

/// True for zombies too, so false proves that the process was reaped.
fn is_running(pid: i32) -> bool {
    // SAFETY: signal 0 only checks that the process exists.
    unsafe { libc::kill(pid, 0) == 0 }
}

fn wait_until(what: &str, mut condition: impl FnMut() -> bool) {
    let started = Instant::now();
    while !condition() {
        assert!(started.elapsed() < PATIENCE, "timed out: {what}");
        std::thread::sleep(Duration::from_millis(5));
    }
}

fn snapshot(received: &Receiver<CollectorEvent>) -> RawSnapshot {
    match received.recv_timeout(PATIENCE) {
        Ok(CollectorEvent::Snapshot(snapshot)) => snapshot,
        other => panic!("expected a snapshot, got {other:?}"),
    }
}

fn stop_in_time(handle: &mut Box<dyn CollectorHandle>) {
    let started = Instant::now();
    handle.stop();
    assert!(started.elapsed() < SECOND, "{:?}", started.elapsed());
}

#[test]
fn a_sample_does_not_wait_for_the_next_one() {
    let fake = Fake::new("sample; wait");
    let (_handle, received) = fake.start(4);
    let first = snapshot(&received);
    assert_eq!(first.seq, 1);
    assert!(first.complete);
    assert_eq!(first.observations.len(), 1);
}

#[test]
fn a_pause_inside_a_line_does_not_end_the_sample() {
    let fake = Fake::new("sample; printf 'udp4 *:5'; /bin/sleep 0.3; echo '3<->*:*,,,,,'; wait");
    let (_handle, received) = fake.start(4);
    let first = snapshot(&received);
    assert!(first.complete);
    assert_eq!(first.observations.len(), 2);
}

#[test]
fn after_late_rows_samples_end_at_the_next_header() {
    let fake = Fake::new(
        "late() { sample; /bin/sleep 1; echo \"$row\"; /bin/sleep 0.1; }; late; late; late; wait",
    );
    let (_handle, received) = fake.start(8);
    let rows = |s: RawSnapshot| (s.seq, s.observations.len());
    assert_eq!(rows(snapshot(&received)), (1, 1));
    assert_eq!(rows(snapshot(&received)), (2, 2));
}

#[test]
fn stopping_twice_is_quick_and_leaves_nothing_behind() {
    let fake = Fake::new("sample; wait");
    let (mut handle, received) = fake.start(4);
    snapshot(&received);
    stop_in_time(&mut handle);
    fake.assert_all_gone();
    assert_eq!(fake.runs().len(), 1);
    assert!(received.recv().is_err(), "the channel ends");
    stop_in_time(&mut handle);
}

#[test]
fn stopping_works_before_the_first_output() {
    let fake = Fake::new("wait");
    let (mut handle, _received) = fake.start(1);
    stop_in_time(&mut handle);
    fake.assert_all_gone();
}

#[test]
fn a_flood_and_a_full_channel_do_not_block_stopping() {
    let fake = Fake::new("trap '' HUP TERM; while :; do sample; done");
    let (mut handle, received) = fake.start(1);
    snapshot(&received);
    std::thread::sleep(Duration::from_millis(100));
    stop_in_time(&mut handle);
    fake.assert_all_gone();
}

#[test]
fn dropped_samples_still_count() {
    let fake = Fake::new("while :; do sample; echo >> \"$0.count\"; /bin/sleep 0.1; done");
    let (_handle, received) = fake.start(1);
    assert_eq!(snapshot(&received).seq, 1);
    // The channel holds one sample; the others find it full.
    let count = fake.program().with_extension("count");
    wait_until("six samples were written", || {
        fs::read_to_string(&count).is_ok_and(|text| text.lines().count() >= 6)
    });
    snapshot(&received);
    assert!(snapshot(&received).seq > 3);
}

#[test]
fn a_missing_receiver_ends_sampling() {
    let fake = Fake::new("while :; do sample; /bin/sleep 0.1; done");
    let (handle, received) = fake.start(1);
    drop(received);
    wait_until("the script ran", || !fake.runs().is_empty());
    wait_until("the script ended", || !is_running(fake.runs()[0]));
    drop(handle);
}

#[test]
fn dropping_the_handle_stops() {
    let fake = Fake::new("sample; wait");
    let (handle, received) = fake.start(4);
    snapshot(&received);
    drop(handle);
    fake.assert_all_gone();
}

#[test]
fn repeated_exits_end_in_one_failure() {
    let fake = Fake::new("sample; /bin/sleep 0.2; exit 3");
    let (mut handle, received) = fake.start(16);
    let events: Vec<_> = received.iter().collect();
    let (last, samples) = events.split_last().expect("at least the failure");
    assert_eq!(
        *last,
        CollectorEvent::Failed(CollectorError::Exited("exit status: 3".into()))
    );
    let seqs: Vec<_> = samples
        .iter()
        .map(|event| match event {
            CollectorEvent::Snapshot(snapshot) => snapshot.seq,
            CollectorEvent::Failed(error) => panic!("failed twice: {error}"),
        })
        .collect();
    assert_eq!(seqs, [1, 2, 3, 4], "one sample per start, numbered through");
    assert_eq!(fake.runs().len(), 4);
    stop_in_time(&mut handle);
    fake.assert_all_gone();
}

#[test]
fn a_failure_waits_for_room_but_not_forever() {
    let fake = Fake::new("sample; sample; exit 1");
    let (_handle, received) = fake.start(1);
    wait_until("every restart was used", || fake.runs().len() == 4);
    std::thread::sleep(Duration::from_millis(200));
    let last = received.iter().last();
    assert!(matches!(
        last,
        Some(CollectorEvent::Failed(CollectorError::Exited(_)))
    ));

    let (mut handle, _received) = fake.start(1);
    wait_until("every restart was used", || fake.runs().len() == 8);
    std::thread::sleep(Duration::from_millis(200));
    stop_in_time(&mut handle);
}

#[test]
fn an_unknown_format_is_not_retried() {
    let fake = Fake::new("echo 'nettop: something new'; wait");
    let (_handle, received) = fake.start(4);
    assert!(matches!(
        received.recv_timeout(PATIENCE),
        Ok(CollectorEvent::Failed(CollectorError::UnsupportedFormat(_)))
    ));
    assert!(received.recv().is_err());
    assert_eq!(fake.runs().len(), 1);
    fake.assert_all_gone();
    assert!(matches!(
        fake.collector().probe(),
        Err(CollectorError::UnsupportedFormat(_))
    ));
    fake.assert_all_gone();
}

#[test]
fn a_tool_that_cannot_run_is_reported_at_once() {
    let start = |program: &Path| {
        let (events, _received) = sync_channel(1);
        SystemCollector::with_program(program)
            .start(SECOND, events)
            .err()
    };
    let missing = Path::new("/nonexistent/nettop");
    assert!(matches!(
        start(missing),
        Some(CollectorError::Unavailable(_))
    ));
    let fake = Fake::new("");
    fs::set_permissions(fake.program(), fs::Permissions::from_mode(0o644)).expect("our own file");
    assert!(matches!(
        start(&fake.program()),
        Some(CollectorError::PermissionDenied(_))
    ));
}

#[test]
fn the_tool_gets_fixed_arguments_and_an_empty_environment() {
    let fake = Fake::new("echo \"$@\" > \"$0.args\"; /usr/bin/env > \"$0.env\"; sample; wait");
    let (events, received) = sync_channel(4);
    let _handle = fake
        .collector()
        .start(Duration::from_millis(1500), events)
        .expect("the script can run");
    snapshot(&received);
    let read = |suffix: &str| {
        fs::read_to_string(fake.program().with_extension(suffix)).expect("the script wrote it")
    };
    assert_eq!(
        read("args"),
        "-L 0 -x -n -J interface,state,bytes_in,bytes_out -s 2\n"
    );
    let environment = read("env");
    let mut names: Vec<_> = environment
        .lines()
        .filter_map(|line| line.split_once('='))
        .map(|(name, _)| name)
        // The shell adds these itself.
        .filter(|name| !["PWD", "SHLVL", "_", "OLDPWD"].contains(name))
        .collect();
    names.sort_unstable();
    assert_eq!(names, ["LC_ALL"]);
}

/// Not a test of its own: the parent that `a_killed_parent` kills.
#[test]
fn hold() {
    let Some(program) = std::env::var_os(HOLD) else {
        return;
    };
    let (events, received) = sync_channel(4);
    let _handle = SystemCollector::with_program(program)
        .start(SECOND, events)
        .expect("the program can run");
    snapshot(&received);
    println!("\nholding");
    std::thread::sleep(PATIENCE);
}

/// Kills a process while it collects and checks that its child ends too.
fn a_killed_parent(program: &Path, wrapper: &[&str]) {
    let test = std::env::current_exe().expect("this test has a path");
    let mut words = wrapper.iter().map(PathBuf::from).chain([test]);
    let mut parent = Command::new(words.next().expect("at least the test"))
        .args(words)
        .args(["--exact", "hold", "--nocapture"])
        .env(HOLD, program)
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .expect("this test can run again");
    let output = BufReader::new(parent.stdout.take().expect("it is piped"));
    let holding = output
        .lines()
        .any(|line| line.is_ok_and(|line| line == "holding"));
    assert!(holding, "the parent did not get a sample");
    let children = Command::new("/usr/bin/pgrep")
        .args(["-P", &parent.id().to_string()])
        .output()
        .expect("pgrep exists");
    let children: Vec<i32> = String::from_utf8_lossy(&children.stdout)
        .lines()
        .map(|pid| pid.parse().expect("a PID"))
        .collect();
    assert_eq!(children.len(), 1);
    assert!(is_running(children[0]));

    parent.kill().expect("it is running");
    parent.wait().expect("it was killed");
    let killed = Instant::now();
    wait_until("the child ended", || !is_running(children[0]));
    assert!(killed.elapsed() < SECOND);
}

#[test]
fn the_tool_ends_when_radar_is_killed() {
    a_killed_parent(&Fake::new("sample; wait").program(), &[]);
}

#[test]
fn the_tool_ends_when_radar_is_killed_under_nohup() {
    a_killed_parent(&Fake::new("sample; wait").program(), &["/usr/bin/nohup"]);
}

/// Only this one proves that nettop gets a controlling terminal: a shell opens
/// its terminal again and so acquires it without our help.
#[test]
#[ignore = "runs the real nettop"]
fn nettop_ends_when_radar_is_killed() {
    a_killed_parent(Path::new("/usr/bin/nettop"), &[]);
    a_killed_parent(Path::new("/usr/bin/nettop"), &["/usr/bin/nohup"]);
}
