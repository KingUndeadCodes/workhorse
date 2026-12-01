import { get as getStore } from 'svelte/store';
import type {
  Agent,
  AgentApprovalPolicy,
  AgentBudget,
  AgentRun,
  ActorRef,
  Attachment,
  AutomationAction,
  AutomationRule,
  Board,
  Comment,
  Branch,
  EventEnvelope,
  EventType,
  FieldDefinition,
  FieldValue,
  GitRepoLink,
  GitRepoSummary,
  UserGitConnectionPublic,
  Issue,
  IssueLink,
  IssueLinkType,
  IssueType,
  Label,
  Notification,
  Project,
  SavedView,
  FilterQuery,
  Sprint,
  StatusCategory,
  Team,
  User,
  WebhookDelivery,
  WebhookSubscription,
  WebhookSubscriptionPublic,
  Workflow,
  WorkflowStatus,
  WorkflowTransition,
  Worklog,
  Workspace,
  WorkspaceFeatureFlags,
  WorkspaceInvite,
  WorkspaceMember,
  WorkspaceRole,
  WorkspaceStats,
} from '$domain';
import { authToken, clearAuth } from './stores/auth';

/**
 * Mirrors the server's `GET /api/bootstrap` response — defined here from domain types,
 * not imported from the server package, so the frontend depends on the API contract
 * rather than the server's internal storage shape.
 */
export interface Bootstrap {
  workspace: Workspace;
  users: User[];
  workspaceMembers: WorkspaceMember[];
  agents: Agent[];
  agentRuns: AgentRun[];
  statusCategories: StatusCategory[];
  workflow: Workflow;
  projects: Project[];
  currentProjectId: string;
  teams: Team[];
  issueTypes: IssueType[];
  labels: Label[];
  fieldDefinitions: FieldDefinition[];
  sprints: Sprint[];
  board: Board;
  savedViews: SavedView[];
  automationRules: AutomationRule[];
  webhookSubscriptions: WebhookSubscriptionPublic[];
  issues: Issue[];
  issueLinks: IssueLink[];
  comments: Comment[];
  worklogs: Worklog[];
  attachments: Attachment[];
  events: EventEnvelope[];
  sequence: number;
}

const BASE = '/api';

/** Thrown when a request comes back 401 — the token is missing/expired/invalid. */
export class AuthError extends Error {
  constructor() {
    super('unauthorized');
  }
}

/** Thrown for any other failed request. The message is the server's own `{ error }` text when it sent one, so it is fit to show to the person. */
export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

function authHeaders(): Record<string, string> {
  const token = getStore(authToken);
  return token ? { authorization: `Bearer ${token}` } : {};
}

/** Parses a fetch {@link Response} as JSON, throwing if the request failed. */
async function json<T>(res: Response): Promise<T> {
  if (res.status === 401) {
    clearAuth();
    throw new AuthError();
  }
  if (!res.ok) {
    // Route handlers send `{ error: "..." }` for expected failures (e.g. "can't delete the
    // Done category") — surface that instead of a bare status code whenever it's present.
    const body = await res.json().catch(() => null);
    throw new ApiError(body?.error ?? `${res.status} ${res.statusText}`, res.status);
  }
  return res.json() as Promise<T>;
}

/**
 * `JSON.stringify` silently drops any key whose value is `undefined` instead of serializing it —
 * so `{ storyPoints: value ? Number(value) : undefined }`, the natural way to write "clear this
 * field," never actually reaches the server: the key just vanishes from the request body, and
 * every PATCH route here treats a missing key as "leave it alone" (`'field' in body`), not
 * "clear it." Every server route already treats an explicit `null` as the clear signal instead,
 * so converting `undefined` to `null` here — once, at the transport layer — makes "set this to
 * undefined to clear it" work everywhere, present and future, without every call site having to
 * remember the `null` convention on its own (this exact bug was independently hit and fixed for
 * storyPoints, sprintId, and dueDate before landing here).
 */
function undefinedToNull(_key: string, value: unknown): unknown {
  return value === undefined ? null : value;
}

