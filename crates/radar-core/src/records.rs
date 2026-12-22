//! The bounded history: connection records with the apps and places they name.

use radar_protocol::{
    AddressScope, App, Attribution, ConnectionId, ConnectionRecord, Counters, Ending, Millis, Place,
};
use std::collections::{BTreeMap, BTreeSet, HashMap};

/// Items shared by records. One is kept as long as a record names it, so there
/// are never more of them than records.
#[derive(Debug)]
struct Shared<T>(BTreeMap<String, (T, usize)>);

impl<T: Clone + PartialEq> Shared<T> {
    /// Returns the item if it is new or changed. History written by an older
    /// version of Radar can hold an app under another name.
    fn acquire(&mut self, id: &str, item: T) -> Option<T> {
        if let Some((known, uses)) = self.0.get_mut(id) {
            *uses += 1;
            if *known == item {
                return None;
            }
            *known = item.clone();
            return Some(item);
        }
        self.0.insert(id.to_owned(), (item.clone(), 1));
        Some(item)
    }

    fn release(&mut self, id: &str) {
        if let Some((_, uses)) = self.0.get_mut(id) {
            *uses -= 1;
            if *uses == 0 {
                self.0.remove(id);
            }
        }
    }

    fn items(&self) -> Vec<T> {
        self.0.values().map(|(item, _)| item.clone()).collect()
    }
}

/// Counts of what is open now, kept up to date so that the status costs
/// nothing. Loopback is left out.
#[derive(Debug, Default)]
pub struct Tally {
    apps: HashMap<String, u32>,
    endpoints: HashMap<String, u32>,
    pub connections: u32,
    pub attributed: u32,
}

impl Tally {
    pub fn apps(&self) -> u32 {
        self.apps.len() as u32
    }

    pub fn endpoints(&self) -> u32 {
        self.endpoints.len() as u32
    }

    fn add(&mut self, record: &ConnectionRecord) {
        if record.scope == AddressScope::Loopback {
            return;
        }
        let owned = record.attribution != Attribution::Missing;
        // Sockets without an owner form a group, but no app was observed.
        let app = owned.then_some((&mut self.apps, &record.app_id));
        let endpoint = (&mut self.endpoints, &record.endpoint_id);
        for (counts, key) in app.into_iter().chain([endpoint]) {
            match counts.get_mut(key) {
                Some(count) => *count += 1,
                None => {
                    counts.insert(key.clone(), 1);
                }
            }
        }
        self.connections += 1;
        self.attributed += u32::from(owned);
    }

    fn remove(&mut self, record: &ConnectionRecord) {
        if record.scope == AddressScope::Loopback {
            return;
        }
        let owned = record.attribution != Attribution::Missing;
        let app = owned.then_some((&mut self.apps, &record.app_id));
        let endpoint = (&mut self.endpoints, &record.endpoint_id);
        for (counts, key) in app.into_iter().chain([endpoint]) {
            if let Some(count) = counts.get_mut(key) {
                *count -= 1;
                if *count == 0 {
                    counts.remove(key);
                }
            }
        }
        self.connections -= 1;
        self.attributed -= u32::from(owned);
    }
}

#[derive(Debug)]
pub struct Records {
    limit: usize,
    next_id: ConnectionId,
    all: BTreeMap<ConnectionId, ConnectionRecord>,
    /// Ended records that may be evicted, oldest ending first.
    ended: BTreeSet<(Millis, ConnectionId)>,
    /// Ended records of the displayed Hands Off. At most half the limit; the
    /// oldest beyond that join `ended`.
    pinned: BTreeSet<(Millis, ConnectionId)>,
    /// Records of an earlier session that were open when it stopped. They count
    /// as neither open nor ended until the first sample.
    unfinished: Vec<ConnectionId>,
    apps: Shared<App>,
    places: Shared<Place>,
    tally: Tally,
}

impl Records {
    pub fn new(limit: usize) -> Self {
        Self {
            limit: limit.max(1),
            next_id: 1,
            all: BTreeMap::new(),
            ended: BTreeSet::new(),
            pinned: BTreeSet::new(),
            unfinished: Vec::new(),
            apps: Shared(BTreeMap::new()),
            places: Shared(BTreeMap::new()),
            tally: Tally::default(),
        }
    }

    pub fn all(&self) -> impl Iterator<Item = &ConnectionRecord> {
        self.all.values()
    }

    pub fn get(&self, id: ConnectionId) -> Option<&ConnectionRecord> {
        self.all.get(&id)
    }

    pub fn apps(&self) -> Vec<App> {
        self.apps.items()
    }

    pub fn app(&self, id: &str) -> Option<&App> {
        self.apps.0.get(id).map(|(app, _)| app)
    }

    pub fn places(&self) -> Vec<Place> {
        self.places.items()
    }

    /// Code of the country a record was placed in.
    pub fn country(&self, record: &ConnectionRecord) -> Option<&str> {
        let (place, _) = self.places.0.get(record.place_id.as_ref()?)?;
        place.country_code.as_deref()
    }

    pub fn tally(&self) -> &Tally {
        &self.tally
    }

    /// Whether a record can be added without exceeding the limit.
    pub fn has_room(&self) -> bool {
        self.all.len() < self.limit
    }

    /// Adds an open record under a new id. Returns its app and place if they
    /// were not known. The caller must have made room.
    pub fn insert(
        &mut self,
        record: ConnectionRecord,
        app: App,
        place: Option<Place>,
    ) -> (ConnectionId, Option<App>, Option<Place>) {
        let stored = self.store(record, app, place);
        if let Some(record) = self.all.get(&stored.0) {
            self.tally.add(record);
        }
        stored
    }

