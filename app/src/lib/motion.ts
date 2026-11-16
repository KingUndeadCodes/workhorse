/** Whether the person asked their system for less motion. Svelte's JS transitions don't see the CSS media query, so they ask here. */
export function reducedMotion(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

/** A transition duration in ms, or 0 under reduced motion. */
export function dur(ms: number): number {
  return reducedMotion() ? 0 : ms;
}
