<!-- @component How long connections were seen: four columns, short to long. -->
<script lang="ts">
  import type { Stay } from "./derive";
  import { count } from "./format";

  interface Props {
    stays: readonly Stay[];
    still: boolean;
    /** Height of the tallest column. */
    height?: number;
  }

  let { stays, still, height = 130 }: Props = $props();

  const LABELS = ["under 10 s", "under 1 min", "under 10 min", "longer"];

  let most = $derived(Math.max(1, ...stays.map((s) => s.open + s.gone)));
</script>

<p class="key">
  <span class="open">still open</span>
  <span class="gone">gone</span>
</p>
<ul class={{ still }} style:--height="{height}px">
  {#each stays as { open, gone }, index (index)}
    <li>
      <span class="stack">
        <b>{count(open + gone)}</b>
        {#if open > 0}
          <span class="open" style:--part={open / most}></span>
        {/if}
        {#if gone > 0}
          <span class="gone" style:--part={gone / most}></span>
        {/if}
      </span>
      <span class="name">{LABELS[index]}</span>
      <span class="visually-hidden">
        {count(open)} still open, {count(gone)} gone
      </span>
    </li>
  {/each}
</ul>

<style>
  .key {
    display: flex;
    gap: 16px;
    color: var(--text-soft);
    font-size: 13px;
    font-weight: 550;
  }

  .key span {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .key span::before {
    content: "";
    width: 14px;
    height: 14px;
    border-radius: 5px;
    background: var(--tone);
  }

  .open {
    --tone: var(--live);
    --shade: color-mix(in srgb, var(--live) 78%, var(--ink));
  }

  .gone {
    --tone: var(--ocean);
    --shade: var(--ocean-shade);
  }

  ul {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 10px;
    list-style: none;
  }

  li {
    text-align: center;
  }

  .stack {
    display: flex;
    flex-direction: column;
    gap: 3px;
    justify-content: flex-end;
    height: calc(var(--height) + 28px);
    border-bottom: 3px solid var(--line);
  }

  .stack span {
    width: min(100%, 72px);
    height: calc(var(--part) * var(--height));
    min-height: 5px;
    margin-inline: auto;
    border-radius: 6px;
    background: linear-gradient(to right, var(--tone) 72%, var(--shade) 72%);
    transition: height 320ms var(--ease);
    animation: rise 420ms var(--ease) backwards;
  }

  .stack b + span {
    border-radius: 12px 12px 6px 6px;
  }

  .stack span:last-child {
    border-end-start-radius: 0;
    border-end-end-radius: 0;
  }

  b {
    font-size: 17px;
    font-weight: 650;
    line-height: 1.3;
  }

  .name {
    display: block;
    padding-top: 6px;
    font-size: 13px;
    font-weight: 550;
    line-height: 1.2;
  }

  .still .stack span {
    transition: none;
    animation: none;
  }

  @keyframes rise {
    from {
      height: 0;
    }
  }
</style>
