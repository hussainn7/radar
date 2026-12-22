/** What the interface needs from its host. Tests pass a fake one. */
export interface Host {
  /** Monotonic milliseconds. */
  now(): number;
  /** Calls back once before the next paint. Returns a cancel function. */
  frame(callback: (now: number) => void): () => void;
  /** Reports the preference at once and after every change. */
  watchReducedMotion(listener: (reduced: boolean) => void): () => void;
}

export const browserHost: Host = {
  now: () => performance.now(),
  frame(callback) {
    const id = requestAnimationFrame(callback);
    return () => cancelAnimationFrame(id);
  },
  watchReducedMotion(listener) {
    const query = matchMedia("(prefers-reduced-motion: reduce)");
    const report = () => listener(query.matches);
    report();
    query.addEventListener("change", report);
    return () => query.removeEventListener("change", report);
  },
};
