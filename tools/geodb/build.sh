#!/bin/bash
# Rebuilds the databases in assets/geo, and the country centres in
# crates/radar-core/src/geo/countries.tsv, from DB-IP Lite.
#
#   tools/geodb/build.sh                     downloads the sources (92 MB)
#   tools/geodb/build.sh CITY.gz ASN.gz      uses files downloaded before
#
# For another month, change the three values below. DB-IP shows the checksums on
# https://db-ip.com/db/download/ip-to-city-lite and .../ip-to-asn-lite. They are
# those of the unpacked CSV, not of the download. The same sources always give
# the same files.
set -euo pipefail

month=2026-12
city_sha1=34c215775b442c5e292d0fcf30444ba6aa3b9046
asn_sha1=a3c2ba998d20b803bdf49303ee37f67fd4220e84

[ $# -eq 0 ] || [ $# -eq 2 ] || {
  echo "Usage: tools/geodb/build.sh [CITY.csv.gz ASN.csv.gz]" >&2
  exit 2
}
here=$PWD
cd "$(dirname "$0")/../.."
# shellcheck source=scripts/lib.sh
. scripts/lib.sh
need_cargo

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
trap 'exit 130' INT TERM

# unpack KIND SHA1 [FILE]: puts the checked CSV at $work/KIND.csv
unpack() {
  local packed=${3:-}
  case "$packed" in
    "")
      packed="$work/$1.csv.gz"
      curl --fail --location --silent --show-error --output "$packed" \
        "https://download.db-ip.com/free/dbip-$1-lite-$month.csv.gz"
      ;;
    /*) ;;
    *) packed="$here/$packed" ;;
  esac
  [ -f "$packed" ] || die "There is no file $packed."
  gunzip -c "$packed" >"$work/$1.csv"
  local actual
  actual=$(shasum -a 1 "$work/$1.csv" | cut -d ' ' -f 1)
  [ "$actual" = "$2" ] || die "The $1 CSV has the checksum $actual instead of $2."
}
unpack city "$city_sha1" "${1:-}"
unpack asn "$asn_sha1" "${2:-}"

# The tools check every row, so nothing here changes unless all of it is right.
cp crates/radar-core/src/geo/countries.tsv "$work/countries.tsv"
cargo run --quiet --locked --release -p radar-core --example build_geodb -- \
  "$month" "$work/radar-geo.bin" "$work/countries.tsv" <"$work/city.csv"
cargo run --quiet --locked --release -p radar-core --example build_companies -- \
  "$month" "$work/radar-companies.bin" tools/geodb/companies.tsv <"$work/asn.csv"
mv "$work/radar-geo.bin" "$work/radar-companies.bin" assets/geo/
mv "$work/countries.tsv" crates/radar-core/src/geo/countries.tsv
shasum -a 256 assets/geo/*.bin
