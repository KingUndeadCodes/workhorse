import { getAllEvents } from '../eventLog';
import type { IssueRepository } from '../repositories/IssueRepository';
import type { WorkspaceRepository } from '../repositories/WorkspaceRepository';
import { setsEqual } from '../util';

export interface AuditFinding {
  issueId: string;
  field: string;
  expected: unknown;
  actual: unknown;
}

export interface AuditReport {
  ranAt: string;
  eventsChecked: number;
  issuesChecked: number;
  /** Sequence numbers that broke the "strictly +1 from the previous entry" invariant. */
  sequenceGaps: number[];
  findings: AuditFinding[];
  ok: boolean;
}

interface ExpectedIssueState {
  statusId?: string;
  assigneeIds?: string[];
  agentAssignments?: string[];
  sprintId?: string;
  priority?: string;
  labelIds?: string[];
  dueDate?: string;
  loggedSeconds: number;
  commentIds: Set<string>;
  /** commentId -> parentCommentId, so `comment.deleted` (root-only) can be replayed as the same reply-subtree cascade {@link IssueRepository.deleteComment} performs. */
  commentParentOf: Map<string, string | undefined>;
  /** parentCommentId -> its direct replies, so a deletion finds the subtree without scanning every comment on the issue. */
  commentChildren: Map<string, string[]>;
  attachmentIds: Set<string>;
  hasBranch?: boolean;
  deleted: boolean;
}

/**
 * Replays the durable event log and checks it against the operational tables for every
 * issue the log actually describes — status, assignee, sprint, logged time, links, and
 * comment set, each reconstructed purely from the events that track that field.
 * If these ever disagree, either the projector missed something or a route mutated state
 * outside the event path — both are bugs this is meant to catch.
 *
 * Deliberately does not attempt to reconstruct or verify issues from the initial seed load:
 * seeding is a bulk data load, not a sequence of commands, so those issues have no
 * `issue.created` event to replay from and are correctly absent here, not flagged.
 */
export class AuditService {
  constructor(
    private readonly workspace: WorkspaceRepository,
    private readonly issues: IssueRepository,
  ) {}

