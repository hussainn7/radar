#!/bin/bash
# Samples processor time and memory of a running Radar, its nettop and its
# WebKit helpers, then prints percentiles and growth as Markdown.
#
#   scripts/soak.sh [-m MINUTES] [-i SECONDS] [-p PID] [-o RAW.tsv]
#
# Start Radar with `open`, not from a terminal: only then does macOS know which
# WebKit helpers belong to it.
set -euo pipefail
cd "$(dirname "$0")/.."
# shellcheck source=scripts/lib.sh
. scripts/lib.sh

minutes=60 interval=5 pid="" raw=""
while getopts m:i:p:o: option; do
  case $option in
    m) minutes=$OPTARG ;;
    i) interval=$OPTARG ;;
    p) pid=$OPTARG ;;
    o) raw=$OPTARG ;;
    *) exit 2 ;;
  esac
done
case "$minutes$interval" in *[!0-9]*) die "Minutes and seconds are whole numbers." ;; esac
[ "$interval" -gt 0 ] || die "The interval must be at least one second."

need_cargo
helper=$(process_helper)
pid=$(radar_pid "$pid")
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
[ -n "$raw" ] || raw="$work/raw.tsv"
: >"$raw"

grep -q "com.apple.WebKit" <<<"$("$helper" tree "$pid")" ||
  echo "Warning: no WebKit helper was found, so the totals leave them out. Was Radar started with open?" >&2

warn_if_busy
echo "### Soak"
echo
echo "- $(date '+%Y-%m-%d %H:%M'), $minutes min, one reading every $interval s"
describe_machine
echo

stopped=no
trap 'stopped=yes' INT
end=$(($(date +%s) + minutes * 60))
while [ "$(date +%s)" -lt "$end" ] && [ "$stopped" = no ]; do
  if ! kill -0 "$pid" 2>/dev/null; then
    echo "Radar ended during the measurement." >&2
    break
  fi
  "$helper" tree "$pid" >>"$raw" || true
  sleep "$interval" || true
done
trap - INT

awk -F'\t' '
  function role(name) {
    if (name == "nettop") return "nettop"
    if (name ~ /WebContent/) return "WebKit page"
    if (name ~ /GPU/) return "WebKit graphics"
    if (name ~ /Networking/) return "WebKit networking"
    if (name == "radar") return "Radar"
    return name
  }
  function add(who, cpu, rss, footprint) {
    if (!(who in known)) { known[who] = 1; order[++roles] = who }
    cpus[who, n] += cpu; rsss[who, n] += rss; footprints[who, n] += footprint
  }
  {
    if ($1 != at) { before = at; at = $1; n++ }
    # The first reading of a process has nothing to compare with.
    cpu = ($2 in last) && last_at[$2] == before ? ($3 - last[$2]) * 100 / (at - before) : 0
    last[$2] = $3; last_at[$2] = at
    add(role($6), cpu, $4, $5)
    add("Total", cpu, $4, $5)
  }
  function sort(a, count,    i, j, v) {
    for (i = 2; i <= count; i++) {
      v = a[i]
      for (j = i - 1; j > 0 && a[j] > v; j--) a[j + 1] = a[j]
      a[j + 1] = v
    }
  }
  function at_share(a, count, share,    i) {
    i = int(count * share + 0.999999)
    return a[i < 1 ? 1 : i]
  }
  function row(who,    i, k, tenth, first, final, c, r, f) {
    # Reading 1 only starts the processor time.
    for (i = 2; i <= n; i++) {
      c[i - 1] = cpus[who, i] + 0
      r[i - 1] = rsss[who, i] / 1024
      f[i - 1] = footprints[who, i] / 1024
    }
    k = n - 1
    tenth = int(k / 10); if (tenth < 1) tenth = 1
    for (i = 1; i <= tenth; i++) { first += f[i]; final += f[k - i + 1] }
    first /= tenth; final /= tenth
    sort(c, k); sort(r, k); sort(f, k)
    printf "| %s | %.1f / %.1f / %.1f | %.0f / %.0f | %.0f / %.0f | %+.1f |\n", who,
      at_share(c, k, 0.5), at_share(c, k, 0.95), c[k],
      at_share(r, k, 0.5), r[k], at_share(f, k, 0.5), f[k], final - first
  }
  END {
    if (n < 3) { print "Too few readings to say anything."; exit 1 }
    print "| Process | CPU % p50 / p95 / max | Resident MB p50 / max | Footprint MB p50 / max | Footprint growth MB |"
    print "| --- | --- | --- | --- | --- |"
    for (i = 1; i <= roles; i++) if (order[i] != "Total") row(order[i])
    row("Total")
    print ""
    printf "%d readings. 100 %% is one core. Growth compares the mean of the last tenth with that of the first.\n", n
    print "Resident memory counts pages shared between processes more than once, footprint does not."
  }
' "$raw"
