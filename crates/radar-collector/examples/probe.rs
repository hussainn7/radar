//! Measures what each source exposes on this Mac and what sampling costs.
//!
//! ```text
//! cargo run --release -p radar-collector --example probe -- [options]
//!   --seconds N        how long to sample (default 10)
//!   --public           also open a TCP connection to a public host
//!   --show-addresses   list every socket; by default only totals are printed
//! ```

use radar_collector::SystemCollector;
use radar_protocol::{
    Collector, CollectorEvent, Observation, RawSnapshot, SampleTime, SocketEndpoint, SocketState,
    Transport,
};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::error::Error;
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::process::Command;
use std::sync::mpsc::{Receiver, sync_channel};
use std::time::{Duration, Instant, SystemTime};

const PUBLIC_HOST: &str = "1.1.1.1:443";

fn main() -> Result<(), Box<dyn Error>> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let has = |flag: &str| args.iter().any(|a| a == flag);
    let seconds: u64 = match args.iter().position(|a| a == "--seconds") {
        Some(at) => args
            .get(at + 1)
            .ok_or("--seconds needs a number")?
            .parse()?,
        None => 10,
    };

    let collector = SystemCollector::new();
    println!("{:#?}\n", collector.probe()?);

    let checks = Checks::open(has("--public"))?;
    let before = Usage::now();
    let started = Instant::now();
    let (events, received) = sync_channel(4);
    let mut handle = collector.start(Duration::from_secs(1), events)?;
    let mut lags = Vec::new();
    let mut samples = Vec::new();
    let mut short_lived = Vec::new();
    while started.elapsed() < Duration::from_secs(seconds) || samples.is_empty() {
        let (sample, lag) = next(&received)?;
        lags.push(lag);
        samples.push(sample);
        // Opened and closed between samples.
        short_lived.push(checks.short_connection()?);
    }
    let elapsed = started.elapsed();
    handle.stop();
    let after = Usage::now();

    let last = samples.last().ok_or("no sample")?;
    compare_sources(last)?;
    summarise(last);
    checks.report(&samples, &short_lived);
    lags.sort_unstable();
    println!(
        "\nCost of sampling once a second for {:.0} s",
        elapsed.as_secs_f64()
    );
    let percent =
        |now: Duration, then: Duration| (now - then).as_secs_f64() / elapsed.as_secs_f64() * 100.0;
    println!(
        "  nettop CPU         {:.1} % of one core",
        percent(after.children, before.children)
    );
    println!(
        "  this process CPU   {:.1} %",
        percent(after.own, before.own)
    );
    println!(
        "  nettop memory      {:.1} MB at most",
        after.children_bytes as f64 / 1e6
    );
    println!(
        "  delivery           {} ms after the header (median), {} ms at worst",
        lags[lags.len() / 2],
        lags[lags.len() - 1]
    );
    println!(
        "  incomplete samples {}",
        samples.iter().filter(|s| !s.complete).count()
    );

    if has("--show-addresses") {
        println!("\nSockets in the last sample");
        for o in &last.observations {
            let owner = o
                .process
                .as_ref()
                .map_or("?".into(), |p| format!("{}.{}", p.name, p.pid));
            println!(
                "  {owner:28} {:?} {} -> {} {:?} {}",
                o.transport,
                show(&o.local),
                show(&o.remote),
                o.state,
                o.interface.as_deref().unwrap_or("-")
            );
        }
    }
    Ok(())
}

/// The next snapshot, and how many milliseconds ago nettop began to print it.
fn next(received: &Receiver<CollectorEvent>) -> Result<(RawSnapshot, u64), Box<dyn Error>> {
    match received.recv_timeout(Duration::from_secs(15))? {
        CollectorEvent::Snapshot(sample) => {
            let now = SystemTime::now().duration_since(SystemTime::UNIX_EPOCH)?;
            let SampleTime { wall_ms, .. } = sample.time;
            Ok((sample, (now.as_millis() as u64).saturating_sub(wall_ms)))
        }
        CollectorEvent::Failed(error) => Err(error.into()),
    }
}

