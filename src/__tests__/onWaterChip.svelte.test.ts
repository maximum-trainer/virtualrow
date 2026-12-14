import { render } from '@testing-library/svelte';
import { describe, it, expect } from 'vitest';
import OnWaterChip from '../lib/ui/OnWaterChip.svelte';

describe('OnWaterChip.svelte (#1145 FR2)', () => {
  it('labels the boat speed as an on-water estimate with its share of erg speed', () => {
    const { getByTestId } = render(OnWaterChip, { share: 0.857 });
    const chip = getByTestId('on-water-chip');
    expect(chip.textContent).toContain('On-water estimate');
    expect(chip.textContent).toContain('86%');
  });

  it('shows nothing in Erg mode', () => {
    const { queryByTestId } = render(OnWaterChip, { share: null });
    expect(queryByTestId('on-water-chip')).toBeNull();
  });
});
