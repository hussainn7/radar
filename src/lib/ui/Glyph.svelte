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
    gear: "M12 8.6a3.4 3.4 0 1 0 0 6.8 3.4 3.4 0 0 0 0-6.8M12 3v2.6M12 18.4V21M3 12h2.6M18.4 12H21M5.6 5.6l1.9 1.9M16.5 16.5l1.9 1.9M18.4 5.6l-1.9 1.9M7.5 16.5l-1.9 1.9",
    glasses:
      "M2.5 10h19M4 10.5c0 4 1.5 5.5 3.5 5.5s3.5-1.5 3.5-5.500M13 10.500c0 4 1.5 5.5 3.5 5.500s3.5-1.5 3.5-5.5",
    chart: "M5.5 19v-6M12 19V5M18.5 19v-9",
    unknown: "M8.5 9a3.5 3.5 0 1 1 5 3.200c-1 .5-1.5 1-1.5 2.300M12 18.500v.01",
    home: "M4 11.5 12 5l8 6.500M6.5 10v8.500h11V10",
    mac: "M5 6h14v9H5zM2.5 18.500h19",
    moon: "M19 14.500A7.5 7.5 0 0 1 9.5 5a7.5 7.5 0 1 0 9.5 9.500z",
    more: "M6.5 9.5 12 15l5.5-5.5",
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
    stroke-width: 2.6;
  }

  .solid {
    fill: currentColor;
  }
</style>
