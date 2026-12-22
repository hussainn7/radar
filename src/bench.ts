// Measuring build only. Drives the real interface in the packaged webview with
// the load source and reports frame times. See `scripts/bench-webview.sh`.

import { invoke } from "@tauri-apps/api/core";
import { mount } from "svelte";
import App from "./App.svelte";
import type { CreateGlobe, GlobeScene } from "./lib/contract";
import { createGlobe } from "./lib/globe";
import { createBackend } from "./lib/ipc/backend";

const SECONDS = 20;

export async function runBench(target: HTMLElement): Promise<void> {
  let globe: GlobeScene | undefined;
  const keepGlobe: CreateGlobe = (canvas, options) =>
    (globe = createGlobe(canvas, options));
  const backend = await createBackend();
  mount(App, { target, props: { backend, createGlobe: keepGlobe } });

  const wait = (seconds: number) =>
    new Promise((done) => setTimeout(done, seconds * 1000));
  await wait(3);
  await backend.setMode("demo");
  await wait(8);

  const phase = async (name: string, eachFrame: (frame: number) => void) => {
    globe?.takeStats();
    const gaps: number[] = [];
    let running = true;
    let last = performance.now();
    let frame = 0;
    const loop = (now: number) => {
      if (!running) return;
      gaps.push(now - last);
      last = now;
      eachFrame(frame++);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
    await wait(SECONDS);
    running = false;
    gaps.sort((a, b) => a - b);
    const at = (share: number) =>
      gaps[Math.floor(share * (gaps.length - 1))]?.toFixed(1);
    const report = {
      phase: name,
      visible: !document.hidden,
      pixels: `${innerWidth}x${innerHeight}@${devicePixelRatio}`,
      callbacks: {
        count: gaps.length,
        p50: at(0.5),
        p95: at(0.95),
        p99: at(0.99),
        max: at(1),
      },
      globe: globe?.takeStats(),
    };
    await invoke("bench_report", { report });
  };

  const slider = () => document.querySelector<HTMLElement>('[role="slider"]');
  await phase("idle", () => {});
  await phase("rotate", () => globe?.nudge({ lon: 0.6 }));
  await phase("scrub", (frame) => {
    const key = frame % 60 < 30 ? "ArrowLeft" : "ArrowRight";
    slider()?.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true }),
    );
  });
  await invoke("bench_report", { report: "done" });
}
