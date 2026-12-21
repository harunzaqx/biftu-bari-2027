import type {
  D1Database,
  D1PreparedStatement,
  ExecutionContext,
  R2Bucket,
  ScheduledEvent,
} from './worker-types';

export interface Env {
  DB: D1Database;
  MEDIA: R2Bucket;
  SCHOOL_SYNC_KEY: string;
  ALLOWED_ORIGINS?: string;
  PAYMENT_WEBHOOK_SECRET?: string;
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  PUBLIC_SITE_ORIGIN?: string;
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
  'image/svg+xml',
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

type AccountRole = 'Admin' | 'Teacher' | 'Student';

interface CredentialRow {
  account_id: string;
  username: string;
  display_name: string;
  role: AccountRole;
  teacher_id: string | null;
  student_id: string | null;
  password_salt: string;
  password_hash: string;
  recovery_pin_hash: string;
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
  recoveryPinHash: string;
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
  role: 'Admin' | 'Teacher';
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
    'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-School-Sync-Key, X-School-Device-Id, Cache-Control',
    'Access-Control-Max-Age': '86400',
  };
  if (origin && (allowed.has(origin) || allowed.has('*'))) {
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

async function isAuthorized(request: Request, env: Env): Promise<boolean> {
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
  if (!decoded || decoded.includes('..') || decoded.includes('/')) {
    return null;
  }
  if (!/^[A-Za-z0-9._-]{1,120}$/.test(decoded)) {
    return null;
  }
  return decoded;
}

const PRIVATE_ENROLLMENT_MEDIA_RE = /^enrollment(?:Receipt|Portrait|Transcript)\/APP-\d{4}-\d{4,6}$/;
const APPLICATION_CODE_RE = /^APP-\d{4}-\d{4,6}$/;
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
    if (!(await tableHasColumn(db, 'online_enrollments', 'payment_tx_ref'))) {
      await db
        .prepare(`ALTER TABLE online_enrollments ADD COLUMN payment_tx_ref TEXT`)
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

function resolvePublicSiteOrigin(env: Env, request?: Request): string {
  const explicit = env.PUBLIC_SITE_ORIGIN?.trim();
  if (explicit && /^https?:\/\//i.test(explicit)) {
    return explicit.replace(/\/+$/, '');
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

function extractOrphanedR2KeysFromPayload(
  collection: string,
  recordId: string,
  payloadJson: string,
): string[] {
  const keys = new Set<string>();
  try {
    const parsed = JSON.parse(payloadJson) as Record<string, unknown>;
    if (typeof parsed.receiptR2Key === 'string' && PRIVATE_ENROLLMENT_MEDIA_RE.test(parsed.receiptR2Key)) {
      keys.add(`media/${parsed.receiptR2Key}`);
    }
    if (
      typeof parsed.transcriptR2Key === 'string' &&
      PRIVATE_ENROLLMENT_MEDIA_RE.test(parsed.transcriptR2Key)
    ) {
      keys.add(`media/${parsed.transcriptR2Key}`);
    }
    if (
      typeof parsed.portraitR2Key === 'string' &&
      PRIVATE_ENROLLMENT_MEDIA_RE.test(parsed.portraitR2Key)
    ) {
      keys.add(`media/${parsed.portraitR2Key}`);
    }
  } catch {
    // ignore malformed JSON
  }
  if (collection === 'media' && recordId) {
    const safe = sanitizeAssetKey(recordId);
    if (safe) keys.add(`media/${safe}`);
  }
  return Array.from(keys);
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
  for (const key of r2Keys) {
    await env.MEDIA.delete(key).catch(() => {});
  }
  return rows.length;
}

function sanitizePrivateEnrollmentMediaKey(rawKey: string): string | null {
  let decoded = '';
  try {
    decoded = decodeURIComponent(rawKey).trim();
  } catch {
    return null;
  }
  if (!decoded || decoded.includes('..') || decoded.includes('\\')) {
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
  const contentType = match[1].toLowerCase();
  if (!ALLOWED_IMAGE_TYPES.has(contentType)) return null;
  try {
    const bytes = decodeBase64ToBytes(match[2]);
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_MEDIA_BYTES) return null;
    return {contentType, bytes};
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
    await runBatchChunked(env.DB, statements);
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
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  await ensureSchemaUpgrades(env.DB);
  const res = await env.DB.prepare(
    `SELECT account_id, username, display_name, role, teacher_id, student_id,
            password_salt, password_hash, recovery_pin_hash,
            disabled, can_enroll_students, session_epoch,
            password_updated_at, device_id, updated_at, deleted_at
     FROM school_credentials
     ORDER BY username ASC`,
  ).all<CredentialRow>();

  const credentials: CredentialPayload[] = (res.results || []).map((row) => ({
    accountId: row.account_id,
    username: row.username,
    displayName: row.display_name,
    role: row.role,
    ...(row.teacher_id ? {teacherId: row.teacher_id} : {}),
    ...(row.student_id ? {studentId: row.student_id} : {}),
    passwordSalt: row.password_salt,
    passwordHash: row.password_hash,
    recoveryPinHash: row.recovery_pin_hash,
    disabled: Boolean(row.disabled),
    canEnrollStudents: row.role === 'Teacher' ? Number(row.can_enroll_students || 0) === 1 : false,
    sessionEpoch: Number(row.session_epoch || 1),
    passwordUpdatedAt: row.password_updated_at,
    deviceId: row.device_id,
    updatedAt: row.updated_at,
    ...(row.deleted_at ? {deletedAt: row.deleted_at} : {}),
  }));

  const adminCount = credentials.filter((c) => c.role === 'Admin' && !c.disabled && !c.deletedAt).length;
  return jsonResponse({ok: true, credentials, adminCount}, 200, corsHeaders);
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
    record.role === 'Admin' || record.role === 'Teacher' || record.role === 'Student'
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
  const recoveryPinHashRaw =
    typeof record.recoveryPinHash === 'string' ? record.recoveryPinHash.trim() : '';
  const recoveryPinHash = recoveryPinHashRaw || 'NONE';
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
    recoveryPinHash,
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

    const statements: D1PreparedStatement[] = [];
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

      let prevCanEnroll = false;
      let prevEpoch = 1;
      if (hasCanEnroll || hasSessionEpoch) {
        const selectParts: string[] = [];
        if (hasCanEnroll) selectParts.push('can_enroll_students');
        if (hasSessionEpoch) selectParts.push('session_epoch');
        const existingRow = await env.DB.prepare(
          `SELECT ${selectParts.join(', ')} FROM school_credentials WHERE account_id = ? LIMIT 1`,
        )
          .bind(validated.accountId)
          .first<{can_enroll_students?: number | null; session_epoch?: number | null}>();
        if (hasCanEnroll) prevCanEnroll = Number(existingRow?.can_enroll_students || 0) === 1;
        if (hasSessionEpoch) prevEpoch = Number(existingRow?.session_epoch || 1);
      }

      const nextCanEnroll = validated.role === 'Teacher' && Boolean(validated.canEnrollStudents);
      const revokedEnroll = prevCanEnroll && !nextCanEnroll;
      const nextEpoch = revokedEnroll
        ? Math.max(Number(validated.sessionEpoch || 1), prevEpoch + 1)
        : Math.max(Number(validated.sessionEpoch || 1), prevEpoch);

      const entries: Array<[string, unknown]> = [
        ['account_id', validated.accountId],
        ['username', validated.username],
        ['role', validated.role],
        ['password_salt', validated.passwordSalt],
        ['password_hash', validated.passwordHash],
      ];
      if (liveCols.has('display_name')) entries.push(['display_name', validated.displayName]);
      if (liveCols.has('teacher_id')) entries.push(['teacher_id', validated.teacherId ?? null]);
      if (liveCols.has('student_id')) entries.push(['student_id', validated.studentId ?? null]);
      if (liveCols.has('recovery_pin_hash')) entries.push(['recovery_pin_hash', validated.recoveryPinHash]);
      if (liveCols.has('disabled')) entries.push(['disabled', validated.disabled ? 1 : 0]);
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
    }

    await runBatchChunked(env.DB, statements);
    return jsonResponse({ok: true, savedCount: statements.length}, 200, corsHeaders);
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
    binaryBytes = buf;
    storedContentType = ALLOWED_IMAGE_TYPES.has(inferredType) ? inferredType : 'image/webp';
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
    binaryBytes = buf;
    storedContentType = rawType === 'application/octet-stream' ? 'image/png' : rawType;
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
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  const overview = await buildDevicesOverview(env.DB);
  return jsonResponse(overview, 200, corsHeaders);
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
  const role = body?.role === 'Admin' || body?.role === 'Teacher' ? body.role : null;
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
  const deleteRes = await env.DB.prepare(
    `DELETE FROM sync_records WHERE collection IN (${placeholders})`,
  )
    .bind(...OPERATIONAL_PURGE_COLLECTIONS)
    .run();

  const purgedD1Rows = Number(deleteRes.meta?.changes ?? 0);

  const portraitKeysToDelete: string[] = [];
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
        portraitKeysToDelete.push(rawKey);
      }
    }
    hasMore = Boolean(listing.truncated && listing.cursor);
    cursor = listing.cursor;
  }

  let purgedMediaKeys = 0;
  for (let i = 0; i < portraitKeysToDelete.length; i += 500) {
    const batch = portraitKeysToDelete.slice(i, i + 500);
    if (batch.length > 0) {
      await env.MEDIA.delete(batch);
      purgedMediaKeys += batch.length;
    }
  }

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
    'Access-Control-Allow-Headers': 'Content-Type',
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
): Promise<boolean> {
  try {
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
    const derivedBits = await crypto.subtle.deriveBits(
      {
        name: 'PBKDF2',
        salt: saltBuffer.buffer,
        iterations: 100000,
        hash: 'SHA-256',
      },
      keyMaterial,
      256,
    );
    const computed = bytesToBase64(new Uint8Array(derivedBits));
    return constantTimeEqual(computed, expectedHashBase64);
  } catch {
    return false;
  }
}

async function handlePostStudentTrack(
  request: Request,
  env: Env,
): Promise<Response> {
  const publicCors = buildPublicVerifyCorsHeaders();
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

  const credRes = await env.DB.prepare(
    `SELECT account_id, username, display_name, role, teacher_id, student_id,
            password_salt, password_hash, recovery_pin_hash,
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

  const subjectMap = new Map<
    string,
    {id: string; name: string; code: string; passThreshold: number}
  >();
  for (const row of subjectsRes.results || []) {
    try {
      const sub = JSON.parse(row.payload_json) as Record<string, unknown>;
      if (sub && typeof sub.id === 'string' && !sub.deletedAt && sub.status !== 'archived') {
        subjectMap.set(sub.id, {
          id: sub.id,
          name: typeof sub.name === 'string' ? sub.name : sub.id,
          code: typeof sub.code === 'string' ? sub.code : '',
          passThreshold:
            typeof sub.passThreshold === 'number' && Number.isFinite(sub.passThreshold)
              ? sub.passThreshold
              : defaultPassMark,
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
        return {
          subjectId,
          subjectName: meta?.name || subjectId,
          subjectCode: meta?.code || '',
          continuous,
          midterm,
          finalExam,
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
        grade: Number(student.grade ?? 9),
        section: typeof student.section === 'string' ? student.section : '',
        stream: typeof student.stream === 'string' ? student.stream : 'General',
        folderLabel,
        academicYear,
        activeSemester,
        registrationStatus: regStatus,
        cardStatus,
        cardVersion:
          typeof student.cardVersion === 'number' && Number.isFinite(student.cardVersion)
            ? Math.floor(student.cardVersion)
            : 1,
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
        passMark: defaultPassMark,
        subjects: activeData.subjects,
        s1Average: s1.average,
        s2Average: s2.average,
        s1Subjects: s1.subjects,
        s2Subjects: s2.subjects,
        semesterAverage: activeData.average,
        yearlyAverage,
        promotionStatus,
      },
    },
    200,
    publicCors,
  );
}

async function handleGetPublicVerify(
  request: Request,
  env: Env,
): Promise<Response> {
  const publicCors = buildPublicVerifyCorsHeaders();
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
  configured: boolean;
}

interface OnlineEnrollmentRow {
  application_code: string;
  student_type: AdmissionStudentType;
  expected_fee_etb: number;
  applicant_json: string;
  portal_cred_salt: string | null;
  portal_cred_hash: string | null;
  receipt_r2_key: string;
  transcript_r2_key?: string | null;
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
        if (oe.fees && typeof oe.fees === 'object') {
          fees.New = toNonNegativeFee(oe.fees.New);
          fees.Promoted = toNonNegativeFee(oe.fees.Promoted);
          fees.Repeated = toNonNegativeFee(oe.fees.Repeated);
        }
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
): Promise<{contentType: string; bytes: Uint8Array} | null> {
  if (!part || typeof part !== 'object' || !('arrayBuffer' in part)) {
    return null;
  }
  if (typeof part.size === 'number' && (part.size <= 0 || part.size > MAX_MEDIA_BYTES)) {
    return null;
  }
  try {
    const bytes = new Uint8Array(await part.arrayBuffer());
    const contentType = sniffBinaryMediaType(bytes, allowed);
    if (!contentType) return null;
    const limit = contentType === 'application/pdf' ? MAX_PUBLIC_PDF_BYTES : MAX_MEDIA_BYTES;
    if (bytes.byteLength === 0 || bytes.byteLength > limit) return null;
    return {contentType, bytes};
  } catch {
    return null;
  }
}

function parsePublicTranscriptUpload(
  dataUrl: unknown,
): {contentType: string; bytes: Uint8Array} | null {
  if (typeof dataUrl !== 'string' || !dataUrl.trim()) return null;
  const match = /^data:(image\/[a-zA-Z0-9.+-]+|application\/pdf);base64,([A-Za-z0-9+/=\s]+)$/.exec(
    dataUrl.trim(),
  );
  if (!match) return null;
  const contentType = match[1].toLowerCase();
  if (!PUBLIC_TRANSCRIPT_TYPES.has(contentType)) return null;
  try {
    const bytes = decodeBase64ToBytes(match[2]);
    const limit = contentType === 'application/pdf' ? MAX_PUBLIC_PDF_BYTES : MAX_MEDIA_BYTES;
    if (bytes.byteLength === 0 || bytes.byteLength > limit) return null;
    return {contentType, bytes};
  } catch {
    return null;
  }
}

async function handlePostPublicEnroll(
  request: Request,
  env: Env,
): Promise<Response> {
  await ensureSchemaUpgrades(env.DB);
  const publicCors = buildPublicVerifyCorsHeaders();
  const contentTypeHeader = (request.headers.get('content-type') || '').toLowerCase();
  const isMultipart = contentTypeHeader.includes('multipart/form-data');

  let body: Record<string, unknown>;
  let multipartReceiptPart: FormDataEntryValue | null = null;
  let multipartTranscriptPart: FormDataEntryValue | null = null;
  let multipartPortraitPart: FormDataEntryValue | null = null;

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
    multipartPortraitPart = formData.get('portrait');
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

  let applicantProfile: Record<string, unknown>;
  let portrait: {contentType: string; bytes: Uint8Array} | null = null;
  let transcript: {contentType: string; bytes: Uint8Array} | null = null;
  let portalCredSalt: string | null = null;
  let portalCredHash: string | null = null;

  const paymentTxRef = normalizePaymentTxRef(body.paymentTxRef || body.paymentReference);

  const receipt = isMultipart
    ? (await parseMultipartBinaryUpload(multipartReceiptPart, PUBLIC_UPLOAD_IMAGE_TYPES)) ??
      parsePublicImageUpload(body.receiptDataUrl)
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
    const existingGender =
      existingPayload.gender === 'Female' ? 'Female' : 'Male';
    const existingDob =
      sanitizeOptionalText(existingPayload.dateOfBirth, 20) || '2010-01-01';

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
      paymentTxRef,
    };
  } else {
    const fullName = sanitizeOptionalText(body.fullName, 120);
    const gender = body.gender === 'Male' || body.gender === 'Female' ? body.gender : null;
    const dateOfBirth = sanitizeOptionalText(body.dateOfBirth, 20);
    const gradeNum = Number(body.grade);
    const section = sanitizeOptionalText(body.section, 12).toUpperCase() || 'A';

    if (fullName.length < 2) {
      return jsonResponse({ok: false, error: 'Full name is required.'}, 400, publicCors);
    }
    if (!gender) {
      return jsonResponse({ok: false, error: 'Gender is required.'}, 400, publicCors);
    }
    if (!dateOfBirth || !/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth)) {
      return jsonResponse({ok: false, error: 'Valid date of birth is required.'}, 400, publicCors);
    }
    if (!Number.isInteger(gradeNum) || gradeNum < 9 || gradeNum > 12) {
      return jsonResponse({ok: false, error: 'Grade must be between 9 and 12.'}, 400, publicCors);
    }

    transcript = isMultipart
      ? (await parseMultipartBinaryUpload(multipartTranscriptPart, PUBLIC_TRANSCRIPT_TYPES)) ??
        parsePublicTranscriptUpload(body.transcriptDataUrl)
      : parsePublicTranscriptUpload(body.transcriptDataUrl);
    if (!transcript) {
      return jsonResponse(
        {
          ok: false,
          error:
            'A valid Previous Transcript upload (PNG, JPEG, WebP, or PDF up to 2.5 MB) is required for New students.',
        },
        400,
        publicCors,
      );
    }

    const stream =
      gradeNum <= 10
        ? 'General'
        : body.stream === 'Social Science'
          ? 'Social Science'
          : 'Natural Science';

    const hasMultipartPortrait =
      multipartPortraitPart !== null &&
      typeof multipartPortraitPart === 'object' &&
      'arrayBuffer' in multipartPortraitPart &&
      multipartPortraitPart.size > 0;
    if (hasMultipartPortrait) {
      portrait = await parseMultipartBinaryUpload(multipartPortraitPart, PUBLIC_UPLOAD_IMAGE_TYPES);
      if (!portrait) {
        return jsonResponse(
          {ok: false, error: 'Portrait photo must be PNG, JPEG, or WebP.'},
          400,
          publicCors,
        );
      }
    } else if (body.portraitDataUrl !== undefined && body.portraitDataUrl !== null && body.portraitDataUrl !== '') {
      portrait = parsePublicImageUpload(body.portraitDataUrl);
      if (!portrait) {
        return jsonResponse(
          {ok: false, error: 'Portrait photo must be PNG, JPEG, or WebP.'},
          400,
          publicCors,
        );
      }
    }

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

    applicantProfile = {
      fullName,
      gender,
      dateOfBirth,
      grade: gradeNum,
      section,
      stream,
      motherName: sanitizeOptionalText(body.motherName, 120),
      phone: sanitizeOptionalText(body.phone, 40),
      emergencyContactName: extractEmergencyName(body),
      emergencyContactNumber: extractEmergencyNumber(body),
      fin: sanitizeOptionalText(body.fin, 40),
      fan: sanitizeOptionalText(body.fan, 40),
      previousSchool: sanitizeOptionalText(body.previousSchool, 140),
      transferCertNo: sanitizeOptionalText(body.transferCertNo, 60),
      lastGradeCompleted: sanitizeOptionalText(body.lastGradeCompleted, 12),
      previousStream: sanitizeOptionalText(body.previousStream, 40),
      address: sanitizeOptionalText(body.address, 240),
      paymentTxRef,
      addressParts: sanitizeAddr(body.addressParts),
    };
  }

  const config = await readPublicEnrollmentConfigFromDb(env.DB);
  const expectedFeeEtb = toNonNegativeFee(config.fees[studentType]);
  const applicationCode = await generateNextApplicationCode(env.DB);
  const receiptKey = `enrollmentReceipt/${applicationCode}`;
  const transcriptKey = transcript ? `enrollmentTranscript/${applicationCode}` : null;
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
        application_code, student_type, expected_fee_etb, applicant_json,
        portal_cred_salt, portal_cred_hash, receipt_r2_key, transcript_r2_key,
        portrait_r2_key, payment_tx_ref,
        decision_status, admin_feedback, assigned_enrollment_id,
        assigned_grade, assigned_section, submitted_at, decided_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_APPROVAL', '', NULL, NULL, NULL, ?, NULL, ?)`,
    )
      .bind(
        applicationCode,
        studentType,
        expectedFeeEtb,
        JSON.stringify(applicantProfile),
        portalCredSalt,
        portalCredHash,
        receiptKey,
        transcriptKey,
        portraitKey,
        paymentTxRef || null,
        now,
        now,
      )
      .run();
  } catch (err) {
    await env.MEDIA.delete(`media/${receiptKey}`).catch(() => {});
    if (transcriptKey) await env.MEDIA.delete(`media/${transcriptKey}`).catch(() => {});
    if (portraitKey) await env.MEDIA.delete(`media/${portraitKey}`).catch(() => {});
    throw err;
  }

  return jsonResponse(
    {
      ok: true,
      applicationCode,
      ...(typeof applicantProfile.enrollmentNumber === 'string'
        ? {enrollmentNumber: applicantProfile.enrollmentNumber}
        : {}),
      studentType,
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

  return {
    applicationCode: row.application_code,
    enrollmentNumber: linkedEnr,
    studentType: row.student_type,
    expectedFeeEtb: Number(row.expected_fee_etb || 0),
    applicant: {
      ...applicant,
      emergencyContactName: extractEmergencyName(applicant),
      emergencyContactNumber: extractEmergencyNumber(applicant),
      ...(paymentTxRef ? {paymentTxRef} : {}),
    },
    hasPortalCredential: Boolean(row.portal_cred_salt && row.portal_cred_hash),
    receiptKey: row.receipt_r2_key,
    transcriptKey: row.transcript_r2_key || null,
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
      `SELECT application_code, student_type, expected_fee_etb, applicant_json,
              portal_cred_salt, portal_cred_hash, receipt_r2_key, transcript_r2_key,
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
    `SELECT application_code, student_type, expected_fee_etb, applicant_json,
            portal_cred_salt, portal_cred_hash, receipt_r2_key, transcript_r2_key,
            portrait_r2_key, payment_tx_ref,
            decision_status, admin_feedback, assigned_enrollment_id,
            assigned_grade, assigned_section, submitted_at, decided_at, updated_at
     FROM online_enrollments
     WHERE decision_status = 'PENDING_APPROVAL'
     ORDER BY submitted_at ASC`,
  ).all<OnlineEnrollmentRow>();

  const recentRes = await env.DB.prepare(
    `SELECT application_code, student_type, expected_fee_etb, applicant_json,
            portal_cred_salt, portal_cred_hash, receipt_r2_key, transcript_r2_key,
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
): Promise<Response> {
  await ensureSchemaUpgrades(env.DB);
  let body: {
    applicationCode?: unknown;
    decision?: unknown;
    adminFeedback?: unknown;
    assignedEnrollmentId?: unknown;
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
    `SELECT application_code, student_type, expected_fee_etb, applicant_json,
            portal_cred_salt, portal_cred_hash, receipt_r2_key, transcript_r2_key,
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
    const requestedEnrId = sanitizeOptionalText(body.assignedEnrollmentId, 60).toUpperCase();
    assignedEnrollmentId = (existing.assigned_enrollment_id || requestedEnrId || '').toUpperCase();
    const gNum = Number(body.assignedGrade ?? existing.assigned_grade);
    assignedSection =
      sanitizeOptionalText(body.assignedSection ?? existing.assigned_section, 12).toUpperCase() || 'A';

    if (!assignedEnrollmentId && existing.student_type === 'New') {
      const settingsConfig = await readPublicEnrollmentConfigFromDb(env.DB);
      const yearStr = settingsConfig.academicYear || '2019';
      const existingEnrsRes = await env.DB.prepare(
        `SELECT record_id FROM sync_records WHERE collection = 'students' AND record_id LIKE ?`,
      )
        .bind(`ENR-${yearStr}-%`)
        .all<{record_id: string}>();
      const existingIds = new Set((existingEnrsRes.results || []).map((r) => r.record_id));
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

    let applicant: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(existing.applicant_json) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        applicant = parsed as Record<string, unknown>;
      }
    } catch {
      applicant = {};
    }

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

    canonicalStudent = {
      ...prevStudent,
      id: assignedEnrollmentId,
      fullName: sanitizeOptionalText(applicant.fullName, 120) || sanitizeOptionalText(prevStudent.fullName, 120) || assignedEnrollmentId,
      gender: applicant.gender === 'Female' || prevStudent.gender === 'Female' ? 'Female' : 'Male',
      dateOfBirth: sanitizeOptionalText(applicant.dateOfBirth, 20) || sanitizeOptionalText(prevStudent.dateOfBirth, 20) || '2010-01-01',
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
      receiptR2Key: existing.receipt_r2_key,
      ...(existing.transcript_r2_key ? {transcriptR2Key: existing.transcript_r2_key} : {}),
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
): Promise<Response> {
  const corsHeaders: Record<string, string> = {'Cache-Control': 'no-store'};
  const expected = typeof env.PAYMENT_WEBHOOK_SECRET === 'string' ? env.PAYMENT_WEBHOOK_SECRET.trim() : '';
  const headerSecret =
    request.headers.get('X-Payment-Webhook-Secret')?.trim() ||
    (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim();
  if (!expected || !headerSecret || !(await constantTimeEqual(headerSecret, expected))) {
    return jsonResponse({ok: false, error: 'Unauthorized'}, 401, corsHeaders);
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

  return jsonResponse({ok: true, txRef, amountEtb}, 200, corsHeaders);
}

async function handleGetCheckPayment(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  await ensureSchemaUpgrades(env.DB);
  const url = new URL(request.url);
  const txRef = normalizePaymentTxRef(url.searchParams.get('ref'));
  const expectedAmount = toNonNegativeFee(url.searchParams.get('expected'));
  const appCode = sanitizeOptionalText(url.searchParams.get('appCode'), 32).toUpperCase();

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

  if (row?.payload_json) {
    const r2Keys = extractOrphanedR2KeysFromPayload(collection, recordId, row.payload_json);
    for (const key of r2Keys) {
      await env.MEDIA.delete(key).catch(() => {});
    }
  }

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
  let body: {
    language?: unknown;
    messages?: unknown;
    snapshot?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ok: false, error: 'Invalid JSON request body.'}, 400, corsHeaders);
  }

  const langName = languageLabel(body.language);
  const rawMessages = Array.isArray(body.messages) ? body.messages.slice(-16) : [];
  if (rawMessages.length === 0) {
    return jsonResponse({ok: false, error: 'At least one message is required.'}, 400, corsHeaders);
  }

  const contents = rawMessages
    .map((m) => {
      const obj = (m && typeof m === 'object' ? m : {}) as Record<string, unknown>;
      const role = obj.role === 'model' ? 'model' : 'user';
      const text = sanitizeOptionalText(obj.text, 1200);
      if (!text) return null;
      return {role, parts: [{text}]};
    })
    .filter((x): x is {role: 'user' | 'model'; parts: Array<{text: string}>} => Boolean(x));

  if (contents.length === 0) {
    return jsonResponse({ok: false, error: 'At least one message is required.'}, 400, corsHeaders);
  }

  const safeSnapshot = body.snapshot ? sanitizeAggregateMetrics(body.snapshot) : null;
  const systemInstruction = `You are a helpful school leadership strategy assistant for Biftu Bari Secondary School. Respond clearly and concisely in ${langName}. Never request or store student/teacher names, IDs, FIN/FAN, phone numbers, addresses, emergency contacts, or passwords.${safeSnapshot ? ` Anonymous aggregate snapshot: ${JSON.stringify(safeSnapshot)}` : ''}`;

  const aiResult = await callGeminiApi(
    env,
    'streamGenerateContent',
    {
      systemInstruction: {parts: [{text: systemInstruction}]},
      contents,
      generationConfig: {temperature: 0.4},
    },
    25000,
    true,
  );
  if (!aiResult.ok) {
    return jsonResponse(
      {ok: false, code: aiResult.code, error: aiResult.error},
      aiResult.status,
      corsHeaders,
    );
  }

  return new Response(aiResult.response.body, {
    status: 200,
    headers: {
      ...corsHeaders,
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

export default {
  async fetch(
    request: Request,
    env: Env,
    _ctx: ExecutionContext,
  ): Promise<Response> {
    const url = new URL(request.url);
    const pathname = url.pathname.replace(/\/{2,}/g, '/').replace(/\/+$/, '') || '/';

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

    if (pathname === '/public/enroll') {
      const publicCors = buildPublicVerifyCorsHeaders();
      if (request.method === 'OPTIONS') {
        return new Response(null, {status: 204, headers: publicCors});
      }
      if (request.method === 'POST') {
        try {
          return await handlePostPublicEnroll(request, env);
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

    if (pathname === '/admin/payments/cbe-sms') {
      if (request.method === 'POST') {
        try {
          return await handlePostCbeSmsWebhook(request, env);
        } catch {
          return jsonResponse({ok: false, error: 'Internal server error'}, 500, {'Cache-Control': 'no-store'});
        }
      }
      return jsonResponse({error: 'Method not allowed'}, 405, {'Cache-Control': 'no-store'});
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
          return await handleGetCredentials(env, corsHeaders);
        }
        if (request.method === 'POST') {
          return await handlePostCredentials(request, env, corsHeaders);
        }
        return jsonResponse({error: 'Method not allowed'}, 405, corsHeaders);
      }

      if (pathname === '/devices') {
        if (request.method === 'GET') {
          return await handleGetDevices(env, corsHeaders);
        }
        return jsonResponse({error: 'Method not allowed'}, 405, corsHeaders);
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
          return await handlePostAdminEnrollmentDecide(request, env, corsHeaders);
        }
        return jsonResponse({error: 'Method not allowed'}, 405, corsHeaders);
      }

      if (pathname === '/admin/payments/check') {
        if (request.method === 'GET') {
          return await handleGetCheckPayment(request, env, corsHeaders);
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

      if (pathname === '/admin/ai-assist') {
        if (request.method === 'POST') {
          return await handlePostAdminAiAssist(request, env, corsHeaders);
        }
        return jsonResponse({error: 'Method not allowed'}, 405, corsHeaders);
      }

      if (pathname === '/admin/ai-chat') {
        if (request.method === 'POST') {
          return await handlePostAdminAiChat(request, env, corsHeaders);
        }
        return jsonResponse({error: 'Method not allowed'}, 405, corsHeaders);
      }

      if (pathname.startsWith('/media/')) {
        const rawKey = pathname.slice('/media/'.length);
        const privateEnrollKey = sanitizePrivateEnrollmentMediaKey(rawKey);
        if (privateEnrollKey) {
          if (request.method === 'GET') {
            return await handleGetMedia(env, privateEnrollKey, corsHeaders);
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
  },
};
