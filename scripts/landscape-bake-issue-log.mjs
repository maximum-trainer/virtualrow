// #1181 / the maintainer 12-13 — write the landscape bake's error log for the tracking issue.
//
//   node scripts/landscape-bake-issue-log.mjs --index published/v1/index.json \
//     --run-url <url> --body body.md --comment comment.md report-1.json [report-2.json …]
//
// Reads the shards' per-course reports (with the `errors` the bake recorded)
// and the published index, and writes the issue body and this run's comment.
// The workflow posts them with `gh api` (landscape-bundles.yml, publish job).

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { buildIssueBody, buildRunComment } from './landscapeBakeLog.mjs';

const args = process.argv.slice(2);
const option = (name) => {
  const i = args.indexOf(`--${name}`);
  if (i < 0) return undefined;
  const value = args[i + 1];
  args.splice(i, 2);
  return value;
};
const indexPath = option('index');
const runUrl = option('run-url') ?? '';
const bodyPath = option('body') ?? 'landscape-bake-log.md';
const commentPath = option('comment') ?? 'landscape-bake-run.md';
const cataloguePath = option('catalogue') ?? 'public/assets/rownative/rownative-index.json';
// A PR's check bakes two courses: grade it against those, not the catalogue.
const coursesOnly = option('courses-only');

const reports = args.flatMap((file) => JSON.parse(readFileSync(file, 'utf8')));
const catalogueRows = JSON.parse(readFileSync(cataloguePath, 'utf8'));
const catalogue = coursesOnly
  ? coursesOnly.split(',').map((s) => s.trim()).filter(Boolean)
  : (Array.isArray(catalogueRows) ? catalogueRows : []).map((r) => r.id).filter((id) => typeof id === 'string');
const index = indexPath && existsSync(indexPath) ? JSON.parse(readFileSync(indexPath, 'utf8')) : { courses: {} };

writeFileSync(bodyPath, buildIssueBody({ reports, catalogue, index, runUrl }));
writeFileSync(commentPath, buildRunComment({ reports, runUrl }));
console.log(`wrote ${bodyPath} and ${commentPath} from ${reports.length} course report(s)`);
