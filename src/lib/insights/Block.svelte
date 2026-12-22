<!-- @component A heading, what it means, and what belongs to it. -->
<script lang="ts">
  import type { Snippet } from "svelte";
  import Info from "./Info.svelte";

  interface Props {
    title: string;
    about: string;
    /** How many there are, next to the title. */
    count?: number;
    children: Snippet;
  }

  let { title, about, count = 0, children }: Props = $props();

  const id = $props.id();
</script>

<section aria-labelledby={id}>
  <header>
    <h3 {id}>
      {title}
      {#if count > 0}<span>{count}</span>{/if}
    </h3>
    <Info subject={title} text={about} />
  </header>
  {@render children()}
</section>

<style>
  section {
    min-width: 0;
  }

  header {
    position: relative;
    display: flex;
    align-items: center;
    gap: 7px;
    padding-bottom: 6px;
  }

  h3 {
    font-size: 13px;
    font-weight: 600;
    line-height: 1.3;
  }

  span {
    padding-left: 3px;
    color: var(--text-soft);
    font-weight: 400;
  }

  @container insights (min-width: 700px) {
    section {
      height: 100%;
      padding: 16px 18px 12px;
      border-radius: var(--radius-l);
      background: var(--panel-sunken);
    }

    h3 {
      font-size: 15px;
    }
  }
</style>
