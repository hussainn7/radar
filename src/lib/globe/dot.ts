import { clamp } from "./easing";

/** `focus` is 0 dimmed, 1 normal, 2 selected. */
export const dotScale = (focus: number): number =>
  focus < 1 ? 0.6 + 0.4 * focus : 1 + 0.25 * (focus - 1);

/**
 * How large a dot is on its way in, from 0 to 1. This depends on presence
 * alone, which depends on the playhead alone, so replaying backwards plays it
 * backwards.
 */
export const dotSize = (presence: number): number =>
  1 - (1 - clamp(presence, 0, 1)) ** 3;
