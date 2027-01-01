import { describe, expect, it } from 'vitest';
import { SHORE_FILL_IDS, WATERLINE_ONLY_IDS, shoreFillIds } from '../densityFloor';

// `shore-fill-edge` — the density floor's shore fill places half its items as
// `scatter` (anywhere on the bank). A shelf or a reed margin is a waterline
// piece: scattered, it lay as a flat pale slab on the grass, metres from the
// water (Thyro, the Twentekanaal). Scatter takes the shore's other objects.
describe('shoreFillIds', () => {
  it('keeps every shore object for the bank edge', () => {
    for (const shore of ['grass', 'reed', 'rock', 'sand', 'gravel'] as const) {
      expect(shoreFillIds(shore, 'bankEdge', true)).toEqual(SHORE_FILL_IDS[shore]);
    }
  });

  it('scatters no waterline piece under the flag, and keeps something on every shore', () => {
    for (const shore of ['grass', 'reed', 'rock', 'sand', 'gravel'] as const) {
      const ids = shoreFillIds(shore, 'scatter', true);
      expect(ids.length).toBeGreaterThan(0);
      for (const id of ids) expect(WATERLINE_ONLY_IDS.has(id)).toBe(false);
    }
    expect(shoreFillIds('gravel', 'scatter', true)).toEqual(['f21-boulder-cluster']);
  });

  it('is today\'s list without the flag', () => {
    expect(shoreFillIds('gravel', 'scatter', false)).toEqual(SHORE_FILL_IDS.gravel);
  });
});

describe('shore-fill-edge wiring', () => {
  it('the density floor\'s shore fill takes its models through shoreFillIds and the flag', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const src = readFileSync(resolve(__dirname, '../../ui/sceneryRoute.ts'), 'utf8');
    expect(src).toContain('const ids = shoreFillIds(shore, cat, fill.shoreFillEdge).filter((id) => fill.drawnIds.has(id));');
    expect(src).toContain('shoreFillEdge: options.shoreFillEdge === true,');
  });

  it('lays the course out again when the flag turns on (the cache keys every option)', async () => {
    const { engineRouteOptionsOn } = await import('../../ui/sceneryRoute');
    expect(engineRouteOptionsOn({ shoreFillEdge: true })).not.toBe(engineRouteOptionsOn({}));
  });
});
