<!--
@component What this Mac, or one app, did up to the playhead. A column of about
320 px, or the full Stats view. Lies on a panel and is as high as its contents:
what it is placed in scrolls.
-->
<script lang="ts">
  import type { InsightsProps } from "../contract";
  import Segmented from "../ui/Segmented.svelte";
  import AppBars from "./AppBars.svelte";
  import AppIcon from "./AppIcon.svelte";
  import Block from "./Block.svelte";
  import Countries from "./Countries.svelte";
  import { deriveInsights, type AppMetric, type CountryMetric } from "./derive";
  import Extras from "./Extras.svelte";
  import type { Fact } from "./facts";
  import Facts from "./Facts.svelte";
  import { clock, duration, exactClock, plural, share } from "./format";
  import Kinds from "./Kinds.svelte";
  import Pictogram from "./Pictogram.svelte";
  import SpeedBlock from "./SpeedBlock.svelte";
  import Stays from "./Stays.svelte";
  import {
    ABOUT,
    APP_METRICS,
    COUNTRY_METRICS,
    gapText,
    noCountryText,
  } from "./words";
  import Zones from "./Zones.svelte";

  let {
    store,
    revision,
    at,
    range,
    appId,
    names,
    color,
    icon,
    wide,
    reducedMotion,
    onApp,
  }: InsightsProps = $props();

  const NARROW_FACTS = 3;

  let appChoice = $state<AppMetric>("data");
  let countryChoice = $state<CountryMetric>("addresses");

  let insights = $derived.by(() => {
    // The store is not reactive. A new revision is what tells of a change.
    void revision;
    return deriveInsights({ store, at, range, appId });
  });

  let end = $derived(insights.period.end);
  let app = $derived(appId === null ? null : names.app(appId));
  let demo = $derived.by(() => {
    void revision;
    return store.status?.mode === "demo";
  });

  let failed = $derived.by(() => {
    void revision;
    return store.status?.phase.phase === "failed";
  });

  // Without counters there is no data to rank by.
  let anyData = $derived(insights.apps.some((a) => a.down + a.up > 0));
  let appMetric = $derived(
    appChoice === "data" && !anyData ? "addresses" : appChoice,
  );
  let appMetrics = $derived(
    APP_METRICS.filter(([value]) => value !== "data" || anyData),
  );
  let countryData = $derived(insights.countries.some((c) => c.bytes));
  let countryMetric = $derived(
    countryChoice === "data" && !countryData ? "addresses" : countryChoice,
  );
  let countryMetrics = $derived(
    COUNTRY_METRICS.filter(([value]) => value !== "data" || countryData),
  );

  let period = $derived(
    range
      ? `${exactClock(insights.period.start, end)} to ${exactClock(end, end)}`
      : `since ${clock(insights.period.start, end)}`,
  );
  let internet = $derived(insights.located.known + insights.located.unknown);
  let facts = $derived(
    wide ? insights.facts : varied(insights.facts).slice(0, NARROW_FACTS),
  );
  /** Facts about others first, so that a few of them do not repeat one app. */
  function varied(all: readonly Fact[]): Fact[] {
    const told = new Set<string>();
    const isNew = (fact: Fact) => {
      const about = "appIds" in fact ? fact.appIds[0]! : fact.kind;
      return !told.has(about) && told.add(about);
    };
    const [first, repeated] = [all.filter(isNew), new Set(all)];
    for (const fact of first) repeated.delete(fact);
    return [...first, ...repeated];
  }

  let remote = $derived(insights.counts.connections > 0);
</script>

