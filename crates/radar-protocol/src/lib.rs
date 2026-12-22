//! Types shared by every part of Radar.
//!
//! * [`observation`] is what a collector reports: raw, untrusted, incomplete.
//! * [`collector`] is the trait a platform adapter implements.
//! * [`message`] is what the interface receives: bounded, aggregated, versioned.
//!
//! Bump [`PROTOCOL_VERSION`] for any change the interface cannot ignore.

pub mod collector;
pub mod geo;
pub mod message;
pub mod observation;

pub use collector::*;
pub use geo::*;
pub use message::*;
pub use observation::*;

/// Version carried by every snapshot sent to the interface.
pub const PROTOCOL_VERSION: u32 = 1;

/// Milliseconds since the Unix epoch.
pub type Millis = u64;
