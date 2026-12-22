<script lang="ts">
  import type { Direction } from "../ipc/generated/Direction";

  let { direction }: { direction: Direction } = $props();
</script>

<!-- The shape says the same as the colour. Text next to it names it. -->
<svg class={direction} viewBox="0 0 12 12" aria-hidden="true">
  {#if direction === "outgoing"}
    <path d="M2.5 9.5 9.5 2.5M4 2.5h5.5V8" />
  {:else if direction === "incoming"}
    <path d="M9.5 2.5l-7 7M2.5 4v5.5H8" />
  {:else}
    <path d="M2 6h8" />
  {/if}
</svg>

<style>
  svg {
    width: 12px;
    height: 12px;
    stroke: var(--unknown);
    stroke-width: 2.6;
  }

  .outgoing {
    stroke: var(--outgoing);
  }

  .incoming {
    stroke: var(--incoming);
  }
</style>
