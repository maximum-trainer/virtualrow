import { describe, expect, it } from 'vitest';
import { compareRuns, findings, relativeChange, renderHtml, renderMarkdown, summariseVariants } from '../gfx-quality/reportModel.mjs';

const frame = (over = {}) => ({
  detail: 0.02,
  flatFraction: 0.4,
  paletteRichness: 100,
  colourfulness: 30,
  contrastRms: 0.2,
  entropy: 6,
  clipHigh: 0.01,
  ...over,
});

const row = (variant, shot, over = {}) => ({
  variant,
  shot,
  outcome: 'captured',
  metrics: { frame: frame(over.frame) },
  realism: { score: over.realism ?? 3 },
  vsBaseline: variant === 'baseline' ? null : { ssim: over.ssim ?? 0.9, changedFraction: over.changed ?? 0.2 },
  cost: { gpuMsP50: over.gpu ?? 5, gpuMsP95: 7 },
  renderStats: { triangles: 1000, drawCalls: 100 },
  image: `${variant}/${shot}.png`,
  diff: variant === 'baseline' ? null : `diff/${variant}/${shot}.png`,
});

const SHOTS = [{ id: 'a', focus: 'foliage', tier: 'high', lighting: 'midday', view: 'chase', viewport: { width: 1280, height: 720 } }];

describe('relativeChange', () => {
  it('is null where a ratio means nothing', () => {
    expect(relativeChange(0, 1)).toBeNull();
    expect(relativeChange(null, 1)).toBeNull();
    expect(relativeChange(2, 3)).toBeCloseTo(0.5);
    expect(relativeChange(-2, -1)).toBeCloseTo(0.5);
  });
});

describe('summariseVariants', () => {
  it('averages captured shots and measures each variant against the baseline', () => {
    const rows = [
      row('baseline', 'a'),
      row('pbr', 'a', { frame: { detail: 0.03, flatFraction: 0.2 }, realism: 2, gpu: 6 }),
      { variant: 'pbr', shot: 'b', outcome: 'declined' },
    ];
    const [base, pbr] = summariseVariants(rows, ['baseline', 'pbr'], 'baseline');
    expect(base.change).toBeNull();
    expect(pbr.shots).toBe(1);
    expect(pbr.change.detail).toBeCloseTo(0.5);
    expect(pbr.change.flatFraction).toBeCloseTo(-0.5);
    expect(pbr.change.realism).toBeCloseTo(-1 / 3);
    expect(pbr.change.gpuMsP50).toBeCloseTo(0.2);
  });
});

describe('findings', () => {
  it('flags a variant that changed nothing, a costly one, and a declined shot', () => {
    const rows = [
      row('baseline', 'a'),
      row('noop', 'a', { changed: 0 }),
      row('heavy', 'a', { gpu: 9 }),
      { variant: 'heavy', shot: 'b', outcome: 'declined', reason: 'software-adapter' },
    ];
    const summary = summariseVariants(rows, ['baseline', 'noop', 'heavy'], 'baseline');
    const notes = findings(rows, summary, 'baseline').join('\n');
    expect(notes).toMatch(/`noop` changed no pixels/);
    expect(notes).toMatch(/`heavy` costs 80% more GPU/);
    expect(notes).toMatch(/`heavy\/b` was not captured \(declined: software-adapter\)/);
  });

  it('lets a costly variant through when it buys realism', () => {
    const rows = [row('baseline', 'a'), row('good', 'a', { gpu: 9, realism: 1 })];
    const notes = findings(rows, summariseVariants(rows, ['baseline', 'good'], 'baseline'), 'baseline');
    expect(notes).toEqual([]);
  });
});

describe('rendering', () => {
  const rows = [row('baseline', 'a'), row('pbr', 'a', { frame: { detail: 0.03 } })];
  const model = {
    runDir: 'reports/gfx/x',
    adapter: 'amd / gcn-5',
    baseline: 'baseline',
    variants: ['baseline', 'pbr'],
    shots: SHOTS,
    rows,
    summary: summariseVariants(rows, ['baseline', 'pbr'], 'baseline'),
    reference: null,
    assets: { 'tier-e': { rungs: { base: { files: 2, meanTriangles: 10, maxTriangles: 12, materials: 3, texturedShare: 0.5, normalMapped: 0 } }, all: { bytes: 2e6 } } },
    previous: null,
  };

  it('writes the variant table, per-shot table, kit table and findings in Markdown', () => {
    const md = renderMarkdown(model);
    expect(md).toContain('## Variants (mean over shots)');
    expect(md).toContain('| `pbr` | 1 | 0.0300 (+50.0%)');
    expect(md).toContain('### a');
    expect(md).toContain('[png](pbr/a.png) · [diff](diff/pbr/a.png)');
    expect(md).toContain('| tier-e | 2 | 10 | 12 | 3 | 50% | 0 | 2.0 |');
    expect(md).toContain('Reference photos: none');
  });

  it('escapes what it puts in the HTML', () => {
    const html = renderHtml({ ...model, shots: [{ ...SHOTS[0], focus: '<b>x</b>' }] });
    expect(html).toContain('&lt;b&gt;x&lt;/b&gt;');
    expect(html).toContain('<img src="pbr/a.png"');
  });

  it('compares variant means with a previous run', () => {
    const previous = summariseVariants([row('baseline', 'a', { frame: { detail: 0.01 } })], ['baseline'], 'baseline');
    const [c] = compareRuns(model.summary, previous);
    expect(c.variant).toBe('baseline');
    expect(c.detail).toBeCloseTo(1);
    expect(compareRuns(model.summary, [])).toEqual([]);
  });
});
