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
  purge_at TEXT,
  device_id TEXT NOT NULL,
  PRIMARY KEY (collection, record_id)
);

CREATE INDEX IF NOT EXISTS idx_sync_records_updated_at
  ON sync_records (updated_at);

CREATE INDEX IF NOT EXISTS idx_sync_records_collection_updated
  ON sync_records (collection, updated_at);

CREATE INDEX IF NOT EXISTS idx_sync_records_deleted_at
  ON sync_records (deleted_at);

CREATE INDEX IF NOT EXISTS idx_sync_records_purge_at
  ON sync_records (purge_at);

CREATE INDEX IF NOT EXISTS idx_sync_records_device_id
  ON sync_records (device_id);

-- Salted PBKDF2-SHA256 credential verifiers only (never store plaintext passwords).
CREATE TABLE IF NOT EXISTS school_credentials (
  account_id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('MASTER_ADMIN', 'Admin', 'Teacher', 'Student')),
  teacher_id TEXT,
  student_id TEXT,
  password_salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  iterations INTEGER NOT NULL DEFAULT 100000,
  recovery_pin_hash TEXT NOT NULL,
  recovery_phone TEXT,
  recovery_email TEXT,
  disabled INTEGER NOT NULL DEFAULT 0,
  can_enroll_students INTEGER NOT NULL DEFAULT 0,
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
  role TEXT NOT NULL CHECK (role IN ('MASTER_ADMIN', 'Admin', 'Teacher')),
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

