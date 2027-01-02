import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fc from 'fast-check';
import { Effect, Either } from 'effect';
import {
  isValidZones,
  parseHeartRateProfile,
  resolveZones,
  effectiveMaxHr,
  rowingZonesFromSportSettings,
  zoneOf,
  zonesFromMaxHr,
  type HeartRateZones,
} from '../lib/domain/heartRateZones';
import { HEART_RATE_PROFILE_KEY, HeartRateProfileStore } from '../lib/adapters/heartRateProfileStore';
import { createHeartRateProfileSync, HEART_RATE_PROFILE_UPDATED_AT_KEY } from '../lib/adapters/heartRateProfileSync';
import { IntervalsIcuZonesService } from '../lib/adapters/intervalsIcuZonesService';

/** #1761 — body inputs a profile without them parses to. */
const NO_BODY = { weightKg: null, sex: null, trainingLevel: 'low' } as const;

// #1610 AC1 — zone lookup at the boundaries and with missing data; D1's order.

const ICU: HeartRateZones = { upper: [130, 145, 160, 172, 185], source: 'intervals' };

describe('zoneOf (#1610 AC1)', () => {
  it('puts a boundary beat in the zone it closes, the next beat in the next', () => {
    expect(zoneOf(130, ICU)?.label).toBe('Z1');
    expect(zoneOf(131, ICU)?.label).toBe('Z2');
    expect(zoneOf(160, ICU)?.zone).toBe(3);
    expect(zoneOf(161, ICU)?.zone).toBe(4);
    expect(zoneOf(185, ICU)?.zone).toBe(5);
  });

  it('keeps a beat over the top bound in the top zone, and a low one in zone 1', () => {
    expect(zoneOf(203, ICU)?.zone).toBe(5);
    expect(zoneOf(60, ICU)?.zone).toBe(1);
  });

  it('is null with no zones or no heart rate', () => {
    expect(zoneOf(150, null)).toBeNull();
    expect(zoneOf(null, ICU)).toBeNull();
    expect(zoneOf(0, ICU)).toBeNull();
    expect(zoneOf(Number.NaN, ICU)).toBeNull();
  });

  it('law: zones never fall as the heart rate rises', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 240 }), fc.integer({ min: 1, max: 240 }), (a, b) => {
        const [lo, hi] = a <= b ? [a, b] : [b, a];
        expect(zoneOf(lo, ICU)!.zone).toBeLessThanOrEqual(zoneOf(hi, ICU)!.zone);
      }),
    );
  });
});

describe('where zones come from (#1610 D1)', () => {
  it('prefers intervals.icu, falls back to the max heart rate, else none', () => {
    expect(resolveZones({ maxHr: 190, zones: [130, 145, 160, 172, 185] })?.source).toBe('intervals');
    expect(resolveZones({ maxHr: 190, zones: null })).toEqual({ upper: [114, 133, 152, 171, 190], source: 'maxHr' });
    expect(resolveZones({ maxHr: null, zones: null })).toBeNull();
    expect(resolveZones({ maxHr: 50, zones: [150, 140] })).toBeNull();
  });

  it('max-HR zones end at the max heart rate and rise', () => {
    fc.assert(
      fc.property(fc.integer({ min: 120, max: 230 }), (max) => {
        const z = zonesFromMaxHr(max);
        expect(isValidZones(z.upper)).toBe(true);
        expect(z.upper[z.upper.length - 1]).toBe(max);
      }),
    );
  });

  it("reads the rowing entry's zones from intervals.icu's sport settings", () => {
    const body = [
      { types: ['Ride', 'VirtualRide'], hr_zones: [120, 140, 155, 168, 180] },
      { types: ['Rowing'], hr_zones: [130, 145, 160, 172, 185] },
    ];
    expect(rowingZonesFromSportSettings(body)).toEqual([130, 145, 160, 172, 185]);
    expect(rowingZonesFromSportSettings([{ types: ['Run'], hr_zones: [1, 2] }])).toBeNull();
    expect(rowingZonesFromSportSettings([{ types: ['Rowing'], hr_zones: null }])).toBeNull();
    expect(rowingZonesFromSportSettings({ nope: true })).toBeNull();
  });

  it('cleans a stored profile', () => {
    expect(parseHeartRateProfile({ maxHr: 300, zones: [1] })).toEqual({ maxHr: null, zones: null, ...NO_BODY });
    expect(parseHeartRateProfile('x')).toEqual({ maxHr: null, zones: null, ...NO_BODY });
    // #1761 D3 — weight, sex and training level, cleaned.
    expect(parseHeartRateProfile({ maxHr: 190, weightKg: 80.04, sex: 'F', trainingLevel: 'high' })).toEqual({
      maxHr: 190,
      zones: null,
      weightKg: 80,
      sex: 'F',
      trainingLevel: 'high',
    });
    expect(parseHeartRateProfile({ weightKg: 10, sex: 'x', trainingLevel: 'elite' })).toEqual({ maxHr: null, zones: null, ...NO_BODY });
  });
});

