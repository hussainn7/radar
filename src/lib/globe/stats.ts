export interface FrameTimes {
  frames: number;
  p50: number;
  p95: number;
  p99: number;
  max: number;
}

/** Real intervals between consecutive frames. Pauses are not intervals. */
export class FrameRecorder {
  private readonly samples: Float64Array;
  private count = 0;
  private previous: number | null = null;

  constructor(capacity = 4096) {
    this.samples = new Float64Array(capacity);
  }

  record(timestamp: number): void {
    if (this.previous !== null) {
      this.samples[this.count % this.samples.length] =
        timestamp - this.previous;
      this.count++;
    }
    this.previous = timestamp;
  }

  /** The next frame starts a new run, so the idle time does not count. */
  pause(): void {
    this.previous = null;
  }

  /** Percentiles since the last call, over the newest `capacity` frames. */
  take(): FrameTimes {
    const sorted = this.samples
      .slice(0, Math.min(this.count, this.samples.length))
      .sort();
    const frames = this.count;
    this.count = 0;
    return {
      frames,
      p50: percentile(sorted, 0.5),
      p95: percentile(sorted, 0.95),
      p99: percentile(sorted, 0.99),
      max: sorted.at(-1) ?? 0,
    };
  }
}

/** Nearest rank. `sorted` is ascending. */
export function percentile(sorted: ArrayLike<number>, rank: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.ceil(rank * sorted.length) - 1;
  return sorted[Math.max(0, index)] ?? 0;
}
