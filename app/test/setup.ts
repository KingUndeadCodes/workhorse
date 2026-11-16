/**
 * jsdom has no Web Animations API, and Svelte's transitions call `element.animate`. This stand-in finishes an animation
 * immediately, so enter and leave transitions complete (and outros remove their element) without real timers.
 */
if (typeof Element !== 'undefined' && !Element.prototype.animate) {
  Element.prototype.animate = function animate() {
    const animation = {
      onfinish: null as null | (() => void),
      oncancel: null as null | (() => void),
      currentTime: 0,
      playState: 'running',
      cancel() {},
      finish() {},
      pause() {},
      play() {},
      reverse() {},
      addEventListener() {},
      removeEventListener() {},
      finished: Promise.resolve(),
    };
    queueMicrotask(() => animation.onfinish?.());
    return animation as unknown as Animation;
  };
}

if (typeof Element !== 'undefined' && !Element.prototype.getAnimations) {
  Element.prototype.getAnimations = () => [];
}
