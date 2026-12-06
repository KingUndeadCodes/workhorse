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

describe('the :emoji menu', () => {
  it('opens after ":" and two letters, filters, and Enter inserts the shortcode', async () => {
    const { view, type, key, menuOpen } = await mountEditor();
    await type('I like :a');
    expect(menuOpen()).toBe(false); // one letter is not enough, and a lone ":" is just punctuation
    await type('I like :app');
    expect(menuOpen()).toBe(true);
    const rows = view.qa('.mention-option').map((r) => r.textContent!.replace(/\s+/g, ' ').trim());
    expect(rows[0]).toContain(':apple:');
    expect(rows[0]).toContain('🍎');
    await key('keydown', 'Enter');
    expect(view.q<HTMLTextAreaElement>('textarea')!.value).toBe('I like :apple: ');
    expect(menuOpen()).toBe(false);
    view.destroy();
  });

  it('stays out of the way of times, and still works with no people to mention', async () => {
    const { view, type, menuOpen } = await mountEditor();
    await type('at 10:30');
    expect(menuOpen()).toBe(false);
    view.destroy();
    const bare = render(MarkdownEditor as never, {});
    const area = bare.q<HTMLTextAreaElement>('textarea')!;
    area.value = ':fir';
    area.setSelectionRange(4, 4);
    area.dispatchEvent(new Event('input', { bubbles: true }));
    await bare.settle();
    expect(bare.q('.mention-dropdown')).not.toBeNull();
    bare.destroy();
  });

  it('Escape closes it without inserting', async () => {
    const { view, type, key, menuOpen } = await mountEditor();
    await type(':smi');
    await key('keydown', 'Escape');
    await key('keyup', 'Escape');
    expect(menuOpen()).toBe(false);
    expect(view.q<HTMLTextAreaElement>('textarea')!.value).toBe(':smi');
    view.destroy();
  });
});

describe('scrolling the emoji menu', () => {
  it('offers every match, and pressing the list itself does not close it', async () => {
    const { view, type, menuOpen } = await mountEditor();
    await type(':er');
    expect(view.qa('.mention-option').length).toBeGreaterThan(30);
    const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    view.q('.mention-dropdown')!.dispatchEvent(press);
    expect(press.defaultPrevented).toBe(true); // keeps focus in the box, so grabbing the scrollbar does not blur and close it
    expect(menuOpen()).toBe(true);
    view.destroy();
  });
});
