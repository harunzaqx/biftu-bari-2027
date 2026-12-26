import type {
  CloudSyncConfig,
  DeviceManageAction,
  DeviceSessionRecord,
  DeviceSessionStatus,
  DevicesOverviewResponse,
  SchoolCredential,
  SchoolDatabaseSnapshot,
  SchoolMediaAssets,
  SchoolSettings,
  StudentRecord,
  StudentTrackData,
  StudentTrackSubjectMark,
  SyncConflict,
  SyncOutboxItem,
  TeacherRecord,
  UserRole,
} from '../types/school';
import {
  applyFaviconFromLogo,
  writeCachedSchoolLogo,
} from '../utils/schoolLogo';
import {
  ACCEPTED_IMAGE_MIME_TYPES,
  compressImageForUpload,
  deriveCompressedFileName,
  type UploadImageKind,
} from '../utils/imageCompression';

export interface SyncProgressInfo {
  phase: 'seeding' | 'records' | 'credentials' | 'media' | 'pull';
  completed: number;
  total: number;
  detail: string;
}

export interface SyncResult {
  ok: boolean;
  status: 'synced' | 'offline' | 'unconfigured' | 'error' | 'banned';
  message: string;
  pushedCount: number;
  uploadedMediaCount?: number;
  credentialsPushedCount?: number;
  pulledCount: number;
  newConflicts: SyncConflict[];
  mergedSnapshotPatch?: Partial<SchoolDatabaseSnapshot>;
  remoteRecordsSnapshot?: Partial<SchoolDatabaseSnapshot>;
  syncedAt?: string;
  banned?: boolean;
  banReason?: string | null;
  flushedItems?: Array<{
    collection: SyncOutboxItem['collection'];
    recordId: string;
    updatedAt: string;
  }>;
}

export interface DeviceHeartbeatResult {
  ok: boolean;
  status: DeviceSessionStatus | 'offline' | 'unconfigured' | 'error';
  sessionEpoch?: number;
  banReason?: string | null;
  message?: string;
}

const SYNC_BATCH_SIZE = 50;
const WORKER_REQUEST_TIMEOUT_MS = 15_000;
export const APP_VERSION = '2.0.0';

async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit = {},
  timeoutMs = WORKER_REQUEST_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const externalSignal = init.signal;
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, {once: true});
    }
  }
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, {
      ...init,
      signal: controller.signal,
    });
  } finally {
    window.clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export const SETTINGS_MEDIA_KEYS = [
  'schoolLogo',
  'schoolStamp',
  'directorStamp',
  'directorSignature',
  'campusPhoto',
] as const;

export type SettingsMediaKey = (typeof SETTINGS_MEDIA_KEYS)[number];

/**
 * Strips inline base64 data:image/* URLs from a school-settings payload so D1
 * sync_records receives only lightweight metadata keys and timestamps while
 * each binary asset uploads separately to R2 (env.MEDIA).
 */
export function stripInlineMediaFromSettings(
  rawSettings: unknown,
): {
  sanitizedPayload: Record<string, unknown>;
  inlineAssets: Array<{assetKey: SettingsMediaKey; dataUrl: string}>;
} {
  const src =
    rawSettings && typeof rawSettings === 'object' && !Array.isArray(rawSettings)
      ? (rawSettings as Record<string, unknown>)
      : {};
  const sanitizedPayload: Record<string, unknown> = {...src};

  // Never persist sync key inside D1 settings JSON
  if (src.cloudSync && typeof src.cloudSync === 'object' && !Array.isArray(src.cloudSync)) {
    sanitizedPayload.cloudSync = {
      ...(src.cloudSync as Record<string, unknown>),
      publicKey: '',
    };
  }

  const inlineAssets: Array<{assetKey: SettingsMediaKey; dataUrl: string}> = [];
  const rawMedia =
    src.media && typeof src.media === 'object' && !Array.isArray(src.media)
      ? (src.media as Record<string, unknown>)
      : null;

  if (rawMedia) {
    const sanitizedMedia: Record<string, unknown> = {...rawMedia};
    const existingKeys =
      src.mediaAssetKeys &&
      typeof src.mediaAssetKeys === 'object' &&
      !Array.isArray(src.mediaAssetKeys)
        ? {...(src.mediaAssetKeys as Record<string, unknown>)}
        : {};
    const existingUpdatedAt =
      src.mediaUpdatedAt &&
      typeof src.mediaUpdatedAt === 'object' &&
      !Array.isArray(src.mediaUpdatedAt)
        ? {...(src.mediaUpdatedAt as Record<string, unknown>)}
        : {};

    const fallbackTs =
      (typeof src.lastSavedAt === 'string' && src.lastSavedAt.trim()) ||
      new Date().toISOString();

    for (const key of SETTINGS_MEDIA_KEYS) {
      const val = rawMedia[key];
      if (typeof val === 'string' && /^data:image\//i.test(val.trim())) {
        const trimmed = val.trim();
        inlineAssets.push({assetKey: key, dataUrl: trimmed});
        sanitizedMedia[key] = '';
        existingKeys[key] = `media/${key}`;
        if (!existingUpdatedAt[key]) {
          existingUpdatedAt[key] =
            key === 'schoolLogo' && typeof src.logoUpdatedAt === 'string' && src.logoUpdatedAt.trim()
              ? src.logoUpdatedAt.trim()
              : key === 'campusPhoto' &&
                  typeof src.campusPhotoUpdatedAt === 'string' &&
                  src.campusPhotoUpdatedAt.trim()
                ? src.campusPhotoUpdatedAt.trim()
                : fallbackTs;
        }
      } else if (typeof val === 'string' && val.trim() && !existingKeys[key]) {
        existingKeys[key] = `media/${key}`;
      }
    }

    sanitizedPayload.media = sanitizedMedia;
    if (Object.keys(existingKeys).length > 0) {
      sanitizedPayload.mediaAssetKeys = existingKeys;
    }
    if (Object.keys(existingUpdatedAt).length > 0) {
      sanitizedPayload.mediaUpdatedAt = existingUpdatedAt;
    }
  }

  return {sanitizedPayload, inlineAssets};
}

function formatSyncNetworkError(
  err: unknown,
  fallback: string,
  timeoutSec = Math.round(WORKER_REQUEST_TIMEOUT_MS / 1000),
  workerBaseUrl?: string,
): string {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return 'Device is offline — reconnect to the internet and tap Retry.';
  }
  if (workerBaseUrl !== undefined && !workerBaseUrl.trim()) {
    return 'Worker URL is missing — configure Cloud Sync endpoint in Settings.';
  }
  if (
    (err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  ) {
    return `Timed out after ${timeoutSec}s — tap Retry to sync again.`;
  }
  if (err instanceof TypeError) {
    return 'CORS or network error — verify ALLOWED_ORIGINS on the Worker and connection, then tap Retry.';
  }
  if (err instanceof Error && err.message) {
    if (/failed to fetch|load failed|networkerror/i.test(err.message)) {
      return 'CORS or network error — verify ALLOWED_ORIGINS on the Worker and connection, then tap Retry.';
    }
    return err.message;
  }
  return fallback;
}

export function getDevicePlatformSummary(): string {
  if (typeof navigator === 'undefined') return 'Web Browser';
  const ua = navigator.userAgent || '';

  let browser = 'Browser';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/OPR\//i.test(ua) || /Opera/i.test(ua)) browser = 'Opera';
  else if (/Chrome\//i.test(ua) && !/Edg\//i.test(ua)) browser = 'Chrome';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = 'Safari';

  let os = 'Desktop';
  if (/Android/i.test(ua)) os = 'Android';
  else if (/iPhone/i.test(ua)) os = 'iPhone';
  else if (/iPad/i.test(ua)) os = 'iPad';
  else if (/Windows/i.test(ua)) os = 'Windows';
  else if (/Macintosh|Mac OS X/i.test(ua)) os = 'macOS';
  else if (/Linux/i.test(ua)) os = 'Linux';

  return `${browser} on ${os}`;
}

export function getDefaultDeviceLabel(): string {
  if (typeof navigator === 'undefined') return 'School Device';
  const ua = navigator.userAgent || '';
  const formFactor = /iPhone|Android.*Mobile|Mobile/i.test(ua)
    ? 'Phone'
    : /iPad|Android|Tablet/i.test(ua)
      ? 'Tablet'
      : 'Computer';
  return `${formFactor} • ${getDevicePlatformSummary()}`;
}

export function normalizeEndpoint(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

export function isCloudSyncConfigured(config?: CloudSyncConfig | null): boolean {
  if (!config || !config.enabled || config.provider !== 'cloudflare-worker') {
    return false;
  }
  return Boolean(normalizeEndpoint(config.endpointUrl) && config.publicKey?.trim());
}

/**
 * Merges incoming remote person record with local record using updatedAt + field diff.
 * Returns either a cleanly merged record or a conflict pair for side-by-side resolution.
 */
export function upsertPersonRecord<T extends StudentRecord | TeacherRecord>(
  localList: T[],
  remoteRecord: T,
  collection: 'students' | 'teachers',
): {nextList: T[]; conflict?: SyncConflict} {
  const existingIdx = localList.findIndex((r) => r.id === remoteRecord.id);
  if (existingIdx === -1) {
    return {nextList: [...localList, remoteRecord]};
  }
  const localRecord = localList[existingIdx];
  const localTime = Date.parse(localRecord.updatedAt || '0');
  const remoteTime = Date.parse(remoteRecord.updatedAt || '0');

  // Identical timestamp or same device edit -> no conflict
  if (
    localRecord.updatedAt === remoteRecord.updatedAt &&
    localRecord.deviceId === remoteRecord.deviceId
  ) {
    return {nextList: localList};
  }

  // Different devices updated close together with divergent key fields -> surface conflict
  const keyFieldsDiffer =
    localRecord.fullName !== remoteRecord.fullName ||
    localRecord.registrationStatus !== remoteRecord.registrationStatus ||
    localRecord.cardStatus !== remoteRecord.cardStatus;

  if (
    keyFieldsDiffer &&
    localRecord.deviceId !== remoteRecord.deviceId &&
    Math.abs(localTime - remoteTime) < 1000 * 60 * 60 * 24
  ) {
    return {
      nextList: localList,
      conflict: {
        id: `CNF-${collection}-${remoteRecord.id}-${Date.now()}`,
        collection,
        recordId: remoteRecord.id,
        localRecord,
        remoteRecord,
        detectedAt: new Date().toISOString(),
      },
    };
  }

  // Last-write-wins for non-conflicting updates
  if (remoteTime >= localTime) {
    const next = [...localList];
    next[existingIdx] = remoteRecord;
    return {nextList: next};
  }
  return {nextList: localList};
}

function mergeGenericRecordsById<T extends {id: string; updatedAt?: string}>(
  localList: T[],
  remoteList: T[],
): {nextList: T[]; pulled: number} {
  if (!Array.isArray(remoteList) || remoteList.length === 0) {
    return {nextList: localList, pulled: 0};
  }
  const map = new Map<string, T>();
  for (const item of localList) {
    if (item?.id) map.set(item.id, item);
  }
  let pulled = 0;
  for (const remote of remoteList) {
    if (!remote?.id) continue;
    const existing = map.get(remote.id);
    if (!existing) {
      map.set(remote.id, remote);
      pulled++;
      continue;
    }
    const localTime = Date.parse(existing.updatedAt || '0');
    const remoteTime = Date.parse(remote.updatedAt || '0');
    if (remoteTime > localTime) {
      map.set(remote.id, remote);
      pulled++;
    }
  }
  return {nextList: Array.from(map.values()), pulled};
}

function readActiveSessionRoleFromStorage(): UserRole | null {
  try {
    const raw = window.localStorage.getItem('biftu_bari_session_v1');
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      payload?: {isUnlocked?: boolean; role?: unknown};
      isUnlocked?: boolean;
      role?: unknown;
    } | null;
    const payload = parsed?.payload ?? parsed;
    if (!payload?.isUnlocked) return null;
    const role = payload.role;
    if (
      role === 'MASTER_ADMIN' ||
      role === 'Admin' ||
      role === 'Teacher' ||
      role === 'Student'
    ) {
      return role;
    }
    return null;
  } catch {
    return null;
  }
}

function buildAuthHeaders(
  config: CloudSyncConfig,
  deviceId?: string,
): Record<string, string> {
  const headers: Record<string, string> = {'Content-Type': 'application/json'};
  if (config.provider === 'cloudflare-worker' && config.publicKey) {
    headers['X-School-Sync-Key'] = config.publicKey;
  } else if (config.provider === 'supabase' && config.publicKey) {
    headers['apikey'] = config.publicKey;
    headers['Authorization'] = `Bearer ${config.publicKey}`;
  }
  if (deviceId && config.provider === 'cloudflare-worker') {
    headers['X-School-Device-Id'] = deviceId;
  }
  return headers;
}

function buildRawAuthHeaders(
  config: CloudSyncConfig,
  deviceId?: string,
): Record<string, string> {
  const headers: Record<string, string> = {};
  if (config.provider === 'cloudflare-worker' && config.publicKey) {
    headers['X-School-Sync-Key'] = config.publicKey;
  } else if (config.provider === 'supabase' && config.publicKey) {
    headers['apikey'] = config.publicKey;
    headers['Authorization'] = `Bearer ${config.publicKey}`;
  }
  if (deviceId && config.provider === 'cloudflare-worker') {
    headers['X-School-Device-Id'] = deviceId;
  }
  return headers;
}

async function readHttpErrorInfo(res: Response): Promise<{
  detail: string;
  banned: boolean;
  banReason?: string | null;
}> {
  try {
    const text = await res.text();
    if (!text) return {detail: `HTTP ${res.status}`, banned: res.status === 403};
    try {
      const parsed = JSON.parse(text) as {
        error?: string;
        message?: string;
        status?: string;
        banReason?: string | null;
      };
      const detail = parsed.error || parsed.message;
      const banned = res.status === 403 && parsed.status === 'banned';
      return {
        detail: detail ? `HTTP ${res.status}: ${detail}` : `HTTP ${res.status}`,
        banned,
        banReason: parsed.banReason,
      };
    } catch {
      return {detail: `HTTP ${res.status}: ${text.slice(0, 140)}`, banned: false};
    }
  } catch {
    return {detail: `HTTP ${res.status}`, banned: false};
  }
}

async function readHttpErrorDetail(res: Response): Promise<string> {
  const info = await readHttpErrorInfo(res);
  return info.detail;
}

export function buildFullSyncOutbox(
  snapshot: SchoolDatabaseSnapshot,
): SyncOutboxItem[] {
  const now = new Date().toISOString();
  const deviceId = snapshot.settings.deviceId || 'local-device';
  const items = new Map<string, SyncOutboxItem>();

  const addItem = (item: SyncOutboxItem) => {
    items.set(item.id, item);
  };

  for (const s of snapshot.students || []) {
    addItem({
      id: `students:${s.id}`,
      collection: 'students',
      recordId: s.id,
      op: s.deletedAt ? 'delete' : 'upsert',
      payload: s,
      updatedAt: s.updatedAt || s.enrolledAt || now,
      deletedAt: s.deletedAt,
      deviceId: s.deviceId || deviceId,
    });
  }

  for (const t of snapshot.teachers || []) {
    addItem({
      id: `teachers:${t.id}`,
      collection: 'teachers',
      recordId: t.id,
      op: t.deletedAt ? 'delete' : 'upsert',
      payload: t,
      updatedAt: t.updatedAt || now,
      deletedAt: t.deletedAt,
      deviceId: t.deviceId || deviceId,
    });
  }

  for (const f of snapshot.classFolders || []) {
    addItem({
      id: `classFolders:${f.id}`,
      collection: 'classFolders',
      recordId: f.id,
      op: 'upsert',
      payload: f,
      updatedAt: f.updatedAt || now,
      deviceId,
    });
  }

  for (const sub of snapshot.subjects || []) {
    addItem({
      id: `subjects:${sub.id}`,
      collection: 'subjects',
      recordId: sub.id,
      op: 'upsert',
      payload: sub,
      updatedAt: sub.updatedAt || now,
      deviceId,
    });
  }

  for (const m of snapshot.marks || []) {
    addItem({
      id: `marks:${m.id}`,
      collection: 'marks',
      recordId: m.id,
      op: m.deletedAt ? 'delete' : 'upsert',
      payload: m,
      updatedAt: m.updatedAt || now,
      deletedAt: m.deletedAt,
      deviceId: m.deviceId || deviceId,
    });
  }

  // Includes both homeroom and per-subject attendance records
  for (const a of snapshot.attendance || []) {
    addItem({
      id: `attendance:${a.id}`,
      collection: 'attendance',
      recordId: a.id,
      op: a.deletedAt ? 'delete' : 'upsert',
      payload: a,
      updatedAt: a.updatedAt || now,
      deletedAt: a.deletedAt,
      deviceId: a.deviceId || deviceId,
    });
  }

  for (const slot of snapshot.timetable || []) {
    addItem({
      id: `timetable:${slot.id}`,
      collection: 'timetable',
      recordId: slot.id,
      op: slot.deletedAt ? 'delete' : 'upsert',
      payload: slot,
      updatedAt: slot.updatedAt || now,
      deletedAt: slot.deletedAt,
      deviceId: slot.deviceId || deviceId,
    });
  }

  for (const ex of snapshot.examSchedules || []) {
    addItem({
      id: `examSchedules:${ex.id}`,
      collection: 'examSchedules',
      recordId: ex.id,
      op: ex.deletedAt ? 'delete' : 'upsert',
      payload: ex,
      updatedAt: ex.updatedAt || now,
      deletedAt: ex.deletedAt,
      deviceId: ex.deviceId || deviceId,
    });
  }

  for (const archive of snapshot.academicArchives || []) {
    addItem({
      id: `academicArchives:${archive.id}`,
      collection: 'academicArchives',
      recordId: archive.id,
      op: 'upsert',
      payload: archive,
      updatedAt: archive.closedAt || now,
      deviceId,
    });
  }

  for (const hist of snapshot.schoolYearHistory || []) {
    addItem({
      id: `schoolYearHistory:${hist.id}`,
      collection: 'schoolYearHistory',
      recordId: hist.id,
      op: 'upsert',
      payload: hist,
      updatedAt: hist.date || now,
      deviceId,
    });
  }

  for (const tr of snapshot.previousTranscripts || []) {
    addItem({
      id: `previousTranscripts:${tr.id}`,
      collection: 'previousTranscripts',
      recordId: tr.id,
      op: 'upsert',
      payload: tr,
      updatedAt: now,
      deviceId,
    });
  }

  for (const log of snapshot.directorLogs || []) {
    addItem({
      id: `directorLogs:${log.id}`,
      collection: 'directorLogs',
      recordId: log.id,
      op: log.deletedAt ? 'delete' : 'upsert',
      payload: log,
      updatedAt: log.updatedAt || now,
      deletedAt: log.deletedAt,
      deviceId: log.deviceId || deviceId,
    });
  }

  // Push non-secret school settings (explicitly omit publicKey secret from synced settings record)
  const {sanitizedPayload: sanitizedSettings} = stripInlineMediaFromSettings(
    snapshot.settings,
  );
  addItem({
    id: 'settings:school-settings',
    collection: 'settings',
    recordId: 'school-settings',
    op: 'upsert',
    payload: sanitizedSettings,
    updatedAt: snapshot.settings.lastSavedAt || now,
    deviceId,
  });

  // Preserve any unpushed pending outbox items (e.g., pending deletions)
  for (const pending of snapshot.syncOutbox || []) {
    if (!items.has(pending.id)) {
      addItem(pending);
    }
  }

  return Array.from(items.values());
}

interface PendingMediaUpload {
  assetKey: string;
  source: string;
}

function collectMediaAssets(
  snapshot: SchoolDatabaseSnapshot,
): PendingMediaUpload[] {
  const uploads: PendingMediaUpload[] = [];
  const mediaKeys: Array<keyof Pick<
    SchoolDatabaseSnapshot['settings']['media'],
    'schoolLogo' | 'schoolStamp' | 'directorStamp' | 'directorSignature' | 'campusPhoto'
  >> = ['schoolLogo', 'schoolStamp', 'directorStamp', 'directorSignature', 'campusPhoto'];

  for (const key of mediaKeys) {
    const val = snapshot.settings.media[key];
    if (typeof val === 'string' && val.trim()) {
      uploads.push({assetKey: key, source: val.trim()});
    }
  }

  for (const s of snapshot.students || []) {
    if (!s.deletedAt && s.identityPhotoRaw && s.identityPhotoRaw.trim()) {
      uploads.push({
        assetKey: `identityPhotoRaw_${s.id}`,
        source: s.identityPhotoRaw.trim(),
      });
    }
  }

  for (const t of snapshot.teachers || []) {
    if (!t.deletedAt && t.identityPhotoRaw && t.identityPhotoRaw.trim()) {
      uploads.push({
        assetKey: `identityPhotoRaw_${t.id}`,
        source: t.identityPhotoRaw.trim(),
      });
    }
  }

  return uploads;
}

async function resolveImageBinary(
  source: string,
): Promise<{blob: Blob; contentType: string} | null> {
  const dataMatch =
    /^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/.exec(source);
  if (dataMatch) {
    const contentType = dataMatch[1].toLowerCase();
    const binary = atob(dataMatch[2].replace(/\s+/g, ''));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return {
      blob: new Blob([bytes], {type: contentType}),
      contentType,
    };
  }

  if (source.startsWith('/') || source.startsWith('http://') || source.startsWith('https://')) {
    try {
      const res = await fetchWithTimeout(source);
      if (!res.ok) return null;
      const blob = await res.blob();
      const contentType = blob.type || 'image/jpeg';
      if (!contentType.startsWith('image/') || blob.size === 0) return null;
      return {blob, contentType};
    } catch {
      return null;
    }
  }

  return null;
}

function resolveMediaCompressionProfile(assetKey: string): {
  kind: UploadImageKind;
  preserveAlpha: boolean;
} {
  if (assetKey.startsWith('identityPhotoRaw_')) {
    return {kind: 'portrait', preserveAlpha: false};
  }
  if (assetKey === 'campusPhoto') {
    return {kind: 'campusPhoto', preserveAlpha: false};
  }
  if (/receipt/i.test(assetKey)) {
    return {kind: 'receipt', preserveAlpha: false};
  }
  if (/transcript/i.test(assetKey)) {
    return {kind: 'transcript', preserveAlpha: false};
  }
  return {kind: 'media', preserveAlpha: true};
}

async function uploadMediaAssetBinary(
  base: string,
  config: CloudSyncConfig,
  assetKey: string,
  source: string,
  deviceId?: string,
  timeoutMs = WORKER_REQUEST_TIMEOUT_MS,
): Promise<{ok: boolean; uploaded: boolean; banned?: boolean; banReason?: string | null; error?: string}> {
  const resolved = await resolveImageBinary(source);
  if (!resolved) {
    return {ok: true, uploaded: false};
  }

  let uploadBlob: Blob = resolved.blob;
  let uploadMime = resolved.contentType;
  let uploadFileName = deriveCompressedFileName(assetKey, uploadMime);

  if (ACCEPTED_IMAGE_MIME_TYPES.has(resolved.contentType)) {
    try {
      const sourceFile = new File([resolved.blob], uploadFileName, {
        type: resolved.contentType,
      });
      const profile = resolveMediaCompressionProfile(assetKey);
      const compressed = await compressImageForUpload(sourceFile, profile);
      uploadBlob = compressed.blob;
      uploadMime = compressed.mimeType;
      uploadFileName = deriveCompressedFileName(assetKey, uploadMime);
    } catch {
      // Fall back safely to the resolved binary blob if compression cannot decode edge assets
    }
  }

  const formData = new FormData();
  formData.append('file', uploadBlob, uploadFileName);
  formData.append('assetKey', assetKey);
  formData.append('updatedAt', new Date().toISOString());

  const res = await fetchWithTimeout(
    `${base}/media/${encodeURIComponent(assetKey)}`,
    {
      method: 'PUT',
      headers: buildRawAuthHeaders(config, deviceId),
      body: formData,
    },
    timeoutMs,
  );

  if (!res.ok) {
    const errInfo = await readHttpErrorInfo(res);
    return {
      ok: false,
      uploaded: false,
      banned: errInfo.banned,
      banReason: errInfo.banReason,
      error: errInfo.banned
        ? 'This device has been banned by the school Admin.'
        : `Media upload (${assetKey}) failed: ${errInfo.detail}`,
    };
  }

  return {ok: true, uploaded: true};
}

export async function pushMediaAssetImmediately(
  config: CloudSyncConfig,
  assetKey: 'schoolLogo' | 'schoolStamp' | 'directorStamp' | 'directorSignature' | string,
  source: string,
  deviceId?: string,
  timeoutMs = WORKER_REQUEST_TIMEOUT_MS,
): Promise<{ok: boolean; uploaded: boolean; error?: string}> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {ok: false, uploaded: false, error: 'Offline'};
  }
  const base = normalizeEndpoint(config.endpointUrl);
  if (!config.enabled || config.provider !== 'cloudflare-worker' || !base || !source?.trim()) {
    return {ok: false, uploaded: false, error: 'Cloud media sync unavailable'};
  }
  try {
    const res = await uploadMediaAssetBinary(base, config, assetKey, source, deviceId, timeoutMs);
    return {ok: res.ok, uploaded: res.uploaded, error: res.error};
  } catch (err) {
    return {
      ok: false,
      uploaded: false,
      error: formatSyncNetworkError(err, 'Media upload failed', Math.round(timeoutMs / 1000)),
    };
  }
}

