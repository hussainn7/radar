<!-- @component The exact facts about one connection, and how well each is known. -->
<script lang="ts">
  import type { ConnectionRecord } from "../ipc/generated/ConnectionRecord";
  import Mark from "../logos/Mark.svelte";
  import Arrow from "./Arrow.svelte";
  import type { Session } from "./session.svelte";
  import {
    directionEvidence,
    directionName,
    firstObserved,
    interfaceName,
    lastObserved,
    ownerEvidence,
    precisionNote,
    sourceSentence,
    stateName,
    trafficEvidence,
    trafficKind,
    transferred,
    unmappedNote,
    unmappedReason,
  } from "./wording";

  let { session, record }: { session: Session; record: ConnectionRecord } =
    $props();

  const names = $derived(session.names);
  const bytes = $derived(transferred(record));
  const place = $derived(
    record.placeId === null ? undefined : session.place(record.placeId),
  );
  const geo = $derived(session.status?.geo);
</script>

<dl class="selectable">
  {#if record.company}
    <dt>Company</dt>
    <dd>
      <span class="company">
        <Mark picture={session.companyPicture(record.company)} size={20} />
        {names.company(record.company)}
      </span>
      <small>
        Runs the network of this address. It may host the service of someone
        else.
      </small>
    </dd>
  {/if}
  <dt>Address</dt>
  <dd>{names.remote(record)}</dd>
  <dt>Where</dt>
  <dd>
    {#if place}
      {names.place(place)}
      <small>{precisionNote(place.precision)}</small>
    {:else}
      {unmappedReason(record.scope, geo)}
      <small>{unmappedNote(record.scope, geo)}</small>
    {/if}
  </dd>
  <dt>Kind</dt>
  <dd>{trafficKind(record)}<small>{trafficEvidence(record)}</small></dd>
  <dt>Who called</dt>
  <dd>
    <Arrow direction={record.direction} />
    {directionName(record.direction)}
    <small>{directionEvidence(record.direction)}</small>
  </dd>
  <dt>First seen</dt>
  <dd>{firstObserved(record, session.now)}</dd>
  <dt>Last seen</dt>
  <dd>{lastObserved(record, session.now)}</dd>
  {#if bytes}
    <dt>Data</dt>
    <dd>{bytes}</dd>
  {/if}
  <dt>State</dt>
  <dd>{stateName(record.state)}</dd>
  <dt>Network</dt>
  <dd>{interfaceName(record.interface)}</dd>
  <dt>Program</dt>
  <dd>{names.process(record)}</dd>
  <dt>How we know</dt>
  <dd>{ownerEvidence(record)} {sourceSentence(record.source)}</dd>
</dl>

<style>
  dl {
    display: grid;
    grid-template-columns: 84px minmax(0, 1fr);
    gap: 10px 10px;
  }

  dt {
    color: var(--text-soft);
    font-size: 13px;
  }

  dd {
    font-weight: 550;
    overflow-wrap: anywhere;
  }

  .company {
    display: flex;
    gap: 7px;
    align-items: center;
  }

  small {
    display: block;
    color: var(--text-soft);
    font-size: 12px;
    font-weight: 400;
  }
</style>
