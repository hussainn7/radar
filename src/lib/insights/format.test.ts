import { describe, expect, it } from "vitest";
import {
  amount,
  clock,
  duration,
  people,
  plural,
  share,
  speed,
  text,
} from "./format";

const plain = (value: string) => value.replaceAll(" ", " ");

describe("amounts", () => {
  it.each([
    [0, "0 bytes"],
    [1, "1 byte"],
    [999, "999 bytes"],
    [1000, "1.0 KB"],
    [99_940, "99.9 KB"],
    [99_960, "100 KB"],
    [999_499, "999 KB"],
    [999_500, "1.0 MB"],
    [1_230_000_000, "1.2 GB"],
    [5e15, "5000 TB"],
  ])("writes %d bytes as %s", (bytes, expected) => {
    expect(plain(text(amount(bytes)))).toBe(expected);
  });

  it("never calls a little speed none", () => {
    expect(plain(text(speed(0)))).toBe("0 KB/s");
    expect(plain(text(speed(12)))).toBe("<0.1 KB/s");
    expect(plain(text(speed(100)))).toBe("0.1 KB/s");
  });

  it("keeps a unit with its number", () => {
    expect(text(amount(2000))).toBe("2.0 KB");
  });
});

it("rounds shares without hiding or inventing anything", () => {
  expect(share(0, 10)).toBe("0%");
  expect(share(1, 1000)).toBe("<1%");
  expect(share(999, 1000)).toBe(">99%");
  expect(share(1000, 1000)).toBe("100%");
  expect(share(1, 3)).toBe("33%");
  expect(share(0, 0)).toBe("0%");
});

it("rounds durations down", () => {
  const written = [59_999, 119_999, 3_600_000, 5_400_000, 93_600_000];
  expect(written.map((ms) => plain(duration(ms)))).toEqual([
    "59 s",
    "1 min",
    "1 h",
    "1 h 30 min",
    "1 d 2 h",
  ]);
});

it("adds the date only for other days", () => {
  const noon = new Date(2026, 11, 22, 12, 5).getTime();
  const yesterday = new Date(2026, 11, 21, 12, 5).getTime();
  expect(clock(noon, noon)).toBe("12:05");
  expect(clock(yesterday, noon)).toBe("21 Dec, 12:05");
});

it("counts and lists in words", () => {
  expect(plural(1, "address", "addresses")).toBe("1 address");
  expect(plural(1200, "connection")).toBe("1,200 connections");
  expect(people(["Harbor"])).toBe("Harbor");
  expect(people(["Harbor", "Quill"])).toBe("Harbor and Quill");
  expect(people(["Harbor", "Quill", "Cadence"])).toBe("Harbor and 2 others");
});