export async function uploadStudentIdPdfToR2(
  config: CloudSyncConfig,
  deviceId: string | undefined,
  enrollmentId: string,
  pdfBlob: Blob,
  timeoutMs = WORKER_REQUEST_TIMEOUT_MS,
): Promise<{ok: boolean; uploaded: boolean; r2Key?: string; updatedAt?: string; error?: string}> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {ok: false, uploaded: false, error: 'Offline'};
  }
  const base = normalizeEndpoint(config.endpointUrl);
  const safeId = (enrollmentId || '').trim();
  if (!/^[A-Za-z0-9_-]{3,40}$/.test(safeId)) {
    return {ok: false, uploaded: false, error: 'Invalid enrollment ID for PDF cache key'};
  }
  if (!config.enabled || config.provider !== 'cloudflare-worker' || !base || !pdfBlob || pdfBlob.size === 0) {
    return {ok: false, uploaded: false, error: 'Cloud media sync unavailable'};
  }
  const r2Key = `id-cards/${safeId}.pdf`;
  const updatedAt = new Date().toISOString();
  try {
    const headers = buildRawAuthHeaders(config, deviceId);
    const formData = new FormData();
    formData.append('file', pdfBlob, `Biftu-Bari-ID-${safeId}.pdf`);
    formData.append('updatedAt', updatedAt);
    const res = await fetchWithTimeout(
      `${base}/media/id-cards/${encodeURIComponent(safeId)}.pdf`,
      {
        method: 'PUT',
        headers,
        body: formData,
      },
      timeoutMs,
    );
    if (!res.ok) {
      const errInfo = await readHttpErrorInfo(res);
      return {
        ok: false,
        uploaded: false,
        error: `ID Card PDF upload (${r2Key}) failed: ${errInfo.detail}`,
      };
    }
    const json = (await res.json().catch(() => null)) as {r2Key?: string; updatedAt?: string} | null;
    return {
      ok: true,
      uploaded: true,
      r2Key: typeof json?.r2Key === 'string' && json.r2Key ? json.r2Key : r2Key,
      updatedAt: typeof json?.updatedAt === 'string' && json.updatedAt ? json.updatedAt : updatedAt,
    };
  } catch (err) {
    return {
      ok: false,
      uploaded: false,
      error: formatSyncNetworkError(err, 'ID Card PDF upload failed', Math.round(timeoutMs / 1000)),
    };
  }
}

const ID_CARD_PDF_QUEUE_DB = 'biftu-bari-idcard-pdf-queue-v1';
const ID_CARD_PDF_QUEUE_STORE = 'pendingPdfs';

interface PendingIdCardPdfEntry {
  enrollmentId: string;
  blob: Blob;
  queuedAt: string;
}

function openIdCardPdfQueueDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(ID_CARD_PDF_QUEUE_DB, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(ID_CARD_PDF_QUEUE_STORE)) {
          db.createObjectStore(ID_CARD_PDF_QUEUE_STORE, {keyPath: 'enrollmentId'});
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function queuePendingIdCardPdfUpload(
  enrollmentId: string,
  pdfBlob: Blob,
): Promise<boolean> {
  const safeId = (enrollmentId || '').trim();
  if (!/^[A-Za-z0-9_-]{3,40}$/.test(safeId) || !pdfBlob || pdfBlob.size === 0) return false;
  const db = await openIdCardPdfQueueDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(ID_CARD_PDF_QUEUE_STORE, 'readwrite');
      const entry: PendingIdCardPdfEntry = {
        enrollmentId: safeId,
        blob: pdfBlob,
        queuedAt: new Date().toISOString(),
      };
      tx.objectStore(ID_CARD_PDF_QUEUE_STORE).put(entry);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

export async function getPendingIdCardPdfIds(): Promise<string[]> {
  const db = await openIdCardPdfQueueDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(ID_CARD_PDF_QUEUE_STORE, 'readonly');
      const req = tx.objectStore(ID_CARD_PDF_QUEUE_STORE).getAllKeys();
      req.onsuccess = () => {
        db.close();
        const keys = Array.isArray(req.result) ? req.result.map((k) => String(k)) : [];
        resolve(keys);
      };
      req.onerror = () => {
        db.close();
        resolve([]);
      };
    } catch {
      db.close();
      resolve([]);
    }
  });
}

