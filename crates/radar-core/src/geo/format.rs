//! The file format of the bundled databases, both directions.
//!
//! ```text
//! header   magic (8 bytes), then u32 LE: version, text length, IPv4 blocks,
//!          IPv6 blocks, IPv4 data length, IPv6 data length
//! text     UTF-8 lines: name, build month, attribution, then the rows
//! index    per block: first address (u32 or u128 LE), data offset (u32 LE)
//! data     per range: length, row
//! ```
//!
//! | File | Magic | A row |
//! | --- | --- | --- |
//! | places | `RADARGEO` | country code, region, latitude, longitude, tab separated |
//! | companies | `RADARORG` | name |
//!
//! Ranges follow each other without holes, so only their lengths are stored. A
//! length is one byte `n < 128` for 2^n addresses, or `128 + n` and a varint
//! `m` for `m * 2^n`. A row is a varint: 0 for none, 1 for the row of the range
//! before the previous one in the same block, `n + 2` for row `n`.

use std::collections::HashMap;
use std::net::IpAddr;

use super::GeoError;

const VERSION: u32 = 1;
const HEADER: usize = 32;
/// Ranges per block. A lookup decodes at most this many.
const BLOCK: usize = 128;
const V4_ENTRY: usize = 8;
const V6_ENTRY: usize = 20;
/// Limits what a damaged header can make the reader do.
const MAX_ROWS: usize = 100_000;

/// What a range stands for.
pub trait Row: Sized {
    const MAGIC: &'static [u8; 8];
    /// For messages: "it is not a Radar ... database".
    const KIND: &'static str;
    fn parse(line: &str) -> Option<Self>;
    fn line(&self) -> String;
}

/// The organisation that runs a network.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CompanyRow(pub String);

impl Row for CompanyRow {
    const MAGIC: &'static [u8; 8] = b"RADARORG";
    const KIND: &'static str = "company";

    fn parse(line: &str) -> Option<Self> {
        (!line.trim().is_empty()).then(|| Self(line.to_owned()))
    }

    fn line(&self) -> String {
        self.0.clone()
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct PlaceRow {
    pub country: String,
    /// Empty if the source names no region.
    pub region: String,
    pub lat: f64,
    pub lon: f64,
}

impl Row for PlaceRow {
    const MAGIC: &'static [u8; 8] = b"RADARGEO";
    const KIND: &'static str = "location";

    fn parse(line: &str) -> Option<Self> {
        let mut fields = line.split('\t');
        let row = Self {
            country: fields.next()?.to_owned(),
            region: fields.next()?.to_owned(),
            lat: fields.next()?.parse().ok()?,
            lon: fields.next()?.parse().ok()?,
        };
        let valid = fields.next().is_none()
            && row.country.len() == 2
            && super::valid_position(row.lat, row.lon);
        valid.then_some(row)
    }

    fn line(&self) -> String {
        format!(
            "{}\t{}\t{}\t{}",
            self.country, self.region, self.lat, self.lon
        )
    }
}

/// What is written into the header for the reader to show.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct About {
    pub name: String,
    pub built: String,
    pub attribution: String,
}

struct Table {
    /// Byte range of the index in the file.
    index: std::ops::Range<usize>,
    data: std::ops::Range<usize>,
    wide: bool,
}

/// A parsed file. Everything was checked when it was opened.
pub struct File<R> {
    bytes: Vec<u8>,
    v4: Table,
    v6: Table,
    pub about: About,
    pub rows: Vec<R>,
}

impl<R: Row> File<R> {
    pub fn parse(bytes: Vec<u8>) -> Result<Self, GeoError> {
        if bytes.get(..8) != Some(R::MAGIC) {
            let reason = format!("it is not a Radar {} database", R::KIND);
            return Err(GeoError::damaged(&reason));
        }
        let mut header = [0usize; 6];
        for (i, field) in header.iter_mut().enumerate() {
            *field = u32_at(&bytes, 8 + i * 4).ok_or(GeoError::truncated())? as usize;
        }
        let [version, text, v4_blocks, v6_blocks, v4_data, v6_data] = header;
        if version != VERSION as usize {
            return Err(GeoError::Version(version as u32));
        }
        // None of these can overflow: each factor is below 2^32 and usize is
        // 64 bits wide on every supported Mac.
        let v4_index = HEADER + text;
        let v6_index = v4_index + v4_blocks * V4_ENTRY;
        let v4_start = v6_index + v6_blocks * V6_ENTRY;
        let v6_start = v4_start + v4_data;
        let end = v6_start + v6_data;
        if bytes.len() != end {
            return Err(GeoError::truncated());
        }
        let text = std::str::from_utf8(&bytes[HEADER..v4_index])
            .map_err(|_| GeoError::damaged("its text is not UTF-8"))?;
        let (about, rows) = parse_text(text)?;
        let file = Self {
            v4: Table {
                index: v4_index..v6_index,
                data: v4_start..v6_start,
                wide: false,
            },
            v6: Table {
                index: v6_index..v4_start,
                data: v6_start..end,
                wide: true,
            },
            about,
            rows,
            bytes,
        };
        file.verify(&file.v4)?;
        file.verify(&file.v6)?;
        Ok(file)
    }

