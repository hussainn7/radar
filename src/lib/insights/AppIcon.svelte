<!-- @component The icon of an app, or its colour with an initial. -->
<script lang="ts">
  import type { NameBook } from "../contract";

  interface Props {
    appId: string;
    names: NameBook;
    color: (appId: string) => string;
    icon: (appId: string) => string | null;
    size?: number;
  }

  let { appId, names, color, icon, size = 32 }: Props = $props();

  let source = $derived(names.concealed ? null : icon(appId));
  /** An alias differs in its number, not in its first letter. */
  let initial = $derived.by(() => {
    const name = names.app(appId);
    const number = names.concealed ? name.match(/\d+$/)?.[0] : undefined;
    return number ?? [...name][0]?.toUpperCase() ?? "?";
  });
</script>

{#if source}
  <img src={source} alt="" width={size} height={size} />
{:else}
  <span
    aria-hidden="true"
    style:background={color(appId)}
    style:width="{size}px"
    style:height="{size}px"
    style:font-size="{size * 0.5}px"
  >
    {initial}
  </span>
{/if}

<style>
  img,
  span {
    display: grid;
    flex: none;
    place-items: center;
    border-radius: 30%;
  }

  span {
    color: var(--ink);
    font-weight: 900;
    line-height: 1;
  }
</style>
