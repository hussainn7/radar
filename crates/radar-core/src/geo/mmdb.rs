use maxminddb::Reader;
use radar_protocol::{GeoLookup, GeoStatus, Place};
use serde::Deserialize;
use std::net::IpAddr;
use std::path::Path;

use super::{GeoError, place};
use crate::address::routed;
use crate::calendar::Day;

/// The largest free City database is about 120 MB. It is held in memory.
const MAX_FILE: u64 = 512 * 1024 * 1024;

/// A MaxMind DB file the user imported, such as DB-IP City Lite, DB-IP Country
/// Lite or GeoLite2.
pub struct Mmdb {
    reader: Reader<Vec<u8>>,
}

impl Mmdb {
    pub fn open(path: impl AsRef<Path>) -> Result<Self, GeoError> {
        let path = path.as_ref();
        if std::fs::metadata(path)?.len() > MAX_FILE {
            return Err(GeoError::damaged("it is too large"));
        }
        Self::from_bytes(std::fs::read(path)?)
    }

    pub fn from_bytes(bytes: Vec<u8>) -> Result<Self, GeoError> {
        let reader =
            Reader::from_source(bytes).map_err(|error| GeoError::Damaged(error.to_string()))?;
        let kind = &reader.metadata().database_type;
        // "DBIP-City-Lite", "GeoLite2-Country", "GeoIP2-Enterprise" and so on.
        if !["City", "Country", "Location", "Enterprise"]
            .iter()
            .any(|known| kind.contains(known))
        {
            return Err(GeoError::WrongKind(kind.chars().take(60).collect()));
        }
        Ok(Self { reader })
    }
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct Record<'a> {
    #[serde(borrow)]
    country: Area<'a>,
    #[serde(borrow)]
    city: Area<'a>,
    #[serde(borrow)]
    subdivisions: Vec<Area<'a>>,
    location: Position,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct Area<'a> {
    iso_code: Option<&'a str>,
    #[serde(borrow)]
    names: Names<'a>,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct Names<'a> {
    en: Option<&'a str>,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct Position {
    latitude: Option<f64>,
    longitude: Option<f64>,
}

impl GeoLookup for Mmdb {
    fn lookup(&self, ip: IpAddr) -> Option<Place> {
        let found = self.reader.lookup(routed(ip)).ok()?;
        let record: Record<'_> = found.decode().ok()??;
        place(
            record.country.iso_code?,
            record.country.names.en,
            record.subdivisions.first().and_then(|area| area.names.en),
            record.city.names.en,
            record.location.latitude.zip(record.location.longitude),
        )
    }

    fn status(&self) -> GeoStatus {
        let metadata = self.reader.metadata();
        let kind = metadata.database_type.as_str();
        let attribution = if kind.starts_with("DBIP") {
            Some("IP Geolocation by DB-IP (https://db-ip.com), CC BY 4.0")
        } else if kind.starts_with("GeoLite2") {
            Some(
                "This product includes GeoLite2 data created by MaxMind, available from https://www.maxmind.com.",
            )
        } else {
            None
        };
        GeoStatus::Ready {
            name: kind.into(),
            built: Some(Day::of(metadata.build_epoch.saturating_mul(1000)).to_string()),
            attribution: attribution.map(Into::into),
            imported: true,
        }
    }
}
