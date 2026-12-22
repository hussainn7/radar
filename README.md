# Radar

**Where did your Mac connect while you were away?**

Radar shows which apps on your Mac are talking to which companies and countries,
live on a globe. Press **Hands Off**, leave the Mac alone for 60 seconds, then
watch the replay.

![Radar with demo data](docs/images/radar.webp)

- **Easy to read.** "20 apps are talking to 9 companies in 4 countries." With the
  real icons of your apps and the logos of the companies.
- **The numbers that matter.** Speed right now, and how much data went to which
  app, company and country.
- **Rewindable.** Pause, drag the timeline back, and the globe and every number
  go back with it.
- **Private.** No account, no analytics, no network requests, no administrator
  password, no background service. Nothing leaves your Mac.
- **Read-only.** Radar looks. It does not block or change anything.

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
