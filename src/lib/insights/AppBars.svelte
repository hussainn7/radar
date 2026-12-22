<!-- @component Apps from most to least, each with a bar in its own colour. -->
<script lang="ts">
  import { flip } from "svelte/animate";
  import type { NameBook } from "../contract";
  import AppIcon from "./AppIcon.svelte";
  import {
    appValue,
    rankApps,
    type AppInsight,
    type AppMetric,
  } from "./derive";
  import { amount, count, plural, text } from "./format";

  interface Props {
    apps: readonly AppInsight[];
    metric: AppMetric;
    names: NameBook;
    color: (appId: string) => string;
    icon: (appId: string) => string | null;
    /** Set apart from the others. */
    chosen: string | null;
    wide: boolean;
    still: boolean;
    onApp: (appId: string | null) => void;
  }

  let { apps, metric, names, color, icon, chosen, wide, still, onApp }: Props =
    $props();

  let all = $state(false);

  let ranked = $derived(rankApps(apps, metric));
  let limit = $derived(wide ? 8 : 5);
  /** The chosen app is listed even if it is not among the first. */
  let rows = $derived(
    all
      ? ranked
      : ranked.filter((app, index) => index < limit || app.appId === chosen),
  );
  let most = $derived(ranked[0] ? appValue(ranked[0], metric) : 1);

  function label(app: AppInsight): string {
    const value = appValue(app, metric);
    return metric === "data" ? text(amount(value)) : count(value);
  }

  function spoken(app: AppInsight): string {
    const value = appValue(app, metric);
    switch (metric) {
      case "data":
        return text(amount(value));
      case "addresses":
        return plural(value, "address", "addresses");
      case "countries":
        return plural(value, "country", "countries");
      case "fresh":
        return plural(value, "new connection");
    }
  }
</script>

{#if ranked.length === 0}
  <p class="none">Nothing to compare yet.</p>
{:else}
  <ol class={{ wide, still, focused: chosen !== null }}>
    {#each rows as app (app.appId)}
      <li animate:flip={{ duration: still ? 0 : 260 }}>
        <button
          type="button"
          aria-pressed={app.appId === chosen}
          aria-label="{names.app(app.appId)}, {spoken(app)}"
          onclick={() => onApp(app.appId === chosen ? null : app.appId)}
        >
          <AppIcon
            appId={app.appId}
            {names}
            {color}
            {icon}
            size={wide ? 36 : 34}
          />
          <span class="name">{names.app(app.appId)}</span>
          <span class="lane">
            <span
              class="bar"
              style:--part={appValue(app, metric) / most}
              style:--tone={color(app.appId)}
            ></span>
            <span class="value">{label(app)}</span>
          </span>
        </button>
      </li>
    {/each}
  </ol>
  {#if ranked.length > limit}
    <button type="button" class="button more" onclick={() => (all = !all)}>
      {all ? "Show fewer" : `Show all ${ranked.length} apps`}
    </button>
  {/if}
{/if}

<style>
  ol {
    display: grid;
    gap: 4px;
    margin: 0 -6px;
    padding: 0;
    list-style: none;
  }

  li button {
    display: grid;
    grid-template: "icon name" auto "icon lane" auto / auto 1fr;
    column-gap: 10px;
    align-items: center;
    width: 100%;
    padding: 5px 6px;
    border: 0;
    border-radius: var(--radius-s);
    background: none;
    color: var(--text);
    font: 700 14px/1.25 var(--font);
    text-align: left;
    cursor: pointer;
  }

  li button :global(:first-child) {
    grid-area: icon;
  }

  li button:hover {
    background: var(--panel-raised);
  }

  li button[aria-pressed="true"] {
    background: var(--panel-raised);
    box-shadow: inset 0 0 0 3px var(--text);
  }

  button:focus-visible {
    outline: 3px solid var(--text);
    outline-offset: 1px;
  }

  .name {
    grid-area: name;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .lane {
    display: flex;
    grid-area: lane;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  /* Two flat tones, like everything on the globe. */
  .bar {
    flex: 0 1 auto;
    width: calc(var(--part) * (100% - 76px));
    min-width: 8px;
    height: 14px;
    border-radius: 7px;
    background: linear-gradient(
      var(--tone) 62%,
      color-mix(in srgb, var(--tone) 78%, var(--ink)) 62%
    );
    transition: width 320ms var(--ease);
    animation: grow 420ms var(--ease) backwards;
  }

  .value {
    flex: none;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .focused li button[aria-pressed="false"] .bar {
    opacity: 0.45;
  }

  .wide li button {
    grid-template: "icon name lane" auto / auto 132px 1fr;
    column-gap: 14px;
    padding: 5px 8px;
    font-size: 15px;
  }

  .wide .bar {
    width: calc(var(--part) * (100% - 90px));
    height: 24px;
    border-radius: 12px;
  }

  .wide .value {
    font-size: 16px;
  }

  .still .bar {
    transition: none;
    animation: none;
  }

  .none {
    color: var(--text-soft);
    font-weight: 550;
  }

  .more {
    align-self: flex-start;
    margin-top: 4px;
  }

  @keyframes grow {
    from {
      width: 0;
    }
  }
</style>
