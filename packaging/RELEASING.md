# Releasing

**Nothing is published yet:** no release, no notarised build, no Homebrew tap. A
signed image was built on one Mac. Notarising and everything below that needs
write access to GitHub has never been run. `docs/VERIFICATION.md` lists what has.

## Build

```sh
scripts/package.sh
```

builds `Radar_<version>_aarch64.dmg` for Apple Silicon and macOS 13 or later,
opens the image and checks the app in it. It ends with two lists: what it
verified and what it did not. Copy both into the release notes.

Without a certificate the signature is *ad hoc*: it protects the bundle against
damage but names nobody. macOS blocks the first start of a downloaded copy. The
owner can then allow it under System Settings → Privacy & Security. Say this in
the release notes. Do not publish commands that remove the quarantine mark or
switch Gatekeeper off.

## Sign and notarise

Needs a paid Apple Developer membership and a *Developer ID Application*
certificate in the keychain. Store the notarisation credentials once, under a
name of your choice. They stay in the keychain, never in this repository:

```sh
xcrun notarytool store-credentials radar-release
```

Then:

```sh
APPLE_SIGNING_IDENTITY="Developer ID Application: Name (TEAMID)" \
RADAR_NOTARY_PROFILE=radar-release \
scripts/package.sh
```

The script signs with the hardened runtime and a timestamp, sends the image to
Apple, attaches the ticket and asks `codesign`, `stapler` and `spctl` for their
verdict.

### Entitlements

`packaging/entitlements.plist` is empty on purpose, and Tauri is not told to use
it. The file exists to record the answer. Every entitlement of the hardened
runtime weakens it, and Radar needs none:

| Entitlement | Why not |
| --- | --- |
| `cs.allow-jit`, `cs.allow-unsigned-executable-memory` | JavaScript is compiled in WebKit's own process, which has Apple's entitlements. |
| `cs.disable-library-validation` | Only system libraries are loaded. `package.sh` checks that. |
| `cs.allow-dyld-environment-variables` | Not used. |
| `automation.apple-events`, `device.*`, `personal-information.*` | Not used. |
| `app-sandbox` | Not possible. The sandbox hides other processes, which are what Radar shows. |

Starting `/usr/bin/nettop` needs no entitlement. It is signed by Apple and runs
with the rights of the user.

## Test with a clean account

Do this for every release, with the image downloaded from the draft. A copy that
never went through a browser has no quarantine mark and proves little.

1. Create a new *standard* user in System Settings → Users & Groups and log in.
2. Download the image in Safari, open it and drag Radar to Applications.
3. Start it. Signed and notarised: one question, then it runs. Unsigned: macOS
   blocks it as described above.
4. Live connections appear within a few seconds, without a request for
   permissions or a password. *What Radar can see* is filled in.
5. The demo is labelled as such. Back in live mode nothing of it is left.
6. Finish one Hands Off run. Put the Mac to sleep for a minute during another:
   the result must show the gap.
7. Run `scripts/runtime-network-check.sh` against it from a checkout.
8. Quit. `pgrep nettop` prints nothing.
9. Repeat steps 3 to 5 on macOS 13, the oldest version we claim to support, or
   say in the notes that it was not tested.
10. Delete the user.

## Release from a tag

Set the version in `Cargo.toml` and `package.json`, commit, then push a tag:

```sh
git tag -a v0.1.0 -m "Radar 0.1.0"
git push origin v0.1.0
```

`.github/workflows/release.yml` tests, builds and creates a **draft** with the
image, `SHA256SUMS` and the filled cask. It never publishes. Look at the draft,
do the test above, then publish by hand.

Signing in CI is optional. Create an environment called `release`, limit it to
tags, require a reviewer, and add these secrets to it:

| Secret | Content |
| --- | --- |
| `APPLE_CERTIFICATE` | The `.p12` file, base64 |
| `APPLE_CERTIFICATE_PASSWORD` | Its password |
| `APPLE_SIGNING_IDENTITY` | `Developer ID Application: Name (TEAMID)` |
| `APPLE_API_KEY` | App Store Connect key, the `.p8` file, base64 |
| `APPLE_API_KEY_ID`, `APPLE_API_ISSUER` | Its two identifiers |

Without them the build is unsigned and the draft says so. The certificate is
imported into a temporary keychain that is deleted at the end. Build scripts of
all dependencies run in the same job, so review lockfile changes before a tag.

## Homebrew

```sh
scripts/render-cask.sh path/to/Radar_0.1.0_aarch64.dmg radar.rb
```

fills version and checksum from that image and the address from the `origin`
remote. The checksum must be the one of the *published* image: download it again
and compare.

1. Create the public repository `homebrew-radar` under the same owner.
2. Put the file at `Casks/radar.rb`.
3. `brew style Casks/radar.rb` and `brew audit --cask --new OWNER/radar/radar`.
4. From another account: `brew install --cask OWNER/radar/radar`, start it,
   `brew uninstall --zap --cask radar`, and look for left-over files.

A cask of our own tap may point to an unsigned image, but macOS will block it at
the first start like any other download. The main Homebrew repository accepts
only apps that pass Gatekeeper.

## Notices

`scripts/package.sh` renews `THIRD_PARTY_NOTICES.md`. After changing a dependency
run `scripts/third-party-notices.sh THIRD_PARTY_NOTICES.md` and commit it; CI
fails if it is out of date. A new licence outside the permissive list stops the
script until someone decides and writes the reason into
`packaging/licence-exceptions.txt`.
