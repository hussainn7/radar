import { expect, it } from "vitest";
import { kindOf } from "./kinds";

it.each([
  ["outgoing", 443, 50_000, "public", "web"],
  ["outgoing", 50_000, 443, "public", "other"],
  ["incoming", 50_000, 22, "private", "remote"],
  ["incoming", 443, 50_000, "public", "other"],
  ["unknown", 5353, 5353, "multicast", "nearby"],
  ["unknown", 50_000, 445, "private", "files"],
  ["outgoing", 7000, 50_000, "private", "nearby"],
  // Nothing on the internet is nearby.
  ["outgoing", 7000, 50_000, "public", "other"],
  ["outgoing", null, null, "private", "other"],
] as const)(
  "%s, remote %s, local %s, %s: %s",
  (direction, remotePort, localPort, scope, kind) => {
    expect(kindOf({ direction, remotePort, localPort, scope })).toBe(kind);
  },
);
