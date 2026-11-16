import type { BoardId, FieldId, ProjectId, SavedViewId, StatusId, UserId, WorkspaceId } from './ids';

export type BoardType = 'kanban' | 'scrum';

/** One column on a {@link Board}. */
export interface BoardColumn {
  id: string;
  name: string;
  /** One column can absorb several workflow statuses. */
  statusIds: StatusId[];
  wipLimit?: number;
}

/**
 * Makes sure each workflow status sits in only one column. A status listed in two columns draws its cards twice, with
 * the same element id, which breaks keyboard navigation. A status that is in several keeps the column that lists the
 * fewest statuses (its own dedicated column over a catch-all one), the earliest on a tie. Returns the same array when
 * there is nothing to fix.
 */
export function dedupeBoardColumns(columns: BoardColumn[]): BoardColumn[] {
  const keeper = new Map<StatusId, number>();
  columns.forEach((col, i) => {
    for (const id of col.statusIds) {
      const current = keeper.get(id);
      if (current === undefined || col.statusIds.length < columns[current].statusIds.length) keeper.set(id, i);
    }
  });
  let changed = false;
  const result = columns.map((col, i) => {
    const kept = col.statusIds.filter((id) => keeper.get(id) === i);
    if (kept.length === col.statusIds.length) return col;
    changed = true;
    return { ...col, statusIds: kept };
  });
  return changed ? result : columns;
}

/** A Kanban/Scrum view over a filtered set of issues. */
export interface Board {
  id: BoardId;
  projectId: ProjectId;
  name: string;
  type: BoardType;
  /** Defines which issues can appear on this board. */
  filterId: SavedViewId;
  columns: BoardColumn[];
  swimlaneBy?: 'epic' | 'assignee' | 'priority' | FieldId;
}

export type FilterOp = '=' | '!=' | 'in' | 'notIn' | '>' | '<' | 'contains' | 'isEmpty';

/**
 * A structured filter tree, e.g.
 * `{ all: [{ field: 'project', op: '=', value: 'ATL' }, { any: [...] }] }`.
 */
export type FilterQuery =
  | { all: FilterQuery[] }
  | { any: FilterQuery[] }
  | { field: string; op: FilterOp; value: unknown };

/** A named, optionally shared, saved search — what a {@link Board} filters through. */
export interface SavedView {
  id: SavedViewId;
  workspaceId: WorkspaceId;
  name: string;
  /** Unset for views created as part of default setup rather than by a specific person. */
  ownerId?: UserId;
  isShared: boolean;
  query: FilterQuery;
}
