/**
 * Fills a running Workhorse server with a realistic demo workspace, for showing the app to someone: a small team, three
 * projects, epics, a closed / active / upcoming sprint, issues in every state with comments, @mentions, links, worklogs,
 * labels, a custom field, an extra workflow status, an AI agent and an automation rule.
 *
 * It goes through the real HTTP API (not the database), so everything it creates also appears in the event log, the activity
 * feed, notifications and the stats page, exactly as if people had done it by hand.
 *
 *   npm run seed:demo --prefix server                          # against http://localhost:8787
 *   DEMO_API=http://localhost:8788 npm run seed:demo --prefix server
 *
 * Safe to run twice: anything that already exists (a project key, a label, a teammate's email) is skipped, not duplicated.
 * It creates teammate accounts with a shared demo password (DEMO_PASSWORD, default below). Run it against a development
 * server only: it refuses a non-local address unless you pass --allow-remote.
 */

const API = (process.env.DEMO_API ?? 'http://localhost:8787').replace(/\/+$/, '');
const PASSWORD = process.env.DEMO_PASSWORD ?? 'DemoPass123!';
const DAY = 24 * 60 * 60 * 1000;

if (!/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(API) && !process.argv.includes('--allow-remote')) {
  console.error(`Refusing to seed ${API}: it isn't a local server. Pass --allow-remote if you really mean it.`);
  process.exit(1);
}

type Json = any;

async function call(token: string | null, method: string, path: string, body?: unknown): Promise<Json> {
  const res = await fetch(`${API}/api${path}`, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : undefined;
  if (!res.ok) throw Object.assign(new Error(`${method} ${path} -> ${res.status} ${data?.error ?? res.statusText}`), { status: res.status });
  return data;
}

/** Runs one named step and keeps going if it fails, so one problem (a switched-off module, say) doesn't abandon the rest. */
async function step<T>(name: string, fn: () => Promise<T>): Promise<T | undefined> {
  try {
    const result = await fn();
    console.log(`  ✓ ${name}`);
    return result;
  } catch (err) {
    console.log(`  ✗ ${name}: ${err instanceof Error ? err.message : err}`);
    return undefined;
  }
}

const dayOffset = (days: number) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);
const richText = (plainText: string) => ({ format: 'richtext-v1', content: null, plainText });

// ---- The team ------------------------------------------------------------------------------------------------------------

const TEAM = [
  { name: 'Priya Nair', email: 'priya.nair@demo.workhorse.local' },
  { name: 'Marcus Webb', email: 'marcus.webb@demo.workhorse.local' },
  { name: 'Sofia Alvarez', email: 'sofia.alvarez@demo.workhorse.local' },
  { name: 'Tom Okafor', email: 'tom.okafor@demo.workhorse.local' },
  { name: 'Lena Fischer', email: 'lena.fischer@demo.workhorse.local' },
];
interface Person { name: string; id: string; token: string }

async function signIn(member: (typeof TEAM)[number]): Promise<Person> {
  try {
    const { user, token } = await call(null, 'POST', '/auth/signup', { email: member.email, password: PASSWORD, displayName: member.name });
    return { name: member.name, id: user.id, token };
  } catch (err) {
    if ((err as { status?: number }).status !== 409) throw err;
    const { user, token } = await call(null, 'POST', '/auth/login', { email: member.email, password: PASSWORD });
    return { name: member.name, id: user.id, token };
  }
}

// ---- What to create ------------------------------------------------------------------------------------------------------

type Kind = 'story' | 'bug' | 'task';
type State = 'todo' | 'progress' | 'review' | 'done';
interface IssueSpec {
  title: string; kind: Kind; epic?: number; state: State; pts?: number; prio?: 'highest' | 'high' | 'medium' | 'low' | 'lowest';
  assignee?: number; reporter?: number; labels?: string[]; sprint?: 1 | 2 | 3; due?: number; desc?: string; severity?: 'low' | 'medium' | 'high' | 'critical';
  comments?: { by: number; text: string; replies?: { by: number; text: string }[] }[]; logged?: number;
}
interface ProjectSpec { key: string; name: string; goals: [string, string, string]; epics: { title: string; desc: string }[]; issues: IssueSpec[] }

