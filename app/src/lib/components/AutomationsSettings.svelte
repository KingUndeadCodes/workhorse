<script lang="ts">
  import { fade, fly } from 'svelte/transition';
  import Icon from './Icon.svelte';
  import Button from './ui/Button.svelte';
  import IconButton from './ui/IconButton.svelte';
  import { automationRules, fieldDefinitions, issueTypes, labels, users, workflow } from '../stores/workspace';
  import { pushToast } from '../stores/toast';
  import * as api from '../api';
  import { describeAutomationAction, splitHumansAndAgents } from '../util';
  import { dur } from '../motion';
  import { t } from '../i18n';
  import type { AutomationAction, AutomationCondition, AutomationRule, EventType, FilterOp } from '$domain';

  /**
   * Automation rules, read as sentences ("When a comment is added, if priority is highest, then assign Sam") with a
   * collapsed builder for new ones. A rule is a trigger (When), optional conditions (If) and one or more actions (Then).
   */

  const TRIGGERS: EventType[] = [
    'issue.created', 'issue.statusChanged', 'issue.resolved', 'issue.reopened', 'issue.assigneesChanged',
    'issue.priorityChanged', 'issue.labelsChanged', 'issue.dueDateChanged', 'comment.created', 'comment.mentioned', 'issue.updated',
  ];
  const CONDITION_FIELDS = ['statusId', 'priority', 'issueTypeId', 'assigneeIds', 'labelIds'];
  const FILTER_OPS: FilterOp[] = ['=', '!=', 'in', 'notIn', '>', '<', 'contains', 'isEmpty'];
  const OP_KEYS: Record<FilterOp, string> = { '=': 'eq', '!=': 'ne', in: 'in', notIn: 'notIn', '>': 'gt', '<': 'lt', contains: 'contains', isEmpty: 'isEmpty' };
  const ACTION_TYPES: AutomationAction['type'][] = ['transitionStatus', 'assignTo', 'addComment', 'setField', 'readRepoFile', 'writeRepoFile'];

  /** A condition/action mid-edit — string-valued so plain inputs work; converted to the domain's typed shape on save. */
  interface DraftCondition { field: string; op: FilterOp; value: string }
  interface DraftAction {
    type: AutomationAction['type'];
    toStatusId: string; userId: string; body: string; fieldId: string; value: string;
    path: string; content: string; branchName: string; commitMessage: string;
  }
  const blankAction = (): DraftAction => ({ type: 'addComment', toStatusId: '', userId: '', body: '', fieldId: '', value: '', path: '', content: '', branchName: '', commitMessage: '' });

  let creating = false;
  let saving = false;
  let name = '';
  let trigger: EventType = 'issue.created';
  let conditions: DraftCondition[] = [];
  let actions: DraftAction[] = [blankAction()];

  $: ({ humans: assignableUsers } = splitHumansAndAgents($users));
  $: statusName = (id: string) => $workflow?.statuses.find((s) => s.id === id)?.name ?? id;

  // ---- Reading a rule ----
  function triggerText(rule: AutomationRule): string {
    if (!Array.isArray(rule.eventFilter) || rule.eventFilter.length === 0) return $t('automations.anyEvent');
    return rule.eventFilter.map((e) => $t(`automations.trigger.${e}`)).join(` ${$t('automations.or')} `);
  }

  /** A condition's value in words: ids become names (a status, person, label or type), lists join with commas. */
  function valueText(field: string, value: unknown): string {
    const one = (v: unknown): string => {
      const id = String(v);
      if (field === 'statusId') return statusName(id);
      if (field === 'priority') return $t(`common.priority.${id}`);
      if (field === 'issueTypeId') return $issueTypes.find((x) => x.id === id)?.name ?? id;
      if (field === 'assigneeIds') return $users.find((u) => u.id === id)?.displayName ?? id;
      if (field === 'labelIds') return $labels.find((l) => l.id === id)?.name ?? id;
      return id;
    };
    return Array.isArray(value) ? value.map(one).join(', ') : one(value);
  }

  function conditionText(c: AutomationCondition): string {
    const field = CONDITION_FIELDS.includes(c.field) ? $t(`automations.field.${c.field}`) : c.field;
    const op = $t(`automations.op.${OP_KEYS[c.op]}`);
    return c.op === 'isEmpty' ? `${field} ${op}` : `${field} ${op} ${valueText(c.field, c.value)}`;
  }

  const describe = (a: AutomationAction) => describeAutomationAction(a, { workflow: $workflow, users: $users, fieldDefinitions: $fieldDefinitions }, $t);

  // ---- Building a rule ----
  interface Template { id: string; trigger: EventType; conditions: DraftCondition[]; actions: Partial<DraftAction>[] }
  const TEMPLATES: Template[] = [
    { id: 'welcome', trigger: 'issue.created', conditions: [], actions: [{ type: 'addComment', body: 'automations.templates.welcome.body' }] },
    { id: 'reopened', trigger: 'issue.reopened', conditions: [], actions: [{ type: 'addComment', body: 'automations.templates.reopened.body' }] },
    { id: 'urgent', trigger: 'issue.priorityChanged', conditions: [{ field: 'priority', op: '=', value: 'highest' }], actions: [{ type: 'assignTo' }] },
  ];

  function startNew() {
    creating = true;
    name = '';
    trigger = 'issue.created';
    conditions = [];
    actions = [blankAction()];
  }

  function useTemplate(tpl: Template) {
    name = $t(`automations.templates.${tpl.id}.name`);
    trigger = tpl.trigger;
    conditions = tpl.conditions.map((c) => ({ ...c }));
    actions = tpl.actions.map((a) => ({ ...blankAction(), ...a, body: a.body ? $t(a.body) : '' }));
  }

  function actionIsComplete(a: DraftAction): boolean {
    switch (a.type) {
      case 'transitionStatus': return !!a.toStatusId;
      case 'assignTo': return !!a.userId;
      case 'addComment': return !!a.body.trim();
      case 'setField': return !!a.fieldId && !!a.value.trim();
      case 'readRepoFile': return !!a.path.trim();
      case 'writeRepoFile': return !!a.path.trim() && !!a.content.trim() && !!a.branchName.trim();
    }
  }
  const conditionIsComplete = (c: DraftCondition) => c.op === 'isEmpty' || !!c.value.trim();
  $: canSave = !!name.trim() && actions.length > 0 && actions.every(actionIsComplete) && conditions.every(conditionIsComplete) && !saving;

  function toCondition(c: DraftCondition): AutomationCondition {
    if (c.op === 'isEmpty') return { field: c.field, op: c.op, value: undefined };
    if (c.op === 'in' || c.op === 'notIn') return { field: c.field, op: c.op, value: c.value.split(',').map((s) => s.trim()).filter(Boolean) };
    if (c.op === '>' || c.op === '<') return { field: c.field, op: c.op, value: Number(c.value) };
    return { field: c.field, op: c.op, value: c.value };
  }

  function toAction(a: DraftAction): AutomationAction {
    switch (a.type) {
      case 'transitionStatus': return { type: 'transitionStatus', toStatusId: a.toStatusId };
      case 'assignTo': return { type: 'assignTo', userId: a.userId };
      case 'addComment': return { type: 'addComment', body: a.body.trim() };
      case 'setField': return { type: 'setField', fieldId: a.fieldId, value: a.value };
      case 'readRepoFile': return { type: 'readRepoFile', path: a.path.trim() };
      case 'writeRepoFile':
        return { type: 'writeRepoFile', path: a.path.trim(), content: a.content, branchName: a.branchName.trim(), commitMessage: a.commitMessage.trim() || undefined };
    }
  }

  const fail = (err: unknown) => pushToast(err instanceof Error ? err.message : String(err), 'error');

  async function save() {
    if (!canSave) return;
    saving = true;
    try {
      const rule = await api.createAutomationRule({
        name: name.trim(), projectId: null, enabled: true, eventFilter: [trigger],
        conditions: conditions.map(toCondition), actions: actions.map(toAction),
      });
      automationRules.update((l) => [...l, rule]);
      creating = false;
    } catch (err) {
      fail(err);
    } finally {
      saving = false;
    }
  }

  async function toggle(id: string, input: HTMLInputElement) {
    const enabled = input.checked;
    try {
      const rule = await api.updateAutomationRule(id, { enabled });
      automationRules.update((l) => l.map((r) => (r.id === id ? rule : r)));
    } catch (err) {
      fail(err);
      input.checked = !enabled; // the rule didn't change, so Svelte won't reset the box: put the switch back to what the rule really is
    }
  }

  async function remove(id: string) {
    try {
      await api.deleteAutomationRule(id);
      automationRules.update((l) => l.filter((x) => x.id !== id));
    } catch (err) {
      fail(err);
    }
  }
