// #1083 Phase 3 — remote-rower appearance resolver (D2 overlay path).
import { describe, it, expect } from 'vitest';
import { nullAppearanceResolver } from '../lib/adapters/remoteAppearanceResolver';

describe('nullAppearanceResolver', () => {
  it('returns null for any playerId so the engine falls back to appearanceKey', () => {
    expect(nullAppearanceResolver.get('intervals:1')).toBeNull();
    expect(nullAppearanceResolver.get('anon:guest')).toBeNull();
  });

  it('request resolves without side-effects', async () => {
    await expect(nullAppearanceResolver.request('anyone')).resolves.toBeUndefined();
    expect(nullAppearanceResolver.get('anyone')).toBeNull();
  });
});
