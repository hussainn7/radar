<!-- @component For the curious: how data is delivered. Wide view only. -->
<script lang="ts">
  import type { Transport } from "../ipc/generated/Transport";
  import type { Slice } from "./derive";
  import { plural, share } from "./format";
  import { TRANSPORT_LABEL, TRANSPORT_NOTE } from "./words";

  interface Props {
    transports: readonly Slice<Transport>[];
  }

  let { transports }: Props = $props();

  const TONE: Record<Transport, string> = {
    tcp: "var(--ocean-light)",
    udp: "var(--land)",
    quic: "var(--notice)",
    other: "var(--unknown)",
  };

  let total = $derived(
    transports.reduce((sum, slice) => sum + slice.connections, 0),
  );
</script>

<div class="bar" aria-hidden="true">
  {#each transports as { key, connections } (key)}
    <span style:flex-grow={connections} style:background={TONE[key]}></span>
  {/each}
</div>
<ul>
  {#each transports as { key, connections } (key)}
    <li>
      <span class="swatch" style:background={TONE[key]}></span>
      <span>
        <strong>{TRANSPORT_LABEL[key]} {share(connections, total)}</strong>
        <small>{TRANSPORT_NOTE[key]}</small>
        <span class="visually-hidden">
          ({plural(connections, "connection")})
        </span>
      </span>
    </li>
  {/each}
</ul>

<style>
  .bar {
    display: flex;
    gap: 3px;
    height: 28px;
  }

  .bar span {
    flex-basis: 0;
    min-width: 6px;
    border-radius: 8px;
  }

  .bar span:first-child {
    border-start-start-radius: 14px;
    border-end-start-radius: 14px;
  }

  .bar span:last-child {
    border-start-end-radius: 14px;
    border-end-end-radius: 14px;
  }

  ul {
    display: flex;
    flex-wrap: wrap;
    gap: 10px 36px;
    list-style: none;
  }

  li {
    display: flex;
    gap: 10px;
    font-size: 15px;
    line-height: 1.25;
  }

  .swatch {
    flex: none;
    width: 16px;
    height: 16px;
    margin-top: 2px;
    border-radius: 5px;
  }

  strong {
    font-weight: 800;
  }

  small {
    display: block;
    color: var(--text-soft);
    font-size: 13px;
    font-weight: 600;
  }
</style>
