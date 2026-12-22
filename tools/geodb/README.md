# Building the location database

```sh
tools/geodb/build.sh                                 # downloads the source, 85 MB
tools/geodb/build.sh dbip-city-lite-2026-12.csv.gz   # uses a file you have
```

It needs Rust and about 1 GB of free disk space, and takes under a minute after the
download. The work is done by
[`build_geodb.rs`](../../crates/radar-core/examples/build_geodb.rs).

To move to a newer month:

1. Set `month` and `sha1` at the top of `build.sh`. The checksum is on
   <https://db-ip.com/db/download/ip-to-city-lite>, for the unpacked CSV.
2. Run it. If the source has a country that Radar does not know, it stops and
   changes nothing; add the code and an English name to
   `crates/radar-core/src/geo/countries.tsv`, in order of the codes, and run it
   again. The coordinates are filled in.
3. Update the month, the counts and the checksums in `assets/geo/README.md`.
4. Try it: `cargo run -p radar-core --example geo_lookup -- assets/geo/radar-geo.bin 192.175.48.1`

DB-IP keeps old months for a limited time only. The built file is therefore in
the repository, and not made during a build.
