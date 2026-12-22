// Keeps arcs apart. Several apps can reach one place, and from the neutral hub
// places that share a longitude share a meridian. Each arc is therefore bowed
// sideways just enough for neighbours, by bearing from the origin, to be `gap`
// apart. The result depends only on the set of arcs, never on its history.

const TURN = 2 * Math.PI;

export class LaneSpreader {
  private readonly blockStart: number[] = [];
  private readonly blockSum: number[] = [];

  /**
   * `bearings` are radians in ascending order within one turn. Writes to
   * `offsets` the smallest changes, in the least-squares sense, that leave
   * neighbours at least `gap` apart. Order is kept.
   */
  spread(
    bearings: ArrayLike<number>,
    count: number,
    gap: number,
    offsets: { [index: number]: number },
  ): void {
    if (count === 0) return;
    const first = widestGapEnd(bearings, count);
    const { blockStart, blockSum } = this;
    let blocks = 0;

    // Subtracting `i * gap` turns the spacing rule into "never decreases",
    // which pooling adjacent violators solves in one pass.
    const wanted = (i: number): number => {
      const index = (first + i) % count;
      const turn = first + i >= count ? TURN : 0;
      return (bearings[index] ?? 0) + turn - i * gap;
    };
    for (let i = 0; i < count; i++) {
      blockStart[blocks] = i;
      blockSum[blocks] = wanted(i);
      blocks++;
      while (blocks > 1) {
        const b = blockStart[blocks - 1]!;
        const a = blockStart[blocks - 2]!;
        const meanB = blockSum[blocks - 1]! / (i + 1 - b);
        const meanA = blockSum[blocks - 2]! / (b - a);
        if (meanA <= meanB) break;
        blockSum[blocks - 2]! += blockSum[blocks - 1]!;
        blocks--;
      }
    }
    for (let block = 0; block < blocks; block++) {
      const start = blockStart[block]!;
      const end = block + 1 < blocks ? blockStart[block + 1]! : count;
      const mean = blockSum[block]! / (end - start);
      for (let i = start; i < end; i++) {
        offsets[(first + i) % count] = end - start === 1 ? 0 : mean - wanted(i);
      }
    }
  }
}

/** Index after the widest empty stretch, where the circle can be cut. */
function widestGapEnd(bearings: ArrayLike<number>, count: number): number {
  let widest = bearings[0]! + TURN - bearings[count - 1]!;
  let index = 0;
  for (let i = 1; i < count; i++) {
    const gap = bearings[i]! - bearings[i - 1]!;
    if (gap > widest) {
      widest = gap;
      index = i;
    }
  }
  return index;
}
