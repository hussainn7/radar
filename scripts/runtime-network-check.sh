#!/bin/bash
# Looks for internet sockets opened by a running Radar, its nettop and its
# WebKit helpers. Fails if one of them is not limited to this Mac.
#
#   scripts/runtime-network-check.sh [-s SECONDS] [-p PID]
#
# Needs no privileges. It looks about once a second, so a socket that lives
# shorter than that can be missed. docs/PRIVACY.md describes a stricter manual test.
set -euo pipefail
cd "$(dirname "$0")/.."
# shellcheck source=scripts/lib.sh
. scripts/lib.sh

seconds=60 pid=""
while getopts s:p: option; do
  case $option in
    s) seconds=$OPTARG ;;
    p) pid=$OPTARG ;;
    *) exit 2 ;;
  esac
done

need_cargo
helper=$(process_helper)
pid=$(radar_pid "$pid")
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
touch "$work/found" "$work/processes"

looks=0
end=$(($(date +%s) + seconds))
while [ "$(date +%s)" -lt "$end" ]; do
  kill -0 "$pid" 2>/dev/null || die "Radar ended during the check."
  "$helper" tree "$pid" >"$work/tree"
  cut -f2,6 "$work/tree" >>"$work/processes"
  pids=$(cut -f2 "$work/tree" | paste -sd, -)
  # lsof reports 1 when there is nothing to list.
  /usr/sbin/lsof -nP -a -i -p "$pids" -F pcPn 2>/dev/null >>"$work/found" || true
  looks=$((looks + 1))
  sleep 0.5
done

echo "Looked $looks times in $seconds s at:"
sort -u "$work/processes" | sed 's/^/  /'
# Output of -F: p<pid>, c<command>, f<descriptor>, P<protocol>, n<addresses>
awk '
  /^p/ { pid = substr($0, 2) }
  /^c/ { command = substr($0, 2) }
  /^P/ { protocol = substr($0, 2) }
  /^n/ { print command " (" pid ") " protocol " " substr($0, 2) }
' "$work/found" | sort -u >"$work/sockets"
if [ -s "$work/sockets" ]; then
  echo "Internet sockets:"
  sed 's/^/  /' "$work/sockets"
  # Both ends must be this Mac: 127.x.x.x or [::1], also when only listening.
  awk '
    {
      count = split($NF, ends, "->")
      for (i = 1; i <= count; i++) if (ends[i] !~ /^(127\.[0-9.]+|\[::1\]):/) bad = 1
    }
    END { exit bad }
  ' "$work/sockets" || die "FAILED: at least one reaches beyond this Mac."
  echo "All of them stay on this Mac."
else
  echo "None of them had an internet socket."
fi
grep -q "com.apple.WebKit" "$work/processes" ||
  die "No WebKit helper was found, so this proves nothing about the page. Start Radar with open."

