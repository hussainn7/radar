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
  sky: rgb("#0b1020"),
  skyDeep: rgb("#060912"),
  panel: rgb("#131929"),
  line: rgb("#2f3a57"),
  ink: rgb("#05070f"),
  text: rgb("#f3f5fa"),
  textSoft: rgb("#a3adc4"),
  ocean: rgb("#142c50"),
  oceanShade: rgb("#0b1a33"),
  oceanLight: rgb("#21477a"),
  land: rgb("#3d7266"),
  landShade: rgb("#24493f"),
  landLight: rgb("#5d9a86"),
  ice: rgb("#b9cad9"),
  outgoing: rgb("#5cc8f2"),
  incoming: rgb("#f0b44c"),
  unknown: rgb("#8d96ab"),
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
