<script lang="ts">
  import type { EndpointRow } from "../contract";
  import Arrow from "./Arrow.svelte";
  import Mark from "../logos/Mark.svelte";
  import Glyph from "./Glyph.svelte";
  import type { Session } from "./session.svelte";
  import { trafficKind, unmappedReason } from "./wording";

  let { session, endpoint }: { session: Session; endpoint: EndpointRow } =
    $props();

  const { place, scope, connections } = $derived(endpoint);
  const first = $derived(connections[0]);
  const company = $derived(first?.company ?? null);
  const code = $derived(place?.countryCode ?? null);
  const flag = $derived(code === null ? null : session.names.flag(code));
  const where = $derived(
    place
      ? session.names.place(place)
      : unmappedReason(scope, session.status?.geo),
  );
  const title = $derived(
    company === null ? where : session.names.company(company),
  );
  const details = $derived.by(() => {
    const parts = [session.names.endpoint(endpoint.endpointId)];
    if (company !== null) parts.unshift(flag ? `${flag} ${where}` : where);
    else if (first) parts.unshift(trafficKind(first));
    if (connections.length > 1) parts.push(`${connections.length} times`);
    return parts.join(" · ");
  });
  const glyph = $derived(
    scope === "loopback" ? "mac" : scope === "public" ? "unknown" : "home",
  );
</script>

<span class="line">
  <span class="who">
    {#if company !== null}
      <Mark picture={session.companyPicture(company)} size={24} />
    {:else if flag}
      {flag}
    {:else}
      <Glyph name={place ? "unknown" : glyph} />
    {/if}
  </span>
  <span class="title">{title}</span>
  <Arrow direction={first?.direction ?? "unknown"} />
  <span class="details">{details}</span>
</span>

<style>
  .line {
    display: grid;
    grid-template: auto auto / 26px minmax(0, 1fr) auto;
    column-gap: 8px;
    align-content: center;
    align-items: center;
    height: 100%;
    line-height: 1.3;
  }

  .who {
    grid-row: 1 / -1;
    justify-self: center;
    color: var(--text-soft);
    font-size: 21px;
    line-height: 1;
  }

  .title,
  .details {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .title {
    font-weight: 550;
  }

  .details {
    grid-column: 2 / -1;
    color: var(--text-soft);
    font-size: 12px;
  }
</style>
