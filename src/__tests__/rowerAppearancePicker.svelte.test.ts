import { render, fireEvent } from '@testing-library/svelte';
import { describe, it, expect, vi } from 'vitest';

import RowerAppearancePicker from '../lib/ui/RowerAppearancePicker.svelte';
import {
  DEFAULT_ROWER_APPEARANCE,
  type RowerAppearancePreference,
} from '../lib/adapters/rowerAppearanceService';
import { TOP_PALETTE } from '../components/rower3d/rowerAppearance';

// #542 P1 Row screen: RowerAppearancePicker ported to Svelte, same DOM/testid.
describe('RowerAppearancePicker.svelte', () => {
  it('renders the disclosure with a row per appearance slot', () => {
    const { container } = render(RowerAppearancePicker, {
      appearance: DEFAULT_ROWER_APPEARANCE,
      onChange: vi.fn(),
    });
    expect(container.querySelector('details[data-testid="rower-appearance"]')).not.toBeNull();
    expect(container.querySelector('.rower-appearance-summary')?.textContent).toBe(
      'Rower appearance',
    );
    const rower = container.querySelector('details[data-testid="rower-appearance"]')!;
    const labels = Array.from(rower.querySelectorAll('.rower-appearance-label')).map((n) => n.textContent);
    // Default hat is 'none', so the hat-colour row is hidden.
    expect(labels).toEqual(['Top', 'Shorts', 'Shoes', 'Hair', 'Hairstyle', 'Hat']);
  });

  it('has a Boat group with the five scull slots (#650 FR2, AC1)', () => {
    const { container } = render(RowerAppearancePicker, {
      appearance: DEFAULT_ROWER_APPEARANCE,
      onChange: vi.fn(),
    });
    const boat = container.querySelector('details[data-testid="boat-appearance"]');
    expect(boat).not.toBeNull();
    expect(boat!.querySelector('.rower-appearance-summary')?.textContent).toBe('Boat appearance');
    const labels = Array.from(boat!.querySelectorAll('.rower-appearance-label')).map((n) => n.textContent);
    expect(labels).toEqual(['Hull', 'Hull underside', 'Riggers', 'Oar shafts', 'Oar blades']);
    // FR9 — every swatch is named, and the authored default is the checked one.
    const hull = boat!.querySelector('[role="radiogroup"][aria-label="Hull"]')!;
    const swatches = Array.from(hull.querySelectorAll('[role="radio"]'));
    expect(swatches).toHaveLength(8);
    for (const s of swatches) expect(s.getAttribute('aria-label')).toBeTruthy();
    expect(hull.querySelector('[aria-checked="true"]')?.getAttribute('aria-label')).toBe('Ivory');
  });

  it('reports a boat swatch pick through onChange (#650 AC1)', async () => {
    const onChange = vi.fn();
    const { container } = render(RowerAppearancePicker, { appearance: DEFAULT_ROWER_APPEARANCE, onChange });
    const blade = container.querySelector('[role="radiogroup"][aria-label="Oar blades"] [aria-label="Oxford blue"]')!;
    await fireEvent.click(blade);
    expect(onChange).toHaveBeenCalledWith('oarBlade', 'oxford-blue');
  });

  it('shows the hat-colour row only when a hat is worn', () => {
    const appearance: RowerAppearancePreference = { ...DEFAULT_ROWER_APPEARANCE, hat: 'cap' };
    const { container } = render(RowerAppearancePicker, { appearance, onChange: vi.fn() });
    const labels = Array.from(container.querySelectorAll('.rower-appearance-label')).map((n) =>
      n.textContent,
    );
    expect(labels).toContain('Hat colour');
  });

  it('reports a slot change when a swatch is picked', async () => {
    const onChange = vi.fn();
    const { container } = render(RowerAppearancePicker, {
      appearance: DEFAULT_ROWER_APPEARANCE,
      onChange,
    });
    // The first swatch row is "Top"; pick a colour other than the current one.
    const topRow = container.querySelector('.rower-appearance-swatches')!;
    const swatches = topRow.querySelectorAll('.rower-appearance-swatch');
    const target = TOP_PALETTE.find((o) => o.id !== DEFAULT_ROWER_APPEARANCE.top)!;
    const index = TOP_PALETTE.findIndex((o) => o.id === target.id);
    await fireEvent.click(swatches[index]);
    expect(onChange).toHaveBeenCalledWith('top', target.id);
  });

  it('shows the Male / Female / Auto switch outside the collapsed disclosure (#672)', () => {
    const { container, getByRole } = render(RowerAppearancePicker, {
      appearance: DEFAULT_ROWER_APPEARANCE,
      onChange: vi.fn(),
      crew: 'female',
      onCrewChange: vi.fn(),
    });
    const female = getByRole('radio', { name: 'Female' });
    expect(female.getAttribute('aria-checked')).toBe('true');
    expect(getByRole('radio', { name: 'Male' }).getAttribute('aria-checked')).toBe('false');
    expect(getByRole('radio', { name: 'Auto' })).toBeTruthy();
    // A closed <details> hides its content from role queries, so the switch
    // must not live inside it.
    expect(container.querySelector('details')?.contains(female)).toBe(false);
  });

  it('reports a rower change when Male is picked (#672)', async () => {
    const onCrewChange = vi.fn();
    const { getByRole } = render(RowerAppearancePicker, {
      appearance: DEFAULT_ROWER_APPEARANCE,
      onChange: vi.fn(),
      crew: 'auto',
      onCrewChange,
    });
    await fireEvent.click(getByRole('radio', { name: 'Male' }));
    expect(onCrewChange).toHaveBeenCalledWith('male');
  });
});
