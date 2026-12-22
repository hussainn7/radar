//! Deterministic synthetic traffic.
//!
//! All remote addresses come from ranges reserved for documentation
//! (RFC 5737, RFC 3849) or from private ranges, and every app is fictional, so
//! nothing here can be mistaken for a real observation. The same seed and tick
//! always give the same sample.

mod collector;
mod geo;
mod scenario;

pub use collector::DemoCollector;
pub use geo::DemoGeo;
pub use scenario::{Scenario, bulk_snapshot};