/// Processes of this user and of others, per source.
fn compare_sources(sample: &RawSnapshot) -> Result<(), Box<dyn Error>> {
    let owners: HashMap<u32, u32> = run("/bin/ps", &["-axo", "pid=,uid="])?
        .0
        .lines()
        .filter_map(|line| {
            let mut words = line.split_whitespace();
            Some((words.next()?.parse().ok()?, words.next()?.parse().ok()?))
        })
        .collect();
    let me = owners.get(&std::process::id()).copied();
    let split = |pids: &HashSet<u32>| {
        let own = pids
            .iter()
            .filter(|pid| owners.get(pid).copied() == me)
            .count();
        format!("{own:>5} {:>7}", pids.len() - own)
    };
    println!("Source                      own  others  note");

    let owned = |test: fn(&radar_protocol::ProcessIdentity) -> bool| -> HashSet<u32> {
        let processes = sample
            .observations
            .iter()
            .filter_map(|o| o.process.as_ref());
        processes.filter(|p| test(p)).map(|p| p.pid).collect()
    };
    let count = sample.observations.len();
    println!(
        "nettop, with sockets      {}  {count} sockets",
        split(&owned(|_| true))
    );
    println!(
        "  of these, start known   {}",
        split(&owned(|p| p.start_time_ms.is_some()))
    );
    println!(
        "  of these, path known    {}",
        split(&owned(|p| p.executable.is_some()))
    );

    let (text, took) = run("/usr/sbin/lsof", &["-nP", "-i", "-F", "pn"])?;
    let pids = text
        .lines()
        .filter_map(|l| l.strip_prefix('p')?.parse().ok())
        .collect();
    let files = text.lines().filter(|l| l.starts_with('n')).count();
    println!(
        "lsof, with sockets        {}  {files} sockets, {} ms a run",
        split(&pids),
        took.as_millis()
    );

    let (text, took) = run("/usr/sbin/netstat", &["-anv"])?;
    let rows = text
        .lines()
        .filter(|l| l.starts_with("tcp") || l.starts_with("udp"))
        .count();
    println!(
        "netstat                       -       -  {rows} sockets, {} ms a run",
        took.as_millis()
    );

    let readable = owners
        .keys()
        .copied()
        .filter(|&pid| bsd_info_is_readable(pid))
        .collect();
    println!(
        "all processes (ps)        {}",
        split(&owners.keys().copied().collect())
    );
    println!("  PROC_PIDTBSDINFO works  {}", split(&readable));
    Ok(())
}

fn run(program: &str, args: &[&str]) -> Result<(String, Duration), Box<dyn Error>> {
    let started = Instant::now();
    let output = Command::new(program).args(args).output()?;
    Ok((
        String::from_utf8_lossy(&output.stdout).into_owned(),
        started.elapsed(),
    ))
}

fn bsd_info_is_readable(pid: u32) -> bool {
    const SIZE: usize = size_of::<libc::proc_bsdinfo>();
    let mut info = [0u8; SIZE];
    // SAFETY: the pointer and length describe `info`.
    let written = unsafe {
        libc::proc_pidinfo(
            pid as libc::c_int,
            libc::PROC_PIDTBSDINFO,
            0,
            info.as_mut_ptr().cast(),
            SIZE as libc::c_int,
        )
    };
    written == SIZE as libc::c_int
}

fn summarise(sample: &RawSnapshot) {
    let mut kinds: BTreeMap<String, [usize; 4]> = BTreeMap::new();
    for o in &sample.observations {
        let state = match (o.transport, o.state) {
            (Transport::Tcp, Some(state)) => format!(" {state:?}"),
            _ => String::new(),
        };
        let row = kinds
            .entry(format!("{:?}{state}", o.transport))
            .or_default();
        row[0] += 1;
        row[1] += usize::from(o.remote.ip.is_some());
        row[2] += usize::from(o.counters.is_some());
        row[3] += usize::from(o.process.is_none());
    }
    println!("\nSockets             total  remote  counters  no owner");
    for (kind, [total, remote, counters, ownerless]) in kinds {
        println!("{kind:18} {total:>6} {remote:>7} {counters:>9} {ownerless:>9}");
    }
}

