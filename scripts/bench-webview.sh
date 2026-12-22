#!/bin/bash
# Measures frame times and memory of the real interface in the packaged webview.
# Uses synthetic load only. The window comes to the front: keep it visible and
# do not touch the Mac, because a covered window draws nothing.
#   scripts/bench-webview.sh [sockets]
set -euo pipefail
cd "$(dirname "$0")/.."
sockets=${1:-10000}
target=$PWD/target-bench
bundle=$target/release/bundle/macos/Radar.app
out=$(mktemp -t radar-bench)
app=
finish() {
  [ -z "$app" ] || kill "$app" 2>/dev/null || true
  rm -f "$out"
  # The interface was built for measuring. A release must not pick it up.
  rm -rf dist
}
trap finish EXIT

command -v cargo >/dev/null 2>&1 || . "$HOME/.cargo/env"
VITE_BENCH=1 CARGO_TARGET_DIR=$target npx tauri build --bundles app --features bench
open -n --env "RADAR_BENCH_SOCKETS=$sockets" --stdout "$out" "$bundle"
for _ in $(seq 1 120); do
  app=$(pgrep -f "^$bundle/Contents/MacOS/radar" || true)
  grep -q '^bench "done"' "$out" && break
  sleep 1
done
echo "sockets: $sockets · $(sysctl -n machdep.cpu.brand_string) · macOS $(sw_vers -productVersion)"
echo "load average: $(sysctl -n vm.loadavg)"
[ -z "$app" ] || echo "native process RSS: $(ps -o rss= -p "$app" | awk '{printf "%.0f MB", $1 / 1024}')"
grep '^bench {' "$out" || echo "nothing was reported"
