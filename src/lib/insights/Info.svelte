<!-- @component A question mark that explains a number in one sentence. -->
<script lang="ts">
  interface Props {
    /** What is explained. */
    subject: string;
    text: string;
    /** On a sticker the button takes the colour of its text. */
    plain?: boolean;
  }

  let { subject, text, plain = false }: Props = $props();

  const id = $props.id();
  let open = $state(false);
  let root: HTMLElement;

  function onkeydown(event: KeyboardEvent) {
    if (event.key !== "Escape" || !open) return;
    // Closes the bubble only, not the panel around it.
    event.stopPropagation();
    open = false;
  }

  function onfocusout(event: FocusEvent) {
    if (!root.contains(event.relatedTarget as Node | null)) open = false;
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<span class={{ plain }} bind:this={root} {onkeydown} {onfocusout}>
  <button
    type="button"
    aria-label="About “{subject}”"
    aria-expanded={open}
    aria-controls={id}
    onclick={() => (open = !open)}
  >
    ?
  </button>
  <span class="bubble" {id} role="status">{open ? text : ""}</span>
</span>

<style>
  button {
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: var(--panel-raised);
    color: var(--text-soft);
    font: 800 14px/1 var(--font);
    cursor: pointer;
  }

  button:hover,
  button[aria-expanded="true"] {
    background: var(--text);
    color: var(--ink);
  }

  .plain button {
    background: rgb(14 15 54 / 0.12);
    color: var(--ink);
  }

  .plain button:hover,
  .plain button[aria-expanded="true"] {
    background: var(--ink);
    color: var(--text);
  }

  button:focus-visible {
    outline: 3px solid var(--text);
    outline-offset: 2px;
  }

  .plain button:focus-visible {
    outline-color: var(--ink);
  }

  /* Placed by the block or sticker around it, across its whole width. */
  .bubble {
    position: absolute;
    top: calc(100% + 8px);
    left: 0;
    right: 0;
    z-index: 3;
    padding: 10px 14px;
    border-radius: var(--radius-m);
    background: var(--text);
    color: var(--ink);
    font: 600 13px/1.4 var(--font);
    text-align: left;
  }

  .bubble:empty {
    display: none;
  }
</style>
