import { derived, get, writable } from 'svelte/store';
import type {
  Agent,
  AgentRun,
  Attachment,
  AutomationRule,
  Board,
  Comment,
  FieldDefinition,
  FieldValue,
  GitRepoLink,
  Issue,
  IssueLink,
  IssueLinkType,
  IssueType,
  Label,
  Project,
  ProjectFeatureFlags,
  SavedView,
  FilterQuery,
  Sprint,
  StatusCategory,
  Team,
  User,
  WebhookSubscriptionPublic,
  Workflow,
  Worklog,
  Workspace,
  WorkspaceFeatureFlags,
  WorkspaceInvite,
  WorkspaceMember,
  WorkspaceRole,
} from '$domain';
import { activeLoans, DEFAULT_FEATURE_FLAGS, DEFAULT_WORKSPACE_FEATURE_FLAGS } from '$domain';
import {
  addAttachment as apiAddAttachment,
  AuthError,
  addIssueLink as apiAddIssueLink,
  addWorklog as apiAddWorklog,
  assignAgentToIssue as apiAssignAgentToIssue,
  unassignAgentFromIssue as apiUnassignAgentFromIssue,
  completeSprint as apiCompleteSprint,
  createIssue as apiCreateIssue,
  createSprint as apiCreateSprint,
  createSavedView as apiCreateSavedView,
  deleteSavedView as apiDeleteSavedView,
  deleteComment as apiDeleteComment,
  deleteIssue as apiDeleteIssue,
  createProject as apiCreateProject,
  createTeam as apiCreateTeam,
  listTeams as apiListTeams,
  lendToTeam as apiLendToTeam,
  endTeamLoan as apiEndTeamLoan,
  updateTeam as apiUpdateTeam,
  deleteTeam as apiDeleteTeam,
  type TeamChanges,
  createWorkspaceInvite as apiCreateWorkspaceInvite,
  fetchBootstrap,
  getGitRepoLink,
  linkGitRepo as apiLinkGitRepo,
  listWorkspaceInvites as apiListWorkspaceInvites,
  unlinkGitRepo as apiUnlinkGitRepo,
  patchIssueStatus,
  postComment,
  updateComment as apiUpdateComment,
  removeAttachment as apiRemoveAttachment,
  removeIssueLink as apiRemoveIssueLink,
  removeWorkspaceMember as apiRemoveWorkspaceMember,
  revokeWorkspaceInvite as apiRevokeWorkspaceInvite,
  setIssueField as apiSetIssueField,
  startSprint as apiStartSprint,
  updateIssue as apiUpdateIssue,
  updateProject as apiUpdateProject,
  updateWorkspaceFeatures as apiUpdateWorkspaceFeatures,
  updateWorkspaceMemberRole as apiUpdateWorkspaceMemberRole,
} from '../api';
import { t } from '../i18n';
import { legalColumnTarget, openBlockerKeys, removeCommentSubtree } from '../util';
import { currentUser, setCurrentUser } from './auth';
import { pushToast } from './toast';
import { readMigrated } from '../legacyStorage';

/** Key used to persist which project was last active, so a reload lands back on it. */
const CURRENT_PROJECT_STORAGE_KEY = 'workhorse-current-project';
const LEGACY_CURRENT_PROJECT_STORAGE_KEY = 'anvil.currentProjectId';

/** Whether {@link initWorkspace} has completed successfully. */
export const loaded = writable(false);
/** Set if {@link initWorkspace} failed — see the error screen in App.svelte. */
export const loadError = writable<string | null>(null);

/** Which top-level screen is showing: the board, sprint planning, my issues, stats, or Settings (which also holds the project and workspace/members screens as tabs). */
export const currentView = writable<'board' | 'backlog' | 'settings' | 'stats' | 'myIssues'>('board');

/**
 * Every tab of the Settings screen, in the order they appear. Defined here (not in Settings.svelte) so the
 * type below can be shared: 'Git' is the workspace-level GitHub connections tab, the project's own repo link
 * is 'ProjectGit'.
 */
export const SETTINGS_TABS = ['Profile', 'Appearance', 'Project', 'ProjectGit', 'Members', 'Teams', 'Labels', 'Fields', 'Workflow', 'Automations', 'Agents', 'Git', 'Webhooks', 'Features'] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number];

