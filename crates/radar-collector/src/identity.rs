//! Who a PID is: start time and executable, for every user's processes.

use radar_protocol::{Millis, Observation};
use std::collections::HashMap;
use std::ffi::c_void;

/// Facts about a PID right now. A trait so tests can reuse PIDs at will.
pub trait ProcessTable {
    /// `None` when no such process exists.
    fn start_ms(&self, pid: u32) -> Option<Millis>;
    fn executable(&self, pid: u32) -> Option<String>;
    fn wall_ms(&self) -> Millis;
}

struct Entry {
    name: String,
    start_ms: Option<Millis>,
    executable: Option<String>,
    round: u64,
}

/// Remembers identities, but asks for the start time of every PID in every
/// sample, so a reused PID never inherits the previous owner's identity.
pub struct IdentityCache<T> {
    table: T,
    entries: HashMap<u32, Entry>,
    round: u64,
}

impl<T: ProcessTable> IdentityCache<T> {
    pub fn new(table: T) -> Self {
        Self {
            table,
            entries: HashMap::new(),
            round: 0,
        }
    }

    /// Fills in the start time and executable of each observation's process.
    pub fn identify(&mut self, observations: &mut [Observation], sampled_at: Millis) {
        self.round += 1;
        for process in observations.iter_mut().filter_map(|o| o.process.as_mut()) {
            let checked = self
                .entries
                .get(&process.pid)
                .is_some_and(|e| e.round == self.round && e.name == process.name);
            if !checked {
                let entry = self.check(process.pid, &process.name, sampled_at);
                self.entries.insert(process.pid, entry);
            }
            let entry = &self.entries[&process.pid];
            process.start_time_ms = entry.start_ms;
            process.executable.clone_from(&entry.executable);
        }
        let round = self.round;
        self.entries.retain(|_, entry| entry.round == round);
    }

    fn check(&mut self, pid: u32, name: &str, sampled_at: Millis) -> Entry {
        // A different name for the same process means it called `exec`.
        let known = self.entries.remove(&pid).filter(|e| e.name == name);
        let start_ms = self.table.start_ms(pid);
        let is_successor = start_ms.is_some_and(|start| {
            // Bounded by the present, or a clock that was set back would
            // disown every process started before the change.
            start > sampled_at && start <= self.table.wall_ms()
        });
        let entry = match (known, start_ms) {
            // The owner has exited, and possibly another process has taken the
            // PID since the sample was read. What was known still holds.
            (Some(known), None) => known,
            (Some(known), Some(_)) if is_successor => known,
            (Some(known), Some(start)) if known.start_ms == Some(start) => known,
            (_, Some(start)) if !is_successor => Entry {
                name: name.into(),
                start_ms: Some(start),
                executable: self
                    .table
                    .executable(pid)
                    .filter(|_| self.table.start_ms(pid) == Some(start)),
                round: 0,
            },
            _ => Entry {
                name: name.into(),
                start_ms: None,
                executable: None,
                round: 0,
            },
        };
        Entry {
            round: self.round,
            ..entry
        }
    }
}

/// The live process table.
pub struct SystemTable;

impl ProcessTable for SystemTable {
    fn start_ms(&self, pid: u32) -> Option<Millis> {
        process_facts(pid).map(|p| p.start_ms)
    }

    fn executable(&self, pid: u32) -> Option<String> {
        let mut buffer = [0u8; libc::PROC_PIDPATHINFO_MAXSIZE as usize];
        // SAFETY: the pointer and length describe `buffer`.
        let length = unsafe {
            libc::proc_pidpath(
                pid.try_into().ok()?,
                buffer.as_mut_ptr().cast::<c_void>(),
                buffer.len() as u32,
            )
        };
        let path = buffer.get(..usize::try_from(length).ok()?)?;
        (!path.is_empty()).then(|| String::from_utf8_lossy(path).into_owned())
    }

    fn wall_ms(&self) -> Millis {
        crate::clock::wall_ms()
    }
}

pub struct ProcessFacts {
    pub start_ms: Millis,
    pub uid: u32,
}

