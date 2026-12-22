//! Offline geolocation. Two readers implement [`radar_protocol::GeoLookup`]:
//! [`Bundled`] for the compact database shipped with Radar and [`Mmdb`] for a
//! MaxMind DB file the user imports. [`WithCompanies`] adds who runs a network
//! to either. None of them ever touches the network.

mod bundled;
mod companies;
mod countries;
mod format;
mod mmdb;

pub use bundled::Bundled;
pub use companies::{Companies, WithCompanies};
pub use countries::{Country, country};
pub use format::{About, Builder, CompanyRow, PlaceRow};
pub use mmdb::Mmdb;

use radar_protocol::{Place, PlacePrecision};

/// Larger than any file the build tools write.
const MAX_FILE: u64 = 64 * 1024 * 1024;

fn open(path: &std::path::Path) -> Result<Vec<u8>, GeoError> {
    if std::fs::metadata(path)?.len() > MAX_FILE {
        return Err(GeoError::damaged("it is too large"));
    }
    Ok(std::fs::read(path)?)
}

#[derive(Debug, thiserror::Error)]
pub enum GeoError {
    #[error("the location database could not be read: {0}")]
    Io(#[from] std::io::Error),
    #[error("the location database is damaged: {0}")]
    Damaged(String),
    #[error("the location database has format {0}, which this version of Radar does not know")]
    Version(u32),
    #[error("this is a {0} database, but Radar needs a City or Country database")]
    WrongKind(String),
}

impl GeoError {
    fn damaged(reason: &str) -> Self {
        Self::Damaged(reason.into())
    }

    fn truncated() -> Self {
        Self::damaged("it is incomplete")
    }
}

/// Whether a position can be real. Databases write 0, 0 for "unknown", and no
/// network sits in the Gulf of Guinea at exactly that point.
fn valid_position(lat: f64, lon: f64) -> bool {
    lat.is_finite()
        && lon.is_finite()
        && lat.abs() <= 90.0
        && lon.abs() <= 180.0
        && !(lat == 0.0 && lon == 0.0)
}

fn filled(name: Option<&str>) -> Option<&str> {
    name.map(str::trim).filter(|name| !name.is_empty())
}

/// Builds a place from what a database names. `position` is used if it is
/// valid, otherwise the centre of the country.
fn place(
    code: &str,
    country_name: Option<&str>,
    region: Option<&str>,
    city: Option<&str>,
    position: Option<(f64, f64)>,
) -> Option<Place> {
    let known = country(code);
    let country_name = known.map(|c| c.name).or(filled(country_name));
    let position = position.filter(|(lat, lon)| valid_position(*lat, *lon));
    // Without a position of its own an area can only be shown as its country.
    let (region, city) = match position {
        Some(_) => (filled(region), filled(city)),
        None => (None, None),
    };
    let (lat, lon) = position.or(known.map(|c| (c.lat, c.lon)))?;

    let mut names: Vec<&str> = Vec::with_capacity(3);
    for name in [city, region, country_name].into_iter().flatten() {
        // "Luxembourg, Luxembourg" says nothing more than "Luxembourg".
        if names.last() != Some(&name) {
            names.push(name);
        }
    }
    let label = names.join(", ");
    if label.is_empty() {
        return None;
    }
    let (kind, precision) = match (region, city) {
        (_, Some(_)) => ("city", PlacePrecision::City),
        (Some(_), None) => ("region", PlacePrecision::Region),
        (None, None) => ("country", PlacePrecision::Country),
    };
    let id = [Some(kind), Some(code), region, city]
        .into_iter()
        .flatten()
        .collect::<Vec<_>>()
        .join(":");
    Some(Place {
        id,
        label,
        country_code: (code.len() == 2).then(|| code.into()),
        lat,
        lon,
        precision,
    })
}
