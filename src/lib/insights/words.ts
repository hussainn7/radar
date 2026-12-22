import type { GapReason } from "../ipc/generated/GapReason";
import type { GeoStatus } from "../ipc/generated/GeoStatus";
import type { NoData } from "./derive";

/** How a number is defined, and what it cannot tell. */
export const ABOUT = {
  speed:
    "Data per second, averaged over 5 seconds. Only what macOS keeps a reliable count for is included, so the real speed and amount can be higher.",
  companies:
    "Who runs the network an address belongs to. Many apps and websites rent space at Amazon, Google, Microsoft or Cloudflare, so this can be the landlord and not the service itself.",
  countries:
    "Where the addresses are according to the location file on this Mac. A nearby copy of a service or a VPN can be the last stop Radar sees, not the final one.",
  apps: "Downloaded and uploaded data that could be counted for each app. The real amount can be higher.",
  firstContacts:
    "Companies that Radar had not seen before in its history, with the app that connected first. Your Mac may have contacted them earlier, before Radar was watching.",
} as const;

export function gapText(reason: GapReason, at: string): string {
  switch (reason) {
    case "sleep":
      return `This Mac was asleep at ${at}.`;
    case "stalled":
      return `Radar missed the moment at ${at}.`;
    case "notCollecting":
      return `Radar was not watching at ${at}.`;
  }
}

export function noDataText(why: NoData, app: string | null): string {
  switch (why) {
    case "soon":
      return "Still measuring. The first speeds show up after a few seconds.";
    case "forgotten":
      return "Radar remembers speeds for 30 minutes. This moment is older.";
    case "uncounted":
      return app === null
        ? "macOS did not say how much data is moving, so there is no speed to show."
        : `macOS did not say how much data ${app} is moving, so there is no speed to show.`;
  }
}

export function noCountryText(
  internetAddresses: number,
  geo: GeoStatus | undefined,
): string {
  if (internetAddresses === 0) return "No internet addresses so far.";
  switch (geo?.kind) {
    case "ready":
      return "None of these addresses is in the location file.";
    case "failed":
      return "The location file could not be read, so nothing can be placed. You can choose another one in Settings.";
    case "missing":
      return "There is no location file on this Mac yet, so nothing can be placed. You can add one in Settings.";
    case undefined:
      return "No location is known for these addresses.";
  }
}

export function noCompanyText(internetAddresses: number): string {
  return internetAddresses === 0
    ? "No internet addresses so far."
    : "No company is known for these addresses.";
}
