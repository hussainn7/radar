<!-- @component Short messages over the globe: a failed command, picking, no globe. -->
<script lang="ts">
  import type { Session } from "./session.svelte";

  let { session }: { session: Session } = $props();

  const missing = $derived.by(() => {
    if (session.stage === "running") return null;
    switch (session.globeState) {
      case "noWebgl":
        return "The globe cannot be drawn here: it needs WebGL.";
      case "failed":
        return "The globe could not be drawn.";
      default:
        return null;
    }
  });
</script>

<div class="banner">
  {#if session.notice}
    {const { text, detail } = $derived(session.notice)}
    <p role="alert">
      {text}
      {#if detail}<span>{session.names.detail(detail)}</span>{/if}
    </p>
    <button class="button" onclick={() => session.dismissNotice()}>
      Dismiss
    </button>
  {:else if session.pickingOrigin}
    <p>Click the globe where the arcs should start.</p>
    <button class="button" onclick={() => (session.pickingOrigin = false)}>
      Cancel
    </button>
  {:else if missing}
    <p>
      {missing}
      <span>The list has every connection.</span>
    </p>
  {/if}
</div>

<style>
  .banner {
    position: absolute;
    top: 0;
    left: 50%;
    z-index: 1;
    display: flex;
    align-items: center;
    gap: 12px;
    width: max-content;
    max-width: 100%;
    padding: 10px 10px 10px 16px;
    border-radius: var(--radius-m);
    background: var(--notice);
    box-shadow: 0 var(--lip) 0 var(--ink);
    color: var(--ink);
    font-weight: 700;
    transform: translateX(-50%);
    pointer-events: auto;
  }

  .banner:not(:has(p)) {
    display: none;
  }

  p {
    max-width: 46ch;
    padding-right: 6px;
    -webkit-user-select: text;
    user-select: text;
  }

  span {
    display: block;
    font-weight: 500;
  }

  button {
    color: var(--text);
  }
</style>
