<!-- @component A logo, icon or initial. Always next to the name it stands for. -->
<script lang="ts">
  import type { Picture } from "./index";

  interface Props {
    picture: Picture;
    size?: number;
  }

  let { picture, size = 28 }: Props = $props();
</script>

<span class="mark" style:--size="{size}px" aria-hidden="true">
  {#if picture.kind === "image"}
    <img src={picture.url} alt="" draggable="false" />
  {:else if picture.kind === "logo"}
    {const { tile, box, layers } = $derived(picture.logo)}
    <svg viewBox="0 0 32 32">
      <rect width="32" height="32" rx="7.5" fill={tile} />
      <svg x="6" y="6" width="20" height="20" viewBox="0 0 {box} {box}">
        {#each layers as [fill, path] (path)}
          <path {fill} d={path} />
        {/each}
      </svg>
    </svg>
  {:else}
    <span
      class={["letter", { plain: !picture.color }]}
      style:background={picture.color}
    >
      {picture.text}
    </span>
  {/if}
</span>

<style>
  .mark {
    display: block;
    flex: none;
    width: var(--size);
    height: var(--size);
  }

  img,
  svg,
  .letter {
    display: block;
    width: 100%;
    height: 100%;
  }

  /* An icon of macOS has a margin of its own. */
  img {
    transform: scale(1.12);
  }

  svg {
    stroke: none;
  }

  .letter {
    display: grid;
    place-items: center;
    border-radius: 23.5%;
    color: var(--ink);
    font-size: calc(var(--size) * 0.46);
    font-weight: 600;
    line-height: 1;
  }

  .plain {
    background: var(--panel-raised);
    box-shadow: inset 0 0 0 1px var(--line);
    color: var(--text-soft);
  }
</style>
