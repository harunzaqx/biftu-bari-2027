-- Biftu Bari Secondary School — Cloudflare D1 Sync Schema
-- Stores synchronized school records and salted PBKDF2 credential verifiers only.

CREATE TABLE IF NOT EXISTS sync_records (
  collection TEXT NOT NULL CHECK (
    collection IN (
      'students',
      'teachers',
      'classFolders',
      'subjects',
      'marks',
      'attendance',
      'timetable',
      'academicArchives',
      'schoolYearHistory',
      'previousTranscripts',
      'directorLogs',
      'directorOffice',
      'settings',
      'media'
    )
  ),
  record_id TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  device_id TEXT NOT NULL,
  PRIMARY KEY (collection, record_id)
);

CREATE INDEX IF NOT EXISTS idx_sync_records_updated_at
  ON sync_records (updated_at);

CREATE INDEX IF NOT EXISTS idx_sync_records_collection_updated
  ON sync_records (collection, updated_at);

CREATE INDEX IF NOT EXISTS idx_sync_records_deleted_at
  ON sync_records (deleted_at);

CREATE INDEX IF NOT EXISTS idx_sync_records_device_id
  ON sync_records (device_id);

-- Salted PBKDF2-SHA256 credential verifiers only (never store plaintext passwords).
CREATE TABLE IF NOT EXISTS school_credentials (
  account_id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('Admin', 'Teacher', 'Student')),
  teacher_id TEXT,
  student_id TEXT,
  password_salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  recovery_pin_hash TEXT NOT NULL,
  disabled INTEGER NOT NULL DEFAULT 0,
  session_epoch INTEGER NOT NULL DEFAULT 1,
  password_updated_at TEXT NOT NULL,
  device_id TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_school_credentials_username
  ON school_credentials (username);

CREATE INDEX IF NOT EXISTS idx_school_credentials_student_id
  ON school_credentials (student_id);

CREATE INDEX IF NOT EXISTS idx_school_credentials_updated_at
  ON school_credentials (updated_at);

-- Connected devices & login activity (browser/OS class only, never store IP addresses).
CREATE TABLE IF NOT EXISTS device_sessions (
  device_id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  username TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('Admin', 'Teacher')),
  device_label TEXT NOT NULL,
  platform_summary TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'logged_out', 'banned')),
  session_epoch INTEGER NOT NULL DEFAULT 1,
  ban_reason TEXT,
  first_seen_at TEXT NOT NULL,
  last_login_at TEXT NOT NULL,
  last_sync_at TEXT,
  app_version TEXT NOT NULL DEFAULT '1.0.0'
);

CREATE INDEX IF NOT EXISTS idx_device_sessions_last_login
  ON device_sessions (last_login_at DESC);

CREATE INDEX IF NOT EXISTS idx_device_sessions_status
  ON device_sessions (status);

