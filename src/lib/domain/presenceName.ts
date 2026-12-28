// #1419 (RR-21) — the name other rowers see on a free row, and the gap the
// chip shows. Pure: the Worker, the local room and the UI share it.

/** FR2 — the server's cap on a relayed name, characters. */
export const PRESENCE_NAME_MAX = 24;

/** FR1 — how a rower is named to others. The maintainer (12-15): a typed handle by default. */
export type PresenceNameMode = 'handle' | 'profile' | 'anonymous';
export const PRESENCE_NAME_MODES: readonly PresenceNameMode[] = ['handle', 'profile', 'anonymous'];

export interface PresenceNameChoice {
  readonly mode: PresenceNameMode;
  /** The typed handle (kept when another mode is picked). */
  readonly handle: string;
}

export const DEFAULT_PRESENCE_NAME_CHOICE: PresenceNameChoice = { mode: 'handle', handle: '' };

/** What a rower with no usable name is shown as. */
export const GUEST_NAME = 'Guest';

/** C0 and C1 control characters, and the Unicode line/paragraph separators. */
export const isControlChar = (ch: string): boolean => {
  const cp = ch.codePointAt(0) ?? 0;
  return cp <= 0x1f || (cp >= 0x7f && cp <= 0x9f) || cp === 0x2028 || cp === 0x2029;
};

/**
 * FR2 / FR6 — the server's cleaning of a name: control characters stripped,
 * runs of spaces closed up, trimmed, capped at `PRESENCE_NAME_MAX`. Null when
 * nothing is left (shown as "Guest").
 */
export const sanitizePresenceName = (raw: unknown): string | null => {
  if (typeof raw !== 'string') return null;
  const cleaned = Array.from(raw)
    .filter((ch) => !isControlChar(ch))
    .join('')
    .replace(/\s+/gu, ' ')
    .trim();
  const capped = Array.from(cleaned).slice(0, PRESENCE_NAME_MAX).join('').trim();
  return capped.length > 0 ? capped : null;
};

/** FR1 — a typed handle: 3 to 20 letters, digits, spaces, `-` or `_`. */
export const isValidHandle = (handle: string): boolean => /^[A-Za-z0-9 _-]{3,20}$/u.test(handle.trim());

/** FR1 — "Daniel Wood" → "Daniel W"; a single name stays as it is. */
export const profileShortName = (fullName: string | null | undefined): string | null => {
  const parts = (fullName ?? '').trim().split(/\s+/u).filter((p) => p.length > 0);
  const first = parts[0];
  if (first === undefined) return null;
  const last = parts.length > 1 ? parts[parts.length - 1] : undefined;
  const initial = last === undefined ? '' : (Array.from(last)[0] ?? '').toUpperCase();
  return initial.length > 0 ? `${first} ${initial}` : first;
};

/** FR1 — the name to send; null is "Guest" (anonymous, or no valid name yet). */
export const presenceDisplayName = (choice: PresenceNameChoice, profileName: string | null | undefined): string | null => {
  if (choice.mode === 'anonymous') return null;
  if (choice.mode === 'profile') return profileShortName(profileName);
  return isValidHandle(choice.handle) ? choice.handle.trim() : null;
};

/** FR3 — "+35 m" for a rower ahead, "-120 m" behind, "0 m" level. */
export const formatPresenceGap = (aheadM: number): string => {
  const m = Math.round(aheadM);
  return m > 0 ? `+${m} m` : m < 0 ? `-${Math.abs(m)} m` : '0 m';
};
