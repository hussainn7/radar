//! Reduces DB-IP City Lite to countries and first-level regions. Run it through
//! `tools/geodb/build.sh`, which downloads and checks the source.
//!
//! build_geodb MONTH OUTPUT COUNTRIES < dbip-city-lite.csv
//!
//! Writes the database to OUTPUT and the centre of each country into the
//! COUNTRIES table, whose names are kept.

use radar_core::geo::{About, Builder, Bundled, PlaceRow};
use radar_protocol::GeoLookup;
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::error::Error;
use std::io::BufRead;
use std::net::IpAddr;

type Point = [f64; 3];
/// A coordinate in ten-thousandths of a degree, so it can be compared.
type Fixed = (i32, i32);

fn main() -> Result<(), Box<dyn Error>> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [month, output, countries] = args.as_slice() else {
        return Err("usage: build_geodb MONTH OUTPUT COUNTRIES < source.csv".into());
    };
    let mut areas: HashMap<(String, String), usize> = HashMap::new();
    let mut points: Vec<BTreeSet<Fixed>> = Vec::new();
    let mut ranges: Vec<(IpAddr, IpAddr, Option<u32>)> = Vec::new();
    let mut fields = Vec::new();
    for line in std::io::stdin().lock().lines() {
        split(&line?, &mut fields)?;
        let [start, end, _, country, region, _, lat, lon] = fields.as_slice() else {
            return Err(format!("unexpected columns: {fields:?}").into());
        };
        let (lat, lon): (f64, f64) = (lat.parse()?, lon.parse()?);
        let (start, end): (IpAddr, IpAddr) = (start.parse()?, end.parse()?);
        // "ZZ" marks reserved space. The source also places fec0::/10 and up
        // in a Swiss village, although no address there is ever routed.
        let unrouted = matches!(start, IpAddr::V6(v6) if v6.segments()[0] & 0xe000 != 0x2000);
        let area = if country == "ZZ" || unrouted || (lat, lon) == (0.0, 0.0) {
            None
        } else {
            let next = areas.len();
            let region = Some(region.trim()).filter(|name| *name != "[no Name]");
            let key = (country.clone(), region.unwrap_or_default().to_owned());
            let area = *areas.entry(key).or_insert(next);
            points.resize_with(areas.len(), BTreeSet::new);
            points[area].insert(((lat * 1e4).round() as i32, (lon * 1e4).round() as i32));
            Some(area as u32)
        };
        ranges.push((start, end, area));
    }

    let mut names: Vec<_> = areas.into_iter().map(|(key, n)| (n, key)).collect();
    names.sort();
    let mut by_country: BTreeMap<&str, BTreeSet<Fixed>> = BTreeMap::new();
    for (n, (country, _)) in &names {
        by_country.entry(country).or_default().extend(&points[*n]);
    }
    let countries_at: BTreeMap<String, (f64, f64)> = by_country
        .iter()
        .map(|(code, points)| ((*code).to_owned(), centre(points)))
        .collect();
    let mut builder = Builder::default();
    let mut ids = Vec::new();
    for (n, (country, region)) in names {
        // Where only the country is known, its rows say nothing about where
        // in it, so they all stand at its centre.
        let ((lat, lon), id) = if region.is_empty() {
            (countries_at[&country], format!("country:{country}"))
        } else {
            (centre(&points[n]), format!("region:{country}:{region}"))
        };
        ids.push(id);
        builder.place(PlaceRow {
            country,
            region,
            lat,
            lon,
        });
    }
    for (start, end, area) in &ranges {
        builder.range(*start, *end, *area)?;
    }
    let (v4, v6) = builder.counts();
    let bytes = builder.finish(&About {
        name: "DB-IP Lite, reduced to regions".into(),
        built: month.clone(),
        attribution: "IP Geolocation by DB-IP (https://db-ip.com), CC BY 4.0".into(),
    });
    std::fs::write(output, &bytes)?;
    println!(
        "{} source rows, {} areas, {v4} IPv4 and {v6} IPv6 ranges, {} bytes",
        ranges.len(),
        points.len(),
        bytes.len()
    );

    // Both ends of every source row must give the area of that row.
    let database = Bundled::from_bytes(bytes)?;
    for (start, end, area) in &ranges {
        let expected = area.map(|n| ids[n as usize].as_str());
        for ip in [*start, *end] {
            let found = database.lookup(ip);
            // Mapped and NAT64 addresses are looked up as the IPv4 inside.
            if found.as_ref().map(|p| p.id.as_str()) != expected && !embeds_v4(ip) {
                return Err(format!("{ip}: {found:?} instead of {expected:?}").into());
            }
        }
    }
    println!("every source row was found again");

    let mut table = String::new();
    for line in std::fs::read_to_string(countries)?.lines() {
        let mut fields = line.split('\t');
        let (Some(code), Some(name)) = (fields.next(), fields.next()) else {
            return Err(format!("unexpected line in {countries}: {line}").into());
        };
        let (lat, lon) = countries_at
            .get(code)
            .ok_or_else(|| format!("the source has no {code}"))?;
        table += &format!("{code}\t{name}\t{lat}\t{lon}\n");
    }
    if table.lines().count() != countries_at.len() {
        return Err(format!("{countries} lacks a country of the source").into());
    }
    std::fs::write(countries, table)?;
    Ok(())
}

