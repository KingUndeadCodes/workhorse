import { describe, expect, it } from 'vitest';
import MarkdownEditor from '../src/lib/components/MarkdownEditor.svelte';
import { render } from './componentHelpers';

const users = [
  { id: 'u1', displayName: 'Ada Lovelace', isAgent: false },
  { id: 'u2', displayName: 'Alan Turing', isAgent: false },
];

async function mountEditor() {
  const view = render(MarkdownEditor as never, { mentionUsers: users });
  const area = view.q<HTMLTextAreaElement>('textarea')!;
  const type = async (text: string) => {
    area.value = text;
    area.setSelectionRange(text.length, text.length);
    area.dispatchEvent(new Event('input', { bubbles: true }));
    await view.settle();
  };
  const key = async (type: 'keydown' | 'keyup', k: string) => {
    const e = new KeyboardEvent(type, { key: k, bubbles: true, cancelable: true });
    area.dispatchEvent(e);
    await view.settle();
    return e;
  };
  const menuOpen = () => view.q('.mention-dropdown') !== null;
  return { view, type, key, menuOpen };
}

describe('Escape in the @mention menu', () => {
  it('closes it with one press and keeps it closed when the key comes back up', async () => {
    const { view, type, key, menuOpen } = await mountEditor();
    await type('hey @A');
    expect(menuOpen()).toBe(true);
    const down = await key('keydown', 'Escape');
    expect(menuOpen()).toBe(false);
    await key('keyup', 'Escape'); // this is what used to bring the menu straight back
    expect(menuOpen()).toBe(false);
    expect(down.defaultPrevented).toBe(true); // so it does not also close the ticket behind the editor
    view.destroy();
  });

  it('stays closed for that mention as more is typed or the cursor moves, and opens again for a new @', async () => {
    const { view, type, key, menuOpen } = await mountEditor();
    await type('hey @A');
    await key('keydown', 'Escape');
    await key('keyup', 'Escape');
    await type('hey @Al');
    expect(menuOpen()).toBe(false);
    await key('keyup', 'ArrowLeft');
    expect(menuOpen()).toBe(false);
    await type('hey @Al and @A');
    expect(menuOpen()).toBe(true);
    view.destroy();
  });

  it('leaves Escape alone when no menu is showing, so it still reaches whatever closes the ticket', async () => {
    const { view, type, key } = await mountEditor();
    await type('no mention here');
    const down = await key('keydown', 'Escape');
    expect(down.defaultPrevented).toBe(false);
    view.destroy();
  });
});
