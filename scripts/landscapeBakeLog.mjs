// #1181 / the maintainer 12-13 — the landscape bake's error log.
//
// Every request the bake makes to Overpass, Geofabrik, Open-Meteo or the
// rownative mirror (and every osmium step) that fails (HTTP error, thrown fetch, a 200 that is not the answer)
// is recorded on the course's report. After a run, the publish job turns the
// shards' reports into one GitHub issue (label `landscape-bake-log`): its body
// is the current list of problems to investigate, and each run adds a comment.
//
// Pure functions here; `landscape-bake-issue-log.mjs` is the command line and
// `bake-landscape-bundles.ts` records the errors.

/** Where a request went, as the log groups it. */
export const classifySource = (url) => {
  // the maintainer 12-13 (option 1): the local osmium steps of the Geofabrik extract path.
  if (/^osmium:/i.test(String(url))) return 'osmium';
  let host = '';
  try {
    host = new URL(String(url)).host;
  } catch {
    return 'other';
  }
  // VK Maps serves Overpass under a path (maps.vk.com/osm/tools/overpass/), not a host name.
  if (/overpass/i.test(host) || /\/overpass\//i.test(String(url))) return 'overpass';
  if (/open-meteo/i.test(host)) return 'open-meteo';
  if (/(^|\.)geofabrik\.de$/i.test(host)) return 'geofabrik';
  if (/raw\.githubusercontent\.com$|github\.com$/i.test(host) || /rownative/i.test(String(url))) return 'rownative';
  return 'other';
};

/** Host and path of a URL, without its query (Open-Meteo puts hundreds of coordinates there). */
export const endpointOf = (url) => {
  if (/^osmium:/i.test(String(url))) return String(url);
  try {
    const u = new URL(String(url));
    return `${u.host}${u.pathname}`;
  } catch {
    return String(url).split('?')[0].slice(0, 120);
  }
};

const MAX_ERRORS_PER_COURSE = 40;

/** One failed request, as the bake records it on the course's report. */
export const bakeError = ({ url, status, message, stage }) => ({
  source: classifySource(url),
  endpoint: endpointOf(url),
  ...(typeof status === 'number' ? { status } : {}),
  message: String(message ?? (typeof status === 'number' ? `HTTP ${status}` : 'failed')).slice(0, 300),
  ...(stage ? { stage } : {}),
});

/** Append, keeping a course's list bounded (a dead server fails every retry). */
export const pushBakeError = (list, error) => {
  if (list.length < MAX_ERRORS_PER_COURSE) list.push(error);
  return list;
};

/**
 * The part of a message that names the failure, for grouping: numbers that
 * differ run to run (attempt, coordinates, byte offsets) are folded.
 */
export const errorSignature = (error) => {
  const message = String(error.message ?? '')
    .replace(/\(attempt \d+\)/g, '')
    .replace(/https?:\/\/\S+/g, '<url>')
    .replace(/-?\d+(\.\d+)?/g, 'N')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
  return `${error.source} | ${error.endpoint} | ${error.status ?? '-'} | ${message}`;
};

/** What a baked course is missing, from its report. Empty for a complete bundle. */
export const degradations = (report) => {
  if (report.status !== 'baked') return [];
  const out = [];
  if (report.elevation === false) out.push('no elevation');
  if (report.landscape === null) out.push('no landscape record');
  else if (report.landscape) {
    if (!(report.landscape.landCover > 0)) out.push('empty land cover');
    if (!(report.landscape.built > 0)) out.push('empty built form');
  }
  return out;
};

const tally = (reports) => {
  const groups = new Map();
  for (const report of reports) {
    for (const error of report.errors ?? []) {
      const key = errorSignature(error);
      const group = groups.get(key) ?? { key, error, count: 0, courses: new Set() };
      group.count += 1;
      group.courses.add(report.courseId);
      groups.set(key, group);
    }
  }
  return [...groups.values()].sort((a, b) => b.count - a.count);
};

const cell = (text) => String(text ?? '').replace(/\|/g, '/').replace(/\n/g, ' ');
const idOrder = (a, b) => (Number(a) - Number(b)) || String(a).localeCompare(String(b));
const lastError = (report) => (report?.errors ?? []).at(-1);

/** GitHub caps an issue body / comment at 65 536 characters. */
export const GITHUB_BODY_LIMIT = 65_000;
const clip = (text) =>
  text.length <= GITHUB_BODY_LIMIT ? text : `${text.slice(0, GITHUB_BODY_LIMIT - 80)}\n\n_…cut to fit GitHub's size limit._\n`;

/**
 * The issue body: what is wrong now. Courses in the catalogue with no
 * published bundle, published bundles this run baked incomplete, and this
 * run's errors grouped by source and message.
 */
export const buildIssueBody = ({ reports, catalogue, index, runUrl, now = new Date() }) => {
  const byId = new Map(reports.map((r) => [String(r.courseId), r]));
  const published = new Set(Object.keys(index?.courses ?? {}));
  const missing = catalogue.filter((id) => !published.has(String(id))).sort(idOrder);
  const degraded = reports
    .map((r) => ({ report: r, gaps: degradations(r) }))
    .filter((d) => d.gaps.length > 0)
    .sort((a, b) => idOrder(a.report.courseId, b.report.courseId));
  const groups = tally(reports);
  const lines = [
    '<!-- landscape-bake-log: written by .github/workflows/landscape-bundles.yml; edits are overwritten each run -->',
    '# Landscape bake error log',
    '',
    `Updated ${now.toISOString()} by [this run](${runUrl}). Each run rewrites this body and adds a comment with its own summary.`,
    '',
    `**Coverage:** ${published.size} of ${catalogue.length} catalogue courses have a published bundle; ${missing.length} have none.`,
    '',
    `## Courses with no bundle (${missing.length})`,
    '',
  ];
  if (missing.length === 0) lines.push('None.');
  else {
    lines.push('| course | this run | last error |', '|---|---|---|');
    for (const id of missing) {
      const report = byId.get(String(id));
      const error = lastError(report);
      const reason = report?.reason ?? '';
      const detail = error ? `${error.source} ${error.endpoint}${error.status ? ` HTTP ${error.status}` : ''}: ${error.message}` : reason;
      lines.push(`| ${id} | ${report ? cell(report.status) : 'not baked'} | ${cell(detail).slice(0, 200)} |`);
    }
  }
  lines.push('', `## Baked incomplete this run (${degraded.length})`, '');
  if (degraded.length === 0) lines.push('None.');
  else {
    lines.push('| course | missing | last error |', '|---|---|---|');
    for (const { report, gaps } of degraded) {
      const error = lastError(report);
      lines.push(`| ${report.courseId} | ${gaps.join(', ')} | ${cell(error ? `${error.source}: ${error.message}` : '').slice(0, 200)} |`);
    }
  }
  // Published bundles from earlier runs that have no elevation: unchanged
  // courses are skipped, so these stay incomplete until the monthly re-bake.
  const noElevation = Object.entries(index?.courses ?? {})
    .filter(([, row]) => row && row.elevation === false)
    .map(([id]) => id)
    .sort(idOrder);
  lines.push('', `## Published bundles with no elevation (${noElevation.length})`, '');
  lines.push(noElevation.length === 0 ? 'None.' : `${noElevation.join(', ')}\n\nThe app asks Open-Meteo live for these. They re-bake when the course changes or the bundle is 30 days old.`);
  lines.push('', `## Errors this run, grouped (${groups.reduce((n, g) => n + g.count, 0)} requests)`, '');
  if (groups.length === 0) lines.push('None.');
  else {
    lines.push('| source | endpoint | HTTP | message | requests | courses |', '|---|---|---|---|---|---|');
    for (const g of groups.slice(0, 60)) {
      const courses = [...g.courses].sort(idOrder);
      lines.push(
        `| ${g.error.source} | ${cell(g.error.endpoint)} | ${g.error.status ?? ''} | ${cell(g.error.message).slice(0, 160)} | ${g.count} | ${courses.slice(0, 12).join(', ')}${courses.length > 12 ? ` +${courses.length - 12}` : ''} |`,
      );
    }
  }
  lines.push(
    '',
    '---',
    'A course that failed is retried on the next run (it has no bundle, so it is not skipped). Close this issue only when the log is empty; the next run reopens a fresh one if errors come back.',
    '',
  );
  return clip(lines.join('\n'));
};

/** The per-run comment: counts, and the courses that failed or came out incomplete. */
export const buildRunComment = ({ reports, runUrl }) => {
  const count = (s) => reports.filter((r) => r.status === s).length;
  const failed = reports.filter((r) => r.status === 'failed').sort((a, b) => idOrder(a.courseId, b.courseId));
  const degraded = reports.filter((r) => degradations(r).length > 0);
  const errors = reports.reduce((n, r) => n + (r.errors?.length ?? 0), 0);
  const bySource = {};
  for (const r of reports) for (const e of r.errors ?? []) bySource[e.source] = (bySource[e.source] ?? 0) + 1;
  const lines = [
    `**[Run](${runUrl}):** ${count('baked')} baked, ${count('skipped')} skipped, ${count('failed')} failed, ${degraded.length} baked incomplete. ${errors} failed request(s)${
      errors ? `: ${Object.entries(bySource).map(([s, n]) => `${s} ${n}`).join(', ')}` : ''
    }.`,
  ];
  if (failed.length > 0) {
    lines.push('', '| failed course | reason | last error |', '|---|---|---|');
    for (const r of failed) {
      const error = lastError(r);
      lines.push(`| ${r.courseId} | ${cell(r.reason).slice(0, 120)} | ${cell(error ? `${error.source} ${error.endpoint}: ${error.message}` : '').slice(0, 160)} |`);
    }
  }
  return clip(lines.join('\n'));
};