fn embeds_v4(ip: IpAddr) -> bool {
    ip.to_canonical() != ip || matches!(ip, IpAddr::V6(v6) if v6.segments()[..2] == [0x64, 0xff9b])
}

/// Splits a CSV line. The source quotes some fields and never breaks a line.
fn split(line: &str, fields: &mut Vec<String>) -> Result<(), String> {
    fields.clear();
    let mut field = String::new();
    let mut quoted = false;
    let mut chars = line.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '"' if quoted && chars.peek() == Some(&'"') => {
                chars.next();
                field.push('"');
            }
            '"' => quoted = !quoted,
            ',' if !quoted => fields.push(std::mem::take(&mut field)),
            c => field.push(c),
        }
    }
    fields.push(field);
    if quoted {
        return Err(format!("unbalanced quotes: {line}"));
    }
    Ok(())
}

/// The coordinate of the source nearest to the geometric median of the area.
///
/// The area is first thinned to one coordinate per half degree, so the point
/// stands for all of it and not for its largest city. Working with vectors
/// instead of degrees makes areas on both sides of the 180th meridian come out
/// right, and choosing an existing coordinate keeps the point of a coastal area
/// or an archipelago on land.
fn centre(points: &BTreeSet<Fixed>) -> (f64, f64) {
    let mut cells: BTreeMap<Fixed, &Fixed> = BTreeMap::new();
    for point in points {
        cells
            .entry((point.0.div_euclid(5_000), point.1.div_euclid(5_000)))
            .or_insert(point);
    }
    let vectors: Vec<Point> = cells.values().map(|point| to_vector(point)).collect();
    let mut middle = weighted(&vectors, |_| 1.0);
    for _ in 0..50 {
        middle = weighted(&vectors, |v| 1.0 / distance(v, &middle).max(1e-9));
    }
    let nearest = points
        .iter()
        .map(|point| (distance(&to_vector(point), &middle), point))
        .min_by(|a, b| a.0.total_cmp(&b.0));
    // Two decimals are about a kilometre, far finer than the area.
    let round = |n: i32| (f64::from(n) / 100.0).round() / 100.0;
    nearest.map_or((0.0, 0.0), |(_, (lat, lon))| (round(*lat), round(*lon)))
}

fn weighted(vectors: &[Point], weight: impl Fn(&Point) -> f64) -> Point {
    let mut sum = [0.0; 3];
    let mut total = 0.0;
    for v in vectors {
        let w = weight(v);
        total += w;
        for (s, x) in sum.iter_mut().zip(v) {
            *s += w * x;
        }
    }
    sum.map(|s| s / total)
}

fn to_vector(&(lat, lon): &Fixed) -> Point {
    let (lat, lon) = (
        (f64::from(lat) / 1e4).to_radians(),
        (f64::from(lon) / 1e4).to_radians(),
    );
    [lat.cos() * lon.cos(), lat.cos() * lon.sin(), lat.sin()]
}

fn distance(a: &Point, b: &Point) -> f64 {
    a.iter()
        .zip(b)
        .map(|(a, b)| (a - b).powi(2))
        .sum::<f64>()
        .sqrt()
}