/**
 * Settings tab to land on next time Settings mounts — set by the TopBar "New…" menu (e.g.
 * "New Label" should open Settings already on the Labels tab). Settings.svelte reads and
 * clears this on mount. Typed, so a misspelt or renamed tab is a compile error at the caller; a jump to a
 * tab that is currently hidden (its module is switched off) is ignored by Settings rather than misrouted.
 */
export const settingsJumpTab = writable<SettingsTab | null>(null);

// Reference data plus mutable issue/comment state, all populated from the API by
// initWorkspace and otherwise treated as read-only by components — every write goes
// through one of the functions below so it's reflected on the server too.
export const workspace = writable<Workspace | null>(null);
export const users = writable<User[]>([]);
export const workspaceMembers = writable<WorkspaceMember[]>([]);
/** Which optional modules an owner/admin has switched on for the workspace — everything on until the workspace loads, so nothing flickers away at startup. */
export const workspaceFeatures = derived(workspace, ($w) => $w?.featureFlags ?? DEFAULT_WORKSPACE_FEATURE_FLAGS);
/** Whether the signed-in user may change workspace-level settings (owner or admin). */
export const isWorkspaceAdmin = derived([workspaceMembers, currentUser], ([$members, $me]) => {
  const role = $members.find((m) => m.userId === $me?.id)?.role;
  return role === 'owner' || role === 'admin';
});
/** Whether the signed-in user owns the workspace, which is what changing teams takes. */
export const isWorkspaceOwner = derived([workspaceMembers, currentUser], ([$members, $me]) => $members.find((m) => m.userId === $me?.id)?.role === 'owner');
/** Whether the signed-in user is a guest, who can look at the workspace's setup but not change most of it. */
export const isGuest = derived([workspaceMembers, currentUser], ([$members, $me]) => $members.find((m) => m.userId === $me?.id)?.role === 'guest');
/** The workspace's organizational structure: nested teams, a flat list linked by `parentId`. */
export const teams = writable<Team[]>([]);

// A loan can run out while the app is open, and nothing is sent when it does. So when the next one is due, it is dropped
// here, which updates everything built on the teams: counts, search, the profile card.
let loanTimer: ReturnType<typeof setTimeout> | undefined;
teams.subscribe((list) => {
  clearTimeout(loanTimer);
  const now = Date.now();
  const next = Math.min(...list.flatMap((t) => activeLoans(t, now)).map((l) => Date.parse(l.endsAt)));
  if (!Number.isFinite(next)) return;
  // setTimeout can't count past about 24 days; waking early just schedules the rest.
  loanTimer = setTimeout(() => teams.update((all) => all.map((t) => ({ ...t, loans: activeLoans(t) }))), Math.min(next - now + 50, 2 ** 31 - 1));
});
/** Pending signup pre-approvals — not part of bootstrap (owner/admin-only data, fetched on demand when the Members settings tab mounts for one). */
export const workspaceInvites = writable<WorkspaceInvite[]>([]);
export const agents = writable<Agent[]>([]);
export const agentRuns = writable<AgentRun[]>([]);
export const statusCategories = writable<StatusCategory[]>([]);
export const workflow = writable<Workflow | null>(null);
export const projects = writable<Project[]>([]);
export const currentProjectId = writable<string | null>(null);
/** The currently active project, derived from {@link projects}/{@link currentProjectId} — the replacement for the old singular `project` store now that a workspace can hold many. */
export const currentProject = derived([projects, currentProjectId], ([$projects, $id]) => $projects.find((p) => p.id === $id) ?? null);
/** The active project's feature flags — falls back to everything-on if no project has loaded yet (avoids flicker-hiding UI during initial load). */
export const featureFlags = derived(currentProject, ($p) => $p?.featureFlags ?? DEFAULT_FEATURE_FLAGS);
export const issueTypes = writable<IssueType[]>([]);
export const labels = writable<Label[]>([]);
export const fieldDefinitions = writable<FieldDefinition[]>([]);
export const sprints = writable<Sprint[]>([]);
export const board = writable<Board | null>(null);
export const savedViews = writable<SavedView[]>([]);
export const automationRules = writable<AutomationRule[]>([]);
export const webhookSubscriptions = writable<WebhookSubscriptionPublic[]>([]);
export const issuesStore = writable<Issue[]>([]);
export const issueLinks = writable<IssueLink[]>([]);

