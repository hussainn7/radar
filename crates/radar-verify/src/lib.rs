//! Hand-written scenarios for checking Radar against its working agreement.
//!
//! Nothing here is derived from the engine's output. Expected values in the
//! tests are worked out from the definitions in `docs/WORKING_AGREEMENT.md`
//! and the documentation of `radar-protocol`.

pub mod load;
pub mod mirror;
pub mod processes;
pub mod rig;
#[cfg(target_os = "macos")]
pub mod session;
pub mod socket;
#[cfg(target_os = "macos")]
pub mod usage;

pub use mirror::Mirror;
pub use rig::{Rig, T0};
pub use socket::{Proc, Sock};
