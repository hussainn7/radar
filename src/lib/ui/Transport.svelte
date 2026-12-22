<script lang="ts">
  import { formatDuration, formatNumber } from "./format";
  import Glyph from "./Glyph.svelte";
  import Segmented from "./Segmented.svelte";
  import { SPEEDS, type Session } from "./session.svelte";

  let { session }: { session: Session } = $props();

  const speeds = SPEEDS.map((speed) => [speed, `${speed}×`] as const);

  const live = $derived(session.clockMode === "live");
  const collecting = $derived(session.phase === "collecting");
  const running = $derived(session.clockMode !== "paused");
  const { empty } = $derived(session);
  const replay = $derived(session.recap !== null);
  const behind = $derived.by(() => {
    const { ms, connections } = session.waiting;
    const newer = connections ? `, ${formatNumber(connections)} new since` : "";
    return `${formatDuration(ms)} ago${newer}`;
  });
</script>

<div class="transport" role="group" aria-label="Playback">
  <div class="buttons">
    <button
      class="button round play"
      aria-label={running ? "Pause" : replay ? "Play" : "Resume"}
      aria-keyshortcuts="Space"
      title={running ? "Pause (Space)" : "Play (Space)"}
      disabled={empty}
      onclick={() => session.togglePlayback()}
    >
      <Glyph name={running ? "pause" : "play"} />
    </button>
    {#if replay}
      <button
        class="button round"
        aria-label="Reverse"
        aria-pressed={session.rate < 0}
        title="Play backwards"
        onclick={() => session.toggleReverse()}
      >
        <Glyph name="reverse" />
      </button>
    {:else}
      <button
        class={["button", "live", { on: live && collecting }]}
        aria-pressed={live && collecting}
        aria-keyshortcuts="L"
        title="Back to now (L)"
        disabled={empty}
        onclick={() => session.goLive()}
      >
        Live
      </button>
    {/if}
  </div>
  {#if replay}
    <Segmented
      label="Speed"
      options={speeds}
      value={session.speed}
      onchange={(speed) => session.setSpeed(speed)}
    />
  {:else}
    <p title="Connections first seen after this point">
      {live || empty ? "" : behind}
    </p>
  {/if}
</div>

<style>
  .transport {
    display: grid;
    align-content: center;
    justify-items: start;
    gap: 8px;
  }

  .buttons {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .button.play {
    width: 34px;
    min-height: 34px;
    border-radius: 17px;
    --face: var(--text);
    --face-lit: var(--text-soft);
    color: var(--ink);
  }

  .button.play:disabled {
    --face: var(--panel-sunken);
    color: var(--text-soft);
  }

  .button.play :global(svg) {
    width: 18px;
    height: 18px;
    stroke-width: 2.4;
  }

  .button.on {
    --face: var(--live);
    --face-lit: var(--live);
    color: var(--ink);
  }

  /* A second line hangs below, so the buttons never move. */
  p {
    height: 1.25em;
    color: var(--text-soft);
    font-size: 12px;
    line-height: 1.25;
    text-wrap: balance;
  }
</style>
