use radar_protocol::{GeoLookup, GeoStatus, Place, PlacePrecision};
use std::net::IpAddr;

use crate::scenario::mix;

/// Label, country, latitude, longitude.
const PLACES: &[(&str, &str, f64, f64)] = &[
    ("Virginia, United States", "US", 38.0, -78.5),
    ("Oregon, United States", "US", 44.0, -120.5),
    ("Ontario, Canada", "CA", 45.0, -79.0),
    ("São Paulo, Brazil", "BR", -23.0, -47.5),
    ("Santiago, Chile", "CL", -33.5, -70.6),
    ("Leinster, Ireland", "IE", 53.3, -6.8),
    ("Hesse, Germany", "DE", 50.3, 8.7),
    ("North Holland, Netherlands", "NL", 52.5, 4.8),
    ("Stockholm County, Sweden", "SE", 59.5, 18.1),
    ("Western Cape, South Africa", "ZA", -33.6, 19.3),
    ("Nairobi, Kenya", "KE", -1.3, 36.8),
    ("Dubai, United Arab Emirates", "AE", 25.1, 55.3),
    ("Maharashtra, India", "IN", 19.2, 73.6),
    ("Singapore", "SG", 1.35, 103.8),
    ("Tokyo, Japan", "JP", 35.7, 139.7),
    ("Seoul, South Korea", "KR", 37.5, 127.0),
    ("New South Wales, Australia", "AU", -33.4, 150.6),
    ("Auckland, New Zealand", "NZ", -36.9, 174.7),
];

/// Made-up companies. The first ones run more of the addresses.
const COMPANIES: &[&str] = &[
    "Marmot Cloud",
    "Marmot Cloud",
    "Marmot Cloud",
    "Marmot Cloud",
    "Puffin CDN",
    "Puffin CDN",
    "Puffin CDN",
    "Otter Networks",
    "Otter Networks",
    "Heron Telecom",
    "Heron Telecom",
    "Lynx Systems",
    "Ibex Hosting",
    "Wren Media",
];

/// Assigns made-up locations and companies to documentation addresses. Demo only: it knows no
/// other address, so it cannot place real traffic.
#[derive(Debug, Clone, Copy, Default)]
pub struct DemoGeo;

impl GeoLookup for DemoGeo {
    fn lookup(&self, ip: IpAddr) -> Option<Place> {
        let index = (mix(key(ip)?) % PLACES.len() as u64) as usize;
        let (label, country, lat, lon) = PLACES[index];
        Some(Place {
            id: format!("demo-{index}"),
            label: label.into(),
            country_code: Some(country.into()),
            lat,
            lon,
            precision: PlacePrecision::Region,
        })
    }

    fn company(&self, ip: IpAddr) -> Option<String> {
        let index = (mix(!key(ip)?) % COMPANIES.len() as u64) as usize;
        Some(COMPANIES[index].into())
    }

    fn status(&self) -> GeoStatus {
        GeoStatus::Ready {
            name: "Demo locations".into(),
            built: None,
            attribution: None,
            imported: false,
        }
    }
}

fn key(ip: IpAddr) -> Option<u64> {
    match ip {
        // 198.51.100.251 stays unknown on purpose.
        IpAddr::V4(v4) if v4.is_documentation() && v4.octets()[3] != 251 => {
            Some(u64::from(u32::from(v4)))
        }
        IpAddr::V6(v6) if v6.segments()[..2] == [0x2001, 0xdb8] => {
            Some(u128::from(v6) as u64 ^ (u128::from(v6) >> 64) as u64)
        }
        _ => None,
    }
}
