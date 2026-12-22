<!--
  @component
  The recorded minute as a ranking. It builds up while the recap plays and is
  the engine's own afterwards. Its rows work like those of the live list.
-->
<script lang="ts">
  import type { Recap } from "../ipc/generated/Recap";
  import type { RecapApp } from "../ipc/generated/RecapApp";
  import Mark from "../logos/Mark.svelte";
  import ConnectionTree from "./ConnectionTree.svelte";
  import { layer } from "./focus";
  import {
    formatBytes,
    formatCount,
    formatDuration,
    formatNumber,
    formatTime,
  } from "./format";
  import {
    rankAt,
    returningEndpoints,
    totalsAt,
    type RecapTrack,
  } from "./recap";
  import type { Session } from "./session.svelte";
  import { scrollHint } from "./scroll";
  import Tally from "./Tally.svelte";
  import { gapSentence } from "./wording";

  interface Props {
    session: Session;
    recap: Recap;
    track: RecapTrack;
  }

  let { session, recap, track }: Props = $props();

  const building = $derived(session.stage === "recap");
  const at = $derived(building ? session.playhead : recap.endedAt);
  const most = $derived(recap.apps[0]?.endpoints ?? 1);
  const items = $derived(
    rankAt(recap, track, at).map(({ app, endpoints }) => ({
      id: app.appId,
      app,
      endpoints,
      description: describe(app),
    })),
  );
  const totals = $derived(totalsAt(recap, track, at));
  const measured = $derived(
    session.status?.capabilities?.byteCounters !== "no",
  );
  const length = $derived(recap.endedAt - recap.startedAt);
  const missing = $derived(length - recap.observedMs);
  const incomplete = $derived(recap.startedAt < session.historyStart);

  function segments(app: RecapApp) {
    return [
      { kind: "new", count: app.newEndpoints, text: "new" },
      { kind: "old", count: app.preexistingEndpoints, text: "already open" },
      { kind: "back", count: returningEndpoints(app), text: "seen before" },
    ].filter(({ count }) => count > 0);
  }

  function breakdown(app: RecapApp): string {
    return segments(app)
      .map(({ count, text }) => `${formatNumber(count)} ${text}`)
      .join(", ");
  }

  function describe(app: RecapApp): string {
    const name = session.names.app(app.appId);
    return `${name}, ${formatCount(app.endpoints, "address")}: ${breakdown(app)}`;
  }

  function details(app: RecapApp): string {
    const companies = track.companiesOf.get(app.appId) ?? [];
    const parts = [
      companies.length > 0
        ? session.names.companies(companies)
        : formatCount(app.countries, "country"),
    ];
    if (app.newEndpoints > 0) {
      parts.unshift(`${formatNumber(app.newEndpoints)} new`);
    }
    const bytes = app.bytesIn + app.bytesOut;
    if (measured && bytes > 0) parts.push(formatBytes(bytes));
    return parts.join(" · ");
  }

  /** Share of the widest bar, in percent. */
  function share(count: number): string {
    return `${(count / most) * 100}%`;
  }
</script>