// Let the store's read, and every seal and write queued so far, land.
const settled = (store: HeartRateProfileStore): Promise<void> => store.whenSaved();

// The seal is WebCrypto, asynchronous: on a loaded machine (the full suite)
// it can take longer than `settled`'s 20 ms, so wait for the copy itself.
const sealedCopy = (): Promise<string> =>
  vi.waitFor(() => {
    const stored = localStorage.getItem(HEART_RATE_PROFILE_KEY) ?? '';
    if (!stored.startsWith('v1.')) throw new Error('not sealed yet');
    return stored;
  });

describe('heart-rate profile store and sync (#1610 FR1)', () => {
  // Each store's seal-and-write is async: let every one land before the next test clears.
  const made: HeartRateProfileStore[] = [];
  const newStore = (...args: ConstructorParameters<typeof HeartRateProfileStore>): HeartRateProfileStore => {
    const store = new HeartRateProfileStore(...args);
    made.push(store);
    return store;
  };
  beforeEach(() => localStorage.clear());
  afterEach(() => Promise.all(made.splice(0).map(settled)).then(() => localStorage.clear()));

  it('keeps only a sealed copy in localStorage and reads it back (CodeQL #16)', async () => {
    const store = newStore();
    store.set({ maxHr: 188, zones: [130, 145, 160, 172, 185] });
    await settled(store);
    const stored = await sealedCopy();
    expect(stored).toMatch(/^v1\./);
    // The plaintext's own text, not a bare '188': base64 ciphertext can hold
    // those three characters by chance (CI 12-31, shuffle seed 23933).
    expect(stored).not.toContain('"maxHr":188');
    expect(stored).not.toContain('maxHr');
    expect(stored).not.toContain('130,145,160,172,185');
    const reloaded = newStore();
    const seen = vi.fn();
    reloaded.subscribe(seen);
    await reloaded.whenLoaded();
    expect(reloaded.get()).toEqual({ maxHr: 188, zones: [130, 145, 160, 172, 185], ...NO_BODY });
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it('resolves whenSaved only once a slow seal has been written', async () => {
    // A seal slower than any fixed wait: under coverage WebCrypto can take this long.
    const vault = {
      seal: (plain: string) => new Promise<string>((resolve) => setTimeout(() => resolve(`v1.slow.${plain.length}`), 60)),
      open: () => Promise.resolve(null),
    };
    const store = newStore({ vault });
    store.set({ maxHr: 188 });
    await store.whenSaved();
    expect(localStorage.getItem(HEART_RATE_PROFILE_KEY)).toMatch(/^v1\.slow\./);
  });

  it('seals a clear-text copy left from before the vault', async () => {
    localStorage.setItem(HEART_RATE_PROFILE_KEY, JSON.stringify({ maxHr: 175, zones: null }));
    const store = newStore();
    await settled(store);
    expect(store.get().maxHr).toBe(175);
    expect(await sealedCopy()).toMatch(/^v1\./);
  });

  it('keeps the profile in memory only when no key can be had', async () => {
    const vault = { seal: () => Promise.resolve(null), open: () => Promise.resolve(null) };
    localStorage.setItem(HEART_RATE_PROFILE_KEY, JSON.stringify({ maxHr: 175, zones: null }));
    const store = newStore({ vault });
    await settled(store);
    store.set({ maxHr: 190 });
    await settled(store);
    expect(store.get().maxHr).toBe(190);
    expect(localStorage.getItem(HEART_RATE_PROFILE_KEY)).toBeNull();
  });

  it('lets a change made before the stored copy is read win', async () => {
    const first = newStore();
    first.set({ maxHr: 175 });
    await settled(first);
    const store = newStore();
    store.set({ maxHr: 181 });
    await settled(store);
    expect(store.get().maxHr).toBe(181);
  });

  it('keeps the max heart rate and the zones, cleaned', () => {
    const store = newStore();
    const seen = vi.fn();
    store.subscribe(seen);
    store.set({ maxHr: 188 });
    store.set({ zones: [130, 145, 160] });
    expect(store.get()).toEqual({ maxHr: 188, zones: [130, 145, 160], ...NO_BODY });
    store.set({ maxHr: 20 });
    expect(store.get().maxHr).toBeNull();
    expect(seen).toHaveBeenCalledTimes(3);
  });

  it('pushes each change stamped, and takes a newer server copy on sync', async () => {
    const store = newStore();
    const client = { get: vi.fn(), put: vi.fn(() => Promise.resolve(null)) };
    const sync = createHeartRateProfileSync({ store, client, storage: localStorage, now: () => 100 });
    store.set({ maxHr: 190 });
    expect(client.put).toHaveBeenCalledWith('heart_rate', { maxHr: 190, zones: null, ...NO_BODY }, 100);
    expect(localStorage.getItem(HEART_RATE_PROFILE_UPDATED_AT_KEY)).toBe('100');

    client.get.mockResolvedValueOnce({ value: { maxHr: 181, zones: null }, updatedAt: 200 });
    await sync.sync();
    expect(store.get().maxHr).toBe(181);
    expect(client.put).toHaveBeenCalledTimes(1);

    client.get.mockResolvedValueOnce({ value: { maxHr: 170, zones: null }, updatedAt: 150 });
    await sync.sync();
    expect(store.get().maxHr).toBe(181);
    sync.dispose();
  });

  it('seeds an empty server from the local copy', async () => {
    const first = newStore();
    first.set({ maxHr: 175 });
    await settled(first);
    const store = newStore();
    const client = { get: vi.fn().mockResolvedValue({ value: null, updatedAt: null }), put: vi.fn(() => Promise.resolve(null)) };
    await createHeartRateProfileSync({ store, client, storage: localStorage, now: () => 7 }).sync();
    expect(client.put).toHaveBeenCalledWith('heart_rate', { maxHr: 175, zones: null, ...NO_BODY }, 7);
  });
});

describe('IntervalsIcuZonesService (#1610 D1)', () => {
  const auth = (token: string | null = 't', refreshed = true) => ({ getAccessToken: () => token, refreshAccessToken: vi.fn(() => Promise.resolve(refreshed)) });
  const reply = (status: number, body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status }));

  it("reads the rowing zones from the athlete's sport settings", async () => {
    const fetchImpl = vi.fn((_url: RequestInfo | URL, _init?: RequestInit) => reply(200, [{ types: ['Rowing'], hr_zones: [130, 145, 160, 172, 185] }]));
    const out = await Effect.runPromise(new IntervalsIcuZonesService(fetchImpl).fetchRowingZones(auth(), 'i42'));
    expect(out).toEqual([130, 145, 160, 172, 185]);
    expect(String(fetchImpl.mock.calls[0]?.[0])).toMatch(/\/api\/v1\/athlete\/i42\/sport-settings$/);
  });

  it('refreshes once on a 401, then gives up as expired', async () => {
    const fetchImpl = vi.fn(() => reply(401, {}));
    const a = auth('t', false);
    const out = await Effect.runPromise(Effect.either(new IntervalsIcuZonesService(fetchImpl).fetchRowingZones(a, 'i42')));
    expect(Either.isLeft(out) && out.left._tag).toBe('ZonesAuthExpired');
    expect(a.refreshAccessToken).toHaveBeenCalledOnce();
  });

  it('reports a server error', async () => {
    const out = await Effect.runPromise(Effect.either(new IntervalsIcuZonesService(() => reply(500, {})).fetchRowingZones(auth(), 'i42')));
    expect(Either.isLeft(out) && out.left._tag).toBe('ZonesRejected');
  });
});

describe('effectiveMaxHr (fix 2027-01-02)', () => {
  it("takes intervals.icu's top zone bound when the profile has no max HR", () => {
    expect(effectiveMaxHr({ maxHr: null, zones: [110, 127, 145, 165, 171, 176, 184] })).toBe(184);
  });
  it("uses the profile's max HR when there are no zones, and null with neither", () => {
    expect(effectiveMaxHr({ maxHr: 190, zones: null })).toBe(190);
    expect(effectiveMaxHr({ maxHr: null, zones: null })).toBeNull();
  });
  it('ignores a top bound outside the max HR range', () => {
    expect(effectiveMaxHr({ maxHr: null, zones: [60, 80, 100] })).toBeNull();
  });
});
