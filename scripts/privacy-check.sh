#!/bin/bash
# Fails if the source, the built page or the dependencies of the shipped app
# could send anything anywhere, or if a tracked file holds personal data.
#
#   scripts/privacy-check.sh                   skips the page if it is not built
#   scripts/privacy-check.sh --require-bundle  fails then
#
# docs/PRIVACY.md says which claim each check supports.
set -euo pipefail
cd "$(dirname "$0")/.."

require_bundle=no
case "${1:-}" in
  "") ;;
  --require-bundle) require_bundle=yes ;;
  *)
    echo "Usage: scripts/privacy-check.sh [--require-bundle]" >&2
    exit 2
    ;;
esac

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

pass() { printf 'ok    %s\n' "$1"; }
skip() { printf 'skip  %s\n' "$1"; }

# Reports the lines on stdin as violations of "$1", or a pass if there are none.
# Runs at the end of a pipe, hence in a subshell, so failures go to a file.
none() {
  local found
  found=$(cat)
  if [ -z "$found" ]; then
    pass "$1"
  else
    printf 'FAIL  %s\n' "$1"
    printf '%s\n' "$found" | cut -c1-300 | sed 's/^/        /'
    echo "$1" >>"$work/failed"
  fi
}

# Tracked files and new ones that are not ignored, NUL-separated.
files() { git ls-files -z --cached --others --exclude-standard -- "$@"; }

# Like grep, but finding nothing is not an error. Files that were deleted but
# are still tracked are skipped without a message.
search() {
  local status=0
  xargs -0 grep -sIHn "$@" || status=$?
  # xargs reports 123 or 1 when grep found nothing.
  case $status in 0 | 1 | 123) ;; *) return "$status" ;; esac
}

