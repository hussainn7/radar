<!-- @component Fun facts as stickers, in the colour of the app they name. -->
<script lang="ts">
  import type { Millis, NameBook } from "../contract";
  import type { Fact } from "./facts";
  import Info from "./Info.svelte";
  import Pictogram from "./Pictogram.svelte";
  import { FACT_ABOUT, FACT_TITLE, factText } from "./words";

  interface Props {
    facts: readonly Fact[];
    names: NameBook;
    color: (appId: string) => string;
    /** The playhead, so that older days are named. */
    at: Millis;
    wide: boolean;
    still: boolean;
  }

  let { facts, names, color, at, wide, still }: Props = $props();

  function tone(fact: Fact): string {
    if (fact.kind === "newestCountry") return "var(--land)";
    if (fact.kind === "busiest") return "var(--download)";
    return color(fact.appIds[0]!);
  }

  function flag(fact: Fact): string | null {
    if (fact.kind !== "newestCountry") return null;
    return names.flag(fact.countries[0]!);
  }
</script>

<ul class={{ wide, still }}>
  {#each facts as fact (fact.kind)}
    {const emoji = $derived(flag(fact))}
    <li style:background={tone(fact)}>
      <span class="picture" aria-hidden="true">
        {#if emoji}{emoji}{:else}<Pictogram name={fact.kind} size={26} />{/if}
      </span>
      <h4>{FACT_TITLE[fact.kind]}</h4>
      <p>{factText(fact, names, at)}</p>
      <Info
        plain
        subject={FACT_TITLE[fact.kind]}
        text={FACT_ABOUT[fact.kind]}
      />
    </li>
  {/each}
</ul>

<style>
  ul {
    display: grid;
    gap: 10px;
    list-style: none;
  }

  li {
    position: relative;
    display: grid;
    grid-template: "picture title info" auto "picture text text" auto / auto 1fr auto;
    column-gap: 12px;
    align-content: start;
    align-items: center;
    padding: 12px;
    border-radius: var(--radius-m);
    color: var(--ink);
    animation: stick 320ms var(--ease) backwards;
  }

  .picture {
    display: grid;
    grid-area: picture;
    align-self: start;
    place-items: center;
    width: 40px;
    height: 40px;
    border-radius: 50%;
    background: rgb(255 255 255 / 0.5);
    font-size: 26px;
    line-height: 1;
  }

  h4 {
    grid-area: title;
    margin: 0;
    font-size: 15px;
    font-weight: 650;
    line-height: 1.2;
  }

  p {
    grid-area: text;
    font-size: 14px;
    font-weight: 550;
    line-height: 1.3;
    overflow-wrap: anywhere;
    text-wrap: pretty;
  }

  .wide {
    grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
    gap: 12px;
  }

  .wide li {
    grid-template:
      "picture info" auto
      "title title" auto
      "text text" auto / 1fr auto;
    gap: 2px 10px;
    padding: 14px;
  }

  @container insights (min-width: 860px) {
    .wide {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }

    /* No hole at the end. */
    .wide li:last-child:nth-child(odd) {
      grid-column: span 2;
      grid-template: "picture title info" auto "picture text text" auto / auto 1fr auto;
    }
  }

  .wide h4 {
    padding-top: 8px;
    font-size: 16px;
  }

  .still li {
    animation: none;
  }

  @keyframes stick {
    from {
      opacity: 0;
      transform: scale(0.85);
    }
  }
</style>
