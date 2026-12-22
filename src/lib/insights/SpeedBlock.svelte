<!-- @component "How busy is it?": speed now, speed over time, amounts. -->
<script lang="ts">
  import type { Insights } from "./derive";
  import { amount, clock, count, speed as speedOf } from "./format";
  import Info from "./Info.svelte";
  import Pictogram from "./Pictogram.svelte";
  import Rolling from "./Rolling.svelte";
  import SpeedChart from "./SpeedChart.svelte";
  import { ABOUT, noDataText } from "./words";

  interface Props {
    insights: Insights;
    /** Name of the chosen app. */
    app: string | null;
    /** Whether a fixed stretch of time is shown, not all since the start. */
    fixed: boolean;
    wide: boolean;
    still: boolean;
  }

  let { insights, app, fixed, wide, still }: Props = $props();

  const id = $props.id();
  const SIDES = [
    { side: "down", doing: "downloading", sum: "Downloaded" },
    { side: "up", doing: "uploading", sum: "Uploaded" },
  ] as const;

  let { speed, data } = $derived(insights);
</script>

<section class={{ wide }} aria-labelledby={id}>
  <header>
    <h3 {id}>How busy is {app ?? "it"}?</h3>
    <Info subject="Speed" text={ABOUT.speed} />
  </header>

  {#if speed && data}
    <div class="body">
      <div class="now">
        {#each SIDES as { side, doing } (side)}
          {const rate = $derived(speed?.now ? speedOf(speed.now[side]) : null)}
          <div class="rate {side}">
            <span class="badge">
              <Pictogram name={side} size={wide ? 24 : 16} />
            </span>
            <p>
              {#if rate}
                <span class="big"><Rolling value={rate.value} {still} /></span>
                <span class="unit">{rate.unit}</span>
              {:else}
                <span class="big">?</span>
              {/if}
              <span class="what">{rate ? doing : "not known"}</span>
            </p>
          </div>
        {/each}
      </div>
      <div class="chart">
        <SpeedChart
          {speed}
          end={insights.period.end}
          live={insights.live}
          {fixed}
          height={wide ? 230 : 150}
          steps={wide ? 180 : 60}
        />
      </div>
    </div>
    <footer>
      <dl>
        {#each SIDES as { side, sum } (side)}
          {const total = $derived(amount(data?.[side] ?? 0))}
          <div>
            <dt>{sum}</dt>
            <dd>
              <Rolling value={total.value} {still} />
              <small>{total.unit}</small>
            </dd>
          </div>
        {/each}
        {#if wide}
          <div>
            <dt>New connections</dt>
            <dd><Rolling value={count(insights.counts.fresh)} {still} /></dd>
          </div>
          <div>
            <dt>Addresses</dt>
            <dd>
              <Rolling value={count(insights.counts.addresses)} {still} />
            </dd>
          </div>
        {/if}
      </dl>
      <p class="since">
        <span>
          {fixed
            ? "counted in this time"
            : `counted since ${clock(data.since, insights.period.end)}`}
        </span>
        <Info subject="Downloaded and uploaded" text={ABOUT.data} />
      </p>
    </footer>
  {:else}
    <p class="none">
      <Pictogram
        name={insights.noData === "soon" ? "marathon" : "quiet"}
        size={34}
      />
      {noDataText(insights.noData ?? "soon", app)}
    </p>
  {/if}
</section>

<style>
  section {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 16px;
    border-radius: var(--radius-l);
    background: var(--panel-sunken);
  }

  header {
    position: relative;
    display: flex;
    align-items: center;
    gap: 8px;
  }

  h3 {
    font-size: 17px;
    font-weight: 800;
    line-height: 1.2;
  }

  .now {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }

  .rate {
    display: flex;
    gap: 7px;
    min-width: 0;
    white-space: nowrap;
  }

  .badge {
    display: grid;
    flex: none;
    place-items: center;
    width: 28px;
    height: 28px;
    border-radius: 50%;
    color: var(--ink);
  }

  .down .badge {
    background: var(--download);
  }

  .up .badge {
    background: var(--upload);
  }

  .big {
    font-size: 23px;
    font-weight: 900;
    line-height: 1;
  }

  .unit {
    font-size: 12px;
    font-weight: 800;
  }

  .what {
    display: block;
    color: var(--text-soft);
    font-size: 12px;
    font-weight: 700;
  }

  .chart {
    min-width: 0;
    margin-top: 4px;
  }

  footer {
    position: relative;
  }

  dl {
    display: flex;
    flex-wrap: wrap;
    gap: 8px 28px;
  }

  dt {
    color: var(--text-soft);
    font-size: 12px;
    font-weight: 700;
  }

  dd {
    font-size: 20px;
    font-weight: 900;
    line-height: 1.15;
  }

  small {
    font-size: 14px;
    font-weight: 800;
  }

  .since {
    margin-top: 6px;
    display: flex;
    align-items: center;
    gap: 8px;
    color: var(--text-soft);
    font-size: 12px;
    font-weight: 700;
  }

  .none {
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 14px 0;
    color: var(--text-soft);
    font-weight: 700;
  }

  .wide {
    gap: 8px;
    padding: 22px 24px;
  }

  .wide h3 {
    font-size: 21px;
  }

  .wide .body {
    display: grid;
    grid-template-columns: 230px 1fr;
    gap: 24px;
    align-items: center;
  }

  .wide .now {
    grid-template-columns: 1fr;
    gap: 30px;
  }

  .wide .rate {
    gap: 14px;
  }

  .wide .badge {
    width: 46px;
    height: 46px;
  }

  .wide .big {
    font-size: 50px;
    letter-spacing: -0.02em;
  }

  .wide .unit {
    font-size: 19px;
  }

  .wide .what {
    font-size: 14px;
  }

  .wide .chart {
    margin-top: 0;
  }

  .wide footer {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    gap: 24px;
    margin-top: 10px;
  }

  .wide .since {
    margin-top: 0;
  }

  .wide dl {
    gap: 12px 44px;
  }

  .wide dt {
    font-size: 14px;
  }

  .wide dd {
    font-size: 30px;
  }

  .wide small {
    font-size: 18px;
  }

  .wide .none {
    min-height: 120px;
    font-size: 16px;
  }
</style>
