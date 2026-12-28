/**
 * #1520 (UX-12) FR1/FR2 — which header tab a path highlights, and the
 * document title every page sets ("<Page> · VirtualRow").
 */
import { describe, expect, it } from 'vitest';
import { appViewFor, pageTitleFor } from '../lib/ui/appView';

const BASE = '/virtualrow/app';

describe('appViewFor + pageTitleFor (#1520 UX-12)', () => {
  it.each([
    ['/', 'routes', 'Row · VirtualRow'],
    ['/search', 'route-search', 'Routes · VirtualRow'],
    ['/challenges', 'challenges', 'Challenges · VirtualRow'],
    ['/progress', 'progress', 'Progress · VirtualRow'],
    ['/training', 'training', 'Training · VirtualRow'],
    ['/race', 'race', 'Race · VirtualRow'],
    ['/race/mine', 'race', 'My races · VirtualRow'],
    ['/race/event', 'race', 'Regatta event · VirtualRow'],
    ['/profile', 'profile', 'Preferences · VirtualRow'],
    ['/row', 'workout', 'Rowing · VirtualRow'],
  ])('%s highlights %s and is titled "%s"', (path, view, title) => {
    expect(appViewFor(`${BASE}${path}`, BASE)).toBe(view);
    expect(appViewFor(`${BASE}${path}/`.replace('//', '/'), BASE)).toBe(view);
    expect(pageTitleFor(`${BASE}${path}`, BASE)).toBe(title);
  });

  it('FR2 any path under /race highlights Race', () => {
    expect(appViewFor(`${BASE}/race/anything/deeper`, BASE)).toBe('race');
    expect(appViewFor(`${BASE}/racecourse`, BASE)).toBe('routes');
  });

  it('works with no base path', () => {
    expect(appViewFor('/race/mine', '')).toBe('race');
    expect(pageTitleFor('/', '')).toBe('Row · VirtualRow');
  });
});
