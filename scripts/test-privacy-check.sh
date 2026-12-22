#!/bin/bash
# Proves that every check in privacy-check.sh can fail: breaks one thing at a
# time in a copy of the repository and expects that check to notice. Others may
# notice too: a remote window is also an address that is not allowed.
set -euo pipefail
cd "$(dirname "$0")/.."

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
copy="$work/a copy" # The space is on purpose.
mkdir -p "$copy" "$work/bin"
git ls-files -z --cached --others --exclude-standard |
  while IFS= read -r -d '' file; do
    [ -f "$file" ] || continue
    mkdir -p "$copy/$(dirname "$file")"
    cp "$file" "$copy/$file"
  done
cd "$copy"
git init -q
# A page of our own, so the result does not depend on a build.
mkdir -p dist/assets
echo '<script type="module" src="/assets/index.js"></script>' >dist/index.html
# With the end of Vite's preload helper, which is excused.
# shellcheck disable=SC2016 # The backticks are JavaScript.
preload='r.credentials=c?`omit`:`same-origin`,r);fetch(e.href,n)}})();'
echo "console.log('https://svelte.dev/e/x');$preload" >dist/assets/index.js
# `cargo tree` is replaced to keep this fast and to add a crate without a
# matching lockfile.
# shellcheck disable=SC2016 # Expanded by the script that is written.
printf '#!/bin/sh\necho "tauri v2.0.0"\necho "${EXTRA_CRATE:-serde v1.0.0}"\n' >"$work/bin/cargo"
chmod +x "$work/bin/cargo"
export PATH="$work/bin:$PATH"

run() { /bin/bash scripts/privacy-check.sh --require-bundle >"$work/out" 2>&1; }

if ! run; then
  echo "The unchanged copy already fails:"
  cat "$work/out"
  exit 1
fi

count=0
# expect NAME-OF-CHECK FILE TEXT: appends TEXT to FILE.
expect() {
  local existed=no
  [ -f "$2" ] && existed=yes && cp "$2" "$work/saved"
  mkdir -p "$(dirname "$2")"
  printf '%s\n' "$3" >>"$2"
  judge "$1" "$2: $3"
  if [ "$existed" = yes ]; then cp "$work/saved" "$2"; else rm "$2"; fi
}

# expect_config NAME-OF-CHECK FILE JAVASCRIPT: edits the JSON in FILE as `c`.
expect_config() {
  cp "$2" "$work/saved"
  node -e '
    const fs = require("node:fs");
    const [file, code] = process.argv.slice(1);
    const c = JSON.parse(fs.readFileSync(file, "utf8"));
    new Function("c", code)(c);
    fs.writeFileSync(file, JSON.stringify(c));
  ' "$2" "$3"
  judge "$1" "$2: $3"
  cp "$work/saved" "$2"
}

judge() {
  count=$((count + 1))
  if run; then
    echo "NOT NOTICED: $2"
    exit 1
  fi
  if ! grep -qxF "FAIL  $1" "$work/out"; then
    echo "WRONG CHECK for: $2"
    cat "$work/out"
    exit 1
  fi
}

address="no address outside scripts/privacy-allowed-urls.txt"
api="no network API"
expect "$address" src/a.ts 'const a = "https://collect.example.net/v1";'
expect "$address" crates/radar-core/src/a.rs '// wss://collect.example.net'
expect "$address" src/a.ts 'const a = "https://svelte.dev.example.net/";'
expect "$address" dist/assets/a.js 'a("https://collect.example.net/v1")'
expect "no element or style that loads from another host" src/a.svelte '<img src="//cdn.example.net/a.png" />'
expect "$api in the interface" src/a.ts 'await fetch(path);'
expect "$api in the interface" src/a.ts 'new XMLHttpRequest();'
expect "$api in the interface" src/a.ts 'navigator.sendBeacon(path);'
expect "$api in the interface" src/a.ts 'new WebSocket(path);'
expect "$api" dist/assets/a.js 'x();fetch(e.href,n)'
expect "$api" dist/assets/a.js "${preload}fetch(e.url)"
expect "no frame, window or navigation to another page" src/a.ts 'location.href = target;'
expect "no frame, window or navigation to another page" src/a.ts 'window.open(target);'
expect "no analytics or crash reporting" src/a.ts 'import * as Sentry from "@sentry/browser";'
expect "no analytics or crash reporting" dist/assets/a.js 'posthog.init()'
expect "no socket or name lookup in Rust code" crates/radar-core/src/a.rs 'use std::net::TcpStream;'
expect "no socket or name lookup in Rust code" crates/radar-collector/src/probe.rs 'UdpSocket::bind(("0.0.0.0", 0))'
expect "no program started except the collector's" crates/radar-core/src/a.rs 'Command::new("sh")'
expect "no system call that opens an address or an app" src-tauri/src/a.rs 'NSWorkspace::sharedWorkspace().openURL(&url);'
expect "the collector's program is /usr/bin/nettop" crates/radar-collector/src/a.rs 'const PROGRAM: &str = "/bin/sh";'
command="no command takes a path, an address or a program"
expect "$command" src-tauri/src/a.rs '#[tauri::command] pub fn read(path: String) {}'
expect "$command" src-tauri/src/a.rs '#[tauri::command] async fn app_icon(app_id: String, size: u64, file: PathBuf) {}'
expect "no Tauri plugin except the native file dialog" src-tauri/src/a.rs 'builder.plugin(tauri_plugin_shell::init())'
expect "no element that loads from another host" dist/a.html '<script src="//cdn.example.net/a.js"></script>'
# Put together here so that the check does not find them in this file.
who=kim
expect "no home directory" docs/a.md "See /Users/$who/Library."
expect "no email address" docs/a.md "Write to somebody@$who.test."
expect "no capture, database, key or environment file" docs/a.pcap 'x'

grants="configuration and capabilities grant nothing beyond Radar's own commands"
config=src-tauri/tauri.conf.json
capability=$(git ls-files --others --cached src-tauri/capabilities | head -1)
expect_config "$grants" "$config" 'c.app.security.csp = null'
expect_config "$grants" "$config" 'c.app.security.csp = "default-src *"'
expect_config "$grants" "$config" 'c.app.security.csp["connect-src"] += " https:"'
expect_config "$grants" "$config" 'c.app.security.csp["script-src"] += " '\''unsafe-eval'\''"'
expect_config "$grants" "$config" 'delete c.app.security.csp["script-src"]'
expect_config "$grants" "$config" 'c.app.security.dangerousDisableAssetCspModification = true'
expect_config "$grants" "$config" 'c.app.withGlobalTauri = true'
expect_config "$grants" "$config" 'c.plugins = { updater: {} }'
expect_config "$grants" "$config" 'c.app.windows[0].url = "https://example.net"'
expect_config "$grants" "$capability" 'c.permissions.push("shell:allow-execute")'
expect_config "$grants" "$capability" 'c.permissions.push("fs:default")'
expect_config "$grants" "$capability" 'c.permissions.push({ identifier: "http:default", allow: [] })'
expect_config "$grants" "$capability" 'c.permissions.push("core:default")'
expect_config "$grants" "$capability" 'c.remote = { urls: ["https://example.net"] }'

for crate in "reqwest v1.0.0" "mio v1.0.0" "tauri-plugin-shell v2.0.0"; do
  export EXTRA_CRATE="$crate"
  judge "no networking, TLS or program-opening crate" "$crate"
done
unset EXTRA_CRATE

git config user.email somebody@example.com
expect "no name of this Mac and no address of its Git user" docs/a.md 'somebody@example.com'

echo "All $count seeded violations were noticed by the right check."
