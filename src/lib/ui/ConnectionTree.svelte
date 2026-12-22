<!--
  @component
  Apps with their endpoints below: the keyboard equivalent of the globe.
  Choosing an app isolates it and unfolds its endpoints; choosing an endpoint
  opens the inspector with its connections.
-->
<script lang="ts" generics="Item extends TreeItem">
  import type { Snippet } from "svelte";
  import type { EndpointRow } from "../contract";
  import EndpointLine from "./EndpointLine.svelte";
  import { formatCount } from "./format";
  import type { Session } from "./session.svelte";
  import type { TreeItem } from "./tree";
  import Windowed from "./Windowed.svelte";
  import { directionName, unmappedReason } from "./wording";

  interface Props {
    session: Session;
    items: readonly Item[];
    itemHeight: number;
    label: string;
    item: Snippet<[Item]>;
  }

  let { session, items, itemHeight, label, item: itemRow }: Props = $props();

  const ENDPOINT_HEIGHT = 46;
  const SPACE_BELOW = 6;
  let list: ReturnType<typeof Windowed> | undefined = $state();
  let activeKey = $state<string | null>(null);

  const open = $derived(items.findIndex(({ id }) => id === session.isolated));
  /** Items below the heading of a group belong to it. */
  const heading = $derived(items.findIndex(({ group }) => group));
  const endpointLevel = $derived(heading >= 0 && open > heading ? 3 : 2);
  const endpoints = $derived(
    open < 0
      ? []
      : session.view.endpoints.filter((row) => row.appId === items[open]?.id),
  );
  /** An open app without endpoints gets one line that says so. */
  const below = $derived(open < 0 ? 0 : Math.max(1, endpoints.length));
  const count = $derived(items.length + below);
  const active = $derived.by(() => {
    const app = items.findIndex(({ id }) => id === activeKey);
    if (app >= 0) return positionOf(app);
    const endpoint = endpoints.findIndex(({ id }) => id === activeKey);
    return endpoint >= 0 ? open + 1 + endpoint : Math.max(0, open);
  });

  /** Where an item is among the rows, with the open endpoints between them. */
  function positionOf(item: number): number {
    return open >= 0 && item > open ? item + below : item;
  }

  function rowAt(index: number) {
    if (open < 0 || index <= open) return { item: items[index] };
    if (index <= open + below) return { endpoint: endpoints[index - open - 1] };
    return { item: items[index - below] };
  }

  function topOf(index: number): number {
    const above = open < 0 ? 0 : Math.min(below, Math.max(0, index - open - 1));
    const space = above > 0 && above === below ? SPACE_BELOW : 0;
    return (index - above) * itemHeight + above * ENDPOINT_HEIGHT + space;
  }

  function keyOf(index: number): string {
    const { item, endpoint } = rowAt(index);
    return item?.id ?? endpoint?.id ?? "none";
  }

  function choose(index: number, byKeyboard: boolean) {
    const { item, endpoint } = rowAt(index);
    activeKey = keyOf(index);
    if (item?.group) item.group.toggle();
    else if (item) session.toggleIsolated(item.id);
    else if (endpoint) session.selectEndpoint(endpoint, byKeyboard);
  }

  function describeEndpoint(endpoint: EndpointRow): string {
    const { names, status } = session;
    const { place, scope, connections } = endpoint;
    const company = connections[0]?.company;
    return [
      names.endpoint(endpoint.endpointId),
      company ? names.company(company) : [],
      place
        ? names.place(place)
        : `${unmappedReason(scope, status?.geo)}, not on the globe`,
      formatCount(connections.length, "connection"),
      directionName(connections[0]?.direction ?? "unknown"),
    ]
      .flat()
      .join(", ");
  }

  function handleKey(event: KeyboardEvent, index: number) {
    const { item } = rowAt(index);
    if (event.key === "Enter") {
      choose(index, true);
    } else if (event.key === "ArrowRight" && item) {
      if (!isOpen(index)) choose(index, true);
      else move(index + 1);
    } else if (event.key === "ArrowLeft") {
      if (!item) move(open);
      else if (isOpen(index)) choose(index, true);
      else if (levelOf(item) > 1) move(positionOf(heading));
    } else {
      return;
    }
    event.preventDefault();
  }

  function isOpen(index: number): boolean {
    return index === open || rowAt(index).item?.group?.open === true;
  }

  function levelOf(item: Item): 1 | 2 {
    return heading >= 0 && items.indexOf(item) > heading ? 2 : 1;
  }

  /** How many items of its level there are, and which of them it is. */
  function siblings(item: Item) {
    const at = items.indexOf(item);
    if (levelOf(item) === 1) {
      const count = heading < 0 ? items.length : heading + 1;
      return { "aria-setsize": count, "aria-posinset": at + 1 };
    }
    const count = items.length - heading - 1;
    return { "aria-setsize": count, "aria-posinset": at - heading };
  }

  function move(index: number) {
    activeKey = keyOf(index);
    void list?.reveal(index, true);
  }
