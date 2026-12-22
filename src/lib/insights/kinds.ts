import type { ConnectionRecord } from "../ipc/generated/ConnectionRecord";

/** What a connection is probably for, guessed from its port number alone. */
export type Kind =
  | "web"
  | "mail"
  | "time"
  | "push"
  | "names"
  | "files"
  | "remote"
  | "calls"
  | "nearby"
  | "other";

/**
 * Ports as registered with IANA or documented by Apple, plus the ones in common
 * use (8080, 8443, 9100, Google's 5228 and 19302). Any program may use any
 * port, so this is a guess and is labelled as one.
 */
const PORTS: Record<Exclude<Kind, "other">, readonly number[]> = {
  web: [80, 443, 8080, 8443],
  // SMTP, POP3, IMAP and their encrypted versions
  mail: [25, 110, 143, 465, 587, 993, 995],
  time: [123],
  // Apple and Google push services
  push: [5223, 5228, 5229, 5230],
  // DNS, plain and over TLS
  names: [53, 853],
  // FTP, SMB, AFP, NFS
  files: [20, 21, 139, 445, 548, 2049],
  // SSH, Windows Remote Desktop, Screen Sharing
  remote: [22, 3389, 5900],
  // RTSP, RTMP, STUN and FaceTime, RTP, SIP, WebRTC
  calls: [
    554, 1935, 3478, 3479, 3480, 3481, 5004, 5005, 5060, 5061, 19302, 19303,
    19304, 19305, 19306, 19307, 19308, 19309,
  ],
  // DHCP, NetBIOS names, printing, SSDP, Bonjour, NAT-PMP, AirPlay, Chromecast
  nearby: [67, 68, 137, 138, 631, 1900, 5350, 5351, 5353, 7000, 8009, 9100],
};

const KINDS = new Map<number, Kind>(
  (Object.keys(PORTS) as Exclude<Kind, "other">[]).flatMap((kind) =>
    PORTS[kind].map((port) => [port, kind] as const),
  ),
);

/**
 * The number that tells is the port of the side that was called. Whatever is
 * on the internet is not a device nearby, no matter which port it uses.
 */
export function kindOf(
  record: Pick<
    ConnectionRecord,
    "direction" | "remotePort" | "localPort" | "scope"
  >,
): Kind {
  const kind = kindOfPort(record);
  return kind === "nearby" && record.scope === "public" ? "other" : kind;
}

function kindOfPort(
  record: Pick<ConnectionRecord, "direction" | "remotePort" | "localPort">,
): Kind {
  const remote = KINDS.get(record.remotePort ?? -1);
  const local = KINDS.get(record.localPort ?? -1);
  switch (record.direction) {
    case "outgoing":
      return remote ?? "other";
    case "incoming":
      return local ?? "other";
    case "unknown":
      return remote ?? local ?? "other";
  }
}

export type Zone = "internet" | "home" | "mac" | "other";

export function zoneOf(scope: ConnectionRecord["scope"]): Zone {
  switch (scope) {
    case "public":
      return "internet";
    case "private":
    case "linkLocal":
    case "multicast":
      return "home";
    case "loopback":
      return "mac";
    case "reserved":
    case "unknown":
      return "other";
  }
}
