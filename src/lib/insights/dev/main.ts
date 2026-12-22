// A page for working on the insights alone. `npx vite`, then /insights.html
// with:
//
//   show=wide|narrow|app|app-wide|privacy|gap|empty|start|uncounted|unplaced|
//        range|quiet|fixture   (all narrow states side by side without it)
//   at=0…1       playhead in the recorded time
//   play=30      moves the playhead that many times as fast as real time
//   reduced=1    without motion

import { mount } from "svelte";
import "../../../app.css";
import DevPage from "./DevPage.svelte";

const target = document.getElementById("app");
if (!target) throw new Error("missing #app");

export default mount(DevPage, { target });
