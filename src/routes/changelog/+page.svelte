<!--
  Change log — a consolidated list of every change that has landed on `main`
  since 2026-11-01 (the start of the dev→main promotion process, Dan's ask).

  The data is generated at build time by `scripts/build-changelog.mjs` and
  bundled as JSON, so the page is static and up to date on every main deploy
  (GitHub Pages redeploys main automatically).

  A "release" is either a dev→main promotion merge (post 2026-12-06) or a
  direct squash-merge of a PR into main (before the split). A promotion
  release lists its underlying commits; a direct release has one commit.
-->
<script lang="ts">
  import { base } from '$app/paths';
  import changelogData from '$lib/generated/changelog.json';

  type Commit = {
    sha: string;
    shortSha: string;
    dateIso: string;
    title: string;
    prNumber: number | null;
    prUrl: string | null;
    commitUrl: string;
  };
  type Release = Commit & { kind: 'promotion' | 'direct'; commits: Commit[] };
  type Changelog = {
    generatedAt: string;
    since: string;
    repoUrl: string;
    releases: Release[];
  };

  const data = changelogData as Changelog;

  function formatDate(iso: string): string {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  }

  function formatSince(iso: string): string {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    });
  }
</script>

<svelte:head>
  <title>VirtualRow · Change log</title>
</svelte:head>

<section class="changelog-page">
  <header class="changelog-header">
    <h1>Change log</h1>
    <p class="changelog-lede">
      Every release landed on <a href={`${data.repoUrl}/commits/main`} rel="noreferrer noopener">
        <code>main</code>
      </a> since {formatSince(data.since)}. Each entry links to its PR and to the
      commit on GitHub; the short SHA identifies the deployed build.
    </p>
    <p class="changelog-nav">
      <a href={`${base}/`}>← Back</a>
    </p>
  </header>

  {#if data.releases.length === 0}
    <p class="changelog-empty">No releases recorded yet.</p>
  {:else}
    <ol class="changelog-list" data-testid="changelog-list">
      {#each data.releases as release (release.sha)}
        <li class="changelog-release" data-kind={release.kind}>
          <div class="changelog-release-head">
            <a class="changelog-sha" href={release.commitUrl} rel="noreferrer noopener">
              <code>{release.shortSha}</code>
            </a>
            <time datetime={release.dateIso}>{formatDate(release.dateIso)}</time>
            {#if release.kind === 'promotion'}
              <span class="changelog-badge">promotion</span>
            {/if}
            {#if release.prUrl}
              <a href={release.prUrl} rel="noreferrer noopener">
                PR #{release.prNumber}
              </a>
            {/if}
          </div>
          {#if release.kind === 'promotion'}
            <ul class="changelog-commits">
              {#each release.commits as commit (commit.sha)}
                <li>
                  <span class="changelog-commit-title">{commit.title}</span>
                  {#if commit.prUrl}
                    <a href={commit.prUrl} rel="noreferrer noopener">#{commit.prNumber}</a>
                  {/if}
                  <a
                    class="changelog-commit-sha"
                    href={commit.commitUrl}
                    rel="noreferrer noopener"
                  >
                    <code>{commit.shortSha}</code>
                  </a>
                </li>
              {/each}
            </ul>
          {:else}
            <p class="changelog-direct-title">{release.title}</p>
          {/if}
        </li>
      {/each}
    </ol>
  {/if}
</section>

<style>
  .changelog-page {
    max-width: 880px;
    margin: 0 auto;
    padding: 2rem 1.25rem 4rem;
    color: var(--text, #e8edf5);
  }
  .changelog-header h1 {
    margin: 0 0 0.5rem;
  }
  .changelog-lede {
    opacity: 0.85;
    line-height: 1.5;
  }
  .changelog-lede code,
  .changelog-sha code,
  .changelog-commit-sha code {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 0.9em;
  }
  .changelog-nav a {
    color: inherit;
    opacity: 0.7;
  }
  .changelog-list {
    list-style: none;
    padding: 0;
    margin: 1.5rem 0 0;
    display: flex;
    flex-direction: column;
    gap: 1.25rem;
  }
  .changelog-release {
    padding: 1rem 1.25rem;
    border-radius: 8px;
    background: rgba(255, 255, 255, 0.04);
    border: 1px solid rgba(255, 255, 255, 0.08);
  }
  .changelog-release[data-kind='promotion'] {
    border-color: rgba(120, 180, 255, 0.35);
  }
  .changelog-release-head {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem;
    align-items: baseline;
    font-size: 0.95rem;
  }
  .changelog-release-head time {
    opacity: 0.7;
  }
  .changelog-badge {
    font-size: 0.75rem;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    padding: 0.1rem 0.5rem;
    border-radius: 4px;
    background: rgba(120, 180, 255, 0.18);
    color: rgb(170, 205, 255);
  }
  .changelog-commits {
    list-style: disc;
    margin: 0.75rem 0 0;
    padding-left: 1.25rem;
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }
  .changelog-commits li {
    line-height: 1.45;
  }
  .changelog-commit-title {
    margin-right: 0.35rem;
  }
  .changelog-commit-sha {
    opacity: 0.55;
    margin-left: 0.25rem;
  }
  .changelog-direct-title {
    margin: 0.5rem 0 0;
    line-height: 1.45;
  }
  .changelog-empty {
    opacity: 0.6;
    margin-top: 1rem;
  }
  a {
    color: rgb(140, 190, 255);
  }
</style>
