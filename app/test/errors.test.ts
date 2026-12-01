import { get } from 'svelte/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, AuthError } from '../src/lib/api';
import { describeFailure, installGlobalErrorHandlers } from '../src/lib/errors';
import { toasts } from '../src/lib/stores/toast';

const rejection = (reason: unknown) => Object.assign(new Event('unhandledrejection'), { reason });
const messages = () => get(toasts).map((x) => `${x.kind}: ${x.message}`);

describe('describeFailure', () => {
  it('shows the server\'s own message for a failed request', () => {
    expect(describeFailure(new ApiError('You cannot manage webhooks as a guest', 403))).toBe('You cannot manage webhooks as a guest');
  });

  it('says nothing for an ended session, since the app is already back at the login screen', () => {
    expect(describeFailure(new AuthError())).toBeNull();
  });

  it('says the server could not be reached when fetch itself failed, in any browser\'s wording', () => {
    for (const message of ['Failed to fetch', 'NetworkError when attempting to fetch resource.', 'Load failed']) {
      expect(describeFailure(new TypeError(message))).toBe("Couldn't reach the server. Check your connection and try again.");
    }
  });

  it('uses a generic line for a bug, never the raw JavaScript message', () => {
    expect(describeFailure(new TypeError("Cannot read properties of undefined (reading 'id')"))).toBe('Something went wrong. Please try again.');
    expect(describeFailure('a string')).toBe('Something went wrong. Please try again.');
  });
});

describe('installGlobalErrorHandlers', () => {
  let stop: () => void;
  beforeEach(() => {
    vi.useFakeTimers();
    toasts.set([]);
    stop = installGlobalErrorHandlers(window);
  });
  afterEach(() => {
    stop();
    vi.useRealTimers();
    toasts.set([]);
  });

  it('turns an unhandled rejection into an error toast', () => {
    window.dispatchEvent(rejection(new ApiError('Label name already exists', 409)));
    expect(messages()).toEqual(['error: Label name already exists']);
  });

  it('turns an uncaught error into an error toast', () => {
    window.dispatchEvent(Object.assign(new Event('error'), { error: new Error('boom'), message: 'boom' }));
    expect(messages()).toEqual(['error: Something went wrong. Please try again.']);
  });

  it("ignores the browser's ResizeObserver notices, which come as errors with no error behind them", () => {
    for (const message of ['ResizeObserver loop completed with undelivered notifications.', 'ResizeObserver loop limit exceeded']) {
      window.dispatchEvent(Object.assign(new Event('error'), { error: null, message }));
    }
    expect(messages()).toEqual([]);
  });

  it('shows nothing for an ended session', () => {
    window.dispatchEvent(rejection(new AuthError()));
    expect(messages()).toEqual([]);
  });

  it('shows the same failure once while it keeps firing, and again after a pause', () => {
    for (let i = 0; i < 3; i++) window.dispatchEvent(rejection(new ApiError('Nope', 400)));
    expect(messages()).toEqual(['error: Nope']);
    vi.advanceTimersByTime(5000);
    window.dispatchEvent(rejection(new ApiError('Nope', 400)));
    expect(messages().filter((m) => m === 'error: Nope').length).toBeGreaterThanOrEqual(1);
    expect(get(toasts).length).toBe(2);
  });

  it('stops listening once removed', () => {
    stop();
    window.dispatchEvent(rejection(new ApiError('Late', 500)));
    expect(messages()).toEqual([]);
    stop = installGlobalErrorHandlers(window);
  });
});
