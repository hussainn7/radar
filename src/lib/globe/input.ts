export interface InputHandlers {
  grab(): void;
  /** Pixels since the previous move and the milliseconds they took. */
  drag(dx: number, dy: number, ms: number): void;
  /** `still` is how long the pointer rested before the release. */
  release(still: number): void;
  zoom(factor: number): void;
  /** Position in the canvas, or `null` when the pointer left it. */
  point(position: { x: number; y: number } | null): void;
  click(x: number, y: number): void;
}

/** A press that moves farther than this many pixels is a drag. */
const CLICK_TRAVEL = 4;
const LINE_HEIGHT = 16;

/** WebKit reports trackpad pinches with these instead of control-wheel. */
interface WebKitGestureEvent extends UIEvent {
  scale: number;
}

/** Pointer, wheel and pinch input on the canvas. Returns the detach function. */
export function attachInput(
  canvas: HTMLCanvasElement,
  handlers: InputHandlers,
): () => void {
  const listening = new AbortController();
  const { signal } = listening;
  const position = { x: 0, y: 0 };
  let pressed: number | null = null;
  let travelled = 0;
  let dragging = false;
  let movedAt = 0;
  let lastX = 0;
  let lastY = 0;
  /** Scale of the running pinch gesture, or `null` between gestures. */
  let pinch: number | null = null;

  const locate = (event: MouseEvent): void => {
    const box = canvas.getBoundingClientRect();
    position.x = event.clientX - box.left;
    position.y = event.clientY - box.top;
  };

  const finish = (event: PointerEvent, clicked: boolean): void => {
    if (event.pointerId !== pressed) return;
    pressed = null;
    locate(event);
    if (dragging) handlers.release(event.timeStamp - movedAt);
    else if (clicked) handlers.click(position.x, position.y);
    dragging = false;
  };

  canvas.addEventListener(
    "pointerdown",
    (event) => {
      if (event.button !== 0 || pressed !== null) return;
      pressed = event.pointerId;
      canvas.setPointerCapture(event.pointerId);
      travelled = 0;
      dragging = false;
      movedAt = event.timeStamp;
      lastX = event.clientX;
      lastY = event.clientY;
    },
    { signal },
  );

  canvas.addEventListener(
    "pointermove",
    (event) => {
      locate(event);
      if (event.pointerId !== pressed) {
        if (pressed === null) handlers.point(position);
        return;
      }
      const dx = event.clientX - lastX;
      const dy = event.clientY - lastY;
      travelled = Math.max(travelled, Math.hypot(dx, dy));
      if (!dragging) {
        if (travelled <= CLICK_TRAVEL) return;
        dragging = true;
        handlers.grab();
      }
      handlers.drag(dx, dy, event.timeStamp - movedAt);
      lastX = event.clientX;
      lastY = event.clientY;
      movedAt = event.timeStamp;
    },
    { signal },
  );

  canvas.addEventListener("pointerup", (event) => finish(event, true), {
    signal,
  });
  canvas.addEventListener("pointercancel", (event) => finish(event, false), {
    signal,
  });
  canvas.addEventListener("pointerleave", () => handlers.point(null), {
    signal,
  });

  canvas.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      if (pinch !== null) return;
      const unit =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE ? LINE_HEIGHT : 1;
      const rate = event.ctrlKey ? 0.01 : 0.0016;
      const delta = Math.max(-120, Math.min(120, event.deltaY * unit));
      handlers.zoom(Math.exp(-delta * rate));
    },
    { signal, passive: false },
  );

  canvas.addEventListener(
    "gesturestart",
    (event) => {
      event.preventDefault();
      pinch = (event as WebKitGestureEvent).scale;
    },
    { signal },
  );
  canvas.addEventListener(
    "gesturechange",
    (event) => {
      event.preventDefault();
      const { scale } = event as WebKitGestureEvent;
      if (pinch !== null) handlers.zoom(scale / pinch);
      pinch = scale;
    },
    { signal },
  );

  canvas.addEventListener("gestureend", () => (pinch = null), { signal });

  return () => listening.abort();
}
