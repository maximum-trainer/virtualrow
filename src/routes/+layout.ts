// Two route groups share the build (#1258 D1-b): `(app)` is the client-rendered
// simulator (its own +layout.ts sets `ssr = false`), `(site)` the prerendered
// marketing pages. `prerender = true` with adapter-static emits the
// `index.html` fallback so every app route is served by the static host.
export const prerender = true;
