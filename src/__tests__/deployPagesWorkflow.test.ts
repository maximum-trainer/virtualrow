import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// #1177: from 10 Dec every deploy failed while the dev-branch check stayed
// green. The dev tree installed with NODE_ENV=production (no devDependencies),
// resolved what it lacked from the production checkout's node_modules, and
// `tsc -b` type-checked test files that import devDependency-only modules.
// These pin the fixes in the workflow and the build config.
const root = join(__dirname, '..', '..');
const read = (file: string) => readFileSync(join(root, file), 'utf8');
const workflow = read('.github/workflows/deploy-pages.yml');
const pkg = JSON.parse(read('package.json')) as { scripts: Record<string, string> };

/** The `run:`/`env:` body of one named step, up to the next step. */
function step(name: string): string {
  const start = workflow.indexOf(`- name: ${name}`);
  expect(start, `step "${name}"`).toBeGreaterThan(-1);
  const next = workflow.indexOf('\n      - name: ', start + 1);
  return workflow.slice(start, next === -1 ? undefined : next);
}

/** The whole body of one job, up to the next top-level job. */
function job(id: string): string {
  const start = workflow.indexOf(`\n  ${id}:\n`);
  expect(start, `job "${id}"`).toBeGreaterThan(-1);
  const rest = workflow.slice(start + 1);
  const next = rest.search(/\n {2}[a-z][\w-]*:\n/);
  return next === -1 ? rest : rest.slice(0, next);
}

describe('production build skips test files (#1177 FR3)', () => {
  // tsconfig allows `//` comments; JSON.parse does not.
  const buildConfig = JSON.parse(read('tsconfig.build.json').replace(/^\s*\/\/.*$/gm, '')) as {
    extends: string;
    exclude: string[];
    compilerOptions: { tsBuildInfoFile: string };
  };

  it('`npm run build` type-checks through tsconfig.build.json, not the test projects', () => {
    expect(pkg.scripts['build']).toMatch(/tsc -b tsconfig\.build\.json tsconfig\.node\.json && vite build/);
    expect(pkg.scripts['build']).not.toMatch(/tsconfig\.playwright\.json/);
  });

  it('tsconfig.build.json is the app project minus every test file', () => {
    expect(buildConfig.extends).toBe('./tsconfig.app.json');
    expect(buildConfig.exclude).toEqual(
      expect.arrayContaining(['src/__tests__/**', 'src/**/*.test.ts', 'src/**/*.spec.ts']),
    );
    // Its own build info, so it never reuses the full app project's.
    expect(buildConfig.compilerOptions.tsBuildInfoFile).not.toBe(
      './node_modules/.tmp/tsconfig.app.tsbuildinfo',
    );
  });

  it('tests stay type-checked by `npm run verify`', () => {
    expect(pkg.scripts['verify']).toContain('tsc --noEmit -p tsconfig.app.json');
  });
});

describe('the dev tree builds on its own dependencies (#1177 FR1/FR2)', () => {
  it('is built outside the root checkout, so it cannot borrow its node_modules', () => {
    const body = step('Build the dev tree into docs/dev/');
    expect(body).toMatch(/working-directory: \$\{\{ runner\.temp \}\}\/dev-src/);
  });

  it('installs devDependencies, and sets NODE_ENV only for the build', () => {
    const body = step('Build the dev tree into docs/dev/');
    expect(body).toContain('npm ci --include=dev');
    expect(body).toMatch(/NODE_ENV=production npm run build/);
    expect(body).not.toMatch(/^\s+NODE_ENV: production$/m);
  });

  it('copies the result into the published docs/dev/', () => {
    expect(step('Build the dev tree into docs/dev/')).toContain('"$GITHUB_WORKSPACE/docs/dev/"');
  });
});

