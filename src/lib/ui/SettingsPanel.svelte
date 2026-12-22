<script lang="ts">
  import { formatCoordinates } from "./format";
  import { scrollHint } from "./scroll";
  import type { Session } from "./session.svelte";
  import SidePanel from "./SidePanel.svelte";

  let { session }: { session: Session } = $props();

  let latitude = $state("");
  let longitude = $state("");
  let originError = $state("");
  let confirming = $state(false);
  let clearButton: HTMLElement | undefined = $state();

  const origin = $derived(session.settings.origin);
  const geo = $derived(session.status?.geo);
  const history = $derived(session.status?.history);

  function setTypedOrigin(event: SubmitEvent) {
    event.preventDefault();
    const lat = parse(latitude);
    const lon = parse(longitude);
    if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
      originError = "";
      session.setOrigin({ kind: "chosen", label: "", lat, lon });
    } else {
      originError = "Latitude is −90 to 90, longitude −180 to 180.";
    }
  }

  function parse(text: string): number {
    const cleaned = text.trim().replace(",", ".").replace("−", "-");
    return cleaned === "" ? NaN : Number(cleaned);
  }

  function setRetention(input: HTMLInputElement) {
    const days = Math.round(Number(input.value));
    const retentionDays = Math.min(30, Math.max(1, days || 1));
    input.value = String(retentionDays);
    void session.updateSettings({ retentionDays });
  }

  async function clear() {
    await session.clearHistory();
    stopConfirming();
  }

  function stopConfirming() {
    confirming = false;
    queueMicrotask(() => clearButton?.focus());
  }
</script>

