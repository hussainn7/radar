<!--
@component Downloads grow up from the middle, uploads hang down from it, both on
the same scale. Stretches that were not observed stay visibly empty.
-->
<script lang="ts">
  import type { Attachment } from "svelte/attachments";
  import type { Millis } from "../contract";
  import type { Speed } from "./derive";
  import { clock, exactClock, speed as speedOf, text } from "./format";
  import { runs, smooth, type Point } from "./shapes";
  import { peaksOf, type SpeedPoint } from "./traffic";

  interface Props {
    speed: Speed;
    /** Right edge: the playhead. */
    end: Millis;
    live: boolean;
    /** A fixed stretch of time, which is shown as it is. */
    fixed: boolean;
    height: number;
    /** Most steps to show, counted back from `end`. */
    steps: number;
    /** Only the shape: no labels in the chart and no axis. */
    small?: boolean;
  }

  let {
    speed,
    end,
    live,
    fixed,
    height,
    steps,
    small = false,
  }: Props = $props();

  /** Room for the label of the fastest moment above and below. */
  let margin = $derived(small ? 2 : 18);
  /** Keeps a tiny upload visible as its own half. */
  const THIN = 6;
  const FEWEST_STEPS = 12;
  const GAP_LABEL_WIDTH = 150;

  let width = $state(0);
  let hovered = $state<number | null>(null);

  const measure: Attachment<HTMLElement> = (node) => {
    const read = () => (width = node.clientWidth);
    read();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(read);
    observer.observe(node);
    return () => observer.disconnect();
  };

  // A chart that was just started keeps some empty room on its left.
  let stop = $derived(
    (speed.points.at(-1)?.start ?? end - speed.stepMs) + speed.stepMs,
  );
  let shown = $derived(
    Math.max(fixed ? 1 : FEWEST_STEPS, Math.min(steps, speed.points.length)),
  );
  let start = $derived(stop - shown * speed.stepMs);
  let points = $derived(speed.points.slice(-shown));
  let peaks = $derived(peaksOf(points));

  let scale = $derived.by(() => {
    const down = peaks.down?.value ?? 0;
    const up = peaks.up?.value ?? 0;
    const room = height - 2 * margin;
    const fit = Math.min(
      room / Math.max(down + up, 1000),
      (room - THIN) / Math.max(down, 1),
      (room - THIN) / Math.max(up, 1),
    );
    const below = Math.max(THIN, up * fit);
    return { perByte: fit, middle: height - margin - below };
  });

  const x = (at: Millis) =>
    ((at - start) / (shown * speed.stepMs)) * Math.max(width, 1);

  let pieces = $derived(
    runs(points, (point) => point.down !== null && point.up !== null).map(
      (run) => {
        const from = x(run.items[0]!.start);
        const to = x(run.items.at(-1)!.start + speed.stepMs);
        return {
          from,
          to,
          known: run.known,
          down: run.known ? outline(run.items, from, to, "down") : "",
          up: run.known ? outline(run.items, from, to, "up") : "",
        };
      },
    ),
  );

  function outline(
    items: readonly SpeedPoint[],
    from: number,
    to: number,
    side: "down" | "up",
  ): string {
    const y = (value: number) =>
      scale.middle + (side === "down" ? -1 : 1) * value * scale.perByte;
    const line: Point[] = items.map((item) => ({
      x: x(item.start + speed.stepMs / 2),
      y: y(item[side] ?? 0),
    }));
    line.unshift({ x: from, y: line[0]!.y });
    line.push({ x: to, y: line.at(-1)!.y });
    return `M${from.toFixed(1)} ${line[0]!.y.toFixed(1)}${smooth(line)}`;
  }

  const area = (piece: { from: number; to: number }, line: string) =>
    `${line}L${piece.to.toFixed(1)} ${scale.middle}L${piece.from.toFixed(1)} ${scale.middle}Z`;

  /** Keeps a centred label of about this width inside the chart. */
  const inside = (position: number, half: number) =>
    Math.min(Math.max(position, half), Math.max(width - half, half));

  let marks = $derived(
    (["down", "up"] as const).flatMap((side) => {
      const peak = peaks[side];
      if (small || !peak || peak.value * scale.perByte < 4) return [];
      const middle = x(peak.start + speed.stepMs / 2);
      const reach = peak.value * scale.perByte;
      return [
        {
          side,
          x: middle,
          y: scale.middle + (side === "down" ? -reach : reach),
          label: `Peak ${text(speedOf(peak.value))}`,
        },
      ];
    }),
  );

  let readout = $derived.by(() => {
    if (hovered === null) return null;
    const index = Math.floor((hovered / Math.max(width, 1)) * shown);
    const at = start + index * speed.stepMs;
    const point = points.find((item) => item.start === at);
    return { at, x: x(at + speed.stepMs / 2), point };
  });

  let span = $derived(
    shown * speed.stepMs < 60_000
      ? `${Math.round((shown * speed.stepMs) / 1000)} s`
      : `${Math.round((shown * speed.stepMs) / 60_000)} min`,
  );
  let missing = $derived(
    points.filter((point) => point.down === null).length * speed.stepMs,
  );
  let summary = $derived.by(() => {
    const parts = [
      live
        ? `Speed over the last ${span}.`
        : `Speed from ${exactClock(start, end)} to ${exactClock(end, end)}.`,
    ];
    for (const side of ["down", "up"] as const) {
      const peak = peaks[side];
      const word = side === "down" ? "download" : "upload";
      parts.push(
        peak
          ? `Fastest ${word} ${text(speedOf(peak.value))} at ${clock(peak.start, end)}.`
          : `No ${word} was counted.`,
      );
    }
    if (missing > 0) {
      parts.push(`${missing / 1000} s of it were not observed.`);
    }
    return parts.join(" ");
  });
