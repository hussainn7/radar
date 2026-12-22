use radar_protocol::{
    ActivityBucket, App, ConnectionRecord, Delta, Gap, HandsOff, Place, Snapshot,
};
use std::collections::BTreeMap;

/// What the interface knows if it applies only the messages it was sent.
/// Written from the documentation of `Delta`, independently of the interface.
#[derive(Debug, Clone)]
pub struct Mirror {
    seq: u64,
    connections: BTreeMap<u64, ConnectionRecord>,
    apps: BTreeMap<String, App>,
    places: BTreeMap<String, Place>,
    gaps: Vec<Gap>,
    hands_off: HandsOff,
    activity: BTreeMap<u64, ActivityBucket>,
}

impl Mirror {
    pub fn new(snapshot: &Snapshot) -> Self {
        Self {
            seq: snapshot.seq,
            connections: snapshot
                .connections
                .iter()
                .map(|c| (c.id, c.clone()))
                .collect(),
            apps: snapshot
                .apps
                .iter()
                .map(|a| (a.id.clone(), a.clone()))
                .collect(),
            places: snapshot
                .places
                .iter()
                .map(|p| (p.id.clone(), p.clone()))
                .collect(),
            gaps: snapshot.gaps.clone(),
            hands_off: snapshot.hands_off.clone(),
            activity: snapshot
                .activity
                .iter()
                .map(|b| (b.start, b.clone()))
                .collect(),
        }
    }

    /// # Panics
    /// If the delta does not follow the previous message or refers to a
    /// connection the interface was never told about.
    pub fn apply(&mut self, delta: &Delta) {
        assert_eq!(delta.seq, self.seq + 1, "a delta must follow its message");
        self.seq = delta.seq;
        for app in &delta.apps {
            self.apps.insert(app.id.clone(), app.clone());
        }
        for place in &delta.places {
            self.places.insert(place.id.clone(), place.clone());
        }
        for record in &delta.connections {
            self.connections.insert(record.id, record.clone());
        }
        for update in &delta.counters {
            let record = self
                .connections
                .get_mut(&update.id)
                .expect("counters for a connection that was never announced");
            record.counters = Some(update.counters);
        }
        for id in &delta.evicted {
            assert!(
                self.connections.remove(id).is_some(),
                "evicted a connection that was never announced"
            );
        }
        self.gaps.extend(delta.gaps.iter().copied());
        self.gaps.retain(|gap| gap.end >= delta.history_start);
        if let Some(hands_off) = &delta.hands_off {
            self.hands_off = hands_off.clone();
        }
        for bucket in &delta.activity {
            self.activity.insert(bucket.start, bucket.clone());
        }
    }

    /// # Panics
    /// If the deltas so far do not add up to `snapshot`, or if a record points
    /// to an app or place the interface does not have.
    pub fn assert_matches(&self, snapshot: &Snapshot) {
        assert_eq!(self.seq, snapshot.seq);
        assert_eq!(self.connections.len(), snapshot.connections.len());
        for record in &snapshot.connections {
            assert_eq!(self.connections.get(&record.id), Some(record));
            assert!(
                self.apps.contains_key(&record.app_id),
                "app never announced: {}",
                record.app_id
            );
            if let Some(place) = &record.place_id {
                assert!(
                    self.places.contains_key(place),
                    "place never announced: {place}"
                );
            }
        }
        assert_eq!(self.gaps, snapshot.gaps);
        assert_eq!(self.hands_off, snapshot.hands_off);
        // When exactly an old bucket goes is not specified, so extra ones are
        // fine if they are older than all the engine still has.
        let oldest = snapshot.activity.first().map_or(u64::MAX, |b| b.start);
        let kept: Vec<_> = self.activity.range(oldest..).map(|(_, b)| b).collect();
        assert_eq!(kept, snapshot.activity.iter().collect::<Vec<_>>());
    }
}
