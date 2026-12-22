use radar_protocol::Observation;

use crate::Proc;

/// `apps` apps with `per_app` connections each, spread over exactly
/// `endpoints` addresses.
///
/// Connection `c` of app `a` goes to address `(7a + c) mod endpoints`. With
/// 100 apps, 100 connections and 500 addresses that covers 0 to 792 without a
/// hole, hence all 500.
pub fn crowd(apps: u32, per_app: u32, endpoints: u32) -> Vec<Observation> {
    let mut out = Vec::with_capacity((apps * per_app) as usize);
    for a in 0..apps {
        let app = Proc::app(&format!("App {a:03}"), 1_000 + a);
        for c in 0..per_app {
            let host = (7 * a + c) % endpoints;
            let port = 10_000 + (a * per_app + c) as u16;
            out.push(app.tcp(&address(host), 443, port).get());
        }
    }
    out
}

/// The `n`th address of a documentation block.
pub fn address(n: u32) -> String {
    format!("2001:db8:4::{:x}:{:x}", n >> 16, n & 0xffff)
}