/** Colour-coded so the board reads at a glance: red for bugs, warm for security and customer pain, cool for the layers of the stack. */
const LABELS: { name: string; color: string }[] = [
  { name: 'bug', color: '#D64545' },
  { name: 'customer-reported', color: '#E07A2F' },
  { name: 'security', color: '#B5527A' },
  { name: 'payments', color: '#2E9E58' },
  { name: 'frontend', color: '#3E6FB0' },
  { name: 'backend', color: '#137A6E' },
  { name: 'ux', color: '#8B5CC6' },
  { name: 'tech-debt', color: '#7A6C5D' },
];

const CHECKOUT: ProjectSpec = {
  key: 'CHK',
  name: 'Checkout Platform',
  goals: ['Stop double charges and ship the one-page layout', 'Wallet payments and guest checkout', 'Saved payment methods and shipping estimates'],
  epics: [
    { title: 'Faster checkout', desc: 'Cut the number of steps and the time from cart to confirmation.' },
    { title: 'Payments reliability', desc: 'Fewer failed or duplicated payments, and clearer errors when one does fail.' },
    { title: 'Accessibility and polish', desc: 'WCAG 2.1 AA on the checkout flow, plus the rough edges support keeps hearing about.' },
  ],
  issues: [
    // Sprint 1 (closed): finished
    { title: 'One-page checkout layout', kind: 'story', epic: 0, state: 'done', pts: 8, prio: 'high', assignee: 2, reporter: 0, labels: ['frontend', 'ux'], sprint: 1, desc: 'Replace the three-step wizard with a single page. Address, shipping and payment visible together, with inline validation.', comments: [{ by: 0, text: 'Design is signed off. @Sofia Alvarez this is yours.' }, { by: 2, text: 'Started. Using the existing address component so autofill keeps working.' }], logged: 14 },
    { title: 'Remember shipping address for returning customers', kind: 'story', epic: 0, state: 'done', pts: 5, prio: 'medium', assignee: 3, reporter: 0, labels: ['backend'], sprint: 1, logged: 9 },
    { title: 'Duplicate charge when the confirm button is double-clicked', kind: 'bug', epic: 1, state: 'done', pts: 3, prio: 'highest', assignee: 1, reporter: 4, labels: ['bug', 'payments', 'customer-reported'], sprint: 1, severity: 'critical', desc: 'Two customers were charged twice last week. Reproduces by double-clicking Pay within ~300 ms.', comments: [{ by: 1, text: 'Root cause: no idempotency key on the charge request. Fix is a client-generated key plus a server-side dedupe.', replies: [{ by: 0, text: 'Great catch. Can we also disable the button after the first click?' }, { by: 1, text: 'Yes, both are in the PR.' }] }], logged: 6 },
    { title: 'Add idempotency keys to payment requests', kind: 'task', epic: 1, state: 'done', pts: 3, prio: 'high', assignee: 1, reporter: 1, labels: ['backend', 'payments'], sprint: 1, logged: 5 },
    // Sprint 2 (active): a mix
    { title: 'Apple Pay and Google Pay buttons', kind: 'story', epic: 0, state: 'progress', pts: 8, prio: 'high', assignee: 2, reporter: 0, labels: ['frontend', 'payments'], sprint: 2, due: 6, desc: 'Show wallet buttons above the card form where the browser supports them. Falls back silently when it does not.', comments: [{ by: 2, text: 'Apple Pay is working in sandbox. Google Pay still needs the merchant ID from finance.' }, { by: 0, text: '@Tom Okafor can you chase finance for the merchant ID?' }], logged: 7 },
    { title: 'Order confirmation email arrives twice', kind: 'bug', epic: 1, state: 'progress', pts: 2, prio: 'high', assignee: 3, reporter: 4, labels: ['bug', 'backend', 'customer-reported'], sprint: 2, severity: 'medium', due: 2, comments: [{ by: 3, text: 'Two queue consumers are subscribed to the same topic after the last deploy. Fixing the config now.' }], logged: 3 },
    { title: 'Payment error messages are generic', kind: 'story', epic: 1, state: 'review', pts: 5, prio: 'medium', assignee: 4, reporter: 0, labels: ['ux', 'payments'], sprint: 2, desc: 'Map the processor decline codes to messages a customer can act on: card declined, expired card, insufficient funds, try another method.', comments: [{ by: 4, text: 'Ready for review. Copy is in the PR description for Priya to approve.' }] },
    { title: 'Keyboard focus is lost after the address form validates', kind: 'bug', epic: 2, state: 'todo', pts: 3, prio: 'high', assignee: 2, reporter: 4, labels: ['bug', 'frontend', 'ux'], sprint: 2, severity: 'high', due: 4 },
    { title: 'Add visible focus rings to all checkout controls', kind: 'task', epic: 2, state: 'todo', pts: 2, prio: 'medium', assignee: 2, reporter: 0, labels: ['frontend', 'ux'], sprint: 2 },
    { title: 'Coupon field rejects valid codes with a trailing space', kind: 'bug', epic: 0, state: 'progress', pts: 1, prio: 'low', assignee: 3, reporter: 4, labels: ['bug', 'customer-reported'], sprint: 2, severity: 'low' },
    { title: 'Upgrade the payment SDK', kind: 'task', epic: 1, state: 'todo', pts: 5, prio: 'medium', assignee: 1, reporter: 1, labels: ['tech-debt', 'security'], sprint: 2, due: 9, desc: 'The current SDK is two majors behind and has a published advisory. Needs a regression pass on 3-D Secure.' },
    { title: 'Guest checkout without creating an account', kind: 'story', epic: 0, state: 'review', pts: 8, prio: 'highest', assignee: 0, reporter: 0, labels: ['frontend', 'backend'], sprint: 2, due: 5, desc: 'Let a shopper pay without registering, and offer to create an account afterwards using the email they already gave us.', comments: [{ by: 0, text: 'Backend is merged. Waiting on a design check of the post-purchase prompt.' }, { by: 2, text: '@Priya Nair looks good to me, one spacing nit in the screenshot.' }] },
    // Sprint 3 (upcoming)
    { title: 'Saved payment methods', kind: 'story', epic: 1, state: 'todo', pts: 13, prio: 'high', assignee: 1, reporter: 0, labels: ['backend', 'payments', 'security'], sprint: 3, desc: 'Tokenised cards stored with the processor. Needs a security review before we start.' },
    { title: 'Shipping cost estimate on the cart page', kind: 'story', epic: 0, state: 'todo', pts: 5, prio: 'medium', assignee: 3, reporter: 0, labels: ['frontend', 'backend'], sprint: 3 },
    { title: 'Screen reader announces the order total on every change', kind: 'story', epic: 2, state: 'todo', pts: 3, prio: 'medium', reporter: 4, labels: ['ux'], sprint: 3 },
    // Backlog
    { title: 'Buy now, pay later option', kind: 'story', epic: 1, state: 'todo', pts: 13, prio: 'low', reporter: 0, labels: ['payments'], desc: 'Exploratory. Needs a provider comparison before it is worth estimating properly.' },
    { title: 'Reduce checkout bundle size', kind: 'task', epic: 0, state: 'todo', pts: 5, prio: 'medium', reporter: 2, labels: ['frontend', 'tech-debt'] },
    { title: 'Address autocomplete suggests the wrong country', kind: 'bug', epic: 0, state: 'todo', pts: 2, prio: 'medium', reporter: 4, labels: ['bug', 'customer-reported'], severity: 'medium' },
    { title: 'Dark mode for the checkout flow', kind: 'story', epic: 2, state: 'todo', prio: 'lowest', reporter: 2, labels: ['frontend', 'ux'] },
    { title: 'Document the payment retry rules', kind: 'task', state: 'todo', pts: 2, prio: 'low', reporter: 1, labels: ['tech-debt'] },
    { title: 'Spike: 3-D Secure 2 challenge flow in the one-page layout', kind: 'task', epic: 1, state: 'todo', pts: 3, prio: 'high', reporter: 1, labels: ['payments', 'frontend'] },
  ],
};

