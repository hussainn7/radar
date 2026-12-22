use radar_protocol::{GeoLookup, GeoStatus, Place};
use std::net::IpAddr;
use std::path::Path;
use std::sync::Arc;

use super::format::{About, CompanyRow, File};
use super::{GeoError, open};
use crate::address::routed;

/// The database shipped with Radar that says who runs a network.
pub struct Companies {
    file: File<CompanyRow>,
}

impl Companies {
    pub fn open(path: impl AsRef<Path>) -> Result<Self, GeoError> {
        Self::from_bytes(open(path.as_ref())?)
    }

    pub fn from_bytes(bytes: Vec<u8>) -> Result<Self, GeoError> {
        File::parse(bytes).map(|file| Self { file })
    }

    pub fn about(&self) -> &About {
        &self.file.about
    }

    pub fn name(&self, ip: IpAddr) -> Option<&str> {
        let row = self.file.find(routed(ip))?;
        Some(&self.file.rows.get(row)?.0)
    }
}

/// A location database together with the companies.
pub struct WithCompanies {
    pub places: Arc<dyn GeoLookup>,
    pub companies: Arc<Companies>,
}

impl GeoLookup for WithCompanies {
    fn lookup(&self, ip: IpAddr) -> Option<Place> {
        self.places.lookup(ip)
    }

    fn company(&self, ip: IpAddr) -> Option<String> {
        self.companies.name(ip).map(Into::into)
    }

    fn status(&self) -> GeoStatus {
        self.places.status()
    }
}
