/**
 * #1416 (RR-18) FR4 — the "show me to other rowers" setting follows the
 * rower across devices through the profile's `presence` field (#438 D4).
 * localStorage (`presenceOptInStore`) stays what the row screen reads on its
 * first frame; this layer stamps each flip, pushes it, and on `sync()` takes
 * the newer of the local and server copies (last write wins), as the
 * appearance sync does.
 */
import {
  PRESENCE_OPT_IN_KEY,
  type PresenceOptInStore,
} from './presenceOptInStore';
import type { ProfileApiClient, ProfileField } from './profileApiClient';

export const PRESENCE_OPT_IN_UPDATED_AT_KEY = `${PRESENCE_OPT_IN_KEY}:updatedAt`;

/** The profile field's value. */
export interface PresenceProfileValue {
  readonly enabled: boolean;
}

export interface PresenceOptInSyncOptions {
  readonly store: Pick<
    PresenceOptInStore,
    'isEnabled' | 'setEnabled' | 'subscribe'
  >;
  readonly client: Pick<ProfileApiClient, 'get' | 'put'>;
  readonly now?: () => number;
  readonly storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
  /**
   * #417 — the same last-write-wins sync serves any `{ enabled }` setting.
   * Defaults are the presence opt-in's field and localStorage key.
   */
  readonly field?: ProfileField;
  readonly localKey?: string;
}

export interface PresenceOptInSync {
  /** Pull the server copy and reconcile; a no-op for a guest or offline. */
  sync(): Promise<void>;
  /** Stop pushing local flips. */
  dispose(): void;
}

const enabledOf = (value: unknown): boolean | null =>
  typeof value === 'object' &&
  value !== null &&
  'enabled' in value &&
  typeof value.enabled === 'boolean'
    ? value.enabled
    : null;

export function createPresenceOptInSync(
  options: PresenceOptInSyncOptions,
): PresenceOptInSync {
  const { store, client } = options;
  const now = options.now ?? Date.now;
  const storage = options.storage ?? null;
  const field = options.field ?? 'presence';
  const localKey = options.localKey ?? PRESENCE_OPT_IN_KEY;
  const updatedAtKey = `${localKey}:updatedAt`;
  let applying = false;

  const localUpdatedAt = (): number | null => {
    const stamped = Number(storage?.getItem(updatedAtKey));
    if (Number.isFinite(stamped) && stamped > 0) return stamped;
    return storage?.getItem(localKey) ? 0 : null;
  };
  const stamp = (at: number): void => {
    try {
      storage?.setItem(updatedAtKey, String(at));
    } catch {
      // An unstamped flip just loses the next tie-break.
    }
  };
  const push = (enabled: boolean, at: number): void => {
    const value: PresenceProfileValue = { enabled };
    void client.put(field, value, at).catch(() => null);
  };

  const unsubscribe = store.subscribe((enabled) => {
    if (applying) return;
    const at = now();
    stamp(at);
    push(enabled, at);
  });

  return {
    sync: () =>
      client
        .get<unknown>(field)
        .catch(() => null)
        .then((server) => {
          if (!server) return;
          const mine = localUpdatedAt();
          const serverEnabled = enabledOf(server.value);
          if (serverEnabled === null || server.updatedAt == null) {
            if (mine != null) {
              const at = mine || now();
              stamp(at);
              push(store.isEnabled(), at);
            }
            return;
          }
          if (mine == null || server.updatedAt > mine) {
            applying = true;
            try {
              store.setEnabled(serverEnabled);
            } finally {
              applying = false;
            }
            stamp(server.updatedAt);
            return;
          }
          if (mine > server.updatedAt) push(store.isEnabled(), mine);
        }),
    dispose: unsubscribe,
  };
}