async function removePendingIdCardPdfEntry(enrollmentId: string): Promise<void> {
  const db = await openIdCardPdfQueueDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(ID_CARD_PDF_QUEUE_STORE, 'readwrite');
      tx.objectStore(ID_CARD_PDF_QUEUE_STORE).delete(enrollmentId);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export async function flushPendingIdCardPdfQueue(
  config: CloudSyncConfig,
  deviceId: string | undefined,
  onUploaded?: (enrollmentId: string, r2Key: string, updatedAt: string) => void,
): Promise<{uploaded: number; remaining: number}> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    const ids = await getPendingIdCardPdfIds();
    return {uploaded: 0, remaining: ids.length};
  }
  if (!config.enabled || config.provider !== 'cloudflare-worker' || !normalizeEndpoint(config.endpointUrl)) {
    const ids = await getPendingIdCardPdfIds();
    return {uploaded: 0, remaining: ids.length};
  }
  const db = await openIdCardPdfQueueDb();
  if (!db) return {uploaded: 0, remaining: 0};
  const entries = await new Promise<PendingIdCardPdfEntry[]>((resolve) => {
    try {
      const tx = db.transaction(ID_CARD_PDF_QUEUE_STORE, 'readonly');
      const req = tx.objectStore(ID_CARD_PDF_QUEUE_STORE).getAll();
      req.onsuccess = () => {
        db.close();
        resolve(Array.isArray(req.result) ? (req.result as PendingIdCardPdfEntry[]) : []);
      };
      req.onerror = () => {
        db.close();
        resolve([]);
      };
    } catch {
      db.close();
      resolve([]);
    }
  });

  let uploaded = 0;
  let remaining = 0;
  for (const entry of entries) {
    const res = await uploadStudentIdPdfToR2(config, deviceId, entry.enrollmentId, entry.blob);
    if (res.ok && res.uploaded && res.r2Key) {
      await removePendingIdCardPdfEntry(entry.enrollmentId);
      uploaded++;
      onUploaded?.(entry.enrollmentId, res.r2Key, res.updatedAt || new Date().toISOString());
    } else {
      remaining++;
    }
  }
  return {uploaded, remaining};
}

export async function checkPublicAdminBootstrapStatus(
  endpointUrl: string,
  timeoutMs = 4000,
): Promise<{ok: boolean; needsAdminBootstrap: boolean}> {
  if (!navigator.onLine) {
    return {ok: false, needsAdminBootstrap: false};
  }
  const base = normalizeEndpoint(endpointUrl);
  if (!base) {
    return {ok: false, needsAdminBootstrap: false};
  }
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${base}/public/bootstrap-status`, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!res.ok) {
      return {ok: false, needsAdminBootstrap: false};
    }
    const data = (await res.json().catch(() => null)) as {
      ok?: unknown;
      needsAdminBootstrap?: unknown;
    } | null;
    if (!data || data.ok !== true) {
      return {ok: false, needsAdminBootstrap: false};
    }
    return {
      ok: true,
      needsAdminBootstrap: data.needsAdminBootstrap === true,
    };
  } catch {
    return {ok: false, needsAdminBootstrap: false};
  } finally {
    window.clearTimeout(timer);
  }
}

export async function pushRemoteCredentials(
  config: CloudSyncConfig,
  credentials: SchoolCredential[],
  deviceId?: string,
  options?: {
    bootstrap?: boolean;
    timeoutMs?: number;
    actorRole?: UserRole;
    isMasterAdmin?: boolean;
  },
): Promise<{
  ok: boolean;
  pushedCount: number;
  status?: number;
  banned?: boolean;
  banReason?: string | null;
  message: string;
}> {
  const timeoutMs = options?.timeoutMs ?? WORKER_REQUEST_TIMEOUT_MS;
  if (!navigator.onLine) {
    return {ok: false, pushedCount: 0, message: 'Offline — cannot upload credentials.'};
  }
  const base = normalizeEndpoint(config.endpointUrl);
  if (!config.enabled || config.provider === 'none' || !base) {
    return {
      ok: false,
      pushedCount: 0,
      message: 'Cloud sync is not configured yet.',
    };
  }

  // Strictly serialize salted PBKDF2 verifier records only (never plaintext passwords)
  // Never enqueue or push Sovereign MASTER_ADMIN into standard credential syncs
  const safeCredentials: SchoolCredential[] = credentials
    .filter(
      (c) =>
        c &&
        c.accountId &&
        c.username &&
        c.passwordSalt &&
        c.passwordHash &&
        c.role !== 'MASTER_ADMIN' &&
        !c.accountId.startsWith('MASTER-'),
    )
    .map((c) => ({
      accountId: c.accountId,
      username: c.username.trim().toLowerCase(),
      displayName: c.displayName,
      role: c.role,
      ...(c.teacherId ? {teacherId: c.teacherId} : {}),
      ...(c.studentId ? {studentId: c.studentId} : {}),
      passwordSalt: c.passwordSalt,
      passwordHash: c.passwordHash,
      ...(typeof c.iterations === 'number' && Number.isFinite(c.iterations) && c.iterations > 0
        ? {iterations: Math.floor(c.iterations)}
        : {}),
      recoveryPinHash: c.recoveryPinHash || 'NONE',
      ...(c.recoveryPhone?.trim() ? {recoveryPhone: c.recoveryPhone.trim()} : {}),
      ...(c.recoveryEmail?.trim() ? {recoveryEmail: c.recoveryEmail.trim().toLowerCase()} : {}),
      disabled: Boolean(c.disabled),
      ...(c.role === 'Teacher'
        ? {canEnrollStudents: Boolean(c.canEnrollStudents)}
        : {}),
      sessionEpoch: Math.max(1, Number(c.sessionEpoch || 1)),
      passwordUpdatedAt: c.passwordUpdatedAt,
      deviceId: c.deviceId,
      updatedAt: c.updatedAt,
      ...(c.deletedAt ? {deletedAt: c.deletedAt} : {}),
    }));

  if (safeCredentials.length === 0) {
    return {ok: true, pushedCount: 0, message: 'No credential verifiers to upload.'};
  }

  if (options?.bootstrap && safeCredentials.length !== 1) {
    return {
      ok: false,
      pushedCount: 0,
      status: 400,
      message: 'One-time bootstrap must upload exactly one Admin account.',
    };
  }

  try {
    const headers = buildAuthHeaders(config, deviceId);
    if (config.provider === 'cloudflare-worker') {
      const resolvedRole = options?.actorRole ?? readActiveSessionRoleFromStorage();
      const resolvedIsMaster = options?.isMasterAdmin ?? resolvedRole === 'MASTER_ADMIN';
      if (resolvedIsMaster) {
        headers['X-School-Role'] = 'MASTER_ADMIN';
        headers['X-Master-Admin'] = 'true';
      } else if (resolvedRole) {
        headers['X-School-Role'] = resolvedRole;
      }
      const payload = options?.bootstrap
        ? {credentials: safeCredentials, bootstrap: true}
        : {credentials: safeCredentials};
      const res = await fetchWithTimeout(
        `${base}/credentials`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
        },
        timeoutMs,
      );
      if (!res.ok) {
        const errInfo = await readHttpErrorInfo(res);
        return {
          ok: false,
          pushedCount: 0,
          status: res.status,
          banned: errInfo.banned,
          banReason: errInfo.banReason,
          message: errInfo.banned
            ? 'This device has been banned by the school Admin.'
            : `Credential upload failed (${errInfo.detail}).`,
        };
      }
      return {
        ok: true,
        pushedCount: safeCredentials.length,
        status: res.status,
        message: `Uploaded ${safeCredentials.length} salted credential verifier(s).`,
      };
    }

    if (config.provider === 'supabase') {
      const res = await fetchWithTimeout(`${base}/rest/v1/school_credentials`, {
        method: 'POST',
        headers: {...headers, Prefer: 'resolution=merge-duplicates'},
        body: JSON.stringify(
          safeCredentials.map((c) => ({
            account_id: c.accountId,
            username: c.username,
            display_name: c.displayName,
            role: c.role,
            teacher_id: c.teacherId ?? null,
            student_id: c.studentId ?? null,
            password_salt: c.passwordSalt,
            password_hash: c.passwordHash,
            recovery_pin_hash: c.recoveryPinHash || 'NONE',
            recovery_phone: c.recoveryPhone?.trim() || null,
            recovery_email: c.recoveryEmail?.trim().toLowerCase() || null,
            disabled: Boolean(c.disabled),
            session_epoch: Math.max(1, Number(c.sessionEpoch || 1)),
            password_updated_at: c.passwordUpdatedAt,
            device_id: c.deviceId,
            updated_at: c.updatedAt,
            deleted_at: c.deletedAt ?? null,
          })),
        ),
      });
      if (!res.ok) {
        const detail = await readHttpErrorDetail(res);
        return {
          ok: false,
          pushedCount: 0,
          message: `Supabase credential upload failed (${detail}).`,
        };
      }
      return {
        ok: true,
        pushedCount: safeCredentials.length,
        message: `Uploaded ${safeCredentials.length} salted credential verifier(s).`,
      };
    }

    const keyQuery = config.publicKey
      ? `?auth=${encodeURIComponent(config.publicKey)}`
      : '';
    const keyed: Record<string, SchoolCredential> = {};
    for (const c of safeCredentials) keyed[c.accountId] = c;
    const res = await fetchWithTimeout(`${base}/school_credentials.json${keyQuery}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify(keyed),
    });
    if (!res.ok) {
      const detail = await readHttpErrorDetail(res);
      return {
        ok: false,
        pushedCount: 0,
        message: `Firebase credential upload failed (${detail}).`,
      };
    }
    return {
      ok: true,
      pushedCount: safeCredentials.length,
      message: `Uploaded ${safeCredentials.length} salted credential verifier(s).`,
    };
  } catch (err) {
    return {
      ok: false,
      pushedCount: 0,
      message: formatSyncNetworkError(
        err,
        'Network error uploading credentials.',
        Math.round(timeoutMs / 1000),
      ),
    };
  }
}

export interface SingleOutboxUploadResult {
  ok: boolean;
  banned?: boolean;
  banReason?: string | null;
  reason?: string;
  syncedAt?: string;
}

/**
 * Pushes a single (collection, recordId) outbox item independently with a strict
 * AbortController timeout (default 15s) so one failing or slow item never stalls
 * or rolls back sibling items during Selective Cloud Upload.
 */
export async function pushSingleOutboxItem(
  config: CloudSyncConfig,
  snapshot: SchoolDatabaseSnapshot,
  item: SyncOutboxItem,
  deviceId: string,
  timeoutMs = 15_000,
): Promise<SingleOutboxUploadResult> {
  const timeoutSec = Math.round(timeoutMs / 1000);
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {ok: false, reason: 'Device is offline — reconnect to the internet and tap Retry.'};
  }
  const base = normalizeEndpoint(config.endpointUrl);
  if (!config.enabled || config.provider === 'none' || !base) {
    return {
      ok: false,
      reason: !base
        ? 'Worker URL is missing — configure Cloud Sync endpoint in Settings.'
        : 'Cloud sync is not configured.',
    };
  }

  try {
    if (config.provider === 'cloudflare-worker') {
      // Handle Campus Photo media asset independently
      if (item.collection === 'settings' && item.recordId === 'campusPhoto') {
        const photoVal = (snapshot.settings.media.campusPhoto || '').trim();
        if (photoVal.startsWith('data:image/')) {
          const mediaRes = await uploadMediaAssetBinary(
            base,
            config,
            'campusPhoto',
            photoVal,
            deviceId,
            timeoutMs,
          );
          if (!mediaRes.ok) {
            return {
              ok: false,
              banned: mediaRes.banned,
              banReason: mediaRes.banReason,
              reason: mediaRes.error || 'Campus photo upload failed.',
            };
          }
        }
        return {ok: true, syncedAt: new Date().toISOString()};
      }

      // Handle Account Credentials independently via POST /credentials
      if (item.collection === 'credentials') {
        const credPayload =
          item.payload && typeof item.payload === 'object'
            ? (item.payload as SchoolCredential)
            : snapshot.credentials.find((c) => c.accountId === item.recordId);
        if (!credPayload) {
          return {ok: false, reason: 'Local credential record not found.'};
        }
        const credRes = await pushRemoteCredentials(config, [credPayload], deviceId, {
          timeoutMs,
        });
        if (!credRes.ok) {
          return {
            ok: false,
            banned: credRes.banned,
            banReason: credRes.banReason,
            reason: credRes.status
              ? `HTTP ${credRes.status} — ${credRes.message.replace(/^Credential upload failed\s*\(/i, '').replace(/\)\.$/, '')}`
              : credRes.message,
          };
        }
        return {ok: true, syncedAt: new Date().toISOString()};
      }

      // Handle Media collection asset if source exists locally
      if (item.collection === 'media') {
        const mediaAssets = collectMediaAssets(snapshot);
        const match = mediaAssets.find((a) => a.assetKey === item.recordId);
        if (match) {
          const mediaRes = await uploadMediaAssetBinary(
            base,
            config,
            match.assetKey,
            match.source,
            deviceId,
            timeoutMs,
          );
          if (!mediaRes.ok) {
            return {
              ok: false,
              banned: mediaRes.banned,
              banReason: mediaRes.banReason,
              reason: mediaRes.error || 'Media upload failed.',
            };
          }
          return {ok: true, syncedAt: new Date().toISOString()};
        }
      }

      // Handle school-settings cleanly: strip inline base64 media out of the JSON body,
      // upload each binary asset via R2 PUT /media/{assetKey}, then sync lightweight metadata.
      let outboundItem = item;
      if (item.collection === 'settings' && item.recordId === 'school-settings') {
        const sourcePayload =
          item.payload && typeof item.payload === 'object'
            ? item.payload
            : snapshot.settings;
        const {sanitizedPayload, inlineAssets} = stripInlineMediaFromSettings(sourcePayload);
        for (const asset of inlineAssets) {
          const mediaRes = await uploadMediaAssetBinary(
            base,
            config,
            asset.assetKey,
            asset.dataUrl,
            deviceId,
            timeoutMs,
          );
          if (!mediaRes.ok) {
            return {
              ok: false,
              banned: mediaRes.banned,
              banReason: mediaRes.banReason,
              reason: mediaRes.error || `Failed to upload ${asset.assetKey} to media storage.`,
            };
          }
        }
        outboundItem = {
          ...item,
          payload: sanitizedPayload,
        };
      }

      // Standard single record sync via POST /sync
      const headers = buildAuthHeaders(config, deviceId);
      const res = await fetchWithTimeout(
        `${base}/sync`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            deviceId: snapshot.settings.deviceId,
            since: null,
            outbox: [outboundItem],
          }),
        },
        timeoutMs,
      );
      if (!res.ok) {
        const errInfo = await readHttpErrorInfo(res);
        return {
          ok: false,
          banned: errInfo.banned,
          banReason: errInfo.banReason,
          reason: errInfo.banned
            ? 'Device access restricted by Admin.'
            : `HTTP ${res.status} — ${errInfo.detail}`,
        };
      }
      return {ok: true, syncedAt: new Date().toISOString()};
    }

    // Fallback for non-Worker providers (Supabase/Firebase)
    const snapshotWithConfig: SchoolDatabaseSnapshot = {
      ...snapshot,
      settings: {
        ...snapshot.settings,
        cloudSync: config,
      },
    };
    let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
    const fallbackRes = await Promise.race([
      pushAndPullCloudSync(
        snapshotWithConfig,
        [item],
        item.collection === 'credentials',
      ),
      new Promise<never>((_, reject) => {
        timeoutHandle = setTimeout(() => {
          const abortErr = new Error(`Timed out after ${timeoutSec}s`);
          abortErr.name = 'AbortError';
          reject(abortErr);
        }, timeoutMs);
      }),
    ]).finally(() => {
      if (timeoutHandle !== undefined) clearTimeout(timeoutHandle);
    });
    if (!fallbackRes.ok) {
      return {
        ok: false,
        banned: fallbackRes.banned,
        banReason: fallbackRes.banReason,
        reason: fallbackRes.message || 'Upload failed.',
      };
    }
    return {ok: true, syncedAt: fallbackRes.syncedAt || new Date().toISOString()};
  } catch (err) {
    return {
      ok: false,
      reason: formatSyncNetworkError(
        err,
        'Network error uploading item.',
        timeoutSec,
        base,
      ),
    };
  }
}

