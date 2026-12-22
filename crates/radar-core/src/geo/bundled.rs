use radar_protocol::{GeoLookup, GeoStatus, Place};
use std::net::IpAddr;
use std::path::Path;

use super::format::{About, File, PlaceRow};
use super::{GeoError, open, place};
use crate::address::routed;

/// The database shipped with Radar: countries and first-level regions.
pub struct Bundled {
    file: File<PlaceRow>,
    /// Same order as `file.rows`.
    places: Vec<Option<Place>>,
}

impl Bundled {
    pub fn open(path: impl AsRef<Path>) -> Result<Self, GeoError> {
        Self::from_bytes(open(path.as_ref())?)
    }

    pub fn from_bytes(bytes: Vec<u8>) -> Result<Self, GeoError> {
        let mut file = File::<PlaceRow>::parse(bytes)?;
        let places = std::mem::take(&mut file.rows)
            .iter()
            .map(|p| {
                place(
                    &p.country,
                    None,
                    Some(&p.region),
                    None,
                    Some((p.lat, p.lon)),
                )
            })
            .collect();
        Ok(Self { file, places })
    }

    pub fn about(&self) -> &About {
        &self.file.about
    }
}

impl GeoLookup for Bundled {
    fn lookup(&self, ip: IpAddr) -> Option<Place> {
        self.places.get(self.file.find(routed(ip))?)?.clone()
    }

    fn status(&self) -> GeoStatus {
        let about = self.about();
        GeoStatus::Ready {
            name: about.name.clone(),
            built: Some(about.built.clone()),
            attribution: Some(about.attribution.clone()),
            imported: false,
        }
    }
}
