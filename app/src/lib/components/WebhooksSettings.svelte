<script lang="ts">
  import { slide } from 'svelte/transition';
  import Icon from './Icon.svelte';
  import Button from './ui/Button.svelte';
  import IconButton from './ui/IconButton.svelte';
  import { webhookSubscriptions } from '../stores/workspace';
  import { pushToast } from '../stores/toast';
  import * as api from '../api';
  import { formatRelativeDate } from '../util';
  import { dur } from '../motion';
  import { locale, t, tn } from '../i18n';
  import type { WebhookDelivery } from '$domain';

  /**
   * Outbound webhooks: where workspace events are sent. Each endpoint is a row that reads as a destination (host first, path
   * muted), with an on/off switch, its delivery history and delete. A new endpoint shows its signing secret once, right after
   * it is created, because the server never returns it again.
   */

  let newUrl = '';
  let adding = false;
  let addError = '';
  /** The just-created hook's secret, kept only until it is dismissed. */
  let revealed: { id: string; url: string; secret: string } | null = null;
  let copied = false;

  async function addWebhook() {
    const url = newUrl.trim();
    if (!url || adding) return;
    adding = true;
    addError = '';
    try {
      const { secret, ...hook } = await api.createWebhook(url, '*');
      webhookSubscriptions.update((l) => [...l, hook]);
      revealed = { id: hook.id, url: hook.targetUrl, secret };
      copied = false;
      newUrl = '';
    } catch (err) {
      addError = err instanceof Error && err.message ? err.message : $t('settings.webhookAddFailed');
    } finally {
      adding = false;
    }
  }

  async function copySecret() {
    if (!revealed) return;
    try {
      await navigator.clipboard.writeText(revealed.secret);
      copied = true;
    } catch {
      pushToast($t('settings.webhookCopyFailed'), 'error');
    }
  }

  async function toggle(id: string, enabled: boolean) {
    try {
      const hook = await api.updateWebhook(id, { enabled });
      webhookSubscriptions.update((l) => l.map((h) => (h.id === id ? hook : h)));
    } catch (err) {
      pushToast(err instanceof Error ? err.message : $t('settings.webhookUpdateFailed'), 'error');
    }
  }

  /** The hook asked "Delete?" and is waiting for a yes. */
  let confirmingId: string | null = null;
  async function remove(id: string) {
    try {
      await api.deleteWebhook(id);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : $t('settings.webhookDeleteFailed'), 'error');
      return;
    }
    webhookSubscriptions.update((l) => l.filter((x) => x.id !== id));
    confirmingId = null;
    if (revealed?.id === id) revealed = null; // its secret is of no use now
    if (expandedId === id) expandedId = null;
    const { [id]: _removed, ...rest } = deliveriesByWebhook;
    deliveriesByWebhook = rest;
  }

  // Deliveries are unbounded over time (unlike the subscriptions, they are not part of bootstrap): fetched on first expand
  // and cached per webhook, like NotificationBell's own lazy panel.
  let expandedId: string | null = null;
  let deliveriesByWebhook: Record<string, { deliveries: WebhookDelivery[]; hasMore: boolean }> = {};
  let deliveriesLoading: Record<string, boolean> = {};
  async function toggleDeliveries(id: string) {
    if (expandedId === id) {
      expandedId = null;
      return;
    }
    expandedId = id;
    if (deliveriesByWebhook[id]) return;
    deliveriesLoading = { ...deliveriesLoading, [id]: true };
    try {
      deliveriesByWebhook = { ...deliveriesByWebhook, [id]: await api.fetchWebhookDeliveries(id) };
    } catch (err) {
      pushToast(err instanceof Error ? err.message : $t('settings.webhookDeliveriesFailed'), 'error');
      expandedId = null;
    } finally {
      deliveriesLoading = { ...deliveriesLoading, [id]: false };
    }
  }
  async function loadMore(id: string) {
    const current = deliveriesByWebhook[id];
    if (!current) return;
    try {
      const more = await api.fetchWebhookDeliveries(id, 20, current.deliveries.length);
      deliveriesByWebhook = { ...deliveriesByWebhook, [id]: { deliveries: [...current.deliveries, ...more.deliveries], hasMore: more.hasMore } };
    } catch (err) {
      pushToast(err instanceof Error ? err.message : $t('settings.webhookDeliveriesFailed'), 'error');
    }
  }

  /** Host first, then the rest muted: the part that tells endpoints apart at a glance. A value that is not a URL is shown whole. */
  function splitUrl(raw: string): { host: string; rest: string } {
    try {
      const u = new URL(raw);
      const rest = (u.pathname === '/' ? '' : u.pathname) + u.search;
      return { host: u.host, rest };
    } catch {
      return { host: raw, rest: '' };
    }
  }
  function scopeLabel(filter: unknown): string {
    if (filter === '*' || !Array.isArray(filter)) return $t('settings.webhookAllEvents');
    return $tn('settings.webhookEventCount', filter.length);
  }
