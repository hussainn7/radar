//! Reduces DB-IP ASN Lite to who runs which network. Run it through
//! `tools/geodb/build.sh`, which downloads and checks the source.
//!
//! build_companies MONTH OUTPUT KNOWN < dbip-asn-lite.csv
//!
//! KNOWN is a table of familiar names and the registered names behind them.

use radar_core::geo::{About, Builder, Companies, CompanyRow};
use std::collections::HashMap;
use std::error::Error;
use std::io::BufRead;
use std::net::IpAddr;

/// Legal forms, without dots and in lower case. They only make names longer.
const FORMS: &[&str] = &[
    "ab",
    "ag",
    "aps",
    "as",
    "asa",
    "bv",
    "co",
    "company",
    "corp",
    "corporation",
    "doo",
    "gmbh",
    "inc",
    "incorporated",
    "jsc",
    "kg",
    "kk",
    "limited",
    "llc",
    "llp",
    "lp",
    "ltd",
    "ltda",
    "nv",
    "ooo",
    "opco",
    "oy",
    "oyj",
    "pbc",
    "pjsc",
    "plc",
    "private",
    "pte",
    "pty",
    "pvt",
    "sa",
    "sarl",
    "sas",
    "sasu",
    "sau",
    "se",
    "spa",
    "sro",
    "srl",
    "sl",
    "slu",
    "ug",
    "&",
];

fn main() -> Result<(), Box<dyn Error>> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [month, output, known] = args.as_slice() else {
        return Err("usage: build_companies MONTH OUTPUT KNOWN < source.csv".into());
    };
    let mut familiar: HashMap<String, String> = HashMap::new();
    for line in std::fs::read_to_string(known)?.lines() {
        let (name, registered) = line.split_once('\t').ok_or("a line without a tab")?;
        for registered in registered.split(", ") {
            if familiar.insert(registered.into(), name.into()).is_some() {
                return Err(format!("{registered} is listed twice").into());
            }
        }
    }

    let mut numbers: HashMap<String, u32> = HashMap::new();
    let mut used: HashMap<String, usize> = HashMap::new();
    let mut ranges: Vec<(IpAddr, IpAddr, Option<String>)> = Vec::new();
    let mut builder = Builder::default();
    for line in std::io::stdin().lock().lines() {
        let line = line?;
        let mut fields = line.splitn(4, ',');
        let (Some(start), Some(end), Some(_), Some(name)) =
            (fields.next(), fields.next(), fields.next(), fields.next())
        else {
            return Err(format!("unexpected columns: {line}").into());
        };
        let name = tidy(&name.replace('"', ""));
        let lower = name.to_lowercase();
        let name = match familiar.get(&lower) {
            Some(familiar) => {
                *used.entry(lower).or_default() += 1;
                familiar.clone()
            }
            None => name,
        };
        let name = (!name.is_empty()).then_some(name);
        let row = name.as_ref().map(|name| {
            *numbers
                .entry(name.clone())
                .or_insert_with(|| builder.row(CompanyRow(name.clone())))
        });
        let (start, end) = (start.parse()?, end.parse()?);
        builder.range(start, end, row)?;
        ranges.push((start, end, name));
    }
    let mut unused: Vec<_> = familiar.keys().filter(|k| !used.contains_key(*k)).collect();
    unused.sort();
    println!("not in the source: {unused:?}");

    let (v4, v6) = builder.counts();
    let bytes = builder.finish(&About {
        name: "DB-IP Lite, network owners".into(),
        built: month.clone(),
        attribution: "IP Geolocation by DB-IP (https://db-ip.com), CC BY 4.0".into(),
    });
    std::fs::write(output, &bytes)?;
    println!(
        "{} source rows, {} companies, {v4} IPv4 and {v6} IPv6 ranges, {} bytes",
        ranges.len(),
        numbers.len(),
        bytes.len()
    );

    // Both ends of every source row must give the company of that row.
    let companies = Companies::from_bytes(bytes)?;
    for (start, end, name) in &ranges {
        for ip in [*start, *end] {
            // Mapped and NAT64 addresses are looked up as the IPv4 inside.
            if companies.name(ip) != name.as_deref() && ip.to_canonical() == ip {
                return Err(format!("{ip}: {:?}, not {name:?}", companies.name(ip)).into());
            }
        }
    }
    println!("every source row was found again");
    Ok(())
}

/// "EXAMPLE NETWORKS (PTY) LTD." becomes "Example Networks".
fn tidy(name: &str) -> String {
    let mut words: Vec<&str> = name.split([' ', '\t']).filter(|w| !w.is_empty()).collect();
    while words.len() > 1 && is_form(words[words.len() - 1]) {
        words.pop();
    }
    while words.len() > 1 && is_form(words[0]) {
        words.remove(0);
    }
    // Written without a space, as in "Example,Inc."
    if let Some(last) = words.last_mut()
        && let Some((before, form)) = last.rsplit_once(',')
        && !before.is_empty()
        && (form.is_empty() || is_form(form))
    {
        *last = before;
    }
    let shouting = !words.iter().any(|w| w.chars().any(char::is_lowercase));
    let words: Vec<String> = words
        .into_iter()
        .map(|word| {
            // Short ones are mostly initials.
            if shouting && word.chars().count() > 4 && word.chars().all(char::is_alphabetic) {
                let mut chars = word.chars();
                let first = chars.next().into_iter();
                first.chain(chars.flat_map(char::to_lowercase)).collect()
            } else {
                word.to_owned()
            }
        })
        .collect();
    let name = words.join(" ");
    name.trim_end_matches([',', '-', ' ']).to_owned()
}

fn is_form(word: &str) -> bool {
    let plain: String = word
        .chars()
        .filter(|c| !matches!(c, '.' | ',' | '(' | ')' | '/'))
        .flat_map(char::to_lowercase)
        .collect();
    plain.is_empty() || FORMS.contains(&plain.as_str())
}
