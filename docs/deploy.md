# Deploy environments (#1047)

VirtualRow runs two live versions side by side, on the free tiers of GitHub Pages, GitHub Actions, Cloudflare Workers and D1.

```
     ┌─────────────────────────────────────────────────────────┐
     │  GitHub repository: maximum-trainer/virtualrow          │
     │                                                         │
     │   PRs ──▶ dev ──(promotion merge commit)──▶ main        │
     └──────────┬───────────────────────────────────┬──────────┘
                │ push to dev                       │ push to main
                │ (d1.yml trigger paths)            │ (same workflows)
                ▼                                   ▼
   ┌──────────────────────────┐          ┌──────────────────────────┐
   │ Cloudflare Workers       │          │ Cloudflare Workers       │
   │   virtualrow-api-dev     │          │   virtualrow-api         │
   │   D1: virtualrow-dev     │          │   D1: virtualrow-prod    │
   └──────────────────────────┘          └──────────────────────────┘
                ▲                                   ▲
                │ /api/*                            │ /api/*
                │                                   │
   ┌──────────────────────────┐          ┌──────────────────────────┐
   │ GitHub Pages             │          │ GitHub Pages             │
   │   /virtualrow/dev/       │          │   /virtualrow/app/       │
   │   VITE_DEPLOY_ENV=dev    │          │   VITE_DEPLOY_ENV=       │
   │   (debug UI + smokes)    │          │     production           │
   └──────────────────────────┘          └──────────────────────────┘
```

Both trees are published by the same `deploy-pages.yml` run: Pages holds one site per repository and every deploy replaces all of it.

| | Branch | Frontend | Worker | D1 | `VITE_DEPLOY_ENV` |
|---|---|---|---|---|---|
| Production | `main` | `https://maximum-trainer.github.io/virtualrow/app/` | `virtualrow-api` | `virtualrow-prod` | `production` |
| Dev | `dev` | `https://maximum-trainer.github.io/virtualrow/dev/` | `virtualrow-api-dev` | `virtualrow-dev` | `dev` |

Local dev, unit tests and every Playwright build leave `VITE_DEPLOY_ENV` unset.

## Branch flow

