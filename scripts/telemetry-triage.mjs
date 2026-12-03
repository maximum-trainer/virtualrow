#!/usr/bin/env node
/**
 * Weekly telemetry-error triage for issue #1012.
 *
 * Reads error-shaped rows out of Cloudflare D1's `telemetry_events` (kinds
 * `error`, `unhandled-rejection`, `device-lost`, `shader-error`, `crash`),
 * groups them by `(kind, normalized-message)`, and converts each surviving
 * group into — or onto — a GitHub issue. The periodic sweep is a backstop
 * for `crash-triage.yml`, which fires per-event on a browser dispatch: the
 * sweep catches patterns the browser side never crash-reports.
 *
 *  - OPEN issue with the same fingerprint marker → add a "+N events, +M
 *    runs since last sweep" comment.
 *  - CLOSED issue with the same fingerprint AND `last_seen` within the
 *    7-day window → reopen with a comment.
 *  - Otherwise → open a new labelled issue, embedding the fingerprint
 *    marker so later sweeps match on it.
 *
 * Noise control (D6-style): groups below the noise floor are skipped;
 * `MAX_NEW_ISSUES_PER_RUN` caps new-issue creation so a storm doesn't flood
 * the tracker in a single sweep.
 *
 * The CLI entrypoint lives in `telemetry-triage-cli.mjs`; Vitest drives the
 * decision table directly through this module.
 */
import { createHash } from 'node:crypto';

export const TELEMETRY_LABEL = 'telemetry-triage';
export const FINGERPRINT_MARKER_PREFIX = '<!-- telemetry-fingerprint:';
export const FINGERPRINT_MARKER_SUFFIX = '-->';
export const RECENT_CLOSE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
export const DEFAULT_ERROR_KINDS = Object.freeze([
  'error',
  'unhandled-rejection',
  'device-lost',
  'shader-error',
  'crash',
]);
export const NOISE_FLOOR = Object.freeze({ minEvents: 3, minRuns: 2 });
export const MAX_NEW_ISSUES_PER_RUN = 10;
export const TITLE_MAX_LENGTH = 140;

/**
 * Extract the array of result rows out of wrangler's `--json` envelope.
 * Wrangler returns an array of statement results; each has a `.results`
 * array of rows. Older wrangler returns a single object. Handle both.
 */
export function extractRows(wranglerOutput) {
  if (wranglerOutput == null) return [];
  if (Array.isArray(wranglerOutput)) {
    const out = [];
    for (const r of wranglerOutput) {
      if (r && Array.isArray(r.results)) out.push(...r.results);
    }
    return out;
  }
  if (Array.isArray(wranglerOutput.results)) return wranglerOutput.results;
  return [];
}

/**
 * Collapse message-level variance so (kind, normalizedMessage) is a stable
 * grouping key. The same shape that `scripts/crash-triage.mjs` would reach
 * for if its signature ever grew a normalization pass. Intentionally kept
 * here (rather than shared from crash-triage) so a future tweak to the
 * sweep doesn't change the per-event crash signature.
 */
export function normalizeMessage(message) {
  if (typeof message !== 'string') return '';
  let s = message;
  // URLs first — their query strings are full of digits/hex that the later
  // steps would otherwise chew through.
  s = s.replace(/https?:\/\/\S+/g, '<url>');
  // Line/column suffixes like `:123:45` → `:N:N`, before the generic
  // number pass so the two digits don't become `<n>:<n>`.
  s = s.replace(/:\d+:\d+/g, ':N:N');
  // `0x...` addresses and GPU handles — the `\b` in the generic hex pass
  // below can't anchor between the `x` and the hex run, so catch these
  // explicitly first.
  s = s.replace(/0x[0-9a-f]+/gi, '<hex>');
  // Standalone 8+ char hex sequences (SHAs, uuids without dashes, ids).
  s = s.replace(/\b[0-9a-f]{8,}\b/gi, '<hex>');
  // Remaining bare numbers.
  s = s.replace(/\b\d+\b/g, '<n>');
  // Normalise whitespace so `  foo\nbar` and `foo bar` match.
  s = s.replace(/\s+/g, ' ').trim();
  return s;
}

