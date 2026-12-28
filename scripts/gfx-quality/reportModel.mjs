/**
 * The graphics-quality lab report (docs/graphics-quality-lab.md): pure
 * assembly and rendering. `report.mjs` does the file and image I/O and hands
 * the measured rows here.
 */

/** The columns the summary and per-shot tables show, and which way is better. */
export const HEADLINE = [
  { key: 'detail', label: 'detail', better: 'up', fmt: (v) => v.toFixed(4) },
  { key: 'flatFraction', label: 'flat %', better: 'down', fmt: (v) => (v * 100).toFixed(1) },
  { key: 'paletteRichness', label: 'palette', better: 'up', fmt: (v) => String(Math.round(v)) },
  { key: 'colourfulness', label: 'colourful', better: null, fmt: (v) => v.toFixed(1) },
  { key: 'contrastRms', label: 'contrast', better: null, fmt: (v) => v.toFixed(3) },
  { key: 'entropy', label: 'entropy', better: 'up', fmt: (v) => v.toFixed(2) },
  { key: 'clipHigh', label: 'blown %', better: 'down', fmt: (v) => (v * 100).toFixed(2) },
];

const num = (v) => typeof v === 'number' && Number.isFinite(v);
const mean = (values) => {
  const ok = values.filter(num);
  return ok.length === 0 ? null : ok.reduce((s, v) => s + v, 0) / ok.length;
};

/** Relative change `(b − a) / |a|`, or null when it would mean nothing. */
export const relativeChange = (a, b) => (num(a) && num(b) && Math.abs(a) > 1e-12 ? (b - a) / Math.abs(a) : null);

/**
 * One row per variant: the mean of each headline metric, realism and cost over
 * its captured shots, and the change against the baseline variant's means.
 */
export const summariseVariants = (rows, variants, baseline) => {
  const byVariant = Object.fromEntries(
    variants.map((variant) => {
      const own = rows.filter((r) => r.variant === variant && r.outcome === 'captured');
      const metrics = Object.fromEntries(HEADLINE.map(({ key }) => [key, mean(own.map((r) => r.metrics?.frame?.[key]))]));
      return [
        variant,
        {
          variant,
          shots: own.length,
          metrics,
          realism: mean(own.map((r) => r.realism?.score)),
          ssim: mean(own.map((r) => r.vsBaseline?.ssim)),
          changedFraction: mean(own.map((r) => r.vsBaseline?.changedFraction)),
          gpuMsP50: mean(own.map((r) => r.cost?.gpuMsP50)),
          gpuMsP95: mean(own.map((r) => r.cost?.gpuMsP95)),
          triangles: mean(own.map((r) => r.renderStats?.triangles)),
          draws: mean(own.map((r) => r.renderStats?.drawCalls ?? r.renderStats?.draws)),
        },
      ];
    }),
  );
  const base = byVariant[baseline];
  return variants.map((variant) => {
    const s = byVariant[variant];
    return {
      ...s,
      change:
        base && variant !== baseline
          ? {
              ...Object.fromEntries(HEADLINE.map(({ key }) => [key, relativeChange(base.metrics[key], s.metrics[key])])),
              realism: relativeChange(base.realism, s.realism),
              gpuMsP50: relativeChange(base.gpuMsP50, s.gpuMsP50),
            }
          : null,
    };
  });
};

/**
 * Plain-language findings a reader (or an agent) should act on: a variant that
 * changed nothing (a flag with no consumer, or the wrong flag), a shot the
 * engine declined, a variant that costs more GPU than it buys.
 */
export const findings = (rows, summary, baseline) => {
  const out = [];
  for (const s of summary) {
    if (s.variant === baseline || s.shots === 0) continue;
    if (num(s.changedFraction) && s.changedFraction < 0.001) {
      out.push(`\`${s.variant}\` changed no pixels against \`${baseline}\`: its flags have no consumer yet, or did not apply.`);
    }
    const gpu = s.change?.gpuMsP50;
    const realism = s.change?.realism;
    if (num(gpu) && gpu > 0.15 && !(num(realism) && realism < -0.05)) {
      out.push(`\`${s.variant}\` costs ${(gpu * 100).toFixed(0)}% more GPU time (p50) without moving the realism score.`);
    }
  }
  for (const r of rows) {
    if (r.outcome !== 'captured') out.push(`\`${r.variant}/${r.shot}\` was not captured (${r.outcome}${r.reason ? `: ${r.reason}` : ''}).`);
    if (r.pageErrors?.length) out.push(`\`${r.variant}/${r.shot}\` logged ${r.pageErrors.length} page error(s); first: ${r.pageErrors[0]}`);
  }
  return out;
};

