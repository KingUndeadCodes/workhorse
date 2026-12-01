/** Entry point: boots both databases, wires the OO container, creates the minimal structural rows if `state.db` is brand new (see seed.ts — no sample content), then serves the Hono app (app.ts) on `PORT`, defaulting to 8787. */
import { serve } from '@hono/node-server';
import { app } from './app';
import { initContainer, planningRepo, userGitConnectionRepo, userRepo, workflowRepo, workspaceRepo } from './container';
import { flushPersistence, initDatabases, persistEvents, persistState } from './db/core';
import {
  backfillAgentAssignments,
  backfillAgentRunIssueIds,
  backfillIssueAssignees,
  backfillLabelColors,
  backfillProjectColors,
  migrateEventsDb,
  migrateStateDb,
} from './db/schema';
import { bootstrapDatabase } from './seed';
import { initWebSocketServer } from './ws';

const { isFreshState } = await initDatabases();
migrateStateDb();
migrateEventsDb();
initContainer();
// Awaited, not fire-and-forget: a request that arrived mid-pass could otherwise read a row before it is encrypted.
await userGitConnectionRepo.encryptLegacyPlaintext();

if (isFreshState) bootstrapDatabase();

/**
 * One-time catch-up for accounts created before workspace membership existed: gives every
 * human user with no `workspace_members` row a role, oldest account first as 'owner' so
 * there's always exactly one owner rather than none. New signups get their row directly in
 * `UserRepository.createHuman`'s caller (see routes/auth.ts) and never hit this path.
 */
async function backfillWorkspaceMembers(): Promise<void> {
  const existingIds = new Set((await workspaceRepo.listMembers()).map((m) => m.userId));
  const missing = (await userRepo.list())
    .filter((u) => u.kind === 'human' && !existingIds.has(u.id))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  if (missing.length === 0) return;
  const hasOwner = await workspaceRepo.hasOwner();
  const workspaceId = (await workspaceRepo.getWorkspace()).id;
  for (let i = 0; i < missing.length; i++) {
    const role = !hasOwner && i === 0 ? 'owner' : 'member';
    await workspaceRepo.addMember(workspaceId, missing[i].id, role, missing[i].createdAt);
  }
  persistState();
}
await backfillWorkspaceMembers();

/**
 * One-time catch-up for statuses created before {@link workflowRouter}'s status-creation
 * route started placing new statuses into a matching board column — without this, a status
 * like a custom "In Review" under In Progress exists and can be assigned to an issue, but
 * that issue then has nowhere to render on the Board (see PlanningRepository.addStatusToMatchingColumn).
 */
async function backfillBoardColumns(): Promise<void> {
  const workflow = await workflowRepo.getWorkflow();
  const statusCategoryById = new Map(workflow.statuses.map((s) => [s.id, s.categoryId]));
  for (const status of workflow.statuses) {
    await planningRepo.addStatusToMatchingColumn(status.id, status.categoryId, statusCategoryById);
  }
}
await backfillBoardColumns();
await planningRepo.dedupeAllBoardColumns();
backfillIssueAssignees();
backfillAgentAssignments();
backfillAgentRunIssueIds();
backfillProjectColors();
backfillLabelColors();
persistState();
persistEvents(); // the events-db migration (index + issue_id backfill) has no other reason to be written yet
flushPersistence();

// Saves are coalesced (see db/coalescingWriter.ts), so anything still owed when the process is asked to stop
// has to be written now rather than lost.
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    try {
      flushPersistence();
    } finally {
      process.exit(0);
    }
  });
}
process.on('beforeExit', () => flushPersistence());

// Node ends the process on an unhandled rejection by default, so one forgotten `.catch` anywhere would take the whole
// API down with whatever was still waiting to be saved. Log it and carry on; a synchronous throw nothing caught leaves
// the process in an unknown state, so that one saves what it can and exits.
process.on('unhandledRejection', (reason) => {
  console.error('Unhandled promise rejection:', reason);
});
process.on('uncaughtException', (err) => {
  console.error('Uncaught exception:', err);
  try {
    flushPersistence();
  } finally {
    process.exit(1);
  }
});

const port = Number(process.env.PORT ?? 8787);

// Every interface unless WORKHORSE_HOST names one (/ui-review's throwaway copy listens on this computer only). Not plain
// HOST: some shells and build tools set that to the machine's name.
const hostname = process.env.WORKHORSE_HOST?.trim() || undefined;

const httpServer = serve({ fetch: app.fetch, port, hostname }, (info) => {
  console.log(`Workhorse API listening on http://localhost:${info.port}`);
});
initWebSocketServer(httpServer);