const MOBILE: ProjectSpec = {
  key: 'MOB',
  name: 'Mobile App',
  goals: ['Redesign the splash screen', 'Offline orders and the Android 9 crash', 'Notification polish'],
  epics: [{ title: 'Offline mode', desc: 'Let people keep working with no connection and sync when it returns.' }],
  issues: [
    { title: 'Cache the last 50 orders for offline viewing', kind: 'story', epic: 0, state: 'progress', pts: 8, prio: 'high', assignee: 3, reporter: 0, labels: ['backend'], sprint: 2, comments: [{ by: 3, text: 'Using SQLite on device. Sync conflicts are the hard part.' }] },
    { title: 'App crashes on launch on Android 9', kind: 'bug', state: 'todo', pts: 3, prio: 'highest', assignee: 4, reporter: 0, labels: ['bug', 'customer-reported'], sprint: 2, severity: 'critical', due: 1 },
    { title: 'Push notification permission prompt appears too early', kind: 'story', state: 'todo', pts: 2, prio: 'medium', reporter: 2, labels: ['ux'], sprint: 3 },
    { title: 'Biometric login', kind: 'story', state: 'todo', pts: 8, prio: 'medium', reporter: 0, labels: ['security'] },
    { title: 'Update the splash screen artwork', kind: 'task', state: 'done', pts: 1, prio: 'low', assignee: 2, reporter: 0, labels: ['ux'], sprint: 1 },
    { title: 'Replace the deprecated networking library', kind: 'task', state: 'todo', pts: 5, prio: 'low', reporter: 3, labels: ['tech-debt'] },
  ],
};

