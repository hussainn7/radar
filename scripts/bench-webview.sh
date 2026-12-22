#!/bin/bash
# Measures frame times and memory of the real interface in the packaged webview.
# Uses synthetic load only. Keep the window visible and do not touch the Mac.
#   scripts/bench-webview.sh [sockets]
set -euo pipefail
cd "$(dirname "$0")/.."
sockets=${1:-10000}
target=target-bench
out=$(mktemp -t radar-bench)
trap 'rm -f "$out"' EXIT

command -v cargo >/dev/null 2>&1 || . "$HOME/.cargo/env"
VITE_BENCH=1 CARGO_TARGET_DIR=$target npx tauri build --no-bundle --features bench
RADAR_BENCH_SOCKETS=$sockets "$target/release/radar" >"$out" &
app=$!
for _ in $(seq 1 120); do
  grep -q '^bench "done"' "$out" && break
  kill -0 "$app" 2>/dev/null || break
  sleep 1
done
echo "sockets: $sockets · $(sysctl -n machdep.cpu.brand_string) · macOS $(sw_vers -productVersion)"
echo "native process RSS: $(ps -o rss= -p "$app" | awk '{printf "%.0f MB", $1 / 1024}')"
grep '^bench {' "$out" || true
kill "$app"
wait "$app" 2>/dev/null || true
# The interface was built for measuring. Do not leave it where a release build
# could pick it up.
rm -rf dist