function post<T>(path: string, body: unknown): Promise<T> {
  return fetch(`${BASE}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...authHeaders() }, body: JSON.stringify(body, undefinedToNull) }).then((r) => json<T>(r));
}
function patch<T>(path: string, body: unknown): Promise<T> {
  return fetch(`${BASE}${path}`, { method: 'PATCH', headers: { 'content-type': 'application/json', ...authHeaders() }, body: JSON.stringify(body, undefinedToNull) }).then((r) => json<T>(r));
}
function put<T>(path: string, body: unknown): Promise<T> {
  return fetch(`${BASE}${path}`, { method: 'PUT', headers: { 'content-type': 'application/json', ...authHeaders() }, body: JSON.stringify(body, undefinedToNull) }).then((r) => json<T>(r));
}
function del<T>(path: string): Promise<T> {
  return fetch(`${BASE}${path}`, { method: 'DELETE', headers: { ...authHeaders() } }).then((r) => json<T>(r));
}
function get<T>(path: string): Promise<T> {
  return fetch(`${BASE}${path}`, { headers: { ...authHeaders() } }).then((r) => json<T>(r));
}

/** Loads the read model for one project (plus every workspace-global list) — called on app start and whenever the active project switches. `projectId` omitted defaults to the server's first project. */
export function fetchBootstrap(projectId?: string): Promise<Bootstrap> {
  return get<Bootstrap>(projectId ? `/bootstrap?projectId=${encodeURIComponent(projectId)}` : '/bootstrap');
}

/**
 * A lightweight entry in an issue's Activity list — enough to render the collapsed row
 * (who, what kind of thing, when) without the full payload. The full details (e.g. a status
 * change's from/to names, a comment's complete body) are only fetched via
 * {@link fetchEventDetail}, and only for the one entry the user actually expands.
 */
export interface ActivityEventSummary {
  id: string;
  occurredAt: string;
  actor: ActorRef;
  type: EventType;
}

/** Fetches the (lightweight) log of every event concerning one issue (oldest first) — powers its Activity tab. */
export function fetchIssueEvents(issueId: string): Promise<{ events: ActivityEventSummary[] }> {
  return get<{ events: ActivityEventSummary[] }>(`/issues/${issueId}/events`);
}

/** A one-time, 30-second pass for opening the live-update websocket — the websocket URL carries this instead of the long-lived login token, so a logged URL isn't a credential. */
export function fetchWsTicket(): Promise<{ ticket: string }> {
  return post('/ws-ticket', {});
}

/** Fetches one event's full payload — called only when a user expands that Activity row. */
export function fetchEventDetail(eventId: string): Promise<{ event: EventEnvelope }> {
  return get<{ event: EventEnvelope }>(`/events/${eventId}`);
}

/** Fetches every event with `sequence` greater than the given one. */
export function fetchEventsSince(sequence: number): Promise<EventEnvelope[]> {
  return get<EventEnvelope[]>(`/events?since=${sequence}`);
}

/** Workspace-wide activity/time-spent report for all three windows (24h/1w/30d) in one call. */
export function fetchStats(): Promise<WorkspaceStats> {
  return get<WorkspaceStats>('/stats');
}

/** Every open issue assigned to the caller, across every project — powers the "My Issues" view. */
export function fetchAssignedToMe(): Promise<Issue[]> {
  return get<Issue[]>('/issues/assigned-to-me');
}

// ---- Issues -----------------------------------------------------------------

export function createIssue(fields: Partial<Issue> & { title: string; issueTypeId: string }): Promise<{ issue: Issue; event: EventEnvelope }> {
  return post('/issues', fields);
}

export function updateIssue(issueId: string, changes: Partial<Issue>): Promise<{ issue: Issue }> {
  return patch(`/issues/${issueId}`, changes);
}

export function patchIssueStatus(issueId: string, statusId: string): Promise<{ issue: Issue; event: EventEnvelope | null }> {
  return patch(`/issues/${issueId}`, { statusId });
}

export function setIssueField(issueId: string, fieldId: string, value: FieldValue['value']): Promise<{ issue: Issue; event: EventEnvelope }> {
  return patch(`/issues/${issueId}/fields/${fieldId}`, { value });
}

export function deleteIssue(issueId: string): Promise<{ event: EventEnvelope }> {
  return del(`/issues/${issueId}`);
}

export function postComment(issueId: string, body: string, parentCommentId?: string): Promise<{ comment: Comment; event: EventEnvelope }> {
  return post(`/issues/${issueId}/comments`, { body, parentCommentId });
}
export function updateComment(issueId: string, commentId: string, body: string): Promise<{ comment: Comment; event: EventEnvelope }> {
  return patch(`/issues/${issueId}/comments/${commentId}`, { body });
}
export function deleteComment(issueId: string, commentId: string): Promise<{ event: EventEnvelope }> {
  return del(`/issues/${issueId}/comments/${commentId}`);
}

export function addIssueLink(issueId: string, type: IssueLinkType, targetIssueId: string): Promise<{ link: IssueLink; event: EventEnvelope }> {
  return post(`/issues/${issueId}/links`, { type, targetIssueId });
}

export function removeIssueLink(issueId: string, linkId: string): Promise<{ event: EventEnvelope }> {
  return del(`/issues/${issueId}/links/${linkId}`);
}

/** Attaches an AI agent to an issue — simple membership, like an assignee. */
export function assignAgentToIssue(issueId: string, agentUserId: string): Promise<{ issue: Issue; event: EventEnvelope }> {
  return post(`/issues/${issueId}/agents`, { agentUserId });
}

export function unassignAgentFromIssue(issueId: string, agentUserId: string): Promise<{ issue: Issue; event: EventEnvelope }> {
  return del(`/issues/${issueId}/agents/${agentUserId}`);
}

export function addWorklog(issueId: string, timeSpentSeconds: number, note?: string): Promise<{ worklog: Worklog; issue: Issue; event: EventEnvelope }> {
  return post(`/issues/${issueId}/worklogs`, { timeSpentSeconds, note });
}

export function addAttachment(issueId: string, fileName: string, url: string): Promise<{ attachment: Attachment; event: EventEnvelope }> {
  return post(`/issues/${issueId}/attachments`, { fileName, url });
}

export function removeAttachment(attachmentId: string): Promise<{ ok: true }> {
  return del(`/attachments/${attachmentId}`);
}

// ---- Catalog: labels, fields ----------------------------

export function createLabel(name: string, color?: string): Promise<Label> {
  return post('/labels', { name, color });
}
export function updateLabel(id: string, changes: { name?: string; color?: string }): Promise<Label> {
  return patch(`/labels/${id}`, changes);
}
export function deleteLabel(id: string): Promise<{ ok: true }> {
  return del(`/labels/${id}`);
}

export function createField(field: Omit<FieldDefinition, 'id' | 'workspaceId'>): Promise<FieldDefinition> {
  return post('/fields', field);
}
export function deleteField(id: string): Promise<{ ok: true }> {
  return del(`/fields/${id}`);
}

// ---- Planning: sprints, saved views ---------------------------------------

export function createSprint(projectId: string, name: string, goal?: string, startDate?: string, endDate?: string): Promise<Sprint> {
  return post('/sprints', { projectId, name, goal, startDate, endDate });
}
export function startSprint(id: string): Promise<{ sprint: Sprint; event: EventEnvelope }> {
  return post(`/sprints/${id}/start`, {});
}
export function createSavedView(name: string, isShared: boolean, query: FilterQuery): Promise<SavedView> {
  return post('/views', { name, isShared, query });
}
export function deleteSavedView(id: string): Promise<{ ok: true }> {
  return del(`/views/${id}`);
}
/** `moveUnfinishedTo` moves what isn't done to that sprint, or with `null` to the backlog; unset, it stays put. */
export function completeSprint(id: string, moveUnfinishedTo?: string | null): Promise<{ sprint: Sprint; event: EventEnvelope; movedIssueIds?: string[] }> {
  return post(`/sprints/${id}/complete`, moveUnfinishedTo === undefined ? {} : { moveUnfinishedTo });
}

// ---- Workflow ---------------------------------------------------------------

export function createStatusCategory(name: string, type: StatusCategory['type'], color?: string): Promise<StatusCategory> {
  return post('/status-categories', { name, type, color });
}
export function deleteStatusCategory(id: string): Promise<{ ok: true }> {
  return del(`/status-categories/${id}`);
}
export function createWorkflowStatus(name: string, categoryId: string, color?: string): Promise<WorkflowStatus> {
  return post('/workflow/statuses', { name, categoryId, color });
}
export function updateWorkflowStatus(id: string, changes: Partial<Pick<WorkflowStatus, 'name' | 'color'>>): Promise<WorkflowStatus> {
  return patch(`/workflow/statuses/${id}`, changes);
}
export function deleteWorkflowStatus(id: string): Promise<{ ok: true }> {
  return del(`/workflow/statuses/${id}`);
}
export function createWorkflowTransition(name: string, fromStatusId: string | '*', toStatusId: string): Promise<WorkflowTransition> {
  return post('/workflow/transitions', { name, fromStatusId, toStatusId });
}
export function deleteWorkflowTransition(id: string): Promise<{ ok: true }> {
  return del(`/workflow/transitions/${id}`);
}

// ---- Automations --------------------------------------------------------------

export function createAutomationRule(rule: Omit<AutomationRule, 'id'>): Promise<AutomationRule> {
  return post('/automations', rule);
}
export function updateAutomationRule(id: string, changes: Partial<AutomationRule>): Promise<AutomationRule> {
  return patch(`/automations/${id}`, changes);
}
export function deleteAutomationRule(id: string): Promise<{ ok: true }> {
  return del(`/automations/${id}`);
}

// ---- Agents ---------------------------------------------------------------

export function createAgent(agent: {
  name: string;
  description?: string;
  runtime?: string;
  model?: string;
  eventFilter: EventType[] | '*';
  allowedActionTypes: AutomationAction['type'][];
  approvalPolicy: AgentApprovalPolicy;
  budget: AgentBudget;
}): Promise<{ agent: Agent; user: User }> {
  return post('/agents', agent);
}
export function updateAgent(userId: string, changes: Partial<Agent>): Promise<Agent> {
  return patch(`/agents/${userId}`, changes);
}
export function triggerAgent(userId: string, issueId?: string): Promise<{ event: EventEnvelope; run?: AgentRun }> {
  return post(`/agents/${userId}/trigger`, { issueId });
}
export function approveAgentRun(runId: string): Promise<{ run: AgentRun }> {
  return post(`/agent-runs/${runId}/approve`, {});
}
export function rejectAgentRun(runId: string): Promise<{ run: AgentRun }> {
  return post(`/agent-runs/${runId}/reject`, {});
}
/** Ids of every AgentRuntime actually registered on the server — lets the UI offer a real choice (or skip asking when there's only one) instead of hardcoding a provider name. */
export function listAgentRuntimes(): Promise<string[]> {
  return get('/agent-runtimes');
}
/** Is the backend behind this runtime (e.g. Ollama) actually reachable right now? See server/src/services/AgentRuntime.ts's checkHealth doc comment for what this does and doesn't prove. */
export function checkAgentRuntimeHealth(id: string): Promise<{ ok: boolean; detail?: string }> {
  return get(`/agent-runtimes/${id}/health`);
}

// ---- Webhooks ---------------------------------------------------------------

export function createWebhook(targetUrl: string, eventFilter: EventType[] | '*'): Promise<WebhookSubscription> {
  return post('/webhooks', { targetUrl, eventFilter });
}
export function updateWebhook(id: string, changes: Partial<Pick<WebhookSubscription, 'targetUrl' | 'eventFilter' | 'enabled'>>): Promise<WebhookSubscriptionPublic> {
  return patch(`/webhooks/${id}`, changes);
}
export function deleteWebhook(id: string): Promise<{ ok: true }> {
  return del(`/webhooks/${id}`);
}
export function fetchWebhookDeliveries(webhookId: string, limit = 20, offset = 0): Promise<{ deliveries: WebhookDelivery[]; hasMore: boolean }> {
  return get(`/webhooks/${webhookId}/deliveries?limit=${limit}&offset=${offset}`);
}

// ---- Notifications ------------------------------------------------------------

/**
 * A stored {@link Notification} plus everything GET /api/notifications resolves fresh at read
 * time so the bell panel can render and link to the right issue without a follow-up request —
 * mirrors the server route's response shape, the same "defined here from domain types, not
 * imported from the server package" convention {@link Bootstrap} above already follows.
 * `issueKey`/`issueTitle`/`projectId` are `undefined` if the issue has since been deleted.
 */
export interface NotificationWithContext extends Notification {
  issueKey?: string;
  issueTitle?: string;
  projectId?: string;
  /** Display name of whoever caused the triggering event — `undefined` for an automation/system actor. */
  actorName?: string;
  /** Id of that user — look the avatar up in the `users` store (the picture isn't sent with notifications). */
  actorId?: string;
  /** Whether a person (or agent), an automation rule or the system caused it. */
  actorKind?: 'user' | 'automation' | 'system';
  /** Only set for `kind === 'statusChanged' | 'resolved'` — the status the issue moved to. */
  statusName?: string;
  /** Only set for `kind === 'statusChanged'` — the status it moved from. */
  fromStatusName?: string;
  /** Only set for `kind === 'commented' | 'mentioned'` — a short excerpt of the comment body. */
  commentPreview?: string;
  /** Set for team notifications: the team's name, and who the news is about. */
  teamName?: string;
  subjectName?: string;
}

export function fetchNotifications(limit = 20, offset = 0): Promise<{ notifications: NotificationWithContext[]; hasMore: boolean }> {
  return get(`/notifications?limit=${limit}&offset=${offset}`);
}
export function fetchUnreadNotificationCount(): Promise<{ count: number }> {
  return get('/notifications/unread-count');
}
export function markNotificationRead(id: string): Promise<NotificationWithContext> {
  return post(`/notifications/${id}/read`, {});
}
export function markAllNotificationsRead(): Promise<{ ok: true }> {
  return post('/notifications/read-all', {});
}

// ---- Projects -----------------------------------------------------------------

export function listProjects(): Promise<Project[]> {
  return get('/projects');
}
export function createProject(body: { name: string; key: string; leadId?: string; color?: string }): Promise<{ project: Project; board: Board }> {
  return post('/projects', body);
}
export function updateProject(id: string, changes: Partial<Pick<Project, 'name' | 'leadId' | 'archivedAt' | 'color' | 'featureFlags'>>): Promise<Project> {
  return patch(`/projects/${id}`, changes);
}

// ---- Git Integration ----------------------------------------------------------

/** Ids of every GitProvider actually registered on the server — lets the UI tell upfront whether linking a repo can work at all. */
export function listGitProviders(): Promise<string[]> {
  return get('/git-providers');
}
export function getGitRepoLink(projectId: string): Promise<GitRepoLink | null> {
  return get(`/projects/${projectId}/git-repo-link`);
}
/** No credential: the server uses the caller's own connection (see listGitConnections) to verify access. */
export function linkGitRepo(projectId: string, body: { provider: string; owner: string; repo: string; defaultBranch?: string }): Promise<GitRepoLink> {
  return post(`/projects/${projectId}/git-repo-link`, body);
}
/** The caller's own git-host connections, and whether the server can offer "Connect GitHub" (OAuth App configured). */
export function listGitConnections(): Promise<{ connections: UserGitConnectionPublic[]; githubOAuth: boolean }> {
  return get('/git-connections');
}
/** Repos the caller's own connected account can reach — the repo picker's options. */
export function listGitRepos(provider: string): Promise<GitRepoSummary[]> {
  return get(`/git-connections/${provider}/repos`);
}
/** Finishes GitHub OAuth as the signed-in user: redeems the one-time ticket the server's callback put in the URL. The server refuses unless the ticket was issued for this user. */
export function completeGitHubConnect(ticket: string): Promise<UserGitConnectionPublic> {
  return post('/git-connections/github/oauth/complete', { ticket });
}
export function connectGitWithToken(provider: string, token: string): Promise<UserGitConnectionPublic> {
  return put(`/git-connections/${provider}`, { token });
}
export function disconnectGit(provider: string): Promise<{ ok: true }> {
  return del(`/git-connections/${provider}`);
}
/** Returns GitHub's authorize URL; the caller navigates to it. The server saves the connection in its own callback. */
export function startGitHubConnect(returnTo: string): Promise<{ url: string }> {
  return post('/git-connections/github/oauth/start', { returnTo });
}
export function unlinkGitRepo(projectId: string): Promise<{ ok: true }> {
  return del(`/projects/${projectId}/git-repo-link`);
}
export function getBranch(issueId: string): Promise<{ branch: Branch | null }> {
  return get(`/issues/${issueId}/branch`);
}
export function createBranch(issueId: string, name?: string): Promise<{ branch: Branch; event: EventEnvelope }> {
  return post(`/issues/${issueId}/branch`, { name });
}
export function deleteBranch(issueId: string): Promise<{ ok: true }> {
  return del(`/issues/${issueId}/branch`);
}

// ---- Teams -------------------------------------------------------------------

/** What can be set on a team; `null` clears the parent or the lead. */
export interface TeamChanges {
  name?: string;
  parentId?: string | null;
  leadId?: string | null;
  memberIds?: string[];
}
export function listTeams(): Promise<Team[]> {
  return get('/teams');
}
export function createTeam(team: TeamChanges & { name: string }): Promise<Team> {
  return post('/teams', team);
}
export function updateTeam(id: string, changes: TeamChanges): Promise<Team> {
  return patch(`/teams/${id}`, changes);
}
/** Lends someone to a team until `endsAt` (an ISO moment), or moves the end of their loan there. */
export function lendToTeam(teamId: string, userId: string, endsAt: string): Promise<Team> {
  return put(`/teams/${teamId}/loans/${userId}`, { endsAt });
}
export function endTeamLoan(teamId: string, userId: string): Promise<Team> {
  return del(`/teams/${teamId}/loans/${userId}`);
}
/** Answers with every remaining team: deleting one moves its sub-teams. */
export function deleteTeam(id: string): Promise<Team[]> {
  return del(`/teams/${id}`);
}

// ---- Workspace membership ---------------------------------------------------

export function listWorkspaceMembers(): Promise<WorkspaceMember[]> {
  return get('/workspace-members');
}
export function updateWorkspaceFeatures(changes: Partial<WorkspaceFeatureFlags>): Promise<Workspace> {
  return patch('/workspace/features', changes);
}
export function updateWorkspaceMemberRole(userId: string, role: WorkspaceRole): Promise<WorkspaceMember> {
  return patch(`/workspace-members/${userId}`, { role });
}
export function removeWorkspaceMember(userId: string): Promise<{ ok: true }> {
  return del(`/workspace-members/${userId}`);
}
export function listWorkspaceInvites(): Promise<WorkspaceInvite[]> {
  return get('/workspace-invites');
}
export function createWorkspaceInvite(email: string, role: WorkspaceRole): Promise<WorkspaceInvite> {
  return post('/workspace-invites', { email, role });
}
export function revokeWorkspaceInvite(id: string): Promise<{ ok: true }> {
  return del(`/workspace-invites/${id}`);
}

// ---- Account ------------------------------------------------------------------

/**
 * Updates the caller's own profile. `avatarUrl` is a data: URL, or `null` to remove the picture.
 * Changing the email also needs `currentPassword` — the server rejects it otherwise.
 */
export function updateProfile(changes: { displayName?: string; email?: string; avatarUrl?: string | null; currentPassword?: string }): Promise<{ user: User }> {
  return patch('/auth/me', changes);
}

/**
 * Changes the caller's own password. A wrong `currentPassword` is a 403 (not a 401), so it surfaces as an error here
 * rather than ending the session. On success every older token is retired, so the response carries a fresh `token`
 * for this session — callers must swap it in (see auth.ts's replaceToken).
 */
export function changePassword(currentPassword: string, newPassword: string): Promise<{ ok: true; token: string }> {
  return post('/auth/password', { currentPassword, newPassword });
}