/** Ids of every status whose category is 'done' — what "finished" means for blockers, overdue styling and the like. */
export const doneStatusIds = derived([workflow, statusCategories], ([$workflow, $categories]) => {
  const done = new Set($categories.filter((c) => c.type === 'done').map((c) => c.id));
  return new Set(($workflow?.statuses ?? []).filter((s) => done.has(s.categoryId)).map((s) => s.id));
});

/** Issue id -> keys of the unfinished issues blocking it. Recomputed only when links, issues or the workflow change, so a board of cards does one lookup each. */
export const openBlockers = derived([issueLinks, issuesStore, doneStatusIds], ([$links, $issues, $done]) => openBlockerKeys($links, $issues, $done));
export const comments = writable<Comment[]>([]);
export const worklogs = writable<Worklog[]>([]);
export const attachments = writable<Attachment[]>([]);
/** The current project's linked git repo, if any — set/cleared from Settings' Git tab, never bootstrapped (scoped, lazily-loaded, and it must never carry the PAT). */
export const gitRepoLink = writable<GitRepoLink | null>(null);

/** Which issue the drawer is showing, if any. */
export const selectedIssueId = writable<string | null>(null);

/**
 * Loads the workspace from the API and populates every store above. Called once from
 * `App.svelte` on mount, and also re-called as a catch-up refetch (WS reconnect, and ws.ts's
 * default-case fallback for agent/automation/git events) — so it shares {@link latestLoadToken}
 * with {@link switchProject} to guard against whichever of the two resolves last winning even
 * when it's the stale one.
 * Sets {@link loadError} instead of throwing, so the UI can render a clear "couldn't reach the
 * API" state rather than a blank page.
 */
export async function initWorkspace(): Promise<void> {
  const token = ++latestLoadToken;
  try {
    const previousProjectId = get(currentProjectId);
    const persistedProjectId = readMigrated(CURRENT_PROJECT_STORAGE_KEY, LEGACY_CURRENT_PROJECT_STORAGE_KEY) ?? undefined;
    const data = await fetchBootstrap(persistedProjectId);
    if (token !== latestLoadToken) return; // a switchProject/initWorkspace call started after this one superseded it
    workspace.set(data.workspace);
    users.set(data.users);
    // auth.ts's currentUser is a separate snapshot, only ever written at login/signup or after
    // saving Account Settings — never refreshed from here otherwise. Without this, a profile
    // change made in another session/tab/device (or by an admin) would show correctly
    // everywhere that reads the live `users` store (assignee chips, comment authors, ...) but
    // never update the one place that reads `currentUser` instead: TopBar's own avatar button.
    const freshSelf = data.users.find((u) => u.id === get(currentUser)?.id);
    if (freshSelf) setCurrentUser(freshSelf);
    workspaceMembers.set(data.workspaceMembers);
    teams.set(data.teams ?? []);
    agents.set(data.agents);
    agentRuns.set(data.agentRuns);
    statusCategories.set(data.statusCategories);
    workflow.set(data.workflow);
    projects.set(data.projects);
    currentProjectId.set(data.currentProjectId);
    localStorage.setItem(CURRENT_PROJECT_STORAGE_KEY, data.currentProjectId);
    labels.set(data.labels);
    fieldDefinitions.set(data.fieldDefinitions);
    automationRules.set(data.automationRules);
    webhookSubscriptions.set(data.webhookSubscriptions);
    applyProjectScopedBootstrap(data);
    // Only clear the selection when this catch-up refetch actually landed on a different
    // project than before (e.g. the previously-active project was archived/deleted server-side
    // and the bootstrap fell back to another one) — otherwise the user may still be looking at
    // a perfectly valid issue in the same project and shouldn't be kicked back to the list.
    if (data.currentProjectId !== previousProjectId) selectedIssueId.set(null);
    // Not part of Bootstrap (see gitRepoLink's own doc comment) but still loaded eagerly here,
    // not lazily per-drawer-open, since it's small (never carries the token) and every
    // IssueDrawer needs to know synchronously whether to show its Branch section.
    const gitRepoLinkResult = data.workspace.featureFlags.git ? await getGitRepoLink(data.currentProjectId).catch(() => null) : null;
    if (token !== latestLoadToken) return; // a switchProject/initWorkspace call started during this await superseded it
    gitRepoLink.set(gitRepoLinkResult);
    loaded.set(true);
  } catch (err) {
    loadError.set(err instanceof Error ? err.message : 'Failed to load workspace');
  }
}