    /// Index into `rows`.
    pub fn find(&self, ip: IpAddr) -> Option<usize> {
        let (table, key) = match ip {
            IpAddr::V4(v4) => (&self.v4, u128::from(u32::from(v4))),
            IpAddr::V6(v6) => (&self.v6, u128::from(v6)),
        };
        let (mut low, mut high) = (0, table.blocks());
        while low < high {
            let middle = (low + high) / 2;
            if self.block(table, middle)?.0 <= key {
                low = middle + 1;
            } else {
                high = middle;
            }
        }
        let (mut at, data) = self.block(table, low.checked_sub(1)?)?;
        let mut ranges = Ranges::new(data);
        while let Some((length, row)) = ranges.next()? {
            at = at.checked_add(length)?;
            if key < at {
                return row;
            }
        }
        None
    }

    fn block(&self, table: &Table, number: usize) -> Option<(u128, &[u8])> {
        let index = self.bytes.get(table.index.clone())?;
        let data = self.bytes.get(table.data.clone())?;
        let size = table.entry();
        let (first, start) = entry_at(index, number * size, table.wide)?;
        let end = match entry_at(index, (number + 1) * size, table.wide) {
            Some((_, next)) => next,
            None => data.len(),
        };
        Some((first, data.get(start..end)?))
    }

    /// Reads every range once, so a damaged file is reported when it is opened
    /// and not by wrong answers later.
    fn verify(&self, table: &Table) -> Result<(), GeoError> {
        let broken = || GeoError::damaged("its ranges are inconsistent");
        let limit = if table.wide { u128::MAX } else { 1 << 32 };
        let mut at = None;
        for number in 0..table.blocks() {
            let (first, data) = self.block(table, number).ok_or_else(broken)?;
            if at.is_some_and(|at| at != first) {
                return Err(broken());
            }
            let mut end = first;
            let mut ranges = Ranges::new(data);
            let mut count = 0;
            while let Some((length, row)) = ranges.next().ok_or_else(broken)? {
                end = end.checked_add(length).ok_or_else(broken)?;
                count += 1;
                if end > limit || count > BLOCK || row.is_some_and(|row| row >= self.rows.len()) {
                    return Err(broken());
                }
            }
            if count == 0 {
                return Err(broken());
            }
            at = Some(end);
        }
        Ok(())
    }
}

impl Table {
    fn entry(&self) -> usize {
        if self.wide { V6_ENTRY } else { V4_ENTRY }
    }

