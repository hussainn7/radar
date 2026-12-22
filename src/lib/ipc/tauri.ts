import { Channel, invoke } from "@tauri-apps/api/core";
import type { Backend, Bootstrap } from "../contract";
import type { EngineMessage } from "./generated/EngineMessage";
import type { Mode } from "./generated/Mode";
import type { Settings } from "./generated/Settings";
import { PROTOCOL_VERSION } from "./index";

export class TauriBackend implements Backend {
  #expected: number | null = null;
  #channel: Channel<EngineMessage> | null = null;

  async connect(
    onMessage: (message: EngineMessage) => void,
  ): Promise<Bootstrap> {
    const channel = new Channel<EngineMessage>();
    this.#channel = channel;
    channel.onmessage = (message) => {
      if (this.#channel !== channel) return;
      if (message.type === "snapshot") {
        this.#expected = message.seq + 1;
      } else if (message.seq === this.#expected) {
        this.#expected += 1;
      } else {
        // Already waiting for a snapshot when `#expected` is null.
        if (this.#expected !== null) void invoke("resync");
        this.#expected = null;
        return;
      }
      onMessage(message);
      // The native side stops sending when acknowledgements fall behind.
      void invoke("acknowledge", { seq: message.seq });
    };
    const bootstrap = await invoke<Bootstrap>("connect", { channel });
    if (bootstrap.protocolVersion !== PROTOCOL_VERSION) {
      throw new Error(
        `Protocol ${bootstrap.protocolVersion} is not supported by this interface (${PROTOCOL_VERSION}).`,
      );
    }
    return bootstrap;
  }

  async disconnect(): Promise<void> {
    this.#channel = null;
    await invoke("disconnect");
  }

  setMode(mode: Mode): Promise<void> {
    return invoke("set_mode", { mode });
  }

  startHandsOff(): Promise<void> {
    return invoke("start_hands_off");
  }

  resetHandsOff(): Promise<void> {
    return invoke("reset_hands_off");
  }

  clearHistory(): Promise<void> {
    return invoke("clear_history");
  }

  updateSettings(settings: Settings): Promise<Settings> {
    return invoke("update_settings", { settings });
  }

  importGeoDatabase(): Promise<boolean> {
    return invoke("import_geo_database");
  }

  removeGeoDatabase(): Promise<void> {
    return invoke("remove_geo_database");
  }

  appIcon(appId: string): Promise<string | null> {
    return invoke("app_icon", { appId });
  }
}
