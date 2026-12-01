import { describe, expect, it, vi } from 'vitest';
import { createTokensApiClient } from '../lib/adapters/tokensApiClient';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

/**
 * Mirrors profileApiClient's test shape — issue #999 FR5 keeps the same
 * bearer-over-fetch pattern so a failure (no bearer, network, 401, 5xx)
 * resolves to null and the caller falls back to sessionStorage.
 */
describe('tokensApiClient (#999 FR5)', () => {
  it('GETs a token with the bearer and returns the stored copy', async () => {
    const fetchMock = vi.fn(async () =>
      json({ value: { refreshToken: 'r', expiresAt: 100, updatedAt: 50 } }),
    );
    const client = createTokensApiClient({ baseUrl: 'https://api.test/', getToken: () => 'tok', fetch: fetchMock });
    await expect(client.get('intervals')).resolves.toEqual({ refreshToken: 'r', expiresAt: 100, updatedAt: 50 });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.test/api/tokens/intervals');
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer tok');
  });

  it('PUTs { refreshToken, expiresAt } as JSON', async () => {
    const fetchMock = vi.fn(async () =>
      json({ value: { refreshToken: 'r', expiresAt: 100, updatedAt: 1 } }),
    );
    const client = createTokensApiClient({ baseUrl: 'https://api.test', getToken: () => 'tok', fetch: fetchMock });
    await client.put('intervals', 'r', 100);
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.method).toBe('PUT');
    expect(JSON.parse(init.body as string)).toEqual({ refreshToken: 'r', expiresAt: 100 });
  });

  it('DELETEs a token and reports success on 204', async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    const client = createTokensApiClient({ baseUrl: 'https://api.test', getToken: () => 'tok', fetch: fetchMock });
    await expect(client.delete('intervals')).resolves.toBe(true);
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.method).toBe('DELETE');
  });

  it('skips the network and returns null with no bearer (guest flow)', async () => {
    const fetchMock = vi.fn();
    const client = createTokensApiClient({ baseUrl: 'https://api.test', getToken: () => null, fetch: fetchMock });
    await expect(client.get('intervals')).resolves.toBeNull();
    await expect(client.put('intervals', 'r', null)).resolves.toBeNull();
    await expect(client.delete('intervals')).resolves.toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns null on an error status or a network failure', async () => {
    const unauthorized = createTokensApiClient({
      baseUrl: 'https://api.test',
      getToken: () => 'tok',
      fetch: vi.fn(async () => json({ error: 'unauthorized' }, 401)),
    });
    await expect(unauthorized.get('intervals')).resolves.toBeNull();

    const offline = createTokensApiClient({
      baseUrl: 'https://api.test',
      getToken: () => 'tok',
      fetch: vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    });
    await expect(offline.get('intervals')).resolves.toBeNull();
    await expect(offline.put('intervals', 'r', null)).resolves.toBeNull();
    await expect(offline.delete('intervals')).resolves.toBe(false);
  });
});
