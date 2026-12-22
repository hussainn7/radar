import type { Attachment } from "svelte/attachments";

/**
 * Marks a scrolling element with `data-more` while there is something below
 * its lower edge. The style sheet marks that edge, because macOS hides its
 * scroll bars.
 */
export const scrollHint: Attachment<HTMLElement> = (node) => {
  const update = () => {
    const rest = node.scrollHeight - node.clientHeight - node.scrollTop;
    node.toggleAttribute("data-more", rest > 4);
  };
  update();
  node.addEventListener("scroll", update, { passive: true });
  if (typeof ResizeObserver === "undefined") {
    return () => node.removeEventListener("scroll", update);
  }
  const observer = new ResizeObserver(update);
  observer.observe(node);
  for (const child of node.children) observer.observe(child);
  return () => {
    node.removeEventListener("scroll", update);
    observer.disconnect();
  };
};
