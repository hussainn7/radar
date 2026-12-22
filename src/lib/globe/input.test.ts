import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { attachInput, type InputHandlers } from "./input";

let canvas: HTMLCanvasElement;
let handlers: { [K in keyof InputHandlers]: ReturnType<typeof vi.fn> };
let detach: () => void;

beforeEach(() => {
  canvas = document.createElement("canvas");
  canvas.setPointerCapture = vi.fn();
  handlers = {
    grab: vi.fn(),
    drag: vi.fn(),
    release: vi.fn(),
    zoom: vi.fn(),
    point: vi.fn(),
    click: vi.fn(),
  };
  detach = attachInput(canvas, handlers as unknown as InputHandlers);
});
afterEach(() => detach());

const send = (type: string, clientX: number, clientY: number) =>
  canvas.dispatchEvent(
    new PointerEvent(type, { clientX, clientY, pointerId: 1, button: 0 }),
  );

it("takes a press that hardly moves as a click", () => {
  send("pointerdown", 100, 100);
  send("pointermove", 102, 101);
  send("pointerup", 102, 101);
  expect(handlers.click).toHaveBeenCalledWith(102, 101);
  expect(handlers.grab).not.toHaveBeenCalled();
});

it("takes a press that moves as a drag, even back to where it began", () => {
  send("pointerdown", 100, 100);
  send("pointermove", 120, 100);
  send("pointermove", 100, 100);
  send("pointerup", 100, 100);
  expect(handlers.click).not.toHaveBeenCalled();
  expect(handlers.grab).toHaveBeenCalledOnce();
  expect(handlers.release).toHaveBeenCalledOnce();
  const total = handlers.drag.mock.calls.reduce((sum, [dx]) => sum + dx, 0);
  expect(total).toBe(0);
});

it("does not click when the system takes the pointer away", () => {
  send("pointerdown", 100, 100);
  send("pointercancel", 100, 100);
  expect(handlers.click).not.toHaveBeenCalled();
});

it("reports where the pointer is, and when it leaves", () => {
  send("pointermove", 5, 6);
  expect(handlers.point).toHaveBeenLastCalledWith({ x: 5, y: 6 });
  send("pointerleave", 0, 0);
  expect(handlers.point).toHaveBeenLastCalledWith(null);
});

it("zooms in on an upward wheel and stops the page from scrolling", () => {
  const event = new WheelEvent("wheel", { deltaY: -50, cancelable: true });
  canvas.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
  expect(handlers.zoom.mock.calls[0]![0]).toBeGreaterThan(1);
});

it("follows a WebKit pinch and ignores the wheel events that come with it", () => {
  const pinch = (type: string, scale: number) =>
    canvas.dispatchEvent(Object.assign(new Event(type), { scale }));
  pinch("gesturestart", 1);
  pinch("gesturechange", 1.5);
  canvas.dispatchEvent(new WheelEvent("wheel", { deltaY: -5, ctrlKey: true }));
  pinch("gesturechange", 3);
  pinch("gestureend", 3);
  expect(handlers.zoom.mock.calls.map(([factor]) => factor)).toEqual([1.5, 2]);
});

it("stops listening", () => {
  detach();
  send("pointermove", 5, 6);
  expect(handlers.point).not.toHaveBeenCalled();
});
