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

interface CredentialRow {
  account_id: string;
  username: string;
  display_name: string;
  role: 'Admin' | 'Teacher';
  teacher_id: string | null;
  password_salt: string;
  password_hash: string;
  recovery_pin_hash: string;
  password_updated_at: string;
  device_id: string;
  updated_at: string;
  deleted_at: string | null;
}

interface CredentialPayload {
  accountId: string;
  username: string;
  displayName: string;
  role: 'Admin' | 'Teacher';
  teacherId?: string;
  passwordSalt: string;
  passwordHash: string;
  recoveryPinHash: string;
  passwordUpdatedAt: string;
  deviceId: string;
  updatedAt: string;
  deletedAt?: string;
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
    'Access-Control-Allow-Headers': 'Content-Type, X-School-Sync-Key',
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
    typeof body?.deviceId === 'string' && body.deviceId.trim()
      ? body.deviceId.trim().slice(0, 120)
      : 'unknown-device';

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
    `SELECT account_id, username, display_name, role, teacher_id,
            password_salt, password_hash, recovery_pin_hash,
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
    passwordSalt: row.password_salt,
    passwordHash: row.password_hash,
    recoveryPinHash: row.recovery_pin_hash,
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
  const role = record.role === 'Admin' || record.role === 'Teacher' ? record.role : null;
  const teacherId =
    typeof record.teacherId === 'string' && record.teacherId.trim()
      ? record.teacherId.trim()
      : undefined;
  const passwordSalt = typeof record.passwordSalt === 'string' ? record.passwordSalt.trim() : '';
  const passwordHash = typeof record.passwordHash === 'string' ? record.passwordHash.trim() : '';
  const recoveryPinHash =
    typeof record.recoveryPinHash === 'string' ? record.recoveryPinHash.trim() : '';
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
    !passwordHash ||
    !recoveryPinHash
  ) {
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
    passwordSalt,
    passwordHash,
    recoveryPinHash,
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
           account_id, username, display_name, role, teacher_id,
           password_salt, password_hash, recovery_pin_hash,
           password_updated_at, device_id, updated_at, deleted_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (account_id) DO UPDATE SET
           username = excluded.username,
           display_name = excluded.display_name,
           role = excluded.role,
           teacher_id = excluded.teacher_id,
           password_salt = excluded.password_salt,
           password_hash = excluded.password_hash,
           recovery_pin_hash = excluded.recovery_pin_hash,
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
        validated.passwordSalt,
        validated.passwordHash,
        validated.recoveryPinHash,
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

export default {
  async fetch(
    request: Request,
    env: Env,
    _ctx: ExecutionContext,
  ): Promise<Response> {
    const corsHeaders = buildCorsHeaders(request, env);

    if (request.method === 'OPTIONS') {
      return new Response(null, {status: 204, headers: corsHeaders});
    }

    if (!(await isAuthorized(request, env))) {
      return jsonResponse({error: 'Unauthorized'}, 401, corsHeaders);
    }

    const url = new URL(request.url);
    const pathname = url.pathname.replace(/\/+$/, '') || '/';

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
