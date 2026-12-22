<!-- @component How far away the other side is. -->
<script lang="ts">
  import type { Slice } from "./derive";
  import { plural, share } from "./format";
  import type { Zone } from "./kinds";
  import Pictogram from "./Pictogram.svelte";
  import Ring from "./Ring.svelte";
  import { ZONE_LABEL } from "./words";

  interface Props {
    zones: readonly Slice<Zone>[];
  }

  let { zones }: Props = $props();

  const TONE: Record<Zone, string> = {
    internet: "var(--ocean-light)",
    home: "var(--land)",
    mac: "var(--notice)",
    other: "var(--unknown)",
  };

  let total = $derived(zones.reduce((sum, zone) => sum + zone.connections, 0));
  let first = $derived(zones[0]);
</script>

<div class="zones">
  {#if first}
    <Ring
      parts={zones.map(({ key, connections }) => ({
        value: connections,
        tone: TONE[key],
      }))}
      size={172}
      thickness={32}
      picture={first.key}
      label={share(first.connections, total)}
    />
  {/if}
  <ul>
    {#each zones as { key, connections } (key)}
      <li>
        <span class="badge" style:background={TONE[key]}>
          <Pictogram name={key} size={18} />
        </span>
        <span>
          {ZONE_LABEL[key]}
          <small>{plural(connections, "connection")}</small>
        </span>
        <b>{share(connections, total)}</b>
      </li>
    {/each}
  </ul>
</div>

<style>
  .zones {
    display: grid;
    gap: 20px;
    justify-items: center;
  }

  ul {
    display: grid;
    gap: 10px;
    width: 100%;
  }

  li {
    display: grid;
    grid-template-columns: auto 1fr auto;
    gap: 12px;
    align-items: center;
    font-size: 15px;
    font-weight: 700;
    line-height: 1.2;
  }

  small {
    display: block;
    color: var(--text-soft);
    font-size: 12px;
    font-weight: 600;
  }

  b {
    font-size: 17px;
    font-weight: 900;
  }

  .badge {
    display: grid;
    place-items: center;
    width: 34px;
    height: 34px;
    border-radius: 50%;
    color: var(--ink);
  }
</style>
