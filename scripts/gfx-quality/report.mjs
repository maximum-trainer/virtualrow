#!/usr/bin/env node
/**
 * Graphics-quality lab report (docs/graphics-quality-lab.md).
 *
 *   node scripts/gfx-quality/report.mjs <runDir>
 *     [--baseline <variant>]   variant the others are compared with (default: first)
 *     [--reference <dir>]      real photos to score realism against
 *                              (default: reports/gfx-reference, if it exists)
 *     [--against <runDir>]     an earlier run to compare variant means with
 *     [--no-assets]            skip the scenery-kit scan
 *
 * Reads what `npm run gfx:capture` wrote and writes, into <runDir>:
 *   report.md           tables and findings (read this first)
 *   report.html         the same beside the frames
 *   report.json         everything, for `--against` and scripts
 *   contact-sheet.png   shots × variants (+ diffs) in one image
 *   diff/<variant>/<shot>.png  heat maps against the baseline
 */
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { compareFrames, diffHeatmap, frameMetrics, imageMetrics, realismMetrics, referenceDistance, referenceStats } from './imageMetrics.mjs';
import { scanKit } from './assetStats.mjs';
import { compareRuns, renderHtml, renderMarkdown, summariseVariants } from './reportModel.mjs';

const parseArgs = (argv) => {
  const args = { runDir: null, baseline: null, reference: null, against: null, assets: true };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--baseline') args.baseline = argv[++i];
    else if (a === '--reference') args.reference = argv[++i];
    else if (a === '--against') args.against = argv[++i];
    else if (a === '--no-assets') args.assets = false;
    else if (!a.startsWith('--') && !args.runDir) args.runDir = a;
    else throw new Error(`unknown argument ${a}`);
  }
  return args;
};

const latestRun = (root) => {
  if (!fs.existsSync(root)) return null;
  const runs = fs
    .readdirSync(root)
    .filter((d) => fs.existsSync(path.join(root, d, 'run.json')))
    .sort();
  return runs.length ? path.join(root, runs[runs.length - 1]) : null;
};

const decode = async (file, maxWidth, median = 0) => {
  let pipeline = sharp(file).removeAlpha().ensureAlpha();
  if (maxWidth) pipeline = pipeline.resize({ width: maxWidth, withoutEnlargement: true });
  if (median > 1) pipeline = pipeline.median(median);
  const { data, info } = await pipeline.raw().toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, data };
};

const writePng = (img, file) =>
  sharp(Buffer.from(img.data.buffer, img.data.byteOffset, img.data.byteLength), {
    raw: { width: img.width, height: img.height, channels: 4 },
  })
    .png()
    .toFile(file);

const readJson = (file) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null);

const label = (text, width) =>
  Buffer.from(
    `<svg width="${width}" height="22" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="#111"/>` +
      `<text x="6" y="15" font-family="sans-serif" font-size="13" fill="#fff">${text.replace(/[&<>]/g, '')}</text></svg>`,
  );

/**
 * Shots down, variants (and their diffs) across, each tile `tileW` wide. A
 * run with one variant (a survey, a baseline) has nothing to set side by
 * side, so its shots wrap into a grid `wrap` tiles wide instead.
 */
const contactSheet = async (runDir, model, tileW = 420, wrap = 5) => {
  const columns = model.variants.flatMap((v) => (v === model.baseline ? [{ v, diff: false }] : [{ v, diff: false }, { v, diff: true }]));
  const single = columns.length === 1;
  const perRow = single ? Math.min(wrap, Math.max(1, model.shots.length)) : columns.length;
  const tiles = [];
  let y = 0;
  let x = 0;
  let rowH = 0;
  for (const [index, shot] of model.shots.entries()) {
    const aspect = shot.viewport.height / shot.viewport.width;
    const tileH = Math.round(tileW * aspect);
    if (!single || index % perRow === 0) {
      y += rowH;
      x = 0;
      rowH = 0;
    }
    rowH = Math.max(rowH, tileH + 22);
    for (const col of columns) {
      const r = model.rows.find((row) => row.shot === shot.id && row.variant === col.v);
      const rel = col.diff ? r?.diff : r?.image;
      const caption = `${shot.id} · ${col.v}${col.diff ? ' diff ×4' : ''}${!col.diff && r?.realism?.score != null ? ` · realism ${r.realism.score.toFixed(2)}` : ''}`;
      tiles.push({ input: label(caption, tileW), left: x, top: y });
      if (rel) {
        tiles.push({ input: await sharp(path.join(runDir, rel)).resize(tileW, tileH, { fit: 'fill' }).toBuffer(), left: x, top: y + 22 });
      }
      x += tileW;
    }
  }
  y += rowH;
  if (tiles.length === 0) return null;
  const file = path.join(runDir, 'contact-sheet.png');
  await sharp({ create: { width: perRow * tileW, height: y, channels: 3, background: '#2a2a2a' } })
    .composite(tiles)
    .png()
    .toFile(file);
  return file;
};

/** The median window reference photos are measured through. */
export const REFERENCE_DENOISE = 3;

