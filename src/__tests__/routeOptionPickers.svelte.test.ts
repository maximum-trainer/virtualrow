import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';

import ConditionsPicker from '../lib/ui/ConditionsPicker.svelte';
import SeasonPicker from '../lib/ui/SeasonPicker.svelte';
import WaterStatePicker from '../lib/ui/WaterStatePicker.svelte';
import SpeedModePicker from '../lib/ui/SpeedModePicker.svelte';

// #1345 — the Route config dialog's four option pickers share one look, so a
// selected Season, Water or Boat speed option reads as clearly as a selected
// Conditions one (it used to fall back to an undefined accent colour).
describe('Route config option pickers (#1345)', () => {
  const rendered = (): HTMLElement[] => [
    render(ConditionsPicker, { choice: 'auto', resolved: 'midday', onChange: vi.fn() }).container,
    render(SeasonPicker, { choice: 'summer', resolved: 'summer', onChange: vi.fn() }).container,
    render(WaterStatePicker, { choice: 'flat', onChange: vi.fn() }).container,
    render(SpeedModePicker, {
      mode: 'erg',
      classFactor: 0.86,
      onModeChange: vi.fn(),
      onFactorChange: vi.fn(),
    }).container,
  ];

  it('every picker wears the shared fieldset, legend and option classes', () => {
    for (const container of rendered()) {
      expect(container.querySelector('fieldset.route-option-picker')).not.toBeNull();
      expect(container.querySelector('legend.route-option-picker__legend')).not.toBeNull();
      expect(container.querySelector('.route-option-picker__options')).not.toBeNull();
      const selected = container.querySelectorAll('.route-option-picker__option.is-selected');
      expect(selected).toHaveLength(1);
      expect(selected[0]!.getAttribute('aria-checked')).toBe('true');
    }
  });

  it('the pickers style themselves only with CSS variables the theme defines', () => {
    const root = resolve(__dirname, '..');
    const theme = readFileSync(resolve(root, 'index.css'), 'utf8');
    const defined = new Set([...theme.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
    const app = readFileSync(resolve(root, 'App.css'), 'utf8');
    const shared = app.slice(app.indexOf('.route-option-picker {'), app.indexOf('.conditions-picker-resolved'));
    const sources = [
      shared,
      ...['ConditionsPicker', 'SeasonPicker', 'WaterStatePicker', 'SpeedModePicker'].map((name) => {
        const src = readFileSync(resolve(root, 'lib/ui', `${name}.svelte`), 'utf8');
        return src.slice(src.indexOf('<style'));
      }),
    ];
    expect(shared).toContain('.route-option-picker__option.is-selected');
    for (const css of sources) {
      for (const [, name] of css.matchAll(/var\((--[\w-]+)/g)) {
        expect(defined, `${name} is not defined in index.css`).toContain(name);
      }
    }
  });
});
