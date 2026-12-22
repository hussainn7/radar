<script lang="ts">
  import fixture from "../../../../fixtures/demo-messages.json";
  import type { InsightsProps, RecordStore } from "../../contract";
  import type { EngineMessage } from "../../ipc/generated/EngineMessage";
  import { AppColors } from "../../palette";
  import { createRecordStore } from "../../state";
  import InsightsPanel from "../InsightsPanel.svelte";
  import { fakeNames, FakeStore } from "../testing";
  import { makeWorld, START, type WorldOptions } from "./world";

  const query = new URLSearchParams(location.search);
  const reducedMotion = query.has("reduced");
  const speed = Number(query.get("play") ?? 0);

  interface Scene {
    title: string;
    wide?: boolean;
    concealed?: boolean;
    /** Part of an app id. */
    app?: string;
    /** 0 to 1. */
    at?: number;
    range?: [from: number, to: number];
    world?: WorldOptions;
    store?: () => RecordStore;
  }

  const SCENES: Record<string, Scene> = {
    wide: { title: "Everything, wide", wide: true },
    narrow: { title: "Everything" },
    app: { title: "One app", app: "Harbor" },
    "app-wide": { title: "One app, wide", app: "Driftsync", wide: true },
    privacy: { title: "Privacy", concealed: true },
    "privacy-wide": { title: "Privacy, wide", concealed: true, wide: true },
    gap: {
      title: "Playhead in a gap",
      world: { gap: [900, 1300] },
      at: 0.6,
    },
    "gap-wide": {
      title: "After a gap, wide",
      world: { gap: [1100, 1300] },
      wide: true,
    },
    start: { title: "Just started", world: { minutes: 0.05 } },
    "start-wide": {
      title: "Just started, wide",
      world: { minutes: 0.5 },
      wide: true,
    },
    empty: { title: "Nothing yet", store: () => nobody() },
    quiet: { title: "App not seen yet", app: "fetchctl", at: 0.01 },
    uncounted: { title: "No counters", world: { counters: false } },
    unplaced: { title: "No locations", world: { located: false } },
    range: { title: "One minute", range: [0.5, 0.5333] },
    fixture: { title: "Demo recording", store: recorded },
    "fixture-wide": {
      title: "Demo recording, wide",
      store: recorded,
      wide: true,
    },
  };
  const NARROW = Object.keys(SCENES).filter((key) => !SCENES[key]?.wide);

  function nobody(): RecordStore {
    const store = new FakeStore();
    store.historyStart = START;
    store.now = START + 4000;
    return store;
  }

  function recorded(): RecordStore {
    const store = createRecordStore();
    for (const message of fixture as unknown as EngineMessage[]) {
      store.apply(message);
    }
    return store;
  }

  function propsOf(scene: Scene): InsightsProps {
    const store = scene.store?.() ?? makeWorld(scene.world);
    const colors = new AppColors();
    colors.assign(store.apps.values());
    const span = store.now - store.historyStart;
    const moment = (part: number) => store.historyStart + part * span;
    const id = [...store.apps.keys()].find(
      (key) => scene.app && key.includes(scene.app),
    );
    const range = scene.range && {
      start: moment(scene.range[0]),
      end: moment(scene.range[1]),
    };
    return {
      store,
      revision: store.revision,
      at: range?.end ?? moment(Number(query.get("at") ?? scene.at ?? 1)),
      range: range ?? null,
      appId: id ?? null,
      names: fakeNames(store.apps, scene.concealed),
      color: (appId) => colors.of(appId),
      picture: () => ({ kind: "letter", text: "A", color: null }),
      companyPicture: () => ({ kind: "letter", text: "C", color: null }),
      wide: scene.wide ?? false,
      reducedMotion,
      onApp: () => {},
    };
  }

  const wanted = query.get("show");
  let shown = $state(
    (wanted ? wanted.split(",") : NARROW).map((key) => {
      const scene = SCENES[key];
      if (!scene) throw new Error(`no scene ${key}`);
      return { key, title: scene.title, props: propsOf(scene) };
    }),
  );
  for (const scene of shown) {
    scene.props.onApp = (appId) => (scene.props.appId = appId);
  }

  $effect(() => {
    if (!speed) return;
    let previous = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      for (const { props } of shown) {
        const { historyStart, now: end } = props.store;
        props.at += (now - previous) * speed;
        if (props.at > end) props.at = historyStart;
      }
      previous = now;
      frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  });
</script>

<main>
  {#each shown as { key, title, props } (key)}
    <section
      class={["panel", { wide: props.wide }]}
      data-scene={key}
      aria-label={title}
    >
      <h2>{title}</h2>
      <InsightsPanel {...props} />
    </section>
  {/each}
</main>

<style>
  main {
    display: flex;
    flex-wrap: wrap;
    gap: 20px;
    align-items: flex-start;
    padding: 20px;
  }

  section {
    width: 320px;
    padding: 12px;
  }

  .wide {
    width: min(1180px, 100%);
  }

  h2 {
    padding-bottom: 10px;
    font-size: 19px;
  }

  .wide h2 {
    font-size: 26px;
    font-weight: 900;
  }
</style>
