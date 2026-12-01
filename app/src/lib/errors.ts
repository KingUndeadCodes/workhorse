import { get } from 'svelte/store';
import { ApiError, AuthError } from './api';
import { pushToast } from './stores/toast';
import { t } from './i18n';

/**
 * The safety net under every action that does not handle its own failure. Most handlers in the app call the API and
 * update the screen afterwards, so when the call fails they simply stop, with the form left as it was, and the rejection
 * used to reach nobody but the console. Here it becomes a toast: the server's own message when it sent one ("You can't
 * manage webhooks as a guest"), a plain "couldn't reach the server" when there was no answer, and a generic line for a
 * bug, never a raw JavaScript message. Code that has something more specific to say still catches its own error first.
 */
export function describeFailure(reason: unknown): string | null {
  if (reason instanceof AuthError) return null; // the session ended and the app is already back at the login screen
  if (reason instanceof ApiError) return reason.message;
  // `fetch` rejects with a TypeError when nothing answered (offline, server down, blocked); its message differs by browser.
  if (reason instanceof TypeError && /fetch|network|load failed/i.test(reason.message)) return get(t)('errors.network');
  return get(t)('errors.generic');
}

const RECENT_MS = 4000;

/** Starts listening for promise rejections and uncaught errors nothing else handled. Returns a function that stops it. */
export function installGlobalErrorHandlers(target: Window = window): () => void {
  let lastMessage = '';
  let lastAt = 0;
  const report = (reason: unknown) => {
    const message = describeFailure(reason);
    if (!message) return;
    const now = Date.now();
    if (message === lastMessage && now - lastAt < RECENT_MS) return; // one failure often fires several handlers
    lastMessage = message;
    lastAt = now;
    pushToast(message, 'error');
  };
  const onRejection = (e: Event) => report((e as PromiseRejectionEvent).reason);
  const onError = (e: Event) => {
    // The browser sends this as an error when watching sizes has to put a measurement off to the next frame. Nothing failed.
    if (/^ResizeObserver loop/.test((e as ErrorEvent).message ?? '')) return;
    report((e as ErrorEvent).error ?? new Error((e as ErrorEvent).message));
  };
  target.addEventListener('unhandledrejection', onRejection);
  target.addEventListener('error', onError);
  return () => {
    target.removeEventListener('unhandledrejection', onRejection);
    target.removeEventListener('error', onError);
  };
}
