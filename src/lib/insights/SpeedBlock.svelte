<!-- @component Speed now, speed over time, and the amounts. -->
<script lang="ts">
  import Block from "./Block.svelte";
  import type { Insights } from "./derive";
  import { amount, count, speed as speedOf, text } from "./format";
  import SpeedChart from "./SpeedChart.svelte";
  import { ABOUT, noDataText } from "./words";

  interface Props {
    insights: Insights;
    /** Name of the chosen app. */
    app: string | null;
    /** Whether a fixed stretch of time is shown, not all since the start. */
    fixed: boolean;
    wide: boolean;
  }

  let { insights, app, fixed, wide }: Props = $props();

  const SIDES = [
    { side: "down", doing: "Download", sum: "Downloaded" },
    { side: "up", doing: "Upload", sum: "Uploaded" },
  ] as const;

  let { speed, data, counts } = $derived(insights);
  let tiles = $derived([
    ...SIDES.map(({ side, sum }) => ({
      label: sum,
      value: data ? text(amount(data[side])) : "–",
    })),
    { label: "Companies", value: count(counts.companies) },
    { label: "Countries", value: count(counts.countries) },
    { label: "Addresses", value: count(counts.addresses) },
  ]);
</script>

{#if wide}
  <dl class="tiles">
    {#each tiles as { label, value } (label)}
      <div>
        <dt>{label}</dt>
        <dd>{value}</dd>
      </div>
    {/each}
  </dl>
{/if}

<Block title="Speed" about={ABOUT.speed}>
  {#if speed && data}
    <dl class={["now", { wide }]}>
      {#each SIDES as { side, doing, sum } (side)}
        <div class={side}>
          <dt>{doing}</dt>
          <dd>
            <strong>
              {speed.now ? text(speedOf(speed.now[side])) : "Not known"}
            </strong>
          </dd>
          {#if !wide}
            <dt class="visually-hidden">{sum}</dt>
            <dd class="sum">{text(amount(data[side]))} in total</dd>
          {/if}
        </div>
      {/each}
    </dl>
    <SpeedChart
      {speed}
      end={insights.period.end}
      live={insights.live}
      {fixed}
      height={wide ? 190 : 64}
      steps={wide ? 180 : 60}
      small={!wide}
    />
  {:else}
    <p>{noDataText(insights.noData ?? "soon", app)}</p>
  {/if}
</Block>

<style>
  .tiles {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));
    gap: 12px;
    padding-bottom: 12px;
  }

  .tiles div {
    padding: 12px 18px;
    border-radius: var(--radius-l);
    background: var(--panel-sunken);
  }

  dt,
  .sum {
    color: var(--text-soft);
    font-size: 12px;
  }

  .tiles dd {
    font-size: 24px;
    font-weight: 600;
    line-height: 1.25;
    white-space: nowrap;
  }

  .now {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px;
    white-space: nowrap;
  }

  .now + :global(figure) {
    margin-top: 8px;
  }

  .now.wide {
    justify-content: start;
    grid-template-columns: auto auto;
    gap: 36px;
  }

  .now dt:first-child::before {
    display: inline-block;
    width: 8px;
    height: 8px;
    margin-right: 6px;
    border-radius: 2px;
    background: var(--tone);
    content: "";
  }

  .down {
    --tone: var(--download);
  }

  .up {
    --tone: var(--upload);
  }

  strong {
    font-size: 17px;
    font-weight: 600;
    line-height: 1.3;
    font-variant-numeric: tabular-nums;
  }

  p {
    padding: 6px 0;
    color: var(--text-soft);
  }
</style>
