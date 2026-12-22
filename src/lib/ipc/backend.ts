import type { Backend } from "../contract";

/** The error code thrown when the page runs outside the app. */
export class NotInApp extends Error {
  constructor() {
    super("Radar's native side is not available. Open the Radar app.");
  }
}

/**
 * Picks the backend. Recorded demo messages are reachable only from the
 * development server with `?fixture`; a build has no such path, so the app
 * can never show synthetic data as live.
 */
export async function createBackend(): Promise<Backend> {
  if ("__TAURI_INTERNALS__" in window) {
    const { TauriBackend } = await import("./tauri");
    return new TauriBackend();
  }
  if (
    import.meta.env.DEV &&
    new URLSearchParams(location.search).has("fixture")
  ) {
    const { FixtureBackend } = await import("./fixture");
    return new FixtureBackend();
  }
  throw new NotInApp();
}
