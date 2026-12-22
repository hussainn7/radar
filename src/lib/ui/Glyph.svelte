<!-- @component Simple pictograms. Always next to text or a label. -->
<script lang="ts" module>
  /** Drawn as strokes in a square of 24. */
  const PATHS = {
    play: "M8 5.5v13l10.5-6.5z",
    pause: "M8 5.5v13M16 5.5v13",
    reverse: "M16 5.5v13L5.5 12z",
    close: "M6.5 6.5l11 11M17.5 6.5l-11 11",
    search: "M10.5 4.5a6 6 0 1 0 0 12 6 6 0 0 0 0-12M15 15l4.5 4.5",
    filter: "M4 7h16M7.5 12h9M10.5 17h3",
    gear: "M10.1 5.3L10.4 2.7L13.6 2.7L13.9 5.3L15.4 5.9L17.5 4.3L19.7 6.5L18.1 8.6L18.7 10.1L21.3 10.4L21.3 13.6L18.7 13.9L18.1 15.4L19.7 17.5L17.5 19.7L15.4 18.1L13.9 18.7L13.6 21.3L10.4 21.3L10.1 18.7L8.6 18.1L6.5 19.7L4.3 17.5L5.9 15.4L5.3 13.9L2.7 13.6L2.7 10.4L5.3 10.1L5.9 8.6L4.3 6.5L6.5 4.3L8.6 5.9zM14.8 12a2.8 2.8 0 1 1-5.6 0 2.8 2.8 0 0 1 5.6 0z",
    glasses:
      "M2.5 10h19M4 10.5c0 4 1.5 5.5 3.5 5.5s3.5-1.5 3.5-5.500M13 10.500c0 4 1.5 5.5 3.5 5.500s3.5-1.5 3.5-5.5",
    chart: "M5.5 19v-6M12 19V5M18.5 19v-9",
    unknown: "M8.5 9a3.5 3.5 0 1 1 5 3.200c-1 .5-1.5 1-1.5 2.300M12 18.500v.01",
    home: "M4 11.5 12 5l8 6.500M6.5 10v8.500h11V10",
    mac: "M5 6h14v9H5zM2.5 18.500h19",
    moon: "M19 14.500A7.5 7.5 0 0 1 9.5 5a7.5 7.5 0 1 0 9.5 9.500z",
    more: "M6.5 9.5 12 15l5.5-5.5",
    back: "M19 12H5.500M11 6.500 5.500 12l5.500 5.500",
    down: "M12 5v13M6.5 12.5 12 18l5.5-5.5",
    up: "M12 19V6M6.5 11.5 12 6l5.5 5.5",
  } as const;
  const SOLID: ReadonlySet<string> = new Set(["play", "reverse", "moon"]);

  export type GlyphName = keyof typeof PATHS;
</script>

<script lang="ts">
  let { name }: { name: GlyphName } = $props();
</script>

<svg viewBox="0 0 24 24" aria-hidden="true" class={{ solid: SOLID.has(name) }}>
  <path d={PATHS[name]} />
</svg>

<style>
  svg {
    width: 20px;
    height: 20px;
    stroke-width: 2;
  }

  .solid {
    fill: currentColor;
  }
</style>