</script>

<div class="automations">
  {#if !creating}
    <div class="bar">
      <Button variant="primary" size="small" on:click={startNew}><Icon name="plus" size={12} />{$t('automations.newRule')}</Button>
    </div>
  {/if}

  {#if creating}
    <form class="builder" on:submit|preventDefault={save} transition:fly={{ y: -8, duration: dur(160) }}>
      <div class="builder-head">
        <h3>{$t('automations.newRule')}</h3>
        <IconButton name="x" size={14} label={$t('common.cancel')} on:click={() => (creating = false)} />
      </div>

      <div class="templates">
        <span class="step-label">{$t('automations.startFrom')}</span>
        <div class="template-list">
          {#each TEMPLATES as tpl (tpl.id)}
            <button type="button" class="template" on:click={() => useTemplate(tpl)}>
              <span class="template-name">{$t(`automations.templates.${tpl.id}.name`)}</span>
              <span class="template-hint">{$t(`automations.templates.${tpl.id}.hint`)}</span>
            </button>
          {/each}
        </div>
      </div>

      <label class="field">
        <span class="step-label">{$t('automations.nameLabel')}</span>
        <input type="text" placeholder={$t('settings.ruleNamePlaceholder')} bind:value={name} />
      </label>

      <label class="field">
        <span class="step-label">{$t('automations.when')}</span>
        <select bind:value={trigger}>
          {#each TRIGGERS as e (e)}<option value={e}>{$t(`automations.trigger.${e}`)}</option>{/each}
        </select>
      </label>

      <div class="field">
        <span class="step-label">{$t('automations.if')} <em>{$t('automations.optional')}</em></span>
        {#each conditions as condition, i}
          <div class="line">
            <select bind:value={condition.field} aria-label={$t('automations.fieldLabel')}>
              {#each CONDITION_FIELDS as f}<option value={f}>{$t(`automations.field.${f}`)}</option>{/each}
            </select>
            <select bind:value={condition.op} aria-label={$t('automations.opLabel')}>
              {#each FILTER_OPS as op}<option value={op}>{$t(`automations.op.${OP_KEYS[op]}`)}</option>{/each}
            </select>
            {#if condition.op !== 'isEmpty'}
              <input type="text" placeholder={$t('settings.valuePlaceholder')} bind:value={condition.value} />
            {/if}
            <button type="button" class="icon-btn" aria-label={$t('settings.removeConditionLabel')} on:click={() => (conditions = conditions.filter((_, j) => j !== i))}><Icon name="x" size={13} /></button>
          </div>
        {/each}
        <button type="button" class="add-line" on:click={() => (conditions = [...conditions, { field: CONDITION_FIELDS[0], op: '=', value: '' }])}><Icon name="plus" size={11} />{$t('automations.addCondition')}</button>
      </div>

      <div class="field">
        <span class="step-label">{$t('automations.then')}</span>
        {#each actions as action, i}
          <div class="line">
            <select bind:value={action.type} aria-label={$t('automations.actionLabel')}>
              {#each ACTION_TYPES as type}<option value={type}>{$t(`automations.action.${type}`)}</option>{/each}
            </select>
            {#if action.type === 'transitionStatus'}
              <select bind:value={action.toStatusId} aria-label={$t('settings.statusPlaceholder')}>
                <option value="" disabled>{$t('settings.statusPlaceholder')}</option>
                {#each $workflow?.statuses ?? [] as s (s.id)}<option value={s.id}>{s.name}</option>{/each}
              </select>
            {:else if action.type === 'assignTo'}
              <select bind:value={action.userId} aria-label={$t('settings.userPlaceholder')}>
                <option value="" disabled>{$t('settings.userPlaceholder')}</option>
                {#each assignableUsers as u (u.id)}<option value={u.id}>{u.displayName}</option>{/each}
              </select>
            {:else if action.type === 'addComment'}
              <input type="text" placeholder={$t('settings.commentBodyPlaceholder')} bind:value={action.body} />
            {:else if action.type === 'setField'}
              <select bind:value={action.fieldId} aria-label={$t('settings.fieldPlaceholder')}>
                <option value="" disabled>{$t('settings.fieldPlaceholder')}</option>
                {#each $fieldDefinitions as f (f.id)}<option value={f.id}>{f.name}</option>{/each}
              </select>
              <input type="text" placeholder={$t('settings.valuePlaceholder')} bind:value={action.value} />
            {:else if action.type === 'readRepoFile'}
              <input type="text" placeholder={$t('settings.pathPlaceholder')} bind:value={action.path} />
            {:else if action.type === 'writeRepoFile'}
              <input type="text" placeholder={$t('settings.pathPlaceholder')} bind:value={action.path} />
              <input type="text" placeholder={$t('settings.branchNamePlaceholder')} bind:value={action.branchName} />
              <input type="text" placeholder={$t('settings.fileContentPlaceholder')} bind:value={action.content} />
              <input type="text" placeholder={$t('settings.commitMessagePlaceholder')} bind:value={action.commitMessage} />
            {/if}
            {#if actions.length > 1}
              <button type="button" class="icon-btn" aria-label={$t('settings.removeActionLabel')} on:click={() => (actions = actions.filter((_, j) => j !== i))}><Icon name="x" size={13} /></button>
            {/if}
          </div>
        {/each}
        <button type="button" class="add-line" on:click={() => (actions = [...actions, blankAction()])}><Icon name="plus" size={11} />{$t('automations.addAction')}</button>
      </div>

      <div class="builder-actions">
        <Button variant="ghost" on:click={() => (creating = false)}>{$t('common.cancel')}</Button>
        <Button type="submit" variant="primary" disabled={!canSave}>{$t('automations.saveRule')}</Button>
      </div>
    </form>
  {/if}

  {#if $automationRules.length === 0 && !creating}
    <div class="empty">
      <div class="empty-mark"><Icon name="route" size={20} /></div>
      <h3>{$t('automations.emptyTitle')}</h3>
      <p>{$t('automations.emptyBody')}</p>
      <Button variant="primary" on:click={startNew}>{$t('automations.newRule')}</Button>
    </div>
  {/if}

  <div class="rules">
    {#each $automationRules as rule (rule.id)}
      <article class="rule" class:off={!rule.enabled} in:fade={{ duration: dur(150) }}>
        <header>
          <h3>{rule.name}</h3>
          <label class="switch">
            <input type="checkbox" role="switch" checked={rule.enabled} on:change={(e) => toggle(rule.id, e.currentTarget)} aria-label={$t('automations.enableLabel', { name: rule.name })} />
            <span class="track"><span class="thumb"></span></span>
          </label>
          <button type="button" class="icon-btn danger" aria-label={$t('common.deleteNamed', { name: rule.name })} on:click={() => remove(rule.id)}><Icon name="trash" size={13} /></button>
        </header>
        <dl class="flow">
          <div><dt>{$t('automations.when')}</dt><dd>{triggerText(rule)}</dd></div>
          {#if rule.conditions.length}
            <div><dt>{$t('automations.if')}</dt><dd>{rule.conditions.map(conditionText).join(` ${$t('settings.conditionJoiner')} `)}</dd></div>
          {/if}
          <div><dt>{$t('automations.then')}</dt><dd>{rule.actions.map(describe).join('; ')}</dd></div>
        </dl>
      </article>
    {/each}
  </div>
</div>

<style>
  .automations { display: flex; flex-direction: column; gap: 14px; }
  .bar { display: flex; justify-content: flex-end; }

  .rules { display: flex; flex-direction: column; gap: 10px; }
  .rule { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-md); padding: 12px 14px; display: flex; flex-direction: column; gap: 10px; transition: opacity var(--dur-2) var(--ease); }
  .rule.off { opacity: .6; }
  .rule header { display: flex; align-items: center; gap: 10px; }
  .rule h3 { margin: 0; flex: 1; min-width: 0; font-size: var(--fs-md); font-weight: 600; color: var(--text); overflow-wrap: anywhere; }
  .flow { margin: 0; display: flex; flex-direction: column; gap: 6px; }
  .flow > div { display: grid; grid-template-columns: 44px minmax(0, 1fr); gap: 10px; align-items: baseline; }
  dt { font-size: var(--fs-xs); font-weight: 700; letter-spacing: .05em; text-transform: uppercase; color: var(--text-3); }
  dd { margin: 0; font-size: var(--fs-sm); color: var(--text-2); line-height: 1.5; overflow-wrap: anywhere; }
  .icon-btn.danger:hover:not(:disabled) { color: var(--critical); }

  /* An on/off switch: the checkbox stays the real, focusable control; the track and thumb are its look. */
  .switch { position: relative; display: inline-flex; flex: 0 0 auto; cursor: pointer; }
  .switch input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; }
  .track { width: 32px; height: 18px; border-radius: var(--r-pill); background: var(--border-strong); position: relative; transition: background var(--dur-2) var(--ease); }
  .thumb { position: absolute; top: 2px; left: 2px; width: 14px; height: 14px; border-radius: 50%; background: var(--surface); transition: transform var(--dur-2) var(--ease); }
  .switch input:checked + .track { background: var(--success); }
  .switch input:checked + .track .thumb { transform: translateX(14px); }
  .switch input:focus-visible + .track { outline: 2px solid var(--accent); outline-offset: 2px; }

  .empty { display: flex; flex-direction: column; align-items: center; text-align: center; gap: 8px; padding: 32px 16px; border: 1px dashed var(--border); border-radius: var(--r-lg); }
  .empty-mark { display: flex; align-items: center; justify-content: center; width: 40px; height: 40px; border-radius: 50%; background: var(--surface-sunken); color: var(--text-2); }
  .empty h3 { margin: 4px 0 0; font-size: var(--fs-lg); color: var(--text); }
  .empty p { margin: 0 0 8px; max-width: 380px; font-size: var(--fs-sm); line-height: 1.5; color: var(--text-2); }

  .builder { display: flex; flex-direction: column; gap: 14px; padding: 16px; background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-lg); }
  .builder-head { display: flex; align-items: center; justify-content: space-between; }
  .builder-head h3 { margin: 0; font-size: var(--fs-lg); color: var(--text); }
  .step-label { display: block; font-size: var(--fs-xs); font-weight: 700; letter-spacing: .05em; text-transform: uppercase; color: var(--text-3); margin-bottom: 6px; }
  .step-label em { font-style: normal; font-weight: 500; text-transform: none; letter-spacing: 0; }
  .field { display: flex; flex-direction: column; }
  .templates .template-list { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 8px; }
  .template { display: flex; flex-direction: column; gap: 2px; text-align: left; padding: 9px 11px; background: var(--surface-2); border: 1px solid var(--border); border-radius: var(--r-md); transition: border-color var(--dur-1) var(--ease), background var(--dur-1) var(--ease); }
  .template:hover { border-color: var(--border-strong); background: var(--surface-sunken); }
  .template-name { font-size: var(--fs-sm); font-weight: 600; color: var(--text); }
  .template-hint { font-size: var(--fs-xs); color: var(--text-3); line-height: 1.4; }
  input[type='text'], select {
    font: inherit; font-size: var(--fs-sm); color: var(--text); background: var(--surface-2); border: 1px solid var(--border);
    border-radius: var(--r-md); padding: 0 10px; height: 32px; min-width: 0;
  }
  input[type='text']:focus-visible, select:focus-visible { outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }
  .field > input, .field > select { width: 100%; }
  .line { display: flex; align-items: center; gap: 6px; margin-bottom: 6px; }
  .line input[type='text'] { flex: 1; }
  .add-line { display: inline-flex; align-items: center; gap: 5px; align-self: flex-start; padding: 4px 2px; font-size: var(--fs-sm); font-weight: 600; color: var(--accent-strong); }
  .add-line:hover { text-decoration: underline; text-underline-offset: 3px; }
  .builder-actions { display: flex; justify-content: flex-end; gap: 8px; padding-top: 4px; }

  @media (max-width: 768px) {
    .line { flex-wrap: wrap; }
    .line select, .line input[type='text'] { flex: 1 1 100%; height: 44px; }
    input[type='text'], select { height: 44px; }
    .flow > div { grid-template-columns: 1fr; gap: 2px; }
    .builder { padding: 14px 12px; }
    .switch { padding: 10px 4px; }
    .builder-actions :global(.btn) { flex: 1; }
  }
</style>
