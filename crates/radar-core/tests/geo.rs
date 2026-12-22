//! Location databases. The hand-made ones use documentation ranges only.

use proptest::prelude::*;
use radar_core::geo::{
    About, Builder, Bundled, Companies, CompanyRow, GeoError, Mmdb, PlaceRow, WithCompanies,
};
use radar_protocol::{GeoLookup, GeoStatus, PlacePrecision};
use std::net::IpAddr;
use std::sync::Arc;

fn ip(text: &str) -> IpAddr {
    text.parse().expect("an address")
}

fn row(country: &str, region: &str, lat: f64, lon: f64) -> PlaceRow {
    PlaceRow {
        country: country.into(),
        region: region.into(),
        lat,
        lon,
    }
}

fn about() -> About {
    About {
        name: "Test".into(),
        built: "2026-12".into(),
        attribution: "Nobody".into(),
    }
}

fn tiny() -> Vec<u8> {
    let mut builder = Builder::default();
    let california = builder.row(row("US", "California", 37.0, -120.0));
    let singapore = builder.row(row("SG", "", 1.3, 103.8));
    let luxembourg = builder.row(row("LU", "Luxembourg", 49.6, 6.1));
    for (start, end, place) in [
        ("192.0.2.0", "192.0.2.99", Some(california)),
        ("192.0.2.100", "192.0.2.127", None),
        ("192.0.2.128", "192.0.2.255", Some(singapore)),
        ("198.51.100.0", "198.51.100.255", Some(luxembourg)),
        ("2001:db8::", "2001:db8::ffff", Some(singapore)),
        ("2001:db8::1:0", "2001:db8:1::", Some(california)),
    ] {
        builder.range(ip(start), ip(end), place).expect("in order");
    }
    builder.finish(&about())
}

fn label(database: &impl GeoLookup, address: &str) -> Option<String> {
    database.lookup(ip(address)).map(|place| place.label)
}

#[test]
fn ranges_are_found_and_holes_stay_unknown() {
    let database = Bundled::from_bytes(tiny()).expect("valid");
    for (address, expected) in [
        ("192.0.1.255", None),
        ("192.0.2.0", Some("California, United States")),
        ("192.0.2.99", Some("California, United States")),
        ("192.0.2.100", None),
        ("192.0.2.127", None),
        ("192.0.2.128", Some("Singapore")),
        ("192.0.2.255", Some("Singapore")),
        ("192.0.3.0", None),
        ("198.51.100.7", Some("Luxembourg")),
        ("203.0.113.1", None),
        ("0.0.0.0", None),
        ("255.255.255.255", None),
        ("::", None),
        ("2001:db8::", Some("Singapore")),
        ("2001:db8::1:0", Some("California, United States")),
        ("2001:db8:1::", Some("California, United States")),
        ("2001:db8:1::1", None),
        ("ffff::", None),
        // The IPv4 address inside decides.
        ("::ffff:192.0.2.1", Some("California, United States")),
        ("64:ff9b::192.0.2.200", Some("Singapore")),
    ] {
        assert_eq!(label(&database, address).as_deref(), expected, "{address}");
    }
}

#[test]
fn places_say_how_coarse_they_are() {
    let database = Bundled::from_bytes(tiny()).expect("valid");
    let region = database.lookup(ip("192.0.2.1")).expect("a place");
    assert_eq!(region.precision, PlacePrecision::Region);
    assert_eq!(region.id, "region:US:California");
    assert_eq!(region.country_code.as_deref(), Some("US"));
    assert_eq!((region.lat, region.lon), (37.0, -120.0));
    let country = database.lookup(ip("192.0.2.200")).expect("a place");
    assert_eq!(country.precision, PlacePrecision::Country);
    assert_eq!(
        database.status(),
        GeoStatus::Ready {
            name: "Test".into(),
            built: Some("2026-12".into()),
            attribution: Some("Nobody".into()),
            imported: false,
        }
    );
}