/**
 * The subset of a bootstrap response that varies per project — shared by {@link initWorkspace}
 * and {@link switchProject}. Deliberately does NOT touch {@link selectedIssueId} itself — each
 * caller clears it on its own terms (initWorkspace only if the project actually changed;
 * switchProject unconditionally, since the previous selection is always from the project being
 * left).
 */
function applyProjectScopedBootstrap(data: Awaited<ReturnType<typeof fetchBootstrap>>): void {
  issueTypes.set(data.issueTypes);
  sprints.set(data.sprints);
  board.set(data.board);
  savedViews.set(data.savedViews);
  issuesStore.set(data.issues);
  issueLinks.set(data.issueLinks);
  comments.set(data.comments);
  worklogs.set(data.worklogs);
  attachments.set(data.attachments);
}

/**
 * Guards {@link initWorkspace} and {@link switchProject} against clobbering each other's result
 * when both are in flight at once (e.g. a project switch racing a WS-triggered catch-up
 * refetch) — only the call that started most recently is allowed to actually apply its data,
 * regardless of which one it is or which resolves first.
 */
let latestLoadToken = 0;

/** Switches the active project: re-fetches its bootstrap slice and applies it, without touching workspace-global stores (users, workflow, labels, agents, etc. — re-setting them would be harmless but pointless). */
export async function switchProject(id: string): Promise<void> {
  const token = ++latestLoadToken;
  const [data, gitRepoLinkResult] = await Promise.all([fetchBootstrap(id), get(workspaceFeatures).git ? getGitRepoLink(id).catch(() => null) : Promise.resolve(null)]);
  if (token !== latestLoadToken) return; // a newer switchProject/initWorkspace call superseded this one while we were awaiting
  currentProjectId.set(id);
  localStorage.setItem(CURRENT_PROJECT_STORAGE_KEY, id);
  applyProjectScopedBootstrap(data);
  selectedIssueId.set(null); // the previous selection may be an issue from the project we just left
  gitRepoLink.set(gitRepoLinkResult);
}

/** Creates a new project, adds it to {@link projects}, and switches to it. */
export async function createNewProject(name: string, key: string, leadId?: string): Promise<void> {
  const { project } = await apiCreateProject({ name, key, leadId });
  projects.update((list) => [...list, project]);
  await switchProject(project.id);
}

/** Edits the currently active project (name/lead, or archives via `archivedAt`). */
export async function updateCurrentProject(changes: Partial<Pick<Project, 'name' | 'leadId' | 'archivedAt' | 'color' | 'featureFlags'>>): Promise<void> {
  const id = get(currentProjectId);
  if (!id) return;
  const updated = await apiUpdateProject(id, changes);
  projects.update((list) => list.map((p) => (p.id === id ? updated : p)));
}

/** Flips one feature flag on the active project, sending the whole merged flags object (a partial one would overwrite the others — see ProjectRepository.updateProject's shallow merge). */
export async function setFeatureFlag(flag: keyof ProjectFeatureFlags, enabled: boolean): Promise<void> {
  const current = get(featureFlags);
  await updateCurrentProject({ featureFlags: { ...current, [flag]: enabled } });
}

function replaceIssue(issue: Issue): void {
  issuesStore.update((list) => list.map((i) => (i.id === issue.id ? issue : i)));
}

