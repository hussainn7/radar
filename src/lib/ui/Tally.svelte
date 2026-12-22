<!-- @component One big friendly number with its meaning below. -->
<script lang="ts">
  let { value, label }: { value: string; label: string } = $props();
</script>

<div class="tally">
  {#key value}<strong>{value}</strong>{/key}
  <span>{label}</span>
</div>

<style>
  .tally {
    padding: 8px 6px 9px;
    border-radius: var(--radius-m);
    background: var(--panel-raised);
    text-align: center;
  }

  strong {
    display: block;
    font-size: 24px;
    font-weight: 900;
    line-height: 1.15;
    white-space: nowrap;
    animation: bump 220ms var(--pop);
  }

  span {
    display: block;
    color: var(--text-soft);
    font-size: 12.5px;
    line-height: 1.25;
  }
</style>
