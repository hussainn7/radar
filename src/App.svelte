<script lang="ts">
  import "./app.css";
  import { onMount, tick } from "svelte";
  import type { Backend, CreateGlobe } from "./lib/contract";
  import { createGlobe as createRealGlobe } from "./lib/globe";
  import { createBackend } from "./lib/ipc/backend";
  import AppPanel from "./lib/ui/AppPanel.svelte";
  import Banner from "./lib/ui/Banner.svelte";
  import GlobeStage from "./lib/ui/GlobeStage.svelte";
  import HandsOffButton from "./lib/ui/HandsOffButton.svelte";
  import HandsOffRun from "./lib/ui/HandsOffRun.svelte";
  import { browserHost, type Host } from "./lib/ui/host";
  import InsightsPlace from "./lib/ui/InsightsPlace.svelte";
  import Inspector from "./lib/ui/Inspector.svelte";
  import { handleShortcut } from "./lib/ui/keyboard";
  import Replay from "./lib/ui/Replay.svelte";
  import { Session } from "./lib/ui/session.svelte";
  import SettingsPanel from "./lib/ui/SettingsPanel.svelte";
  import ShortcutsPanel from "./lib/ui/ShortcutsPanel.svelte";
  import StatusLine from "./lib/ui/StatusLine.svelte";
  import Timeline from "./lib/ui/Timeline.svelte";
  import Transport from "./lib/ui/Transport.svelte";

  interface Props {
    /** Tests pass a scripted backend, host and globe. */
    backend?: Backend;
    host?: Host;
    createGlobe?: CreateGlobe;
  }

  const {
    backend,
    host = browserHost,
    createGlobe = createRealGlobe,
  }: Props = $props();

  // These belong to the app for as long as it exists.
  // svelte-ignore state_referenced_locally
  const session = new Session(host);
  onMount(() =>
    session.start(backend ? Promise.resolve(backend) : createBackend()),
  );

  let search: HTMLInputElement | undefined = $state();

  let handsOffButton: ReturnType<typeof HandsOffButton> | undefined = $state();

  const { stage, inspection, selection, roomy } = $derived(session);
  const running = $derived(stage === "running");
  const receded = $derived(running || stage === "recap");
  const inspecting = $derived(selection !== null && inspection !== null);
  const side = $derived(
    session.panel !== null || inspecting || (session.insights && !receded),
  );
  const inset = $derived({
    left: stage === "browse" ? 328 : 412,
    right: side ? (roomy ? 378 : 356) : 16,
    // Low enough for the open Stats to cover the globe with all its arcs.
    top: session.stats ? 150 : 96,
    bottom: receded ? 24 : 150,
  });

  // A run, its recap and the replay form one layer. Whatever had focus in it is
  // gone at the end, so the keyboard returns to where it began.
  let inLayer = false;
  $effect(() => {
    const leaving = inLayer && stage === "browse";
    inLayer = stage !== "browse";
    if (!leaving) return;
    void tick().then(() => {
      const { activeElement, body } = document;
      if (activeElement === null || activeElement === body) {
        handsOffButton?.focus();
      }
    });
  });
</script>

<svelte:window
  bind:innerWidth={session.windowWidth}
  onkeydown={(event) => handleShortcut(event, session, () => search?.focus())}
/>

<main class={stage}>
  <GlobeStage {session} {createGlobe} {inset} />
  <div class="drag" data-tauri-drag-region></div>

  <div class="frame">
    <StatusLine {session} {receded} />

    <div class="middle">
      <div class="column start">
        {#if running}
          <HandsOffRun {session} />
        {/if}
        <div class={["list", { gone: running }]} inert={running}>
          {#if session.recap && session.track}
            <Replay {session} recap={session.recap} track={session.track} />
          {:else}
            <AppPanel {session} bind:search />
          {/if}
        </div>
      </div>
      <div class="column centre">
        <Banner {session} />
        {#if session.stats}<InsightsPlace {session} wide />{/if}
      </div>
      {#if side && !session.stats}
        <div class={["column", "end", { roomy }]}>
          {#if session.panel === "settings"}
            <SettingsPanel {session} />
          {:else if session.panel === "shortcuts"}
            <ShortcutsPanel {session} />
          {:else if selection && inspection}
            <Inspector {session} {selection} {inspection} />
          {:else}
            <InsightsPlace {session} wide={false} />
          {/if}
        </div>
      {/if}
    </div>

    <footer class={{ gone: receded }} inert={receded}>
      <div class="time panel">
        <Transport {session} />
        <Timeline {session} />
      </div>
      <HandsOffButton {session} bind:this={handsOffButton} />
    </footer>
  </div>

  <div class="visually-hidden" role="status">{session.announcement}</div>
</main>

<style>
  main {
    position: fixed;
    inset: 0;
    overflow: hidden;
    background: var(--sky);
  }

  .drag {
    position: absolute;
    inset: 0 0 auto;
    height: 28px;
  }

  .frame {
    position: absolute;
    inset: 32px var(--margin) calc(var(--margin) - 2px);
    display: flex;
    flex-direction: column;
    gap: var(--gap);
    pointer-events: none;
  }

  /* The globe comes up here when it is close. The headline stays readable. */
  .frame::before {
    position: absolute;
    inset: -32px calc(-1 * var(--margin)) auto;
    height: 112px;
    background: linear-gradient(var(--sky) 45%, transparent);
    content: "";
    pointer-events: none;
  }

  .frame :global(> *),
  .column > :global(*) {
    pointer-events: auto;
  }

  .frame > :global(header) {
    position: relative;
    z-index: 3;
  }

  .frame > .middle {
    display: grid;
    flex: 1;
    grid-auto-flow: column;
    grid-template-columns: 300px minmax(0, 1fr);
    gap: var(--gap);
    min-height: 0;
    pointer-events: none;
  }

  .running > .frame > .middle,
  .recap > .frame > .middle,
  .replay > .frame > .middle {
    grid-template-columns: 384px minmax(0, 1fr);
  }

  .column {
    position: relative;
    min-height: 0;
    /* The lower edge of the panels is drawn outside of them. */
    padding-bottom: var(--lip);
    pointer-events: none;
  }

  .list {
    height: 100%;
    transition: opacity var(--slow);
  }

  .frame .column > .list {
    pointer-events: none;
  }

  .list > :global(*) {
    pointer-events: auto;
  }

  .end {
    width: 328px;
  }

  .end.roomy {
    width: 350px;
  }

  footer {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 138px;
    gap: var(--gap);
    padding-bottom: var(--lip);
    transition: opacity var(--slow);
  }

  .time {
    display: grid;
    grid-template-columns: 158px minmax(0, 1fr) auto;
    gap: 18px;
    padding: 8px 16px 8px 14px;
  }

  .gone {
    opacity: 0;
    visibility: hidden;
  }
</style>