export async function pullRemoteCredentials(
  config: CloudSyncConfig,
  deviceId?: string,
  timeoutMs = WORKER_REQUEST_TIMEOUT_MS,
): Promise<{ok: boolean; credentials: SchoolCredential[]; message: string}> {
  if (!navigator.onLine) {
    return {ok: false, credentials: [], message: 'Offline — using local credentials.'};
  }
  const base = normalizeEndpoint(config.endpointUrl);
  if (!config.enabled || config.provider === 'none' || !base) {
    return {
      ok: false,
      credentials: [],
      message:
        config.provider === 'cloudflare-worker' && base && !config.publicKey.trim()
          ? 'Cloud sync key not configured on this browser yet.'
          : 'Cloud sync is not configured yet.',
    };
  }

  try {
    const headers = buildAuthHeaders(config, deviceId);
    let url = `${base}/credentials`;
    if (config.provider === 'supabase') {
      url = `${base}/rest/v1/school_credentials?select=*`;
    } else if (config.provider === 'firebase') {
      url = `${base}/school_credentials.json${config.publicKey ? `?auth=${encodeURIComponent(config.publicKey)}` : ''}`;
    }
    const res = await fetchWithTimeout(url, {method: 'GET', headers}, timeoutMs);
    if (!res.ok) {
      const detail = await readHttpErrorDetail(res);
      return {
        ok: false,
        credentials: [],
        message: `Credential pull failed (${detail}).`,
      };
    }
    const data = await res.json();
    const list: SchoolCredential[] = Array.isArray(data)
      ? data
      : Array.isArray(data?.credentials)
        ? data.credentials
        : data && typeof data === 'object'
          ? (Object.values(data) as SchoolCredential[])
          : [];
    const valid = list
      .filter((c) => c && c.accountId && c.username && c.passwordSalt && c.passwordHash)
      .map((c) => {
        const rawIter = Number(c.iterations);
        const iterations =
          Number.isFinite(rawIter) && rawIter >= 10000 ? Math.floor(rawIter) : undefined;
        return {
          ...c,
          username: c.username.trim().toLowerCase(),
          disabled: Boolean(c.disabled),
          ...(iterations ? {iterations} : {}),
          ...(c.role === 'Teacher'
            ? {
                canEnrollStudents: Boolean(
                  c.canEnrollStudents ??
                    (c as unknown as {can_enroll_students?: number | boolean}).can_enroll_students,
                ),
              }
            : {}),
        };
      });
    return {
      ok: true,
      credentials: valid,
      message: `Pulled ${valid.length} credential record(s).`,
    };
  } catch (err) {
    return {
      ok: false,
      credentials: [],
      message: formatSyncNetworkError(err, 'Network error pulling credentials.'),
    };
  }
}

function mergeGenericRecordsWithFallbackTime<T extends {id: string}>(
  localList: T[],
  remoteList: T[],
  getTime: (item: T) => string | undefined,
): {nextList: T[]; pulled: number} {
  if (!Array.isArray(remoteList) || remoteList.length === 0) {
    return {nextList: localList, pulled: 0};
  }
  const map = new Map<string, T>();
  for (const item of localList) {
    if (item?.id) map.set(item.id, item);
  }
  let pulled = 0;
  for (const remote of remoteList) {
    if (!remote?.id) continue;
    const existing = map.get(remote.id);
    if (!existing) {
      map.set(remote.id, remote);
      pulled++;
      continue;
    }
    const localTime = Date.parse(getTime(existing) || '0');
    const remoteTime = Date.parse(getTime(remote) || '0');
    if (remoteTime >= localTime) {
      map.set(remote.id, remote);
      pulled++;
    }
  }
  return {nextList: Array.from(map.values()), pulled};
}

function mergeRemoteCollections(
  snapshot: SchoolDatabaseSnapshot,
  remote: Partial<SchoolDatabaseSnapshot> & {
    directorOffice?: SchoolDatabaseSnapshot['directorLogs'];
    settings?: SchoolSettings | Array<Partial<SchoolSettings>>;
  },
  options?: {adoptRemoteIfPureDemo?: boolean; skipArchives?: boolean},
): {
  patch: Partial<SchoolDatabaseSnapshot>;
  pulledCount: number;
  newConflicts: SyncConflict[];
} {
  let pulledCount = 0;
  const newConflicts: SyncConflict[] = [];
  const patch: Partial<SchoolDatabaseSnapshot> = {};

  const remoteSettingsObj = Array.isArray(remote.settings)
    ? remote.settings[0]
    : remote.settings && typeof remote.settings === 'object'
      ? (remote.settings as Partial<SchoolSettings>)
      : null;

  const effectivePurgedAt =
    snapshot.settings.demoDataPurgedAt || remoteSettingsObj?.demoDataPurgedAt;
  const purgedAtMs =
    effectivePurgedAt && !Number.isNaN(Date.parse(effectivePurgedAt))
      ? Date.parse(effectivePurgedAt)
      : 0;

  const filterSincePurge = <
    T extends {
      updatedAt?: string;
      enrolledAt?: string;
      createdAt?: string;
      closedAt?: string;
      date?: string;
    },
  >(
    items: T[] | undefined,
  ): T[] => {
    if (!Array.isArray(items)) return [];
    if (!purgedAtMs) return items;
    return items.filter((item) => {
      const ts = Date.parse(
        item.updatedAt ||
          item.enrolledAt ||
          item.createdAt ||
          item.closedAt ||
          item.date ||
          '',
      );
      return Number.isNaN(ts) || ts >= purgedAtMs;
    });
  };

  const pendingByCol = new Map<string, Set<string>>();
  for (const item of snapshot.syncOutbox || []) {
    if (!item?.collection || !item?.recordId) continue;
    if (!pendingByCol.has(item.collection)) {
      pendingByCol.set(item.collection, new Set<string>());
    }
    pendingByCol.get(item.collection)!.add(item.recordId);
  }
  const isPending = (collection: string, id?: string) =>
    Boolean(id && pendingByCol.get(collection)?.has(id));

  const remoteStudents = filterSincePurge(remote.students).filter(
    (r) => !isPending('students', r?.id),
  );
  const remoteTeachers = filterSincePurge(remote.teachers).filter(
    (r) => !isPending('teachers', r?.id),
  );
  const remoteMarks = filterSincePurge(remote.marks).filter(
    (r) => !isPending('marks', r?.id),
  );
  const remoteAttendance = filterSincePurge(remote.attendance).filter(
    (r) => !isPending('attendance', r?.id),
  );
  const remoteTimetable = filterSincePurge(remote.timetable).filter(
    (r) => !isPending('timetable', r?.id),
  );
  const remoteExamSchedules = filterSincePurge(remote.examSchedules).filter(
    (r) => !isPending('examSchedules', r?.id),
  );
  const skipArchives = Boolean(options?.skipArchives);
  const remoteArchives = skipArchives
    ? []
    : filterSincePurge(remote.academicArchives).filter(
        (r) => !isPending('academicArchives', r?.id),
      );
  const remoteHistory = filterSincePurge(remote.schoolYearHistory).filter(
    (r) => !isPending('schoolYearHistory', r?.id),
  );
  const remoteTranscripts = filterSincePurge(
    remote.previousTranscripts as Array<
      SchoolDatabaseSnapshot['previousTranscripts'][number] & {updatedAt?: string}
    >,
  ).filter((r) => !isPending('previousTranscripts', r?.id));
  const incomingDirector = filterSincePurge([
    ...(Array.isArray(remote.directorLogs) ? remote.directorLogs : []),
    ...(Array.isArray(remote.directorOffice) ? remote.directorOffice : []),
  ]).filter((r) => !isPending('directorLogs', r?.id));

  const remoteHasSchoolData =
    remoteStudents.length > 0 ||
    remoteTeachers.length > 0 ||
    remoteArchives.length > 0 ||
    Boolean(remoteSettingsObj);

  const adoptRemoteCleanly = Boolean(
    options?.adoptRemoteIfPureDemo && snapshot.settings.isPureDemoSeed && remoteHasSchoolData,
  );

  if (Array.isArray(remote.students) && (remoteStudents.length > 0 || adoptRemoteCleanly)) {
    let nextStudents = adoptRemoteCleanly ? [] : [...snapshot.students];
    for (const r of remoteStudents) {
      const merged = upsertPersonRecord(nextStudents, r, 'students');
      nextStudents = merged.nextList;
      if (merged.conflict) newConflicts.push(merged.conflict);
      pulledCount++;
    }
    patch.students = nextStudents;
  }

  if (Array.isArray(remote.teachers) && (remoteTeachers.length > 0 || adoptRemoteCleanly)) {
    let nextTeachers = adoptRemoteCleanly ? [] : [...snapshot.teachers];
    for (const r of remoteTeachers) {
      const merged = upsertPersonRecord(nextTeachers, r, 'teachers');
      nextTeachers = merged.nextList;
      if (merged.conflict) newConflicts.push(merged.conflict);
      pulledCount++;
    }
    patch.teachers = nextTeachers;
  }

  if (Array.isArray(remote.classFolders) && remote.classFolders.length > 0) {
    const merged = mergeGenericRecordsById(
      adoptRemoteCleanly ? [] : snapshot.classFolders,
      remote.classFolders.filter((r) => !isPending('classFolders', r?.id)),
    );
    if (merged.pulled > 0) patch.classFolders = merged.nextList;
    pulledCount += merged.pulled;
  }
  if (Array.isArray(remote.subjects) && remote.subjects.length > 0) {
    const merged = mergeGenericRecordsById(
      adoptRemoteCleanly ? [] : snapshot.subjects,
      remote.subjects.filter((r) => !isPending('subjects', r?.id)),
    );
    if (merged.pulled > 0) patch.subjects = merged.nextList;
    pulledCount += merged.pulled;
  }
  if (Array.isArray(remote.marks) && (remoteMarks.length > 0 || adoptRemoteCleanly)) {
    const merged = mergeGenericRecordsById(
      adoptRemoteCleanly ? [] : snapshot.marks,
      remoteMarks,
    );
    if (merged.pulled > 0 || adoptRemoteCleanly) patch.marks = merged.nextList;
    pulledCount += merged.pulled;
  }
  if (Array.isArray(remote.attendance) && (remoteAttendance.length > 0 || adoptRemoteCleanly)) {
    const merged = mergeGenericRecordsById(
      adoptRemoteCleanly ? [] : snapshot.attendance,
      remoteAttendance,
    );
    if (merged.pulled > 0 || adoptRemoteCleanly) patch.attendance = merged.nextList;
    pulledCount += merged.pulled;
  }
  if (Array.isArray(remote.timetable) && (remoteTimetable.length > 0 || adoptRemoteCleanly)) {
    const merged = mergeGenericRecordsById(
      adoptRemoteCleanly ? [] : snapshot.timetable,
      remoteTimetable,
    );
    if (merged.pulled > 0 || adoptRemoteCleanly) patch.timetable = merged.nextList;
    pulledCount += merged.pulled;
  }
  if (Array.isArray(remote.examSchedules) && (remoteExamSchedules.length > 0 || adoptRemoteCleanly)) {
    const merged = mergeGenericRecordsById(
      adoptRemoteCleanly ? [] : snapshot.examSchedules || [],
      remoteExamSchedules,
    );
    if (merged.pulled > 0 || adoptRemoteCleanly) patch.examSchedules = merged.nextList;
    pulledCount += merged.pulled;
  }
  if (!skipArchives && (remoteArchives.length > 0 || adoptRemoteCleanly)) {
    const merged = mergeGenericRecordsWithFallbackTime(
      adoptRemoteCleanly ? [] : snapshot.academicArchives,
      remoteArchives,
      (a) => a.closedAt,
    );
    if (merged.pulled > 0 || adoptRemoteCleanly) patch.academicArchives = merged.nextList;
    pulledCount += merged.pulled;
  }
  if (
    !skipArchives &&
    remote.idCardSnaps &&
    typeof remote.idCardSnaps === 'object' &&
    Object.keys(remote.idCardSnaps).length > 0
  ) {
    patch.idCardSnaps = {
      ...(adoptRemoteCleanly ? {} : snapshot.idCardSnaps || {}),
      ...remote.idCardSnaps,
    };
    pulledCount += Object.keys(remote.idCardSnaps).length;
  }
  if (remoteHistory.length > 0 || adoptRemoteCleanly) {
    const merged = mergeGenericRecordsWithFallbackTime(
      adoptRemoteCleanly ? [] : snapshot.schoolYearHistory,
      remoteHistory,
      (h) => h.date,
    );
    if (merged.pulled > 0 || adoptRemoteCleanly) patch.schoolYearHistory = merged.nextList;
    pulledCount += merged.pulled;
  }
  if (remoteTranscripts.length > 0 || adoptRemoteCleanly) {
    const merged = mergeGenericRecordsWithFallbackTime(
      adoptRemoteCleanly ? [] : snapshot.previousTranscripts,
      remoteTranscripts,
      () => undefined,
    );
    if (merged.pulled > 0 || adoptRemoteCleanly) patch.previousTranscripts = merged.nextList;
    pulledCount += merged.pulled;
  }
  if (incomingDirector.length > 0 || adoptRemoteCleanly) {
    const merged = mergeGenericRecordsById(
      adoptRemoteCleanly ? [] : snapshot.directorLogs,
      incomingDirector,
    );
    if (merged.pulled > 0 || adoptRemoteCleanly) patch.directorLogs = merged.nextList;
    pulledCount += merged.pulled;
  }

  if (remoteSettingsObj && !isPending('settings', 'school-settings')) {
    const {
      deviceId: _ignoredDeviceId,
      cloudSync: _ignoredCloudSync,
      theme: _ignoredTheme,
      ...safeRemoteSettings
    } = remoteSettingsObj;
    const mergedMediaRecord: Record<string, unknown> = {...snapshot.settings.media};
    if (safeRemoteSettings.media && typeof safeRemoteSettings.media === 'object') {
      for (const [k, v] of Object.entries(safeRemoteSettings.media)) {
        // Keep local unuploaded media untouched until outbox flushes
        if (isPending('media', k) || (k === 'campusPhoto' && isPending('settings', 'campusPhoto'))) {
          continue;
        }
        // Never overwrite valid local base64 media with empty strings stripped for D1 storage
        if (typeof v === 'string' && v.trim() === '') continue;
        if (v !== undefined) {
          mergedMediaRecord[k] = v;
        }
      }
    }
    const mergedMedia = mergedMediaRecord as unknown as SchoolMediaAssets;
    patch.settings = {
      ...snapshot.settings,
      ...safeRemoteSettings,
      media: mergedMedia,
      deviceId: snapshot.settings.deviceId,
      cloudSync: snapshot.settings.cloudSync,
      isPureDemoSeed: false,
    };
    pulledCount++;
  } else if (adoptRemoteCleanly && !isPending('settings', 'school-settings')) {
    patch.settings = {
      ...snapshot.settings,
      isPureDemoSeed: false,
    };
  }

  return {patch, pulledCount, newConflicts};
}

