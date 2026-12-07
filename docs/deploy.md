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

- Feature and fix PRs target **`dev`**. Merging one redeploys the dev site (and, if it touches `workers/api/**` or `db/migrations/**`, the dev Worker and DB).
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
2. The same run looks up the `dev` branch. If it exists, it checks it out into `dev-src/` and builds it with `BASE_PATH=/virtualrow/dev`, `VITE_DEPLOY_ENV=dev` and the dev Worker URL into `docs/dev/`. With no `dev` branch, only production is published.
3. `docs/` (landing page, `app/`, `dev/`) is uploaded as the one Pages artifact.

A push to `dev` does not deploy by itself, because the `github-pages` environment only accepts `main`. It runs one job that dispatches this workflow on `main` with `skip_regen=true`, so the marketing screenshots are only regenerated for production changes.

To redeploy by hand: Actions → **Deploy GitHub Pages** → Run workflow → branch `main`.

### Variables

| Repo variable | Used by | Value |
|---|---|---|
| `VITE_API_BASE_URL` | production tree | `https://virtualrow-api.intervals-login.workers.dev` |
| `VITE_API_BASE_URL_DEV` | dev tree | `https://virtualrow-api-dev.intervals-login.workers.dev` |

If `VITE_API_BASE_URL_DEV` is unset the dev tree builds with no Worker, so it stays local-only instead of writing to production data.

### OAuth redirect URIs

Sign-in redirects to `<origin><base>/auth/callback/`. For sign-in to work on the dev site, `https://maximum-trainer.github.io/virtualrow/dev/auth/callback/` must be an allowed redirect URI on the intervals.icu OAuth client and on the Concept2 Logbook app, next to the production one.

## Worker + D1: `.github/workflows/d1.yml`

- PRs: Worker typecheck, tests and a local migration dry run. No deploy.
- Push to `dev`: migrate `virtualrow-dev`, deploy `--env dev`, check `/health/db`.
- Push to `main`: migrate `virtualrow-prod`, deploy `--env production`, check `/health/db`.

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
