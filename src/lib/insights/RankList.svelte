<!--
@component Names in order of size, each with a mark, a value and a thin bar.
An entry that apps belong to shows their marks and opens to name them.
-->
<script lang="ts" module>
  import type { Picture } from "../logos";

  export interface Entry {
    id: string;
    name: string;
    mark: Picture | string;
    /** Sets the length of the bar. */
    size: number;
    /** The same as text. */
    value: string;
    color?: string;
    apps?: readonly { id: string; value: string }[];
  }
</script>

<script lang="ts">
  import { flip } from "svelte/animate";
  import type { NameBook } from "../contract";
  import Mark from "../logos/Mark.svelte";
  import Glyph from "../ui/Glyph.svelte";

  interface Props {
    entries: readonly Entry[];
    /** How many to show before the rest is asked for. */
    limit: number;
    names: NameBook;
    picture: (appId: string) => Picture;
    still: boolean;
    /** The entry that is an app and chosen. */
    chosen?: string | null;
    onApp: (appId: string | null) => void;
  }

  let {
    entries,
    limit,
    names,
    picture,
    still,
    chosen = null,
    onApp,
  }: Props = $props();

  const MARKS = 3;
  const id = $props.id();
  let all = $state(false);
  let openId = $state<string | null>(null);

  // One more row costs no more room than the button that would hide it.
  const fits = $derived(entries.length <= limit + 1);
  const rows = $derived(all || fits ? entries : entries.slice(0, limit));
  const most = $derived(Math.max(1, ...entries.map(({ size }) => size)));
</script>

{#snippet content({ name, mark, size, value, color, apps = [] }: Entry)}
  {#if typeof mark === "string"}
    <span class="flag" aria-hidden="true">{mark}</span>
  {:else}
    <Mark picture={mark} size={24} />
  {/if}
  <span class="name">{name}</span>
  {#if apps.length > 0}
    <span class="apps" aria-hidden="true">
      {#each apps.slice(0, MARKS) as app (app.id)}
        <Mark picture={picture(app.id)} size={16} />
      {/each}
      {#if apps.length > MARKS}<small>+{apps.length - MARKS}</small>{/if}
    </span>
  {/if}
  <span class="value">{value}</span>
  <span class="track" aria-hidden="true">
    <span
      class={{ still }}
      style:width="{(size / most) * 100}%"
      style:background={color}
    ></span>
  </span>
{/snippet}

<ol>
  {#each rows as entry (entry.id)}
    {const open = $derived(entry.apps !== undefined && entry.id === openId)}
    <li animate:flip={{ duration: still ? 0 : 260 }}>
      {#if entry.apps?.length === 0}
        <div class="row">{@render content(entry)}</div>
      {:else if entry.apps}
        <button
          type="button"
          class="row"
          aria-label="{entry.name}, {entry.value}"
          aria-expanded={open}
          aria-controls={open ? `${id}-apps` : undefined}
          onclick={() => (openId = open ? null : entry.id)}
        >
          {@render content(entry)}
        </button>
      {:else}
        <button
          type="button"
          class="row"
          aria-label="{entry.name}, {entry.value}"
          aria-pressed={entry.id === chosen}
          onclick={() => onApp(entry.id === chosen ? null : entry.id)}
        >
          {@render content(entry)}
        </button>
      {/if}
      {#if open}
        <ul id="{id}-apps">
          {#each entry.apps as app (app.id)}
            <li>
              <button type="button" onclick={() => onApp(app.id)}>
                <Mark picture={picture(app.id)} size={18} />
                <span class="name">{names.app(app.id)}</span>
                <span class="value">{app.value}</span>
              </button>
            </li>
          {/each}
        </ul>
      {/if}
    </li>
  {/each}
</ol>
{#if !fits}
  <button type="button" class="more" onclick={() => (all = !all)}>
    <span class={{ up: all }}><Glyph name="more" /></span>
    {all ? "Show fewer" : `Show all ${entries.length}`}
  </button>
{/if}

<style>
  ol,
  ul {
    margin: 0;
    list-style: none;
  }

  ol {
    padding: 0;
  }

  .row {
    display: grid;
    grid-template-columns: 24px minmax(0, 1fr) auto auto;
    column-gap: 10px;
    row-gap: 4px;
    align-items: center;
    width: calc(100% + 12px);
    margin-inline: -6px;
    padding: 6px;
    border-radius: var(--radius-s);
    line-height: 1.25;
  }

  .row > :global(.mark),
  .flag {
    grid-row: span 2;
  }

  .flag {
    font-size: 20px;
    line-height: 1;
    text-align: center;
  }

  button:hover,
  button[aria-expanded="true"] {
    background: var(--panel-raised);
  }

  button[aria-pressed="true"] {
    background: var(--line);
  }

  .name {
    overflow: hidden;
    font-weight: 500;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .apps {
    display: flex;
    gap: 3px;
    align-items: center;
  }

  small {
    color: var(--text-soft);
    font-size: 11px;
  }

  .value {
    grid-column: 4;
    min-width: 56px;
    color: var(--text-soft);
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    text-align: right;
    white-space: nowrap;
  }

  .track {
    overflow: hidden;
    grid-column: 2 / -1;
    height: 3px;
    border-radius: 2px;
    background: var(--panel-raised);
  }

  button:hover .track,
  button[aria-expanded="true"] .track {
    background: var(--line);
  }

  .track span {
    display: block;
    min-width: 2px;
    height: 100%;
    border-radius: 2px;
    background: var(--rank);
    transition: width 320ms var(--ease);
  }

  .track .still {
    transition: none;
  }

  ul {
    padding: 2px 0 6px 28px;
  }

  ul button {
    display: flex;
    gap: 8px;
    align-items: center;
    width: 100%;
    padding: 4px 6px;
    border-radius: var(--radius-s);
    font-size: 12px;
  }

  ul .name {
    flex: 1;
    font-weight: 400;
  }

  .more {
    display: flex;
    gap: 10px;
    align-items: center;
    width: calc(100% + 12px);
    margin-inline: -6px;
    padding: 5px 6px;
    border-radius: var(--radius-s);
    color: var(--text-soft);
    font-size: 12px;
  }

  .more span {
    display: grid;
    place-items: center;
    width: 24px;
  }

  .more :global(svg) {
    width: 16px;
    height: 16px;
    stroke-width: 2;
  }

  .up {
    transform: rotate(180deg);
  }
</style>