async function fetchMediaAssetAsDataUrl(
  base: string,
  config: CloudSyncConfig,
  assetKey: string,
  deviceId?: string,
): Promise<string | null> {
  try {
    const res = await fetchWithTimeout(`${base}/media/${encodeURIComponent(assetKey)}`, {
      method: 'GET',
      headers: buildRawAuthHeaders(config, deviceId),
    });
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob || blob.size === 0) return null;
    return await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

export async function fetchAuthenticatedMediaDataUrl(
  config: CloudSyncConfig | undefined,
  deviceId: string | undefined,
  assetKey: string | undefined,
): Promise<string | null> {
  const cleanKey = (assetKey || '').trim().replace(/^\/+/, '').replace(/^media\//, '');
  if (!cleanKey || cleanKey.includes('..')) return null;
  if (!config || !config.enabled || config.provider !== 'cloudflare-worker') return null;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return null;
  const base = normalizeEndpoint(config.endpointUrl);
  if (!base) return null;
  return fetchMediaAssetAsDataUrl(base, config, cleanKey, deviceId);
}

async function hydrateRemoteMediaFromR2(
  base: string,
  config: CloudSyncConfig,
  snapshot: SchoolDatabaseSnapshot,
  patch: Partial<SchoolDatabaseSnapshot>,
  deviceId: string,
  onProgress?: (progress: SyncProgressInfo) => void,
): Promise<{patch: Partial<SchoolDatabaseSnapshot>; downloadedCount: number}> {
  let downloadedCount = 0;
  const currentSettings = patch.settings || snapshot.settings;
  const nextMedia = {...currentSettings.media};
  const mediaKeys: Array<'schoolLogo' | 'schoolStamp' | 'directorStamp' | 'directorSignature' | 'campusPhoto'> = [
    'schoolLogo',
    'schoolStamp',
    'directorStamp',
    'directorSignature',
    'campusPhoto',
  ];

  const students = [...(patch.students || snapshot.students)];
  const teachers = [...(patch.teachers || snapshot.teachers)];

  const tasks: Array<() => Promise<void>> = [];

  const localLogoAt = Date.parse(snapshot.settings?.logoUpdatedAt || '');
  const remoteLogoAt = Date.parse(patch.settings?.logoUpdatedAt || '');
  const remoteLogoNewer =
    !Number.isNaN(remoteLogoAt) && (Number.isNaN(localLogoAt) || remoteLogoAt > localLogoAt);
  const localCampusAt = Date.parse(snapshot.settings?.campusPhotoUpdatedAt || '');
  const remoteCampusAt = Date.parse(patch.settings?.campusPhotoUpdatedAt || '');
  const remoteCampusNewer =
    !Number.isNaN(remoteCampusAt) && (Number.isNaN(localCampusAt) || remoteCampusAt > localCampusAt);

  const pendingMediaKeys = new Set<string>();
  const pendingStudentIds = new Set<string>();
  const pendingTeacherIds = new Set<string>();
  for (const outItem of snapshot.syncOutbox || []) {
    if (!outItem?.recordId) continue;
    if (outItem.collection === 'media') {
      pendingMediaKeys.add(outItem.recordId);
    } else if (outItem.collection === 'settings' && outItem.recordId === 'campusPhoto') {
      pendingMediaKeys.add('campusPhoto');
    } else if (outItem.collection === 'students') {
      pendingStudentIds.add(outItem.recordId);
    } else if (outItem.collection === 'teachers') {
      pendingTeacherIds.add(outItem.recordId);
    }
  }

  for (const key of mediaKeys) {
    if (pendingMediaKeys.has(key) || pendingMediaKeys.has(`settings:${key}`)) {
      continue;
    }
    const existing = nextMedia[key];
    const shouldFetch =
      !existing ||
      !existing.startsWith('data:image/') ||
      (key === 'schoolLogo' && remoteLogoNewer) ||
      (key === 'campusPhoto' && remoteCampusNewer);
    if (shouldFetch) {
      tasks.push(async () => {
        const dataUrl = await fetchMediaAssetAsDataUrl(base, config, key, deviceId);
        if (dataUrl) {
          nextMedia[key] = dataUrl;
          downloadedCount++;
          if (key === 'schoolLogo') {
            writeCachedSchoolLogo(dataUrl, patch.settings?.logoUpdatedAt);
            applyFaviconFromLogo(dataUrl);
          }
        }
      });
    }
  }

  for (let i = 0; i < students.length; i++) {
    const st = students[i];
    if (
      !st.deletedAt &&
      !pendingStudentIds.has(st.id) &&
      !pendingMediaKeys.has(`identityPhotoRaw_${st.id}`) &&
      (!st.identityPhotoRaw || !st.identityPhotoRaw.startsWith('data:image/'))
    ) {
      const idx = i;
      tasks.push(async () => {
        const dataUrl = await fetchMediaAssetAsDataUrl(
          base,
          config,
          `identityPhotoRaw_${st.id}`,
          deviceId,
        );
        if (dataUrl) {
          students[idx] = {...students[idx], identityPhotoRaw: dataUrl};
          downloadedCount++;
        }
      });
    }
  }

  for (let i = 0; i < teachers.length; i++) {
    const tc = teachers[i];
    if (
      !tc.deletedAt &&
      !pendingTeacherIds.has(tc.id) &&
      !pendingMediaKeys.has(`identityPhotoRaw_${tc.id}`) &&
      (!tc.identityPhotoRaw || !tc.identityPhotoRaw.startsWith('data:image/'))
    ) {
      const idx = i;
      tasks.push(async () => {
        const dataUrl = await fetchMediaAssetAsDataUrl(
          base,
          config,
          `identityPhotoRaw_${tc.id}`,
          deviceId,
        );
        if (dataUrl) {
          teachers[idx] = {...teachers[idx], identityPhotoRaw: dataUrl};
          downloadedCount++;
        }
      });
    }
  }

  for (let i = 0; i < tasks.length; i++) {
    onProgress?.({
      phase: 'media',
      completed: i,
      total: tasks.length,
      detail: `Syncing media assets ${i + 1} / ${tasks.length}...`,
    });
    await tasks[i]();
  }

  const nextPatch: Partial<SchoolDatabaseSnapshot> = {
    ...patch,
    ...(downloadedCount > 0
      ? {
          students,
          teachers,
          settings: {
            ...currentSettings,
            media: nextMedia,
          },
        }
      : {}),
  };

  return {patch: nextPatch, downloadedCount};
}

export async function pullInitialCloudDataForNewDevice(
  snapshot: SchoolDatabaseSnapshot,
  onProgress?: (progress: SyncProgressInfo) => void,
): Promise<SyncResult> {
  const config = snapshot.settings.cloudSync;
  if (!navigator.onLine) {
    return {
      ok: false,
      status: 'offline',
      message: 'Offline — saved locally',
      pushedCount: 0,
      pulledCount: 0,
      newConflicts: [],
    };
  }
  const base = normalizeEndpoint(config.endpointUrl);
  if (!config.enabled || config.provider !== 'cloudflare-worker' || !base) {
    return {
      ok: false,
      status: 'unconfigured',
      message: 'Cloud sync not configured',
      pushedCount: 0,
      pulledCount: 0,
      newConflicts: [],
    };
  }

  const deviceId = snapshot.settings.deviceId;
  const headers = buildAuthHeaders(config, deviceId);

  try {
    onProgress?.({
      phase: 'pull',
      completed: 0,
      total: 3,
      detail: 'Pulling school records from Cloud D1...',
    });

    const syncRes = await fetchWithTimeout(
      `${base}/sync`,
      {
        method: 'GET',
        headers: {
          ...headers,
          'Cache-Control': 'no-store',
        },
        cache: 'no-store',
      },
      WORKER_REQUEST_TIMEOUT_MS,
    );
    if (!syncRes.ok) {
      const errInfo = await readHttpErrorInfo(syncRes);
      return {
        ok: false,
        status: errInfo.banned ? 'banned' : 'error',
        message: errInfo.banned
          ? 'This device has been banned by the school Admin.'
          : `Cloud pull failed (${errInfo.detail}).`,
        pushedCount: 0,
        pulledCount: 0,
        newConflicts: [],
        banned: errInfo.banned,
        banReason: errInfo.banReason,
      };
    }

    const remoteJson = (await syncRes.json()) as Partial<SchoolDatabaseSnapshot> & {
      syncedAt?: string;
    };
    const merged = mergeRemoteCollections(snapshot, remoteJson, {
      adoptRemoteIfPureDemo: Boolean(snapshot.settings.isPureDemoSeed),
    });

    onProgress?.({
      phase: 'credentials',
      completed: 1,
      total: 3,
      detail: 'Syncing salted login verifiers...',
    });
    const credPull = await pullRemoteCredentials(config, deviceId);
    if (credPull.ok && credPull.credentials.length > 0) {
      merged.patch.credentials = mergeCredentials(
        snapshot.credentials,
        credPull.credentials,
      );
    }

    onProgress?.({
      phase: 'media',
      completed: 2,
      total: 3,
      detail: 'Checking R2 media assets...',
    });
    const mediaResult = await hydrateRemoteMediaFromR2(
      base,
      config,
      snapshot,
      merged.patch,
      deviceId,
      onProgress,
    );

    const syncedAt = remoteJson.syncedAt || new Date().toISOString();
    return {
      ok: true,
      status: 'synced',
      message:
        merged.pulledCount > 0 || mediaResult.downloadedCount > 0
          ? `Pulled ${merged.pulledCount} record(s) & ${mediaResult.downloadedCount} media file(s) from Cloud`
          : 'Connected to Cloud • Up to date',
      pushedCount: 0,
      pulledCount: merged.pulledCount + mediaResult.downloadedCount,
      newConflicts: merged.newConflicts,
      mergedSnapshotPatch: mediaResult.patch,
      remoteRecordsSnapshot: {
        ...remoteJson,
        ...(credPull.ok ? {credentials: credPull.credentials} : {}),
      },
      syncedAt,
    };
  } catch (err) {
    return {
      ok: false,
      status: 'error',
      message: formatSyncNetworkError(err, 'Network error pulling cloud data.'),
      pushedCount: 0,
      pulledCount: 0,
      newConflicts: [],
    };
  }
}

export async function runFullInitialCloudSync(
  snapshot: SchoolDatabaseSnapshot,
  options?: {
    configOverride?: CloudSyncConfig;
    onProgress?: (progress: SyncProgressInfo) => void;
  },
): Promise<SyncResult> {
  const config = options?.configOverride ?? snapshot.settings.cloudSync;
  const onProgress = options?.onProgress;

  if (!navigator.onLine) {
    return {
      ok: false,
      status: 'offline',
      message: 'Offline — Connect to the internet to upload local data',
      pushedCount: 0,
      uploadedMediaCount: 0,
      credentialsPushedCount: 0,
      pulledCount: 0,
      newConflicts: [],
    };
  }

  const base = normalizeEndpoint(config.endpointUrl);
  if (!config.enabled || config.provider === 'none' || !base) {
    return {
      ok: false,
      status: 'error',
      message: 'Enter a valid cloud sync provider, endpoint URL, and key first.',
      pushedCount: 0,
      uploadedMediaCount: 0,
      credentialsPushedCount: 0,
      pulledCount: 0,
      newConflicts: [],
    };
  }

  const allItems = buildFullSyncOutbox(snapshot).filter(
    (item) => item.collection !== 'credentials',
  );
  const mediaAssets = collectMediaAssets(snapshot);
  const now = new Date().toISOString();
  const deviceId = snapshot.settings.deviceId;
  const headers = buildAuthHeaders(config, deviceId);

  onProgress?.({
    phase: 'seeding',
    completed: 0,
    total: allItems.length,
    detail: `Preparing ${allItems.length} local records & ${mediaAssets.length} media files...`,
  });

  try {
    let pushedCount = 0;
    let pulledCount = 0;
    const newConflicts: SyncConflict[] = [];
    let patch: Partial<SchoolDatabaseSnapshot> = {};

    if (config.provider === 'cloudflare-worker') {
      const chunks: SyncOutboxItem[][] = [];
      for (let i = 0; i < allItems.length; i += SYNC_BATCH_SIZE) {
        chunks.push(allItems.slice(i, i + SYNC_BATCH_SIZE));
      }
      if (chunks.length === 0) chunks.push([]);

      let latestRemote: Partial<SchoolDatabaseSnapshot> = {};

      for (let i = 0; i < chunks.length; i++) {
        const chunk = chunks[i];
        const isLastBatch = i === chunks.length - 1;
        onProgress?.({
          phase: 'records',
          completed: pushedCount,
          total: allItems.length,
          detail: `Uploading records ${pushedCount + chunk.length} / ${allItems.length} (batch ${i + 1}/${chunks.length})...`,
        });

        const res = await fetchWithTimeout(`${base}/sync`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            deviceId: snapshot.settings.deviceId,
            since: isLastBatch ? config.lastSyncedAt || null : now,
            outbox: chunk,
          }),
        });

        if (!res.ok) {
          const errInfo = await readHttpErrorInfo(res);
          return {
            ok: false,
            status: errInfo.banned ? 'banned' : 'error',
            message: errInfo.banned
              ? 'This device has been banned by the school Admin.'
              : `Sync upload failed on batch ${i + 1}/${chunks.length} (${errInfo.detail})`,
            pushedCount,
            uploadedMediaCount: 0,
            credentialsPushedCount: 0,
            pulledCount: 0,
            newConflicts: [],
            banned: errInfo.banned,
            banReason: errInfo.banReason,
          };
        }

        const remoteJson = (await res.json()) as Partial<SchoolDatabaseSnapshot>;
        if (isLastBatch) {
          latestRemote = remoteJson;
        }
        pushedCount += chunk.length;
      }

      const merged = mergeRemoteCollections(snapshot, latestRemote);
      patch = merged.patch;
      pulledCount = merged.pulledCount;
      newConflicts.push(...merged.newConflicts);

      // Push salted PBKDF2 login verifiers to POST /credentials
      onProgress?.({
        phase: 'credentials',
        completed: 0,
        total: snapshot.credentials.length,
        detail: `Uploading ${snapshot.credentials.length} salted login credential(s)...`,
      });
      const credPush = await pushRemoteCredentials(config, snapshot.credentials, deviceId);
      if (!credPush.ok) {
        return {
          ok: false,
          status: credPush.banned ? 'banned' : 'error',
          message: credPush.message,
          pushedCount,
          uploadedMediaCount: 0,
          credentialsPushedCount: 0,
          pulledCount: 0,
          newConflicts: [],
          banned: credPush.banned,
          banReason: credPush.banReason,
        };
      }

      // Pull remote credentials and merge safely
      const credPull = await pullRemoteCredentials(config);
      if (!credPull.ok) {
        return {
          ok: false,
          status: 'error',
          message: credPull.message,
          pushedCount,
          uploadedMediaCount: 0,
          credentialsPushedCount: credPush.pushedCount,
          pulledCount: 0,
          newConflicts: [],
        };
      }
      if (credPull.credentials.length > 0) {
        patch.credentials = mergeCredentials(
          snapshot.credentials,
          credPull.credentials,
        );
      }

      // Upload binary media assets to PUT /media/{assetKey}
      let uploadedMediaCount = 0;
      for (let i = 0; i < mediaAssets.length; i++) {
        const asset = mediaAssets[i];
        onProgress?.({
          phase: 'media',
          completed: i,
          total: mediaAssets.length,
          detail: `Uploading media ${i + 1} / ${mediaAssets.length} (${asset.assetKey})...`,
        });
        const mediaRes = await uploadMediaAssetBinary(
          base,
          config,
          asset.assetKey,
          asset.source,
          deviceId,
        );
        if (!mediaRes.ok) {
          return {
            ok: false,
            status: mediaRes.banned ? 'banned' : 'error',
            message: mediaRes.error || `Failed uploading media ${asset.assetKey}`,
            pushedCount,
            uploadedMediaCount,
            credentialsPushedCount: credPush.pushedCount,
            pulledCount: 0,
            newConflicts: [],
            banned: mediaRes.banned,
            banReason: mediaRes.banReason,
          };
        }
        if (mediaRes.uploaded) uploadedMediaCount++;
      }

      const timeStr = new Date(now).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      });

      return {
        ok: true,
        status: 'synced',
        message: `Uploaded ${pushedCount} records & ${uploadedMediaCount} media files • Synced ${timeStr}`,
        pushedCount,
        uploadedMediaCount,
        credentialsPushedCount: credPush.pushedCount,
        pulledCount,
        newConflicts,
        mergedSnapshotPatch: patch,
        syncedAt: now,
      };
    }

    // Fallback for Supabase / Firebase full push
    const singleResult = await pushAndPullCloudSync(
      {...snapshot, settings: {...snapshot.settings, cloudSync: config}},
      allItems,
      true,
    );
    if (!singleResult.ok) {
      return singleResult;
    }
    const credPush = await pushRemoteCredentials(config, snapshot.credentials);
    if (!credPush.ok) {
      return {
        ok: false,
        status: 'error',
        message: credPush.message,
        pushedCount: singleResult.pushedCount,
        uploadedMediaCount: 0,
        credentialsPushedCount: 0,
        pulledCount: 0,
        newConflicts: [],
      };
    }
    const timeStr = new Date(now).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
    return {
      ...singleResult,
      credentialsPushedCount: credPush.pushedCount,
      uploadedMediaCount: 0,
      message: `Uploaded ${singleResult.pushedCount} records & 0 media files • Synced ${timeStr}`,
    };
  } catch (err) {
    return {
      ok: false,
      status: 'error',
      message: formatSyncNetworkError(err, 'Unable to upload data to cloud.'),
      pushedCount: 0,
      uploadedMediaCount: 0,
      credentialsPushedCount: 0,
      pulledCount: 0,
      newConflicts: [],
    };
  }
}