/**
 * Fingerprint of a group: sha256(kind|normalizedMessage), 12 hex chars.
 * Deterministic across runs so the next sweep finds last sweep's issue.
 */
export function fingerprintGroup({ kind, message }) {
  const normalized = normalizeMessage(message);
  const input = `${kind ?? ''}|${normalized}`;
  return createHash('sha256').update(input).digest('hex').slice(0, 12);
}

/** Marker embedded in the issue body so the next sweep matches on it. */
export function fingerprintMarker(fingerprint) {
  return `${FINGERPRINT_MARKER_PREFIX} ${fingerprint} ${FINGERPRINT_MARKER_SUFFIX}`;
}

/**
 * Normalize a D1 result row into the shape the decision table consumes.
 * `wrangler d1 execute --json` returns strings for json_extract columns and
 * numbers (sometimes strings) for COUNT / MAX expressions depending on the
 * Worker runtime version, so coerce defensively.
 */
function normalizeRow(row) {
  const kind = typeof row?.kind === 'string' ? row.kind : '';
  const message = typeof row?.message === 'string' ? row.message : '';
  const events = Number(row?.events ?? 0) || 0;
  const runs = Number(row?.runs ?? 0) || 0;
  const lastSeen = Number(row?.last_seen ?? 0) || 0;
  const firstSeen = Number(row?.first_seen ?? 0) || 0;
  return { kind, message, events, runs, lastSeen, firstSeen };
}

/**
 * Group raw D1 rows by `(kind, normalizedMessage)`. The SQL already groups
 * by `(kind, message)`, but two near-identical messages that differ only in
 * a frame address or line number still arrive as two rows; this pass folds
 * them into one.
 *
 * Returns groups sorted by `events` desc, matching the SQL ORDER BY so the
 * "top N" trimming the caller does is stable.
 */
export function groupRows(rows, { errorKinds = DEFAULT_ERROR_KINDS } = {}) {
  const allowed = new Set(errorKinds);
  const by = new Map();
  for (const raw of Array.isArray(rows) ? rows : []) {
    const row = normalizeRow(raw);
    if (!row.kind || !allowed.has(row.kind)) continue;
    const fingerprint = fingerprintGroup(row);
    const key = `${row.kind}|${fingerprint}`;
    const existing = by.get(key);
    if (existing) {
      existing.events += row.events;
      existing.runs += row.runs;
      existing.lastSeen = Math.max(existing.lastSeen, row.lastSeen);
      existing.firstSeen = existing.firstSeen === 0
        ? row.firstSeen
        : Math.min(existing.firstSeen, row.firstSeen || existing.firstSeen);
      existing.samples.push(row.message);
    } else {
      by.set(key, {
        kind: row.kind,
        normalizedMessage: normalizeMessage(row.message),
        sampleMessage: row.message,
        samples: [row.message],
        fingerprint,
        events: row.events,
        runs: row.runs,
        lastSeen: row.lastSeen,
        firstSeen: row.firstSeen,
      });
    }
  }
  return [...by.values()].sort((a, b) => b.events - a.events);
}

/** A group clears the noise floor only if it's not both quiet AND lonely. */
export function clearsNoiseFloor(group, floor = NOISE_FLOOR) {
  return group.events >= floor.minEvents || group.runs >= floor.minRuns;
}

function bodyHasMarker(body, marker) {
  if (typeof body !== 'string' || body.length === 0) return false;
  return body.includes(marker);
}

function parseIsoDateMs(iso) {
  const t = Date.parse(iso ?? '');
  return Number.isFinite(t) ? t : null;
}

/**
 * Find an issue (open or closed) carrying the fingerprint marker. Searches
 * the `telemetry-triage` label first, then the `crash-report` label so a
 * per-event issue and a sweep issue dedupe against each other (#1012 notes).
 */
