import type { Millis } from "../contract";
import { kindOf } from "../insights/kinds";
import { KIND_LABEL } from "../insights/words";
import type { AddressScope } from "../ipc/generated/AddressScope";
import type { CollectorError } from "../ipc/generated/CollectorError";
import type { ConnectionRecord } from "../ipc/generated/ConnectionRecord";
import type { Direction } from "../ipc/generated/Direction";
import type { Gap } from "../ipc/generated/Gap";
import type { GapReason } from "../ipc/generated/GapReason";
import type { GeoStatus } from "../ipc/generated/GeoStatus";
import type { ObservationSource } from "../ipc/generated/ObservationSource";
import type { PlacePrecision } from "../ipc/generated/PlacePrecision";
import type { SocketState } from "../ipc/generated/SocketState";
import type { Support } from "../ipc/generated/Support";
import type { Transport } from "../ipc/generated/Transport";
import { formatBytes, formatPreciseTime, formatTime } from "./format";

export function firstObserved(record: ConnectionRecord, now: Millis): string {
  const at = formatTime(record.firstSeen, now);
  return record.preexisting ? `Already open at ${at}` : at;
}

/** The closing moment is never known, only its bounds. */
export function lastObserved(record: ConnectionRecord, now: Millis): string {
  if (!record.ended) return `Still open at ${formatTime(now)}`;
  const { lastSeen, missingAt } = record.ended;
  let from = formatTime(lastSeen, now);
  let to = formatTime(missingAt, now);
  if (from === to) {
    from = formatPreciseTime(lastSeen);
    to = formatPreciseTime(missingAt);
  }
  return `Closed between ${from} and ${to}`;
}

export function transportName(transport: Transport): string {
  switch (transport) {
    case "tcp":
      return "TCP";
    case "udp":
      return "UDP";
    case "quic":
      return "QUIC";
    case "other":
      return "Other";
  }
}

const SECURE_WEB: ReadonlyArray<number | null> = [443, 8443];

/** The port that says what a connection is for: that of the side called. */
function servicePort(record: ConnectionRecord): number | null {
  const { direction, localPort, remotePort } = record;
  if (direction === "outgoing") return remotePort;
  if (direction === "incoming") return localPort;
  const remoteTells = kindOf({ ...record, localPort: null }) !== "other";
  const localTells = kindOf({ ...record, remotePort: null }) !== "other";
  return localTells && !remoteTells ? localPort : remotePort;
}

/** The same guess as in the insights, but the web says which of its ports. */
export function trafficKind(record: ConnectionRecord): string {
  const port = servicePort(record);
  if (port === null) return "Kind unknown";
  const kind = kindOf(record);
  if (kind !== "web") return KIND_LABEL[kind];
  return SECURE_WEB.includes(port) ? "Web (secure port)" : "Web";
}

export function trafficEvidence(record: ConnectionRecord): string {
  const transport = transportName(record.transport);
  const port = servicePort(record);
  return port === null
    ? `${transport}, no port reported.`
    : `${transport}, port ${port}. The kind is a guess from the port number.`;
}

export function stateName(state: SocketState | null): string {
  switch (state) {
    case "listen":
      return "Listening";
    case "connecting":
      return "Connecting";
    case "established":
      return "Connected";
    case "closing":
      return "Closing";
    case "closed":
      return "Closed";
    case "other":
      return "Reported, but not a known state";
    case null:
      return "Not reported";
  }
}

export function directionName(direction: Direction): string {
  switch (direction) {
    case "outgoing":
      return "Your Mac called out";
    case "incoming":
      return "Someone called in";
    case "unknown":
      return "Who called is unknown";
  }
}

export function directionEvidence(direction: Direction): string {
  switch (direction) {
    case "outgoing":
      return "Outgoing: this Mac appears to have opened it.";
    case "incoming":
      return "Incoming: calls to this port were awaited by the same process, by the same app, or by launchd, which starts services for macOS.";
    case "unknown":
      return "Nothing observed shows which side opened it.";
  }
}

export function ownerEvidence(record: ConnectionRecord): string {
  switch (record.attribution) {
    case "verified":
      return "The app is known by process number and start time.";
    case "pidOnly":
      return "The app is known by process number only. Without a start time, a reused number cannot be ruled out.";
    case "missing":
      return "macOS did not say which app this belongs to.";
  }
}

export function sourceSentence(source: ObservationSource): string {
  return source === "synthetic"
    ? "Synthetic, made by the demo."
    : `Read with ${sourceName(source)}.`;
}

export function sourceName(source: ObservationSource): string {
  switch (source) {
    case "nettop":
      return "nettop";
    case "libproc":
      return "libproc";
    case "lsof":
      return "lsof";
    case "synthetic":
      return "the demo";
  }
}