/** Creates a new issue and adds it to {@link issuesStore}. Defaults `projectId` to the active project when the caller doesn't supply one. */
export async function createIssue(fields: Partial<Issue> & { title: string; issueTypeId: string }): Promise<Issue> {
  const { issue } = await apiCreateIssue({ projectId: get(currentProjectId) ?? undefined, ...fields });
  // The `issue.created` live event (ws.ts) usually lands before this response does and has already added the issue: adding
  // it again would list it twice, and any keyed list showing issues (the board's lanes, the epic picker) then throws.
  issuesStore.update((list) => (list.some((i) => i.id === issue.id) ? list : [...list, issue]));
  return issue;
}

/** Edits built-in issue fields (not custom field values — see {@link setIssueField}). */
export async function updateIssue(issueId: string, changes: Partial<Issue>): Promise<void> {
  const { issue } = await apiUpdateIssue(issueId, changes);
  replaceIssue(issue);
}

/** Attaches an AI agent to an issue — simple membership, like an assignee. */
export async function assignAgent(issueId: string, agentUserId: string): Promise<void> {
  const { issue } = await apiAssignAgentToIssue(issueId, agentUserId);
  replaceIssue(issue);
}

export async function unassignAgent(issueId: string, agentUserId: string): Promise<void> {
  const { issue } = await apiUnassignAgentFromIssue(issueId, agentUserId);
  replaceIssue(issue);
}

/** Links (or replaces) the current project's git repo, from Settings' Git tab. */
export async function linkGitRepo(projectId: string, body: { provider: string; owner: string; repo: string; defaultBranch?: string }): Promise<void> {
  gitRepoLink.set(await apiLinkGitRepo(projectId, body));
}

export async function unlinkGitRepo(projectId: string): Promise<void> {
  await apiUnlinkGitRepo(projectId);
  gitRepoLink.set(null);
}

/**
 * Moves an issue to a new status via the API, then applies the server's response to
 * {@link issuesStore}. The card only moves once the server confirms the change.
 */
export async function moveIssueToStatus(issueId: string, toStatusId: string): Promise<void> {
  const { issue } = await patchIssueStatus(issueId, toStatusId);
  replaceIssue(issue);
  // A nudge, not a rule: finishing something that still has an open blocker is allowed, but say so.
  const blockers = get(openBlockers).get(issueId);
  if (blockers?.length && get(doneStatusIds).has(toStatusId)) reportStatusChangeError(get(t)('linkedIssues.stillBlocked', { keys: blockers.join(', ') }));
}

/** The issue currently being dragged, so a column can tell during `dragover` (when the drag payload is unreadable) whether it would accept it. */
export const draggedIssueId = writable<string | null>(null);

/** A refused status change, shown as a toast. Moves start from drag-and-drop and menus that don't await anything, so without this a refusal would vanish as an unhandled rejection. */
function reportStatusChangeError(message: string): void {
  pushToast(message, 'error');
}

/** {@link moveIssueToStatus}, but a refusal becomes a visible notice instead of a rejection. Resolves to whether the issue moved. */
export async function tryMoveIssueToStatus(issueId: string, toStatusId: string): Promise<boolean> {
  try {
    await moveIssueToStatus(issueId, toStatusId);
    return true;
  } catch (err) {
    if (err instanceof AuthError) return false; // the session ended — the app is already back at the login screen
    reportStatusChangeError(get(t)('board.moveFailed', { reason: err instanceof Error ? err.message : String(err) }));
    return false;
  }
}

/**
 * Moves an issue into a board column: picks the column's first status the workflow lets this issue move to,
 * and does nothing (beyond a notice) if there isn't one. Dropping an issue on the column it is already in is
 * a quiet no-op. Every drag, keyboard move, and "move to" menu goes through here so they all follow the same rule.
 */
export async function moveIssueToColumn(issueId: string, columnStatusIds: string[]): Promise<boolean> {
  const issue = get(issuesStore).find((i) => i.id === issueId);
  if (!issue || columnStatusIds.includes(issue.statusId)) return false;
  const target = legalColumnTarget(get(workflow), columnStatusIds, issue.statusId);
  if (!target) {
    reportStatusChangeError(get(t)('board.moveNotAllowed'));
    return false;
  }
  return tryMoveIssueToStatus(issueId, target);
}

/** Sets one custom field's value on an issue. */
export async function setIssueField(issueId: string, fieldId: string, value: FieldValue['value']): Promise<void> {
  const { issue } = await apiSetIssueField(issueId, fieldId, value);
  replaceIssue(issue);
}

