import type { Session } from "./session.svelte";

export const SHORTCUTS: ReadonlyArray<{ keys: string; action: string }> = [
  { keys: "H", action: "Start Hands Off" },
  { keys: "Space", action: "Pause or resume the display" },
  { keys: "L", action: "Back to live" },
  { keys: "/", action: "Search" },
  { keys: "I", action: "Show or hide the insights" },
  { keys: "S", action: "Open or close the full stats" },
  { keys: "R", action: "Reset the view of the globe" },
  { keys: "P", action: "Hide or show names, addresses and places" },
  { keys: "← →", action: "Go back or forward, when the timeline has focus" },
  { keys: "← → ↑ ↓", action: "Turn the globe, when it has focus" },
  { keys: "+ −", action: "Zoom the globe, when it has focus" },
  { keys: "Esc", action: "Close what is on top, or cancel" },
  { keys: "?", action: "Show these shortcuts" },
];

const NOT_TEXT = new Set(["checkbox", "radio", "range", "button", "submit"]);

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target instanceof HTMLInputElement) return !NOT_TEXT.has(target.type);
  return (
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    target.isContentEditable
  );
}

/** Whether the focused control uses the space bar itself. */
function usesSpace(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    target.closest("button, a[href], input, summary") !== null
  );
}

export function handleShortcut(
  event: KeyboardEvent,
  session: Session,
  focusSearch: () => void,
): void {
  if (event.defaultPrevented || event.isComposing) return;
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  if (isTyping(event.target)) return;

  if (event.key === "Escape") {
    if (session.escape()) event.preventDefault();
    return;
  }
  // While recording, only leaving it and hiding names make sense.
  const key = event.key.toLowerCase();
  if (session.stage === "running" && key !== "p") return;

  switch (key) {
    case " ":
      if (usesSpace(event.target)) return;
      session.togglePlayback();
      break;
    case "l":
      session.goLive();
      break;
    case "/":
      focusSearch();
      break;
    case "r":
      session.globe?.resetCamera();
      break;
    case "h":
      if (!event.repeat) void session.startHandsOff();
      break;
    case "p":
      if (!event.repeat) session.togglePrivacy();
      break;
    case "i":
      session.toggleInsights();
      break;
    case "s":
      session.toggleStats();
      break;
    case "?":
      session.togglePanel("shortcuts");
      break;
    default:
      return;
  }
  event.preventDefault();
}
