import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import { buildRunReport } from '../gfx-quality/report.mjs';

const SHOT = { id: 'chase', focus: 'test', tier: 'high', lighting: 'midday', view: 'chase', viewport: { width: 64, height: 36 } };

const png = (file, colour) =>
  sharp({ create: { width: 64, height: 36, channels: 3, background: colour } }).png().toFile(file);

const capture = async (root, variant, colour, extra = {}) => {
  fs.mkdirSync(path.join(root, variant), { recursive: true });
  await png(path.join(root, variant, `${SHOT.id}.png`), colour);
  fs.writeFileSync(
    path.join(root, variant, `${SHOT.id}.json`),
    JSON.stringify({ outcome: 'captured', adapter: { vendor: 'amd', architecture: 'gcn-5' }, cost: { gpuMsP50: 4, gpuMsP95: 6 }, ...extra }),
  );
};

describe('gfx:report on a capture run', () => {
  const dirs = [];
  const tmp = () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'gfx-run-'));
    dirs.push(d);
    return d;
  };
  afterEach(() => dirs.splice(0).forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

  it('writes the Markdown, HTML, JSON, diffs and contact sheet, and flags a no-op variant', async () => {
    const run = tmp();
    fs.writeFileSync(
      path.join(run, 'run.json'),
      JSON.stringify({ shots: [SHOT], variants: [{ name: 'baseline', spec: 'none' }, { name: 'same', spec: 'all' }, { name: 'red', spec: 'x' }] }),
    );
    await capture(run, 'baseline', '#336699');
    await capture(run, 'same', '#336699');
    await capture(run, 'red', '#993333');

    const ref = tmp();
    await png(path.join(ref, 'photo.png'), '#557755');

    const { model, sheet } = await buildRunReport({ runDir: run, baseline: null, reference: ref, against: null, assets: false });

    for (const f of ['report.md', 'report.html', 'report.json', 'diff/red/chase.png', 'diff/same/chase.png']) {
      expect(fs.existsSync(path.join(run, f)), f).toBe(true);
    }
    expect(sheet).toBe(path.join(run, 'contact-sheet.png'));
    expect(model.adapter).toBe('amd / gcn-5');
    expect(model.reference.count).toBe(1);
    const md = fs.readFileSync(path.join(run, 'report.md'), 'utf8');
    expect(md).toMatch(/`same` changed no pixels/);
    expect(md).not.toMatch(/`red` changed no pixels/);
    expect(model.rows.find((r) => r.variant === 'red').vsBaseline.changedFraction).toBe(1);
  });

  it('records a missing or declined capture and compares with an earlier run', async () => {
    const first = tmp();
    fs.writeFileSync(path.join(first, 'run.json'), JSON.stringify({ shots: [SHOT], variants: [{ name: 'baseline', spec: 'none' }] }));
    await capture(first, 'baseline', '#336699');
    await buildRunReport({ runDir: first, baseline: null, reference: tmp(), against: null, assets: false });

    const second = tmp();
    fs.writeFileSync(
      path.join(second, 'run.json'),
      JSON.stringify({ shots: [SHOT], variants: [{ name: 'baseline', spec: 'none' }, { name: 'gone', spec: 'all' }] }),
    );
    await capture(second, 'baseline', '#446699');
    fs.mkdirSync(path.join(second, 'gone'));
    fs.writeFileSync(path.join(second, 'gone', 'chase.json'), JSON.stringify({ outcome: 'declined', fallbackReason: 'software-adapter' }));

    const { model } = await buildRunReport({ runDir: second, baseline: null, reference: tmp(), against: first, assets: false });
    expect(model.rows.find((r) => r.variant === 'gone')).toMatchObject({ outcome: 'declined', reason: 'software-adapter' });
    expect(model.previous.change.map((c) => c.variant)).toEqual(['baseline']);
    expect(fs.readFileSync(path.join(second, 'report.md'), 'utf8')).toContain('## Against the previous run');
  });

  it('measures reference photos without their sensor noise', async () => {
    const run = tmp();
    fs.writeFileSync(path.join(run, 'run.json'), JSON.stringify({ shots: [SHOT], variants: [{ name: 'baseline', spec: 'none' }] }));
    await capture(run, 'baseline', '#336699');
    // A flat grey photo with isolated single-pixel speckle: noise, not detail.
    const width = 64;
    const height = 36;
    const raw = Buffer.alloc(width * height * 3, 120);
    for (let i = 0; i < width * height; i += 7) raw.fill(i % 2 ? 200 : 40, i * 3, i * 3 + 3);
    const ref = tmp();
    await sharp(raw, { raw: { width, height, channels: 3 } }).png().toFile(path.join(ref, 'photo.png'));

    const { model } = await buildRunReport({ runDir: run, baseline: null, reference: ref, against: null, assets: false });

    expect(model.reference.denoise).toBe(3);
    expect(model.reference.stats.flatFraction.mean).toBeGreaterThan(0.5);
  });

  it('refuses a folder that is not a capture run, and an unknown baseline', async () => {
    await expect(buildRunReport({ runDir: tmp(), assets: false })).rejects.toThrow(/no run.json/);
    const run = tmp();
    fs.writeFileSync(path.join(run, 'run.json'), JSON.stringify({ shots: [], variants: [{ name: 'a', spec: '' }] }));
    await expect(buildRunReport({ runDir: run, baseline: 'b', assets: false })).rejects.toThrow(/baseline "b"/);
  });
});
