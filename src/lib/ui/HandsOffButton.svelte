<!-- @component The one primary action, or the way back from its result. -->
<script lang="ts">
  import Hand from "./Hand.svelte";
  import type { Session } from "./session.svelte";

  let { session }: { session: Session } = $props();

  let primary: HTMLElement | undefined = $state();

  export function focus() {
    primary?.focus({ preventScroll: true });
  }
</script>

{#if session.recap}
  <div class="replay">
    <button class="button" onclick={() => session.playRecap()}>
      Play the recap
    </button>
    <button class="button back" onclick={() => session.closeReplay()}>
      Back to live
    </button>
  </div>
{:else}
  <button
    class="primary"
    bind:this={primary}
    disabled={!session.canStart}
    aria-keyshortcuts="H"
    title={session.canStart
      ? "Take your hands off the Mac for a minute and see who it talks to (H)"
      : "Ready as soon as Radar is watching"}
    onclick={() => session.startHandsOff()}
  >
    <Hand />
    Hands Off
  </button>
{/if}

<style>
  .replay {
    display: grid;
    grid-auto-rows: 1fr;
    gap: 10px;
    padding-bottom: 3px;
  }

  .replay .button {
    border-radius: var(--radius-m);
  }

  .replay .back {
    --face: var(--live);
    --face-lit: var(--text);
    color: var(--ink);
  }

  .primary {
    display: grid;
    justify-items: center;
    align-content: center;
    gap: 6px;
    border: var(--stroke) solid var(--ink);
    border-radius: var(--radius-l);
    background: var(--action);
    box-shadow:
      inset 0 -8px 0 var(--action-press),
      0 var(--lip) 0 var(--ink);
    color: var(--ink);
    font-size: 19px;
    font-weight: 900;
    white-space: nowrap;
    transition: transform var(--quick);
  }

  .primary:focus-visible {
    border-radius: var(--radius-l);
  }

  .primary:hover:not(:disabled) {
    transform: translateY(-2px);
  }

  .primary:active:not(:disabled) {
    transform: translateY(var(--lip));
    box-shadow: inset 0 -4px 0 var(--action-press);
  }

  .primary:disabled {
    background: var(--panel);
    box-shadow: 0 var(--lip) 0 var(--ink);
    color: var(--text-soft);
  }
</style>
