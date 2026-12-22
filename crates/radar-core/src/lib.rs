//! The session engine. It turns raw samples into bounded history and messages
//! for the interface. It has no clock, threads or I/O of its own: time comes
//! from the samples, which makes every behaviour repeatable in tests.
//!
//! [`geo`] and [`history`] read and write files, but only when called.

mod activity;
mod address;
mod apps;
mod calendar;
mod direction;
mod engine;
mod executable;
pub mod geo;
mod hands_off;
mod highlight;
pub mod history;
mod records;
mod services;
mod sockets;
mod timeline;

pub use activity::{BUCKET_MS, MAX_BUCKETS, MAX_GROUPS};
pub use address::classify;
pub use engine::{Engine, EngineConfig, MAX_COUNTER_UPDATES};
pub use history::{HistoryStore, SavedHistory};
pub use timeline::MAX_GAPS;