/// Reads `kinfo_proc` through `sysctl`, as `ps` does. The obvious choice,
/// `proc_pidinfo(PROC_PIDTBSDINFO)`, is refused for other users' processes.
pub fn process_facts(pid: u32) -> Option<ProcessFacts> {
    // `struct kinfo_proc` from <sys/sysctl.h>, which `libc` does not define.
    const SIZE: usize = 648;
    const START_SECONDS: usize = 0;
    const START_MICROSECONDS: usize = 8;
    const PID: usize = 40;
    const UID: usize = 420;

    let mut name = [
        libc::CTL_KERN,
        libc::KERN_PROC,
        libc::KERN_PROC_PID,
        pid.try_into().ok()?,
    ];
    let mut info = [0u8; SIZE];
    let mut length = SIZE;
    // SAFETY: every pointer is valid for the length passed with it.
    let status = unsafe {
        libc::sysctl(
            name.as_mut_ptr(),
            name.len() as u32,
            info.as_mut_ptr().cast::<c_void>(),
            &mut length,
            std::ptr::null_mut(),
            0,
        )
    };
    let word = |at: usize| info[at..at + 4].try_into().map(u32::from_ne_bytes).ok();
    if status != 0 || length != SIZE || word(PID)? != pid {
        return None;
    }
    let seconds = info[START_SECONDS..START_SECONDS + 8]
        .try_into()
        .map(u64::from_ne_bytes)
        .ok()?;
    let start_ms = seconds
        .checked_mul(1000)?
        .checked_add(u64::from(word(START_MICROSECONDS)?) / 1000)?;
    (start_ms > 0).then_some(ProcessFacts {
        start_ms,
        uid: word(UID)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::parse::tests::observation;
    use std::cell::{Cell, RefCell};

    #[derive(Default)]
    struct FakeTable {
        processes: RefCell<HashMap<u32, (Millis, &'static str)>>,
        now: Cell<Millis>,
        path_lookups: Cell<u32>,
    }

    impl ProcessTable for &FakeTable {
        fn start_ms(&self, pid: u32) -> Option<Millis> {
            self.processes.borrow().get(&pid).map(|p| p.0)
        }
        fn executable(&self, pid: u32) -> Option<String> {
            self.path_lookups.set(self.path_lookups.get() + 1);
            self.processes.borrow().get(&pid).map(|p| p.1.into())
        }
        fn wall_ms(&self) -> Millis {
            self.now.get()
        }
    }

    /// Start time and path given to PID 7 for a sample read at `sampled_at`.
    fn identify(
        cache: &mut IdentityCache<&FakeTable>,
        name: &str,
        sampled_at: Millis,
    ) -> (Option<Millis>, Option<String>) {
        let mut rows = [observation(7, name), observation(7, name)];
        cache.table.now.set(sampled_at + 40);
        cache.identify(&mut rows, sampled_at);
        assert_eq!(rows[0], rows[1]);
        let process = rows[0].process.clone().expect("the row has an owner");
        (process.start_time_ms, process.executable)
    }

    #[test]
    fn an_unchanged_process_is_looked_up_once() {
        let table = FakeTable::default();
        table.processes.borrow_mut().insert(7, (1000, "/bin/old"));
        let mut cache = IdentityCache::new(&table);
        for at in [5000, 6000, 7000] {
            let found = identify(&mut cache, "old", at);
            assert_eq!(found, (Some(1000), Some("/bin/old".into())));
        }
        assert_eq!(table.path_lookups.get(), 1);
    }

    #[test]
    fn a_reused_pid_gets_its_own_identity() {
        let table = FakeTable::default();
        table.processes.borrow_mut().insert(7, (1000, "/bin/old"));
        let mut cache = IdentityCache::new(&table);
        identify(&mut cache, "same", 5000);
        table.processes.borrow_mut().insert(7, (5500, "/bin/new"));
        let found = identify(&mut cache, "same", 6000);
        assert_eq!(found, (Some(5500), Some("/bin/new".into())));
    }

    #[test]
    fn a_process_started_after_the_sample_does_not_own_its_rows() {
        let table = FakeTable::default();
        table.processes.borrow_mut().insert(7, (5020, "/bin/new"));
        let mut cache = IdentityCache::new(&table);
        assert_eq!(identify(&mut cache, "old", 5000), (None, None));

        table.processes.borrow_mut().insert(7, (1000, "/bin/old"));
        identify(&mut cache, "old", 6000);
        table.processes.borrow_mut().insert(7, (7020, "/bin/new"));
        let found = identify(&mut cache, "old", 7000);
        assert_eq!(found, (Some(1000), Some("/bin/old".into())));
    }

    #[test]
    fn an_exited_process_keeps_what_was_known() {
        let table = FakeTable::default();
        table.processes.borrow_mut().insert(7, (1000, "/bin/old"));
        let mut cache = IdentityCache::new(&table);
        identify(&mut cache, "old", 5000);
        table.processes.borrow_mut().clear();
        assert_eq!(identify(&mut cache, "old", 6000).0, Some(1000));
        assert_eq!(identify(&mut cache, "other", 7000), (None, None));
    }

    #[test]
    fn a_clock_set_back_does_not_disown_running_processes() {
        let table = FakeTable::default();
        table
            .processes
            .borrow_mut()
            .insert(7, (900_000, "/bin/old"));
        let mut cache = IdentityCache::new(&table);
        assert_eq!(identify(&mut cache, "old", 5000).0, Some(900_000));
    }

    #[test]
    fn a_new_name_means_a_new_executable() {
        let table = FakeTable::default();
        table.processes.borrow_mut().insert(7, (1000, "/bin/sh"));
        let mut cache = IdentityCache::new(&table);
        identify(&mut cache, "sh", 5000);
        table.processes.borrow_mut().insert(7, (1000, "/bin/tool"));
        let found = identify(&mut cache, "tool", 6000);
        assert_eq!(found, (Some(1000), Some("/bin/tool".into())));
    }

    #[test]
    fn processes_that_left_the_sample_are_forgotten() {
        let table = FakeTable::default();
        let mut cache = IdentityCache::new(&table);
        identify(&mut cache, "old", 5000);
        cache.identify(&mut [], 6000);
        assert!(cache.entries.is_empty());
    }

    #[test]
    fn the_live_table_knows_this_process_and_a_root_owned_one() {
        let me = process_facts(std::process::id()).expect("this process exists");
        let now = crate::clock::wall_ms();
        assert!(me.start_ms <= now && me.start_ms + 3_600_000 > now);
        // SAFETY: takes no arguments and cannot fail.
        assert_eq!(me.uid, unsafe { libc::getuid() });
        let own = SystemTable.executable(std::process::id());
        let current = std::env::current_exe().expect("this test has a path");
        assert_eq!(own.as_deref(), current.to_str());

        let launchd = process_facts(1).expect("launchd always runs");
        assert_eq!(launchd.uid, 0);
        assert_eq!(SystemTable.executable(1).as_deref(), Some("/sbin/launchd"));
        assert!(process_facts(u32::MAX).is_none());
    }
}
