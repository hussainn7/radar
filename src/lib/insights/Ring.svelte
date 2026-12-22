<!-- @component A ring of at most four parts. The text next to it says it all. -->
<script lang="ts">
  import Pictogram, { type Drawing } from "./Pictogram.svelte";
  import { ringSegment } from "./shapes";

  interface Props {
    parts: readonly { value: number; tone: string }[];
    size: number;
    thickness: number;
    picture: Drawing;
    /** Short text below the picture. */
    label: string;
  }

  let { parts, size, thickness, picture, label }: Props = $props();

  /** Between neighbours, in pixels. */
  const SPACE = 3;

  let total = $derived(parts.reduce((sum, part) => sum + part.value, 0));
  let radius = $derived((size - thickness) / 2);
  let segments = $derived.by(() => {
    const half = SPACE / 2 / (2 * Math.PI * radius);
    let from = 0;
    return parts.map(({ value, tone }) => {
      const to = from + value / total;
      const space = parts.length > 1 ? Math.min(half, (to - from) / 4) : 0;
      const path = ringSegment(size / 2, radius, from + space, to - space);
      from = to;
      return { path, tone };
    });
  });
</script>

<div class="ring" aria-hidden="true">
  <svg width={size} height={size}>
    {#each segments as { path, tone }, index (index)}
      <path d={path} stroke={tone} stroke-width={thickness} />
    {/each}
  </svg>
  <p style:font-size="{size * 0.15}px">
    <Pictogram name={picture} size={size * 0.2} />
    {label}
  </p>
</div>

<style>
  .ring {
    position: relative;
    flex: none;
  }

  svg {
    display: block;
  }

  path {
    fill: none;
    stroke-linecap: butt;
  }

  p {
    position: absolute;
    inset: 0;
    display: grid;
    align-content: center;
    justify-items: center;
    font-weight: 650;
    line-height: 1.1;
  }
</style>
