//! The session engine. It turns raw samples into bounded history and messages
//! for the interface. It has no clock, threads or I/O of its own: time comes
//! from the samples, which makes every behaviour repeatable in tests.

mod address;
mod apps;
mod engine;

pub use address::classify;
pub use engine::{Engine, EngineConfig};
