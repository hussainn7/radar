<!--
@component What connections are probably for. Wide: every kind with its share.
Narrow: a ring of the three most common ones and the rest.
-->
<script lang="ts">
  import { flip } from "svelte/animate";
  import type { Slice } from "./derive";
  import { plural, share } from "./format";
  import type { Kind } from "./kinds";
  import Pictogram from "./Pictogram.svelte";
  import Ring from "./Ring.svelte";
  import { KIND_LABEL } from "./words";

  interface Props {
    kinds: readonly Slice<Kind>[];
    wide: boolean;
    still: boolean;
  }

  let { kinds, wide, still }: Props = $props();

  const TONES = [
    "var(--ocean-light)",
    "var(--land)",
    "var(--notice)",
    "var(--unknown)",
  ];

  /** So many kinds are listed below each other, not side by side. */
  const FEW = 4;

  let total = $derived(kinds.reduce((sum, kind) => sum + kind.connections, 0));
  let most = $derived(Math.max(1, ...kinds.map((kind) => kind.connections)));
  /** The most common one that has a name. */
  let main = $derived(kinds.find((kind) => kind.key !== "other") ?? kinds[0]);
  let parts = $derived.by(() => {
    const named = kinds
      .filter((kind) => kind.key !== "other")
      .slice(0, TONES.length - 1);
    const rows = named.map(({ key, connections }) => ({
      label: KIND_LABEL[key],
      connections,
    }));
    const rest = total - named.reduce((sum, kind) => sum + kind.connections, 0);
    if (rest > 0) rows.push({ label: KIND_LABEL.other, connections: rest });
    return rows.map((row, index) => ({ ...row, tone: TONES[index]! }));
  });
</script>

{#if wide}
  <ul class={["all", { still, few: kinds.length <= FEW }]}>
    {#each kinds as { key, connections } (key)}
      <li animate:flip={{ duration: still ? 0 : 260 }}>
        <span class="badge"><Pictogram name={key} size={24} /></span>
        <span class="name">{KIND_LABEL[key]}</span>
        <span class="lane">
          <span class="bar" style:--part={connections / most}></span>
          <b>{share(connections, total)}</b>
          <span class="visually-hidden">
            ({plural(connections, "connection")})
          </span>
        </span>
      </li>
    {/each}
  </ul>
{:else if main}
  <div class="ring">
    <Ring
      parts={parts.map(({ connections, tone }) => ({
        value: connections,
        tone,
      }))}
      size={124}
      thickness={24}
      picture={main.key}
      label={share(main.connections, total)}
    />
    <ul>
      {#each parts as { label, connections, tone } (label)}
        <li>
          <span class="swatch" style:background={tone}></span>
          <span>{label}</span>
          <b>{share(connections, total)}</b>
          <span class="visually-hidden">
            ({plural(connections, "connection")})
          </span>
        </li>
      {/each}
    </ul>
  </div>
{/if}

<style>
  .all {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
    gap: 16px 28px;
  }

  .all.few {
    grid-template-columns: 1fr;
  }

  .all li {
    display: grid;
    grid-template: "badge name" auto "badge lane" auto / auto 1fr;
    column-gap: 12px;
    align-items: center;
    font-size: 15px;
    font-weight: 550;
    line-height: 1.25;
  }

  .badge {
    display: grid;
    grid-area: badge;
    place-items: center;
    width: 44px;
    height: 44px;
    border-radius: 50%;
    background: var(--ocean-light);
    color: var(--ink);
  }

  .name {
    grid-area: name;
  }

  .lane {
    display: flex;
    grid-area: lane;
    align-items: center;
    gap: 8px;
  }

  .bar {
    width: calc(var(--part) * (100% - 52px));
    min-width: 10px;
    height: 16px;
    border-radius: 8px;
    background: linear-gradient(var(--ocean-light) 62%, var(--ocean) 62%);
    transition: width 320ms var(--ease);
    animation: grow 420ms var(--ease) backwards;
  }

  b {
    font-weight: 650;
  }

  .still .bar {
    transition: none;
    animation: none;
  }

  .ring {
    display: flex;
    align-items: center;
    gap: 14px;
  }

  .ring ul {
    display: grid;
    flex: 1;
    gap: 8px;
    min-width: 0;
  }

  .ring li {
    display: grid;
    grid-template-columns: auto 1fr auto;
    gap: 8px;
    align-items: center;
    font-size: 13px;
    font-weight: 550;
    line-height: 1.2;
  }

  .swatch {
    width: 12px;
    height: 12px;
    border-radius: 4px;
  }

  @keyframes grow {
    from {
      width: 0;
    }
  }
</style>
