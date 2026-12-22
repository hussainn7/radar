import type { Attachment } from "svelte/attachments";

/**
 * Moves focus into a layer when it opens and gives it back when it closes,
 * unless the user has moved on to something else by then.
 */
export function layer(focusFirst = true): Attachment<HTMLElement> {
  return (node) => {
    const before = document.activeElement;
    if (focusFirst) {
      const first = node.querySelector<HTMLElement>("[data-first-focus]");
      (first ?? node).focus({ preventScroll: true });
    }
    return () => {
      const now = document.activeElement;
      const lost = now === null || now === document.body || node.contains(now);
      if (lost && before instanceof HTMLElement && before.isConnected) {
        before.focus({ preventScroll: true });
      }
    };
  };
}
