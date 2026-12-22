# Building the location and company databases

```sh
tools/geodb/build.sh                  # downloads the sources, 92 MB
tools/geodb/build.sh CITY.gz ASN.gz   # uses files you have
```

It needs Rust and about 1 GB of free disk space, and takes under a minute after the
download. The work is done by
[`build_geodb.rs`](../../crates/radar-core/examples/build_geodb.rs) and
[`build_companies.rs`](../../crates/radar-core/examples/build_companies.rs).

To move to a newer month:

1. Set `month` and the two checksums at the top of `build.sh`. They are on
   <https://db-ip.com/db/download/ip-to-city-lite> and
   <https://db-ip.com/db/download/ip-to-asn-lite>, for the unpacked CSV.
2. Run it. If the source has a country that Radar does not know, it stops and
   changes nothing; add the code and an English name to
   `crates/radar-core/src/geo/countries.tsv`, in order of the codes, and run it
   again. The coordinates are filled in.
   It also prints names in `companies.tsv` that the source no longer has.
3. Update the month, the counts and the checksums in `assets/geo/README.md`.
4. Try it: `cargo run -p radar-core --example geo_lookup -- assets/geo/radar-geo.bin 192.175.48.1`

DB-IP keeps old months for a limited time only. The built file is therefore in
the repository, and not made during a build.