#[test]
fn damaged_files_are_refused_with_a_reason() {
    let error = |bytes: Vec<u8>| match Bundled::from_bytes(bytes) {
        Err(error) => error.to_string(),
        Ok(_) => panic!("accepted"),
    };
    let good = tiny();
    assert!(error(vec![]).contains("not a Radar location database"));
    assert!(error(good[..good.len() - 1].to_vec()).contains("incomplete"));
    assert!(error([good.clone(), vec![0]].concat()).contains("incomplete"));
    let mut future = good.clone();
    future[8] = 9;
    assert!(error(future).contains("format 9"));
    let mut huge = good.clone();
    huge[12..32].fill(0xff);
    assert!(error(huge).contains("incomplete"));
    for (from, to) in [("37", "97"), ("37\t-120", "0\t0"), ("US", "U\t")] {
        let mut builder = Builder::default();
        let place = builder.row(row("US", "California", 37.0, -120.0));
        builder
            .range(ip("192.0.2.0"), ip("192.0.2.1"), Some(place))
            .expect("in order");
        let mut bytes = builder.finish(&about());
        let at = bytes.windows(from.len()).position(|w| w == from.as_bytes());
        let at = at.expect("in the text");
        let padded = format!("{to:0<width$}", width = from.len());
        bytes[at..at + from.len()].copy_from_slice(padded.as_bytes());
        assert!(error(bytes).contains("entries is invalid"), "{from}");
    }
    assert!(matches!(
        Bundled::open("/nonexistent/radar-geo.bin"),
        Err(GeoError::Io(_))
    ));
}

#[test]
fn ranges_out_of_order_cannot_be_written() {
    let mut builder = Builder::default();
    let place = builder.row(row("SG", "", 1.3, 103.8));
    let mut add = |a: &str, b: &str| builder.range(ip(a), ip(b), Some(place));
    assert!(add("192.0.2.10", "192.0.2.20").is_ok());
    assert!(add("192.0.2.20", "192.0.2.30").is_err());
    assert!(add("192.0.2.40", "192.0.2.30").is_err());
    assert!(add("192.0.2.40", "2001:db8::").is_err());
    assert!(add("ffff::", "ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff").is_err());
}

#[test]
fn the_shipped_database_is_sound() {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../assets/geo/radar-geo.bin"
    );
    assert!(std::fs::metadata(path).expect("the file").len() < 15_000_000);
    let database = Bundled::open(path).expect("valid");
    assert!(database.about().attribution.contains("DB-IP"));
    for address in [
        "10.0.0.1",
        "127.0.0.1",
        "192.0.2.1",
        "198.51.100.1",
        "203.0.113.1",
        "224.0.0.1",
        "::1",
        "2001:db8::1",
        "fe80::1",
        "fec0::1",
    ] {
        assert_eq!(label(&database, address), None, "{address}");
    }
    // Public resolvers. Where they are is not the point, having a place is.
    for address in ["8.8.8.8", "9.9.9.9", "2001:4860:4860::8888"] {
        let place = database.lookup(ip(address)).expect("a place");
        assert!(place.country_code.is_some() && !place.label.is_empty());
        assert!((place.lat, place.lon) != (0.0, 0.0));
    }
}

#[test]
fn companies_are_found_and_added_to_places() {
    let mut builder = Builder::default();
    let example = builder.row(CompanyRow("Example & Söhne".into()));
    builder
        .range(ip("192.0.2.0"), ip("192.0.2.200"), Some(example))
        .expect("in order");
    let bytes = builder.finish(&about());
    // The two kinds cannot be mixed up.
    let error = Bundled::from_bytes(bytes.clone()).err().expect("refused");
    assert!(error.to_string().contains("not a Radar location"));
    assert!(Companies::from_bytes(tiny()).is_err());

    let companies = Companies::from_bytes(bytes).expect("valid");
    assert_eq!(companies.name(ip("192.0.2.200")), Some("Example & Söhne"));
    assert_eq!(
        companies.name(ip("::ffff:192.0.2.1")),
        Some("Example & Söhne")
    );
    let both = WithCompanies {
        places: Arc::new(Bundled::from_bytes(tiny()).expect("valid")),
        companies: Arc::new(companies),
    };
    assert_eq!(label(&both, "192.0.2.255").as_deref(), Some("Singapore"));
    assert_eq!(both.company(ip("192.0.2.255")), None);
    assert_eq!(
        both.company(ip("192.0.2.1")).as_deref(),
        Some("Example & Söhne")
    );
}

#[test]
fn the_shipped_companies_are_sound() {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../assets/geo/radar-companies.bin"
    );
    let companies = Companies::open(path).expect("valid");
    assert!(companies.about().attribution.contains("DB-IP"));
    // Well-known services of these companies.
    for (address, name) in [
        ("8.8.8.8", "Google"),
        ("2001:4860:4860::8888", "Google"),
        ("1.1.1.1", "Cloudflare"),
        ("17.253.144.10", "Apple"),
        ("140.82.112.3", "GitHub"),
    ] {
        assert_eq!(companies.name(ip(address)), Some(name), "{address}");
    }
    for address in ["10.0.0.1", "192.0.2.1", "::1", "2001:db8::1", "fe80::1"] {
        assert_eq!(companies.name(ip(address)), None, "{address}");
    }
}

