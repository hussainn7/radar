<!-- @component The minute being recorded. All times are the engine's. -->
<script lang="ts">
  import { layer } from "./focus";
  import { formatNumber } from "./format";
  import Hand from "./Hand.svelte";
  import { trackRecap } from "./recap";
  import type { Session } from "./session.svelte";
  import Tally from "./Tally.svelte";

  let { session }: { session: Session } = $props();

  const RADIUS = 92;

  const run = $derived(session.run);
  const left = $derived(
    run ? Math.max(0, Math.ceil((run.endsAt - session.now) / 1000)) : null,
  );
  /** 0 to 1, how much of the minute is over. */
  const done = $derived(
    run
      ? Math.min(
          1,
          Math.max(0, session.now - run.startedAt) /
            (run.endsAt - run.startedAt),
        )
      : 0,
  );
  const waiting = $derived(session.phase !== "collecting");
  const soFar = $derived.by(() => {
    void session.revision;
    if (!run) return null;
    const { all, countries } = trackRecap(session.store, {
      startedAt: run.startedAt,
      endedAt: session.now,
    });
    return { addresses: all.length, countries: countries.length };
  });
</script>

<section class="panel" aria-label="Hands Off" tabindex="-1" {@attach layer()}>
  <h2><Hand /> Hands off!</h2>
  <div class="dial">
    <svg viewBox="0 0 220 220" aria-hidden="true">
      <circle cx="110" cy="110" r={RADIUS} />
      {#if done > 0}
        <circle
          class="done"
          cx="110"
          cy="110"
          r={RADIUS}
          pathLength="1"
          stroke-dasharray="1"
          stroke-dashoffset={1 - done}
        />
      {/if}
    </svg>
    <!-- The countdown is not announced: the start and the result are. -->
    {#key left}<p class="left" aria-hidden="true">{left ?? "–"}</p>{/key}
  </div>
  <p class="guide">
    {#if waiting}
      No new data at the moment. The countdown waits for it.
    {:else}
      Leave the keyboard and mouse alone.
    {/if}
  </p>
  {#if soFar}
    <div class="tallies">
      <Tally
        value={formatNumber(soFar.addresses)}
        label={soFar.addresses === 1 ? "address so far" : "addresses so far"}
      />
      <Tally
        value={formatNumber(soFar.countries)}
        label={soFar.countries === 1 ? "country so far" : "countries so far"}
      />
    </div>
  {/if}
  <button
    class="button"
    aria-keyshortcuts="Escape"
    onclick={() => session.cancelHandsOff()}
  >
    Cancel with Esc
  </button>
</section>

<style>
  section {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 14px;
    padding: 20px;
    text-align: center;
    animation: pop-in 320ms var(--pop);
  }

  h2 {
    display: flex;
    align-items: center;
    gap: 10px;
    font-size: 30px;
    font-weight: 900;
    line-height: 1.1;
  }

  .dial {
    display: grid;
    place-items: center;
    width: min(240px, 34vh);
  }

  .dial > * {
    grid-area: 1 / 1;
  }

  svg {
    width: 100%;
    stroke: var(--panel-sunken);
    stroke-width: 24;
    transform: rotate(-90deg);
  }

  .done {
    stroke: var(--action);
    transition: stroke-dashoffset 1s linear;
  }

  .left {
    font-size: min(88px, 13vh);
    font-weight: 900;
    line-height: 1;
    animation: bump 240ms var(--pop);
  }

  .guide {
    max-width: 24ch;
    font-size: 17px;
    font-weight: 700;
    line-height: 1.3;
    text-wrap: balance;
  }

  .tallies {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
    width: 100%;
  }
</style>
