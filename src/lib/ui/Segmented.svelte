<!-- @component A choice between a few options, as radio buttons in one pill. -->
<script lang="ts" generics="Value extends string | number">
  interface Props {
    label: string;
    options: ReadonlyArray<readonly [value: Value, text: string]>;
    value: Value;
    onchange: (value: Value) => void;
  }

  let { label, options, value, onchange }: Props = $props();

  const group = $props.id();
</script>

<div class="segmented" role="radiogroup" aria-label={label}>
  {#each options as [option, text] (option)}
    <label class={{ chosen: option === value }}>
      <input
        class="visually-hidden"
        type="radio"
        name={group}
        value={option}
        checked={option === value}
        onchange={() => onchange(option)}
      />
      {text}
    </label>
  {/each}
</div>

<style>
  .segmented {
    display: inline-flex;
    padding: 3px;
    border-radius: 15px;
    background: var(--panel-sunken);
  }

  label {
    position: relative;
    padding: 2px 10px;
    border-radius: 12px;
    color: var(--text-soft);
    font-size: 12.5px;
    font-weight: 700;
    white-space: nowrap;
    transition:
      background-color var(--quick),
      color var(--quick);
  }

  label:hover {
    color: var(--text);
  }

  .chosen {
    background: var(--text);
  }

  .chosen,
  .chosen:hover {
    color: var(--ink);
  }

  label:has(:focus-visible) {
    outline: var(--stroke) solid var(--text);
    outline-offset: 2px;
  }
</style>
