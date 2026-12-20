-- #417 — Strava joins the encrypted OAuth refresh-token store from #999 FR5.
-- SQLite cannot alter a CHECK in place, so oauth_tokens is rebuilt with
-- 'strava' added to the provider list. Nothing references this table, and
-- every existing row is copied across unchanged.

CREATE TABLE oauth_tokens_new (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('intervals', 'c2', 'strava')),
  refresh_token_ciphertext BLOB NOT NULL,
  refresh_token_iv BLOB NOT NULL,
  expires_at INTEGER,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, provider)
);

INSERT INTO oauth_tokens_new (user_id, provider, refresh_token_ciphertext, refresh_token_iv, expires_at, updated_at)
SELECT user_id, provider, refresh_token_ciphertext, refresh_token_iv, expires_at, updated_at FROM oauth_tokens;
DROP TABLE oauth_tokens;
ALTER TABLE oauth_tokens_new RENAME TO oauth_tokens;
CREATE INDEX idx_oauth_tokens_provider ON oauth_tokens(provider);

-- The "push my rows to Strava" yes/no setting follows the athlete across
-- devices as a profile field (`{ "enabled": boolean }`), like `presence`.
ALTER TABLE user_profile ADD COLUMN strava TEXT
  CHECK (strava IS NULL OR json_valid(strava));
ALTER TABLE user_profile ADD COLUMN strava_updated_at INTEGER;
