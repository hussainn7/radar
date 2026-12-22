//! Connects a collector, an engine and the interface.
//!
//! One thread owns all state. Collector samples and requests from the interface
//! arrive on the same bounded queue, so nothing is shared or locked. If the
//! interface stops acknowledging messages the session stops sending and later
//! continues with a snapshot. Live and demo traffic use separate engines.

mod archive;
mod outlet;
mod session;

pub use archive::History;
pub use session::{Session, SessionConfig, Sources};
