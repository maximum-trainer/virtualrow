#!/usr/bin/env node
// #1764 FR0.5: decide whether a push or PR needs the browser jobs (e2e
// shards, mobile parity, scaffold smoke).
//
//   node scripts/ci-changes.mjs <base-sha> <head-sha>
//
// Writes `browser=true|false` and `oses=<JSON list>` to $GITHUB_OUTPUT (or
// stdout). `oses` is where the browser jobs run (#1764 D5-a): Linux only on a
// pull request, Linux + Windows + macOS on a push to dev/main and on a manual
// run, so the other OSes still catch their bugs, after merge. The event name
// comes from $GITHUB_EVENT_NAME. The browser jobs
// are skipped only when every changed file is one that cannot reach the built
// app. Anything unknown runs them: a missing or all-zero base (first push of
// a branch, a force push), a failed diff, or an empty diff.
//
// The unit suite is NOT gated by this: unit tests read docs/ (site pages,
// licence, hero images) and import the Worker's code (contract tests).

import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// docs/site and docs/evolution are read by the marketing pages the app build
// prerenders (src/lib/site/siteData.server.ts), so they are not neutral.
const BUILD_INPUTS_UNDER_DOCS = ['docs/site/', 'docs/evolution/'];
const NEUTRAL_DIRS = ['docs/', 'workers/', 'db/', '.claude/'];

/** True when a changed path cannot change what the browser jobs test. */
export function isBrowserNeutral(path) {
  if (BUILD_INPUTS_UNDER_DOCS.some((dir) => path.startsWith(dir))) return false;
  if (NEUTRAL_DIRS.some((dir) => path.startsWith(dir))) return true;
  return !path.includes('/') && path.endsWith('.md');
}

/** True unless the change is known and every path in it is browser-neutral. */
export function needsBrowserJobs(paths) {
  if (paths.length === 0) return true;
  return paths.some((path) => !isBrowserNeutral(path));
}

const LINUX = 'ubuntu-24.04';
const ALL_OSES = [LINUX, 'windows-latest', 'macos-latest'];

/** #1764 D5-a — the OSes the e2e shards and scaffold smoke run on for this event. */
export function browserOses(eventName) {
  return eventName === 'pull_request' ? [LINUX] : [...ALL_OSES];
}

function changedPaths(base, head) {
  if (!base || /^0+$/.test(base)) return [];
  try {
    const out = execFileSync('git', ['diff', '--name-only', `${base}...${head}`], { encoding: 'utf8' });
    return out.split('\n').filter(Boolean);
  } catch {
    return [];
  }
}

function main([base, head = 'HEAD']) {
  const paths = changedPaths(base, head);
  const browser = needsBrowserJobs(paths);
  const oses = browserOses(process.env.GITHUB_EVENT_NAME);
  const line = `browser=${browser}\noses=${JSON.stringify(oses)}\n`;
  console.log(`${paths.length} changed file(s); browser jobs: ${browser ? `run on ${oses.join(', ')}` : 'skip'}`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, line);
  else process.stdout.write(line);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv.slice(2));
