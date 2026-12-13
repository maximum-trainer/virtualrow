import { render } from '@testing-library/svelte';
import { describe, it, expect } from 'vitest';
import PlaceCaption from '../lib/ui/PlaceCaption.svelte';

describe('PlaceCaption.svelte (#1146 FR6)', () => {
  it('shows the name of the place being passed, and what it is', () => {
    const { getByTestId } = render(PlaceCaption, {
      place: { name: 'Newell Boat House', kind: 'club', fraction: 0.1, lat: 0, lng: 0 },
    });
    const caption = getByTestId('place-caption');
    expect(caption.textContent).toContain('Newell Boat House');
    expect(caption.textContent).toContain('Rowing club');
    expect(caption.getAttribute('data-kind')).toBe('club');
  });

  it('labels a bridge as a bridge', () => {
    const { getByTestId } = render(PlaceCaption, {
      place: { name: 'Weeks Footbridge', kind: 'bridge', fraction: 0.5, lat: 0, lng: 0 },
    });
    expect(getByTestId('place-caption').textContent).toContain('Bridge');
  });

  it('shows nothing away from a named place', () => {
    const { queryByTestId } = render(PlaceCaption, { place: null });
    expect(queryByTestId('place-caption')).toBeNull();
  });
});
