<!-- @component A number with its meaning below. -->
<script lang="ts">
  let { value, label }: { value: string; label: string } = $props();
</script>

<div class="tally">
  <strong>{value}</strong>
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
    font-size: 20px;
    font-weight: 600;
    line-height: 1.15;
    white-space: nowrap;
  }

  span {
    display: block;
    color: var(--text-soft);
    font-size: 12px;
    line-height: 1.25;
  }
</style>
