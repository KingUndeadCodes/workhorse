/** Makes a textarea as tall as its text, for a one-value field that has to wrap (a ticket title). */
export function fitHeight(node: HTMLTextAreaElement) {
  node.style.height = 'auto';
  // scrollHeight leaves out the border, which a border-box height has to include.
  node.style.height = `${node.scrollHeight + node.offsetHeight - node.clientHeight}px`;
}

/** `use:autosize={value}`: refits when typing, when `value` changes from outside, and when the width changes. */
export function autosize(node: HTMLTextAreaElement, _value?: string) {
  const fit = () => fitHeight(node);
  let width = 0;
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(([entry]) => {
    // Only a new width needs a refit; reacting to the new height would loop.
    if (entry.contentRect.width === width) return;
    width = entry.contentRect.width;
    fit();
  });
  observer?.observe(node);
  node.addEventListener('input', fit);
  fit();
  return {
    update() {
      queueMicrotask(fit); // after the new value is in the box
    },
    destroy() {
      observer?.disconnect();
      node.removeEventListener('input', fit);
    },
  };
}
