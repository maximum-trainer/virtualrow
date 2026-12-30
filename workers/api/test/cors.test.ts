// withCors must not rebuild a WebSocket upgrade: the race room and presence
// sockets from a browser (which always sends Origin) failed with a 500.
import { describe, expect, it } from 'vitest';
import { preflight, withCors } from '../src/cors';

const ORIGIN = 'https://maximum-trainer.github.io';

describe('withCors', () => {
  it('passes a WebSocket upgrade through untouched', () => {
    // Node's Response refuses status 101, so stand in for workerd's.
    const upgrade = { status: 101, headers: new Headers(), body: null, webSocket: {} } as unknown as Response;
    expect(withCors(upgrade, ORIGIN)).toBe(upgrade);
  });

  it('adds the allowed origin to an ordinary response', async () => {
    const out = withCors(new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } }), ORIGIN);
    expect(out.status).toBe(200);
    expect(out.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
    expect(out.headers.get('Vary')).toContain('Origin');
    expect(await out.text()).toBe('{}');
  });

  it('leaves a response alone with no allowed origin', () => {
    const res = new Response('x');
    expect(withCors(res, null)).toBe(res);
  });
});

// #1707: Disconnect (a partner's D1 token row) and sign-out (the intervals.icu
// row) send DELETE from the app's origin. A preflight that leaves DELETE out
// makes the browser drop the request, so the D1 copy survives and the next
// sign-in brings back a link the athlete disconnected.
describe('preflight', () => {
  it('allows every method the API answers, DELETE included', () => {
    const methods = (preflight(ORIGIN).headers.get('Access-Control-Allow-Methods') ?? '').split(/,\s*/);
    expect(methods).toEqual(expect.arrayContaining(['GET', 'PUT', 'POST', 'DELETE', 'OPTIONS']));
  });
});
