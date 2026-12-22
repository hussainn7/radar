import type { Logo } from "./index";

function onTile(tile: string, path: string): Logo {
  return { tile, box: 24, layers: [["#ffffff", path]] };
}

/**
 * Drawn for the demo, whose apps and companies are made up. Nothing real may
 * get one of these, so ask for them in demo mode only.
 */
export const DEMO_LOGOS: Readonly<Record<string, Logo>> = {
  Harbor: onTile(
    "#1f7ae0",
    "M12 1.500a10.500 10.500 0 1 0 0 21 10.500 10.500 0 0 0 0-21zm0 2.400a8.100 8.100 0 1 1 0 16.200 8.100 8.100 0 0 1 0-16.200zM16.800 7.200l-3.200 6.400-6.400 3.200 3.200-6.400z",
  ),
  "Tern Mail": onTile(
    "#2f9bf0",
    "M2 6.300A1.800 1.800 0 0 1 3.800 4.500h16.400A1.800 1.800 0 0 1 22 6.300v.5l-10 6.200L2 6.800zM2 9.200l10 6.200 10-6.200v8.500a1.800 1.800 0 0 1-1.800 1.800H3.800A1.800 1.800 0 0 1 2 17.700z",
  ),
  Driftsync: onTile(
    "#0ea5a0",
    "M6.500 20a5.500 5.500 0 0 1-.7-10.950 7 7 0 0 1 13.400 1.900A4.600 4.600 0 0 1 18.500 20z",
  ),
  Cadence: onTile(
    "#e2447a",
    "M3 9.500h2.800v5H3zM8 5.500h2.800v13H8zM13 8h2.800v8H13zM18.200 3H21v18h-2.800z",
  ),
  Quill: onTile(
    "#e08a1e",
    "M21 2.500C11.500 3 6.500 7.500 5.400 14.300L3.600 21l2 .5 1.500-4.400C14.500 17.300 20 12.500 21 2.500z",
  ),
  fetchctl: onTile(
    "#3a4258",
    "M3 5.600 4.800 3.800 13 12l-8.200 8.200L3 18.400 9.400 12zM12.500 17.600H21v2.600h-8.500z",
  ),
  "Marmot Cloud": onTile(
    "#4b57d6",
    "M1.500 19.500 9 5.500l4.300 7.800 2-3.300 7.200 9.500z",
  ),
  "Puffin CDN": onTile(
    "#d9542b",
    "M12 1.800l9 5.100v10.200l-9 5.100-9-5.100V6.900zM12 7.500a4.500 4.500 0 1 0 0 9 4.500 4.500 0 0 0 0-9z",
  ),
  "Otter Networks": onTile(
    "#14896a",
    "M12 2.500a3.600 3.600 0 0 1 1.200 7v2.600l5.300 3.200a3.500 3.500 0 1 1-1.200 2L12 14.200l-5.300 3.100a3.500 3.500 0 1 1-1.200-2l5.300-3.200V9.500A3.600 3.600 0 0 1 12 2.500z",
  ),
  "Heron Telecom": onTile(
    "#8a3fc4",
    "M3 14.500h3.600V20H3zM9.200 9.500h3.600V20H9.200zM15.400 4H19v16h-3.600z",
  ),
  "Lynx Systems": onTile(
    "#b8860b",
    "M3 20.500V3.500l9 7.500 9-7.500v17l-9-6.500z",
  ),
  "Ibex Hosting": onTile(
    "#2b6f9e",
    "M3 4h18v4.200H3zM3 9.900h18v4.200H3zM3 15.800h18V20H3z",
  ),
  "Wren Media": onTile("#c22f4a", "M6.500 3 21 12 6.500 21z"),
};
