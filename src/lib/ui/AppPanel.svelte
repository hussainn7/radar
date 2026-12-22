<!-- @component The apps, and at the same time the legend for all colours. -->
<script lang="ts">
  import type { AppRow } from "../contract";
  import { NEUTRAL_COLOR } from "../palette";
  import Mark from "../logos/Mark.svelte";
  import ConnectionTree from "./ConnectionTree.svelte";
  import Filters from "./Filters.svelte";
  import { formatCount } from "./format";
  import Glyph from "./Glyph.svelte";
  import Remarks from "./Remarks.svelte";
  import Segmented from "./Segmented.svelte";
  import { groupStart } from "./services";
  import type { ColorBy, Session } from "./session.svelte";
  import StateMessage from "./StateMessage.svelte";
  import type { TreeItem } from "./tree";
  import { directionName } from "./wording";

  interface Props {
    session: Session;
    search?: HTMLInputElement | undefined;
  }

  let { session, search = $bindable() }: Props = $props();

  const COLOR_BY: ReadonlyArray<readonly [ColorBy, string]> = [
    ["app", "App"],
    ["direction", "Direction"],
  ];
  const DIRECTIONS = ["outgoing", "incoming", "unknown"] as const;

  const most = $derived(
    Math.max(1, ...session.apps.map(({ endpoints }) => endpoints)),
  );
  /** An app, or the heading of the services of macOS. */
  interface Item extends TreeItem {
    title: string;
    summary: string;
    row?: AppRow;
  }

  const items = $derived.by(() => {
    const { apps, names, reach, services, servicesOpen: open } = session;
    const items = apps.map((row): Item => {
      const { id } = row.app;
      const countries = reach.get(id)?.size ?? 0;
      return {
        row,
        ...describe(
          id,
          names.app(id),
          { ...row, countries },
          names.technical(id),
        ),
      };
    });
    // A search or filter shows what it found, never the lid over it.
    const start = session.filtering ? null : groupStart(apps);
    if (start === null) return items;
    const title = `${items.length - start} macOS services`;
    const heading: Item = {
      ...describe("macOS services", title, services),
      group: { open, toggle: () => (session.servicesOpen = !open) },
    };
    const below = open ? items.slice(start) : [];
    return [...items.slice(0, start), heading, ...below];
  });

  type Count = Record<"endpoints" | "countries", number>;

  function describe(
    id: string,
    title: string,
    count: Count,
    technical: string | null = null,
  ) {
    const summary = [reached(count), technical ?? []].flat().join(" · ");
    return { id, title, summary, description: `${title}, ${summary}` };
  }

  function reached({ endpoints, countries }: Count): string {
    if (endpoints === 0) return "No outside connections seen";
    const addresses = formatCount(endpoints, "address");
    return countries > 0
      ? `${addresses} · ${formatCount(countries, "country")}`
      : addresses;
  }

  /** Parts of the bar and what each is coloured by. */
  function parts({ app, connections, outgoing, incoming }: AppRow) {
    if (session.colorBy === "app") {
      return [{ key: "app", size: 1, color: session.color(app.id) }];
    }
    const sizes = {
      outgoing,
      incoming,
      unknown: connections - outgoing - incoming,
    };
    return DIRECTIONS.map((key) => ({
      key,
      size: sizes[key],
      color: `var(--${key})`,
    })).filter(({ size }) => size > 0);
  }
</script>

<section class="panel" aria-label="Apps">
  <Filters {session} bind:search />
  <StateMessage {session} />
  {#if items.length > 0}
    <ConnectionTree
      {session}
      {items}
      itemHeight={58}
      label="Apps and the addresses they talk to"
    >
      {#snippet item({ id, title, summary, row, group })}
        <span class="app">
          {#if row}
            <Mark picture={session.picture(id)} size={30} />
          {:else}
            <span class="services" style:background={NEUTRAL_COLOR}>
              <Glyph name="gear" />
            </span>
          {/if}
          <span class="text">
            <span class="name">{title}</span>
            <span class="summary">{summary}</span>
            {#if row}
              <span class="track">
                <span class="bar" style:width="{(row.endpoints / most) * 100}%">
                  {#each parts(row) as { key, size, color } (key)}
                    <i style:flex-grow={size} style:background={color}></i>
                  {/each}
                </span>
              </span>
            {/if}
          </span>
          {#if group}
            <span class={["chevron", { open: group.open }]}>
              <Glyph name="more" />
            </span>
          {/if}
        </span>
      {/snippet}
    </ConnectionTree>
  {/if}
  <Remarks {session} />
  <div class="colors">
    <span class="soft">Colour by</span>
    <Segmented
      label="Colour by"
      options={COLOR_BY}
      value={session.colorBy}
      onchange={(value) => (session.colorBy = value)}
    />
    {#if session.colorBy === "direction"}
      <ul>
        {#each DIRECTIONS as direction (direction)}
          <li style:--color="var(--{direction})">{directionName(direction)}</li>
        {/each}
      </ul>
    {/if}
  </div>
</section>

<style>
  section {
    display: flex;
    flex-direction: column;
    max-height: 100%;
    padding: 12px 6px 10px;
  }

  section > :global(:not([role="tree"])) {
    margin-inline: 8px;
  }

  .app {
    display: flex;
    align-items: center;
    gap: 10px;
    height: 100%;
  }

  .text {
    display: grid;
    flex: 1;
    min-width: 0;
    line-height: 1.25;
  }

  .name {
    overflow: hidden;
    font-size: 15px;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .services {
    display: grid;
    flex: none;
    place-items: center;
    width: 34px;
    height: 34px;
    border-radius: var(--radius-s);
    color: var(--ink);
  }

  .chevron {
    color: var(--text-soft);
    transition: transform var(--quick);
  }

  .chevron.open {
    transform: rotate(180deg);
  }

  .summary {
    overflow: hidden;
    color: var(--text-soft);
    font-size: 12.5px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .track {
    overflow: hidden;
    height: 6px;
    margin-top: 4px;
    border-radius: 3px;
    background: var(--panel-sunken);
  }

  .bar {
    display: flex;
    overflow: hidden;
    height: 100%;
    border-radius: 3px;
    transition: width var(--slow);
  }

  .bar i {
    flex: 0 1 0;
  }

  .colors {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 10px;
    padding-top: 10px;
    font-size: 12.5px;
  }

  ul {
    width: 100%;
    color: var(--text-soft);
  }

  li::before {
    content: "";
    display: inline-block;
    width: 18px;
    height: 6px;
    margin-right: 8px;
    border-radius: 3px;
    background: var(--color);
    vertical-align: 2px;
  }
</style>
