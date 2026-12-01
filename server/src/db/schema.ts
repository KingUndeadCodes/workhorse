import type { Database } from 'sql.js';
import { all, eventsDb, get, run, stateDb } from './core';
import { PROJECT_COLORS } from '../domain';

/** Adds a column to an existing table if it isn't already there — `ALTER TABLE ADD COLUMN`
 * has no `IF NOT EXISTS` form in SQLite, so this checks `pragma table_info` first. Needed
 * for columns added after a table already shipped (the `CREATE TABLE IF NOT EXISTS` above
 * it only helps on a brand-new database). */
function addColumnIfMissing(table: string, column: string, type: string, database: Database = stateDb): void {
  const columns = all<{ name: string }>(database, `PRAGMA table_info(${table})`);
  if (columns.some((c) => c.name === column)) return;
  run(database, `ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
}

/**
 * Idempotent `CREATE TABLE IF NOT EXISTS` migrations, run on every boot. Arrays/objects
 * that would otherwise need a join table (label ids on an issue, a rule's actions, an
 * event's actor) are stored as JSON text columns — a deliberate simplification for a
 * prototype, not full third-normal-form, but every column that's actually queried or
 * filtered on (status, assignee, project, dates, ids) is a real typed column.
 */
export function migrateStateDb(): void {
  run(stateDb, `CREATE TABLE IF NOT EXISTS workspace (id TEXT PRIMARY KEY, name TEXT, slug TEXT, created_at TEXT)`);
  run(
    stateDb,
    `CREATE TABLE IF NOT EXISTS project (id TEXT PRIMARY KEY, workspace_id TEXT, key TEXT, name TEXT, lead_id TEXT, default_workflow_id TEXT, created_at TEXT, archived_at TEXT)`,
  );
  // Issue keys are `${project.key}-${suffix}` — two projects sharing a prefix would make keys
  // ambiguous. Safe/idempotent against the single pre-existing seeded project.
  run(stateDb, `CREATE UNIQUE INDEX IF NOT EXISTS idx_project_key ON project(key)`);
  // Next number for `${key}-${n}` issue keys — see ProjectRepository.allocateIssueKey.
  addColumnIfMissing('workspace', 'feature_flags', 'TEXT');
  addColumnIfMissing('project', 'next_issue_number', 'INTEGER');
  addColumnIfMissing('project', 'color', 'TEXT');
  addColumnIfMissing('project', 'feature_flags', 'TEXT');
  run(
    stateDb,
    `CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, kind TEXT, email TEXT, display_name TEXT, avatar_url TEXT, status TEXT, created_at TEXT)`,
  );
  // The real enforcement for email uniqueness — routes/auth.ts's findByEmail-then-create check
  // is only a fast path, not a lock, the same relationship idx_branches_issue has to its route's
  // own check-then-act read (see that index's comment below).
  run(stateDb, `CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email ON users(email)`);
  // Kept out of `users` deliberately: `users` rows feed straight into the bootstrap payload
  // via rowToUser, so a password hash living there is one lazy `SELECT *` away from being
  // shipped to the client. A separate table makes that structurally impossible.
  run(stateDb, `CREATE TABLE IF NOT EXISTS credentials (user_id TEXT PRIMARY KEY, password_hash TEXT NOT NULL, created_at TEXT)`);
  // Unix seconds of the last password change; a token issued before it is no longer accepted — see requireAuth.
  addColumnIfMissing('credentials', 'password_changed_at', 'INTEGER');
  run(
    stateDb,
    `CREATE TABLE IF NOT EXISTS workspace_members (workspace_id TEXT, user_id TEXT, role TEXT, joined_at TEXT, PRIMARY KEY (workspace_id, user_id))`,
  );
  // A pre-approval allowlist for signup — see domain/user.ts's WorkspaceInvite doc comment.
  // One row per pending invited email; consumed (deleted) once that email signs up.
  run(
    stateDb,
    `CREATE TABLE IF NOT EXISTS workspace_invites (id TEXT PRIMARY KEY, workspace_id TEXT, email TEXT, role TEXT, invited_by TEXT, created_at TEXT)`,
  );
  run(stateDb, `CREATE UNIQUE INDEX IF NOT EXISTS idx_workspace_invites_email ON workspace_invites(email)`);
  run(stateDb, `CREATE TABLE IF NOT EXISTS teams (id TEXT PRIMARY KEY, workspace_id TEXT, name TEXT, parent_id TEXT, lead_id TEXT, created_at TEXT)`);
  run(stateDb, `CREATE TABLE IF NOT EXISTS team_members (team_id TEXT, user_id TEXT, PRIMARY KEY (team_id, user_id))`);
  run(stateDb, `CREATE TABLE IF NOT EXISTS team_loans (team_id TEXT, user_id TEXT, ends_at TEXT NOT NULL, PRIMARY KEY (team_id, user_id))`);
  run(
    stateDb,
    `CREATE TABLE IF NOT EXISTS agents (
      user_id TEXT PRIMARY KEY, workspace_id TEXT, project_id TEXT, name TEXT, description TEXT, enabled INTEGER,
      event_filter TEXT, allowed_action_types TEXT, approval_policy TEXT, budget TEXT, ignore_self_triggered_events INTEGER, created_at TEXT
    )`,
  );
  addColumnIfMissing('agents', 'model', 'TEXT');
  addColumnIfMissing('agents', 'runtime', 'TEXT');
  addColumnIfMissing('agents', 'context_scope', 'TEXT');
  run(
    stateDb,
    `CREATE TABLE IF NOT EXISTS agent_runs (
      id TEXT PRIMARY KEY, agent_user_id TEXT, triggering_event_id TEXT, status TEXT, proposed_actions TEXT,
      applied_action_indexes TEXT, rationale TEXT, reviewed_by TEXT, reviewed_at TEXT, started_at TEXT, completed_at TEXT, failure_reason TEXT
    )`,
  );
  addColumnIfMissing('agent_runs', 'token_usage', 'INTEGER');
  addColumnIfMissing('agent_runs', 'issue_id', 'TEXT');
  // Deleting an issue removes the runs it triggered, by issue.
  run(stateDb, `CREATE INDEX IF NOT EXISTS idx_agent_runs_issue ON agent_runs(issue_id)`);
  // The per-agent budget checks look up one agent's recent runs on every trigger.
  run(stateDb, `CREATE INDEX IF NOT EXISTS idx_agent_runs_agent_started ON agent_runs(agent_user_id, started_at)`);
  run(stateDb, `CREATE TABLE IF NOT EXISTS status_categories (id TEXT PRIMARY KEY, workspace_id TEXT, name TEXT, type TEXT, color TEXT, sort_order INTEGER)`);
  run(stateDb, `CREATE TABLE IF NOT EXISTS workflow (id TEXT PRIMARY KEY, name TEXT, initial_status_id TEXT)`);
  run(stateDb, `CREATE TABLE IF NOT EXISTS workflow_statuses (id TEXT PRIMARY KEY, workflow_id TEXT, name TEXT, category_id TEXT, color TEXT)`);
  run(
    stateDb,
    `CREATE TABLE IF NOT EXISTS workflow_transitions (id TEXT PRIMARY KEY, workflow_id TEXT, name TEXT, from_status_id TEXT, to_status_id TEXT, required_field_ids TEXT)`,
  );
  run(
    stateDb,
    `CREATE TABLE IF NOT EXISTS issue_types (id TEXT PRIMARY KEY, project_id TEXT, name TEXT, icon TEXT, color TEXT, workflow_id TEXT, is_subtask_type INTEGER)`,
  );
  run(stateDb, `CREATE TABLE IF NOT EXISTS labels (id TEXT PRIMARY KEY, name TEXT, color TEXT)`);
  run(
    stateDb,
    `CREATE TABLE IF NOT EXISTS field_definitions (
      id TEXT PRIMARY KEY, workspace_id TEXT, key TEXT, name TEXT, type TEXT, options TEXT, formula TEXT, scope TEXT, is_required INTEGER
    )`,
  );
  run(
    stateDb,
    `CREATE TABLE IF NOT EXISTS sprints (id TEXT PRIMARY KEY, project_id TEXT, name TEXT, goal TEXT, state TEXT, start_date TEXT, end_date TEXT, completed_at TEXT)`,
  );
  run(stateDb, `CREATE TABLE IF NOT EXISTS board (id TEXT PRIMARY KEY, project_id TEXT, name TEXT, type TEXT, filter_id TEXT, swimlane_by TEXT, columns TEXT)`);
  run(stateDb, `CREATE TABLE IF NOT EXISTS saved_views (id TEXT PRIMARY KEY, workspace_id TEXT, name TEXT, owner_id TEXT, is_shared INTEGER, query TEXT)`);
  run(
    stateDb,
    `CREATE TABLE IF NOT EXISTS automation_rules (id TEXT PRIMARY KEY, project_id TEXT, name TEXT, enabled INTEGER, event_filter TEXT, conditions TEXT, actions TEXT)`,
  );
  run(
    stateDb,
    `CREATE TABLE IF NOT EXISTS webhook_subscriptions (id TEXT PRIMARY KEY, workspace_id TEXT, target_url TEXT, secret TEXT, event_filter TEXT, enabled INTEGER, created_by TEXT)`,
  );
  run(
    stateDb,
    `CREATE TABLE IF NOT EXISTS issues (
      id TEXT PRIMARY KEY, key TEXT, project_id TEXT, issue_type_id TEXT, status_id TEXT, title TEXT, description TEXT,
      priority TEXT, reporter_id TEXT, parent_id TEXT, additional_parent_ids TEXT,
      label_ids TEXT, sprint_id TEXT, story_points REAL,
      original_estimate_seconds INTEGER, remaining_estimate_seconds INTEGER, logged_seconds INTEGER,
      field_values TEXT, due_date TEXT, created_at TEXT, updated_at TEXT, resolved_at TEXT
    )`,
  );
  addColumnIfMissing('issues', 'assignee_ids', 'TEXT');
  addColumnIfMissing('issues', 'assigned_by', 'TEXT');
  addColumnIfMissing('issues', 'agent_assignments', 'TEXT');
  // Two issues sharing a key would make "PRJ-123" ambiguous everywhere it's typed or linked. Databases that
  // already contain a duplicate (keys used to be a random 6-hex suffix, which collides eventually) can't take
  // a unique index, so only add it when it's safe — and say so loudly instead of failing to boot.
  const duplicateKey = get<{ key: string }>(stateDb, `SELECT key FROM issues GROUP BY key HAVING COUNT(*) > 1 LIMIT 1`);
  if (duplicateKey) {
    console.warn(`[schema] Duplicate issue key "${duplicateKey.key}" exists — skipping the unique index on issues.key until duplicates are resolved.`);
  } else {
    run(stateDb, `CREATE UNIQUE INDEX IF NOT EXISTS idx_issues_key ON issues(key)`);
  }
  run(stateDb, `CREATE INDEX IF NOT EXISTS idx_issues_project ON issues(project_id)`);
  run(stateDb, `CREATE INDEX IF NOT EXISTS idx_issues_parent ON issues(parent_id)`);
  // "Is any issue using this status?" runs on every status delete, and the assigned-to-me list filters on it.
  run(stateDb, `CREATE INDEX IF NOT EXISTS idx_issues_status ON issues(status_id)`);
  run(
    stateDb,
    `CREATE TABLE IF NOT EXISTS issue_links (id TEXT PRIMARY KEY, type TEXT, source_issue_id TEXT, target_issue_id TEXT, created_at TEXT, created_by TEXT)`,
  );
  run(stateDb, `CREATE TABLE IF NOT EXISTS comments (id TEXT PRIMARY KEY, issue_id TEXT, author_id TEXT, body TEXT, created_at TEXT, edited_at TEXT, parent_comment_id TEXT)`);
  run(stateDb, `CREATE INDEX IF NOT EXISTS idx_comments_issue ON comments(issue_id)`);
  // An issue's links are read by either end (the drawer, the duplicate check, the delete cascade, the audit); without these
  // every one of those lookups scanned the whole link table.
  run(stateDb, `CREATE INDEX IF NOT EXISTS idx_issue_links_source ON issue_links(source_issue_id)`);
  run(stateDb, `CREATE INDEX IF NOT EXISTS idx_issue_links_target ON issue_links(target_issue_id)`);
  addColumnIfMissing('comments', 'parent_comment_id', 'TEXT');
  // Deleting a comment walks its replies level by level, looking each level up by parent. After the column is guaranteed to exist:
  // a database from before it was added has a comments table without it.
  run(stateDb, `CREATE INDEX IF NOT EXISTS idx_comments_parent ON comments(parent_comment_id)`);
  addColumnIfMissing('comments', 'on_behalf_of_user_id', 'TEXT');
  run(
    stateDb,
    `CREATE TABLE IF NOT EXISTS worklogs (id TEXT PRIMARY KEY, issue_id TEXT, author_id TEXT, time_spent_seconds INTEGER, started_at TEXT, note TEXT)`,
  );
  run(stateDb, `CREATE INDEX IF NOT EXISTS idx_worklogs_issue ON worklogs(issue_id)`);
  run(
    stateDb,
    `CREATE TABLE IF NOT EXISTS attachments (id TEXT PRIMARY KEY, issue_id TEXT, uploaded_by TEXT, file_name TEXT, mime_type TEXT, size_bytes INTEGER, url TEXT, created_at TEXT)`,
  );
  run(stateDb, `CREATE INDEX IF NOT EXISTS idx_attachments_issue ON attachments(issue_id)`);
  run(
    stateDb,
    `CREATE TABLE IF NOT EXISTS git_repo_links (
      id TEXT PRIMARY KEY, project_id TEXT, provider TEXT, owner TEXT, repo TEXT, default_branch TEXT, token TEXT, created_at TEXT, created_by TEXT
    )`,
  );
  // Credentials belong to people, not projects: one row per (user, provider). `token` holds the
  // encrypted secret of whichever GitAuth variant `auth_kind` names. See UserGitConnectionRepository.
  run(
    stateDb,
    `CREATE TABLE IF NOT EXISTS user_git_connections (
      user_id TEXT NOT NULL, provider TEXT NOT NULL, auth_kind TEXT, token TEXT, account_login TEXT, created_at TEXT,
      PRIMARY KEY (user_id, provider)
    )`,
  );
  // git_repo_links.token / .auth_kind are legacy: links used to carry their creator's credential.
  // Move any such credential onto its creator's own connection (idempotent — INSERT OR IGNORE, and
  // the legacy column is nulled so a later boot finds nothing to move). The value is still the
  // original ciphertext, so no re-encryption happens here. 'local' rows held a throwaway value.
  // A connection is one per (user, provider), so a creator with several links keeps only their
  // *newest* credential (ORDER BY ... DESC: the first row inserted wins, OR IGNORE drops the rest).
  addColumnIfMissing('git_repo_links', 'auth_kind', 'TEXT');
  run(
    stateDb,
    `INSERT OR IGNORE INTO user_git_connections (user_id, provider, auth_kind, token, account_login, created_at)
     SELECT created_by, provider, COALESCE(auth_kind, 'token'), token, NULL, created_at FROM git_repo_links
     WHERE token IS NOT NULL AND token != '' AND provider != 'local' AND created_by IS NOT NULL
     ORDER BY created_at DESC`,
  );
  run(stateDb, `UPDATE git_repo_links SET token = NULL, auth_kind = NULL WHERE token IS NOT NULL`);
  run(
    stateDb,
    `CREATE TABLE IF NOT EXISTS branches (id TEXT PRIMARY KEY, issue_id TEXT, git_repo_link_id TEXT, name TEXT, url TEXT, created_at TEXT, created_by TEXT)`,
  );
  // Enforces "at most one active branch per issue" at the DB level — without this, two
  // concurrent POST /issues/:id/branch requests could both pass the route's check-then-act
  // read and each insert a row, leaving `getBranchFor`'s unordered `executeTakeFirst()` to
  // arbitrarily pick between them.
  run(stateDb, `CREATE UNIQUE INDEX IF NOT EXISTS idx_branches_issue ON branches(issue_id)`);
  run(
    stateDb,
    `CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY, workspace_id TEXT, recipient_user_id TEXT, event_id TEXT, issue_id TEXT,
      kind TEXT, read INTEGER, read_at TEXT, created_at TEXT
    )`,
  );
  // Every list/count read is scoped to one recipient and ordered newest-first — this is the
  // one index that query actually needs.
  run(stateDb, `CREATE INDEX IF NOT EXISTS idx_notifications_recipient ON notifications(recipient_user_id, created_at)`);
  addColumnIfMissing('notifications', 'team_details', 'TEXT'); // JSON, set on team notifications
  run(
    stateDb,
    `CREATE TABLE IF NOT EXISTS webhook_deliveries (
      id TEXT PRIMARY KEY, webhook_id TEXT, event_id TEXT, event_type TEXT,
      status TEXT, status_code INTEGER, error TEXT, created_at TEXT
    )`,
  );
  // Same rationale as idx_notifications_recipient above — always read as "most recent
  // attempts for one webhook, newest first."
  run(stateDb, `CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_webhook ON webhook_deliveries(webhook_id, created_at)`);
}

/**
 * One-time catch-up for issues that predate the AI-Agents-are-not-assignees split: any
 * agent-kind id still sitting in `assignee_ids` (from before `agent_assignments` existed) is
 * moved there instead — simple membership, same as every other issue's `agent_assignments`
 * (see domain/issue.ts; this list no longer ties an agent to a specific human it acted "on
 * behalf of"). Raw SQL, not the repository/mapper layer, since this reads `assignee_ids`
 * directly rather than going through the mapped `Issue` type.
 */
export function backfillAgentAssignments(): void {
  const agentIds = new Set(all<{ id: string }>(stateDb, `SELECT id FROM users WHERE kind = 'agent'`).map((r) => r.id));
  if (agentIds.size === 0) return;

  const rows = all<{ id: string; assignee_ids: string | null; agent_assignments: string | null }>(
    stateDb,
    `SELECT id, assignee_ids, agent_assignments FROM issues`,
  );
  for (const row of rows) {
    const assigneeIds: string[] = row.assignee_ids ? JSON.parse(row.assignee_ids) : [];
    const stray = assigneeIds.filter((id) => agentIds.has(id));
    if (stray.length === 0) continue;

    const agentAssignments: string[] = row.agent_assignments ? JSON.parse(row.agent_assignments) : [];
    const mergedAgentAssignments = [...new Set([...agentAssignments, ...stray])];
    const humanAssigneeIds = assigneeIds.filter((id) => !agentIds.has(id));
    run(stateDb, `UPDATE issues SET assignee_ids = ?, agent_assignments = ? WHERE id = ?`, [
      JSON.stringify(humanAssigneeIds),
      JSON.stringify(mergedAgentAssignments),
      row.id,
    ]);
  }
}

/**
 * One-time catch-up for issues that predate the single-`assignee_id` -> multi-`assignee_ids`
 * split: copies the old column's value into the new JSON array column so upgrading doesn't
 * silently unassign every already-assigned issue. `assignee_id` only still exists on databases
 * created before this split (SQLite's `ALTER TABLE ADD COLUMN` never removes it), so this is a
 * no-op on a fresh database.
 */
export function backfillIssueAssignees(): void {
  const columns = all<{ name: string }>(stateDb, `PRAGMA table_info(issues)`);
  if (!columns.some((c) => c.name === 'assignee_id')) return;

  const rows = all<{ id: string; assignee_id: string | null; assignee_ids: string | null }>(
    stateDb,
    `SELECT id, assignee_id, assignee_ids FROM issues WHERE assignee_id IS NOT NULL`,
  );
  for (const row of rows) {
    const existing: string[] = row.assignee_ids ? JSON.parse(row.assignee_ids) : [];
    if (existing.length > 0) continue;
    run(stateDb, `UPDATE issues SET assignee_ids = ? WHERE id = ?`, [JSON.stringify([row.assignee_id]), row.id]);
  }
}

/**
 * One-time catch-up for agent runs that predate the `agent_runs.issue_id` column: derives it
 * from the triggering event's subject, mirroring the resolution `resolveAgentRun` used to do
 * directly before this column existed — without this, approving a pre-existing run fails with
 * "Could not resolve the issue this run was about."
 */
export function backfillAgentRunIssueIds(): void {
  const rows = all<{ id: string; triggering_event_id: string }>(
    stateDb,
    `SELECT id, triggering_event_id FROM agent_runs WHERE issue_id IS NULL`,
  );
  for (const row of rows) {
    const event = get<{ subject_type: string; subject_id: string }>(
      eventsDb,
      `SELECT subject_type, subject_id FROM events WHERE id = ?`,
      [row.triggering_event_id],
    );
    if (event?.subject_type === 'issue') {
      run(stateDb, `UPDATE agent_runs SET issue_id = ? WHERE id = ?`, [event.subject_id, row.id]);
    }
  }
}

/** One-time catch-up for projects that predate the `color` column — assigns each a color from {@link PROJECT_COLORS}, cycling in `created_at` order so the assignment is stable across repeated boots. */
export function backfillProjectColors(): void {
  const rows = all<{ id: string; color: string | null }>(stateDb, `SELECT id, color FROM project ORDER BY created_at ASC`);
  let i = 0;
  for (const row of rows) {
    if (row.color) {
      i++;
      continue;
    }
    run(stateDb, `UPDATE project SET color = ? WHERE id = ?`, [PROJECT_COLORS[i % PROJECT_COLORS.length], row.id]);
    i++;
  }
}

/** Gives labels made before they were colour-coded a colour, oldest first, so existing workspaces get the same treatment. */
export function backfillLabelColors(): void {
  const rows = all<{ id: string; color: string | null }>(stateDb, `SELECT rowid, id, color FROM labels ORDER BY rowid ASC`);
  rows.forEach((row, i) => {
    if (!row.color) run(stateDb, `UPDATE labels SET color = ? WHERE id = ?`, [PROJECT_COLORS[i % PROJECT_COLORS.length], row.id]);
  });
}

export function migrateEventsDb(): void {
  run(
    eventsDb,
    `CREATE TABLE IF NOT EXISTS events (
      id TEXT PRIMARY KEY, workspace_id TEXT, sequence INTEGER, occurred_at TEXT,
      actor TEXT, subject_type TEXT, subject_id TEXT, payload TEXT
    )`,
  );
  run(eventsDb, `CREATE UNIQUE INDEX IF NOT EXISTS idx_events_sequence ON events(sequence)`);
  // `nextSequence` runs MAX(sequence) per workspace on every append, and every read filters by workspace.
  run(eventsDb, `CREATE INDEX IF NOT EXISTS idx_events_workspace_sequence ON events(workspace_id, sequence)`);
  // `issue_id` is denormalized out of the JSON payload so an issue's Activity tab is an index lookup rather
  // than loading and JSON-parsing the whole log. Rows written before this column existed are backfilled once
  // here (json_extract), and every new row sets it in appendEvent.
  addColumnIfMissing('events', 'issue_id', 'TEXT', eventsDb);
  run(eventsDb, `UPDATE events SET issue_id = json_extract(payload, '$.issueId') WHERE issue_id IS NULL AND payload LIKE '%"issueId"%'`);
  run(eventsDb, `CREATE INDEX IF NOT EXISTS idx_events_issue ON events(issue_id, sequence)`);
  // The stats report only looks at the last 30 days; this lets it read just those events instead of the whole log.
  run(eventsDb, `CREATE INDEX IF NOT EXISTS idx_events_workspace_time ON events(workspace_id, occurred_at)`);
}
