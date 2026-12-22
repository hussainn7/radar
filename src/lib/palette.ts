import type { App } from "./ipc/generated/App";

/**
 * One colour per app, used by the list, the globe and every chart.
 *
 * They differ in lightness as well as hue, so the first seven also stay apart
 * with red-green colour blindness (OKLab distance 9 or more). All reach 3:1 on
 * the panels and on the ocean. On land they need a dark edge.
 */
export const APP_COLORS = [
  "#46e2c5",
  "#e78d48",
  "#a3b4fb",
  "#cb5a6b",
  "#e1d160",
  "#9e6cc9",
  "#3cacb7",
  "#da8ca0",
  "#a0a44a",
  "#618ddc",
] as const;

/** For apps beyond the ten slots, and for sockets without a known app. */
export const NEUTRAL_COLOR = "#8d96ab";

const KIND_ORDER = {
  app: 0,
  commandLine: 1,
  system: 2,
  unattributed: 3,
} as const;

/**
 * Hands out slots once and never moves them, so an app keeps its colour while
 * others come and go. Apps a person recognises are served before system
 * processes.
 */
export class AppColors {
  readonly #slots = new Map<string, string>();

  /** `apps` in order of importance. Returns whether anything was assigned. */
  assign(apps: Iterable<App>): boolean {
    const waiting = [...apps].filter(
      (app) => app.kind !== "unattributed" && !this.#slots.has(app.id),
    );
    waiting.sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind]);
    const free = APP_COLORS.slice(
      this.#slots.size,
      this.#slots.size + waiting.length,
    );
    free.forEach((color, index) => {
      const app = waiting[index];
      if (app) this.#slots.set(app.id, color);
    });
    return free.length > 0;
  }

  of(appId: string): string {
    return this.#slots.get(appId) ?? NEUTRAL_COLOR;
  }

  /** For `GlobeView.colors`. */
  get all(): ReadonlyMap<string, string> {
    return this.#slots;
  }
}
