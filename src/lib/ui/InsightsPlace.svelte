<!-- @component The insights, as a column on the right or wide over the globe. -->
<script lang="ts">
  import InsightsPanel from "../insights/InsightsPanel.svelte";
  import { layer } from "./focus";
  import Glyph from "./Glyph.svelte";
  import { scrollHint } from "./scroll";
  import type { Session } from "./session.svelte";

  let { session, wide }: { session: Session; wide: boolean } = $props();

  const range = $derived(
    session.recap && {
      start: session.recap.startedAt,
      end: session.recap.endedAt,
    },
  );
  // Live, the playhead sweeps through the newest second. Whole samples do here.
  const at = $derived(
    session.clockMode === "live" ? session.now : session.playhead,
  );
  const title = $derived(wide ? "Stats" : "Insights");
</script>

<section class="panel" aria-label={title} tabindex="-1" {@attach layer(wide)}>
  <h2 class="visually-hidden">{title}</h2>
  <!-- On the corner, so that the numbers get all of the panel. -->
  <button
    class="button round"
    aria-label="Close"
    title={wide ? "Close (Esc)" : "Hide (I)"}
    onclick={() => (wide ? session.toggleStats() : session.toggleInsights())}
  >
    <Glyph name="close" />
  </button>
  <div class="scroller" {@attach scrollHint}>
    {#if session.empty}
      <p>Numbers appear here after the first look.</p>
    {:else}
      <InsightsPanel
        store={session.store}
        revision={session.revision}
        {at}
        {range}
        appId={session.isolated}
        names={session.names}
        color={session.color}
        picture={session.picture}
        {wide}
        reducedMotion={session.reducedMotion}
        onApp={session.isolate}
      />
    {/if}
  </div>
</section>

<style>
  p {
    color: var(--text-soft);
  }

  section {
    position: relative;
    display: flex;
    flex-direction: column;
    height: 100%;
    padding: 12px;
    animation: appear 240ms var(--ease);
  }

  /* Rows reach a little over the column, for their highlight. */
  .scroller {
    margin-inline: -6px;
    padding-inline: 6px;
  }

  button {
    position: absolute;
    top: -13px;
    right: -13px;
    z-index: 1;
    border: var(--stroke) solid var(--line);
  }
</style>
