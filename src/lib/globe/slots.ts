/**
 * Gives each key a stable instance index for as long as it keeps appearing, and
 * reuses the indices of those that stop. Allocates only when it grows.
 *
 *   table.begin(); for (…) table.claim(id); table.sweep(onFree);
 */
export class SlotTable {
  private readonly byKey = new Map<string, number>();
  private readonly free: number[] = [];
  private readonly keys: (string | null)[] = [];
  private readonly seen: number[] = [];
  private pass = 0;
  private top = 0;

  /** Number of keys in use. */
  get size(): number {
    return this.byKey.size;
  }

  /** One past the highest index in use: how many instances to draw. */
  get high(): number {
    return this.top;
  }

  indexOf(key: string): number | undefined {
    return this.byKey.get(key);
  }

  keyAt(index: number): string | null {
    return this.keys[index] ?? null;
  }

  begin(): void {
    this.pass++;
  }

  claim(key: string): number {
    let index = this.byKey.get(key);
    if (index === undefined) {
      index = this.free.pop() ?? this.keys.length;
      this.keys[index] = key;
      this.byKey.set(key, index);
      if (index >= this.top) this.top = index + 1;
    }
    this.seen[index] = this.pass;
    return index;
  }

  /** Frees every key not claimed since `begin`. */
  sweep(onFree: (index: number) => void): void {
    for (let index = 0; index < this.top; index++) {
      const key = this.keys[index];
      if (key == null || this.seen[index] === this.pass) continue;
      this.keys[index] = null;
      this.byKey.delete(key);
      this.free.push(index);
      onFree(index);
    }
    while (this.top > 0 && this.keys[this.top - 1] == null) this.top--;
  }
}
