import { describe, expect, it, vi } from 'vitest';
import { dedupeBoardColumns } from '../src/domain';
import { bootApi } from './helpers';

vi.stubEnv('JWT_SECRET', 'test-jwt-secret');
vi.stubEnv('TOKEN_ENCRYPTION_KEY', 'test-encryption-key');

const col = (id: string, ...statusIds: string[]) => ({ id, name: id, statusIds });

describe('dedupeBoardColumns', () => {
  it('keeps a status in the column that lists the fewest statuses, so its own column beats a catch-all one', () => {
    const fixed = dedupeBoardColumns([col('todo', 'a'), col('progress', 'b', 'r'), col('done', 'c'), col('review', 'r')]);
    expect(fixed.map((c) => c.statusIds)).toEqual([['a'], ['b'], ['c'], ['r']]);
  });

  it('keeps the earliest column on a tie, and returns the same array when nothing is shared', () => {
    expect(dedupeBoardColumns([col('x', 's'), col('y', 's')]).map((c) => c.statusIds)).toEqual([['s'], []]);
    const healthy = [col('a', '1'), col('b', '2', '3')];
    expect(dedupeBoardColumns(healthy)).toBe(healthy);
  });
});

describe('dedupeAllBoardColumns', () => {
  it('repairs a stored board with a status in two columns, and leaves healthy boards alone', async () => {
    const { container, db } = await bootApi();
    const workflow = await container.workflowRepo.getWorkflow();
    const board = await container.planningRepo.createBoardForProject('proj_dupe', 'ws', workflow.statuses);
    const doubled = [...board.columns.map((c, i) => (i === 0 ? { ...c, statusIds: [...c.statusIds, 'st_done'] } : c))];
    await db.updateTable('board').set({ columns: JSON.stringify(doubled) }).where('id', '=', board.id).execute();
    expect((await container.planningRepo.listBoards()).find((b) => b.id === board.id)!.columns.filter((c) => c.statusIds.includes('st_done'))).toHaveLength(2);

    await container.planningRepo.dedupeAllBoardColumns();
    const after = (await container.planningRepo.listBoards()).find((b) => b.id === board.id)!;
    expect(after.columns.filter((c) => c.statusIds.includes('st_done'))).toHaveLength(1);
    expect(after.columns.find((c) => c.statusIds.includes('st_done'))!.statusIds).toEqual(['st_done']); // kept in the column that lists only it

    const before = JSON.stringify((await container.planningRepo.listBoards()).find((b) => b.id === board.id)!.columns);
    await container.planningRepo.dedupeAllBoardColumns();
    expect(JSON.stringify((await container.planningRepo.listBoards()).find((b) => b.id === board.id)!.columns)).toBe(before);
  });
});
