// #438 AC7 — a signed-in rower's presence socket carries the auth service's token.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { rowPresenceAuth } from '../lib/ui/rowPresenceAuth';

describe('rowPresenceAuth (#438 AC7)', () => {
  it('reads the token from the auth service on every call', () => {
    let token: string | null = null;
    const auth = rowPresenceAuth({
      tokens: { getAccessToken: () => token },
      nameChoice: () => ({ mode: 'handle', handle: '' }),
      profileName: () => 'Sam W',
    });
    expect(auth.getAccessToken()).toBeNull();
    token = 'tok-1';
    expect(auth.getAccessToken()).toBe('tok-1');
  });

  it('names the rower from their choice, Guest (null) until a handle is typed', () => {
    const typed = rowPresenceAuth({
      tokens: { getAccessToken: () => 'tok' },
      nameChoice: () => ({ mode: 'handle', handle: 'Rower 7' }),
      profileName: () => undefined,
    });
    expect(typed.getDisplayName()).toBe('Rower 7');
    const blank = rowPresenceAuth({
      tokens: { getAccessToken: () => 'tok' },
      nameChoice: () => ({ mode: 'handle', handle: '' }),
      profileName: () => null,
    });
    expect(blank.getDisplayName()).toBeNull();
  });

  it('the row page wires presence through it, not a token field on the UI auth store', () => {
    const page = readFileSync(resolve(__dirname, '../routes/(app)/row/+page.svelte'), 'utf8');
    expect(page).toContain('rowPresenceAuth(');
    expect(page).not.toMatch(/auth\.accessToken/);
  });
});
