import { describe, expect, it, vi } from 'vitest';
import BoundaryProbe from './fixtures/BoundaryProbe.svelte';
import { state } from './fixtures/Thrower.svelte';
import { render } from './componentHelpers';

// App.svelte wraps the signed-in shell in the same `<svelte:boundary>` + `failed` snippet, so an error thrown while it is
// drawing itself shows a "try again" screen instead of leaving a blank page. This checks the mechanism it relies on.
describe('svelte:boundary around the app shell', () => {
  it('shows the fallback when a child throws while rendering, and recovers on "try again"', async () => {
    state.fail = true;
    const onError = vi.fn();
    const view = render(BoundaryProbe as never, { onError });
    await view.settle();
    expect(view.q('[role=alert]')).not.toBeNull();
    expect(view.q('.ok')).toBeNull();
    expect(onError).toHaveBeenCalledTimes(1);

    state.fail = false;
    view.q<HTMLButtonElement>('.again')!.click();
    await view.settle();
    expect(view.q('.ok')).not.toBeNull();
    expect(view.q('[role=alert]')).toBeNull();
    view.destroy();
  });
});