/// Connections opened by this process, to be found under its own PID.
struct Checks {
    pairs: Vec<(&'static str, TcpStream)>,
    listener: TcpListener,
    _listeners: Vec<TcpListener>,
    public: Option<std::io::Result<TcpStream>>,
}

impl Checks {
    fn open(public: bool) -> std::io::Result<Self> {
        let mut pairs = Vec::new();
        let mut listeners = Vec::new();
        for (name, host) in [
            ("IPv4 loopback", "127.0.0.1:0"),
            ("IPv6 loopback", "[::1]:0"),
        ] {
            let listener = TcpListener::bind(host)?;
            pairs.push((name, TcpStream::connect(listener.local_addr()?)?));
            listeners.push(listener);
        }
        let public = public.then(|| {
            let address = PUBLIC_HOST.parse().map_err(std::io::Error::other)?;
            TcpStream::connect_timeout(&address, Duration::from_secs(5))
        });
        Ok(Self {
            pairs,
            listener: TcpListener::bind("127.0.0.1:0")?,
            _listeners: listeners,
            public,
        })
    }

    /// Opens a connection for 100 ms and returns its local port.
    fn short_connection(&self) -> std::io::Result<u16> {
        let stream = TcpStream::connect(self.listener.local_addr()?)?;
        let _accepted = self.listener.accept()?;
        std::thread::sleep(Duration::from_millis(100));
        stream.local_addr().map(|a| a.port())
    }

    fn report(&self, samples: &[RawSnapshot], short_lived: &[u16]) {
        let verdict = |stream: &TcpStream| match (stream.local_addr(), stream.peer_addr()) {
            (Ok(local), Ok(remote)) if samples.iter().all(|s| is_mine(s, local, remote)) => "pass",
            _ => "FAIL",
        };
        println!("\nOwn connections, found under this PID in every sample");
        for (name, stream) in &self.pairs {
            println!("  {name:18} {}", verdict(stream));
        }
        match &self.public {
            None => println!("  public TCP         skipped, see --public"),
            Some(Err(_)) => println!("  public TCP         no network"),
            Some(Ok(stream)) => println!("  public TCP         {}", verdict(stream)),
        }
        let seen = short_lived
            .iter()
            .filter(|&&port| {
                samples
                    .iter()
                    .flat_map(|s| &s.observations)
                    .any(|o| o.local.port == Some(port) && o.state != Some(SocketState::Listen))
            })
            .count();
        println!("  open for 100 ms    {seen} of {} seen", short_lived.len());
    }
}

fn is_mine(sample: &RawSnapshot, local: SocketAddr, remote: SocketAddr) -> bool {
    let matches = |end: &SocketEndpoint, address: SocketAddr| {
        (end.ip, end.port) == (Some(address.ip()), Some(address.port()))
    };
    sample.observations.iter().any(|o: &Observation| {
        matches(&o.local, local)
            && matches(&o.remote, remote)
            && o.process
                .as_ref()
                .is_some_and(|p| p.pid == std::process::id())
    })
}

/// CPU time and memory of this process and of the children it has reaped.
struct Usage {
    own: Duration,
    children: Duration,
    children_bytes: i64,
}

impl Usage {
    fn now() -> Self {
        let read = |who| {
            let mut usage = std::mem::MaybeUninit::<libc::rusage>::zeroed();
            // SAFETY: the pointer is valid, and all-zero bytes are a valid
            // `rusage` should the call fail.
            let usage = unsafe {
                libc::getrusage(who, usage.as_mut_ptr());
                usage.assume_init()
            };
            let time = |t: libc::timeval| {
                Duration::from_secs(t.tv_sec as u64) + Duration::from_micros(t.tv_usec as u64)
            };
            (time(usage.ru_utime) + time(usage.ru_stime), usage.ru_maxrss)
        };
        let (own, _) = read(libc::RUSAGE_SELF);
        let (children, children_bytes) = read(libc::RUSAGE_CHILDREN);
        Self {
            own,
            children,
            children_bytes,
        }
    }
}

fn show(end: &SocketEndpoint) -> String {
    let ip = end.ip.map_or("*".into(), |ip| ip.to_string());
    let port = end.port.map_or("*".into(), |port| port.to_string());
    format!("{ip} port {port}")
}
