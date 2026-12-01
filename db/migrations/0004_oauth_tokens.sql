-- #999 FR5 — encrypted at rest storage of third-party OAuth refresh tokens
-- (intervals.icu now; Concept2 Logbook in phase 4). One row per (user, provider).
--
-- The refresh token is encrypted with AES-GCM in the Worker using a key that
-- never leaves the Worker — see workers/api/src/tokens.ts. Only ciphertext and
-- a per-row IV reach D1, so NFR4 holds even if the DB is exfiltrated: raw
-- tokens are not readable from the stored bytes alone.

CREATE TABLE oauth_tokens (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('intervals', 'c2')),
  -- AES-GCM ciphertext (includes the auth tag at the end).
  refresh_token_ciphertext BLOB NOT NULL,
  -- Per-row 12-byte IV used for the AES-GCM encryption above.
  refresh_token_iv BLOB NOT NULL,
  -- The provider's own issued-at / expiry hints, if any. Client is the source
  -- of truth; stored only so a fresh client can decide whether to refresh
  -- without round-tripping to the provider.
  expires_at INTEGER,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, provider)
);

CREATE INDEX idx_oauth_tokens_provider ON oauth_tokens(provider);
