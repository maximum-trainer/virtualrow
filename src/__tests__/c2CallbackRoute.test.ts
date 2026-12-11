import { describe, expect, it } from 'vitest';

// The Concept2 redirect URI ends in `/auth/c2/callback/`. GitHub Pages only
// serves that path from `auth/c2/callback/index.html`, so the route must
// prerender with a trailing slash or the callback 404s on every deploy.
describe('Concept2 OAuth callback route', () => {
  it('prerenders as a directory index so the trailing-slash redirect URI resolves', async () => {
    const route = await import('../routes/(app)/auth/c2/callback/+page');
    expect(route.trailingSlash).toBe('always');
  });
});
