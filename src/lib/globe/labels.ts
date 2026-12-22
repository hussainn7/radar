import { COLORS, cssColor } from "./style";
import type { View } from "./view";

const LIMIT = 10;
const MOST_OBSTACLES = 64;
const MARGIN = 8;

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

const newBox = (): Box => ({ x: 0, y: 0, width: 0, height: 0 });

export type Side = "right" | "left" | "above" | "below";

const SIDES: readonly Side[] = ["right", "left", "above", "below"];

/** Top left corner of a label `gap` pixels beside its anchor. */
export function besideAnchor(
  side: Side,
  x: number,
  y: number,
  gap: number,
  width: number,
  height: number,
  out: Box,
): Box {
  out.width = width;
  out.height = height;
  out.x =
    side === "right"
      ? x + gap
      : side === "left"
        ? x - gap - width
        : x - width / 2;
  out.y =
    side === "above"
      ? y - gap - height
      : side === "below"
        ? y + gap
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
  private readonly bounds = newBox();
  private readonly obstacles: Box[] = [];
  private blocked = 0;
  private used = 0;
  private fade = 0;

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
    this.fade = ms;
    this.root.style.setProperty("--globe-label-fade", `${ms}ms`);
  }

  begin(
    view: View,
    inset: { left: number; right: number; top: number; bottom: number },
  ): void {
    this.used = this.blocked = 0;
    this.bounds.x = inset.left + MARGIN;
    this.bounds.y = inset.top + MARGIN;
    this.bounds.width = view.width - inset.left - inset.right - 2 * MARGIN;
    this.bounds.height = view.height - inset.top - inset.bottom - 2 * MARGIN;
  }

  get full(): boolean {
    return this.used >= LIMIT;
  }

  /** Something that labels should not cover, if they can help it. */
  avoid(x: number, y: number, radius: number): void {
    if (this.blocked >= MOST_OBSTACLES) return;
    const box = (this.obstacles[this.blocked++] ??= newBox());
    box.x = x - radius;
    box.y = y - radius;
    box.width = box.height = 2 * radius;
  }

  /**
   * `gap` is the room to leave around the anchor. `visible` is false for a place
   * on the far side.
   */
  add(
    key: string,
    text: string,
    x: number,
    y: number,
    gap: number,
    visible: boolean,
    preferred: Side,
  ): void {
    if (this.full) return;
    const label = this.take(key);
    if (label.text !== text) {
      label.text = text;
      write(label.element, text);
      label.width = label.element.offsetWidth;
      label.height = label.element.offsetHeight;
    }
    const side = visible ? this.freeSide(label, x, y, gap, preferred) : null;
    if (side) {
      label.side = side;
      besideAnchor(side, x, y, gap, label.width, label.height, label.box);
      label.element.style.transform = `translate3d(${label.box.x.toFixed(2)}px, ${label.box.y.toFixed(2)}px, 0)`;
    }
    this.show(label, side !== null);
  }

  /** Hides what was not added since `begin`. */
  end(): void {
    for (let i = this.used; i < this.pool.length; i++) {
      const label = this.pool[i]!;
      this.show(label, false);
      if (label.key === "") continue;
      label.key = "";
      label.side = null;
      // A name that is no longer wanted must not stay in the page: it may be
      // gone because privacy mode is on.
      setTimeout(() => this.clear(label), this.fade);
    }
  }

  dispose(): void {
    this.root.remove();
  }

  /**
   * Keeps the side it had for as long as that works, so labels do not hop. A
   * side that covers an obstacle is better than none.
   */
  private freeSide(
    label: Label,
    x: number,
    y: number,
    gap: number,
    preferred: Side,
  ): Side | null {
    for (const strict of [true, false]) {
      const { side } = label;
      if (side && this.fits(label, side, x, y, gap, strict)) return side;
      if (this.fits(label, preferred, x, y, gap, strict)) return preferred;
      for (const other of SIDES) {
        if (this.fits(label, other, x, y, gap, strict)) return other;
      }
    }
    return null;
  }

  private fits(
    label: Label,
    side: Side,
    x: number,
    y: number,
    gap: number,
    strict: boolean,
  ): boolean {
    const { width, height, box } = label;
    besideAnchor(side, x, y, gap, width, height, box);
    if (!within(box, this.bounds)) return false;
    for (let i = 0; i < this.used - 1; i++) {
      const other = this.pool[i]!;
      if (other.shown && overlaps(box, other.box)) return false;
    }
    for (let i = 0; strict && i < this.blocked; i++) {
      if (overlaps(box, this.obstacles[i]!, 0)) return false;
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

  /** Unless something else uses it by now. */
  private clear(label: Label): void {
    if (label.key !== "") return;
    label.text = "";
    label.element.textContent = "";
  }

  private show(label: Label, shown: boolean): void {
    if (label.shown === shown) return;
    label.shown = shown;
    label.element.style.opacity = shown ? "1" : "0";
  }

  private create(): Label {
    const element = document.createElement("div");
    Object.assign(element.style, {
      position: "absolute",
      left: "0",
      top: "0",
      display: "flex",
      alignItems: "center",
      gap: "4px",
      padding: "3px 10px 4px",
      border: `2px solid ${cssColor(COLORS.ink)}`,
      borderRadius: "11px",
      opacity: "0",
      color: cssColor(COLORS.text),
      background: cssColor(COLORS.panel),
      fontFamily: '"SF Pro Rounded", ui-rounded, system-ui, sans-serif',
      fontSize: "13px",
      fontWeight: "700",
      lineHeight: "18px",
      whiteSpace: "nowrap",
      willChange: "transform, opacity",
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
      box: newBox(),
    };
  }
}

/** A flag is a pair of these. */
const FLAG = /^\p{Regional_Indicator}{2}/u;

/** A flag at the beginning gets its own box, a little larger than the text. */
function write(element: HTMLElement, text: string): void {
  const [flag] = FLAG.exec(text) ?? [];
  if (!flag) {
    element.textContent = text;
    return;
  }
  const picture = document.createElement("span");
  picture.textContent = flag;
  // The picture has empty space on both sides.
  Object.assign(picture.style, { fontSize: "16px", margin: "0 -3px 0 -2px" });
  element.replaceChildren(picture, text.slice(flag.length).trimStart());
}