/** Deletes an issue everywhere it's cached locally. */
export async function deleteIssue(issueId: string): Promise<void> {
  await apiDeleteIssue(issueId);
  issuesStore.update((list) => list.filter((i) => i.id !== issueId));
  selectedIssueId.update((id) => (id === issueId ? null : id));
  // Mirrors the server's cascade delete (see IssueRepository) so these stores don't keep
  // stale rows for an issue that no longer exists until the next full bootstrap.
  comments.update((list) => list.filter((c) => c.issueId !== issueId));
  issueLinks.update((list) => list.filter((l) => l.sourceIssueId !== issueId && l.targetIssueId !== issueId));
  worklogs.update((list) => list.filter((w) => w.issueId !== issueId));
  attachments.update((list) => list.filter((a) => a.issueId !== issueId));
}

/** Posts a comment via the API, then appends the server's copy to {@link comments}. */
export async function addComment(issueId: string, body: string, parentCommentId?: string): Promise<void> {
  const { comment } = await postComment(issueId, body, parentCommentId);
  // The server broadcasts this same comment over the websocket as soon as it's persisted,
  // which can reach this same client (see ws.ts's own comment.created handler) before this
  // POST's response does — especially when the comment mentions an agent, since the request
  // handler does extra mention-detection/agent-triggering work before responding. Without this
  // check, both paths would append the same comment id, and Svelte's keyed {#each} over
  // comments (CommentThread.svelte) throws a hard duplicate-key error the moment that happens.
  comments.update((list) => (list.some((c) => c.id === comment.id) ? list : [...list, comment]));
}

export async function editComment(issueId: string, commentId: string, body: string): Promise<void> {
  const { comment } = await apiUpdateComment(issueId, commentId, body);
  comments.update((list) => list.map((c) => (c.id === commentId ? comment : c)));
}

/** Deletes a comment and every reply beneath it, mirroring the server's cascade (see IssueRepository.deleteComment) locally instead of waiting on a full reload to see the whole subtree gone. */
export async function removeComment(issueId: string, commentId: string): Promise<void> {
  await apiDeleteComment(issueId, commentId);
  comments.update((list) => removeCommentSubtree(list, commentId));
}

export async function addIssueLink(issueId: string, type: IssueLinkType, targetIssueId: string): Promise<void> {
  const { link } = await apiAddIssueLink(issueId, type, targetIssueId);
  // The `issue.linked` live event (ws.ts) usually lands before this response does and has already added the link —
  // adding it again would put the same id in the list twice and break any keyed list rendering it.
  issueLinks.update((list) => (list.some((l) => l.id === link.id) ? list : [...list, link]));
}

export async function removeIssueLink(issueId: string, linkId: string): Promise<void> {
  await apiRemoveIssueLink(issueId, linkId);
  issueLinks.update((list) => list.filter((l) => l.id !== linkId));
}

export async function logWork(issueId: string, timeSpentSeconds: number, note?: string): Promise<void> {
  const { worklog, issue } = await apiAddWorklog(issueId, timeSpentSeconds, note);
  worklogs.update((list) => [...list, worklog]);
  replaceIssue(issue);
}

export async function addAttachment(issueId: string, fileName: string, url: string): Promise<void> {
  const { attachment } = await apiAddAttachment(issueId, fileName, url);
  attachments.update((list) => [...list, attachment]);
}

export async function removeAttachment(attachmentId: string): Promise<void> {
  await apiRemoveAttachment(attachmentId);
  attachments.update((list) => list.filter((a) => a.id !== attachmentId));
}

export async function createSprint(name: string, goal?: string, startDate?: string, endDate?: string): Promise<void> {
  const id = get(currentProjectId);
  if (!id) return;
  const sprint = await apiCreateSprint(id, name, goal, startDate, endDate);
  sprints.update((list) => [...list, sprint]);
}

/** Saves a named search/filter as a view; shows up in the Views menu for its owner (and everyone, if shared). */
export async function saveView(name: string, isShared: boolean, query: FilterQuery): Promise<void> {
  const view = await apiCreateSavedView(name, isShared, query);
  savedViews.update((list) => [...list, view]);
}

