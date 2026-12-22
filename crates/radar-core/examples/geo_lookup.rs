//! Looks addresses up in a location database and times it. Offline.
//!
//! cargo run --release -p radar-core --example geo_lookup -- FILE ADDRESS...

use radar_core::geo::{Bundled, Mmdb};
use radar_protocol::GeoLookup;
use std::error::Error;
use std::net::{IpAddr, Ipv4Addr};
use std::time::Instant;

fn main() -> Result<(), Box<dyn Error>> {
    let mut args = std::env::args().skip(1);
    let file = args.next().ok_or("usage: geo_lookup FILE ADDRESS...")?;
    let start = Instant::now();
    let database: Box<dyn GeoLookup> = if file.ends_with(".mmdb") {
        Box::new(Mmdb::open(&file)?)
    } else {
        Box::new(Bundled::open(&file)?)
    };
    println!("opened in {:?}: {:?}", start.elapsed(), database.status());
    for address in args {
        let ip: IpAddr = address.parse()?;
        match database.lookup(ip) {
            Some(p) => println!(
                "{ip}: {} ({:?}, {:.2}, {:.2}) {}",
                p.label, p.precision, p.lat, p.lon, p.id
            ),
            None => println!("{ip}: unknown"),
        }
    }
    let count = 1_000_000_u32;
    let start = Instant::now();
    let found = (0..count)
        .map(|n| Ipv4Addr::from(n.wrapping_mul(2_654_435_761)))
        .filter(|ip| database.lookup((*ip).into()).is_some())
        .count();
    println!(
        "{:?} per lookup, {:.1} % of IPv4 has a place",
        start.elapsed() / count,
        found as f64 / f64::from(count) * 100.0
    );
    Ok(())
}
