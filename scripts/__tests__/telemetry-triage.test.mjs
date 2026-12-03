import { describe, it, expect } from 'vitest';
import {
  TELEMETRY_LABEL,
  MAX_NEW_ISSUES_PER_RUN,
  NOISE_FLOOR,
  RECENT_CLOSE_WINDOW_MS,
  clearsNoiseFloor,
  extractRows,
  fingerprintGroup,
  fingerprintMarker,
  groupRows,
  normalizeMessage,
  triageTelemetryGroups,
} from '../telemetry-triage.mjs';

/**
 * Workflow-level unit tests for the weekly telemetry-error triage (issue
 * #1012). The real workflow drives `triageTelemetryGroups` through an
 * authenticated octokit; here every test wires a plain-object fake so the
 * decision table can be asserted without a GitHub round-trip.
 */

const makeOctokit = (overrides = {}) => {
  const calls = [];
  const api = {
    rest: {
      issues: {
        listForRepo: async (args) => {
          calls.push({ method: 'listForRepo', args });
          const impl = overrides.listForRepo ?? (async () => ({ data: [] }));
          return impl(args);
        },
        listComments: async (args) => {
          calls.push({ method: 'listComments', args });
          const impl = overrides.listComments ?? (async () => ({ data: [] }));
          return impl(args);
        },
        createComment: async (args) => {
          calls.push({ method: 'createComment', args });
          return { data: { id: 999 } };
        },
        update: async (args) => {
          calls.push({ method: 'update', args });
          return { data: { number: args.issue_number, state: args.state } };
        },
        create: async (args) => {
          calls.push({ method: 'create', args });
          return { data: { number: 4242 } };
        },
      },
    },
  };
  return { api, calls };
};

const makeGroup = (over = {}) => ({
  kind: 'error',
  normalizedMessage: 'TypeError: cannot read x',
  sampleMessage: 'TypeError: cannot read x',
  samples: ['TypeError: cannot read x'],
  fingerprint: fingerprintGroup({ kind: 'error', message: 'TypeError: cannot read x' }),
  events: 10,
  runs: 4,
  firstSeen: Date.parse('2026-12-01T00:00:00Z'),
  lastSeen: Date.parse('2026-12-03T12:00:00Z'),
  ...over,
});