export async function pushAndPullCloudSync(
  snapshot: SchoolDatabaseSnapshot,
  outbox: SyncOutboxItem[],
  includeCredentials = false,
  options?: {includeArchives?: boolean},
): Promise<SyncResult> {
  const includeArchives = Boolean(options?.includeArchives);
  const config = snapshot.settings.cloudSync;
  if (!navigator.onLine) {
    return {
      ok: false,
      status: 'offline',
      message: 'Offline — All changes saved locally',
      pushedCount: 0,
      uploadedMediaCount: 0,
      pulledCount: 0,
      newConflicts: [],
    };
  }

  const base = normalizeEndpoint(config.endpointUrl);
  if (!config.enabled || config.provider === 'none' || !base) {
    return {
      ok: true,
      status: 'unconfigured',
      message: 'Local-only mode active — All changes saved offline',
      pushedCount: 0,
      uploadedMediaCount: 0,
      pulledCount: 0,
      newConflicts: [],
    };
  }

  const deviceId = snapshot.settings.deviceId;
  const headers = buildAuthHeaders(config, deviceId);
  const now = new Date().toISOString();
  let pushedCount = 0;
  let uploadedMediaCount = 0;
  let pulledCount = 0;
  const newConflicts: SyncConflict[] = [];
  let patch: Partial<SchoolDatabaseSnapshot> = {};

  let flushedItems: Array<{
    collection: SyncOutboxItem['collection'];
    recordId: string;
    updatedAt: string;
  }> = [];

  try {
    if (config.provider === 'cloudflare-worker') {
      const queuedCredItems = outbox.filter((item) => item.collection === 'credentials');
      const queuedMediaItems = outbox.filter(
        (item) =>
          item.collection === 'media' ||
          (item.collection === 'settings' && item.recordId === 'campusPhoto'),
      );
      const syncRecordOutbox = outbox.filter(
        (item) =>
          item.collection !== 'credentials' &&
          item.collection !== 'media' &&
          !(item.collection === 'settings' && item.recordId === 'campusPhoto'),
      );

      // Phase 1A: Upload queued R2 binary media assets (compressed multipart/form-data) BEFORE D1 metadata
      const uploadedMediaKeysThisFlight = new Set<string>();
      if (queuedMediaItems.length > 0) {
        const availableAssets = collectMediaAssets(snapshot);
        for (const mItem of queuedMediaItems) {
          const assetKey = mItem.recordId;
          if (!assetKey || uploadedMediaKeysThisFlight.has(assetKey)) {
            flushedItems.push({
              collection: mItem.collection,
              recordId: mItem.recordId,
              updatedAt: mItem.updatedAt,
            });
            continue;
          }
          const match = availableAssets.find((a) => a.assetKey === assetKey);
          if (!match) {
            flushedItems.push({
              collection: mItem.collection,
              recordId: mItem.recordId,
              updatedAt: mItem.updatedAt,
            });
            continue;
          }
          const mediaRes = await uploadMediaAssetBinary(
            base,
            config,
            match.assetKey,
            match.source,
            deviceId,
            WORKER_REQUEST_TIMEOUT_MS,
          );
          if (!mediaRes.ok) {
            return {
              ok: false,
              status: mediaRes.banned ? 'banned' : 'error',
              message: mediaRes.error || `Media upload failed (${assetKey}).`,
              pushedCount,
              uploadedMediaCount,
              pulledCount,
              newConflicts,
              banned: mediaRes.banned,
              banReason: mediaRes.banReason,
              flushedItems,
            };
          }
          uploadedMediaKeysThisFlight.add(assetKey);
          flushedItems.push({
            collection: mItem.collection,
            recordId: mItem.recordId,
            updatedAt: mItem.updatedAt,
          });
          if (mediaRes.uploaded) uploadedMediaCount++;
          pushedCount++;
        }
      }

      // Phase 1B: Flush queued record outbox batches via POST /sync (stripping inline base64 media)
      if (syncRecordOutbox.length > 0) {
        const chunks: SyncOutboxItem[][] = [];
        for (let i = 0; i < syncRecordOutbox.length; i += SYNC_BATCH_SIZE) {
          chunks.push(syncRecordOutbox.slice(i, i + SYNC_BATCH_SIZE));
        }

        const extractedSettingsAssets: Array<{assetKey: SettingsMediaKey; dataUrl: string}> = [];
        for (let i = 0; i < chunks.length; i++) {
          const rawChunk = chunks[i];
          const chunk = rawChunk.map((cItem) => {
            if (cItem.collection === 'settings' && cItem.recordId === 'school-settings') {
              const {sanitizedPayload, inlineAssets} = stripInlineMediaFromSettings(
                cItem.payload || snapshot.settings,
              );
              extractedSettingsAssets.push(...inlineAssets);
              return {...cItem, payload: sanitizedPayload};
            }
            return cItem;
          });
          for (const asset of extractedSettingsAssets.splice(0, extractedSettingsAssets.length)) {
            if (uploadedMediaKeysThisFlight.has(asset.assetKey)) continue;
            const mediaRes = await uploadMediaAssetBinary(
              base,
              config,
              asset.assetKey,
              asset.dataUrl,
              deviceId,
              WORKER_REQUEST_TIMEOUT_MS,
            );
            if (!mediaRes.ok) {
              return {
                ok: false,
                status: mediaRes.banned ? 'banned' : 'error',
                message: mediaRes.error || `Failed uploading ${asset.assetKey} to R2 media storage.`,
                pushedCount,
                uploadedMediaCount,
                pulledCount,
                newConflicts,
                banned: mediaRes.banned,
                banReason: mediaRes.banReason,
                flushedItems,
              };
            }
            uploadedMediaKeysThisFlight.add(asset.assetKey);
            if (mediaRes.uploaded) uploadedMediaCount++;
          }
          const res = await fetchWithTimeout(
            `${base}/sync`,
            {
              method: 'POST',
              headers,
              body: JSON.stringify({
                deviceId: snapshot.settings.deviceId,
                since: now,
                outbox: chunk,
              }),
            },
            WORKER_REQUEST_TIMEOUT_MS,
          );
          if (!res.ok) {
            const errInfo = await readHttpErrorInfo(res);
            return {
              ok: false,
              status: errInfo.banned ? 'banned' : 'error',
              message: errInfo.banned
                ? 'This device has been banned by the school Admin.'
                : `Sync server failed (${errInfo.detail}).`,
              pushedCount,
              uploadedMediaCount,
              pulledCount: 0,
              newConflicts: [],
              banned: errInfo.banned,
              banReason: errInfo.banReason,
              flushedItems,
            };
          }
          for (const flushed of rawChunk) {
            flushedItems.push({
              collection: flushed.collection,
              recordId: flushed.recordId,
              updatedAt: flushed.updatedAt,
            });
          }
          pushedCount += chunk.length;
        }
      }

      // Phase 1C: Flush queued salted login credentials via POST /credentials
      if (queuedCredItems.length > 0) {
        const credsToPush: SchoolCredential[] = [];
        const pushedCredMeta: SyncOutboxItem[] = [];
        for (const qItem of queuedCredItems) {
          if (qItem.payload && typeof qItem.payload === 'object') {
            credsToPush.push(qItem.payload as SchoolCredential);
            pushedCredMeta.push(qItem);
          } else {
            const match = snapshot.credentials.find((c) => c.accountId === qItem.recordId);
            if (match) {
              credsToPush.push(match);
              pushedCredMeta.push(qItem);
            }
          }
        }
        if (credsToPush.length > 0) {
          const credPush = await pushRemoteCredentials(config, credsToPush, deviceId, {
            timeoutMs: WORKER_REQUEST_TIMEOUT_MS,
          });
          if (!credPush.ok) {
            return {
              ok: false,
              status: credPush.banned ? 'banned' : 'error',
              message: credPush.message,
              pushedCount,
              uploadedMediaCount,
              pulledCount,
              newConflicts,
              banned: credPush.banned,
              banReason: credPush.banReason,
              flushedItems,
            };
          }
          for (const qItem of pushedCredMeta) {
            flushedItems.push({
              collection: qItem.collection,
              recordId: qItem.recordId,
              updatedAt: qItem.updatedAt,
            });
          }
          pushedCount += credPush.pushedCount;
        }
      }

      // Phase 2: Pull updated records via GET /sync without overwriting any remaining pending/paused syncOutbox rows
      // Exclude heavy historical archives (academicArchives, idCardSnaps) from routine 60s sync ticks
      const pullParams = new URLSearchParams();
      if (!snapshot.settings.isPureDemoSeed && config.lastSyncedAt && !includeArchives) {
        pullParams.set('since', config.lastSyncedAt);
      }
      if (!includeArchives) {
        pullParams.set('exclude', 'academicArchives,idCardSnaps');
      }
      const pullSince = pullParams.toString() ? `?${pullParams.toString()}` : '';
      const pullRes = await fetchWithTimeout(
        `${base}/sync${pullSince}`,
        {
          method: 'GET',
          headers: {
            ...headers,
            'Cache-Control': 'no-store',
          },
          cache: 'no-store',
        },
        WORKER_REQUEST_TIMEOUT_MS,
      );
      if (!pullRes.ok) {
        const errInfo = await readHttpErrorInfo(pullRes);
        return {
          ok: false,
          status: errInfo.banned ? 'banned' : 'error',
          message: errInfo.banned
            ? 'This device has been banned by the school Admin.'
            : `Cloud pull failed (${errInfo.detail}).`,
          pushedCount,
          uploadedMediaCount,
          pulledCount: 0,
          newConflicts: [],
          banned: errInfo.banned,
          banReason: errInfo.banReason,
          flushedItems,
        };
      }
      const remote = (await pullRes.json()) as Partial<SchoolDatabaseSnapshot> & {
        syncedAt?: string;
      };

      const flushedVersionMap = new Map<string, string>();
      for (const fItem of flushedItems) {
        flushedVersionMap.set(`${fItem.collection}:${fItem.recordId}`, fItem.updatedAt);
      }
      const remainingOutbox = (snapshot.syncOutbox || []).filter((item) => {
        const key = `${item.collection}:${item.recordId}`;
        const flushedAt = flushedVersionMap.get(key);
        if (!flushedAt) return true;
        if (item.autoSyncPaused) return true;
        return item.updatedAt !== flushedAt;
      });
      const snapshotForMerge: SchoolDatabaseSnapshot = {
        ...snapshot,
        syncOutbox: remainingOutbox,
      };

      const merged = mergeRemoteCollections(snapshotForMerge, remote, {
        adoptRemoteIfPureDemo: Boolean(snapshotForMerge.settings.isPureDemoSeed),
        skipArchives: !includeArchives,
      });
      patch = merged.patch;
      pulledCount = merged.pulledCount;
      newConflicts.push(...merged.newConflicts);

      // Hydrate any missing R2 media assets (school seals + student/teacher portraits)
      const mediaPull = await hydrateRemoteMediaFromR2(
        base,
        config,
        snapshotForMerge,
        patch,
        deviceId,
      );
      patch = mediaPull.patch;
      pulledCount += mediaPull.downloadedCount;

      if (includeCredentials) {
        const credPull = await pullRemoteCredentials(
          config,
          deviceId,
          WORKER_REQUEST_TIMEOUT_MS,
        );
        if (!credPull.ok) {
          return {
            ok: false,
            status: 'error',
            message: credPull.message,
            pushedCount,
            uploadedMediaCount,
            pulledCount,
            newConflicts,
            mergedSnapshotPatch: patch,
            remoteRecordsSnapshot: remote,
            flushedItems,
          };
        }
        if (credPull.credentials.length > 0) {
          patch.credentials = mergeCredentials(
            snapshot.credentials,
            credPull.credentials,
          );
          remote.credentials = credPull.credentials;
        }
      }

      return {
        ok: true,
        status: 'synced',
        message: `Synced ${new Date(now).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'})}`,
        pushedCount,
        uploadedMediaCount,
        pulledCount,
        newConflicts,
        mergedSnapshotPatch: patch,
        remoteRecordsSnapshot: remote,
        syncedAt: now,
        flushedItems,
      };
    } else if (config.provider === 'supabase') {
      const res = await fetchWithTimeout(`${base}/rest/v1/school_sync_events`, {
        method: 'POST',
        headers: {...headers, Prefer: 'resolution=merge-duplicates'},
        body: JSON.stringify(
          outbox.map((item) => ({
            id: item.id,
            collection: item.collection,
            record_id: item.recordId,
            op: item.op,
            payload: item.payload ?? null,
            updated_at: item.updatedAt,
            deleted_at: item.deletedAt ?? null,
            device_id: item.deviceId,
          })),
        ),
      });
      if (!res.ok && outbox.length > 0) {
        const detail = await readHttpErrorDetail(res);
        return {
          ok: false,
          status: 'error',
          message: `Supabase sync failed (${detail}).`,
          pushedCount: 0,
          uploadedMediaCount: 0,
          pulledCount: 0,
          newConflicts: [],
        };
      }
      pushedCount = outbox.length;
      if (includeCredentials) {
        const credPull = await pullRemoteCredentials(config);
        if (credPull.ok && credPull.credentials.length > 0) {
          patch.credentials = mergeCredentials(
            snapshot.credentials,
            credPull.credentials,
          );
        }
      }
    } else if (config.provider === 'firebase') {
      const keyQuery = config.publicKey
        ? `?auth=${encodeURIComponent(config.publicKey)}`
        : '';
      const res = await fetchWithTimeout(`${base}/sync_batches/${Date.now()}.json${keyQuery}`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          deviceId: snapshot.settings.deviceId,
          pushedAt: now,
          outbox,
        }),
      });
      if (!res.ok) {
        const detail = await readHttpErrorDetail(res);
        return {
          ok: false,
          status: 'error',
          message: `Firebase sync failed (${detail}).`,
          pushedCount: 0,
          uploadedMediaCount: 0,
          pulledCount: 0,
          newConflicts: [],
        };
      }
      pushedCount = outbox.length;
      if (includeCredentials) {
        const credPull = await pullRemoteCredentials(config);
        if (credPull.ok && credPull.credentials.length > 0) {
          patch.credentials = mergeCredentials(
            snapshot.credentials,
            credPull.credentials,
          );
        }
      }
    }

    return {
      ok: true,
      status: 'synced',
      message: `Synced ${new Date(now).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'})}`,
      pushedCount,
      uploadedMediaCount,
      pulledCount,
      newConflicts,
      mergedSnapshotPatch: patch,
      syncedAt: now,
      flushedItems,
    };
  } catch (err) {
    return {
      ok: false,
      status: 'error',
      message: formatSyncNetworkError(err, 'Unable to reach sync endpoint.'),
      pushedCount: 0,
      uploadedMediaCount: 0,
      pulledCount: 0,
      newConflicts: [],
      flushedItems,
    };
  }
}

