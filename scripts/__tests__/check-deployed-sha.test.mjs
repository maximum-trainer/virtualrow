import { describe, it, expect } from 'vitest';
import { findShaInSite, waitForSha } from '../check-deployed-sha.mjs';

// #1177 FR5: after a deploy, the live tree must carry the SHA that was just
// built. The app renders its footer client-side (ssr = false), so the SHA is
// never in index.html: it lives in the layout chunk, reached by following the
// module graph from the page.
const SHA = '9951e320aa11bb22cc33dd44ee55ff6677889900';
const BASE = 'https://example.test/virtualrow/dev/';

function site(files) {
  const requested = [];
  const fetchText = async (url) => {
    requested.push(url);
    const key = url.split('?')[0];
    if (!(key in files)) throw new Error(`404 ${key}`);
    return files[key];
  };
  return { fetchText, requested };
}

const INDEX = `<!doctype html><html><head>
<link rel="modulepreload" href="./_app/immutable/entry/start.abc.js">
</head><body><script>
  Promise.all([import("./_app/immutable/entry/start.abc.js"), import("./_app/immutable/entry/app.def.js")])
</script></body></html>`;

describe('findShaInSite (#1177 FR5)', () => {
  it('follows the module graph from index.html to the chunk that carries the SHA', async () => {
    const { fetchText } = site({
      [BASE]: INDEX,
      [`${BASE}_app/immutable/entry/start.abc.js`]: 'import "../chunks/x.1.js";',
      [`${BASE}_app/immutable/chunks/x.1.js`]: 'export const x = 1;',
      [`${BASE}_app/immutable/entry/app.def.js`]: 'const n=[()=>import("../nodes/0.ghi.js")];',
      [`${BASE}_app/immutable/nodes/0.ghi.js`]: `const B="${SHA}";`,
    });

    const result = await findShaInSite({ baseUrl: BASE, sha: SHA, fetchText });

    expect(result.found).toBe(true);
    expect(result.file).toBe(`${BASE}_app/immutable/nodes/0.ghi.js`);
  });

  it('reports a stale tree (another SHA baked in) as not found', async () => {
    const { fetchText } = site({
      [BASE]: INDEX,
      [`${BASE}_app/immutable/entry/start.abc.js`]: '',
      [`${BASE}_app/immutable/entry/app.def.js`]: 'import("../nodes/0.ghi.js")',
      [`${BASE}_app/immutable/nodes/0.ghi.js`]: 'const B="262c601000000000000000000000000000000000";',
    });

    const result = await findShaInSite({ baseUrl: BASE, sha: SHA, fetchText });

    expect(result.found).toBe(false);
    expect(result.scanned).toBe(4);
  });

  it('busts the CDN cache on the page itself but not on immutable assets', async () => {
    const { fetchText, requested } = site({
      [BASE]: INDEX,
      [`${BASE}_app/immutable/entry/start.abc.js`]: '',
      [`${BASE}_app/immutable/entry/app.def.js`]: `"${SHA}"`,
    });

    await findShaInSite({ baseUrl: BASE, sha: SHA, fetchText, cacheBust: '123' });

    expect(requested[0]).toBe(`${BASE}?cb=123`);
    expect(requested.slice(1).every((url) => !url.includes('?'))).toBe(true);
  });

  it('never leaves the tree it was pointed at', async () => {
    const { fetchText, requested } = site({
      [BASE]: `<script type="module" src="https://cdn.other.test/lib.js"></script>
               <script type="module" src="../app/_app/immutable/entry/start.zzz.js"></script>`,
    });

    const result = await findShaInSite({ baseUrl: BASE, sha: SHA, fetchText });

    expect(result.found).toBe(false);
    expect(requested).toEqual([BASE]);
  });

  it('matches the short SHA too, case-insensitively', async () => {
    const { fetchText } = site({ [BASE]: `<footer>${SHA.slice(0, 7).toUpperCase()}</footer>` });
    // A short SHA is only accepted when the caller asks for one.
    expect((await findShaInSite({ baseUrl: BASE, sha: SHA.slice(0, 7), fetchText })).found).toBe(
      true,
    );
  });
});

describe('waitForSha (#1177 test case 4)', () => {
  it('retries a stale tree until the new SHA appears', async () => {
    let calls = 0;
    const fetchText = async () => {
      calls += 1;
      return calls < 3 ? 'old' : `<p>${SHA}</p>`;
    };
    let clock = 0;
    const result = await waitForSha({
      baseUrl: BASE,
      sha: SHA,
      fetchText,
      timeoutMs: 600_000,
      intervalMs: 30_000,
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
    });

    expect(result.found).toBe(true);
    expect(result.attempts).toBe(3);
  });

  it('gives up after the timeout (10 min by default)', async () => {
    let clock = 0;
    const result = await waitForSha({
      baseUrl: BASE,
      sha: SHA,
      fetchText: async () => 'still the old build',
      intervalMs: 30_000,
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
    });

    expect(result.found).toBe(false);
    expect(clock).toBeGreaterThanOrEqual(600_000);
    expect(result.attempts).toBe(21);
  });

  it('treats a fetch error (Pages still propagating) as a retry, not a crash', async () => {
    let calls = 0;
    let clock = 0;
    const result = await waitForSha({
      baseUrl: BASE,
      sha: SHA,
      fetchText: async () => {
        calls += 1;
        if (calls === 1) throw new Error('404');
        return SHA;
      },
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
    });

    expect(result.found).toBe(true);
    expect(result.attempts).toBe(2);
  });
});
