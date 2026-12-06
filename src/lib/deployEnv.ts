/// <reference types="vite/client" />
/**
 * #1047 — which deployment this bundle is. `VITE_DEPLOY_ENV` is baked in at
 * build time: `production` for `/virtualrow/app/` (main), `dev` for
 * `/virtualrow/dev/` (the `dev` branch), unset everywhere else (local dev,
 * unit tests, every Playwright build). Vite replaces the env read with a
 * literal, so a production bundle drops every branch gated on these consts.
 */
declare global {
  interface ImportMetaEnv {
    readonly VITE_DEPLOY_ENV?: string;
  }
}

export type DeployEnv = 'production' | 'dev' | 'local';

export const parseDeployEnv = (raw: unknown): DeployEnv =>
  raw === 'production' ? 'production' : raw === 'dev' ? 'dev' : 'local';

export const DEPLOY_ENV: DeployEnv = parseDeployEnv(import.meta.env.VITE_DEPLOY_ENV);

/**
 * Developer surfaces (🐛 panel, simulators, `/smoke/*`, `?review=1`, the
 * `__PLAYWRIGHT_TESTING` seams) ship everywhere except production. Gate new
 * diagnostic UI, routes, globals and URL switches on this.
 */
export const DEBUG_TOOLS: boolean = import.meta.env.VITE_DEPLOY_ENV !== 'production';

/**
 * The only sanctioned read of `window.__PLAYWRIGHT_TESTING`: always false in a
 * production bundle, so a visitor can't switch test seams on from DevTools.
 */
export const testSeamsEnabled = (win: unknown = globalThis.window): boolean =>
  DEBUG_TOOLS &&
  typeof win === 'object' &&
  win !== null &&
  !!(win as { __PLAYWRIGHT_TESTING?: unknown }).__PLAYWRIGHT_TESTING;
