// #438 Phase 3b (FR8, D3) — derive the opaque `playerId` broadcast to peers.
//
// The intervals.icu athlete id must never leave the server: peers see
// an HMAC-SHA256 of it keyed by the `PRESENCE_ID_KEY` secret, truncated
// to 16 bytes and base64url-encoded. 22 chars, URL-safe, no padding.
//
// Keying with a server secret (not a plain hash) stops offline linking:
// without the key an attacker who scrapes playerIds cannot look up which
// athlete id each belongs to.

/** Base64url (RFC 4648 §5) of the first 16 bytes of HMAC-SHA256(key, id). */
export async function derivePlayerId(athleteId: string, keyBase64: string): Promise<string> {
  const rawKey = base64Decode(keyBase64);
  if (rawKey.byteLength !== 32) {
    throw new Error(`PRESENCE_ID_KEY must decode to 32 bytes, got ${rawKey.byteLength}`);
  }
  const key = await crypto.subtle.importKey('raw', rawKey, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(athleteId));
  return base64UrlEncode(new Uint8Array(sig).subarray(0, 16));
}

function base64Decode(b64: string): Uint8Array {
  const bin = atob(b64.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

function base64UrlEncode(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
