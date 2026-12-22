#!/bin/bash
# Builds Radar for Apple Silicon as an app and a disk image, then checks them.
#
#   scripts/package.sh
#
# Nothing is signed or sent to Apple unless you ask for it:
#
#   APPLE_SIGNING_IDENTITY="Developer ID Application: Name (TEAMID)"
#       Signs with this certificate from the keychain.
#   RADAR_NOTARY_PROFILE=name
#       Also notarises, with credentials stored under this name by
#       `xcrun notarytool store-credentials name`. Needs a signing identity.
#   RADAR_NOTARY_KEYCHAIN=path
#       Where to look for that name, if not in the login keychain.
#
# None of these values is written anywhere. See packaging/RELEASING.md.
set -euo pipefail
cd "$(dirname "$0")/.."
# shellcheck source=scripts/lib.sh
. scripts/lib.sh

target=aarch64-apple-darwin
minimum=13.0
identity=${APPLE_SIGNING_IDENTITY:-}
profile=${RADAR_NOTARY_PROFILE:-}

[ "$(uname -s)" = Darwin ] || die "Only macOS can build the app."
[ -z "$profile" ] || [ -n "$identity" ] ||
  die "Notarisation needs APPLE_SIGNING_IDENTITY."
if [ -n "$identity" ] && [ "$identity" != - ]; then
  grep -qF "$identity" <<<"$(security find-identity -v -p codesigning)" ||
    die "The keychain has no valid certificate \"$identity\"."
fi
need_cargo
[ -d node_modules ] || npm ci --no-audit --no-fund
for file in radar-geo radar-companies; do
  [ -f "assets/geo/$file.bin" ] || die "assets/geo/$file.bin is missing. See docs/DATA.md."
done

echo "== Notices"
scripts/third-party-notices.sh THIRD_PARTY_NOTICES.md

echo "== Build"
# Without a certificate the app gets an ad-hoc signature. It names nobody, but
# without a sealed bundle macOS calls a downloaded app damaged.
export APPLE_SIGNING_IDENTITY=${identity:--}
# Only the notarisation below is wanted, not the one built into Tauri.
unset APPLE_ID APPLE_PASSWORD APPLE_API_KEY APPLE_API_ISSUER APPLE_API_KEY_PATH
# Skips the Finder script that arranges icons, which needs a desktop session.
export CI=${CI:-true}
export MACOSX_DEPLOYMENT_TARGET=$minimum
# Panic messages name source files. Without this they contain the home folder of
# whoever builds. The separator allows spaces in paths.
separator=$(printf '\037')
export CARGO_ENCODED_RUSTFLAGS="${CARGO_ENCODED_RUSTFLAGS:+$CARGO_ENCODED_RUSTFLAGS$separator}--remap-path-prefix=$HOME=home$separator--remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}=cargo$separator--remap-path-prefix=$PWD=radar"
npm run tauri -- build --target "$target" --bundles app,dmg

bundle=${CARGO_TARGET_DIR:-target}/$target/release/bundle
app=$bundle/macos/Radar.app
version=$(plutil -extract CFBundleShortVersionString raw "$app/Contents/Info.plist")
dmg=$bundle/dmg/Radar_${version}_aarch64.dmg
[ -f "$dmg" ] || die "The build did not produce $dmg."

if [ -n "$profile" ]; then
  echo "== Notarise"
  keychain=()
  [ -z "${RADAR_NOTARY_KEYCHAIN:-}" ] || keychain=(--keychain "$RADAR_NOTARY_KEYCHAIN")
  # The odd expansion is for bash 3.2, where an empty array counts as unset.
  xcrun notarytool submit "$dmg" --keychain-profile "$profile" \
    ${keychain[@]+"${keychain[@]}"} --wait
  xcrun stapler staple "$dmg"
fi

echo "== Check"
verified="" not_verified=""
ok() { verified="$verified- $1"$'\n'; }
open_point() { not_verified="$not_verified- $1"$'\n'; }

hdiutil verify -quiet "$dmg"
ok "The disk image is intact (hdiutil verify)."

