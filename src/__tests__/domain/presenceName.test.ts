// #1419 (RR-21) — the name others see, cleaned on the server, chosen in Settings.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PRESENCE_NAME_CHOICE,
  formatPresenceGap,
  isControlChar,
  isValidHandle,
  PRESENCE_NAME_MAX,
  presenceDisplayName,
  profileShortName,
  sanitizePresenceName,
} from '../../lib/domain/presenceName';

describe('presence names (#1419 RR-21)', () => {
  it('FR2: trims, strips control characters, closes up spaces, caps at 24', () => {
    expect(sanitizePresenceName('  Sam\u0000 W\n ')).toBe('Sam W');
    expect(sanitizePresenceName('x'.repeat(40))).toBe('x'.repeat(PRESENCE_NAME_MAX));
    expect(sanitizePresenceName('\u0007  ')).toBeNull();
    expect(sanitizePresenceName(42)).toBeNull();
  });

  it('FR2 law: a cleaned name is never empty, never over 24, never holds a control character', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 80 }), (raw) => {
        const out = sanitizePresenceName(raw);
        if (out === null) return true;
        return out.length > 0 && Array.from(out).length <= PRESENCE_NAME_MAX && !Array.from(out).some(isControlChar) && out === out.trim();
      }),
    );
  });

  it('FR1: a handle is 3 to 20 letters, digits, spaces, - or _', () => {
    expect(isValidHandle('Sam W')).toBe(true);
    expect(isValidHandle('row_er-9')).toBe(true);
    expect(isValidHandle('ab')).toBe(false);
    expect(isValidHandle('a'.repeat(21))).toBe(false);
    expect(isValidHandle('Sam!')).toBe(false);
  });

  it('FR1: first name and initial from the profile', () => {
    expect(profileShortName('Daniel Wood')).toBe('Daniel W');
    expect(profileShortName('Ada  Byron  lovelace')).toBe('Ada L');
    expect(profileShortName('Cher')).toBe('Cher');
    expect(profileShortName('  ')).toBeNull();
    expect(profileShortName(null)).toBeNull();
  });

  it('FR1 (maintainer 12-15): the default is a typed handle, Guest until one is typed', () => {
    expect(DEFAULT_PRESENCE_NAME_CHOICE).toEqual({ mode: 'handle', handle: '' });
    expect(presenceDisplayName(DEFAULT_PRESENCE_NAME_CHOICE, 'Daniel Wood')).toBeNull();
    expect(presenceDisplayName({ mode: 'handle', handle: ' Sam W ' }, null)).toBe('Sam W');
    expect(presenceDisplayName({ mode: 'handle', handle: 'S!' }, null)).toBeNull();
    expect(presenceDisplayName({ mode: 'profile', handle: '' }, 'Daniel Wood')).toBe('Daniel W');
    expect(presenceDisplayName({ mode: 'anonymous', handle: 'Sam W' }, 'Daniel Wood')).toBeNull();
  });

  it('FR3: the gap reads +35 m ahead, -120 m behind', () => {
    expect(formatPresenceGap(35.2)).toBe('+35 m');
    expect(formatPresenceGap(-119.6)).toBe('-120 m');
    expect(formatPresenceGap(0.3)).toBe('0 m');
  });
});