-- Public Online Student Self-Enrollment applications (pending Admin approval).
-- Portal password verifiers are stored as salted PBKDF2-SHA256 only (never plaintext).
CREATE TABLE IF NOT EXISTS online_enrollments (
  application_code TEXT PRIMARY KEY,
  student_type TEXT NOT NULL CHECK (student_type IN ('New', 'Promoted', 'Repeated')),
  new_admission_subtype TEXT CHECK (new_admission_subtype IS NULL OR new_admission_subtype IN ('GRADE_9', 'TRANSFERRED')),
  expected_fee_etb REAL NOT NULL DEFAULT 0,
  applicant_json TEXT NOT NULL,
  portal_cred_salt TEXT,
  portal_cred_hash TEXT,
  receipt_r2_key TEXT NOT NULL,
  transcript_r2_key TEXT,
  ministry_card_r2_key TEXT,
  portrait_r2_key TEXT,
  payment_tx_ref TEXT,
  decision_status TEXT NOT NULL DEFAULT 'PENDING_APPROVAL' CHECK (
    decision_status IN ('PENDING_APPROVAL', 'APPROVED', 'REJECTED')
  ),
  admin_feedback TEXT NOT NULL DEFAULT '',
  assigned_enrollment_id TEXT,
  assigned_grade INTEGER,
  assigned_section TEXT,
  submitted_at TEXT NOT NULL,
  decided_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_online_enrollments_status_submitted
  ON online_enrollments (decision_status, submitted_at DESC);

CREATE INDEX IF NOT EXISTS idx_online_enrollments_submitted
  ON online_enrollments (submitted_at DESC);

CREATE INDEX IF NOT EXISTS idx_online_enrollments_tx_ref
  ON online_enrollments (payment_tx_ref);

-- Verified incoming CBE school-account credit transactions only.
-- Never store full SMS bodies, balances, or personal account alerts.
CREATE TABLE IF NOT EXISTS cbe_payment_sms (
  tx_ref TEXT PRIMARY KEY,
  amount_etb REAL NOT NULL,
  paid_at TEXT,
  raw_sender TEXT,
  matched_application_code TEXT,
  received_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_cbe_payment_sms_matched
  ON cbe_payment_sms (matched_application_code);

-- Section Learning Hub materials (notes, worksheets, assignments, class notices).
-- Optional attachments live once in private R2 under media/sectionMaterials/{batchOrMaterialId}.
CREATE TABLE IF NOT EXISTS section_materials (
  material_id TEXT PRIMARY KEY,
  batch_id TEXT,
  section_id TEXT NOT NULL,
  subject_id TEXT,
  author_account_id TEXT NOT NULL,
  author_name TEXT NOT NULL,
  author_role TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('SHORT_NOTE', 'WORKSHEET', 'ASSIGNMENT', 'ANNOUNCEMENT')),
  title TEXT NOT NULL,
  body_text TEXT NOT NULL,
  due_date_ec TEXT,
  due_date_gc TEXT,
  attachment_r2_key TEXT,
  attachment_name TEXT,
  attachment_mime TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  purge_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_section_materials_section_updated
  ON section_materials (section_id, deleted_at, updated_at DESC);

-- Multi-audience Admin Announcements (Staff, Class Monitors, Students).
CREATE TABLE IF NOT EXISTS admin_announcements (
  announcement_id TEXT PRIMARY KEY,
  author_account_id TEXT NOT NULL,
  author_name TEXT NOT NULL,
  audience_group TEXT NOT NULL CHECK (audience_group IN ('STAFF', 'STUDENTS', 'BOTH')),
  staff_scope TEXT,
  target_teacher_ids_json TEXT,
  student_scope TEXT,
  target_section_ids_json TEXT,
  target_student_ids_json TEXT,
  priority TEXT NOT NULL DEFAULT 'NORMAL',
  title TEXT NOT NULL,
  body_text TEXT NOT NULL,
  channels_sent_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  purge_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_admin_announcements_updated
  ON admin_announcements (deleted_at, updated_at DESC);

-- Persistent Admin Assistant (Work Partner) school rules, goals, preferences, and notes.
-- Strictly non-PII, non-secret instructions only.
CREATE TABLE IF NOT EXISTS admin_assistant_memory (
  memory_id TEXT PRIMARY KEY,
  category TEXT NOT NULL CHECK (category IN ('RULE', 'GOAL', 'PREFERENCE', 'NOTE')),
  content TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_admin_assistant_memory_active_updated
  ON admin_assistant_memory (is_active, updated_at DESC);

-- Complete Sovereign Master Admin real-time Audit Ledger.
-- Secrets, passwords, PINs, salts, and PBKDF2 hashes are stripped before insert.
CREATE TABLE IF NOT EXISTS audit_ledger (
  audit_id TEXT PRIMARY KEY,
  action_type TEXT NOT NULL CHECK (action_type IN ('CREATED', 'UPDATED', 'STORED_MEDIA', 'SOFT_DELETED', 'RESTORED', 'PERMANENT_PURGED', 'APPROVED', 'REJECTED', 'AUTH_EVENT', 'SETTINGS_CHANGED')),
  collection TEXT NOT NULL,
  record_id TEXT NOT NULL,
  summary TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  before_json TEXT,
  after_json TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_ledger_created
  ON audit_ledger (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_ledger_action_created
  ON audit_ledger (action_type, created_at DESC);

-- Sovereign Master Emergency Lockdown state (single row key = 'lockdown').
CREATE TABLE IF NOT EXISTS sovereign_state (
  state_key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Verified Telegram Companion Bot links (Student, Teacher, Admin).
CREATE TABLE IF NOT EXISTS telegram_links (
  chat_id TEXT PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('STUDENT', 'TEACHER', 'ADMIN')),
  linked_record_id TEXT NOT NULL,
  section_id TEXT,
  preferred_lang TEXT NOT NULL DEFAULT 'OM',
  state_json TEXT,
  linked_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_telegram_links_section
  ON telegram_links (role, section_id);

CREATE INDEX IF NOT EXISTS idx_telegram_links_record
  ON telegram_links (role, linked_record_id);

-- Pre-link conversational state, language preference, and /findid rate-limit counters for Telegram chats.
CREATE TABLE IF NOT EXISTS telegram_chat_states (
  chat_id TEXT PRIMARY KEY,
  preferred_lang TEXT NOT NULL DEFAULT 'OM',
  state_json TEXT,
  updated_at TEXT NOT NULL
);

-- Single-use cloud password reset tokens (SHA-256 hashes only; 2-min expiry, 5-min resend cooldown).
CREATE TABLE IF NOT EXISTS password_reset_tokens (
  token_hash TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  username TEXT NOT NULL,
  channel TEXT NOT NULL,
  challenge_nonce_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  next_resend_at TEXT NOT NULL,
  used_at TEXT,
  failed_attempts INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_username_resend
  ON password_reset_tokens (username, next_resend_at DESC);

-- Persistent D1 brute-force lockout counters per account identifier and hashed client bucket.
-- Never stores raw IP addresses.
CREATE TABLE IF NOT EXISTS auth_rate_limits (
  bucket_key TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_auth_rate_limits_locked_until
  ON auth_rate_limits (locked_until);

-- Single-use 6-digit Telegram portal link codes (salted SHA-256 hash only; 5-minute TTL).
CREATE TABLE IF NOT EXISTS telegram_link_codes (
  code_id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_telegram_link_codes_student_expires
  ON telegram_link_codes (student_id, expires_at DESC);

CREATE INDEX IF NOT EXISTS idx_telegram_link_codes_hash
  ON telegram_link_codes (code_hash);

