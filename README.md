<div align="center">

<img src="docs/images/icon.webp" width="128" alt="">

# Radar

### Your Mac never stops talking. See who’s on the other end.

Radar is a live 3D globe of the apps on your Mac and the companies they talk to.<br>
Free, open source, and nothing leaves your Mac.

[Try it](#quick-start) · [Hands Off](#hands-off) ·
[What it can see](#what-radar-can-and-cannot-see) · [Privacy](docs/PRIVACY.md)

<img src="docs/images/demo.webp" alt="Pressing Hands Off, the minute that follows, its recap and the replay in reverse, with demo data">

</div>

## Why you will want to look

- **“6 apps are talking to 6 companies in 10 countries.”** One sentence that is
  always up to date, with the real icons of your apps and the logos of the
  companies behind the addresses.
- **Hands Off.** Leave the Mac alone for 60 seconds. Then watch where it
  connected without you, squeezed into five.
- **Rewind.** Drag the timeline back, and the globe and every number go back with
  it.
- **The numbers that matter.** Speed right now, and how much data went to which
  app, company and country.
- **Private.** No account, no analytics, no network requests, no administrator
  password, no background service.
- **Read-only.** Radar looks. It does not block or change anything.

| ![Statistics](docs/images/stats.webp) | ![One app alone](docs/images/one-app.webp) |
| --- | --- |
| **Stats.** The totals, the speed, and who got how much. | **One app alone.** Click it, and only its connections stay lit. |
| ![Privacy mode](docs/images/privacy.webp) | ![Live view](docs/images/live.webp) |
| **Privacy mode.** Press <kbd>P</kbd> before you share your screen. | **Live.** Every arc is an app talking to a place. |

All pictures show the built-in demo. Its apps and companies are made up.

## Quick start

You need an Apple Silicon Mac with macOS 13 or newer, the Xcode command line
tools, [Rust](https://rustup.rs) and [Node.js](https://nodejs.org) 22.12 or
newer.

```sh
git clone https://github.com/hussainn7/radar.git
cd radar
./dev
```

The first start compiles everything, which takes a few minutes. Press **Demo** in
the app for made-up traffic, always marked as such.

There is no published download yet. To build the app or a DMG yourself, see
[packaging/RELEASING.md](packaging/RELEASING.md).

## Hands Off

**Where did your Mac connect while you were away?**

1. Press **Hands Off** and let go of the keyboard and mouse.
2. Radar counts down 60 seconds and keeps watching.
3. You get a five-second recap, a ranking of the apps by number of addresses,
   and a replay you can scrub in both directions.

![The replay of a Hands Off minute with demo data](docs/images/hands-off.webp)

Radar does not know whether you were really away. It does not look at the
keyboard or mouse. It reports what was observed during that minute, and keeps
connections that were already open apart from new ones.

## What Radar can and cannot see

Radar asks macOS once a second which connections are open, using only what macOS
shows to a normal user. That covers the apps and services of all users, but:

- **Short connections can be missed.** Anything that opens and closes between
  two looks, often everything under half a second, may not appear.
- **A place is approximate.** It comes from a database on your Mac and describes
  a network, usually to the level of a state or region.
- **A company is who runs the network**, from a list inside the app. Many
  services rent space at Amazon, Google or Cloudflare, so it can be the landlord
  and not the service itself.
- **An address is not always the final destination.** It may belong to a content
  network, a VPN or a relay. Arcs show who talks to whom, not the route.
- **The app that asks is not always the app that connects.** Some system
  services connect on behalf of apps, for example to look up names.
- **The kind of traffic is a guess** from the port number. Radar never sees
  content.
- **Data amounts are a minimum.** What a connection moved before Radar saw it is
  not included.

More: [collection](docs/COLLECTOR.md) · [data model](docs/DATA.md) ·
[privacy](docs/PRIVACY.md) · [what was tested](docs/VERIFICATION.md)

## Keyboard

| Key | Does |
| --- | --- |
| <kbd>Space</kbd> | Pause the picture. Collection continues |
| <kbd>L</kbd> | Back to live |
| <kbd>H</kbd> | Start Hands Off |
| <kbd>I</kbd> | Show or hide insights |
| <kbd>P</kbd> | Privacy mode: hide names, addresses and places, for recordings |
| <kbd>/</kbd> | Search |
| <kbd>R</kbd> | Reset the globe |
| <kbd>?</kbd> | All shortcuts |

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) and
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Licences

Radar is available under the [MIT licence](LICENSE).

- Locations: [IP Geolocation by DB-IP](https://db-ip.com), licensed under
  [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), reduced to regions.
- Companies: the same source, reduced to names of organisations.
- Logos: [Simple Icons](https://simpleicons.org), CC0. They are trademarks of
  their owners, who have nothing to do with Radar.
- Coastlines: [Natural Earth](https://www.naturalearthdata.com), public domain.
- Libraries: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