    /// Adds a record of an earlier session, ended or not.
    pub fn insert_restored(&mut self, record: ConnectionRecord, app: App, place: Option<Place>) {
        let ended = record.ended;
        let (id, ..) = self.store(record, app, place);
        match ended {
            Some(ending) => {
                self.ended.insert((ending.missing_at, id));
            }
            None => self.unfinished.push(id),
        }
    }

    /// Ends what was open when an earlier session stopped.
    pub fn finish_restored(&mut self, ending: Ending) -> Vec<ConnectionRecord> {
        let ids = std::mem::take(&mut self.unfinished);
        ids.into_iter()
            .filter_map(|id| {
                let record = self.all.get_mut(&id)?;
                record.ended = Some(ending);
                self.ended.insert((ending.missing_at, id));
                Some(record.clone())
            })
            .collect()
    }

    /// Removes restored records that reach beyond `time`.
    pub fn drop_restored_after(&mut self, time: Millis) -> Vec<ConnectionId> {
        let mut dropped = std::mem::take(&mut self.unfinished);
        let later = self.ended.split_off(&(time.saturating_add(1), 0));
        dropped.extend(later.into_iter().map(|(_, id)| id));
        for id in &dropped {
            self.remove(*id);
        }
        dropped
    }

    /// When the newest ended record was found missing.
    pub fn newest_ending(&self) -> Option<Millis> {
        self.ended.last().map(|(missing_at, _)| *missing_at)
    }

    fn store(
        &mut self,
        mut record: ConnectionRecord,
        app: App,
        place: Option<Place>,
    ) -> (ConnectionId, Option<App>, Option<Place>) {
        debug_assert!(self.has_room());
        let id = self.next_id;
        self.next_id += 1;
        record.id = id;
        record.app_id = app.id.clone();
        record.place_id = place.as_ref().map(|p| p.id.clone());
        let app = self.apps.acquire(&record.app_id, app);
        let place = place.and_then(|place| {
            let id = place.id.clone();
            self.places.acquire(&id, place)
        });
        self.all.insert(id, record);
        (id, app, place)
    }

    pub fn set_counters(&mut self, id: ConnectionId, counters: Counters) {
        if let Some(record) = self.all.get_mut(&id) {
            record.counters = Some(counters);
        }
    }

    /// Changes an open record in place.
    pub fn change(
        &mut self,
        id: ConnectionId,
        change: impl FnOnce(&mut ConnectionRecord),
    ) -> Option<&ConnectionRecord> {
        let record = self.all.get_mut(&id)?;
        self.tally.remove(record);
        change(record);
        self.tally.add(record);
        Some(record)
    }

    /// Moves an open record to another app. Returns the app if it is new or
    /// changed.
    pub fn reassign(&mut self, id: ConnectionId, app: App) -> Option<App> {
        let before = self.all.get(&id)?.app_id.clone();
        let app_id = app.id.clone();
        let new = self.apps.acquire(&app_id, app);
        self.apps.release(&before);
        self.change(id, |record| record.app_id = app_id);
        new
    }

    /// Ends an open record.
    pub fn end(
        &mut self,
        id: ConnectionId,
        ending: Ending,
        pinned: impl FnOnce(&ConnectionRecord) -> bool,
    ) -> Option<&ConnectionRecord> {
        let record = self.all.get_mut(&id)?;
        self.tally.remove(record);
        record.ended = Some(ending);
        let entry = (ending.missing_at, id);
        if pinned(record) {
            self.pinned.insert(entry);
            if self.pinned.len() > self.limit / 2
                && let Some(oldest) = self.pinned.pop_first()
            {
                self.ended.insert(oldest);
            }
        } else {
            self.ended.insert(entry);
        }
        Some(record)
    }

    pub fn unpin_all(&mut self) {
        self.ended.append(&mut self.pinned);
    }

    /// Removes the oldest record that ended before `start`.
    pub fn evict_before(&mut self, start: Millis) -> Option<ConnectionRecord> {
        let &(missing_at, _) = self.ended.first()?;
        if missing_at >= start {
            return None;
        }
        let (_, id) = self.ended.pop_first()?;
        self.remove(id)
    }

    /// Removes the oldest ended record, pinned ones last. `None` if all are
    /// open.
    pub fn evict_oldest(&mut self) -> Option<ConnectionRecord> {
        let (_, id) = self.ended.pop_first().or_else(|| self.pinned.pop_first())?;
        self.remove(id)
    }

    /// Removes everything that ended.
    pub fn clear_ended(&mut self) {
        self.unpin_all();
        self.drop_restored_after(0);
        while self.evict_oldest().is_some() {}
    }

    /// Looks every place and company up again.
    pub fn relocate(
        &mut self,
        lookup: impl Fn(&ConnectionRecord) -> (Option<Place>, Option<String>),
    ) {
        self.places.0.clear();
        for record in self.all.values_mut() {
            let (place, company) = lookup(record);
            record.company = company;
            record.place_id = place.as_ref().map(|p| p.id.clone());
            if let Some(place) = place {
                let id = place.id.clone();
                self.places.acquire(&id, place);
            }
        }
    }

    fn remove(&mut self, id: ConnectionId) -> Option<ConnectionRecord> {
        let record = self.all.remove(&id)?;
        self.apps.release(&record.app_id);
        if let Some(place) = &record.place_id {
            self.places.release(place);
        }
        Some(record)
    }
}
