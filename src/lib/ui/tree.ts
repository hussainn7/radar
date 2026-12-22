/** One row of the first level of a `ConnectionTree`, or of a group in it. */
export interface TreeItem {
  id: string;
  /** Everything the row shows, as text. */
  description: string;
  /** Makes it the heading of the items that follow. */
  group?: { open: boolean; toggle: () => void };
}