export async function findMatchingIssue({
  octokit,
  owner,
  repo,
  marker,
  pageSize = 100,
  labels = [TELEMETRY_LABEL, 'crash-report'],
}) {
  for (const label of labels) {
    const { data } = await octokit.rest.issues.listForRepo({
      owner,
      repo,
      labels: label,
      state: 'all',
      per_page: pageSize,
      sort: 'updated',
      direction: 'desc',
    });
    for (const issue of data) {
      if (issue.pull_request) continue;
      if (bodyHasMarker(issue.body, marker)) return issue;
    }
  }
  return null;
}

function formatIsoFromMs(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return '(unknown)';
  try {
    return new Date(ms).toISOString();
  } catch {
    return '(unknown)';
  }
}

function truncateForTitle(s) {
  const trimmed = String(s ?? '').trim();
  if (trimmed.length <= TITLE_MAX_LENGTH) return trimmed;
  return `${trimmed.slice(0, TITLE_MAX_LENGTH - 1)}…`;
}

function buildIssueTitle(group) {
  const base = group.normalizedMessage || group.sampleMessage || '(no message)';
  return `[telemetry] ${group.kind}: ${truncateForTitle(base)}`;
}

function buildIssueBody({ group, marker }) {
  return [
    marker,
    '',
    '**Automated telemetry triage.** A 7-day sweep of D1 `telemetry_events`',
    'grouped these rows by `(kind, normalized-message)` and this group',
    'cleared the noise floor. See [docs/d1.md](../blob/main/docs/d1.md) for',
    'the normalization rules and the full decision table.',
    '',
    `- **Kind:** \`${group.kind}\``,
    `- **Fingerprint:** \`${group.fingerprint}\``,
    `- **Events (7d):** ${group.events}`,
    `- **Runs (7d):** ${group.runs}`,
    `- **First seen:** ${formatIsoFromMs(group.firstSeen)}`,
    `- **Last seen:** ${formatIsoFromMs(group.lastSeen)}`,
    '',
    '### Sample message (raw, pre-normalization)',
    '',
    '```',
    String(group.sampleMessage ?? '(none)'),
    '```',
    '',
    '### Normalized message (grouping key)',
    '',
    '```',
    group.normalizedMessage || '(empty)',
    '```',
    '',
    '<sub>Posted by the `telemetry-triage` workflow. Resolve by closing;',
    'a new occurrence after 7 days reopens.</sub>',
  ].join('\n');
}

function buildCommentBody({ group, sinceIso }) {
  const since = sinceIso ?? '(unknown)';
  return [
    `+${group.events} events, +${group.runs} runs since the last sweep (as of ${since}).`,
    '',
    `- **Fingerprint:** \`${group.fingerprint}\``,
    `- **Last seen:** ${formatIsoFromMs(group.lastSeen)}`,
    '',
    '<sub>Automated by the `telemetry-triage` workflow.</sub>',
  ].join('\n');
}

function buildReopenBody({ group, closedAtIso }) {
  return [
    `Re-opened: a new occurrence of fingerprint \`${group.fingerprint}\``,
    `arrived within the 7-day window after this issue was closed (closed_at:`,
    `${closedAtIso ?? '(unknown)'}).`,
    '',
    `- **Events (7d):** ${group.events}`,
    `- **Runs (7d):** ${group.runs}`,
    `- **Last seen:** ${formatIsoFromMs(group.lastSeen)}`,
    '',
    '<sub>Automated by the `telemetry-triage` workflow.</sub>',
  ].join('\n');
}

/** @typedef {{ kind: string, fingerprint: string, action: 'commented'|'reopened'|'created'|'skipped-noise-floor'|'skipped-recent-close-out-of-window'|'skipped-new-issue-cap'|'dry-run', issueNumber?: number, reason?: string }} GroupOutcome */

/**
 * Apply the decision table to one group. `nowMs` is threaded in so tests
 * are deterministic.
 */