<div class={["insights", { wide }]}>
  <div class="page">
    <header>
      {#if appId !== null}
        <AppIcon {appId} {names} {color} {icon} size={wide ? 56 : 38} />
      {/if}
      <div class="title">
        <h3>
          <span class="name">{app ?? "This Mac"}</span>
          {#if demo}<span class="demo">{wide ? "Demo data" : "Demo"}</span>{/if}
        </h3>
        <p>{period}</p>
      </div>
      {#if appId !== null}
        <button type="button" class="button" onclick={() => onApp(null)}>
          <Pictogram name="back" size={16} /> All apps
        </button>
      {/if}
    </header>

    {#if insights.gap}
      <p class="notice" role="status">
        <Pictogram name="sleep" size={28} />
        <span>
          <strong>{gapText(insights.gap.reason, clock(at, end))}</strong>
          Nothing is known about it. The numbers are from before.
        </span>
      </p>
    {/if}

    {#if insights.minimum}
      <p class="soft">
        There were more connections than Radar can remember, so every number is
        a minimum.
      </p>
    {/if}

    {#if insights.empty}
      <div class="empty">
        <Pictogram name="radar" size={64} />
        <p>
          <strong>
            {#if failed}
              Nothing to count
            {:else}
              {app === null ? "Nobody has talked yet" : `${app} was quiet`}
            {/if}
          </strong>
          {#if failed}
            Radar is not watching right now, so it does not know what the apps
            do.
          {:else if app === null}
            Radar has watched for {duration(end - insights.period.start)}. This
            fills up as soon as an app connects.
          {:else}
            No connection of this app was seen {range
              ? "in this time"
              : `up to ${exactClock(end, end)}`}.
          {/if}
        </p>
      </div>
    {:else}
      <div class="grid">
        <div class="speed">
          <SpeedBlock
            {insights}
            {app}
            fixed={range !== null}
            {wide}
            still={reducedMotion}
          />
        </div>

        {#if appId !== null && remote}
          <div class="side">
            <Block title="How big is its part?" about={ABOUT.share}>
              <ul class="shares">
                {#if insights.dataShare !== null}
                  {@render meter("of all data", insights.dataShare)}
                {/if}
                {@render meter(
                  "of all addresses",
                  insights.counts.addresses / insights.everyone.addresses,
                )}
                {@render meter(
                  "of all connections",
                  insights.counts.connections / insights.everyone.connections,
                )}
              </ul>
            </Block>
            {@render funFacts()}
          </div>
        {/if}

        {#if remote && (appId === null || wide)}
          <div class="apps">
            {#snippet appTools()}
              <Segmented
                label="Compare apps by"
                options={appMetrics}
                value={appMetric}
                onchange={(value) => (appChoice = value)}
              />
            {/snippet}
            <Block
              title={app === null
                ? "Which apps talk the most?"
                : "How do others compare?"}
              about={ABOUT.apps[appMetric]}
              tools={appTools}
            >
              <AppBars
                apps={insights.apps}
                metric={appMetric}
                {names}
                {color}
                {icon}
                chosen={appId}
                {wide}
                still={reducedMotion}
                {onApp}
              />
            </Block>
          </div>
        {/if}

        {#if appId === null || !remote}
          <div class="side">{@render funFacts()}</div>
        {/if}

        {#if remote}
          <div class="world">
            {#snippet countryTools()}
              <Segmented
                label="Compare countries by"
                options={countryMetrics}
                value={countryMetric}
                onchange={(value) => (countryChoice = value)}
              />
            {/snippet}
            <Block
              title="Where in the world?"
              about={ABOUT.countries}
              tools={wide && insights.countries.length > 1
                ? countryTools
                : undefined}
            >
              {#if insights.countries.length > 0}
                <Countries
                  countries={insights.countries}
                  metric={wide ? countryMetric : "addresses"}
                  note={insights.located.unknown > 0
                    ? `Location unknown for ${insights.located.unknown} of ${plural(internet, "internet address", "internet addresses")}.`
                    : null}
                  {names}
                  {color}
                  {icon}
                  chosen={appId}
                  {wide}
                  still={reducedMotion}
                  {onApp}
                />
              {:else}
                <p class="soft">
                  {noCountryText(internet, store.status?.geo)}
                </p>
              {/if}
            </Block>
          </div>
        {/if}

        {#if wide || !remote}
          <div class="zones">
            <Block look="sunken" title="How far away?" about={ABOUT.zones}>
              <Zones zones={insights.zones} />
            </Block>
          </div>
        {/if}

        {#if remote}
          <div class="kinds">
            <Block title="What kind of traffic?" about={ABOUT.kinds}>
              <Kinds kinds={insights.kinds} {wide} still={reducedMotion} />
            </Block>
          </div>
          {#if wide}
            <div class="stays">
              <Block
                look="sunken"
                title="How long do they stay?"
                about={ABOUT.stays}
              >
                <Stays stays={insights.stays} still={reducedMotion} />
                <p class="soft">
                  {plural(insights.started.fresh, "connection")} began while Radar
                  watched, {plural(insights.started.already, "was", "were")} already
                  open.
                </p>
              </Block>
            </div>
            <div class="extras">
              <Block title="How is it delivered?" about={ABOUT.transports}>
                <Extras transports={insights.transports} />
              </Block>
            </div>
          {/if}
        {/if}
      </div>
    {/if}
  </div>
</div>

{#snippet funFacts()}
  {#if facts.length > 0}
    <Block title="Fun facts">
      <Facts {facts} {names} {color} at={end} {wide} still={reducedMotion} />
    </Block>
  {/if}
{/snippet}

{#snippet meter(what: string, part: number)}
  <li>
    <b>{share(part, 1)}</b>
    {what}
    <span class="track" aria-hidden="true">
      <span
        style:width="{part * 100}%"
        style:background={color(appId ?? "")}
        class={{ still: reducedMotion }}
      ></span>
    </span>
  </li>
{/snippet}

<style>
  .insights {
    container: insights / inline-size;
  }

  .page {
    display: grid;
    /* A long name must not widen the column. */
    grid-template-columns: minmax(0, 1fr);
    gap: 14px;
    max-width: 1100px;
    margin-inline: auto;
    padding-bottom: 6px;
  }

  header {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  header .button {
    flex: none;
    padding-inline: 10px;
  }

  .title {
    flex: 1;
    min-width: 0;
  }

  h3 {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 18px;
    font-weight: 650;
    line-height: 1.2;
    white-space: nowrap;
  }

  .name {
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .title p {
    color: var(--text-soft);
    font-size: 13px;
    font-weight: 550;
  }

  .demo {
    flex: none;
    padding: 2px 8px;
    border-radius: 10px;
    background: var(--notice);
    color: var(--ink);
    font-size: 12px;
    font-weight: 600;
  }

  .notice {
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 12px 14px;
    border-radius: var(--radius-m);
    background: var(--notice);
    color: var(--ink);
    font-weight: 550;
    line-height: 1.3;
  }

  .notice strong,
  .empty strong {
    display: block;
    font-weight: 650;
  }

  .empty {
    display: grid;
    gap: 16px;
    justify-items: center;
    padding: 44px 20px;
    border-radius: var(--radius-m);
    background: var(--panel-sunken);
    color: var(--text-soft);
    font-weight: 500;
    text-align: center;
  }

  .empty strong {
    padding-bottom: 4px;
    color: var(--text);
    font-size: 18px;
  }

  .empty p {
    max-width: 34ch;
  }

  .grid {
    display: grid;
    gap: 24px;
  }

  .grid > div {
    min-width: 0;
  }

  .side {
    display: flex;
    flex-direction: column;
    gap: inherit;
  }

  .side:empty {
    display: none;
  }

  .shares {
    display: grid;
    gap: 12px;
  }

  .shares li {
    font-weight: 550;
  }

  .shares b {
    font-size: 20px;
    font-weight: 650;
  }

  .track {
    display: block;
    height: 14px;
    margin-top: 4px;
    overflow: hidden;
    border-radius: 7px;
    background: var(--panel-sunken);
  }

  .track span {
    display: block;
    min-width: 6px;
    height: 100%;
    border-radius: 7px;
    transition: width 320ms var(--ease);
  }

  .track .still {
    transition: none;
  }

  .wide header .button {
    padding-inline: 16px;
  }

  .wide h3 {
    font-size: 30px;
  }

  .wide .title p {
    font-size: 15px;
  }

  .wide .grid {
    gap: 14px;
  }

  @container insights (min-width: 860px) {
    .wide .grid {
      grid-template-columns: repeat(12, 1fr);
      gap: 18px;
    }

    .wide .speed,
    .wide .extras {
      grid-column: span 12;
    }

    .wide .apps,
    .wide .kinds {
      grid-column: span 7;
    }

    .wide .side,
    .wide .stays {
      grid-column: span 5;
    }

    .wide .world {
      grid-column: span 8;
    }

    .wide .zones {
      grid-column: span 4;
    }
  }
</style>
