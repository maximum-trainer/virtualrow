import type { PresenceAuth } from '../adapters/presenceService';
import { presenceDisplayName, type PresenceNameChoice } from '../domain/presenceName';

/**
 * #438 AC7 — the auth surface the row page hands the presence publisher.
 * The token comes from the auth service (the one that refreshes it), not
 * from the UI auth store, which carries the profile but no token: reading
 * `accessToken` off the store gave null on every row, so a signed-in rower
 * never opened a Worker socket.
 */
export const rowPresenceAuth = (options: {
  readonly tokens: { getAccessToken(): string | null };
  readonly nameChoice: () => PresenceNameChoice;
  readonly profileName: () => string | null | undefined;
}): PresenceAuth => ({
  getAccessToken: () => options.tokens.getAccessToken(),
  // #1419 (RR-21) FR1 — the name the rower chose; null shows as Guest.
  getDisplayName: () => presenceDisplayName(options.nameChoice(), options.profileName() ?? null),
});
