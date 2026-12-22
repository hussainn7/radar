# Bundled location database

`radar-geo.bin` maps IP addresses to a country and, where known, its first-level
region. Radar reads it from disk and never asks a server.

## Source and licence

[IP Geolocation by DB-IP](https://db-ip.com), database **IP to City Lite**, month
**2026-12**, from <https://db-ip.com/db/download/ip-to-city-lite>.

DB-IP Lite is licensed under the
[Creative Commons Attribution 4.0 International licence](https://creativecommons.org/licenses/by/4.0/)
and asks for a visible link with the text "IP Geolocation by DB-IP". The licence
of this file is the same; it is not covered by Radar's MIT licence. DB-IP does
not endorse Radar, and the data comes without warranty.

## What was changed

- City, continent and the coordinates of single ranges were dropped. A range has
  one of 3,932 areas: a region of a country, or a country where the source names
  no region (47 areas; `[no Name]` counts as none).
- Each area has one point. It is the source coordinate nearest to the geometric
  median of the area, after thinning the area to one coordinate per half degree
  so that a large city does not decide alone. It has two decimals.
- Ranges without a location stay without one: reserved space (`ZZ`), rows at
  0, 0, and IPv6 outside `2000::/3`. The source places `fec0::` and everything
  above in a Swiss village, although nothing there is routed.
- Neighbouring ranges of one area were joined, which leaves 2,090,319 ranges for
  IPv4 and 2,098,677 for IPv6.
- The format is Radar's own. It is described in
  [`format.rs`](../../crates/radar-core/src/geo/format.rs).

Country names are not from DB-IP. They are the English names of the Unicode CLDR,
some shortened, in [`countries.tsv`](../../crates/radar-core/src/geo/countries.tsv).
The coordinates in that table are computed from the source like those above.

## Rebuild

```sh
tools/geodb/build.sh
```

It downloads the source, compares its checksum, builds the file, looks up both
ends of all 7,524,275 source rows in the result, and only then replaces the files
in the repository. See [`tools/geodb`](../../tools/geodb/README.md) for a newer
month.

| File | Bytes | Checksum |
| --- | --- | --- |
| `dbip-city-lite-2026-12.csv`, unpacked | | SHA-1 `34c215775b442c5e292d0fcf30444ba6aa3b9046`, as published by DB-IP |
| `radar-geo.bin` | 11,027,158 | SHA-256 `943c65d3076fe4a20cfffa4061fce4cfd83d43b033275f62a2ecdbb4211f497a` |

What the locations can and cannot say is in
[`docs/DATA.md`](../../docs/DATA.md#places).