// ---- The script ----------------------------------------------------------------------------------------------------------

async function seedProject(spec: ProjectSpec, team: Person[], ctx: { labelIds: Map<string, string>; severityFieldId?: string; statusIds: Map<string, string>; typeIds: Record<Kind | 'epic', string> }) {
  console.log(`\n${spec.name} (${spec.key})`);
  const manager = team[0];
  const existing: Json[] = await call(manager.token, 'GET', '/projects');
  if (existing.some((p) => p.key === spec.key)) {
    console.log(`  · ${spec.key} already exists, skipping`);
    return;
  }
  const { project } = await call(manager.token, 'POST', '/projects', { name: spec.name, key: spec.key, leadId: manager.id });
  console.log(`  ✓ project created`);

  const sprintSpecs = [
    { n: 1, name: 'Sprint 1', goal: spec.goals[0], start: -28, end: -15 },
    { n: 2, name: 'Sprint 2', goal: spec.goals[1], start: -14, end: 0 },
    { n: 3, name: 'Sprint 3', goal: spec.goals[2], start: 1, end: 14 },
  ];
  const sprintIds = new Map<number, string>();
  for (const s of sprintSpecs) {
    const sprint = await call(manager.token, 'POST', '/sprints', { projectId: project.id, name: s.name, goal: s.goal, startDate: dayOffset(s.start), endDate: dayOffset(s.end) });
    sprintIds.set(s.n, sprint.id);
  }
  console.log('  ✓ 3 sprints');

  const epicIds: string[] = [];
  for (const epic of spec.epics) {
    const { issue } = await call(manager.token, 'POST', '/issues', { title: epic.title, issueTypeId: ctx.typeIds.epic, projectId: project.id });
    await call(manager.token, 'PATCH', `/issues/${issue.id}`, { description: richText(epic.desc) });
    epicIds.push(issue.id);
  }
  console.log(`  ✓ ${epicIds.length} epics`);

  const person = (i?: number) => (i === undefined ? undefined : team[i % team.length]);
  const created: { id: string; spec: IssueSpec }[] = [];
  for (const issueSpec of spec.issues) {
    const reporter = person(issueSpec.reporter) ?? manager;
    const assignee = person(issueSpec.assignee);
    try {
      const { issue } = await call(reporter.token, 'POST', '/issues', {
        title: issueSpec.title,
        issueTypeId: ctx.typeIds[issueSpec.kind],
        projectId: project.id,
        priority: issueSpec.prio ?? 'medium',
        ...(assignee ? { assigneeIds: [assignee.id] } : {}),
        ...(issueSpec.epic !== undefined ? { parentId: epicIds[issueSpec.epic] } : {}),
        ...(issueSpec.labels ? { labelIds: issueSpec.labels.map((l) => ctx.labelIds.get(l)).filter(Boolean) } : {}),
        ...(issueSpec.pts ? { storyPoints: issueSpec.pts } : {}),
        ...(issueSpec.sprint ? { sprintId: sprintIds.get(issueSpec.sprint) } : {}),
        ...(issueSpec.due !== undefined ? { dueDate: dayOffset(issueSpec.due) } : {}),
      });
      created.push({ id: issue.id, spec: issueSpec });
      if (issueSpec.desc) await call(reporter.token, 'PATCH', `/issues/${issue.id}`, { description: richText(issueSpec.desc) });
      if (issueSpec.severity && ctx.severityFieldId) await call(reporter.token, 'PATCH', `/issues/${issue.id}/fields/${ctx.severityFieldId}`, { value: issueSpec.severity });
    } catch (err) {
      console.log(`  ✗ "${issueSpec.title}": ${err instanceof Error ? err.message : err}`);
    }
  }
  console.log(`  ✓ ${created.length} issues`);

  // Move each one through the workflow the way a person would: To Do -> In Progress -> (In Review) -> Done.
  const route: Record<State, string[]> = { todo: [], progress: ['In Progress'], review: ['In Progress', 'In Review'], done: ['In Progress', 'Done'] };
  for (const { id, spec: s } of created) {
    const actor = person(s.assignee) ?? manager;
    for (const status of route[s.state]) {
      const statusId = ctx.statusIds.get(status);
      if (!statusId) continue;
      try { await call(actor.token, 'PATCH', `/issues/${id}`, { statusId }); } catch { /* a missing transition just leaves it where it is */ }
    }
  }
  console.log('  ✓ statuses');

  for (const { id, spec: s } of created) {
    for (const thread of s.comments ?? []) {
      try {
        const { comment } = await call(team[thread.by % team.length].token, 'POST', `/issues/${id}/comments`, { body: thread.text });
        for (const reply of thread.replies ?? []) await call(team[reply.by % team.length].token, 'POST', `/issues/${id}/comments`, { body: reply.text, parentCommentId: comment.id });
      } catch { /* keep going */ }
    }
    if (s.logged) {
      try { await call((person(s.assignee) ?? manager).token, 'POST', `/issues/${id}/worklogs`, { timeSpentSeconds: s.logged * 3600, note: 'Development' }); } catch { /* keep going */ }
    }
  }
  console.log('  ✓ comments and worklogs');

  // A few dependencies, so "blocked" shows up on the board.
  const byTitle = (t: string) => created.find((c) => c.spec.title === t)?.id;
  const links: [string, string, string][] = [
    ['Apple Pay and Google Pay buttons', 'blocks', 'Saved payment methods'],
    ['Upgrade the payment SDK', 'blocks', 'Saved payment methods'],
    ['Guest checkout without creating an account', 'relatesTo', 'Apple Pay and Google Pay buttons'],
    ['Duplicate charge when the confirm button is double-clicked', 'relatesTo', 'Add idempotency keys to payment requests'],
    ['Cache the last 50 orders for offline viewing', 'blocks', 'Biometric login'],
  ];
  for (const [from, type, to] of links) {
    const a = byTitle(from), b = byTitle(to);
    if (a && b) await call(manager.token, 'POST', `/issues/${a}/links`, { type, targetIssueId: b }).catch(() => undefined);
  }
  console.log('  ✓ links');

  // Sprint 1 ran and finished; Sprint 2 is running; Sprint 3 stays upcoming.
  await step('sprint 1 completed, sprint 2 started', async () => {
    await call(manager.token, 'POST', `/sprints/${sprintIds.get(1)}/start`);
    await call(manager.token, 'POST', `/sprints/${sprintIds.get(1)}/complete`);
    await call(manager.token, 'POST', `/sprints/${sprintIds.get(2)}/start`);
  });
}