export function mergeCredentials(
  local: SchoolCredential[],
  remote: SchoolCredential[],
): SchoolCredential[] {
  const map = new Map<string, SchoolCredential>();
  const idByNormalizedUsername = new Map<string, string>();

  const register = (cred: SchoolCredential) => {
    map.set(cred.accountId, cred);
    if (cred.username) {
      idByNormalizedUsername.set(cred.username.trim().toLowerCase(), cred.accountId);
    }
  };

  for (const c of local) {
    if (c?.accountId) register(c);
  }
  for (const r of remote) {
    if (!r?.accountId) continue;
    const normUser = (r.username || '').trim().toLowerCase();
    const matchedId = map.has(r.accountId)
      ? r.accountId
      : idByNormalizedUsername.get(normUser);
    const existing = matchedId ? map.get(matchedId) : undefined;
    const remoteTs = Math.max(
      Date.parse(r.updatedAt || '0') || 0,
      Date.parse(r.passwordUpdatedAt || '0') || 0,
    );
    const localTs = existing
      ? Math.max(
          Date.parse(existing.updatedAt || '0') || 0,
          Date.parse(existing.passwordUpdatedAt || '0') || 0,
        )
      : 0;
    const remotePwdTs = Date.parse(r.passwordUpdatedAt || '0') || 0;
    const localPwdTs = existing ? Date.parse(existing.passwordUpdatedAt || '0') || 0 : 0;
    const rawRemoteIter = Number(r.iterations);
    const resolvedRemoteIter =
      Number.isFinite(rawRemoteIter) && rawRemoteIter >= 10000
        ? Math.floor(rawRemoteIter)
        : existing &&
            r.passwordHash === existing.passwordHash &&
            r.passwordSalt === existing.passwordSalt &&
            typeof existing.iterations === 'number' &&
            existing.iterations >= 10000
          ? existing.iterations
          : undefined;

    if (!existing) {
      register({
        ...r,
        username: normUser,
        ...(resolvedRemoteIter ? {iterations: resolvedRemoteIter} : {}),
        ...(r.role === 'Teacher'
          ? {
              canEnrollStudents: Boolean(
                r.canEnrollStudents ??
                  (r as unknown as {can_enroll_students?: number | boolean}).can_enroll_students,
              ),
            }
          : {}),
      });
    } else if (localPwdTs > remotePwdTs) {
      // Preserve newer local password reset verifier & iterations while accepting newer non-password status if remote is newer
      if (remoteTs > localTs) {
        register({
          ...r,
          accountId: existing.accountId,
          username: normUser || existing.username.trim().toLowerCase(),
          passwordSalt: existing.passwordSalt,
          passwordHash: existing.passwordHash,
          ...(typeof existing.iterations === 'number' && existing.iterations >= 10000
            ? {iterations: existing.iterations}
            : {}),
          passwordUpdatedAt: existing.passwordUpdatedAt,
          sessionEpoch: Math.max(
            Number(existing.sessionEpoch || 1),
            Number(r.sessionEpoch || 1),
          ),
          ...(r.role === 'Teacher'
            ? {
                canEnrollStudents: Boolean(
                  r.canEnrollStudents ??
                    (r as unknown as {can_enroll_students?: number | boolean}).can_enroll_students,
                ),
              }
            : {}),
        });
      }
    } else if (remoteTs >= localTs) {
      if (matchedId && matchedId !== r.accountId) {
        map.delete(matchedId);
      }
      register({
        ...r,
        username: normUser,
        ...(resolvedRemoteIter ? {iterations: resolvedRemoteIter} : {}),
        ...(r.role === 'Teacher'
          ? {
              canEnrollStudents: Boolean(
                r.canEnrollStudents ??
                  (r as unknown as {can_enroll_students?: number | boolean}).can_enroll_students,
              ),
            }
          : {}),
      });
    }
  }
  return Array.from(map.values());
}