proptest! {
    #[test]
    fn a_written_table_reads_back(
        lengths in prop::collection::vec((1..5_000_u32, prop::option::of(0..5_u32)), 0..700),
        start in any::<u32>(),
        probes in prop::collection::vec(any::<u32>(), 20),
    ) {
        let mut builder = Builder::default();
        for n in 0..5 {
            builder.row(row("US", &format!("Region {n}"), 1.0 + f64::from(n), 1.0));
        }
        let mut truth = Vec::new();
        let mut at = start / 2;
        for (length, place) in lengths {
            let end = at + length - 1;
            builder.range(IpAddr::from(at.to_be_bytes()), IpAddr::from(end.to_be_bytes()), place)
                .expect("in order");
            truth.push((at, end, place));
            // Leaves a hole now and then.
            at = end + 1 + u32::from(length % 7 == 0) * 3;
        }
        let database = Bundled::from_bytes(builder.finish(&about())).expect("valid");
        let edges = truth.iter().flat_map(|(a, b, _)| [*a, *b, b + 1, a.saturating_sub(1)]);
        for key in edges.chain(probes) {
            let expected = truth.iter().find(|(a, b, _)| (*a..=*b).contains(&key));
            let expected = expected.and_then(|(_, _, place)| *place);
            let found = database.lookup(IpAddr::from(key.to_be_bytes()));
            prop_assert_eq!(found.map(|p| p.lat), expected.map(|n| 1.0 + f64::from(n)));
        }
    }

    /// Any change of any byte is either refused or harmless.
    #[test]
    fn damage_never_panics(at in any::<prop::sample::Index>(), value in any::<u8>(), cut in any::<prop::sample::Index>()) {
        let mut bytes = tiny();
        let index = at.index(bytes.len());
        bytes[index] = value;
        for bytes in [bytes.clone(), bytes[..cut.index(bytes.len())].to_vec()] {
            if let Ok(database) = Bundled::from_bytes(bytes) {
                for address in ["192.0.2.1", "192.0.2.255", "2001:db8::1", "::", "255.1.1.1"] {
                    if let Some(place) = database.lookup(ip(address)) {
                        prop_assert!(place.lat.abs() <= 90.0 && place.lon.abs() <= 180.0);
                    }
                }
            }
        }
    }

    #[test]
    fn a_damaged_import_never_panics(at in any::<prop::sample::Index>(), value in any::<u8>()) {
        let mut bytes = mmdb("DBIP-City-Lite", &city());
        let index = at.index(bytes.len());
        bytes[index] = value;
        if let Ok(database) = Mmdb::from_bytes(bytes) {
            database.lookup(ip("192.0.2.1"));
            database.lookup(ip("2001:db8::1"));
            database.status();
        }
    }
}

// ------------------------------------------------------------- MaxMind DB

