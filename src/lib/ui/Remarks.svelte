<!-- @component What the list and the globe leave out, so nothing is hidden silently. -->
<script lang="ts">
  import { formatCount } from "./format";
  import type { Session } from "./session.svelte";

  let { session }: { session: Session } = $props();

  const filteredOut = $derived.by(() => {
    const { endpoints, connections } = session.hidden;
    if (endpoints > 0) return formatCount(endpoints, "address");
    if (connections > 0) return formatCount(connections, "connection");
    return null;
  });
  const totals = $derived(session.view.totals);
  const geo = $derived(session.status?.geo);
</script>

<div class="remarks">
  {#if session.isolated !== null}
    {const isolated = $derived(session.isolated)}
    <p>
      Only {session.names.app(isolated)}
      <button class="link" onclick={() => session.toggleIsolated(isolated)}>
        Show all
      </button>
    </p>
  {/if}
  {#if session.filtering}
    <p>
      {filteredOut ?? "Nothing"} hidden by your filter
      <button class="link" onclick={() => session.clearFilters()}>Clear</button>
    </p>
  {/if}
  {#if totals.routesOmitted > 0}
    <p>
      {formatCount(totals.routesOmitted, "smaller arc")} not drawn. The list has all.
    </p>
  {/if}
  {#if geo?.kind === "missing"}
    <p>
      No map data yet, so nothing can be placed on the globe.
      <button class="link" onclick={() => session.openPanel("settings")}>
        Add it
      </button>
    </p>
  {:else if geo?.kind === "failed"}
    <p>
      The map data could not be read.
      <button class="link" onclick={() => session.openPanel("settings")}>
        Details
      </button>
    </p>
  {:else if totals.unmapped > 0}
    <p>{formatCount(totals.unmapped, "address")} not on the globe</p>
  {/if}
</div>

<style>
  .remarks {
    color: var(--text-soft);
    font-size: 12.5px;
  }

  p {
    padding-top: 6px;
  }

  button {
    margin-left: 4px;
  }
</style>