- Feature and fix PRs target **`dev`**. Merging one redeploys the dev site. Worker and migration PRs go to [maximum-trainer/virtualrow-api](https://github.com/maximum-trainer/virtualrow-api)'s `dev`, which redeploys the dev Worker and DB.
- **Promotion:** a PR from `dev` to `main`, rebase-merged. Merging it redeploys production.
- **Hotfix:** same path as any fix: PR into `dev`, check it on `/virtualrow/dev/`, then promote straight away.
- **Promotion merge method:** always a **merge commit**. A rebase or squash merge gives `main` new commits that `dev` lacks, and the next promotion then replays or conflicts.

### Branch rules (rulesets)

- `main-branch-rulset` on `main`: no deletion, no force-push, pull request required with merge commits only, required checks `promotion-source` and CodeQL code scanning + code quality. GitHub Actions may bypass (the marketing-screenshot job commits back to `main`).
- `dev-branch-ruleset` on `dev`: no deletion, no force-push. CodeQL default setup only analyses `main` and PRs into it, so `dev` does not require code-scanning results.
- `promotion-source` (in `next-branch-ci.yml`) fails any PR into `main` whose head is not this repo's `dev`.
- Dependabot PRs target `dev` (`.github/dependabot.yml`).
- Migrations are forward-only (see [d1.md](d1.md)) and reach `virtualrow-prod` only through a promotion.

CI (`next-branch-ci.yml`) runs on pushes to and PRs into both `main` and `dev`.

## Frontend: `.github/workflows/deploy-pages.yml`

GitHub Pages holds one site per repository and every deploy replaces all of it, so every run builds both trees:

1. A push to `main` (or a manual run on `main`) builds `main` with `BASE_PATH=/virtualrow/app` and `VITE_DEPLOY_ENV=production` into `docs/app/`, then runs `node scripts/check-prod-bundle.mjs build`.
2. The same run looks up the `dev` branch. If it exists, it checks it out and moves it to `${{ runner.temp }}/dev-src`, outside the root checkout, so Node cannot fall back on production's `node_modules` and a missing dependency fails loudly (#1177). It installs the dev tree's own full dependency set with `npm ci --include=dev` (the build tools are devDependencies), then runs `NODE_ENV=production npm run build` with `BASE_PATH=/virtualrow/dev`, `VITE_DEPLOY_ENV=dev` and the dev Worker URL, into `docs/dev/`. With no `dev` branch, only production is published.
3. `docs/` (redirects to the website at https://maximum-trainer.github.io/, `app/`, `dev/`, change log, landscape bundles) is uploaded as the one Pages artifact, kept for 14 days, and deployed.
4. **Smoke check:** `node scripts/check-deployed-sha.mjs <tree-url> <sha>` checks that `/virtualrow/app/` serves the `main` SHA just built and `/virtualrow/dev/` the `dev` SHA. The footer SHA (`VITE_BUILD_SHA`) is rendered client-side, so the script follows the module graph from `index.html` to the chunk that carries it. Pages' CDN caches for up to 10 minutes, so it retries every 30 s for 10 minutes, then fails the run. Run it by hand the same way to see what a tree is serving.

`npm run build` type-checks with `tsconfig.build.json` (the app project minus `src/__tests__/**`, `*.test.ts` and `*.spec.ts`) and `tsconfig.node.json`. A test that imports a devDependency-only module therefore cannot break a deploy; tests are still type-checked by `npm run verify` (`tsconfig.app.json`).

**When the dev build fails but production builds:** the run still publishes production, together with the `dev/` tree from the last successful deploy's Pages artifact (`gh run download <run> -n github-pages`). If that artifact has expired, production goes out alone. Either way the run ends red, so the failure is visible.

A push to `dev` does not deploy by itself, because the `github-pages` environment only accepts `main`. It runs one job that dispatches this workflow on `main` with `skip_regen=true` (so the marketing screenshots are only regenerated for production changes) and a `dispatch_id` that names the dispatched run. It then waits for that run with `gh run watch --exit-status` and takes its result, so the **Deploy GitHub Pages** check on the `dev` commit is red when the real deploy fails (#1177). A newer `dev` push cancels an older wait. A dispatched run that a newer deploy cancelled counts as superseded, not failed: the newer run builds the newer `dev` head.

Workflow changes only take effect once promoted: every deploy runs `deploy-pages.yml` from `main`. The dev tree's own `package.json` and tsconfig files are used as soon as they are on `dev`.

To redeploy by hand: Actions → **Deploy GitHub Pages** → Run workflow → branch `main`.

### Variables

| Repo variable | Used by | Value |
|---|---|---|
| `VITE_API_BASE_URL` | production tree | `https://virtualrow-api.intervals-login.workers.dev` |
| `VITE_API_BASE_URL_DEV` | dev tree | `https://virtualrow-api-dev.intervals-login.workers.dev` |

If `VITE_API_BASE_URL_DEV` is unset the dev tree builds with no Worker, so it stays local-only instead of writing to production data.

The Worker URL is also the only switch for live rowers on a free row (#1416): a build with one offers "Show me to other rowers on my route" in Settings (off by default) and polls the Routes-screen counts. There is no separate presence build flag.

### OAuth redirect URIs

Sign-in redirects to `<origin><base>/auth/callback/`. For sign-in to work on the dev site, `https://maximum-trainer.github.io/virtualrow/dev/auth/callback/` must be an allowed redirect URI on the intervals.icu OAuth client and on the Concept2 Logbook app, next to the production one.

## Worker + D1

The Worker, its migrations and `d1.yml` live in [maximum-trainer/virtualrow-api](https://github.com/maximum-trainer/virtualrow-api) since #1764 Phase 2; nothing here deploys a Worker. Push to its `dev` migrates `virtualrow-dev`, deploys `--env dev` and checks `/health/db`; push to its `main` does the same for `virtualrow-prod` and `--env production`. Its `main` accepts only a `dev` → `main` promotion, like this repository's.

Both Workers already allow `https://maximum-trainer.github.io` in `ALLOWED_ORIGINS`; CORS matches the origin, not the path, so the dev tree needs no CORS change. Secrets are per Worker env (`wrangler secret put <NAME> --env dev|production`).

## No debug in production

`src/lib/deployEnv.ts` exports:

- `DEBUG_TOOLS`: false only when `VITE_DEPLOY_ENV=production`.
- `testSeamsEnabled()`: the only sanctioned read of `window.__PLAYWRIGHT_TESTING`; always false in production.

Vite replaces `import.meta.env.VITE_DEPLOY_ENV` with a literal, so code behind these gates is removed from the production bundle. Gated today:

- the 🐛 Debug toggle and `DebugPanel`, with its PM5, heart-rate and multiplayer simulators;
- the `/smoke/*` engine pages (404, not prerendered);
- `?review=1` / `__VIRTUALROW_ALLOW_SOFTWARE` (software-adapter attach);
- every `__PLAYWRIGHT_TESTING` seam.

New debug UI, routes, globals or URL switches must use the same gates. `scripts/check-prod-bundle.mjs` fails the production deploy if a known debug marker or a smoke route survives in the build.

## Free-tier limits to watch

- GitHub Pages: 1 GB published site, 100 GB/month soft bandwidth. Two app trees roughly double the app's share.
- Cloudflare Workers free plan: 100 000 requests/day per account, shared by both Workers.
- D1 free plan: 5 GB storage, 5 M rows read and 100 k rows written per day, per account, shared by both DBs.

## See also

- [architecture.md](architecture.md) — what runs where and why.
- [d1.md](d1.md) — D1 schema, migrations, local dev, token scope, troubleshooting.
- [observability.md](observability.md) — telemetry, crash reports, issue triage.
