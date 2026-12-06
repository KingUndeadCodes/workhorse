import { describe, expect, it } from 'vitest';
import { lineNumbers } from '../src/lib/actions/lineNumbers';
import { renderMarkdown } from '../src/lib/markdown';

async function gutter(info: string) {
  const node = document.createElement('div');
  node.innerHTML = renderMarkdown('```' + info + '\nconst a = 1;\nconst b = 2;\nconst c = 3;\n```');
  document.body.append(node);
  lineNumbers(node, node.innerHTML);
  await new Promise((resolve) => setTimeout(resolve, 100));
  const numbers = [...node.querySelectorAll('.hljs-ln-numbers')].map((n) => n.getAttribute('data-line-number'));
  const marked = [...node.querySelectorAll('tr')].flatMap((row, i) => (row.classList.contains('hljs-ln-hl') ? [i + 1] : []));
  const hidden = node.querySelector('code')!.hasAttribute('data-ln-off');
  node.remove();
  return { numbers, marked, hidden };
}

describe('lineNumbers action with fence options', () => {
  it('numbers from 1 by default', async () => {
    expect((await gutter('js')).numbers).toEqual(['1', '2', '3']);
  });
  it('numbers from start=', async () => {
    expect((await gutter('js start=40')).numbers).toEqual(['40', '41', '42']);
  });
  it('hides the number column with nolines or lines=false, keeping the rows', async () => {
    for (const info of ['js nolines', 'js lines=false']) {
      const g = await gutter(info);
      expect(g.hidden).toBe(true); // the CSS rule on this attribute is what hides the numbers
      expect(g.numbers).toHaveLength(3);
    }
    expect((await gutter('js')).hidden).toBe(false);
  });
  it('marks the lines in highlight=, counted from the top whatever start= says', async () => {
    expect((await gutter('js highlight=2')).marked).toEqual([2]);
    expect((await gutter('js highlight=1,3')).marked).toEqual([1, 3]);
    expect((await gutter('js highlight=2-3 start=50')).marked).toEqual([2, 3]);
    expect((await gutter('js')).marked).toEqual([]);
    expect((await gutter('js highlight=2 nolines')).marked).toEqual([2]);
  });
});