export function interfaceName(name: string | null): string {
  if (name === null) return "Not reported";
  if (name.startsWith("utun")) return `${name}, a tunnel interface`;
  return name;
}

/** `null` when there is nothing trustworthy to show. */
export function transferred(record: ConnectionRecord): string | null {
  const { counters } = record;
  if (!counters) return null;
  if (!counters.reliable) return "Not available. The counters were reset.";
  const [down, up] = [counters.bytesIn, counters.bytesOut].map((bytes) =>
    formatBytes(bytes).replace(" ", "\u00a0"),
  );
  return `${down} downloaded, ${up} uploaded`;
}

export function precisionNote(precision: PlacePrecision): string {
  const level = {
    city: "city level",
    region: "region level",
    country: "country level",
  }[precision];
  return `Approximate, ${level}, from the local database. It may be a nearby copy of a service (CDN edge) or a VPN exit and not the final recipient.`;
}

/** Why an endpoint is in the list but not on the globe. */
export function unmappedReason(
  scope: AddressScope,
  geo: GeoStatus | undefined,
): string {
  switch (scope) {
    case "private":
      return "Local network";
    case "loopback":
      return "Inside this Mac";
    case "linkLocal":
      return "Local network";
    case "multicast":
      return "A group of devices";
    case "reserved":
      return "Special address";
    case "unknown":
      return "Location unknown";
    case "public":
      if (geo?.kind === "ready") return "Location unknown";
      return geo?.kind === "failed" ? "Map data unreadable" : "No map data yet";
  }
}

export function unmappedNote(
  scope: AddressScope,
  geo: GeoStatus | undefined,
): string {
  if (scope === "unknown") return "macOS reported no usable address.";
  if (scope !== "public") {
    return `${scopeName(scope)}: this kind of address has no place on a map.`;
  }
  return geo?.kind === "ready"
    ? "The local database has no entry for this address, and Radar does not guess."
    : "Import map data in Settings to place public addresses.";
}

function scopeName(scope: Exclude<AddressScope, "public" | "unknown">): string {
  switch (scope) {
    case "private":
      return "Private address";
    case "loopback":
      return "Loopback";
    case "linkLocal":
      return "Link-local address";
    case "multicast":
      return "Multicast group";
    case "reserved":
      return "Reserved range";
  }
}

/** Short enough for a block on the timeline. */
export function gapLabel(reason: GapReason): string {
  switch (reason) {
    case "sleep":
      return "Mac was asleep";
    case "stalled":
      return "Samples missing";
    case "notCollecting":
      return "Radar was off";
  }
}

export function gapReason(reason: GapReason): string {
  switch (reason) {
    case "sleep":
      return "the Mac was asleep";
    case "stalled":
      return "samples were late or dropped";
    case "notCollecting":
      return "Radar was not watching";
  }
}

export function gapSentence(gap: Gap, now: Millis): string {
  return `Nothing is known between ${formatTime(gap.start, now)} and ${formatTime(gap.end, now)}: ${gapReason(gap.reason)}.`;
}

export function supportName(support: Support): string {
  switch (support) {
    case "yes":
      return "Yes";
    case "partial":
      return "Partly";
    case "no":
      return "No";
    case "unknown":
      return "Unknown";
  }
}

export interface Failure {
  title: string;
  advice: string;
}

export function describeFailure(error: CollectorError): Failure {
  switch (error.code) {
    case "unavailable":
      return {
        title: "This Mac lacks the tool Radar reads from",
        advice:
          "Radar reads connections through a tool that ships with macOS. It was not found here. A macOS update or repair usually brings it back.",
      };
    case "permissionDenied":
      return {
        title: "macOS did not let Radar look",
        advice:
          "Radar runs without administrator rights and does not ask for them. If this Mac is managed, a profile may block the tool: ask whoever manages it.",
      };
    case "unsupportedFormat":
      return {
        title: "The system tool answered in an unknown format",
        advice:
          "This can follow a macOS update. Look for a newer Radar, or report it together with your macOS version.",
      };
    case "exited":
      return {
        title: "The system tool stopped unexpectedly",
        advice: "Try again. If it keeps stopping, restart the Mac.",
      };
    case "io":
      return {
        title: "Reading from the system tool failed",
        advice:
          "Try again. If it keeps failing, check that the disk is not full.",
      };
  }
}

/** Commands reject with a `CommandError`, an `Error` or a string. */
export function errorText(error: unknown): string {
  if (typeof error === "string") return error;
  if (typeof error === "object" && error !== null && "message" in error) {
    return String(error.message);
  }
  return "Unknown error";
}
