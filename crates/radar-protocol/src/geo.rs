//! The boundary for local geolocation.

use std::net::IpAddr;

use crate::{GeoStatus, Place};

/// Offline lookup. Implementations must never touch the network, and must
/// return `None` instead of guessing.
pub trait GeoLookup: Send + Sync {
    fn lookup(&self, ip: IpAddr) -> Option<Place>;
    fn status(&self) -> GeoStatus;
}

/// Used when no database is installed. Everything stays unmapped.
#[derive(Debug, Clone, Copy, Default)]
pub struct NoGeo;

impl GeoLookup for NoGeo {
    fn lookup(&self, _ip: IpAddr) -> Option<Place> {
        None
    }

    fn status(&self) -> GeoStatus {
        GeoStatus::Missing
    }
}
