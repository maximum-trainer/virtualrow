// #1258 D1-b: the marketing site is prerendered with the app build. Unlike the
// app (`(app)/+layout.ts`, a client-rendered SPA), these pages are rendered on
// the server at build time and ship no SvelteKit client: plain static HTML
// that the Pages deploy publishes at the site root.
export const prerender = true;
export const ssr = true;
export const csr = false;
