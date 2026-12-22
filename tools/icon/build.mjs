// Draws the app icon from the same coastline as the globe in the app.
//   node tools/icon/build.mjs
//   npx tauri icon src-tauri/icons/icon.svg --output SOME_FOLDER
// Then copy the sizes that src-tauri/icons already has.
import { readFileSync, writeFileSync } from "node:fs";

const root = new URL("../../", import.meta.url);
const earth = JSON.parse(
  readFileSync(new URL("src/assets/earth/land-50m.json", root), "utf8"),
);
const [cx, cy, r] = [512, 566, 284];
const [lon0, lat0] = [-38, 22].map((d) => (d * Math.PI) / 180);

/** The same format as in `src/lib/globe/coastline.ts`. */
function* lines(base64) {
  const bytes = Buffer.from(base64, "base64");
  let at = 0;
  const next = () => {
    let value = 0;
    for (let scale = 1, byte = 128; byte >= 128; scale *= 128) {
      byte = bytes[at++];
      value += (byte % 128) * scale;
    }
    return value % 2 === 1 ? -(value + 1) / 2 : value / 2;
  };
  while (at < bytes.length) {
    let [lon, lat] = [0, 0];
    yield Array.from({ length: next() }, () => {
      lon += next();
      lat += next();
      return [lon, lat].map(
        (units) => ((units / earth.unitsPerDegree) * Math.PI) / 180,
      );
    });
  }
}

/** Seen from far away. What is behind the edge moves onto the edge. */
function project([lon, lat]) {
  const x = Math.cos(lat) * Math.sin(lon - lon0);
  const y =
    Math.cos(lat0) * Math.sin(lat) -
    Math.sin(lat0) * Math.cos(lat) * Math.cos(lon - lon0);
  const front =
    Math.sin(lat0) * Math.sin(lat) +
    Math.cos(lat0) * Math.cos(lat) * Math.cos(lon - lon0);
  const scale = front >= 0 ? r : r / Math.hypot(x, y);
  return { x: cx + x * scale, y: cy - y * scale, front: front >= 0 };
}

/** Leaves out what is hidden and islands too small for an icon. */
function shapes(data) {
  let path = "";
  for (const line of lines(data)) {
    const points = line.map(project);
    if (!points.some((p) => p.front)) continue;
    const kept = points.filter(
      ({ x, y }, i) =>
        i === 0 || Math.hypot(x - points[i - 1].x, y - points[i - 1].y) > 0.8,
    );
    const area = kept.reduce((sum, p, i) => {
      const q = kept[(i + 1) % kept.length];
      return sum + (p.x * q.y - q.x * p.y) / 2;
    }, 0);
    if (Math.abs(area) < 90) continue;
    path += `M${kept.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join("L")}Z`;
  }
  return path;
}

const hub = [512, 208];
const arcs = [
  // End in degrees, how far the arc swings out, colour.
  { to: [-100, 40], swing: [-190, 40], color: "#5cc8f2" },
  { to: [-58, -12], swing: [-85, 110], color: "#7ee0b5" },
  { to: [16, 6], swing: [215, 40], color: "#ff5c72" },
  { to: [-4, 41], swing: [70, 60], color: "#f5c542" },
].map(({ to, swing, color }) => {
  const { x, y } = project(to.map((d) => (d * Math.PI) / 180));
  const [bx, by] = [(hub[0] + x) / 2 + swing[0], (hub[1] + y) / 2 - swing[1]];
  return { x, y, bx, by, color };
});

const n = (value) => value.toFixed(1);
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">
  <!-- Drawn by tools/icon/build.mjs. Coastline: Natural Earth, public domain. -->
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#243463"/>
      <stop offset=".55" stop-color="#111a36"/>
      <stop offset="1" stop-color="#070b18"/>
    </linearGradient>
    <linearGradient id="edge" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#fff" stop-opacity=".34"/>
      <stop offset=".4" stop-color="#fff" stop-opacity=".05"/>
      <stop offset="1" stop-color="#fff" stop-opacity=".08"/>
    </linearGradient>
    <radialGradient id="air" cx="${cx}" cy="${cy}" r="${r * 1.22}" gradientUnits="userSpaceOnUse">
      <stop offset=".78" stop-color="#4aa8ff" stop-opacity=".6"/>
      <stop offset="1" stop-color="#4aa8ff" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="ocean" cx="${cx - 60}" cy="${cy - 130}" r="${r * 1.35}" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#3f86dd"/>
      <stop offset=".55" stop-color="#1f4f9c"/>
      <stop offset="1" stop-color="#0d2450"/>
    </radialGradient>
    <radialGradient id="land" cx="${cx - 60}" cy="${cy - 130}" r="${r * 1.35}" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#9be0b4"/>
      <stop offset=".55" stop-color="#5cab8a"/>
      <stop offset="1" stop-color="#2a6157"/>
    </radialGradient>
    <radialGradient id="glow">
      <stop offset="0" stop-color="#fff" stop-opacity=".75"/>
      <stop offset="1" stop-color="#9fd0ff" stop-opacity="0"/>
    </radialGradient>
    <clipPath id="ball"><circle cx="${cx}" cy="${cy}" r="${r}"/></clipPath>
  </defs>
  <rect x="100" y="100" width="824" height="824" rx="186" fill="url(#sky)"/>
  <circle cx="${cx}" cy="${cy}" r="${n(r * 1.22)}" fill="url(#air)"/>
  <circle cx="${cx}" cy="${cy}" r="${r}" fill="url(#ocean)"/>
  <g clip-path="url(#ball)">
    <path d="${shapes(earth.land.data)}" fill="url(#land)"/>
    <path d="${shapes(earth.ice.data)}" fill="#dbe8f4"/>
  </g>
  <circle cx="${cx}" cy="${cy}" r="${r - 2}" fill="none" stroke="#bfe0ff" stroke-opacity=".35" stroke-width="4"/>
  <g fill="none" stroke-linecap="round" stroke="#0a1024" stroke-opacity=".35" stroke-width="30">
${arcs.map((a) => `    <path d="M${hub.join(" ")}Q${n(a.bx)} ${n(a.by)} ${n(a.x)} ${n(a.y)}"/>`).join("\n")}
  </g>
  <g fill="none" stroke-linecap="round" stroke-width="17">
${arcs.map((a) => `    <path d="M${hub.join(" ")}Q${n(a.bx)} ${n(a.by)} ${n(a.x)} ${n(a.y)}" stroke="${a.color}"/>`).join("\n")}
  </g>
${arcs.map((a) => `  <circle cx="${n(a.x)}" cy="${n(a.y)}" r="22" fill="#fff" stroke="${a.color}" stroke-width="13"/>`).join("\n")}
  <circle cx="${hub[0]}" cy="${hub[1]}" r="86" fill="url(#glow)"/>
  <circle cx="${hub[0]}" cy="${hub[1]}" r="38" fill="#fff"/>
  <rect x="103" y="103" width="818" height="818" rx="183" fill="none" stroke="url(#edge)" stroke-width="6"/>
</svg>
`;
writeFileSync(new URL("src-tauri/icons/icon.svg", root), svg);
