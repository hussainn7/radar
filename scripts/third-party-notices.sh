#!/bin/bash
# Writes the licences of everything that ships inside Radar.app.
#
#   scripts/third-party-notices.sh THIRD_PARTY_NOTICES.md
#   scripts/third-party-notices.sh --check THIRD_PARTY_NOTICES.md
#
# Fails if a dependency has an unknown or copyleft licence that is not listed
# with a reason in packaging/licence-exceptions.txt. With --check it compares
# instead of writing.
set -euo pipefail

check=no
if [ "${1:-}" = --check ]; then
  check=yes
  shift
fi
[ $# -eq 1 ] || {
  echo "Usage: scripts/third-party-notices.sh [--check] FILE" >&2
  exit 2
}
case $1 in
  /*) output=$1 ;;
  *) output=$PWD/$1 ;;
esac
cd "$(dirname "$0")/.."
# shellcheck source=scripts/lib.sh
. scripts/lib.sh
need_cargo

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# Crates compiled into the app. Procedural macros run at build time only.
cargo tree --quiet --locked -p radar-app -e normal,no-proc-macro \
  --target aarch64-apple-darwin --prefix none --format '{p}' >"$work/crates"
cargo metadata --quiet --locked --format-version 1 >"$work/metadata.json"
# The source maps name every module that ended up in the page.
npx --no-install vite build --logLevel error --sourcemap --emptyOutDir --outDir "$work/page"

node scripts/third-party-notices.mjs \
  "$work/crates" "$work/metadata.json" "$work/page" >"$work/notices.md"

if [ "$check" = no ]; then
  cp "$work/notices.md" "$output"
elif ! cmp -s "$work/notices.md" "$output"; then
  diff "$output" "$work/notices.md" | head -20 >&2 || true
  die "$output is out of date. Run: scripts/third-party-notices.sh THIRD_PARTY_NOTICES.md"
fi
