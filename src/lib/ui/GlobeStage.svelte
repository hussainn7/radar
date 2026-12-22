<script lang="ts">
  import type { Attachment } from "svelte/attachments";
  import {
    GlobeUnavailable,
    type CreateGlobe,
    type GlobeOptions,
    type GlobePick,
    type GlobeView,
  } from "../contract";
  import Mark from "../logos/Mark.svelte";
  import { formatCount } from "./format";
  import type { Session } from "./session.svelte";
  import { directionName } from "./wording";

  interface Props {
    session: Session;
    createGlobe: CreateGlobe;
    inset: GlobeOptions["inset"];
  }

  let { session, createGlobe, inset }: Props = $props();

  const NEUTRAL = { kind: "neutral" } as const;
  const TURN = 8;
  const ZOOM = 1.2;

  let hover = $state.raw<{ pick: GlobePick; x: number; y: number } | null>(
    null,
  );

  const names = $derived(session.names);
  const view = $derived<GlobeView>({
    routes: session.view.routes,
    // A chosen origin may be someone's home, so privacy hides it as well.
    origin: names.concealed ? NEUTRAL : session.settings.origin,
    selectedRouteId: session.selectedRouteId,
    colors: session.colors,
    isolatedAppId: session.isolated,
    labels: labels(),
  });
  const options = $derived<GlobeOptions>({
    reducedMotion: session.reducedMotion,
    autoRotate:
      session.selection === null &&
      session.isolated === null &&
      session.panel === null &&
      !session.stats &&
      !session.pickingOrigin &&
      session.stage !== "replay",
    frozen: session.clockMode === "paused",
    inset,
  });
  const summary = $derived.by(() => {
    const { routes, totals } = session.view;
    const arcs = formatCount(routes.length, "arc");
    const rest = totals.unmapped
      ? ` ${formatCount(totals.unmapped, "address")} not on the globe.`
      : "";
    return `Globe with ${arcs}.${rest} The list has the same connections. Arrow keys turn it, plus and minus zoom.`;
  });

  function labels(): ReadonlyMap<string, string> {
    const result = new Map<string, string>();
    if (names.concealed) return result;
    for (const { placeId } of session.view.routes) {
      const place = result.has(placeId) ? undefined : session.place(placeId);
      if (place) result.set(placeId, names.place(place));
    }
    return result;
  }

  /** The place is labelled on the globe, so this names the apps. */
  const tip = $derived.by(() => {
    const pick = hover?.pick;
    if (!pick || session.pickingOrigin || pick.kind === "surface") return [];
    const ids = pick.kind === "route" ? [pick.id] : pick.routeIds;
    return ids.flatMap((id) => session.route(id) ?? []);
  });
  /** One line more would say no more than the line it replaces. */
  const listed = $derived(tip.length > 4 ? tip.slice(0, 3) : tip);

  const run: Attachment<HTMLCanvasElement> = (canvas) => {
    let globe;
    try {
      globe = createGlobe(canvas, {
        reducedMotion: session.reducedMotion,
        autoRotate: true,
        frozen: false,
        inset: { left: 0, right: 0, top: 0, bottom: 0 },
      });
    } catch (error) {
      // Whatever the reason, the list works without it.
      console.error(error);
      session.globeState =
        error instanceof GlobeUnavailable ? "noWebgl" : "failed";
      return;
    }
    globe.onHover((pick, x, y) => (hover = pick && { pick, x, y }));
    globe.onSelect((pick) => session.pick(pick));
    session.globe = globe;
    session.globeState = "ready";
    return () => {
      session.globe = null;
      globe.dispose();
    };
  };

  $effect(() => {
    if (session.globeState === "ready") session.globe?.setOptions(options);
  });
  $effect(() => {
    if (session.globeState === "ready") session.globe?.setView(view);
  });

  function handleKey(event: KeyboardEvent) {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const change = {
      ArrowLeft: { lon: -TURN },
      ArrowRight: { lon: TURN },
      ArrowUp: { lat: TURN },
      ArrowDown: { lat: -TURN },
      "+": { zoom: ZOOM },
      "=": { zoom: ZOOM },
      "-": { zoom: 1 / ZOOM },
    }[event.key];
    if (!change) return;
    event.preventDefault();
    session.globe?.nudge(change);
  }
</script>

<div class={["stage", { picking: session.pickingOrigin }]}>
  {#if session.globeState === "pending" || session.globeState === "ready"}
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions (an application role takes keys) -->
    <div
      class="globe"
      role="application"
      aria-label={summary}
      tabindex="0"
      onkeydown={handleKey}
    >
      <canvas {@attach run}></canvas>
    </div>
  {/if}
  {#if tip.length > 0 && hover}
    <div
      class="tip panel"
      aria-hidden="true"
      style:transform="translate({hover.x + 14}px, {hover.y + 18}px)"
    >
      {#each listed as { id, appId, connections, direction } (id)}
        <div class="route">
          <Mark picture={session.picture(appId)} size={22} />
          <span>
            <strong>{names.app(appId)}</strong>
            {directionName(direction)}, {formatCount(connections, "connection")}
          </span>
        </div>
      {/each}
      {#if tip.length > listed.length}
        <div>and {tip.length - listed.length} more</div>
      {/if}
    </div>
  {/if}
</div>

<style>
  .stage,
  .globe,
  canvas {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
  }

  canvas {
    display: block;
    touch-action: none;
  }

  .globe:focus-visible {
    outline-offset: -5px;
    border-radius: 12px;
  }

  .picking canvas {
    cursor: crosshair !important;
  }

  .tip {
    position: absolute;
    top: 0;
    left: 0;
    display: grid;
    gap: 6px;
    padding: 8px 12px 8px 8px;
    border-radius: var(--radius-m);
    background: var(--panel-raised);
    font-size: 12.5px;
    white-space: nowrap;
    pointer-events: none;
  }

  .route {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  strong {
    font-weight: 600;
  }
</style>
