<script lang="ts">
  import type { Attachment } from "svelte/attachments";
  import type { Gap } from "../ipc/generated/Gap";
  import {
    formatBytes,
    formatCount,
    formatDuration,
    formatShortTime,
    formatTime,
  } from "./format";
  import Glyph from "./Glyph.svelte";
  import Segmented from "./Segmented.svelte";
  import type { Metric, Session } from "./session.svelte";
  import {
    binLoad,
    binStarts,
    historyExtent,
    newStarts,
    positionOf,
    stepFor,
    ticks,
    timeAt,
    type Extent,
  } from "./timeline";
  import { gapLabel, gapReason, gapSentence } from "./wording";

  let { session }: { session: Session } = $props();

  const METRICS: ReadonlyArray<readonly [Metric, string]> = [
    ["data", "Data"],
    ["connections", "New"],
  ];
  /** Room for one bar, and what is left free of it. */
  const BAR = 15;
  const SPACE = 4;
  const HEIGHT = 46;
  const LEAST = 4;
  const LABEL_WIDTH = 92;
  const SNAP = 6;
  const MINUTE = 60_000;

  let track: HTMLElement;
  let width = $state(600);
  let dragging = $state(false);

  const recap = $derived(session.recap);
  const extent = $derived<Extent>(
    recap
      ? { start: recap.startedAt, end: recap.endedAt }
      : historyExtent(session.historyStart, session.now),
  );
  const known = $derived(positionOf(session.historyStart, extent));
  const { empty } = $derived(session);
  const live = $derived(session.clockMode === "live");
  const head = $derived(live ? 1 : positionOf(session.playhead, extent));
  const time = $derived(
    formatTime(live ? session.now : session.playhead, session.now),
  );

  /** Without counters there is no data to show, only connections. */
  const counted = $derived(session.status?.capabilities?.byteCounters !== "no");
  const metric = $derived<Metric>(counted ? session.metric : "connections");
  const step = $derived(
    Math.max(
      session.activity[0]?.durationMs ?? 0,
      stepFor(extent.end - extent.start, width / BAR),
    ),
  );
  const isolated = $derived(session.isolated);
  /** Parts of each bar from the bottom up, in the unit of the metric. */
  const bins = $derived.by(() => {
    const own = isolated === null ? "" : session.color(isolated);
    if (metric === "data") {
      return binLoad(session.activity, extent, step, isolated).map(
        ({ start, bytesIn, bytesOut, appBytes }) => ({
          start,
          parts:
            isolated === null
              ? [
                  { color: "var(--download)", size: bytesIn },
                  { color: "var(--upload)", size: bytesOut },
                ]
              : [
                  { color: own, size: appBytes },
                  { color: "var(--line)", size: bytesIn + bytesOut - appBytes },
                ],
        }),
      );
    }
    const all = binStarts(session.starts, extent, step);
    if (isolated === null) {
      return all.map(({ start, count }) => ({
        start,
        parts: [{ color: "var(--live)", size: count }],
      }));
    }
    const mine = binStarts(startsOf(isolated), extent, step);
    return all.map(({ start, count }, index) => {
      const size = mine[index]?.count ?? 0;
      return {
        start,
        parts: [
          { color: own, size },
          { color: "var(--line)", size: count - size },
        ],
      };
    });
  });
  const most = $derived(
    Math.max(0, ...bins.map(({ parts }) => parts.reduce(add, 0))),
  );
  const bars = $derived.by(() => {
    const wide = (step / (extent.end - extent.start)) * width;
    // A single connection stays a small bar however quiet the rest is.
    const top = Math.max(metric === "data" ? 1 : 5, most);
    return bins.flatMap(({ start, parts }) => {
      // The first and the last bin reach over the edges of the chart.
      const at = ((start - extent.start) / step) * wide;
      const x = Math.max(0, at) + SPACE / 2;
      const across = Math.min(width, at + wide) - SPACE / 2 - x;
      if (across < 1) return [];
      let y = HEIGHT;
      return parts.flatMap(({ color, size }, index) => {
        if (size <= 0) return [];
        const height = Math.max(LEAST, (size / top) * (HEIGHT - LEAST));
        y -= height;
        const key = `${start} ${index}`;
        const rx = Math.min(4, height / 2, across / 2);
        return [{ key, start, color, x, y, height, width: across, rx }];
      });
    });
  });
  const highest = $derived.by(() => {
    if (most === 0) return "";
    const amount =
      metric === "data" ? formatBytes(most) : formatCount(most, "connection");
    return `Tallest: ${amount} in ${formatDuration(step)}`;
  });
  /** Data is kept for a shorter time than connections, and only in memory. */
  const unkept = $derived.by(() => {
    const from = session.activity[0]?.start;
    if (metric !== "data" || from === undefined || recap) return null;
    const start = Math.max(session.historyStart, extent.start);
    return from - start > step ? { start, end: from } : null;
  });
  const marks = $derived.by(() => {
    const count = Math.max(2, Math.floor(width / LABEL_WIDTH));
    const seconds = stepFor(extent.end - extent.start, count) < MINUTE;
    return ticks(extent, count)
      .map((at) => ({
        at,
        x: positionOf(at, extent) * width,
        text: seconds ? formatTime(at) : formatShortTime(at),
      }))
      .filter(({ x }) => x > Math.max(24, known * width) && x < width - 24);
  });
  const gaps = $derived(
    session.gaps.filter(
      ({ start, end }) => end > extent.start && start < extent.end,
    ),
  );
  const interval = $derived.by(() => {
    const { lastRecap } = session;
    if (recap || !lastRecap || lastRecap.endedAt <= extent.start) return null;
    return { start: lastRecap.startedAt, end: lastRecap.endedAt };
  });

  function add(sum: number, { size }: { size: number }): number {
    return sum + size;
  }

  function startsOf(appId: string): number[] {
    void session.revision;
    return newStarts(session.store.records.values(), appId);
  }

  function place({ start, end }: { start: number; end: number }) {
    const left = positionOf(start, extent);
    const right = positionOf(end, extent);
    return `left: ${left * 100}%; width: ${(right - left) * 100}%`;
  }

  function widthOf({ start, end }: Gap): number {
    return (positionOf(end, extent) - positionOf(start, extent)) * width;
  }

  const measure: Attachment<HTMLElement> = (node) => {
    const read = () => {
      if (node.clientWidth > 0) width = node.clientWidth;
    };
    read();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(read);
    observer.observe(node);
    return () => observer.disconnect();
  };

  function follow(event: PointerEvent) {
    const box = track.getBoundingClientRect();
    const x = event.clientX - box.left;
    if (!recap && x >= box.width - SNAP) session.goLive();
    else session.seek(timeAt(x / (box.width || 1), extent));
  }

  function grab(event: PointerEvent) {
    if (event.button !== 0) return;
    dragging = true;
    track.setPointerCapture(event.pointerId);
    follow(event);
  }

  function handleKey(event: KeyboardEvent) {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const step = event.shiftKey ? 10_000 : 1000;
    switch (event.key) {
      case "ArrowLeft":
      case "ArrowDown":
        session.step(-step);
        break;
      case "ArrowRight":
      case "ArrowUp":
        session.step(step);
        break;
      case "PageDown":
        session.step(-MINUTE);
        break;
      case "PageUp":
        session.step(MINUTE);
        break;
      case "Home":
        session.seek(recap ? extent.start : session.historyStart);
        break;
      case "End":
        if (recap) session.seek(extent.end);
        else session.goLive();
        break;
      default:
        return;
    }
    event.preventDefault();
  }
