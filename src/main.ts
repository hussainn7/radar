import { mount } from "svelte";
import App from "./App.svelte";

const target = document.getElementById("app");
if (!target) throw new Error("missing #app");

// Set only by `scripts/bench-webview.sh`; other builds drop this branch.
if (import.meta.env.VITE_BENCH) {
  const { runBench } = await import("./bench");
  await runBench(target);
} else {
  mount(App, { target });
}