export async function triageOneGroup({
  group,
  octokit,
  owner,
  repo,
  nowMs,
  newIssuesSoFar,
  dryRun = false,
  sinceIso,
}) {
  if (!clearsNoiseFloor(group)) {
    return {
      kind: group.kind,
      fingerprint: group.fingerprint,
      action: 'skipped-noise-floor',
      reason: `events=${group.events} runs=${group.runs} < floor`,
    };
  }

  const marker = fingerprintMarker(group.fingerprint);
  const existing = await findMatchingIssue({ octokit, owner, repo, marker });

  if (existing && existing.state === 'open') {
    if (dryRun) {
      return {
        kind: group.kind,
        fingerprint: group.fingerprint,
        action: 'dry-run',
        issueNumber: existing.number,
        reason: 'would-comment',
      };
    }
    await octokit.rest.issues.createComment({
      owner,
      repo,
      issue_number: existing.number,
      body: buildCommentBody({ group, sinceIso }),
    });
    return {
      kind: group.kind,
      fingerprint: group.fingerprint,
      action: 'commented',
      issueNumber: existing.number,
    };
  }

  if (existing && existing.state === 'closed') {
    const closedMs = parseIsoDateMs(existing.closed_at);
    // Reopen only if `last_seen` is still within the 7-day window — a
    // recently closed issue whose group kept firing is the signal to
    // reopen, not the raw age of the closure.
    const withinWindow =
      group.lastSeen > 0 && nowMs - group.lastSeen < RECENT_CLOSE_WINDOW_MS;
    if (!withinWindow) {
      return {
        kind: group.kind,
        fingerprint: group.fingerprint,
        action: 'skipped-recent-close-out-of-window',
        issueNumber: existing.number,
        reason: `last_seen ${formatIsoFromMs(group.lastSeen)} is outside the 7d window`,
      };
    }
    if (dryRun) {
      return {
        kind: group.kind,
        fingerprint: group.fingerprint,
        action: 'dry-run',
        issueNumber: existing.number,
        reason: 'would-reopen',
      };
    }
    await octokit.rest.issues.update({
      owner,
      repo,
      issue_number: existing.number,
      state: 'open',
    });
    await octokit.rest.issues.createComment({
      owner,
      repo,
      issue_number: existing.number,
      body: buildReopenBody({ group, closedAtIso: existing.closed_at ?? null }),
    });
    void closedMs; // referenced for documentation of the window semantics
    return {
      kind: group.kind,
      fingerprint: group.fingerprint,
      action: 'reopened',
      issueNumber: existing.number,
    };
  }

  if (newIssuesSoFar >= MAX_NEW_ISSUES_PER_RUN) {
    return {
      kind: group.kind,
      fingerprint: group.fingerprint,
      action: 'skipped-new-issue-cap',
      reason: `${newIssuesSoFar} new issues already created this run`,
    };
  }

  if (dryRun) {
    return {
      kind: group.kind,
      fingerprint: group.fingerprint,
      action: 'dry-run',
      reason: 'would-create',
    };
  }
  const created = await octokit.rest.issues.create({
    owner,
    repo,
    title: buildIssueTitle(group),
    body: buildIssueBody({ group, marker }),
    labels: [TELEMETRY_LABEL, 'bug'],
  });
  return {
    kind: group.kind,
    fingerprint: group.fingerprint,
    action: 'created',
    issueNumber: created.data?.number,
  };
}

/**
 * Drive the decision table over every group. Returns one outcome per
 * group in input order so a human can read the workflow log top-to-bottom.
 */
export async function triageTelemetryGroups({
  groups,
  octokit,
  owner,
  repo,
  nowMs,
  dryRun = false,
  sinceIso,
}) {
  const outcomes = [];
  let newIssuesSoFar = 0;
  for (const group of groups) {
    const outcome = await triageOneGroup({
      group,
      octokit,
      owner,
      repo,
      nowMs,
      newIssuesSoFar,
      dryRun,
      sinceIso,
    });
    if (outcome.action === 'created') newIssuesSoFar += 1;
    outcomes.push(outcome);
  }
  return outcomes;
}
