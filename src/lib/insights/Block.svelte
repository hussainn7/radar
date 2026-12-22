<!-- @component One question and the chart that answers it. -->
<script lang="ts">
  import type { Snippet } from "svelte";
  import Info from "./Info.svelte";

  interface Props {
    title: string;
    about?: string;
    /** Controls next to the title. */
    tools?: Snippet;
    /** Sets it apart from its neighbours in the wide view. */
    look?: "plain" | "sunken";
    children: Snippet;
  }

  let { title, about, tools, look = "plain", children }: Props = $props();

  const id = $props.id();
</script>

<section class={look} aria-labelledby={id}>
  <header>
    <h3 {id}>{title}</h3>
    {#if about}<Info subject={title} text={about} />{/if}
    {#if tools}<div class="tools">{@render tools()}</div>{/if}
  </header>
  {@render children()}
</section>

<style>
  section {
    display: flex;
    flex-direction: column;
    gap: 12px;
    min-width: 0;
    flex: 1;
    height: 100%;
  }

  header {
    position: relative;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }

  h3 {
    font-size: 17px;
    font-weight: 900;
    line-height: 1.2;
  }

  @container insights (min-width: 700px) {
    section {
      gap: 18px;
      padding: 20px 24px;
    }

    .sunken {
      border-radius: var(--radius-l);
      background: var(--panel-sunken);
    }

    h3 {
      font-size: 21px;
    }

    .tools {
      margin-left: auto;
    }
  }
</style>