<section class="panel" aria-label="Hands Off result" {@attach layer()}>
  <p class="when">
    Hands Off, {formatTime(recap.startedAt, session.now)} to
    {formatTime(recap.endedAt, session.now)}
  </p>
  <h2 tabindex="-1" data-first-focus>
    <span class="number">{formatNumber(totals.endpoints)}</span>
    {totals.endpoints === 1 ? "address" : "addresses"}
  </h2>
  <div class="tallies">
    <Tally
      value={formatNumber(totals.companies) + (incomplete ? "+" : "")}
      label={totals.companies === 1 ? "company" : "companies"}
    />
    <Tally
      value={formatNumber(totals.countries)}
      label={totals.countries === 1 ? "country" : "countries"}
    />
    <!-- Known only for the minute as a whole. -->
    <Tally
      value={building
        ? "…"
        : measured
          ? formatBytes(recap.bytesIn + recap.bytesOut)
          : "–"}
      label={measured ? "of data" : "data not measured"}
    />
  </div>

  {#if !building}
    <div class="after scroller" {@attach scrollHint}>
      <p class="highlight">{session.names.sentence(recap.highlight)}</p>
      {#if missing >= 1000}
        <p>
          Radar saw {formatDuration(recap.observedMs)} of {formatDuration(
            length,
          )}.
        </p>
      {/if}
      {#each recap.gaps as gap (gap.start)}
        <p>{gapSentence(gap, session.now)}</p>
      {/each}
      {#if recap.apps.length === 0}
        <p>Connections shorter than about a second can be missed.</p>
      {/if}
      {#if recap.truncated}
        <p>
          Some connections did not fit in memory, so every count is a minimum.
        </p>
      {/if}
      {#if incomplete}
        <p>
          Part of this minute has left the history, so arcs may be missing.
          {#if !recap.truncated}The ranking is complete.{/if}
        </p>
      {/if}
    </div>
  {/if}

  {#if items.length > 0}
    <ConnectionTree
      {session}
      {items}
      itemHeight={58}
      label="Apps by number of addresses"
    >
      {#snippet item({ app, endpoints })}
        <span class="app" style:--app={session.color(app.appId)}>
          <Mark picture={session.picture(app.appId)} size={32} />
          <span class="text">
            <span class="name">{session.names.app(app.appId)}</span>
            <span class="count">{formatNumber(endpoints)}</span>
            <span class="track">
              <span class="bar" style:width={share(endpoints)}>
                {#if building}
                  <i style:flex-grow="1"></i>
                {:else}
                  {#each segments(app) as { kind, count } (kind)}
                    <i class={kind} style:flex-grow={count}></i>
                  {/each}
                {/if}
              </span>
            </span>
            <span class="breakdown">{building ? "" : details(app)}</span>
          </span>
        </span>
      {/snippet}
    </ConnectionTree>
    {#if !building}
      <ul class="legend">
        <li><i></i>New: this app was not seen there before</li>
        <li><i class="old"></i>Already open when the minute began</li>
        <li><i class="back"></i>Seen before, and back again</li>
      </ul>
    {/if}
  {/if}
</section>

<style>
  section {
    display: flex;
    flex-direction: column;
    max-height: 100%;
    padding: 14px 8px 12px;
    animation: appear 320ms var(--ease);
  }

  section > :global(:not([role="tree"])) {
    margin-inline: 10px;
  }

  .when {
    color: var(--text-soft);
    font-size: 13px;
    font-weight: 550;
  }

  h2 {
    font-size: 22px;
    line-height: 1.1;
  }

  .number {
    display: inline-block;
    font-size: 52px;
    font-weight: 600;
    line-height: 1.1;
  }

  .tallies {
    display: grid;
    grid-template-columns: 1fr 1fr 1.2fr;
    gap: 8px;
    padding: 4px 0 12px;
  }

  .after {
    flex: none;
    max-height: 30vh;
    padding-bottom: 8px;
    color: var(--text-soft);
    font-size: 13px;
    text-wrap: pretty;
    animation: appear 320ms var(--ease);
  }

  .after p + p {
    padding-top: 4px;
  }

  .highlight {
    color: var(--text);
    font-size: 18px;
    font-weight: 600;
    line-height: 1.3;
  }

  .app {
    display: flex;
    align-items: center;
    gap: 10px;
    height: 100%;
  }

  .text {
    display: grid;
    flex: 1;
    grid-template-columns: minmax(0, 1fr) auto;
    min-width: 0;
    line-height: 1.25;
  }

  .name,
  .count {
    font-size: 15px;
    font-weight: 600;
  }

  .name,
  .breakdown {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .track {
    overflow: hidden;
    grid-column: 1 / -1;
    height: 4px;
    margin: 4px 0 3px;
    border-radius: 2px;
    background: var(--panel-raised);
  }

  .bar {
    display: flex;
    overflow: hidden;
    height: 100%;
    border-radius: 2px;
    transition: width var(--slow);
  }

  .bar i {
    flex: 0 1 0;
    background: var(--app);
  }

  .old {
    opacity: 0.6;
  }

  .back {
    opacity: 0.3;
  }

  .breakdown {
    grid-column: 1 / -1;
    min-height: 1.25em;
    color: var(--text-soft);
    font-size: 12px;
  }

  .legend {
    padding-top: 8px;
    color: var(--text-soft);
    font-size: 12px;
  }

  .legend i {
    display: inline-block;
    width: 16px;
    height: 4px;
    margin-right: 8px;
    border-radius: 2px;
    background: var(--text);
    vertical-align: 2px;
  }

  @media (max-height: 760px) {
    .number {
      font-size: 38px;
    }

    .highlight {
      font-size: 15px;
    }

    .after {
      max-height: 20vh;
    }

    .legend {
      display: none;
    }
  }
</style>
