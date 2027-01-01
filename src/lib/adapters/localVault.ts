// A small vault for values kept in localStorage that should not sit there in
// clear text (CodeQL js/clear-text-storage-of-sensitive-data, PR #1646; the maintainer
// chose encryption 12-22). Values are sealed with AES-GCM under a key that
// cannot be exported and is kept in IndexedDB, never beside the ciphertext.
// Without Web Crypto or IndexedDB nothing is sealed, so callers keep the
// value in memory only rather than fall back to clear text.

export interface LocalVault {
  /** The sealed text (`v1.<iv>.<ciphertext>`), or null when no key can be had. */
  seal(plain: string): Promise<string | null>;
  /** The value, or null for text this vault did not seal or cannot open. */
  open(sealed: string): Promise<string | null>;
}

const PREFIX = 'v1.';

const toBase64 = (bytes: Uint8Array): string => {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
};

const fromBase64 = (text: string): Uint8Array<ArrayBuffer> | null => {
  try {
    const binary = atob(text);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
};

const requestResult = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });

const openDatabase = (name: string): Promise<IDBDatabase> =>
  new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains('keys')) request.result.createObjectStore('keys');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB open failed'));
  });

/**
 * The AES-GCM key named `id` in IndexedDB database `dbName`, made (and kept,
 * not exportable) on first use. Null where Web Crypto or IndexedDB is missing.
 */
export const openKeyFromIndexedDb = (dbName: string, id: string): Promise<CryptoKey | null> => {
  if (typeof indexedDB === 'undefined' || typeof crypto === 'undefined' || !crypto.subtle) {
    return Promise.resolve(null);
  }
  return openDatabase(dbName)
    .then((db) =>
      requestResult(db.transaction('keys', 'readonly').objectStore('keys').get(id))
        .then((found: unknown) => {
          if (found instanceof CryptoKey) return found;
          return crypto.subtle
            .generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
            .then((key) =>
              requestResult(db.transaction('keys', 'readwrite').objectStore('keys').add(key, id))
                .then(() => key)
                // Another tab made the key first: use that one.
                .catch(() =>
                  requestResult(db.transaction('keys', 'readonly').objectStore('keys').get(id)).then((raced: unknown) =>
                    raced instanceof CryptoKey ? raced : null,
                  ),
                ),
            );
        })
        .finally(() => db.close()),
    )
    .catch(() => null);
};

/** A vault over the key `getKey` gives; the key is asked for once. */
export const createLocalVault = (getKey: () => Promise<CryptoKey | null>): LocalVault => {
  let key: Promise<CryptoKey | null> | null = null;
  const theKey = (): Promise<CryptoKey | null> => (key ??= getKey().catch(() => null));

  return {
    seal: (plain) =>
      theKey()
        .then((k) => {
          if (!k) return null;
          const iv = crypto.getRandomValues(new Uint8Array(12));
          return crypto.subtle
            .encrypt({ name: 'AES-GCM', iv }, k, new TextEncoder().encode(plain))
            .then((ciphertext) => `${PREFIX}${toBase64(iv)}.${toBase64(new Uint8Array(ciphertext))}`);
        })
        .catch(() => null),
    open: (sealed) => {
      if (!sealed.startsWith(PREFIX)) return Promise.resolve(null);
      const [ivText, dataText] = sealed.slice(PREFIX.length).split('.');
      const iv = ivText === undefined ? null : fromBase64(ivText);
      const data = dataText === undefined ? null : fromBase64(dataText);
      if (!iv || !data) return Promise.resolve(null);
      return theKey()
        .then((k) => (k ? crypto.subtle.decrypt({ name: 'AES-GCM', iv }, k, data) : null))
        .then((plain) => (plain ? new TextDecoder().decode(plain) : null))
        .catch(() => null);
    },
  };
};
