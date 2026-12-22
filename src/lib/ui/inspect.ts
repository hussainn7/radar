import type { Millis, RecordStore, RouteView } from "../contract";
import type { ConnectionRecord } from "../ipc/generated/ConnectionRecord";
import type { Direction } from "../ipc/generated/Direction";

/** What the inspector is about. It outlives the arc or row it came from. */
export type Selection =
  | { kind: "endpoint"; appId: string; endpointId: string }
  | {
      kind: "route";
      routeId: string;
      appId: string;
      placeId: string;
      direction: Direction;
    }
  | { kind: "place"; placeId: string };

export interface Inspection {
  /** Observed at the playhead. */
  open: ConnectionRecord[];
  /** In the history before the playhead, newest first. */
  earlier: ConnectionRecord[];
}

export function routeSelection(route: RouteView): Selection {
  const { id, appId, placeId, direction } = route;
  return { kind: "route", routeId: id, appId, placeId, direction };
}

export function inspect(
  store: RecordStore,
  selection: Selection,
  at: Millis,
): Inspection {
  const open: ConnectionRecord[] = [];
  const earlier: ConnectionRecord[] = [];
  for (const record of store.records.values()) {
    if (record.firstSeen > at || !matches(selection, record)) continue;
    if (record.ended && record.ended.lastSeen < at) earlier.push(record);
    else open.push(record);
  }
  open.sort((a, b) => a.firstSeen - b.firstSeen || a.id - b.id);
  earlier.sort((a, b) => b.firstSeen - a.firstSeen || b.id - a.id);
  return { open, earlier };
}

function matches(selection: Selection, record: ConnectionRecord): boolean {
  switch (selection.kind) {
    case "endpoint":
      return (
        record.appId === selection.appId &&
        record.endpointId === selection.endpointId
      );
    case "route":
      return (
        record.appId === selection.appId &&
        record.placeId === selection.placeId &&
        record.direction === selection.direction
      );
    case "place":
      return record.placeId === selection.placeId;
  }
}
