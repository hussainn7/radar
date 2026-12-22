import type { AppRow } from "../contract";

/**
 * - `calm`: an app passes the one above only when clearly ahead, so rows do not
 *   trade places every second.
 * - `exact`: strictly by endpoints. Ties keep their order.
 * - `held`: every known row stays where it is, as while someone points at it.
 */
export type Sorting = "calm" | "exact" | "held";

/** Sorts by endpoints, starting from the order shown before. */
export function settleOrder(
  previous: readonly string[],
  rows: readonly AppRow[],
  sorting: Sorting,
): AppRow[] {
  const held = sorting === "held";
  const byId = new Map(rows.map((row) => [row.app.id, row]));
  const settled: AppRow[] = [];
  for (const id of previous) {
    const row = byId.get(id);
    if (!row) continue;
    byId.delete(id);
    settled.push(row);
  }
  if (!held) {
    for (let i = 1; i < settled.length; i += 1) {
      const row = settled[i]!;
      let slot = i;
      while (slot > 0 && leads(row, settled[slot - 1]!, sorting)) {
        settled[slot] = settled[slot - 1]!;
        slot -= 1;
      }
      settled[slot] = row;
    }
  }
  // Newcomers go straight to their place, or to the end while held.
  const newcomers = [...byId.values()].sort(
    (a, b) => b.endpoints - a.endpoints,
  );
  for (const row of newcomers) {
    const slot = held
      ? -1
      : settled.findIndex((other) => other.endpoints < row.endpoints);
    if (slot === -1) settled.push(row);
    else settled.splice(slot, 0, row);
  }
  return settled;
}

function leads(row: AppRow, above: AppRow, sorting: Sorting): boolean {
  const margin =
    sorting === "exact" ? 1 : Math.max(2, Math.ceil(above.endpoints * 0.1));
  return row.endpoints - above.endpoints >= margin;
}
