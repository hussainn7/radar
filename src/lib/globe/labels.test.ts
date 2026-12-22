import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { besideAnchor, LabelLayer, overlaps, within } from "./labels";
import { View } from "./view";

const GAP = 12;
const NO_INSET = { left: 0, right: 0, top: 0, bottom: 0 };
const view = new View();
view.update({ lat: 0, lon: 0, zoom: 1 }, 800, 600, NO_INSET, 0);

let layer: LabelLayer;

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(100);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(16);
  const canvas = document.createElement("canvas");
  document.body.replaceChildren(canvas);
  layer = new LabelLayer(canvas);
});
afterEach(() => vi.restoreAllMocks());

const shown = () =>
  [...layer.root.children]
    .filter((label) => (label as HTMLElement).style.opacity === "1")
    .map((label) => label.textContent);

it("puts boxes beside an anchor without covering it", () => {
  for (const side of ["left", "right", "above", "below"] as const) {
    const box = besideAnchor(side, 50, 50, 6, 30, 10, {
      x: 0,
      y: 0,
      width: 0,
      height: 0,
    });
    expect(overlaps(box, { x: 48, y: 48, width: 4, height: 4 })).toBe(false);
  }
});

it("compares boxes", () => {
  const bounds = { x: 0, y: 0, width: 100, height: 100 };
  expect(within({ x: 0, y: 0, width: 100, height: 100 }, bounds)).toBe(true);
  expect(within({ x: 1, y: 0, width: 100, height: 100 }, bounds)).toBe(false);
});

it("moves a second label aside and hides one that has no room", () => {
  layer.begin(view, NO_INSET);
  for (const key of ["a", "b", "c", "d", "e", "f"]) {
    layer.add(key, key, 400, 300, GAP, true, "right");
  }
  layer.end();
  expect(shown()).toEqual(["a", "b", "c", "d"]);
});

it("hides labels of places on the far side and labels no longer wanted", () => {
  layer.begin(view, NO_INSET);
  layer.add("a", "A", 200, 100, GAP, true, "right");
  layer.add("b", "B", 400, 300, GAP, false, "right");
  layer.end();
  expect(shown()).toEqual(["A"]);
  layer.begin(view, NO_INSET);
  layer.end();
  expect(shown()).toEqual([]);
});

it("leaves no name in the page once it faded out", () => {
  vi.useFakeTimers();
  layer.setFade(160);
  layer.begin(view, NO_INSET);
  layer.add("a", "Nairobi, Kenya", 200, 100, GAP, true, "right");
  layer.add("b", "Tokyo, Japan", 400, 300, GAP, true, "right");
  layer.end();
  layer.begin(view, NO_INSET);
  layer.end();
  vi.advanceTimersByTime(100);
  layer.begin(view, NO_INSET);
  layer.add("c", "Lima, Peru", 200, 100, GAP, true, "right");
  layer.end();
  vi.advanceTimersByTime(60);
  expect(layer.root.textContent).toBe("Lima, Peru");
  expect(shown()).toEqual(["Lima, Peru"]);
  vi.useRealTimers();
});

it("keeps an element for a place when the order changes", () => {
  layer.begin(view, NO_INSET);
  layer.add("a", "A", 200, 100, GAP, true, "right");
  layer.add("b", "B", 400, 300, GAP, true, "right");
  layer.end();
  const [a] = layer.root.children;
  layer.begin(view, NO_INSET);
  layer.add("b", "B", 400, 300, GAP, true, "right");
  layer.add("a", "A", 200, 100, GAP, true, "right");
  layer.end();
  expect(a!.textContent).toBe("A");
  expect(layer.root.children).toHaveLength(2);
});

it("stays out of the panels", () => {
  layer.begin(view, { ...NO_INSET, right: 350 });
  layer.add("a", "A", 420, 300, GAP, true, "right");
  layer.end();
  const label = layer.root.firstElementChild as HTMLElement;
  expect(label.style.transform).toMatch(/^translate3d\(308/);
});

it("leaves room for the pins and gives way to them", () => {
  layer.begin(view, NO_INSET);
  layer.add("a", "A", 400, 300, 20, true, "right");
  layer.end();
  const label = layer.root.firstElementChild as HTMLElement;
  expect(label.style.transform).toMatch(/^translate3d\(420/);
  layer.begin(view, NO_INSET);
  layer.avoid(450, 300, 10);
  layer.add("a", "A", 400, 300, 20, true, "right");
  layer.end();
  expect(label.style.transform).toMatch(/^translate3d\(280/);
  // With pins all around, a label over a pin is better than none.
  layer.begin(view, NO_INSET);
  for (const [x, y] of [
    [450, 300],
    [350, 300],
    [400, 330],
    [400, 270],
  ]) {
    layer.avoid(x!, y!, 10);
  }
  layer.add("a", "A", 400, 300, 20, true, "right");
  layer.end();
  expect(shown()).toEqual(["A"]);
});

it("gives a flag at the beginning its own box", () => {
  layer.begin(view, NO_INSET);
  layer.add("a", "🇩🇪 Berlin", 200, 100, GAP, true, "right");
  layer.add("b", "Berlin 🇩🇪", 400, 300, GAP, true, "right");
  layer.end();
  const [flagged, plain] = layer.root.children;
  expect(flagged!.firstElementChild!.textContent).toBe("🇩🇪");
  expect(flagged!.lastChild!.textContent).toBe("Berlin");
  expect(plain!.childElementCount).toBe(0);
});

it("removes its elements", () => {
  layer.dispose();
  expect(document.querySelector("[data-globe-labels]")).toBeNull();
});