describe('telemetry-triage (#1012)', () => {
  describe('normalizeMessage', () => {
    it('collapses two frame-address-only variants to the same key', () => {
      const a = 'TypeError at 0x7f3a91c4e1b0 (foo.js:412:17)';
      const b = 'TypeError at 0x7f3a91c4f2e0 (foo.js:587:22)';
      expect(normalizeMessage(a)).toBe(normalizeMessage(b));
    });

    it('strips URLs, hex, numbers, and line/col suffixes', () => {
      const n = normalizeMessage(
        'Failed to fetch https://api.example.com/v1/x?run=abc at Rower3D.ts:123:45 (addr=0x7fdeadbeefcafe)',
      );
      expect(n).toContain('<url>');
      expect(n).toContain(':N:N');
      expect(n).toContain('<hex>');
      expect(n).not.toMatch(/\b\d+\b/);
    });

    it('is total on non-strings', () => {
      expect(normalizeMessage(null)).toBe('');
      expect(normalizeMessage(undefined)).toBe('');
      expect(normalizeMessage(42)).toBe('');
    });
  });

  describe('fingerprinting', () => {
    it('is deterministic across identical inputs', () => {
      const a = fingerprintGroup({ kind: 'error', message: 'boom at line 12' });
      const b = fingerprintGroup({ kind: 'error', message: 'boom at line 999' });
      expect(a).toBe(b);
    });

    it('differs by kind', () => {
      expect(fingerprintGroup({ kind: 'error', message: 'x' })).not.toBe(
        fingerprintGroup({ kind: 'crash', message: 'x' }),
      );
    });

    it('marker wraps the fingerprint in an HTML comment', () => {
      const m = fingerprintMarker('deadbeef');
      expect(m.startsWith('<!-- telemetry-fingerprint:')).toBe(true);
      expect(m.endsWith('-->')).toBe(true);
      expect(m).toContain('deadbeef');
    });
  });

  describe('groupRows', () => {
    it('folds two near-identical rows into one group', () => {
      const rows = [
        {
          kind: 'error',
          message: 'TypeError at 0xaabbccdd11223344 (file.js:12:3)',
          events: 3,
          runs: 2,
          first_seen: 1_000,
          last_seen: 2_000,
        },
        {
          kind: 'error',
          message: 'TypeError at 0x1234567890abcdef (file.js:99:7)',
          events: 2,
          runs: 1,
          first_seen: 500,
          last_seen: 3_000,
        },
      ];
      const groups = groupRows(rows);
      expect(groups).toHaveLength(1);
      expect(groups[0].events).toBe(5);
      expect(groups[0].runs).toBe(3);
      expect(groups[0].firstSeen).toBe(500);
      expect(groups[0].lastSeen).toBe(3_000);
    });

    it('drops rows whose kind is not in the error allowlist', () => {
      const groups = groupRows([
        { kind: 'sample', message: 'x', events: 1, runs: 1 },
        { kind: 'error', message: 'y', events: 1, runs: 1 },
      ]);
      expect(groups.map((g) => g.kind)).toEqual(['error']);
    });

    it('sorts by events descending', () => {
      const groups = groupRows([
        { kind: 'error', message: 'a', events: 2, runs: 1 },
        { kind: 'crash', message: 'b', events: 7, runs: 1 },
        { kind: 'error', message: 'c', events: 5, runs: 1 },
      ]);
      expect(groups.map((g) => g.events)).toEqual([7, 5, 2]);
    });
  });

  describe('clearsNoiseFloor', () => {
    it('drops one-offs (events<3 AND runs<2)', () => {
      expect(clearsNoiseFloor(makeGroup({ events: 2, runs: 1 }))).toBe(false);
    });
    it('keeps low-event-but-many-runs groups', () => {
      expect(clearsNoiseFloor(makeGroup({ events: 2, runs: 2 }))).toBe(true);
    });
    it('keeps high-event-but-one-run groups', () => {
      expect(clearsNoiseFloor(makeGroup({ events: 3, runs: 1 }))).toBe(true);
    });
    it('respects NOISE_FLOOR constants', () => {
      expect(NOISE_FLOOR.minEvents).toBe(3);
      expect(NOISE_FLOOR.minRuns).toBe(2);
    });
  });

  describe('decision table', () => {
    const owner = 'o';
    const repo = 'r';
    const nowMs = Date.parse('2026-12-03T20:00:00Z');

    it('skips a group under the noise floor without any API call', async () => {
      const { api, calls } = makeOctokit();
      const outcomes = await triageTelemetryGroups({
        groups: [makeGroup({ events: 1, runs: 1 })],
        octokit: api,
        owner,
        repo,
        nowMs,
      });
      expect(outcomes[0].action).toBe('skipped-noise-floor');
      expect(calls).toHaveLength(0);
    });

    it('comments on an open issue whose body carries the marker', async () => {
      const group = makeGroup();
      const marker = fingerprintMarker(group.fingerprint);
      const { api, calls } = makeOctokit({
        listForRepo: async ({ labels }) => ({
          data:
            labels === TELEMETRY_LABEL
              ? [{ number: 42, state: 'open', body: `pre\n${marker}\npost` }]
              : [],
        }),
      });
      const outcomes = await triageTelemetryGroups({
        groups: [group],
        octokit: api,
        owner,
        repo,
        nowMs,
        sinceIso: '2026-11-26T20:00:00Z',
      });
      expect(outcomes[0]).toMatchObject({ action: 'commented', issueNumber: 42 });
      const commentCall = calls.find((c) => c.method === 'createComment');
      expect(commentCall?.args.issue_number).toBe(42);
      expect(commentCall?.args.body).toMatch(/\+10 events/);
      expect(commentCall?.args.body).toMatch(/\+4 runs/);
      expect(calls.some((c) => c.method === 'create')).toBe(false);
    });

    it('reopens a closed match whose last_seen is within the 7d window', async () => {
      const group = makeGroup({ lastSeen: nowMs - 2 * 24 * 60 * 60 * 1000 });
      const marker = fingerprintMarker(group.fingerprint);
      const closedAtIso = new Date(nowMs - 10 * 24 * 60 * 60 * 1000).toISOString();
      const { api, calls } = makeOctokit({
        listForRepo: async ({ labels }) => ({
          data:
            labels === TELEMETRY_LABEL
              ? [
                  {
                    number: 77,
                    state: 'closed',
                    body: marker,
                    closed_at: closedAtIso,
                  },
                ]
              : [],
        }),
      });
      const outcomes = await triageTelemetryGroups({
        groups: [group],
        octokit: api,
        owner,
        repo,
        nowMs,
      });
      expect(outcomes[0]).toMatchObject({ action: 'reopened', issueNumber: 77 });
      const updateCall = calls.find((c) => c.method === 'update');
      expect(updateCall?.args).toMatchObject({ issue_number: 77, state: 'open' });
      expect(calls.some((c) => c.method === 'createComment')).toBe(true);
    });

    it('does not reopen a closed match whose last_seen is older than the window', async () => {
      const group = makeGroup({ lastSeen: nowMs - 10 * 24 * 60 * 60 * 1000 });
      const marker = fingerprintMarker(group.fingerprint);
      const { api, calls } = makeOctokit({
        listForRepo: async ({ labels }) => ({
          data:
            labels === TELEMETRY_LABEL
              ? [{ number: 77, state: 'closed', body: marker, closed_at: new Date(nowMs - 20 * 24 * 60 * 60 * 1000).toISOString() }]
              : [],
        }),
      });
      const outcomes = await triageTelemetryGroups({
        groups: [group],
        octokit: api,
        owner,
        repo,
        nowMs,
      });
      expect(outcomes[0].action).toBe('skipped-recent-close-out-of-window');
      expect(calls.some((c) => c.method === 'update')).toBe(false);
      expect(calls.some((c) => c.method === 'create')).toBe(false);
    });

    it('creates a labelled issue carrying the fingerprint marker when nothing matches', async () => {
      const group = makeGroup();
      const { api, calls } = makeOctokit();
      const outcomes = await triageTelemetryGroups({
        groups: [group],
        octokit: api,
        owner,
        repo,
        nowMs,
      });
      expect(outcomes[0]).toMatchObject({ action: 'created', issueNumber: 4242 });
      const createCall = calls.find((c) => c.method === 'create');
      expect(createCall?.args.labels).toEqual([TELEMETRY_LABEL, 'bug']);
      expect(createCall?.args.body).toContain(fingerprintMarker(group.fingerprint));
      expect(createCall?.args.title.startsWith('[telemetry] error:')).toBe(true);
    });

    it('also dedupes against the crash-report label (sweep ↔ per-event)', async () => {
      const group = makeGroup();
      const marker = fingerprintMarker(group.fingerprint);
      const { api, calls } = makeOctokit({
        listForRepo: async ({ labels }) => ({
          data:
            labels === 'crash-report'
              ? [{ number: 501, state: 'open', body: marker }]
              : [],
        }),
      });
      const outcomes = await triageTelemetryGroups({
        groups: [group],
        octokit: api,
        owner,
        repo,
        nowMs,
      });
      expect(outcomes[0]).toMatchObject({ action: 'commented', issueNumber: 501 });
      expect(calls.some((c) => c.method === 'create')).toBe(false);
    });

    it('caps new-issue creation at MAX_NEW_ISSUES_PER_RUN', async () => {
      const groups = Array.from({ length: MAX_NEW_ISSUES_PER_RUN + 3 }, (_, i) =>
        makeGroup({
          sampleMessage: `distinct message ${i} for a distinct fingerprint`,
          normalizedMessage: `distinct message for a distinct fingerprint`,
          fingerprint: fingerprintGroup({
            kind: 'error',
            message: `distinct-stable-${i}`,
          }),
        }),
      );
      const { api, calls } = makeOctokit();
      const outcomes = await triageTelemetryGroups({
        groups,
        octokit: api,
        owner,
        repo,
        nowMs,
      });
      const created = outcomes.filter((o) => o.action === 'created');
      const capped = outcomes.filter((o) => o.action === 'skipped-new-issue-cap');
      expect(created).toHaveLength(MAX_NEW_ISSUES_PER_RUN);
      expect(capped).toHaveLength(3);
      expect(calls.filter((c) => c.method === 'create')).toHaveLength(MAX_NEW_ISSUES_PER_RUN);
    });

    it('dry-run touches no mutating endpoints', async () => {
      const group = makeGroup();
      const { api, calls } = makeOctokit();
      const outcomes = await triageTelemetryGroups({
        groups: [group],
        octokit: api,
        owner,
        repo,
        nowMs,
        dryRun: true,
      });
      expect(outcomes[0].action).toBe('dry-run');
      expect(calls.some((c) => c.method === 'create')).toBe(false);
      expect(calls.some((c) => c.method === 'createComment')).toBe(false);
      expect(calls.some((c) => c.method === 'update')).toBe(false);
    });

    it('ignores pull requests that share the issue id space', async () => {
      const group = makeGroup();
      const marker = fingerprintMarker(group.fingerprint);
      const { api, calls } = makeOctokit({
        listForRepo: async ({ labels }) => ({
          data:
            labels === TELEMETRY_LABEL
              ? [
                  {
                    number: 999,
                    state: 'open',
                    body: marker,
                    pull_request: { url: 'https://github.com/x/y/pull/999' },
                  },
                ]
              : [],
        }),
      });
      const outcomes = await triageTelemetryGroups({
        groups: [group],
        octokit: api,
        owner,
        repo,
        nowMs,
      });
      expect(outcomes[0].action).toBe('created');
      expect(calls.some((c) => c.method === 'createComment')).toBe(false);
    });

    it('locks the 7-day boundary', () => {
      expect(RECENT_CLOSE_WINDOW_MS).toBe(7 * 24 * 60 * 60 * 1000);
    });
  });

  describe('extractRows (wrangler --json envelope)', () => {
    it('reads rows out of the array-of-statements envelope', () => {
      const rows = extractRows([
        { success: true, results: [{ kind: 'error', message: 'a', events: 3, runs: 2 }] },
      ]);
      expect(rows).toHaveLength(1);
      expect(rows[0].kind).toBe('error');
    });

    it('reads rows out of the single-statement envelope', () => {
      const rows = extractRows({
        success: true,
        results: [{ kind: 'crash', message: 'b', events: 1, runs: 1 }],
      });
      expect(rows).toHaveLength(1);
    });

    it('returns [] on null or shapes with no results', () => {
      expect(extractRows(null)).toEqual([]);
      expect(extractRows({})).toEqual([]);
      expect(extractRows([{ success: true }])).toEqual([]);
    });
  });
});
