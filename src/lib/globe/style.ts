import { NEUTRAL_COLOR } from "../palette";

/** sRGB, 0 to 1. Shaders write these directly: the shading is part of them. */
export type Rgb = readonly [number, number, number];

const rgb = (hex: string): Rgb => {
  const value = Number.parseInt(hex.slice(1), 16);
  return [
    ((value >> 16) & 255) / 255,
    ((value >> 8) & 255) / 255,
    (value & 255) / 255,
  ];
};

export const blend = (a: Rgb, b: Rgb, t: number): Rgb => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

/** The tokens of `src/theme.css` that the globe uses, under the same names. */
export const COLORS = {
  sky: rgb("#17184b"),
  skyDeep: rgb("#0f1038"),
  panel: rgb("#2a2c74"),
  panelRaised: rgb("#383b93"),
  line: rgb("#4a4eb0"),
  ink: rgb("#0e0f36"),
  text: rgb("#ffffff"),
  textSoft: rgb("#c9ccf7"),
  ocean: rgb("#2f8cff"),
  oceanShade: rgb("#1f6ce0"),
  oceanLight: rgb("#62b2ff"),
  land: rgb("#72dd7c"),
  landShade: rgb("#45b566"),
  landLight: rgb("#a4f0a0"),
  ice: rgb("#f4fbff"),
  outgoing: rgb("#4cd9f5"),
  incoming: rgb("#ffb648"),
  unknown: rgb("#a9acd8"),
  action: rgb("#ff6b81"),
  notice: rgb("#ffd23f"),
} as const;

export const NEUTRAL: Rgb = rgb(NEUTRAL_COLOR);

const parsed = new Map<string, Rgb>();

/** A colour of the form `#rrggbb`. Anything else is neutral. */
export function parseColor(text: string | undefined): Rgb {
  if (text === undefined) return NEUTRAL;
  let color = parsed.get(text);
  if (!color) {
    color = /^#[0-9a-f]{6}$/i.test(text) ? rgb(text) : NEUTRAL;
    parsed.set(text, color);
  }
  return color;
}

export const cssColor = (color: Rgb): string =>
  `rgb(${color.map((c) => Math.round(c * 255)).join(" ")})`;
