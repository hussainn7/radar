<!-- @component How much of the traffic Radar can see, and what it cannot. -->
<script lang="ts">
  import { formatCount, formatNumber, formatShare } from "./format";
  import { scrollHint } from "./scroll";
  import type { Session } from "./session.svelte";
  import { sourceName, supportName } from "./wording";

  let { session }: { session: Session } = $props();

  const FULL = 0.95;

  let wrapper: HTMLElement | undefined = $state();
  let trigger: HTMLElement | undefined = $state();
  /** A click also focuses, and closing gives focus back: neither may open. */
  let ignoreFocus = false;

  const status = $derived(session.status);
  const capabilities = $derived(status?.capabilities ?? null);
  /** Worth a word in the bar only when a part of the picture is missing. */
  const summary = $derived.by(() => {
    const title = "What Radar can see";
    if (!status || status.activeConnections === 0) return title;
    const { attributedConnections: known, activeConnections: all } = status;
    return known / all < FULL
      ? `App known for ${formatShare(known, all)} of connections`
      : title;
  });
  const facts = $derived(
    capabilities
      ? ([
          ["TCP", capabilities.tcp],
          ["UDP", capabilities.udp],
          ["Your apps", capabilities.ownProcesses],
          ["System and other users", capabilities.otherUsersProcesses],
          ["When apps started", capabilities.processStartTime],
          ["Amount of data", capabilities.byteCounters],
        ] as const)
      : [],
  );

  function openOnFocus() {
    if (!ignoreFocus) session.coverageOpen = true;
    ignoreFocus = false;
  }

  function closeOnLeave(event: FocusEvent) {
    const next = event.relatedTarget as Node | null;
    if (!wrapper?.contains(next)) session.coverageOpen = false;
  }

  $effect(() => {
    if (session.coverageOpen) return;
    // Closed by Escape from inside: the text that had focus is gone.
    if (trigger && wrapper?.contains(document.activeElement)) {
      ignoreFocus = document.activeElement !== trigger;
      trigger.focus();
    }
  });
</script>

{#if status}
  <div class="coverage" bind:this={wrapper} onfocusout={closeOnLeave}>
    <button
      class="link"
      bind:this={trigger}
      aria-expanded={session.coverageOpen}
      aria-controls="coverage"
      onpointerdown={() => (ignoreFocus = document.activeElement !== trigger)}
      onfocus={openOnFocus}
      onclick={() => (session.coverageOpen = !session.coverageOpen)}
    >
      {summary}
    </button>
    {#if session.coverageOpen}
      <div class="box panel">
        <!-- Focusable, because long text may need the keyboard to scroll. -->
        <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
        <div
          id="coverage"
          class="details scroller"
          role="region"
          aria-label="What Radar can see"
          tabindex="0"
          {@attach scrollHint}
        >
          <h2>What Radar can see</h2>
          <p>
            {#if status.activeConnections > 0}
              {formatNumber(status.attributedConnections)} of {formatCount(
                status.activeConnections,
                "open connection",
              )} belong to an app we know.
            {:else}
              Radar sees no connections outside this Mac right now.
            {/if}
            {#if status.socketsWithoutRemote > 0}
              {formatCount(status.socketsWithoutRemote, "socket")} showed no address
              on the other side, which is typical for UDP. This is the only place
              that counts {status.socketsWithoutRemote === 1 ? "it" : "them"}.
            {/if}
            {#if status.droppedSamples > 0}
              {formatCount(status.droppedSamples, "sample")} came too late and {status.droppedSamples ===
              1
                ? "was"
                : "were"} dropped.
            {/if}
          </p>
          {#if capabilities}
            <dl>
              {#each facts as [name, support] (name)}
                <div>
                  <dt>{name}</dt>
                  <dd class={{ lacking: support !== "yes" }}>
                    {supportName(support)}
                  </dd>
                </div>
              {/each}
            </dl>
            {#if capabilities.blindSpots.length > 0}
              <h3>What it cannot see</h3>
              <ul>
                {#each capabilities.blindSpots as spot (spot)}
                  <li>{spot}</li>
                {/each}
              </ul>
            {/if}
            <p class="source">
              Measured on macOS {capabilities.osVersion}. One sample every
              {capabilities.sampleIntervalMs / 1000} s, read with {sourceName(
                capabilities.source,
              )}. Connections that open and close between two samples are
              missed.
            </p>
          {:else if session.mode === "demo"}
            <p class="source">The demo does not read anything from this Mac.</p>
          {:else}
            <p class="source">
              Radar is still checking what this Mac lets it see.
            </p>
          {/if}
        </div>
      </div>
    {/if}
  </div>
{/if}

<style>
  .coverage {
    position: relative;
  }

  .link {
    color: var(--text-soft);
    font-weight: 400;
  }

  .link:hover {
    color: var(--text);
  }

  .box {
    position: absolute;
    top: 28px;
    left: -12px;
    z-index: 3;
    overflow: hidden;
    width: 420px;
    white-space: normal;
    animation: appear 240ms var(--ease);
  }

  .details {
    max-height: calc(100vh - 230px);
    padding: 14px 16px;
  }

  .details:focus-visible {
    outline-offset: -4px;
    border-radius: 20px;
  }

  h2 {
    color: var(--text);
    font-size: 19px;
  }

  h3 {
    padding-top: 14px;
    color: var(--text);
    font-size: 15px;
  }

  p {
    padding-top: 6px;
  }

  dl {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
    padding-top: 12px;
  }

  dl div {
    display: flex;
    justify-content: space-between;
    gap: 10px;
    padding: 6px 10px;
    border-radius: var(--radius-s);
    background: var(--panel-raised);
    font-size: 12.5px;
    line-height: 1.3;
  }

  dd {
    color: var(--text);
    font-weight: 600;
  }

  .lacking {
    color: var(--notice);
  }

  li {
    padding: 5px 0 0 18px;
  }

  li::before {
    content: "";
    display: inline-block;
    width: 8px;
    height: 8px;
    margin: 0 10px 0 -18px;
    border-radius: 50%;
    background: var(--notice);
  }

  .source {
    padding-top: 12px;
    font-size: 12px;
  }
</style>
