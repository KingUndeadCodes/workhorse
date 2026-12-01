/**
 * What the demo data (server/scripts/seed-demo.ts) lacks for a UI review: every workspace role, nested teams and a loan,
 * names and text long enough to break a layout, a crowded project and an empty one. Only `sandbox.mjs seed` calls this,
 * after checking that what it is writing to is the throwaway copy.
 */

const OWNER = 'priya.nair@demo.workhorse.local';
const LONG_NAME = 'Maximiliana Alexandrovna Vanderbilt-Featheringstonehaugh';
const LONG_EMAIL = 'maximiliana.alexandrovna.vanderbilt.featheringstonehaugh@demo.workhorse.local';
const CROWD = 40;

export async function seedExtras(apiUrl, seedSource) {
  // The demo script's own password, read from it so there is one place that says what it is.
  const password = /DEMO_PASSWORD \?\? '([^']+)'/.exec(seedSource)?.[1];
  if (!password) throw new Error("couldn't find the demo password in seed-demo.ts");

  async function call(token, method, path, body) {
    const res = await fetch(`${apiUrl}/api${path}`, {
      method,
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let data;
    try {
      data = text ? JSON.parse(text) : undefined;
    } catch {
      data = { error: text.slice(0, 200) };
    }
    if (!res.ok) throw Object.assign(new Error(`${method} ${path}: ${data?.error ?? res.status}`), { status: res.status });
    return data;
  }

  const failed = [];
  /** One part failing (a feature this branch doesn't have, say) is reported and the rest still happens. */
  async function step(name, fn) {
    try {
      await fn();
      console.log(`  ✓ ${name}`);
    } catch (err) {
      failed.push(name);
      console.log(`  ✗ ${name}: ${err.message}`);
    }
  }

  console.log('\nExtras for the review');
  const { token } = await call(null, 'POST', '/auth/login', { email: OWNER, password });
  if ((await call(token, 'GET', '/projects')).some((p) => p.key === 'STRESS')) {
    console.log('  · already added, skipping');
    return;
  }

  await step('a person with a very long name', () =>
    call(null, 'POST', '/auth/signup', { email: LONG_EMAIL, password, displayName: LONG_NAME }));

  const boot = await call(token, 'GET', '/bootstrap');
  const byEmail = (email) => {
    const user = boot.users.find((u) => u.email === email);
    if (!user) throw new Error(`no account for ${email}`);
    return user.id;
  };
  const demo = (first) => byEmail(`${first}@demo.workhorse.local`);

  await step('an admin and a guest', async () => {
    await call(token, 'PATCH', `/workspace-members/${demo('marcus.webb')}`, { role: 'admin' });
    await call(token, 'PATCH', `/workspace-members/${demo('lena.fischer')}`, { role: 'guest' });
  });

  await step('nested teams, leads and a loan', async () => {
    const make = (team) => call(token, 'POST', '/teams', team);
    const engineering = await make({ name: 'Engineering', leadId: demo('priya.nair') });
    await make({ name: 'Platform', parentId: engineering.id, leadId: demo('marcus.webb'), memberIds: [demo('marcus.webb'), demo('tom.okafor')] });
    await make({ name: 'Web', parentId: engineering.id, memberIds: [demo('sofia.alvarez')] });
    const quality = await make({ name: 'QA', leadId: demo('lena.fischer') });
    await make({ name: 'International Payments Reliability and Compliance Operations', memberIds: [byEmail(LONG_EMAIL)] });
    await make({ name: 'Empty team' });
    await call(token, 'PUT', `/teams/${quality.id}/loans/${demo('sofia.alvarez')}`, { endsAt: new Date(Date.now() + 14 * 86_400_000).toISOString() });
  });

  await step('a crowded project with awkward content', async () => {
    const { project } = await call(token, 'POST', '/projects', { name: 'Stress test: a project name long enough to crowd the sidebar and the top bar', key: 'STRESS' });
    const type = (name) => boot.issueTypes.find((t) => t.name === name)?.id;
    const label = await call(token, 'POST', '/labels', { name: 'needs-cross-functional-stakeholder-alignment', color: '#8B5CC6' });
    const add = (title, extra = {}) => call(token, 'POST', '/issues', { projectId: project.id, issueTypeId: type('Task'), title, ...extra });

    await add('A very long issue title that keeps going well past what a card, a table row or the side panel was drawn to hold, to see whether it wraps, truncates cleanly or pushes everything else out of place', {
      labelIds: [label.id], priority: 'highest', storyPoints: 13, assigneeIds: [byEmail(LONG_EMAIL), demo('priya.nair'), demo('marcus.webb'), demo('sofia.alvarez'), demo('tom.okafor')],
    });
    await add(`Unbroken${'text'.repeat(30)}`, { assigneeIds: [byEmail(LONG_EMAIL)] });
    await add('Right-to-left and mixed scripts: مرحبا بالعالم · עברית · 日本語のテキスト · emoji 🚀🧪');
    await add('<img src=x onerror=alert(1)> markup in a title must show as text');
    const { issue } = await add('Every kind of formatting in one description');
    await call(token, 'PATCH', `/issues/${issue.id}`, {
      description: {
        format: 'richtext-v1',
        content: null,
        plainText: [
          '# Heading', '## Smaller heading', 'A paragraph with **bold**, _italic_, `inline code` and a [link](https://example.com).',
          `A very long address: https://example.com/${'segment/'.repeat(20)}`, '- one\n- two\n  - nested', '- [ ] to do\n- [x] done',
          '| Column one | Column two | Column three | Column four | Column five |\n|---|---|---|---|---|\n| a | b | c | d | e |',
          '```ts\nconst aVeryLongLine = "that should scroll inside its own box instead of widening the whole panel on a phone or a narrow window";\n```',
          '> A quotation.',
        ].join('\n\n'),
      },
    });
    for (let n = 1; n <= CROWD; n++) await add(`Backlog item ${String(n).padStart(2, '0')}`, { priority: ['highest', 'high', 'medium', 'low', 'lowest'][n % 5] });
  });

  await step('an empty project', () => call(token, 'POST', '/projects', { name: 'Empty project', key: 'EMPTY' }));

  console.log(failed.length ? `\nExtras missing: ${failed.join('; ')}. List them as untested in the report.` : '\nExtras added.');
  console.log(`Accounts (all use the demo password in server/scripts/seed-demo.ts): owner ${OWNER}, admin marcus.webb@…, member sofia.alvarez@…, guest lena.fischer@… (all @demo.workhorse.local).`);
}
