<!-- @component When a company was first seen, and which app made contact. -->
<script lang="ts">
  import type { Millis, NameBook } from "../contract";
  import type { Picture } from "../logos";
  import Mark from "../logos/Mark.svelte";
  import type { FirstContact } from "./derive";
  import { clock } from "./format";

  interface Props {
    contacts: readonly FirstContact[];
    limit: number;
    names: NameBook;
    picture: (appId: string) => Picture;
    companyPicture: (name: string) => Picture;
    today: Millis;
  }

  let { contacts, limit, names, picture, companyPicture, today }: Props =
    $props();
</script>

<ol>
  {#each contacts.slice(0, limit) as { company, appId, at } (company)}
    <li>
      <Mark picture={companyPicture(company)} size={24} />
      <span class="name">{names.company(company)}</span>
      <Mark picture={picture(appId)} size={16} />
      <span class="app">{names.app(appId)}</span>
      <time>{clock(at, today)}</time>
    </li>
  {/each}
</ol>

<style>
  ol {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  li {
    display: grid;
    grid-template-columns: 24px minmax(0, 1fr) 16px minmax(0, 0.7fr) auto;
    column-gap: 8px;
    align-items: center;
    min-height: 37px;
  }

  .name,
  .app {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .name {
    padding-left: 2px;
    font-weight: 500;
  }

  .app,
  time {
    color: var(--text-soft);
    font-size: 12px;
  }

  time {
    font-variant-numeric: tabular-nums;
  }
</style>
