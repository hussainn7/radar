<script lang="ts">
  import { SHORTCUTS } from "./keyboard";
  import { scrollHint } from "./scroll";
  import type { Session } from "./session.svelte";
  import SidePanel from "./SidePanel.svelte";

  let { session }: { session: Session } = $props();
</script>

<SidePanel title="Keyboard shortcuts" onclose={() => session.closePanel()}>
  <dl class="scroller" {@attach scrollHint}>
    {#each SHORTCUTS as { keys, action } (action)}
      <dt><kbd>{keys}</kbd></dt>
      <dd>{action}</dd>
    {/each}
  </dl>
</SidePanel>

<style>
  dl {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 8px 12px;
    align-items: center;
  }

  dd {
    color: var(--text-soft);
  }

  kbd {
    display: inline-block;
    min-width: 32px;
    padding: 3px 8px;
    border-radius: 8px;
    background: var(--panel-raised);
    box-shadow: 0 2px 0 var(--ink);
    font: inherit;
    font-weight: 800;
    text-align: center;
    white-space: nowrap;
  }
</style>
