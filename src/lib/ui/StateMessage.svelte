<!--
  @component
  Why the list is empty or old, and what can be done about it. Live mode shows
  its real failure here; the demo is offered, never entered by itself.
-->
<script lang="ts">
  import { formatTime } from "./format";
  import type { Session } from "./session.svelte";
  import { describeFailure, gapSentence } from "./wording";

  let { session }: { session: Session } = $props();

  interface Message {
    title: string;
    text: string;
    detail?: string;
    actions?: "failure" | "filters";
  }

  const message = $derived.by((): Message | null => {
    const { status, connectError, view, now } = session;
    if (connectError !== null) {
      return {
        title: "Radar could not start",
        text: "The part that watches connections did not answer. Quit Radar and open it again.",
        detail: connectError,
      };
    }
    if (!status) {
      return { title: "One moment", text: "Waiting for the first look." };
    }
    const { phase } = status;
    if (phase.phase === "failed") {
      const { title, advice } = describeFailure(phase.error);
      return {
        title,
        text: advice,
        detail: phase.error.detail,
        actions: "failure",
      };
    }
    if (phase.phase === "starting") {
      return status.capabilities
        ? { title: "One moment", text: "Waiting for the first look." }
        : {
            title: "Checking this Mac",
            text: "Radar is finding out what it can see here without special rights.",
          };
    }
    if (phase.phase === "stopped") {
      return {
        title: "Radar is not watching",
        text: session.empty
          ? "It has not looked yet."
          : `What you see here ends at ${formatTime(now)}.`,
        actions: "failure",
      };
    }
    if (view.gap) {
      return {
        title: "Nothing known here",
        text: gapSentence(view.gap, now),
      };
    }
    if (phase.phase === "stalled") {
      return {
        title: "No new data",
        text: `What you see is from ${formatTime(now)}. Radar keeps trying.`,
      };
    }
    if (session.apps.length > 0 && view.totals.endpoints > 0) return null;
    if (session.filtering) {
      return session.hidden.endpoints + session.hidden.connections > 0
        ? {
            title: "Nothing matches",
            text: "Connections are open, but your filter hides all of them.",
            actions: "filters",
          }
        : null;
    }
    if (session.isolated !== null) return null;
    if (session.apps.length > 0) {
      return {
        title: "No outside connections seen",
        text: "All connections that Radar sees stay inside this Mac. It may have no network right now.",
      };
    }
    if (session.clockMode !== "live") {
      return {
        title: "Nothing seen at this time",
        text: `Radar saw no connection at ${formatTime(view.at, now)}.`,
      };
    }
    return session.starts.length > 0
      ? {
          title: "Nothing seen right now",
          text: "Go back on the timeline to see earlier connections.",
        }
      : {
          title: "All quiet so far",
          text: "Radar is watching. An app pops up here as soon as it connects.",
        };
  });
</script>

{#if message}
  <div class="message">
    <h2>{message.title}</h2>
    <p>{message.text}</p>
    {#if message.detail}
      <p class="detail selectable">
        Reported: {session.names.detail(message.detail)}
      </p>
    {/if}
    {#if message.actions === "failure"}
      <div class="actions">
        <button
          class="button"
          disabled={session.busy !== null}
          onclick={() => session.setMode(session.mode ?? "live")}
        >
          Try again
        </button>
        {#if session.mode !== "demo"}
          <button
            class="link"
            disabled={session.busy !== null}
            onclick={() => session.setMode("demo")}
          >
            Open the demo instead
          </button>
        {/if}
      </div>
    {:else if message.actions === "filters"}
      <div class="actions">
        <button class="button" onclick={() => session.clearFilters()}>
          Clear filters
        </button>
      </div>
    {/if}
  </div>
{/if}

<style>
  .message {
    padding: 4px 0 12px;
    animation: appear 240ms var(--ease);
  }

  h2 {
    font-size: 19px;
    line-height: 1.25;
  }

  p {
    padding-top: 6px;
    color: var(--text-soft);
  }

  .detail {
    font-size: 12px;
    overflow-wrap: anywhere;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 12px;
    padding-top: 14px;
  }
</style>
