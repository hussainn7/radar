<!--
@component Countries by flag. Narrow: rows. Wide: a skyline of columns. Opening
one tells its addresses and which apps are connected there.
-->
<script lang="ts">
  import { flip } from "svelte/animate";
  import type { NameBook } from "../contract";
  import AppIcon from "./AppIcon.svelte";
  import {
    countryValue,
    rankCountries,
    type CountryInsight,
    type CountryMetric,
  } from "./derive";
  import { amount, count, plural, text } from "./format";
  import Pictogram from "./Pictogram.svelte";

  interface Props {
    countries: readonly CountryInsight[];
    metric: CountryMetric;
    /** What the ranking leaves out. */
    note: string | null;
    names: NameBook;
    color: (appId: string) => string;
    icon: (appId: string) => string | null;
    /** The app that all of it is about, if any. */
    chosen: string | null;
    wide: boolean;
    still: boolean;
    onApp: (appId: string | null) => void;
  }

  let {
    countries,
    metric,
    note,
    names,
    color,
    icon,
    chosen,
    wide,
    still,
    onApp,
  }: Props = $props();

  /** Of a column with its name, in px. */
  const WIDEST = 150;

  const id = $props.id();
  let all = $state(false);
  let openCode = $state<string | null>(null);

  let ranked = $derived(rankCountries(countries, metric));
  let limit = $derived(wide ? 9 : 5);
  let rows = $derived(all ? ranked : ranked.slice(0, limit));
  let most = $derived(ranked[0] ? countryValue(ranked[0], metric) : 1);
  let open = $derived(rows.find((country) => country.code === openCode));

  let hint = $derived(
    wide && !open && chosen === null
      ? "Pick a country to see which apps are connected there."
      : "",
  );

  function label(country: CountryInsight): string {
    const value = countryValue(country, metric);
    return metric === "data" ? text(amount(value)) : count(value);
  }

  function spoken(country: CountryInsight): string {
    const value = countryValue(country, metric);
    if (metric === "data") return text(amount(value));
    return metric === "addresses"
      ? plural(value, "address", "addresses")
      : plural(value, "connection");
  }

  function toggle(code: string) {
    openCode = openCode === code ? null : code;
  }
</script>