</script>

<div class="timeline">
  <div
    class="track"
    role="slider"
    tabindex="0"
    aria-label={recap ? "Position in the minute" : "Position in the history"}
    aria-valuemin={Math.round(recap ? extent.start : session.historyStart)}
    aria-valuemax={Math.round(extent.end)}
    aria-valuenow={Math.round(session.playhead)}
    aria-valuetext={empty ? "Nothing seen yet" : session.describePlayhead()}
    aria-disabled={empty}
    bind:this={track}
    {@attach measure}
    onpointerdown={grab}
    onpointermove={(event) => dragging && follow(event)}
    onpointerup={() => (dragging = false)}
    onpointercancel={() => (dragging = false)}
    onkeydown={handleKey}
  >
    <div class="base" style:left="{empty ? 0 : known * 100}%"></div>
    {#if empty}
      <div class="unkept" style:width="100%"><span>Nothing seen yet</span></div>
    {:else if known * width > 190}
      <div class="unkept" style:width="{known * 100}%">
        <span>Nothing known before {formatTime(session.historyStart)}</span>
      </div>
    {/if}
    <svg {width} height={HEIGHT} aria-hidden="true">
      {#each bars as { key, start, color, ...box } (key)}
        <rect
          {...box}
          class={{ ahead: !live && start >= session.playhead }}
          style:fill={color}
        />
      {/each}
    </svg>
    {#if unkept}
      <div class="unkept" style={place(unkept)}>
        <span>Amount of data not known here</span>
      </div>
    {/if}
    {#each gaps as gap (gap.start)}
      <div class="gap" style={place(gap)} title={gapSentence(gap, session.now)}>
        {#if widthOf(gap) > 130}
          <span>
            {#if gap.reason === "sleep"}<Glyph name="moon" />{/if}
            {gapLabel(gap.reason)}
          </span>
        {/if}
      </div>
    {/each}
    {#if !empty}
      <div class="head" style:left="{head * width}px">
        <span
          class="time"
          style:left="{Math.min(width - 34, Math.max(34, head * width)) -
            head * width}px"
        >
          {time}
        </span>
      </div>
    {/if}
  </div>

  {#if interval}
    <button
      class="interval"
      style={place(interval)}
      disabled={session.stage !== "browse"}
      title="Open this recording again"
      onclick={() => session.openLastRecap()}
    >
      <span>Hands Off</span>
    </button>
  {/if}

  <div class="marks" aria-hidden="true">
    {#each marks as { at, x, text } (at)}
      <span style:left="{x}px">{text}</span>
    {/each}
  </div>

  {#if gaps.length > 0}
    <ul class="visually-hidden" aria-label="Gaps in the history">
      {#each gaps as gap (gap.start)}
        <li>
          {formatTime(gap.start, session.now)} to
          {formatTime(gap.end, session.now)}: {gapReason(gap.reason)}
        </li>
      {/each}
    </ul>
  {/if}
</div>

<div class="key">
  {#if counted}
    <Segmented
      label="Bars show"
      options={METRICS}
      value={metric}
      onchange={(value) => (session.metric = value)}
    />
  {/if}
  <ul>
    {#if isolated !== null}
      <li style:--color={session.color(isolated)}>
        {session.names.app(isolated)}
      </li>
      <li style:--color="var(--line)">All others</li>
    {:else if metric === "data"}
      <li style:--color="var(--download)">Downloaded</li>
      <li style:--color="var(--upload)">Uploaded</li>
    {:else}
      <li style:--color="var(--live)">New connections</li>
    {/if}
  </ul>
  <p title={highest}>{highest}</p>
</div>

<style>
  .timeline {
    position: relative;
    min-width: 0;
    height: 92px;
  }

  .track {
    position: absolute;
    inset: 0 0 20px;
    padding-top: 24px;
    touch-action: none;
  }

  .track:focus-visible {
    outline-offset: 3px;
  }

  .base {
    position: absolute;
    inset: 22px 0 0;
    border-radius: var(--radius-s);
    background: var(--panel-sunken);
  }

  svg {
    position: relative;
    display: block;
    overflow: visible;
    stroke: none;
  }

  rect {
    transition:
      y var(--quick),
      height var(--quick);
  }

  .ahead {
    opacity: 0.35;
  }

  .gap,
  .unkept {
    position: absolute;
    inset-block: 22px 0;
    display: grid;
    place-items: center;
    overflow: hidden;
    border-radius: var(--radius-s);
    font-size: 12.5px;
    font-weight: 700;
    white-space: nowrap;
  }

  .unkept {
    color: var(--text-soft);
  }

  .gap {
    background: repeating-linear-gradient(
      -45deg,
      var(--panel-raised) 0 8px,
      var(--panel) 8px 16px
    );
  }

  /* Above the playhead, to stay readable. */
  .gap span {
    position: relative;
    z-index: 3;
    display: flex;
    align-items: center;
    gap: 5px;
    padding: 2px 10px;
    border-radius: 12px;
    background: var(--ink);
  }

  .gap :global(svg) {
    width: 15px;
    height: 15px;
    color: var(--notice);
  }

  .head {
    position: absolute;
    inset-block: 20px -3px;
    z-index: 2;
    width: 4px;
    margin-left: -2px;
    border-radius: 2px;
    background: var(--text);
  }

  .time {
    position: absolute;
    bottom: 100%;
    padding: 1px 8px;
    border-radius: 10px;
    background: var(--text);
    color: var(--ink);
    font-size: 12.5px;
    font-weight: 800;
    white-space: nowrap;
    transform: translateX(-50%);
  }

  .interval {
    position: absolute;
    top: 2px;
    z-index: 1;
    overflow: hidden;
    height: 17px;
    min-width: 12px;
    border-radius: 9px;
    background: var(--action);
    color: var(--ink);
    font-size: 12px;
    font-weight: 800;
    line-height: 17px;
    text-align: center;
    white-space: nowrap;
  }

  .marks {
    position: absolute;
    inset: auto 0 0;
    height: 17px;
    color: var(--text-soft);
    font-size: 12px;
  }

  .marks span {
    position: absolute;
    transform: translateX(-50%);
  }

  .key {
    display: grid;
    align-content: center;
    gap: 5px;
    width: 128px;
    color: var(--text-soft);
    font-size: 12px;
    line-height: 1.3;
  }

  li,
  p {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  li::before {
    content: "";
    display: inline-block;
    width: 10px;
    height: 10px;
    margin-right: 6px;
    border-radius: 3px;
    background: var(--color);
  }
</style>
