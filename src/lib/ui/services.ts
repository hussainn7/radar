import type { AppRow } from "../contract";
import type { App } from "../ipc/generated/App";

/** Fewer than this many are listed one by one: a group would save nothing. */
const LEAST = 3;

/**
 * Part of macOS and nothing a person opens. The engine calls Mail and Safari
 * system apps as well, but those are apps like any other to whoever uses them.
 */
export function isService({ id, kind }: App): boolean {
  return kind === "system" && !id.includes("/System/Applications/");
}

/** Apps people know come first. The order within both parts stays. */
export function servicesLast(rows: readonly AppRow[]): AppRow[] {
  return [
    ...rows.filter(({ app }) => !isService(app)),
    ...rows.filter(({ app }) => isService(app)),
  ];
}

/** Where the services start in rows sorted like that, if they are a group. */
export function groupStart(rows: readonly AppRow[]): number | null {
  const start = rows.findIndex(({ app }) => isService(app));
  return start >= 0 && rows.length - start >= LEAST ? start : null;
}
