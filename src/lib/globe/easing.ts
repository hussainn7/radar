/** Exponential approach, independent of the frame rate. Lands exactly. */
export function approach(
  current: number,
  target: number,
  perSecond: number,
  ms: number,
  snap = 0.002,
): number {
  if (current === target) return target;
  const next = target + (current - target) * Math.exp((-perSecond * ms) / 1000);
  return Math.abs(next - target) <= snap ? target : next;
}

export const clamp = (value: number, low: number, high: number): number =>
  value < low ? low : value > high ? high : value;

export const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

export function smoothstep(low: number, high: number, value: number): number {
  const t = clamp((value - low) / (high - low), 0, 1);
  return t * t * (3 - 2 * t);
}

export const easeInOut = (t: number): number =>
  t < 0.5 ? 4 * t * t * t : 1 - (2 - 2 * t) ** 3 / 2;
