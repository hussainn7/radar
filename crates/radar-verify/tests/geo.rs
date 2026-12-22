//! The database that ships with Radar: it may be wrong, as every such database
//! is, but it must not claim more than it knows.

use radar_core::geo::Bundled;
use radar_protocol::{GeoLookup, GeoStatus, Place, PlacePrecision};
use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
use std::path::PathBuf;

fn path() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../assets/geo/radar-geo.bin")
}

/// Evenly spread over all of IPv4 and the IPv6 space in use. The steps are odd,
/// so that the last bits vary too.
fn sweep() -> impl Iterator<Item = IpAddr> {
    let v4 = (0u32..=u32::MAX).step_by(21_001).map(Ipv4Addr::from);
    let v6 = (0u128..100_000)
        .map(|n| (0x2000 << 112) + n * ((0x2000 << 112) / 100_000))
        .map(Ipv6Addr::from);
    v4.map(IpAddr::V4).chain(v6.map(IpAddr::V6))
}

#[test]
fn it_names_its_source_and_age() {
    let database = Bundled::open(path()).expect("readable");
    let GeoStatus::Ready {
        built,
        attribution,
        imported,
        ..
    } = database.status()
    else {
        panic!("not ready");
    };
    // The licence, CC BY 4.0, asks for the name, a link and the licence.
    let attribution = attribution.expect("attribution");
    for part in ["DB-IP", "https://db-ip.com", "CC BY 4.0"] {
        assert!(attribution.contains(part), "{attribution}");
    }
    assert!(built.expect("a date").starts_with("202"));
    assert!(!imported);
}

#[test]
fn places_are_plausible_and_never_a_city() {
    let database = Bundled::open(path()).expect("readable");
    let mut places: HashMap<String, Place> = HashMap::new();
    let (mut found, mut total) = (0u32, 0u32);
    for ip in sweep() {
        total += 1;
        let Some(place) = database.lookup(ip) else {
            continue;
        };
        found += 1;
        if let Some(known) = places.get(&place.id) {
            assert_eq!(known, &place, "one id for two places");
            continue;
        }
        assert_ne!(place.precision, PlacePrecision::City, "{place:?}");
        assert!(!place.label.trim().is_empty());
        assert!(place.lat.abs() <= 90.0 && place.lon.abs() <= 180.0);
        assert!((place.lat, place.lon) != (0.0, 0.0), "{place:?}");
        let code = place.country_code.as_deref().expect("a country");
        assert!(
            code.len() == 2 && code.bytes().all(|b| b.is_ascii_uppercase()),
            "{code}"
        );
        places.insert(place.id.clone(), place);
    }
    println!(
        "{found} of {total} addresses have a place, {} places",
        places.len()
    );
    assert!(places.len() > 1_000);
}

#[test]
fn addresses_without_a_location_have_none() {
    let database = Bundled::open(path()).expect("readable");
    for ip in [
        "0.0.0.0",
        "10.1.2.3",
        "100.64.0.1",
        "127.0.0.1",
        "169.254.1.1",
        "172.16.0.1",
        "192.0.2.1",
        "192.168.1.1",
        "198.18.0.1",
        "198.51.100.1",
        "203.0.113.1",
        "224.0.0.251",
        "255.255.255.255",
        "::",
        "::1",
        "2001:db8::1",
        "fd00::1",
        "fe80::1",
        "ff02::fb",
    ] {
        let ip: IpAddr = ip.parse().expect("literal");
        assert_eq!(database.lookup(ip), None, "{ip}");
    }
}

#[test]
fn a_mapped_address_is_where_the_ipv4_address_is() {
    let database = Bundled::open(path()).expect("readable");
    for ip in (0u32..=u32::MAX).step_by(50_000_017).map(Ipv4Addr::from) {
        assert_eq!(
            database.lookup(IpAddr::V6(ip.to_ipv6_mapped())),
            database.lookup(IpAddr::V4(ip)),
            "{ip}"
        );
    }
}

#[test]
fn a_damaged_file_is_refused_or_still_plausible() {
    let good = std::fs::read(path()).expect("readable");
    for length in [0, 7, 8, 31, 32, 1_000, good.len() / 2, good.len() - 1] {
        assert!(Bundled::from_bytes(good[..length].to_vec()).is_err());
    }
    for position in (8..good.len()).step_by(good.len() / 24) {
        let mut bad = good.clone();
        bad[position] ^= 0xff;
        let Ok(database) = Bundled::from_bytes(bad) else {
            continue;
        };
        for ip in sweep().step_by(500) {
            if let Some(place) = database.lookup(ip) {
                assert!(place.lat.abs() <= 90.0 && place.lon.abs() <= 180.0);
            }
        }
    }
}
