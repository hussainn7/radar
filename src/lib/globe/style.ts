/** sRGB, 0 to 1. Shaders write these directly: there is no lighting. */
export type Rgb = readonly [number, number, number];

const rgb = (hex: number): Rgb => [
  ((hex >> 16) & 255) / 255,
  ((hex >> 8) & 255) / 255,
  (hex & 255) / 255,
];

export const COLORS = {
  background: rgb(0x07090c),
  sphere: rgb(0x0c1014),
  sphereEdge: rgb(0x151b21),
  land: rgb(0x16191c),
  coast: rgb(0xe9dfc9),
  marker: rgb(0xf4ecdc),
  outgoing: rgb(0x55cfe2),
  incoming: rgb(0xf0a63c),
  unknown: rgb(0xa5a7b2),
} as const;