const fmtPct = (v) => (num(v) ? `${v >= 0 ? '+' : ''}${(v * 100).toFixed(1)}%` : '—');
const fmt = (v, f = (x) => x.toFixed(2)) => (num(v) ? f(v) : '—');

const mdTable = (head, body) =>
  [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...body.map((r) => `| ${r.join(' | ')} |`)].join('\n');

/** The report as Markdown: what an agent reads first. */
export const renderMarkdown = (model) => {
  const { summary, rows, baseline, shots, variants } = model;
  const parts = [];
  parts.push(`# Graphics quality report`);
  parts.push(
    [
      `- Run: \`${model.runDir}\``,
      `- Adapter: ${model.adapter ?? 'unknown'}`,
      `- Baseline variant: \`${baseline}\``,
      `- Reference photos: ${model.reference ? `${model.reference.count}, through a ${model.reference.denoise ?? 1}×${model.reference.denoise ?? 1} median (realism = RMS z-score vs their metrics, lower is closer)` : 'none (realism not scored; see docs/graphics-quality-lab.md)'}`,
      model.previous ? `- Compared with previous run: \`${model.previous.runDir}\`` : null,
    ]
      .filter(Boolean)
      .join('\n'),
  );

  const notes = findings(rows, summary, baseline);
  parts.push(`## Findings\n\n${notes.length ? notes.map((n) => `- ${n}`).join('\n') : '- Nothing flagged.'}`);

  parts.push(
    `## Variants (mean over shots)\n\n` +
      mdTable(
        ['variant', 'shots', ...HEADLINE.map((h) => h.label), 'realism', 'SSIM vs base', 'changed %', 'GPU p50 ms', 'GPU p95 ms', 'tris', 'draws'],
        summary.map((s) => [
          `\`${s.variant}\``,
          String(s.shots),
          ...HEADLINE.map((h) => fmt(s.metrics[h.key], h.fmt) + (s.change ? ` (${fmtPct(s.change[h.key])})` : '')),
          fmt(s.realism) + (s.change ? ` (${fmtPct(s.change.realism)})` : ''),
          fmt(s.ssim, (v) => v.toFixed(4)),
          fmt(s.changedFraction, (v) => (v * 100).toFixed(2)),
          fmt(s.gpuMsP50) + (s.change ? ` (${fmtPct(s.change.gpuMsP50)})` : ''),
          fmt(s.gpuMsP95),
          fmt(s.triangles, (v) => String(Math.round(v))),
          fmt(s.draws, (v) => String(Math.round(v))),
        ]),
      ),
  );

  for (const shot of shots) {
    const own = rows.filter((r) => r.shot === shot.id);
    if (own.length === 0) continue;
    parts.push(
      `### ${shot.id}\n\n${shot.focus} — ${shot.tier}, ${shot.lighting}, ${shot.view}, ${shot.viewport.width}×${shot.viewport.height}\n\n` +
        mdTable(
          ['variant', ...HEADLINE.map((h) => h.label), 'realism', 'SSIM vs base', 'changed %', 'GPU p50 ms', 'image'],
          variants
            .map((v) => own.find((r) => r.variant === v))
            .filter(Boolean)
            .map((r) => [
              `\`${r.variant}\``,
              ...HEADLINE.map((h) => fmt(r.metrics?.frame?.[h.key], h.fmt)),
              fmt(r.realism?.score),
              fmt(r.vsBaseline?.ssim, (v) => v.toFixed(4)),
              fmt(r.vsBaseline?.changedFraction, (v) => (v * 100).toFixed(2)),
              fmt(r.cost?.gpuMsP50),
              r.image ? `[png](${r.image})` + (r.diff ? ` · [diff](${r.diff})` : '') : r.outcome,
            ]),
        ),
    );
  }

  if (model.previous) {
    parts.push(
      `## Against the previous run\n\n` +
        mdTable(
          ['variant', ...HEADLINE.map((h) => h.label), 'realism', 'GPU p50'],
          model.previous.change.map((c) => [
            `\`${c.variant}\``,
            ...HEADLINE.map((h) => fmtPct(c[h.key])),
            fmtPct(c.realism),
            fmtPct(c.gpuMsP50),
          ]),
        ),
    );
  }

  if (model.assets) {
    parts.push(
      `## Scenery kit (base rung)\n\n` +
        mdTable(
          ['tier', 'files', 'mean tris', 'max tris', 'materials', 'textured', 'normal-mapped', 'MB (all rungs)'],
          Object.entries(model.assets).map(([tier, t]) => {
            const b = t.rungs.base ?? t.all;
            return [
              tier,
              String(b.files),
              String(Math.round(b.meanTriangles)),
              String(b.maxTriangles),
              String(b.materials),
              `${(b.texturedShare * 100).toFixed(0)}%`,
              String(b.normalMapped),
              (t.all.bytes / 1e6).toFixed(1),
            ];
          }),
        ),
    );
  }

  parts.push(
    `## Reading this\n\n` +
      `- **detail / flat % / palette / entropy** track surface structure; the untextured CAD kit reads as high flat %, low palette.\n` +
      `- **realism** needs photos in the reference folder; it is a statistics distance, not a judgement — always look at the contact sheet too.\n` +
      `- **SSIM / changed %** against the baseline say whether a flag did anything. Two identical variants measure the noise floor.\n` +
      `- **GPU ms** are from forced frames on this machine: compare variants within a run, not across machines.`,
  );
  return `${parts.join('\n\n')}\n`;
};

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/** A static page: the Markdown tables' numbers beside the frames and diffs. */
export const renderHtml = (model) => {
  const cells = model.shots
    .map((shot) => {
      const own = model.variants.map((v) => model.rows.find((r) => r.shot === shot.id && r.variant === v));
      return `<section><h3>${esc(shot.id)}</h3><p>${esc(shot.focus)}</p><div class="grid">${own
        .map((r, i) =>
          !r || !r.image
            ? `<figure><div class="missing">${esc(model.variants[i])}: ${esc(r?.outcome ?? 'missing')}</div></figure>`
            : `<figure><a href="${esc(r.image)}"><img src="${esc(r.image)}" loading="lazy"></a><figcaption><b>${esc(r.variant)}</b> · realism ${fmt(r.realism?.score)} · flat ${fmt(r.metrics?.frame?.flatFraction, (v) => (v * 100).toFixed(1))}% · GPU ${fmt(r.cost?.gpuMsP50)} ms${r.vsBaseline ? ` · SSIM ${fmt(r.vsBaseline.ssim, (v) => v.toFixed(3))}` : ''}</figcaption>${r.diff ? `<a href="${esc(r.diff)}"><img class="diff" src="${esc(r.diff)}" loading="lazy"></a>` : ''}</figure>`,
        )
        .join('')}</div></section>`;
    })
    .join('\n');
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Graphics quality report</title><style>
body{font:14px/1.45 system-ui,sans-serif;margin:24px;color:#1b1b1b;background:#fafaf7}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(360px,1fr));gap:12px}
figure{margin:0}img{width:100%;display:block;border:1px solid #ccc}img.diff{margin-top:4px;opacity:.9}
figcaption{font-size:12px;color:#444;margin-top:4px}.missing{padding:40px;background:#eee;text-align:center}
pre{white-space:pre-wrap;background:#fff;border:1px solid #ddd;padding:12px;font-size:12px}
</style></head><body><h1>Graphics quality report</h1><pre>${esc(renderMarkdown(model))}</pre>${cells}</body></html>\n`;
};

/** Variant-mean change between this run and a previous run's summary. */
export const compareRuns = (summary, previousSummary) =>
  summary
    .map((s) => {
      const p = previousSummary.find((x) => x.variant === s.variant);
      if (!p) return null;
      return {
        variant: s.variant,
        ...Object.fromEntries(HEADLINE.map(({ key }) => [key, relativeChange(p.metrics?.[key], s.metrics[key])])),
        realism: relativeChange(p.realism, s.realism),
        gpuMsP50: relativeChange(p.gpuMsP50, s.gpuMsP50),
      };
    })
    .filter(Boolean);
