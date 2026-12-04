// #438 Phase 3b — playerId derivation (D3, FR8).
import { describe, it, expect } from 'vitest';
import { derivePlayerId } from '../src/presence/playerId';

const KEY_A = Buffer.alloc(32, 0xa1).toString('base64');
const KEY_B = Buffer.alloc(32, 0xb2).toString('base64');

describe('derivePlayerId', () => {
  it('is deterministic for the same athlete + key', async () => {
    const a = await derivePlayerId('12345', KEY_A);
    const b = await derivePlayerId('12345', KEY_A);
    expect(a).toBe(b);
  });

  it('is a base64url string of 22 chars (16 bytes)', async () => {
    const id = await derivePlayerId('12345', KEY_A);
    expect(id).toMatch(/^[A-Za-z0-9_-]{22}$/);
  });

  it('changes when the athlete id changes', async () => {
    const a = await derivePlayerId('12345', KEY_A);
    const b = await derivePlayerId('12346', KEY_A);
    expect(a).not.toBe(b);
  });

  it('changes when the key changes (stops offline linking)', async () => {
    const a = await derivePlayerId('12345', KEY_A);
    const b = await derivePlayerId('12345', KEY_B);
    expect(a).not.toBe(b);
  });

  it('rejects a key that does not decode to 32 bytes', async () => {
    await expect(derivePlayerId('12345', Buffer.alloc(16).toString('base64'))).rejects.toThrow(/32 bytes/);
  });
});
