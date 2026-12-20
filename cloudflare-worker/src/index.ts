import type {
  D1Database,
  D1PreparedStatement,
  ExecutionContext,
  R2Bucket,
} from './worker-types';

export interface Env {
  DB: D1Database;
  MEDIA: R2Bucket;
  SCHOOL_SYNC_KEY: string;
  ALLOWED_ORIGINS?: string;
}

const DEFAULT_ALLOWED_ORIGINS = [
  'https://biftu-bar.vercel.app',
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

function parseAllowedOrigins(env: Env): Set<string> {
  const raw = env.ALLOWED_ORIGINS?.trim();
  const list = raw
    ? raw
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean)
    : DEFAULT_ALLOWED_ORIGINS;
  return new Set(list);
}

function buildCorsHeaders(request: Request, env: Env): Record<string, string> {
  const origin = request.headers.get('Origin');
  const allowed = parseAllowedOrigins(env);
  const headers: Record<string, string> = {
    Vary: 'Origin',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-School-Sync-Key, X-School-Device-Id',
    'Access-Control-Max-Age': '86400',
  };
  if (origin && allowed.has(origin)) {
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

  const bannedResp = await getBannedDeviceResponse(
    env.DB,
    requestDeviceId === 'unknown-device' ? null : requestDeviceId,
    corsHeaders,
  );
  if (bannedResp) return bannedResp;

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
    const itemDeviceId =
      typeof item.deviceId === 'string' && item.deviceId.trim()
        ? item.deviceId.trim().slice(0, 120)
        : requestDeviceId;

    if (op === 'delete' && (item.payload === undefined || item.payload === null)) {
      const tombstoneJson = JSON.stringify({
        id: recordId,
        deletedAt,
        updatedAt,
        deviceId: itemDeviceId,
      });
      statements.push(
        env.DB.prepare(
          `INSERT INTO sync_records (collection, record_id, payload_json, updated_at, deleted_at, device_id)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT (collection, record_id) DO UPDATE SET
             payload_json = json_set(
               COALESCE(sync_records.payload_json, '{}'),
               '$.deletedAt', excluded.deleted_at,
               '$.updatedAt', excluded.updated_at,
               '$.deviceId', excluded.device_id
             ),
             updated_at = excluded.updated_at,
             deleted_at = excluded.deleted_at,
             device_id = excluded.device_id
           WHERE excluded.updated_at >= sync_records.updated_at`,
        ).bind(collection, recordId, tombstoneJson, updatedAt, deletedAt, itemDeviceId),
      );
      continue;
    }

    const basePayload: Record<string, unknown> =
      item.payload && typeof item.payload === 'object' && !Array.isArray(item.payload)
        ? {...(item.payload as Record<string, unknown>)}
        : {id: recordId, value: item.payload ?? null};

    if (deletedAt) {
      basePayload.deletedAt = deletedAt;
    }
    if (!basePayload.updatedAt) basePayload.updatedAt = updatedAt;
    if (!basePayload.deviceId) basePayload.deviceId = itemDeviceId;

    statements.push(
      env.DB.prepare(
        `INSERT INTO sync_records (collection, record_id, payload_json, updated_at, deleted_at, device_id)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (collection, record_id) DO UPDATE SET
           payload_json = excluded.payload_json,
           updated_at = excluded.updated_at,
           deleted_at = excluded.deleted_at,
           device_id = excluded.device_id
         WHERE excluded.updated_at >= sync_records.updated_at`,
      ).bind(
        collection,
        recordId,
        JSON.stringify(basePayload),
        updatedAt,
        deletedAt,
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
  const res = await env.DB.prepare(
    `SELECT account_id, username, display_name, role, teacher_id, student_id,
            password_salt, password_hash, recovery_pin_hash,
            disabled, session_epoch,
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
    sessionEpoch: Number(row.session_epoch || 1),
    passwordUpdatedAt: row.password_updated_at,
    deviceId: row.device_id,
    updatedAt: row.updated_at,
    ...(row.deleted_at ? {deletedAt: row.deleted_at} : {}),
  }));

  return jsonResponse({ok: true, credentials}, 200, corsHeaders);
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
    sessionEpoch,
    passwordUpdatedAt,
    deviceId,
    updatedAt,
    deletedAt,
  };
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

  const statements: D1PreparedStatement[] = [];
  for (const item of rawList) {
    const validated = validateCredentialRecord(item);
    if (!validated) {
      return jsonResponse(
        {
          error:
            'Invalid credential payload. Only salted PBKDF2 verifier fields are accepted; plaintext passwords are prohibited.',
        },
        400,
        corsHeaders,
      );
    }

    statements.push(
      env.DB.prepare(
        `INSERT INTO school_credentials (
           account_id, username, display_name, role, teacher_id, student_id,
           password_salt, password_hash, recovery_pin_hash,
           disabled, session_epoch,
           password_updated_at, device_id, updated_at, deleted_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (account_id) DO UPDATE SET
           username = excluded.username,
           display_name = excluded.display_name,
           role = excluded.role,
           teacher_id = excluded.teacher_id,
           student_id = excluded.student_id,
           password_salt = excluded.password_salt,
           password_hash = excluded.password_hash,
           recovery_pin_hash = excluded.recovery_pin_hash,
           disabled = excluded.disabled,
           session_epoch = excluded.session_epoch,
           password_updated_at = excluded.password_updated_at,
           device_id = excluded.device_id,
           updated_at = excluded.updated_at,
           deleted_at = excluded.deleted_at
         WHERE excluded.password_updated_at >= school_credentials.password_updated_at
            OR excluded.updated_at >= school_credentials.updated_at`,
      ).bind(
        validated.accountId,
        validated.username,
        validated.displayName,
        validated.role,
        validated.teacherId ?? null,
        validated.studentId ?? null,
        validated.passwordSalt,
        validated.passwordHash,
        validated.recoveryPinHash,
        validated.disabled ? 1 : 0,
        validated.sessionEpoch ?? 1,
        validated.passwordUpdatedAt,
        validated.deviceId,
        validated.updatedAt,
        validated.deletedAt ?? null,
      ),
    );
  }

  await runBatchChunked(env.DB, statements);
  return jsonResponse({ok: true, savedCount: statements.length}, 200, corsHeaders);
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

export default {
  async fetch(
    request: Request,
    env: Env,
    _ctx: ExecutionContext,
  ): Promise<Response> {
    const url = new URL(request.url);
    const pathname = url.pathname.replace(/\/+$/, '') || '/';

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

      if (pathname.startsWith('/media/')) {
        const rawKey = pathname.slice('/media/'.length);
        const assetKey = sanitizeAssetKey(rawKey);
        if (!assetKey) {
          return jsonResponse({error: 'Invalid media asset key'}, 400, corsHeaders);
        }
        if (request.method === 'PUT') {
          return await handlePutMedia(request, env, assetKey, corsHeaders);
        }
        if (request.method === 'GET') {
          return await handleGetMedia(env, assetKey, corsHeaders);
        }
        return jsonResponse({error: 'Method not allowed'}, 405, corsHeaders);
      }

      return jsonResponse({error: 'Not found'}, 404, corsHeaders);
    } catch {
      return jsonResponse({error: 'Internal server error'}, 500, corsHeaders);
    }
  },
};