  async run(): Promise<AuditReport> {
    const workspaceId = (await this.workspace.getWorkspace()).id;
    const events = getAllEvents(workspaceId);

    const sequenceGaps: number[] = [];
    for (let i = 1; i < events.length; i++) {
      if (events[i].sequence !== events[i - 1].sequence + 1) sequenceGaps.push(events[i].sequence);
    }

    const expectedByIssue = new Map<string, ExpectedIssueState>();
    const ensure = (issueId: string): ExpectedIssueState => {
      let e = expectedByIssue.get(issueId);
      if (!e) {
        e = { loggedSeconds: 0, commentIds: new Set(), commentParentOf: new Map(), commentChildren: new Map(), attachmentIds: new Set(), deleted: false, agentAssignments: [] };
        expectedByIssue.set(issueId, e);
      }
      return e;
    };

    // Tracked separately from ExpectedIssueState: a link touches two issues, and
    // `issue.unlinked` only carries the id of whichever side removed it, not both — so
    // membership has to be resolved from this table at the end, not accumulated per-issue
    // while scanning.
    const activeLinks = new Map<string, { source: string; target: string }>();

    for (const event of events) {
      const p = event.payload;
      switch (p.type) {
        case 'issue.created': {
          const e = ensure(p.issueId);
          e.statusId = p.issue.statusId;
          e.assigneeIds = p.issue.assigneeIds;
          e.agentAssignments = [...(p.issue.agentAssignments ?? [])];
          e.sprintId = p.issue.sprintId;
          break;
        }
        case 'issue.statusChanged':
          ensure(p.issueId).statusId = p.toStatusId;
          break;
        case 'issue.assigneesChanged':
          ensure(p.issueId).assigneeIds = p.toUserIds;
          break;
        case 'issue.agentAssigned': {
          const e = ensure(p.issueId);
          if (!e.agentAssignments) e.agentAssignments = [];
          if (!e.agentAssignments.includes(p.agentUserId)) e.agentAssignments.push(p.agentUserId);
          break;
        }
        case 'issue.agentUnassigned': {
          const e = ensure(p.issueId);
          e.agentAssignments = (e.agentAssignments ?? []).filter((id) => id !== p.agentUserId);
          break;
        }
        case 'issue.sprintChanged':
          ensure(p.issueId).sprintId = p.toSprintId;
          break;
        case 'issue.priorityChanged':
          ensure(p.issueId).priority = p.toPriority;
          break;
        case 'issue.labelsChanged':
          ensure(p.issueId).labelIds = p.toLabelIds;
          break;
        case 'issue.dueDateChanged':
          ensure(p.issueId).dueDate = p.toDueDate;
          break;
        case 'issue.worklogAdded':
          ensure(p.issueId).loggedSeconds += p.timeSpentSeconds;
          break;
        case 'issue.linked':
          activeLinks.set(p.linkId, { source: p.issueId, target: p.linkedIssueId });
          break;
        case 'issue.unlinked':
          activeLinks.delete(p.linkId);
          break;
        case 'comment.created': {
          const e = ensure(p.issueId);
          e.commentIds.add(p.commentId);
          e.commentParentOf.set(p.commentId, p.parentCommentId);
          if (p.parentCommentId) {
            const siblings = e.commentChildren.get(p.parentCommentId);
            if (siblings) siblings.push(p.commentId);
            else e.commentChildren.set(p.parentCommentId, [p.commentId]);
          }
          break;
        }
        case 'comment.deleted': {
          // Only the root's id is on the event (see routes/issues.ts's DELETE comment doc
          // comment) — replay the same reply-subtree cascade the DB performs, using the
          // parent links recorded from `comment.created`.
          const e = ensure(p.issueId);
          const toDelete = [p.commentId];
          for (let i = 0; i < toDelete.length; i++) {
            const id = toDelete[i];
            e.commentIds.delete(id);
            toDelete.push(...(e.commentChildren.get(id) ?? []));
          }
          break;
        }
        case 'issue.attachmentAdded':
          ensure(p.issueId).attachmentIds.add(p.attachmentId);
          break;
        case 'issue.attachmentRemoved':
          ensure(p.issueId).attachmentIds.delete(p.attachmentId);
          break;
        case 'issue.branchCreated':
          ensure(p.issueId).hasBranch = true;
          break;
        case 'issue.branchDeleted':
          ensure(p.issueId).hasBranch = false;
          break;
        case 'issue.deleted':
          ensure(p.issueId).deleted = true;
          // IssueRepository.deleteCascade removes every issue_links row touching this issue,
          // including on the other side of the link — mirror that here, since no `issue.unlinked`
          // is emitted for links a deletion cascades away.
          for (const [linkId, link] of activeLinks) {
            if (link.source === p.issueId || link.target === p.issueId) activeLinks.delete(linkId);
          }
          break;
        default:
          break;
      }
    }

    const findings: AuditFinding[] = [];
    // Everything the comparison needs is read once, up front, and indexed by issue. Asking the repository per issue instead meant
    // four queries for every issue, and finding each one in a list was a scan: together, work that grew faster than the data.
    const [actualIssues, allLinks, allComments, allAttachments, allBranches] = await Promise.all([
      this.issues.listAll(), this.issues.listAllLinks(), this.issues.listAllComments(), this.issues.listAllAttachments(), this.issues.listAllBranches(),
    ]);
    const actualById = new Map(actualIssues.map((i) => [i.id, i]));
    const idsByIssue = (rows: { issueId: string; id: string }[]) => {
      const map = new Map<string, Set<string>>();
      for (const row of rows) (map.get(row.issueId) ?? map.set(row.issueId, new Set()).get(row.issueId)!).add(row.id);
      return map;
    };
    const commentIdsByIssue = idsByIssue(allComments);
    const attachmentIdsByIssue = idsByIssue(allAttachments);
    const branchedIssueIds = new Set(allBranches.map((b) => b.issueId));
    const actualLinkIdsByIssue = new Map<string, Set<string>>();
    for (const link of allLinks) {
      for (const end of [link.sourceIssueId, link.targetIssueId]) (actualLinkIdsByIssue.get(end) ?? actualLinkIdsByIssue.set(end, new Set()).get(end)!).add(link.id);
    }
    const expectedLinkIdsByIssue = new Map<string, Set<string>>();
    for (const [linkId, link] of activeLinks) {
      for (const end of [link.source, link.target]) (expectedLinkIdsByIssue.get(end) ?? expectedLinkIdsByIssue.set(end, new Set()).get(end)!).add(linkId);
    }
    const none = new Set<string>();

    for (const [issueId, expected] of expectedByIssue) {
      if (expected.deleted) {
        if (actualById.has(issueId)) findings.push({ issueId, field: 'existence', expected: 'deleted', actual: 'present' });
        continue;
      }
      const actual = actualById.get(issueId);
      if (!actual) {
        findings.push({ issueId, field: 'existence', expected: 'present', actual: 'missing' });
        continue;
      }

      if (expected.statusId !== undefined && expected.statusId !== actual.statusId) findings.push({ issueId, field: 'statusId', expected: expected.statusId, actual: actual.statusId });
      if (expected.assigneeIds !== undefined && setsEqual(new Set(expected.assigneeIds), new Set(actual.assigneeIds)) === false) {
        findings.push({ issueId, field: 'assigneeIds', expected: expected.assigneeIds, actual: actual.assigneeIds });
      }
      if (!setsEqual(new Set(expected.agentAssignments ?? []), new Set(actual.agentAssignments ?? []))) {
        findings.push({ issueId, field: 'agentAssignments', expected: expected.agentAssignments, actual: actual.agentAssignments });
      }
      if ((expected.sprintId ?? undefined) !== actual.sprintId) findings.push({ issueId, field: 'sprintId', expected: expected.sprintId, actual: actual.sprintId });
      if (expected.loggedSeconds !== actual.loggedSeconds) findings.push({ issueId, field: 'loggedSeconds', expected: expected.loggedSeconds, actual: actual.loggedSeconds });
      if (expected.priority !== undefined && expected.priority !== actual.priority) findings.push({ issueId, field: 'priority', expected: expected.priority, actual: actual.priority });
      if (expected.labelIds !== undefined && !setsEqual(new Set(expected.labelIds), new Set(actual.labelIds))) {
        findings.push({ issueId, field: 'labelIds', expected: expected.labelIds, actual: actual.labelIds });
      }
      if (expected.dueDate !== undefined && (expected.dueDate || undefined) !== actual.dueDate) findings.push({ issueId, field: 'dueDate', expected: expected.dueDate, actual: actual.dueDate });
      if (expected.hasBranch !== undefined && expected.hasBranch !== branchedIssueIds.has(issueId)) {
        findings.push({ issueId, field: 'branch', expected: expected.hasBranch, actual: !expected.hasBranch });
      }

      const actualAttachmentIds = attachmentIdsByIssue.get(issueId) ?? none;
      if (!setsEqual(expected.attachmentIds, actualAttachmentIds)) findings.push({ issueId, field: 'attachments', expected: [...expected.attachmentIds], actual: [...actualAttachmentIds] });

      const expectedLinkIds = expectedLinkIdsByIssue.get(issueId) ?? none;
      const actualLinkIds = actualLinkIdsByIssue.get(issueId) ?? none;
      if (!setsEqual(expectedLinkIds, actualLinkIds)) findings.push({ issueId, field: 'links', expected: [...expectedLinkIds], actual: [...actualLinkIds] });

      const actualCommentIds = commentIdsByIssue.get(issueId) ?? none;
      if (!setsEqual(expected.commentIds, actualCommentIds)) findings.push({ issueId, field: 'comments', expected: [...expected.commentIds], actual: [...actualCommentIds] });
    }

    return {
      ranAt: new Date().toISOString(),
      eventsChecked: events.length,
      issuesChecked: expectedByIssue.size,
      sequenceGaps,
      findings,
      ok: sequenceGaps.length === 0 && findings.length === 0,
    };
  }
}
