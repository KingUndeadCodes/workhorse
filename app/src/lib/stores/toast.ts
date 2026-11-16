import { writable } from 'svelte/store';

export type ToastKind = 'info' | 'success' | 'error';
export interface Toast {
  id: number;
  message: string;
  kind: ToastKind;
}

/** Short messages that slide in, then leave on their own (errors linger longer). Shown by Toaster.svelte. */
export const toasts = writable<Toast[]>([]);

let nextId = 1;
const timers = new Map<number, ReturnType<typeof setTimeout>>();

export function dismissToast(id: number): void {
  clearTimeout(timers.get(id));
  timers.delete(id);
  toasts.update((all) => all.filter((x) => x.id !== id));
}

/** Pauses a toast's countdown (the pointer is over it). */
export function holdToast(id: number): void {
  clearTimeout(timers.get(id));
  timers.delete(id);
}

export function releaseToast(id: number, kind: ToastKind): void {
  holdToast(id);
  timers.set(id, setTimeout(() => dismissToast(id), kind === 'error' ? 8000 : 4000));
}

export function pushToast(message: string, kind: ToastKind = 'info'): number {
  const id = nextId++;
  // Newest first-in-list stays last, so it sits nearest the screen edge; keep at most three on screen.
  toasts.update((all) => [...all.slice(-2), { id, message, kind }]);
  releaseToast(id, kind);
  return id;
}
