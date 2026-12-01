import { get, writable } from 'svelte/store';

/**
 * For pickers that save a whole list of ids at each pick (assignees, labels, team members). What is saved only changes once
 * the server answers, so until then the next pick has to build on what was last chosen, and its save has to wait for the one
 * ahead of it, or it would undo that one.
 *
 * Kept here, by what is being saved (say `issue-labels:<issue id>`), not inside the picker: a picker is rebuilt when its
 * panel or row is closed and opened again, and that can happen while a save is still on its way.
 */
export const pendingLists = writable<Readonly<Record<string, string[]>>>({});

interface Queue {
  unsaved: number;
  last: Promise<unknown>;
}
const queues = new Map<string, Queue>();

/** The list a new pick should start from: the latest one chosen if it is still being saved, otherwise the saved one. */
export const latestList = (key: string, saved: string[]): string[] => get(pendingLists)[key] ?? saved;

function settle(key: string): void {
  queues.delete(key);
  pendingLists.update(({ [key]: _done, ...rest }) => rest);
}

/**
 * Shows `ids` as chosen at once and saves them after any save of the same list still under way. `save` must be tied to its
 * target already, since it may run later; one that takes a while must return its promise.
 */
export function saveList(key: string, ids: string[], save: (ids: string[]) => unknown): void {
  pendingLists.update((all) => ({ ...all, [key]: ids }));
  const waiting = queues.get(key);
  const run: unknown = waiting ? waiting.last.then(() => save(ids)) : save(ids);
  if (!(run instanceof Promise)) return settle(key);
  const queue = waiting ?? { unsaved: 0, last: run };
  queues.set(key, queue);
  queue.unsaved++;
  queue.last = run.catch(() => undefined);
  // A failure is still left unhandled here, for the app-wide handler to report.
  void run.finally(() => {
    if (--queue.unsaved === 0) settle(key);
  });
}
