#!/usr/bin/env node
// #1177 FR5: after a Pages deploy, check that a live tree serves the commit
// that was just built.
//
//   node scripts/check-deployed-sha.mjs <tree-url> <sha> [--timeout-min 10]
//
// The footer's build SHA comes from `VITE_BUILD_SHA`, baked into the layout
// chunk. The app renders client-side (ssr = false), so index.html never holds
// it: we follow the module graph from index.html (modulepreload links, static
// and dynamic imports) until a file contains the SHA. Only files inside the
// tree are followed. The page itself is fetched with a cache-busting query;
// `_app/immutable/*` names are content-hashed, so a fresh page means fresh
// chunks. A stale Pages cache is retried every 30 s for up to 10 minutes.

const JS_REF = /["'`]((?:\.{1,2}\/|\/)[^"'`\s<>]*?\.js)["'`]/g;
const DEFAULT_TIMEOUT_MS = 10 * 60_000;
const DEFAULT_INTERVAL_MS = 30_000;

/** Every `.js` path a page or chunk refers to, resolved against its own URL. */
function jsReferences(text, fromUrl) {
  const out = [];
  for (const [, ref] of text.matchAll(JS_REF)) {
    try {
      out.push(new URL(ref, fromUrl).href);
    } catch {
      // Not a URL after all (a regex in minified code, say): skip it.
    }
  }
  return out;
}

/**
 * Looks for `sha` in the tree at `baseUrl`. Resolves with `found`, the file
 * that held it (when found) and how many files were scanned.
 */
export async function findShaInSite({ baseUrl, sha, fetchText, cacheBust, maxFiles = 500 }) {
  const base = new URL(baseUrl).href;
  const needle = sha.toLowerCase();
  const pageUrl = cacheBust ? `${base}?cb=${cacheBust}` : base;
  const queue = [base];
  const seen = new Set(queue);
  let scanned = 0;

  while (queue.length > 0 && scanned < maxFiles) {
    const url = queue.shift();
    const text = await fetchText(url === base ? pageUrl : url);
    scanned += 1;
    if (text.toLowerCase().includes(needle)) return { found: true, file: url, scanned };
    for (const ref of jsReferences(text, url)) {
      if (!ref.startsWith(base) || seen.has(ref)) continue;
      seen.add(ref);
      queue.push(ref);
    }
  }
  return { found: false, scanned };
}

/** Retries `findShaInSite` until it finds the SHA or `timeoutMs` passes. */
export async function waitForSha({
  baseUrl,
  sha,
  fetchText,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  intervalMs = DEFAULT_INTERVAL_MS,
  now = Date.now,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  log = () => {},
}) {
  const deadline = now() + timeoutMs;
  let attempts = 0;
  for (;;) {
    attempts += 1;
    try {
      const result = await findShaInSite({ baseUrl, sha, fetchText, cacheBust: String(now()) });
      if (result.found) return { ...result, attempts };
      log(`attempt ${attempts}: ${sha.slice(0, 7)} not in ${baseUrl} yet (${result.scanned} files)`);
    } catch (error) {
      log(`attempt ${attempts}: ${baseUrl} not reachable yet (${error.message})`);
    }
    if (now() >= deadline) return { found: false, attempts };
    await sleep(intervalMs);
  }
}

async function fetchTextOrThrow(url) {
  const response = await fetch(url, { headers: { 'cache-control': 'no-cache' } });
  if (!response.ok) throw new Error(`${response.status} ${url}`);
  return response.text();
}

async function main(argv) {
  const [url, sha] = argv;
  const flag = argv.indexOf('--timeout-min');
  const timeoutMs = flag === -1 ? DEFAULT_TIMEOUT_MS : Number(argv[flag + 1]) * 60_000;
  if (!url || !/^[0-9a-f]{7,40}$/i.test(sha ?? '')) {
    console.error('usage: check-deployed-sha.mjs <tree-url> <sha> [--timeout-min 10]');
    return 2;
  }
  const baseUrl = url.endsWith('/') ? url : `${url}/`;
  const result = await waitForSha({
    baseUrl,
    sha,
    timeoutMs,
    fetchText: fetchTextOrThrow,
    log: (line) => console.log(line),
  });
  if (result.found) {
    console.log(`${baseUrl} serves ${sha} (in ${result.file}, attempt ${result.attempts}).`);
    return 0;
  }
  console.error(
    `::error::${baseUrl} does not serve ${sha} after ${Math.round(timeoutMs / 60_000)} min (${result.attempts} attempts).`,
  );
  return 1;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).then((code) => process.exit(code));
}
