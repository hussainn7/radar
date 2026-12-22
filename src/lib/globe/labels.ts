import { COLORS } from "./style";
import type { View } from "./view";

const LIMIT = 10;
const GAP = 11;
const MARGIN = 8;

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type Side = "right" | "left" | "above" | "below";

const SIDES: readonly Side[] = ["right", "left", "above", "below"];

/** Top left corner of a label beside its anchor. */
export function besideAnchor(
  side: Side,
  x: number,
  y: number,
  width: number,
  height: number,
  out: Box,
): Box {
  out.width = width;
  out.height = height;
  out.x =
    side === "right"
      ? x + GAP
      : side === "left"
        ? x - GAP - width
        : x - width / 2;
  out.y =
    side === "above"
      ? y - GAP - height
      : side === "below"
        ? y + GAP
        : y - height / 2;
  return out;
}

export const overlaps = (a: Box, b: Box, margin = 3): boolean =>
  a.x < b.x + b.width + margin &&
  b.x < a.x + a.width + margin &&
  a.y < b.y + b.height + margin &&
  b.y < a.y + a.height + margin;

export const within = (box: Box, bounds: Box): boolean =>
  box.x >= bounds.x &&
  box.y >= bounds.y &&
  box.x + box.width <= bounds.x + bounds.width &&
  box.y + box.height <= bounds.y + bounds.height;

interface Label {
  element: HTMLElement;
  key: string;
  text: string;
  side: Side | null;
  shown: boolean;
  width: number;
  height: number;
  box: Box;
}

/**
 * A few names next to their places, as elements in a layer over the canvas:
 * system text rendering is sharper than anything drawn in the scene. Add the
 * wanted labels in order of importance between `begin` and `end`; one that
 * finds no free side stays hidden.
 */
export class LabelLayer {
  readonly root: HTMLElement;
  private readonly pool: Label[] = [];
  private readonly bounds: Box = { x: 0, y: 0, width: 0, height: 0 };
  private used = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.root = document.createElement("div");
    this.root.setAttribute("aria-hidden", "true");
    this.root.dataset["globeLabels"] = "";
    Object.assign(this.root.style, {
      position: "absolute",
      overflow: "hidden",
      pointerEvents: "none",
      contain: "strict",
    });
    canvas.after(this.root);
  }

  place(canvas: HTMLCanvasElement): void {
    Object.assign(this.root.style, {
      left: `${canvas.offsetLeft}px`,
      top: `${canvas.offsetTop}px`,
      width: `${canvas.clientWidth}px`,
      height: `${canvas.clientHeight}px`,
    });
  }

  setFade(ms: number): void {
    this.root.style.setProperty("--globe-label-fade", `${ms}ms`);
  }

  begin(
    view: View,
    inset: { left: number; right: number; top: number; bottom: number },
  ): void {
    this.used = 0;
    this.bounds.x = inset.left + MARGIN;
    this.bounds.y = inset.top + MARGIN;
    this.bounds.width = view.width - inset.left - inset.right - 2 * MARGIN;
    this.bounds.height = view.height - inset.top - inset.bottom - 2 * MARGIN;
  }

  get full(): boolean {
    return this.used >= LIMIT;
  }

  /** `visible` is false for a place on the far side. */
  add(
    key: string,
    text: string,
    x: number,
    y: number,
    visible: boolean,
    outward: "left" | "right",
  ): void {
    if (this.full) return;
    const label = this.take(key);
    if (label.text !== text) {
      label.text = text;
      label.element.textContent = text;
      label.width = label.element.offsetWidth;
      label.height = label.element.offsetHeight;
    }
    const side = visible ? this.freeSide(label, x, y, outward) : null;
    if (side) {
      label.side = side;
      besideAnchor(side, x, y, label.width, label.height, label.box);
      label.element.style.transform = `translate3d(${label.box.x.toFixed(2)}px, ${label.box.y.toFixed(2)}px, 0)`;
    }
    this.show(label, side !== null);
  }

  /** Hides what was not added since `begin`. */
  end(): void {
    for (let i = this.used; i < this.pool.length; i++) {
      const label = this.pool[i]!;
      this.show(label, false);
      label.key = "";
      label.side = null;
    }
  }

  dispose(): void {
    this.root.remove();
  }

  /** Keeps the side it had for as long as that works, so labels do not hop. */
  private freeSide(
    label: Label,
    x: number,
    y: number,
    outward: "left" | "right",
  ): Side | null {
    if (label.side && this.fits(label, label.side, x, y)) return label.side;
    if (this.fits(label, outward, x, y)) return outward;
    for (const side of SIDES) if (this.fits(label, side, x, y)) return side;
    return null;
  }

  private fits(label: Label, side: Side, x: number, y: number): boolean {
    const box = besideAnchor(side, x, y, label.width, label.height, label.box);
    if (!within(box, this.bounds)) return false;
    for (let i = 0; i < this.used - 1; i++) {
      const other = this.pool[i]!;
      if (other.shown && overlaps(box, other.box)) return false;
    }
    return true;
  }

  /** The pooled label that already has this key, moved to the next position. */
  private take(key: string): Label {
    let index = this.used;
    while (index < this.pool.length && this.pool[index]!.key !== key) index++;
    if (index === this.pool.length) {
      index = this.used;
      while (index < this.pool.length && this.pool[index]!.key !== "") index++;
      if (index === this.pool.length) this.pool.push(this.create());
    }
    const label = this.pool[index]!;
    this.pool[index] = this.pool[this.used]!;
    this.pool[this.used++] = label;
    if (label.key !== key) {
      label.key = key;
      label.side = null;
    }
    return label;
  }

  private show(label: Label, shown: boolean): void {
    if (label.shown === shown) return;
    label.shown = shown;
    label.element.style.opacity = shown ? "1" : "0";
  }

  private create(): Label {
    const element = document.createElement("div");
    const ink = cssColor(COLORS.marker);
    const ground = cssColor(COLORS.background);
    Object.assign(element.style, {
      position: "absolute",
      left: "0",
      top: "0",
      opacity: "0",
      color: ink,
      fontFamily: "inherit",
      fontSize: "12px",
      fontWeight: "500",
      lineHeight: "16px",
      letterSpacing: "0.01em",
      whiteSpace: "nowrap",
      willChange: "transform, opacity",
      // A dark outline cuts the text free of the lines behind it.
      textShadow: [1, 1, 2, 3].map((r) => `0 0 ${r}px ${ground}`).join(", "),
      transition: "opacity var(--globe-label-fade, 160ms) ease-out",
    });
    this.root.append(element);
    return {
      element,
      key: "",
      text: "",
      side: null,
      shown: false,
      width: 0,
      height: 0,
      box: { x: 0, y: 0, width: 0, height: 0 },
    };
  }
}

const cssColor = (rgb: readonly number[]): string =>
  `rgb(${rgb.map((c) => Math.round(c * 255)).join(" ")})`;
