import { describe, it, expect } from 'vitest';
import {
  buildReleases,
  parseCommitLines,
  extractPr,
  isNoise,
  renderPage,
} from '../build-changelog.mjs';

// Rebuild the record-separated line format the script reads from `git log`.
const DELIM = '\x1e';
function rec(sha, dateIso, title) {
  return [sha, dateIso, title].join(DELIM);
}

describe('build-changelog script', () => {
  describe('extractPr', () => {
    it('reads a dev→main promotion merge subject', () => {
      expect(extractPr('Merge pull request #1094 from maximum-trainer/dev')).toBe(1094);
    });

    it('reads a squash-merge subject and prefers the last PR number', () => {
      expect(extractPr('fix: thing (#100)')).toBe(100);
      expect(extractPr('Revert "feat: thing (#90) (#95)" (#120)')).toBe(120);
    });

    it('returns null when a subject has no PR tag', () => {
      expect(extractPr('chore: local fix')).toBeNull();
    });
  });

  describe('isNoise', () => {
    it('drops mechanical visual-baseline refreshes', () => {
      expect(isNoise('chore(visual): refresh baselines for #1083 phase 2')).toBe(true);
    });

    it('drops marketing-screenshot refreshes', () => {
      expect(isNoise('chore(docs): refresh marketing screenshots from 7118aa8 [skip ci]')).toBe(
        true,
      );
    });

    it('keeps real changes', () => {
      expect(isNoise('feat(presence): send rower appearance over presence (#1083)')).toBe(false);
    });
  });

  describe('parseCommitLines', () => {
    it('parses sha, date, title and short sha', () => {
      const raw = rec('abcdef1234567890', '2026-11-05T10:00:00+00:00', 'feat: thing (#42)');
      const parsed = parseCommitLines(raw);
      expect(parsed).toHaveLength(1);
      expect(parsed[0]).toMatchObject({
        sha: 'abcdef1234567890',
        shortSha: 'abcdef1',
        dateIso: '2026-11-05T10:00:00+00:00',
        title: 'feat: thing (#42)',
        prNumber: 42,
        prUrl: 'https://github.com/maximum-trainer/virtualrow/pull/42',
        commitUrl: 'https://github.com/maximum-trainer/virtualrow/commit/abcdef1234567890',
      });
    });

    it('skips noisy lines', () => {
      const raw = [
        rec('a'.repeat(40), '2026-11-05T10:00:00+00:00', 'feat: keep (#1)'),
        rec('b'.repeat(40), '2026-11-05T11:00:00+00:00', 'chore(visual): refresh baselines'),
      ].join('\n');
      const parsed = parseCommitLines(raw);
      expect(parsed).toHaveLength(1);
      expect(parsed[0].prNumber).toBe(1);
    });
  });

  describe('title overrides (no personal data on the published page)', () => {
    it('replaces a listed commit subject in both a promotion and a direct release', () => {
      const sha = '7013b4588b3782986866737e2a79494d21523697';
      const [fromBranch] = parseCommitLines(rec(sha, '2026-12-13T10:00:00Z', 'original subject (#1124)'));
      expect(fromBranch.title).toBe('test(pm5): replay a real 2x500 r1:00 + 230 m row (#1124)');
      expect(fromBranch.prNumber).toBe(1124);
      const [direct] = buildReleases(rec(sha, '2026-12-13T10:00:00Z', 'original subject (#1124)'), () => '');
      expect(direct.title).toBe('test(pm5): replay a real 2x500 r1:00 + 230 m row (#1124)');
    });

    it('leaves every other subject untouched', () => {
      const [c] = parseCommitLines(rec('a'.repeat(40), '2026-12-13T10:00:00Z', 'fix: thing (#5)'));
      expect(c.title).toBe('fix: thing (#5)');
    });
  });

  describe('buildReleases', () => {
    it('groups a promotion merge with its unique branch commits', () => {
      const firstParent = rec(
        'p'.repeat(40),
        '2026-12-08T07:47:14+00:00',
        'Merge pull request #1099 from maximum-trainer/dev',
      );
      const branchCommits = [
        rec('c'.repeat(40), '2026-12-08T07:00:00+00:00', 'fix: a (#10)'),
        rec('d'.repeat(40), '2026-12-08T07:30:00+00:00', 'chore(visual): refresh baselines'),
        rec('e'.repeat(40), '2026-12-08T07:40:00+00:00', 'feat: b (#11)'),
      ].join('\n');

      const releases = buildReleases(firstParent, () => branchCommits);
      expect(releases).toHaveLength(1);
      expect(releases[0].kind).toBe('promotion');
      expect(releases[0].prNumber).toBe(1099);
      // Noise is filtered; promotion carries the two real commits.
      expect(releases[0].commits).toHaveLength(2);
      expect(releases[0].commits[0].prNumber).toBe(10);
      expect(releases[0].commits[1].prNumber).toBe(11);
    });

    it('treats a direct squash merge as its own release', () => {
      const firstParent = rec(
        'f'.repeat(40),
        '2026-11-10T10:00:00+00:00',
        'feat(engine): big thing (#500)',
      );
      const releases = buildReleases(firstParent, () => '');
      expect(releases).toHaveLength(1);
      expect(releases[0].kind).toBe('direct');
      expect(releases[0].prNumber).toBe(500);
      expect(releases[0].commits).toHaveLength(1);
      expect(releases[0].commits[0].sha).toBe(releases[0].sha);
    });

    it('drops direct noise entries entirely', () => {
      const firstParent = [
        rec('a'.repeat(40), '2026-11-10T10:00:00+00:00', 'chore(visual): refresh baselines'),
        rec('b'.repeat(40), '2026-11-10T11:00:00+00:00', 'feat: keep (#1)'),
      ].join('\n');
      const releases = buildReleases(firstParent, () => '');
      expect(releases).toHaveLength(1);
      expect(releases[0].prNumber).toBe(1);
    });

    it('renderPage emits HTML that lists each release and escapes titles', () => {
      const releases = buildReleases(
        rec(
          'a'.repeat(40),
          '2026-11-10T10:00:00+00:00',
          'feat: <script>alert(1)</script> & co (#1)',
        ),
        () => '',
      );
      const html = renderPage({
        since: '2026-11-01',
        releases,
      });
      // The page must not bake a non-deterministic "generated at" timestamp
      // in its footer: the file is committed and would churn on every build
      // otherwise. (Release dates themselves are stable git facts.)
      expect(html).not.toMatch(/Generated\s+\d{4}-\d{2}-\d{2}T/);
      expect(html).toContain('<!DOCTYPE html>');
      expect(html).toContain('VirtualRow — Change log');
      expect(html).toContain('data-testid="changelog-list"');
      // The dangerous title is escaped.
      expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
      expect(html).not.toContain('<script>alert(1)</script>');
    });

    it('drops promotion merges that have no real branch commits after noise filtering', () => {
      const firstParent = rec(
        'p'.repeat(40),
        '2026-12-08T07:47:14+00:00',
        'Merge pull request #1 from maximum-trainer/dev',
      );
      const branchCommits = rec(
        'c'.repeat(40),
        '2026-12-08T07:00:00+00:00',
        'chore(visual): refresh baselines',
      );
      const releases = buildReleases(firstParent, () => branchCommits);
      expect(releases).toHaveLength(0);
    });
  });
});
