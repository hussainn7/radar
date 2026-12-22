<!-- @component The icon of an app, or a tile in its colour. A name is next to it. -->
<script lang="ts">
  import type { Session } from "./session.svelte";

  interface Props {
    session: Session;
    appId: string;
    size?: number;
  }

  let { session, appId, size = 32 }: Props = $props();

  const icon = $derived(session.icon(appId));
</script>

<span class="icon" style:--size="{size}px" aria-hidden="true">
  {#if icon}
    <img src={icon} alt="" draggable="false" />
  {:else}
    <span class="tile" style:background={session.color(appId)}>
      {session.names.mark(appId)}
    </span>
  {/if}
</span>

<style>
  .icon,
  img,
  .tile {
    display: block;
    flex: none;
    width: var(--size);
    height: var(--size);
  }

  .tile {
    display: grid;
    place-items: center;
    border-radius: calc(var(--size) * 0.3);
    color: var(--ink);
    font-size: calc(var(--size) * 0.5);
    font-weight: 650;
    line-height: 1;
  }
</style>
