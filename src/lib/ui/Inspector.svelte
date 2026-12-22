<script lang="ts">
  import type { Millis } from "../contract";
  import type { ConnectionRecord } from "../ipc/generated/ConnectionRecord";
  import Mark from "../logos/Mark.svelte";
  import ConnectionFacts from "./ConnectionFacts.svelte";
  import { formatCount, formatTime } from "./format";
  import Glyph from "./Glyph.svelte";
  import type { Inspection, Selection } from "./inspect";
  import { scrollHint } from "./scroll";
  import type { Session } from "./session.svelte";
  import SidePanel from "./SidePanel.svelte";
  import Windowed from "./Windowed.svelte";
  import { gapSentence, lastObserved, trafficKind } from "./wording";

  interface Props {
    session: Session;
    selection: Selection;
    inspection: Inspection;
  }

  let { session, selection, inspection }: Props = $props();

  const ROW = 44;
  let chosenId = $state<number | null>(null);

  const names = $derived(session.names);
  const open = $derived(inspection.open);
  const records = $derived([...open, ...inspection.earlier]);
  const chosen = $derived(
    Math.max(
      0,
      records.findIndex(({ id }) => id === chosenId),
    ),
  );
  const record = $derived(records[chosen]);
  const place = $derived.by(() => {
    if (selection.kind !== "endpoint") return session.place(selection.placeId);
    return record?.placeId == null ? undefined : session.place(record.placeId);
  });
  const flag = $derived(
    place?.countryCode ? names.flag(place.countryCode) : null,
  );
  const title = $derived.by(() => {
    if (place) return names.place(place);
    return selection.kind === "endpoint"
      ? names.endpoint(selection.endpointId)
      : "Location unknown";
  });
  const summary = $derived.by(() => {
    if (session.view.gap) return gapSentence(session.view.gap, session.now);
    const parts = [`${open.length} open`];
    const earlier = inspection.earlier.length;
    if (earlier > 0) parts.push(`${earlier} earlier`);
    return `${formatCount(records.length, "connection")}: ${parts.join(", ")}`;
  });

  function choose(index: number) {
    chosenId = records[index]?.id ?? null;
  }

  function line(entry: ConnectionRecord, now: Millis): string {
    return entry.ended
      ? lastObserved(entry, now)
      : `Open since ${entry.preexisting ? "before " : ""}${formatTime(entry.firstSeen, now)}`;
  }
</script>

{#snippet picture()}
  <span class="picture">
    {#if flag}{flag}{:else}<Glyph name="unknown" />{/if}
  </span>
{/snippet}

<SidePanel
  {title}
  {picture}
  focusKey={session.inspectorFocus}
  onclose={() => session.closePanel()}
>
  {#if record}
    <div class="who">
      <Mark picture={session.picture(record.appId)} size={36} />
      <p>
        <strong>{names.app(record.appId)}</strong>
        {trafficKind(record)}, {record.ended ? "closed" : "open"}
      </p>
    </div>
    {#if records.length > 1 || session.view.gap}
      <p class="summary">{summary}</p>
    {/if}
    {#if records.length > 1}
      <div
        class="list"
        style:height="min({Math.min(records.length, 4) * ROW + 3}px, 24vh)"
      >
        <Windowed
          count={records.length}
          topOf={(index) => index * ROW}
          keyOf={(index) => String(records[index]?.id)}
          active={chosen}
          role="listbox"
          label="Connections"
          onmove={choose}
        >
          {#snippet row(index, top, active)}
            {const entry = $derived(records[index])}
            {#if entry}
              <!-- svelte-ignore a11y_click_events_have_key_events (the list handles keys) -->
              <div
                class="row"
                role="option"
                aria-selected={active}
                aria-setsize={records.length}
                aria-posinset={index + 1}
                tabindex={active ? 0 : -1}
                style:height="{ROW}px"
                style:transform="translateY({top}px)"
                onclick={() => choose(index)}
              >
                <span class="remote">{names.remote(entry)}</span>
                <span class="time">
                  {#if selection.kind === "place"}
                    {names.app(entry.appId)},
                  {/if}
                  {line(entry, session.now)}
                </span>
              </div>
            {/if}
          {/snippet}
        </Windowed>
      </div>
    {/if}
    <div class="facts scroller" {@attach scrollHint}>
      <ConnectionFacts {session} {record} />
    </div>
  {:else}
    <p class="summary">
      Not seen at this moment, or no longer part of the history.
    </p>
  {/if}
</SidePanel>

<style>
  .picture {
    display: grid;
    flex: none;
    place-items: center;
    width: 34px;
    color: var(--text-soft);
    font-size: 30px;
    line-height: 1;
  }

  .who {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 10px;
    border-radius: var(--radius-m);
    background: var(--panel-raised);
    line-height: 1.3;
  }

  .who strong {
    display: block;
    font-size: 16px;
    font-weight: 600;
  }

  .summary {
    padding: 10px 2px 6px;
    color: var(--text-soft);
  }

  .list {
    display: grid;
    flex: none;
    overflow: hidden;
    border-radius: var(--radius-m);
    background: var(--panel-sunken);
  }

  .row {
    position: absolute;
    inset: 0 0 auto;
    display: flex;
    flex-direction: column;
    justify-content: center;
    padding: 0 12px;
    border-radius: var(--radius-m);
    line-height: 1.3;
  }

  .row:focus-visible {
    outline-offset: -3px;
    border-radius: var(--radius-m);
  }

  .row:hover,
  .row[aria-selected="true"] {
    background: var(--panel-raised);
  }

  .remote,
  .time {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .remote {
    font-weight: 550;
  }

  .time {
    color: var(--text-soft);
    font-size: 12px;
  }

  .facts {
    margin-top: 12px;
  }
</style>
