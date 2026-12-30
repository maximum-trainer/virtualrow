-- #1713 — rownative built courses (rownative/courses#34) a rower imported
-- into virtualrow, and the private landscape bundles baked for them.
--
-- A built course is keyed by `course_key`, the sha256 of its gate chain and
-- path (workers/api/src/builtCourses.ts courseKey), so rowers who import the
-- same course share one bake. Its bundle lives in the USER_BUNDLES R2 bucket,
-- never on Pages (D2-a); only an account in `user_built_courses` may read it
-- (D3-a).
CREATE TABLE built_courses (
  course_key TEXT PRIMARY KEY CHECK (length(course_key) = 64),
  course TEXT NOT NULL CHECK (json_valid(course)),
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  -- Waiting for the bake (FR3); null when not queued.
  queued_at INTEGER,
  baked_at INTEGER,
  bundle_bytes INTEGER,
  bake_outcome TEXT CHECK (bake_outcome IS NULL OR bake_outcome IN ('baked', 'failed')),
  bake_reason TEXT,
  bake_attempts INTEGER NOT NULL DEFAULT 0,
  last_failed_at INTEGER,
  -- Last time an account read the bundle (FR10: 180 days unread drops it).
  last_used_at INTEGER
);
CREATE INDEX idx_built_courses_queue ON built_courses(queued_at) WHERE queued_at IS NOT NULL;

CREATE TABLE user_built_courses (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  course_key TEXT NOT NULL REFERENCES built_courses(course_key) ON DELETE CASCADE,
  added_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, course_key)
);
CREATE INDEX idx_user_built_courses_course ON user_built_courses(course_key);
