<!--
@component What this Mac, or one app, did up to the playhead. A column of about
320 px, or the full Stats view. Lies on a panel and is as high as its contents:
what it is placed in scrolls. The top right corner is left free.
-->
<script lang="ts">
  import type { InsightsProps } from "../contract";
  import Mark from "../logos/Mark.svelte";
  import Glyph from "../ui/Glyph.svelte";
  import Block from "./Block.svelte";
  import {
    appValue,
    deriveInsights,
    groupValue,
    rankApps,
    rankGroups,
    type GroupInsight,
    type Metric,
  } from "./derive";
  import FirstContacts from "./FirstContacts.svelte";
  import {
    amount,
    clock,
    duration,
    exactClock,
    plural,
    share,
    text,
  } from "./format";
  import RankList, { type Entry } from "./RankList.svelte";
  import SpeedBlock from "./SpeedBlock.svelte";
  import { ABOUT, gapText, noCompanyText, noCountryText } from "./words";

  let {
    store,
    revision,
    at,
    range,
    appId,
    names,
    color,
    picture,
    companyPicture,
    wide,
    reducedMotion,
    onApp,
  }: InsightsProps = $props();

  let insights = $derived.by(() => {
    // The store is not reactive. A new revision is what tells of a change.
    void revision;
    return deriveInsights({ store, at, range, appId });
  });
  let status = $derived.by(() => {
    void revision;
    return store.status;
  });

  let { counts, internet, dataShare } = $derived(insights);
  let end = $derived(insights.period.end);
  let app = $derived(appId === null ? null : names.app(appId));
  let failed = $derived(status?.phase.phase === "failed");
  let remote = $derived(counts.connections > 0);
  let period = $derived.by(() => {
    const { start } = insights.period;
    const when = range
      ? `${exactClock(start, end)} to ${exactClock(end, end)}`
      : `Since ${clock(start, end)}`;
    return dataShare === null
      ? when
      : `${when} · ${share(dataShare, 1)} of all data`;
  });

  let companies = $derived(
    entriesOf(insights.companies, (name) => ({
      name: names.company(name),
      mark: companyPicture(name),
    })),
  );
  let countries = $derived(
    entriesOf(insights.countries, (code) => ({
      name: names.country(code),
      mark: names.flag(code) ?? numbered(names.country(code)),
    })),
  );
  let apps = $derived.by(() => {
    const metric = measuredBy(insights.apps.some((a) => a.down + a.up > 0));
    return rankApps(insights.apps, metric).map((of): Entry => {
      const size = appValue(of, metric);
      return {
        id: of.appId,
        name: names.app(of.appId),
        mark: picture(of.appId),
        size,
        value: of.counted || metric !== "data" ? said(size, metric) : "–",
        color: color(of.appId),
      };
    });
  });

  // Without counters there is no data to rank by.
  function measuredBy(data: boolean): Metric {
    return data ? "data" : "addresses";
  }

  function said(size: number, metric: Metric): string {
    return metric === "data"
      ? text(amount(size))
      : plural(size, "address", "addresses");
  }

  function entriesOf(
    groups: readonly GroupInsight[],
    look: (key: string) => Pick<Entry, "name" | "mark">,
  ): Entry[] {
    const metric = measuredBy(groups.some(({ bytes }) => bytes));
    return rankGroups(groups, metric).map((group) => {
      const size = groupValue(group, metric);
      return {
        id: group.key,
        ...look(group.key),
        size,
        value: said(size, metric),
        // All of it is about the one app.
        apps:
          appId !== null
            ? []
            : group.apps.map(({ appId: id, addresses }) => ({
                id,
                value: said(addresses, "addresses"),
              })),
      };
    });
  }

  /** The tile of a hidden country shows the number of its alias. */
  function numbered(name: string): Entry["mark"] {
    const letter = name.match(/\d+$/)?.[0] ?? "?";
    return { kind: "letter", text: letter, color: null };
  }
</script>

