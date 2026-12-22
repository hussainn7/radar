#!/bin/bash
# Measures how long Radar takes to build and prints a Markdown table.
#
#   scripts/build-timings.sh          clean build, then five edits (minutes)
#   scripts/build-timings.sh --quick  one edit of radar-core only (seconds)
#
# Everything happens in a temporary copy with its own target directory. The
# source files here are never edited, so an interrupt leaves nothing to repair.
# The report of `cargo build --timings` is kept in target/build-timings.
set -euo pipefail
cd "$(dirname "$0")/.."
# shellcheck source=scripts/lib.sh
. scripts/lib.sh

edits=5 quick=no
case "${1:-}" in
  "") ;;
  --quick) quick=yes edits=1 ;;
  *) die "Usage: scripts/build-timings.sh [--quick]" ;;
esac
root=$PWD
edited=crates/radar-core/src/engine.rs

need_cargo
if [ "$quick" = no ] && [ ! -f dist/index.html ]; then
  npm run --silent build >&2
fi

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
trap 'exit 130' INT TERM
copy="$work/radar"
git ls-files -z --cached --others --exclude-standard |
  while IFS= read -r -d '' file; do
    [ -f "$file" ] || continue
    mkdir -p "$copy/$(dirname "$file")"
    cp -p "$file" "$copy/$file"
  done
# Built, not tracked, and needed by the app's build script.
for extra in dist THIRD_PARTY_NOTICES.md assets/geo; do
  if [ -e "$extra" ] && [ ! -e "$copy/$extra" ]; then
    mkdir -p "$copy/$(dirname "$extra")"
    cp -Rp "$extra" "$copy/$extra"
  fi
done
cd "$copy"
export CARGO_TARGET_DIR="$work/target"
unset RUSTC_WRAPPER CARGO_BUILD_RUSTC_WRAPPER # A compiler cache would hide the work.

# Downloads are not part of the measurement.
cargo fetch --quiet --locked --target aarch64-apple-darwin

# Prints the seconds a command took. Shows its output only if it fails.
seconds() {
  local took
  if ! took=$({
    TIMEFORMAT=%3R
    time "$@" >"$work/log" 2>&1
  } 2>&1); then
    cat "$work/log" >&2
    die "Failed: $*"
  fi
  printf '%s\n' "$took"
}

# A change of the public interface, so every dependent crate is checked again.
edit() {
  cp -p "$root/$edited" "$edited"
  printf '\n#[doc(hidden)]\npub fn build_timing_probe() -> u32 {\n    %s\n}\n' "$1" >>"$edited"
  touch "$edited"
}

# Median and range of the numbers on stdin.
summary() {
  sort -n | awk '{ v[NR] = $1 } END {
    m = NR % 2 ? v[(NR + 1) / 2] : (v[NR / 2] + v[NR / 2 + 1]) / 2
    printf "%.2f s | %.2f to %.2f s | %d", m, v[1], v[NR], NR
  }'
}

# row TITLE COMMAND...: warms up, then times the command after each edit.
row() {
  local title=$1 number=0
  shift
  "$@" >"$work/log" 2>&1 || {
    cat "$work/log" >&2
    die "Failed: $*"
  }
  : >"$work/times"
  while [ "$number" -lt "$edits" ]; do
    number=$((number + 1))
    # Different from every edit before, also those of other rows.
    probe=$((probe + 1))
    edit "$probe"
    seconds "$@" >>"$work/times"
  done
  printf '| %s | %s |\n' "$title" "$(summary <"$work/times")"
}
probe=0

warn_if_busy
echo "### Build times"
echo
echo "- $(date '+%Y-%m-%d %H:%M'), commit $(git -C "$root" rev-parse --short HEAD 2>/dev/null || echo none)$(git -C "$root" diff --quiet HEAD 2>/dev/null || echo ' with local changes')"
describe_machine
echo "- $(rustc --version); $(cargo --version)"
echo "- node $(node --version 2>/dev/null || echo 'not installed'); $(cc --version | head -1)"
echo "- edited file: \`$edited\`"
echo
echo "| Build | Median | Range | Runs |"
echo "| --- | --- | --- | --- |"
if [ "$quick" = no ]; then
  clean=$(seconds cargo build --locked -p radar-app --timings)
  # shellcheck disable=SC2016
  printf '| Clean `cargo build -p radar-app` | %.2f s | | 1 |\n' "$clean"
  mkdir -p "$root/target/build-timings"
  cp "$CARGO_TARGET_DIR"/cargo-timings/cargo-timing.html "$root/target/build-timings/"
fi
# shellcheck disable=SC2016 # Backticks are Markdown.
row 'Edit, then `cargo check -p radar-core`' cargo check --locked -p radar-core
if [ "$quick" = no ]; then
  # shellcheck disable=SC2016
  row 'Edit, then `cargo build -p radar-app`' cargo build --locked -p radar-app
  echo
  echo "What the clean build spent its time on: \`target/build-timings/cargo-timing.html\`"
fi
