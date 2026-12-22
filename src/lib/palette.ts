import type { App } from "./ipc/generated/App";

/**
 * One colour per app, used by the list, the globe and every chart.
 *
 * They differ in lightness as well as hue, so the first seven also stay apart
 * with red-green colour blindness. All reach 3:1 on the panels. No colour can
 * do that on the ocean and the land as well: draw them with an `--ink` outline
 * there.
 */
export const APP_COLORS = [
  "#fe5388",
  "#ffd417",
  "#27ffb0",
  "#44cdff",
  "#b273ff",
  "#dd7f05",
  "#f1a0ba",
  "#b8bc2d",
  "#9a9ffe",
  "#69fdf7",
] as const;

/** For apps beyond the ten slots, and for sockets without a known app. */
export const NEUTRAL_COLOR = "#a9acd8";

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
