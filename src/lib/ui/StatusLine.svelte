<!-- @component The state of this Mac in one sentence, and what to open. -->
<script lang="ts">
  import Coverage from "./Coverage.svelte";
  import { formatDuration, formatTime } from "./format";
  import Glyph from "./Glyph.svelte";
  import type { Session } from "./session.svelte";

  let { session, receded }: { session: Session; receded: boolean } = $props();

  const word = $derived.by(() => {
    if (session.connectError !== null) return "Not running";
    switch (session.phase) {
      case null:
      case "starting":
        return "Starting";
      case "stalled":
        return "No new data";
      case "failed":
      case "stopped":
        return "Not watching";
      case "collecting":
        if (session.behind) return "Catching up";
        if (session.recap) return "Replay";
        return session.clockMode === "live" ? "Live" : "Looking back";
    }
  });
  const moment = $derived(
    word === "Replay" || word === "Looking back"
      ? ` at ${formatTime(session.playhead, session.now)}`
      : "",
  );
  const demo = $derived(session.mode === "demo");
</script>

<header data-tauri-drag-region>
  <h1 class="visually-hidden">Radar</h1>
  <!-- Never recedes: synthetic data is marked at all times. -->
  {#if demo}
    <strong class="demo">DEMO · synthetic data</strong>
  {/if}
  <div class={["facts", { receded }]} inert={receded} data-tauri-drag-region>
    <p class="headline" data-tauri-drag-region>
      {#each session.headline as { text, strong }, index (index)}
        {#if strong}<strong>{text}</strong>{:else}{text}{/if}
      {/each}
    </p>
    <div class="below">
      <span class={["word", { live: word === "Live" }]}>{word}{moment}</span>
      {#if session.status}<Coverage {session} />{/if}
      {#if session.behind}
        <span>Missed an update, asking again</span>
      {:else if session.silentFor > 0 && session.phase === "collecting"}
        <span>No update for {formatDuration(session.silentFor * 1000)}</span>
      {/if}
    </div>
  </div>
  <nav class={{ receded }} inert={receded} aria-label="Options">
    <button
      class="button stats"
      aria-label="Stats"
      aria-pressed={session.stats}
      aria-keyshortcuts="S"
      title="All numbers and charts (S)"
      onclick={() => session.toggleStats()}
    >
      <Glyph name="chart" />
      <span>Stats</span>
    </button>
    <button
      class="button"
      aria-pressed={demo}
      disabled={session.busy !== null || session.connectError !== null}
      title={demo ? "Back to live data" : "Show synthetic data"}
      onclick={() => session.setMode(demo ? "live" : "demo")}
    >
      Demo
    </button>
    <button
      class="button round"
      aria-label="Privacy"
      aria-pressed={session.privacy}
      aria-keyshortcuts="P"
      title="Hide names, addresses and places (P)"
      onclick={() => session.togglePrivacy()}
    >
      <Glyph name="glasses" />
    </button>
    <button
      class="button round"
      aria-label="Settings"
      aria-expanded={session.panel === "settings"}
      title="Settings"
      onclick={() => session.togglePanel("settings")}
    >
      <Glyph name="gear" />
    </button>
    <button
      class="button round"
      aria-label="Keyboard shortcuts"
      aria-expanded={session.panel === "shortcuts"}
      aria-keyshortcuts="?"
      title="Keyboard shortcuts (?)"
      onclick={() => session.togglePanel("shortcuts")}
    >
      <Glyph name="unknown" />
    </button>
  </nav>
</header>

<style>
  header {
    display: flex;
    align-items: flex-start;
    gap: 14px;
    min-height: 54px;
  }

  .demo {
    padding: 5px 12px;
    border-radius: var(--radius-m);
    background: var(--notice);
    box-shadow: 0 3px 0 var(--ink);
    color: var(--ink);
    font-weight: 900;
    white-space: nowrap;
  }

  .facts {
    flex: 1;
    min-width: 0;
    padding-left: 4px;
  }

  .headline {
    font-size: clamp(17px, 1.75vw, 26px);
    font-weight: 600;
    line-height: 1.2;
    text-wrap: balance;
  }

  .headline strong {
    font-weight: 900;
  }

  .below {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px 14px;
    padding-top: 3px;
    color: var(--text-soft);
    font-size: 13px;
    white-space: nowrap;
  }

  .word {
    color: var(--text);
    font-weight: 800;
  }

  .word::before {
    content: "";
    display: inline-block;
    width: 10px;
    height: 10px;
    margin-right: 6px;
    border-radius: 50%;
    background: var(--notice);
  }

  .live::before {
    background: var(--live);
  }

  nav {
    display: flex;
    gap: 8px;
  }

  .facts,
  nav {
    transition: opacity var(--slow);
  }

  .receded {
    opacity: 0;
    visibility: hidden;
  }

  /* The sentence needs the room more than a button with a picture does. */
  @media (max-width: 1099px) {
    header,
    .below {
      column-gap: 10px;
    }

    nav {
      gap: 6px;
    }

    .stats {
      width: 34px;
      padding: 0;
    }

    .stats span {
      display: none;
    }
  }
</style>
