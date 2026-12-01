/**
 * The keyboard behaviour of a modal dialog, for the dialog's own element: focus moves into it as it opens (to the element
 * marked `data-autofocus`, else the first control), Tab stays inside, Escape closes it, and when it goes, focus returns to
 * what had it before. Whoever opens the dialog from something that disappears, like a menu item, should focus the menu's
 * button first so there is somewhere to return to.
 *
 * A control inside that uses Escape itself (an open picker) calls preventDefault or stops the event, and the dialog stays.
 */
const CONTROLS = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function modalFocus(node: HTMLElement, onEscape: () => void) {
  let escape = onEscape;
  const opener = document.activeElement as HTMLElement | null;
  const controls = () => [...node.querySelectorAll<HTMLElement>(CONTROLS)].filter((el) => !el.closest('[hidden], [inert]'));

  function handleKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape' && !e.defaultPrevented) {
      e.preventDefault();
      escape();
      return;
    }
    if (e.key !== 'Tab') return;
    const list = controls();
    if (!list.length) return e.preventDefault();
    const first = list[0];
    const last = list[list.length - 1];
    const at = document.activeElement;
    if (e.shiftKey ? at === first || at === node : at === last) {
      e.preventDefault();
      (e.shiftKey ? last : first).focus();
    }
  }
  node.addEventListener('keydown', handleKeydown);
  // After the current event has finished, so a menu closing behind the dialog can't take focus back.
  const timer = setTimeout(() => (node.querySelector<HTMLElement>('[data-autofocus]') ?? controls()[0] ?? node).focus());

  return {
    update(next: () => void) {
      escape = next;
    },
    destroy() {
      clearTimeout(timer);
      node.removeEventListener('keydown', handleKeydown);
      const at = document.activeElement;
      // Only if focus is still ours to hand back: not if something else has taken it since.
      if (opener?.isConnected && opener !== document.body && (!at || at === document.body || node.contains(at))) opener.focus();
    },
  };
}
