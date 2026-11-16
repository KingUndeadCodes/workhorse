import { readable } from 'svelte/store';
import { describe, expect, it, vi } from 'vitest';

// Pretend the viewport is a phone: Select renders the OS's own picker there.
vi.mock('../src/lib/stores/viewport', () => ({ MOBILE_BREAKPOINT: 768, isMobile: readable(true) }));

import Select from '../src/lib/components/ui/Select.svelte';
import { render } from './componentHelpers';

describe('Select on a phone', () => {
  const options = [{ value: 'a', label: 'Alpha' }, { value: 'b', label: 'Beta' }];

  it('is a native select that reports the new value', () => {
    const onChange = vi.fn();
    const view = render(Select as never, { value: 'a', options, ariaLabel: 'Letter', onChange } as never);
    expect(view.q('.trigger')).toBeNull();
    const native = view.q<HTMLSelectElement>('select')!;
    expect(native.getAttribute('aria-label')).toBe('Letter');
    expect(native.value).toBe('a');
    expect([...native.options].map((o) => o.textContent)).toEqual(['Alpha', 'Beta']);
    native.value = 'b';
    native.dispatchEvent(new Event('change'));
    expect(onChange).toHaveBeenCalledWith('b');
    view.destroy();
  });

  it('applies a tone as inline style', () => {
    const view = render(Select as never, { value: 'a', options, ariaLabel: 'Letter', onChange: vi.fn(), tone: 'background:red' } as never);
    expect(view.q('select')!.getAttribute('style')).toContain('background');
    view.destroy();
  });
});