</script>

<figure>
  <figcaption>{summary}</figcaption>
  <!-- Pointing only repeats in detail what the caption says. -->
  <div
    class="plot"
    role="presentation"
    style:height="{height}px"
    {@attach measure}
    onpointermove={(event) => (hovered = event.offsetX)}
    onpointerleave={() => (hovered = null)}
  >
    <svg {width} {height} aria-hidden="true">
      {#if points.length === 0}
        {@render before(width)}
      {:else if x(points[0]!.start) > 1}
        {@render before(x(points[0]!.start))}
      {/if}
      {#each pieces as piece, index (index)}
        {#if piece.known}
          <path class="area down" d={area(piece, piece.down)} />
          <path class="area up" d={area(piece, piece.up)} />
          <path class="line down" d={piece.down} />
          <path class="line up" d={piece.up} />
        {:else}
          {@render unseen(piece.from, piece.to, "not watching")}
        {/if}
      {/each}
      {#each marks as mark (mark.side)}
        <circle class="dot {mark.side}" cx={mark.x} cy={mark.y} r="3" />
        <text
          x={inside(mark.x, 48)}
          y={mark.side === "down" ? mark.y - 7 : mark.y + 15}
        >
          {mark.label}
        </text>
      {/each}
      {#if readout}
        <line x1={readout.x} x2={readout.x} y1="0" y2={height} />
      {/if}
    </svg>
    {#if readout}
      <div class="tip" style:left="{inside(readout.x, 70)}px">
        <strong>{exactClock(readout.at, end)}</strong>
        {#if readout.point && readout.point.down !== null}
          <span class="key down">{text(speedOf(readout.point.down))}</span>
          <span class="key up">{text(speedOf(readout.point.up ?? 0))}</span>
        {:else}
          <span>Not watching</span>
        {/if}
      </div>
    {/if}
  </div>
  {#if !small}
    <div class="axis" aria-hidden="true">
      <span>{live ? `${span} ago` : exactClock(start, end)}</span>
      <span>{live ? "now" : exactClock(end, end)}</span>
    </div>
  {/if}
</figure>

{#snippet before(to: number)}
  <line
    class="before"
    x1="0"
    x2={Math.max(to - 4, 0)}
    y1={scale.middle}
    y2={scale.middle}
  />
{/snippet}

{#snippet unseen(from: number, to: number, label: string)}
  <rect
    class="unseen"
    x={from + 2}
    y={margin}
    width={Math.max(to - from - 4, 2)}
    height={height - 2 * margin}
    rx={Math.min(6, Math.max(to - from - 4, 2) / 2)}
  />
  {#if to - from > GAP_LABEL_WIDTH}
    <text x={(from + to) / 2} y={height / 2 + 4}>{label}</text>
  {/if}
{/snippet}

<style>
  figure {
    margin: 0;
  }

  figcaption {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }

  .plot {
    position: relative;
  }

  svg {
    display: block;
    overflow: visible;
    pointer-events: none;
  }

  .down {
    --tone: var(--download);
  }

  .up {
    --tone: var(--upload);
  }

  .area {
    stroke: none;
    fill: color-mix(in srgb, var(--tone) 20%, transparent);
  }

  .line {
    fill: none;
    stroke: var(--tone);
    stroke-width: 1.5;
  }

  .dot {
    fill: var(--tone);
    stroke: var(--panel);
    stroke-width: 2;
  }

  .unseen {
    fill: color-mix(in srgb, var(--line) 45%, transparent);
    stroke: none;
  }

  text {
    fill: var(--text-soft);
    stroke: none;
    font-size: 11px;
    font-weight: 500;
    text-anchor: middle;
  }

  line {
    stroke: var(--text-soft);
    stroke-width: 1;
  }

  .before {
    stroke: var(--line);
    stroke-dasharray: 2 5;
  }

  .tip {
    position: absolute;
    top: -6px;
    display: grid;
    gap: 2px;
    min-width: 104px;
    padding: 7px 10px;
    border: 1px solid var(--line);
    border-radius: var(--radius-s);
    background: var(--panel-raised);
    box-shadow: 0 6px 18px rgb(0 0 0 / 0.4);
    font-size: 12px;
    line-height: 1.35;
    pointer-events: none;
    transform: translateX(-50%);
  }

  .key {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .key::before {
    content: "";
    width: 8px;
    height: 8px;
    border-radius: 2px;
    background: var(--tone);
  }

  .axis {
    display: flex;
    justify-content: space-between;
    padding-top: 2px;
    color: var(--text-soft);
    font-size: 11px;
  }
</style>
