import { describe, it, expect, beforeEach } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const MIGRATIONS = join(__dirname, '../../../db/migrations');

function migrate(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  for (const file of readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort()) {
    db.exec(readFileSync(join(MIGRATIONS, file), 'utf8'));
  }
  return db;
}

describe('db/migrations', () => {
  let db: DatabaseSync;
  beforeEach(() => {
    db = migrate();
  });

  it('records the latest schema version', () => {
    const row = db.prepare("SELECT value FROM _meta WHERE key = 'schema_version'").get() as { value: string };
    expect(row.value).toBe('5');
  });

  it('creates the #37 tables and indexes', () => {
    const names = (type: string) =>
      (db.prepare('SELECT name FROM sqlite_master WHERE type = ?').all(type) as { name: string }[]).map((r) => r.name);
    expect(names('table')).toEqual(
      expect.arrayContaining(['users', 'user_profile', 'routes', 'user_routes', 'workout_sessions', 'splits']),
    );
    expect(names('index')).toEqual(
      expect.arrayContaining(['idx_routes_user', 'idx_sessions_user_start', 'idx_splits_session']),
    );
  });

  it('cascades a user delete to profile, sessions and splits', () => {
    db.exec(`
      INSERT INTO users (id, intervals_icu_id, created_at, updated_at) VALUES ('u1', 'i1', 0, 0);
      INSERT INTO user_profile (user_id, appearance, updated_at) VALUES ('u1', '{"top":"red"}', 0);
      INSERT INTO workout_sessions (id, user_id, start_time, created_at) VALUES ('s1', 'u1', 0, 0);
      INSERT INTO splits (id, session_id) VALUES ('p1', 's1');
      DELETE FROM users WHERE id = 'u1';
    `);
    for (const table of ['user_profile', 'workout_sessions', 'splits']) {
      expect((db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n).toBe(0);
    }
  });

  it('rejects a session for an unknown user', () => {
    expect(() =>
      db.exec("INSERT INTO workout_sessions (id, user_id, start_time, created_at) VALUES ('s1', 'nobody', 0, 0)"),
    ).toThrow(/FOREIGN KEY/);
  });

  it('rejects malformed JSON in profile columns', () => {
    db.exec("INSERT INTO users (id, intervals_icu_id, created_at, updated_at) VALUES ('u1', 'i1', 0, 0)");
    expect(() =>
      db.exec("INSERT INTO user_profile (user_id, appearance, updated_at) VALUES ('u1', '{not json', 0)"),
    ).toThrow(/CHECK/);
  });

  it('keeps intervals.icu IDs unique', () => {
    db.exec("INSERT INTO users (id, intervals_icu_id, created_at, updated_at) VALUES ('u1', 'i1', 0, 0)");
    expect(() =>
      db.exec("INSERT INTO users (id, intervals_icu_id, created_at, updated_at) VALUES ('u2', 'i1', 0, 0)"),
    ).toThrow(/UNIQUE/);
  });

  // #438 Phase 3 — the presence migration lands the opt-in column and the
  // per-route counts table the Routes screen reads.
  it('accepts a JSON-encoded presence opt-in on user_profile', () => {
    db.exec(
      "INSERT INTO users (id, intervals_icu_id, created_at, updated_at) VALUES ('u1', 'i1', 0, 0)",
    );
    db.exec(
      "INSERT INTO user_profile (user_id, presence, presence_updated_at, updated_at) VALUES ('u1', 'true', 100, 100)",
    );
    const row = db
      .prepare('SELECT presence, presence_updated_at FROM user_profile WHERE user_id = ?')
      .get('u1') as { presence: string; presence_updated_at: number };
    expect(row.presence).toBe('true');
    expect(row.presence_updated_at).toBe(100);
  });

  it('rejects non-JSON presence writes', () => {
    db.exec(
      "INSERT INTO users (id, intervals_icu_id, created_at, updated_at) VALUES ('u1', 'i1', 0, 0)",
    );
    expect(() =>
      db.exec(
        "INSERT INTO user_profile (user_id, presence, updated_at) VALUES ('u1', '{broken', 0)",
      ),
    ).toThrow(/CHECK/);
  });

  // #1202: the generic file-import flow was removed, and migration 0007
  // rebuilt the routes table so its `source` CHECK no longer admits
  // 'gpx' or 'kml'.
  it("refuses a route with source 'gpx' or 'kml' (#1202)", () => {
    db.exec("INSERT INTO users (id, intervals_icu_id, created_at, updated_at) VALUES ('u1', 'i1', 0, 0)");
    expect(() =>
      db.exec(
        "INSERT INTO routes (id, user_id, name, coordinates, source, created_at) VALUES ('r1', 'u1', 'x', '[]', 'gpx', 0)",
      ),
    ).toThrow(/CHECK/);
    expect(() =>
      db.exec(
        "INSERT INTO routes (id, user_id, name, coordinates, source, created_at) VALUES ('r2', 'u1', 'x', '[]', 'kml', 0)",
      ),
    ).toThrow(/CHECK/);
    // rownative and builtin still go in.
    db.exec(
      "INSERT INTO routes (id, user_id, name, coordinates, source, created_at) VALUES ('r3', 'u1', 'x', '[]', 'rownative', 0)",
    );
    db.exec(
      "INSERT INTO routes (id, user_id, name, coordinates, source, created_at) VALUES ('r4', 'u1', 'x', '[]', 'builtin', 0)",
    );
  });

  it('upserts route_presence_counts and rejects negative counts', () => {
    db.exec("INSERT INTO route_presence_counts (route_id, count, updated_at) VALUES ('r1', 3, 100)");
    const row = db
      .prepare('SELECT count, updated_at FROM route_presence_counts WHERE route_id = ?')
      .get('r1') as { count: number; updated_at: number };
    expect(row.count).toBe(3);
    expect(row.updated_at).toBe(100);
    expect(() =>
      db.exec("INSERT INTO route_presence_counts (route_id, count, updated_at) VALUES ('r2', -1, 0)"),
    ).toThrow(/CHECK/);
  });
});

describe('0023 heart-rate profile field (#1610)', () => {
  it('stores the heart-rate zones as JSON and refuses anything else', () => {
    const db = migrate();
    db.exec(`INSERT INTO users (id, intervals_icu_id, created_at, updated_at) VALUES ('u', 'i', 1, 1)`);
    db.exec(`INSERT INTO user_profile (user_id, heart_rate, heart_rate_updated_at, updated_at) VALUES ('u', '{"maxHr":190,"zones":null}', 5, 5)`);
    const row = db.prepare("SELECT heart_rate, heart_rate_updated_at FROM user_profile WHERE user_id = 'u'").get() as { heart_rate: string; heart_rate_updated_at: number };
    expect(JSON.parse(row.heart_rate)).toEqual({ maxHr: 190, zones: null });
    expect(row.heart_rate_updated_at).toBe(5);
    expect(() => db.exec(`UPDATE user_profile SET heart_rate = 'not json' WHERE user_id = 'u'`)).toThrow();
  });
});

describe('heart_rate is a profile field (#1610)', () => {
  it('is served by /api/profile/{field}', async () => {
    const { isProfileField } = await import('../src/profile');
    expect(isProfileField('heart_rate')).toBe(true);
  });
});

describe('0025 Concept2 push profile field (#1707 AC7)', () => {
  it('stores the "push my rows to Concept2" setting as JSON and refuses anything else', () => {
    const db = migrate();
    db.exec(`INSERT INTO users (id, intervals_icu_id, created_at, updated_at) VALUES ('u', 'i', 1, 1)`);
    db.exec(`INSERT INTO user_profile (user_id, c2, c2_updated_at, updated_at) VALUES ('u', '{"enabled":true}', 7, 7)`);
    const row = db.prepare("SELECT c2, c2_updated_at FROM user_profile WHERE user_id = 'u'").get() as { c2: string; c2_updated_at: number };
    expect(JSON.parse(row.c2)).toEqual({ enabled: true });
    expect(row.c2_updated_at).toBe(7);
    expect(() => db.exec(`UPDATE user_profile SET c2 = 'not json' WHERE user_id = 'u'`)).toThrow();
  });

  it('is served by /api/profile/{field}', async () => {
    const { isProfileField } = await import('../src/profile');
    expect(isProfileField('c2')).toBe(true);
  });
});
