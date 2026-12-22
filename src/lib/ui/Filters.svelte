<script lang="ts">
  import type { Direction } from "../ipc/generated/Direction";
  import type { ScopeChoice } from "./filters";
  import Glyph from "./Glyph.svelte";
  import Segmented from "./Segmented.svelte";
  import type { ColorBy, Session } from "./session.svelte";

  interface Props {
    session: Session;
    search?: HTMLInputElement | undefined;
  }

  let { session, search = $bindable() }: Props = $props();

  const scopes: ReadonlyArray<[ScopeChoice, string]> = [
    ["all", "Everywhere"],
    ["public", "The internet"],
    ["private", "Local network"],
    ["local", "Inside this Mac"],
    ["unmapped", "Not on the globe"],
  ];
  const directions: ReadonlyArray<[Direction | "any", string]> = [
    ["any", "Called by anyone"],
    ["outgoing", "Your Mac called out"],
    ["incoming", "Someone called in"],
    ["unknown", "Who called is unknown"],
  ];
  const COLOR_BY: ReadonlyArray<readonly [ColorBy, string]> = [
    ["app", "App"],
    ["direction", "Direction"],
  ];
  const narrowed = $derived(
    session.scope !== "all" || session.direction !== null,
  );
  let opened = $state(false);
  // A filter in use is never out of sight.
  const open = $derived(opened || narrowed);

  function handleKey(event: KeyboardEvent) {
    if (event.key !== "Escape") return;
    event.preventDefault();
    if (session.query) session.setQuery("");
    else search?.blur();
  }

  function toggle() {
    opened = !open;
    if (opened) return;
    session.setScope("all");
    session.setDirection(null);
  }

  function chooseDirection(value: string) {
    session.setDirection(value === "any" ? null : (value as Direction));
  }
</script>

<search>
  <div class="row">
    <label>
      <Glyph name="search" />
      <input
        class="field"
        type="text"
        bind:this={search}
        value={session.query}
        placeholder={session.privacy
          ? "Off while hidden"
          : "Find an app, company or place"}
        aria-label="Search"
        aria-keyshortcuts="/"
        title="App, company, place, address, port or program (/)"
        autocomplete="off"
        autocorrect="off"
        spellcheck="false"
        disabled={session.privacy}
        oninput={(event) => session.setQuery(event.currentTarget.value)}
        onkeydown={handleKey}
      />
    </label>
    <button
      class="button round"
      aria-label="Filters"
      title={narrowed ? "Remove these filters" : "Filters"}
      aria-expanded={open}
      onclick={toggle}
    >
      <Glyph name="filter" />
    </button>
  </div>
  {#if open}
    <div class="selects">
      <select
        class="field"
        aria-label="Where"
        value={session.scope}
        onchange={(event) =>
          session.setScope(event.currentTarget.value as ScopeChoice)}
      >
        {#each scopes as [value, text] (value)}
          <option {value}>{text}</option>
        {/each}
      </select>
      <select
        class="field"
        aria-label="Who called"
        value={session.direction ?? "any"}
        onchange={(event) => chooseDirection(event.currentTarget.value)}
      >
        {#each directions as [value, text] (value)}
          <option {value}>{text}</option>
        {/each}
      </select>
      <div class="colors">
        <span>Colour by</span>
        <Segmented
          label="Colour by"
          options={COLOR_BY}
          value={session.colorBy}
          onchange={(value) => (session.colorBy = value)}
        />
      </div>
    </div>
  {/if}
</search>

<style>
  search {
    display: block;
    padding-bottom: 8px;
  }

  .row {
    display: flex;
    gap: 8px;
  }

  label {
    position: relative;
    flex: 1;
  }

  label :global(svg) {
    position: absolute;
    top: 8px;
    left: 10px;
    width: 18px;
    height: 18px;
    color: var(--text-soft);
  }

  input {
    padding-left: 34px;
  }

  .selects {
    display: grid;
    gap: 6px;
    padding-top: 8px;
  }

  select {
    appearance: none;
    font-weight: 550;
  }

  .colors {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding-left: 2px;
    color: var(--text-soft);
    font-size: 12px;
  }

  option {
    background: var(--panel-sunken);
    color: var(--text);
  }
</style>