work=$(mktemp -d)
mounted=no
cleanup() {
  [ "$mounted" = no ] || hdiutil detach -quiet "$work/image" || true
  rm -rf "$work"
}
trap cleanup EXIT
hdiutil attach -quiet -readonly -nobrowse -noautoopen -mountpoint "$work/image" "$dmg"
mounted=yes
# What people get is the app in the image, so that is what is checked.
shipped=$work/image/Radar.app
plist=$shipped/Contents/Info.plist

while IFS= read -r -d '' file; do
  case $(file -b "$file") in *Mach-O*) ;; *) continue ;; esac
  name=${file#"$shipped/"}
  [ "$(lipo -archs "$file")" = arm64 ] || die "$name is not arm64 only: $(lipo -archs "$file")"
  built_for=$(vtool -show-build "$file" | awk '$1 == "minos" { print $2 }')
  [ "$built_for" = "$minimum" ] || die "$name needs macOS $built_for, not $minimum."
  while read -r library; do
    case $library in
      /usr/lib/* | /System/Library/*) ;;
      *) die "$name loads $library, which is not part of macOS." ;;
    esac
  done < <(otool -L "$file" | awk 'NR > 1 { print $1 }')
done < <(find "$shipped/Contents" -type f -print0)
ok "Every binary is arm64, built for macOS $minimum and loads only system libraries."
if grep -rlaF -e "$HOME/" -e "$PWD/" "$shipped/Contents" >"$work/named"; then
  die "These files contain a path of this Mac: $(cat "$work/named")"
fi
ok "No file contains a path of the Mac it was built on."
[ "$(plutil -extract LSMinimumSystemVersion raw "$plist")" = "$minimum" ] ||
  die "Info.plist has another minimum system version."
[ "$(plutil -extract CFBundleIdentifier raw "$plist")" = com.hussainn7.radar ] ||
  die "Info.plist has another identifier."
ok "Info.plist says macOS $minimum and com.hussainn7.radar, version $version."
for file in LICENSE THIRD_PARTY_NOTICES.md geo/radar-geo.bin geo/radar-companies.bin; do
  [ -s "$shipped/Contents/Resources/$file" ] || die "$file is missing from the app."
done
ok "Licence, notices and location database are inside."

codesign --verify --deep --strict "$shipped"
ok "The signature is valid and covers every file (codesign --verify --deep --strict)."
details=$(codesign --display --verbose=4 "$shipped" 2>&1)
grep -q 'flags=.*runtime' <<<"$details" || die "The hardened runtime is off."
granted=$(codesign --display --entitlements - --xml "$shipped" 2>/dev/null || true)
if [ -n "$granted" ] && [ "$(plutil -convert json -o - - <<<"$granted")" != "{}" ]; then
  die "The app asks for entitlements: $granted"
fi
ok "The hardened runtime is on, without exceptions or entitlements."

if [ -z "$identity" ] || [ "$identity" = - ]; then
  open_point "No Developer ID: the signature is ad hoc and names nobody."
  open_point "Not notarised. Gatekeeper will refuse the first start of a downloaded copy."
else
  grep -qF "Authority=$identity" <<<"$details" || die "Signed by someone else."
  grep -q '^Timestamp=' <<<"$details" || die "The signature has no secure timestamp."
  ok "Signed by $identity, with a timestamp."
  if [ -n "$profile" ]; then
    xcrun stapler validate -q "$dmg"
    spctl --assess --type open --context context:primary-signature "$dmg"
    spctl --assess --type execute "$shipped"
    ok "Notarised and accepted by Gatekeeper on this Mac (stapler, spctl)."
    open_point "The ticket is attached to the image, not to the app in it, so the first start asks Apple online."
  else
    open_point "Not notarised. Gatekeeper will refuse the first start of a downloaded copy."
  fi
fi
open_point "Starting it from a clean user account (packaging/RELEASING.md)."
open_point "Starting it on macOS $minimum. This Mac runs $(sw_vers -productVersion)."

checksum=$(shasum -a 256 "$dmg" | cut -d' ' -f1)
printf '\n%s\nSHA-256 %s\n%s bytes\n' "$dmg" "$checksum" "$(stat -f %z "$dmg")"
printf '\nVerified:\n%s\nNot verified:\n%s' "$verified" "$not_verified"
