//! Writes the message fixture the interface is developed and tested against:
//! one snapshot after `LEAD_IN` seconds of demo traffic, then one delta per
//! second. Hands Off starts `START` seconds in and lasts 60.
//!
//! cargo run -p radar-core --example export_fixture > fixtures/demo-messages.json

use radar_core::{Engine, EngineConfig};
use radar_fixture::{DemoGeo, Scenario};
use radar_protocol::{EngineMessage, Mode, SampleTime};
use std::sync::Arc;

const LEAD_IN: u64 = 120;
const START: u64 = 10;
const TOTAL: u64 = 90;

fn main() -> Result<(), serde_json::Error> {
    let base = SampleTime {
        wall_ms: 1_767_225_600_000,
        continuous_ms: 0,
        awake_ms: 0,
    };
    let scenario = Scenario::default();
    let mut engine = Engine::new(EngineConfig::new(Mode::Demo), Arc::new(DemoGeo));
    for tick in 0..=LEAD_IN {
        engine.ingest(&scenario.snapshot(tick, base));
    }
    let mut messages = vec![EngineMessage::Snapshot(engine.snapshot())];
    for tick in 1..=TOTAL {
        messages.push(EngineMessage::Delta(
            engine.ingest(&scenario.snapshot(LEAD_IN + tick, base)),
        ));
        if tick == START {
            messages.push(EngineMessage::Delta(engine.start_hands_off(60_000)));
        }
    }
    serde_json::to_writer(std::io::stdout().lock(), &messages)
}
