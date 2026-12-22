import type { ClockMode, Millis, PlaybackClock } from "../contract";

/** Lag the live playhead settles at: one sample. */
const LIVE_LAG_MS = 1000;
/** A longer lag means samples are missing, so there is nothing to sweep over. */
const LIVE_JUMP_MS = 2500;

export function createPlaybackClock(): PlaybackClock {
  return new Clock();
}

/**
 * - Live: the playhead sweeps through the newest second while the next sample
 *   is awaited, so arcs rise and fade smoothly. It never passes `now`, because
 *   nothing is known beyond it.
 * - Playing: stops at the end of a range. Without a range, playing forward
 *   into `now` returns to live and playing backwards stops at the start.
 * - `play` keeps the current rate, range and position where options are left
 *   out. A new range starts from its beginning (its end if the rate is
 *   negative) at rate 1 unless told otherwise. `live` clears range and rate.
 * - `tick` must also be called while paused, or the next `play` jumps.
 */
class Clock implements PlaybackClock {
  mode: ClockMode = "live";
  playhead: Millis = 0;
  rate = 1;
  range: { start: Millis; end: Millis } | null = null;
  #historyStart: Millis = 0;
  #now: Millis = 0;
  #host: number | null = null;

  sync(historyStart: Millis, now: Millis): void {
    this.#historyStart = Math.min(historyStart, now);
    this.#now = now;
    if (this.mode !== "live") {
      this.playhead = this.#clamp(this.playhead);
    } else if (
      this.playhead > now ||
      this.playhead < now - LIVE_JUMP_MS ||
      this.playhead < this.#historyStart
    ) {
      this.playhead = now;
    }
  }

  tick(hostMs: number): Millis {
    const elapsed = Math.max(0, hostMs - (this.#host ?? hostMs));
    this.#host = hostMs;
    if (this.mode === "live") {
      const lag = this.#now - this.playhead;
      const speed = Math.max(1, lag / LIVE_LAG_MS);
      this.playhead = Math.min(this.#now, this.playhead + elapsed * speed);
    } else if (this.mode === "playing") {
      this.#advance(elapsed);
    }
    return this.playhead;
  }

  pause(): void {
    this.mode = "paused";
  }

  live(): void {
    this.mode = "live";
    this.rate = 1;
    this.range = null;
    this.playhead = this.#now;
  }

  seek(at: Millis): void {
    this.mode = "paused";
    this.playhead = this.#clamp(at);
  }

  play(
    options: {
      rate?: number;
      range?: { start: Millis; end: Millis };
      from?: Millis;
    } = {},
  ): void {
    const { range, from } = options;
    if (range) {
      this.range = {
        start: Math.min(range.start, range.end),
        end: Math.max(range.start, range.end),
      };
      this.rate = 1;
    }
    if (options.rate) this.rate = options.rate;
    this.mode = "playing";

    const { start, end } = this.#bounds();
    const [first, last] = this.rate > 0 ? [start, end] : [end, start];
    if (from !== undefined) {
      this.playhead = this.#clamp(from);
    } else if (range || (this.range && this.playhead === last)) {
      this.playhead = first;
    } else {
      this.playhead = this.#clamp(this.playhead);
    }
  }

  #advance(elapsed: number): void {
    const { start, end } = this.#bounds();
    const next = this.playhead + elapsed * this.rate;
    if (this.rate < 0 && next <= start) {
      this.seek(start);
    } else if (this.rate > 0 && next >= end) {
      if (!this.range) {
        this.live();
      } else if (this.range.end <= this.#now) {
        this.seek(end);
      } else {
        // The range is still being recorded: wait for the data.
        this.playhead = end;
      }
    } else {
      this.playhead = this.#clamp(next);
    }
  }

  /** A range is kept by the engine even when older than the history window. */
  #bounds(): { start: Millis; end: Millis } {
    if (!this.range) return { start: this.#historyStart, end: this.#now };
    const end = Math.min(this.range.end, this.#now);
    return { start: Math.min(this.range.start, end), end };
  }

  #clamp(at: Millis): Millis {
    const { start, end } = this.#bounds();
    return Math.min(end, Math.max(start, at));
  }
}