async function main() {
  console.log(`Seeding ${API}`);
  await call(null, 'POST', '/auth/login', { email: 'nobody@example.invalid', password: 'x' }).catch((err) => {
    if (!(err as { status?: number }).status) throw new Error(`Can't reach ${API}. Is the server running? (${err instanceof Error ? err.message : err})`);
  });

  console.log('\nTeam');
  const team: Person[] = [];
  for (const member of TEAM) {
    const person = await step(`${member.name}`, () => signIn(member));
    if (person) team.push(person);
  }
  if (team.length < TEAM.length) throw new Error('Could not sign in every teammate, so stopping before creating anything else.');
  const manager = team[0];

  console.log('\nWorkspace setup');
  const existingLabels: Json[] = await call(manager.token, 'GET', '/labels');
  const labelIds = new Map<string, string>(existingLabels.map((l) => [l.name, l.id]));
  for (const { name, color } of LABELS) {
    const existing = existingLabels.find((l) => l.name === name);
    if (!existing) await step(`label "${name}"`, async () => labelIds.set(name, (await call(manager.token, 'POST', '/labels', { name, color })).id));
    else if (existing.color !== color) await step(`label "${name}" recoloured`, () => call(manager.token, 'PATCH', `/labels/${existing.id}`, { color }));
  }

  const fields: Json[] = await call(manager.token, 'GET', '/fields');
  let severityFieldId: string | undefined = fields.find((f) => f.key === 'severity')?.id;
  if (!severityFieldId) {
    severityFieldId = await step('custom field "Severity"', async () =>
      (await call(manager.token, 'POST', '/fields', {
        key: 'severity', name: 'Severity', type: 'select', scope: {}, isRequired: false,
        options: ['low', 'medium', 'high', 'critical'].map((v) => ({ id: v, label: v[0].toUpperCase() + v.slice(1) })),
      })).id);
  }

  // An "In Review" step between In Progress and Done.
  let workflow: Json = await call(manager.token, 'GET', '/workflow');
  if (!workflow.statuses.some((s: Json) => s.name === 'In Review')) {
    await step('status "In Review"', async () => {
      const categories: Json[] = await call(manager.token, 'GET', '/status-categories');
      const inProgress = categories.find((c) => c.type === 'inProgress');
      const review = await call(manager.token, 'POST', '/workflow/statuses', { name: 'In Review', categoryId: inProgress.id });
      const progress = workflow.statuses.find((s: Json) => s.name === 'In Progress');
      const done = workflow.statuses.find((s: Json) => s.name === 'Done');
      await call(manager.token, 'POST', '/workflow/transitions', { name: 'Send to review', fromStatusId: progress.id, toStatusId: review.id });
      await call(manager.token, 'POST', '/workflow/transitions', { name: 'Approve', fromStatusId: review.id, toStatusId: done.id });
      await call(manager.token, 'POST', '/workflow/transitions', { name: 'Request changes', fromStatusId: review.id, toStatusId: progress.id });
    });
    workflow = await call(manager.token, 'GET', '/workflow');
  }
  // Work that comes back from Done goes to review, not all the way to To Do.
  const done = workflow.statuses.find((s: Json) => s.name === 'Done');
  const inReview = workflow.statuses.find((s: Json) => s.name === 'In Review');
  if (done && inReview && !workflow.transitions.some((t: Json) => t.fromStatusId === done.id && t.toStatusId === inReview.id)) {
    await step('transition "Back to review" (Done to In Review)', () => call(manager.token, 'POST', '/workflow/transitions', { name: 'Back to review', fromStatusId: done.id, toStatusId: inReview.id }));
    workflow = await call(manager.token, 'GET', '/workflow');
  }
  const statusIds = new Map<string, string>(workflow.statuses.map((s: Json) => [s.name, s.id]));

  const bootstrap = await call(manager.token, 'GET', '/bootstrap');
  const typeId = (name: string) => bootstrap.issueTypes.find((t: Json) => t.name === name)?.id as string;
  const typeIds = { story: typeId('Story'), bug: typeId('Bug'), task: typeId('Task'), epic: typeId('Epic') };

  const ctx = { labelIds, severityFieldId, statusIds, typeIds };
  await seedProject(CHECKOUT, team, ctx);
  await seedProject(MOBILE, team, ctx);

  console.log('\nAutomation, AI agent and webhook');
  const rules: Json[] = await call(manager.token, 'GET', '/automations').catch(() => []);
  if (!rules.some((r) => r.name === 'Flag urgent new issues')) {
    await step('automation "Flag urgent new issues"', () => call(manager.token, 'POST', '/automations', {
      name: 'Flag urgent new issues', projectId: null, enabled: true, eventFilter: ['issue.created'],
      conditions: [{ field: 'priority', op: '=', value: 'highest' }],
      actions: [{ type: 'addComment', body: 'Marked highest priority on creation. Please triage today.' }],
    }));
  }
  const agents: Json[] = await call(manager.token, 'GET', '/agents').catch(() => []);
  if (!agents.some((a) => a.name === 'Triage Bot')) {
    await step('AI agent "Triage Bot"', () => call(manager.token, 'POST', '/agents', {
      name: 'Triage Bot', description: 'Reads new bug reports and suggests a priority and owner.', runtime: 'ollama', model: 'llama3.1',
      eventFilter: ['issue.created'], allowedActionTypes: ['addComment'], approvalPolicy: { mode: 'requireApprovalForAll' }, budget: { maxRunsPerDay: 50 },
    }));
  }
  const hooks: Json[] = await call(manager.token, 'GET', '/webhooks').catch(() => []);
  if (hooks.length === 0) {
    await step('webhook (created switched off, so nothing is sent)', async () => {
      const hook = await call(manager.token, 'POST', '/webhooks', { targetUrl: 'https://hooks.example.com/workhorse', eventFilter: '*' });
      await call(manager.token, 'PATCH', `/webhooks/${hook.id}`, { enabled: false });
    });
  }

  console.log(`\nDone. Sign in as ${TEAM[0].email} (password: ${PASSWORD}) to look around; the other teammates use the same password.`);
}

main().catch((err) => {
  console.error(`\nSeeding failed: ${err instanceof Error ? err.message : err}`);
  process.exit(1);
});
