<!-- @component A panel in the one place on the right. -->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { layer } from "./focus";
  import Glyph from "./Glyph.svelte";

  interface Props {
    title: string;
    /** In front of the title. */
    picture?: Snippet;
    /** Moves focus to the title whenever it changes. */
    focusKey?: number;
    onclose: () => void;
    children: Snippet;
  }

  let { title, picture, focusKey = 0, onclose, children }: Props = $props();

  let heading: HTMLElement;

  $effect(() => {
    if (focusKey > 0) heading.focus({ preventScroll: true });
  });
</script>

<aside class="panel" aria-label={title} {@attach layer()}>
  <div class="head">
    {@render picture?.()}
    <h2 class="selectable" tabindex="-1" data-first-focus bind:this={heading}>
      {title}
    </h2>
    <button
      class="button round"
      aria-label="Close"
      aria-keyshortcuts="Escape"
      title="Close (Esc)"
      onclick={onclose}
    >
      <Glyph name="close" />
    </button>
  </div>
  {@render children()}
</aside>

<style>
  aside {
    display: flex;
    flex-direction: column;
    max-height: 100%;
    padding: 12px 14px;
    animation: appear 240ms var(--ease);
  }

  .head {
    display: flex;
    align-items: center;
    gap: 10px;
    padding-bottom: 8px;
  }

  h2 {
    flex: 1;
    min-width: 0;
    font-size: 16px;
    line-height: 1.2;
    overflow-wrap: anywhere;
  }
</style>