</script>

<Windowed
  bind:this={list}
  {count}
  {topOf}
  {keyOf}
  {active}
  {label}
  role="tree"
  onmove={(index) => (activeKey = keyOf(index))}
  onkey={handleKey}
  onhold={() => session.holdList()}
  onrelease={() => session.releaseList()}
>
  {#snippet row(index, top, isActive)}
    {const { item, endpoint } = $derived(rowAt(index))}
    <!-- svelte-ignore a11y_click_events_have_key_events (the tree handles keys) -->
    {#if item}
      <div
        class={[
          "row",
          { dimmed: open >= 0 && index !== open, inner: levelOf(item) > 1 },
        ]}
        role="treeitem"
        aria-level={levelOf(item)}
        {...siblings(item)}
        aria-expanded={isOpen(index)}
        aria-selected={index === open}
        aria-label={item.description}
        tabindex={isActive ? 0 : -1}
        style:height="{itemHeight}px"
        style:transform="translateY({top}px)"
        onclick={() => choose(index, false)}
      >
        {@render itemRow(item)}
      </div>
    {:else if endpoint}
      {const { selection } = $derived(session)}
      <div
        class={["row endpoint", { deep: endpointLevel > 2 }]}
        role="treeitem"
        aria-level={endpointLevel}
        aria-setsize={endpoints.length}
        aria-posinset={index - open}
        aria-selected={selection?.kind === "endpoint" &&
          selection.endpointId === endpoint.endpointId}
        aria-label={describeEndpoint(endpoint)}
        tabindex={isActive ? 0 : -1}
        style:height="{ENDPOINT_HEIGHT}px"
        style:transform="translateY({top}px)"
        onclick={() => choose(index, false)}
      >
        <EndpointLine {session} {endpoint} />
      </div>
    {:else}
      <div
        class={["row note", { deep: endpointLevel > 2 }]}
        role="treeitem"
        aria-level={endpointLevel}
        aria-selected="false"
        tabindex={isActive ? 0 : -1}
        style:height="{ENDPOINT_HEIGHT}px"
        style:transform="translateY({top}px)"
      >
        No connections seen at this moment
      </div>
    {/if}
  {/snippet}
</Windowed>

<style>
  .row {
    position: absolute;
    inset: 0 2px auto;
    padding: 0 8px;
    border-radius: var(--radius-m);
    /* Solid, so that rows changing places cover each other. */
    background: var(--panel);
    transition:
      transform var(--slow),
      background-color var(--quick);
  }

  .row:focus-visible {
    outline-offset: -3px;
    border-radius: var(--radius-m);
  }

  .dimmed :global(:is(.mark, .bar)) {
    opacity: 0.4;
  }

  .row:hover {
    background: var(--panel-raised);
  }

  .row[aria-selected="true"] {
    --text-soft: var(--text);
    background: var(--line);
  }

  .inner {
    inset: 0 2px auto 12px;
  }

  .endpoint {
    inset: 0 2px auto 10px;
  }

  .deep {
    left: 22px;
  }

  .note {
    padding: 13px 0 0 16px;
    color: var(--text-soft);
  }

  .note:hover {
    background: var(--panel);
  }
</style>
