import { expect, it } from "vitest";
import { dotScale, dotSize } from "./dot";

it("grows from nothing to full size and never beyond", () => {
  expect(dotSize(0)).toBe(0);
  expect(dotSize(1)).toBe(1);
  let before = 0;
  for (let i = 1; i <= 100; i++) {
    const size = dotSize(i / 100);
    expect(size).toBeGreaterThan(before);
    expect(size).toBeLessThanOrEqual(1);
    before = size;
  }
});

it("grows with emphasis", () => {
  expect(dotScale(0)).toBeLessThan(dotScale(1));
  expect(dotScale(1)).toBe(1);
  expect(dotScale(2)).toBeGreaterThan(1);
});
