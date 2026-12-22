export interface Point {
  x: number;
  y: number;
}

/**
 * A smooth line through all points that never swings above or below them
 * (monotone cubic, Fritsch and Carlson), so it shows no value that was not
 * there. Without the leading `M x y`.
 */
export function smooth(points: readonly Point[]): string {
  const n = points.length;
  if (n < 2) return "";
  const slopes: number[] = [];
  for (let i = 0; i < n - 1; i += 1) {
    const [a, b] = [points[i]!, points[i + 1]!];
    slopes.push((b.y - a.y) / (b.x - a.x));
  }
  const tangents = points.map((_, i) => {
    const before = slopes[i - 1] ?? slopes[0]!;
    const after = slopes[i] ?? before;
    if (before * after <= 0) return 0;
    return (2 * before * after) / (before + after);
  });
  let path = "";
  for (let i = 0; i < n - 1; i += 1) {
    const [a, b] = [points[i]!, points[i + 1]!];
    const third = (b.x - a.x) / 3;
    path += `C${f(a.x + third)} ${f(a.y + tangents[i]! * third)} `;
    path += `${f(b.x - third)} ${f(b.y - tangents[i + 1]! * third)} `;
    path += `${f(b.x)} ${f(b.y)}`;
  }
  return path;
}

const f = (value: number): string => value.toFixed(1);

/** Neighbours that share `known`, in order. */
export function runs<Item>(
  items: readonly Item[],
  known: (item: Item) => boolean,
): { known: boolean; items: Item[] }[] {
  const result: { known: boolean; items: Item[] }[] = [];
  for (const item of items) {
    const last = result.at(-1);
    if (last && last.known === known(item)) last.items.push(item);
    else result.push({ known: known(item), items: [item] });
  }
  return result;
}
