#!/bin/bash
# Fills packaging/homebrew/radar.rb.template from a real disk image.
#
#   scripts/render-cask.sh path/to/Radar_0.1.0_aarch64.dmg [OUTPUT.rb]
#
# The version comes from the app inside the image, the checksum from the image
# and the owner and repository from the git remote "origin".
set -euo pipefail

if [ $# -lt 1 ] || [ $# -gt 2 ]; then
  echo "Usage: scripts/render-cask.sh DMG [OUTPUT.rb]" >&2
  exit 2
fi
absolute() { case $1 in /*) printf '%s\n' "$1" ;; *) printf '%s\n' "$PWD/$1" ;; esac; }
dmg=$(absolute "$1")
output=${2:+$(absolute "$2")}
cd "$(dirname "$0")/.."
# shellcheck source=scripts/lib.sh
. scripts/lib.sh
[ -f "$dmg" ] || die "There is no file $dmg."

work=$(mktemp -d)
mounted=no
cleanup() {
  [ "$mounted" = no ] || hdiutil detach -quiet "$work/image" || true
  rm -rf "$work"
}
trap cleanup EXIT
hdiutil attach -quiet -readonly -nobrowse -noautoopen -mountpoint "$work/image" "$dmg"
mounted=yes
info="$work/image/Radar.app/Contents/Info.plist"
version=$(plutil -extract CFBundleShortVersionString raw "$info")
identifier=$(plutil -extract CFBundleIdentifier raw "$info")
minimum=$(plutil -extract LSMinimumSystemVersion raw "$info")

case $version in *[!0-9A-Za-z.-]* | "") die "Unexpected version: $version" ;; esac
[ "$minimum" = 13.0 ] || die "The template says macOS 13, the app says $minimum."
file=$(basename "$dmg")
[ "$file" = "Radar_${version}_aarch64.dmg" ] ||
  die "The image is called $file, but the cask will download Radar_${version}_aarch64.dmg."
grep -q "$identifier" packaging/homebrew/radar.rb.template ||
  die "The template does not remove the files of $identifier."

remote=$(git remote get-url origin)
slug=$(sed -E 's#^(https://([^/@]+@)?github\.com/|ssh://git@github\.com/|git@github\.com:)##; s#\.git/?$##; s#/$##' <<<"$remote")
[[ $slug =~ ^[A-Za-z0-9-]+/[A-Za-z0-9._-]+$ ]] ||
  die "The remote origin is not a GitHub repository."

checksum=$(shasum -a 256 "$dmg" | cut -d' ' -f1)
# brew applies its rules for casks only to files in a directory of this name.
cask=$work/Casks/radar.rb
mkdir "$work/Casks"
sed -e "s|@VERSION@|$version|g" -e "s|@SHA256@|$checksum|g" -e "s|@SLUG@|$slug|g" \
  packaging/homebrew/radar.rb.template >"$cask"
! grep -n '@[A-Z0-9]*@' "$cask" || die "A placeholder was not filled."
ruby -c "$cask" >/dev/null
if command -v brew >/dev/null 2>&1; then
  brew style "$cask" >&2
fi
if [ -n "$output" ]; then
  mkdir -p "$(dirname "$output")"
  cp "$cask" "$output"
else
  cat "$cask"
fi
