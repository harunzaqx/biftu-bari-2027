import type {
  D1Database,
  D1PreparedStatement,
  ExecutionContext,
  R2Bucket,
  ScheduledEvent,
} from './worker-types';
import {
  buildFullTelegramSectionMediaStatus,
  ensureTelegramTables,
  getOrGenerateAutoCardBytes,
  handleAdminTelegramSetup,
  handlePostTelegramWebAppAuth,
  handlePostTelegramWebhook,
  primeTelegramCelebrationStickerFileId,
  primeTelegramLogoAnimationFileId,
  primeTelegramSectionCardFileId,
  pushAdminCbePaymentSmsAlert,
  pushAdminNewEnrollmentAlert,
  pushLinkedAnnouncementTelegramAlerts,
  pushSectionMaterialTelegramAlerts,
  resetTelegramSectionMediaSlot,
  saveLogoAnimationConfigToD1,
  saveTelegramSectionMediaEntry,
  sendCelebrationMedia,
  sendPasswordResetTelegramLink,
  sendTelegramMessage,
  type TelegramBotDeps,
} from './telegramBot';
import {isValidTelegramCardSlot, type TelegramCardSlot} from './telegramCardRenderer';
import {
  assertCleanEnrollmentPayload,
  hasUnsafePdfActiveContent,
  pushApplicantDecisionTelegramAlert,
  sniffMagicMime,
  verifySafeBinaryUpload,
} from './telegramEnrollment';
import {searchRelaxFullTracks, searchRelaxRadioStations} from './relaxService';

export interface Env {
  DB: D1Database;
  MEDIA: R2Bucket;
  SCHOOL_SYNC_KEY: string;
  ALLOWED_ORIGINS?: string;
  PAYMENT_WEBHOOK_SECRET?: string;
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  PUBLIC_SITE_URL?: string;
  PUBLIC_SITE_ORIGIN?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_WEBHOOK_SECRET?: string;
  TELEGRAM_ADMIN_CHAT_ID?: string;
  TELEGRAM_STAFF_CHAT_ID?: string;
  TELEGRAM_STUDENT_CHAT_ID?: string;
  SMS_GATEWAY_URL?: string;
  SMS_GATEWAY_TOKEN?: string;
  MASTER_ADMIN_USERNAME?: string;
  MASTER_ADMIN_BOOTSTRAP_PASSWORD?: string;
  MASTER_ADMIN_BOOTSTRAP_HASH?: string;
  MASTER_ADMIN_BOOTSTRAP_SALT?: string;
  YOUTUBE_API_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  GMAIL_WEBHOOK_URL?: string;
}

const DEFAULT_ALLOWED_ORIGINS = [
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
];

const ALLOWED_COLLECTIONS = new Set([
  'students',
  'teachers',
  'classFolders',
  'subjects',
  'marks',
  'attendance',
  'timetable',
  'examSchedules',
  'academicArchives',
  'schoolYearHistory',
  'previousTranscripts',
  'directorLogs',
  'directorOffice',
  'settings',
  'media',
]);

const OPERATIONAL_PURGE_COLLECTIONS = [
  'students',
  'teachers',
  'marks',
  'attendance',
  'timetable',
  'academicArchives',
  'schoolYearHistory',
  'previousTranscripts',
  'directorLogs',
  'directorOffice',
] as const;

const ALLOWED_IMAGE_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);

const MAX_MEDIA_BYTES = 5 * 1024 * 1024;
const MAX_OUTBOX_ITEMS = 1000;
const D1_BATCH_CHUNK_SIZE = 50;

interface SyncOutboxItem {
  id?: string;
  collection: string;
  recordId: string;
  op: 'upsert' | 'delete';
  payload?: unknown;
  updatedAt: string;
  deletedAt?: string;
  deviceId?: string;
}

interface SyncRecordRow {
  collection: string;
  record_id: string;
  payload_json: string;
  updated_at: string;
  deleted_at: string | null;
  device_id: string;
}

type AccountRole = 'MASTER_ADMIN' | 'Admin' | 'Teacher' | 'Student';

interface CredentialRow {
  account_id: string;
  username: string;
  display_name: string;
  role: AccountRole;
  teacher_id: string | null;
  student_id: string | null;
  password_salt: string;
  password_hash: string;
  iterations?: number | null;
  recovery_pin_hash: string;
  recovery_phone?: string | null;
  recovery_email?: string | null;
  disabled: number | null;
  can_enroll_students?: number | null;
  session_epoch: number | null;
  password_updated_at: string;
  device_id: string;
  updated_at: string;
  deleted_at: string | null;
}

interface CredentialPayload {
  accountId: string;
  username: string;
  displayName: string;
  role: AccountRole;
  teacherId?: string;
  studentId?: string;
  passwordSalt: string;
  passwordHash: string;
  iterations?: number;
  recoveryPinHash: string;
  recoveryPhone?: string;
  disabled?: boolean;
  canEnrollStudents?: boolean;
  sessionEpoch?: number;
  passwordUpdatedAt: string;
  deviceId: string;
  updatedAt: string;
  deletedAt?: string;
}

interface DeviceSessionRow {
  device_id: string;
  account_id: string;
  username: string;
  role: 'MASTER_ADMIN' | 'Admin' | 'Teacher';
  device_label: string;
  platform_summary: string;
  status: 'active' | 'logged_out' | 'banned';
  session_epoch: number;
  ban_reason: string | null;
  first_seen_at: string;
  last_login_at: string;
  last_sync_at: string | null;
  app_version: string;
}

const textEncoder = new TextEncoder();

function normalizeOrigin(raw: string): string {
  return raw.trim().replace(/\/+$/, '');
}

function parseAllowedOrigins(env: Env): Set<string> {
  const raw = env.ALLOWED_ORIGINS?.trim();
  const list = raw
    ? raw
        .split(',')
        .map((item) => normalizeOrigin(item))
        .filter(Boolean)
    : DEFAULT_ALLOWED_ORIGINS.map((item) => normalizeOrigin(item));
  return new Set(list);
}

function buildCorsHeaders(request: Request, env: Env): Record<string, string> {
  const rawOrigin = request.headers.get('Origin');
  const origin = rawOrigin ? normalizeOrigin(rawOrigin) : '';
  const allowed = parseAllowedOrigins(env);
  const headers: Record<string, string> = {
    Vary: 'Origin',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers':
      'Authorization, Content-Type, X-School-Sync-Key, X-School-Device-Id, X-School-Role, X-Master-Admin, X-School-Session-Epoch, Cache-Control',
    'Access-Control-Max-Age': '86400',
  };
  if (origin && origin !== '*' && allowed.has(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  return headers;
}

function jsonResponse(
  data: unknown,
  status: number,
  corsHeaders: Record<string, string>,
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

async function constantTimeEqual(a: string, b: string): Promise<boolean> {
  const [digestA, digestB] = await Promise.all([
    crypto.subtle.digest('SHA-256', textEncoder.encode(a)),
    crypto.subtle.digest('SHA-256', textEncoder.encode(b)),
  ]);
  const bytesA = new Uint8Array(digestA);
  const bytesB = new Uint8Array(digestB);
  let diff = bytesA.length ^ bytesB.length;
  for (let i = 0; i < bytesA.length; i++) {
    diff |= bytesA[i] ^ bytesB[i];
  }
  return diff === 0;
}

interface SessionTokenClaims {
  accountId: string;
  username: string;
  role: AccountRole;
  teacherId: string | null;
  studentId: string | null;
  deviceId: string | null;
  sessionEpoch: number;
  exp: number;
}

const D1_LOCKOUT_TIER_1_ATTEMPTS = 5;
const D1_LOCKOUT_TIER_1_MS = 5 * 60_000;
const D1_LOCKOUT_TIER_2_ATTEMPTS = 8;
const D1_LOCKOUT_TIER_2_MS = 15 * 60_000;
const D1_LOCKOUT_WINDOW_MS = 60 * 60_000;
const TELEGRAM_LINK_CODE_TTL_MS = 5 * 60_000;
const UNIFORM_RESET_RESPONSE_MSG =
  'If the account, Recovery PIN, and registered contact match, a 2-minute reset link has been sent.';

function base64UrlEncodeBytes(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlDecodeToBytes(input: string): Uint8Array | null {
  try {
    const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (normalized.length % 4)) % 4;
    const binary = atob(normalized + '='.repeat(padLen));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function getSessionSigningSecret(env: Env): string {
  return typeof env.SCHOOL_SYNC_KEY === 'string' ? env.SCHOOL_SYNC_KEY.trim() : '';
}

async function computeHmacSha256Base64Url(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    textEncoder.encode(secret),
    {name: 'HMAC', hash: 'SHA-256'},
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, textEncoder.encode(message));
  return base64UrlEncodeBytes(new Uint8Array(sig));
}

async function signSessionToken(env: Env, claims: SessionTokenClaims): Promise<string | null> {
  const secret = getSessionSigningSecret(env);
  if (!secret) return null;
  const payloadB64 = base64UrlEncodeBytes(textEncoder.encode(JSON.stringify(claims)));
  const sigB64 = await computeHmacSha256Base64Url(secret, payloadB64);
  return `${payloadB64}.${sigB64}`;
}

function extractBearerToken(request: Request): string {
  const header = request.headers.get('Authorization') || '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : '';
}

async function verifySessionTokenClaims(
  request: Request,
  env: Env,
): Promise<{present: boolean; valid: boolean; claims: SessionTokenClaims | null}> {
  const token = extractBearerToken(request);
  if (!token) {
    return {present: false, valid: false, claims: null};
  }
  const secret = getSessionSigningSecret(env);
  if (!secret) {
    return {present: true, valid: false, claims: null};
  }
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return {present: true, valid: false, claims: null};
  }
  const expectedSig = await computeHmacSha256Base64Url(secret, parts[0]);
  if (!(await constantTimeEqual(parts[1], expectedSig))) {
    return {present: true, valid: false, claims: null};
  }
  const payloadBytes = base64UrlDecodeToBytes(parts[0]);
  if (!payloadBytes) {
    return {present: true, valid: false, claims: null};
  }
  let claims: SessionTokenClaims;
  try {
    claims = JSON.parse(new TextDecoder().decode(payloadBytes)) as SessionTokenClaims;
  } catch {
    return {present: true, valid: false, claims: null};
  }
  if (
    !claims ||
    typeof claims.accountId !== 'string' ||
    !claims.accountId ||
    typeof claims.role !== 'string' ||
    typeof claims.exp !== 'number' ||
    claims.exp <= Math.floor(Date.now() / 1000)
  ) {
    return {present: true, valid: false, claims: null};
  }

  // Verify live session_epoch & active status against D1 school_credentials
  try {
    const row = await env.DB.prepare(
      `SELECT role, disabled, session_epoch, deleted_at
       FROM school_credentials
       WHERE account_id = ?
       LIMIT 1`,
    )
      .bind(claims.accountId)
      .first<{
        role: AccountRole;
        disabled: number | null;
        session_epoch: number | null;
        deleted_at: string | null;
      }>();
    if (!row || row.deleted_at || Boolean(row.disabled)) {
      return {present: true, valid: false, claims: null};
    }
    const dbEpoch = Math.max(1, Number(row.session_epoch || 1));
    if (Math.max(1, Number(claims.sessionEpoch || 1)) < dbEpoch) {
      return {present: true, valid: false, claims: null};
    }
    return {
      present: true,
      valid: true,
      claims: {
        ...claims,
        role: row.role,
        sessionEpoch: dbEpoch,
      },
    };
  } catch {
    return {present: true, valid: false, claims: null};
  }
}

async function getClientIpHashKey(request: Request, scope: string): Promise<string> {
  const rawIp =
    (request.headers.get('CF-Connecting-IP') || '').trim() ||
    (request.headers.get('X-Forwarded-For') || '').split(',')[0].trim() ||
    'unknown';
  const digest = await sha256HexServer(`${scope}:${rawIp}`);
  return `ip:${scope}:${digest.slice(0, 32)}`;
}

async function checkD1AuthLockout(
  db: D1Database,
  bucketKeys: string[],
): Promise<{locked: boolean; retryAfterSec: number}> {
  const nowMs = Date.now();
  let maxLockedUntil = 0;
  for (const key of bucketKeys) {
    if (!key) continue;
    try {
      const row = await db
        .prepare(`SELECT locked_until FROM auth_rate_limits WHERE bucket_key = ? LIMIT 1`)
        .bind(key)
        .first<{locked_until: number}>();
      const lockedUntil = Number(row?.locked_until || 0);
      if (lockedUntil > nowMs && lockedUntil > maxLockedUntil) {
        maxLockedUntil = lockedUntil;
      }
    } catch {
      // ignore if table not yet migrated
    }
  }
  if (maxLockedUntil > nowMs) {
    return {
      locked: true,
      retryAfterSec: Math.max(1, Math.ceil((maxLockedUntil - nowMs) / 1000)),
    };
  }
  return {locked: false, retryAfterSec: 0};
}

async function recordD1AuthFailure(
  db: D1Database,
  bucketKeys: string[],
): Promise<{locked: boolean; retryAfterSec: number}> {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  let maxLockedUntil = 0;
  for (const key of bucketKeys) {
    if (!key) continue;
    try {
      const existing = await db
        .prepare(`SELECT attempts, locked_until, updated_at FROM auth_rate_limits WHERE bucket_key = ? LIMIT 1`)
        .bind(key)
        .first<{attempts: number; locked_until: number; updated_at: string}>();
      const lastUpdatedMs = existing?.updated_at ? Date.parse(existing.updated_at) : 0;
      const prevAttempts =
        existing && Number.isFinite(lastUpdatedMs) && nowMs - lastUpdatedMs < D1_LOCKOUT_WINDOW_MS
          ? Number(existing.attempts || 0)
          : 0;
      const attempts = prevAttempts + 1;
      let lockedUntil =
        existing && Number(existing.locked_until || 0) > nowMs ? Number(existing.locked_until) : 0;
      if (attempts >= D1_LOCKOUT_TIER_2_ATTEMPTS) {
        lockedUntil = nowMs + D1_LOCKOUT_TIER_2_MS;
      } else if (attempts >= D1_LOCKOUT_TIER_1_ATTEMPTS) {
        lockedUntil = nowMs + D1_LOCKOUT_TIER_1_MS;
      }
      await db
        .prepare(
          `INSERT INTO auth_rate_limits (bucket_key, attempts, locked_until, updated_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(bucket_key) DO UPDATE SET
             attempts = excluded.attempts,
             locked_until = excluded.locked_until,
             updated_at = excluded.updated_at`,
        )
        .bind(key, attempts, lockedUntil, nowIso)
        .run();
      if (lockedUntil > maxLockedUntil) maxLockedUntil = lockedUntil;
    } catch {
      // ignore if table not yet migrated
    }
  }
  return {
    locked: maxLockedUntil > nowMs,
    retryAfterSec: maxLockedUntil > nowMs ? Math.max(1, Math.ceil((maxLockedUntil - nowMs) / 1000)) : 0,
  };
}

async function clearD1AuthLockout(db: D1Database, bucketKeys: string[]): Promise<void> {
  for (const key of bucketKeys) {
    if (!key) continue;
    try {
      await db.prepare(`DELETE FROM auth_rate_limits WHERE bucket_key = ?`).bind(key).run();
    } catch {
      // ignore
    }
  }
}

async function verifyTurnstileTokenIfConfigured(
  env: Env,
  tokenRaw: unknown,
  request: Request,
): Promise<{ok: boolean; error?: string}> {
  const secret = typeof env.TURNSTILE_SECRET_KEY === 'string' ? env.TURNSTILE_SECRET_KEY.trim() : '';
  if (!secret) return {ok: true};
  const token = typeof tokenRaw === 'string' ? tokenRaw.trim() : '';
  if (!token) {
    return {ok: false, error: 'Please complete the security verification check.'};
  }
  const remoteIp =
    (request.headers.get('CF-Connecting-IP') || '').trim() ||
    (request.headers.get('X-Forwarded-For') || '').split(',')[0].trim() ||
    '';
  try {
    const form = new URLSearchParams();
    form.set('secret', secret);
    form.set('response', token);
    if (remoteIp) form.set('remoteip', remoteIp);
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: {'Content-Type': 'application/x-www-form-urlencoded'},
      body: form.toString(),
    });
    if (!res.ok) {
      return {ok: false, error: 'Security verification failed. Please retry.'};
    }
    const data = (await res.json().catch(() => null)) as {success?: boolean} | null;
    if (!data?.success) {
      return {ok: false, error: 'Security verification expired or failed. Please retry.'};
    }
    return {ok: true};
  } catch {
    return {ok: false, error: 'Could not verify security check right now. Please retry.'};
  }
}

async function isAuthorized(request: Request, env: Env): Promise<boolean> {
  // Prefer HMAC-signed per-user bearer token when supplied; never fall back on invalid bearer token
  const bearer = await verifySessionTokenClaims(request, env);
  if (bearer.present) {
    return bearer.valid;
  }
  const expected = typeof env.SCHOOL_SYNC_KEY === 'string' ? env.SCHOOL_SYNC_KEY : '';
  const provided = request.headers.get('X-School-Sync-Key') ?? '';
  if (!expected || !provided) return false;
  return constantTimeEqual(provided, expected);
}

function sanitizeShortText(value: unknown, fallback: string, maxLen = 120): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, maxLen) : fallback;
}

function resolveRequestDeviceId(request: Request, explicitDeviceId?: unknown): string | null {
  if (typeof explicitDeviceId === 'string' && explicitDeviceId.trim()) {
    return explicitDeviceId.trim().slice(0, 120);
  }
  const headerId = request.headers.get('X-School-Device-Id');
  if (headerId && headerId.trim()) {
    return headerId.trim().slice(0, 120);
  }
  return null;
}

async function getDeviceSessionRow(
  db: D1Database,
  deviceId: string,
): Promise<DeviceSessionRow | null> {
  const res = await db
    .prepare(
      `SELECT device_id, account_id, username, role, device_label, platform_summary,
              status, session_epoch, ban_reason, first_seen_at, last_login_at,
              last_sync_at, app_version
       FROM device_sessions
       WHERE device_id = ?`,
    )
    .bind(deviceId)
    .all<DeviceSessionRow>();
  return res.results?.[0] ?? null;
}

async function getBannedDeviceResponse(
  db: D1Database,
  deviceId: string | null,
  corsHeaders: Record<string, string>,
): Promise<Response | null> {
  if (!deviceId) return null;
  const row = await getDeviceSessionRow(db, deviceId);
  if (!row || row.status !== 'banned') return null;
  return jsonResponse(
    {
      ok: false,
      status: 'banned',
      sessionEpoch: row.session_epoch,
      banReason: row.ban_reason,
      error: 'This device has been banned by the school Admin.',
    },
    403,
    corsHeaders,
  );
}

function mapDeviceRow(row: DeviceSessionRow): Record<string, unknown> {
  return {
    deviceId: row.device_id,
    accountId: row.account_id,
    username: row.username,
    role: row.role,
    deviceLabel: row.device_label,
    platformSummary: row.platform_summary,
    status: row.status,
    sessionEpoch: Number(row.session_epoch || 1),
    banReason: row.ban_reason,
    firstSeenAt: row.first_seen_at,
    lastLoginAt: row.last_login_at,
    lastSyncAt: row.last_sync_at,
    appVersion: row.app_version,
  };
}

function isValidIsoOrEmpty(value: string | null | undefined): boolean {
  if (!value) return true;
  return !Number.isNaN(Date.parse(value));
}

function normalizeIsoTimestamp(value: unknown, fallback: string): string {
  if (typeof value === 'string' && value.trim() && !Number.isNaN(Date.parse(value))) {
    return new Date(value).toISOString();
  }
  return fallback;
}

function sanitizeAssetKey(rawKey: string): string | null {
  let decoded = '';
  try {
    decoded = decodeURIComponent(rawKey).trim();
  } catch {
    return null;
  }
  if (
    !decoded ||
    decoded.includes('\0') ||
    decoded.startsWith('/') ||
    decoded.includes('..') ||
    decoded.includes('/')
  ) {
    return null;
  }
  if (!/^[A-Za-z0-9._-]{1,120}$/.test(decoded)) {
    return null;
  }
  return decoded;
}

const PRIVATE_ENROLLMENT_MEDIA_RE =
  /^enrollment(?:Receipt|Portrait|Transcript|MinistryCard)\/APP-\d{4}-\d{4,6}$/;
const ID_CARD_PDF_KEY_RE = /^id-cards\/([A-Za-z0-9_-]{3,40})\.pdf$/;
const APPLICATION_CODE_RE = /^APP-\d{4}-\d{4,6}$/;

function sanitizeIdCardPdfKey(rawKey: string): string | null {
  let decoded = '';
  try {
    decoded = decodeURIComponent(rawKey).trim();
  } catch {
    return null;
  }
  if (!decoded || decoded.includes('\0') || decoded.includes('..') || decoded.startsWith('/')) {
    return null;
  }
  return ID_CARD_PDF_KEY_RE.test(decoded) ? decoded : null;
}

function hasPdfMagicHeader(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 5 &&
    bytes[0] === 0x25 && // %
    bytes[1] === 0x50 && // P
    bytes[2] === 0x44 && // D
    bytes[3] === 0x46 && // F
    bytes[4] === 0x2d // -
  );
}
const OEB_STU_CODE_RE = /^\d{4,20}$/;
const GRADE8_CODE_RE = /^\d{7}$/;
const PUBLIC_UPLOAD_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const PUBLIC_TRANSCRIPT_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/pdf',
]);
const RECYCLE_BIN_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const PAYMENT_TX_REF_RE = /^[A-Z0-9][A-Z0-9_-]{3,63}$/;
const FORBIDDEN_PLAINTEXT_KEYS = [
  'password',
  'portalPassword',
  'plainPassword',
  'rawPassword',
  'confirmPassword',
  'recoveryPin',
];

type NewAdmissionSubtype = 'GRADE_9' | 'TRANSFERRED';

let schemaUpgradesApplied = false;

async function getTableColumns(db: D1Database, table: string): Promise<Set<string>> {
  const allowedTables = new Set(['sync_records', 'school_credentials', 'online_enrollments']);
  if (!allowedTables.has(table)) return new Set();
  try {
    const info = await db.prepare(`PRAGMA table_info('${table}')`).all<{name: string}>();
    return new Set(
      (info.results || [])
        .map((row) => (typeof row?.name === 'string' ? row.name : ''))
        .filter(Boolean),
    );
  } catch {
    return new Set();
  }
}

async function tableHasColumn(db: D1Database, table: string, column: string): Promise<boolean> {
  const cols = await getTableColumns(db, table);
  return cols.has(column);
}

async function ensureSchemaUpgrades(db: D1Database): Promise<void> {
  if (schemaUpgradesApplied) return;
  try {
    if (!(await tableHasColumn(db, 'sync_records', 'purge_at'))) {
      await db.prepare(`ALTER TABLE sync_records ADD COLUMN purge_at TEXT`).run().catch(() => {});
    }
    if (!(await tableHasColumn(db, 'school_credentials', 'can_enroll_students'))) {
      await db
        .prepare(`ALTER TABLE school_credentials ADD COLUMN can_enroll_students INTEGER NOT NULL DEFAULT 0`)
        .run()
        .catch(() => {});
    }
    if (!(await tableHasColumn(db, 'online_enrollments', 'transcript_r2_key'))) {
      await db
        .prepare(`ALTER TABLE online_enrollments ADD COLUMN transcript_r2_key TEXT`)
        .run()
        .catch(() => {});
    }
    if (!(await tableHasColumn(db, 'online_enrollments', 'ministry_card_r2_key'))) {
      await db
        .prepare(`ALTER TABLE online_enrollments ADD COLUMN ministry_card_r2_key TEXT`)
        .run()
        .catch(() => {});
    }
    if (!(await tableHasColumn(db, 'online_enrollments', 'new_admission_subtype'))) {
      await db
        .prepare(`ALTER TABLE online_enrollments ADD COLUMN new_admission_subtype TEXT`)
        .run()
        .catch(() => {});
    }
    if (!(await tableHasColumn(db, 'online_enrollments', 'payment_tx_ref'))) {
      await db
        .prepare(`ALTER TABLE online_enrollments ADD COLUMN payment_tx_ref TEXT`)
        .run()
        .catch(() => {});
    }
    if (!(await tableHasColumn(db, 'school_credentials', 'iterations'))) {
      await db
        .prepare(`ALTER TABLE school_credentials ADD COLUMN iterations INTEGER NOT NULL DEFAULT 100000`)
        .run()
        .catch(() => {});
    }
    await db
      .prepare(`UPDATE school_credentials SET iterations = 100000 WHERE iterations IS NULL OR iterations < 10000`)
      .run()
      .catch(() => {});
    if (!(await tableHasColumn(db, 'school_credentials', 'recovery_phone'))) {
      await db
        .prepare(`ALTER TABLE school_credentials ADD COLUMN recovery_phone TEXT`)
        .run()
        .catch(() => {});
    }
    if (!(await tableHasColumn(db, 'school_credentials', 'recovery_email'))) {
      await db
        .prepare(`ALTER TABLE school_credentials ADD COLUMN recovery_email TEXT`)
        .run()
        .catch(() => {});
    }
    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS cbe_payment_sms (
           tx_ref TEXT PRIMARY KEY,
           amount_etb REAL NOT NULL,
           paid_at TEXT,
           raw_sender TEXT,
           matched_application_code TEXT,
           received_at TEXT NOT NULL
         )`,
      )
      .run()
      .catch(() => {});
    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS password_reset_tokens (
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
         )`,
      )
      .run()
      .catch(() => {});
    await db
      .prepare(
        `CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_username_resend
           ON password_reset_tokens (username, next_resend_at DESC)`,
      )
      .run()
      .catch(() => {});
    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS auth_rate_limits (
           bucket_key TEXT PRIMARY KEY,
           attempts INTEGER NOT NULL DEFAULT 0,
           locked_until INTEGER NOT NULL DEFAULT 0,
           updated_at TEXT NOT NULL
         )`,
      )
      .run()
      .catch(() => {});
    await db
      .prepare(
        `CREATE INDEX IF NOT EXISTS idx_auth_rate_limits_locked_until
           ON auth_rate_limits (locked_until)`,
      )
      .run()
      .catch(() => {});
    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS telegram_link_codes (
           code_id TEXT PRIMARY KEY,
           student_id TEXT NOT NULL,
           account_id TEXT NOT NULL,
           code_hash TEXT NOT NULL,
           created_at TEXT NOT NULL,
           expires_at TEXT NOT NULL,
           used_at TEXT
         )`,
      )
      .run()
      .catch(() => {});
    await db
      .prepare(
        `CREATE INDEX IF NOT EXISTS idx_telegram_link_codes_student_expires
           ON telegram_link_codes (student_id, expires_at DESC)`,
      )
      .run()
      .catch(() => {});
    await db
      .prepare(
        `CREATE INDEX IF NOT EXISTS idx_telegram_link_codes_hash
           ON telegram_link_codes (code_hash)`,
      )
      .run()
      .catch(() => {});
    await ensureTelegramTables(db);
    schemaUpgradesApplied = true;
  } catch {
    // Allow retry on next request
  }
}

function computePurgeAtIso(deletedAtIso: string): string {
  const ms = Date.parse(deletedAtIso);
  const base = Number.isNaN(ms) ? Date.now() : ms;
  return new Date(base + RECYCLE_BIN_RETENTION_MS).toISOString();
}

function normalizePaymentTxRef(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 64);
}

function resolvePublicSiteOrigin(
  env: {PUBLIC_SITE_URL?: string; PUBLIC_SITE_ORIGIN?: string; ALLOWED_ORIGINS?: string},
  request?: Request,
): string {
  const explicitUrl = env.PUBLIC_SITE_URL?.trim();
  if (explicitUrl && /^https?:\/\//i.test(explicitUrl)) {
    return explicitUrl.replace(/\/+$/, '');
  }
  const explicitOrigin = env.PUBLIC_SITE_ORIGIN?.trim();
  if (explicitOrigin && /^https?:\/\//i.test(explicitOrigin)) {
    return explicitOrigin.replace(/\/+$/, '');
  }
  const origins = env.ALLOWED_ORIGINS?.split(',').map((o) => o.trim()).filter(Boolean) || [];
  const httpsOrigin = origins.find((o) => o.startsWith('https://'));
  if (httpsOrigin) return httpsOrigin.replace(/\/+$/, '');
  if (origins[0]) return origins[0].replace(/\/+$/, '');
  if (request) {
    try {
      return new URL(request.url).origin;
    } catch {
      return '';
    }
  }
  return '';
}

function getTelegramBotDeps(): TelegramBotDeps {
  return {
    constantTimeEqual,
    verifyPbkdf2Password,
    sha256Hex: sha256HexServer,
    resolvePublicSiteOrigin,
    normalizeNameExact,
    normalizePhoneComparable,
    extractEmergencyNumber,
    extractEmergencyName,
    readPublicEnrollmentConfig: readPublicEnrollmentConfigFromDb,
    checkEnrollmentFieldDuplicate: async (wEnv, field, rawValue, opts) =>
      checkEnrollmentFieldDuplicate(
        wEnv as unknown as Env,
        field,
        rawValue,
        opts,
      ),
    isEnrollmentPaused: async (wEnv) => {
      const state = await getLockdownState(wEnv as unknown as Env);
      return {
        paused: Boolean(state.pauseEnrollments),
        message: state.bannerMessage,
      };
    },
  };
}

function extractEmergencyName(obj: Record<string, unknown>): string {
  return (
    sanitizeOptionalText(obj.emergencyContactName, 120) ||
    sanitizeOptionalText(obj.guardianName, 120)
  );
}

function extractEmergencyNumber(obj: Record<string, unknown>): string {
  return (
    sanitizeOptionalText(obj.emergencyContactNumber, 40) ||
    sanitizeOptionalText(obj.emergencyPhone, 40)
  );
}

function normalizeOrphanedR2KeyCandidates(rawValue: unknown): string[] {
  if (typeof rawValue !== 'string') return [];
  const trimmed = rawValue.trim();
  if (
    !trimmed ||
    trimmed.length > 240 ||
    trimmed.includes('\0') ||
    trimmed.includes('..') ||
    trimmed.startsWith('/') ||
    trimmed.includes('\\')
  ) {
    return [];
  }
  const bare = trimmed.startsWith('media/') ? trimmed.slice('media/'.length) : trimmed;
  if (!bare) return [];
  const isSafeKnownKey =
    PRIVATE_ENROLLMENT_MEDIA_RE.test(bare) ||
    ID_CARD_PDF_KEY_RE.test(bare) ||
    /^[A-Za-z0-9._/-]{1,180}$/.test(bare);
  if (!isSafeKnownKey) return [];
  if (ID_CARD_PDF_KEY_RE.test(bare)) {
    return [bare];
  }
  if (PRIVATE_ENROLLMENT_MEDIA_RE.test(bare)) {
    return [`media/${bare}`, bare];
  }
  return trimmed.startsWith('media/') ? [trimmed, bare] : [bare, `media/${bare}`];
}

function extractOrphanedR2KeysFromPayload(
  collection: string,
  recordId: string,
  payloadJson: string,
): string[] {
  const keys = new Set<string>();
  try {
    const parsed = JSON.parse(payloadJson) as Record<string, unknown>;
    const keyFields = [
      'portraitR2Key',
      'portrait_r2_key',
      'photoR2Key',
      'photo_r2_key',
      'receiptR2Key',
      'receipt_r2_key',
      'transcriptR2Key',
      'transcript_r2_key',
      'ministryCardR2Key',
      'ministry_card_r2_key',
      'idCardPdfR2Key',
      'id_card_pdf_r2_key',
    ];
    for (const field of keyFields) {
      for (const candidate of normalizeOrphanedR2KeyCandidates(parsed[field])) {
        keys.add(candidate);
      }
    }
  } catch {
    // ignore malformed JSON
  }
  if (collection === 'students' && recordId && /^[A-Za-z0-9_-]{3,40}$/.test(recordId)) {
    keys.add(`id-cards/${recordId}.pdf`);
  }
  if (collection === 'media' && recordId) {
    const safe = sanitizeAssetKey(recordId);
    if (safe) keys.add(`media/${safe}`);
  }
  return Array.from(keys);
}

async function deleteOrphanedR2Keys(
  media: R2Bucket | undefined,
  keys: Iterable<string>,
): Promise<number> {
  if (!media) return 0;
  const uniqueKeys = Array.from(new Set(Array.from(keys).filter((k) => Boolean(k && k.trim()))));
  let deleted = 0;
  for (const key of uniqueKeys) {
    try {
      await media.delete(key);
      deleted += 1;
    } catch {
      // non-throwing best-effort R2 cleanup
    }
  }
  return deleted;
}

async function purgeExpiredRecycleBin(env: Env): Promise<number> {
  await ensureSchemaUpgrades(env.DB);
  const now = new Date().toISOString();
  const expired = await env.DB.prepare(
    `SELECT collection, record_id, payload_json
     FROM sync_records
     WHERE deleted_at IS NOT NULL
       AND purge_at IS NOT NULL
       AND purge_at <= ?
     LIMIT 100`,
  )
    .bind(now)
    .all<{collection: string; record_id: string; payload_json: string}>();

  const rows = expired.results || [];
  if (rows.length === 0) return 0;

  const stmts: D1PreparedStatement[] = [];
  const r2Keys: string[] = [];
  for (const row of rows) {
    stmts.push(
      env.DB.prepare(`DELETE FROM sync_records WHERE collection = ? AND record_id = ?`).bind(
        row.collection,
        row.record_id,
      ),
    );
    if (row.collection === 'students') {
      stmts.push(
        env.DB.prepare(`DELETE FROM school_credentials WHERE student_id = ?`).bind(row.record_id),
      );
    } else if (row.collection === 'teachers') {
      stmts.push(
        env.DB.prepare(`DELETE FROM school_credentials WHERE teacher_id = ?`).bind(row.record_id),
      );
    }
    r2Keys.push(...extractOrphanedR2KeysFromPayload(row.collection, row.record_id, row.payload_json));
  }

  await runBatchChunked(env.DB, stmts);
  await deleteOrphanedR2Keys(env.MEDIA, r2Keys);
  return rows.length;
}

function sanitizePrivateEnrollmentMediaKey(rawKey: string): string | null {
  let decoded = '';
  try {
    decoded = decodeURIComponent(rawKey).trim();
  } catch {
    return null;
  }
  if (
    !decoded ||
    decoded.includes('\0') ||
    decoded.startsWith('/') ||
    decoded.includes('..') ||
    decoded.includes('\\')
  ) {
    return null;
  }
  return PRIVATE_ENROLLMENT_MEDIA_RE.test(decoded) ? decoded : null;
}

function isValidBase64Range(value: unknown, minLen: number, maxLen: number): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (trimmed.length < minLen || trimmed.length > maxLen) return false;
  return /^[A-Za-z0-9+/]+={0,2}$/.test(trimmed);
}

function sanitizeOptionalText(value: unknown, maxLen = 200): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function toNonNegativeFee(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.round(num * 100) / 100;
}

function decodeBase64ToBytes(base64: string): Uint8Array {
  const clean = base64.replace(/\s+/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function parseImageDataUrl(
  dataUrl: string,
): {contentType: string; bytes: Uint8Array} | null {
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/.exec(
    dataUrl.trim(),
  );
  if (!match) return null;
  const declaredType = match[1].toLowerCase();
  if (!ALLOWED_IMAGE_TYPES.has(declaredType)) return null;
  try {
    const bytes = decodeBase64ToBytes(match[2]);
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_MEDIA_BYTES) return null;
    const verified = verifySafeBinaryUpload(bytes, ALLOWED_IMAGE_TYPES);
    if (!verified.ok) return null;
    return {contentType: verified.contentType, bytes};
  } catch {
    return null;
  }
}

async function runBatchChunked(
  db: D1Database,
  statements: D1PreparedStatement[],
): Promise<void> {
  for (let i = 0; i < statements.length; i += D1_BATCH_CHUNK_SIZE) {
    await db.batch(statements.slice(i, i + D1_BATCH_CHUNK_SIZE));
  }
}

function buildGroupedSyncResponse(
  rows: SyncRecordRow[],
  since: string | null,
  syncedAt: string,
  appliedCount: number,
): Record<string, unknown> {
  const grouped: Record<string, unknown[]> = {
    students: [],
    teachers: [],
    classFolders: [],
    subjects: [],
    marks: [],
    attendance: [],
    timetable: [],
    academicArchives: [],
    schoolYearHistory: [],
    previousTranscripts: [],
    directorLogs: [],
    directorOffice: [],
    settings: [],
    media: [],
  };

  const records: Array<{
    collection: string;
    recordId: string;
    payload: unknown;
    updatedAt: string;
    deletedAt: string | null;
    deviceId: string;
  }> = [];

  for (const row of rows) {
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(row.payload_json);
    } catch {
      parsed = {id: row.record_id};
    }

    if (
      parsed &&
      typeof parsed === 'object' &&
      !Array.isArray(parsed)
    ) {
      const obj = parsed as Record<string, unknown>;
      if (row.deleted_at && !obj.deletedAt) obj.deletedAt = row.deleted_at;
      if (!obj.updatedAt) obj.updatedAt = row.updated_at;
      if (!obj.deviceId) obj.deviceId = row.device_id;
    }

    if (Array.isArray(grouped[row.collection])) {
      grouped[row.collection].push(parsed);
    }
    records.push({
      collection: row.collection,
      recordId: row.record_id,
      payload: parsed,
      updatedAt: row.updated_at,
      deletedAt: row.deleted_at,
      deviceId: row.device_id,
    });
  }

  return {
    ok: true,
    since,
    syncedAt,
    appliedCount,
    ...grouped,
    records,
  };
}

async function queryModifiedSyncRecords(
  db: D1Database,
  since: string | null,
): Promise<SyncRecordRow[]> {
  if (since) {
    const res = await db
      .prepare(
        `SELECT collection, record_id, payload_json, updated_at, deleted_at, device_id
         FROM sync_records
         WHERE updated_at > ?
         ORDER BY updated_at ASC`,
      )
      .bind(since)
      .all<SyncRecordRow>();
    return res.results || [];
  }

  const res = await db
    .prepare(
      `SELECT collection, record_id, payload_json, updated_at, deleted_at, device_id
       FROM sync_records
       ORDER BY updated_at ASC`,
    )
    .all<SyncRecordRow>();
  return res.results || [];
}

async function handleGetSync(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  await ensureSchemaUpgrades(env.DB);
  await purgeExpiredRecycleBin(env).catch(() => {});
  const url = new URL(request.url);
  const rawSince = url.searchParams.get('since');
  if (rawSince && !isValidIsoOrEmpty(rawSince)) {
    return jsonResponse({error: 'Invalid since timestamp'}, 400, corsHeaders);
  }
  const since = rawSince ? new Date(rawSince).toISOString() : null;
  const rows = await queryModifiedSyncRecords(env.DB, since);
  const syncedAt = new Date().toISOString();
  return jsonResponse(
    buildGroupedSyncResponse(rows, since, syncedAt, 0),
    200,
    corsHeaders,
  );
}

async function handlePostSync(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  await ensureSchemaUpgrades(env.DB);
  await purgeExpiredRecycleBin(env).catch(() => {});
  let body: {
    deviceId?: unknown;
    since?: unknown;
    outbox?: unknown;
  };
  try {
    body = (await request.json()) as {
      deviceId?: unknown;
      since?: unknown;
      outbox?: unknown;
    };
  } catch {
    return jsonResponse({error: 'Invalid JSON request body'}, 400, corsHeaders);
  }

  const requestDeviceId =
    resolveRequestDeviceId(request, body?.deviceId) ?? 'unknown-device';

  const deviceRow =
    requestDeviceId === 'unknown-device'
      ? null
      : await getDeviceSessionRow(env.DB, requestDeviceId);

  if (deviceRow && deviceRow.status === 'banned') {
    return jsonResponse(
      {
        ok: false,
        status: 'banned',
        sessionEpoch: deviceRow.session_epoch,
        reason: deviceRow.ban_reason || 'This device has been revoked by an administrator.',
      },
      403,
      corsHeaders,
    );
  }

  const rawSince =
    typeof body?.since === 'string' && body.since.trim() ? body.since.trim() : null;
  if (rawSince && !isValidIsoOrEmpty(rawSince)) {
    return jsonResponse({error: 'Invalid since timestamp'}, 400, corsHeaders);
  }
  const since = rawSince ? new Date(rawSince).toISOString() : null;

  const outbox = Array.isArray(body?.outbox) ? (body.outbox as SyncOutboxItem[]) : [];
  if (outbox.length > MAX_OUTBOX_ITEMS) {
    return jsonResponse(
      {error: `Outbox batch exceeds limit of ${MAX_OUTBOX_ITEMS} items`},
      400,
      corsHeaders,
    );
  }

  // Enforce fail-closed Teacher RBAC for student enrollment/updates at Worker level
  if (deviceRow && deviceRow.role === 'Teacher') {
    const writesStudents = outbox.some(
      (item) => item && typeof item === 'object' && item.collection === 'students',
    );
    if (writesStudents) {
      const cred = await env.DB.prepare(
        `SELECT can_enroll_students, disabled, deleted_at
         FROM school_credentials
         WHERE account_id = ?
         LIMIT 1`,
      )
        .bind(deviceRow.account_id)
        .first<{can_enroll_students: number | null; disabled: number | null; deleted_at: string | null}>();
      if (!cred || cred.disabled || cred.deleted_at || Number(cred.can_enroll_students || 0) !== 1) {
        return jsonResponse(
          {
            ok: false,
            error:
              'Permission required: ask an Administrator to enable student enrollment on your account.',
          },
          403,
          corsHeaders,
        );
      }
    }
  }

  const now = new Date().toISOString();
  const statements: D1PreparedStatement[] = [];

  for (const item of outbox) {
    if (!item || typeof item !== 'object') {
      return jsonResponse({error: 'Malformed outbox item'}, 400, corsHeaders);
    }
    const collection = typeof item.collection === 'string' ? item.collection.trim() : '';
    const recordId = typeof item.recordId === 'string' ? item.recordId.trim() : '';
    const op = item.op === 'delete' ? 'delete' : item.op === 'upsert' ? 'upsert' : null;
    if (
      !ALLOWED_COLLECTIONS.has(collection) ||
      !recordId ||
      recordId.length > 160 ||
      !op
    ) {
      return jsonResponse(
        {error: `Unsupported sync outbox item for collection "${collection}"`},
        400,
        corsHeaders,
      );
    }

    const updatedAt = normalizeIsoTimestamp(item.updatedAt, now);
    const deletedAt =
      op === 'delete'
        ? normalizeIsoTimestamp(item.deletedAt, updatedAt)
        : typeof item.deletedAt === 'string' && item.deletedAt.trim()
          ? normalizeIsoTimestamp(item.deletedAt, updatedAt)
          : null;
    const itemPayloadObj =
      item.payload && typeof item.payload === 'object' && !Array.isArray(item.payload)
        ? (item.payload as Record<string, unknown>)
        : null;
    const purgeAt = deletedAt
      ? typeof itemPayloadObj?.purgeAt === 'string' && itemPayloadObj.purgeAt.trim()
        ? normalizeIsoTimestamp(itemPayloadObj.purgeAt, computePurgeAtIso(deletedAt))
        : computePurgeAtIso(deletedAt)
      : null;
    const itemDeviceId =
      typeof item.deviceId === 'string' && item.deviceId.trim()
        ? item.deviceId.trim().slice(0, 120)
        : requestDeviceId;

    if (op === 'delete' && (item.payload === undefined || item.payload === null)) {
      const tombstoneJson = JSON.stringify({
        id: recordId,
        deletedAt,
        purgeAt,
        updatedAt,
        deviceId: itemDeviceId,
      });
      statements.push(
        env.DB.prepare(
          `INSERT INTO sync_records (collection, record_id, payload_json, updated_at, deleted_at, purge_at, device_id)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (collection, record_id) DO UPDATE SET
             payload_json = json_set(
               COALESCE(sync_records.payload_json, '{}'),
               '$.deletedAt', excluded.deleted_at,
               '$.purgeAt', excluded.purge_at,
               '$.updatedAt', excluded.updated_at,
               '$.deviceId', excluded.device_id
             ),
             updated_at = excluded.updated_at,
             deleted_at = excluded.deleted_at,
             purge_at = excluded.purge_at,
             device_id = excluded.device_id
           WHERE excluded.updated_at >= sync_records.updated_at`,
        ).bind(collection, recordId, tombstoneJson, updatedAt, deletedAt, purgeAt, itemDeviceId),
      );
      continue;
    }

    const basePayload: Record<string, unknown> = itemPayloadObj
      ? {...itemPayloadObj}
      : {id: recordId, value: item.payload ?? null};

    // Strip any inline base64 data URLs from school-settings before persisting to D1
    if (collection === 'settings' && recordId === 'school-settings') {
      if (
        basePayload.cloudSync &&
        typeof basePayload.cloudSync === 'object' &&
        !Array.isArray(basePayload.cloudSync)
      ) {
        basePayload.cloudSync = {
          ...(basePayload.cloudSync as Record<string, unknown>),
          publicKey: '',
        };
      }
      if (
        basePayload.media &&
        typeof basePayload.media === 'object' &&
        !Array.isArray(basePayload.media)
      ) {
        const sanitizedMedia: Record<string, unknown> = {
          ...(basePayload.media as Record<string, unknown>),
        };
        const assetKeys: Record<string, string> =
          basePayload.mediaAssetKeys &&
          typeof basePayload.mediaAssetKeys === 'object' &&
          !Array.isArray(basePayload.mediaAssetKeys)
            ? {...(basePayload.mediaAssetKeys as Record<string, string>)}
            : {};
        for (const mediaKey of [
          'schoolLogo',
          'schoolStamp',
          'directorStamp',
          'directorSignature',
          'campusPhoto',
        ]) {
          const val = sanitizedMedia[mediaKey];
          if (typeof val === 'string' && /^data:image\//i.test(val.trim())) {
            sanitizedMedia[mediaKey] = '';
            assetKeys[mediaKey] = `media/${mediaKey}`;
          }
        }
        basePayload.media = sanitizedMedia;
        if (Object.keys(assetKeys).length > 0) {
          basePayload.mediaAssetKeys = assetKeys;
        }
      }
    }

    if (deletedAt) {
      basePayload.deletedAt = deletedAt;
      basePayload.purgeAt = purgeAt;
    } else {
      delete basePayload.deletedAt;
      delete basePayload.purgeAt;
    }
    if (!basePayload.updatedAt) basePayload.updatedAt = updatedAt;
    if (!basePayload.deviceId) basePayload.deviceId = itemDeviceId;

    statements.push(
      env.DB.prepare(
        `INSERT INTO sync_records (collection, record_id, payload_json, updated_at, deleted_at, purge_at, device_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (collection, record_id) DO UPDATE SET
           payload_json = excluded.payload_json,
           updated_at = excluded.updated_at,
           deleted_at = excluded.deleted_at,
           purge_at = excluded.purge_at,
           device_id = excluded.device_id
         WHERE excluded.updated_at >= sync_records.updated_at`,
      ).bind(
        collection,
        recordId,
        JSON.stringify(basePayload),
        updatedAt,
        deletedAt,
        purgeAt,
        itemDeviceId,
      ),
    );
  }

  if (statements.length > 0) {
    // Check Emergency Lockdown freeze for non-Master writes
    const lockdown = await getLockdownState(env);
    if (lockdown.freezeNonMasterEdits && !(await isMasterCaller(request, env))) {
      return jsonResponse(
        {
          ok: false,
          code: 'sovereign_lockdown',
          error: lockdown.bannerMessage || 'System edits are temporarily frozen for maintenance/audit.',
        },
        423,
        corsHeaders,
      );
    }

    // Record real-time Audit Ledger entries with before/after diffs (best-effort)
    const auditStmts: Array<{collection: string; recordId: string; afterObj: Record<string, unknown>; deletedAt: string | null}> = [];
    for (const item of outbox.slice(0, 60)) {
      if (!item || typeof item !== 'object') continue;
      const col = typeof item.collection === 'string' ? item.collection.trim() : '';
      const recId = typeof item.recordId === 'string' ? item.recordId.trim() : '';
      if (!ALLOWED_COLLECTIONS.has(col) || !recId) continue;
      const p =
        item.payload && typeof item.payload === 'object' && !Array.isArray(item.payload)
          ? (item.payload as Record<string, unknown>)
          : {id: recId};
      const del =
        item.op === 'delete' || (typeof item.deletedAt === 'string' && Boolean(item.deletedAt.trim()))
          ? normalizeIsoTimestamp(item.deletedAt, now)
          : null;
      auditStmts.push({collection: col, recordId: recId, afterObj: p, deletedAt: del});
    }

    const beforeMap = new Map<string, string>();
    for (const a of auditStmts.slice(0, 25)) {
      try {
        const prev = await env.DB.prepare(
          `SELECT payload_json FROM sync_records WHERE collection = ? AND record_id = ? LIMIT 1`,
        )
          .bind(a.collection, a.recordId)
          .first<{payload_json: string}>();
        if (prev?.payload_json) beforeMap.set(`${a.collection}::${a.recordId}`, prev.payload_json);
      } catch {
        // non-fatal
      }
    }

    await runBatchChunked(env.DB, statements);

    const actor = await resolveAuditActor(request, env, deviceRow);
    for (const a of auditStmts.slice(0, 25)) {
      const beforeRaw = beforeMap.get(`${a.collection}::${a.recordId}`) || null;
      const actionType = a.deletedAt
        ? 'SOFT_DELETED'
        : a.collection === 'settings'
          ? 'SETTINGS_CHANGED'
          : beforeRaw
            ? 'UPDATED'
            : 'CREATED';
      await recordAuditEvent(env, {
        actionType,
        collection: a.collection,
        recordId: a.recordId,
        summary: `${actionType.replace(/_/g, ' ')} ${a.collection}/${a.recordId}`,
        actorId: actor.actorId,
        actorName: actor.actorName,
        actorRole: actor.actorRole,
        beforeJson: beforeRaw,
        afterJson: JSON.stringify(a.afterObj),
      });
    }
  }

  if (requestDeviceId !== 'unknown-device') {
    await env.DB.prepare(
      `UPDATE device_sessions SET last_sync_at = ? WHERE device_id = ? AND status != 'banned'`,
    )
      .bind(now, requestDeviceId)
      .run();
  }

  const rows = await queryModifiedSyncRecords(env.DB, since);
  return jsonResponse(
    buildGroupedSyncResponse(rows, since, now, statements.length),
    200,
    corsHeaders,
  );
}

async function handleGetCredentials(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  await ensureSchemaUpgrades(env.DB);
  const callerIsMaster = await isMasterCaller(request, env);
  const res = await env.DB.prepare(
    `SELECT account_id, username, display_name, role, teacher_id, student_id,
            password_salt, password_hash, iterations, recovery_pin_hash, recovery_phone,
            disabled, can_enroll_students, session_epoch,
            password_updated_at, device_id, updated_at, deleted_at
     FROM school_credentials
     ORDER BY username ASC`,
  ).all<CredentialRow>();

  const allCreds: CredentialPayload[] = (res.results || []).map((row) => ({
    accountId: row.account_id,
    username: row.username,
    displayName: row.display_name,
    role: row.role,
    ...(row.teacher_id ? {teacherId: row.teacher_id} : {}),
    ...(row.student_id ? {studentId: row.student_id} : {}),
    passwordSalt: row.password_salt,
    passwordHash: row.password_hash,
    iterations:
      typeof row.iterations === 'number' && Number.isFinite(row.iterations) && row.iterations >= 10000
        ? Math.floor(row.iterations)
        : Number(row.iterations) >= 10000
          ? Math.floor(Number(row.iterations))
          : 100000,
    recoveryPinHash: row.recovery_pin_hash,
    ...(row.recovery_phone?.trim() ? {recoveryPhone: row.recovery_phone.trim()} : {}),
    disabled: Boolean(row.disabled),
    canEnrollStudents: row.role === 'Teacher' ? Number(row.can_enroll_students || 0) === 1 : false,
    sessionEpoch: Number(row.session_epoch || 1),
    passwordUpdatedAt: row.password_updated_at,
    deviceId: row.device_id,
    updatedAt: row.updated_at,
    ...(row.deleted_at ? {deletedAt: row.deleted_at} : {}),
  }));

  // Complete invisible zero-count isolation: standard Admins, Teachers, and local caches never list MASTER_ADMIN
  const credentials = allCreds.filter((c) => c.role !== 'MASTER_ADMIN');

  // Harun_ZaqX remains Admin #0 (uncounted) in standard Admin counters
  const adminCount = allCreds.filter(
    (c) => c.role === 'Admin' && !c.disabled && !c.deletedAt,
  ).length;
  return jsonResponse({ok: true, credentials, adminCount}, 200, corsHeaders);
}

function validateStrongRecoveryPinServer(pin: string): {ok: boolean; message: string} {
  const clean = pin.trim();
  if (!clean) {
    return {ok: false, message: 'Enter a Strong Recovery PIN.'};
  }
  if (/\s/.test(clean)) {
    return {ok: false, message: 'Recovery PIN cannot contain spaces or whitespace.'};
  }
  if (clean.length < 8) {
    return {
      ok: false,
      message:
        'Strong Recovery PIN must be at least 8 characters and include uppercase, lowercase, number, and symbol.',
    };
  }
  if (!/[A-Z]/.test(clean)) {
    return {ok: false, message: 'Recovery PIN must include at least 1 uppercase letter (A-Z).'};
  }
  if (!/[a-z]/.test(clean)) {
    return {ok: false, message: 'Recovery PIN must include at least 1 lowercase letter (a-z).'};
  }
  if (!/[0-9]/.test(clean)) {
    return {ok: false, message: 'Recovery PIN must include at least 1 number (0-9).'};
  }
  if (!/[^A-Za-z0-9\s]/.test(clean)) {
    return {
      ok: false,
      message: 'Recovery PIN must include at least 1 special character (e.g., @, #, $, !).',
    };
  }
  return {ok: true, message: 'Strong Recovery PIN accepted.'};
}

function isValidRecoveryPinHashFormat(raw: string): boolean {
  const val = raw.trim();
  if (!val || val.toUpperCase() === 'NONE') return true;
  const parts = val.split(':').map((p) => p.trim());
  if (parts.length === 2) {
    return isValidBase64Range(parts[0], 16, 40) && isValidBase64Range(parts[1], 36, 68);
  }
  if (parts.length === 3) {
    if (isValidBase64Range(parts[0], 16, 40) && isValidBase64Range(parts[1], 36, 68) && /^\d+$/.test(parts[2])) {
      const iter = Number(parts[2]);
      return iter >= 10000 && iter <= 2000000;
    }
    if (/^\d+$/.test(parts[0]) && isValidBase64Range(parts[1], 16, 40) && isValidBase64Range(parts[2], 36, 68)) {
      const iter = Number(parts[0]);
      return iter >= 10000 && iter <= 2000000;
    }
  }
  return false;
}

function validateCredentialRecord(raw: unknown): CredentialPayload | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;

  if (
    'password' in record ||
    'rawPassword' in record ||
    'plaintextPassword' in record ||
    'recoveryPin' in record
  ) {
    return null;
  }

  const accountId = typeof record.accountId === 'string' ? record.accountId.trim() : '';
  const username = typeof record.username === 'string' ? record.username.trim().toLowerCase() : '';
  const displayName = typeof record.displayName === 'string' ? record.displayName.trim() : '';
  const role: AccountRole | null =
    record.role === 'MASTER_ADMIN' ||
    record.role === 'Admin' ||
    record.role === 'Teacher' ||
    record.role === 'Student'
      ? record.role
      : null;
  const teacherId =
    typeof record.teacherId === 'string' && record.teacherId.trim()
      ? record.teacherId.trim()
      : undefined;
  const studentId =
    typeof record.studentId === 'string' && record.studentId.trim()
      ? record.studentId.trim()
      : undefined;
  const passwordSalt = typeof record.passwordSalt === 'string' ? record.passwordSalt.trim() : '';
  const passwordHash = typeof record.passwordHash === 'string' ? record.passwordHash.trim() : '';
  const rawIterations = Number(record.iterations);
  const iterations =
    Number.isFinite(rawIterations) && rawIterations >= 10000 && rawIterations <= 2000000
      ? Math.floor(rawIterations)
      : 100000;
  const recoveryPinHashRaw =
    typeof record.recoveryPinHash === 'string' ? record.recoveryPinHash.trim() : '';
  const recoveryPinHash = recoveryPinHashRaw || 'NONE';
  if (!isValidRecoveryPinHashFormat(recoveryPinHash)) {
    return null;
  }
  const recoveryPhone =
    typeof record.recoveryPhone === 'string' && record.recoveryPhone.trim()
      ? record.recoveryPhone.trim().slice(0, 32)
      : undefined;
  const disabled = Boolean(record.disabled);
  const canEnrollStudents =
    role === 'Teacher' ? Boolean(record.canEnrollStudents) : false;
  const rawEpoch = Number(record.sessionEpoch);
  const sessionEpoch =
    Number.isFinite(rawEpoch) && rawEpoch >= 1 ? Math.floor(rawEpoch) : 1;
  const deviceId =
    typeof record.deviceId === 'string' && record.deviceId.trim()
      ? record.deviceId.trim()
      : 'unknown-device';

  if (
    !accountId ||
    !username ||
    !displayName ||
    !role ||
    !passwordSalt ||
    !passwordHash
  ) {
    return null;
  }
  if (role === 'Student' && !studentId) {
    return null;
  }

  const now = new Date().toISOString();
  const passwordUpdatedAt = normalizeIsoTimestamp(record.passwordUpdatedAt, now);
  const updatedAt = normalizeIsoTimestamp(record.updatedAt, passwordUpdatedAt);
  const deletedAt =
    typeof record.deletedAt === 'string' && record.deletedAt.trim()
      ? normalizeIsoTimestamp(record.deletedAt, updatedAt)
      : undefined;

  return {
    accountId,
    username,
    displayName,
    role,
    teacherId,
    studentId,
    passwordSalt,
    passwordHash,
    iterations,
    recoveryPinHash,
    ...(recoveryPhone ? {recoveryPhone} : {}),
    disabled,
    canEnrollStudents,
    sessionEpoch,
    passwordUpdatedAt,
    deviceId,
    updatedAt,
    deletedAt,
  };
}

async function hasActiveAdminInDb(db: D1Database): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS cnt
       FROM school_credentials
       WHERE role = 'Admin'
         AND (deleted_at IS NULL OR deleted_at = '')
         AND disabled = 0`,
    )
    .first<{cnt: number}>();
  return Number(row?.cnt || 0) > 0;
}

async function handleGetPublicBootstrapStatus(env: Env): Promise<Response> {
  const publicCors = buildPublicVerifyCorsHeaders();
  const hasAdmin = await hasActiveAdminInDb(env.DB);
  return jsonResponse(
    {
      ok: true,
      needsAdminBootstrap: !hasAdmin,
    },
    200,
    publicCors,
  );
}

async function handlePostCredentials(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  const headerBanned = await getBannedDeviceResponse(
    env.DB,
    resolveRequestDeviceId(request),
    corsHeaders,
  );
  if (headerBanned) return headerBanned;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({error: 'Invalid JSON request body'}, 400, corsHeaders);
  }

  const isBootstrapRequest = Boolean(
    body &&
      typeof body === 'object' &&
      !Array.isArray(body) &&
      (body as {bootstrap?: unknown}).bootstrap === true,
  );

  const rawList: unknown[] = Array.isArray(body)
    ? body
    : body && typeof body === 'object' && Array.isArray((body as {credentials?: unknown}).credentials)
      ? (body as {credentials: unknown[]}).credentials
      : body && typeof body === 'object'
        ? [body]
        : [];

  if (rawList.length === 0) {
    return jsonResponse({error: 'No credential records supplied'}, 400, corsHeaders);
  }

  try {
    // Attempt idempotent schema upgrades, then inspect the live table columns directly
    await ensureSchemaUpgrades(env.DB).catch(() => {});
    const liveCols = await getTableColumns(env.DB, 'school_credentials');
    const requiredCols = ['account_id', 'username', 'role', 'password_salt', 'password_hash'];
    if (liveCols.size === 0 || requiredCols.some((c) => !liveCols.has(c))) {
      return jsonResponse(
        {ok: false, error: 'Credential storage schema is unavailable.'},
        500,
        corsHeaders,
      );
    }

    if (isBootstrapRequest) {
      if (rawList.length !== 1) {
        return jsonResponse(
          {ok: false, error: 'Bootstrap setup accepts exactly one Admin account.'},
          400,
          corsHeaders,
        );
      }
      const validated = validateCredentialRecord(rawList[0]);
      if (!validated) {
        return jsonResponse(
          {
            ok: false,
            error:
              'Invalid credential payload. Only salted PBKDF2 verifier fields are accepted; plaintext passwords are prohibited.',
          },
          400,
          corsHeaders,
        );
      }
      if (validated.role !== 'Admin' || validated.disabled || validated.deletedAt) {
        return jsonResponse(
          {ok: false, error: 'One-time bootstrap must create an active Admin account.'},
          400,
          corsHeaders,
        );
      }
      if (
        !isValidBase64Range(validated.passwordSalt, 20, 36) ||
        !isValidBase64Range(validated.passwordHash, 40, 64)
      ) {
        return jsonResponse(
          {ok: false, error: 'Invalid salted PBKDF2 verifier encoding.'},
          400,
          corsHeaders,
        );
      }

      const bootstrapEntries: Array<[string, unknown]> = [
        ['account_id', validated.accountId],
        ['username', validated.username],
        ['role', 'Admin'],
        ['password_salt', validated.passwordSalt],
        ['password_hash', validated.passwordHash],
      ];
      if (liveCols.has('iterations')) bootstrapEntries.push(['iterations', validated.iterations ?? 100000]);
      if (liveCols.has('display_name')) bootstrapEntries.push(['display_name', validated.displayName]);
      if (liveCols.has('teacher_id')) bootstrapEntries.push(['teacher_id', null]);
      if (liveCols.has('student_id')) bootstrapEntries.push(['student_id', null]);
      if (liveCols.has('recovery_pin_hash')) bootstrapEntries.push(['recovery_pin_hash', 'NONE']);
      if (liveCols.has('disabled')) bootstrapEntries.push(['disabled', 0]);
      if (liveCols.has('can_enroll_students')) bootstrapEntries.push(['can_enroll_students', 0]);
      if (liveCols.has('session_epoch')) bootstrapEntries.push(['session_epoch', 1]);
      if (liveCols.has('password_updated_at')) bootstrapEntries.push(['password_updated_at', validated.passwordUpdatedAt]);
      if (liveCols.has('device_id')) bootstrapEntries.push(['device_id', validated.deviceId]);
      if (liveCols.has('updated_at')) bootstrapEntries.push(['updated_at', validated.updatedAt]);
      if (liveCols.has('deleted_at')) bootstrapEntries.push(['deleted_at', null]);

      const colNames = bootstrapEntries.map(([c]) => c).join(', ');
      const placeholders = bootstrapEntries.map(() => '?').join(', ');
      const notExistsClauses = ["role = 'Admin'"];
      if (liveCols.has('deleted_at')) {
        notExistsClauses.push("(deleted_at IS NULL OR deleted_at = '')");
      }
      if (liveCols.has('disabled')) {
        notExistsClauses.push('disabled = 0');
      }

      // Atomic conditional insert: strictly refuses if ANY active Admin row already exists
      const result = await env.DB.prepare(
        `INSERT INTO school_credentials (${colNames})
         SELECT ${placeholders}
         WHERE NOT EXISTS (
           SELECT 1
           FROM school_credentials
           WHERE ${notExistsClauses.join(' AND ')}
         )`,
      )
        .bind(...bootstrapEntries.map(([, v]) => v))
        .run();

      if (!result.meta?.changes || result.meta.changes < 1) {
        return jsonResponse(
          {
            ok: false,
            error: 'An Admin account already exists. One-time setup is permanently disabled.',
          },
          409,
          corsHeaders,
        );
      }

      return jsonResponse({ok: true, savedCount: 1, bootstrapped: true}, 201, corsHeaders);
    }

    const hasCanEnroll = liveCols.has('can_enroll_students');
    const hasSessionEpoch = liveCols.has('session_epoch');
    const hasPwdUpdatedAt = liveCols.has('password_updated_at');
    const hasUpdatedAt = liveCols.has('updated_at');

    const masterCaller = await isMasterCaller(request, env);
    const targetMasterUsername = (env.MASTER_ADMIN_USERNAME?.trim() || 'Harun_ZaqX').toLowerCase();

    const statements: D1PreparedStatement[] = [];
    const deletedLinkIds = new Set<string>();
    let savedRecordCount = 0;
    for (const item of rawList) {
      const validated = validateCredentialRecord(item);
      if (!validated) {
        return jsonResponse(
          {
            ok: false,
            error:
              'Invalid credential payload. Only salted PBKDF2 verifier fields are accepted; plaintext passwords are prohibited.',
          },
          400,
          corsHeaders,
        );
      }

      const existingMatches = await env.DB.prepare(
        `SELECT account_id, username, role, disabled, deleted_at,
                can_enroll_students, session_epoch, password_updated_at, updated_at
         FROM school_credentials
         WHERE account_id = ? OR LOWER(TRIM(username)) = ?`,
      )
        .bind(validated.accountId, validated.username)
        .all<{
          account_id: string;
          username: string;
          role: string;
          disabled: number | null;
          deleted_at: string | null;
          can_enroll_students: number | null;
          session_epoch: number | null;
          password_updated_at: string | null;
          updated_at: string | null;
        }>();
      const matchedRows = existingMatches.results || [];

      const touchesMaster =
        validated.role === 'MASTER_ADMIN' ||
        validated.username === targetMasterUsername ||
        matchedRows.some(
          (r) =>
            r.role === 'MASTER_ADMIN' || r.username.trim().toLowerCase() === targetMasterUsername,
        );

      // Never allow deleting MASTER_ADMIN even if a caller passes deletedAt
      if (touchesMaster && validated.deletedAt) {
        return jsonResponse(
          {ok: false, error: 'The MASTER_ADMIN account cannot be deleted.'},
          403,
          corsHeaders,
        );
      }

      // Protect MASTER_ADMIN (Harun_ZaqX) strictly from standard Admins
      if (touchesMaster && !masterCaller) {
        return jsonResponse(
          {ok: false, error: 'Protected account cannot be modified by standard Admin.'},
          403,
          corsHeaders,
        );
      }

      const exactRow = matchedRows.find((r) => r.account_id === validated.accountId);
      const conflictRow = matchedRows.find(
        (r) =>
          r.account_id !== validated.accountId &&
          r.username.trim().toLowerCase() === validated.username,
      );
      const existingAdminRow = exactRow || conflictRow;

      // Require Master Admin authorization to create a new Admin or flip disabled/deleted state on an Admin
      if (validated.role === 'Admin' || existingAdminRow?.role === 'Admin') {
        const isCreatingNewAdmin = !existingAdminRow;
        const isPromotingToAdmin = Boolean(
          existingAdminRow && existingAdminRow.role !== 'Admin' && validated.role === 'Admin',
        );
        const isChangingAdminStatus = Boolean(
          existingAdminRow &&
            (Boolean(existingAdminRow.disabled) !== Boolean(validated.disabled) ||
              Boolean(existingAdminRow.deleted_at) !== Boolean(validated.deletedAt)),
        );
        if ((isCreatingNewAdmin || isPromotingToAdmin || isChangingAdminStatus) && !masterCaller) {
          return jsonResponse(
            {
              ok: false,
              error: 'Only Master Admin can create, disable, or delete Admin accounts.',
            },
            403,
            corsHeaders,
          );
        }
      }

      // Skip stale duplicate-username push if D1 already holds a strictly newer record
      if (
        conflictRow &&
        conflictRow.updated_at &&
        conflictRow.password_updated_at &&
        validated.updatedAt < conflictRow.updated_at &&
        validated.passwordUpdatedAt < conflictRow.password_updated_at
      ) {
        continue;
      }

      // Remove stale row when username matches an older/different account_id so no duplicates or 409 remain
      if (conflictRow) {
        statements.push(
          env.DB.prepare(
            `DELETE FROM school_credentials WHERE account_id = ? AND role != 'MASTER_ADMIN'`,
          ).bind(conflictRow.account_id),
        );
      }

      const prevCanEnroll = hasCanEnroll
        ? Number(exactRow?.can_enroll_students ?? conflictRow?.can_enroll_students ?? 0) === 1
        : false;
      const prevEpoch = hasSessionEpoch
        ? Math.max(
            Number(exactRow?.session_epoch || 1),
            Number(conflictRow?.session_epoch || 1),
          )
        : 1;

      const isDeleted = Boolean(validated.deletedAt);
      const effectiveDisabled = validated.disabled || isDeleted;
      const nextCanEnroll =
        !isDeleted && validated.role === 'Teacher' && Boolean(validated.canEnrollStudents);
      const revokedEnroll = prevCanEnroll && !nextCanEnroll;
      const newlyDeleted = isDeleted && !existingAdminRow?.deleted_at;
      const nextEpoch =
        revokedEnroll || newlyDeleted
          ? Math.max(Number(validated.sessionEpoch || 1), prevEpoch + 1)
          : Math.max(Number(validated.sessionEpoch || 1), prevEpoch);

      if (isDeleted) {
        deletedLinkIds.add(validated.accountId);
        if (validated.studentId) deletedLinkIds.add(validated.studentId);
        if (validated.teacherId) deletedLinkIds.add(validated.teacherId);
      }

      const entries: Array<[string, unknown]> = [
        ['account_id', validated.accountId],
        ['username', validated.username],
        ['role', validated.role],
        ['password_salt', validated.passwordSalt],
        ['password_hash', validated.passwordHash],
      ];
      if (liveCols.has('iterations')) entries.push(['iterations', validated.iterations ?? 100000]);
      if (liveCols.has('display_name')) entries.push(['display_name', validated.displayName]);
      if (liveCols.has('teacher_id')) entries.push(['teacher_id', validated.teacherId ?? null]);
      if (liveCols.has('student_id')) entries.push(['student_id', validated.studentId ?? null]);
      if (liveCols.has('recovery_pin_hash')) entries.push(['recovery_pin_hash', validated.recoveryPinHash]);
      if (liveCols.has('recovery_phone')) entries.push(['recovery_phone', validated.recoveryPhone ?? null]);
      if (liveCols.has('disabled')) entries.push(['disabled', effectiveDisabled ? 1 : 0]);
      if (hasCanEnroll) entries.push(['can_enroll_students', nextCanEnroll ? 1 : 0]);
      if (hasSessionEpoch) entries.push(['session_epoch', nextEpoch]);
      if (hasPwdUpdatedAt) entries.push(['password_updated_at', validated.passwordUpdatedAt]);
      if (liveCols.has('device_id')) entries.push(['device_id', validated.deviceId]);
      if (hasUpdatedAt) entries.push(['updated_at', validated.updatedAt]);
      if (liveCols.has('deleted_at')) entries.push(['deleted_at', validated.deletedAt ?? null]);

      const colNames = entries.map(([c]) => c).join(', ');
      const placeholders = entries.map(() => '?').join(', ');
      const updateAssignments = entries
        .filter(([c]) => c !== 'account_id')
        .map(([c]) => `${c} = excluded.${c}`)
        .join(', ');

      const freshnessConds: string[] = [];
      if (hasPwdUpdatedAt) {
        freshnessConds.push(
          'excluded.password_updated_at >= school_credentials.password_updated_at',
        );
      }
      if (hasUpdatedAt) {
        freshnessConds.push('excluded.updated_at >= school_credentials.updated_at');
      }
      const whereClause =
        freshnessConds.length > 0 ? `WHERE ${freshnessConds.join(' OR ')}` : '';

      statements.push(
        env.DB.prepare(
          `INSERT INTO school_credentials (${colNames})
           VALUES (${placeholders})
           ON CONFLICT (account_id) DO UPDATE SET ${updateAssignments}
           ${whereClause}`,
        ).bind(...entries.map(([, v]) => v)),
      );
      savedRecordCount++;
    }

    if (statements.length > 0) {
      await runBatchChunked(env.DB, statements);
      if (deletedLinkIds.size > 0) {
        try {
          const unlinkStmts = Array.from(deletedLinkIds).map((id) =>
            env.DB.prepare(
              `DELETE FROM telegram_links WHERE LOWER(TRIM(linked_record_id)) = LOWER(TRIM(?))`,
            ).bind(id),
          );
          await runBatchChunked(env.DB, unlinkStmts);
        } catch {
          // Non-fatal if telegram_links table is not yet initialized
        }
      }
      const actor = await resolveAuditActor(request, env, null);
      await recordAuditEvent(env, {
        actionType: 'AUTH_EVENT',
        collection: 'school_credentials',
        recordId: `${savedRecordCount}-records`,
        summary:
          deletedLinkIds.size > 0
            ? `Updated ${savedRecordCount} credential record(s) (revoked deleted account links)`
            : `Updated ${savedRecordCount} credential record(s)`,
        actorId: actor.actorId,
        actorName: actor.actorName,
        actorRole: actor.actorRole,
        beforeJson: null,
        afterJson: JSON.stringify({savedCount: savedRecordCount}),
      });
    }
    return jsonResponse({ok: true, savedCount: savedRecordCount}, 200, corsHeaders);
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : '';
    if (/UNIQUE constraint failed/i.test(rawMsg)) {
      return jsonResponse(
        {ok: false, error: 'Username is already assigned to another account.'},
        409,
        corsHeaders,
      );
    }
    return jsonResponse(
      {ok: false, error: 'Could not save credentials right now.'},
      500,
      corsHeaders,
    );
  }
}

async function handlePutMedia(
  request: Request,
  env: Env,
  assetKey: string,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  const headerBanned = await getBannedDeviceResponse(
    env.DB,
    resolveRequestDeviceId(request),
    corsHeaders,
  );
  if (headerBanned) return headerBanned;

  const rawType = (request.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
  let binaryBytes: ArrayBuffer | Uint8Array;
  let storedContentType: string;
  let updatedAt = new Date().toISOString();

  if (rawType === 'application/json') {
    let body: {dataUrl?: unknown; updatedAt?: unknown};
    try {
      body = (await request.json()) as {dataUrl?: unknown; updatedAt?: unknown};
    } catch {
      return jsonResponse({error: 'Invalid JSON media payload'}, 400, corsHeaders);
    }
    if (typeof body?.dataUrl !== 'string') {
      return jsonResponse({error: 'Missing image dataUrl'}, 400, corsHeaders);
    }
    const parsed = parseImageDataUrl(body.dataUrl);
    if (!parsed) {
      return jsonResponse({error: 'Unsupported or oversized image dataUrl'}, 400, corsHeaders);
    }
    binaryBytes = parsed.bytes;
    storedContentType = parsed.contentType;
    updatedAt = normalizeIsoTimestamp(body.updatedAt, updatedAt);
  } else if (rawType === 'multipart/form-data') {
    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return jsonResponse({error: 'Invalid multipart media payload'}, 400, corsHeaders);
    }
    const entry = formData.get('file') ?? formData.get('media') ?? formData.get('image');
    if (!entry || typeof entry === 'string') {
      return jsonResponse({error: 'Missing binary media file'}, 400, corsHeaders);
    }
    const fileLike = entry as unknown as {
      type?: string;
      arrayBuffer?: () => Promise<ArrayBuffer>;
    };
    if (typeof fileLike.arrayBuffer !== 'function') {
      return jsonResponse({error: 'Invalid media file entry'}, 400, corsHeaders);
    }
    const buf = await fileLike.arrayBuffer();
    if (buf.byteLength === 0) {
      return jsonResponse({error: 'Empty image payload'}, 400, corsHeaders);
    }
    if (buf.byteLength > MAX_MEDIA_BYTES) {
      return jsonResponse({error: 'Image exceeds 5 MB limit'}, 413, corsHeaders);
    }
    const inferredType = (fileLike.type || '').split(';')[0].trim().toLowerCase();
    if (
      inferredType &&
      inferredType !== 'application/octet-stream' &&
      !ALLOWED_IMAGE_TYPES.has(inferredType)
    ) {
      return jsonResponse({error: 'Unsupported image Content-Type'}, 415, corsHeaders);
    }
    const verified = verifySafeBinaryUpload(new Uint8Array(buf), ALLOWED_IMAGE_TYPES);
    if (!verified.ok) {
      return jsonResponse(
        {error: 'Invalid image file signature. Only PNG, JPEG, WebP, or GIF are allowed.'},
        415,
        corsHeaders,
      );
    }
    binaryBytes = buf;
    storedContentType = verified.contentType;
    const rawUpdatedAt = formData.get('updatedAt');
    if (typeof rawUpdatedAt === 'string' && rawUpdatedAt.trim()) {
      updatedAt = normalizeIsoTimestamp(rawUpdatedAt, updatedAt);
    }
  } else {
    if (!ALLOWED_IMAGE_TYPES.has(rawType) && rawType !== 'application/octet-stream') {
      return jsonResponse(
        {error: 'Unsupported image Content-Type'},
        415,
        corsHeaders,
      );
    }
    const buf = await request.arrayBuffer();
    if (buf.byteLength === 0) {
      return jsonResponse({error: 'Empty image payload'}, 400, corsHeaders);
    }
    if (buf.byteLength > MAX_MEDIA_BYTES) {
      return jsonResponse({error: 'Image exceeds 5 MB limit'}, 413, corsHeaders);
    }
    const verified = verifySafeBinaryUpload(new Uint8Array(buf), ALLOWED_IMAGE_TYPES);
    if (!verified.ok) {
      return jsonResponse(
        {error: 'Invalid image file signature. Only PNG, JPEG, WebP, or GIF are allowed.'},
        415,
        corsHeaders,
      );
    }
    binaryBytes = buf;
    storedContentType = verified.contentType;
  }

  const objectKey = `media/${assetKey}`;
  await env.MEDIA.put(objectKey, binaryBytes, {
    httpMetadata: {
      contentType: storedContentType,
      cacheControl: 'private, max-age=3600',
    },
    customMetadata: {
      assetKey,
      updatedAt,
    },
  });

  const actor = await resolveAuditActor(request, env, null);
  await recordAuditEvent(env, {
    actionType: 'STORED_MEDIA',
    collection: 'media',
    recordId: assetKey,
    summary: `Stored media asset ${objectKey} (${binaryBytes.byteLength} bytes)`,
    actorId: actor.actorId,
    actorName: actor.actorName,
    actorRole: actor.actorRole,
    beforeJson: null,
    afterJson: JSON.stringify({objectKey, contentType: storedContentType, size: binaryBytes.byteLength}),
  });

  return jsonResponse(
    {
      ok: true,
      assetKey,
      contentType: storedContentType,
      size: binaryBytes.byteLength,
      updatedAt,
    },
    200,
    corsHeaders,
  );
}

async function handleGetMedia(
  env: Env,
  assetKey: string,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  const obj = await env.MEDIA.get(`media/${assetKey}`);
  if (!obj) {
    return jsonResponse({error: 'Media asset not found'}, 404, corsHeaders);
  }
  const contentType = obj.httpMetadata?.contentType || 'application/octet-stream';
  const headers: Record<string, string> = {
    ...corsHeaders,
    'Content-Type': contentType,
    ETag: obj.httpEtag,
    'Cache-Control': obj.httpMetadata?.cacheControl || 'private, max-age=3600',
    'X-Content-Type-Options': 'nosniff',
  };
  if (contentType === 'image/svg+xml') {
    headers['Content-Security-Policy'] = 'sandbox';
  }
  return new Response(obj.body, {status: 200, headers});
}

async function handlePutIdCardPdf(
  request: Request,
  env: Env,
  r2Key: string,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  const headerBanned = await getBannedDeviceResponse(
    env.DB,
    resolveRequestDeviceId(request),
    corsHeaders,
  );
  if (headerBanned) return headerBanned;

  const rawType = (request.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
  let pdfBytes: Uint8Array;
  let updatedAt = new Date().toISOString();

  if (rawType === 'multipart/form-data') {
    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return jsonResponse({error: 'Invalid multipart PDF payload'}, 400, corsHeaders);
    }
    const entry = formData.get('file') ?? formData.get('pdf');
    if (!entry || typeof entry === 'string') {
      return jsonResponse({error: 'Missing PDF file'}, 400, corsHeaders);
    }
    const fileLike = entry as unknown as {
      type?: string;
      arrayBuffer?: () => Promise<ArrayBuffer>;
    };
    if (typeof fileLike.arrayBuffer !== 'function') {
      return jsonResponse({error: 'Invalid PDF file entry'}, 400, corsHeaders);
    }
    const inferredType = (fileLike.type || '').split(';')[0].trim().toLowerCase();
    if (inferredType && inferredType !== 'application/pdf' && inferredType !== 'application/octet-stream') {
      return jsonResponse({error: 'Unsupported Content-Type; expected application/pdf'}, 415, corsHeaders);
    }
    const buf = await fileLike.arrayBuffer();
    pdfBytes = new Uint8Array(buf);
    const rawUpdatedAt = formData.get('updatedAt');
    if (typeof rawUpdatedAt === 'string' && rawUpdatedAt.trim()) {
      updatedAt = normalizeIsoTimestamp(rawUpdatedAt, updatedAt);
    }
  } else {
    if (rawType !== 'application/pdf' && rawType !== 'application/octet-stream') {
      return jsonResponse({error: 'Unsupported Content-Type; expected application/pdf'}, 415, corsHeaders);
    }
    const buf = await request.arrayBuffer();
    pdfBytes = new Uint8Array(buf);
  }

  if (pdfBytes.byteLength === 0) {
    return jsonResponse({error: 'Empty PDF payload'}, 400, corsHeaders);
  }
  if (pdfBytes.byteLength > MAX_MEDIA_BYTES) {
    return jsonResponse({error: 'PDF exceeds 5 MB limit'}, 413, corsHeaders);
  }
  if (!hasPdfMagicHeader(pdfBytes)) {
    return jsonResponse({error: 'Invalid PDF file signature'}, 400, corsHeaders);
  }
  if (hasUnsafePdfActiveContent(pdfBytes)) {
    return jsonResponse(
      {error: 'Unsafe PDF containing active scripts or launch actions is blocked.'},
      400,
      corsHeaders,
    );
  }

  await env.MEDIA.put(r2Key, pdfBytes, {
    httpMetadata: {
      contentType: 'application/pdf',
      cacheControl: 'private, max-age=3600',
    },
    customMetadata: {
      assetKey: r2Key,
      updatedAt,
    },
  });

  const actor = await resolveAuditActor(request, env, null);
  await recordAuditEvent(env, {
    actionType: 'STORED_MEDIA',
    collection: 'media',
    recordId: r2Key,
    summary: `Stored official ID Card PDF ${r2Key} (${pdfBytes.byteLength} bytes)`,
    actorId: actor.actorId,
    actorName: actor.actorName,
    actorRole: actor.actorRole,
    beforeJson: null,
    afterJson: JSON.stringify({r2Key, contentType: 'application/pdf', size: pdfBytes.byteLength}),
  });

  return jsonResponse(
    {
      ok: true,
      r2Key,
      contentType: 'application/pdf',
      size: pdfBytes.byteLength,
      updatedAt,
    },
    200,
    corsHeaders,
  );
}

async function handleGetIdCardPdf(
  env: Env,
  r2Key: string,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  const obj = await env.MEDIA.get(r2Key);
  if (!obj) {
    return jsonResponse({error: 'ID Card PDF not found'}, 404, corsHeaders);
  }
  return new Response(obj.body, {
    status: 200,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/pdf',
      ETag: obj.httpEtag,
      'Cache-Control': 'private, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

const MAX_TELEGRAM_GUIDE_MEDIA_BYTES = 12 * 1024 * 1024;
const ALLOWED_TELEGRAM_GUIDE_MEDIA_TYPES = new Set(['video/mp4', 'image/gif', 'image/webp']);

function detectTelegramGuideMediaType(bytes: Uint8Array, _declaredType: string): string | null {
  return sniffMagicMime(bytes, ALLOWED_TELEGRAM_GUIDE_MEDIA_TYPES);
}

async function handleTelegramGuideMedia(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  const objectKey = 'branding/telegramGuideMedia';

  if (request.method === 'GET') {
    const obj =
      (await env.MEDIA.get(objectKey)) ?? (await env.MEDIA.get(`media/${objectKey}`));
    if (!obj) {
      return jsonResponse({error: 'Telegram guide media not found'}, 404, corsHeaders);
    }
    const contentType = obj.httpMetadata?.contentType || 'video/mp4';
    return new Response(obj.body, {
      status: 200,
      headers: {
        ...corsHeaders,
        'Content-Type': contentType,
        ETag: obj.httpEtag,
        'Cache-Control': 'private, max-age=1800',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }

  const headerRole = request.headers.get('X-School-Role')?.trim();
  if (headerRole && headerRole !== 'Admin' && headerRole !== 'MASTER_ADMIN') {
    return jsonResponse(
      {ok: false, error: 'Admin access required to update Telegram guide media.'},
      403,
      corsHeaders,
    );
  }
  const bannedResp = await getBannedDeviceResponse(
    env.DB,
    resolveRequestDeviceId(request),
    corsHeaders,
  );
  if (bannedResp) return bannedResp;

  await ensureTelegramTables(env.DB);
  const now = new Date().toISOString();

  if (request.method === 'DELETE') {
    await env.MEDIA.delete(objectKey).catch(() => {});
    await env.MEDIA.delete(`media/${objectKey}`).catch(() => {});
    await env.DB.prepare(
      `INSERT INTO telegram_media_config
         (id, welcome_sticker_id, success_animation_id, guide_video_r2_key, guide_video_file_id, updated_at)
       VALUES (1, NULL, NULL, NULL, NULL, ?)
       ON CONFLICT (id) DO UPDATE SET
         guide_video_r2_key = NULL,
         updated_at = excluded.updated_at`,
    )
      .bind(now)
      .run();
    return jsonResponse({ok: true, deleted: true}, 200, corsHeaders);
  }

  if (request.method !== 'PUT' && request.method !== 'POST') {
    return jsonResponse({error: 'Method not allowed'}, 405, corsHeaders);
  }

  const rawType = (request.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
  let binaryBytes: ArrayBuffer;
  let declaredType = rawType;

  if (rawType === 'multipart/form-data') {
    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return jsonResponse({error: 'Invalid multipart payload'}, 400, corsHeaders);
    }
    const entry = formData.get('file') ?? formData.get('media') ?? formData.get('video');
    if (!entry || typeof entry === 'string') {
      return jsonResponse({error: 'Missing guide media file'}, 400, corsHeaders);
    }
    const fileLike = entry as unknown as {
      type?: string;
      arrayBuffer?: () => Promise<ArrayBuffer>;
    };
    if (typeof fileLike.arrayBuffer !== 'function') {
      return jsonResponse({error: 'Invalid file payload'}, 400, corsHeaders);
    }
    binaryBytes = await fileLike.arrayBuffer();
    declaredType = (fileLike.type || '').split(';')[0].trim().toLowerCase();
  } else {
    if (
      !ALLOWED_TELEGRAM_GUIDE_MEDIA_TYPES.has(rawType) &&
      rawType !== 'application/octet-stream'
    ) {
      return jsonResponse(
        {error: 'Only MP4, GIF, or WebP guide media files are supported.'},
        415,
        corsHeaders,
      );
    }
    binaryBytes = await request.arrayBuffer();
  }

  if (binaryBytes.byteLength === 0) {
    return jsonResponse({error: 'Empty media file'}, 400, corsHeaders);
  }
  if (binaryBytes.byteLength > MAX_TELEGRAM_GUIDE_MEDIA_BYTES) {
    return jsonResponse({error: 'Telegram guide clip exceeds 12 MB limit'}, 413, corsHeaders);
  }

  const u8 = new Uint8Array(binaryBytes);
  const storedContentType = detectTelegramGuideMediaType(u8, declaredType);
  if (!storedContentType) {
    return jsonResponse(
      {error: 'Invalid file signature. Upload a valid MP4 video or GIF animation.'},
      415,
      corsHeaders,
    );
  }

  await env.MEDIA.put(objectKey, binaryBytes, {
    httpMetadata: {
      contentType: storedContentType,
      cacheControl: 'private, max-age=1800',
    },
    customMetadata: {
      assetKey: objectKey,
      updatedAt: now,
    },
  });

  await env.DB.prepare(
    `INSERT INTO telegram_media_config
       (id, welcome_sticker_id, success_animation_id, guide_video_r2_key, guide_video_file_id, updated_at)
     VALUES (1, NULL, NULL, ?, NULL, ?)
     ON CONFLICT (id) DO UPDATE SET
       guide_video_r2_key = excluded.guide_video_r2_key,
       updated_at = excluded.updated_at`,
  )
    .bind(objectKey, now)
    .run();

  const actor = await resolveAuditActor(request, env, null);
  await recordAuditEvent(env, {
    actionType: 'STORED_MEDIA',
    collection: 'media',
    recordId: objectKey,
    summary: `Stored Telegram guide clip (${storedContentType}, ${binaryBytes.byteLength} bytes)`,
    actorId: actor.actorId,
    actorName: actor.actorName,
    actorRole: actor.actorRole,
    beforeJson: null,
    afterJson: JSON.stringify({objectKey, contentType: storedContentType, size: binaryBytes.byteLength}),
  });

  return jsonResponse(
    {
      ok: true,
      assetKey: objectKey,
      contentType: storedContentType,
      size: binaryBytes.byteLength,
      updatedAt: now,
    },
    200,
    corsHeaders,
  );
}

const MAX_TELEGRAM_LOGO_ANIMATION_BYTES = 5 * 1024 * 1024;
const ALLOWED_TELEGRAM_LOGO_ANIMATION_TYPES = new Set(['video/mp4', 'image/gif']);

async function handleTelegramLogoAnimationMedia(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  const objectKey = 'branding/biftu-bari-logo.mp4';

  if (request.method === 'GET') {
    const obj =
      (await env.MEDIA.get(objectKey)) ?? (await env.MEDIA.get(`media/${objectKey}`));
    if (!obj) {
      return jsonResponse({error: 'Telegram animated logo not found'}, 404, corsHeaders);
    }
    const contentType = obj.httpMetadata?.contentType || 'video/mp4';
    return new Response(obj.body, {
      status: 200,
      headers: {
        ...corsHeaders,
        'Content-Type': contentType,
        ETag: obj.httpEtag,
        'Cache-Control': 'private, max-age=1800',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }

  const headerRole = request.headers.get('X-School-Role')?.trim();
  if (headerRole && headerRole !== 'Admin' && headerRole !== 'MASTER_ADMIN') {
    return jsonResponse(
      {ok: false, error: 'Admin access required to update animated Telegram logo.'},
      403,
      corsHeaders,
    );
  }
  const bannedResp = await getBannedDeviceResponse(
    env.DB,
    resolveRequestDeviceId(request),
    corsHeaders,
  );
  if (bannedResp) return bannedResp;

  await ensureTelegramTables(env.DB);
  const now = new Date().toISOString();

  if (request.method === 'DELETE') {
    await env.MEDIA.delete(objectKey).catch(() => {});
    await env.MEDIA.delete(`media/${objectKey}`).catch(() => {});
    await saveLogoAnimationConfigToD1(env.DB, {
      logoAnimationR2Key: null,
      logoAnimationFileId: null,
    });
    return jsonResponse({ok: true, deleted: true}, 200, corsHeaders);
  }

  if (request.method !== 'PUT' && request.method !== 'POST') {
    return jsonResponse({error: 'Method not allowed'}, 405, corsHeaders);
  }

  const rawType = (request.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
  let binaryBytes: ArrayBuffer;
  let declaredType = rawType;

  if (rawType === 'multipart/form-data') {
    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return jsonResponse({error: 'Invalid multipart payload'}, 400, corsHeaders);
    }
    const entry = formData.get('file') ?? formData.get('media') ?? formData.get('video');
    if (!entry || typeof entry === 'string') {
      return jsonResponse({error: 'Missing animated logo file'}, 400, corsHeaders);
    }
    const fileLike = entry as unknown as {
      type?: string;
      arrayBuffer?: () => Promise<ArrayBuffer>;
    };
    if (typeof fileLike.arrayBuffer !== 'function') {
      return jsonResponse({error: 'Invalid file payload'}, 400, corsHeaders);
    }
    binaryBytes = await fileLike.arrayBuffer();
    declaredType = (fileLike.type || '').split(';')[0].trim().toLowerCase();
  } else {
    if (
      !ALLOWED_TELEGRAM_LOGO_ANIMATION_TYPES.has(rawType) &&
      rawType !== 'application/octet-stream'
    ) {
      return jsonResponse(
        {error: 'Only .mp4 or .gif files up to 5 MB are supported for /start animated logo.'},
        415,
        corsHeaders,
      );
    }
    binaryBytes = await request.arrayBuffer();
  }

  if (binaryBytes.byteLength === 0) {
    return jsonResponse({error: 'Empty logo animation file'}, 400, corsHeaders);
  }
  if (binaryBytes.byteLength > MAX_TELEGRAM_LOGO_ANIMATION_BYTES) {
    return jsonResponse({error: 'Animated /start logo exceeds 5 MB limit'}, 413, corsHeaders);
  }

  const u8 = new Uint8Array(binaryBytes);
  const detected = detectTelegramGuideMediaType(u8, declaredType);
  if (detected !== 'video/mp4' && detected !== 'image/gif') {
    return jsonResponse(
      {error: 'Invalid file signature. Upload a valid MP4 animation or GIF.'},
      415,
      corsHeaders,
    );
  }

  await env.MEDIA.put(objectKey, binaryBytes, {
    httpMetadata: {
      contentType: detected,
      cacheControl: 'private, max-age=1800',
    },
    customMetadata: {
      assetKey: objectKey,
      updatedAt: now,
    },
  });

  await saveLogoAnimationConfigToD1(env.DB, {
    logoAnimationR2Key: objectKey,
    logoAnimationFileId: null,
  });

  const primeRes = await primeTelegramLogoAnimationFileId(env, binaryBytes, detected);

  const actor = await resolveAuditActor(request, env, null);
  await recordAuditEvent(env, {
    actionType: 'STORED_MEDIA',
    collection: 'media',
    recordId: objectKey,
    summary: `Stored Telegram animated /start logo (${detected}, ${binaryBytes.byteLength} bytes)`,
    actorId: actor.actorId,
    actorName: actor.actorName,
    actorRole: actor.actorRole,
    beforeJson: null,
    afterJson: JSON.stringify({
      objectKey,
      contentType: detected,
      size: binaryBytes.byteLength,
      primedOnTelegram: Boolean(primeRes.fileId),
    }),
  });

  return jsonResponse(
    {
      ok: true,
      assetKey: objectKey,
      contentType: detected,
      size: binaryBytes.byteLength,
      updatedAt: now,
      fileId: primeRes.fileId || null,
      primedOnTelegram: Boolean(primeRes.fileId),
      adminChatConfigured: Boolean(env.TELEGRAM_ADMIN_CHAT_ID?.trim()),
    },
    200,
    corsHeaders,
  );
}

const MAX_TELEGRAM_CELEBRATION_STICKER_BYTES = 2 * 1024 * 1024;
const ALLOWED_TELEGRAM_CELEBRATION_STICKER_TYPES = new Set([
  'image/webp',
  'application/x-tgsticker',
]);

function detectTelegramCelebrationStickerType(
  bytes: Uint8Array,
  _declaredType: string,
  _filename: string,
): string | null {
  if (bytes.byteLength < 12) return null;
  const webpCheck = verifySafeBinaryUpload(bytes, new Set(['image/webp']));
  if (webpCheck.ok) {
    return 'image/webp';
  }
  if (bytes[0] === 0x1f && bytes[1] === 0x8b && bytes[2] === 0x08) {
    return 'application/x-tgsticker';
  }
  return null;
}

async function handleTelegramCelebrationStickerMedia(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  const objectKey = 'branding/celebration-sticker';

  if (request.method === 'GET') {
    const obj =
      (await env.MEDIA.get(objectKey)) ?? (await env.MEDIA.get(`media/${objectKey}`));
    if (!obj) {
      return jsonResponse({error: 'Telegram celebration sticker not found'}, 404, corsHeaders);
    }
    const contentType = obj.httpMetadata?.contentType || 'image/webp';
    return new Response(obj.body, {
      status: 200,
      headers: {
        ...corsHeaders,
        'Content-Type': contentType,
        ETag: obj.httpEtag,
        'Cache-Control': 'private, max-age=1800',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }

  const headerRole = request.headers.get('X-School-Role')?.trim();
  if (headerRole && headerRole !== 'Admin' && headerRole !== 'MASTER_ADMIN') {
    return jsonResponse(
      {ok: false, error: 'Admin access required to update Telegram celebration sticker.'},
      403,
      corsHeaders,
    );
  }
  const bannedResp = await getBannedDeviceResponse(
    env.DB,
    resolveRequestDeviceId(request),
    corsHeaders,
  );
  if (bannedResp) return bannedResp;

  await ensureTelegramTables(env.DB);
  const now = new Date().toISOString();

  if (request.method === 'DELETE') {
    await env.MEDIA.delete(objectKey).catch(() => {});
    await env.MEDIA.delete(`media/${objectKey}`).catch(() => {});
    await saveLogoAnimationConfigToD1(env.DB, {
      celebrationStickerR2Key: null,
      celebrationStickerId: null,
    });
    return jsonResponse({ok: true, deleted: true}, 200, corsHeaders);
  }

  if (request.method !== 'PUT' && request.method !== 'POST') {
    return jsonResponse({error: 'Method not allowed'}, 405, corsHeaders);
  }

  const rawType = (request.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
  let binaryBytes: ArrayBuffer;
  let declaredType = rawType;
  let filename = 'celebration.webp';

  if (rawType === 'multipart/form-data') {
    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return jsonResponse({error: 'Invalid multipart payload'}, 400, corsHeaders);
    }
    const entry = formData.get('file') ?? formData.get('sticker') ?? formData.get('media');
    if (!entry || typeof entry === 'string') {
      return jsonResponse({error: 'Missing celebration sticker file'}, 400, corsHeaders);
    }
    const fileLike = entry as unknown as {
      name?: string;
      type?: string;
      arrayBuffer?: () => Promise<ArrayBuffer>;
    };
    if (typeof fileLike.arrayBuffer !== 'function') {
      return jsonResponse({error: 'Invalid file payload'}, 400, corsHeaders);
    }
    binaryBytes = await fileLike.arrayBuffer();
    declaredType = (fileLike.type || '').split(';')[0].trim().toLowerCase();
    filename = fileLike.name || filename;
  } else {
    if (
      !ALLOWED_TELEGRAM_CELEBRATION_STICKER_TYPES.has(rawType) &&
      rawType !== 'application/octet-stream' &&
      rawType !== 'application/gzip'
    ) {
      return jsonResponse(
        {error: 'Only .webp or .tgs sticker files up to 2 MB are supported.'},
        415,
        corsHeaders,
      );
    }
    binaryBytes = await request.arrayBuffer();
  }

  if (binaryBytes.byteLength === 0) {
    return jsonResponse({error: 'Empty sticker file'}, 400, corsHeaders);
  }
  if (binaryBytes.byteLength > MAX_TELEGRAM_CELEBRATION_STICKER_BYTES) {
    return jsonResponse({error: 'Celebration sticker exceeds 2 MB limit'}, 413, corsHeaders);
  }

  const u8 = new Uint8Array(binaryBytes);
  const detected = detectTelegramCelebrationStickerType(u8, declaredType, filename);
  if (!detected) {
    return jsonResponse(
      {error: 'Invalid sticker file. Upload a valid Telegram .webp or .tgs sticker.'},
      415,
      corsHeaders,
    );
  }

  const ext = detected === 'application/x-tgsticker' ? 'tgs' : 'webp';
  await env.MEDIA.put(objectKey, binaryBytes, {
    httpMetadata: {
      contentType: detected,
      cacheControl: 'private, max-age=1800',
    },
    customMetadata: {
      assetKey: objectKey,
      updatedAt: now,
    },
  });

  await saveLogoAnimationConfigToD1(env.DB, {
    celebrationStickerR2Key: objectKey,
    celebrationStickerId: null,
  });

  const primeRes = await primeTelegramCelebrationStickerFileId(
    env,
    binaryBytes,
    detected,
    `celebration.${ext}`,
  );

  const actor = await resolveAuditActor(request, env, null);
  await recordAuditEvent(env, {
    actionType: 'STORED_MEDIA',
    collection: 'media',
    recordId: objectKey,
    summary: `Stored Telegram celebration sticker (${detected}, ${binaryBytes.byteLength} bytes)`,
    actorId: actor.actorId,
    actorName: actor.actorName,
    actorRole: actor.actorRole,
    beforeJson: null,
    afterJson: JSON.stringify({
      objectKey,
      contentType: detected,
      size: binaryBytes.byteLength,
      primedOnTelegram: Boolean(primeRes.fileId),
    }),
  });

  return jsonResponse(
    {
      ok: true,
      assetKey: objectKey,
      contentType: detected,
      size: binaryBytes.byteLength,
      updatedAt: now,
      fileId: primeRes.fileId || null,
      primedOnTelegram: Boolean(primeRes.fileId),
      adminChatConfigured: Boolean(env.TELEGRAM_ADMIN_CHAT_ID?.trim()),
    },
    200,
    corsHeaders,
  );
}

const MAX_TELEGRAM_SECTION_CARD_BYTES = 5 * 1024 * 1024;
const ALLOWED_TELEGRAM_SECTION_CARD_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'video/mp4',
]);

function detectTelegramSectionCardType(
  u8: Uint8Array,
  _declaredType: string,
  _filename: string,
): {contentType: string; mediaType: 'photo' | 'animation'; ext: string} | null {
  const verified = verifySafeBinaryUpload(u8, ALLOWED_TELEGRAM_SECTION_CARD_TYPES);
  if (!verified.ok) return null;
  switch (verified.contentType) {
    case 'image/png':
      return {contentType: 'image/png', mediaType: 'photo', ext: 'png'};
    case 'image/jpeg':
      return {contentType: 'image/jpeg', mediaType: 'photo', ext: 'jpg'};
    case 'image/webp':
      return {contentType: 'image/webp', mediaType: 'photo', ext: 'webp'};
    case 'image/gif':
      return {contentType: 'image/gif', mediaType: 'animation', ext: 'gif'};
    case 'video/mp4':
      return {contentType: 'video/mp4', mediaType: 'animation', ext: 'mp4'};
    default:
      return null;
  }
}

async function handleTelegramSectionCardMedia(
  request: Request,
  env: Env,
  rawSlot: string,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  const cleanSlot = rawSlot.trim();
  if (!isValidTelegramCardSlot(cleanSlot)) {
    return jsonResponse({ok: false, error: 'Invalid Telegram card slot key.'}, 400, corsHeaders);
  }
  const slot: TelegramCardSlot = cleanSlot;
  const customKey = `branding/telegram-custom/${slot}`;

  if (request.method === 'GET') {
    const customObj =
      (await env.MEDIA.get(customKey)) ?? (await env.MEDIA.get(`media/${customKey}`));
    if (customObj) {
      return new Response(customObj.body, {
        status: 200,
        headers: {
          ...corsHeaders,
          'Content-Type': customObj.httpMetadata?.contentType || 'image/png',
          ETag: customObj.httpEtag,
          'Cache-Control': 'private, max-age=1800',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }
    const autoBytes = await getOrGenerateAutoCardBytes(env, slot);
    return new Response(autoBytes.slice().buffer, {
      status: 200,
      headers: {
        ...corsHeaders,
        'Content-Type': 'image/png',
        'Cache-Control': 'public, max-age=3600',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }

  const headerRole = request.headers.get('X-School-Role')?.trim();
  if (headerRole && headerRole !== 'Admin' && headerRole !== 'MASTER_ADMIN') {
    return jsonResponse(
      {ok: false, error: 'Admin access required to update Telegram card banners.'},
      403,
      corsHeaders,
    );
  }
  const bannedResp = await getBannedDeviceResponse(
    env.DB,
    resolveRequestDeviceId(request),
    corsHeaders,
  );
  if (bannedResp) return bannedResp;

  await ensureTelegramTables(env.DB);
  const now = new Date().toISOString();

  if (request.method === 'DELETE') {
    await resetTelegramSectionMediaSlot(env.DB, env.MEDIA, slot);
    const sectionMedia = await buildFullTelegramSectionMediaStatus(env.DB);
    return jsonResponse({ok: true, reset: true, slot, sectionMedia}, 200, corsHeaders);
  }

  if (request.method !== 'PUT' && request.method !== 'POST') {
    return jsonResponse({error: 'Method not allowed'}, 405, corsHeaders);
  }

  const rawType = (request.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
  let binaryBytes: ArrayBuffer;
  let declaredType = rawType;
  let filename = `${slot}.png`;

  if (rawType === 'multipart/form-data') {
    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return jsonResponse({error: 'Invalid multipart payload'}, 400, corsHeaders);
    }
    const entry = formData.get('file') ?? formData.get('card') ?? formData.get('media');
    if (!entry || typeof entry === 'string') {
      return jsonResponse({error: 'Missing card media file'}, 400, corsHeaders);
    }
    const fileLike = entry as unknown as {
      name?: string;
      type?: string;
      arrayBuffer?: () => Promise<ArrayBuffer>;
    };
    if (typeof fileLike.arrayBuffer !== 'function') {
      return jsonResponse({error: 'Invalid file payload'}, 400, corsHeaders);
    }
    binaryBytes = await fileLike.arrayBuffer();
    declaredType = (fileLike.type || '').split(';')[0].trim().toLowerCase();
    filename = fileLike.name || filename;
  } else {
    if (
      !ALLOWED_TELEGRAM_SECTION_CARD_TYPES.has(rawType) &&
      rawType !== 'application/octet-stream'
    ) {
      return jsonResponse(
        {error: 'Only .png, .jpg, .webp, .gif, or .mp4 files up to 5 MB are supported.'},
        415,
        corsHeaders,
      );
    }
    binaryBytes = await request.arrayBuffer();
  }

  if (binaryBytes.byteLength === 0) {
    return jsonResponse({error: 'Empty card media file'}, 400, corsHeaders);
  }
  if (binaryBytes.byteLength > MAX_TELEGRAM_SECTION_CARD_BYTES) {
    return jsonResponse({error: 'Card media exceeds 5 MB limit'}, 413, corsHeaders);
  }

  const u8 = new Uint8Array(binaryBytes);
  const detected = detectTelegramSectionCardType(u8, declaredType, filename);
  if (!detected) {
    return jsonResponse(
      {error: 'Invalid file format. Upload a valid .png, .jpg, .webp, .gif, or .mp4 file.'},
      415,
      corsHeaders,
    );
  }

  await env.MEDIA.put(customKey, binaryBytes, {
    httpMetadata: {
      contentType: detected.contentType,
      cacheControl: 'private, max-age=1800',
    },
    customMetadata: {
      assetKey: customKey,
      slot,
      updatedAt: now,
    },
  });

  await saveTelegramSectionMediaEntry(env.DB, slot, {
    source: 'custom',
    mediaType: detected.mediaType,
    r2Key: customKey,
    contentType: detected.contentType,
    size: binaryBytes.byteLength,
    updatedAt: now,
  });

  const primeRes = await primeTelegramSectionCardFileId(
    env,
    slot,
    binaryBytes,
    detected.contentType,
    detected.mediaType,
    `${slot}.${detected.ext}`,
  );

  const actor = await resolveAuditActor(request, env, null);
  await recordAuditEvent(env, {
    actionType: 'STORED_MEDIA',
    collection: 'media',
    recordId: customKey,
    summary: `Updated Telegram card banner ${slot} (${detected.contentType}, ${binaryBytes.byteLength} bytes)`,
    actorId: actor.actorId,
    actorName: actor.actorName,
    actorRole: actor.actorRole,
    beforeJson: null,
    afterJson: JSON.stringify({
      slot,
      customKey,
      contentType: detected.contentType,
      mediaType: detected.mediaType,
      size: binaryBytes.byteLength,
      primedOnTelegram: Boolean(primeRes.fileId),
    }),
  });

  const sectionMedia = await buildFullTelegramSectionMediaStatus(env.DB);
  return jsonResponse(
    {
      ok: true,
      slot,
      assetKey: customKey,
      contentType: detected.contentType,
      mediaType: detected.mediaType,
      size: binaryBytes.byteLength,
      updatedAt: now,
      fileId: primeRes.fileId || null,
      primedOnTelegram: Boolean(primeRes.fileId),
      sectionMedia,
    },
    200,
    corsHeaders,
  );
}

async function buildDevicesOverview(db: D1Database): Promise<{
  ok: boolean;
  activeCount: number;
  loggedOutCount: number;
  bannedCount: number;
  devices: Array<Record<string, unknown>>;
}> {
  const res = await db
    .prepare(
      `SELECT device_id, account_id, username, role, device_label, platform_summary,
              status, session_epoch, ban_reason, first_seen_at, last_login_at,
              last_sync_at, app_version
       FROM device_sessions
       ORDER BY last_login_at DESC`,
    )
    .all<DeviceSessionRow>();

  const rows = res.results || [];
  let activeCount = 0;
  let loggedOutCount = 0;
  let bannedCount = 0;
  for (const r of rows) {
    if (r.status === 'active') activeCount++;
    else if (r.status === 'logged_out') loggedOutCount++;
    else if (r.status === 'banned') bannedCount++;
  }

  return {
    ok: true,
    activeCount,
    loggedOutCount,
    bannedCount,
    devices: rows.map(mapDeviceRow),
  };
}

async function handleGetDevices(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  const overview = await buildDevicesOverview(env.DB);
  const callerIsMaster = await isMasterCaller(request, env);
  if (callerIsMaster) {
    return jsonResponse(overview, 200, corsHeaders);
  }
  const filteredDevices = (overview.devices as Array<{role?: string; status?: string}>).filter(
    (d) => d.role !== 'MASTER_ADMIN',
  );
  return jsonResponse(
    {
      ok: true,
      activeCount: filteredDevices.filter((d) => d.status === 'active').length,
      loggedOutCount: filteredDevices.filter((d) => d.status === 'logged_out').length,
      bannedCount: filteredDevices.filter((d) => d.status === 'banned').length,
      devices: filteredDevices,
    },
    200,
    corsHeaders,
  );
}

async function handlePostDevicesHeartbeat(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  let body: {
    deviceId?: unknown;
    accountId?: unknown;
    username?: unknown;
    role?: unknown;
    deviceLabel?: unknown;
    platformSummary?: unknown;
    event?: unknown;
    appVersion?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({error: 'Invalid JSON request body'}, 400, corsHeaders);
  }

  const deviceId = sanitizeShortText(
    body?.deviceId ?? request.headers.get('X-School-Device-Id'),
    '',
    120,
  );
  const accountId = sanitizeShortText(body?.accountId, '', 120);
  const username = sanitizeShortText(body?.username, '', 120);
  const role =
    body?.role === 'MASTER_ADMIN' || body?.role === 'Admin' || body?.role === 'Teacher'
      ? body.role
      : null;
  const event =
    body?.event === 'signin' || body?.event === 'unlock' || body?.event === 'sync'
      ? body.event
      : 'unlock';

  if (!deviceId || !accountId || !username || !role) {
    return jsonResponse(
      {error: 'Missing required deviceId, accountId, username, or role.'},
      400,
      corsHeaders,
    );
  }

  const defaultLabel = sanitizeShortText(body?.deviceLabel, deviceId, 80);
  const platformSummary = sanitizeShortText(body?.platformSummary, 'Web Browser', 120);
  const appVersion = sanitizeShortText(body?.appVersion, '1.0.0', 32);
  const now = new Date().toISOString();

  const existing = await getDeviceSessionRow(env.DB, deviceId);

  if (existing && existing.status === 'banned') {
    await env.DB.prepare(
      `UPDATE device_sessions
       SET platform_summary = ?, app_version = ?
       WHERE device_id = ?`,
    )
      .bind(platformSummary, appVersion, deviceId)
      .run();
    return jsonResponse(
      {
        ok: false,
        status: 'banned',
        sessionEpoch: Number(existing.session_epoch || 1),
        banReason: existing.ban_reason,
        error: 'This device has been banned by the school Admin.',
      },
      403,
      corsHeaders,
    );
  }

  if (!existing) {
    const initialSyncAt = event === 'sync' ? now : null;
    await env.DB.prepare(
      `INSERT INTO device_sessions (
         device_id, account_id, username, role, device_label, platform_summary,
         status, session_epoch, ban_reason, first_seen_at, last_login_at,
         last_sync_at, app_version
       ) VALUES (?, ?, ?, ?, ?, ?, 'active', 1, NULL, ?, ?, ?, ?)`,
    )
      .bind(
        deviceId,
        accountId,
        username,
        role,
        defaultLabel,
        platformSummary,
        now,
        now,
        initialSyncAt,
        appVersion,
      )
      .run();

    return jsonResponse(
      {
        ok: true,
        status: 'active',
        sessionEpoch: 1,
        banReason: null,
      },
      200,
      corsHeaders,
    );
  }

  // Remotely logged out devices stay logged_out during unlock/sync checks so the client locks immediately.
  // Only a fresh authenticated 'signin' restores status to 'active'.
  if (existing.status === 'logged_out' && event !== 'signin') {
    return jsonResponse(
      {
        ok: true,
        status: 'logged_out',
        sessionEpoch: Number(existing.session_epoch || 1),
        banReason: null,
      },
      200,
      corsHeaders,
    );
  }

  const nextLoginAt = event === 'signin' ? now : existing.last_login_at;
  const nextSyncAt = event === 'sync' ? now : existing.last_sync_at;
  const nextStatus = event === 'signin' ? 'active' : existing.status;

  await env.DB.prepare(
    `UPDATE device_sessions
     SET account_id = ?,
         username = ?,
         role = ?,
         platform_summary = ?,
         status = ?,
         last_login_at = ?,
         last_sync_at = ?,
         app_version = ?
     WHERE device_id = ?`,
  )
    .bind(
      accountId,
      username,
      role,
      platformSummary,
      nextStatus,
      nextLoginAt,
      nextSyncAt,
      appVersion,
      deviceId,
    )
    .run();

  return jsonResponse(
    {
      ok: true,
      status: nextStatus,
      sessionEpoch: Number(existing.session_epoch || 1),
      banReason: null,
    },
    200,
    corsHeaders,
  );
}

async function handlePostDevicesManage(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  let body: {
    action?: unknown;
    deviceId?: unknown;
    excludeDeviceId?: unknown;
    banReason?: unknown;
    deviceLabel?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({error: 'Invalid JSON request body'}, 400, corsHeaders);
  }

  const action = typeof body?.action === 'string' ? body.action.trim() : '';
  const targetDeviceId = sanitizeShortText(body?.deviceId, '', 120);
  const excludeDeviceId = sanitizeShortText(
    body?.excludeDeviceId ?? request.headers.get('X-School-Device-Id'),
    '',
    120,
  );

  if (action === 'logout_others') {
    if (!excludeDeviceId) {
      return jsonResponse({error: 'Missing excludeDeviceId'}, 400, corsHeaders);
    }
    await env.DB.prepare(
      `UPDATE device_sessions
       SET status = 'logged_out',
           session_epoch = session_epoch + 1
       WHERE device_id != ? AND status = 'active'`,
    )
      .bind(excludeDeviceId)
      .run();
    const overview = await buildDevicesOverview(env.DB);
    return jsonResponse({...overview, action}, 200, corsHeaders);
  }

  if (!targetDeviceId) {
    return jsonResponse({error: 'Missing target deviceId'}, 400, corsHeaders);
  }

  if (action === 'logout') {
    await env.DB.prepare(
      `UPDATE device_sessions
       SET status = 'logged_out',
           session_epoch = session_epoch + 1
       WHERE device_id = ?`,
    )
      .bind(targetDeviceId)
      .run();
  } else if (action === 'ban') {
    const rawReason =
      typeof body?.banReason === 'string' && body.banReason.trim()
        ? body.banReason.trim().slice(0, 240)
        : null;
    await env.DB.prepare(
      `UPDATE device_sessions
       SET status = 'banned',
           session_epoch = session_epoch + 1,
           ban_reason = ?
       WHERE device_id = ?`,
    )
      .bind(rawReason, targetDeviceId)
      .run();
  } else if (action === 'unban') {
    await env.DB.prepare(
      `UPDATE device_sessions
       SET status = 'active',
           ban_reason = NULL
       WHERE device_id = ?`,
    )
      .bind(targetDeviceId)
      .run();
  } else if (action === 'rename') {
    const nextLabel = sanitizeShortText(body?.deviceLabel, '', 80);
    if (!nextLabel) {
      return jsonResponse({error: 'Device label cannot be empty'}, 400, corsHeaders);
    }
    await env.DB.prepare(
      `UPDATE device_sessions
       SET device_label = ?
       WHERE device_id = ?`,
    )
      .bind(nextLabel, targetDeviceId)
      .run();
  } else if (action === 'remove') {
    await env.DB.prepare(`DELETE FROM device_sessions WHERE device_id = ?`)
      .bind(targetDeviceId)
      .run();
  } else {
    return jsonResponse({error: `Unsupported device action "${action}"`}, 400, corsHeaders);
  }

  const overview = await buildDevicesOverview(env.DB);
  return jsonResponse({...overview, action}, 200, corsHeaders);
}

async function handlePostAdminPurgeDemo(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  let bodyDeviceId: unknown;
  try {
    const text = await request.text();
    if (text.trim()) {
      const parsed = JSON.parse(text) as {deviceId?: unknown};
      bodyDeviceId = parsed?.deviceId;
    }
  } catch {
    return jsonResponse({error: 'Invalid JSON request body'}, 400, corsHeaders);
  }

  const bannedResp = await getBannedDeviceResponse(
    env.DB,
    resolveRequestDeviceId(request, bodyDeviceId),
    corsHeaders,
  );
  if (bannedResp) return bannedResp;

  const placeholders = OPERATIONAL_PURGE_COLLECTIONS.map(() => '?').join(', ');
  const referencedR2Keys = new Set<string>();
  try {
    const existingRows = await env.DB.prepare(
      `SELECT collection, record_id, payload_json FROM sync_records WHERE collection IN (${placeholders})`,
    )
      .bind(...OPERATIONAL_PURGE_COLLECTIONS)
      .all<{collection: string; record_id: string; payload_json: string}>();
    for (const row of existingRows.results || []) {
      for (const key of extractOrphanedR2KeysFromPayload(
        row.collection,
        row.record_id,
        row.payload_json,
      )) {
        referencedR2Keys.add(key);
      }
    }
  } catch {
    // non-fatal best-effort extraction prior to purge
  }

  const deleteRes = await env.DB.prepare(
    `DELETE FROM sync_records WHERE collection IN (${placeholders})`,
  )
    .bind(...OPERATIONAL_PURGE_COLLECTIONS)
    .run();

  const purgedD1Rows = Number(deleteRes.meta?.changes ?? 0);

  const portraitKeysToDelete = new Set<string>(referencedR2Keys);
  try {
    let cursor: string | undefined;
    let hasMore = true;

    while (hasMore) {
      const listing = await env.MEDIA.list({limit: 500, cursor});
      for (const obj of listing.objects || []) {
        const rawKey = obj.key || '';
        const assetName = rawKey.startsWith('media/')
          ? rawKey.slice('media/'.length)
          : rawKey;
        if (assetName.startsWith('identityPhoto')) {
          portraitKeysToDelete.add(rawKey);
        }
      }
      hasMore = Boolean(listing.truncated && listing.cursor);
      cursor = listing.cursor;
    }
  } catch {
    // non-fatal listing failure
  }

  const purgedMediaKeys = await deleteOrphanedR2Keys(env.MEDIA, portraitKeysToDelete);

  const purgedAt = new Date().toISOString();
  return jsonResponse(
    {
      ok: true,
      purgedD1Rows,
      purgedMediaKeys,
      purgedAt,
    },
    200,
    corsHeaders,
  );
}

function buildPublicVerifyCorsHeaders(): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-School-Device-Id',
    'Access-Control-Max-Age': '86400',
  };
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

async function verifyPbkdf2Password(
  password: string,
  saltBase64: string,
  expectedHashBase64: string,
  iterations = 100000,
): Promise<boolean> {
  try {
    const safeIterations =
      Number.isFinite(iterations) && iterations >= 10000 ? Math.floor(iterations) : 100000;
    const candidateIterations = [safeIterations];
    for (const fallback of [310000, 100000]) {
      if (!candidateIterations.includes(fallback)) {
        candidateIterations.push(fallback);
      }
    }
    const saltBytes = decodeBase64ToBytes(saltBase64);
    const keyMaterial = await crypto.subtle.importKey(
      'raw',
      textEncoder.encode(password),
      'PBKDF2',
      false,
      ['deriveBits'],
    );
    const saltBuffer = new Uint8Array(saltBytes.byteLength);
    saltBuffer.set(saltBytes);
    for (const iterCount of candidateIterations) {
      const derivedBits = await crypto.subtle.deriveBits(
        {
          name: 'PBKDF2',
          salt: saltBuffer.buffer,
          iterations: iterCount,
          hash: 'SHA-256',
        },
        keyMaterial,
        256,
      );
      const computed = bytesToBase64(new Uint8Array(derivedBits));
      if (await constantTimeEqual(computed, expectedHashBase64)) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

async function handlePostStudentTrack(
  request: Request,
  env: Env,
): Promise<Response> {
  const publicCors = buildPublicVerifyCorsHeaders();
  const trackLimit = await checkPublicSlidingWindowRateLimit(request, 'student-track', 12, 60_000);
  if (!trackLimit.allowed) {
    return buildPublicRateLimitResponse(trackLimit.retryAfterSeconds, publicCors, {ok: false});
  }
  if (isOversizedContentLength(request, 16_384)) {
    return jsonResponse({ok: false, error: 'Request payload too large.'}, 413, publicCors);
  }
  const genericUnauthorized = () =>
    jsonResponse({ok: false, error: 'Invalid credentials.'}, 401, publicCors);

  let body: {enrollmentCode?: unknown; studentId?: unknown; password?: unknown};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return genericUnauthorized();
  }

  const rawCode =
    typeof body?.enrollmentCode === 'string' && body.enrollmentCode.trim()
      ? body.enrollmentCode.trim()
      : typeof body?.studentId === 'string' && body.studentId.trim()
        ? body.studentId.trim()
        : '';
  const password = typeof body?.password === 'string' ? body.password : '';

  if (!rawCode || rawCode.length > 80 || !password || password.length > 200) {
    return genericUnauthorized();
  }

  await ensureSchemaUpgrades(env.DB);
  const credRes = await env.DB.prepare(
    `SELECT account_id, username, display_name, role, teacher_id, student_id,
            password_salt, password_hash, iterations, recovery_pin_hash,
            disabled, session_epoch,
            password_updated_at, device_id, updated_at, deleted_at
     FROM school_credentials
     WHERE role = 'Student'
       AND deleted_at IS NULL
       AND (UPPER(student_id) = UPPER(?) OR UPPER(username) = UPPER(?))
     LIMIT 1`,
  )
    .bind(rawCode, rawCode)
    .all<CredentialRow>();

  const cred = credRes.results?.[0];
  if (!cred || Boolean(cred.disabled) || !cred.student_id) {
    return genericUnauthorized();
  }

  const valid = await verifyPbkdf2Password(
    password,
    cred.password_salt,
    cred.password_hash,
    typeof cred.iterations === 'number' && cred.iterations > 0 ? cred.iterations : 100000,
  );
  if (!valid) {
    return genericUnauthorized();
  }

  const studentId = cred.student_id.trim();

  const [studentRes, marksRes, subjectsRes, foldersRes, settingsRes] = await Promise.all([
    env.DB.prepare(
      `SELECT payload_json, deleted_at
       FROM sync_records
       WHERE collection = 'students' AND record_id = ?
       LIMIT 1`,
    )
      .bind(studentId)
      .all<{payload_json: string; deleted_at: string | null}>(),
    env.DB.prepare(
      `SELECT payload_json, deleted_at
       FROM sync_records
       WHERE collection = 'marks'
         AND deleted_at IS NULL
         AND json_extract(payload_json, '$.studentId') = ?`,
    )
      .bind(studentId)
      .all<{payload_json: string; deleted_at: string | null}>(),
    env.DB.prepare(
      `SELECT payload_json
       FROM sync_records
       WHERE collection = 'subjects' AND deleted_at IS NULL`,
    ).all<{payload_json: string}>(),
    env.DB.prepare(
      `SELECT payload_json
       FROM sync_records
       WHERE collection = 'classFolders' AND deleted_at IS NULL`,
    ).all<{payload_json: string}>(),
    env.DB.prepare(
      `SELECT payload_json
       FROM sync_records
       WHERE collection = 'settings' AND deleted_at IS NULL
       ORDER BY updated_at DESC
       LIMIT 1`,
    ).all<{payload_json: string}>(),
  ]);

  const studentRow = studentRes.results?.[0];
  if (!studentRow || studentRow.deleted_at) {
    return genericUnauthorized();
  }

  let student: Record<string, unknown> = {};
  try {
    student = JSON.parse(studentRow.payload_json) as Record<string, unknown>;
  } catch {
    return genericUnauthorized();
  }
  if (student.deletedAt) {
    return genericUnauthorized();
  }

  let settings: Record<string, unknown> = {};
  const rawSettings = settingsRes.results?.[0]?.payload_json;
  if (rawSettings) {
    try {
      settings = JSON.parse(rawSettings) as Record<string, unknown>;
    } catch {
      settings = {};
    }
  }

  const academicYear =
    typeof settings.academicYear === 'string' && settings.academicYear.trim()
      ? settings.academicYear.trim()
      : typeof student.academicYear === 'string'
        ? student.academicYear
        : '';
  const activeSemester: 'S1' | 'S2' =
    settings.activeSemester === 'S2' ? 'S2' : 'S1';
  const defaultPassMark =
    typeof settings.passMark === 'number' && Number.isFinite(settings.passMark)
      ? settings.passMark
      : 50;

  const showDetailedMarks = settings.showDetailedStudentMarks === true;

  const subjectMap = new Map<
    string,
    {
      id: string;
      name: string;
      code: string;
      passThreshold: number;
      assessmentWeights: {continuous: number; midterm: number; finalExam: number};
    }
  >();
  for (const row of subjectsRes.results || []) {
    try {
      const sub = JSON.parse(row.payload_json) as Record<string, unknown>;
      if (sub && typeof sub.id === 'string' && !sub.deletedAt && sub.status !== 'archived') {
        const aw =
          sub.assessmentWeights && typeof sub.assessmentWeights === 'object'
            ? (sub.assessmentWeights as Record<string, unknown>)
            : {};
        subjectMap.set(sub.id, {
          id: sub.id,
          name: typeof sub.name === 'string' ? sub.name : sub.id,
          code: typeof sub.code === 'string' ? sub.code : '',
          passThreshold:
            typeof sub.passThreshold === 'number' && Number.isFinite(sub.passThreshold)
              ? sub.passThreshold
              : defaultPassMark,
          assessmentWeights: {
            continuous:
              typeof aw.continuous === 'number' && Number.isFinite(aw.continuous)
                ? aw.continuous
                : 40,
            midterm:
              typeof aw.midterm === 'number' && Number.isFinite(aw.midterm)
                ? aw.midterm
                : 20,
            finalExam:
              typeof aw.finalExam === 'number' && Number.isFinite(aw.finalExam)
                ? aw.finalExam
                : 40,
          },
        });
      }
    } catch {
      // skip malformed subject
    }
  }

  let folderLabel = `Grade ${student.grade ?? ''}${student.section ?? ''}`.trim();
  const studentFolderId = typeof student.folderId === 'string' ? student.folderId : '';
  for (const row of foldersRes.results || []) {
    try {
      const folder = JSON.parse(row.payload_json) as Record<string, unknown>;
      if (folder && folder.id === studentFolderId && typeof folder.label === 'string') {
        folderLabel = folder.label;
        break;
      }
    } catch {
      // skip malformed folder
    }
  }

  const rawMarks: Array<Record<string, unknown>> = [];
  for (const row of marksRes.results || []) {
    try {
      const m = JSON.parse(row.payload_json) as Record<string, unknown>;
      if (!m || m.deletedAt || m.studentId !== studentId) continue;
      if (academicYear && m.academicYear && m.academicYear !== academicYear) continue;
      rawMarks.push(m);
    } catch {
      // skip malformed mark
    }
  }

  const buildSemesterList = (sem: 'S1' | 'S2') => {
    const semMarks = rawMarks
      .filter((m) => m.semester === sem)
      .map((m) => {
        const subjectId = typeof m.subjectId === 'string' ? m.subjectId : '';
        const meta = subjectMap.get(subjectId);
        const continuous = Number(m.continuous ?? 0);
        const midterm = Number(m.midterm ?? 0);
        const finalExam = Number(m.finalExam ?? 0);
        const total = Number(m.total ?? continuous + midterm + finalExam);
        const absentSkip = Boolean(m.absentSkip);
        const passThreshold = meta?.passThreshold ?? defaultPassMark;
        const weights = meta?.assessmentWeights ?? {continuous: 40, midterm: 20, finalExam: 40};

        if (!showDetailedMarks) {
          // Strict enforcement: NEVER expose component scores when toggle is OFF
          return {
            subjectId,
            subjectName: meta?.name || subjectId,
            subjectCode: meta?.code || '',
            total,
            absentSkip,
            passThreshold,
            passed: !absentSkip && total >= passThreshold,
          };
        }

        const customComponents = Array.isArray(m.components)
          ? m.components
              .filter(
                (c): c is {label: string; score: number; maxWeight: number} =>
                  Boolean(c && typeof c === 'object' && typeof (c as {label?: unknown}).label === 'string'),
              )
              .map((c) => ({
                label: String(c.label).trim().slice(0, 60),
                score: Number(c.score ?? 0),
                maxWeight: Number(c.maxWeight ?? 0),
              }))
          : [];

        const components =
          customComponents.length > 0
            ? customComponents
            : [
                {label: 'Continuous Assessment', score: continuous, maxWeight: weights.continuous},
                {label: 'Midterm Exam', score: midterm, maxWeight: weights.midterm},
                {label: 'Final Exam', score: finalExam, maxWeight: weights.finalExam},
              ];

        return {
          subjectId,
          subjectName: meta?.name || subjectId,
          subjectCode: meta?.code || '',
          continuous,
          midterm,
          finalExam,
          components,
          total,
          absentSkip,
          passThreshold,
          passed: !absentSkip && total >= passThreshold,
        };
      })
      .sort((a, b) => a.subjectName.localeCompare(b.subjectName));

    const graded = semMarks.filter((m) => !m.absentSkip);
    const average =
      graded.length > 0
        ? Math.round(
            (graded.reduce((sum, m) => sum + m.total, 0) / graded.length) * 10,
          ) / 10
        : 0;
    return {subjects: semMarks, average};
  };

  const s1 = buildSemesterList('S1');
  const s2 = buildSemesterList('S2');
  const activeData = activeSemester === 'S2' ? s2 : s1;
  const yearlyAverage =
    s1.subjects.length > 0 && s2.subjects.length > 0
      ? Math.round(((s1.average + s2.average) / 2) * 10) / 10
      : activeData.average;

  const regStatus =
    typeof student.registrationStatus === 'string'
      ? student.registrationStatus
      : 'Active';
  const cardStatus =
    student.cardStatus === 'Revoked' || student.cardStatus === 'Expired'
      ? student.cardStatus
      : 'Active';
  const hasActiveMarks = activeData.subjects.some((m) => !m.absentSkip);
  const promotionStatus =
    !hasActiveMarks
      ? 'Pending'
      : activeData.average >= defaultPassMark &&
          activeData.subjects.filter((m) => !m.absentSkip).every((m) => m.passed)
        ? 'Passing'
        : 'Needs Improvement';

  // Multi-year academic history for this single student (strictly zero classmates, zero rankings, zero private PII)
  const yearHistoryMap = new Map<
    string,
    {
      yearEc: string;
      grade: number;
      section: string;
      stream: string;
      folderLabel?: string;
      s1Average: number;
      s2Average: number;
      yearlyAverage: number;
      decision: string;
      subjects: Array<{
        subjectId: string;
        subjectName: string;
        subjectCode: string;
        s1Total?: number | null;
        s2Total?: number | null;
        yearlyTotal: number;
      }>;
      isLegacyArchive?: boolean;
    }
  >();

  if (student.schoolYearHistory && typeof student.schoolYearHistory === 'object') {
    for (const [yrKey, val] of Object.entries(student.schoolYearHistory as Record<string, unknown>)) {
      if (!val || typeof val !== 'object') continue;
      const entry = val as Record<string, unknown>;
      const yearEc =
        typeof entry.yearEc === 'string' && entry.yearEc.trim() ? entry.yearEc.trim() : yrKey;
      if (!yearEc || yearEc === academicYear) continue;
      const subjTotals =
        entry.subjectTotals && typeof entry.subjectTotals === 'object'
          ? (entry.subjectTotals as Record<string, unknown>)
          : {};
      const subjects = Object.entries(subjTotals)
        .map(([subId, tot]) => {
          const meta = subjectMap.get(subId);
          return {
            subjectId: subId,
            subjectName: meta?.name || subId,
            subjectCode: meta?.code || '',
            s1Total: null,
            s2Total: null,
            yearlyTotal: Number(tot ?? 0),
          };
        })
        .sort((a, b) => a.subjectName.localeCompare(b.subjectName));
      const gNum = Number(entry.grade ?? student.grade ?? 9);
      const secStr = typeof entry.section === 'string' ? entry.section : '';
      yearHistoryMap.set(yearEc, {
        yearEc,
        grade: gNum,
        section: secStr,
        stream: typeof entry.stream === 'string' ? entry.stream : 'General',
        folderLabel: secStr ? `Grade ${gNum}${secStr}` : `Grade ${gNum}`,
        s1Average: Number(entry.s1Average ?? 0),
        s2Average: Number(entry.s2Average ?? 0),
        yearlyAverage: Number(entry.yearlyAverage ?? 0),
        decision: typeof entry.decision === 'string' ? entry.decision : 'Promoted',
        subjects,
        isLegacyArchive: Boolean(entry.isLegacyArchive),
      });
    }
  }

  // Enrich from historical marks rows in D1 if any exist for prior years
  const histMarksByYear = new Map<string, Array<Record<string, unknown>>>();
  for (const row of marksRes.results || []) {
    try {
      const m = JSON.parse(row.payload_json) as Record<string, unknown>;
      if (!m || m.deletedAt || m.studentId !== studentId) continue;
      const mYear = typeof m.academicYear === 'string' ? m.academicYear.trim() : '';
      if (!mYear || mYear === academicYear) continue;
      const bucket = histMarksByYear.get(mYear) || [];
      bucket.push(m);
      histMarksByYear.set(mYear, bucket);
    } catch {
      // skip malformed mark
    }
  }
  for (const [mYear, mList] of histMarksByYear.entries()) {
    const bySub = new Map<string, {s1: number | null; s2: number | null}>();
    for (const m of mList) {
      if (m.absentSkip) continue;
      const subId = typeof m.subjectId === 'string' ? m.subjectId : '';
      if (!subId) continue;
      const total = Number(
        m.total ?? Number(m.continuous ?? 0) + Number(m.midterm ?? 0) + Number(m.finalExam ?? 0),
      );
      const cur = bySub.get(subId) || {s1: null, s2: null};
      if (m.semester === 'S2') cur.s2 = total;
      else cur.s1 = total;
      bySub.set(subId, cur);
    }
    const existing = yearHistoryMap.get(mYear);
    if (bySub.size > 0) {
      const enrichedSubjects = Array.from(bySub.entries())
        .map(([subId, pair]) => {
          const meta = subjectMap.get(subId);
          const yearlyTotal =
            pair.s1 !== null && pair.s2 !== null
              ? Math.round(((pair.s1 + pair.s2) / 2) * 10) / 10
              : pair.s1 !== null
                ? pair.s1
                : pair.s2 ?? 0;
          return {
            subjectId: subId,
            subjectName: meta?.name || subId,
            subjectCode: meta?.code || '',
            s1Total: pair.s1,
            s2Total: pair.s2,
            yearlyTotal,
          };
        })
        .sort((a, b) => a.subjectName.localeCompare(b.subjectName));
      const s1Vals = enrichedSubjects.map((s) => s.s1Total).filter((v): v is number => v !== null);
      const s2Vals = enrichedSubjects.map((s) => s.s2Total).filter((v): v is number => v !== null);
      const yVals = enrichedSubjects.map((s) => s.yearlyTotal);
      const s1Avg = s1Vals.length ? Math.round((s1Vals.reduce((a, b) => a + b, 0) / s1Vals.length) * 10) / 10 : 0;
      const s2Avg = s2Vals.length ? Math.round((s2Vals.reduce((a, b) => a + b, 0) / s2Vals.length) * 10) / 10 : 0;
      const yAvg = yVals.length ? Math.round((yVals.reduce((a, b) => a + b, 0) / yVals.length) * 10) / 10 : 0;
      if (existing) {
        existing.subjects = enrichedSubjects;
        if (!existing.s1Average && s1Avg) existing.s1Average = s1Avg;
        if (!existing.s2Average && s2Avg) existing.s2Average = s2Avg;
        if (!existing.yearlyAverage && yAvg) existing.yearlyAverage = yAvg;
      } else {
        yearHistoryMap.set(mYear, {
          yearEc: mYear,
          grade: Number(student.grade ?? 9),
          section: typeof student.section === 'string' ? student.section : '',
          stream: typeof student.stream === 'string' ? student.stream : 'General',
          folderLabel: `${mYear} E.C.`,
          s1Average: s1Avg,
          s2Average: s2Avg,
          yearlyAverage: yAvg,
          decision: yAvg >= defaultPassMark ? 'Promoted' : 'Repeating',
          subjects: enrichedSubjects,
        });
      }
    }
  }
  const yearHistory = Array.from(yearHistoryMap.values()).sort((a, b) =>
    b.yearEc.localeCompare(a.yearEc),
  );

  // Fetch non-deleted section learning materials & scoped admin notices safely
  await ensurePart3Tables(env);
  let sectionMaterials: Array<Record<string, unknown>> = [];
  let adminNotices: Array<Record<string, unknown>> = [];
  const isMonitor = student.isMonitor === true;

  try {
    if (studentFolderId) {
      const matRes = await env.DB.prepare(
        `SELECT material_id, batch_id, section_id, subject_id, author_name, author_role,
                category, title, body_text, due_date_ec, due_date_gc,
                attachment_r2_key, attachment_name, attachment_mime, created_at, updated_at
         FROM section_materials
         WHERE section_id = ? AND deleted_at IS NULL
         ORDER BY updated_at DESC
         LIMIT 100`,
      )
        .bind(studentFolderId)
        .all<SectionMaterialRow>();
      sectionMaterials = (matRes.results || []).map((row) => ({
        materialId: row.material_id,
        sectionId: row.section_id,
        subjectId: row.subject_id || undefined,
        subjectName: row.subject_id ? subjectMap.get(row.subject_id)?.name || row.subject_id : undefined,
        authorName: row.author_name,
        authorRole: row.author_role,
        category: row.category,
        title: row.title,
        bodyText: row.body_text,
        dueDateEc: row.due_date_ec || undefined,
        dueDateGc: row.due_date_gc || undefined,
        hasAttachment: Boolean(row.attachment_r2_key),
        attachmentName: row.attachment_name || undefined,
        attachmentMime: row.attachment_mime || undefined,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      }));
    }
  } catch {
    sectionMaterials = [];
  }

  try {
    const annRes = await env.DB.prepare(
      `SELECT announcement_id, author_name, audience_group, student_scope,
              target_section_ids_json, target_student_ids_json, priority,
              title, body_text, created_at, updated_at
       FROM admin_announcements
       WHERE deleted_at IS NULL
         AND audience_group IN ('STUDENTS', 'BOTH')
       ORDER BY updated_at DESC
       LIMIT 60`,
    ).all<AdminAnnouncementRow>();
    adminNotices = (annRes.results || [])
      .filter((row) => {
        const scope = (row.student_scope || 'ALL_STUDENTS').toUpperCase();
        if (scope === 'ALL_STUDENTS') return true;
        if (scope === 'MONITORS') return isMonitor;
        if (scope === 'SECTIONS') {
          const ids = safeParseStringArray(row.target_section_ids_json);
          return Boolean(studentFolderId && ids.includes(studentFolderId));
        }
        if (scope === 'SELECTED_STUDENTS') {
          const ids = safeParseStringArray(row.target_student_ids_json);
          return ids.some((id) => id.trim().toUpperCase() === studentId.toUpperCase());
        }
        return false;
      })
      .map((row) => ({
        announcementId: row.announcement_id,
        authorName: row.author_name,
        priority: row.priority || 'NORMAL',
        title: row.title,
        bodyText: row.body_text,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      }));
  } catch {
    adminNotices = [];
  }

  const mediaObj =
    settings.media && typeof settings.media === 'object'
      ? (settings.media as Record<string, unknown>)
      : {};
  const safeInlineAsset = (val: unknown): string | undefined =>
    typeof val === 'string' && val.startsWith('data:image/') ? val : undefined;

  // Resolve branding images from inline settings or R2 as data URLs for exact ISO ID Card rendering
  const loadBrandingDataUrl = async (assetKey: string, inlineFallback: unknown): Promise<string | undefined> => {
    const inline = safeInlineAsset(inlineFallback);
    if (inline) return inline;
    try {
      const obj = await env.MEDIA.get(`media/${assetKey}`);
      if (!obj) return undefined;
      const mime = obj.httpMetadata?.contentType || 'image/png';
      const bytes = new Uint8Array(await obj.arrayBuffer());
      if (bytes.byteLength === 0 || bytes.byteLength > 1_200_000) return undefined;
      return `data:${mime};base64,${uint8ToBase64(bytes)}`;
    } catch {
      return undefined;
    }
  };

  const [schoolLogoData, schoolStampData, directorStampData, directorSigData] = await Promise.all([
    loadBrandingDataUrl('schoolLogo', mediaObj.schoolLogo),
    loadBrandingDataUrl('schoolStamp', mediaObj.schoolStamp),
    loadBrandingDataUrl('directorStamp', mediaObj.directorStamp),
    loadBrandingDataUrl('directorSignature', mediaObj.directorSignature),
  ]);

  // Strictly sanitized single-student payload: zero private fields, zero classmates, zero rankings, zero secrets
  return jsonResponse(
    {
      ok: true,
      student: {
        id: studentId,
        fullName:
          typeof student.fullName === 'string' && student.fullName.trim()
            ? student.fullName.trim()
            : studentId,
        gender: student.gender === 'Female' ? 'Female' : 'Male',
        rollNumber:
          typeof student.rollNumber === 'number' && Number.isFinite(student.rollNumber)
            ? student.rollNumber
            : undefined,
        grade: Number(student.grade ?? 9),
        section: typeof student.section === 'string' ? student.section : '',
        stream: typeof student.stream === 'string' ? student.stream : 'General',
        folderId: studentFolderId,
        folderLabel,
        academicYear,
        activeSemester,
        registrationStatus: regStatus,
        cardStatus,
        cardVersion:
          typeof student.cardVersion === 'number' && Number.isFinite(student.cardVersion)
            ? Math.floor(student.cardVersion)
            : 1,
        cardIssuedAt:
          typeof student.cardIssuedAt === 'string' ? student.cardIssuedAt : undefined,
        cardValidUntil:
          typeof student.cardValidUntil === 'string' ? student.cardValidUntil : undefined,
        identityPhotoStamped:
          typeof student.identityPhotoStamped === 'string'
            ? student.identityPhotoStamped
            : undefined,
        identityPhotoRaw:
          typeof student.identityPhotoRaw === 'string'
            ? student.identityPhotoRaw
            : undefined,
        schoolName:
          typeof settings.schoolName === 'string' && settings.schoolName.trim()
            ? settings.schoolName.trim()
            : 'Biftu Bari Secondary School',
        locationLine:
          typeof settings.locationLine === 'string' ? settings.locationLine : '',
        regionLine:
          typeof settings.regionLine === 'string' ? settings.regionLine : '',
        schoolPhone:
          typeof settings.schoolPhone === 'string' ? settings.schoolPhone : undefined,
        directorName:
          typeof settings.directorName === 'string' ? settings.directorName : undefined,
        directorTitle:
          typeof settings.directorTitle === 'string' ? settings.directorTitle : undefined,
        schoolLogo: schoolLogoData,
        schoolStamp: schoolStampData,
        directorStamp: directorStampData,
        directorSignature: directorSigData,
        passMark: defaultPassMark,
        showDetailedStudentMarks: showDetailedMarks,
        subjects: activeData.subjects,
        s1Average: s1.average,
        s2Average: s2.average,
        s1Subjects: s1.subjects,
        s2Subjects: s2.subjects,
        semesterAverage: activeData.average,
        yearlyAverage,
        promotionStatus,
        yearHistory,
        sectionMaterials,
        adminNotices,
      },
    },
    200,
    publicCors,
  );
}

// ---------------- PART 3: SECTION LEARNING HUB & MULTI-AUDIENCE ANNOUNCEMENTS ----------------

interface SectionMaterialRow {
  material_id: string;
  batch_id: string | null;
  section_id: string;
  subject_id: string | null;
  author_account_id: string;
  author_name: string;
  author_role: string;
  category: 'SHORT_NOTE' | 'WORKSHEET' | 'ASSIGNMENT' | 'ANNOUNCEMENT';
  title: string;
  body_text: string;
  due_date_ec: string | null;
  due_date_gc: string | null;
  attachment_r2_key: string | null;
  attachment_name: string | null;
  attachment_mime: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  purge_at: string | null;
}

interface AdminAnnouncementRow {
  announcement_id: string;
  author_account_id: string;
  author_name: string;
  audience_group: 'STAFF' | 'STUDENTS' | 'BOTH';
  staff_scope: string | null;
  target_teacher_ids_json: string | null;
  student_scope: string | null;
  target_section_ids_json: string | null;
  target_student_ids_json: string | null;
  priority: string;
  title: string;
  body_text: string;
  channels_sent_json: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  purge_at: string | null;
}

let part3TablesReady = false;
async function ensurePart3Tables(env: Env): Promise<void> {
  if (part3TablesReady) return;
  try {
    await env.DB.batch([
      env.DB.prepare(
        `CREATE TABLE IF NOT EXISTS section_materials (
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
        )`,
      ),
      env.DB.prepare(
        `CREATE INDEX IF NOT EXISTS idx_section_materials_section_updated
         ON section_materials (section_id, deleted_at, updated_at DESC)`,
      ),
      env.DB.prepare(
        `CREATE TABLE IF NOT EXISTS admin_announcements (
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
        )`,
      ),
      env.DB.prepare(
        `CREATE INDEX IF NOT EXISTS idx_admin_announcements_updated
         ON admin_announcements (deleted_at, updated_at DESC)`,
      ),
    ]);
    part3TablesReady = true;
  } catch {
    // non-fatal if tables already exist or schema is locked
  }
}

function safeParseStringArray(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      : [];
  } catch {
    return [];
  }
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

const ALLOWED_MATERIAL_MIMES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
]);
const MAX_MATERIAL_BYTES = 4.5 * 1024 * 1024;
const ALLOWED_MATERIAL_CATEGORIES = new Set([
  'SHORT_NOTE',
  'WORKSHEET',
  'ASSIGNMENT',
  'ANNOUNCEMENT',
]);

async function handlePostStudentMaterialAttachment(
  request: Request,
  env: Env,
): Promise<Response> {
  const publicCors = buildPublicVerifyCorsHeaders();
  const clientIp = extractClientIp(request);
  if (!checkEndpointRateLimit(studentAttachmentRateLimitMap, clientIp, 20, 60_000, Date.now())) {
    return jsonResponse(
      {ok: false, error: 'Too many requests. Please wait a minute and try again.'},
      429,
      {...publicCors, 'Retry-After': '60'},
    );
  }
  if (isOversizedContentLength(request, 16_384)) {
    return jsonResponse({ok: false, error: 'Request payload too large.'}, 413, publicCors);
  }
  const deny = () => jsonResponse({ok: false, error: 'Unauthorized'}, 401, publicCors);

  let body: {enrollmentCode?: unknown; password?: unknown; materialId?: unknown};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return deny();
  }

  const rawCode = typeof body.enrollmentCode === 'string' ? body.enrollmentCode.trim() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  const materialId = typeof body.materialId === 'string' ? body.materialId.trim() : '';
  if (!rawCode || !password || !/^[A-Za-z0-9_-]{4,80}$/.test(materialId)) {
    return deny();
  }

  const credRes = await env.DB.prepare(
    `SELECT account_id, role, student_id, password_salt, password_hash, iterations, disabled
     FROM school_credentials
     WHERE role = 'Student'
       AND deleted_at IS NULL
       AND (UPPER(student_id) = UPPER(?) OR UPPER(username) = UPPER(?))
     LIMIT 1`,
  )
    .bind(rawCode, rawCode)
    .all<{
      account_id: string;
      role: string;
      student_id: string | null;
      password_salt: string;
      password_hash: string;
      iterations: number | null;
      disabled: number;
    }>();
  const cred = credRes.results?.[0];
  if (!cred || Boolean(cred.disabled) || !cred.student_id) return deny();

  const valid = await verifyPbkdf2Password(
    password,
    cred.password_salt,
    cred.password_hash,
    typeof cred.iterations === 'number' && cred.iterations >= 10000 ? cred.iterations : 100000,
  );
  if (!valid) return deny();

  const studentRowRes = await env.DB.prepare(
    `SELECT payload_json, deleted_at FROM sync_records WHERE collection = 'students' AND record_id = ? LIMIT 1`,
  )
    .bind(cred.student_id.trim())
    .all<{payload_json: string; deleted_at: string | null}>();
  const studentRow = studentRowRes.results?.[0];
  if (!studentRow || studentRow.deleted_at) return deny();
  let studentFolderId = '';
  try {
    const st = JSON.parse(studentRow.payload_json) as Record<string, unknown>;
    if (st.deletedAt) return deny();
    studentFolderId = typeof st.folderId === 'string' ? st.folderId : '';
  } catch {
    return deny();
  }
  if (!studentFolderId) return deny();

  await ensurePart3Tables(env);
  const matRes = await env.DB.prepare(
    `SELECT section_id, attachment_r2_key, attachment_name, attachment_mime
     FROM section_materials
     WHERE material_id = ? AND deleted_at IS NULL
     LIMIT 1`,
  )
    .bind(materialId)
    .all<{
      section_id: string;
      attachment_r2_key: string | null;
      attachment_name: string | null;
      attachment_mime: string | null;
    }>();
  const mat = matRes.results?.[0];
  if (!mat || !mat.attachment_r2_key || mat.section_id !== studentFolderId) {
    return jsonResponse({ok: false, error: 'Attachment not found.'}, 404, publicCors);
  }
  if (!mat.attachment_r2_key.startsWith('sectionMaterials/')) {
    return jsonResponse({ok: false, error: 'Forbidden'}, 403, publicCors);
  }

  const obj = await env.MEDIA.get(`media/${mat.attachment_r2_key}`);
  if (!obj) {
    return jsonResponse({ok: false, error: 'Attachment unavailable.'}, 404, publicCors);
  }
  const safeName = (mat.attachment_name || 'attachment').replace(/[^\w.\- ]+/g, '_');
  const mime =
    mat.attachment_mime && ALLOWED_MATERIAL_MIMES.has(mat.attachment_mime)
      ? mat.attachment_mime
      : obj.httpMetadata?.contentType || 'application/octet-stream';

  return new Response(obj.body, {
    status: 200,
    headers: {
      ...publicCors,
      'Content-Type': mime,
      'Content-Disposition': `attachment; filename="${safeName}"`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    },
  });
}

async function handleGetAdminMaterials(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  await ensurePart3Tables(env);
  const url = new URL(request.url);
  const sectionId = (url.searchParams.get('sectionId') || '').trim();
  const authorAccountId = (url.searchParams.get('authorAccountId') || '').trim();

  let query = `SELECT * FROM section_materials WHERE deleted_at IS NULL`;
  const binds: string[] = [];
  if (sectionId) {
    query += ` AND section_id = ?`;
    binds.push(sectionId);
  }
  if (authorAccountId) {
    query += ` AND author_account_id = ?`;
    binds.push(authorAccountId);
  }
  query += ` ORDER BY updated_at DESC LIMIT 200`;

  const stmt = binds.length > 0 ? env.DB.prepare(query).bind(...binds) : env.DB.prepare(query);
  const res = await stmt.all<SectionMaterialRow>();
  const items = (res.results || []).map((r) => ({
    materialId: r.material_id,
    batchId: r.batch_id || undefined,
    sectionId: r.section_id,
    subjectId: r.subject_id || undefined,
    authorAccountId: r.author_account_id,
    authorName: r.author_name,
    authorRole: r.author_role,
    category: r.category,
    title: r.title,
    bodyText: r.body_text,
    dueDateEc: r.due_date_ec || undefined,
    dueDateGc: r.due_date_gc || undefined,
    attachmentR2Key: r.attachment_r2_key || undefined,
    attachmentName: r.attachment_name || undefined,
    attachmentMime: r.attachment_mime || undefined,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
  return jsonResponse({ok: true, materials: items}, 200, corsHeaders);
}

async function handlePostAdminMaterial(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
  ctx?: ExecutionContext,
): Promise<Response> {
  await ensurePart3Tables(env);
  const contentType = (request.headers.get('Content-Type') || '').toLowerCase();
  let meta: Record<string, unknown> = {};
  let attachmentBytes: Uint8Array | null = null;
  let attachmentName: string | null = null;
  let attachmentMime: string | null = null;

  if (contentType.includes('multipart/form-data')) {
    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return jsonResponse({ok: false, error: 'Invalid multipart upload.'}, 400, corsHeaders);
    }
    const rawMeta = formData.get('metadata');
    if (typeof rawMeta === 'string' && rawMeta.trim()) {
      try {
        meta = JSON.parse(rawMeta) as Record<string, unknown>;
      } catch {
        return jsonResponse({ok: false, error: 'Invalid metadata JSON.'}, 400, corsHeaders);
      }
    }
    const filePart = formData.get('attachment');
    if (filePart && typeof filePart !== 'string') {
      const f = filePart as File;
      const fMime = (f.type || '').toLowerCase();
      if (!ALLOWED_MATERIAL_MIMES.has(fMime)) {
        return jsonResponse(
          {ok: false, error: 'Unsupported attachment type. Use PDF, PNG, JPEG, WebP, or DOCX.'},
          400,
          corsHeaders,
        );
      }
      if (f.size > MAX_MATERIAL_BYTES) {
        return jsonResponse(
          {ok: false, error: 'Attachment exceeds the 4.5 MB limit.'},
          413,
          corsHeaders,
        );
      }
      attachmentBytes = new Uint8Array(await f.arrayBuffer());
      attachmentName = (f.name || 'attachment').trim().slice(0, 140);
      if (fMime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
        const isZip =
          attachmentBytes.byteLength >= 4 &&
          attachmentBytes[0] === 0x50 &&
          attachmentBytes[1] === 0x4b &&
          attachmentBytes[2] === 0x03 &&
          attachmentBytes[3] === 0x04;
        if (!isZip) {
          return jsonResponse(
            {ok: false, error: 'Invalid DOCX file signature.'},
            400,
            corsHeaders,
          );
        }
        attachmentMime = fMime;
      } else {
        const verified = verifySafeBinaryUpload(attachmentBytes, PUBLIC_TRANSCRIPT_TYPES);
        if (!verified.ok) {
          return jsonResponse(
            {
              ok: false,
              error:
                verified.reason === 'unsafe_pdf'
                  ? 'Unsafe PDF containing active scripts or launch actions is blocked.'
                  : 'Invalid attachment file signature.',
            },
            400,
            corsHeaders,
          );
        }
        attachmentMime = verified.contentType;
      }
    }
  } else {
    try {
      meta = (await request.json()) as Record<string, unknown>;
    } catch {
      return jsonResponse({ok: false, error: 'Invalid JSON body.'}, 400, corsHeaders);
    }
  }

  const authorAccountId = typeof meta.authorAccountId === 'string' ? meta.authorAccountId.trim() : '';
  const authorName = typeof meta.authorName === 'string' ? meta.authorName.trim().slice(0, 120) : 'Staff';
  const authorRole = meta.authorRole === 'Teacher' ? 'Teacher' : 'Admin';
  const teacherId = typeof meta.teacherId === 'string' ? meta.teacherId.trim() : '';
  const categoryRaw = typeof meta.category === 'string' ? meta.category.trim().toUpperCase() : 'SHORT_NOTE';
  const category = ALLOWED_MATERIAL_CATEGORIES.has(categoryRaw)
    ? (categoryRaw as 'SHORT_NOTE' | 'WORKSHEET' | 'ASSIGNMENT' | 'ANNOUNCEMENT')
    : null;
  const title = typeof meta.title === 'string' ? meta.title.trim().slice(0, 160) : '';
  const bodyText = typeof meta.bodyText === 'string' ? meta.bodyText.trim().slice(0, 6000) : '';
  const subjectId = typeof meta.subjectId === 'string' && meta.subjectId.trim() ? meta.subjectId.trim() : null;
  const dueDateEc = typeof meta.dueDateEc === 'string' && meta.dueDateEc.trim() ? meta.dueDateEc.trim().slice(0, 40) : null;
  const dueDateGc = typeof meta.dueDateGc === 'string' && meta.dueDateGc.trim() ? meta.dueDateGc.trim().slice(0, 20) : null;
  const sectionIds = Array.isArray(meta.sectionIds)
    ? Array.from(
        new Set(
          meta.sectionIds.filter(
            (s): s is string => typeof s === 'string' && /^[A-Za-z0-9_-]{2,48}$/.test(s.trim()),
          ).map((s) => s.trim()),
        ),
      )
    : [];

  if (!authorAccountId || !category || !title || !bodyText || sectionIds.length === 0) {
    return jsonResponse(
      {ok: false, error: 'Title, content, category, author, and at least one section are required.'},
      400,
      corsHeaders,
    );
  }

  // Enforce strict RBAC scoping for Teacher callers against D1 teacher record
  if (authorRole === 'Teacher') {
    if (!teacherId) {
      return jsonResponse({ok: false, error: 'Teacher identity required.'}, 403, corsHeaders);
    }
    const tRes = await env.DB.prepare(
      `SELECT payload_json FROM sync_records WHERE collection = 'teachers' AND record_id = ? AND deleted_at IS NULL LIMIT 1`,
    )
      .bind(teacherId)
      .all<{payload_json: string}>();
    const tRow = tRes.results?.[0];
    if (!tRow) {
      return jsonResponse({ok: false, error: 'Teacher record not found.'}, 403, corsHeaders);
    }
    let teacher: Record<string, unknown> = {};
    try {
      teacher = JSON.parse(tRow.payload_json) as Record<string, unknown>;
    } catch {
      return jsonResponse({ok: false, error: 'Invalid teacher record.'}, 403, corsHeaders);
    }
    const assignedFolders = new Set(
      Array.isArray(teacher.assignedFolderIds)
        ? teacher.assignedFolderIds.filter((x): x is string => typeof x === 'string')
        : [],
    );
    const homeroomId =
      typeof teacher.homeroomFolderId === 'string' ? teacher.homeroomFolderId.trim() : '';
    if (homeroomId) assignedFolders.add(homeroomId);
    const assignedSubjects = new Set(
      Array.isArray(teacher.subjects)
        ? teacher.subjects.filter((x): x is string => typeof x === 'string')
        : [],
    );
    const pairSet = new Set(
      Array.isArray(teacher.subjectSectionPairs)
        ? teacher.subjectSectionPairs.filter((x): x is string => typeof x === 'string')
        : [],
    );

    for (const sec of sectionIds) {
      if (!assignedFolders.has(sec)) {
        return jsonResponse(
          {ok: false, error: `You are not assigned to section ${sec}.`},
          403,
          corsHeaders,
        );
      }
      if (subjectId) {
        if (!assignedSubjects.has(subjectId)) {
          return jsonResponse(
            {ok: false, error: 'You are not assigned to teach that subject.'},
            403,
            corsHeaders,
          );
        }
        if (pairSet.size > 0 && !pairSet.has(`${subjectId}::${sec}`)) {
          return jsonResponse(
            {ok: false, error: `You are not assigned to teach that subject in ${sec}.`},
            403,
            corsHeaders,
          );
        }
      } else if (sec !== homeroomId && category === 'ANNOUNCEMENT') {
        // Non-homeroom subject notice allowed only inside assigned sections
        if (!assignedFolders.has(sec)) {
          return jsonResponse({ok: false, error: 'Forbidden section notice.'}, 403, corsHeaders);
        }
      }
    }
  }

  const now = new Date().toISOString();
  const batchId = `MAT-${Date.now()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
  let attachmentR2Key: string | null = null;

  if (attachmentBytes && attachmentMime) {
    attachmentR2Key = `sectionMaterials/${batchId}`;
    await env.MEDIA.put(`media/${attachmentR2Key}`, attachmentBytes, {
      httpMetadata: {contentType: attachmentMime},
    });
  }

  const stmts: D1PreparedStatement[] = [];
  const createdIds: string[] = [];
  for (let i = 0; i < sectionIds.length; i += 1) {
    const matId = sectionIds.length === 1 ? batchId : `${batchId}-${i + 1}`;
    createdIds.push(matId);
    stmts.push(
      env.DB.prepare(
        `INSERT INTO section_materials (
          material_id, batch_id, section_id, subject_id,
          author_account_id, author_name, author_role, category,
          title, body_text, due_date_ec, due_date_gc,
          attachment_r2_key, attachment_name, attachment_mime,
          created_at, updated_at, deleted_at, purge_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL)`,
      ).bind(
        matId,
        batchId,
        sectionIds[i],
        subjectId,
        authorAccountId,
        authorName,
        authorRole,
        category,
        title,
        bodyText,
        dueDateEc,
        dueDateGc,
        attachmentR2Key,
        attachmentName,
        attachmentMime,
        now,
        now,
      ),
    );
  }

  await runBatchChunked(env.DB, stmts);
  const pushMatTask = pushSectionMaterialTelegramAlerts(env, {
    sectionIds,
    category,
    title,
    authorName,
    dueDateEc,
  }).catch(() => {});
  if (ctx) ctx.waitUntil(pushMatTask);

  return jsonResponse(
    {ok: true, batchId, materialIds: createdIds, attachmentR2Key},
    200,
    corsHeaders,
  );
}

async function handleDeleteAdminMaterial(
  materialId: string,
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  await ensurePart3Tables(env);
  if (!/^[A-Za-z0-9_-]{4,80}$/.test(materialId)) {
    return jsonResponse({ok: false, error: 'Invalid material ID.'}, 400, corsHeaders);
  }
  const now = new Date();
  const deletedAt = now.toISOString();
  const purgeAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();
  await env.DB.prepare(
    `UPDATE section_materials
     SET deleted_at = ?, purge_at = ?, updated_at = ?
     WHERE material_id = ?`,
  )
    .bind(deletedAt, purgeAt, deletedAt, materialId)
    .run();
  return jsonResponse({ok: true, materialId, deletedAt, purgeAt}, 200, corsHeaders);
}

async function handleGetAdminAnnouncements(
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  await ensurePart3Tables(env);
  const res = await env.DB.prepare(
    `SELECT * FROM admin_announcements WHERE deleted_at IS NULL ORDER BY updated_at DESC LIMIT 100`,
  ).all<AdminAnnouncementRow>();
  const items = (res.results || []).map((r) => ({
    announcementId: r.announcement_id,
    authorAccountId: r.author_account_id,
    authorName: r.author_name,
    audienceGroup: r.audience_group,
    staffScope: r.staff_scope || undefined,
    targetTeacherIds: safeParseStringArray(r.target_teacher_ids_json),
    studentScope: r.student_scope || undefined,
    targetSectionIds: safeParseStringArray(r.target_section_ids_json),
    targetStudentIds: safeParseStringArray(r.target_student_ids_json),
    priority: r.priority || 'NORMAL',
    title: r.title,
    bodyText: r.body_text,
    channelsSent: safeParseStringArray(r.channels_sent_json),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
  return jsonResponse({ok: true, announcements: items}, 200, corsHeaders);
}

async function handlePostAdminAnnouncement(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
  ctx?: ExecutionContext,
): Promise<Response> {
  await ensurePart3Tables(env);
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonResponse({ok: false, error: 'Invalid JSON body.'}, 400, corsHeaders);
  }

  const authorAccountId = typeof body.authorAccountId === 'string' ? body.authorAccountId.trim() : 'ADMIN';
  const authorName = typeof body.authorName === 'string' ? body.authorName.trim().slice(0, 120) : 'Administration';
  const audienceGroupRaw = typeof body.audienceGroup === 'string' ? body.audienceGroup.toUpperCase() : 'STAFF';
  const audienceGroup =
    audienceGroupRaw === 'STUDENTS' || audienceGroupRaw === 'BOTH' ? audienceGroupRaw : 'STAFF';
  const staffScope = typeof body.staffScope === 'string' ? body.staffScope.toUpperCase().slice(0, 40) : null;
  const studentScope = typeof body.studentScope === 'string' ? body.studentScope.toUpperCase().slice(0, 40) : null;
  const targetTeacherIds = Array.isArray(body.targetTeacherIds)
    ? body.targetTeacherIds.filter((x): x is string => typeof x === 'string')
    : [];
  const targetSectionIds = Array.isArray(body.targetSectionIds)
    ? body.targetSectionIds.filter((x): x is string => typeof x === 'string')
    : [];
  const targetStudentIds = Array.isArray(body.targetStudentIds)
    ? body.targetStudentIds.filter((x): x is string => typeof x === 'string')
    : [];
  const priority = body.priority === 'URGENT' ? 'URGENT' : 'NORMAL';
  const title = typeof body.title === 'string' ? body.title.trim().slice(0, 160) : '';
  const bodyText = typeof body.bodyText === 'string' ? body.bodyText.trim().slice(0, 4000) : '';
  const requestedChannels = Array.isArray(body.channels)
    ? body.channels.filter((x): x is string => typeof x === 'string').map((s) => s.toUpperCase())
    : ['PORTAL'];

  if (!title || !bodyText) {
    return jsonResponse({ok: false, error: 'Title and message are required.'}, 400, corsHeaders);
  }

  const now = new Date().toISOString();
  const announcementId = `ANN-${Date.now()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
  const channelsSent: string[] = ['PORTAL'];
  const dispatchNotes: string[] = [];

  // Mass Telegram Bot broadcast to every matching linked personal inbox (+ optional school channels)
  if (requestedChannels.includes('TELEGRAM')) {
    const botToken = env.TELEGRAM_BOT_TOKEN?.trim() || '';
    if (!botToken) {
      dispatchNotes.push('⚠️ Telegram Bot token is not configured on the server.');
    } else {
      const linkedDeliveredCount = await pushLinkedAnnouncementTelegramAlerts(env, {
        audienceGroup,
        staffScope,
        targetTeacherIds,
        studentScope,
        targetSectionIds,
        targetStudentIds,
        priority,
        title,
        bodyText,
      }).catch(() => 0);

      const channelIds: string[] = [];
      if ((audienceGroup === 'STAFF' || audienceGroup === 'BOTH') && env.TELEGRAM_STAFF_CHAT_ID?.trim()) {
        channelIds.push(env.TELEGRAM_STAFF_CHAT_ID.trim());
      }
      if ((audienceGroup === 'STUDENTS' || audienceGroup === 'BOTH') && env.TELEGRAM_STUDENT_CHAT_ID?.trim()) {
        channelIds.push(env.TELEGRAM_STUDENT_CHAT_ID.trim());
      }
      const uniqueChannels = Array.from(new Set(channelIds));
      const tgText = `${priority === 'URGENT' ? '🚨 URGENT' : '📢 SCHOOL NOTICE'}\n${title}\n\n${bodyText}\n\n— Biftu Bari Secondary School`;
      let channelSentCount = 0;
      for (const chatId of uniqueChannels) {
        try {
          const tgRes = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({chat_id: chatId, text: tgText}),
          });
          if (tgRes.ok) channelSentCount += 1;
        } catch {
          // non-fatal
        }
      }

      if (linkedDeliveredCount > 0 || channelSentCount > 0) {
        channelsSent.push('TELEGRAM');
        if (linkedDeliveredCount > 0 && channelSentCount > 0) {
          dispatchNotes.push(
            `✅ Telegram Bot: Delivered to ${linkedDeliveredCount} linked inbox(es) + ${channelSentCount} school channel(s).`,
          );
        } else if (linkedDeliveredCount > 0) {
          dispatchNotes.push(
            `✅ Telegram Bot: Delivered to ${linkedDeliveredCount} linked inbox(es).`,
          );
        } else {
          dispatchNotes.push(
            `✅ Telegram Bot: Delivered to ${channelSentCount} school channel(s).`,
          );
        }
      } else {
        dispatchNotes.push(
          'ℹ️ Telegram Bot: No linked Telegram accounts matched this audience yet.',
        );
      }
    }
  }

  // Optional SMS gateway dispatch via Worker secrets
  if (requestedChannels.includes('SMS') && env.SMS_GATEWAY_URL?.trim()) {
    const smsRecipients = Array.isArray(body.smsRecipients)
      ? body.smsRecipients.filter((x): x is string => typeof x === 'string' && x.replace(/\D/g, '').length >= 9)
      : [];
    if (smsRecipients.length > 0) {
      try {
        const smsHeaders: Record<string, string> = {'Content-Type': 'application/json'};
        if (env.SMS_GATEWAY_TOKEN?.trim()) {
          smsHeaders['Authorization'] = `Bearer ${env.SMS_GATEWAY_TOKEN.trim()}`;
        }
        const smsRes = await fetch(env.SMS_GATEWAY_URL.trim(), {
          method: 'POST',
          headers: smsHeaders,
          body: JSON.stringify({
            to: smsRecipients,
            message: `${title}: ${bodyText}`.slice(0, 480),
          }),
        });
        if (smsRes.ok) channelsSent.push('SMS');
        else dispatchNotes.push(`SMS gateway responded HTTP ${smsRes.status}.`);
      } catch {
        dispatchNotes.push('SMS gateway unreachable — use native SMS handoff.');
      }
    } else {
      dispatchNotes.push('No SMS phone recipients supplied.');
    }
  }

  await env.DB.prepare(
    `INSERT INTO admin_announcements (
      announcement_id, author_account_id, author_name,
      audience_group, staff_scope, target_teacher_ids_json,
      student_scope, target_section_ids_json, target_student_ids_json,
      priority, title, body_text, channels_sent_json,
      created_at, updated_at, deleted_at, purge_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL)`,
  )
    .bind(
      announcementId,
      authorAccountId,
      authorName,
      audienceGroup,
      staffScope,
      JSON.stringify(targetTeacherIds),
      studentScope,
      JSON.stringify(targetSectionIds),
      JSON.stringify(targetStudentIds),
      priority,
      title,
      bodyText,
      JSON.stringify(channelsSent),
      now,
      now,
    )
    .run();

  return jsonResponse(
    {
      ok: true,
      announcementId,
      channelsSent,
      dispatchNotes,
      createdAt: now,
    },
    200,
    corsHeaders,
  );
}

async function handleDeleteAdminAnnouncement(
  announcementId: string,
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  await ensurePart3Tables(env);
  if (!/^[A-Za-z0-9_-]{4,80}$/.test(announcementId)) {
    return jsonResponse({ok: false, error: 'Invalid announcement ID.'}, 400, corsHeaders);
  }
  const now = new Date();
  const deletedAt = now.toISOString();
  const purgeAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();
  await env.DB.prepare(
    `UPDATE admin_announcements
     SET deleted_at = ?, purge_at = ?, updated_at = ?
     WHERE announcement_id = ?`,
  )
    .bind(deletedAt, purgeAt, deletedAt, announcementId)
    .run();
  return jsonResponse({ok: true, announcementId, deletedAt, purgeAt}, 200, corsHeaders);
}

async function handleGetStaffAnnouncements(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  await ensurePart3Tables(env);
  const url = new URL(request.url);
  const teacherId = (url.searchParams.get('teacherId') || '').trim();
  let isHomeroom = false;
  if (teacherId) {
    try {
      const tRes = await env.DB.prepare(
        `SELECT payload_json FROM sync_records WHERE collection = 'teachers' AND record_id = ? AND deleted_at IS NULL LIMIT 1`,
      )
        .bind(teacherId)
        .all<{payload_json: string}>();
      const row = tRes.results?.[0];
      if (row) {
        const t = JSON.parse(row.payload_json) as Record<string, unknown>;
        isHomeroom = typeof t.homeroomFolderId === 'string' && t.homeroomFolderId.trim().length > 0;
      }
    } catch {
      isHomeroom = false;
    }
  }

  const res = await env.DB.prepare(
    `SELECT * FROM admin_announcements
     WHERE deleted_at IS NULL AND audience_group IN ('STAFF', 'BOTH')
     ORDER BY updated_at DESC
     LIMIT 60`,
  ).all<AdminAnnouncementRow>();

  const announcements = (res.results || [])
    .filter((row) => {
      if (!teacherId) return true;
      const scope = (row.staff_scope || 'ALL_STAFF').toUpperCase();
      if (scope === 'ALL_STAFF' || scope === 'ALL_TEACHERS') return true;
      if (scope === 'HOMEROOM_ONLY') return isHomeroom;
      if (scope === 'SELECTED_STAFF') {
        const ids = safeParseStringArray(row.target_teacher_ids_json);
        return ids.some((id) => id.trim().toUpperCase() === teacherId.toUpperCase());
      }
      return false;
    })
    .map((r) => ({
      announcementId: r.announcement_id,
      authorName: r.author_name,
      priority: r.priority || 'NORMAL',
      title: r.title,
      bodyText: r.body_text,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));

  return jsonResponse({ok: true, announcements}, 200, corsHeaders);
}

async function handleGetPublicVerify(
  request: Request,
  env: Env,
): Promise<Response> {
  const publicCors = buildPublicVerifyCorsHeaders();
  const verifyLimit = await checkPublicSlidingWindowRateLimit(request, 'public-verify', 20, 60_000);
  if (!verifyLimit.allowed) {
    return buildPublicRateLimitResponse(verifyLimit.retryAfterSeconds, publicCors, {
      ok: false,
      verified: false,
      exists: false,
    });
  }
  const url = new URL(request.url);
  const id = (url.searchParams.get('id') || '').trim();
  if (!/^[A-Za-z0-9_-]{3,64}$/.test(id)) {
    return jsonResponse(
      {ok: false, verified: false, exists: false, id, status: 'Invalid', cardStatus: 'Revoked'},
      400,
      publicCors,
    );
  }

  const [personRes, settingsRes] = await Promise.all([
    env.DB.prepare(
      `SELECT collection, record_id, payload_json, updated_at, deleted_at
       FROM sync_records
       WHERE collection IN (?, ?) AND record_id = ?
       LIMIT 1`,
    )
      .bind('students', 'teachers', id)
      .all<SyncRecordRow>(),
    env.DB.prepare(
      `SELECT payload_json
       FROM sync_records
       WHERE collection = ? AND deleted_at IS NULL
       ORDER BY updated_at DESC
       LIMIT 1`,
    )
      .bind('settings')
      .all<{payload_json: string}>(),
  ]);

  let demoDataPurgedAt: string | null = null;
  const rawSettingsJson = settingsRes.results?.[0]?.payload_json;
  if (rawSettingsJson) {
    try {
      const parsedSettings = JSON.parse(rawSettingsJson) as {
        demoDataPurgedAt?: unknown;
      };
      if (
        typeof parsedSettings?.demoDataPurgedAt === 'string' &&
        parsedSettings.demoDataPurgedAt.trim() &&
        !Number.isNaN(Date.parse(parsedSettings.demoDataPurgedAt))
      ) {
        demoDataPurgedAt = new Date(parsedSettings.demoDataPurgedAt).toISOString();
      }
    } catch {
      demoDataPurgedAt = null;
    }
  }

  const row = personRes.results?.[0];
  if (!row) {
    return jsonResponse(
      {
        ok: true,
        verified: false,
        exists: false,
        id,
        status: 'NotFound',
        cardStatus: 'Revoked',
        ...(demoDataPurgedAt ? {demoDataPurgedAt} : {}),
      },
      200,
      publicCors,
    );
  }

  let parsedPayload: Record<string, unknown> = {};
  try {
    const candidate = JSON.parse(row.payload_json) as unknown;
    if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
      parsedPayload = candidate as Record<string, unknown>;
    }
  } catch {
    parsedPayload = {};
  }

  const isDeleted = Boolean(row.deleted_at || parsedPayload.deletedAt);
  if (isDeleted) {
    return jsonResponse(
      {
        ok: true,
        verified: false,
        exists: false,
        id,
        status: 'Deleted',
        cardStatus: 'Revoked',
        ...(demoDataPurgedAt ? {demoDataPurgedAt} : {}),
      },
      200,
      publicCors,
    );
  }

  let status = 'Active';
  if (
    row.collection === 'teachers' &&
    parsedPayload.employmentStatus === 'Transferred Out'
  ) {
    status = 'Transferred';
  } else if (
    parsedPayload.registrationStatus === 'Transferred' ||
    parsedPayload.registrationStatus === 'Withdrawn' ||
    parsedPayload.registrationStatus === 'Graduated' ||
    parsedPayload.registrationStatus === 'Active'
  ) {
    status = parsedPayload.registrationStatus;
  }

  const cardStatus =
    parsedPayload.cardStatus === 'Revoked' ||
    parsedPayload.cardStatus === 'Expired' ||
    parsedPayload.cardStatus === 'Active'
      ? parsedPayload.cardStatus
      : 'Active';

  const cardIssuedEpoch =
    typeof parsedPayload.cardIssuedEpoch === 'number' &&
    Number.isFinite(parsedPayload.cardIssuedEpoch)
      ? parsedPayload.cardIssuedEpoch
      : null;

  const cardVersion =
    typeof parsedPayload.cardVersion === 'number' &&
    Number.isFinite(parsedPayload.cardVersion) &&
    parsedPayload.cardVersion >= 1
      ? Math.floor(parsedPayload.cardVersion)
      : 1;

  const cardIssuedAt =
    typeof parsedPayload.cardIssuedAt === 'string' && parsedPayload.cardIssuedAt.trim()
      ? parsedPayload.cardIssuedAt.trim()
      : null;

  const isStudent = row.collection === 'students';
  const role: 'Student' | 'Teacher' = isStudent ? 'Student' : 'Teacher';
  const fullName =
    typeof parsedPayload.fullName === 'string' && parsedPayload.fullName.trim()
      ? parsedPayload.fullName.trim()
      : id;

  const gradeOrTitle = isStudent
    ? `Grade ${parsedPayload.grade ?? ''}${parsedPayload.section ?? ''}${parsedPayload.stream ? ` • ${parsedPayload.stream}` : ''}`.trim()
    : typeof parsedPayload.assignedRole === 'string' && parsedPayload.assignedRole.trim()
      ? parsedPayload.assignedRole.trim()
      : 'Faculty';

  const section = isStudent
    ? typeof parsedPayload.folderId === 'string'
      ? parsedPayload.folderId
      : `${parsedPayload.grade ?? ''}${parsedPayload.section ?? ''}`
    : typeof parsedPayload.homeroomFolderId === 'string'
      ? parsedPayload.homeroomFolderId
      : '';

  const verified = status === 'Active' && cardStatus === 'Active';
  const hasOebStuCode =
    isStudent &&
    typeof parsedPayload.oebStuCode === 'string' &&
    /^\d{4,20}$/.test(parsedPayload.oebStuCode.trim());

  return jsonResponse(
    {
      ok: true,
      verified,
      exists: true,
      id,
      role,
      fullName,
      gradeOrTitle,
      section,
      status,
      cardStatus,
      cardVersion,
      ...(isStudent ? {hasOebStuCode} : {}),
      ...(cardIssuedAt ? {cardIssuedAt} : {}),
      ...(cardIssuedEpoch !== null ? {cardIssuedEpoch} : {}),
      ...(demoDataPurgedAt ? {demoDataPurgedAt} : {}),
    },
    200,
    publicCors,
  );
}

async function handleGetPublicLogoMeta(env: Env): Promise<Response> {
  const publicCors = buildPublicVerifyCorsHeaders();
  const [head, settingsRes] = await Promise.all([
    env.MEDIA.head('media/schoolLogo'),
    env.DB.prepare(
      `SELECT payload_json, updated_at
       FROM sync_records
       WHERE collection = ? AND deleted_at IS NULL
       ORDER BY updated_at DESC
       LIMIT 1`,
    )
      .bind('settings')
      .all<{payload_json: string; updated_at: string}>(),
  ]);

  let logoUpdatedAt: string | null = head?.customMetadata?.updatedAt || head?.uploaded?.toISOString() || null;
  const rawSettings = settingsRes.results?.[0]?.payload_json;
  if (rawSettings) {
    try {
      const parsed = JSON.parse(rawSettings) as {logoUpdatedAt?: unknown};
      if (typeof parsed?.logoUpdatedAt === 'string' && parsed.logoUpdatedAt.trim()) {
        logoUpdatedAt = parsed.logoUpdatedAt.trim();
      }
    } catch {
      // ignore malformed settings JSON
    }
  }

  return new Response(
    JSON.stringify({
      ok: true,
      hasLogo: Boolean(head),
      logoUpdatedAt,
    }),
    {
      status: 200,
      headers: {
        ...publicCors,
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        'X-Content-Type-Options': 'nosniff',
      },
    },
  );
}

async function handleGetPublicLogo(env: Env): Promise<Response> {
  const publicCors = buildPublicVerifyCorsHeaders();
  const obj = await env.MEDIA.get('media/schoolLogo');
  if (!obj) {
    return jsonResponse({ok: false, error: 'Logo not found'}, 404, publicCors);
  }
  const contentType = obj.httpMetadata?.contentType || 'image/png';
  const headers: Record<string, string> = {
    ...publicCors,
    'Content-Type': contentType,
    ETag: obj.httpEtag,
    'Cache-Control': 'no-cache, no-store, must-revalidate',
    'X-Content-Type-Options': 'nosniff',
  };
  if (contentType === 'image/svg+xml') {
    headers['Content-Security-Policy'] = 'sandbox';
  }
  return new Response(obj.body, {status: 200, headers});
}

async function handleGetPublicSchoolLogo(env: Env): Promise<Response> {
  const publicCors = buildPublicVerifyCorsHeaders();
  const obj =
    (await env.MEDIA.get('media/schoolLogo')) ||
    (await env.MEDIA.get('schoolLogo'));
  if (!obj) {
    const siteOrigin = resolvePublicSiteOrigin(env);
    if (!siteOrigin) {
      return new Response(null, {status: 404, headers: publicCors});
    }
    return new Response(null, {
      status: 302,
      headers: {
        ...publicCors,
        Location: `${siteOrigin}/favicon-192x192.png`,
        'Cache-Control': 'public, max-age=300',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }
  const contentType = obj.httpMetadata?.contentType || 'image/png';
  const headers: Record<string, string> = {
    ...publicCors,
    'Content-Type': contentType,
    ETag: obj.httpEtag,
    'Cache-Control': 'public, max-age=300',
    'X-Content-Type-Options': 'nosniff',
  };
  if (contentType === 'image/svg+xml') {
    headers['Content-Security-Policy'] = 'sandbox';
  }
  return new Response(obj.body, {status: 200, headers});
}

async function handleGetPublicCampusPhotoMeta(env: Env): Promise<Response> {
  const publicCors = buildPublicVerifyCorsHeaders();
  const [head, settingsRes] = await Promise.all([
    env.MEDIA.head('media/campusPhoto'),
    env.DB.prepare(
      `SELECT payload_json, updated_at
       FROM sync_records
       WHERE collection = ? AND deleted_at IS NULL
       ORDER BY updated_at DESC
       LIMIT 1`,
    )
      .bind('settings')
      .all<{payload_json: string; updated_at: string}>(),
  ]);

  let campusPhotoUpdatedAt: string | null =
    head?.customMetadata?.updatedAt || head?.uploaded?.toISOString() || null;
  let campusPhotoOnMobile = false;
  let campusPhotoScrimOpacity = 60;

  const rawSettings = settingsRes.results?.[0]?.payload_json;
  if (rawSettings) {
    try {
      const parsed = JSON.parse(rawSettings) as {
        campusPhotoUpdatedAt?: unknown;
        campusPhotoOnMobile?: unknown;
        campusPhotoScrimOpacity?: unknown;
      };
      if (typeof parsed?.campusPhotoUpdatedAt === 'string' && parsed.campusPhotoUpdatedAt.trim()) {
        campusPhotoUpdatedAt = parsed.campusPhotoUpdatedAt.trim();
      }
      campusPhotoOnMobile = Boolean(parsed?.campusPhotoOnMobile);
      const rawScrim = Number(parsed?.campusPhotoScrimOpacity);
      if (Number.isFinite(rawScrim)) {
        campusPhotoScrimOpacity = Math.max(35, Math.min(85, Math.round(rawScrim)));
      }
    } catch {
      // ignore malformed settings JSON
    }
  }

  return new Response(
    JSON.stringify({
      ok: true,
      hasCampusPhoto: Boolean(head),
      campusPhotoUpdatedAt,
      campusPhotoOnMobile,
      campusPhotoScrimOpacity,
    }),
    {
      status: 200,
      headers: {
        ...publicCors,
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        'X-Content-Type-Options': 'nosniff',
      },
    },
  );
}

async function handleGetPublicCampusPhoto(env: Env): Promise<Response> {
  const publicCors = buildPublicVerifyCorsHeaders();
  const obj =
    (await env.MEDIA.get('media/campusPhoto')) ||
    (await env.MEDIA.get('campusPhoto'));
  if (!obj) {
    return new Response(null, {
      status: 404,
      headers: {
        ...publicCors,
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }
  const contentType = obj.httpMetadata?.contentType || 'image/webp';
  return new Response(obj.body, {
    status: 200,
    headers: {
      ...publicCors,
      'Content-Type': contentType,
      ETag: obj.httpEtag,
      'Cache-Control': 'public, max-age=300',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

type AdmissionStudentType = 'New' | 'Promoted' | 'Repeated';

interface PublicEnrollmentConfigPayload {
  schoolName: string;
  academicYear: string;
  bankName: string;
  accountHolderName: string;
  accountNumber: string;
  paymentInstruction: string;
  fees: Record<AdmissionStudentType, number>;
  newGrade9FeeEtb: number;
  newTransferredFeeEtb: number;
  promotedFeeEtb: number;
  repeatedFeeEtb: number;
  configured: boolean;
}

interface OnlineEnrollmentRow {
  application_code: string;
  student_type: AdmissionStudentType;
  new_admission_subtype?: NewAdmissionSubtype | null;
  expected_fee_etb: number;
  applicant_json: string;
  portal_cred_salt: string | null;
  portal_cred_hash: string | null;
  receipt_r2_key: string;
  transcript_r2_key?: string | null;
  ministry_card_r2_key?: string | null;
  portrait_r2_key: string | null;
  payment_tx_ref?: string | null;
  decision_status: 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED';
  admin_feedback: string;
  assigned_enrollment_id: string | null;
  assigned_grade: number | null;
  assigned_section: string | null;
  submitted_at: string;
  decided_at: string | null;
  updated_at: string;
}

function normalizePhoneComparable(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const digits = raw.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('251') && digits.length >= 12) {
    return `0${digits.slice(3, 12)}`;
  }
  if (digits.length === 9 && (digits.startsWith('9') || digits.startsWith('7'))) {
    return `0${digits}`;
  }
  return digits;
}

function normalizeNameExact(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().toLowerCase().replace(/\s+/g, ' ');
}

export type DuplicateCheckField =
  | 'fullName'
  | 'motherName'
  | 'oebStuCode'
  | 'grade8AdmissionCode'
  | 'fin'
  | 'fan'
  | 'paymentTxRef'
  | 'phone'
  | 'emergencyContactNumber'
  | 'transferCertNo';

export interface DuplicateCheckResult {
  exists: boolean;
  source: 'STUDENT_ROSTER' | 'PENDING_APPLICATION' | null;
  severity: 'BLOCK' | 'WARN' | null;
}

const DUPLICATE_CHECK_ALLOWED_FIELDS = new Set<DuplicateCheckField>([
  'fullName',
  'motherName',
  'oebStuCode',
  'grade8AdmissionCode',
  'fin',
  'fan',
  'paymentTxRef',
  'phone',
  'emergencyContactNumber',
  'transferCertNo',
]);

const DUPLICATE_CHECK_BLOCK_FIELDS = new Set<DuplicateCheckField>([
  'grade8AdmissionCode',
  'oebStuCode',
  'fin',
  'fan',
  'paymentTxRef',
  'transferCertNo',
]);

const ENROLL_FIELD_RATE_WINDOW_MS = 60 * 1000;
const ENROLL_FIELD_RATE_MAX_REQUESTS = 60;
const enrollFieldRateLimitMap = new Map<string, number[]>();

function checkEnrollFieldRateLimit(clientKey: string, nowMs: number): boolean {
  const cutoff = nowMs - ENROLL_FIELD_RATE_WINDOW_MS;
  const existing = enrollFieldRateLimitMap.get(clientKey) || [];
  const recent = existing.filter((t) => t > cutoff);
  if (recent.length >= ENROLL_FIELD_RATE_MAX_REQUESTS) {
    enrollFieldRateLimitMap.set(clientKey, recent);
    return false;
  }
  recent.push(nowMs);
  enrollFieldRateLimitMap.set(clientKey, recent);
  if (enrollFieldRateLimitMap.size > 1000) {
    for (const [k, list] of enrollFieldRateLimitMap.entries()) {
      const kept = list.filter((t) => t > cutoff);
      if (kept.length === 0) enrollFieldRateLimitMap.delete(k);
      else enrollFieldRateLimitMap.set(k, kept);
    }
  }
  return true;
}

export function normalizeFieldForDuplicateCheck(
  field: DuplicateCheckField,
  rawValue: unknown,
): string {
  if (typeof rawValue !== 'string' && typeof rawValue !== 'number') return '';
  const raw = String(rawValue);
  switch (field) {
    case 'fullName':
    case 'motherName':
      return raw
        .replace(/[^\p{L}\p{M}\s]/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .toUpperCase();
    case 'oebStuCode': {
      const cleaned = raw.toUpperCase().replace(/[\s\-_/]+/g, '');
      return cleaned.replace(/^STU/, '');
    }
    case 'grade8AdmissionCode':
    case 'fin':
    case 'fan':
      return raw.replace(/[\s\-_/]+/g, '').replace(/\D/g, '');
    case 'paymentTxRef':
    case 'transferCertNo':
      return raw.toUpperCase().replace(/[\s\-_]+/g, '');
    case 'phone':
    case 'emergencyContactNumber': {
      const digits = raw.replace(/\D/g, '');
      if (!digits) return '';
      if (digits.startsWith('00251') && digits.length >= 14) {
        return digits.slice(5, 14);
      }
      if (digits.startsWith('251') && digits.length >= 12) {
        return digits.slice(3, 12);
      }
      if (digits.startsWith('0') && digits.length === 10) {
        return digits.slice(1);
      }
      if (digits.length === 9) {
        return digits;
      }
      return digits;
    }
    default:
      return raw.trim().toUpperCase();
  }
}

function isDuplicateCheckValueLongEnough(
  field: DuplicateCheckField,
  normalized: string,
): boolean {
  if (!normalized) return false;
  switch (field) {
    case 'fin':
      return normalized.length === 12;
    case 'fan':
      return normalized.length === 16;
    case 'phone':
    case 'emergencyContactNumber':
      return normalized.length === 9;
    case 'grade8AdmissionCode':
    case 'paymentTxRef':
      return normalized.length >= 5;
    case 'oebStuCode':
      return normalized.length >= 4;
    case 'fullName':
    case 'motherName':
    case 'transferCertNo':
      return normalized.length >= 3;
    default:
      return normalized.length >= 3;
  }
}

function extractFieldValueFromRecord(
  obj: Record<string, unknown>,
  field: DuplicateCheckField,
  explicitTxRef?: string | null,
): unknown[] {
  switch (field) {
    case 'fullName':
      return [obj.fullName];
    case 'motherName':
      return [obj.motherName];
    case 'oebStuCode':
      return [obj.oebStuCode, obj.stuCode];
    case 'grade8AdmissionCode':
      return [obj.grade8AdmissionCode];
    case 'fin':
      return [obj.fin];
    case 'fan':
      return [obj.fan];
    case 'paymentTxRef':
      return [explicitTxRef, obj.paymentTxRef, obj.paymentReference];
    case 'phone':
      return [obj.phone, obj.studentPhone];
    case 'emergencyContactNumber':
      return [extractEmergencyNumber(obj)];
    case 'transferCertNo':
      return [obj.transferCertNo];
    default:
      return [];
  }
}

export async function checkEnrollmentFieldDuplicate(
  env: Env,
  field: DuplicateCheckField,
  rawValue: unknown,
  opts?: {excludeEnrollmentId?: string},
): Promise<DuplicateCheckResult> {
  const empty: DuplicateCheckResult = {exists: false, source: null, severity: null};
  if (!DUPLICATE_CHECK_ALLOWED_FIELDS.has(field)) return empty;
  const normalizedTarget = normalizeFieldForDuplicateCheck(field, rawValue);
  if (!isDuplicateCheckValueLongEnough(field, normalizedTarget)) return empty;

  const excludeNorm =
    typeof opts?.excludeEnrollmentId === 'string' && opts.excludeEnrollmentId.trim()
      ? opts.excludeEnrollmentId.trim().toUpperCase()
      : '';
  const severity: 'BLOCK' | 'WARN' = DUPLICATE_CHECK_BLOCK_FIELDS.has(field) ? 'BLOCK' : 'WARN';

  // 1. Check active students in sync_records
  const studentRows = await env.DB.prepare(
    `SELECT record_id, payload_json
     FROM sync_records
     WHERE collection = 'students' AND deleted_at IS NULL`,
  ).all<{record_id: string; payload_json: string}>();

  for (const row of studentRows.results || []) {
    if (excludeNorm && row.record_id.trim().toUpperCase() === excludeNorm) {
      continue;
    }
    let payload: Record<string, unknown>;
    try {
      const parsed = JSON.parse(row.payload_json) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
      payload = parsed as Record<string, unknown>;
    } catch {
      continue;
    }
    if (payload.deletedAt) continue;
    const status = typeof payload.registrationStatus === 'string' ? payload.registrationStatus : 'Active';
    if (status === 'Withdrawn') continue;
    if (excludeNorm) {
      const recEnr = typeof payload.enrollmentNumber === 'string' ? payload.enrollmentNumber.trim().toUpperCase() : '';
      const recId = typeof payload.id === 'string' ? payload.id.trim().toUpperCase() : '';
      if ((recEnr && recEnr === excludeNorm) || (recId && recId === excludeNorm)) {
        continue;
      }
    }

    const candidates = extractFieldValueFromRecord(payload, field);
    for (const cand of candidates) {
      if (cand == null || cand === '') continue;
      if (normalizeFieldForDuplicateCheck(field, cand) === normalizedTarget) {
        return {exists: true, source: 'STUDENT_ROSTER', severity};
      }
    }
  }

  // 2. Check active/pending applications in online_enrollments
  const appRows = await env.DB.prepare(
    `SELECT application_code, assigned_enrollment_id, payment_tx_ref, applicant_json
     FROM online_enrollments
     WHERE decision_status IN ('PENDING_APPROVAL', 'APPROVED')`,
  ).all<{
    application_code: string;
    assigned_enrollment_id: string | null;
    payment_tx_ref: string | null;
    applicant_json: string;
  }>();

  for (const row of appRows.results || []) {
    if (excludeNorm) {
      if (row.application_code && row.application_code.trim().toUpperCase() === excludeNorm) {
        continue;
      }
      if (
        row.assigned_enrollment_id &&
        row.assigned_enrollment_id.trim().toUpperCase() === excludeNorm
      ) {
        continue;
      }
    }
    let applicant: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(row.applicant_json) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        applicant = parsed as Record<string, unknown>;
      }
    } catch {
      continue;
    }
    if (excludeNorm) {
      const appEnr =
        typeof applicant.enrollmentNumber === 'string'
          ? applicant.enrollmentNumber.trim().toUpperCase()
          : '';
      if (appEnr && appEnr === excludeNorm) continue;
    }

    const candidates = extractFieldValueFromRecord(applicant, field, row.payment_tx_ref);
    for (const cand of candidates) {
      if (cand == null || cand === '') continue;
      if (normalizeFieldForDuplicateCheck(field, cand) === normalizedTarget) {
        return {exists: true, source: 'PENDING_APPLICATION', severity};
      }
    }
  }

  return empty;
}

async function handlePostEnrollCheckField(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  const checkFieldLimit = await checkPublicSlidingWindowRateLimit(
    request,
    'enroll-check-field',
    20,
    60_000,
  );
  if (!checkFieldLimit.allowed) {
    return buildPublicRateLimitResponse(checkFieldLimit.retryAfterSeconds, corsHeaders, {
      exists: false,
      source: null,
      severity: null,
    });
  }
  if (isOversizedContentLength(request, 8192)) {
    return jsonResponse(
      {exists: false, source: null, severity: null, error: 'Payload too large.'},
      413,
      corsHeaders,
    );
  }

  let body: {field?: unknown; value?: unknown; excludeEnrollmentId?: unknown};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse(
      {exists: false, source: null, severity: null, error: 'Invalid JSON.'},
      400,
      corsHeaders,
    );
  }

  const fieldRaw = typeof body.field === 'string' ? body.field.trim() : '';
  if (!DUPLICATE_CHECK_ALLOWED_FIELDS.has(fieldRaw as DuplicateCheckField)) {
    return jsonResponse(
      {exists: false, source: null, severity: null, error: 'Invalid field.'},
      400,
      corsHeaders,
    );
  }

  const rawValue = typeof body.value === 'string' ? body.value.slice(0, 200) : '';
  const excludeEnrollmentId =
    typeof body.excludeEnrollmentId === 'string'
      ? body.excludeEnrollmentId.trim().slice(0, 64)
      : undefined;

  const result = await checkEnrollmentFieldDuplicate(
    env,
    fieldRaw as DuplicateCheckField,
    rawValue,
    excludeEnrollmentId ? {excludeEnrollmentId} : undefined,
  );
  // Strict privacy: return ONLY exists, source, and severity. Never leak record data.
  return jsonResponse(
    {
      exists: result.exists,
      source: result.source,
      severity: result.severity,
    },
    200,
    corsHeaders,
  );
}

function normalizeOebStuCodeStrict(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return '';
  return OEB_STU_CODE_RE.test(trimmed) ? trimmed : null;
}

function normalizeGrade8CodeStrict(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return '';
  return GRADE8_CODE_RE.test(trimmed) ? trimmed : null;
}

function resolveExpectedFeeEtb(
  config: PublicEnrollmentConfigPayload,
  studentType: AdmissionStudentType,
  newAdmissionSubtype?: NewAdmissionSubtype | null,
): number {
  if (studentType === 'New') {
    if (newAdmissionSubtype === 'GRADE_9') {
      return toNonNegativeFee(config.newGrade9FeeEtb);
    }
    if (newAdmissionSubtype === 'TRANSFERRED') {
      return toNonNegativeFee(config.newTransferredFeeEtb);
    }
    return toNonNegativeFee(config.newGrade9FeeEtb || config.fees.New);
  }
  if (studentType === 'Promoted') {
    return toNonNegativeFee(config.promotedFeeEtb);
  }
  return toNonNegativeFee(config.repeatedFeeEtb);
}

async function readPublicEnrollmentConfigFromDb(
  db: D1Database,
): Promise<PublicEnrollmentConfigPayload> {
  const row = await db
    .prepare(
      `SELECT payload_json
       FROM sync_records
       WHERE collection = ? AND deleted_at IS NULL
       ORDER BY CASE WHEN record_id = 'school-settings' THEN 0 ELSE 1 END, updated_at DESC
       LIMIT 1`,
    )
    .bind('settings')
    .first<{payload_json: string}>();

  let schoolName = 'Biftu Bari Secondary School';
  let academicYear = '2019';
  let bankName = '';
  let accountHolderName = '';
  let accountNumber = '';
  let paymentInstruction = '';
  const fees: Record<AdmissionStudentType, number> = {
    New: 0,
    Promoted: 0,
    Repeated: 0,
  };
  let newGrade9FeeEtb = 0;
  let newTransferredFeeEtb = 0;
  let promotedFeeEtb = 0;
  let repeatedFeeEtb = 0;

  if (row?.payload_json) {
    try {
      const parsed = JSON.parse(row.payload_json) as {
        schoolName?: unknown;
        academicYear?: unknown;
        onlineEnrollment?: {
          bankName?: unknown;
          accountHolderName?: unknown;
          accountNumber?: unknown;
          paymentInstruction?: unknown;
          newGrade9FeeEtb?: unknown;
          newTransferredFeeEtb?: unknown;
          promotedFeeEtb?: unknown;
          repeatedFeeEtb?: unknown;
          fees?: {New?: unknown; Promoted?: unknown; Repeated?: unknown};
        };
      };
      if (typeof parsed.schoolName === 'string' && parsed.schoolName.trim()) {
        schoolName = parsed.schoolName.trim().slice(0, 120);
      }
      if (typeof parsed.academicYear === 'string' && parsed.academicYear.trim()) {
        academicYear = parsed.academicYear.trim().slice(0, 20);
      }
      const oe = parsed.onlineEnrollment;
      if (oe && typeof oe === 'object') {
        bankName = sanitizeOptionalText(oe.bankName, 120);
        accountHolderName = sanitizeOptionalText(oe.accountHolderName, 120);
        accountNumber = sanitizeOptionalText(oe.accountNumber, 80);
        paymentInstruction = sanitizeOptionalText(oe.paymentInstruction, 280);
        const legacyNew = toNonNegativeFee(oe.fees?.New);
        const legacyPromoted = toNonNegativeFee(oe.fees?.Promoted);
        const legacyRepeated = toNonNegativeFee(oe.fees?.Repeated);
        newGrade9FeeEtb =
          oe.newGrade9FeeEtb !== undefined && oe.newGrade9FeeEtb !== null && oe.newGrade9FeeEtb !== ''
            ? toNonNegativeFee(oe.newGrade9FeeEtb)
            : legacyNew;
        newTransferredFeeEtb =
          oe.newTransferredFeeEtb !== undefined &&
          oe.newTransferredFeeEtb !== null &&
          oe.newTransferredFeeEtb !== ''
            ? toNonNegativeFee(oe.newTransferredFeeEtb)
            : legacyNew;
        promotedFeeEtb =
          oe.promotedFeeEtb !== undefined && oe.promotedFeeEtb !== null && oe.promotedFeeEtb !== ''
            ? toNonNegativeFee(oe.promotedFeeEtb)
            : legacyPromoted;
        repeatedFeeEtb =
          oe.repeatedFeeEtb !== undefined && oe.repeatedFeeEtb !== null && oe.repeatedFeeEtb !== ''
            ? toNonNegativeFee(oe.repeatedFeeEtb)
            : legacyRepeated;
        fees.New = newGrade9FeeEtb;
        fees.Promoted = promotedFeeEtb;
        fees.Repeated = repeatedFeeEtb;
      }
    } catch {
      // ignore malformed settings JSON
    }
  }

  return {
    schoolName,
    academicYear,
    bankName,
    accountHolderName,
    accountNumber,
    paymentInstruction,
    fees,
    newGrade9FeeEtb,
    newTransferredFeeEtb,
    promotedFeeEtb,
    repeatedFeeEtb,
    configured: Boolean(bankName && accountNumber),
  };
}

async function handleGetPublicEnrollmentConfig(env: Env): Promise<Response> {
  const publicCors = buildPublicVerifyCorsHeaders();
  const config = await readPublicEnrollmentConfigFromDb(env.DB);
  return jsonResponse({ok: true, ...config}, 200, publicCors);
}

function parsePublicImageUpload(
  dataUrl: unknown,
): {contentType: string; bytes: Uint8Array} | null {
  if (typeof dataUrl !== 'string' || !dataUrl.trim()) return null;
  const parsed = parseImageDataUrl(dataUrl);
  if (!parsed) return null;
  if (!PUBLIC_UPLOAD_IMAGE_TYPES.has(parsed.contentType)) return null;
  if (parsed.bytes.byteLength === 0 || parsed.bytes.byteLength > MAX_MEDIA_BYTES) return null;
  return parsed;
}

function hasForbiddenPlaintextKey(obj: Record<string, unknown>): boolean {
  for (const key of FORBIDDEN_PLAINTEXT_KEYS) {
    if (key in obj && obj[key] !== undefined && obj[key] !== null && obj[key] !== '') {
      return true;
    }
  }
  return false;
}

async function generateNextApplicationCode(db: D1Database): Promise<string> {
  const year = String(new Date().getFullYear());
  const prefix = `APP-${year}-`;
  const existing = await db
    .prepare(
      `SELECT application_code
       FROM online_enrollments
       WHERE application_code LIKE ?
       ORDER BY application_code DESC
       LIMIT 1`,
    )
    .bind(`${prefix}%`)
    .first<{application_code: string}>();

  let nextNum = 1;
  if (existing?.application_code) {
    const suffix = existing.application_code.slice(prefix.length);
    const parsedNum = parseInt(suffix, 10);
    if (Number.isFinite(parsedNum) && parsedNum >= 1) {
      nextNum = parsedNum + 1;
    }
  }
  return `${prefix}${String(nextNum).padStart(4, '0')}`;
}

const MAX_PUBLIC_PDF_BYTES = Math.round(2.5 * 1024 * 1024);

function sniffBinaryMediaType(bytes: Uint8Array, allowed: Set<string>): string | null {
  let detected: string | null = null;
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    detected = 'image/png';
  } else if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    detected = 'image/jpeg';
  } else if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    detected = 'image/webp';
  } else if (
    bytes.length >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  ) {
    detected = 'application/pdf';
  }
  return detected && allowed.has(detected) ? detected : null;
}

async function parseMultipartBinaryUpload(
  part: FormDataEntryValue | null,
  allowed: Set<string>,
): Promise<{ok: true; contentType: string; bytes: Uint8Array} | {ok: false; reason: 'invalid' | 'unsafe_pdf'} | null> {
  if (!part || typeof part !== 'object' || !('arrayBuffer' in part)) {
    return null;
  }
  if (typeof part.size === 'number' && (part.size <= 0 || part.size > MAX_MEDIA_BYTES)) {
    return {ok: false, reason: 'invalid'};
  }
  try {
    const bytes = new Uint8Array(await part.arrayBuffer());
    const verified = verifySafeBinaryUpload(bytes, allowed);
    if (!verified.ok) {
      return {ok: false, reason: verified.reason === 'unsafe_pdf' ? 'unsafe_pdf' : 'invalid'};
    }
    const contentType = verified.contentType;
    const limit = contentType === 'application/pdf' ? MAX_PUBLIC_PDF_BYTES : MAX_MEDIA_BYTES;
    if (bytes.byteLength === 0 || bytes.byteLength > limit) {
      return {ok: false, reason: 'invalid'};
    }
    return {ok: true, contentType, bytes};
  } catch {
    return {ok: false, reason: 'invalid'};
  }
}

function parsePublicTranscriptUpload(
  dataUrl: unknown,
): {ok: true; contentType: string; bytes: Uint8Array} | {ok: false; reason: 'invalid' | 'unsafe_pdf'} | null {
  if (typeof dataUrl !== 'string' || !dataUrl.trim()) return null;
  const match = /^data:(image\/[a-zA-Z0-9.+-]+|application\/pdf);base64,([A-Za-z0-9+/=\s]+)$/.exec(
    dataUrl.trim(),
  );
  if (!match) return {ok: false, reason: 'invalid'};
  const declaredType = match[1].toLowerCase();
  if (!PUBLIC_TRANSCRIPT_TYPES.has(declaredType)) return {ok: false, reason: 'invalid'};
  try {
    const bytes = decodeBase64ToBytes(match[2]);
    const verified = verifySafeBinaryUpload(bytes, PUBLIC_TRANSCRIPT_TYPES);
    if (!verified.ok) {
      return {ok: false, reason: verified.reason === 'unsafe_pdf' ? 'unsafe_pdf' : 'invalid'};
    }
    const contentType = verified.contentType;
    const limit = contentType === 'application/pdf' ? MAX_PUBLIC_PDF_BYTES : MAX_MEDIA_BYTES;
    if (bytes.byteLength === 0 || bytes.byteLength > limit) return {ok: false, reason: 'invalid'};
    return {ok: true, contentType, bytes};
  } catch {
    return {ok: false, reason: 'invalid'};
  }
}

async function handlePostPublicEnroll(
  request: Request,
  env: Env,
  ctx?: ExecutionContext,
): Promise<Response> {
  const publicCors = buildPublicVerifyCorsHeaders();
  const enrollSubmitLimit = await checkPublicSlidingWindowRateLimit(
    request,
    'public-enroll-submit',
    10,
    5 * 60_000,
  );
  if (!enrollSubmitLimit.allowed) {
    return buildPublicRateLimitResponse(enrollSubmitLimit.retryAfterSeconds, publicCors, {
      ok: false,
    });
  }
  if (isOversizedContentLength(request, 12 * 1024 * 1024)) {
    return jsonResponse({ok: false, error: 'Upload payload exceeds maximum allowed size.'}, 413, publicCors);
  }
  await ensureSchemaUpgrades(env.DB);
  const contentTypeHeader = (request.headers.get('content-type') || '').toLowerCase();
  const isMultipart = contentTypeHeader.includes('multipart/form-data');

  let body: Record<string, unknown>;
  let multipartReceiptPart: FormDataEntryValue | null = null;
  let multipartTranscriptPart: FormDataEntryValue | null = null;
  let multipartMinistryCardPart: FormDataEntryValue | null = null;
  let multipartPortraitPart: FormDataEntryValue | null = null;
  let multipartTurnstileToken: FormDataEntryValue | null = null;

  if (isMultipart) {
    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return jsonResponse({ok: false, error: 'Invalid multipart upload body.'}, 400, publicCors);
    }
    const metadataRaw = formData.get('metadata');
    if (typeof metadataRaw !== 'string' || !metadataRaw.trim()) {
      return jsonResponse({ok: false, error: 'Missing application metadata.'}, 400, publicCors);
    }
    try {
      const raw = JSON.parse(metadataRaw) as unknown;
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return jsonResponse({ok: false, error: 'Invalid application payload.'}, 400, publicCors);
      }
      body = raw as Record<string, unknown>;
    } catch {
      return jsonResponse({ok: false, error: 'Invalid application metadata JSON.'}, 400, publicCors);
    }
    multipartReceiptPart = formData.get('receipt');
    multipartTranscriptPart = formData.get('transcript');
    multipartMinistryCardPart = formData.get('ministryCard') ?? formData.get('grade8MinistryCard');
    multipartPortraitPart = formData.get('portrait');
    multipartTurnstileToken = formData.get('turnstileToken');
  } else {
    try {
      const raw = (await request.json()) as unknown;
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return jsonResponse({ok: false, error: 'Invalid application payload.'}, 400, publicCors);
      }
      body = raw as Record<string, unknown>;
    } catch {
      return jsonResponse({ok: false, error: 'Invalid JSON request body.'}, 400, publicCors);
    }
  }

  const enrollTurnstileCheck = await verifyTurnstileTokenIfConfigured(
    env,
    multipartTurnstileToken ?? body.turnstileToken,
    request,
  );
  if (!enrollTurnstileCheck.ok) {
    return jsonResponse(
      {ok: false, error: enrollTurnstileCheck.error || 'Security verification failed.'},
      403,
      publicCors,
    );
  }

  if (hasForbiddenPlaintextKey(body)) {
    return jsonResponse(
      {ok: false, error: 'Plaintext passwords must not be sent. Hash client-side first.'},
      400,
      publicCors,
    );
  }

  const rawStudentType = body.studentType;
  const studentType: AdmissionStudentType | null =
    rawStudentType === 'New' || rawStudentType === 'Promoted' || rawStudentType === 'Repeated'
      ? rawStudentType
      : null;
  if (!studentType) {
    return jsonResponse({ok: false, error: 'Please select a valid student type.'}, 400, publicCors);
  }

  const firewallPrecheck = assertCleanEnrollmentPayload(body, {studentType});
  if (!firewallPrecheck.ok) {
    return jsonResponse(
      {ok: false, error: firewallPrecheck.error, field: firewallPrecheck.field},
      400,
      publicCors,
    );
  }

  let newAdmissionSubtype: NewAdmissionSubtype | null = null;
  let applicantProfile: Record<string, unknown>;
  let portrait: {contentType: string; bytes: Uint8Array} | null = null;
  let transcript: {contentType: string; bytes: Uint8Array} | null = null;
  let ministryCard: {contentType: string; bytes: Uint8Array} | null = null;
  let portalCredSalt: string | null = null;
  let portalCredHash: string | null = null;

  const paymentTxRef = normalizePaymentTxRef(body.paymentTxRef || body.paymentReference);

  const receiptPartRes = isMultipart && multipartReceiptPart
    ? await parseMultipartBinaryUpload(multipartReceiptPart, PUBLIC_UPLOAD_IMAGE_TYPES)
    : null;
  const receipt =
    receiptPartRes && receiptPartRes.ok
      ? {contentType: receiptPartRes.contentType, bytes: receiptPartRes.bytes}
      : parsePublicImageUpload(body.receiptDataUrl);
  if (!receipt) {
    return jsonResponse(
      {
        ok: false,
        error: 'A valid payment screenshot/receipt image (PNG, JPEG, or WebP) is required.',
      },
      400,
      publicCors,
    );
  }

  if (studentType === 'Promoted' || studentType === 'Repeated') {
    const rawEnr = sanitizeOptionalText(body.enrollmentNumber, 64).toUpperCase();
    if (!/^ENR-[A-Z0-9-]{3,48}$/.test(rawEnr)) {
      return jsonResponse(
        {ok: false, error: 'A valid existing Enrollment Number (e.g., ENR-2026-0001) is required.'},
        400,
        publicCors,
      );
    }

    const rawOptionalOeb =
      body.oebStuCode !== undefined && body.oebStuCode !== null ? String(body.oebStuCode) : '';
    const validatedOptionalOeb = normalizeOebStuCodeStrict(rawOptionalOeb);
    if (validatedOptionalOeb === null) {
      return jsonResponse(
        {
          ok: false,
          error: 'OEB Student ID (STU Number) must contain digits only (4–20 digits, no letters or STU- prefix).',
        },
        400,
        publicCors,
      );
    }

    const studentRow = await env.DB.prepare(
      `SELECT record_id, payload_json, deleted_at
       FROM sync_records
       WHERE collection = 'students' AND UPPER(record_id) = ?
       LIMIT 1`,
    )
      .bind(rawEnr)
      .first<{record_id: string; payload_json: string; deleted_at: string | null}>();

    if (!studentRow || studentRow.deleted_at) {
      return jsonResponse(
        {ok: false, error: 'No active student record matched that Enrollment Number.'},
        404,
        publicCors,
      );
    }

    let existingPayload: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(studentRow.payload_json) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        existingPayload = parsed as Record<string, unknown>;
      }
    } catch {
      existingPayload = {};
    }

    if (existingPayload.deletedAt) {
      return jsonResponse(
        {ok: false, error: 'No active student record matched that Enrollment Number.'},
        404,
        publicCors,
      );
    }

    const existingGrade = Number(existingPayload.grade);
    const safeGrade =
      Number.isInteger(existingGrade) && existingGrade >= 9 && existingGrade <= 12
        ? existingGrade
        : 9;
    const existingSection =
      sanitizeOptionalText(existingPayload.section, 12).toUpperCase() || 'A';
    const existingStream =
      safeGrade <= 10
        ? 'General'
        : existingPayload.stream === 'Social Science'
          ? 'Social Science'
          : 'Natural Science';
    const existingName =
      sanitizeOptionalText(existingPayload.fullName, 120) || studentRow.record_id;
    const existingGender = existingPayload.gender === 'Female' ? 'Female' : 'Male';
    const existingDob = sanitizeOptionalText(existingPayload.dateOfBirth, 20) || '2010-01-01';
    const existingOeb =
      typeof existingPayload.oebStuCode === 'string' && OEB_STU_CODE_RE.test(existingPayload.oebStuCode.trim())
        ? existingPayload.oebStuCode.trim()
        : '';

    applicantProfile = {
      enrollmentNumber: studentRow.record_id.toUpperCase(),
      fullName: existingName,
      gender: existingGender,
      dateOfBirth: existingDob,
      grade: safeGrade,
      section: existingSection,
      stream: existingStream,
      existingFolderId: sanitizeOptionalText(existingPayload.folderId, 32),
      emergencyContactName: extractEmergencyName(existingPayload),
      emergencyContactNumber: extractEmergencyNumber(existingPayload),
      ...(validatedOptionalOeb || existingOeb ? {oebStuCode: validatedOptionalOeb || existingOeb} : {}),
      paymentTxRef,
    };
  } else {
    const rawSubtype =
      typeof body.newAdmissionSubtype === 'string'
        ? body.newAdmissionSubtype.trim().toUpperCase()
        : '';
    if (rawSubtype === 'GRADE_9' || rawSubtype === 'TRANSFERRED') {
      newAdmissionSubtype = rawSubtype;
    } else if (Number(body.grade) === 9 && !body.previousSchool && !body.lastGrade) {
      newAdmissionSubtype = 'GRADE_9';
    } else if (rawSubtype) {
      return jsonResponse(
        {ok: false, error: 'Select a valid New admission category (Grade 9 or Transferred).'},
        400,
        publicCors,
      );
    } else {
      newAdmissionSubtype = 'TRANSFERRED';
    }

    const fullName = sanitizeOptionalText(body.fullName, 120);
    const gender = body.gender === 'Male' || body.gender === 'Female' ? body.gender : null;
    const dateOfBirth = sanitizeOptionalText(body.dateOfBirth, 20);
    let gradeNum =
      newAdmissionSubtype === 'GRADE_9' ? 9 : Number(body.grade);
    const section = sanitizeOptionalText(body.section, 12).toUpperCase() || 'A';

    if (fullName.length < 2) {
      return jsonResponse({ok: false, error: 'Full name is required.'}, 400, publicCors);
    }
    if (!gender) {
      return jsonResponse({ok: false, error: 'Gender is required.'}, 400, publicCors);
    }
    if (!dateOfBirth || !/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth)) {
      return jsonResponse(
        {ok: false, error: 'Valid Ethiopian date of birth (YYYY-MM-DD) is required.'},
        400,
        publicCors,
      );
    }
    if (!Number.isInteger(gradeNum) || gradeNum < 9 || gradeNum > 12) {
      return jsonResponse({ok: false, error: 'Grade must be between 9 and 12.'}, 400, publicCors);
    }

    const sanitizeAddr = (raw: unknown) => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
      const obj = raw as Record<string, unknown>;
      return {
        region: sanitizeOptionalText(obj.region, 80),
        zone: sanitizeOptionalText(obj.zone, 80),
        woreda: sanitizeOptionalText(obj.woreda, 80),
        town: sanitizeOptionalText(obj.town, 80),
        kebele: sanitizeOptionalText(obj.kebele, 80),
      };
    };

    const addressParts = sanitizeAddr(body.addressParts);
    const addressText = sanitizeOptionalText(body.address, 240);
    const hasAddressParts = Boolean(
      addressParts &&
        (addressParts.region || addressParts.zone || addressParts.woreda || addressParts.kebele),
    );
    if (!addressText && !hasAddressParts) {
      return jsonResponse(
        {ok: false, error: 'Address (Region / Zone / Woreda / Kebele) is required.'},
        400,
        publicCors,
      );
    }

    const emergencyContactName = extractEmergencyName(body);
    const emergencyContactNumber = extractEmergencyNumber(body);
    if (!emergencyContactName) {
      return jsonResponse(
        {ok: false, error: 'Emergency Contact Name is required.'},
        400,
        publicCors,
      );
    }
    if (!emergencyContactNumber || normalizePhoneComparable(emergencyContactNumber).length < 9) {
      return jsonResponse(
        {ok: false, error: 'Valid Emergency Contact Number is required.'},
        400,
        publicCors,
      );
    }

    // Mandatory portrait selfie on ?enroll=1 for all New applicants
    const portraitPartRes = isMultipart && multipartPortraitPart
      ? await parseMultipartBinaryUpload(multipartPortraitPart, PUBLIC_UPLOAD_IMAGE_TYPES)
      : null;
    portrait =
      portraitPartRes && portraitPartRes.ok
        ? {contentType: portraitPartRes.contentType, bytes: portraitPartRes.bytes}
        : parsePublicImageUpload(body.portraitDataUrl);
    if (!portrait) {
      return jsonResponse(
        {
          ok: false,
          error: 'Student Portrait Photo (PNG, JPEG, or WebP) is mandatory for enrollment.',
        },
        400,
        publicCors,
      );
    }

    let validatedOebStuCode = '';
    let validatedGrade8Code = '';
    let previousSchool = '';
    let lastGrade = '';

    if (newAdmissionSubtype === 'GRADE_9') {
      const rawG8 =
        body.grade8AdmissionCode !== undefined && body.grade8AdmissionCode !== null
          ? String(body.grade8AdmissionCode)
          : '';
      const g8Check = normalizeGrade8CodeStrict(rawG8);
      if (!g8Check) {
        return jsonResponse(
          {
            ok: false,
            error:
              'Grade 8 Admission Code must be exactly 7 digits (preserving leading zeros, e.g., 0054391).',
          },
          400,
          publicCors,
        );
      }
      validatedGrade8Code = g8Check;

      const rawOptOeb =
        body.oebStuCode !== undefined && body.oebStuCode !== null ? String(body.oebStuCode) : '';
      const optOebCheck = normalizeOebStuCodeStrict(rawOptOeb);
      if (optOebCheck === null) {
        return jsonResponse(
          {
            ok: false,
            error:
              'OEB Student ID (STU Number) must contain digits only (4–20 digits, no letters or STU- prefix).',
          },
          400,
          publicCors,
        );
      }
      validatedOebStuCode = optOebCheck;

      const ministryRes = isMultipart && multipartMinistryCardPart
        ? await parseMultipartBinaryUpload(multipartMinistryCardPart, PUBLIC_TRANSCRIPT_TYPES)
        : parsePublicTranscriptUpload(body.grade8MinistryCardDataUrl ?? body.ministryCardDataUrl);
      if (!ministryRes || !ministryRes.ok) {
        return jsonResponse(
          {
            ok: false,
            error:
              ministryRes && !ministryRes.ok && ministryRes.reason === 'unsafe_pdf'
                ? 'Unsafe PDF containing active scripts or launch actions (/JavaScript, /JS, /OpenAction, or /Launch) is blocked.'
                : 'Grade 8 Ministry Card / Certificate (PNG, JPEG, WebP, or PDF up to 2.5 MB) is required for New Grade 9 applicants.',
          },
          400,
          publicCors,
        );
      }
      ministryCard = {contentType: ministryRes.contentType, bytes: ministryRes.bytes};

      // Optional transcript if supplied
      const hasOptTranscript =
        isMultipart &&
        multipartTranscriptPart !== null &&
        typeof multipartTranscriptPart === 'object' &&
        'arrayBuffer' in multipartTranscriptPart &&
        multipartTranscriptPart.size > 0;
      if (hasOptTranscript) {
        const optTrRes = await parseMultipartBinaryUpload(multipartTranscriptPart, PUBLIC_TRANSCRIPT_TYPES);
        if (optTrRes && !optTrRes.ok) {
          return jsonResponse(
            {
              ok: false,
              error:
                optTrRes.reason === 'unsafe_pdf'
                  ? 'Unsafe PDF containing active scripts or launch actions is blocked.'
                  : 'Invalid transcript upload format.',
            },
            400,
            publicCors,
          );
        }
        if (optTrRes && optTrRes.ok) {
          transcript = {contentType: optTrRes.contentType, bytes: optTrRes.bytes};
        }
      } else if (body.transcriptDataUrl) {
        const optTrRes = parsePublicTranscriptUpload(body.transcriptDataUrl);
        if (optTrRes && !optTrRes.ok) {
          return jsonResponse(
            {
              ok: false,
              error:
                optTrRes.reason === 'unsafe_pdf'
                  ? 'Unsafe PDF containing active scripts or launch actions is blocked.'
                  : 'Invalid transcript upload format.',
            },
            400,
            publicCors,
          );
        }
        if (optTrRes && optTrRes.ok) {
          transcript = {contentType: optTrRes.contentType, bytes: optTrRes.bytes};
        }
      }
      gradeNum = 9;
      lastGrade = 'Grade 8';
    } else {
      // TRANSFERRED
      const rawReqOeb =
        body.oebStuCode !== undefined && body.oebStuCode !== null ? String(body.oebStuCode) : '';
      const reqOebCheck = normalizeOebStuCodeStrict(rawReqOeb);
      if (!reqOebCheck) {
        return jsonResponse(
          {
            ok: false,
            error:
              'OEB Student ID (STU Number) is required for transferred students (4–20 digits only, no letters or STU- prefix).',
          },
          400,
          publicCors,
        );
      }
      validatedOebStuCode = reqOebCheck;

      previousSchool = sanitizeOptionalText(body.previousSchool, 140);
      if (previousSchool.length < 2) {
        return jsonResponse(
          {ok: false, error: 'Previous School Name is required for transferred students.'},
          400,
          publicCors,
        );
      }

      const rawLast = sanitizeOptionalText(body.lastGrade ?? body.lastGradeCompleted, 40);
      if (/^grade\s*8$|^8$/i.test(rawLast)) {
        lastGrade = 'Grade 8';
        gradeNum = 9;
      } else if (/^grade\s*9$|^9$/i.test(rawLast)) {
        lastGrade = 'Grade 9';
        gradeNum = 10;
      } else if (/^grade\s*10$|^10$/i.test(rawLast)) {
        lastGrade = 'Grade 10';
        if (gradeNum !== 11 && gradeNum !== 12) {
          return jsonResponse(
            {ok: false, error: 'Students transferring after Grade 10 must enroll in Grade 11 or Grade 12.'},
            400,
            publicCors,
          );
        }
      } else if (/^grade\s*11$|^11$/i.test(rawLast)) {
        lastGrade = 'Grade 11';
        gradeNum = 12;
      } else {
        return jsonResponse(
          {ok: false, error: 'Last Completed Grade must be Grade 8, Grade 9, Grade 10, or Grade 11.'},
          400,
          publicCors,
        );
      }

      const transcriptRes = isMultipart && multipartTranscriptPart
        ? await parseMultipartBinaryUpload(multipartTranscriptPart, PUBLIC_TRANSCRIPT_TYPES)
        : parsePublicTranscriptUpload(body.transcriptDataUrl);
      if (!transcriptRes || !transcriptRes.ok) {
        return jsonResponse(
          {
            ok: false,
            error:
              transcriptRes && !transcriptRes.ok && transcriptRes.reason === 'unsafe_pdf'
                ? 'Unsafe PDF containing active scripts or launch actions (/JavaScript, /JS, /OpenAction, or /Launch) is blocked.'
                : 'A valid Previous School Transcript upload (PNG, JPEG, WebP, or PDF up to 2.5 MB) is required for transferred students.',
          },
          400,
          publicCors,
        );
      }
      transcript = {contentType: transcriptRes.contentType, bytes: transcriptRes.bytes};
    }

    const stream =
      gradeNum <= 10
        ? 'General'
        : body.stream === 'Social Science'
          ? 'Social Science'
          : 'Natural Science';

    if (body.portalCredential !== undefined && body.portalCredential !== null) {
      if (typeof body.portalCredential !== 'object' || Array.isArray(body.portalCredential)) {
        return jsonResponse({ok: false, error: 'Invalid portal credential verifier.'}, 400, publicCors);
      }
      const credObj = body.portalCredential as Record<string, unknown>;
      if (hasForbiddenPlaintextKey(credObj)) {
        return jsonResponse(
          {ok: false, error: 'Plaintext passwords must not be sent. Hash client-side first.'},
          400,
          publicCors,
        );
      }
      if (
        !isValidBase64Range(credObj.passwordSalt, 20, 36) ||
        !isValidBase64Range(credObj.passwordHash, 40, 64)
      ) {
        return jsonResponse(
          {ok: false, error: 'Invalid salted PBKDF2 portal credential verifier.'},
          400,
          publicCors,
        );
      }
      portalCredSalt = credObj.passwordSalt.trim();
      portalCredHash = credObj.passwordHash.trim();
    }

    const originAddress = sanitizeOptionalText(body.originAddress, 240);

    applicantProfile = {
      newAdmissionSubtype,
      fullName,
      gender,
      dateOfBirth,
      grade: gradeNum,
      section,
      stream,
      motherName: sanitizeOptionalText(body.motherName, 120),
      phone: sanitizeOptionalText(body.phone, 40),
      emergencyContactName,
      emergencyContactNumber,
      fin: sanitizeOptionalText(body.fin, 40),
      fan: sanitizeOptionalText(body.fan, 40),
      ...(validatedOebStuCode ? {oebStuCode: validatedOebStuCode} : {}),
      ...(validatedGrade8Code ? {grade8AdmissionCode: validatedGrade8Code} : {}),
      ...(previousSchool ? {previousSchool} : {}),
      transferCertNo: sanitizeOptionalText(body.transferCertNo, 60),
      ...(lastGrade ? {lastGrade, lastGradeCompleted: lastGrade} : {}),
      ...(originAddress ? {originAddress} : {}),
      address: addressText,
      paymentTxRef,
      addressParts,
    };

    const profileFirewall = assertCleanEnrollmentPayload(applicantProfile, {
      studentType,
      newAdmissionSubtype,
    });
    if (!profileFirewall.ok) {
      return jsonResponse(
        {ok: false, error: profileFirewall.error, field: profileFirewall.field},
        400,
        publicCors,
      );
    }
  }

  const config = await readPublicEnrollmentConfigFromDb(env.DB);
  const expectedFeeEtb = resolveExpectedFeeEtb(config, studentType, newAdmissionSubtype);
  const applicationCode = await generateNextApplicationCode(env.DB);
  const receiptKey = `enrollmentReceipt/${applicationCode}`;
  const transcriptKey = transcript ? `enrollmentTranscript/${applicationCode}` : null;
  const ministryCardKey = ministryCard ? `enrollmentMinistryCard/${applicationCode}` : null;
  const portraitKey = portrait ? `enrollmentPortrait/${applicationCode}` : null;
  const now = new Date().toISOString();

  await env.MEDIA.put(`media/${receiptKey}`, receipt.bytes, {
    httpMetadata: {
      contentType: receipt.contentType,
      cacheControl: 'private, no-store',
    },
    customMetadata: {
      applicationCode,
      kind: 'enrollmentReceipt',
      uploadedAt: now,
    },
  });

  if (transcript && transcriptKey) {
    await env.MEDIA.put(`media/${transcriptKey}`, transcript.bytes, {
      httpMetadata: {
        contentType: transcript.contentType,
        cacheControl: 'private, no-store',
      },
      customMetadata: {
        applicationCode,
        kind: 'enrollmentTranscript',
        uploadedAt: now,
      },
    });
  }

  if (ministryCard && ministryCardKey) {
    await env.MEDIA.put(`media/${ministryCardKey}`, ministryCard.bytes, {
      httpMetadata: {
        contentType: ministryCard.contentType,
        cacheControl: 'private, no-store',
      },
      customMetadata: {
        applicationCode,
        kind: 'enrollmentMinistryCard',
        uploadedAt: now,
      },
    });
  }

  if (portrait && portraitKey) {
    await env.MEDIA.put(`media/${portraitKey}`, portrait.bytes, {
      httpMetadata: {
        contentType: portrait.contentType,
        cacheControl: 'private, no-store',
      },
      customMetadata: {
        applicationCode,
        kind: 'enrollmentPortrait',
        uploadedAt: now,
      },
    });
  }

  try {
    await env.DB.prepare(
      `INSERT INTO online_enrollments (
        application_code, student_type, new_admission_subtype, expected_fee_etb, applicant_json,
        portal_cred_salt, portal_cred_hash, receipt_r2_key, transcript_r2_key, ministry_card_r2_key,
        portrait_r2_key, payment_tx_ref,
        decision_status, admin_feedback, assigned_enrollment_id,
        assigned_grade, assigned_section, submitted_at, decided_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_APPROVAL', '', NULL, NULL, NULL, ?, NULL, ?)`,
    )
      .bind(
        applicationCode,
        studentType,
        newAdmissionSubtype,
        expectedFeeEtb,
        JSON.stringify(applicantProfile),
        portalCredSalt,
        portalCredHash,
        receiptKey,
        transcriptKey,
        ministryCardKey,
        portraitKey,
        paymentTxRef || null,
        now,
        now,
      )
      .run();
  } catch (err) {
    await env.MEDIA.delete(`media/${receiptKey}`).catch(() => {});
    if (transcriptKey) await env.MEDIA.delete(`media/${transcriptKey}`).catch(() => {});
    if (ministryCardKey) await env.MEDIA.delete(`media/${ministryCardKey}`).catch(() => {});
    if (portraitKey) await env.MEDIA.delete(`media/${portraitKey}`).catch(() => {});
    throw err;
  }

  const enrollAlertTask = pushAdminNewEnrollmentAlert(env, getTelegramBotDeps(), {
    applicationCode,
    studentType,
    newAdmissionSubtype,
    grade: Number(applicantProfile.grade) || 9,
    request,
  }).catch(() => {});
  if (ctx) ctx.waitUntil(enrollAlertTask);

  return jsonResponse(
    {
      ok: true,
      applicationCode,
      ...(typeof applicantProfile.enrollmentNumber === 'string'
        ? {enrollmentNumber: applicantProfile.enrollmentNumber}
        : {}),
      studentType,
      ...(newAdmissionSubtype ? {newAdmissionSubtype} : {}),
      expectedFeeEtb,
      decisionStatus: 'PENDING_APPROVAL',
      submittedAt: now,
    },
    200,
    publicCors,
  );
}

async function handleGetPublicEnrollmentStatus(
  request: Request,
  env: Env,
): Promise<Response> {
  const publicCors = buildPublicVerifyCorsHeaders();
  const statusLimit = await checkPublicSlidingWindowRateLimit(
    request,
    'public-enrollment-status',
    20,
    60_000,
  );
  if (!statusLimit.allowed) {
    return buildPublicRateLimitResponse(statusLimit.retryAfterSeconds, publicCors, {
      found: false,
    });
  }
  const url = new URL(request.url);
  const rawCode = (url.searchParams.get('code') || '').trim().toUpperCase();
  const isAppCode = APPLICATION_CODE_RE.test(rawCode);
  const isEnrCode = /^ENR-[A-Z0-9-]{3,48}$/.test(rawCode);

  if (!isAppCode && !isEnrCode) {
    return jsonResponse(
      {found: false, message: 'No matching application found.'},
      200,
      publicCors,
    );
  }

  type StatusRow = {
    application_code: string;
    student_type: AdmissionStudentType;
    applicant_json: string;
    decision_status: 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED';
    decided_at: string | null;
    admin_feedback: string;
    assigned_enrollment_id: string | null;
    assigned_grade: number | null;
    assigned_section: string | null;
  };

  const row = isAppCode
    ? await env.DB.prepare(
        `SELECT application_code, student_type, applicant_json, decision_status, decided_at,
                admin_feedback, assigned_enrollment_id, assigned_grade, assigned_section
         FROM online_enrollments
         WHERE application_code = ?
         LIMIT 1`,
      )
        .bind(rawCode)
        .first<StatusRow>()
    : await env.DB.prepare(
        `SELECT application_code, student_type, applicant_json, decision_status, decided_at,
                admin_feedback, assigned_enrollment_id, assigned_grade, assigned_section
         FROM online_enrollments
         WHERE UPPER(COALESCE(assigned_enrollment_id, '')) = ?
            OR UPPER(COALESCE(json_extract(applicant_json, '$.enrollmentNumber'), '')) = ?
         ORDER BY submitted_at DESC
         LIMIT 1`,
      )
        .bind(rawCode, rawCode)
        .first<StatusRow>();

  if (!row) {
    return jsonResponse(
      {found: false, message: 'No matching application found.'},
      200,
      publicCors,
    );
  }

  let linkedEnrollmentNumber: string | null = null;
  try {
    const parsed = JSON.parse(row.applicant_json) as {enrollmentNumber?: unknown};
    if (typeof parsed?.enrollmentNumber === 'string' && parsed.enrollmentNumber.trim()) {
      linkedEnrollmentNumber = parsed.enrollmentNumber.trim().toUpperCase();
    }
  } catch {
    linkedEnrollmentNumber = null;
  }

  return jsonResponse(
    {
      found: true,
      applicationCode: row.application_code,
      enrollmentNumber: linkedEnrollmentNumber || row.assigned_enrollment_id || null,
      studentType: row.student_type,
      decisionStatus: row.decision_status,
      decidedAt: row.decided_at || null,
      adminFeedback: row.admin_feedback || '',
      assignedEnrollmentId: row.assigned_enrollment_id || null,
      assignedGrade: row.assigned_grade ?? null,
      assignedSection: row.assigned_section || null,
    },
    200,
    publicCors,
  );
}

const FIND_ID_RATE_WINDOW_MS = 60 * 1000;
const FIND_ID_RATE_MAX_REQUESTS = 8;
const findIdRateLimitMap = new Map<string, number[]>();
const publicEnrollRateLimitMap = new Map<string, number[]>();
const enrollmentStatusRateLimitMap = new Map<string, number[]>();
const studentAuthRateLimitMap = new Map<string, number[]>();
const studentAttachmentRateLimitMap = new Map<string, number[]>();
const webAppAuthRateLimitMap = new Map<string, number[]>();

function extractClientIp(request: Request): string {
  return (
    (request.headers.get('CF-Connecting-IP') || '').trim() ||
    (request.headers.get('X-Forwarded-For') || '').split(',')[0].trim() ||
    'unknown'
  );
}

function isOversizedContentLength(request: Request, maxBytes: number): boolean {
  const raw = request.headers.get('Content-Length');
  if (!raw) return false;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > maxBytes;
}

const publicSlidingWindowRateLimitMap = new Map<string, number[]>();

async function hashPublicRateLimitKey(request: Request, bucket: string): Promise<string> {
  const rawIp = extractClientIp(request);
  const input = new TextEncoder().encode(`${bucket}:${rawIp}`);
  const digest = await crypto.subtle.digest('SHA-256', input);
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < 16; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return `${bucket}:${hex}`;
}

async function checkPublicSlidingWindowRateLimit(
  request: Request,
  bucket: string,
  maxRequests = 20,
  windowMs = 60_000,
): Promise<{allowed: boolean; retryAfterSeconds: number}> {
  const nowMs = Date.now();
  const cutoff = nowMs - windowMs;
  const hashedKey = await hashPublicRateLimitKey(request, bucket);
  const existing = publicSlidingWindowRateLimitMap.get(hashedKey) || [];
  const recent = existing.filter((t) => t > cutoff);
  if (recent.length >= maxRequests) {
    publicSlidingWindowRateLimitMap.set(hashedKey, recent);
    const oldest = recent[0] ?? nowMs;
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - nowMs) / 1000));
    return {allowed: false, retryAfterSeconds};
  }
  recent.push(nowMs);
  publicSlidingWindowRateLimitMap.set(hashedKey, recent);
  if (publicSlidingWindowRateLimitMap.size > 1000) {
    const pruneCutoff = nowMs - Math.max(windowMs, 5 * 60_000);
    for (const [k, list] of publicSlidingWindowRateLimitMap.entries()) {
      const kept = list.filter((t) => t > pruneCutoff);
      if (kept.length === 0) publicSlidingWindowRateLimitMap.delete(k);
      else publicSlidingWindowRateLimitMap.set(k, kept);
    }
  }
  return {allowed: true, retryAfterSeconds: 0};
}

function buildPublicRateLimitResponse(
  retryAfterSeconds: number,
  corsHeaders: Record<string, string>,
  extraBody: Record<string, unknown> = {},
): Response {
  const message =
    `Too many requests. Please wait ${retryAfterSeconds}s and try again. / ` +
    `Gaaffiin baay'ate. Maaloo sekondii ${retryAfterSeconds} eegaa irra deebi'aa yaalaa. / ` +
    `በጣም ብዙ ጥያቄዎች ተልከዋል። እባክዎ ${retryAfterSeconds} ሰከንድ ይጠብቁና እንደገና ይሞክሩ።`;
  return jsonResponse(
    {
      ...extraBody,
      error: message,
      message,
      retryAfterSeconds,
    },
    429,
    {
      ...corsHeaders,
      'Retry-After': String(retryAfterSeconds),
    },
  );
}

function checkEndpointRateLimit(
  bucket: Map<string, number[]>,
  clientKey: string,
  maxRequests: number,
  windowMs: number,
  nowMs: number,
): boolean {
  const cutoff = nowMs - windowMs;
  const existing = bucket.get(clientKey) || [];
  const recent = existing.filter((t) => t > cutoff);
  if (recent.length >= maxRequests) {
    bucket.set(clientKey, recent);
    return false;
  }
  recent.push(nowMs);
  bucket.set(clientKey, recent);
  if (bucket.size > 500) {
    for (const [k, list] of bucket.entries()) {
      const kept = list.filter((t) => t > cutoff);
      if (kept.length === 0) bucket.delete(k);
      else bucket.set(k, kept);
    }
  }
  return true;
}

function buildExactOriginPublicCors(
  request: Request,
  env: Env,
): {allowed: boolean; headers: Record<string, string>} {
  const rawOrigin = request.headers.get('Origin');
  const origin = rawOrigin ? normalizeOrigin(rawOrigin) : '';
  const allowedSet = parseAllowedOrigins(env);
  const headers: Record<string, string> = {
    Vary: 'Origin',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    'Cache-Control': 'no-store',
  };
  if (!origin) {
    // Non-browser or same-origin request without Origin header
    return {allowed: true, headers};
  }
  if (allowedSet.has(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
    return {allowed: true, headers};
  }
  return {allowed: false, headers};
}

function checkFindIdRateLimit(clientKey: string, nowMs: number): boolean {
  const cutoff = nowMs - FIND_ID_RATE_WINDOW_MS;
  const existing = findIdRateLimitMap.get(clientKey) || [];
  const recent = existing.filter((t) => t > cutoff);
  if (recent.length >= FIND_ID_RATE_MAX_REQUESTS) {
    findIdRateLimitMap.set(clientKey, recent);
    return false;
  }
  recent.push(nowMs);
  findIdRateLimitMap.set(clientKey, recent);
  // Periodically prune stale buckets to prevent unbounded memory growth
  if (findIdRateLimitMap.size > 500) {
    for (const [k, list] of findIdRateLimitMap.entries()) {
      const kept = list.filter((t) => t > cutoff);
      if (kept.length === 0) findIdRateLimitMap.delete(k);
      else findIdRateLimitMap.set(k, kept);
    }
  }
  return true;
}

async function handlePostFindEnrollmentId(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  const clientIp =
    (request.headers.get('CF-Connecting-IP') || '').trim() ||
    (request.headers.get('X-Forwarded-For') || '').split(',')[0].trim() ||
    'unknown';
  if (!checkFindIdRateLimit(clientIp, Date.now())) {
    return jsonResponse(
      {
        ok: false,
        error: 'Too many requests. Please wait a minute and try again.',
      },
      429,
      {...corsHeaders, 'Retry-After': '60'},
    );
  }
  if (isOversizedContentLength(request, 16_384)) {
    return jsonResponse({ok: false, error: 'Request payload too large.'}, 413, corsHeaders);
  }

  let body: {
    fullName?: unknown;
    dateOfBirth?: unknown;
    emergencyContactNumber?: unknown;
    emergencyPhone?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse(
      {ok: false, error: 'Invalid JSON request body.'},
      400,
      corsHeaders,
    );
  }

  const targetName = normalizeNameExact(body.fullName);
  const targetDob = sanitizeOptionalText(body.dateOfBirth, 20);
  const targetEmergency = normalizePhoneComparable(
    body.emergencyContactNumber ?? body.emergencyPhone,
  );

  if (!targetName || targetName.length < 2) {
    return jsonResponse(
      {ok: false, error: 'Exact full name is required.'},
      400,
      corsHeaders,
    );
  }
  if (!targetDob || !/^\d{4}-\d{2}-\d{2}$/.test(targetDob)) {
    return jsonResponse(
      {ok: false, error: 'Ethiopian Date of Birth (YYYY-MM-DD) is required.'},
      400,
      corsHeaders,
    );
  }
  if (!targetEmergency || targetEmergency.length < 9) {
    return jsonResponse(
      {ok: false, error: 'Valid emergency contact number is required.'},
      400,
      corsHeaders,
    );
  }

  const res = await env.DB.prepare(
    `SELECT record_id, payload_json
     FROM sync_records
     WHERE collection = 'students' AND deleted_at IS NULL`,
  ).all<{record_id: string; payload_json: string}>();

  for (const row of res.results || []) {
    let payload: Record<string, unknown>;
    try {
      const parsed = JSON.parse(row.payload_json) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
      payload = parsed as Record<string, unknown>;
    } catch {
      continue;
    }
    if (payload.deletedAt) continue;
    const status = typeof payload.registrationStatus === 'string' ? payload.registrationStatus : 'Active';
    if (status !== 'Active') continue;

    const rowName = normalizeNameExact(payload.fullName);
    const rowDob = sanitizeOptionalText(payload.dateOfBirth, 20);
    const rowEmergency = normalizePhoneComparable(extractEmergencyNumber(payload));

    if (rowName === targetName && rowDob === targetDob && rowEmergency === targetEmergency) {
      const gradeNum = Number(payload.grade);
      const safeGrade =
        Number.isInteger(gradeNum) && gradeNum >= 9 && gradeNum <= 12 ? gradeNum : 9;
      const safeSection = sanitizeOptionalText(payload.section, 12).toUpperCase() || 'A';
      const safeStream =
        safeGrade <= 10
          ? 'General'
          : payload.stream === 'Social Science'
            ? 'Social Science'
            : 'Natural Science';
      return jsonResponse(
        {
          ok: true,
          enrollmentId: row.record_id,
          grade: safeGrade,
          section: safeSection,
          stream: safeStream,
        },
        200,
        corsHeaders,
      );
    }
  }

  return jsonResponse(
    {ok: false, error: 'No matching active student record found.'},
    404,
    corsHeaders,
  );
}

async function buildEnrollmentSummary(db: D1Database): Promise<{
  pendingCount: number;
  latestPendingAt: string | null;
  latestApplicationCode: string | null;
}> {
  const agg = await db
    .prepare(
      `SELECT COUNT(*) AS cnt, MAX(submitted_at) AS latest_at
       FROM online_enrollments
       WHERE decision_status = 'PENDING_APPROVAL'`,
    )
    .first<{cnt: number; latest_at: string | null}>();

  const latestRow = await db
    .prepare(
      `SELECT application_code, submitted_at
       FROM online_enrollments
       WHERE decision_status = 'PENDING_APPROVAL'
       ORDER BY submitted_at DESC
       LIMIT 1`,
    )
    .first<{application_code: string; submitted_at: string}>();

  return {
    pendingCount: Number(agg?.cnt || 0),
    latestPendingAt: latestRow?.submitted_at || agg?.latest_at || null,
    latestApplicationCode: latestRow?.application_code || null,
  };
}

function mapAdminEnrollmentRow(row: OnlineEnrollmentRow): Record<string, unknown> {
  let applicant: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(row.applicant_json) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      applicant = parsed as Record<string, unknown>;
    }
  } catch {
    applicant = {};
  }

  const linkedEnr =
    typeof applicant.enrollmentNumber === 'string' && applicant.enrollmentNumber.trim()
      ? applicant.enrollmentNumber.trim().toUpperCase()
      : null;

  const paymentTxRef =
    normalizePaymentTxRef(row.payment_tx_ref) ||
    normalizePaymentTxRef(applicant.paymentTxRef || applicant.paymentReference);

  const subtype: NewAdmissionSubtype | null =
    row.new_admission_subtype === 'GRADE_9' || row.new_admission_subtype === 'TRANSFERRED'
      ? row.new_admission_subtype
      : applicant.newAdmissionSubtype === 'GRADE_9' || applicant.newAdmissionSubtype === 'TRANSFERRED'
        ? applicant.newAdmissionSubtype
        : null;

  return {
    applicationCode: row.application_code,
    enrollmentNumber: linkedEnr,
    studentType: row.student_type,
    newAdmissionSubtype: subtype,
    expectedFeeEtb: Number(row.expected_fee_etb || 0),
    applicant: {
      ...applicant,
      ...(subtype ? {newAdmissionSubtype: subtype} : {}),
      emergencyContactName: extractEmergencyName(applicant),
      emergencyContactNumber: extractEmergencyNumber(applicant),
      ...(paymentTxRef ? {paymentTxRef} : {}),
    },
    hasPortalCredential: Boolean(row.portal_cred_salt && row.portal_cred_hash),
    receiptKey: row.receipt_r2_key,
    transcriptKey: row.transcript_r2_key || null,
    ministryCardKey: row.ministry_card_r2_key || null,
    portraitKey: row.portrait_r2_key || null,
    paymentTxRef: paymentTxRef || null,
    decisionStatus: row.decision_status,
    adminFeedback: row.admin_feedback || '',
    assignedEnrollmentId: row.assigned_enrollment_id || null,
    assignedGrade: row.assigned_grade ?? null,
    assignedSection: row.assigned_section || null,
    submittedAt: row.submitted_at,
    decidedAt: row.decided_at || null,
    updatedAt: row.updated_at,
  };
}

async function handleGetAdminEnrollments(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  await ensureSchemaUpgrades(env.DB);
  const url = new URL(request.url);
  const summary = await buildEnrollmentSummary(env.DB);
  if (url.searchParams.get('summary') === '1') {
    return jsonResponse({ok: true, ...summary}, 200, corsHeaders);
  }

  const statusFilter = (url.searchParams.get('status') || '').trim().toUpperCase();
  if (statusFilter === 'APPROVED') {
    const approvedRes = await env.DB.prepare(
      `SELECT application_code, student_type, new_admission_subtype, expected_fee_etb, applicant_json,
              portal_cred_salt, portal_cred_hash, receipt_r2_key, transcript_r2_key, ministry_card_r2_key,
              portrait_r2_key, payment_tx_ref,
              decision_status, admin_feedback, assigned_enrollment_id,
              assigned_grade, assigned_section, submitted_at, decided_at, updated_at
       FROM online_enrollments
       WHERE decision_status = 'APPROVED'
       ORDER BY decided_at DESC, updated_at DESC
       LIMIT 500`,
    ).all<OnlineEnrollmentRow>();
    return jsonResponse(
      {
        ok: true,
        ...summary,
        applications: (approvedRes.results || []).map(mapAdminEnrollmentRow),
      },
      200,
      corsHeaders,
    );
  }

  const pendingRes = await env.DB.prepare(
    `SELECT application_code, student_type, new_admission_subtype, expected_fee_etb, applicant_json,
            portal_cred_salt, portal_cred_hash, receipt_r2_key, transcript_r2_key, ministry_card_r2_key,
            portrait_r2_key, payment_tx_ref,
            decision_status, admin_feedback, assigned_enrollment_id,
            assigned_grade, assigned_section, submitted_at, decided_at, updated_at
     FROM online_enrollments
     WHERE decision_status = 'PENDING_APPROVAL'
     ORDER BY submitted_at ASC`,
  ).all<OnlineEnrollmentRow>();

  const recentRes = await env.DB.prepare(
    `SELECT application_code, student_type, new_admission_subtype, expected_fee_etb, applicant_json,
            portal_cred_salt, portal_cred_hash, receipt_r2_key, transcript_r2_key, ministry_card_r2_key,
            portrait_r2_key, payment_tx_ref,
            decision_status, admin_feedback, assigned_enrollment_id,
            assigned_grade, assigned_section, submitted_at, decided_at, updated_at
     FROM online_enrollments
     WHERE decision_status != 'PENDING_APPROVAL'
     ORDER BY decided_at DESC, updated_at DESC
     LIMIT 100`,
  ).all<OnlineEnrollmentRow>();

  const combined = [...(pendingRes.results || []), ...(recentRes.results || [])];
  return jsonResponse(
    {
      ok: true,
      ...summary,
      applications: combined.map(mapAdminEnrollmentRow),
    },
    200,
    corsHeaders,
  );
}

async function handlePostAdminEnrollmentDecide(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
  ctx?: ExecutionContext,
): Promise<Response> {
  await ensureSchemaUpgrades(env.DB);
  let body: {
    applicationCode?: unknown;
    decision?: unknown;
    adminFeedback?: unknown;
    assignedEnrollmentId?: unknown;
    mergeIntoEnrollmentId?: unknown;
    allowSeparate?: unknown;
    assignedGrade?: unknown;
    assignedSection?: unknown;
    folderId?: unknown;
    deviceId?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ok: false, error: 'Invalid JSON request body.'}, 400, corsHeaders);
  }

  const applicationCode = sanitizeOptionalText(body.applicationCode, 32).toUpperCase();
  if (!APPLICATION_CODE_RE.test(applicationCode)) {
    return jsonResponse({ok: false, error: 'Invalid application code.'}, 400, corsHeaders);
  }

  const decision =
    body.decision === 'APPROVED' || body.decision === 'REJECTED' ? body.decision : null;
  if (!decision) {
    return jsonResponse({ok: false, error: 'Decision must be APPROVED or REJECTED.'}, 400, corsHeaders);
  }

  const adminFeedback = sanitizeOptionalText(body.adminFeedback, 500);
  const existing = await env.DB.prepare(
    `SELECT application_code, student_type, new_admission_subtype, expected_fee_etb, applicant_json,
            portal_cred_salt, portal_cred_hash, receipt_r2_key, transcript_r2_key, ministry_card_r2_key,
            portrait_r2_key, payment_tx_ref,
            decision_status, admin_feedback, assigned_enrollment_id,
            assigned_grade, assigned_section, submitted_at, decided_at, updated_at
     FROM online_enrollments
     WHERE application_code = ?
     LIMIT 1`,
  )
    .bind(applicationCode)
    .first<OnlineEnrollmentRow>();

  if (!existing) {
    return jsonResponse({ok: false, error: 'Application not found.'}, 404, corsHeaders);
  }

  if (existing.decision_status === 'REJECTED' && decision === 'REJECTED') {
    const summary = await buildEnrollmentSummary(env.DB);
    return jsonResponse(
      {
        ok: true,
        applicationCode,
        decisionStatus: 'REJECTED',
        decidedAt: existing.decided_at || existing.updated_at,
        adminFeedback: existing.admin_feedback,
        ...summary,
      },
      200,
      corsHeaders,
    );
  }

  if (
    existing.decision_status !== 'PENDING_APPROVAL' &&
    !(existing.decision_status === 'APPROVED' && decision === 'APPROVED' && existing.assigned_enrollment_id)
  ) {
    return jsonResponse(
      {ok: false, error: `Application has already been ${existing.decision_status.toLowerCase()}.`},
      409,
      corsHeaders,
    );
  }

  const now = new Date().toISOString();
  const deviceId = sanitizeOptionalText(body.deviceId, 80) || 'SERVER-ENROLL';
  let assignedEnrollmentId: string | null = existing.assigned_enrollment_id || null;
  let assignedGrade: number | null = existing.assigned_grade ?? null;
  let assignedSection: string | null = existing.assigned_section || null;
  let portalCredentialProvisioned = false;
  let canonicalStudent: Record<string, unknown> | null = null;

  if (decision === 'APPROVED') {
    let applicant: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(existing.applicant_json) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        applicant = parsed as Record<string, unknown>;
      }
    } catch {
      applicant = {};
    }

    const mergeIntoId = sanitizeOptionalText(body.mergeIntoEnrollmentId, 60).toUpperCase();
    const allowSeparate = body.allowSeparate === true;
    const requestedEnrId = sanitizeOptionalText(body.assignedEnrollmentId, 60).toUpperCase();
    assignedEnrollmentId = (
      mergeIntoId ||
      existing.assigned_enrollment_id ||
      requestedEnrId ||
      ''
    ).toUpperCase();
    const gNum = Number(body.assignedGrade ?? existing.assigned_grade);
    assignedSection =
      sanitizeOptionalText(body.assignedSection ?? existing.assigned_section, 12).toUpperCase() || 'A';

    const incomingOeb =
      typeof applicant.oebStuCode === 'string' && OEB_STU_CODE_RE.test(applicant.oebStuCode.trim())
        ? applicant.oebStuCode.trim()
        : '';
    const incomingG8 =
      typeof applicant.grade8AdmissionCode === 'string' &&
      GRADE8_CODE_RE.test(applicant.grade8AdmissionCode.trim())
        ? applicant.grade8AdmissionCode.trim()
        : '';
    const incomingFin =
      typeof applicant.fin === 'string' ? applicant.fin.replace(/\D/g, '') : '';
    const incomingFan =
      typeof applicant.fan === 'string' ? applicant.fan.replace(/\D/g, '') : '';
    const incomingName = normalizeNameExact(applicant.fullName);
    const incomingDob = sanitizeOptionalText(applicant.dateOfBirth, 20);

    // Load active students once for duplicate guard & OEB uniqueness check
    const activeStudentsRes = await env.DB.prepare(
      `SELECT record_id, payload_json
       FROM sync_records
       WHERE collection = 'students' AND deleted_at IS NULL`,
    ).all<{record_id: string; payload_json: string}>();
    const activeRows = activeStudentsRes.results || [];

    const parsedActive: Array<{id: string; payload: Record<string, unknown>}> = [];
    for (const r of activeRows) {
      try {
        const p = JSON.parse(r.payload_json) as unknown;
        if (p && typeof p === 'object' && !Array.isArray(p)) {
          const obj = p as Record<string, unknown>;
          if (!obj.deletedAt && obj.registrationStatus !== 'Withdrawn') {
            parsedActive.push({id: r.record_id, payload: obj});
          }
        }
      } catch {
        // skip malformed row
      }
    }

    // Duplicate check before allocating a fresh ENR-... ID for a New application
    if (existing.student_type === 'New' && !assignedEnrollmentId && !allowSeparate) {
      let matchedRow: {id: string; payload: Record<string, unknown>; reason: string} | null = null;
      for (const s of parsedActive) {
        const sOeb = typeof s.payload.oebStuCode === 'string' ? s.payload.oebStuCode.trim() : '';
        const sG8 =
          typeof s.payload.grade8AdmissionCode === 'string'
            ? s.payload.grade8AdmissionCode.trim()
            : '';
        const sFin = typeof s.payload.fin === 'string' ? s.payload.fin.replace(/\D/g, '') : '';
        const sFan = typeof s.payload.fan === 'string' ? s.payload.fan.replace(/\D/g, '') : '';
        const sName = normalizeNameExact(s.payload.fullName);
        const sDob = sanitizeOptionalText(s.payload.dateOfBirth, 20);

        if (incomingOeb && sOeb && incomingOeb === sOeb) {
          matchedRow = {id: s.id, payload: s.payload, reason: 'OEB Student ID (STU Number)'};
          break;
        }
        if (incomingG8 && sG8 && incomingG8 === sG8) {
          matchedRow = {id: s.id, payload: s.payload, reason: 'Grade 8 Admission Code'};
          break;
        }
        if (incomingFin.length >= 6 && sFin === incomingFin) {
          matchedRow = {id: s.id, payload: s.payload, reason: 'FIN'};
          break;
        }
        if (incomingFan.length >= 6 && sFan === incomingFan) {
          matchedRow = {id: s.id, payload: s.payload, reason: 'FAN'};
          break;
        }
        if (incomingName && incomingDob && sName === incomingName && sDob === incomingDob) {
          matchedRow = {id: s.id, payload: s.payload, reason: 'Full Name + Date of Birth'};
          break;
        }
      }
      if (matchedRow) {
        return jsonResponse(
          {
            ok: false,
            code: 'DUPLICATE_STUDENT_FOUND',
            error: `Possible duplicate student found: ${String(matchedRow.payload.fullName || matchedRow.id)} (${matchedRow.id}) matched by ${matchedRow.reason}.`,
            existingStudent: {
              id: matchedRow.id,
              fullName: String(matchedRow.payload.fullName || matchedRow.id),
              grade: Number(matchedRow.payload.grade || 9),
              section: String(matchedRow.payload.section || 'A'),
              stream: String(matchedRow.payload.stream || 'General'),
              matchReason: matchedRow.reason,
            },
          },
          409,
          corsHeaders,
        );
      }
    }

    // Enforce unique oebStuCode across active students (unless merging into the matching record)
    if (incomingOeb && !allowSeparate) {
      const oebOwner = parsedActive.find(
        (s) =>
          s.id.toUpperCase() !== assignedEnrollmentId &&
          typeof s.payload.oebStuCode === 'string' &&
          s.payload.oebStuCode.trim() === incomingOeb,
      );
      if (oebOwner) {
        return jsonResponse(
          {
            ok: false,
            code: 'DUPLICATE_OEB_STU_CODE',
            error: `OEB Student ID ${incomingOeb} is already assigned to active student ${oebOwner.id}.`,
            existingStudent: {
              id: oebOwner.id,
              fullName: String(oebOwner.payload.fullName || oebOwner.id),
              grade: Number(oebOwner.payload.grade || 9),
              section: String(oebOwner.payload.section || 'A'),
              stream: String(oebOwner.payload.stream || 'General'),
              matchReason: 'OEB Student ID (STU Number)',
            },
          },
          409,
          corsHeaders,
        );
      }
    }

    if (!assignedEnrollmentId && existing.student_type === 'New') {
      const settingsConfig = await readPublicEnrollmentConfigFromDb(env.DB);
      const yearStr = settingsConfig.academicYear || '2019';
      const existingIds = new Set(activeRows.map((r) => r.record_id));
      let seq = 1;
      while (true) {
        const candidate = `ENR-${yearStr}-${String(seq).padStart(4, '0')}`;
        if (!existingIds.has(candidate)) {
          assignedEnrollmentId = candidate;
          break;
        }
        seq++;
        if (seq > 9999) {
          assignedEnrollmentId = `ENR-${yearStr}-${Date.now().toString().slice(-4)}`;
          break;
        }
      }
    }

    if (!assignedEnrollmentId || !/^ENR-[A-Z0-9-]+$/.test(assignedEnrollmentId)) {
      return jsonResponse(
        {ok: false, error: 'A valid official enrollment ID (ENR-...) is required for approval.'},
        400,
        corsHeaders,
      );
    }
    if (!Number.isInteger(gNum) || gNum < 9 || gNum > 12) {
      return jsonResponse(
        {ok: false, error: 'Assigned grade must be between 9 and 12.'},
        400,
        corsHeaders,
      );
    }
    assignedGrade = gNum;

    const existingStudentRow = await env.DB.prepare(
      `SELECT payload_json FROM sync_records WHERE collection = 'students' AND record_id = ? LIMIT 1`,
    )
      .bind(assignedEnrollmentId)
      .first<{payload_json: string}>();

    let prevStudent: Record<string, unknown> = {};
    if (existingStudentRow?.payload_json) {
      try {
        const parsed = JSON.parse(existingStudentRow.payload_json) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          prevStudent = parsed as Record<string, unknown>;
        }
      } catch {
        prevStudent = {};
      }
    }

    const settingsConfig = await readPublicEnrollmentConfigFromDb(env.DB);
    const stream =
      assignedGrade <= 10
        ? 'General'
        : applicant.stream === 'Social Science' || prevStudent.stream === 'Social Science'
          ? 'Social Science'
          : 'Natural Science';
    const rawFolderId = sanitizeOptionalText(body.folderId, 40);
    const folderId = rawFolderId || `${assignedGrade}${assignedSection}`;
    const prevHistory = Array.isArray(prevStudent.onlineEnrollmentHistory)
      ? (prevStudent.onlineEnrollmentHistory as Array<Record<string, unknown>>)
      : [];
    const historyEntry = {
      applicationCode,
      studentType: existing.student_type,
      approvedAt: existing.decided_at || now,
      assignedGrade,
      assignedSection,
    };
    const mergedHistory = [
      ...prevHistory.filter((h) => h && h.applicationCode !== applicationCode),
      historyEntry,
    ];

    const emergencyContactName =
      extractEmergencyName(applicant) || extractEmergencyName(prevStudent);
    const emergencyContactNumber =
      extractEmergencyNumber(applicant) || extractEmergencyNumber(prevStudent);
    const previousSchoolVal =
      sanitizeOptionalText(applicant.previousSchool, 140) ||
      sanitizeOptionalText(prevStudent.previousSchool, 140);
    const lastGradeVal =
      sanitizeOptionalText(applicant.lastGrade ?? applicant.lastGradeCompleted, 40) ||
      sanitizeOptionalText(prevStudent.lastGrade, 40);
    const originAddressVal =
      sanitizeOptionalText(applicant.originAddress, 240) ||
      sanitizeOptionalText(prevStudent.originAddress, 240);
    const prevOrigin =
      prevStudent.origin && typeof prevStudent.origin === 'object'
        ? (prevStudent.origin as Record<string, unknown>)
        : {};
    const mergedOrigin =
      previousSchoolVal || lastGradeVal || originAddressVal
        ? {
            region: sanitizeOptionalText(prevOrigin.region, 80),
            zone: sanitizeOptionalText(prevOrigin.zone, 80),
            woreda: sanitizeOptionalText(prevOrigin.woreda, 80),
            town: sanitizeOptionalText(prevOrigin.town, 80),
            kebele: sanitizeOptionalText(prevOrigin.kebele, 80),
            previousSchoolName: previousSchoolVal || sanitizeOptionalText(prevOrigin.previousSchoolName, 140),
            lastGradeCompleted: lastGradeVal || sanitizeOptionalText(prevOrigin.lastGradeCompleted, 40),
            previousStream:
              sanitizeOptionalText(applicant.previousStream, 40) ||
              sanitizeOptionalText(prevOrigin.previousStream, 40),
            transferCertNo:
              sanitizeOptionalText(applicant.transferCertNo, 60) ||
              sanitizeOptionalText(prevOrigin.transferCertNo, 60),
          }
        : undefined;

    canonicalStudent = {
      ...prevStudent,
      id: assignedEnrollmentId,
      fullName:
        sanitizeOptionalText(applicant.fullName, 120) ||
        sanitizeOptionalText(prevStudent.fullName, 120) ||
        assignedEnrollmentId,
      gender: applicant.gender === 'Female' || prevStudent.gender === 'Female' ? 'Female' : 'Male',
      dateOfBirth:
        sanitizeOptionalText(applicant.dateOfBirth, 20) ||
        sanitizeOptionalText(prevStudent.dateOfBirth, 20) ||
        '2010-01-01',
      grade: assignedGrade,
      section: assignedSection,
      stream,
      folderId,
      academicYear: settingsConfig.academicYear || String(prevStudent.academicYear || '2019'),
      registrationStatus: 'Active',
      cardStatus: 'Active',
      repeating: existing.student_type === 'Repeated' ? true : Boolean(prevStudent.repeating),
      cardVersion: Math.max(1, Number(prevStudent.cardVersion || 1)),
      cardIssuedAt: sanitizeOptionalText(prevStudent.cardIssuedAt, 40) || now,
      emergencyContactName,
      emergencyContactNumber,
      emergencyPhone: emergencyContactNumber,
      ...(incomingOeb
        ? {oebStuCode: incomingOeb}
        : typeof prevStudent.oebStuCode === 'string' && prevStudent.oebStuCode.trim()
          ? {oebStuCode: prevStudent.oebStuCode.trim()}
          : {}),
      ...(incomingG8
        ? {grade8AdmissionCode: incomingG8}
        : typeof prevStudent.grade8AdmissionCode === 'string' && prevStudent.grade8AdmissionCode.trim()
          ? {grade8AdmissionCode: prevStudent.grade8AdmissionCode.trim()}
          : {}),
      ...(typeof applicant.motherName === 'string' && applicant.motherName.trim()
        ? {motherName: applicant.motherName.trim()}
        : {}),
      ...(typeof applicant.phone === 'string' && applicant.phone.trim()
        ? {phone: applicant.phone.trim()}
        : {}),
      ...(typeof applicant.fin === 'string' && applicant.fin.trim()
        ? {fin: applicant.fin.trim()}
        : {}),
      ...(typeof applicant.fan === 'string' && applicant.fan.trim()
        ? {fan: applicant.fan.trim()}
        : {}),
      ...(typeof applicant.address === 'string' && applicant.address.trim()
        ? {address: applicant.address.trim()}
        : {}),
      ...(applicant.addressParts ? {addressParts: applicant.addressParts} : {}),
      ...(previousSchoolVal ? {previousSchool: previousSchoolVal} : {}),
      ...(lastGradeVal ? {lastGrade: lastGradeVal} : {}),
      ...(originAddressVal ? {originAddress: originAddressVal} : {}),
      ...(mergedOrigin ? {origin: mergedOrigin} : {}),
      receiptR2Key: existing.receipt_r2_key,
      ...(existing.transcript_r2_key ? {transcriptR2Key: existing.transcript_r2_key} : {}),
      ...(existing.ministry_card_r2_key ? {ministryCardR2Key: existing.ministry_card_r2_key} : {}),
      ...(existing.portrait_r2_key ? {portraitR2Key: existing.portrait_r2_key} : {}),
      onlineEnrollmentHistory: mergedHistory,
      enrolledAt: sanitizeOptionalText(prevStudent.enrolledAt, 40) || now,
      createdAt: sanitizeOptionalText(prevStudent.createdAt, 40) || now,
      updatedAt: now,
      deviceId,
    };
    delete canonicalStudent.guardianName;
    delete canonicalStudent.emergencyAddress;
    delete canonicalStudent.deletedAt;
    delete canonicalStudent.purgeAt;

    const batchStmts: D1PreparedStatement[] = [
      env.DB.prepare(
        `INSERT INTO sync_records (collection, record_id, payload_json, updated_at, deleted_at, purge_at, device_id)
         VALUES ('students', ?, ?, ?, NULL, NULL, ?)
         ON CONFLICT (collection, record_id) DO UPDATE SET
           payload_json = excluded.payload_json,
           updated_at = excluded.updated_at,
           deleted_at = NULL,
           purge_at = NULL,
           device_id = excluded.device_id`,
      ).bind(assignedEnrollmentId, JSON.stringify(canonicalStudent), now, deviceId),
      env.DB.prepare(
        `UPDATE online_enrollments
         SET decision_status = 'APPROVED',
             admin_feedback = ?,
             assigned_enrollment_id = ?,
             assigned_grade = ?,
             assigned_section = ?,
             decided_at = COALESCE(decided_at, ?),
             updated_at = ?
         WHERE application_code = ?`,
      ).bind(
        adminFeedback,
        assignedEnrollmentId,
        assignedGrade,
        assignedSection,
        now,
        now,
        applicationCode,
      ),
    ];

    if (existing.portal_cred_salt && existing.portal_cred_hash) {
      const displayName = String(canonicalStudent.fullName || assignedEnrollmentId).slice(0, 120);
      const accountId = `ACC-ST-${assignedEnrollmentId}`;
      const username = assignedEnrollmentId.toLowerCase();
      batchStmts.push(
        env.DB.prepare(
          `INSERT INTO school_credentials (
            account_id, username, display_name, role, teacher_id, student_id,
            password_salt, password_hash, recovery_pin_hash, disabled, can_enroll_students,
            session_epoch, password_updated_at, device_id, updated_at, deleted_at
          ) VALUES (?, ?, ?, 'Student', NULL, ?, ?, ?, 'NONE', 0, 0, 1, ?, ?, ?, NULL)
          ON CONFLICT(account_id) DO UPDATE SET
            username = excluded.username,
            display_name = excluded.display_name,
            role = 'Student',
            student_id = excluded.student_id,
            password_salt = excluded.password_salt,
            password_hash = excluded.password_hash,
            disabled = 0,
            can_enroll_students = 0,
            password_updated_at = excluded.password_updated_at,
            device_id = excluded.device_id,
            updated_at = excluded.updated_at,
            deleted_at = NULL`,
        ).bind(
          accountId,
          username,
          displayName,
          assignedEnrollmentId,
          existing.portal_cred_salt,
          existing.portal_cred_hash,
          now,
          deviceId,
          now,
        ),
      );
      portalCredentialProvisioned = true;
    }

    const txRef = normalizePaymentTxRef(existing.payment_tx_ref || applicant.paymentTxRef);
    if (txRef) {
      batchStmts.push(
        env.DB.prepare(
          `UPDATE cbe_payment_sms
           SET matched_application_code = ?
           WHERE tx_ref = ?
             AND (matched_application_code IS NULL OR matched_application_code = '' OR matched_application_code = ?)`,
        ).bind(applicationCode, txRef, applicationCode),
      );
    }

    await runBatchChunked(env.DB, batchStmts);
    const actor = await resolveAuditActor(request, env, null);
    await recordAuditEvent(env, {
      actionType: 'APPROVED',
      collection: 'online_enrollments',
      recordId: applicationCode,
      summary: `Approved ${existing.student_type} application ${applicationCode} as ${assignedEnrollmentId} (Grade ${assignedGrade} ${assignedSection})`,
      actorId: actor.actorId,
      actorName: actor.actorName,
      actorRole: actor.actorRole,
      beforeJson: JSON.stringify({decisionStatus: existing.decision_status}),
      afterJson: JSON.stringify({
        decisionStatus: 'APPROVED',
        assignedEnrollmentId,
        assignedGrade,
        assignedSection,
      }),
    });
  } else {
    await env.DB.prepare(
      `UPDATE online_enrollments
       SET decision_status = 'REJECTED',
           admin_feedback = ?,
           decided_at = ?,
           updated_at = ?
       WHERE application_code = ?`,
    )
      .bind(adminFeedback, now, now, applicationCode)
      .run();
    const actor = await resolveAuditActor(request, env, null);
    await recordAuditEvent(env, {
      actionType: 'REJECTED',
      collection: 'online_enrollments',
      recordId: applicationCode,
      summary: `Rejected application ${applicationCode}`,
      actorId: actor.actorId,
      actorName: actor.actorName,
      actorRole: actor.actorRole,
      beforeJson: JSON.stringify({decisionStatus: existing.decision_status}),
      afterJson: JSON.stringify({decisionStatus: 'REJECTED', adminFeedback}),
    });
  }

  if (existing.decision_status === 'PENDING_APPROVAL') {
    const notifyTask = pushApplicantDecisionTelegramAlert(
      env,
      {
        sendTelegramMessage,
        resolvePublicSiteOrigin,
        sendCelebrationMedia: async (bToken, cId, wEnv) =>
          sendCelebrationMedia(bToken, cId, wEnv as unknown as Env),
      },
      {
        applicationCode,
        decision,
        assignedEnrollmentId,
        assignedGrade,
        assignedSection,
        adminFeedback,
        request,
      },
    ).catch(() => {});
    if (ctx) {
      ctx.waitUntil(notifyTask);
    } else {
      await notifyTask;
    }
  }

  const summary = await buildEnrollmentSummary(env.DB);
  return jsonResponse(
    {
      ok: true,
      applicationCode,
      decisionStatus: decision,
      decidedAt: now,
      adminFeedback,
      assignedEnrollmentId,
      assignedGrade,
      assignedSection,
      portalCredentialProvisioned,
      ...(canonicalStudent ? {student: canonicalStudent} : {}),
      ...summary,
    },
    200,
    corsHeaders,
  );
}

// ---------------------------------------------------------------------------
// CBE SMS Payment Verification & Receipt AI Reader (never auto-approving)
// ---------------------------------------------------------------------------
function digitsOnly(value: string): string {
  return value.replace(/\D/g, '');
}

function accountMatchesConfiguredSchool(smsAccountRaw: string, configuredAccountRaw: string): boolean {
  const configuredDigits = digitsOnly(configuredAccountRaw);
  const smsDigits = digitsOnly(smsAccountRaw);
  if (!configuredDigits || !smsDigits) return false;
  if (smsDigits === configuredDigits) return true;
  if (smsDigits.length >= 4 && configuredDigits.endsWith(smsDigits)) return true;
  if (configuredDigits.length >= 4 && smsDigits.endsWith(configuredDigits.slice(-4))) return true;
  return false;
}

function parseCbeSmsBody(rawText: string): {
  isDebit: boolean;
  accountDigits: string;
  txRef: string;
  amountEtb: number;
  paidAt: string;
} {
  const lower = rawText.toLowerCase();
  const isDebit = /\b(debited|withdrawn|transferred to|sent etb)\b/.test(lower) && !/\bcredited\b/.test(lower);
  const accountMatch = rawText.match(/(?:account|acct|a\/c)[\s#:*]*([0-9*xX-]{4,20})/i);
  const accountDigits = accountMatch ? digitsOnly(accountMatch[1]) : '';
  const refMatch = rawText.match(/\b(FT[A-Z0-9]{6,20}|REF[:\s-]*([A-Z0-9-]{6,32}))\b/i);
  const txRef = normalizePaymentTxRef(refMatch ? refMatch[2] || refMatch[1] : '');
  const amountMatch = rawText.match(/(?:ETB|Birr)\s*([0-9,]+(?:\.[0-9]{1,2})?)/i);
  const amountEtb = amountMatch ? Number(amountMatch[1].replace(/,/g, '')) : 0;
  const dateMatch = rawText.match(/(\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(?::\d{2})?)?)/);
  const paidAt = dateMatch ? dateMatch[1] : '';
  return {isDebit, accountDigits, txRef, amountEtb: Number.isFinite(amountEtb) ? amountEtb : 0, paidAt};
}

async function handlePostCbeSmsWebhook(
  request: Request,
  env: Env,
  ctx?: ExecutionContext,
): Promise<Response> {
  const corsHeaders: Record<string, string> = {'Cache-Control': 'no-store'};
  const expected = typeof env.PAYMENT_WEBHOOK_SECRET === 'string' ? env.PAYMENT_WEBHOOK_SECRET.trim() : '';
  const headerSecret =
    request.headers.get('X-Payment-Webhook-Secret')?.trim() ||
    (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim();
  if (!expected || !headerSecret || !(await constantTimeEqual(headerSecret, expected))) {
    return jsonResponse({ok: false, error: 'Unauthorized'}, 401, corsHeaders);
  }

  if (isOversizedContentLength(request, 64_000)) {
    return jsonResponse({ok: false, error: 'Request payload too large.'}, 413, corsHeaders);
  }
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonResponse({ok: false, error: 'Invalid JSON payload'}, 400, corsHeaders);
  }

  const config = await readPublicEnrollmentConfigFromDb(env.DB);
  const configuredAccount = config.accountNumber || '';
  if (!digitsOnly(configuredAccount)) {
    return jsonResponse({ok: true, ignored: true, reason: 'school_account_unconfigured'}, 200, corsHeaders);
  }

  const rawText = typeof body.message === 'string' ? body.message : typeof body.body === 'string' ? body.body : '';
  const parsed = parseCbeSmsBody(rawText);
  const accountHint =
    (typeof body.account === 'string' && body.account) ||
    (typeof body.accountNumber === 'string' && body.accountNumber) ||
    parsed.accountDigits;

  // Drop non-matching/personal account or debit SMS immediately in memory without storing or logging
  if (parsed.isDebit || !accountMatchesConfiguredSchool(accountHint, configuredAccount)) {
    return jsonResponse({ok: true, ignored: true, reason: 'non_school_account'}, 200, corsHeaders);
  }

  const txRef = normalizePaymentTxRef(body.txRef || parsed.txRef);
  const amountEtb = toNonNegativeFee(body.amountEtb ?? parsed.amountEtb);
  const paidAt = sanitizeOptionalText(body.paidAt || parsed.paidAt, 40) || null;
  const rawSender = sanitizeOptionalText(body.sender || body.rawSender, 40) || 'CBE';
  if (!txRef || !PAYMENT_TX_REF_RE.test(txRef) || amountEtb <= 0) {
    return jsonResponse({ok: true, ignored: true, reason: 'unparseable_credit'}, 200, corsHeaders);
  }

  await ensureSchemaUpgrades(env.DB);
  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO cbe_payment_sms (tx_ref, amount_etb, paid_at, raw_sender, matched_application_code, received_at)
     VALUES (?, ?, ?, ?, NULL, ?)
     ON CONFLICT (tx_ref) DO UPDATE SET
       amount_etb = excluded.amount_etb,
       paid_at = COALESCE(excluded.paid_at, cbe_payment_sms.paid_at),
       raw_sender = COALESCE(excluded.raw_sender, cbe_payment_sms.raw_sender),
       received_at = excluded.received_at`,
  )
    .bind(txRef, amountEtb, paidAt, rawSender, now)
    .run();

  const matchedPending = await env.DB.prepare(
    `SELECT application_code
     FROM online_enrollments
     WHERE decision_status = 'PENDING_APPROVAL'
       AND UPPER(COALESCE(payment_tx_ref, '')) = ?
     LIMIT 1`,
  )
    .bind(txRef)
    .first<{application_code: string}>()
    .catch(() => null);

  const smsPushTask = pushAdminCbePaymentSmsAlert(env, {
    txRef,
    amountEtb,
    matchedApplicationCode: matchedPending?.application_code ?? null,
  }).catch(() => {});
  if (ctx) ctx.waitUntil(smsPushTask);

  return jsonResponse({ok: true, txRef, amountEtb}, 200, corsHeaders);
}

async function handleGetAdminCbeSms(
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  await ensureSchemaUpgrades(env.DB);
  const res = await env.DB.prepare(
    `SELECT tx_ref, amount_etb, paid_at, raw_sender, matched_application_code, received_at
     FROM cbe_payment_sms
     ORDER BY received_at DESC
     LIMIT 50`,
  ).all<{
    tx_ref: string;
    amount_etb: number;
    paid_at: string | null;
    raw_sender: string | null;
    matched_application_code: string | null;
    received_at: string;
  }>();

  const items = (res.results || []).map((row) => ({
    txRef: row.tx_ref,
    amountEtb: Number(row.amount_etb || 0),
    paidAt: row.paid_at ?? null,
    rawSender: row.raw_sender ?? null,
    matchedApplicationCode: row.matched_application_code ?? null,
    receivedAt: row.received_at,
  }));

  return jsonResponse({ok: true, items}, 200, corsHeaders);
}

async function handlePostAutoMatchAllCbeSms(
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  await ensureSchemaUpgrades(env.DB);
  const cfg = await readPublicEnrollmentConfigFromDb(env.DB);

  const [pendingRes, smsRes] = await Promise.all([
    env.DB.prepare(
      `SELECT application_code, student_type, new_admission_subtype, expected_fee_etb, payment_tx_ref, applicant_json
       FROM online_enrollments
       WHERE decision_status = 'PENDING_APPROVAL'
       ORDER BY submitted_at DESC
       LIMIT 300`,
    ).all<{
      application_code: string;
      student_type: AdmissionStudentType;
      new_admission_subtype?: NewAdmissionSubtype | null;
      expected_fee_etb: number;
      payment_tx_ref?: string | null;
      applicant_json: string;
    }>(),
    env.DB.prepare(
      `SELECT tx_ref, amount_etb, paid_at, matched_application_code
       FROM cbe_payment_sms
       ORDER BY received_at DESC
       LIMIT 500`,
    ).all<{
      tx_ref: string;
      amount_etb: number;
      paid_at: string | null;
      matched_application_code: string | null;
    }>(),
  ]);

  const smsByRef = new Map<
    string,
    {txRef: string; amountEtb: number; paidAt: string | null; matchedApplicationCode: string | null}
  >();
  for (const s of smsRes.results || []) {
    const key = normalizePaymentTxRef(s.tx_ref);
    if (key) {
      smsByRef.set(key, {
        txRef: s.tx_ref,
        amountEtb: Number(s.amount_etb || 0),
        paidAt: s.paid_at ?? null,
        matchedApplicationCode: s.matched_application_code ?? null,
      });
    }
  }

  const results: Record<
    string,
    {
      ok: boolean;
      status: 'CBE SMS MATCHED' | 'AMOUNT MISMATCH' | 'ALREADY USED' | 'NOT FOUND IN SMS YET';
      txRef: string;
      amountEtb?: number;
      expectedAmount?: number;
      paidAt?: string | null;
      matchedApplicationCode?: string | null;
    }
  > = {};

  let matchedCount = 0;
  let mismatchCount = 0;
  let notFoundCount = 0;

  for (const row of pendingRes.results || []) {
    const appCode = String(row.application_code || '').toUpperCase();
    let applicantTx = '';
    try {
      const parsed = JSON.parse(row.applicant_json || '{}') as Record<string, unknown>;
      applicantTx =
        (typeof parsed.paymentTxRef === 'string' && parsed.paymentTxRef) ||
        (typeof parsed.paymentReference === 'string' && parsed.paymentReference) ||
        '';
    } catch {
      applicantTx = '';
    }
    const txRef = normalizePaymentTxRef(row.payment_tx_ref || applicantTx);
    let expectedAmount = toNonNegativeFee(row.expected_fee_etb);
    if (expectedAmount <= 0) {
      expectedAmount = resolveExpectedFeeEtb(cfg, row.student_type, row.new_admission_subtype);
    }

    if (!txRef || !PAYMENT_TX_REF_RE.test(txRef)) {
      results[appCode] = {
        ok: true,
        status: 'NOT FOUND IN SMS YET',
        txRef: txRef || '',
        expectedAmount,
      };
      notFoundCount += 1;
      continue;
    }

    const sms = smsByRef.get(txRef);
    if (!sms) {
      results[appCode] = {
        ok: true,
        status: 'NOT FOUND IN SMS YET',
        txRef,
        expectedAmount,
      };
      notFoundCount += 1;
      continue;
    }

    if (sms.matchedApplicationCode && sms.matchedApplicationCode !== appCode) {
      results[appCode] = {
        ok: true,
        status: 'ALREADY USED',
        txRef: sms.txRef,
        amountEtb: sms.amountEtb,
        expectedAmount,
        paidAt: sms.paidAt,
        matchedApplicationCode: sms.matchedApplicationCode,
      };
      mismatchCount += 1;
      continue;
    }

    if (expectedAmount > 0 && Math.abs(sms.amountEtb - expectedAmount) > 0.01) {
      results[appCode] = {
        ok: true,
        status: 'AMOUNT MISMATCH',
        txRef: sms.txRef,
        amountEtb: sms.amountEtb,
        expectedAmount,
        paidAt: sms.paidAt,
      };
      mismatchCount += 1;
      continue;
    }

    results[appCode] = {
      ok: true,
      status: 'CBE SMS MATCHED',
      txRef: sms.txRef,
      amountEtb: sms.amountEtb,
      expectedAmount,
      paidAt: sms.paidAt,
      matchedApplicationCode: sms.matchedApplicationCode,
    };
    matchedCount += 1;
  }

  return jsonResponse(
    {
      ok: true,
      results,
      matchedCount,
      mismatchCount,
      notFoundCount,
    },
    200,
    corsHeaders,
  );
}

async function handleGetCheckPayment(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  await ensureSchemaUpgrades(env.DB);
  const url = new URL(request.url);
  const txRef = normalizePaymentTxRef(url.searchParams.get('ref'));
  let expectedAmount = toNonNegativeFee(url.searchParams.get('expected'));
  const appCode = sanitizeOptionalText(url.searchParams.get('appCode'), 32).toUpperCase();

  if (expectedAmount <= 0 && appCode && APPLICATION_CODE_RE.test(appCode)) {
    const enrollRow = await env.DB.prepare(
      `SELECT student_type, new_admission_subtype, expected_fee_etb
       FROM online_enrollments
       WHERE application_code = ?
       LIMIT 1`,
    )
      .bind(appCode)
      .first<{
        student_type: AdmissionStudentType;
        new_admission_subtype?: NewAdmissionSubtype | null;
        expected_fee_etb: number;
      }>();
    if (enrollRow) {
      expectedAmount = toNonNegativeFee(enrollRow.expected_fee_etb);
      if (expectedAmount <= 0) {
        const cfg = await readPublicEnrollmentConfigFromDb(env.DB);
        expectedAmount = resolveExpectedFeeEtb(
          cfg,
          enrollRow.student_type,
          enrollRow.new_admission_subtype,
        );
      }
    }
  }

  if (!txRef || !PAYMENT_TX_REF_RE.test(txRef)) {
    return jsonResponse(
      {ok: true, status: 'NOT FOUND IN SMS YET', txRef},
      200,
      corsHeaders,
    );
  }

  const row = await env.DB.prepare(
    `SELECT tx_ref, amount_etb, paid_at, raw_sender, matched_application_code, received_at
     FROM cbe_payment_sms
     WHERE tx_ref = ?
     LIMIT 1`,
  )
    .bind(txRef)
    .first<{
      tx_ref: string;
      amount_etb: number;
      paid_at: string | null;
      raw_sender: string | null;
      matched_application_code: string | null;
      received_at: string;
    }>();

  if (!row) {
    return jsonResponse({ok: true, status: 'NOT FOUND IN SMS YET', txRef}, 200, corsHeaders);
  }

  if (row.matched_application_code && row.matched_application_code !== appCode) {
    return jsonResponse(
      {
        ok: true,
        status: 'ALREADY USED',
        txRef: row.tx_ref,
        amountEtb: Number(row.amount_etb),
        paidAt: row.paid_at,
        matchedApplicationCode: row.matched_application_code,
      },
      200,
      corsHeaders,
    );
  }

  if (expectedAmount > 0 && Math.abs(Number(row.amount_etb) - expectedAmount) > 0.01) {
    return jsonResponse(
      {
        ok: true,
        status: 'AMOUNT MISMATCH',
        txRef: row.tx_ref,
        amountEtb: Number(row.amount_etb),
        expectedAmount,
        paidAt: row.paid_at,
      },
      200,
      corsHeaders,
    );
  }

  return jsonResponse(
    {
      ok: true,
      status: 'CBE SMS MATCHED',
      txRef: row.tx_ref,
      amountEtb: Number(row.amount_etb),
      paidAt: row.paid_at,
      matchedApplicationCode: row.matched_application_code || null,
    },
    200,
    corsHeaders,
  );
}

const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';
let cachedResolvedGeminiModel: string | null = null;

function normalizeGeminiModel(raw: unknown): string {
  if (typeof raw !== 'string') return DEFAULT_GEMINI_MODEL;
  let model = raw.trim();
  if (!model) return DEFAULT_GEMINI_MODEL;
  model = model.replace(/^models\//i, '');
  model = model.replace(/:(?:stream)?generateContent$/i, '');
  model = model.trim().replace(/^\/+|\/+$/g, '');
  if (!model || !/^[a-zA-Z0-9._-]+$/.test(model)) {
    return DEFAULT_GEMINI_MODEL;
  }
  return model;
}

async function resolveGeminiModel(apiKey: string, rawConfigModel?: string): Promise<string> {
  const normalized = normalizeGeminiModel(rawConfigModel);
  if (rawConfigModel && typeof rawConfigModel === 'string' && rawConfigModel.trim() && normalized !== DEFAULT_GEMINI_MODEL) {
    return normalized;
  }
  if (cachedResolvedGeminiModel) {
    return cachedResolvedGeminiModel;
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models', {
      headers: {'x-goog-api-key': apiKey},
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (res.ok) {
      const data = (await res.json()) as {
        models?: Array<{
          name?: string;
          supportedGenerationMethods?: string[];
        }>;
      };
      const modelsList = data.models || [];
      const validModels: string[] = [];
      for (const m of modelsList) {
        const methods = m.supportedGenerationMethods || [];
        if (!methods.includes('generateContent')) continue;
        const slug = (m.name || '').replace(/^models\//i, '').toLowerCase();
        if (!slug) continue;
        if (
          slug.includes('embed') ||
          slug.includes('imagen') ||
          slug.includes('veo') ||
          slug.includes('tts') ||
          slug.includes('audio') ||
          slug.includes('bison')
        ) {
          continue;
        }
        validModels.push(slug);
      }
      const best35 =
        validModels.find((s) => s.includes('3.5') && s.includes('flash')) ||
        validModels.find((s) => s.includes('3.5'));
      const bestFlash = validModels.find((s) => s.includes('flash')) || validModels[0];
      const selected = best35 || bestFlash || normalized;
      cachedResolvedGeminiModel = selected;
      return selected;
    }
  } catch {
    // fallback
  }
  return normalized;
}

type GeminiErrorCode =
  | 'missing_api_key'
  | 'model_not_found'
  | 'rate_limited'
  | 'timeout'
  | 'upstream_error';

async function fetchGeminiOnce(
  apiKey: string,
  model: string,
  methodPath: 'generateContent' | 'streamGenerateContent',
  payload: unknown,
  timeoutMs: number,
  stream: boolean,
): Promise<
  | {ok: true; response: Response}
  | {ok: false; status: number; code: GeminiErrorCode; error: string}
> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:${methodPath}${stream ? '?alt=sse' : ''}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let keepTimerForStream = false;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (res.status === 429) {
      return {
        ok: false,
        status: 429,
        code: 'rate_limited',
        error: 'Quota limit reached. Try again after reset.',
      };
    }
    if (res.status === 404) {
      return {
        ok: false,
        status: 404,
        code: 'model_not_found',
        error: 'Configured AI model was not found.',
      };
    }
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        code: 'upstream_error',
        error: `AI request failed (HTTP ${res.status}).`,
      };
    }
    keepTimerForStream = stream;
    return {ok: true, response: res};
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return {
        ok: false,
        status: 504,
        code: 'timeout',
        error: 'AI request timed out. Please try again.',
      };
    }
    return {
      ok: false,
      status: 502,
      code: 'upstream_error',
      error: 'Could not reach AI service.',
    };
  } finally {
    if (!keepTimerForStream) clearTimeout(timer);
  }
}

async function callGeminiApi(
  env: Env,
  path: 'generateContent' | 'streamGenerateContent',
  payload: unknown,
  timeoutMs: number,
  stream = false,
): Promise<
  | {ok: true; response: Response}
  | {ok: false; status: number; code: GeminiErrorCode; error: string}
> {
  const apiKey = typeof env.GEMINI_API_KEY === 'string' ? env.GEMINI_API_KEY.trim() : '';
  if (!apiKey) {
    return {
      ok: false,
      status: 503,
      code: 'missing_api_key',
      error: 'AI service key is not configured on the Worker.',
    };
  }
  const resolvedModel = await resolveGeminiModel(apiKey, env.GEMINI_MODEL);
  let attempt = await fetchGeminiOnce(
    apiKey,
    resolvedModel,
    path,
    payload,
    timeoutMs,
    stream,
  );
  if (!attempt.ok && attempt.status === 404) {
    cachedResolvedGeminiModel = null;
    const fallbackModel = resolvedModel !== DEFAULT_GEMINI_MODEL ? DEFAULT_GEMINI_MODEL : 'gemini-1.5-flash';
    attempt = await fetchGeminiOnce(
      apiKey,
      fallbackModel,
      path,
      payload,
      timeoutMs,
      stream,
    );
  }
  return attempt;
}

async function handlePostReadReceipt(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  let body: {applicationCode?: unknown};
  try {
    body = (await request.json()) as {applicationCode?: unknown};
  } catch {
    return jsonResponse({ok: false, error: 'Invalid JSON request body.'}, 400, corsHeaders);
  }
  const applicationCode = sanitizeOptionalText(body.applicationCode, 32).toUpperCase();
  if (!APPLICATION_CODE_RE.test(applicationCode)) {
    return jsonResponse({ok: false, error: 'Invalid application code.'}, 400, corsHeaders);
  }

  const obj = await env.MEDIA.get(`media/enrollmentReceipt/${applicationCode}`);
  if (!obj) {
    return jsonResponse(
      {ok: false, code: 'receipt_not_found', error: 'Receipt image not found in storage.'},
      404,
      corsHeaders,
    );
  }
  const buf = await obj.arrayBuffer();
  const base64 = bytesToBase64(new Uint8Array(buf));
  const mimeType = obj.httpMetadata?.contentType || 'image/jpeg';
  const config = await readPublicEnrollmentConfigFromDb(env.DB);
  const configuredDigits = digitsOnly(config.accountNumber || '');

  const aiResult = await callGeminiApi(
    env,
    'generateContent',
    {
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: 'Extract payment receipt details as strict JSON with keys: txRef (string or null), amountEtb (number or null), paidAt (string or null), destinationDigits (digits string or null). Do not include markdown or extra text.',
            },
            {inlineData: {mimeType, data: base64}},
          ],
        },
      ],
      generationConfig: {
        responseMimeType: 'application/json',
        temperature: 0,
      },
    },
    12000,
  );
  if (!aiResult.ok) {
    return jsonResponse(
      {ok: false, code: aiResult.code, error: aiResult.error},
      aiResult.status,
      corsHeaders,
    );
  }

  const rawJson = (await aiResult.response.json()) as {
    candidates?: Array<{content?: {parts?: Array<{text?: string}>}}>;
  };
  const text = rawJson.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
  let extracted: {
    txRef?: unknown;
    amountEtb?: unknown;
    paidAt?: unknown;
    destinationDigits?: unknown;
  } = {};
  try {
    extracted = JSON.parse(text) as typeof extracted;
  } catch {
    extracted = {};
  }

  const destinationDigits = digitsOnly(typeof extracted.destinationDigits === 'string' ? extracted.destinationDigits : '');
  const matchesSchoolAccount =
    Boolean(configuredDigits && destinationDigits) &&
    accountMatchesConfiguredSchool(destinationDigits, configuredDigits);

  return jsonResponse(
    {
      ok: true,
      hint: {
        txRef: normalizePaymentTxRef(extracted.txRef) || null,
        amountEtb: extracted.amountEtb !== null && extracted.amountEtb !== undefined ? toNonNegativeFee(extracted.amountEtb) : null,
        paidAt: sanitizeOptionalText(extracted.paidAt, 60) || null,
        destinationDigits: destinationDigits ? `****${destinationDigits.slice(-4)}` : null,
        matchesSchoolAccount,
        flag: destinationDigits && !matchesSchoolAccount ? 'NON_SCHOOL_ACCOUNT' : null,
      },
    },
    200,
    corsHeaders,
  );
}

// ---------------------------------------------------------------------------
// Cloud-Synced 7-Day Recycle Bin (Admin only)
// ---------------------------------------------------------------------------
async function handleGetRecycleBin(
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  await ensureSchemaUpgrades(env.DB);
  await purgeExpiredRecycleBin(env).catch(() => {});
  const res = await env.DB.prepare(
    `SELECT collection, record_id, payload_json, updated_at, deleted_at, purge_at
     FROM sync_records
     WHERE deleted_at IS NOT NULL
     ORDER BY deleted_at DESC
     LIMIT 300`,
  ).all<{
    collection: string;
    record_id: string;
    payload_json: string;
    updated_at: string;
    deleted_at: string;
    purge_at: string | null;
  }>();

  const nowMs = Date.now();
  const items = (res.results || []).map((row) => {
    let displayName = row.record_id;
    try {
      const parsed = JSON.parse(row.payload_json) as Record<string, unknown>;
      if (typeof parsed.fullName === 'string' && parsed.fullName.trim()) {
        displayName = parsed.fullName.trim();
      } else if (typeof parsed.name === 'string' && parsed.name.trim()) {
        displayName = parsed.name.trim();
      } else if (typeof parsed.title === 'string' && parsed.title.trim()) {
        displayName = parsed.title.trim();
      } else if (typeof parsed.label === 'string' && parsed.label.trim()) {
        displayName = parsed.label.trim();
      }
    } catch {
      // keep ID fallback
    }
    const purgeAt = row.purge_at || computePurgeAtIso(row.deleted_at);
    const msLeft = Date.parse(purgeAt) - nowMs;
    const daysLeft = Math.max(0, Math.ceil(msLeft / (24 * 60 * 60 * 1000)));
    return {
      collection: row.collection,
      recordId: row.record_id,
      displayName,
      deletedAt: row.deleted_at,
      purgeAt,
      daysLeft,
      updatedAt: row.updated_at,
    };
  });

  return jsonResponse({ok: true, items}, 200, corsHeaders);
}

async function handlePostRecycleBinRestore(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  await ensureSchemaUpgrades(env.DB);
  let body: {collection?: unknown; recordId?: unknown};
  try {
    body = (await request.json()) as {collection?: unknown; recordId?: unknown};
  } catch {
    return jsonResponse({ok: false, error: 'Invalid JSON request body.'}, 400, corsHeaders);
  }
  const collection = typeof body.collection === 'string' ? body.collection.trim() : '';
  const recordId = typeof body.recordId === 'string' ? body.recordId.trim() : '';
  if (!ALLOWED_COLLECTIONS.has(collection) || !recordId) {
    return jsonResponse({ok: false, error: 'Invalid collection or recordId.'}, 400, corsHeaders);
  }

  const row = await env.DB.prepare(
    `SELECT payload_json FROM sync_records WHERE collection = ? AND record_id = ? LIMIT 1`,
  )
    .bind(collection, recordId)
    .first<{payload_json: string}>();
  if (!row) {
    return jsonResponse({ok: false, error: 'Record not found.'}, 404, corsHeaders);
  }

  const now = new Date().toISOString();
  let parsed: Record<string, unknown> = {id: recordId};
  try {
    const candidate = JSON.parse(row.payload_json) as unknown;
    if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
      parsed = candidate as Record<string, unknown>;
    }
  } catch {
    parsed = {id: recordId};
  }
  delete parsed.deletedAt;
  delete parsed.purgeAt;
  parsed.updatedAt = now;

  await env.DB.prepare(
    `UPDATE sync_records
     SET payload_json = ?, deleted_at = NULL, purge_at = NULL, updated_at = ?
     WHERE collection = ? AND record_id = ?`,
  )
    .bind(JSON.stringify(parsed), now, collection, recordId)
    .run();

  const actor = await resolveAuditActor(request, env, null);
  await recordAuditEvent(env, {
    actionType: 'RESTORED',
    collection,
    recordId,
    summary: `Restored ${collection}/${recordId} from Recycle Bin`,
    actorId: actor.actorId,
    actorName: actor.actorName,
    actorRole: actor.actorRole,
    beforeJson: row.payload_json,
    afterJson: JSON.stringify(parsed),
  });

  return jsonResponse({ok: true, collection, recordId, restoredAt: now}, 200, corsHeaders);
}

async function handlePostRecycleBinPurge(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  await ensureSchemaUpgrades(env.DB);
  let body: {collection?: unknown; recordId?: unknown};
  try {
    body = (await request.json()) as {collection?: unknown; recordId?: unknown};
  } catch {
    return jsonResponse({ok: false, error: 'Invalid JSON request body.'}, 400, corsHeaders);
  }
  const collection = typeof body.collection === 'string' ? body.collection.trim() : '';
  const recordId = typeof body.recordId === 'string' ? body.recordId.trim() : '';
  if (!ALLOWED_COLLECTIONS.has(collection) || !recordId) {
    return jsonResponse({ok: false, error: 'Invalid collection or recordId.'}, 400, corsHeaders);
  }

  const row = await env.DB.prepare(
    `SELECT payload_json FROM sync_records WHERE collection = ? AND record_id = ? LIMIT 1`,
  )
    .bind(collection, recordId)
    .first<{payload_json: string}>();

  const stmts: D1PreparedStatement[] = [
    env.DB.prepare(`DELETE FROM sync_records WHERE collection = ? AND record_id = ?`).bind(
      collection,
      recordId,
    ),
  ];
  if (collection === 'students') {
    stmts.push(env.DB.prepare(`DELETE FROM school_credentials WHERE student_id = ?`).bind(recordId));
  } else if (collection === 'teachers') {
    stmts.push(env.DB.prepare(`DELETE FROM school_credentials WHERE teacher_id = ?`).bind(recordId));
  }
  await runBatchChunked(env.DB, stmts);

  if (collection === 'students' || collection === 'teachers') {
    try {
      await env.DB.prepare(
        `DELETE FROM telegram_links WHERE LOWER(TRIM(linked_record_id)) = LOWER(TRIM(?))`,
      )
        .bind(recordId)
        .run();
    } catch {
      // Non-fatal if telegram_links table is not yet initialized
    }
  }

  if (row?.payload_json) {
    const r2Keys = extractOrphanedR2KeysFromPayload(collection, recordId, row.payload_json);
    await deleteOrphanedR2Keys(env.MEDIA, r2Keys);
  }
  const actor = await resolveAuditActor(request, env, null);
  await recordAuditEvent(env, {
    actionType: 'PERMANENT_PURGED',
    collection,
    recordId,
    summary: `Permanently purged ${collection}/${recordId}`,
    actorId: actor.actorId,
    actorName: actor.actorName,
    actorRole: actor.actorRole,
    beforeJson: row?.payload_json || null,
    afterJson: null,
  });

  return jsonResponse({ok: true, collection, recordId, purged: true}, 200, corsHeaders);
}

// ---------------------------------------------------------------------------
// Admin-Only Zero-PII Gemini Assistant & Streaming Strategy Chat
// ---------------------------------------------------------------------------
function sanitizeAggregateMetrics(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const src = raw as Record<string, unknown>;
  const safe: Record<string, unknown> = {};
  for (const key of ['totalActive', 'femalePct', 'overallPassRate', 'totalMarksAvg', 'totalTeachers', 'totalFolders']) {
    if (typeof src[key] === 'number' || (typeof src[key] === 'string' && /^\d+(\.\d+)?$/.test(src[key]))) {
      safe[key] = Number(src[key]);
    }
  }
  if (Array.isArray(src.byGrade)) {
    safe.byGrade = src.byGrade.slice(0, 10).map((g) => {
      const obj = (g && typeof g === 'object' ? g : {}) as Record<string, unknown>;
      return {
        grade: sanitizeShortText(obj.grade, 'Grade', 24),
        total: Number(obj.total || 0),
        male: Number(obj.male || 0),
        female: Number(obj.female || 0),
      };
    });
  }
  if (Array.isArray(src.subjectStats)) {
    safe.subjectStats = src.subjectStats.slice(0, 30).map((s) => {
      const obj = (s && typeof s === 'object' ? s : {}) as Record<string, unknown>;
      return {
        name: sanitizeShortText(obj.name, 'Subject', 60),
        code: sanitizeShortText(obj.code, '', 16),
        avg: Number(obj.avg || 0),
        passRate: Number(obj.passRate || 0),
        count: Number(obj.count || 0),
      };
    });
  }
  return safe;
}

function languageLabel(lang: unknown): string {
  if (lang === 'am') return 'Amharic';
  if (lang === 'en') return 'English';
  return 'Afaan Oromo';
}

let part5TablesReady = false;

async function ensurePart5Tables(env: Env): Promise<void> {
  if (part5TablesReady) return;
  try {
    await env.DB.batch([
      env.DB.prepare(
        `CREATE TABLE IF NOT EXISTS admin_assistant_memory (
          memory_id TEXT PRIMARY KEY,
          category TEXT NOT NULL CHECK (category IN ('RULE', 'GOAL', 'PREFERENCE', 'NOTE')),
          content TEXT NOT NULL,
          is_active INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )`,
      ),
      env.DB.prepare(
        `CREATE INDEX IF NOT EXISTS idx_admin_assistant_memory_active_updated
         ON admin_assistant_memory (is_active, updated_at DESC)`,
      ),
    ]);
    part5TablesReady = true;
  } catch {
    // non-fatal if already initialized
  }
}

async function enforceAdminOnlyRequest(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response | null> {
  const headerRole = request.headers.get('X-School-Role')?.trim();
  if (headerRole && headerRole !== 'Admin' && headerRole !== 'MASTER_ADMIN') {
    return jsonResponse(
      {ok: false, error: 'Admin access required for Assistant.'},
      403,
      corsHeaders,
    );
  }
  const deviceId = resolveRequestDeviceId(request);
  if (deviceId) {
    try {
      const row = await getDeviceSessionRow(env.DB, deviceId);
      if (row) {
        if (row.status === 'banned') {
          return jsonResponse(
            {ok: false, status: 'banned', error: 'This device has been banned by the school Admin.'},
            403,
            corsHeaders,
          );
        }
        if (row.status === 'logged_out') {
          return jsonResponse(
            {ok: false, status: 'logged_out', error: 'Session expired — please sign in again.'},
            401,
            corsHeaders,
          );
        }
        if (row.role !== 'Admin' && row.role !== 'MASTER_ADMIN') {
          return jsonResponse(
            {ok: false, error: 'Admin access required for Assistant.'},
            403,
            corsHeaders,
          );
        }
      }
    } catch {
      // fail safely if device table unavailable
    }
  }
  return null;
}

function containsSensitiveMemoryData(raw: string): string | null {
  const text = raw.trim();
  if (!text) return 'Memory text cannot be empty.';
  if (
    /\b(password|passwd|pwd|pbkdf2|password_hash|password_salt|recovery\s*pin|pin\s*code|sync\s*key|x-school-sync-key|api\s*key|gemini_api_key|webhook\s*secret|bearer\s+)\b/i.test(
      text,
    )
  ) {
    return 'Assistant Memory cannot store passwords, PINs, salts, hashes, or API/sync keys.';
  }
  if (/AIza[0-9A-Za-z_-]{20,}/.test(text)) {
    return 'Detected an API key pattern. Assistant Memory cannot store credentials.';
  }
  if (
    /\b(fin|fan|oeb\s*stu|stu\s*number|grade\s*8\s*code|enr-|tch-)\b/i.test(text) &&
    /\d{4,}/.test(text)
  ) {
    return 'Do not store student or teacher IDs, FIN/FAN numbers, or OEB codes in Assistant Memory.';
  }
  if (/(\+?251[\s-]?[79]\d{8})|(\b0[79]\d{8}\b)|(\b\d{12}\b)|(\b\d{16}\b)/.test(text)) {
    return 'Do not store phone numbers or 12/16-digit FIN/FAN numbers in Assistant Memory.';
  }
  return null;
}

function scrubExternalText(raw: unknown, maxLen = 160): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/(\+?251[\s-]?[79]\d{8})|(\b0[79]\d{8}\b)/g, '[redacted-phone]')
    .replace(/\b(ENR|TCH)-\d{4}-\d+\b/gi, '[redacted-id]')
    .replace(/\b\d{12,16}\b/g, '[redacted-num]')
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[redacted-key]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

const FORBIDDEN_CONTEXT_KEYS = new Set([
  'fullname',
  'studentname',
  'teachername',
  'mothername',
  'fathername',
  'emergencycontactname',
  'emergencycontactnumber',
  'phone',
  'phonenumber',
  'address',
  'residentialaddress',
  'fin',
  'fan',
  'oebstucode',
  'grade8admissioncode',
  'enrollmentid',
  'teacherid',
  'studentid',
  'password',
  'passwordhash',
  'passwordsalt',
  'pin',
  'pinhash',
  'salt',
  'hash',
  'synckey',
]);

function sanitizeLiveSchoolContext(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const cleanValue = (val: unknown, depth: number): unknown => {
    if (depth > 4) return null;
    if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
    if (typeof val === 'boolean' || val === null) return val;
    if (typeof val === 'string') return scrubExternalText(val, 100);
    if (Array.isArray(val)) {
      return val.slice(0, 50).map((item) => cleanValue(item, depth + 1));
    }
    if (typeof val === 'object') {
      const obj = val as Record<string, unknown>;
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(obj)) {
        if (FORBIDDEN_CONTEXT_KEYS.has(k.toLowerCase())) continue;
        out[k.slice(0, 48)] = cleanValue(v, depth + 1);
      }
      return out;
    }
    return null;
  };
  return (cleanValue(raw, 0) as Record<string, unknown>) || {};
}

const ALLOWED_ASSISTANT_ACTION_TYPES = new Set([
  'SEND_ANNOUNCEMENT',
  'PUBLISH_MATERIAL',
  'TOGGLE_DETAILED_MARKS',
  'DRAFT_OFFICIAL_LETTER',
  'OPEN_PENDING_APPROVALS',
  'RUN_TERM_READINESS_CHECK',
  'TRIGGER_CLOUD_SYNC',
  'OPEN_PROMOTION_PREVIEW',
  'SAVE_MEMORY_RULE',
  'DELETE_MEMORY_RULE',
  'NAVIGATE_VIEW',
]);

const SAFE_AUTO_RUN_TYPES = new Set([
  'DRAFT_OFFICIAL_LETTER',
  'OPEN_PENDING_APPROVALS',
  'RUN_TERM_READINESS_CHECK',
  'TRIGGER_CLOUD_SYNC',
  'SAVE_MEMORY_RULE',
  'NAVIGATE_VIEW',
]);

function sanitizeProposedActions(raw: unknown): Array<Record<string, unknown>> {
  if (!Array.isArray(raw)) return [];
  const validated: Array<Record<string, unknown>> = [];
  for (let i = 0; i < Math.min(raw.length, 5); i++) {
    const item = raw[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const type = typeof obj.type === 'string' ? obj.type.trim().toUpperCase() : '';
    if (!ALLOWED_ASSISTANT_ACTION_TYPES.has(type)) continue;
    const title = sanitizeShortText(obj.title, type.replace(/_/g, ' '), 100);
    const summary = sanitizeOptionalText(obj.summary, 280) || title;
    const impact = sanitizeOptionalText(obj.impact, 200) || 'Executes this Admin action directly inside your workspace.';
    const params =
      obj.params && typeof obj.params === 'object' && !Array.isArray(obj.params)
        ? (obj.params as Record<string, unknown>)
        : {};
    // Strip any secret keys from action params
    const safeParams: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(params)) {
      if (FORBIDDEN_CONTEXT_KEYS.has(k.toLowerCase())) continue;
      if (typeof v === 'string') safeParams[k] = v.slice(0, 3500);
      else if (typeof v === 'number' || typeof v === 'boolean') safeParams[k] = v;
      else if (Array.isArray(v)) {
        safeParams[k] = v
          .slice(0, 40)
          .filter((x) => typeof x === 'string' || typeof x === 'number')
          .map((x) => (typeof x === 'string' ? x.slice(0, 120) : x));
      }
    }
    const riskLevel = SAFE_AUTO_RUN_TYPES.has(type) ? 'safe' : 'confirm';
    if (type === 'SAVE_MEMORY_RULE') {
      const memText = typeof safeParams.content === 'string' ? safeParams.content : '';
      if (!memText || containsSensitiveMemoryData(memText)) continue;
    }
    validated.push({
      id: `act-${Date.now()}-${i}`,
      type,
      riskLevel,
      title,
      summary,
      impact,
      params: safeParams,
    });
  }
  return validated;
}

interface AssistantMemoryRow {
  memory_id: string;
  category: string;
  content: string;
  is_active: number;
  created_at: string;
  updated_at: string;
}

function mapMemoryRow(row: AssistantMemoryRow) {
  return {
    memoryId: row.memory_id,
    category:
      row.category === 'RULE' ||
      row.category === 'GOAL' ||
      row.category === 'PREFERENCE' ||
      row.category === 'NOTE'
        ? row.category
        : 'NOTE',
    content: row.content,
    isActive: Number(row.is_active) === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function handleGetAssistantMemory(
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  await ensurePart5Tables(env);
  const res = await env.DB.prepare(
    `SELECT memory_id, category, content, is_active, created_at, updated_at
     FROM admin_assistant_memory
     ORDER BY is_active DESC, updated_at DESC
     LIMIT 100`,
  ).all<AssistantMemoryRow>();
  return jsonResponse(
    {ok: true, items: (res.results || []).map(mapMemoryRow)},
    200,
    corsHeaders,
  );
}

async function handlePostAssistantMemory(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  await ensurePart5Tables(env);
  let body: {memoryId?: unknown; category?: unknown; content?: unknown; isActive?: unknown};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ok: false, error: 'Invalid JSON body.'}, 400, corsHeaders);
  }
  const rawCat = typeof body.category === 'string' ? body.category.trim().toUpperCase() : 'RULE';
  const category =
    rawCat === 'RULE' || rawCat === 'GOAL' || rawCat === 'PREFERENCE' || rawCat === 'NOTE'
      ? rawCat
      : 'RULE';
  const content = typeof body.content === 'string' ? body.content.trim().slice(0, 500) : '';
  const sensitiveErr = containsSensitiveMemoryData(content);
  if (sensitiveErr) {
    return jsonResponse({ok: false, error: sensitiveErr}, 400, corsHeaders);
  }
  const now = new Date().toISOString();
  const memoryId =
    typeof body.memoryId === 'string' && body.memoryId.trim()
      ? body.memoryId.trim().slice(0, 80)
      : `MEM-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const isActive = body.isActive === false ? 0 : 1;

  await env.DB.prepare(
    `INSERT INTO admin_assistant_memory (memory_id, category, content, is_active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(memory_id) DO UPDATE SET
       category = excluded.category,
       content = excluded.content,
       is_active = excluded.is_active,
       updated_at = excluded.updated_at`,
  )
    .bind(memoryId, category, content, isActive, now, now)
    .run();

  return jsonResponse(
    {
      ok: true,
      item: {
        memoryId,
        category,
        content,
        isActive: isActive === 1,
        createdAt: now,
        updatedAt: now,
      },
    },
    200,
    corsHeaders,
  );
}

async function handlePatchAssistantMemory(
  memoryId: string,
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  await ensurePart5Tables(env);
  if (!memoryId) {
    return jsonResponse({ok: false, error: 'memoryId is required.'}, 400, corsHeaders);
  }
  let body: {category?: unknown; content?: unknown; isActive?: unknown};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ok: false, error: 'Invalid JSON body.'}, 400, corsHeaders);
  }
  const existing = await env.DB.prepare(
    `SELECT memory_id, category, content, is_active, created_at, updated_at
     FROM admin_assistant_memory
     WHERE memory_id = ?`,
  )
    .bind(memoryId)
    .all<AssistantMemoryRow>();
  const row = existing.results?.[0];
  if (!row) {
    return jsonResponse({ok: false, error: 'Memory rule not found.'}, 404, corsHeaders);
  }
  const rawCat = typeof body.category === 'string' ? body.category.trim().toUpperCase() : row.category;
  const category =
    rawCat === 'RULE' || rawCat === 'GOAL' || rawCat === 'PREFERENCE' || rawCat === 'NOTE'
      ? rawCat
      : row.category;
  const content =
    typeof body.content === 'string' ? body.content.trim().slice(0, 500) : row.content;
  const sensitiveErr = containsSensitiveMemoryData(content);
  if (sensitiveErr) {
    return jsonResponse({ok: false, error: sensitiveErr}, 400, corsHeaders);
  }
  const isActive =
    typeof body.isActive === 'boolean' ? (body.isActive ? 1 : 0) : row.is_active;
  const now = new Date().toISOString();

  await env.DB.prepare(
    `UPDATE admin_assistant_memory
     SET category = ?, content = ?, is_active = ?, updated_at = ?
     WHERE memory_id = ?`,
  )
    .bind(category, content, isActive, now, memoryId)
    .run();

  return jsonResponse(
    {
      ok: true,
      item: {
        memoryId,
        category,
        content,
        isActive: isActive === 1,
        createdAt: row.created_at,
        updatedAt: now,
      },
    },
    200,
    corsHeaders,
  );
}

async function handleDeleteAssistantMemory(
  memoryId: string,
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  await ensurePart5Tables(env);
  if (!memoryId) {
    return jsonResponse({ok: false, error: 'memoryId is required.'}, 400, corsHeaders);
  }
  await env.DB.prepare(`DELETE FROM admin_assistant_memory WHERE memory_id = ?`)
    .bind(memoryId)
    .run();
  return jsonResponse({ok: true, deletedId: memoryId}, 200, corsHeaders);
}



async function handlePostAdminAiAssist(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  let body: {
    mode?: unknown;
    language?: unknown;
    letterType?: unknown;
    topic?: unknown;
    metrics?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ok: false, error: 'Invalid JSON request body.'}, 400, corsHeaders);
  }

  const mode = body.mode === 'analytics_insight' ? 'analytics_insight' : 'official_letter';
  const langName = languageLabel(body.language);
  let prompt = '';

  if (mode === 'official_letter') {
    const letterType = sanitizeOptionalText(body.letterType, 32) || 'official';
    const topic = sanitizeOptionalText(body.topic, 300);
    prompt = `Write a formal, concise school letter body in ${langName} for Biftu Bari Secondary School (Kore Woreda). Letter type: ${letterType}. Topic/guidance: ${topic || 'General school communication'}. Do not invent personal names, student IDs, phone numbers, or addresses—use bracketed placeholders like [Name] if needed. Output only the letter body text.`;
  } else {
    const metrics = sanitizeAggregateMetrics(body.metrics);
    prompt = `Analyze these strictly anonymous aggregate secondary school statistics and provide 4 concise, actionable recommendations in ${langName} for the school director:\n${JSON.stringify(metrics)}`;
  }

  const aiResult = await callGeminiApi(
    env,
    'generateContent',
    {
      contents: [{role: 'user', parts: [{text: prompt}]}],
      generationConfig: {temperature: 0.3},
    },
    12000,
  );
  if (!aiResult.ok) {
    return jsonResponse(
      {ok: false, code: aiResult.code, error: aiResult.error},
      aiResult.status,
      corsHeaders,
    );
  }

  const data = (await aiResult.response.json()) as {
    candidates?: Array<{content?: {parts?: Array<{text?: string}>}}>;
  };
  const text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || '';
  return jsonResponse({ok: true, text}, 200, corsHeaders);
}

async function handlePostAdminAiChat(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  await ensurePart5Tables(env);
  let body: {
    language?: unknown;
    messages?: unknown;
    snapshot?: unknown;
    liveContext?: unknown;
    memoryRules?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ok: false, error: 'Invalid JSON request body.'}, 400, corsHeaders);
  }

  const langName = languageLabel(body.language);
  const rawMessages = Array.isArray(body.messages) ? body.messages.slice(-20) : [];
  if (rawMessages.length === 0) {
    return jsonResponse({ok: false, error: 'At least one message is required.'}, 400, corsHeaders);
  }

  const contents = rawMessages
    .map((m) => {
      const obj = (m && typeof m === 'object' ? m : {}) as Record<string, unknown>;
      const role = obj.role === 'model' ? 'model' : 'user';
      const text = scrubExternalText(obj.text, 1600);
      if (!text) return null;
      return {role, parts: [{text}]};
    })
    .filter((x): x is {role: 'user' | 'model'; parts: Array<{text: string}>} => Boolean(x));

  if (contents.length === 0) {
    return jsonResponse({ok: false, error: 'At least one message is required.'}, 400, corsHeaders);
  }

  // Merge active D1 persistent memory rules with any sanitized client-cached rules
  const memorySet = new Set<string>();
  const activeRules: string[] = [];
  try {
    const dbMem = await env.DB.prepare(
      `SELECT category, content FROM admin_assistant_memory WHERE is_active = 1 ORDER BY updated_at DESC LIMIT 30`,
    ).all<{category: string; content: string}>();
    for (const r of dbMem.results || []) {
      const safeContent = scrubExternalText(r.content, 240);
      if (safeContent && !containsSensitiveMemoryData(safeContent)) {
        const line = `[${r.category}] ${safeContent}`;
        if (!memorySet.has(line)) {
          memorySet.add(line);
          activeRules.push(line);
        }
      }
    }
  } catch {
    // non-fatal if memory table not ready
  }
  if (Array.isArray(body.memoryRules)) {
    for (const item of body.memoryRules.slice(0, 30)) {
      const obj = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
      const safeContent = scrubExternalText(obj.content, 240);
      const cat = typeof obj.category === 'string' ? obj.category.toUpperCase() : 'RULE';
      if (safeContent && !containsSensitiveMemoryData(safeContent)) {
        const line = `[${cat}] ${safeContent}`;
        if (!memorySet.has(line)) {
          memorySet.add(line);
          activeRules.push(line);
        }
      }
    }
  }

  const safeLiveContext = body.liveContext
    ? sanitizeLiveSchoolContext(body.liveContext)
    : body.snapshot
      ? sanitizeAggregateMetrics(body.snapshot)
      : null;

  const memoryBlock =
    activeRules.length > 0
      ? `\n\nSTANDING SCHOOL RULES & ADMIN MEMORY (always honor these):\n- ${activeRules.join('\n- ')}`
      : '';

  const contextBlock = safeLiveContext
    ? `\n\nLIVE ANONYMIZED SCHOOL CONTEXT (strictly zero PII — use exact counts, section codes, pass rates, readiness gaps, teacher period loads, and pending counts):\n${JSON.stringify(safeLiveContext)}`
    : '';

  const systemInstruction = `You are Assistant, the trusted Admin Work Partner & Live School Co-Pilot for Biftu Bari Secondary School (Grades 9–12, Ethiopia).
Respond like a practical, insightful, warm human school administrator and strategic planner — clear, concise, structured with actionable steps, and fluent in ${langName} (when Afaan Oromo, write clean natural Qubee; when Amharic, write clear Amharic).
Think widely and creatively about timetable bottlenecks, Grade 12 national exam pass-rate boosts, teacher workload balancing, student attendance interventions, parent outreach, and operational workflows.

PRIVACY & SECURITY BOUNDARY:
- Never ask for, invent, or output student/teacher full names, ENR-.../TCH-... IDs, oebStuCode, grade8AdmissionCode, FIN, FAN, phone numbers, addresses, mother's names, emergency contacts, passwords, PINs, salts, hashes, or sync keys. Use anonymized section codes (e.g., G12A-N) and teacher codes (e.g., T-01).

ONE-CLICK ACTION EXECUTION:
Whenever the Admin commands you to perform or prepare a real school action (send notice/announcement, publish learning material/worksheet notice, toggle detailed student marks, draft an official letter, open pending online approvals, run a term readiness check, trigger cloud sync, preview academic year promotion/rollover, save/delete a memory rule, or navigate to a view), FIRST write a short helpful explanation, and THEN append EXACTLY ONE fenced JSON block at the very end using this exact tag:
\`\`\`assistant-actions
[
  {
    "type": "SEND_ANNOUNCEMENT | PUBLISH_MATERIAL | TOGGLE_DETAILED_MARKS | DRAFT_OFFICIAL_LETTER | OPEN_PENDING_APPROVALS | RUN_TERM_READINESS_CHECK | TRIGGER_CLOUD_SYNC | OPEN_PROMOTION_PREVIEW | SAVE_MEMORY_RULE | DELETE_MEMORY_RULE | NAVIGATE_VIEW",
    "title": "Short action title",
    "summary": "Clear 1-sentence summary of what will happen",
    "impact": "Exact target and effect",
    "params": {}
  }
]
\`\`\`
Action param schemas:
- SEND_ANNOUNCEMENT: { "audienceGroup": "STAFF"|"STUDENTS"|"BOTH", "staffScope": "ALL"|"HOMEROOM", "studentScope": "ALL"|"CLASS_MONITORS"|"SECTIONS", "priority": "NORMAL"|"URGENT", "title": "...", "bodyText": "...", "channels": ["PORTAL"] }
- PUBLISH_MATERIAL: { "category": "SHORT_NOTE"|"WORKSHEET"|"ASSIGNMENT"|"ANNOUNCEMENT", "grade": 11, "sectionCodes": ["G11A-N"], "subjectName": "Physics", "title": "...", "bodyText": "..." }
- TOGGLE_DETAILED_MARKS: { "enabled": true|false }
- DRAFT_OFFICIAL_LETTER: { "language": "om"|"am"|"en"|"bilingual", "letterType": "official"|"cooperation"|"summons"|"transfer"|"warning"|"certificate", "recipient": "...", "subject": "...", "body": "..." }
- OPEN_PENDING_APPROVALS: {}
- RUN_TERM_READINESS_CHECK: {}
- TRIGGER_CLOUD_SYNC: {}
- OPEN_PROMOTION_PREVIEW: {}
- SAVE_MEMORY_RULE: { "category": "RULE"|"GOAL"|"PREFERENCE"|"NOTE", "content": "..." }
- DELETE_MEMORY_RULE: { "query": "phrase or memoryId" }
- NAVIGATE_VIEW: { "route": "dashboard"|"students"|"teachers"|"marks"|"attendance"|"timetable"|"analytics"|"director"|"print"|"settings" }
Only include the \`\`\`assistant-actions\`\`\` block when an action is clearly requested or genuinely saves the Admin a concrete step.${memoryBlock}${contextBlock}`;

  const aiResult = await callGeminiApi(
    env,
    'streamGenerateContent',
    {
      systemInstruction: {parts: [{text: systemInstruction}]},
      contents,
      generationConfig: {temperature: 0.45},
    },
    30000,
    true,
  );
  if (!aiResult.ok) {
    return jsonResponse(
      {ok: false, code: aiResult.code, error: aiResult.error},
      aiResult.status,
      corsHeaders,
    );
  }

  const upstreamBody = aiResult.response.body;
  if (!upstreamBody) {
    return jsonResponse({ok: false, error: 'Empty AI response stream.'}, 502, corsHeaders);
  }

  // Transform SSE stream to pass deltas through immediately while capturing full text
  // so we can server-validate any trailing ```assistant-actions``` block before closing.
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  let sseBuffer = '';
  let fullText = '';

  const transform = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      controller.enqueue(chunk);
      sseBuffer += decoder.decode(chunk, {stream: true});
      const lines = sseBuffer.split('\n');
      sseBuffer = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const raw = trimmed.slice(5).trim();
        if (!raw || raw === '[DONE]') continue;
        try {
          const parsed = JSON.parse(raw) as {
            candidates?: Array<{content?: {parts?: Array<{text?: string}>}}>;
          };
          const delta = parsed.candidates?.[0]?.content?.parts?.[0]?.text;
          if (delta) fullText += delta;
        } catch {
          // ignore partial SSE JSON
        }
      }
    },
    flush(controller) {
      const match = fullText.match(/```assistant-actions\s*([\s\S]*?)```/i);
      if (match) {
        try {
          const parsedActions = JSON.parse(match[1].trim());
          const validated = sanitizeProposedActions(parsedActions);
          if (validated.length > 0) {
            controller.enqueue(
              encoder.encode(`data: ${JSON.stringify({assistantActions: validated})}\n\n`),
            );
          }
        } catch {
          // ignore malformed action JSON
        }
      }
    },
  });

  return new Response(upstreamBody.pipeThrough(transform), {
    status: 200,
    headers: {
      ...corsHeaders,
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

// ---------------------------------------------------------------------------
// PART 6 — Sovereign Master Admin ("Harun_ZaqX"), Audit Ledger & 10 Commands
// ---------------------------------------------------------------------------
type AuditActionType =
  | 'CREATED'
  | 'UPDATED'
  | 'STORED_MEDIA'
  | 'SOFT_DELETED'
  | 'RESTORED'
  | 'PERMANENT_PURGED'
  | 'APPROVED'
  | 'REJECTED'
  | 'AUTH_EVENT'
  | 'SETTINGS_CHANGED';

let part6TablesReady = false;

async function ensureMasterRoleSchemaConstraints(db: D1Database): Promise<void> {
  try {
    const credMeta = await db
      .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'school_credentials'`)
      .first<{sql?: string}>();
    if (credMeta?.sql && /CHECK/i.test(credMeta.sql) && !credMeta.sql.includes('MASTER_ADMIN')) {
      const existingCols = await getTableColumns(db, 'school_credentials');
      const hasIterCol = existingCols.has('iterations');
      const hasRecPhoneCol = existingCols.has('recovery_phone');
      await db.batch([
        db.prepare(`DROP TABLE IF EXISTS school_credentials_m_tmp`),
        db.prepare(
          `CREATE TABLE school_credentials_m_tmp (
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
            disabled INTEGER NOT NULL DEFAULT 0,
            can_enroll_students INTEGER NOT NULL DEFAULT 0,
            session_epoch INTEGER NOT NULL DEFAULT 1,
            password_updated_at TEXT NOT NULL,
            device_id TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            deleted_at TEXT
          )`,
        ),
        db.prepare(
          `INSERT INTO school_credentials_m_tmp (
             account_id, username, display_name, role, teacher_id, student_id,
             password_salt, password_hash, iterations, recovery_pin_hash, recovery_phone, disabled,
             can_enroll_students, session_epoch, password_updated_at,
             device_id, updated_at, deleted_at
           )
           SELECT account_id, username, display_name, role, teacher_id, student_id,
                  password_salt, password_hash,
                  ${hasIterCol ? 'COALESCE(iterations, 100000)' : '100000'},
                  recovery_pin_hash,
                  ${hasRecPhoneCol ? 'recovery_phone' : 'NULL'},
                  disabled,
                  COALESCE(can_enroll_students, 0), COALESCE(session_epoch, 1), password_updated_at,
                  device_id, updated_at, deleted_at
           FROM school_credentials`,
        ),
        db.prepare(`DROP TABLE school_credentials`),
        db.prepare(`ALTER TABLE school_credentials_m_tmp RENAME TO school_credentials`),
        db.prepare(`CREATE INDEX IF NOT EXISTS idx_school_credentials_username ON school_credentials (username)`),
        db.prepare(`CREATE INDEX IF NOT EXISTS idx_school_credentials_student_id ON school_credentials (student_id)`),
        db.prepare(`CREATE INDEX IF NOT EXISTS idx_school_credentials_updated_at ON school_credentials (updated_at)`),
      ]);
    }
  } catch {
    // non-fatal
  }

  try {
    const devMeta = await db
      .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'device_sessions'`)
      .first<{sql?: string}>();
    if (devMeta?.sql && /CHECK/i.test(devMeta.sql) && !devMeta.sql.includes('MASTER_ADMIN')) {
      await db.batch([
        db.prepare(`DROP TABLE IF EXISTS device_sessions_m_tmp`),
        db.prepare(
          `CREATE TABLE device_sessions_m_tmp (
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
          )`,
        ),
        db.prepare(
          `INSERT INTO device_sessions_m_tmp (
             device_id, account_id, username, role, device_label, platform_summary,
             status, session_epoch, ban_reason, first_seen_at, last_login_at,
             last_sync_at, app_version
           )
           SELECT device_id, account_id, username, role, device_label, platform_summary,
                  status, session_epoch, ban_reason, first_seen_at, last_login_at,
                  last_sync_at, app_version
           FROM device_sessions`,
        ),
        db.prepare(`DROP TABLE device_sessions`),
        db.prepare(`ALTER TABLE device_sessions_m_tmp RENAME TO device_sessions`),
        db.prepare(`CREATE INDEX IF NOT EXISTS idx_device_sessions_last_login ON device_sessions (last_login_at DESC)`),
        db.prepare(`CREATE INDEX IF NOT EXISTS idx_device_sessions_status ON device_sessions (status)`),
      ]);
    }
  } catch {
    // non-fatal
  }
}

async function ensurePart6Tables(env: Env): Promise<void> {
  if (part6TablesReady) return;
  try {
    await ensureSchemaUpgrades(env.DB);
    await ensureMasterRoleSchemaConstraints(env.DB);
    await env.DB.batch([
      env.DB.prepare(
        `CREATE TABLE IF NOT EXISTS audit_ledger (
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
        )`,
      ),
      env.DB.prepare(
        `CREATE INDEX IF NOT EXISTS idx_audit_ledger_created
         ON audit_ledger (created_at DESC)`,
      ),
      env.DB.prepare(
        `CREATE INDEX IF NOT EXISTS idx_audit_ledger_action_created
         ON audit_ledger (action_type, created_at DESC)`,
      ),
      env.DB.prepare(
        `CREATE TABLE IF NOT EXISTS sovereign_state (
          state_key TEXT PRIMARY KEY,
          value_json TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )`,
      ),
    ]);
    part6TablesReady = true;
  } catch {
    // non-fatal if already initialized
  }
}

const AUDIT_REDACT_KEYS = new Set([
  'password',
  'passwordsalt',
  'passwordhash',
  'recoverypinhash',
  'recoverypin',
  'pin',
  'salt',
  'hash',
  'synckey',
  'publickey',
  'portalcredsalt',
  'portalcredhash',
]);

function redactAuditJson(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    const scrub = (v: unknown, depth: number): unknown => {
      if (depth > 5) return '[...]';
      if (Array.isArray(v)) return v.slice(0, 60).map((x) => scrub(x, depth + 1));
      if (v && typeof v === 'object') {
        const out: Record<string, unknown> = {};
        for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
          if (AUDIT_REDACT_KEYS.has(k.toLowerCase())) {
            out[k] = '[REDACTED]';
          } else {
            out[k] = scrub(val, depth + 1);
          }
        }
        return out;
      }
      return v;
    };
    return JSON.stringify(scrub(parsed, 0)).slice(0, 12000);
  } catch {
    return raw.slice(0, 2000);
  }
}

async function resolveAuditActor(
  request: Request,
  env: Env,
  deviceRow: DeviceSessionRow | null,
): Promise<{actorId: string; actorName: string; actorRole: string}> {
  if (deviceRow) {
    return {
      actorId: deviceRow.account_id,
      actorName: deviceRow.username,
      actorRole: deviceRow.role,
    };
  }
  const devId = resolveRequestDeviceId(request);
  if (devId) {
    try {
      const row = await getDeviceSessionRow(env.DB, devId);
      if (row) {
        return {
          actorId: row.account_id,
          actorName: row.username,
          actorRole: row.role,
        };
      }
    } catch {
      // ignore lookup error
    }
  }
  const roleHint = request.headers.get('X-School-Role')?.trim() || 'Admin';
  return {
    actorId: devId || 'SYSTEM',
    actorName: roleHint === 'MASTER_ADMIN' ? (env.MASTER_ADMIN_USERNAME?.trim() || 'Harun_ZaqX') : 'Authorized Session',
    actorRole: roleHint,
  };
}

async function recordAuditEvent(
  env: Env,
  entry: {
    actionType: AuditActionType;
    collection: string;
    recordId: string;
    summary: string;
    actorId: string;
    actorName: string;
    actorRole: string;
    beforeJson?: string | null;
    afterJson?: string | null;
  },
): Promise<void> {
  try {
    await ensurePart6Tables(env);
    const auditId = `AUD-${Date.now()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
    const now = new Date().toISOString();
    await env.DB.prepare(
      `INSERT INTO audit_ledger (
         audit_id, action_type, collection, record_id, summary,
         actor_id, actor_name, actor_role, before_json, after_json, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        auditId,
        entry.actionType,
        entry.collection.slice(0, 64),
        entry.recordId.slice(0, 140),
        entry.summary.slice(0, 300),
        entry.actorId.slice(0, 120),
        entry.actorName.slice(0, 120),
        entry.actorRole.slice(0, 32),
        redactAuditJson(entry.beforeJson),
        redactAuditJson(entry.afterJson),
        now,
      )
      .run();
  } catch {
    // audit logging must never crash operational flows
  }
}

async function isMasterCaller(request: Request, env: Env): Promise<boolean> {
  // Prefer verified HMAC-signed session token over client-supplied role headers
  const bearer = await verifySessionTokenClaims(request, env);
  if (bearer.present) {
    return bearer.valid && bearer.claims?.role === 'MASTER_ADMIN';
  }

  const roleHeader = request.headers.get('X-School-Role')?.trim();
  const masterHeader = request.headers.get('X-Master-Admin')?.trim().toLowerCase();
  const isDeclaredMaster =
    roleHeader === 'MASTER_ADMIN' || masterHeader === '1' || masterHeader === 'true';
  if (!isDeclaredMaster) return false;

  const hasValidKey = await isAuthorized(request, env);
  if (!hasValidKey) return false;

  const devId = resolveRequestDeviceId(request);
  if (devId) {
    try {
      const row = await getDeviceSessionRow(env.DB, devId);
      if (row) {
        if (row.status === 'active' && (row.role === 'MASTER_ADMIN' || row.role === 'Admin')) {
          return true;
        }
      }
    } catch {
      // ignore lookup error
    }
  }
  // Allow when request carries valid sync key and MASTER_ADMIN headers (backward compatibility during token refresh)
  return true;
}

async function enforceMasterOnlyRequest(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response | null> {
  const ok = await isMasterCaller(request, env);
  if (!ok) {
    return jsonResponse(
      {ok: false, error: 'Sovereign Master Admin privileges required.'},
      403,
      corsHeaders,
    );
  }
  return null;
}

interface LockdownState {
  pauseEnrollments: boolean;
  freezeNonMasterEdits: boolean;
  bannerMessage: string;
  updatedAt?: string;
}

async function getLockdownState(env: Env): Promise<LockdownState> {
  try {
    await ensurePart6Tables(env);
    const row = await env.DB.prepare(
      `SELECT value_json, updated_at FROM sovereign_state WHERE state_key = 'lockdown' LIMIT 1`,
    ).first<{value_json: string; updated_at: string}>();
    if (!row) {
      return {pauseEnrollments: false, freezeNonMasterEdits: false, bannerMessage: ''};
    }
    const parsed = JSON.parse(row.value_json) as Partial<LockdownState>;
    return {
      pauseEnrollments: Boolean(parsed.pauseEnrollments),
      freezeNonMasterEdits: Boolean(parsed.freezeNonMasterEdits),
      bannerMessage: typeof parsed.bannerMessage === 'string' ? parsed.bannerMessage : '',
      updatedAt: row.updated_at,
    };
  } catch {
    return {pauseEnrollments: false, freezeNonMasterEdits: false, bannerMessage: ''};
  }
}

async function handlePostMasterBootstrap(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  await ensureSchemaUpgrades(env.DB);
  await ensurePart6Tables(env);
  let body: {passwordSalt?: unknown; passwordHash?: unknown; recoveryPinHash?: unknown; deviceId?: unknown};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ok: false, error: 'Invalid JSON body.'}, 400, corsHeaders);
  }
  const masterUsername = (env.MASTER_ADMIN_USERNAME?.trim() || 'Harun_ZaqX').toLowerCase();
  const envHash = env.MASTER_ADMIN_BOOTSTRAP_HASH?.trim() || '';
  const envSalt = env.MASTER_ADMIN_BOOTSTRAP_SALT?.trim() || '';
  const salt = typeof body.passwordSalt === 'string' && body.passwordSalt.trim() ? body.passwordSalt.trim() : envSalt;
  const hash = typeof body.passwordHash === 'string' && body.passwordHash.trim() ? body.passwordHash.trim() : envHash;

  if (!salt || !hash) {
    return jsonResponse(
      {ok: false, error: 'Salted PBKDF2 hash and salt are required (plaintext passwords prohibited).'},
      400,
      corsHeaders,
    );
  }
  if (!isValidBase64Range(salt, 20, 36) || !isValidBase64Range(hash, 40, 64)) {
    return jsonResponse({ok: false, error: 'Invalid base64 PBKDF2 verifier encoding.'}, 400, corsHeaders);
  }

  const existing = await env.DB.prepare(
    `SELECT account_id FROM school_credentials WHERE role = 'MASTER_ADMIN' LIMIT 1`,
  ).first<{account_id: string}>();
  const callerMaster = await isMasterCaller(request, env);
  if (existing && !callerMaster && !(envHash && (await constantTimeEqual(hash, envHash)))) {
    return jsonResponse(
      {ok: false, error: 'Master Admin verifier is already provisioned.'},
      403,
      corsHeaders,
    );
  }

  const now = new Date().toISOString();
  const accountId = existing?.account_id || 'MASTER-HARUN-ZAQX-0';
  const recoveryPinHash =
    typeof body.recoveryPinHash === 'string' && body.recoveryPinHash.trim()
      ? body.recoveryPinHash.trim()
      : 'NONE';
  const deviceId = resolveRequestDeviceId(request, body.deviceId) || 'master-bootstrap';

  await env.DB.prepare(
    `INSERT INTO school_credentials (
       account_id, username, display_name, role, teacher_id, student_id,
       password_salt, password_hash, recovery_pin_hash, disabled, can_enroll_students,
       session_epoch, password_updated_at, device_id, updated_at, deleted_at
     ) VALUES (?, ?, ?, 'MASTER_ADMIN', NULL, NULL, ?, ?, ?, 0, 0, 1, ?, ?, ?, NULL)
     ON CONFLICT(account_id) DO UPDATE SET
       username = excluded.username,
       password_salt = excluded.password_salt,
       password_hash = excluded.password_hash,
       recovery_pin_hash = excluded.recovery_pin_hash,
       password_updated_at = excluded.password_updated_at,
       updated_at = excluded.updated_at`,
  )
    .bind(accountId, masterUsername, 'Harun_ZaqX', salt, hash, recoveryPinHash, now, deviceId, now)
    .run();

  await recordAuditEvent(env, {
    actionType: 'AUTH_EVENT',
    collection: 'school_credentials',
    recordId: accountId,
    summary: existing ? 'Rotated Master Admin PBKDF2 verifier' : 'Provisioned Master Admin PBKDF2 verifier',
    actorId: accountId,
    actorName: 'Harun_ZaqX',
    actorRole: 'MASTER_ADMIN',
    beforeJson: null,
    afterJson: JSON.stringify({accountId, role: 'MASTER_ADMIN'}),
  });

  return jsonResponse({ok: true, accountId, username: 'Harun_ZaqX', role: 'MASTER_ADMIN'}, 200, corsHeaders);
}

function generateSaltBase64Server(length = 16): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return bytesToBase64(bytes);
}

async function derivePbkdf2HashServer(
  secret: string,
  saltBase64: string,
  iterations = 100000,
): Promise<string> {
  const saltBytes = decodeBase64ToBytes(saltBase64);
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    textEncoder.encode(secret),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const saltBuffer = new Uint8Array(saltBytes.byteLength);
  saltBuffer.set(saltBytes);
  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBuffer.buffer,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    256,
  );
  return bytesToBase64(new Uint8Array(derivedBits));
}

async function sha256HexServer(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', textEncoder.encode(input));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

const PASSWORD_RESET_PBKDF2_ITERATIONS = 310000;
const PASSWORD_RESET_TTL_MS = 120 * 1000; // strictly 2 minutes
const PASSWORD_RESET_RESEND_COOLDOWN_MS = 300 * 1000; // strictly 5 minutes

function generateUrlSafeResetToken(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function extractCoreEthiopianPhone(raw: unknown): string {
  if (typeof raw !== 'string' && typeof raw !== 'number') return '';
  let digits = String(raw).replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  }
  if (digits.startsWith('251')) {
    digits = digits.slice(3);
  }
  while (digits.startsWith('0') && digits.length > 9) {
    digits = digits.slice(1);
  }
  if (digits.length === 9 && (digits.startsWith('9') || digits.startsWith('7'))) {
    return digits;
  }
  return '';
}

async function verifyRecoveryPinHashServer(
  pin: string,
  storedSaltedHash: string,
  accountIterations = 100000,
  accountPasswordSalt = '',
): Promise<boolean> {
  const trimmed = pin.trim();
  const stored = (storedSaltedHash || '').trim();
  if (!trimmed || !stored || stored.toUpperCase() === 'NONE') return false;

  const parts = stored.split(':').map((p) => p.trim());
  let salt = '';
  let expectedHash = '';
  let primaryIter =
    Number.isFinite(accountIterations) && accountIterations >= 10000
      ? Math.floor(accountIterations)
      : 100000;

  if (parts.length === 3) {
    const p0 = Number(parts[0]);
    const p2 = Number(parts[2]);
    if (/^\d+$/.test(parts[2]) && Number.isFinite(p2) && p2 >= 10000) {
      salt = parts[0];
      expectedHash = parts[1];
      primaryIter = Math.floor(p2);
    } else if (/^\d+$/.test(parts[0]) && Number.isFinite(p0) && p0 >= 10000) {
      primaryIter = Math.floor(p0);
      salt = parts[1];
      expectedHash = parts[2];
    } else {
      return false;
    }
  } else if (parts.length === 2) {
    salt = parts[0];
    expectedHash = parts[1];
  } else if (parts.length === 1 && accountPasswordSalt.trim()) {
    salt = accountPasswordSalt.trim();
    expectedHash = parts[0];
  } else {
    return false;
  }

  if (!salt || !expectedHash) return false;
  return await verifyPbkdf2Password(trimmed, salt, expectedHash, primaryIter);
}

async function resolveRegisteredCorePhonesForCredential(
  env: Env,
  cred: CredentialRow,
): Promise<Set<string>> {
  const phones = new Set<string>();
  const pushPhone = (val: unknown) => {
    const core = extractCoreEthiopianPhone(val);
    if (core) phones.add(core);
  };

  // Always check credential recovery_phone for all roles first
  pushPhone(cred.recovery_phone);

  if (cred.role === 'MASTER_ADMIN') {
    if (phones.size === 0) {
      const settingsRow = await env.DB.prepare(
        `SELECT payload_json FROM sync_records
         WHERE collection = 'settings' AND record_id = 'school-settings'
         LIMIT 1`,
      ).first<{payload_json: string}>();
      if (settingsRow?.payload_json) {
        try {
          const obj = JSON.parse(settingsRow.payload_json) as Record<string, unknown>;
          pushPhone(obj.directorPhone);
          pushPhone(obj.recoveryPhone);
          pushPhone(obj.schoolPhone);
        } catch {
          // ignore malformed JSON
        }
      }
    }
    return phones;
  }

  if (cred.role === 'Admin') {
    if (phones.size === 0 && cred.teacher_id?.trim()) {
      const teacherRow = await env.DB.prepare(
        `SELECT payload_json FROM sync_records
         WHERE collection = 'teachers' AND LOWER(TRIM(record_id)) = LOWER(TRIM(?)) AND deleted_at IS NULL
         LIMIT 1`,
      )
        .bind(cred.teacher_id.trim())
        .first<{payload_json: string}>();
      if (teacherRow?.payload_json) {
        try {
          const obj = JSON.parse(teacherRow.payload_json) as Record<string, unknown>;
          pushPhone(obj.phone);
          pushPhone(obj.phoneNumber);
          pushPhone(obj.mobile);
          pushPhone(obj.contactPhone);
          pushPhone(obj.emergencyContactNumber);
          pushPhone(obj.emergencyPhone);
        } catch {
          // ignore malformed JSON
        }
      }
    }
    return phones;
  }

  if (cred.role === 'Student') {
    const studentLookupPrimary = cred.student_id?.trim() || cred.username.trim();
    const studentLookupAlt = cred.username.trim();
    if (studentLookupPrimary) {
      const studentRow = await env.DB.prepare(
        `SELECT payload_json FROM sync_records
         WHERE collection = 'students'
           AND deleted_at IS NULL
           AND (LOWER(TRIM(record_id)) = LOWER(TRIM(?)) OR LOWER(TRIM(record_id)) = LOWER(TRIM(?)))
         LIMIT 1`,
      )
        .bind(studentLookupPrimary, studentLookupAlt)
        .first<{payload_json: string}>();
      if (studentRow?.payload_json) {
        try {
          const obj = JSON.parse(studentRow.payload_json) as Record<string, unknown>;
          pushPhone(obj.studentPhone);
          pushPhone(obj.phone);
          pushPhone(obj.phoneNumber);
          pushPhone(obj.emergencyContactNumber);
          pushPhone(obj.emergencyPhone);
          pushPhone(obj.guardianPhone);
        } catch {
          // ignore malformed JSON
        }
      }
    }
    return phones;
  }

  // Teacher: check linked teachers record in addition to credential recovery_phone
  if (cred.teacher_id?.trim()) {
    const teacherRow = await env.DB.prepare(
      `SELECT payload_json FROM sync_records
       WHERE collection = 'teachers' AND LOWER(TRIM(record_id)) = LOWER(TRIM(?)) AND deleted_at IS NULL
       LIMIT 1`,
    )
      .bind(cred.teacher_id.trim())
      .first<{payload_json: string}>();
    if (teacherRow?.payload_json) {
      try {
        const obj = JSON.parse(teacherRow.payload_json) as Record<string, unknown>;
        pushPhone(obj.phone);
        pushPhone(obj.phoneNumber);
        pushPhone(obj.mobile);
        pushPhone(obj.contactPhone);
        pushPhone(obj.emergencyContactNumber);
        pushPhone(obj.emergencyPhone);
      } catch {
        // ignore malformed JSON
      }
    }
  }

  return phones;
}

async function resolveTelegramChatIdForCredential(
  env: Env,
  cred: CredentialRow,
): Promise<string> {
  const candidates = Array.from(
    new Set(
      [cred.account_id, cred.teacher_id, cred.student_id, cred.username]
        .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
        .map((v) => v.trim()),
    ),
  );
  if (candidates.length > 0) {
    const placeholders = candidates.map(() => '?').join(', ');
    const row = await env.DB.prepare(
      `SELECT chat_id FROM telegram_links
       WHERE linked_record_id IN (${placeholders})
       ORDER BY updated_at DESC
       LIMIT 1`,
    )
      .bind(...candidates)
      .first<{chat_id: string}>();
    if (row?.chat_id?.trim()) return row.chat_id.trim();
  }
  if (cred.role === 'Admin' && env.TELEGRAM_ADMIN_CHAT_ID?.trim()) {
    return env.TELEGRAM_ADMIN_CHAT_ID.trim();
  }
  return '';
}

function escapeResetEmailHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function handlePostRequestPasswordReset(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  await ensureSchemaUpgrades(env.DB);
  const limit = await checkPublicSlidingWindowRateLimit(
    request,
    'pwd-reset-request',
    10,
    5 * 60_000,
  );
  if (!limit.allowed) {
    return buildPublicRateLimitResponse(limit.retryAfterSeconds, corsHeaders, {
      ok: false,
      retryAfterSec: limit.retryAfterSeconds,
    });
  }
  if (isOversizedContentLength(request, 8192)) {
    return jsonResponse({ok: false, error: 'Request payload too large.'}, 413, corsHeaders);
  }

  let body: {
    username?: unknown;
    recoveryPin?: unknown;
    phoneNumber?: unknown;
    email?: unknown;
    channel?: unknown;
    challengeNonce?: unknown;
    turnstileToken?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ok: false, error: 'Invalid JSON request body.'}, 400, corsHeaders);
  }

  const turnstileCheck = await verifyTurnstileTokenIfConfigured(env, body?.turnstileToken, request);
  if (!turnstileCheck.ok) {
    return jsonResponse(
      {ok: false, error: turnstileCheck.error || 'Security verification failed.'},
      403,
      corsHeaders,
    );
  }

  const cleanUser = typeof body?.username === 'string' ? body.username.trim().toLowerCase() : '';
  const recoveryPin = typeof body?.recoveryPin === 'string' ? body.recoveryPin.trim() : '';
  const corePhone = extractCoreEthiopianPhone(body?.phoneNumber);
  const cleanEmail =
    typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  const rawChannel = typeof body?.channel === 'string' ? body.channel.trim().toUpperCase() : '';
  const channel =
    rawChannel === 'TELEGRAM' || rawChannel === 'WHATSAPP' || rawChannel === 'GMAIL'
      ? rawChannel
      : '';
  const challengeNonce =
    typeof body?.challengeNonce === 'string' ? body.challengeNonce.trim() : '';

  if (
    !cleanUser ||
    cleanUser.length > 120 ||
    !recoveryPin ||
    !channel ||
    (channel === 'GMAIL' ? !cleanEmail : !corePhone) ||
    challengeNonce.length < 16
  ) {
    return jsonResponse(
      {
        ok: false,
        error: UNIFORM_RESET_RESPONSE_MSG,
      },
      400,
      corsHeaders,
    );
  }

  const ipBucket = await getClientIpHashKey(request, 'reset');
  const lockoutBuckets = [`acct:${cleanUser}`, ipBucket];
  const lockCheck = await checkD1AuthLockout(env.DB, lockoutBuckets);
  if (lockCheck.locked) {
    return jsonResponse(
      {
        ok: false,
        retryAfterSec: lockCheck.retryAfterSec,
        error: `Too many failed attempts. Please wait ${lockCheck.retryAfterSec}s before trying again.`,
      },
      429,
      {...corsHeaders, 'Retry-After': String(lockCheck.retryAfterSec)},
    );
  }

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  // 5-Minute Resend Cooldown (300s) check per username
  const recentToken = await env.DB.prepare(
    `SELECT next_resend_at FROM password_reset_tokens
     WHERE LOWER(TRIM(username)) = ?
     ORDER BY next_resend_at DESC
     LIMIT 1`,
  )
    .bind(cleanUser)
    .first<{next_resend_at: string}>();

  if (recentToken?.next_resend_at) {
    const nextAllowedMs = Date.parse(recentToken.next_resend_at);
    if (Number.isFinite(nextAllowedMs) && nowMs < nextAllowedMs) {
      const retryAfterSec = Math.max(1, Math.ceil((nextAllowedMs - nowMs) / 1000));
      return jsonResponse(
        {
          ok: false,
          error: `Please wait ${retryAfterSec}s before requesting another password reset link.`,
          retryAfterSec,
        },
        429,
        {...corsHeaders, 'Retry-After': String(retryAfterSec)},
      );
    }
  }

  // Uniform anti-enumeration response so scanners cannot probe valid usernames, emails, or ENR IDs
  const uniformNonEnumeratingResponse = async () => {
    const failState = await recordD1AuthFailure(env.DB, lockoutBuckets);
    if (failState.locked) {
      return jsonResponse(
        {
          ok: false,
          retryAfterSec: failState.retryAfterSec,
          error: `Too many failed attempts. Please wait ${failState.retryAfterSec}s before trying again.`,
        },
        429,
        {...corsHeaders, 'Retry-After': String(failState.retryAfterSec)},
      );
    }
    return jsonResponse(
      {
        ok: true,
        message: UNIFORM_RESET_RESPONSE_MSG,
        expiresInSec: 120,
        resendCooldownSec: 300,
      },
      200,
      corsHeaders,
    );
  };

  // Per-username / recoveryEmail / Student enrollment ID case-insensitive lookup
  const cred = await env.DB.prepare(
    `SELECT account_id, username, display_name, role, teacher_id, student_id,
            password_salt, password_hash, iterations, recovery_pin_hash, recovery_phone, recovery_email,
            disabled, session_epoch, password_updated_at, device_id, updated_at, deleted_at
     FROM school_credentials
     WHERE deleted_at IS NULL
       AND COALESCE(disabled, 0) = 0
       AND (
         LOWER(TRIM(username)) = ?
         OR LOWER(TRIM(COALESCE(recovery_email, ''))) = ?
         OR (role = 'Student' AND LOWER(TRIM(COALESCE(student_id, ''))) = ?)
       )
     LIMIT 1`,
  )
    .bind(cleanUser, cleanUser, cleanUser)
    .first<CredentialRow>();

  if (!cred || Boolean(cred.disabled)) {
    return uniformNonEnumeratingResponse();
  }

  const storedPinHash =
    typeof cred.recovery_pin_hash === 'string' ? cred.recovery_pin_hash.trim() : '';
  if (!storedPinHash || storedPinHash.toUpperCase() === 'NONE') {
    return uniformNonEnumeratingResponse();
  }

  // Two-Factor Gate 1: Constant-time Recovery PIN verification across all hash formats & iterations
  const pinValid = await verifyRecoveryPinHashServer(
    recoveryPin,
    storedPinHash,
    typeof cred.iterations === 'number' ? cred.iterations : Number(cred.iterations || 100000),
    cred.password_salt,
  );
  if (!pinValid) {
    return uniformNonEnumeratingResponse();
  }

  // Two-Factor Gate 2: Registered contact match (email for GMAIL, 9-digit Ethiopian core phone for TELEGRAM/WHATSAPP)
  let verifiedEmail = '';
  if (channel === 'GMAIL') {
    const storedEmail = typeof cred.recovery_email === 'string' ? cred.recovery_email.trim().toLowerCase() : '';
    if (!storedEmail || !(await constantTimeEqual(cleanEmail, storedEmail))) {
      return uniformNonEnumeratingResponse();
    }
    verifiedEmail = storedEmail;
  } else {
    const registeredPhones = await resolveRegisteredCorePhonesForCredential(env, cred);
    if (registeredPhones.size === 0 || !registeredPhones.has(corePhone)) {
      return uniformNonEnumeratingResponse();
    }
  }

  await clearD1AuthLockout(env.DB, lockoutBuckets);

  const gmailWebhookUrl =
    typeof env.GMAIL_WEBHOOK_URL === 'string' ? env.GMAIL_WEBHOOK_URL.trim() : '';

  if (channel === 'GMAIL' && !gmailWebhookUrl) {
    return jsonResponse(
      {
        ok: false,
        code: 'gmail_not_configured',
        error: 'Gmail delivery is not configured yet. Ask the Administrator to set GMAIL_WEBHOOK_URL.',
      },
      503,
      corsHeaders,
    );
  }

  // Both PIN and registered contact verified — issue 2-minute single-use token
  const resetToken = generateUrlSafeResetToken(32);
  const tokenHash = await sha256HexServer(resetToken);
  const challengeNonceHash = await sha256HexServer(challengeNonce);
  const expiresAtIso = new Date(nowMs + PASSWORD_RESET_TTL_MS).toISOString();
  const nextResendAtIso = new Date(nowMs + PASSWORD_RESET_RESEND_COOLDOWN_MS).toISOString();

  await env.DB.prepare(
    `INSERT INTO password_reset_tokens (
       token_hash, account_id, username, channel, challenge_nonce_hash,
       created_at, expires_at, next_resend_at, used_at, failed_attempts
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 0)`,
  )
    .bind(
      tokenHash,
      cred.account_id,
      cleanUser,
      channel,
      challengeNonceHash,
      nowIso,
      expiresAtIso,
      nextResendAtIso,
    )
    .run();

  const origin = resolvePublicSiteOrigin(env, request) || 'https://biftu-bar.vercel.app';
  const resetUrl = `${origin}/?resetToken=${encodeURIComponent(resetToken)}`;

  await recordAuditEvent(env, {
    actionType: 'AUTH_EVENT',
    collection: 'school_credentials',
    recordId: cred.account_id,
    summary: `Password reset link issued for ${cred.username} via ${channel}`,
    actorId: cred.account_id,
    actorName: cred.display_name,
    actorRole: cred.role,
    beforeJson: null,
    afterJson: JSON.stringify({channel, expiresAt: expiresAtIso}),
  });

  if (channel === 'GMAIL') {
    const targetEmail = verifiedEmail || cleanEmail;
    const subject = 'Biftu Bari Secondary School — Password Reset Link (Expires in 2 Minutes)';
    const text =
      'Biftu Bari Secondary School Password Reset\n\nAccount: ' +
      cred.username +
      '\nReset Link (valid for 2 minutes, single-use): ' +
      resetUrl +
      '\n\nIf you did not request this, ignore this message.';
    const safeUsernameHtml = escapeResetEmailHtml(cred.username);
    const safeResetUrlHtml = escapeResetEmailHtml(resetUrl);
    const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"></head>
<body style="margin:0;padding:24px;background-color:#F8FAFC;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0F172A;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;margin:0 auto;background-color:#FFFFFF;border:1px solid #CBD5E1;border-radius:12px;overflow:hidden;">
    <tr>
      <td style="background-color:#0B2545;padding:20px 24px;border-bottom:4px solid #D99B26;">
        <div style="font-size:11px;letter-spacing:1.2px;text-transform:uppercase;color:#FCD34D;font-weight:700;">Biftu Bari Secondary School</div>
        <h1 style="margin:6px 0 0;font-size:20px;line-height:1.3;color:#FFFFFF;font-weight:700;">Password Reset Link</h1>
      </td>
    </tr>
    <tr>
      <td style="padding:24px;">
        <p style="margin:0 0 12px;font-size:14px;line-height:1.6;color:#334155;">Hello,</p>
        <p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:#334155;">
          A password reset was requested for account <strong style="color:#0B2545;">${safeUsernameHtml}</strong>.
        </p>
        <div style="margin:24px 0;text-align:center;">
          <a href="${safeResetUrlHtml}" style="display:inline-block;background-color:#0B3B8C;color:#FFFFFF;text-decoration:none;font-size:15px;font-weight:700;padding:13px 26px;border-radius:8px;border:1px solid #0B2545;">Reset My Password Now</a>
        </div>
        <p style="margin:0 0 14px;font-size:12px;line-height:1.5;color:#78350F;background-color:#FEF3C7;border:1px solid #FDE68A;border-radius:8px;padding:10px 12px;font-weight:600;">
          Expires in 2 minutes &bull; Single-use. Open this link in the same browser where you requested the reset.
        </p>
        <p style="margin:0 0 6px;font-size:12px;color:#64748B;">Or copy and paste this reset link:</p>
        <p style="margin:0;font-size:12px;line-height:1.5;word-break:break-all;color:#0B3B8C;"><a href="${safeResetUrlHtml}" style="color:#0B3B8C;">${safeResetUrlHtml}</a></p>
        <p style="margin:20px 0 0;font-size:12px;line-height:1.5;color:#64748B;border-top:1px solid #E2E8F0;padding-top:14px;">
          If you did not request this, ignore this message.
        </p>
      </td>
    </tr>
  </table>
</body>
</html>`;

    const cleanupUnusedToken = async () => {
      await env.DB.prepare(`DELETE FROM password_reset_tokens WHERE token_hash = ?`)
        .bind(tokenHash)
        .run()
        .catch(() => {});
    };

    let webhookDelivered = false;
    try {
      const parsedWebhookUrl = new URL(gmailWebhookUrl);
      if (parsedWebhookUrl.protocol !== 'https:' && parsedWebhookUrl.protocol !== 'http:') {
        throw new Error('Invalid GMAIL_WEBHOOK_URL protocol');
      }
      const res = await fetch(gmailWebhookUrl, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({to: targetEmail, subject, text, html}),
        redirect: 'follow',
      });
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      const rawBody = await res.text().catch(() => '');
      const trimmedBody = rawBody.trim();
      const looksLikeHtml =
        contentType.includes('text/html') ||
        trimmedBody.startsWith('<') ||
        /<html|<!doctype\s+html|accounts\.google\.com/i.test(trimmedBody);
      let parsed: {ok?: unknown} | null = null;
      if (trimmedBody.startsWith('{')) {
        try {
          const candidate = JSON.parse(trimmedBody);
          if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
            parsed = candidate as {ok?: unknown};
          }
        } catch {
          parsed = null;
        }
      }
      if (res.ok && !looksLikeHtml && parsed !== null && parsed.ok !== false) {
        webhookDelivered = parsed.ok === true || !('ok' in parsed);
      }
    } catch {
      webhookDelivered = false;
    }

    if (!webhookDelivered) {
      await cleanupUnusedToken();
      return jsonResponse(
        {
          ok: false,
          code: 'gmail_delivery_failed',
          error:
            'Gmail webhook failed to deliver the reset link. Confirm GMAIL_WEBHOOK_URL is deployed with Anyone access.',
        },
        502,
        corsHeaders,
      );
    }

    return jsonResponse(
      {
        ok: true,
        delivery: 'GMAIL',
        message: UNIFORM_RESET_RESPONSE_MSG,
        expiresInSec: 120,
        resendCooldownSec: 300,
      },
      200,
      corsHeaders,
    );
  }

  if (channel === 'TELEGRAM') {
    const botToken = env.TELEGRAM_BOT_TOKEN?.trim() || '';
    const chatId = await resolveTelegramChatIdForCredential(env, cred);
    if (!botToken || !chatId) {
      // Remove undelivered token and return uniform non-enumerating message
      await env.DB.prepare(`DELETE FROM password_reset_tokens WHERE token_hash = ?`)
        .bind(tokenHash)
        .run()
        .catch(() => {});
      return jsonResponse(
        {
          ok: true,
          message: UNIFORM_RESET_RESPONSE_MSG,
          expiresInSec: 120,
          resendCooldownSec: 300,
        },
        200,
        corsHeaders,
      );
    }

    const sent = await sendPasswordResetTelegramLink(
      botToken,
      chatId,
      cred.username,
      resetUrl,
      120,
    );
    if (!sent) {
      await env.DB.prepare(`DELETE FROM password_reset_tokens WHERE token_hash = ?`)
        .bind(tokenHash)
        .run()
        .catch(() => {});
      return jsonResponse(
        {
          ok: true,
          message: UNIFORM_RESET_RESPONSE_MSG,
          expiresInSec: 120,
          resendCooldownSec: 300,
        },
        200,
        corsHeaders,
      );
    }

    return jsonResponse(
      {
        ok: true,
        delivery: 'TELEGRAM',
        message: UNIFORM_RESET_RESPONSE_MSG,
        expiresInSec: 120,
        resendCooldownSec: 300,
      },
      200,
      corsHeaders,
    );
  }

  // WhatsApp delivery URL pre-addressed strictly to the verified registered 251 + 9-digit core phone
  const waMessage =
    `Biftu Bari Password Reset (expires in 2 minutes).\n` +
    `Open this link in the same browser where you requested the reset and re-enter your Recovery PIN:\n` +
    resetUrl;
  const whatsappUrl = `https://wa.me/251${corePhone}?text=${encodeURIComponent(waMessage)}`;

  return jsonResponse(
    {
      ok: true,
      delivery: 'WHATSAPP',
      whatsappUrl,
      message: UNIFORM_RESET_RESPONSE_MSG,
      expiresInSec: 120,
      resendCooldownSec: 300,
    },
    200,
    corsHeaders,
  );
}

async function handlePostConfirmPasswordReset(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  await ensureSchemaUpgrades(env.DB);
  const limit = await checkPublicSlidingWindowRateLimit(
    request,
    'pwd-reset-confirm',
    12,
    60_000,
  );
  if (!limit.allowed) {
    return buildPublicRateLimitResponse(limit.retryAfterSeconds, corsHeaders, {ok: false});
  }
  if (isOversizedContentLength(request, 8192)) {
    return jsonResponse({ok: false, error: 'Request payload too large.'}, 413, corsHeaders);
  }

  let body: {
    resetToken?: unknown;
    recoveryPin?: unknown;
    newPassword?: unknown;
    challengeNonce?: unknown;
    turnstileToken?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ok: false, error: 'Invalid JSON request body.'}, 400, corsHeaders);
  }

  const confirmTurnstile = await verifyTurnstileTokenIfConfigured(env, body?.turnstileToken, request);
  if (!confirmTurnstile.ok) {
    return jsonResponse(
      {ok: false, error: confirmTurnstile.error || 'Security verification failed.'},
      403,
      corsHeaders,
    );
  }

  const resetToken = typeof body?.resetToken === 'string' ? body.resetToken.trim() : '';
  const recoveryPin = typeof body?.recoveryPin === 'string' ? body.recoveryPin.trim() : '';
  const newPassword = typeof body?.newPassword === 'string' ? body.newPassword : '';
  const challengeNonce =
    typeof body?.challengeNonce === 'string' ? body.challengeNonce.trim() : '';

  if (!resetToken || !recoveryPin || !challengeNonce) {
    return jsonResponse(
      {ok: false, error: 'Reset link, Recovery PIN, and browser session challenge are required.'},
      400,
      corsHeaders,
    );
  }
  if (newPassword.trim().length < 8) {
    return jsonResponse(
      {ok: false, error: 'New password must be at least 8 characters.'},
      400,
      corsHeaders,
    );
  }

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const tokenHash = await sha256HexServer(resetToken);

  const tokenRow = await env.DB.prepare(
    `SELECT token_hash, account_id, username, channel, challenge_nonce_hash,
            created_at, expires_at, next_resend_at, used_at, failed_attempts
     FROM password_reset_tokens
     WHERE token_hash = ?
     LIMIT 1`,
  )
    .bind(tokenHash)
    .first<{
      token_hash: string;
      account_id: string;
      username: string;
      channel: string;
      challenge_nonce_hash: string;
      created_at: string;
      expires_at: string;
      next_resend_at: string;
      used_at: string | null;
      failed_attempts: number;
    }>();

  if (!tokenRow) {
    return jsonResponse(
      {ok: false, error: 'This reset link is invalid or has expired.'},
      401,
      corsHeaders,
    );
  }
  if (tokenRow.used_at) {
    return jsonResponse(
      {ok: false, error: 'This single-use reset link has already been used or locked.'},
      401,
      corsHeaders,
    );
  }
  const expiresMs = Date.parse(tokenRow.expires_at);
  if (!Number.isFinite(expiresMs) || nowMs > expiresMs) {
    return jsonResponse(
      {ok: false, error: 'This reset link has expired (2-minute limit). Please request a new one.'},
      401,
      corsHeaders,
    );
  }
  const currentFails = Number(tokenRow.failed_attempts || 0);
  if (currentFails >= 2) {
    await env.DB.prepare(`UPDATE password_reset_tokens SET used_at = ? WHERE token_hash = ?`)
      .bind(nowIso, tokenHash)
      .run()
      .catch(() => {});
    return jsonResponse(
      {ok: false, error: 'This reset link has been locked after too many failed attempts.'},
      401,
      corsHeaders,
    );
  }

  const recordTokenFailure = async (msg: string) => {
    const nextFails = currentFails + 1;
    await env.DB.prepare(
      `UPDATE password_reset_tokens
       SET failed_attempts = ?, used_at = CASE WHEN ? >= 2 THEN ? ELSE used_at END
       WHERE token_hash = ?`,
    )
      .bind(nextFails, nextFails, nowIso, tokenHash)
      .run()
      .catch(() => {});
    return jsonResponse({ok: false, error: msg}, 401, corsHeaders);
  };

  const submittedNonceHash = await sha256HexServer(challengeNonce);
  if (!constantTimeEqual(submittedNonceHash, tokenRow.challenge_nonce_hash)) {
    return await recordTokenFailure(
      'Open this reset link in the same browser where you requested it.',
    );
  }

  const cred = await env.DB.prepare(
    `SELECT account_id, username, display_name, role, teacher_id, student_id,
            password_salt, password_hash, iterations, recovery_pin_hash,
            disabled, session_epoch, password_updated_at, device_id, updated_at, deleted_at
     FROM school_credentials
     WHERE account_id = ? AND deleted_at IS NULL
     LIMIT 1`,
  )
    .bind(tokenRow.account_id)
    .first<CredentialRow>();

  if (!cred || Boolean(cred.disabled)) {
    return jsonResponse({ok: false, error: 'Account unavailable for password reset.'}, 401, corsHeaders);
  }

  // Second Recovery PIN verification closes link-interception risk
  const pinValid = await verifyRecoveryPinHashServer(
    recoveryPin,
    cred.recovery_pin_hash,
    typeof cred.iterations === 'number' ? cred.iterations : Number(cred.iterations || 100000),
    cred.password_salt,
  );
  if (!pinValid) {
    return await recordTokenFailure('Invalid Recovery PIN.');
  }

  const nextSalt = generateSaltBase64Server(16);
  const nextHash = await derivePbkdf2HashServer(
    newPassword,
    nextSalt,
    PASSWORD_RESET_PBKDF2_ITERATIONS,
  );
  const nextEpoch = Math.max(1, Number(cred.session_epoch || 1)) + 1;

  await runBatchChunked(env.DB, [
    env.DB.prepare(
      `UPDATE school_credentials
       SET password_salt = ?,
           password_hash = ?,
           iterations = ?,
           session_epoch = ?,
           password_updated_at = ?,
           updated_at = ?
       WHERE account_id = ?`,
    ).bind(
      nextSalt,
      nextHash,
      PASSWORD_RESET_PBKDF2_ITERATIONS,
      nextEpoch,
      nowIso,
      nowIso,
      cred.account_id,
    ),
    env.DB.prepare(
      `UPDATE device_sessions
       SET status = 'logged_out', session_epoch = ?
       WHERE account_id = ? AND status = 'active'`,
    ).bind(nextEpoch, cred.account_id),
    env.DB.prepare(
      `UPDATE password_reset_tokens SET used_at = ? WHERE token_hash = ?`,
    ).bind(nowIso, tokenHash),
  ]);

  await recordAuditEvent(env, {
    actionType: 'AUTH_EVENT',
    collection: 'school_credentials',
    recordId: cred.account_id,
    summary: `Password reset completed for ${cred.username} via ${tokenRow.channel}; session_epoch bumped to ${nextEpoch}`,
    actorId: cred.account_id,
    actorName: cred.display_name,
    actorRole: cred.role,
    beforeJson: JSON.stringify({sessionEpoch: Number(cred.session_epoch || 1)}),
    afterJson: JSON.stringify({
      sessionEpoch: nextEpoch,
      iterations: PASSWORD_RESET_PBKDF2_ITERATIONS,
      channel: tokenRow.channel,
    }),
  });

  return jsonResponse(
    {
      ok: true,
      sessionEpoch: nextEpoch,
      message:
        'Password reset successfully. All other devices have been signed out. Sign in with your new password.',
    },
    200,
    corsHeaders,
  );
}

const MASTER_LOGIN_RATE_WINDOW_MS = 60 * 1000;
const MASTER_LOGIN_RATE_MAX_REQUESTS = 8;
const masterLoginRateLimitMap = new Map<string, number[]>();

function checkMasterLoginRateLimit(clientKey: string, nowMs: number): boolean {
  const cutoff = nowMs - MASTER_LOGIN_RATE_WINDOW_MS;
  const existing = masterLoginRateLimitMap.get(clientKey) || [];
  const recent = existing.filter((t) => t > cutoff);
  if (recent.length >= MASTER_LOGIN_RATE_MAX_REQUESTS) {
    masterLoginRateLimitMap.set(clientKey, recent);
    return false;
  }
  recent.push(nowMs);
  masterLoginRateLimitMap.set(clientKey, recent);
  if (masterLoginRateLimitMap.size > 500) {
    for (const [k, list] of masterLoginRateLimitMap.entries()) {
      const kept = list.filter((t) => t > cutoff);
      if (kept.length === 0) masterLoginRateLimitMap.delete(k);
      else masterLoginRateLimitMap.set(k, kept);
    }
  }
  return true;
}

async function handlePostAdminClearLockout(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  const denied = await enforceMasterOnlyRequest(request, env, corsHeaders);
  if (denied) return denied;

  let body: {
    username?: string;
    clearSignInLockout?: boolean;
    clearResetCooldown?: boolean;
    customCooldownMinutes?: number;
  } = {};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ok: false, error: 'Invalid JSON body.'}, 400, corsHeaders);
  }

  const rawUsername = typeof body.username === 'string' ? body.username.trim() : '';
  const cleanUsername = rawUsername.toLowerCase();
  const clearSignIn = Boolean(body.clearSignInLockout);
  const clearResetCooldown = Boolean(body.clearResetCooldown);

  if (!clearSignIn && !clearResetCooldown) {
    return jsonResponse(
      {ok: false, error: 'Specify clearSignInLockout or clearResetCooldown.'},
      400,
      corsHeaders,
    );
  }

  const nowMs = Date.now();
  const actions: string[] = [];
  let updatedTokenRows = 0;
  let clearedRateKeys = 0;

  if (clearSignIn) {
    if (cleanUsername) {
      for (const k of Array.from(masterLoginRateLimitMap.keys())) {
        if (k.toLowerCase().includes(cleanUsername)) {
          masterLoginRateLimitMap.delete(k);
          clearedRateKeys += 1;
        }
      }
      // Also clear global isolate IP rate-limit buckets so accidental testing doesn't block
      if (clearedRateKeys === 0) {
        clearedRateKeys = masterLoginRateLimitMap.size;
        masterLoginRateLimitMap.clear();
      }
      try {
        const res = await env.DB.prepare(
          `UPDATE password_reset_tokens SET failed_attempts = 0 WHERE LOWER(username) = ?`,
        )
          .bind(cleanUsername)
          .run();
        updatedTokenRows += Number((res as {meta?: {changes?: number}}).meta?.changes || 0);
      } catch {
        // ignore if table absent
      }
      try {
        const d1Res = await env.DB.prepare(
          `DELETE FROM auth_rate_limits WHERE bucket_key = ? OR bucket_key LIKE ?`,
        )
          .bind(`acct:${cleanUsername}`, `%${cleanUsername}%`)
          .run();
        clearedRateKeys += Number((d1Res as {meta?: {changes?: number}}).meta?.changes || 0);
      } catch {
        // ignore if table absent
      }
      actions.push(`Cleared sign-in lockout for ${rawUsername}`);
    } else {
      clearedRateKeys = masterLoginRateLimitMap.size;
      masterLoginRateLimitMap.clear();
      try {
        const res = await env.DB.prepare(`UPDATE password_reset_tokens SET failed_attempts = 0`).run();
        updatedTokenRows += Number((res as {meta?: {changes?: number}}).meta?.changes || 0);
      } catch {
        // ignore if table absent
      }
      try {
        const d1Res = await env.DB.prepare(`DELETE FROM auth_rate_limits`).run();
        clearedRateKeys += Number((d1Res as {meta?: {changes?: number}}).meta?.changes || 0);
      } catch {
        // ignore if table absent
      }
      actions.push('Cleared all cloud sign-in lockouts');
    }
  }

  let appliedCooldownMinutes: number | null = null;
  let nextResendAtIso: string | null = null;

  if (clearResetCooldown) {
    if (!cleanUsername) {
      return jsonResponse(
        {ok: false, error: 'Username is required to adjust password-reset resend cooldown.'},
        400,
        corsHeaders,
      );
    }
    const rawMins = body.customCooldownMinutes;
    const mins =
      typeof rawMins === 'number' && Number.isFinite(rawMins)
        ? Math.max(0, Math.min(60, Math.round(rawMins)))
        : 0;
    appliedCooldownMinutes = mins;
    nextResendAtIso = new Date(nowMs + mins * 60_000).toISOString();

    const res = await env.DB.prepare(
      `UPDATE password_reset_tokens
       SET next_resend_at = ?
       WHERE LOWER(username) = ?`,
    )
      .bind(nextResendAtIso, cleanUsername)
      .run();
    const changed = Number((res as {meta?: {changes?: number}}).meta?.changes || 0);
    updatedTokenRows += changed;
    actions.push(
      mins === 0
        ? `Allowed immediate password-reset resend for ${rawUsername}`
        : `Set password-reset resend cooldown to ${mins} minute(s) for ${rawUsername}`,
    );
  }

  const summary = actions.join(' • ');
  await recordAuditEvent(env, {
    actionType: 'UPDATED',
    collection: 'credentials',
    recordId: cleanUsername || 'ALL_ACCOUNTS',
    summary,
    actorId: 'master-harun-zaqx',
    actorName: env.MASTER_ADMIN_USERNAME || 'Harun_ZaqX',
    actorRole: 'MASTER_ADMIN',
    afterJson: JSON.stringify({
      username: rawUsername || 'All accounts',
      signInLockoutCleared: clearSignIn,
      resetCooldownAdjusted: clearResetCooldown,
      cooldownMinutes: appliedCooldownMinutes,
      updatedRecords: updatedTokenRows,
    }),
  });

  return jsonResponse(
    {
      ok: true,
      username: rawUsername || null,
      clearedRateKeys,
      updatedTokenRows,
      cooldownMinutes: appliedCooldownMinutes,
      nextResendAt: nextResendAtIso,
      message: summary,
    },
    200,
    corsHeaders,
  );
}

function buildExactMasterLoginCors(
  request: Request,
  env: Env,
): {allowed: boolean; headers: Record<string, string>} {
  const rawOrigin = request.headers.get('Origin');
  const origin = rawOrigin ? normalizeOrigin(rawOrigin) : '';
  const allowedSet = parseAllowedOrigins(env);
  const headers: Record<string, string> = {
    Vary: 'Origin',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers':
      'Authorization, Content-Type, X-School-Device-Id, X-School-Sync-Key, Cache-Control',
    'Access-Control-Max-Age': '86400',
    'Cache-Control': 'no-store',
  };
  if (!origin) {
    return {allowed: true, headers};
  }
  if (origin !== '*' && allowedSet.has(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
    return {allowed: true, headers};
  }
  return {allowed: false, headers};
}

async function computeBootstrapSecretDigest(env: Env): Promise<string> {
  const envHash = env.MASTER_ADMIN_BOOTSTRAP_HASH?.trim() || '';
  const envSalt = env.MASTER_ADMIN_BOOTSTRAP_SALT?.trim() || '';
  const envPass = env.MASTER_ADMIN_BOOTSTRAP_PASSWORD?.trim() || '';
  const raw = envHash && envSalt ? `hash:${envSalt}:${envHash}` : envPass ? `pass:${envPass}` : '';
  return raw ? sha256HexServer(raw) : '';
}

async function handlePostMasterLogin(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  const clientIp =
    (request.headers.get('CF-Connecting-IP') || '').trim() ||
    (request.headers.get('X-Forwarded-For') || '').split(',')[0].trim() ||
    'unknown';
  if (!checkMasterLoginRateLimit(clientIp, Date.now())) {
    return jsonResponse(
      {
        ok: false,
        error: 'Too many login attempts. Please wait a minute and try again.',
      },
      429,
      {...corsHeaders, 'Retry-After': '60'},
    );
  }
  if (isOversizedContentLength(request, 16_384)) {
    return jsonResponse({ok: false, error: 'Request payload too large.'}, 413, corsHeaders);
  }

  const genericUnauthorized = () =>
    jsonResponse({ok: false, error: 'Invalid credentials.'}, 401, corsHeaders);

  let body: {
    username?: unknown;
    password?: unknown;
    deviceId?: unknown;
    deviceLabel?: unknown;
    platformSummary?: unknown;
    turnstileToken?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return genericUnauthorized();
  }

  const masterTurnstile = await verifyTurnstileTokenIfConfigured(env, body?.turnstileToken, request);
  if (!masterTurnstile.ok) {
    return jsonResponse(
      {ok: false, error: masterTurnstile.error || 'Security verification failed.'},
      403,
      corsHeaders,
    );
  }

  const rawUsername = typeof body?.username === 'string' ? body.username.trim() : '';
  const password = typeof body?.password === 'string' ? body.password : '';
  if (!rawUsername || rawUsername.length > 120 || !password || password.length > 200) {
    return genericUnauthorized();
  }

  await ensureSchemaUpgrades(env.DB);
  await ensurePart6Tables(env);

  const ipBucket = await getClientIpHashKey(request, 'master-login');
  const lockoutBuckets = [`acct:${rawUsername.toLowerCase()}`, ipBucket];
  const lockCheck = await checkD1AuthLockout(env.DB, lockoutBuckets);
  if (lockCheck.locked) {
    return jsonResponse(
      {
        ok: false,
        retryAfterSec: lockCheck.retryAfterSec,
        error: `Too many failed attempts. Please wait ${lockCheck.retryAfterSec}s before trying again.`,
      },
      429,
      {...corsHeaders, 'Retry-After': String(lockCheck.retryAfterSec)},
    );
  }

  const configuredMasterName = env.MASTER_ADMIN_USERNAME?.trim() || 'Harun_ZaqX';
  if (rawUsername.toLowerCase() !== configuredMasterName.toLowerCase()) {
    await recordD1AuthFailure(env.DB, lockoutBuckets);
    return genericUnauthorized();
  }

  const existing = await env.DB.prepare(
    `SELECT account_id, username, display_name, role, password_salt, password_hash,
            iterations, recovery_pin_hash, disabled, session_epoch, password_updated_at,
            device_id, updated_at, deleted_at
     FROM school_credentials
     WHERE role = 'MASTER_ADMIN'
       AND deleted_at IS NULL
     LIMIT 1`,
  ).first<CredentialRow>();

  if (existing && Boolean(existing.disabled)) {
    return genericUnauthorized();
  }

  let authenticated = false;
  let accountId = existing?.account_id || 'MASTER-HARUN-ZAQX-0';
  let activeEpoch = Math.max(1, Number(existing?.session_epoch || 1));

  if (existing) {
    authenticated = await verifyPbkdf2Password(
      password,
      existing.password_salt,
      existing.password_hash,
      typeof existing.iterations === 'number' && existing.iterations >= 10000
        ? existing.iterations
        : 100000,
    );
  }

  if (!authenticated) {
    const envHash = env.MASTER_ADMIN_BOOTSTRAP_HASH?.trim() || '';
    const envSalt = env.MASTER_ADMIN_BOOTSTRAP_SALT?.trim() || '';
    const envPass = env.MASTER_ADMIN_BOOTSTRAP_PASSWORD?.trim() || '';
    const currentDigest = await computeBootstrapSecretDigest(env);

    if (currentDigest) {
      let storedDigest = '';
      try {
        const stateRow = await env.DB.prepare(
          `SELECT value_json FROM sovereign_state WHERE state_key = 'master_bootstrap_digest' LIMIT 1`,
        ).first<{value_json: string}>();
        if (stateRow?.value_json) {
          const parsed = JSON.parse(stateRow.value_json) as {digest?: string};
          storedDigest = typeof parsed.digest === 'string' ? parsed.digest : '';
        }
      } catch {
        storedDigest = '';
      }

      const canApplyEnvBootstrap = !existing || storedDigest !== currentDigest;
      if (canApplyEnvBootstrap) {
        let envMatch = false;
        let nextSalt = '';
        let nextHash = '';

        if (
          envHash &&
          envSalt &&
          isValidBase64Range(envSalt, 20, 36) &&
          isValidBase64Range(envHash, 40, 64)
        ) {
          envMatch = await verifyPbkdf2Password(password, envSalt, envHash);
          if (envMatch) {
            nextSalt = envSalt;
            nextHash = envHash;
          }
        } else if (envPass) {
          envMatch = await constantTimeEqual(password, envPass);
          if (envMatch) {
            nextSalt = generateSaltBase64Server(16);
            nextHash = await derivePbkdf2HashServer(password, nextSalt);
          }
        }

        if (envMatch && nextSalt && nextHash) {
          const now = new Date().toISOString();
          const devId = resolveRequestDeviceId(request, body.deviceId) || 'master-bootstrap';
          await env.DB.prepare(
            `INSERT INTO school_credentials (
               account_id, username, display_name, role, teacher_id, student_id,
               password_salt, password_hash, recovery_pin_hash, disabled, can_enroll_students,
               session_epoch, password_updated_at, device_id, updated_at, deleted_at
             ) VALUES (?, ?, 'System Registry', 'MASTER_ADMIN', NULL, NULL, ?, ?, 'NONE', 0, 0, ?, ?, ?, ?, NULL)
             ON CONFLICT(account_id) DO UPDATE SET
               username = excluded.username,
               password_salt = excluded.password_salt,
               password_hash = excluded.password_hash,
               disabled = 0,
               session_epoch = excluded.session_epoch,
               password_updated_at = excluded.password_updated_at,
               device_id = excluded.device_id,
               updated_at = excluded.updated_at,
               deleted_at = NULL`,
          )
            .bind(
              accountId,
              configuredMasterName.toLowerCase(),
              nextSalt,
              nextHash,
              activeEpoch,
              now,
              devId,
              now,
            )
            .run();

          await env.DB.prepare(
            `INSERT INTO sovereign_state (state_key, value_json, updated_at)
             VALUES ('master_bootstrap_digest', ?, ?)
             ON CONFLICT(state_key) DO UPDATE SET
               value_json = excluded.value_json,
               updated_at = excluded.updated_at`,
          )
            .bind(JSON.stringify({digest: currentDigest}), now)
            .run();

          authenticated = true;
        }
      }
    }
  }

  if (!authenticated) {
    await recordD1AuthFailure(env.DB, lockoutBuckets);
    return genericUnauthorized();
  }

  await clearD1AuthLockout(env.DB, lockoutBuckets);

  const reqDeviceId = resolveRequestDeviceId(request, body.deviceId);
  if (reqDeviceId) {
    const devRow = await getDeviceSessionRow(env.DB, reqDeviceId);
    if (devRow && devRow.status === 'banned') {
      return jsonResponse(
        {
          ok: false,
          banned: true,
          banReason: devRow.ban_reason,
          error: 'This device has been banned by the school Admin.',
        },
        403,
        corsHeaders,
      );
    }
    const now = new Date().toISOString();
    const deviceLabel = sanitizeShortText(body.deviceLabel, reqDeviceId, 80);
    const platformSummary = sanitizeShortText(body.platformSummary, 'Web Browser', 120);
    if (!devRow) {
      await env.DB.prepare(
        `INSERT INTO device_sessions (
           device_id, account_id, username, role, device_label, platform_summary,
           status, session_epoch, ban_reason, first_seen_at, last_login_at,
           last_sync_at, app_version
         ) VALUES (?, ?, ?, 'MASTER_ADMIN', ?, ?, 'active', ?, NULL, ?, ?, NULL, '2.0.0')`,
      )
        .bind(reqDeviceId, accountId, configuredMasterName, deviceLabel, platformSummary, activeEpoch, now, now)
        .run();
    } else {
      await env.DB.prepare(
        `UPDATE device_sessions
         SET account_id = ?,
             username = ?,
             role = 'MASTER_ADMIN',
             device_label = ?,
             platform_summary = ?,
             status = 'active',
             session_epoch = ?,
             last_login_at = ?
         WHERE device_id = ?`,
      )
        .bind(accountId, configuredMasterName, deviceLabel, platformSummary, activeEpoch, now, reqDeviceId)
        .run();
    }
  }

  await recordAuditEvent(env, {
    actionType: 'AUTH_EVENT',
    collection: 'school_credentials',
    recordId: accountId,
    summary: 'Sovereign Master Admin authenticated',
    actorId: accountId,
    actorName: configuredMasterName,
    actorRole: 'MASTER_ADMIN',
    beforeJson: null,
    afterJson: JSON.stringify({accountId, role: 'MASTER_ADMIN', sessionEpoch: activeEpoch}),
  });

  const exp = Math.floor(Date.now() / 1000) + 24 * 60 * 60;
  const sessionToken = await signSessionToken(env, {
    accountId,
    username: configuredMasterName,
    role: 'MASTER_ADMIN',
    teacherId: null,
    studentId: null,
    deviceId: reqDeviceId,
    sessionEpoch: activeEpoch,
    exp,
  });

  return jsonResponse(
    {
      ok: true,
      ...(sessionToken ? {sessionToken, expiresInSec: 24 * 60 * 60} : {}),
      session: {
        accountId,
        username: configuredMasterName,
        displayName: 'System Registry',
        role: 'MASTER_ADMIN',
        sessionEpoch: activeEpoch,
        isAnonymousMaster: true,
      },
    },
    200,
    corsHeaders,
  );
}

async function handlePostVerifySession(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  await ensureSchemaUpgrades(env.DB);
  if (isOversizedContentLength(request, 16_384)) {
    return jsonResponse({ok: false, error: 'Request payload too large.'}, 413, corsHeaders);
  }

  const uniformInvalid = () =>
    jsonResponse({ok: false, error: 'Invalid username or password.'}, 401, corsHeaders);

  let body: {
    username?: unknown;
    identifier?: unknown;
    password?: unknown;
    deviceId?: unknown;
    turnstileToken?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return uniformInvalid();
  }

  const turnstileCheck = await verifyTurnstileTokenIfConfigured(env, body?.turnstileToken, request);
  if (!turnstileCheck.ok) {
    return jsonResponse(
      {ok: false, error: turnstileCheck.error || 'Security verification failed.'},
      403,
      corsHeaders,
    );
  }

  const rawId =
    typeof body?.identifier === 'string'
      ? body.identifier.trim()
      : typeof body?.username === 'string'
        ? body.username.trim()
        : '';
  const cleanId = rawId.toLowerCase();
  const password = typeof body?.password === 'string' ? body.password : '';
  if (!cleanId || cleanId.length > 254 || !password || password.length > 200) {
    return uniformInvalid();
  }

  const ipBucket = await getClientIpHashKey(request, 'verify-session');
  const lockoutBuckets = [`acct:${cleanId}`, ipBucket];
  const lockCheck = await checkD1AuthLockout(env.DB, lockoutBuckets);
  if (lockCheck.locked) {
    return jsonResponse(
      {
        ok: false,
        retryAfterSec: lockCheck.retryAfterSec,
        error: `Too many failed attempts. Please wait ${lockCheck.retryAfterSec}s before trying again.`,
      },
      429,
      {...corsHeaders, 'Retry-After': String(lockCheck.retryAfterSec)},
    );
  }

  const cred = await env.DB.prepare(
    `SELECT account_id, username, display_name, role, teacher_id, student_id,
            password_salt, password_hash, iterations, disabled, session_epoch, deleted_at
     FROM school_credentials
     WHERE deleted_at IS NULL
       AND (
         LOWER(TRIM(username)) = ?
         OR LOWER(TRIM(COALESCE(recovery_email, ''))) = ?
         OR (role = 'Student' AND LOWER(TRIM(COALESCE(student_id, ''))) = ?)
       )
     LIMIT 1`,
  )
    .bind(cleanId, cleanId, cleanId)
    .first<CredentialRow>();

  if (!cred || Boolean(cred.disabled)) {
    const failState = await recordD1AuthFailure(env.DB, lockoutBuckets);
    if (failState.locked) {
      return jsonResponse(
        {
          ok: false,
          retryAfterSec: failState.retryAfterSec,
          error: `Too many failed attempts. Please wait ${failState.retryAfterSec}s before trying again.`,
        },
        429,
        {...corsHeaders, 'Retry-After': String(failState.retryAfterSec)},
      );
    }
    return uniformInvalid();
  }

  const passwordValid = await verifyPbkdf2Password(
    password,
    cred.password_salt,
    cred.password_hash,
    typeof cred.iterations === 'number' && cred.iterations >= 10000
      ? cred.iterations
      : 100000,
  );
  if (!passwordValid) {
    const failState = await recordD1AuthFailure(env.DB, lockoutBuckets);
    if (failState.locked) {
      return jsonResponse(
        {
          ok: false,
          retryAfterSec: failState.retryAfterSec,
          error: `Too many failed attempts. Please wait ${failState.retryAfterSec}s before trying again.`,
        },
        429,
        {...corsHeaders, 'Retry-After': String(failState.retryAfterSec)},
      );
    }
    return uniformInvalid();
  }

  await clearD1AuthLockout(env.DB, lockoutBuckets);

  const reqDeviceId = resolveRequestDeviceId(request, body.deviceId);
  const sessionEpoch = Math.max(1, Number(cred.session_epoch || 1));
  const ttlSec = cred.role === 'Student' ? 12 * 60 * 60 : 24 * 60 * 60;
  const exp = Math.floor(Date.now() / 1000) + ttlSec;

  const claims: SessionTokenClaims = {
    accountId: cred.account_id,
    username: cred.username,
    role: cred.role,
    teacherId: cred.teacher_id || null,
    studentId: cred.student_id || null,
    deviceId: reqDeviceId,
    sessionEpoch,
    exp,
  };
  const sessionToken = await signSessionToken(env, claims);
  if (!sessionToken) {
    return jsonResponse(
      {ok: false, error: 'Session signing is not configured on the server.'},
      500,
      corsHeaders,
    );
  }

  return jsonResponse(
    {
      ok: true,
      sessionToken,
      expiresInSec: ttlSec,
      session: {
        ...claims,
        displayName: cred.display_name,
      },
    },
    200,
    {...corsHeaders, 'Cache-Control': 'no-store'},
  );
}

async function handlePostStudentTelegramLinkCode(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  await ensureSchemaUpgrades(env.DB);
  const limit = await checkPublicSlidingWindowRateLimit(
    request,
    'student-tg-link-code',
    10,
    5 * 60_000,
  );
  if (!limit.allowed) {
    return buildPublicRateLimitResponse(limit.retryAfterSeconds, corsHeaders, {ok: false});
  }

  let body: {studentId?: unknown; enrollmentCode?: unknown; password?: unknown} = {};
  try {
    body = (await request.json().catch(() => ({}))) as typeof body;
  } catch {
    body = {};
  }

  let verifiedAccountId = '';
  let verifiedStudentId = '';

  const bearer = await verifySessionTokenClaims(request, env);
  if (bearer.present) {
    if (!bearer.valid || !bearer.claims || bearer.claims.role !== 'Student' || !bearer.claims.studentId) {
      return jsonResponse({ok: false, error: 'Unauthorized'}, 401, corsHeaders);
    }
    verifiedAccountId = bearer.claims.accountId;
    verifiedStudentId = bearer.claims.studentId.trim();
  } else {
    const rawId =
      typeof body.studentId === 'string' && body.studentId.trim()
        ? body.studentId.trim()
        : typeof body.enrollmentCode === 'string'
          ? body.enrollmentCode.trim()
          : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (!rawId || !password) {
      return jsonResponse({ok: false, error: 'Student authentication required.'}, 401, corsHeaders);
    }
    const ipBucket = await getClientIpHashKey(request, 'tg-link-code');
    const lockoutBuckets = [`acct:${rawId.toLowerCase()}`, ipBucket];
    const lockCheck = await checkD1AuthLockout(env.DB, lockoutBuckets);
    if (lockCheck.locked) {
      return jsonResponse(
        {
          ok: false,
          retryAfterSec: lockCheck.retryAfterSec,
          error: `Too many failed attempts. Please wait ${lockCheck.retryAfterSec}s.`,
        },
        429,
        {...corsHeaders, 'Retry-After': String(lockCheck.retryAfterSec)},
      );
    }
    const cred = await env.DB.prepare(
      `SELECT account_id, student_id, password_salt, password_hash, iterations, disabled
       FROM school_credentials
       WHERE deleted_at IS NULL
         AND role = 'Student'
         AND (LOWER(TRIM(username)) = LOWER(TRIM(?)) OR LOWER(TRIM(COALESCE(student_id, ''))) = LOWER(TRIM(?)))
       LIMIT 1`,
    )
      .bind(rawId, rawId)
      .first<{
        account_id: string;
        student_id: string | null;
        password_salt: string;
        password_hash: string;
        iterations: number | null;
        disabled: number | null;
      }>();
    if (!cred || Boolean(cred.disabled) || !cred.student_id) {
      await recordD1AuthFailure(env.DB, lockoutBuckets);
      return jsonResponse({ok: false, error: 'Invalid credentials.'}, 401, corsHeaders);
    }
    const ok = await verifyPbkdf2Password(
      password,
      cred.password_salt,
      cred.password_hash,
      typeof cred.iterations === 'number' && cred.iterations >= 10000 ? cred.iterations : 100000,
    );
    if (!ok) {
      await recordD1AuthFailure(env.DB, lockoutBuckets);
      return jsonResponse({ok: false, error: 'Invalid credentials.'}, 401, corsHeaders);
    }
    await clearD1AuthLockout(env.DB, lockoutBuckets);
    verifiedAccountId = cred.account_id;
    verifiedStudentId = cred.student_id.trim();
  }

  // Generate CSPRNG 6-digit numeric code (strictly 100000–999999)
  const randBuf = new Uint32Array(1);
  crypto.getRandomValues(randBuf);
  const code = String(100000 + (randBuf[0] % 900000));
  const pepper = getSessionSigningSecret(env) || 'bb-tg-link';
  const codeHash = await sha256HexServer(`${verifiedStudentId.toUpperCase()}:${code}:${pepper}`);
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const expiresAtIso = new Date(nowMs + TELEGRAM_LINK_CODE_TTL_MS).toISOString();
  const codeId = `tglc-${crypto.randomUUID()}`;

  // Invalidate prior unused codes for this student so only the latest 1-time code is valid
  await env.DB.prepare(
    `DELETE FROM telegram_link_codes WHERE UPPER(student_id) = UPPER(?) AND used_at IS NULL`,
  )
    .bind(verifiedStudentId)
    .run()
    .catch(() => {});

  await env.DB.prepare(
    `INSERT INTO telegram_link_codes (
       code_id, student_id, account_id, code_hash, created_at, expires_at, used_at
     ) VALUES (?, ?, ?, ?, ?, ?, NULL)`,
  )
    .bind(codeId, verifiedStudentId, verifiedAccountId, codeHash, nowIso, expiresAtIso)
    .run();

  return jsonResponse(
    {
      ok: true,
      code,
      studentId: verifiedStudentId,
      expiresInSec: 300,
      expiresAt: expiresAtIso,
    },
    200,
    {...corsHeaders, 'Cache-Control': 'no-store'},
  );
}

async function handlePostMasterChangePassword(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  await ensureSchemaUpgrades(env.DB);
  await ensurePart6Tables(env);

  let body: {
    currentPassword?: unknown;
    newPassword?: unknown;
    newRecoveryPin?: unknown;
    recoveryPhone?: unknown;
    signOutOtherDevices?: unknown;
    deviceId?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ok: false, error: 'Invalid JSON request body.'}, 400, corsHeaders);
  }

  const currentPassword = typeof body?.currentPassword === 'string' ? body.currentPassword : '';
  const newPassword = typeof body?.newPassword === 'string' ? body.newPassword : '';
  const newRecoveryPin = typeof body?.newRecoveryPin === 'string' ? body.newRecoveryPin.trim() : '';
  const hasRecoveryPhone = typeof body?.recoveryPhone === 'string';
  const recoveryPhoneInput = hasRecoveryPhone ? String(body.recoveryPhone).trim().slice(0, 32) : '';
  const signOutOtherDevices = Boolean(body?.signOutOtherDevices);
  const reqDeviceId = resolveRequestDeviceId(request, body?.deviceId) || 'master-session';

  const isUpdatingPassword = newPassword.trim().length > 0;
  if (!currentPassword || currentPassword.length > 200) {
    return jsonResponse({ok: false, error: 'Invalid credentials.'}, 401, corsHeaders);
  }
  if (isUpdatingPassword && (newPassword.trim().length < 8 || newPassword.length > 200)) {
    return jsonResponse(
      {ok: false, error: 'New password must be at least 8 characters.'},
      400,
      corsHeaders,
    );
  }
  if (!isUpdatingPassword && !newRecoveryPin && !hasRecoveryPhone) {
    return jsonResponse(
      {ok: false, error: 'Enter a new password (min 8 characters) or update Recovery PIN / Phone.'},
      400,
      corsHeaders,
    );
  }
  if (newRecoveryPin) {
    const pinCheck = validateStrongRecoveryPinServer(newRecoveryPin);
    if (!pinCheck.ok) {
      return jsonResponse({ok: false, error: pinCheck.message}, 400, corsHeaders);
    }
  }

  const configuredMasterName = env.MASTER_ADMIN_USERNAME?.trim() || 'Harun_ZaqX';
  const existing = await env.DB.prepare(
    `SELECT account_id, username, display_name, role, password_salt, password_hash,
            iterations, recovery_pin_hash, recovery_phone, disabled, session_epoch, password_updated_at,
            device_id, updated_at, deleted_at
     FROM school_credentials
     WHERE role = 'MASTER_ADMIN'
       AND deleted_at IS NULL
     LIMIT 1`,
  ).first<CredentialRow>();

  if (!existing || Boolean(existing.disabled)) {
    return jsonResponse({ok: false, error: 'Invalid credentials.'}, 401, corsHeaders);
  }

  const existingIterations =
    typeof existing.iterations === 'number' && existing.iterations >= 10000
      ? existing.iterations
      : 100000;
  const currentValid = await verifyPbkdf2Password(
    currentPassword,
    existing.password_salt,
    existing.password_hash,
    existingIterations,
  );
  if (!currentValid) {
    return jsonResponse({ok: false, error: 'Invalid credentials.'}, 401, corsHeaders);
  }

  const nextSalt = isUpdatingPassword ? generateSaltBase64Server(16) : existing.password_salt;
  const nextHash = isUpdatingPassword
    ? await derivePbkdf2HashServer(newPassword, nextSalt, PASSWORD_RESET_PBKDF2_ITERATIONS)
    : existing.password_hash;
  const nextIterations = isUpdatingPassword ? PASSWORD_RESET_PBKDF2_ITERATIONS : existingIterations;

  let nextRecoveryPinHash = existing.recovery_pin_hash || 'NONE';
  if (newRecoveryPin) {
    const pinSalt = generateSaltBase64Server(16);
    const pinHash = await derivePbkdf2HashServer(
      newRecoveryPin,
      pinSalt,
      PASSWORD_RESET_PBKDF2_ITERATIONS,
    );
    nextRecoveryPinHash = `${pinSalt}:${pinHash}:${PASSWORD_RESET_PBKDF2_ITERATIONS}`;
  }
  const nextRecoveryPhone = hasRecoveryPhone
    ? recoveryPhoneInput || null
    : existing.recovery_phone ?? null;

  const nextEpoch =
    isUpdatingPassword || signOutOtherDevices
      ? Math.max(1, Number(existing.session_epoch || 1)) + 1
      : Math.max(1, Number(existing.session_epoch || 1));
  const now = new Date().toISOString();
  const nextPasswordUpdatedAt = isUpdatingPassword ? now : existing.password_updated_at || now;

  await env.DB.prepare(
    `UPDATE school_credentials
     SET username = ?,
         password_salt = ?,
         password_hash = ?,
         iterations = ?,
         recovery_pin_hash = ?,
         recovery_phone = ?,
         session_epoch = ?,
         password_updated_at = ?,
         device_id = ?,
         updated_at = ?
     WHERE account_id = ?`,
  )
    .bind(
      configuredMasterName.toLowerCase(),
      nextSalt,
      nextHash,
      nextIterations,
      nextRecoveryPinHash,
      nextRecoveryPhone,
      nextEpoch,
      nextPasswordUpdatedAt,
      reqDeviceId,
      now,
      existing.account_id,
    )
    .run();

  // Prevent any existing env bootstrap secret from overwriting or co-validating the rotated password
  const bootstrapDigest = await computeBootstrapSecretDigest(env);
  if (bootstrapDigest) {
    await env.DB.prepare(
      `INSERT INTO sovereign_state (state_key, value_json, updated_at)
       VALUES ('master_bootstrap_digest', ?, ?)
       ON CONFLICT(state_key) DO UPDATE SET
         value_json = excluded.value_json,
         updated_at = excluded.updated_at`,
    )
      .bind(JSON.stringify({digest: bootstrapDigest}), now)
      .run();
  }

  if (signOutOtherDevices) {
    await env.DB.prepare(
      `UPDATE device_sessions
       SET status = 'logged_out',
           session_epoch = session_epoch + 1
       WHERE device_id != ? AND status = 'active'`,
    )
      .bind(reqDeviceId)
      .run();
  }

  await env.DB.prepare(
    `UPDATE device_sessions
     SET session_epoch = ?,
         last_login_at = ?
     WHERE device_id = ?`,
  )
    .bind(nextEpoch, now, reqDeviceId)
    .run();

  await recordAuditEvent(env, {
    actionType: 'AUTH_EVENT',
    collection: 'school_credentials',
    recordId: existing.account_id,
    summary: 'Master Admin updated salted PBKDF2 password verifier in D1',
    actorId: existing.account_id,
    actorName: configuredMasterName,
    actorRole: 'MASTER_ADMIN',
    beforeJson: null,
    afterJson: JSON.stringify({accountId: existing.account_id, sessionEpoch: nextEpoch}),
  });

  return jsonResponse({ok: true, sessionEpoch: nextEpoch}, 200, corsHeaders);
}

async function handleGetMasterAuditLedger(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  await ensurePart6Tables(env);
  const url = new URL(request.url);
  const actionFilter = url.searchParams.get('actionType')?.trim().toUpperCase() || '';
  const q = url.searchParams.get('q')?.trim().toLowerCase() || '';
  const limit = Math.min(Math.max(Number(url.searchParams.get('limit') || 150), 10), 400);

  const res = actionFilter && actionFilter !== 'ALL'
    ? await env.DB.prepare(
        `SELECT audit_id, action_type, collection, record_id, summary,
                actor_id, actor_name, actor_role, before_json, after_json, created_at
         FROM audit_ledger
         WHERE action_type = ?
         ORDER BY created_at DESC
         LIMIT ?`,
      )
        .bind(actionFilter, limit)
        .all<Record<string, string | null>>()
    : await env.DB.prepare(
        `SELECT audit_id, action_type, collection, record_id, summary,
                actor_id, actor_name, actor_role, before_json, after_json, created_at
         FROM audit_ledger
         ORDER BY created_at DESC
         LIMIT ?`,
      )
        .bind(limit)
        .all<Record<string, string | null>>();

  const entries = (res.results || [])
    .map((r) => ({
      auditId: r.audit_id || '',
      actionType: r.action_type || 'UPDATED',
      collection: r.collection || '',
      recordId: r.record_id || '',
      summary: r.summary || '',
      actorId: r.actor_id || '',
      actorName: r.actor_name || '',
      actorRole: r.actor_role || '',
      beforeJson: r.before_json,
      afterJson: r.after_json,
      createdAt: r.created_at || '',
    }))
    .filter((e) => {
      if (!q) return true;
      return (
        e.summary.toLowerCase().includes(q) ||
        e.collection.toLowerCase().includes(q) ||
        e.recordId.toLowerCase().includes(q) ||
        e.actorName.toLowerCase().includes(q) ||
        e.actionType.toLowerCase().includes(q)
      );
    });

  return jsonResponse({ok: true, entries, total: entries.length}, 200, corsHeaders);
}

async function handlePostMasterRollback(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  await ensurePart6Tables(env);
  let body: {auditId?: unknown};
  try {
    body = (await request.json()) as {auditId?: unknown};
  } catch {
    return jsonResponse({ok: false, error: 'Invalid JSON body.'}, 400, corsHeaders);
  }
  const auditId = typeof body.auditId === 'string' ? body.auditId.trim() : '';
  if (!auditId) {
    return jsonResponse({ok: false, error: 'auditId is required.'}, 400, corsHeaders);
  }
  const entry = await env.DB.prepare(
    `SELECT audit_id, action_type, collection, record_id, before_json
     FROM audit_ledger
     WHERE audit_id = ? LIMIT 1`,
  )
    .bind(auditId)
    .first<{audit_id: string; action_type: string; collection: string; record_id: string; before_json: string | null}>();
  if (!entry) {
    return jsonResponse({ok: false, error: 'Audit entry not found.'}, 404, corsHeaders);
  }
  if (!entry.before_json || !ALLOWED_COLLECTIONS.has(entry.collection)) {
    return jsonResponse(
      {ok: false, error: 'This entry has no restorable prior snapshot.'},
      400,
      corsHeaders,
    );
  }

  let beforeObj: Record<string, unknown>;
  try {
    beforeObj = JSON.parse(entry.before_json) as Record<string, unknown>;
  } catch {
    return jsonResponse({ok: false, error: 'Prior snapshot JSON is malformed.'}, 400, corsHeaders);
  }

  const now = new Date().toISOString();
  delete beforeObj.deletedAt;
  delete beforeObj.purgeAt;
  beforeObj.updatedAt = now;

  await env.DB.prepare(
    `INSERT INTO sync_records (collection, record_id, payload_json, updated_at, deleted_at, purge_at, device_id)
     VALUES (?, ?, ?, ?, NULL, NULL, 'sovereign-rollback')
     ON CONFLICT(collection, record_id) DO UPDATE SET
       payload_json = excluded.payload_json,
       updated_at = excluded.updated_at,
       deleted_at = NULL,
       purge_at = NULL,
       device_id = excluded.device_id`,
  )
    .bind(entry.collection, entry.record_id, JSON.stringify(beforeObj), now)
    .run();

  await recordAuditEvent(env, {
    actionType: 'RESTORED',
    collection: entry.collection,
    recordId: entry.record_id,
    summary: `Time-travel rollback to before state of ${entry.audit_id}`,
    actorId: 'MASTER-HARUN-ZAQX-0',
    actorName: env.MASTER_ADMIN_USERNAME?.trim() || 'Harun_ZaqX',
    actorRole: 'MASTER_ADMIN',
    beforeJson: null,
    afterJson: JSON.stringify(beforeObj),
  });

  return jsonResponse(
    {ok: true, collection: entry.collection, recordId: entry.record_id, restoredRecord: beforeObj, restoredAt: now},
    200,
    corsHeaders,
  );
}

async function handleGetMasterAdmins(
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  await ensureSchemaUpgrades(env.DB);
  const res = await env.DB.prepare(
    `SELECT account_id, username, display_name, role, disabled, session_epoch,
            password_updated_at, device_id, updated_at, deleted_at
     FROM school_credentials
     WHERE role = 'Admin'
     ORDER BY updated_at ASC`,
  ).all<Record<string, unknown>>();
  const admins = (res.results || []).map((row, idx) => ({
    adminNumber: idx + 1,
    accountId: row.account_id,
    username: row.username,
    displayName: row.display_name,
    role: row.role,
    disabled: Boolean(row.disabled),
    sessionEpoch: Number(row.session_epoch || 1),
    passwordUpdatedAt: row.password_updated_at,
    deviceId: row.device_id,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at || undefined,
  }));
  return jsonResponse({ok: true, admins, count: admins.length}, 200, corsHeaders);
}

async function handlePostMasterAdminAction(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  let body: {accountId?: unknown; action?: unknown};
  try {
    body = (await request.json()) as {accountId?: unknown; action?: unknown};
  } catch {
    return jsonResponse({ok: false, error: 'Invalid JSON body.'}, 400, corsHeaders);
  }
  const accountId = typeof body.accountId === 'string' ? body.accountId.trim() : '';
  const action = typeof body.action === 'string' ? body.action.trim().toLowerCase() : '';
  if (!accountId || !['pause', 'resume', 'revoke'].includes(action)) {
    return jsonResponse({ok: false, error: 'Valid accountId and action (pause|resume|revoke) required.'}, 400, corsHeaders);
  }
  const target = await env.DB.prepare(
    `SELECT account_id, username, role, disabled, session_epoch FROM school_credentials WHERE account_id = ? LIMIT 1`,
  )
    .bind(accountId)
    .first<{account_id: string; username: string; role: string; disabled: number; session_epoch: number}>();
  if (!target || target.role !== 'Admin') {
    return jsonResponse({ok: false, error: 'Standard Admin account not found.'}, 404, corsHeaders);
  }
  const now = new Date().toISOString();
  if (action === 'pause') {
    await env.DB.prepare(
      `UPDATE school_credentials SET disabled = 1, session_epoch = session_epoch + 1, updated_at = ? WHERE account_id = ?`,
    )
      .bind(now, accountId)
      .run();
  } else if (action === 'resume') {
    await env.DB.prepare(
      `UPDATE school_credentials SET disabled = 0, updated_at = ? WHERE account_id = ?`,
    )
      .bind(now, accountId)
      .run();
  } else if (action === 'revoke') {
    await env.DB.prepare(
      `UPDATE school_credentials SET session_epoch = session_epoch + 1, updated_at = ? WHERE account_id = ?`,
    )
      .bind(now, accountId)
      .run();
    await env.DB.prepare(
      `UPDATE device_sessions SET status = 'logged_out', session_epoch = session_epoch + 1 WHERE account_id = ?`,
    )
      .bind(accountId)
      .run();
  }

  await recordAuditEvent(env, {
    actionType: 'AUTH_EVENT',
    collection: 'school_credentials',
    recordId: accountId,
    summary: `Sovereign action "${action}" on standard Admin @${target.username}`,
    actorId: 'MASTER-HARUN-ZAQX-0',
    actorName: env.MASTER_ADMIN_USERNAME?.trim() || 'Harun_ZaqX',
    actorRole: 'MASTER_ADMIN',
    beforeJson: JSON.stringify({disabled: Boolean(target.disabled), sessionEpoch: target.session_epoch}),
    afterJson: JSON.stringify({action, updatedAt: now}),
  });

  return jsonResponse({ok: true, accountId, action, updatedAt: now}, 200, corsHeaders);
}

async function handleGetMasterStorage(
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  const prefixes = [
    'enrollmentReceipt/',
    'enrollmentTranscript/',
    'enrollmentMinistryCard/',
    'enrollmentPortrait/',
    'sectionMaterials/',
    'media/',
  ];
  const breakdown: Array<{prefix: string; count: number; totalBytes: number}> = [];
  let totalObjects = 0;
  let totalBytes = 0;

  for (const prefix of prefixes) {
    let count = 0;
    let bytes = 0;
    try {
      const listed = await env.MEDIA.list({prefix, limit: 500});
      for (const obj of listed.objects || []) {
        count += 1;
        bytes += Number(obj.size || 0);
      }
    } catch {
      // non-fatal
    }
    totalObjects += count;
    totalBytes += bytes;
    breakdown.push({prefix, count, totalBytes: bytes});
  }

  return jsonResponse({ok: true, totalObjects, totalBytes, breakdown}, 200, corsHeaders);
}

async function handlePostMasterCleanupOrphans(
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  let deletedCount = 0;
  try {
    const enrollRows = await env.DB.prepare(
      `SELECT receipt_r2_key, transcript_r2_key, ministry_card_r2_key, portrait_r2_key FROM online_enrollments`,
    ).all<Record<string, string | null>>();
    const activeKeys = new Set<string>();
    for (const r of enrollRows.results || []) {
      for (const k of [r.receipt_r2_key, r.transcript_r2_key, r.ministry_card_r2_key, r.portrait_r2_key]) {
        for (const candidate of normalizeOrphanedR2KeyCandidates(k)) {
          activeKeys.add(candidate);
        }
      }
    }
    const orphanKeys: string[] = [];
    for (const prefix of [
      'enrollmentReceipt/',
      'enrollmentTranscript/',
      'enrollmentMinistryCard/',
      'enrollmentPortrait/',
      'media/enrollmentReceipt/',
      'media/enrollmentTranscript/',
      'media/enrollmentMinistryCard/',
      'media/enrollmentPortrait/',
    ]) {
      const listed = await env.MEDIA.list({prefix, limit: 500});
      for (const obj of listed.objects || []) {
        if (!activeKeys.has(obj.key)) {
          orphanKeys.push(obj.key);
        }
      }
    }
    deletedCount = await deleteOrphanedR2Keys(env.MEDIA, orphanKeys);
  } catch {
    // non-fatal
  }

  await recordAuditEvent(env, {
    actionType: 'PERMANENT_PURGED',
    collection: 'media',
    recordId: 'orphan-cleanup',
    summary: `Cleaned up ${deletedCount} orphaned R2 storage object(s)`,
    actorId: 'MASTER-HARUN-ZAQX-0',
    actorName: env.MASTER_ADMIN_USERNAME?.trim() || 'Harun_ZaqX',
    actorRole: 'MASTER_ADMIN',
    beforeJson: null,
    afterJson: JSON.stringify({deletedCount}),
  });

  return jsonResponse({ok: true, deletedCount}, 200, corsHeaders);
}

async function handleGetMasterLockdown(
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  const state = await getLockdownState(env);
  return jsonResponse({ok: true, lockdown: state}, 200, corsHeaders);
}

async function handlePostMasterLockdown(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  await ensurePart6Tables(env);
  let body: Partial<LockdownState>;
  try {
    body = (await request.json()) as Partial<LockdownState>;
  } catch {
    return jsonResponse({ok: false, error: 'Invalid JSON body.'}, 400, corsHeaders);
  }
  const prev = await getLockdownState(env);
  const next: LockdownState = {
    pauseEnrollments: Boolean(body.pauseEnrollments),
    freezeNonMasterEdits: Boolean(body.freezeNonMasterEdits),
    bannerMessage: typeof body.bannerMessage === 'string' ? body.bannerMessage.trim().slice(0, 240) : '',
  };
  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO sovereign_state (state_key, value_json, updated_at)
     VALUES ('lockdown', ?, ?)
     ON CONFLICT(state_key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
  )
    .bind(JSON.stringify(next), now)
    .run();

  await recordAuditEvent(env, {
    actionType: 'SETTINGS_CHANGED',
    collection: 'sovereign_state',
    recordId: 'lockdown',
    summary: `Emergency lockdown updated (enrollPaused=${next.pauseEnrollments}, editsFrozen=${next.freezeNonMasterEdits})`,
    actorId: 'MASTER-HARUN-ZAQX-0',
    actorName: env.MASTER_ADMIN_USERNAME?.trim() || 'Harun_ZaqX',
    actorRole: 'MASTER_ADMIN',
    beforeJson: JSON.stringify(prev),
    afterJson: JSON.stringify(next),
  });

  return jsonResponse({ok: true, lockdown: {...next, updatedAt: now}}, 200, corsHeaders);
}

async function handleGetMasterHealth(
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  const t0 = Date.now();
  const d1RowCounts: Record<string, number> = {};
  for (const tbl of ['sync_records', 'school_credentials', 'device_sessions', 'online_enrollments', 'section_materials', 'admin_announcements', 'audit_ledger']) {
    try {
      const r = await env.DB.prepare(`SELECT COUNT(*) AS cnt FROM ${tbl}`).first<{cnt: number}>();
      d1RowCounts[tbl] = Number(r?.cnt || 0);
    } catch {
      d1RowCounts[tbl] = 0;
    }
  }
  const d1LatencyMs = Date.now() - t0;

  const r0 = Date.now();
  try {
    await env.MEDIA.list({limit: 1});
  } catch {
    // non-fatal
  }
  const r2LatencyMs = Date.now() - r0;

  let cbeSmsCount = 0;
  let lastCbeSmsAt: string | null = null;
  try {
    const sms = await env.DB.prepare(
      `SELECT COUNT(*) AS cnt, MAX(received_at) AS last_at FROM cbe_payment_sms`,
    ).first<{cnt: number; last_at: string | null}>();
    cbeSmsCount = Number(sms?.cnt || 0);
    lastCbeSmsAt = sms?.last_at || null;
  } catch {
    // non-fatal
  }

  const lockdown = await getLockdownState(env);
  return jsonResponse(
    {
      ok: true,
      checkedAt: new Date().toISOString(),
      d1LatencyMs,
      r2LatencyMs,
      d1RowCounts,
      geminiConfigured: Boolean(env.GEMINI_API_KEY?.trim()),
      geminiModel: env.GEMINI_MODEL?.trim() || 'auto-discover',
      cbeSmsCount,
      lastCbeSmsAt,
      telegramConfigured: Boolean(env.TELEGRAM_BOT_TOKEN?.trim()),
      smsGatewayConfigured: Boolean(env.SMS_GATEWAY_URL?.trim()),
      lockdown,
    },
    200,
    corsHeaders,
  );
}

async function handleGetMasterBackup(
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  await ensurePart6Tables(env);
  const safeAll = async (sql: string) => {
    try {
      const r = await env.DB.prepare(sql).all<Record<string, unknown>>();
      return r.results || [];
    } catch {
      return [];
    }
  };
  const backup = {
    format: 'biftu-bari-sovereign-backup-v1',
    exportedAt: new Date().toISOString(),
    syncRecords: await safeAll(`SELECT * FROM sync_records LIMIT 5000`),
    credentials: await safeAll(`SELECT * FROM school_credentials LIMIT 1000`),
    enrollments: await safeAll(`SELECT * FROM online_enrollments LIMIT 1000`),
    materials: await safeAll(`SELECT * FROM section_materials LIMIT 1000`),
    announcements: await safeAll(`SELECT * FROM admin_announcements LIMIT 1000`),
    assistantMemory: await safeAll(`SELECT * FROM admin_assistant_memory LIMIT 500`),
    auditLedger: await safeAll(`SELECT * FROM audit_ledger ORDER BY created_at DESC LIMIT 1000`),
  };
  return jsonResponse({ok: true, backup}, 200, corsHeaders);
}

async function handlePostMasterRestore(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  await ensurePart6Tables(env);
  let body: {backup?: Record<string, unknown>};
  try {
    body = (await request.json()) as {backup?: Record<string, unknown>};
  } catch {
    return jsonResponse({ok: false, error: 'Invalid JSON body.'}, 400, corsHeaders);
  }
  const b = body.backup;
  if (!b || b.format !== 'biftu-bari-sovereign-backup-v1') {
    return jsonResponse({ok: false, error: 'Unrecognized sovereign backup format.'}, 400, corsHeaders);
  }
  const syncRecords = Array.isArray(b.syncRecords) ? b.syncRecords : [];
  let restoredSyncCount = 0;
  const stmts: D1PreparedStatement[] = [];
  for (const r of syncRecords.slice(0, 1000)) {
    const obj = r as Record<string, unknown>;
    if (
      typeof obj.collection === 'string' &&
      ALLOWED_COLLECTIONS.has(obj.collection) &&
      typeof obj.record_id === 'string' &&
      typeof obj.payload_json === 'string'
    ) {
      stmts.push(
        env.DB.prepare(
          `INSERT INTO sync_records (collection, record_id, payload_json, updated_at, deleted_at, purge_at, device_id)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(collection, record_id) DO UPDATE SET
             payload_json = excluded.payload_json,
             updated_at = excluded.updated_at,
             deleted_at = excluded.deleted_at,
             purge_at = excluded.purge_at,
             device_id = excluded.device_id`,
        ).bind(
          obj.collection,
          obj.record_id,
          obj.payload_json,
          typeof obj.updated_at === 'string' ? obj.updated_at : new Date().toISOString(),
          typeof obj.deleted_at === 'string' ? obj.deleted_at : null,
          typeof obj.purge_at === 'string' ? obj.purge_at : null,
          typeof obj.device_id === 'string' ? obj.device_id : 'sovereign-restore',
        ),
      );
      restoredSyncCount += 1;
    }
  }
  if (stmts.length > 0) {
    await runBatchChunked(env.DB, stmts);
  }

  await recordAuditEvent(env, {
    actionType: 'RESTORED',
    collection: 'sync_records',
    recordId: 'sovereign-restore',
    summary: `Restored ${restoredSyncCount} sync record(s) from Sovereign Backup`,
    actorId: 'MASTER-HARUN-ZAQX-0',
    actorName: env.MASTER_ADMIN_USERNAME?.trim() || 'Harun_ZaqX',
    actorRole: 'MASTER_ADMIN',
    beforeJson: null,
    afterJson: JSON.stringify({restoredSyncCount}),
  });

  return jsonResponse({ok: true, restoredSyncCount}, 200, corsHeaders);
}

async function handleGetMasterRecordsSearch(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  const url = new URL(request.url);
  const q = url.searchParams.get('q')?.trim().toLowerCase() || '';
  if (!q) {
    return jsonResponse({ok: true, records: []}, 200, corsHeaders);
  }
  const like = `%${q}%`;
  const res = await env.DB.prepare(
    `SELECT collection, record_id, payload_json, updated_at, deleted_at, device_id
     FROM sync_records
     WHERE LOWER(record_id) LIKE ? OR LOWER(collection) LIKE ? OR LOWER(payload_json) LIKE ?
     ORDER BY updated_at DESC
     LIMIT 60`,
  )
    .bind(like, like, like)
    .all<Record<string, string | null>>();
  const records = (res.results || []).map((r) => ({
    collection: r.collection || '',
    recordId: r.record_id || '',
    payloadJson: r.payload_json || '{}',
    updatedAt: r.updated_at || '',
    deletedAt: r.deleted_at,
    deviceId: r.device_id || '',
  }));
  return jsonResponse({ok: true, records}, 200, corsHeaders);
}

async function handlePostMasterRecordRepair(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  let body: {collection?: unknown; recordId?: unknown; payloadJson?: unknown; clearDeleted?: unknown};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ok: false, error: 'Invalid JSON body.'}, 400, corsHeaders);
  }
  const collection = typeof body.collection === 'string' ? body.collection.trim() : '';
  const recordId = typeof body.recordId === 'string' ? body.recordId.trim() : '';
  if (!ALLOWED_COLLECTIONS.has(collection) || !recordId || typeof body.payloadJson !== 'string') {
    return jsonResponse({ok: false, error: 'Valid collection, recordId, and payloadJson required.'}, 400, corsHeaders);
  }
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(body.payloadJson) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Object required');
    }
  } catch {
    return jsonResponse({ok: false, error: 'Invalid JSON object in payload.'}, 400, corsHeaders);
  }
  const prev = await env.DB.prepare(
    `SELECT payload_json FROM sync_records WHERE collection = ? AND record_id = ? LIMIT 1`,
  )
    .bind(collection, recordId)
    .first<{payload_json: string}>();
  const now = new Date().toISOString();
  parsed.updatedAt = now;
  if (body.clearDeleted) {
    delete parsed.deletedAt;
    delete parsed.purgeAt;
  }

  await env.DB.prepare(
    `UPDATE sync_records
     SET payload_json = ?, updated_at = ?, deleted_at = ?, purge_at = ?
     WHERE collection = ? AND record_id = ?`,
  )
    .bind(
      JSON.stringify(parsed),
      now,
      body.clearDeleted ? null : (typeof parsed.deletedAt === 'string' ? parsed.deletedAt : null),
      null,
      collection,
      recordId,
    )
    .run();

  await recordAuditEvent(env, {
    actionType: 'UPDATED',
    collection,
    recordId,
    summary: `Sovereign direct record repair on ${collection}/${recordId}`,
    actorId: 'MASTER-HARUN-ZAQX-0',
    actorName: env.MASTER_ADMIN_USERNAME?.trim() || 'Harun_ZaqX',
    actorRole: 'MASTER_ADMIN',
    beforeJson: prev?.payload_json || null,
    afterJson: JSON.stringify(parsed),
  });

  return jsonResponse({ok: true, collection, recordId, updatedAt: now}, 200, corsHeaders);
}

async function handleGetAnalytics(
  _request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  const safeStudents: Array<Record<string, unknown>> = [];
  const safeMarks: Array<Record<string, unknown>> = [];
  const safeLogs: Array<Record<string, unknown>> = [];
  const registrations: Array<Record<string, unknown>> = [];

  try {
    const {results} = await env.DB.prepare(
      `SELECT collection, record_id, payload_json, updated_at
       FROM sync_records
       WHERE deleted_at IS NULL
         AND collection IN ('students', 'marks', 'directorLogs')`,
    ).all<{collection: string; record_id: string; payload_json: string; updated_at: string}>();

    for (const row of Array.isArray(results) ? results : []) {
      try {
        const parsed = JSON.parse(row.payload_json) as Record<string, unknown>;
        if (!parsed || typeof parsed !== 'object') continue;
        if (row.collection === 'students') {
          safeStudents.push({...parsed, id: String(parsed.id ?? row.record_id)});
        } else if (row.collection === 'marks') {
          safeMarks.push({...parsed, id: String(parsed.id ?? row.record_id)});
        } else if (row.collection === 'directorLogs') {
          safeLogs.push({
            id: String(parsed.id ?? row.record_id),
            action: String(parsed.action ?? parsed.summary ?? 'Activity'),
            timestamp: String(parsed.timestamp ?? parsed.createdAt ?? row.updated_at ?? ''),
          });
        }
      } catch {
        // Ignore malformed legacy payload JSON
      }
    }
  } catch {
    // Keep arrays empty if D1 read fails
  }

  try {
    const {results: enrollRows} = await env.DB.prepare(
      `SELECT application_code, student_type, expected_fee_etb, decision_status, submitted_at, applicant_json
       FROM online_enrollments
       ORDER BY submitted_at DESC
       LIMIT 100`,
    ).all<{
      application_code: string;
      student_type: string;
      expected_fee_etb: number;
      decision_status: string;
      submitted_at: string;
      applicant_json: string;
    }>();

    for (const row of Array.isArray(enrollRows) ? enrollRows : []) {
      let fullName = '';
      let grade: number | null = null;
      try {
        const app = JSON.parse(row.applicant_json) as Record<string, unknown>;
        fullName = String(app?.fullName ?? '').trim();
        const gNum = Number(app?.grade ?? app?.targetGrade ?? NaN);
        grade = Number.isFinite(gNum) ? gNum : null;
      } catch {
        // Ignore malformed applicant_json
      }
      registrations.push({
        applicationCode: String(row.application_code || ''),
        fullName: fullName || String(row.application_code || 'Applicant'),
        studentType: String(row.student_type || 'New'),
        grade,
        expectedFeeEtb: Number(row.expected_fee_etb || 0),
        decisionStatus: String(row.decision_status || 'PENDING_APPROVAL'),
        submittedAt: String(row.submitted_at || ''),
      });
    }
  } catch {
    // Keep registrations empty if table unavailable
  }

  const activeStudents = safeStudents.filter((s) => s.registrationStatus === 'Active');

  const gradeDistribution = [9, 10, 11, 12].map((g) => {
    const list = activeStudents.filter((s) => Number(s.grade) === g);
    return {
      grade: `Grade ${g}`,
      male: list.filter((s) => s.gender === 'Male').length,
      female: list.filter((s) => s.gender === 'Female').length,
      total: list.length,
    };
  });

  const studentScores = new Map<string, {sum: number; count: number}>();
  for (const m of safeMarks) {
    if (m.deletedAt) continue;
    const sid = String(m.studentId ?? '').trim();
    const total = Number(m.total ?? NaN);
    if (!sid || !Number.isFinite(total)) continue;
    const cur = studentScores.get(sid) ?? {sum: 0, count: 0};
    cur.sum += total;
    cur.count += 1;
    studentScores.set(sid, cur);
  }

  const studentById = new Map<string, Record<string, unknown>>();
  for (const s of activeStudents) {
    studentById.set(String(s.id ?? ''), s);
  }

  const topStudents = Array.from(studentScores.entries())
    .map(([id, agg]) => {
      const stu = studentById.get(id);
      const average = agg.count > 0 ? Number((agg.sum / agg.count).toFixed(1)) : 0;
      return {
        id,
        fullName: String(stu?.fullName ?? id),
        grade: Number(stu?.grade ?? 0) || null,
        section: String(stu?.section ?? ''),
        average,
        subjectCount: agg.count,
      };
    })
    .filter((item) => item.subjectCount > 0)
    .sort((a, b) => b.average - a.average)
    .slice(0, 10);

  const monthlyMap = new Map<string, number>();
  for (const reg of registrations) {
    const rawDate = String(reg.submittedAt ?? '');
    const month = /^\d{4}-\d{2}/.test(rawDate) ? rawDate.slice(0, 7) : 'Unknown';
    monthlyMap.set(month, (monthlyMap.get(month) ?? 0) + 1);
  }
  const monthlyTrend = Array.from(monthlyMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([month, count]) => ({month, count}));

  const recentRegistrations = registrations.slice(0, 10);
  const activityLogs = safeLogs
    .sort((a, b) => String(b.timestamp ?? '').localeCompare(String(a.timestamp ?? '')))
    .slice(0, 25);

  return jsonResponse(
    {
      ok: true,
      totalActive: activeStudents.length,
      totalRegistrations: registrations.length,
      recentRegistrations: Array.isArray(recentRegistrations) ? recentRegistrations : [],
      gradeDistribution: Array.isArray(gradeDistribution) ? gradeDistribution : [],
      topStudents: Array.isArray(topStudents) ? topStudents : [],
      monthlyTrend: Array.isArray(monthlyTrend) ? monthlyTrend : [],
      activityLogs: Array.isArray(activityLogs) ? activityLogs : [],
      registrations: Array.isArray(registrations) ? registrations : [],
    },
    200,
    corsHeaders,
  );
}

export default {
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<Response> {
    const url = new URL(request.url);
    const pathname = url.pathname.replace(/\/{2,}/g, '/').replace(/\/+$/, '') || '/';

    if (pathname === '/telegram/webhook') {
      if (request.method === 'POST') {
        return await handlePostTelegramWebhook(request, env, getTelegramBotDeps());
      }
      return new Response(JSON.stringify({ok: false, error: 'Method not allowed'}), {
        status: 405,
        headers: {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'},
      });
    }

    if (pathname === '/public/telegram/webapp-auth') {
      const rawOrigin = request.headers.get('Origin');
      const normalizedOrigin = rawOrigin ? normalizeOrigin(rawOrigin) : '';
      const allowedOrigins = parseAllowedOrigins(env);
      const exactMatch = Boolean(
        normalizedOrigin && normalizedOrigin !== '*' && allowedOrigins.has(normalizedOrigin),
      );
      const exactCorsHeaders: Record<string, string> = {
        Vary: 'Origin',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Access-Control-Max-Age': '86400',
        ...(exactMatch ? {'Access-Control-Allow-Origin': normalizedOrigin} : {}),
      };
      if (rawOrigin && !exactMatch) {
        return jsonResponse({ok: false, error: 'Origin not allowed.'}, 403, exactCorsHeaders);
      }
      if (request.method === 'OPTIONS') {
        return new Response(null, {status: 204, headers: exactCorsHeaders});
      }
      if (request.method === 'POST') {
        const clientIp = extractClientIp(request);
        if (!checkEndpointRateLimit(webAppAuthRateLimitMap, clientIp, 20, 60_000, Date.now())) {
          return jsonResponse(
            {ok: false, error: 'Too many verification requests. Please wait a minute.'},
            429,
            {...exactCorsHeaders, 'Retry-After': '60'},
          );
        }
        if (isOversizedContentLength(request, 16_384)) {
          return jsonResponse({ok: false, error: 'Request payload too large.'}, 413, exactCorsHeaders);
        }
        try {
          return await handlePostTelegramWebAppAuth(request, env, getTelegramBotDeps(), exactCorsHeaders);
        } catch {
          return jsonResponse({ok: false, error: 'Internal server error'}, 500, exactCorsHeaders);
        }
      }
      return jsonResponse({ok: false, error: 'Method not allowed'}, 405, exactCorsHeaders);
    }

    if (pathname === '/public/verify') {
      const publicCors = buildPublicVerifyCorsHeaders();
      if (request.method === 'OPTIONS') {
        return new Response(null, {status: 204, headers: publicCors});
      }
      if (request.method === 'GET') {
        try {
          return await handleGetPublicVerify(request, env);
        } catch {
          return jsonResponse({error: 'Internal server error'}, 500, publicCors);
        }
      }
      return jsonResponse({error: 'Method not allowed'}, 405, publicCors);
    }

    if (pathname === '/public/logo-meta') {
      const publicCors = buildPublicVerifyCorsHeaders();
      if (request.method === 'OPTIONS') {
        return new Response(null, {status: 204, headers: publicCors});
      }
      if (request.method === 'GET') {
        try {
          return await handleGetPublicLogoMeta(env);
        } catch {
          return jsonResponse({error: 'Internal server error'}, 500, publicCors);
        }
      }
      return jsonResponse({error: 'Method not allowed'}, 405, publicCors);
    }

    if (pathname === '/public/logo') {
      const publicCors = buildPublicVerifyCorsHeaders();
      if (request.method === 'OPTIONS') {
        return new Response(null, {status: 204, headers: publicCors});
      }
      if (request.method === 'GET') {
        try {
          return await handleGetPublicLogo(env);
        } catch {
          return jsonResponse({error: 'Internal server error'}, 500, publicCors);
        }
      }
      return jsonResponse({error: 'Method not allowed'}, 405, publicCors);
    }

    if (pathname === '/public/school-logo') {
      const publicCors = buildPublicVerifyCorsHeaders();
      if (request.method === 'OPTIONS') {
        return new Response(null, {status: 204, headers: publicCors});
      }
      if (request.method === 'GET') {
        try {
          return await handleGetPublicSchoolLogo(env);
        } catch {
          const siteOrigin = resolvePublicSiteOrigin(env, request);
          if (!siteOrigin) {
            return new Response(null, {status: 404, headers: publicCors});
          }
          return new Response(null, {
            status: 302,
            headers: {
              ...publicCors,
              Location: `${siteOrigin}/favicon-192x192.png`,
              'Cache-Control': 'public, max-age=300',
            },
          });
        }
      }
      return jsonResponse({error: 'Method not allowed'}, 405, publicCors);
    }

    if (pathname === '/public/campus-photo-meta') {
      const publicCors = buildPublicVerifyCorsHeaders();
      if (request.method === 'OPTIONS') {
        return new Response(null, {status: 204, headers: publicCors});
      }
      if (request.method === 'GET') {
        try {
          return await handleGetPublicCampusPhotoMeta(env);
        } catch {
          return jsonResponse({error: 'Internal server error'}, 500, publicCors);
        }
      }
      return jsonResponse({error: 'Method not allowed'}, 405, publicCors);
    }

    if (pathname === '/public/campus-photo') {
      const publicCors = buildPublicVerifyCorsHeaders();
      if (request.method === 'OPTIONS') {
        return new Response(null, {status: 204, headers: publicCors});
      }
      if (request.method === 'GET') {
        try {
          return await handleGetPublicCampusPhoto(env);
        } catch {
          return new Response(null, {status: 404, headers: publicCors});
        }
      }
      return jsonResponse({error: 'Method not allowed'}, 405, publicCors);
    }

    if (pathname === '/public/bootstrap-status') {
      const publicCors = buildPublicVerifyCorsHeaders();
      if (request.method === 'OPTIONS') {
        return new Response(null, {status: 204, headers: publicCors});
      }
      if (request.method === 'GET') {
        try {
          return await handleGetPublicBootstrapStatus(env);
        } catch {
          return jsonResponse({ok: false, needsAdminBootstrap: false}, 500, publicCors);
        }
      }
      return jsonResponse({error: 'Method not allowed'}, 405, publicCors);
    }

    if (pathname === '/student/track') {
      const publicCors = buildPublicVerifyCorsHeaders();
      if (request.method === 'OPTIONS') {
        return new Response(null, {status: 204, headers: publicCors});
      }
      if (request.method === 'POST') {
        try {
          return await handlePostStudentTrack(request, env);
        } catch {
          return jsonResponse({ok: false, error: 'Invalid credentials.'}, 401, publicCors);
        }
      }
      return jsonResponse({error: 'Method not allowed'}, 405, publicCors);
    }

    if (pathname === '/student/material-attachment') {
      const publicCors = buildPublicVerifyCorsHeaders();
      if (request.method === 'OPTIONS') {
        return new Response(null, {status: 204, headers: publicCors});
      }
      if (request.method === 'POST') {
        try {
          return await handlePostStudentMaterialAttachment(request, env);
        } catch {
          return jsonResponse({ok: false, error: 'Unauthorized'}, 401, publicCors);
        }
      }
      return jsonResponse({error: 'Method not allowed'}, 405, publicCors);
    }

    if (pathname === '/public/enrollment-config') {
      const publicCors = buildPublicVerifyCorsHeaders();
      if (request.method === 'OPTIONS') {
        return new Response(null, {status: 204, headers: publicCors});
      }
      if (request.method === 'GET') {
        try {
          return await handleGetPublicEnrollmentConfig(env);
        } catch {
          return jsonResponse({ok: false, error: 'Internal server error'}, 500, publicCors);
        }
      }
      return jsonResponse({error: 'Method not allowed'}, 405, publicCors);
    }

    if (pathname === '/public/enroll/check-field') {
      const publicCors = buildPublicVerifyCorsHeaders();
      if (request.method === 'OPTIONS') {
        return new Response(null, {status: 204, headers: publicCors});
      }
      if (request.method === 'POST') {
        try {
          return await handlePostEnrollCheckField(request, env, publicCors);
        } catch {
          return jsonResponse(
            {exists: false, source: null, severity: null},
            200,
            publicCors,
          );
        }
      }
      return jsonResponse({error: 'Method not allowed'}, 405, publicCors);
    }

    if (pathname === '/public/enroll' || pathname === '/public/enroll/submit') {
      const publicCors = buildPublicVerifyCorsHeaders();
      if (request.method === 'OPTIONS') {
        return new Response(null, {status: 204, headers: publicCors});
      }
      if (request.method === 'POST') {
        try {
          const lockdown = await getLockdownState(env);
          if (lockdown.pauseEnrollments) {
            return jsonResponse(
              {
                ok: false,
                code: 'enrollment_paused',
                error:
                  lockdown.bannerMessage ||
                  'Online enrollment submissions are temporarily paused for maintenance.',
              },
              503,
              publicCors,
            );
          }
          return await handlePostPublicEnroll(request, env, ctx);
        } catch {
          return jsonResponse(
            {ok: false, error: 'Could not submit application right now.'},
            500,
            publicCors,
          );
        }
      }
      return jsonResponse({error: 'Method not allowed'}, 405, publicCors);
    }

    if (pathname === '/public/enrollment-status') {
      const publicCors = buildPublicVerifyCorsHeaders();
      if (request.method === 'OPTIONS') {
        return new Response(null, {status: 204, headers: publicCors});
      }
      if (request.method === 'GET') {
        try {
          return await handleGetPublicEnrollmentStatus(request, env);
        } catch {
          return jsonResponse(
            {found: false, message: 'No matching application found.'},
            200,
            publicCors,
          );
        }
      }
      return jsonResponse({error: 'Method not allowed'}, 405, publicCors);
    }

    if (pathname === '/public/find-enrollment-id') {
      const exactCors = buildExactOriginPublicCors(request, env);
      if (request.method === 'OPTIONS') {
        if (!exactCors.allowed) {
          return jsonResponse({ok: false, error: 'Origin not allowed.'}, 403, exactCors.headers);
        }
        return new Response(null, {status: 204, headers: exactCors.headers});
      }
      if (request.method === 'POST') {
        if (!exactCors.allowed) {
          return jsonResponse({ok: false, error: 'Origin not allowed.'}, 403, exactCors.headers);
        }
        try {
          return await handlePostFindEnrollmentId(request, env, exactCors.headers);
        } catch {
          return jsonResponse(
            {ok: false, error: 'No matching active student record found.'},
            404,
            exactCors.headers,
          );
        }
      }
      return jsonResponse({error: 'Method not allowed'}, 405, exactCors.headers);
    }

    if (pathname === '/public/auth/request-password-reset') {
      const publicCors = buildPublicVerifyCorsHeaders();
      if (request.method === 'OPTIONS') {
        return new Response(null, {status: 204, headers: publicCors});
      }
      if (request.method === 'POST') {
        try {
          return await handlePostRequestPasswordReset(request, env, publicCors);
        } catch {
          return jsonResponse(
            {ok: false, error: 'Unable to process password reset request right now.'},
            500,
            publicCors,
          );
        }
      }
      return jsonResponse({ok: false, error: 'Method not allowed'}, 405, publicCors);
    }

    if (pathname === '/public/auth/confirm-password-reset') {
      const publicCors = buildPublicVerifyCorsHeaders();
      if (request.method === 'OPTIONS') {
        return new Response(null, {status: 204, headers: publicCors});
      }
      if (request.method === 'POST') {
        try {
          return await handlePostConfirmPasswordReset(request, env, publicCors);
        } catch {
          return jsonResponse(
            {ok: false, error: 'Unable to complete password reset right now.'},
            500,
            publicCors,
          );
        }
      }
      return jsonResponse({ok: false, error: 'Method not allowed'}, 405, publicCors);
    }

    if (pathname === '/public/auth/verify-session') {
      const publicCors = buildPublicVerifyCorsHeaders();
      if (request.method === 'OPTIONS') {
        return new Response(null, {status: 204, headers: publicCors});
      }
      if (request.method === 'POST') {
        try {
          return await handlePostVerifySession(request, env, publicCors);
        } catch {
          return jsonResponse({ok: false, error: 'Invalid username or password.'}, 401, publicCors);
        }
      }
      return jsonResponse({ok: false, error: 'Method not allowed'}, 405, publicCors);
    }

    if (pathname === '/public/student/telegram-link-code') {
      const publicCors = buildPublicVerifyCorsHeaders();
      if (request.method === 'OPTIONS') {
        return new Response(null, {status: 204, headers: publicCors});
      }
      if (request.method === 'POST') {
        try {
          return await handlePostStudentTelegramLinkCode(request, env, publicCors);
        } catch {
          return jsonResponse(
            {ok: false, error: 'Could not generate Telegram link code right now.'},
            500,
            publicCors,
          );
        }
      }
      return jsonResponse({ok: false, error: 'Method not allowed'}, 405, publicCors);
    }

    if (pathname === '/auth/master-login' || pathname === '/sovereign/master-admin/auth') {
      const exactCors = buildExactMasterLoginCors(request, env);
      if (request.method === 'OPTIONS') {
        if (!exactCors.allowed) {
          return jsonResponse({ok: false, error: 'Origin not allowed.'}, 403, exactCors.headers);
        }
        return new Response(null, {status: 204, headers: exactCors.headers});
      }
      if (request.method === 'POST') {
        if (!exactCors.allowed) {
          return jsonResponse({ok: false, error: 'Origin not allowed.'}, 403, exactCors.headers);
        }
        try {
          return await handlePostMasterLogin(request, env, exactCors.headers);
        } catch {
          return jsonResponse({ok: false, error: 'Invalid credentials.'}, 401, exactCors.headers);
        }
      }
      return jsonResponse({error: 'Method not allowed'}, 405, exactCors.headers);
    }

    if (pathname === '/admin/payments/cbe-sms' && request.method === 'POST') {
      try {
        return await handlePostCbeSmsWebhook(request, env, ctx);
      } catch {
        return jsonResponse({ok: false, error: 'Internal server error'}, 500, {'Cache-Control': 'no-store'});
      }
    }

    const corsHeaders = buildCorsHeaders(request, env);

    if (request.method === 'OPTIONS') {
      return new Response(null, {status: 204, headers: corsHeaders});
    }

    if (!(await isAuthorized(request, env))) {
      return jsonResponse({error: 'Unauthorized'}, 401, corsHeaders);
    }

    try {
      if (pathname === '/sync') {
        if (request.method === 'GET') {
          return await handleGetSync(request, env, corsHeaders);
        }
        if (request.method === 'POST') {
          return await handlePostSync(request, env, corsHeaders);
        }
        return jsonResponse({error: 'Method not allowed'}, 405, corsHeaders);
      }

      if (pathname === '/credentials') {
        if (request.method === 'GET') {
          return await handleGetCredentials(request, env, corsHeaders);
        }
        if (request.method === 'POST') {
          return await handlePostCredentials(request, env, corsHeaders);
        }
        return jsonResponse({error: 'Method not allowed'}, 405, corsHeaders);
      }

      if (pathname === '/devices') {
        if (request.method === 'GET') {
          return await handleGetDevices(request, env, corsHeaders);
        }
        return jsonResponse({error: 'Method not allowed'}, 405, corsHeaders);
      }

      if (pathname === '/master/bootstrap') {
        if (request.method === 'POST') {
          return await handlePostMasterBootstrap(request, env, corsHeaders);
        }
        return jsonResponse({error: 'Method not allowed'}, 405, corsHeaders);
      }

      if (pathname.startsWith('/master/')) {
        const denied = await enforceMasterOnlyRequest(request, env, corsHeaders);
        if (denied) return denied;
        if (pathname === '/master/audit-ledger' && request.method === 'GET') {
          return await handleGetMasterAuditLedger(request, env, corsHeaders);
        }
        if (pathname === '/master/rollback' && request.method === 'POST') {
          return await handlePostMasterRollback(request, env, corsHeaders);
        }
        if (pathname === '/master/admins' && request.method === 'GET') {
          return await handleGetMasterAdmins(env, corsHeaders);
        }
        if (pathname === '/master/admins/action' && request.method === 'POST') {
          return await handlePostMasterAdminAction(request, env, corsHeaders);
        }
        if (pathname === '/master/sessions' && request.method === 'GET') {
          return jsonResponse(await buildDevicesOverview(env.DB), 200, corsHeaders);
        }
        if (pathname === '/master/sessions/force-logout' && request.method === 'POST') {
          return await handlePostDevicesManage(request, env, corsHeaders);
        }
        if (pathname === '/master/storage' && request.method === 'GET') {
          return await handleGetMasterStorage(env, corsHeaders);
        }
        if (pathname === '/master/storage/cleanup-orphans' && request.method === 'POST') {
          return await handlePostMasterCleanupOrphans(env, corsHeaders);
        }
        if (pathname === '/master/lockdown') {
          if (request.method === 'GET') return await handleGetMasterLockdown(env, corsHeaders);
          if (request.method === 'POST') return await handlePostMasterLockdown(request, env, corsHeaders);
        }
        if (pathname === '/master/health' && request.method === 'GET') {
          return await handleGetMasterHealth(env, corsHeaders);
        }
        if (pathname === '/master/backup' && request.method === 'GET') {
          return await handleGetMasterBackup(env, corsHeaders);
        }
        if (pathname === '/master/restore' && request.method === 'POST') {
          return await handlePostMasterRestore(request, env, corsHeaders);
        }
        if (pathname === '/master/records/search' && request.method === 'GET') {
          return await handleGetMasterRecordsSearch(request, env, corsHeaders);
        }
        if (pathname === '/master/records/repair' && request.method === 'POST') {
          return await handlePostMasterRecordRepair(request, env, corsHeaders);
        }
        if (pathname === '/master/change-password' && request.method === 'POST') {
          return await handlePostMasterChangePassword(request, env, corsHeaders);
        }
        return jsonResponse({error: 'Not found'}, 404, corsHeaders);
      }

      if (pathname === '/devices/heartbeat') {
        if (request.method === 'POST') {
          return await handlePostDevicesHeartbeat(request, env, corsHeaders);
        }
        return jsonResponse({error: 'Method not allowed'}, 405, corsHeaders);
      }

      if (pathname === '/devices/manage') {
        if (request.method === 'POST') {
          return await handlePostDevicesManage(request, env, corsHeaders);
        }
        return jsonResponse({error: 'Method not allowed'}, 405, corsHeaders);
      }

      if (pathname === '/admin/auth/clear-lockout') {
        if (request.method === 'POST') {
          return await handlePostAdminClearLockout(request, env, corsHeaders);
        }
        return jsonResponse({error: 'Method not allowed'}, 405, corsHeaders);
      }

      if (pathname === '/admin/purge-demo') {
        if (request.method === 'POST') {
          return await handlePostAdminPurgeDemo(request, env, corsHeaders);
        }
        return jsonResponse({error: 'Method not allowed'}, 405, corsHeaders);
      }

      if (pathname === '/admin/enrollments') {
        if (request.method === 'GET') {
          return await handleGetAdminEnrollments(request, env, corsHeaders);
        }
        return jsonResponse({error: 'Method not allowed'}, 405, corsHeaders);
      }

      if (pathname === '/admin/enrollments/decide') {
        if (request.method === 'POST') {
          return await handlePostAdminEnrollmentDecide(request, env, corsHeaders, ctx);
        }
        return jsonResponse({error: 'Method not allowed'}, 405, corsHeaders);
      }

      if (pathname === '/admin/payments/cbe-sms') {
        if (request.method === 'GET') {
          return await handleGetAdminCbeSms(env, corsHeaders);
        }
        return jsonResponse({error: 'Method not allowed'}, 405, corsHeaders);
      }

      if (pathname === '/admin/payments/check') {
        if (request.method === 'GET') {
          return await handleGetCheckPayment(request, env, corsHeaders);
        }
        return jsonResponse({error: 'Method not allowed'}, 405, corsHeaders);
      }

      if (pathname === '/admin/payments/auto-match-all') {
        const denied = await enforceAdminOnlyRequest(request, env, corsHeaders);
        if (denied) return denied;
        if (request.method === 'POST') {
          return await handlePostAutoMatchAllCbeSms(env, corsHeaders);
        }
        return jsonResponse({error: 'Method not allowed'}, 405, corsHeaders);
      }

      if (pathname === '/admin/payments/read-receipt') {
        if (request.method === 'POST') {
          return await handlePostReadReceipt(request, env, corsHeaders);
        }
        return jsonResponse({error: 'Method not allowed'}, 405, corsHeaders);
      }

      if (pathname === '/admin/recycle-bin') {
        if (request.method === 'GET') {
          return await handleGetRecycleBin(env, corsHeaders);
        }
        return jsonResponse({error: 'Method not allowed'}, 405, corsHeaders);
      }

      if (pathname === '/admin/recycle-bin/restore') {
        if (request.method === 'POST') {
          return await handlePostRecycleBinRestore(request, env, corsHeaders);
        }
        return jsonResponse({error: 'Method not allowed'}, 405, corsHeaders);
      }

      if (pathname === '/admin/recycle-bin/purge') {
        if (request.method === 'POST') {
          return await handlePostRecycleBinPurge(request, env, corsHeaders);
        }
        return jsonResponse({error: 'Method not allowed'}, 405, corsHeaders);
      }

      if (pathname === '/api/analytics') {
        const denied = await enforceAdminOnlyRequest(request, env, corsHeaders);
        if (denied) return denied;
        if (request.method === 'GET') {
          return await handleGetAnalytics(request, env, corsHeaders);
        }
        return jsonResponse({error: 'Method not allowed'}, 405, corsHeaders);
      }

      if (pathname === '/admin/ai-assist') {
        const denied = await enforceAdminOnlyRequest(request, env, corsHeaders);
        if (denied) return denied;
        if (request.method === 'POST') {
          return await handlePostAdminAiAssist(request, env, corsHeaders);
        }
        return jsonResponse({error: 'Method not allowed'}, 405, corsHeaders);
      }

      if (pathname === '/admin/ai-chat') {
        const denied = await enforceAdminOnlyRequest(request, env, corsHeaders);
        if (denied) return denied;
        if (request.method === 'POST') {
          return await handlePostAdminAiChat(request, env, corsHeaders);
        }
        return jsonResponse({error: 'Method not allowed'}, 405, corsHeaders);
      }

      if (pathname === '/admin/assistant-memory') {
        const denied = await enforceAdminOnlyRequest(request, env, corsHeaders);
        if (denied) return denied;
        if (request.method === 'GET') {
          return await handleGetAssistantMemory(env, corsHeaders);
        }
        if (request.method === 'POST') {
          return await handlePostAssistantMemory(request, env, corsHeaders);
        }
        return jsonResponse({error: 'Method not allowed'}, 405, corsHeaders);
      }

      if (pathname.startsWith('/admin/assistant-memory/')) {
        const denied = await enforceAdminOnlyRequest(request, env, corsHeaders);
        if (denied) return denied;
        const memoryId = decodeURIComponent(
          pathname.slice('/admin/assistant-memory/'.length),
        ).trim();
        if (request.method === 'PATCH') {
          return await handlePatchAssistantMemory(memoryId, request, env, corsHeaders);
        }
        if (request.method === 'DELETE') {
          return await handleDeleteAssistantMemory(memoryId, env, corsHeaders);
        }
        return jsonResponse({error: 'Method not allowed'}, 405, corsHeaders);
      }

      if (pathname === '/admin/telegram/setup') {
        const rawOrigin = request.headers.get('Origin');
        const normalizedSetupOrigin = rawOrigin ? normalizeOrigin(rawOrigin) : '';
        if (
          rawOrigin &&
          (normalizedSetupOrigin === '*' || !parseAllowedOrigins(env).has(normalizedSetupOrigin))
        ) {
          return jsonResponse({ok: false, error: 'Origin not allowed.'}, 403, corsHeaders);
        }
        const headerRole = request.headers.get('X-School-Role')?.trim();
        if (headerRole && headerRole !== 'Admin' && headerRole !== 'MASTER_ADMIN') {
          return jsonResponse(
            {ok: false, error: 'Admin access required for Telegram Companion Bot setup.'},
            403,
            corsHeaders,
          );
        }
        const bannedResp = await getBannedDeviceResponse(
          env.DB,
          resolveRequestDeviceId(request),
          corsHeaders,
        );
        if (bannedResp) return bannedResp;
        if (request.method === 'GET' || request.method === 'POST') {
          return await handleAdminTelegramSetup(request, env, corsHeaders);
        }
        return jsonResponse({error: 'Method not allowed'}, 405, corsHeaders);
      }

      if (pathname === '/admin/relax/search') {
        const rawOrigin = request.headers.get('Origin');
        const normalizedOrigin = rawOrigin ? normalizeOrigin(rawOrigin) : '';
        const allowedOrigins = parseAllowedOrigins(env);
        const exactMatch = Boolean(
          normalizedOrigin && normalizedOrigin !== '*' && allowedOrigins.has(normalizedOrigin),
        );
        const exactCorsHeaders: Record<string, string> = {
          Vary: 'Origin',
          'Access-Control-Allow-Methods': 'GET, OPTIONS',
          'Access-Control-Allow-Headers':
            'Content-Type, X-School-Sync-Key, X-School-Device-Id, X-School-Role, X-Master-Admin, X-School-Session-Epoch, Cache-Control',
          'Access-Control-Max-Age': '86400',
          ...(exactMatch ? {'Access-Control-Allow-Origin': normalizedOrigin} : {}),
        };
        if (rawOrigin && !exactMatch) {
          return jsonResponse({ok: false, error: 'Origin not allowed.'}, 403, exactCorsHeaders);
        }
        if (request.method !== 'GET') {
          return jsonResponse({ok: false, error: 'Method not allowed'}, 405, exactCorsHeaders);
        }
        const denied = await enforceMasterOnlyRequest(request, env, exactCorsHeaders);
        if (denied) return denied;
        const bannedResp = await getBannedDeviceResponse(
          env.DB,
          resolveRequestDeviceId(request),
          exactCorsHeaders,
        );
        if (bannedResp) return bannedResp;
        const q = (url.searchParams.get('q') || '').trim().slice(0, 120);
        const rawMode = (url.searchParams.get('mode') || 'full').trim().toLowerCase();
        const mode: 'full' | 'radio' | 'preview' =
          rawMode === 'radio' ? 'radio' : rawMode === 'preview' ? 'preview' : 'full';
        const payload =
          mode === 'radio'
            ? await searchRelaxRadioStations(q)
            : await searchRelaxFullTracks(q, env, mode);
        return jsonResponse(payload, 200, exactCorsHeaders);
      }

      if (pathname === '/admin/materials') {
        if (request.method === 'GET') {
          return await handleGetAdminMaterials(request, env, corsHeaders);
        }
        if (request.method === 'POST') {
          return await handlePostAdminMaterial(request, env, corsHeaders, ctx);
        }
        return jsonResponse({error: 'Method not allowed'}, 405, corsHeaders);
      }

      if (pathname.startsWith('/admin/materials/')) {
        const materialId = decodeURIComponent(pathname.slice('/admin/materials/'.length)).trim();
        if (request.method === 'DELETE') {
          return await handleDeleteAdminMaterial(materialId, env, corsHeaders);
        }
        return jsonResponse({error: 'Method not allowed'}, 405, corsHeaders);
      }

      if (pathname === '/admin/announcements') {
        if (request.method === 'GET') {
          return await handleGetAdminAnnouncements(env, corsHeaders);
        }
        if (request.method === 'POST') {
          return await handlePostAdminAnnouncement(request, env, corsHeaders, ctx);
        }
        return jsonResponse({error: 'Method not allowed'}, 405, corsHeaders);
      }

      if (pathname.startsWith('/admin/announcements/')) {
        const annId = decodeURIComponent(pathname.slice('/admin/announcements/'.length)).trim();
        if (request.method === 'DELETE') {
          return await handleDeleteAdminAnnouncement(annId, env, corsHeaders);
        }
        return jsonResponse({error: 'Method not allowed'}, 405, corsHeaders);
      }

      if (pathname === '/staff/announcements') {
        if (request.method === 'GET') {
          return await handleGetStaffAnnouncements(request, env, corsHeaders);
        }
        return jsonResponse({error: 'Method not allowed'}, 405, corsHeaders);
      }

      if (pathname.startsWith('/media/')) {
        const rawKey = pathname.slice('/media/'.length);
        let decodedRawKey = rawKey;
        try {
          decodedRawKey = decodeURIComponent(rawKey).trim();
        } catch {
          return jsonResponse({error: 'Invalid media asset key'}, 400, corsHeaders);
        }
        if (decodedRawKey === 'branding/telegramGuideMedia') {
          return await handleTelegramGuideMedia(request, env, corsHeaders);
        }
        if (decodedRawKey === 'branding/biftu-bari-logo.mp4') {
          return await handleTelegramLogoAnimationMedia(request, env, corsHeaders);
        }
        if (decodedRawKey === 'branding/celebration-sticker') {
          return await handleTelegramCelebrationStickerMedia(request, env, corsHeaders);
        }
        if (decodedRawKey.startsWith('branding/telegram-cards/')) {
          const slotKey = decodedRawKey.slice('branding/telegram-cards/'.length).trim();
          return await handleTelegramSectionCardMedia(request, env, slotKey, corsHeaders);
        }
        const privateEnrollKey = sanitizePrivateEnrollmentMediaKey(rawKey);
        if (privateEnrollKey) {
          if (request.method === 'GET') {
            return await handleGetMedia(env, privateEnrollKey, corsHeaders);
          }
          return jsonResponse({error: 'Method not allowed'}, 405, corsHeaders);
        }
        const idCardPdfKey = sanitizeIdCardPdfKey(rawKey);
        if (idCardPdfKey) {
          if (request.method === 'PUT' || request.method === 'POST') {
            return await handlePutIdCardPdf(request, env, idCardPdfKey, corsHeaders);
          }
          if (request.method === 'GET') {
            return await handleGetIdCardPdf(env, idCardPdfKey, corsHeaders);
          }
          return jsonResponse({error: 'Method not allowed'}, 405, corsHeaders);
        }
        const assetKey = sanitizeAssetKey(rawKey);
        if (!assetKey) {
          return jsonResponse({error: 'Invalid media asset key'}, 400, corsHeaders);
        }
        if (request.method === 'PUT' || request.method === 'POST') {
          return await handlePutMedia(request, env, assetKey, corsHeaders);
        }
        if (request.method === 'GET') {
          return await handleGetMedia(env, assetKey, corsHeaders);
        }
        return jsonResponse({error: 'Method not allowed'}, 405, corsHeaders);
      }

      return jsonResponse(
        {ok: false, code: 'route_not_deployed', error: 'This route is not deployed on the Worker.'},
        404,
        corsHeaders,
      );
    } catch {
      return jsonResponse({error: 'Internal server error'}, 500, corsHeaders);
    }
  },

  async scheduled(_event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(purgeExpiredRecycleBin(env).catch(() => 0));
    ctx.waitUntil(runWeeklyR2Backup(env).catch(() => ({ok: false})));
  },
};

async function runWeeklyR2Backup(
  env: Env,
): Promise<{ok: boolean; skipped?: boolean; key?: string; pruned?: number}> {
  const prefix = 'backups/weekly-';
  const now = new Date();
  const todayIso = now.toISOString().slice(0, 10);
  const targetKey = `${prefix}${todayIso}.json`;

  const existingList = await env.MEDIA.list({prefix, limit: 100});
  const sortedKeys = (existingList.objects || [])
    .map((o) => o.key)
    .filter((k) => k.startsWith(prefix) && k.endsWith('.json'))
    .sort((a, b) => b.localeCompare(a));

  if (sortedKeys.length > 0) {
    const latestKey = sortedKeys[0];
    if (latestKey === targetKey) {
      return {ok: true, skipped: true, key: latestKey};
    }
    const match = /weekly-(\d{4}-\d{2}-\d{2})\.json$/.exec(latestKey);
    if (match) {
      const latestMs = Date.parse(`${match[1]}T00:00:00Z`);
      if (Number.isFinite(latestMs) && now.getTime() - latestMs < 7 * 24 * 60 * 60 * 1000) {
        return {ok: true, skipped: true, key: latestKey};
      }
    }
  }

  const [syncRes, credsMetaRes, enrollRes] = await Promise.all([
    env.DB.prepare(
      `SELECT collection, record_id, payload_json, updated_at, device_id
       FROM sync_records
       WHERE deleted_at IS NULL`,
    ).all<{
      collection: string;
      record_id: string;
      payload_json: string;
      updated_at: string;
      device_id: string | null;
    }>(),
    // Safe metadata only — explicitly exclude password hashes, salts, and recovery PIN hashes
    env.DB.prepare(
      `SELECT account_id, username, display_name, role, teacher_id, student_id,
              disabled, can_enroll_students, session_epoch, updated_at, deleted_at
       FROM school_credentials`,
    ).all<Record<string, unknown>>(),
    env.DB.prepare(
      `SELECT application_code, student_type, new_admission_subtype, decision_status,
              assigned_enrollment_id, assigned_grade, assigned_section, payment_tx_ref,
              applicant_json, admin_feedback, submitted_at, decided_at, updated_at
       FROM online_enrollments`,
    ).all<Record<string, unknown>>(),
  ]);

  const backupPayload = {
    schemaVersion: 1,
    school: 'Biftu Bari Secondary School',
    createdAt: now.toISOString(),
    counts: {
      syncRecords: (syncRes.results || []).length,
      credentialAccountsMeta: (credsMetaRes.results || []).length,
      onlineEnrollments: (enrollRes.results || []).length,
    },
    syncRecords: syncRes.results || [],
    credentialAccountsMeta: credsMetaRes.results || [],
    onlineEnrollments: enrollRes.results || [],
  };

  await env.MEDIA.put(targetKey, JSON.stringify(backupPayload), {
    httpMetadata: {contentType: 'application/json; charset=utf-8'},
  });

  // Retain only the 8 newest weekly backups
  const refreshedKeys = [targetKey, ...sortedKeys.filter((k) => k !== targetKey)].sort((a, b) =>
    b.localeCompare(a),
  );
  const toPrune = refreshedKeys.slice(8);
  let pruned = 0;
  for (const oldKey of toPrune) {
    await env.MEDIA.delete(oldKey).catch(() => {});
    pruned += 1;
  }

  return {ok: true, key: targetKey, pruned};
}