    fn blocks(&self) -> usize {
        self.index.len() / self.entry()
    }
}

fn parse_text<R: Row>(text: &str) -> Result<(About, Vec<R>), GeoError> {
    let mut lines = text.lines();
    let mut line = || lines.next().map(str::to_owned);
    let (Some(name), Some(built), Some(attribution)) = (line(), line(), line()) else {
        return Err(GeoError::truncated());
    };
    let rows = lines
        .take(MAX_ROWS)
        .map(R::parse)
        .collect::<Option<Vec<_>>>()
        .ok_or_else(|| GeoError::damaged("one of its entries is invalid"))?;
    let about = About {
        name,
        built,
        attribution,
    };
    Ok((about, rows))
}

struct Ranges<'a> {
    data: &'a [u8],
    /// The two newest rows, newest last.
    recent: [Option<Option<usize>>; 2],
}

impl<'a> Ranges<'a> {
    fn new(data: &'a [u8]) -> Self {
        Self {
            data,
            recent: [None, None],
        }
    }

    /// Length and row of the next range. `Some(None)` at the end, `None` if
    /// the data is invalid.
    #[allow(clippy::type_complexity)]
    fn next(&mut self) -> Option<Option<(u128, Option<usize>)>> {
        let Some((&code, rest)) = self.data.split_first() else {
            return Some(None);
        };
        self.data = rest;
        let shift = u32::from(code & 0x7f);
        let factor = if code < 0x80 { 1 } else { self.varint()? };
        let length = factor.checked_mul(1u128 << shift).filter(|n| *n > 0)?;
        let row = match self.varint()? {
            0 => None,
            1 => self.recent[0]?,
            n => Some(usize::try_from(n - 2).ok()?),
        };
        self.recent = [self.recent[1], Some(row)];
        Some(Some((length, row)))
    }

    fn varint(&mut self) -> Option<u128> {
        let mut value = 0u128;
        for shift in (0..126).step_by(7) {
            let (&byte, rest) = self.data.split_first()?;
            self.data = rest;
            value |= u128::from(byte & 0x7f) << shift;
            if byte < 0x80 {
                return Some(value);
            }
        }
        None
    }
}

fn u32_at(bytes: &[u8], at: usize) -> Option<u32> {
    let bytes = bytes.get(at..at.checked_add(4)?)?;
    Some(u32::from_le_bytes(bytes.try_into().ok()?))
}

fn entry_at(index: &[u8], at: usize, wide: bool) -> Option<(u128, usize)> {
    if !wide {
        let first = u32_at(index, at)?;
        return Some((first.into(), u32_at(index, at + 4)? as usize));
    }
    let first = index.get(at..at.checked_add(16)?)?;
    let first = u128::from_le_bytes(first.try_into().ok()?);
    Some((first, u32_at(index, at + 16)? as usize))
}

/// Builds a file from ranges in ascending order. Used by the build tool and by
/// tests.
pub struct Builder<R> {
    rows: Vec<R>,
    v4: Vec<Range>,
    v6: Vec<Range>,
}

impl<R> Default for Builder<R> {
    fn default() -> Self {
        Self {
            rows: Vec::new(),
            v4: Vec::new(),
            v6: Vec::new(),
        }
    }
}

struct Range {
    start: u128,
    /// Last address, inclusive.
    end: u128,
    row: Option<u32>,
}

impl<R: Row> Builder<R> {
    /// Returns the number to use in [`Builder::range`].
    pub fn row(&mut self, row: R) -> u32 {
        self.rows.push(row);
        self.rows.len() as u32 - 1
    }