# Lines "file:line:URL" on stdin whose URL has no prefix in the list.
not_allowed() {
  awk -F'\t' '
    NR == FNR { if ($0 !~ /^#/ && NF > 1) allowed[++n] = $1; next }
    {
      url = $0
      sub(/^.*:[0-9]+:/, "", url)
      for (i = 1; i <= n; i++) if (index(url, allowed[i]) == 1) next
      print
    }
  ' scripts/privacy-allowed-urls.txt -
}

url='(https?|wss?|ftp)://[^][:space:]"'\''`<>)(,;\\{}$]+'
network_api='(^|[^[:alnum:]_.$])(fetch|importScripts)[[:space:]]*\(|(window|globalThis|self)\.fetch|XMLHttpRequest|WebSocket|WebTransport|EventSource|sendBeacon|RTCPeerConnection|serviceWorker'
trackers='posthog|sentry|amplitude|mixpanel|segment\.(io|com)|@segment/|google-analytics|googletagmanager|gtag\(|plausible\.io|plausible-tracker|datadog|bugsnag|firebase|appcenter|aptabase|rudderstack|fullstory|hotjar|newrelic|umami|matomo|countly|telemetrydeck|opentelemetry'

# The part of the repository that becomes the app.
shipped() {
  files src index.html
  files src-tauri crates | grep -zv '^crates/radar-verify/'
}

echo "Source"
shipped | search -oE "$url" | not_allowed |
  none "no address outside scripts/privacy-allowed-urls.txt"
files src index.html | search -E "(src|href|action)[[:space:]]*=[[:space:]]*[\"'{\`]*//|url\([\"']?(https?:)?//" |
  none "no element or style that loads from another host"
# The globe's test page runs only on the development server. If it ever became
# part of the app, the same check of the built page would notice.
files src index.html | grep -zv '^src/lib/globe/dev/' | search -E "$network_api" |
  none "no network API in the interface"
files src index.html | search -E '<iframe|window\.open[[:space:]]*\(|location\.(href|assign|replace)[[:space:]]*[(=][^=]' |
  none "no frame, window or navigation to another page"
files package.json src src-tauri crates Cargo.toml | grep -zv '^crates/radar-verify/' | search -iE "$trackers" |
  none "no analytics or crash reporting"
# The probe connects one loopback UDP socket to itself, sends nothing through it
# and checks that nettop shows it. Any other address fails.
files crates src-tauri | grep -z '/src/.*\.rs$' | grep -zv '^crates/radar-verify/' |
  search -E '(Tcp(Stream|Listener)|UdpSocket|ToSocketAddrs|lookup_host)|libc::(socket|connect|sendto|sendmsg|getaddrinfo)\b' |
  awk '!/^crates\/radar-collector\/src\/probe\.rs:[0-9]+:(use std::net::\{Ipv4Addr, UdpSocket\};|.*UdpSocket::bind\(\(Ipv4Addr::LOCALHOST, 0\)\))/' |
  none "no socket or name lookup in Rust code"
# The only other program is nettop, by absolute path, never a shell.
files crates src-tauri | grep -z '/src/.*\.rs$' | grep -zv '^crates/radar-verify/' |
  search -E 'Command::new\(' |
  # `program` is the constant checked next, or a stand-in in tests.
  awk '!/^crates\/radar-collector\/src\/nettop\.rs:[0-9]+:.*Command::new\(program\)/' |
  none "no program started except the collector's"
# The Objective-C classes linked for app icons could also open pages and apps.
files crates src-tauri | grep -z '/src/.*\.rs$' | grep -zv '^crates/radar-verify/' |
  search -E 'openURL|openFile|openApplication|launchApplication|NSURLSession|NSURLConnection|NSURLDownload|contentsOfURL|NSTask|NSAppleScript|WKWebView|nw_connection|CFSocket|CFStream|dlopen|dlsym' |
  none "no system call that opens an address or an app"
files crates/radar-collector/src | search -E 'const PROGRAM\b' |
  awk '!/: &str = "\/usr\/bin\/nettop";/' |
  none "the collector's program is /usr/bin/nettop"

echo "Permissions of the page"
node - <<'NODE' | none "configuration and capabilities grant nothing beyond Radar's own commands"
const fs = require("node:fs");
const say = (text) => console.log(text);
const config = JSON.parse(fs.readFileSync("src-tauri/tauri.conf.json", "utf8"));
const app = config.app ?? {};
const security = app.security ?? {};

const allowed = {
  "default-src": ["'none'", "'self'"],
  "script-src": ["'self'"],
  "style-src": ["'self'", "'unsafe-inline'"],
  "img-src": ["'self'", "data:", "blob:"],
  "font-src": ["'self'", "data:"],
  "connect-src": ["'self'", "ipc:", "http://ipc.localhost"],
  "worker-src": ["'none'", "'self'", "blob:"],
};
let policy = security.csp;
if (typeof policy === "string") {
  policy = Object.fromEntries(
    policy
      .split(";")
      .map((part) => part.trim().split(/\s+/))
      .filter(([name]) => name)
      .map(([name, ...sources]) => [name, sources]),
  );
}
if (!policy) {
  say("app.security.csp is not set");
} else {
  for (const name of ["default-src", "script-src", "connect-src"]) {
    if (!policy[name]) say(`csp: ${name} is missing`);
  }
  for (const [name, value] of Object.entries(policy)) {
    const sources = Array.isArray(value) ? value : value.split(/\s+/);
    for (const source of sources) {
      if (!(allowed[name] ?? ["'none'"]).includes(source)) {
        say(`csp: ${name} allows ${source}`);
      }
    }
  }
}
const modification = security.dangerousDisableAssetCspModification;
if (modification === true || (Array.isArray(modification) && modification.some((d) => d !== "style-src"))) {
  say("dangerousDisableAssetCspModification covers more than style-src");
}
if (security.assetProtocol?.enable) say("the asset protocol gives the page access to files");
if (security.dangerousRemoteDomainIpcAccess) say("a remote domain may use IPC");
if (app.withGlobalTauri) say("withGlobalTauri is on");
if (config.plugins?.updater || config.bundle?.createUpdaterArtifacts) say("an updater is configured");
for (const window of app.windows ?? []) {
  if (/^[a-z]+:\/\//i.test(window.url ?? "")) say(`a window loads ${window.url}`);
}

const names = (security.capabilities ?? []).filter((c) => typeof c === "string");
const inline = (security.capabilities ?? []).filter((c) => typeof c !== "string");
const directory = "src-tauri/capabilities";
const files = fs.existsSync(directory) ? fs.readdirSync(directory) : [];
const capabilities = [...inline];
for (const file of files) {
  if (!file.endsWith(".json")) {
    say(`${directory}/${file}: only JSON is checked`);
    continue;
  }
  const content = JSON.parse(fs.readFileSync(`${directory}/${file}`, "utf8"));
  capabilities.push(...(Array.isArray(content) ? content : (content.capabilities ?? [content])));
}
if (capabilities.length === 0) say("no capability was found, so nothing was checked");
for (const name of names) {
  if (!capabilities.some((c) => c.identifier === name)) say(`capability ${name} does not exist`);
}
for (const capability of capabilities) {
  if (capability.remote) say(`${capability.identifier}: remote pages get permissions`);
  for (const permission of capability.permissions ?? []) {
    const id = typeof permission === "string" ? permission : permission.identifier;
    // Commands defined by Radar, and moving its own window.
    if (!/^allow-[a-z-]+$/.test(id) && !/^core:window:allow-(start-dragging|internal-toggle-maximize)$/.test(id)) {
      say(`${capability.identifier}: ${id}`);
    }
  }
}
NODE
# What the page can hand to a command: numbers, a mode, settings (checked by
# `sanitize`), and the id of an app the engine already reported.
node - <<'NODE' | none "no command takes a path, an address or a program"
const fs = require("node:fs");
const allowed = new Set([
  "AppHandle",
  "State<'_, AppState>",
  "Channel<EngineMessage>",
  "u64",
  "Mode",
  "Settings",
]);
let count = 0;
// Exists only with the `bench` feature, which no release turns on. It prints
// what the page measured and reads nothing.
const shell = fs.existsSync("src-tauri/src/main.rs") ? fs.readFileSync("src-tauri/src/main.rs", "utf8") : "";
const benchIsOptional = /#\[cfg\(feature = "bench"\)\]\s*mod bench;/.test(shell);
for (const name of fs.readdirSync("src-tauri/src", { recursive: true })) {
  if (!name.endsWith(".rs")) continue;
  const text = fs.readFileSync(`src-tauri/src/${name}`, "utf8");
  const command = /#\[(?:tauri::)?command[^\]]*\]\s*(?:#\[[^\]]*\]\s*)*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+(\w+)[^(]*\(([^)]*)\)/g;
  for (const [, fn, parameters] of text.matchAll(command)) {
    count += 1;
    // A comma inside <...> does not end a parameter.
    for (const parameter of parameters.split(/,(?![^<]*>)/)) {
      const [variable, type] = parameter.split(/:(?!:)/).map((part) => part.trim());
      if (!variable || allowed.has(type)) continue;
      if (fn === "app_icon" && variable === "app_id" && /^(String|&str)$/.test(type)) continue;
      if (benchIsOptional && name === "bench.rs" && fn === "bench_report" && variable === "report") continue;
      console.log(`${name}: ${fn}(${variable}: ${type})`);
    }
  }
}
if (count === 0) console.log("no command was found, so nothing was checked");
NODE
files src-tauri | grep -z '\.rs$' | search -E '\.plugin\(' |
  awk '!/tauri_plugin_dialog::init\(\)/' |
  none "no Tauri plugin except the native file dialog"

echo "Dependencies of the app"
if command -v cargo >/dev/null 2>&1; then
  cargo tree --quiet --locked -p radar-app -e normal --target aarch64-apple-darwin \
    --prefix none --format '{p}' >"$work/tree"
  [ -s "$work/tree" ] || {
    echo "cargo tree printed nothing" >&2
    exit 1
  }
  awk '{ print $1, $2 }' "$work/tree" | sort -u |
    awk '/^(reqwest|hyper|hyper-util|ureq|isahc|surf|attohttpc|minreq|curl|curl-sys|h2|h3|quinn|tungstenite|tokio-tungstenite|rustls|native-tls|openssl|openssl-sys|security-framework|hickory-resolver|trust-dns-resolver|mio|socket2|async-net|tonic|zbus|opener|open|webbrowser|tauri-plugin-(http|shell|opener|updater|upload|websocket|localhost|process)) /' |
    none "no networking, TLS or program-opening crate"
else
  skip "cargo is not installed"
fi

echo "Built page"
if [ -f dist/index.html ]; then
  find dist -type f \( -name '*.js' -o -name '*.css' -o -name '*.html' -o -name '*.svg' \) -print0 >"$work/bundle"
  search -oE "$url" <"$work/bundle" | not_allowed |
    none "no address outside scripts/privacy-allowed-urls.txt"
  # Vite adds a loader for browsers that do not preload modules. It fetches the
  # app's own <link rel="modulepreload"> files, and the policy checked above
  # limits it to them. Only the exact end of that function is excused.
  search -oE ".{0,60}($network_api).{0,40}" <"$work/bundle" |
    api=$network_api awk '{
      line = $0
      sub(/[`"]omit[`"]:[`"]same-origin[`"],[[:alnum:]_$]+\);fetch\([[:alnum:]_$]+\.href,[[:alnum:]_$]+\)\}\}\)\(\);/, ";", line)
      if (line ~ ENVIRON["api"]) print
    }' |
    none "no network API"
  search -oiE ".{0,40}($trackers).{0,40}" <"$work/bundle" |
    none "no analytics or crash reporting"
  search -oE '<(script|link|img|iframe)[^>]+(src|href)="(https?:)?//[^"]+"' <"$work/bundle" |
    none "no element that loads from another host"
elif [ "$require_bundle" = yes ]; then
  echo "dist/index.html is missing" | none "the page is built"
else
  skip "dist is not built (npm run build)"
fi

echo "Personal data in tracked files"
# Licence texts name their authors, lockfiles name nobody.
text() { files . | grep -zvE '^(THIRD_PARTY_NOTICES\.md|package-lock\.json|Cargo\.lock)$'; }
text | search -oE '/(Users|home)/[A-Za-z0-9._-]+' |
  awk -F: '$NF !~ /^\/(Users|home)\/(Shared|example|main|name|runner|someone|x|\.\.\.)$/' |
  none "no home directory"
text | search -oE '[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}' |
  awk -F: '$NF !~ /(@[0-9]+x\.png|@example\.(com|org|net)|@users\.noreply\.github\.com|^noreply@[a-z.]+|^git@github\.com)$/' |
  none "no email address"
{
  git config user.email || true
  scutil --get LocalHostName 2>/dev/null || true
  scutil --get ComputerName 2>/dev/null || true
} | awk 'length > 5' >"$work/me"
if [ -s "$work/me" ]; then
  # Prints file and line only, so that the check does not repeat the value.
  text | search -oF -f "$work/me" | cut -d: -f1,2 |
    none "no name of this Mac and no address of its Git user"
fi
files . | { grep -zE '\.(mmdb|pcap|pcapng|p8|p12|cer|mobileprovision)$|(^|/)(captures|recordings)/|(^|/)\.env' || true; } | tr '\0' '\n' |
  none "no capture, database, key or environment file"

echo
if [ -f "$work/failed" ]; then
  echo "$(wc -l <"$work/failed" | tr -d ' ') check(s) failed."
  exit 1
fi
echo "All privacy checks passed."
