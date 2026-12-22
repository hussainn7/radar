import type { Backend, Bootstrap } from "../contract";
import type { EngineMessage } from "./generated/EngineMessage";
import type { HandsOff } from "./generated/HandsOff";
import type { Settings } from "./generated/Settings";
import { PROTOCOL_VERSION } from "./index";

/**
 * Development only: replays `fixtures/demo-messages.json` once, one message
 * per second (`?fixture&speed=10` for faster). The recording already contains
 * a Hands Off run, so the buttons for it do nothing here.
 */
export class FixtureBackend implements Backend {
  #timer: ReturnType<typeof setInterval> | undefined;
  #settings: Settings = {
    origin: { kind: "neutral" },
    keepHistory: false,
    retentionDays: 7,
  };

  async connect(
    onMessage: (message: EngineMessage) => void,
  ): Promise<Bootstrap> {
    const file = await import("../../../fixtures/demo-messages.json");
    const messages = file.default as unknown as EngineMessage[];
    const speed =
      Number(new URLSearchParams(location.search).get("speed") ?? 1) || 1;
    let next = 0;
    const send = () => {
      const message = messages[next];
      if (!message) return clearInterval(this.#timer);
      next += 1;
      onMessage(message);
      const started = (message as { handsOff?: HandsOff | null }).handsOff;
      if (started?.state === "running" && message.type === "delta") send();
    };
    queueMicrotask(send);
    this.#timer = setInterval(send, 1000 / speed);
    return {
      protocolVersion: PROTOCOL_VERSION,
      appVersion: "dev",
      settings: this.#settings,
    };
  }

  async disconnect(): Promise<void> {
    clearInterval(this.#timer);
  }

  async setMode(): Promise<void> {}
  async startHandsOff(): Promise<void> {}
  async resetHandsOff(): Promise<void> {}
  async clearHistory(): Promise<void> {}

  async updateSettings(settings: Settings): Promise<Settings> {
    this.#settings = settings;
    return settings;
  }

  async importGeoDatabase(): Promise<boolean> {
    return false;
  }

  async removeGeoDatabase(): Promise<void> {}

  async appIcon(): Promise<string | null> {
    return null;
  }
}