    /// Adds `start..=end`. Ranges must ascend and must not overlap. Holes are
    /// kept as "unknown"; neighbours with the same row are merged.
    pub fn range(&mut self, start: IpAddr, end: IpAddr, row: Option<u32>) -> Result<(), String> {
        let (list, start, end) = match (start, end) {
            (IpAddr::V4(a), IpAddr::V4(b)) => (
                &mut self.v4,
                u128::from(u32::from(a)),
                u128::from(u32::from(b)),
            ),
            (IpAddr::V6(a), IpAddr::V6(b)) => (&mut self.v6, u128::from(a), u128::from(b)),
            _ => return Err("a range mixes IPv4 and IPv6".into()),
        };
        if row.is_some() && end == u128::MAX {
            return Err("the last IPv6 address cannot have a row".into());
        }
        if end < start || list.last().is_some_and(|last| last.end >= start) {
            return Err(format!("range {start:x} is out of order"));
        }
        if let Some(last) = list.last_mut()
            && last.row == row
            && last.end + 1 == start
        {
            last.end = end;
            return Ok(());
        }
        list.push(Range { start, end, row });
        Ok(())
    }

    /// Ranges after merging: IPv4 and IPv6.
    pub fn counts(&self) -> (usize, usize) {
        (self.v4.len(), self.v6.len())
    }

    pub fn finish(self, about: &About) -> Vec<u8> {
        // The most used rows get the shortest codes.
        let mut uses: HashMap<u32, usize> = HashMap::new();
        for range in self.v4.iter().chain(&self.v6) {
            if let Some(row) = range.row {
                *uses.entry(row).or_default() += 1;
            }
        }
        let mut order: Vec<u32> = (0..self.rows.len() as u32).collect();
        order.sort_by_key(|n| (std::cmp::Reverse(uses.get(n).copied().unwrap_or(0)), *n));
        let mut rank = vec![0u32; order.len()];
        for (position, row) in order.iter().enumerate() {
            rank[*row as usize] = position as u32;
        }

        let mut text = format!("{}\n{}\n{}\n", about.name, about.built, about.attribution);
        for row in order {
            text += &self.rows[row as usize].line();
            text.push('\n');
        }
        let (v4_index, v4_data) = encode(&self.v4, &rank, false);
        let (v6_index, v6_data) = encode(&self.v6, &rank, true);

        let mut out = R::MAGIC.to_vec();
        for field in [
            VERSION as usize,
            text.len(),
            v4_index.len() / V4_ENTRY,
            v6_index.len() / V6_ENTRY,
            v4_data.len(),
            v6_data.len(),
        ] {
            out.extend((field as u32).to_le_bytes());
        }
        out.extend(text.as_bytes());
        for part in [v4_index, v6_index, v4_data, v6_data] {
            out.extend(part);
        }
        out
    }
}

fn encode(ranges: &[Range], rank: &[u32], wide: bool) -> (Vec<u8>, Vec<u8>) {
    let (mut index, mut data) = (Vec::new(), Vec::new());
    let mut recent = [None, None];
    let mut count = 0;
    let mut at = ranges.first().map_or(0, |range| range.start);
    let mut push = |start: u128, length: u128, row: Option<u32>| {
        if count % BLOCK == 0 {
            if wide {
                index.extend(start.to_le_bytes());
            } else {
                index.extend((start as u32).to_le_bytes());
            }
            index.extend((data.len() as u32).to_le_bytes());
            recent = [None, None];
        }
        count += 1;
        let shift = length.trailing_zeros();
        if length.is_power_of_two() {
            data.push(shift as u8);
        } else {
            data.push(0x80 | shift as u8);
            push_varint(&mut data, length >> shift);
        }
        let code = match row {
            None => 0,
            row if recent[0] == Some(row) => 1,
            Some(row) => u128::from(rank[row as usize]) + 2,
        };
        push_varint(&mut data, code);
        recent = [recent[1], Some(row)];
    };
    let known = ranges
        .iter()
        .rposition(|r| r.row.is_some())
        .map_or(0, |n| n + 1);
    for range in &ranges[..known] {
        if range.start > at {
            push(at, range.start - at, None);
        }
        push(range.start, range.end - range.start + 1, range.row);
        at = range.end + 1;
    }
    (index, data)
}

fn push_varint(out: &mut Vec<u8>, mut value: u128) {
    while value >= 0x80 {
        out.push(value as u8 | 0x80);
        value >>= 7;
    }
    out.push(value as u8);
}
