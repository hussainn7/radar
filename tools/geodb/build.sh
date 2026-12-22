#!/bin/bash
# Rebuilds assets/geo/radar-geo.bin and the country centres in
# crates/radar-core/src/geo/countries.tsv from DB-IP City Lite.
#
#   tools/geodb/build.sh            downloads the source (85 MB)
#   tools/geodb/build.sh FILE.gz    uses a file that was downloaded before
#
# For another month, change the two values below. DB-IP shows the checksum on
# https://db-ip.com/db/download/ip-to-city-lite. It is that of the unpacked
# CSV, not of the download. The same source always gives the same files.
set -euo pipefail

month=2026-12
sha1=34c215775b442c5e292d0fcf30444ba6aa3b9046

source=${1:-}
case "$source" in
  "" | /*) ;;
  *) source="$PWD/$source" ;;
esac
cd "$(dirname "$0")/../.."
# shellcheck source=scripts/lib.sh
. scripts/lib.sh
[ $# -le 1 ] || die "Usage: tools/geodb/build.sh [FILE.csv.gz]"
[ -z "$source" ] || [ -f "$source" ] || die "There is no file $source."
need_cargo

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
trap 'exit 130' INT TERM

if [ -z "$source" ]; then
  source="$work/source.csv.gz"
  curl --fail --location --silent --show-error --output "$source" \
    "https://download.db-ip.com/free/dbip-city-lite-$month.csv.gz"
fi
gunzip -c "$source" >"$work/source.csv"
actual=$(shasum -a 1 "$work/source.csv" | cut -d ' ' -f 1)
[ "$actual" = "$sha1" ] || die "The CSV has the checksum $actual instead of $sha1."

# The tool checks every row, so nothing here changes unless all of it is right.
cp crates/radar-core/src/geo/countries.tsv "$work/countries.tsv"
cargo run --quiet --locked --release -p radar-core --example build_geodb -- \
  "$month" "$work/radar-geo.bin" "$work/countries.tsv" <"$work/source.csv"
mv "$work/radar-geo.bin" assets/geo/radar-geo.bin
mv "$work/countries.tsv" crates/radar-core/src/geo/countries.tsv
shasum -a 256 assets/geo/radar-geo.bin
