import { flushSync, mount, tick, unmount } from 'svelte';
import type { Component } from 'svelte';

/** Mounts a Svelte component into the jsdom document and returns its container plus a cleanup. */
export function render<P extends Record<string, unknown>>(component: Component<P>, props?: P) {
  const target = document.createElement('div');
  document.body.appendChild(target);
  const instance = mount(component, { target, props: (props ?? {}) as P });
  flushSync();
  return {
    target,
    instance,
    /** Waits for Svelte to apply pending updates (store changes, bound values). */
    async settle() {
      await tick();
      flushSync();
    },
    q: <T extends Element = HTMLElement>(selector: string) => target.querySelector<T>(selector),
    qa: <T extends Element = HTMLElement>(selector: string) => [...target.querySelectorAll<T>(selector)],
    destroy() {
      unmount(instance);
      target.remove();
    },
  };
}
