<!-- @component A small drawing in the colour of the text around it. -->
<script lang="ts" module>
  /** Strokes, then filled parts. On a grid of 24 by 24. */
  const DRAWINGS = {
    down: ["M12 4v15M5.5 12.5 12 19l6.5-6.5", ""],
    up: ["M12 20V5M5.5 11.5 12 5l6.5 6.5", ""],
    back: ["M20 12H5M11 5.5 4.5 12l6.5 6.5", ""],
    more: ["M5.5 9 12 15.5 18.5 9", ""],
    web: [
      "M3.5 7a2.5 2.5 0 0 1 2.5-2.5h12A2.5 2.5 0 0 1 20.5 7v10a2.5 2.5 0 0 1-2.5 2.5H6A2.5 2.5 0 0 1 3.5 17ZM3.5 10h17",
      "",
    ],
    mail: ["M3.5 6h17v12h-17ZM4 6.5l8 6.5 8-6.5", ""],
    time: [
      "M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 1 0 0-17ZM12 7.5V12l3.2 2",
      "",
    ],
    push: [
      "M12 3.5a5.5 5.5 0 0 1 5.5 5.5c0 5 2 6.5 2 7.5h-15c0-1 2-2.5 2-7.5A5.5 5.5 0 0 1 12 3.5Z",
      "M9.5 19h5a2.5 2.5 0 0 1-5 0Z",
    ],
    names: [
      "M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 1 0 0-13ZM15.5 15.5 20.5 20.5",
      "",
    ],
    files: ["M3.5 6h6l2 2.5h9V18.5h-17Z", ""],
    remote: ["M3.5 5h17v14h-17ZM7 9.5l3 2.5-3 2.5M12.5 15H16", ""],
    calls: ["M3.5 7h11v10h-11ZM14.5 11l6-3.5v9l-6-3.5", ""],
    nearby: ["M7.5 9V4h9v5M7.5 15H4V9h16v6h-3.5M7.5 13h9v7h-9Z", ""],
    other: [
      "",
      "M3.5 12a2.3 2.3 0 1 0 4.6 0 2.3 2.3 0 1 0-4.6 0ZM9.7 12a2.3 2.3 0 1 0 4.6 0 2.3 2.3 0 1 0-4.6 0ZM15.9 12a2.3 2.3 0 1 0 4.6 0 2.3 2.3 0 1 0-4.6 0Z",
    ],
    internet: [
      "M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 1 0 0-17ZM3.5 12h17M12 3.5c-5 5-5 12 0 17M12 3.5c5 5 5 12 0 17",
      "",
    ],
    home: ["M3.5 11.5 12 4l8.5 7.5M6 10v9.5h12V10M10.5 19.5v-5h3v5", ""],
    mac: ["M5 5h14v10H5ZM2.5 19h19", ""],
    pin: [
      "M12 21c-4-4.5-6.5-7.5-6.5-11a6.5 6.5 0 0 1 13 0c0 3.5-2.5 6.5-6.5 11Z",
      "M9.7 10a2.3 2.3 0 1 0 4.6 0 2.3 2.3 0 1 0-4.6 0Z",
    ],
    globetrotter: ["M4 8.5h16V19H4ZM9 8.5V5h6v3.5M8 8.5V19M16 8.5V19", ""],
    heavyLifter: ["M8 12h8M6.5 6.5v11M17.5 6.5v11M3.3 9.5v5M20.7 9.5v5", ""],
    chatterbox: [
      "M4 5h16v11h-8l-4.5 4V16H4Z",
      "M7.2 10.5a1.3 1.3 0 1 0 2.6 0 1.3 1.3 0 1 0-2.6 0ZM10.7 10.5a1.3 1.3 0 1 0 2.6 0 1.3 1.3 0 1 0-2.6 0ZM14.2 10.5a1.3 1.3 0 1 0 2.6 0 1.3 1.3 0 1 0-2.6 0Z",
    ],
    marathon: [
      "M12 6.5a7 7 0 1 0 0 14 7 7 0 1 0 0-14ZM12 10v3.5M9.5 3h5M18 6l1.5 1.5",
      "",
    ],
    newestCountry: [
      "M12 3.5 14.3 9.7 20.5 12l-6.2 2.3L12 20.5l-2.3-6.2L3.5 12l6.2-2.3Z",
      "",
    ],
    busiest: ["M13.5 3 5.5 13.5h5.5L10 21l8.5-11h-5.7Z", ""],
    quiet: ["M19.5 14.5A8 8 0 1 1 9.5 4.5a6.5 6.5 0 0 0 10 10Z", ""],
    sleep: ["M4 6h6l-6 7h6M14 11h6l-6 7h6", ""],
    radar: [
      "M12 20.5v-7M8.5 20.5h7M7.5 14a6 6 0 0 1 0-8M16.5 14a6 6 0 0 0 0-8M4.3 17a10.2 10.2 0 0 1 0-14M19.7 17a10.2 10.2 0 0 0 0-14",
      "M9.8 10a2.2 2.2 0 1 0 4.4 0 2.2 2.2 0 1 0-4.4 0Z",
    ],
  } as const;

  export type Drawing = keyof typeof DRAWINGS;
</script>

<script lang="ts">
  interface Props {
    name: Drawing;
    size?: number;
  }

  let { name, size = 20 }: Props = $props();

  let [lines, solid] = $derived(DRAWINGS[name]);
</script>

<svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
  <path
    d={lines}
    fill="none"
    stroke="currentColor"
    stroke-width="2.6"
    stroke-linecap="round"
    stroke-linejoin="round"
  />
  <path d={solid} fill="currentColor" stroke="none" />
</svg>

<style>
  svg {
    display: block;
    flex: none;
  }
</style>
