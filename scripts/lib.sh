# shellcheck shell=bash
# Shared by the scripts next to it. Works with the bash 3.2 of macOS.

die() {
  printf '%s\n' "$1" >&2
  exit 1
}

# Makes cargo available in shells that did not read ~/.cargo/env.
need_cargo() {
  if ! command -v cargo >/dev/null 2>&1 && [ -f "$HOME/.cargo/env" ]; then
    # shellcheck source=/dev/null
    . "$HOME/.cargo/env"
  fi
  command -v cargo >/dev/null 2>&1 || die "cargo is not installed."
}

# Builds the helper that lists an app with its WebKit processes and prints its
# path. Run it as: "$(process_helper)" tree PID
process_helper() {
  cargo build --quiet --locked -p radar-verify --bin radar-verify-helper >&2
  printf '%s\n' "${CARGO_TARGET_DIR:-target}/debug/radar-verify-helper"
}

# The PID given, or that of the only running Radar.
radar_pid() {
  local pid="${1:-}"
  if [ -z "$pid" ]; then
    pid=$(pgrep -x radar || true)
    [ -n "$pid" ] || die "Radar is not running. Start it with: open -n path/to/Radar.app"
    [ "$(printf '%s\n' "$pid" | wc -l)" -eq 1 ] ||
      die "More than one Radar is running. Pass one PID with -p."
  fi
  kill -0 "$pid" 2>/dev/null || die "There is no process $pid."
  printf '%s\n' "$pid"
}

# Hardware and system, one Markdown list item each.
describe_machine() {
  printf -- '- %s, %s cores, %s GB\n' \
    "$(sysctl -n machdep.cpu.brand_string)" "$(sysctl -n hw.ncpu)" \
    "$(($(sysctl -n hw.memsize) / 1073741824))"
  printf -- '- macOS %s (%s), %s\n' \
    "$(sw_vers -productVersion)" "$(sw_vers -buildVersion)" \
    "$(pmset -g batt | sed -n "s/^Now drawing from '\(.*\)'.*/\1/p")"
  printf -- '- load average at the start: %s\n' \
    "$(sysctl -n vm.loadavg | tr -d '{}' | sed 's/^ *//;s/ *$//')"
}

# Other work on this Mac makes timings meaningless.
warn_if_busy() {
  local load cores
  load=$(sysctl -n vm.loadavg | awk '{ print int($2) }')
  cores=$(sysctl -n hw.ncpu)
  if [ "$load" -ge $((cores / 2)) ]; then
    echo "Warning: the load average is $load on $cores cores. Close other work and measure again." >&2
  fi
}
