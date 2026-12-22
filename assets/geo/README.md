# Bundled databases

`radar-geo.bin` maps IP addresses to a country and, where known, its first-level
region. `radar-companies.bin` maps them to the organisation that runs the network.
Radar reads both from disk and never asks a server.

## Source and licence

[IP Geolocation by DB-IP](https://db-ip.com), databases **IP to City Lite** and
**IP to ASN Lite**, month **2026-12**, from
<https://db-ip.com/db/download/ip-to-city-lite> and
<https://db-ip.com/db/download/ip-to-asn-lite>.

DB-IP Lite is licensed under the
[Creative Commons Attribution 4.0 International licence](https://creativecommons.org/licenses/by/4.0/)
and asks for a visible link with the text "IP Geolocation by DB-IP". The licence
of these files is the same; they are not covered by Radar's MIT licence. DB-IP does
not endorse Radar, and the data comes without warranty.

## What was changed

In the companies:

- The AS numbers were dropped. Legal forms such as "Inc." were removed from the
  names, and names in capitals were rewritten.
- About 70 registered names became familiar ones, listed in
  [`companies.tsv`](../../tools/geodb/companies.tsv).
- Neighbouring ranges of one company were joined, which leaves 366,810 ranges for
  IPv4 and 63,107 for IPv6.

In the locations:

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

It downloads the sources, compares their checksums, builds the files, looks up both
ends of all 7,524,275 and 489,858 source rows in the results, and only then replaces
the files in the repository. See [`tools/geodb`](../../tools/geodb/README.md) for a newer
month.

| File | Bytes | Checksum |
| --- | --- | --- |
| `dbip-city-lite-2026-12.csv`, unpacked | | SHA-1 `34c215775b442c5e292d0fcf30444ba6aa3b9046`, as published by DB-IP |
| `dbip-asn-lite-2026-12.csv`, unpacked | | SHA-1 `a3c2ba998d20b803bdf49303ee37f67fd4220e84`, as published by DB-IP |
| `radar-companies.bin` | 3,361,174 | SHA-256 `9a46a739e3c5c5f5afd60cc23de2efc6652c6a3886528e46af96ada8b1f0b5ad` |
| `radar-geo.bin` | 11,027,158 | SHA-256 `943c65d3076fe4a20cfffa4061fce4cfd83d43b033275f62a2ecdbb4211f497a` |

What the locations can and cannot say is in
[`docs/DATA.md`](../../docs/DATA.md#places).
