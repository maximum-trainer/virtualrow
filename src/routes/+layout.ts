// The app is the `(app)` route group, a client-rendered SPA (its own
// +layout.ts sets `ssr = false`); the website moved to its own repository in
// #1764 Phase 7. `prerender = true` with adapter-static emits the
// `index.html` fallback so every app route is served by the static host.
export const prerender = true;
