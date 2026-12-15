// Local test sign-ins for `npm run race:local`: accepted only with
// LOCAL_TEST_AUTH=1 on a localhost request, never on a deployed Worker.
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { localTestAthlete, type FetchAthlete } from '../src/auth';
import { createHandler, type Env } from '../src/worker';
import { migratedDb } from './helpers/sqliteD1';

const TOKEN = 'local-test.bot1.Ada%20Lovelace';
const req = (url: string, token = TOKEN) =>
  new Request(url, { headers: { Authorization: `Bearer ${token}` } });

describe('localTestAthlete', () => {
  it('signs in a local-test token on localhost with LOCAL_TEST_AUTH=1', () => {
    expect(localTestAthlete(req('http://127.0.0.1:8787/api/races'), '1')).toEqual({
      id: 'local-test-bot1',
      name: 'Ada Lovelace',
      email: 'bot1@local.test',
    });
    expect(localTestAthlete(req('http://localhost:8787/api/races'), '1')?.id).toBe('local-test-bot1');
  });

  it('is off without LOCAL_TEST_AUTH=1', () => {
    expect(localTestAthlete(req('http://127.0.0.1:8787/api/races'), undefined)).toBeNull();
    expect(localTestAthlete(req('http://127.0.0.1:8787/api/races'), 'true')).toBeNull();
  });

  it('is off on any host but localhost, even with LOCAL_TEST_AUTH=1', () => {
    for (const host of ['https://virtualrow-api.workers.dev', 'https://virtualrow-api-dev.example.workers.dev', 'https://localhost.evil.test', 'https://127.0.0.1.nip.io']) {
      expect(localTestAthlete(req(`${host}/api/races`), '1')).toBeNull();
    }
  });

  it('refuses a token that is not a local-test token', () => {
    for (const token of ['abc123', 'local-test.', 'local-test.bad id.x', 'local-test.a.%E0%A4%A']) {
      expect(localTestAthlete(req('http://127.0.0.1:8787/api/races', token), '1')).toBeNull();
    }
    expect(localTestAthlete(new Request('http://127.0.0.1:8787/api/races'), '1')).toBeNull();
  });
});

describe('the Worker with a local-test token', () => {
  let fetchAthlete: Mock<FetchAthlete>;
  let handler: ReturnType<typeof createHandler>;
  let db: D1Database;
  beforeEach(() => {
    db = migratedDb().d1;
    fetchAthlete = vi.fn<FetchAthlete>(async () => null);
    handler = createHandler({ fetchAthlete, now: () => 5_000 });
  });
  const open = (url: string, env: Env) => handler.fetch(req(`${url}/api/races?state=open`), env);

  it('rejects it on a deployed-style host, even with LOCAL_TEST_AUTH=1: the real lookup decides', async () => {
    const res = await open('https://virtualrow-api.workers.dev', { DB: db, LOCAL_TEST_AUTH: '1' });
    expect(res.status).toBe(401);
    expect(fetchAthlete).toHaveBeenCalledWith(TOKEN);
  });

  it('rejects it on localhost when LOCAL_TEST_AUTH is unset', async () => {
    const res = await open('http://127.0.0.1:8787', { DB: db });
    expect(res.status).toBe(401);
  });

  it('accepts it on localhost with LOCAL_TEST_AUTH=1, without asking intervals.icu', async () => {
    const res = await open('http://127.0.0.1:8787', { DB: db, LOCAL_TEST_AUTH: '1' });
    expect(res.status).toBe(200);
    expect(fetchAthlete).not.toHaveBeenCalled();
  });
});