{#snippet list(entries: Entry[], limit: number, chosen: string | null = null)}
  <RankList
    {entries}
    {limit}
    {chosen}
    {names}
    {picture}
    {onApp}
    still={reducedMotion}
  />
{/snippet}

{#snippet missing(known: number, what: string)}
  {#if known < internet.addresses}
    <p class="note">
      {what} unknown for {internet.addresses - known} of {plural(
        internet.addresses,
        "internet address",
        "internet addresses",
      )}
    </p>
  {/if}
{/snippet}

<div class={["insights", { wide }]}>
  <div class="page">
    <header>
      {#if appId !== null}
        <button
          type="button"
          class="button round"
          aria-label="All apps"
          title="All apps"
          onclick={() => onApp(null)}
        >
          <Glyph name="back" />
        </button>
        <Mark picture={picture(appId)} size={wide ? 40 : 30} />
      {/if}
      <div class="title">
        <h3>{app ?? "This Mac"}</h3>
        <p>{period}</p>
      </div>
    </header>

    {#if insights.gap}
      <p class="notice" role="status">
        <Glyph name="moon" />
        <span>
          <strong>{gapText(insights.gap.reason, clock(at, end))}</strong>
          The numbers are from before.
        </span>
      </p>
    {/if}

    {#if insights.minimum}
      <p class="note">
        There were more connections than Radar can remember, so every number is
        a minimum.
      </p>
    {/if}

    {#if insights.empty}
      <p class="empty">
        <strong>
          {#if failed}
            Nothing to count
          {:else}
            {app === null
              ? "No connections yet"
              : `No connections of ${app} seen`}
          {/if}
        </strong>
        {#if failed}
          Radar is not watching right now, so it does not know what the apps do.
        {:else if app === null}
          Radar has watched for {duration(end - insights.period.start)}. This
          fills up as soon as an app connects.
        {:else}
          {range ? "In this time" : `Up to ${exactClock(end, end)}`}.
        {/if}
      </p>
    {:else}
      <div class="grid">
        <div class="speed">
          <SpeedBlock {insights} {app} fixed={range !== null} {wide} />
        </div>
        {#if remote}
          <Block
            title="Companies"
            about={ABOUT.companies}
            count={counts.companies}
          >
            {#if companies.length > 0}
              {@render list(companies, wide ? 8 : 5)}
              {@render missing(internet.named, "Company")}
            {:else}
              <p class="note">{noCompanyText(internet.addresses)}</p>
            {/if}
          </Block>
          {#if wide}
            <Block title="Apps" about={ABOUT.apps} count={apps.length}>
              {@render list(apps, 8, appId)}
            </Block>
          {/if}
          <Block
            title="Countries"
            about={ABOUT.countries}
            count={counts.countries}
          >
            {#if countries.length > 0}
              {@render list(countries, wide ? 8 : 4)}
              {@render missing(internet.located, "Location")}
            {:else}
              <p class="note">
                {noCountryText(internet.addresses, status?.geo)}
              </p>
            {/if}
          </Block>
          {#if wide}
            <Block
              title="New companies"
              about={ABOUT.firstContacts}
              count={insights.firstContacts.length}
            >
              {#if insights.firstContacts.length > 0}
                <FirstContacts
                  contacts={insights.firstContacts}
                  limit={9}
                  {names}
                  {picture}
                  {companyPicture}
                  today={end}
                />
              {:else}
                <p class="note">
                  None. All of them were known when Radar began to watch.
                </p>
              {/if}
            </Block>
          {/if}
        {/if}
      </div>
    {/if}
  </div>
</div>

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
    min-height: 34px;
    padding-right: 34px;
  }

  .title {
    flex: 1;
    min-width: 0;
  }

  h3 {
    overflow: hidden;
    font-size: 15px;
    font-weight: 600;
    line-height: 1.25;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .title p,
  .note {
    color: var(--text-soft);
    font-size: 12px;
  }

  .note {
    padding-top: 4px;
  }

  .notice {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 9px 12px;
    border-radius: var(--radius-m);
    background: var(--panel-raised);
    color: var(--text-soft);
    line-height: 1.35;
  }

  .notice strong,
  .empty strong {
    display: block;
    color: var(--text);
    font-weight: 600;
  }

  .empty {
    padding: 28px 16px;
    border-radius: var(--radius-m);
    background: var(--panel-sunken);
    color: var(--text-soft);
    text-align: center;
  }

  .empty strong {
    padding-bottom: 4px;
    font-size: 15px;
  }

  .grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 18px;
  }

  .wide h3 {
    font-size: 20px;
  }

  @container insights (min-width: 700px) {
    .grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 12px;
    }

    .speed {
      display: grid;
      grid-column: 1 / -1;
    }
  }
</style>