export async function removeView(id: string): Promise<void> {
  await apiDeleteSavedView(id);
  savedViews.update((list) => list.filter((v) => v.id !== id));
}

function replaceSprint(sprint: Sprint): void {
  sprints.update((list) => list.map((s) => (s.id === sprint.id ? sprint : s)));
}

export async function startSprint(id: string): Promise<void> {
  const { sprint } = await apiStartSprint(id);
  replaceSprint(sprint);
}

/** Completes a sprint. `moveUnfinishedTo` is where what isn't done goes: a sprint's id, or `null` for the backlog. */
export async function completeSprint(id: string, moveUnfinishedTo?: string | null): Promise<void> {
  const { sprint, movedIssueIds = [] } = await apiCompleteSprint(id, moveUnfinishedTo);
  replaceSprint(sprint);
  if (movedIssueIds.length) {
    const moved = new Set(movedIssueIds);
    issuesStore.update((list) => list.map((i) => (moved.has(i.id) ? { ...i, sprintId: moveUnfinishedTo ?? undefined } : i)));
  }
}

/** Switches one optional module on or off for the whole workspace (owners/admins only — the server enforces it). */
export async function setWorkspaceFeature(flag: keyof WorkspaceFeatureFlags, enabled: boolean): Promise<void> {
  workspace.set(await apiUpdateWorkspaceFeatures({ [flag]: enabled }));
}

export async function updateWorkspaceMemberRole(userId: string, role: WorkspaceRole): Promise<void> {
  const member = await apiUpdateWorkspaceMemberRole(userId, role);
  workspaceMembers.update((list) => list.map((m) => (m.userId === userId ? member : m)));
}

export async function removeWorkspaceMember(userId: string): Promise<void> {
  await apiRemoveWorkspaceMember(userId);
  workspaceMembers.update((list) => list.filter((m) => m.userId !== userId));
  // The server takes them out of their teams too.
  teams.update((list) => list.map((t) => ({ ...t, memberIds: t.memberIds.filter((id) => id !== userId), loans: t.loans?.filter((l) => l.userId !== userId), leadId: t.leadId === userId ? undefined : t.leadId })));
}

/** A team for Settings' Teams tab to open next time it can — set by clicking a notification about it. Cleared by that tab. */
export const teamToOpen = writable<string | null>(null);

/** Fetches the teams again. Used on hearing that one changed; if it fails, what is already loaded stays. */
export async function refreshTeams(): Promise<void> {
  try {
    teams.set(await apiListTeams());
  } catch {
    // The next full load brings them up to date.
  }
}

export async function createTeam(team: TeamChanges & { name: string }): Promise<Team> {
  const created = await apiCreateTeam(team);
  teams.update((list) => [...list, created]);
  return created;
}

export async function updateTeam(id: string, changes: TeamChanges): Promise<void> {
  const updated = await apiUpdateTeam(id, changes);
  teams.update((list) => list.map((t) => (t.id === id ? updated : t)));
}

export async function lendToTeam(teamId: string, userId: string, endsAt: string): Promise<void> {
  const updated = await apiLendToTeam(teamId, userId, endsAt);
  teams.update((list) => list.map((t) => (t.id === teamId ? updated : t)));
}

export async function endTeamLoan(teamId: string, userId: string): Promise<void> {
  const updated = await apiEndTeamLoan(teamId, userId);
  teams.update((list) => list.map((t) => (t.id === teamId ? updated : t)));
}

export async function deleteTeam(id: string): Promise<void> {
  teams.set(await apiDeleteTeam(id));
}

export async function fetchWorkspaceInvites(): Promise<void> {
  workspaceInvites.set(await apiListWorkspaceInvites());
}

export async function createWorkspaceInvite(email: string, role: WorkspaceRole): Promise<void> {
  const invite = await apiCreateWorkspaceInvite(email, role);
  workspaceInvites.update((list) => [...list, invite]);
}

export async function revokeWorkspaceInvite(id: string): Promise<void> {
  await apiRevokeWorkspaceInvite(id);
  workspaceInvites.update((list) => list.filter((i) => i.id !== id));
}
