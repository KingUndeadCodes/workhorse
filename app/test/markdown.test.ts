import { describe, expect, it } from 'vitest';
import { renderMarkdown } from '../src/lib/markdown';

describe('renderMarkdown', () => {
  const users = [
    { id: 'u1', displayName: 'Jordan Cole', kind: 'human' },
    { id: 'a1', displayName: 'Triage Bot', kind: 'agent' },
  ];

  it('returns an empty string for blank input', () => {
    expect(renderMarkdown('   ')).toBe('');
  });

  it('renders markdown, honouring single line breaks', () => {
    expect(renderMarkdown('**bold**\nnext')).toContain('<strong>bold</strong>');
    expect(renderMarkdown('one\ntwo')).toContain('<br>');
  });

  it('turns an @Full Name match into a mention pill, with a different class for agents', () => {
    const html = renderMarkdown('hi @Jordan Cole and @Triage Bot', users);
    expect(html).toMatch(/<span class="mention"[^>]*>@Jordan Cole<\/span>/);
    expect(html).toMatch(/<span class="mention mention-agent"[^>]*>@Triage Bot<\/span>/);
  });

  it('does not style an @name that is not a known user, or one inside a code span', () => {
    expect(renderMarkdown('hi @Nobody Here', users)).not.toContain('class="mention');
    expect(renderMarkdown('use `@Jordan Cole` literally', users)).not.toContain('class="mention');
  });

  it('strips scripts and event handlers from raw HTML (stored-XSS guard)', () => {
    const html = renderMarkdown('<script>alert(1)</script><img src=x onerror="alert(2)"><a href="javascript:alert(3)">x</a>');
    expect(html).not.toMatch(/<script|onerror|javascript:/i);
  });

  it('syntax-highlights fenced code blocks, and still renders one with an unknown language', () => {
    const html = renderMarkdown('```js\nconst x = 1;\n```');
    expect(html).toMatch(/hljs-keyword/);
    // Highlighted exactly once: a second pass would escape the first pass's <span> tags and show them as text.
    expect(html).not.toContain('&lt;span');
    expect(renderMarkdown('```nonsense\nplain text\n```')).toContain('<pre><code');
  });

  it('marks a mention with its user id so it can open a profile card, and the sanitizer keeps the attributes', () => {
    const html = renderMarkdown('hi @Jordan Cole', users);
    expect(html).toContain('data-profile-user="u1"');
    expect(html).toContain('role="button"');
    expect(html).toContain('tabindex="0"');
  });
});

describe('emoji shortcodes', () => {
  it('turns :name: into the emoji, in text, lists and bold', () => {
    expect(renderMarkdown('I like :apple: and :+1:')).toContain('I like 🍎 and 👍');
    expect(renderMarkdown('- :fire: hot')).toContain('🔥 hot');
    expect(renderMarkdown('**:tada:**')).toContain('<strong>🎉</strong>');
  });

  it('leaves unknown names, times and code alone', () => {
    expect(renderMarkdown(':notanemoji:')).toContain(':notanemoji:');
    expect(renderMarkdown('at 10:30:45 today')).toContain('10:30:45');
    expect(renderMarkdown('`:apple:`')).toContain('<code>:apple:</code>');
    expect(renderMarkdown('```\n:apple:\n```')).toContain(':apple:');
    expect(renderMarkdown(':constructor: :__proto__:')).not.toContain('function');
  });
});


describe('line numbers in a fenced block', () => {
  const block = (info: string) => renderMarkdown('```' + info + '\nconst a = 1;\nconst b = 2;\n```');

  it('starts at the number given with start=', () => {
    expect(block('js start=10')).toContain('data-ln-start-from="10"');
    expect(block('js start=0')).toContain('data-ln-start-from="0"');
    expect(block('js start=10')).toContain('class="hljs language-js"'); // still highlighted, still gets the gutter
  });

  it('can switch the gutter off with nolines', () => {
    expect(block('js nolines')).toContain('data-ln-off="true"');
    expect(block('js lines=false')).toContain('data-ln-off="true"');
    expect(block('js lines=true')).not.toMatch(/data-ln-/);
  });

  it('records which lines to mark, and combines with the other options', () => {
    expect(block('js highlight=3,5-7')).toContain('data-ln-highlight="3,5-7"');
    const both = block('js start=10 highlight=2 nolines');
    expect(both).toContain('data-ln-start-from="10"');
    expect(both).toContain('data-ln-highlight="2"');
    expect(both).toContain('data-ln-off="true"');
    for (const bad of ['highlight=', 'highlight=a', 'highlight=1,,2', 'highlight=1234567', 'highlight=2-']) expect(block('js ' + bad)).not.toMatch(/data-ln-/);
  });

  it('ignores options it does not understand, and a plain fence is unchanged', () => {
    for (const info of ['js', 'js start=abc', 'js start=-3', 'js start=12345678', 'js bogus']) {
      expect(block(info)).not.toMatch(/data-ln-/);
    }
    expect(block('js')).toContain('hljs-keyword');
  });

  it('cannot inject attributes through the info string', () => {
    const html = block('js"onmouseover="alert(1) start=2');
    expect(html).not.toContain('onmouseover="alert');
  });
});
