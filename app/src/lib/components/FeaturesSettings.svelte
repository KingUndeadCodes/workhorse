<script lang="ts">
  import type { WorkspaceFeatureFlags } from '$domain';
  import { setWorkspaceFeature, workspaceFeatures } from '../stores/workspace';
  import { t } from '../i18n';

  // Order is the order shown; labels/descriptions live under `featuresSettings.<flag>` in i18n.
  const FLAGS: (keyof WorkspaceFeatureFlags)[] = ['agents', 'automations', 'webhooks', 'insights', 'git'];

  let busyFlag: keyof WorkspaceFeatureFlags | null = null;
  let error = '';

  async function toggle(flag: keyof WorkspaceFeatureFlags, input: HTMLInputElement) {
    const enabled = input.checked;
    busyFlag = flag;
    error = '';
    try {
      await setWorkspaceFeature(flag, enabled);
    } catch (err) {
      // The store didn't change, so nothing re-renders the checkbox — put it back by hand.
      input.checked = !enabled;
      error = err instanceof Error ? err.message : $t('featuresSettings.failed');
    } finally {
      busyFlag = null;
    }
  }
</script>

<p class="hint">{$t('featuresSettings.hint')}</p>
{#if error}<p class="error" role="alert">{error}</p>{/if}

<div class="list">
  {#each FLAGS as flag (flag)}
    <label class="row">
      <span class="copy">
        <span class="name">{$t(`featuresSettings.${flag}.label`)}</span>
        <span class="desc">{$t(`featuresSettings.${flag}.description`)}</span>
      </span>
      <input
        type="checkbox"
        role="switch"
        checked={$workspaceFeatures[flag]}
        disabled={busyFlag === flag}
        on:change={(e) => toggle(flag, e.currentTarget)}
      />
    </label>
  {/each}
</div>

<p class="note">{$t('featuresSettings.coreNote')}</p>

<style>
  .hint { font-size: var(--fs-sm); line-height: 1.5; color: var(--text-3); margin: 0 0 16px; }
  .error { font-size: var(--fs-sm); color: var(--critical); margin: 0 0 12px; }
  .list { display: flex; flex-direction: column; background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-md); overflow: hidden; }
  .row { display: flex; align-items: center; justify-content: space-between; gap: 16px; cursor: pointer; padding: 12px 14px; }
  .row + .row { border-top: 1px solid var(--border); }
  .copy { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
  .name { font-size: var(--fs-md); font-weight: 600; color: var(--text); }
  .desc { font-size: var(--fs-sm); line-height: 1.45; color: var(--text-3); }
  input[type='checkbox'] { flex: 0 0 auto; width: 18px; height: 18px; cursor: pointer; }
  input[type='checkbox']:disabled { cursor: default; opacity: .5; }
  .note { font-size: var(--fs-xs); color: var(--text-3); margin: 16px 0 0; }

  @media (max-width: 767px) {
    .row { padding: 14px; }
    .name { font-size: var(--fs-lg); }
    .desc { font-size: var(--fs-sm); }
    input[type='checkbox'] { width: 22px; height: 22px; }
  }
</style>
