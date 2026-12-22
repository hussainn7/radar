use std::sync::LazyLock;

/// ISO 3166 code, English short name, latitude and longitude of the point
/// that stands for the country. Written by `tools/geodb/build.sh`.
const TABLE: &str = include_str!("countries.tsv");

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Country {
    pub code: &'static str,
    pub name: &'static str,
    pub lat: f64,
    pub lon: f64,
}

static COUNTRIES: LazyLock<Vec<Country>> = LazyLock::new(|| {
    TABLE
        .lines()
        .filter_map(|line| {
            let mut fields = line.split('\t');
            Some(Country {
                code: fields.next()?,
                name: fields.next()?,
                lat: fields.next()?.parse().ok()?,
                lon: fields.next()?.parse().ok()?,
            })
        })
        .collect()
});

pub fn country(code: &str) -> Option<&'static Country> {
    let list = &*COUNTRIES;
    let at = list.binary_search_by(|c| c.code.cmp(code)).ok()?;
    Some(&list[at])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_table_is_complete_and_sorted() {
        assert_eq!(COUNTRIES.len(), TABLE.lines().count());
        assert!(COUNTRIES.is_sorted_by(|a, b| a.code < b.code));
        for c in COUNTRIES.iter() {
            assert!(c.code.len() == 2 && !c.name.is_empty(), "{c:?}");
            assert!(crate::geo::valid_position(c.lat, c.lon), "{c:?}");
        }
        assert_eq!(country("IE").map(|c| c.name), Some("Ireland"));
        assert_eq!(country("ZZ"), None);
    }
}
