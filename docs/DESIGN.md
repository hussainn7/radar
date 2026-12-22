# Design direction

Decided by Hussain on 2026-12-22, in three steps. Where they differ, the later
one counts:

1. Easy to understand at a glance, with plenty of data.
2. Only what most people find useful. No filler.
3. Less cartoonish, with real logos where possible.

So: a calm, dark window with a recognisable Earth in the middle, and panels that
answer three questions in plain words. **Which apps are talking? To whom? How
much?** Someone who has never heard of a port should understand every screen in
five seconds. Someone who has finds every detail one click deeper.

What does **not** change: only observed facts, the definitions in
`WORKING_AGREEMENT.md`, no hint of malice, no invented locations, keyboard
access, reduced motion, privacy mode, no web requests.

## Look

- **Quiet surfaces.** Near-black navy, slightly lighter panels, 1 px lines, small
  radii. Tokens are in `src/theme.css`; use them, do not add new colours.
- **Colour carries meaning.** Blue is download, orange is upload, green is live,
  red is Hands Off, yellow is a notice. Each app has one colour, the same in the
  list, on the globe and in the charts, so the list is the legend. Ten slots,
  then a neutral tone. Rankings of companies and countries use a single hue.
- **Real pictures.** The icon of an app comes from macOS. Companies and
  command-line programs have their logo, or their initial if there is none.
  Countries have their flag. A picture always stands next to the name.
- **Thin marks.** Bars of 3 px, lines of 1.5 px, few labels, no grid.
- **Type:** the system font, never below 11 px, numbers that do not jump.
- **Motion** explains a change and takes 150–350 ms. All off with reduced motion.

## Words

Short, everyday, still exact.

| Instead of | Say |
| --- | --- |
| Active endpoints: 86 | 86 addresses |
| AS15169 GOOGLE | Google |
| Outgoing / Incoming | Your Mac called out / Someone called in |
| Pre-existing | Already open |
| Unmapped | Location unknown |
| Bytes in / out | Downloaded / Uploaded |
| TCP 443 | Web (secure port) · details show "TCP, port 443" |

The headline is a sentence: "**23 apps** are talking to **12 companies** in
**7 countries**."

## Screen

- **Left: the apps**, by data. Each row says how much, and with which companies.
  Choosing one makes the whole screen about it and lists its addresses. The
  services of macOS share one row at the end.
- **Middle: the globe**, with arcs in the colours of the apps.
- **Right: the insights.** Speed now, then the companies and the countries.
  Choosing an address replaces them with its details.
- **Bottom: the timeline** and Hands Off. Everything follows the playhead: go
  back, and the numbers go back too.
- **Stats** opens the insights over the globe, with the apps and the companies
  that are new.

## What earns a place

A number is shown if it answers one of the three questions, for most people, most
of the time. That is why there are no fun facts, no split by protocol or port and
no distribution of how long connections stay. The kind of traffic and everything
technical is in the details of a connection.

- **Speed and data** come from reliable counters only, and the explanation says
  so. Amounts are "since Radar started watching", not "today" and not "ever".
- **A company** is who runs the network of an address. That can be the landlord
  of the service, which the explanation says.
- **New** means that Radar had not seen it before in its history.
- What is not known is counted and said: "Company unknown for 3 of 98 internet
  addresses".
- **Hands Off** uses the same numbers for exactly that minute.
