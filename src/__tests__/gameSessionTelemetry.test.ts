import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { shipGameSession, type GameSessionTelemetryInput } from '../lib/adapters/gameSessionTelemetry';
import {
  GAME_TELEMETRY_ENABLED_KEY,
  GameTelemetryPreferenceStore,
} from '../lib/adapters/gameSessionTelemetryPreferenceStore';

const INPUT: GameSessionTelemetryInput = {
  id: 'sess-12345678',
  startedAt: 1_700_000_000_000,
  endedAt: 1_700_000_600_000,
  elapsedMs: 600_000,
  routeId: 'charles',
  routeName: 'Charles River',
  selectedDurationS: 600,
  playerCount: 1,
  deviceKind: 'pm5-ble',
  deviceLabel: 'PM5 1234',
  tier: 'medium',
  outcome: 'completed',
};

const PREFS = new GameTelemetryPreferenceStore();

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('shipGameSession (#1086)', () => {
  it('fires a sendBeacon with the schema-versioned payload when opted in', () => {
    const sendBeacon = vi.fn(() => true);
    const sent = shipGameSession(INPUT, { prefs: PREFS, apiBaseUrl: 'https://api.test', sendBeacon });
    expect(sent).toBe(true);
    expect(sendBeacon).toHaveBeenCalledTimes(1);
    const call = sendBeacon.mock.calls[0] as unknown as [string, string] | undefined;
    expect(call).toBeDefined();
    const [url, body] = call!;
    expect(url).toBe('https://api.test/api/telemetry/session');
    const payload = JSON.parse(body) as Record<string, unknown>;
    expect(payload).toMatchObject({
      schemaVersion: 1,
      id: INPUT.id,
      routeId: 'charles',
      playerCount: 1,
      deviceKind: 'pm5-ble',
      outcome: 'completed',
    });
    expect(typeof payload['anonUserId']).toBe('string');
    expect(payload['deployEnv']).toBeDefined();
  });

  // #1612 FR1 — the Worker reads `account` to tell guest rows apart.
  it('sends whether the row was a guest\'s', () => {
    const sendBeacon = vi.fn((_url: string, _body: string) => true);
    shipGameSession({ ...INPUT, account: 'guest', outcome: 'abandoned' }, { prefs: PREFS, apiBaseUrl: 'https://api.test', sendBeacon });
    const body = sendBeacon.mock.calls[0]?.[1] ?? '{}';
    expect(JSON.parse(body)).toMatchObject({ account: 'guest', outcome: 'abandoned' });
  });

  it('is a no-op when the user has opted out', () => {
    localStorage.setItem(GAME_TELEMETRY_ENABLED_KEY, 'false');
    const sendBeacon = vi.fn(() => true);
    const sent = shipGameSession(INPUT, {
      prefs: new GameTelemetryPreferenceStore(),
      apiBaseUrl: 'https://api.test',
      sendBeacon,
    });
    expect(sent).toBe(false);
    expect(sendBeacon).not.toHaveBeenCalled();
  });

  it('is a no-op when no API base URL is configured', () => {
    const sendBeacon = vi.fn(() => true);
    const sent = shipGameSession(INPUT, { prefs: PREFS, apiBaseUrl: null, sendBeacon });
    expect(sent).toBe(false);
    expect(sendBeacon).not.toHaveBeenCalled();
  });

  it('falls back to fetch with keepalive when sendBeacon returns false', () => {
    const sendBeacon = vi.fn(() => false);
    const fetchImpl = vi.fn(() => Promise.resolve(new Response(null, { status: 202 })));
    const sent = shipGameSession(INPUT, {
      prefs: PREFS,
      apiBaseUrl: 'https://api.test/',
      sendBeacon,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(sent).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const fetchCall = fetchImpl.mock.calls[0] as unknown as [string, RequestInit] | undefined;
    expect(fetchCall).toBeDefined();
    const init = fetchCall![1];
    expect(init.keepalive).toBe(true);
    expect(init.method).toBe('POST');
  });

  it('reuses the same anon user id across calls', () => {
    const sendBeacon = vi.fn(() => true);
    shipGameSession(INPUT, { prefs: PREFS, apiBaseUrl: 'https://api.test', sendBeacon });
    shipGameSession({ ...INPUT, id: 'sess-87654321' }, { prefs: PREFS, apiBaseUrl: 'https://api.test', sendBeacon });
    const [, firstBody] = sendBeacon.mock.calls[0] as unknown as [string, string];
    const [, secondBody] = sendBeacon.mock.calls[1] as unknown as [string, string];
    const a = JSON.parse(firstBody) as { anonUserId: string };
    const b = JSON.parse(secondBody) as { anonUserId: string };
    expect(a.anonUserId).toBe(b.anonUserId);
    expect(a.anonUserId.length).toBeGreaterThan(8);
  });

  it('makes the anon id from getRandomValues when randomUUID is missing, never Math.random', () => {
    const random = vi.spyOn(Math, 'random');
    Object.defineProperty(crypto, 'randomUUID', { value: undefined, configurable: true });
    try {
      const sendBeacon = vi.fn(() => true);
      shipGameSession(INPUT, { prefs: PREFS, apiBaseUrl: 'https://api.test', sendBeacon });
      const [, body] = sendBeacon.mock.calls[0] as unknown as [string, string];
      expect((JSON.parse(body) as { anonUserId: string }).anonUserId).toMatch(/^anon-[0-9a-f]{32}$/);
      expect(random).not.toHaveBeenCalled();
    } finally {
      delete (crypto as { randomUUID?: unknown }).randomUUID;
    }
  });
});