const loadReference = async (dir) => {
  if (!dir || !fs.existsSync(dir)) return null;
  const files = fs.readdirSync(dir).filter((f) => /\.(png|jpe?g|webp)$/i.test(f));
  if (files.length === 0) return null;
  // Photos come at any size; bring them to the capture's scale so detail and
  // edge density are measured at the same pixel pitch as the renders.
  // A photo's sensor noise and JPEG texture read as detail and break up its
  // flat areas, which no render has: a 3x3 median strips them first. Against
  // the raw photos the same frames scored 1.23, against the denoised 0.80
  // (reports/gfx/mf1, 23 Dec), the flat-area gap 2.1 sd -> 0.9.
  const metrics = [];
  for (const f of files) metrics.push(frameMetrics(await decode(path.join(dir, f), 1280, REFERENCE_DENOISE)));
  return { dir, count: files.length, files, denoise: REFERENCE_DENOISE, stats: referenceStats(metrics) };
};

export const buildRunReport = async (args) => {
  const runDir = path.resolve(args.runDir);
  const run = readJson(path.join(runDir, 'run.json'));
  if (!run) throw new Error(`${runDir} has no run.json — is it a gfx:capture output?`);
  const variants = run.variants.map((v) => v.name);
  const baseline = args.baseline ?? variants[0];
  if (!variants.includes(baseline)) throw new Error(`baseline "${baseline}" is not one of ${variants.join(', ')}`);

  const refDir = args.reference ?? path.resolve('reports', 'gfx-reference');
  const reference = await loadReference(refDir);

  const rows = [];
  let adapter = null;
  for (const shot of run.shots) {
    const basePng = path.join(runDir, baseline, `${shot.id}.png`);
    const baseImg = fs.existsSync(basePng) ? await decode(basePng) : null;
    for (const variant of variants) {
      const json = readJson(path.join(runDir, variant, `${shot.id}.json`));
      const png = path.join(runDir, variant, `${shot.id}.png`);
      if (!json || !fs.existsSync(png)) {
        rows.push({ variant, shot: shot.id, outcome: json?.outcome ?? 'missing', reason: json?.fallbackReason });
        continue;
      }
      adapter ??= json.adapter ? [json.adapter.vendor, json.adapter.architecture, json.adapter.description].filter(Boolean).join(' / ') : null;
      const img = await decode(png);
      const metrics = imageMetrics(img);
      let vsBaseline = null;
      let diff = null;
      if (variant !== baseline && baseImg && baseImg.width === img.width && baseImg.height === img.height) {
        vsBaseline = compareFrames(baseImg, img);
        diff = path.join('diff', variant, `${shot.id}.png`);
        fs.mkdirSync(path.join(runDir, 'diff', variant), { recursive: true });
        await writePng(diffHeatmap(baseImg, img), path.join(runDir, diff));
      }
      rows.push({
        variant,
        shot: shot.id,
        outcome: 'captured',
        image: path.join(variant, `${shot.id}.png`),
        diff,
        metrics,
        vsBaseline,
        realism: reference ? referenceDistance(realismMetrics(img), reference.stats) : null,
        cost: json.cost ?? null,
        renderStats: json.renderStats ?? null,
        features: json.features ?? null,
        pageErrors: json.pageErrors ?? [],
      });
    }
  }

  const summary = summariseVariants(rows, variants, baseline);
  let previous = null;
  if (args.against) {
    const prev = readJson(path.join(path.resolve(args.against), 'report.json'));
    if (!prev) throw new Error(`${args.against} has no report.json — run gfx:report on it first`);
    previous = { runDir: args.against, change: compareRuns(summary, prev.summary ?? []) };
  }

  const model = {
    runDir: path.relative(process.cwd(), runDir) || '.',
    adapter,
    baseline,
    variants,
    shots: run.shots,
    rows,
    summary,
    reference: reference ? { dir: reference.dir, count: reference.count, denoise: reference.denoise, stats: reference.stats } : null,
    assets: args.assets ? scanKit(path.resolve('public', 'assets', 'scenery')) : null,
    previous,
  };

  fs.writeFileSync(path.join(runDir, 'report.json'), JSON.stringify(model, null, 2));
  fs.writeFileSync(path.join(runDir, 'report.md'), renderMarkdown(model));
  fs.writeFileSync(path.join(runDir, 'report.html'), renderHtml(model));
  const sheet = await contactSheet(runDir, model);
  return { runDir, model, sheet };
};

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = parseArgs(process.argv.slice(2));
  args.runDir ??= latestRun(path.resolve('reports', 'gfx'));
  if (!args.runDir) {
    console.error('usage: report.mjs <runDir> — no run given and none under reports/gfx');
    process.exit(2);
  }
  buildRunReport(args).then(
    ({ runDir, sheet }) => {
      console.log(`report: ${path.join(runDir, 'report.md')}`);
      console.log(`html:   ${path.join(runDir, 'report.html')}`);
      if (sheet) console.log(`sheet:  ${sheet}`);
    },
    (err) => {
      console.error(err instanceof Error ? err.message : err);
      process.exit(1);
    },
  );
}
