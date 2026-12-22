//! Demo data and real data never meet.

use radar_core::EngineConfig;
use radar_fixture::{DemoGeo, Scenario};
use radar_protocol::{
    AddressScope, GeoLookup, GeoStatus, Mode, ObservationSource, Place, PlacePrecision, SampleTime,
};
use radar_verify::{Proc, Rig};
use std::net::IpAddr;
use std::sync::Arc;

/// Places every address it is asked about.
struct Everywhere;

impl GeoLookup for Everywhere {
    fn lookup(&self, _: IpAddr) -> Option<Place> {
        Some(Place {
            id: "everywhere".into(),
            label: "Everywhere".into(),
            country_code: None,
            lat: 1.0,
            lon: 2.0,
            precision: PlacePrecision::Country,
        })
    }

    fn status(&self) -> GeoStatus {
        GeoStatus::Missing
    }
}

#[test]
fn a_live_engine_refuses_synthetic_observations() {
    let real = Proc::app("Alpha", 1).tcp("198.51.100.1", 1, 50_001).get();
    let fake = Proc::app("Beta", 2)
        .tcp("198.51.100.2", 2, 50_002)
        .source(ObservationSource::Synthetic)
        .get();
    let mut rig = Rig::live();
    rig.tick(&[real, fake]);
    assert_eq!(rig.records().len(), 1);
    assert_eq!(rig.by_remote_port(1).source, ObservationSource::Nettop);
    assert_eq!(rig.status().active_endpoints, 1);
}

#[test]
fn a_demo_engine_refuses_real_observations() {
    let real = Proc::app("Alpha", 1).tcp("198.51.100.1", 1, 50_001).get();
    let mut rig = Rig::with(EngineConfig::new(Mode::Demo), Arc::new(DemoGeo));
    rig.tick(&[real]);
    assert!(rig.records().is_empty());
}

#[test]
fn only_public_addresses_are_ever_looked_up() {
    let app = Proc::app("Alpha", 1);
    let mut rig = Rig::with(EngineConfig::new(Mode::Live), Arc::new(Everywhere));
    rig.tick(&[
        app.tcp("192.175.48.1", 1, 50_001).get(),
        app.tcp("2620:4f:8000::1", 2, 50_002).get(),
        app.tcp("198.51.100.1", 11, 50_011).get(),
        app.tcp("2001:db8::1", 12, 50_012).get(),
        app.tcp("192.168.1.1", 13, 50_013).get(),
        app.tcp("100.64.0.1", 14, 50_014).get(),
        app.tcp("127.0.0.1", 15, 50_015).get(),
        app.tcp("fe80::1%en0", 16, 50_016).get(),
        app.udp("224.0.0.251", 17, 50_017).get(),
        app.tcp("fd00::1", 18, 50_018).get(),
    ]);
    for record in rig.records() {
        let public = record.remote_port < Some(10);
        assert_eq!(record.place_id.is_some(), public, "{record:?}");
        assert_eq!(record.scope == AddressScope::Public, public, "{record:?}");
    }
}

/// So even if it were installed by mistake in live mode it would place nothing.
#[test]
fn the_demo_locations_know_no_real_address() {
    for ip in [
        "1.1.1.1",
        "192.175.48.1",
        "223.255.255.255",
        "2620:4f:8000::1",
        "64:ff9b::192.175.48.1",
        "10.0.0.1",
        "127.0.0.1",
    ] {
        assert_eq!(DemoGeo.lookup(ip.parse().expect("literal")), None, "{ip}");
    }
}

#[test]
fn everything_in_the_demo_is_marked_and_uses_reserved_addresses() {
    let base = SampleTime {
        wall_ms: 0,
        continuous_ms: 0,
        awake_ms: 0,
    };
    let scenario = Scenario::default();
    for tick in 0..3_600 {
        for observation in scenario.snapshot(tick, base).observations {
            assert_eq!(observation.source, ObservationSource::Synthetic);
            if let Some(ip) = observation.remote.ip {
                assert_ne!(radar_core::classify(ip), AddressScope::Public, "{ip}");
            }
        }
    }
}

#[test]
fn the_mode_is_part_of_every_status() {
    let live = Rig::live();
    let demo = Rig::with(EngineConfig::new(Mode::Demo), Arc::new(DemoGeo));
    assert_eq!(live.status().mode, Mode::Live);
    assert_eq!(demo.status().mode, Mode::Demo);
}