describe('a failed dev build keeps the last good dev tree (#1177 edge case)', () => {
  it('does not stop the production half', () => {
    expect(step('Build the dev tree into docs/dev/')).toContain('continue-on-error: true');
  });

  it('restores /dev/ from the last successful deploy', () => {
    const body = step('Keep the last good dev tree');
    expect(body).toContain("steps.dev_build.outcome == 'failure'");
    expect(body).toContain('gh run download');
    expect(body).toContain('github-pages');
  });

  it('keeps the Pages artifact long enough to restore from', () => {
    expect(step('Upload artifact')).toMatch(/retention-days: \d{2}/);
  });

  it('still fails the run after publishing, so the dev commit goes red', () => {
    const body = step('Fail the run when the dev tree did not build');
    expect(body).toContain("steps.dev_build.outcome == 'failure'");
    expect(body).toContain('exit 1');
    expect(workflow.indexOf('- name: Fail the run when the dev tree did not build')).toBeGreaterThan(
      workflow.indexOf('- name: Deploy to GitHub Pages (attempt 3)'),
    );
  });
});

describe('the dev push run reports the real deploy (#1177 FR4)', () => {
  const redispatch = job('redispatch-from-dev');

  it('tags the dispatched run so it can find it again', () => {
    expect(redispatch).toMatch(/-f dispatch_id="\$\{?DISPATCH_ID\}?"/);
    expect(workflow).toMatch(/^run-name: .*inputs\.dispatch_id/m);
  });

  it('still dispatches while main lacks the dispatch_id input (dev runs before promotion)', () => {
    // A dev push runs dev's workflow, which dispatches main's. Before
    // promotion main rejects the new input with 422 "Unexpected inputs".
    expect(redispatch).toContain("grep -q 'Unexpected inputs' dispatch.err");
    expect(redispatch).toMatch(/gh workflow run deploy-pages\.yml --repo "\$REPO" --ref main -f skip_regen=true\n/);
    expect(redispatch).toContain('select(.createdAt >= ');
  });

  it('finds the run by the title run-name gives it', () => {
    // 12-12: the filter looked for "(<id>)" while run-name writes
    // "(dev redeploy <id>)", so the wait never matched and every dev push
    // went red although the dispatched deploy passed.
    const format = /format\('([^']*\{0\}[^']*)', inputs\.dispatch_id\)/.exec(workflow)?.[1];
    expect(format).toBeDefined();
    const id = '48957094944-1';
    const title = format!.replace('{0}', id);
    const suffix = /endswith\(\\"([^\\]*)\\"\)/.exec(redispatch)?.[1];
    expect(suffix).toBeDefined();
    expect(title.endsWith(suffix!.replace('$DISPATCH_ID', id))).toBe(true);
    expect(suffix!.replace('$DISPATCH_ID', id)).toContain(id);
  });

  it('waits for that run and fails when it fails', () => {
    expect(redispatch).toMatch(/gh run watch "\$\{?run_id\}?" .*--exit-status/);
  });

  it('may read runs, not just dispatch them', () => {
    expect(redispatch).toMatch(/actions: write/);
  });

  it('a newer dev push supersedes an older wait', () => {
    expect(redispatch).toMatch(/concurrency:\s+group: deploy-pages-dev-redispatch\s+cancel-in-progress: true/);
  });
});

describe('the live site matches the commit (#1177 FR5)', () => {
  const smoke = step('Smoke check that the live trees serve the SHAs just built');

  it('checks both trees with the smoke script', () => {
    expect(smoke).toContain('scripts/check-deployed-sha.mjs');
    expect(smoke).toMatch(/app\/" "\$\{\{ github\.sha \}\}"/);
    expect(smoke).toContain('steps.dev_branch.outputs.sha');
  });

  it('skips /dev/ when the last good tree was republished instead', () => {
    expect(smoke).toContain('DEV_BUILT');
  });
});

describe('docs/deploy.md describes the install and smoke steps (#1177 DoD)', () => {
  const doc = read('docs/deploy.md');
  it.each(['--include=dev', 'runner.temp', 'check-deployed-sha', 'gh run watch', 'tsconfig.build.json'])(
    'mentions %s',
    (needle) => {
      expect(doc).toContain(needle);
    },
  );
});
