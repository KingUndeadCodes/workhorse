<script lang="ts">
  // Chips for the chosen labels plus a "+ Add" menu to toggle any workspace label: a popover on desktop, a bottom sheet on a phone.
  // Used by the issue drawer (saves each change) and the New Issue modal (collects them until Create).
  import Icon from './Icon.svelte';
  import BottomSheet from './BottomSheet.svelte';
  import Popover from './ui/Popover.svelte';
  import { isMobile } from '../stores/viewport';
  import { labels } from '../stores/workspace';
  import { latestList, pendingLists, saveList } from '../stores/pendingLists';
  import { goToNewLabel } from '../actions/quickCreate';
  import { labelChipStyle } from '../util';
  import { t } from '../i18n';

  export let selectedIds: string[] = [];
  /** Saves a new choice. One that takes a while must return its promise, so that saves are sent one at a time. */
  export let onChange: (ids: string[]) => unknown;
  /** Names what is being saved, for choices saved as they are made, so a save under way outlives this picker. See pendingLists. */
  export let saveKey: string | undefined = undefined;
  /** Called just before jumping to Settings to create a label, so a modal this sits in can close first. */
  export let onManage: () => void = () => {};

  let open = false;
  const ownKey = `picker:${Math.random().toString(36).slice(2, 10)}`;
  $: key = saveKey ?? ownKey;
  $: ticked = $pendingLists[key] ?? selectedIds;
  $: chosen = ticked.map((id) => $labels.find((l) => l.id === id)).filter((l): l is NonNullable<typeof l> => !!l);

  function manage() {
    open = false;
    onManage();
    goToNewLabel();
  }

  function toggle(id: string) {
    const current = latestList(key, selectedIds);
    saveList(key, current.includes(id) ? current.filter((v) => v !== id) : [...current, id], onChange);
  }
</script>

<div class="label-control">
  {#each chosen as l (l.id)}
    <span class="chip" style={labelChipStyle(l.color)}>
      <span class="dot"></span>{l.name}
      <button type="button" class="chip-remove" aria-label={$t('common.removeNamed', { name: l.name })} on:click={() => toggle(l.id)}><Icon name="x" size={10} /></button>
    </span>
  {/each}
  {#if $isMobile}
    <button type="button" class="add" on:click={() => (open = true)}>{$t('issueDrawer.addChip')}</button>
    <BottomSheet {open} title={$t('issueDrawer.labelsLabel')} onClose={() => (open = false)}>
      <div class="sheet-list">
        {#each $labels as l (l.id)}
          <label class="option sheet">
            <input type="checkbox" checked={ticked.includes(l.id)} on:change={() => toggle(l.id)} />
            <span class="dot" style={labelChipStyle(l.color)}></span>{l.name}
          </label>
        {:else}
          <div class="empty">
            <p>{$t('labelPicker.empty')}</p>
            <button type="button" class="manage" on:click={manage}>{$t('labelPicker.create')}</button>
          </div>
        {/each}
      </div>
    </BottomSheet>
  {:else}
    <Popover bind:open label={$t('issueDrawer.labelsLabel')} fixed>
      <button slot="trigger" type="button" class="add" data-popover-trigger aria-expanded={open} on:click={() => (open = !open)}>{$t('issueDrawer.addChip')}</button>
      <div class="list">
        {#each $labels as l (l.id)}
          <label class="option">
            <input type="checkbox" checked={ticked.includes(l.id)} on:change={() => toggle(l.id)} />
            <span class="dot" style={labelChipStyle(l.color)}></span>{l.name}
          </label>
        {:else}
          <div class="empty">
            <p>{$t('labelPicker.empty')}</p>
            <button type="button" class="manage" on:click={manage}>{$t('labelPicker.create')}</button>
          </div>
        {/each}
      </div>
    </Popover>
  {/if}
</div>

<style>
  .label-control { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
  .chip {
    display: inline-flex; align-items: center; gap: 5px; font-size: var(--fs-sm); color: var(--text);
    background: color-mix(in srgb, var(--label) 16%, var(--surface)); border: 1px solid color-mix(in srgb, var(--label) 42%, var(--border)); border-radius: var(--r-pill); padding: 2px 8px;
  }
  .dot { width: 8px; height: 8px; border-radius: var(--r-sm); flex: 0 0 8px; background: var(--label); }
  .chip-remove { display: flex; align-items: center; justify-content: center; background: none; border: none; color: var(--text-3); cursor: pointer; padding: 0; }
  .chip-remove:hover { color: var(--text); }
  .add {
    font: inherit; font-size: var(--fs-sm); color: var(--text-2); background: none; border: 1px dashed var(--border-strong);
    border-radius: var(--r-pill); padding: 2px 10px; cursor: pointer;
  }
  .add:hover { color: var(--text); border-color: var(--text-3); }
  .list, .sheet-list { display: flex; flex-direction: column; min-width: 180px; max-height: 260px; overflow-y: auto; }
  .option { display: flex; align-items: center; gap: 8px; font-size: var(--fs-sm); color: var(--text); padding: 5px 6px; border-radius: var(--r-sm); cursor: pointer; }
  .option:hover { background: var(--surface-2); }
  .empty { display: flex; flex-direction: column; align-items: flex-start; gap: 6px; padding: 8px; }
  .empty p { margin: 0; font-size: var(--fs-sm); color: var(--text-3); }
  .manage { font: inherit; font-size: var(--fs-sm); font-weight: 600; color: var(--accent-strong); background: none; border: none; padding: 0; cursor: pointer; }
  .manage:hover { text-decoration: underline; }
  @media (max-width: 767px) { .empty p, .manage { font-size: var(--fs-lg); } .empty { padding: 14px 8px; gap: 10px; } }
  .option.sheet { padding: 11px 8px; font-size: var(--fs-lg); }
  .option.sheet input { width: 18px; height: 18px; }
</style>