export async function sendDeviceHeartbeat(
  config: CloudSyncConfig,
  payload: {
    deviceId: string;
    accountId: string;
    username: string;
    role: UserRole;
    deviceLabel?: string;
    event: 'signin' | 'unlock' | 'sync';
  },
): Promise<DeviceHeartbeatResult> {
  if (!navigator.onLine) {
    return {ok: false, status: 'offline'};
  }
  const base = normalizeEndpoint(config.endpointUrl);
  if (!config.enabled || config.provider !== 'cloudflare-worker' || !base) {
    return {ok: false, status: 'unconfigured'};
  }
  try {
    const res = await fetchWithTimeout(`${base}/devices/heartbeat`, {
      method: 'POST',
      headers: buildAuthHeaders(config, payload.deviceId),
      body: JSON.stringify({
        deviceId: payload.deviceId,
        accountId: payload.accountId,
        username: payload.username,
        role: payload.role,
        deviceLabel: payload.deviceLabel || getDefaultDeviceLabel(),
        platformSummary: getDevicePlatformSummary(),
        event: payload.event,
        appVersion: APP_VERSION,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      status?: DeviceSessionStatus;
      sessionEpoch?: number;
      banReason?: string | null;
      error?: string;
    };
    if (res.status === 403 || data.status === 'banned') {
      return {
        ok: false,
        status: 'banned',
        sessionEpoch: data.sessionEpoch,
        banReason: data.banReason ?? null,
        message: data.error || 'This device has been banned by the school Admin.',
      };
    }
    if (!res.ok) {
      return {
        ok: false,
        status: 'error',
        message: data.error || `Heartbeat failed (HTTP ${res.status}).`,
      };
    }
    return {
      ok: true,
      status: data.status || 'active',
      sessionEpoch: typeof data.sessionEpoch === 'number' ? data.sessionEpoch : 1,
      banReason: data.banReason ?? null,
    };
  } catch (err) {
    return {
      ok: false,
      status: 'error',
      message: formatSyncNetworkError(err, 'Unable to reach device heartbeat endpoint.'),
    };
  }
}

export async function fetchConnectedDevices(
  config: CloudSyncConfig,
  deviceId?: string,
): Promise<{
  ok: boolean;
  activeCount: number;
  loggedOutCount: number;
  bannedCount: number;
  devices: DeviceSessionRecord[];
  message?: string;
}> {
  if (!navigator.onLine) {
    return {
      ok: false,
      activeCount: 0,
      loggedOutCount: 0,
      bannedCount: 0,
      devices: [],
      message: 'Offline — Connect to load connected devices.',
    };
  }
  const base = normalizeEndpoint(config.endpointUrl);
  if (!config.enabled || config.provider !== 'cloudflare-worker' || !base) {
    return {
      ok: false,
      activeCount: 0,
      loggedOutCount: 0,
      bannedCount: 0,
      devices: [],
      message: 'Configure Cloudflare Worker cloud sync to view connected devices.',
    };
  }
  try {
    const res = await fetchWithTimeout(`${base}/devices`, {
      method: 'GET',
      headers: buildAuthHeaders(config, deviceId),
    });
    if (!res.ok) {
      const detail = await readHttpErrorDetail(res);
      return {
        ok: false,
        activeCount: 0,
        loggedOutCount: 0,
        bannedCount: 0,
        devices: [],
        message: `Failed loading connected devices (${detail}).`,
      };
    }
    const data = (await res.json()) as DevicesOverviewResponse;
    return {
      ok: true,
      activeCount: Number(data.activeCount || 0),
      loggedOutCount: Number(data.loggedOutCount || 0),
      bannedCount: Number(data.bannedCount || 0),
      devices: Array.isArray(data.devices) ? data.devices : [],
    };
  } catch (err) {
    return {
      ok: false,
      activeCount: 0,
      loggedOutCount: 0,
      bannedCount: 0,
      devices: [],
      message: formatSyncNetworkError(err, 'Network error loading devices.'),
    };
  }
}

export async function manageConnectedDevice(
  config: CloudSyncConfig,
  payload: {
    action: DeviceManageAction;
    deviceId?: string;
    excludeDeviceId?: string;
    banReason?: string;
    deviceLabel?: string;
  },
  actorDeviceId?: string,
): Promise<{
  ok: boolean;
  overview?: DevicesOverviewResponse;
  message: string;
}> {
  if (!navigator.onLine) {
    return {ok: false, message: 'Offline — Connect to manage cloud devices.'};
  }
  const base = normalizeEndpoint(config.endpointUrl);
  if (!config.enabled || config.provider !== 'cloudflare-worker' || !base) {
    return {ok: false, message: 'Cloudflare Worker sync is not configured.'};
  }
  try {
    const res = await fetchWithTimeout(`${base}/devices/manage`, {
      method: 'POST',
      headers: buildAuthHeaders(config, actorDeviceId),
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const detail = await readHttpErrorDetail(res);
      return {ok: false, message: `Device action failed (${detail}).`};
    }
    const data = (await res.json()) as DevicesOverviewResponse;
    return {
      ok: true,
      overview: data,
      message: 'Device status updated.',
    };
  } catch (err) {
    return {
      ok: false,
      message: formatSyncNetworkError(err, 'Network error updating device.'),
    };
  }
}

export interface CloudPurgeResult {
  ok: boolean;
  purgedD1Rows: number;
  purgedMediaKeys: number;
  purgedAt: string;
  banned?: boolean;
  banReason?: string | null;
  message: string;
}

export async function purgeCloudDemoData(
  config: CloudSyncConfig,
  deviceId?: string,
): Promise<CloudPurgeResult> {
  if (!navigator.onLine) {
    return {
      ok: false,
      purgedD1Rows: 0,
      purgedMediaKeys: 0,
      purgedAt: '',
      message: 'Device is offline. Connect to the internet to purge cloud & local test data together.',
    };
  }
  const base = normalizeEndpoint(config.endpointUrl);
  if (!config.enabled || config.provider !== 'cloudflare-worker' || !base) {
    return {
      ok: false,
      purgedD1Rows: 0,
      purgedMediaKeys: 0,
      purgedAt: '',
      message: 'Cloudflare Worker sync is not configured.',
    };
  }
  try {
    const res = await fetchWithTimeout(`${base}/admin/purge-demo`, {
      method: 'POST',
      headers: buildAuthHeaders(config, deviceId),
      body: JSON.stringify({deviceId}),
    });
    if (!res.ok) {
      const errInfo = await readHttpErrorInfo(res);
      return {
        ok: false,
        purgedD1Rows: 0,
        purgedMediaKeys: 0,
        purgedAt: '',
        banned: errInfo.banned,
        banReason: errInfo.banReason,
        message: errInfo.banned
          ? 'This device has been banned by the school Admin.'
          : `Cloud demo purge failed (${errInfo.detail}).`,
      };
    }
    const data = (await res.json()) as {
      ok?: boolean;
      purgedD1Rows?: number;
      purgedMediaKeys?: number;
      purgedAt?: string;
    };
    const purgedAt = data.purgedAt || new Date().toISOString();
    return {
      ok: Boolean(data.ok ?? true),
      purgedD1Rows: Number(data.purgedD1Rows ?? 0),
      purgedMediaKeys: Number(data.purgedMediaKeys ?? 0),
      purgedAt,
      message: 'Cleared local & cloud test data • Ready for real enrollment',
    };
  } catch (err) {
    return {
      ok: false,
      purgedD1Rows: 0,
      purgedMediaKeys: 0,
      purgedAt: '',
      message: formatSyncNetworkError(err, 'Network error purging cloud test data.'),
    };
  }
}

export async function pushSanitizedSettingsRecord(
  snapshot: SchoolDatabaseSnapshot,
): Promise<void> {
  const config = snapshot.settings.cloudSync;
  const base = normalizeEndpoint(config.endpointUrl);
  if (
    !navigator.onLine ||
    !config.enabled ||
    config.provider !== 'cloudflare-worker' ||
    !base
  ) {
    return;
  }
  const now = snapshot.settings.demoDataPurgedAt || new Date().toISOString();
  const {sanitizedPayload: sanitizedSettings} = stripInlineMediaFromSettings(
    snapshot.settings,
  );
  try {
    await fetchWithTimeout(`${base}/sync`, {
      method: 'POST',
      headers: buildAuthHeaders(config, snapshot.settings.deviceId),
      body: JSON.stringify({
        deviceId: snapshot.settings.deviceId,
        since: now,
        outbox: [
          {
            id: 'settings:school-settings',
            collection: 'settings',
            recordId: 'school-settings',
            op: 'upsert',
            payload: sanitizedSettings,
            updatedAt: now,
            deviceId: snapshot.settings.deviceId,
          },
        ],
      }),
    });
  } catch {
    // non-fatal: local & D1 purge already succeeded
  }
}

export async function fetchStudentTrackData(
  endpointUrl: string,
  enrollmentCode: string,
  password: string,
): Promise<{
  ok: boolean;
  student?: StudentTrackData;
  message: string;
  networkError?: boolean;
}> {
  const base = normalizeEndpoint(endpointUrl);
  const code = enrollmentCode.trim();
  if (!code || !password) {
    return {ok: false, message: 'Invalid credentials.'};
  }
  if (!base || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    return {ok: false, networkError: true, message: 'Unable to verify right now. Please try again online.'};
  }
  try {
    const res = await fetchWithTimeout(
      `${base}/student/track`,
      {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({enrollmentCode: code, password}),
      },
      10_000,
    );
    if (!res.ok) {
      return {ok: false, message: 'Invalid credentials.'};
    }
    const json = (await res.json()) as {ok?: boolean; student?: StudentTrackData};
    if (!json?.ok || !json.student?.id) {
      return {ok: false, message: 'Invalid credentials.'};
    }
    return {ok: true, student: json.student, message: 'Verified.'};
  } catch {
    return {
      ok: false,
      networkError: true,
      message: 'Unable to verify right now. Check your connection and try again.',
    };
  }
}

/**
 * Builds a strictly sanitized single-student tracking view strictly after credential verification.
 * Excludes classmates, rankings, teachers, FIN, FAN, phone, address, mother/guardian names, and secrets.
 */
export function buildLocalStudentTrackData(
  snapshot: SchoolDatabaseSnapshot,
  studentId: string,
): StudentTrackData | null {
  const targetId = studentId.trim().toUpperCase();
  const student = snapshot.students.find(
    (s) => !s.deletedAt && s.id.trim().toUpperCase() === targetId,
  );
  if (!student) return null;

  const academicYear = snapshot.settings.academicYear || student.academicYear;
  const activeSemester = snapshot.settings.activeSemester === 'S2' ? 'S2' : 'S1';
  const defaultPassMark =
    typeof snapshot.settings.passMark === 'number' && Number.isFinite(snapshot.settings.passMark)
      ? snapshot.settings.passMark
      : 50;

  const showDetailedMarks = snapshot.settings.showDetailedStudentMarks === true;
  const subjectMap = new Map<
    string,
    {name: string; code: string; passThreshold: number; weights: {continuous: number; midterm: number; finalExam: number}}
  >();
  for (const sub of snapshot.subjects) {
    if (sub.status === 'archived') continue;
    subjectMap.set(sub.id, {
      name: sub.name,
      code: sub.code,
      passThreshold:
        typeof sub.passThreshold === 'number' && Number.isFinite(sub.passThreshold)
          ? sub.passThreshold
          : defaultPassMark,
      weights: sub.assessmentWeights || {continuous: 40, midterm: 20, finalExam: 40},
    });
  }

  const folder = snapshot.classFolders.find((f) => f.id === student.folderId);
  const folderLabel = folder?.label || `Grade ${student.grade}${student.section}`;

  const buildSemester = (sem: 'S1' | 'S2') => {
    const subjects: StudentTrackSubjectMark[] = snapshot.marks
      .filter(
        (m) =>
          !m.deletedAt &&
          m.studentId === student.id &&
          m.academicYear === academicYear &&
          m.semester === sem,
      )
      .map((m) => {
        const meta = subjectMap.get(m.subjectId);
        const passThreshold = meta?.passThreshold ?? defaultPassMark;
        const total = Number(m.total ?? m.continuous + m.midterm + m.finalExam);
        const absentSkip = Boolean(m.absentSkip);
        if (!showDetailedMarks) {
          return {
            subjectId: m.subjectId,
            subjectName: meta?.name || m.subjectId,
            subjectCode: meta?.code || '',
            total,
            absentSkip,
            passThreshold,
            passed: !absentSkip && total >= passThreshold,
          };
        }
        const weights = meta?.weights || {continuous: 40, midterm: 20, finalExam: 40};
        const components =
          Array.isArray(m.components) && m.components.length > 0
            ? m.components
            : [
                {label: 'Continuous Assessment', score: Number(m.continuous ?? 0), maxWeight: weights.continuous},
                {label: 'Midterm Exam', score: Number(m.midterm ?? 0), maxWeight: weights.midterm},
                {label: 'Final Exam', score: Number(m.finalExam ?? 0), maxWeight: weights.finalExam},
              ];
        return {
          subjectId: m.subjectId,
          subjectName: meta?.name || m.subjectId,
          subjectCode: meta?.code || '',
          continuous: Number(m.continuous ?? 0),
          midterm: Number(m.midterm ?? 0),
          finalExam: Number(m.finalExam ?? 0),
          components,
          total,
          absentSkip,
          passThreshold,
          passed: !absentSkip && total >= passThreshold,
        };
      })
      .sort((a, b) => a.subjectName.localeCompare(b.subjectName));

    const graded = subjects.filter((s) => !s.absentSkip);
    const average =
      graded.length > 0
        ? Math.round((graded.reduce((sum, s) => sum + s.total, 0) / graded.length) * 10) / 10
        : 0;
    return {subjects, average};
  };

  const s1 = buildSemester('S1');
  const s2 = buildSemester('S2');
  const active = activeSemester === 'S2' ? s2 : s1;
  const yearlyAverage =
    s1.subjects.length > 0 && s2.subjects.length > 0
      ? Math.round(((s1.average + s2.average) / 2) * 10) / 10
      : active.average;

  const hasActive = active.subjects.some((s) => !s.absentSkip);
  const promotionStatus = !hasActive
    ? 'Pending'
    : active.average >= defaultPassMark &&
        active.subjects.filter((s) => !s.absentSkip).every((s) => s.passed)
      ? 'Passing'
      : 'Needs Improvement';

  // Build sanitized multi-year history from student.schoolYearHistory + historical local marks
  const yearHistoryMap = new Map<
    string,
    NonNullable<StudentTrackData['yearHistory']>[number]
  >();
  if (student.schoolYearHistory) {
    Object.values(student.schoolYearHistory).forEach((entry) => {
      if (!entry || !entry.yearEc || entry.yearEc === academicYear) return;
      const subjects = Object.entries(entry.subjectTotals || {})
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
      yearHistoryMap.set(entry.yearEc, {
        yearEc: entry.yearEc,
        grade: entry.grade,
        section: entry.section,
        stream: entry.stream,
        folderLabel: entry.section ? `Grade ${entry.grade}${entry.section}` : `Grade ${entry.grade}`,
        s1Average: Number(entry.s1Average ?? 0),
        s2Average: Number(entry.s2Average ?? 0),
        yearlyAverage: Number(entry.yearlyAverage ?? 0),
        decision: entry.decision || 'Promoted',
        subjects,
        isLegacyArchive: entry.isLegacyArchive,
      });
    });
  }

  const histByYear = new Map<string, typeof snapshot.marks>();
  for (const m of snapshot.marks) {
    if (m.deletedAt || m.studentId !== student.id) continue;
    if (!m.academicYear || m.academicYear === academicYear) continue;
    const list = histByYear.get(m.academicYear) || [];
    list.push(m);
    histByYear.set(m.academicYear, list);
  }
  histByYear.forEach((mList, mYear) => {
    const bySub = new Map<string, {s1: number | null; s2: number | null}>();
    mList.forEach((m) => {
      if (m.absentSkip) return;
      const total = Number(m.total ?? m.continuous + m.midterm + m.finalExam);
      const cur = bySub.get(m.subjectId) || {s1: null, s2: null};
      if (m.semester === 'S2') cur.s2 = total;
      else cur.s1 = total;
      bySub.set(m.subjectId, cur);
    });
    if (bySub.size > 0) {
      const enriched = Array.from(bySub.entries())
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
      const s1Vals = enriched.map((s) => s.s1Total).filter((v): v is number => v !== null);
      const s2Vals = enriched.map((s) => s.s2Total).filter((v): v is number => v !== null);
      const yVals = enriched.map((s) => s.yearlyTotal);
      const s1Avg = s1Vals.length ? Math.round((s1Vals.reduce((a, b) => a + b, 0) / s1Vals.length) * 10) / 10 : 0;
      const s2Avg = s2Vals.length ? Math.round((s2Vals.reduce((a, b) => a + b, 0) / s2Vals.length) * 10) / 10 : 0;
      const yAvg = yVals.length ? Math.round((yVals.reduce((a, b) => a + b, 0) / yVals.length) * 10) / 10 : 0;
      const existing = yearHistoryMap.get(mYear);
      if (existing) {
        existing.subjects = enriched;
        if (!existing.s1Average && s1Avg) existing.s1Average = s1Avg;
        if (!existing.s2Average && s2Avg) existing.s2Average = s2Avg;
        if (!existing.yearlyAverage && yAvg) existing.yearlyAverage = yAvg;
      } else {
        yearHistoryMap.set(mYear, {
          yearEc: mYear,
          grade: student.grade,
          section: student.section,
          stream: student.stream,
          folderLabel: `${mYear} E.C.`,
          s1Average: s1Avg,
          s2Average: s2Avg,
          yearlyAverage: yAvg,
          decision: yAvg >= defaultPassMark ? 'Promoted' : 'Repeating',
          subjects: enriched,
        });
      }
    }
  });
  const yearHistory = Array.from(yearHistoryMap.values()).sort((a, b) =>
    b.yearEc.localeCompare(a.yearEc),
  );

  return {
    id: student.id,
    fullName: student.fullName,
    gender: student.gender,
    rollNumber: student.rollNumber,
    grade: student.grade,
    section: student.section,
    stream: student.stream,
    folderId: student.folderId,
    folderLabel,
    academicYear,
    activeSemester,
    registrationStatus: student.registrationStatus,
    cardStatus: student.cardStatus,
    cardVersion: student.cardVersion ?? 1,
    cardIssuedAt: student.cardIssuedAt,
    cardValidUntil: student.cardValidUntil,
    identityPhotoStamped: student.identityPhotoStamped,
    identityPhotoRaw: student.identityPhotoRaw,
    schoolName: snapshot.settings.schoolName,
    locationLine: snapshot.settings.locationLine,
    regionLine: snapshot.settings.regionLine,
    schoolPhone: snapshot.settings.schoolPhone,
    directorName: snapshot.settings.directorName,
    directorTitle: snapshot.settings.directorTitle,
    schoolLogo: snapshot.settings.media?.schoolLogo,
    schoolStamp: snapshot.settings.media?.schoolStamp,
    directorStamp: snapshot.settings.media?.directorStamp,
    directorSignature: snapshot.settings.media?.directorSignature,
    passMark: defaultPassMark,
    showDetailedStudentMarks: showDetailedMarks,
    subjects: active.subjects,
    s1Subjects: s1.subjects,
    s2Subjects: s2.subjects,
    s1Average: s1.average,
    s2Average: s2.average,
    semesterAverage: active.average,
    yearlyAverage,
    promotionStatus,
    yearHistory,
    sectionMaterials: [],
    adminNotices: [],
  };
}

export type PasswordResetChannel = 'GMAIL' | 'TELEGRAM' | 'WHATSAPP';

export interface RequestCloudPasswordResetPayload {
  username: string;
  recoveryPin: string;
  phoneNumber?: string;
  email?: string;
  channel: PasswordResetChannel;
  challengeNonce: string;
  turnstileToken?: string;
}

export interface RequestCloudPasswordResetResult {
  ok: boolean;
  delivery?: PasswordResetChannel;
  whatsappUrl?: string;
  maskedEmail?: string;
  expiresInSec?: number;
  resendCooldownSec?: number;
  retryAfterSec?: number;
  code?: string;
  error?: string;
}

export async function requestCloudPasswordReset(
  endpointUrl: string,
  payload: RequestCloudPasswordResetPayload,
): Promise<RequestCloudPasswordResetResult> {
  const endpoint = normalizeEndpoint(endpointUrl);
  if (!endpoint) {
    return {ok: false, error: 'School cloud endpoint is not configured.'};
  }
  try {
    const res = await fetch(`${endpoint}/public/auth/request-password-reset`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => ({}))) as RequestCloudPasswordResetResult;
    if (!res.ok || !data?.ok) {
      return {
        ok: false,
        code: data?.code,
        retryAfterSec:
          typeof data?.retryAfterSec === 'number'
            ? data.retryAfterSec
            : res.status === 429
              ? Number(res.headers.get('Retry-After') || 0) || undefined
              : undefined,
        error: data?.error || `Password reset request failed (HTTP ${res.status}).`,
      };
    }
    return {
      ok: true,
      delivery: data.delivery,
      whatsappUrl: data.whatsappUrl,
      maskedEmail: data.maskedEmail,
      expiresInSec: data.expiresInSec ?? 120,
      resendCooldownSec: data.resendCooldownSec ?? 300,
    };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : 'Could not reach the school cloud. Check your internet connection.',
    };
  }
}

export interface ConfirmCloudPasswordResetPayload {
  resetToken: string;
  recoveryPin: string;
  newPassword: string;
  challengeNonce: string;
}

export interface ConfirmCloudPasswordResetResult {
  ok: boolean;
  sessionEpoch?: number;
  message?: string;
  error?: string;
}

export async function confirmCloudPasswordReset(
  endpointUrl: string,
  payload: ConfirmCloudPasswordResetPayload,
): Promise<ConfirmCloudPasswordResetResult> {
  const endpoint = normalizeEndpoint(endpointUrl);
  if (!endpoint) {
    return {ok: false, error: 'School cloud endpoint is not configured.'};
  }
  try {
    const res = await fetch(`${endpoint}/public/auth/confirm-password-reset`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => ({}))) as ConfirmCloudPasswordResetResult;
    if (!res.ok || !data?.ok) {
      return {
        ok: false,
        error: data?.error || `Password reset failed (HTTP ${res.status}).`,
      };
    }
    return {
      ok: true,
      sessionEpoch: data.sessionEpoch,
      message:
        data.message ||
        'Password reset successfully. Sign in with your new password.',
    };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : 'Could not reach the school cloud. Check your internet connection.',
    };
  }
}


