import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { NEUTRAL_COLOR } from "../palette";
import { COLORS, cssColor, NEUTRAL, parseColor } from "./style";

const theme = readFileSync("src/theme.css", "utf8");

it("has the same colours as the theme", () => {
  for (const [name, color] of Object.entries(COLORS)) {
    const token = name.replace(
      /[A-Z]/g,
      (letter) => `-${letter.toLowerCase()}`,
    );
    const [, hex] =
      new RegExp(`--${token}:\\s*(#[0-9a-f]{6})`).exec(theme) ?? [];
    expect(hex, token).toBeDefined();
    expect(cssColor(color), token).toBe(cssColor(parseColor(hex)));
  }
});

it("reads colours of apps and falls back to neutral", () => {
  expect(cssColor(parseColor("#FF5277"))).toBe("rgb(255 82 119)");
  // The same object every time: comparing colours is comparing references.
  expect(parseColor("#ff5277")).toBe(parseColor("#ff5277"));
  expect(parseColor(undefined)).toBe(NEUTRAL);
  expect(parseColor("tomato")).toBe(NEUTRAL);
  expect(cssColor(NEUTRAL)).toBe(cssColor(parseColor(NEUTRAL_COLOR)));
});