{#snippet flag(country: CountryInsight)}
  {const emoji = $derived(names.flag(country.code))}
  <span class="flag" aria-hidden="true">
    {#if emoji}{emoji}{:else}<Pictogram name="pin" size={wide ? 26 : 22} />{/if}
  </span>
{/snippet}

{#snippet details(country: CountryInsight)}
  <div class="details" id="{id}-details">
    <p>
      {#if wide}<strong>{names.country(country.code)}:</strong>{/if}
      {plural(country.addresses, "address", "addresses")},
      {plural(country.connections, "connection")}{#if country.bytes}, {text(
          amount(country.bytes),
        )}{/if}.
    </p>
    {#if chosen === null}
      <ul>
        {#each country.apps as app (app.appId)}
          <li>
            <button type="button" onclick={() => onApp(app.appId)}>
              <AppIcon appId={app.appId} {names} {color} {icon} size={24} />
              <span>{names.app(app.appId)}</span>
              <b>{count(app.addresses)}</b>
              <span class="visually-hidden">
                {app.addresses === 1 ? "address" : "addresses"}
              </span>
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  </div>
{/snippet}

<ol
  class={{ wide, still }}
  style:max-width={wide ? `${rows.length * WIDEST}px` : null}
>
  {#each rows as country (country.code)}
    {const expanded = $derived(country.code === openCode)}
    <li animate:flip={{ duration: still ? 0 : 260 }}>
      <button
        type="button"
        class="country"
        aria-expanded={expanded}
        aria-controls={expanded ? `${id}-details` : undefined}
        aria-label="{names.country(country.code)}, {spoken(country)}"
        onclick={() => toggle(country.code)}
        style:--part={countryValue(country, metric) / most}
      >
        {#if wide}
          <span class="shaft">
            {@render flag(country)}
            <span class="column"><b>{label(country)}</b></span>
          </span>
          <span class="name">{names.country(country.code)}</span>
        {:else}
          {@render flag(country)}
          <span class="name">{names.country(country.code)}</span>
          <span class="lane">
            <span class="bar"></span>
            <b>{label(country)}</b>
          </span>
        {/if}
      </button>
      {#if expanded && !wide}{@render details(country)}{/if}
    </li>
  {/each}
</ol>

{#if wide && open}{@render details(open)}{/if}

<footer class="soft">
  {#if hint || note}<p>{hint} {note}</p>{/if}
  {#if ranked.length > limit}
    <button type="button" class="button" onclick={() => (all = !all)}>
      {all ? "Show fewer" : `Show all ${ranked.length} countries`}
    </button>
  {/if}
</footer>

<style>
  ol {
    display: grid;
    gap: 2px;
    margin: 0 -6px;
    padding: 0;
    list-style: none;
  }

  button {
    border: 0;
    color: var(--text);
    cursor: pointer;
  }

  button:focus-visible {
    outline: 3px solid var(--text);
    outline-offset: 1px;
  }

  .country {
    display: grid;
    grid-template: "flag name" auto "flag lane" auto / 36px 1fr;
    column-gap: 10px;
    align-items: center;
    width: 100%;
    padding: 5px 6px;
    border-radius: var(--radius-s);
    background: none;
    font: 700 14px/1.25 var(--font);
    text-align: left;
  }

  .country:hover,
  .country[aria-expanded="true"] {
    background: var(--panel-raised);
  }

  .flag {
    display: grid;
    grid-area: flag;
    place-items: center;
    font-size: 32px;
    line-height: 1;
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
  }

  .bar {
    width: calc(var(--part) * (100% - 72px));
    min-width: 8px;
    height: 14px;
    border-radius: 7px;
    background: linear-gradient(var(--land) 62%, var(--land-shade) 62%);
    transition: width 320ms var(--ease);
    animation: widen 420ms var(--ease) backwards;
  }

  b {
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .details {
    padding: 10px 12px 12px;
    border-radius: var(--radius-m);
    background: var(--panel-sunken);
    font-size: 13px;
    font-weight: 500;
  }

  .details ul {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    padding-top: 8px;
  }

  .details button {
    display: flex;
    align-items: center;
    gap: 7px;
    max-width: 100%;
    padding: 4px 10px 4px 4px;
    border-radius: 10px;
    background: var(--panel-raised);
    font: 700 13px/1.2 var(--font);
  }

  .details button:hover {
    background: var(--line);
  }

  /* The skyline. */
  .wide {
    grid-template-columns: repeat(auto-fit, minmax(66px, 1fr));
    gap: 14px 4px;
  }

  .wide .country {
    display: flex;
    flex-direction: column;
    gap: 6px;
    height: 100%;
    padding: 6px 2px;
    text-align: center;
  }

  .shaft {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: flex-end;
    width: 100%;
    height: 216px;
  }

  .wide .flag {
    font-size: 40px;
  }

  .column {
    display: grid;
    align-items: end;
    justify-items: center;
    width: clamp(48px, 62%, 90px);
    height: calc(26px + var(--part) * 144px);
    margin-top: 4px;
    padding-bottom: 5px;
    border-radius: 14px 14px 6px 6px;
    background: linear-gradient(
      to right,
      var(--land) 68%,
      var(--land-shade) 68%
    );
    color: var(--ink);
    font-size: 15px;
    transition: height 320ms var(--ease);
    animation: rise 420ms var(--ease) backwards;
  }

  .wide .name {
    display: -webkit-box;
    overflow: hidden;
    font-size: 13px;
    line-height: 1.2;
    white-space: normal;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
  }

  .still .bar,
  .still .column {
    transition: none;
    animation: none;
  }

  footer {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px 20px;
    font-size: 13px;
  }

  @keyframes widen {
    from {
      width: 0;
    }
  }

  @keyframes rise {
    from {
      height: 26px;
    }
  }
</style>
