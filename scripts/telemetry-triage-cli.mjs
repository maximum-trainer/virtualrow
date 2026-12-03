#!/usr/bin/env node
/**
 * CLI entrypoint for `.github/workflows/telemetry-triage.yml` (issue #1012).
 *
 * Reads the `wrangler d1 execute ... --json` output from the path named in
 * `D1_ROWS_JSON_PATH`, wires an authenticated `@octokit/rest` client from
 * `GITHUB_TOKEN`, and runs `triageTelemetryGroups`. Vitest never loads this
 * file; the unit suite drives `triageTelemetryGroups` directly through
 * `telemetry-triage.mjs`.
 *
 * `DRY_RUN=1` (or `workflow_dispatch` input `dry_run: true`) prints the plan
 * without touching issues.
 */
import { readFile } from 'node:fs/promises';
import { Octokit } from '@octokit/rest';
import {
  DEFAULT_ERROR_KINDS,
  extractRows,
  groupRows,
  triageTelemetryGroups,
} from './telemetry-triage.mjs';

function envTruthy(v) {
  if (typeof v !== 'string') return false;
  const s = v.trim().toLowerCase();
  return s === '1' || s === 'true' || s === 'yes';
}

async function main() {
  const token = process.env.GITHUB_TOKEN;
  const repoFull = process.env.GITHUB_REPOSITORY;
  const rowsPath = process.env.D1_ROWS_JSON_PATH;
  const dryRun = envTruthy(process.env.DRY_RUN);
  if (!token || !repoFull || !rowsPath) {
    console.error(
      'telemetry-triage: missing GITHUB_TOKEN, GITHUB_REPOSITORY, or D1_ROWS_JSON_PATH',
    );
    process.exit(1);
  }
  const [owner, repo] = repoFull.split('/');
  const raw = await readFile(rowsPath, 'utf8');
  const parsed = JSON.parse(raw);
  const rows = extractRows(parsed);
  const groups = groupRows(rows, { errorKinds: DEFAULT_ERROR_KINDS });

  const nowMs = Date.now();
  const sinceIso = new Date(nowMs - 7 * 24 * 60 * 60 * 1000).toISOString();

  console.log(
    `telemetry-triage: ${rows.length} raw rows → ${groups.length} groups (dryRun=${dryRun})`,
  );

  const octokit = new Octokit({ auth: token });
  const outcomes = await triageTelemetryGroups({
    groups,
    octokit,
    owner,
    repo,
    nowMs,
    dryRun,
    sinceIso,
  });
  console.log(JSON.stringify({ dryRun, outcomes }, null, 2));

  if (process.env.GITHUB_STEP_SUMMARY) {
    const summary = [
      '## 📊 Telemetry triage',
      '',
      `- Raw rows: ${rows.length}`,
      `- Groups (post-fingerprint): ${groups.length}`,
      `- Dry run: \`${dryRun}\``,
      '',
      '| Action | Count |',
      '| --- | --- |',
    ];
    const tally = new Map();
    for (const o of outcomes) tally.set(o.action, (tally.get(o.action) ?? 0) + 1);
    for (const [action, count] of [...tally.entries()].sort()) {
      summary.push(`| \`${action}\` | ${count} |`);
    }
    const { appendFile } = await import('node:fs/promises');
    await appendFile(process.env.GITHUB_STEP_SUMMARY, `${summary.join('\n')}\n`);
  }
}

main().catch((err) => {
  console.error('telemetry-triage: fatal:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
