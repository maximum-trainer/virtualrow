import { describe, it, expect, vi } from 'vitest';
import { Effect } from 'effect';
import { createSessionMediaClient, stravaDescription } from '../lib/adapters/sessionMediaClient';

// #1578 — the screenshot goes to the Worker, which answers its public link.

const jpeg = new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: 'image/jpeg' });

describe('sessionMediaClient', () => {
  it('PUTs the JPEG with the bearer and returns the link', async () => {
    const fetchImpl = vi.fn(async () => Response.json({ url: 'https://api.test/media/abc.jpg' }, { status: 201 }));
    const client = createSessionMediaClient({ baseUrl: 'https://api.test/', getToken: () => 'tok', fetch: fetchImpl as unknown as typeof fetch });
    expect(await Effect.runPromise(client.upload('row 1', jpeg))).toBe('https://api.test/media/abc.jpg');
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.test/api/media/sessions/row%201');
    expect(init.method).toBe('PUT');
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer tok');
    expect(new Headers(init.headers).get('Content-Type')).toBe('image/jpeg');
  });

  it('is null without a Worker, a token, a 2xx, an https link, or a network', async () => {
    const ok = vi.fn(async () => Response.json({ url: 'https://x/m.jpg' }));
    const run = (o: Parameters<typeof createSessionMediaClient>[0]) => Effect.runPromise(createSessionMediaClient(o).upload('r', jpeg));
    expect(await run({ baseUrl: null, getToken: () => 'tok', fetch: ok as unknown as typeof fetch })).toBeNull();
    expect(await run({ baseUrl: 'https://a', getToken: async () => null, fetch: ok as unknown as typeof fetch })).toBeNull();
    expect(await run({ baseUrl: 'https://a', getToken: () => 't', fetch: (async () => new Response('', { status: 500 })) as unknown as typeof fetch })).toBeNull();
    expect(await run({ baseUrl: 'https://a', getToken: () => 't', fetch: (async () => Response.json({ url: 'javascript:alert(1)' })) as unknown as typeof fetch })).toBeNull();
    expect(await run({ baseUrl: 'https://a', getToken: () => 't', fetch: (async () => { throw new Error('offline'); }) as unknown as typeof fetch })).toBeNull();
  });

  it('writes a plain-text description that links the screenshot when there is one', () => {
    expect(stravaDescription('https://x/m.jpg')).toBe('Rowed on VirtualRow.\nScreenshot of the finish: https://x/m.jpg');
    expect(stravaDescription(null)).toBe('Rowed on VirtualRow.');
  });
});
