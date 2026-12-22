<!-- @component The apps, and at the same time the legend for all colours. -->
<script lang="ts">
  import type { AppRow } from "../contract";
  import { appleLogo, type Picture } from "../logos";
  import Mark from "../logos/Mark.svelte";
  import ConnectionTree from "./ConnectionTree.svelte";
  import Filters from "./Filters.svelte";
  import { NOBODY, type Contacts } from "./filters";
  import { formatBytes, formatCount } from "./format";
  import Glyph from "./Glyph.svelte";
  import Remarks from "./Remarks.svelte";
  import { groupStart } from "./services";
  import type { Session } from "./session.svelte";
  import StateMessage from "./StateMessage.svelte";
  import type { TreeItem } from "./tree";
  import { directionName } from "./wording";

  interface Props {
    session: Session;
    search?: HTMLInputElement | undefined;
  }

  let { session, search = $bindable() }: Props = $props();

  const macOS: Picture = appleLogo
    ? { kind: "logo", logo: appleLogo }
    : { kind: "letter", text: "m", color: null };
  const DIRECTIONS = ["outgoing", "incoming", "unknown"] as const;

  const most = $derived(Math.max(1, ...session.apps.map(session.sizeOf)));

  /** An app, or the heading of the services of macOS. */
  interface Item extends TreeItem {
    title: string;
    /** Bytes, or `null` if they are not counted. */
    data: number | null;
    summary: string;
    /** What the program calls itself, if that is not the title. */
    technical?: string | null;
    row?: AppRow;
  }

  const items = $derived.by(() => {
    const { apps, names, reach, servicesOpen: open } = session;
    const items = apps.map((row): Item => {
      const { id } = row.app;
      const technical = names.technical(id);
      const contacts = reach.apps.get(id) ?? NOBODY;
      const said = describe(names.app(id), dataOf([row]), contacts, technical);
      return { id, row, technical, ...said };
    });
    // A search or filter shows what it found, never the lid over it.
    const start = session.filtering ? null : groupStart(apps);
    if (start === null) return items;
    const title = `${items.length - start} macOS services`;
    const heading: Item = {
      id: "macOS services",
      ...describe(title, dataOf(apps.slice(start)), reach.services),
      group: { open, toggle: () => (session.servicesOpen = !open) },
    };
    const below = open ? items.slice(start) : [];
    return [...items.slice(0, start), heading, ...below];
  });

  function dataOf(rows: readonly AppRow[]): number | null {
    const { data } = session;
    if (data.size === 0) return null;
    return rows.reduce((sum, { app }) => sum + (data.get(app.id) ?? 0), 0);
  }

  function describe(
    title: string,
    data: number | null,
    contacts: Contacts,
    technical: string | null = null,
  ) {
    const summary = whom(contacts);
    const parts = [title, data ? formatBytes(data) : [], summary];
    if (contacts.companies.length > 0) {
      parts.push(formatCount(contacts.endpoints, "address"));
    }
    const description = [...parts, technical ?? []].flat().join(", ");
    // A search may have found it by this name.
    const found = technical !== null && session.query !== "";
    return {
      title,
      data,
      summary: found ? `${technical} · ${summary}` : summary,
      description,
    };
  }

  function whom({ endpoints, companies, countries }: Contacts): string {
    if (endpoints === 0) return "No outside connections at this moment";
    if (companies.length > 0) return session.names.companies(companies);
    const addresses = formatCount(endpoints, "address");
    return countries > 0
      ? `${addresses} in ${formatCount(countries, "country")}`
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
      itemHeight={54}
      label="Apps and the addresses they talk to"
    >
      {#snippet item({ id, title, data, summary, technical, row, group })}
        <span class="app">
          <Mark picture={row ? session.picture(id) : macOS} size={30} />
          <span class="text">
            <span class="name" title={technical}>{title}</span>
            {#if group}
              <span class={["chevron", { open: group.open }]}>
                <Glyph name="more" />
              </span>
            {:else if data !== null}
              <span
                class="data"
                title="Downloaded and uploaded, as far as Radar remembers"
              >
                {data > 0 ? formatBytes(data) : "–"}
              </span>
            {/if}
            <span class="summary">{summary}</span>
            {#if row}
              <span class="track">
                <span
                  class="bar"
                  style:width="{(session.sizeOf(row) / most) * 100}%"
                >
                  {#each parts(row) as { key, size, color } (key)}
                    <i style:flex-grow={size} style:background={color}></i>
                  {/each}
                </span>
              </span>
            {/if}
          </span>
        </span>
      {/snippet}
    </ConnectionTree>
  {/if}
  <Remarks {session} />
  {#if session.colorBy === "direction"}
    <ul>
      {#each DIRECTIONS as direction (direction)}
        <li style:--color="var(--{direction})">{directionName(direction)}</li>
      {/each}
    </ul>
  {/if}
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
    grid-template-columns: minmax(0, 1fr) auto;
    column-gap: 8px;
    align-items: center;
    min-width: 0;
    line-height: 1.3;
  }

  .name,
  .summary {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .name {
    font-weight: 600;
  }

  .data,
  .summary {
    color: var(--text-soft);
    font-size: 12px;
  }

  .data {
    font-variant-numeric: tabular-nums;
  }

  .summary,
  .track {
    grid-column: 1 / -1;
  }

  .chevron {
    display: grid;
    grid-row: span 2;
    color: var(--text-soft);
    transition: transform var(--quick);
  }

  .chevron.open {
    transform: rotate(180deg);
  }

  .chevron + .summary {
    grid-column: 1;
  }

  .track {
    overflow: hidden;
    height: 3px;
    margin-top: 4px;
    border-radius: 2px;
    background: var(--panel-raised);
  }

  .bar {
    display: flex;
    overflow: hidden;
    height: 100%;
    border-radius: 2px;
    transition: width var(--slow);
  }

  .bar i {
    flex: 0 1 0;
  }

  ul {
    padding-top: 10px;
    color: var(--text-soft);
    font-size: 12px;
  }

  li::before {
    content: "";
    display: inline-block;
    width: 16px;
    height: 3px;
    margin-right: 8px;
    border-radius: 2px;
    background: var(--color);
    vertical-align: 3px;
  }
</style>
