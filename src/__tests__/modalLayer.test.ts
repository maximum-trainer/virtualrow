import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// #1511 UX-03 FR1 — one shared layer, above the header, for every modal backdrop.
const read = (p: string) => readFileSync(resolve(__dirname, '..', p), 'utf8');

function cssValue(css: string, name: string): number {
  const m = new RegExp(`${name}:\\s*(\\d+)`).exec(css);
  if (!m) throw new Error(`${name} not declared`);
  return Number(m[1]);
}

describe('modal layer', () => {
  const app = read('App.css');

  it('puts --layer-modal above the header', () => {
    expect(cssValue(app, '--layer-modal')).toBeGreaterThan(cssValue(app, '--layer-header'));
    expect(app).toMatch(/\.app-header \{[^}]*z-index: var\(--layer-header\)/);
  });

  it.each([
    ['lib/ui/RouteConfigDialog.svelte', 'route-config-dialog-backdrop'],
    ['lib/ui/SessionSummary.css', 'session-summary-backdrop'],
    ['lib/ui/GuestSessionSummary.css', 'guest-summary-backdrop'],
    ['lib/ui/SettingsPanel.css', 'settings-panel-backdrop'],
  ])('%s backdrop uses the shared layer', (file, cls) => {
    const css = read(file);
    const block = new RegExp(`\\.${cls} \\{([^}]*)\\}`).exec(css)?.[1] ?? '';
    expect(block).toMatch(/z-index: var\(--layer-modal\)/);
  });
});
