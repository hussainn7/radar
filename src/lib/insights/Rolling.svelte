<!-- @component A number whose digits roll to their new value. -->
<script lang="ts">
  interface Props {
    value: string;
    still: boolean;
  }

  let { value, still }: Props = $props();

  // Counted from the right, so that a digit keeps its place as a number grows.
  let signs = $derived(
    [...value].map((sign, index) => ({ sign, place: value.length - index })),
  );
</script>

{#if still}
  <span>{value}</span>
{:else}
  <span class="visually-hidden">{value}</span>
  <span class="number" aria-hidden="true">
    {#each signs as { sign, place } (place)}
      {#if sign >= "0" && sign <= "9"}
        <span class="digit">
          <span class="strip" style:--digit={sign}></span>
        </span>
      {:else}
        <span class="sign" data-sign={sign}></span>
      {/if}
    {/each}
  </span>
{/if}

<style>
  .number {
    display: inline-flex;
    font-variant-numeric: tabular-nums;
  }

  .digit {
    display: inline-block;
    height: 1em;
    overflow: hidden;
    line-height: 1;
  }

  /* The digits are drawn by the style sheet, so nothing reads them out. */
  .strip {
    display: block;
    transform: translateY(calc(var(--digit) * -1em));
    transition: transform 320ms cubic-bezier(0.3, 1.2, 0.5, 1);
  }

  .strip::before {
    content: "0\a 1\a 2\a 3\a 4\a 5\a 6\a 7\a 8\a 9";
    white-space: pre;
  }

  .sign::before {
    content: attr(data-sign);
  }

  .sign {
    line-height: 1;
  }
</style>
