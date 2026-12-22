// The local vault behind the heart-rate profile (CodeQL js/clear-text-storage,
// promotion PR #1646): values are AES-GCM sealed with a key that cannot be
// exported and lives in IndexedDB, never beside the ciphertext.
import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import { createLocalVault, openKeyFromIndexedDb } from '../lib/adapters/localVault';

describe('createLocalVault', () => {
  it('seals to text that does not contain the value, and opens it again', async () => {
    const vault = createLocalVault(() => openKeyFromIndexedDb('vault-test-a', 'k'));
    const sealed = (await vault.seal('{"maxHr":188}')) ?? '';
    expect(sealed).toMatch(/^v1\./);
    expect(sealed).not.toContain('188');
    expect(await vault.open(sealed)).toBe('{"maxHr":188}');
  });

  it('keeps one key across vaults on the same database', async () => {
    const sealed = (await createLocalVault(() => openKeyFromIndexedDb('vault-test-b', 'k')).seal('same')) ?? '';
    expect(await createLocalVault(() => openKeyFromIndexedDb('vault-test-b', 'k')).open(sealed)).toBe('same');
  });

  it('cannot be opened with another key, or from tampered text', async () => {
    const sealed = (await createLocalVault(() => openKeyFromIndexedDb('vault-test-c', 'k')).seal('secret')) ?? '';
    expect(await createLocalVault(() => openKeyFromIndexedDb('vault-test-d', 'k')).open(sealed)).toBeNull();
    const vault = createLocalVault(() => openKeyFromIndexedDb('vault-test-c', 'k'));
    expect(await vault.open(sealed.slice(0, -2) + 'AA')).toBeNull();
    expect(await vault.open('{"maxHr":188}')).toBeNull();
  });

  it('keeps a key that cannot be exported', async () => {
    const key = await openKeyFromIndexedDb('vault-test-e', 'k');
    expect(key?.extractable).toBe(false);
  });

  it('seals nothing when no key can be had', async () => {
    const vault = createLocalVault(() => Promise.resolve(null));
    expect(await vault.seal('x')).toBeNull();
    expect(await vault.open('v1.a.b')).toBeNull();
  });
});
