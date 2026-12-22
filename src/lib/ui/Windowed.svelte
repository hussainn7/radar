<!--
  @component
  A long list that renders only the rows in sight, plus the active one so that
  it never loses focus. Rows are positioned by the caller through `topOf`.
-->
<script lang="ts">
  import { tick, type Snippet } from "svelte";
  import type { Attachment } from "svelte/attachments";
  import type { HTMLAttributes } from "svelte/elements";
  import { scrollHint } from "./scroll";

  interface Props {
    count: number;
    /** Offset of a row. `topOf(count)` is the height of the whole list. */
    topOf: (index: number) => number;
    keyOf: (index: number) => string;
    active: number;
    role: "tree" | "listbox";
    label: string;
    onmove: (index: number) => void;
    /** Handles keys other than those that move. */
    onkey?: (event: KeyboardEvent, index: number) => void;
    /** Someone is pointing at or moving through the rows. */
    onhold?: () => void;
    onrelease?: () => void;
    row: Snippet<[index: number, top: number, active: boolean]>;
  }

  let {
    count,
    topOf,
    keyOf,
    active,
    role,
    label,
    onmove,
    onkey,
    onhold,
    onrelease,
    row,
  }: Props = $props();

  const OVERSCAN = 240;
  let viewport: HTMLElement;
  let scrollTop = $state(0);
  let viewHeight = $state(720);

  const visible = $derived.by(() => {
    const first = indexAt(scrollTop - OVERSCAN);
    const last = indexAt(scrollTop + viewHeight + OVERSCAN);
    const rows: number[] = [];
    if (active >= 0 && active < first) rows.push(active);
    for (let i = first; i <= last && i < count; i += 1) rows.push(i);
    if (active > last && active < count) rows.push(active);
    return rows;
  });

  /** The last row that starts at or above `offset`. */
  function indexAt(offset: number): number {
    let low = 0;
    let high = Math.max(0, count - 1);
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (topOf(middle) <= offset) low = middle;
      else high = middle - 1;
    }
    return low;
  }

  const measure: Attachment<HTMLElement> = (node) => {
    const read = () => {
      if (node.clientHeight > 0) viewHeight = node.clientHeight;
    };
    read();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(read);
    observer.observe(node);
    return () => observer.disconnect();
  };

  export async function reveal(index: number, focus: boolean) {
    const top = topOf(index);
    const bottom = topOf(index + 1);
    if (top < viewport.scrollTop) viewport.scrollTop = top;
    else if (bottom > viewport.scrollTop + viewHeight) {
      viewport.scrollTop = bottom - viewHeight;
    }
    scrollTop = viewport.scrollTop;
    await tick();
    if (focus) {
      viewport
        .querySelector<HTMLElement>('[tabindex="0"]')
        ?.focus({ preventScroll: true });
    }
  }

  function handleKey(event: KeyboardEvent) {
    onhold?.();
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const page = Math.max(1, Math.floor(viewHeight / 40) - 1);
    const target = {
      ArrowDown: active + 1,
      ArrowUp: active - 1,
      PageDown: active + page,
      PageUp: active - page,
      Home: 0,
      End: count - 1,
    }[event.key];
    if (target === undefined) return onkey?.(event, active);
    event.preventDefault();
    const index = Math.min(count - 1, Math.max(0, target));
    onmove(index);
    void reveal(index, true);
  }

  const events: HTMLAttributes<HTMLElement> = {
    onscroll: () => (scrollTop = viewport.scrollTop),
    onpointermove: () => onhold?.(),
    onpointerleave: () => onrelease?.(),
    onkeydown: handleKey,
  };
</script>

<div
  class="scroller"
  {role}
  aria-label={label}
  bind:this={viewport}
  {@attach measure}
  {@attach scrollHint}
  {...events}
>
  <div class="content" role="presentation" style:height="{topOf(count)}px">
    {#each visible as index (keyOf(index))}
      {@render row(index, topOf(index), index === active)}
    {/each}
  </div>
</div>

<style>
  .content {
    position: relative;
    /* Rows on their way to a new place do not make the list longer. */
    overflow: clip;
  }
</style>
