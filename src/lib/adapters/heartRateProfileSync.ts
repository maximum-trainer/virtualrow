// #1610 FR1 — the heart-rate profile follows the rower across devices as
// the profile field `heart_rate`: each local change is stamped and pushed,
// and `sync()` keeps the newer of the local and server copies (last write
// wins), as the presence and appearance syncs do.

import { HEART_RATE_PROFILE_KEY, type HeartRateProfileStore } from './heartRateProfileStore';
import type { ProfileApiClient } from './profileApiClient';
import { parseHeartRateProfile, type HeartRateProfile } from '../domain/heartRateZones';

export const HEART_RATE_PROFILE_UPDATED_AT_KEY = `${HEART_RATE_PROFILE_KEY}:updatedAt`;

export interface HeartRateProfileSyncOptions {
  readonly store: Pick<HeartRateProfileStore, 'get' | 'set' | 'subscribe'> & Partial<Pick<HeartRateProfileStore, 'whenLoaded'>>;
  readonly client: Pick<ProfileApiClient, 'get' | 'put'>;
  readonly now?: () => number;
  readonly storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
}

export interface HeartRateProfileSync {
  sync(): Promise<void>;
  dispose(): void;
}

export function createHeartRateProfileSync(options: HeartRateProfileSyncOptions): HeartRateProfileSync {
  const { store, client } = options;
  const now = options.now ?? Date.now;
  const storage = options.storage ?? null;
  let applying = false;

  const localUpdatedAt = (): number | null => {
    const stamped = Number(storage?.getItem(HEART_RATE_PROFILE_UPDATED_AT_KEY));
    if (Number.isFinite(stamped) && stamped > 0) return stamped;
    return storage?.getItem(HEART_RATE_PROFILE_KEY) ? 0 : null;
  };
  const stamp = (at: number): void => {
    try {
      storage?.setItem(HEART_RATE_PROFILE_UPDATED_AT_KEY, String(at));
    } catch {
      // An unstamped change just loses the next tie-break.
    }
  };
  const push = (value: HeartRateProfile, at: number): void => {
    void client.put('heart_rate', value, at).catch(() => null);
  };

  const unsubscribe = store.subscribe((next) => {
    if (applying) return;
    const at = now();
    stamp(at);
    push(next, at);
  });

  return {
    sync: () =>
      (store.whenLoaded?.() ?? Promise.resolve())
        .then(() => client.get<unknown>('heart_rate'))
        .catch(() => null)
        .then((server) => {
          if (!server) return;
          const mine = localUpdatedAt();
          if (server.value === null || server.updatedAt == null) {
            if (mine != null) {
              const at = mine || now();
              stamp(at);
              push(store.get(), at);
            }
            return;
          }
          if (mine == null || server.updatedAt > mine) {
            applying = true;
            try {
              store.set(parseHeartRateProfile(server.value));
            } finally {
              applying = false;
            }
            stamp(server.updatedAt);
            return;
          }
          if (mine > server.updatedAt) push(store.get(), mine);
        }),
    dispose: unsubscribe,
  };
}
