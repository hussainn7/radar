import { describe, expect, it, vi } from "vitest";
import { SlotTable } from "./slots";

function pass(table: SlotTable, keys: string[], onFree = vi.fn()) {
  table.begin();
  const slots = keys.map((key) => table.claim(key));
  table.sweep(onFree);
  return { slots, freed: onFree.mock.calls.map(([index]) => index as number) };
}

describe("SlotTable", () => {
  it("keeps a slot for as long as its key appears, in any order", () => {
    const table = new SlotTable();
    expect(pass(table, ["a", "b", "c"]).slots).toEqual([0, 1, 2]);
    expect(pass(table, ["c", "a", "b"]).slots).toEqual([2, 0, 1]);
  });

  it("frees slots that stopped and gives them to new keys", () => {
    const table = new SlotTable();
    pass(table, ["a", "b", "c"]);
    expect(pass(table, ["a", "c"]).freed).toEqual([1]);
    expect(table.keyAt(1)).toBeNull();
    expect(table.indexOf("b")).toBeUndefined();
    expect(table.size).toBe(2);
    expect(pass(table, ["a", "c", "d"]).slots).toEqual([0, 2, 1]);
  });

  it("frees each slot once", () => {
    const table = new SlotTable();
    pass(table, ["a", "b"]);
    expect(pass(table, ["b"]).freed).toEqual([0]);
    expect(pass(table, ["b"]).freed).toEqual([]);
  });

  it("draws no more instances than needed", () => {
    const table = new SlotTable();
    pass(table, ["a", "b", "c", "d"]);
    expect(table.high).toBe(4);
    pass(table, ["b"]);
    expect(table.high).toBe(2);
    pass(table, []);
    expect(table.high).toBe(0);
  });

  it("never holds more slots than keys at once over a long scrub", () => {
    const table = new SlotTable();
    for (let i = 0; i < 2000; i++) {
      pass(
        table,
        Array.from({ length: 20 }, (_, k) => `route-${i + k}`),
      );
    }
    pass(
      table,
      Array.from({ length: 40 }, (_, k) => `last-${k}`),
    );
    // One pass can hold the old and the new keys together.
    expect(table.high).toBeLessThanOrEqual(60);
  });
});