</script>

{#if revealed}
  <div class="secret" role="status" in:slide={{ duration: dur(160) }}>
    <div class="secret-head">
      <Icon name="lock" size={14} />
      <strong>{$t('settings.webhookSecretTitle')}</strong>
      <span class="secret-for">{splitUrl(revealed.url).host}</span>
    </div>
    <p class="secret-hint">{$t('settings.webhookSecretHint')}</p>
    <div class="secret-row">
      <code class="secret-value">{revealed.secret}</code>
      <Button size="small" on:click={copySecret}>{copied ? $t('settings.webhookSecretCopied') : $t('settings.webhookSecretCopy')}</Button>
    </div>
    <div class="secret-actions"><Button size="small" variant="primary" on:click={() => (revealed = null)}>{$t('settings.webhookSecretDone')}</Button></div>
  </div>
{/if}

{#if $webhookSubscriptions.length}
  <ul class="hooks">
    {#each $webhookSubscriptions as hook (hook.id)}
      {@const parts = splitUrl(hook.targetUrl)}
      <li class="hook" class:off={!hook.enabled}>
        <div class="hook-row">
          <span class="dot" aria-hidden="true"></span>
          <div class="hook-body">
            <span class="hook-url" title={hook.targetUrl}><span class="host">{parts.host}</span><span class="rest">{parts.rest}</span></span>
            <span class="hook-meta">{scopeLabel(hook.eventFilter)} · {hook.enabled ? $t('settings.webhookActive') : $t('settings.webhookPaused')}</span>
          </div>
          <button
            type="button"
            class="switch"
            role="switch"
            aria-checked={hook.enabled}
            aria-label={$t('settings.webhookToggleNamed', { url: hook.targetUrl })}
            on:click={() => toggle(hook.id, !hook.enabled)}
          ><span class="knob"></span></button>
          <div class="hook-actions">
            <span class="history" class:active={expandedId === hook.id}>
              <IconButton
                name="clock"
                size={14}
                label={$t('settings.webhookHistoryButton', { url: hook.targetUrl })}
                aria-expanded={expandedId === hook.id}
                on:click={() => toggleDeliveries(hook.id)}
              />
            </span>
            {#if confirmingId === hook.id}
              <span class="confirm" role="group" aria-label={$t('common.deleteNamed', { name: hook.targetUrl })}>
                <Button size="small" variant="danger" on:click={() => remove(hook.id)}>{$t('common.delete')}</Button>
                <Button size="small" variant="ghost" on:click={() => (confirmingId = null)}>{$t('common.cancel')}</Button>
              </span>
            {:else}
              <IconButton name="trash" size={14} label={$t('common.deleteNamed', { name: hook.targetUrl })} on:click={() => (confirmingId = hook.id)} />
            {/if}
          </div>
        </div>
        {#if expandedId === hook.id}
          <div class="deliveries" transition:slide={{ duration: dur(140) }}>
            {#if deliveriesLoading[hook.id]}
              <p class="quiet">{$t('settings.webhookDeliveriesLoading')}</p>
            {:else if !deliveriesByWebhook[hook.id]?.deliveries.length}
              <p class="quiet">{$t('settings.webhookDeliveriesEmpty')}</p>
            {:else}
              <ul class="runs">
                {#each deliveriesByWebhook[hook.id].deliveries as d (d.id)}
                  <li class="run">
                    <span class="badge {d.status}">{d.status === 'success' ? $t('settings.webhookStatusSuccess') : $t('settings.webhookStatusFailure')}</span>
                    <span class="run-what">{d.eventType}{d.statusCode !== undefined ? ` · ${d.statusCode}` : ''}{d.error ? ` · ${d.error}` : ''}</span>
                    <span class="run-when">{formatRelativeDate(d.createdAt, $t, $tn, $locale)}</span>
                  </li>
                {/each}
              </ul>
              {#if deliveriesByWebhook[hook.id].hasMore}
                <button type="button" class="more" on:click={() => loadMore(hook.id)}>{$t('settings.webhookDeliveriesLoadMore')}</button>
              {/if}
            {/if}
          </div>
        {/if}
      </li>
    {/each}
  </ul>
{:else}
  <div class="empty">
    <span class="empty-icon" aria-hidden="true"><Icon name="link" size={18} /></span>
    <p class="empty-title">{$t('settings.webhooksEmptyTitle')}</p>
    <p class="empty-hint">{$t('settings.webhooksEmptyHint')}</p>
  </div>
{/if}

<form class="add" on:submit|preventDefault={addWebhook}>
  <label class="add-label" for="webhook-url">{$t('settings.webhookAddLabel')}</label>
  <div class="add-row">
    <input
      id="webhook-url"
      type="url"
      inputmode="url"
      autocomplete="off"
      spellcheck="false"
      placeholder={$t('settings.webhookUrlPlaceholder')}
      aria-invalid={addError ? 'true' : undefined}
      aria-describedby={addError ? 'webhook-url-error' : undefined}
      bind:value={newUrl}
      on:input={() => (addError = '')}
    />
    <Button type="submit" variant="primary" disabled={!newUrl.trim() || adding}>{adding ? $t('common.creating') : $t('settings.addWebhookButton')}</Button>
  </div>
  {#if addError}<p id="webhook-url-error" class="add-error" role="alert">{addError}</p>{/if}
</form>

<style>
  .hooks { list-style: none; margin: 0 0 20px; padding: 0; display: flex; flex-direction: column; gap: 8px; }
  .hook { background: var(--surface-2); border: 1px solid var(--border); border-radius: var(--r-lg); overflow: hidden; }
  .hook-row { display: flex; align-items: center; gap: 12px; padding: 12px 14px; }
  .dot { flex: 0 0 8px; width: 8px; height: 8px; border-radius: 50%; background: var(--success); }
  .hook.off .dot { background: var(--text-3); }
  .hook-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .hook-url { font-size: var(--fs-md); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .host { color: var(--text); font-weight: 600; }
  .rest { color: var(--text-3); }
  .hook.off .host { color: var(--text-2); }
  .hook-meta { font-size: var(--fs-xs); color: var(--text-3); }

  /* An on/off switch, not a checkbox: the state of the thing, not a form field. */
  .switch {
    flex: 0 0 auto; position: relative; width: 34px; height: 20px; padding: 0; border: none; border-radius: var(--r-pill);
    background: var(--border-strong); cursor: pointer; transition: background var(--dur-1) ease;
  }
  .switch[aria-checked='true'] { background: var(--primary); }
  .knob { position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: 50%; background: #fff; transition: transform var(--dur-1) ease; }
  .switch[aria-checked='true'] .knob { transform: translateX(14px); }
  .switch:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }

  .hook-actions { display: flex; align-items: center; gap: 2px; }
  .hook-actions :global(.icon-btn) { margin-left: 0; padding: 6px; }
  .history.active :global(.icon-btn) { background: var(--surface); color: var(--accent-strong); }
  .hook-actions :global(.icon-btn:hover) { background: var(--surface); color: var(--text); }
  .confirm { display: flex; align-items: center; gap: 4px; }

  .deliveries { border-top: 1px solid var(--border); padding: 8px 14px 10px; }
  .runs { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
  .run { display: flex; align-items: center; gap: 10px; padding: 6px 0; font-size: var(--fs-sm); }
  .run + .run { border-top: 1px solid var(--border); }
  .badge { flex: 0 0 auto; font-size: var(--fs-xs); font-weight: 700; text-transform: uppercase; letter-spacing: .03em; border-radius: var(--r-sm); padding: 2px 7px; }
  .badge.success { color: var(--success); background: var(--success-soft); }
  .badge.failure { color: var(--critical); background: var(--critical-soft); }
  .run-what { flex: 1; min-width: 0; color: var(--text-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .run-when { flex: 0 0 auto; font-size: var(--fs-xs); color: var(--text-3); white-space: nowrap; }
  .quiet { margin: 0; padding: 4px 0; font-size: var(--fs-sm); color: var(--text-3); }
  .more { margin-top: 4px; padding: 6px 0; font-size: var(--fs-xs); font-weight: 600; color: var(--accent-strong); background: none; border: none; cursor: pointer; }
  .more:hover { text-decoration: underline; }

  .empty { display: flex; flex-direction: column; align-items: center; text-align: center; gap: 4px; padding: 28px 16px; margin-bottom: 20px; border: 1px dashed var(--border-strong); border-radius: var(--r-lg); }
  .empty-icon { display: grid; place-items: center; width: 36px; height: 36px; border-radius: 50%; background: var(--surface-2); color: var(--text-2); margin-bottom: 6px; }
  .empty-title { margin: 0; font-size: var(--fs-md); font-weight: 600; color: var(--text); }
  .empty-hint { margin: 0; font-size: var(--fs-sm); color: var(--text-3); max-width: 360px; line-height: 1.5; }

  .secret { margin-bottom: 16px; padding: 14px; border: 1px solid var(--accent); background: var(--accent-soft); border-radius: var(--r-lg); display: flex; flex-direction: column; gap: 8px; }
  .secret-head { display: flex; align-items: center; gap: 8px; color: var(--text); font-size: var(--fs-md); }
  .secret-for { color: var(--text-3); font-size: var(--fs-sm); margin-left: auto; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .secret-hint { margin: 0; font-size: var(--fs-sm); color: var(--text-2); line-height: 1.5; }
  .secret-row { display: flex; align-items: center; gap: 8px; }
  .secret-value { flex: 1; min-width: 0; padding: 8px 10px; border-radius: var(--r-md); background: var(--surface); border: 1px solid var(--border); font-size: var(--fs-sm); overflow-wrap: anywhere; user-select: all; }
  .secret-actions { display: flex; justify-content: flex-end; }

  .add { display: flex; flex-direction: column; gap: 6px; }
  .add-label { font-size: var(--fs-xs); font-weight: 600; letter-spacing: .04em; text-transform: uppercase; color: var(--text-3); }
  .add-row { display: flex; gap: 8px; }
  .add-row input {
    flex: 1; min-width: 0; font: inherit; font-size: var(--fs-md); color: var(--text); background: var(--surface); border: 1px solid var(--border);
    border-radius: var(--r-md); padding: 8px 11px;
  }
  .add-row input:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; border-color: transparent; }
  .add-row input[aria-invalid='true'] { border-color: var(--critical); }
  .add-error { margin: 0; font-size: var(--fs-sm); color: var(--critical); }

  @media (max-width: 640px) {
    .hook-row { flex-wrap: wrap; }
    .hook-body { flex-basis: calc(100% - 28px); }
    .add-row { flex-wrap: wrap; }
    .add-row input { flex-basis: 100%; font-size: 16px; padding: 10px 12px; }
    .add-row :global(.btn) { flex: 1; justify-content: center; }
    .switch { margin-right: auto; margin-left: 20px; }
  }
</style>