/// The part of the format a test needs.
enum Value {
    Text(&'static str),
    Double(f64),
    Uint(u32),
    Long(u64),
    Map(Vec<(&'static str, Value)>),
    List(Vec<Value>),
}

use Value::{Double, List, Long, Map, Text, Uint};

fn encode(value: &Value, out: &mut Vec<u8>) {
    fn control(kind: u8, size: usize, out: &mut Vec<u8>) {
        assert!(size < 285);
        let low = size.min(29) as u8;
        if kind < 8 {
            out.push(kind << 5 | low);
        } else {
            out.extend([low, kind - 7]);
        }
        if size >= 29 {
            out.push((size - 29) as u8);
        }
    }
    match value {
        Text(text) => {
            control(2, text.len(), out);
            out.extend(text.as_bytes());
        }
        Double(number) => {
            control(3, 8, out);
            out.extend(number.to_be_bytes());
        }
        Uint(number) => {
            // Only the metadata has integers, and there 16 and 32 bits differ.
            let kind = if *number > 0xffff { 6 } else { 5 };
            let bytes = number.to_be_bytes();
            let used = &bytes[if kind == 6 { 0 } else { 2 }..];
            control(kind, used.len(), out);
            out.extend(used);
        }
        Long(number) => {
            control(9, 8, out);
            out.extend(number.to_be_bytes());
        }
        Map(entries) => {
            control(7, entries.len(), out);
            for (key, value) in entries {
                encode(&Text(key), out);
                encode(value, out);
            }
        }
        List(values) => {
            control(11, values.len(), out);
            for value in values {
                encode(value, out);
            }
        }
    }
}

/// An IPv6 database in which only 192.0.2.0/24 has the record. Its node count
/// is written as 32 bits, as the format demands.
fn mmdb(kind: &'static str, record: &Value) -> Vec<u8> {
    let network = u128::from(u32::from_be_bytes([192, 0, 2, 0]));
    let nodes = 120_u32;
    let mut out = Vec::new();
    for depth in 0..nodes {
        let bit = network >> (127 - depth) & 1;
        let next = if depth + 1 == nodes {
            nodes + 16
        } else {
            depth + 1
        };
        let pair = if bit == 0 {
            [next, nodes]
        } else {
            [nodes, next]
        };
        for pointer in pair {
            out.extend(&pointer.to_be_bytes()[1..]);
        }
    }
    out.extend([0; 16]);
    encode(record, &mut out);
    out.extend(b"\xab\xcd\xefMaxMind.com");
    let mut metadata = Vec::new();
    encode(
        &Map(vec![
            ("binary_format_major_version", Uint(2)),
            ("binary_format_minor_version", Uint(0)),
            ("build_epoch", Long(1_767_225_600)),
            ("database_type", Text(kind)),
            ("description", Map(vec![("en", Text("made by hand"))])),
            ("ip_version", Uint(6)),
            ("record_size", Uint(24)),
        ]),
        &mut metadata,
    );
    // One more entry, whose type is 32 bits although its value is small.
    metadata[0] += 1;
    encode(&Text("node_count"), &mut metadata);
    metadata.extend([6 << 5 | 1, nodes as u8]);
    out.extend(metadata);
    out
}

fn names(name: &'static str) -> (&'static str, Value) {
    ("names", Map(vec![("en", Text(name))]))
}

fn country() -> (&'static str, Value) {
    (
        "country",
        Map(vec![("iso_code", Text("IE")), names("Ireland")]),
    )
}

fn location(lat: f64, lon: f64) -> (&'static str, Value) {
    (
        "location",
        Map(vec![("latitude", Double(lat)), ("longitude", Double(lon))]),
    )
}

fn city() -> Value {
    Map(vec![
        ("city", Map(vec![names("Bray")])),
        country(),
        location(53.2, -6.1),
        ("subdivisions", List(vec![Map(vec![names("Leinster")])])),
    ])
}

#[test]
fn an_imported_city_database_names_cities() {
    let database = Mmdb::from_bytes(mmdb("DBIP-City-Lite", &city())).expect("valid");
    let place = database.lookup(ip("192.0.2.7")).expect("a place");
    assert_eq!(place.label, "Bray, Leinster, Ireland");
    assert_eq!(place.id, "city:IE:Leinster:Bray");
    assert_eq!(place.precision, PlacePrecision::City);
    assert_eq!((place.lat, place.lon), (53.2, -6.1));
    assert_eq!(database.lookup(ip("198.51.100.1")), None);
    assert_eq!(database.lookup(ip("2001:db8::1")), None);
    let GeoStatus::Ready {
        name,
        built,
        attribution,
        imported,
    } = database.status()
    else {
        panic!("not ready");
    };
    assert_eq!((name.as_str(), imported), ("DBIP-City-Lite", true));
    assert_eq!(built.as_deref(), Some("2026-01-01"));
    assert!(attribution.expect("an attribution").contains("DB-IP"));
}

#[test]
fn missing_coordinates_become_the_centre_of_the_country() {
    for record in [
        Map(vec![country()]),
        Map(vec![country(), location(0.0, 0.0)]),
        Map(vec![
            ("city", Map(vec![names("Bray")])),
            country(),
            location(f64::NAN, 0.0),
        ]),
    ] {
        let database = Mmdb::from_bytes(mmdb("GeoLite2-Country", &record)).expect("valid");
        let place = database.lookup(ip("192.0.2.7")).expect("a place");
        assert_eq!(place.label, "Ireland");
        assert_eq!(place.precision, PlacePrecision::Country);
        assert!((51.0..56.0).contains(&place.lat) && (-11.0..-5.0).contains(&place.lon));
    }
    // Without a country there is nothing to say.
    let nowhere = Map(vec![location(0.0, 0.0)]);
    let database = Mmdb::from_bytes(mmdb("GeoLite2-City", &nowhere)).expect("valid");
    assert_eq!(database.lookup(ip("192.0.2.7")), None);
}

#[test]
fn other_files_are_refused_with_a_reason() {
    let error = |bytes: Vec<u8>| match Mmdb::from_bytes(bytes) {
        Err(error) => error.to_string(),
        Ok(_) => panic!("accepted"),
    };
    assert!(error(b"no database".to_vec()).contains("damaged"));
    let asn = mmdb("GeoLite2-ASN", &Map(vec![]));
    assert!(error(asn).contains("needs a City or Country database"));
}