<SidePanel title="Settings" onclose={() => session.closePanel()}>
  <div class="sections scroller" {@attach scrollHint}>
    <section aria-labelledby="origin">
      <h3 id="origin">Where the arcs start</h3>
      <p>
        {#if origin.kind === "neutral"}
          At a neutral point above the globe, which stands for no place.
        {:else if session.privacy}
          Where you put it. Hidden in privacy mode.
        {:else}
          Where you put it: {formatCoordinates(origin.lat, origin.lon)}.
        {/if}
        Radar never works out where you are.
      </p>
      <div class="actions">
        <button
          class="button"
          disabled={session.globeState !== "ready" || session.pickingOrigin}
          onclick={() => session.startPickingOrigin()}
        >
          {session.pickingOrigin ? "Click the globe" : "Pick on the globe"}
        </button>
        {#if origin.kind === "chosen"}
          <button
            class="link"
            onclick={() => session.setOrigin({ kind: "neutral" })}
          >
            Use the neutral point
          </button>
        {/if}
      </div>
      <form onsubmit={setTypedOrigin}>
        <label>
          Latitude
          <input
            class="field"
            bind:value={latitude}
            inputmode="decimal"
            placeholder="±90"
            autocomplete="off"
            aria-invalid={originError !== ""}
            aria-describedby="origin-error"
          />
        </label>
        <label>
          Longitude
          <input
            class="field"
            bind:value={longitude}
            inputmode="decimal"
            placeholder="±180"
            autocomplete="off"
            aria-invalid={originError !== ""}
            aria-describedby="origin-error"
          />
        </label>
        <button class="button">Set</button>
      </form>
      <p id="origin-error" class="error" role="alert">{originError}</p>
    </section>

    <section aria-labelledby="history">
      <h3 id="history">History</h3>
      <label class="check">
        <input
          class="toggle"
          type="checkbox"
          checked={session.settings.keepHistory}
          onchange={(event) =>
            session.updateSettings({
              keepHistory: event.currentTarget.checked,
            })}
        />
        Keep history on this Mac
      </label>
      <p>
        {#if !session.settings.keepHistory}
          Off: Radar forgets everything when it quits.
        {:else if history?.kind === "failed"}
          <strong>The history could not be saved.</strong>
          Reported: {session.names.detail(history.reason)}
        {:else if history?.kind === "saving"}
          Saving history in a file on this Mac, never sent anywhere.
        {:else}
          Nothing is being saved at the moment.
        {/if}
        {#if session.settings.keepHistory}
          Turning this off deletes the saved files.
        {/if}
      </p>
      {#if session.settings.keepHistory}
        <label class="days">
          Delete after
          <input
            class="field"
            type="number"
            min="1"
            max="30"
            value={session.settings.retentionDays}
            onchange={(event) => setRetention(event.currentTarget)}
          />
          days
        </label>
      {/if}
      <div class="actions">
        {#if confirming}
          <span>Forget everything seen so far?</span>
          <button
            class="button"
            disabled={session.busy !== null}
            onclick={clear}
          >
            Clear
          </button>
          <!-- svelte-ignore a11y_autofocus (the safe answer to a question just asked) -->
          <button class="link" autofocus onclick={stopConfirming}>Keep</button>
        {:else}
          <button
            class="button"
            bind:this={clearButton}
            onclick={() => (confirming = true)}
          >
            Clear history…
          </button>
        {/if}
      </div>
    </section>

    <section aria-labelledby="database">
      <h3 id="database">Map data</h3>
      {#if geo?.kind === "ready"}
        <p>
          {geo.name}{geo.built ? `, built ${geo.built}` : ""}. Tells which
          country an address belongs to, without asking the internet.
        </p>
        {#if geo.attribution}
          <p class="attribution selectable">{geo.attribution}</p>
        {/if}
      {:else if geo?.kind === "failed"}
        <p>
          It could not be read, so nothing can be placed on the globe. Reported:
          {session.names.detail(geo.reason)}
        </p>
      {:else}
        <p>
          None installed. Every address is listed, but none can be placed on the
          globe.
        </p>
      {/if}
      <div class="actions">
        <button
          class="button"
          disabled={session.busy !== null}
          onclick={() => session.importGeoDatabase()}
        >
          Import…
        </button>
        {#if geo?.kind === "ready" && geo.imported}
          <button
            class="link"
            disabled={session.busy !== null}
            onclick={() => session.removeGeoDatabase()}
          >
            Remove
          </button>
        {/if}
      </div>
    </section>

    {#if session.appVersion}
      <p class="version">Radar {session.appVersion}</p>
    {/if}
  </div>
</SidePanel>

<style>
  section {
    margin-bottom: 10px;
    padding: 12px;
    border-radius: var(--radius-m);
    background: var(--panel-raised);
  }

  section .button {
    --face: var(--panel);
  }

  h3 {
    font-size: 16px;
  }

  p {
    padding-top: 4px;
    color: var(--text-soft);
    font-size: 13px;
  }

  strong {
    color: var(--notice);
  }

  .attribution,
  .version {
    font-size: 12px;
  }

  .error {
    padding: 0;
    color: var(--notice);
    font-weight: 550;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px 14px;
    padding: 12px 0 3px;
  }

  form {
    display: grid;
    grid-template-columns: 1fr 1fr auto;
    gap: 8px;
    align-items: end;
    padding: 10px 0 3px;
  }

  form label {
    color: var(--text-soft);
    font-size: 12px;
  }

  .field {
    display: block;
    color: var(--text);
    font-size: 13px;
  }

  .check {
    display: flex;
    flex-direction: row-reverse;
    align-items: center;
    justify-content: space-between;
    padding-top: 8px;
    font-weight: 550;
  }

  .toggle {
    appearance: none;
    position: relative;
    width: 46px;
    height: 28px;
    border-radius: 14px;
    background: var(--panel-sunken);
    transition: background-color var(--quick);
  }

  .toggle::before {
    content: "";
    position: absolute;
    top: 4px;
    left: 4px;
    width: 20px;
    height: 20px;
    border-radius: 50%;
    background: var(--text-soft);
    transition: transform var(--quick);
  }

  .toggle:checked {
    background: var(--live);
  }

  .toggle:checked::before {
    background: var(--ink);
    transform: translateX(18px);
  }

  .toggle:focus-visible {
    border-radius: 14px;
  }

  .days {
    display: flex;
    align-items: center;
    gap: 8px;
    padding-top: 8px;
  }

  .days .field {
    width: 64px;
    text-align: center;
  }
</style>
