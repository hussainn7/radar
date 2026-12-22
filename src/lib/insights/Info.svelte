<!-- @component A question mark that explains what is next to it. -->
<script lang="ts">
  interface Props {
    /** What is explained. */
    subject: string;
    text: string;
  }

  let { subject, text }: Props = $props();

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
<span bind:this={root} {onkeydown} {onfocusout}>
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
    width: 16px;
    height: 16px;
    border-radius: 50%;
    background: var(--panel-raised);
    color: var(--text-soft);
    font-size: 11px;
    font-weight: 600;
    line-height: 1;
  }

  /* Easier to hit than it looks. */
  button::after {
    position: absolute;
    width: 28px;
    height: 28px;
    content: "";
  }

  button:hover,
  button[aria-expanded="true"] {
    background: var(--text);
    color: var(--ink);
  }

  button:focus-visible {
    border-radius: 50%;
  }

  /* Placed by the heading around it, across its whole width. */
  .bubble {
    position: absolute;
    top: calc(100% + 6px);
    left: 0;
    right: 0;
    z-index: 3;
    max-width: 420px;
    padding: 9px 12px;
    border: 1px solid var(--line);
    border-radius: var(--radius-m);
    background: var(--panel-raised);
    box-shadow: 0 8px 24px rgb(0 0 0 / 0.4);
    font-size: 12px;
    font-weight: 400;
    line-height: 1.4;
    text-align: left;
  }

  .bubble:empty {
    display: none;
  }
</style>
