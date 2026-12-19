import type {
  CloudSyncConfig,
  DeviceManageAction,
  DeviceSessionRecord,
  DeviceSessionStatus,
  DevicesOverviewResponse,
  SchoolCredential,
  SchoolDatabaseSnapshot,
  StudentRecord,
  SyncConflict,
  SyncOutboxItem,
  TeacherRecord,
  UserRole,
} from '../types/school';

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
  syncedAt?: string;
  banned?: boolean;
  banReason?: string | null;
}

export interface DeviceHeartbeatResult {
  ok: boolean;
  status: DeviceSessionStatus | 'offline' | 'unconfigured' | 'error';
  sessionEpoch?: number;
  banReason?: string | null;
  message?: string;
}

const SYNC_BATCH_SIZE = 50;
export const APP_VERSION = '2.0.0';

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
  const sanitizedSettings = {
    ...snapshot.settings,
    cloudSync: {
      ...snapshot.settings.cloudSync,
      publicKey: '',
    },
  };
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
    'schoolLogo' | 'schoolStamp' | 'directorStamp' | 'directorSignature'
  >> = ['schoolLogo', 'schoolStamp', 'directorStamp', 'directorSignature'];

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
      const res = await fetch(source);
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

async function uploadMediaAssetBinary(
  base: string,
  config: CloudSyncConfig,
  assetKey: string,
  source: string,
  deviceId?: string,
): Promise<{ok: boolean; uploaded: boolean; banned?: boolean; banReason?: string | null; error?: string}> {
  const resolved = await resolveImageBinary(source);
  if (!resolved) {
    return {ok: true, uploaded: false};
  }

  const res = await fetch(`${base}/media/${encodeURIComponent(assetKey)}`, {
    method: 'PUT',
    headers: {
      ...buildRawAuthHeaders(config, deviceId),
      'Content-Type': resolved.contentType,
    },
    body: resolved.blob,
  });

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

export async function pushRemoteCredentials(
  config: CloudSyncConfig,
  credentials: SchoolCredential[],
  deviceId?: string,
): Promise<{ok: boolean; pushedCount: number; banned?: boolean; banReason?: string | null; message: string}> {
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
  const safeCredentials: SchoolCredential[] = credentials
    .filter((c) => c && c.accountId && c.username && c.passwordSalt && c.passwordHash)
    .map((c) => ({
      accountId: c.accountId,
      username: c.username,
      displayName: c.displayName,
      role: c.role,
      ...(c.teacherId ? {teacherId: c.teacherId} : {}),
      passwordSalt: c.passwordSalt,
      passwordHash: c.passwordHash,
      recoveryPinHash: c.recoveryPinHash,
      passwordUpdatedAt: c.passwordUpdatedAt,
      deviceId: c.deviceId,
      updatedAt: c.updatedAt,
      ...(c.deletedAt ? {deletedAt: c.deletedAt} : {}),
    }));

  if (safeCredentials.length === 0) {
    return {ok: true, pushedCount: 0, message: 'No credential verifiers to upload.'};
  }

  try {
    const headers = buildAuthHeaders(config, deviceId);
    if (config.provider === 'cloudflare-worker') {
      const res = await fetch(`${base}/credentials`, {
        method: 'POST',
        headers,
        body: JSON.stringify({credentials: safeCredentials}),
      });
      if (!res.ok) {
        const errInfo = await readHttpErrorInfo(res);
        return {
          ok: false,
          pushedCount: 0,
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
        message: `Uploaded ${safeCredentials.length} salted credential verifier(s).`,
      };
    }

    if (config.provider === 'supabase') {
      const res = await fetch(`${base}/rest/v1/school_credentials`, {
        method: 'POST',
        headers: {...headers, Prefer: 'resolution=merge-duplicates'},
        body: JSON.stringify(
          safeCredentials.map((c) => ({
            account_id: c.accountId,
            username: c.username,
            display_name: c.displayName,
            role: c.role,
            teacher_id: c.teacherId ?? null,
            password_salt: c.passwordSalt,
            password_hash: c.passwordHash,
            recovery_pin_hash: c.recoveryPinHash,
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
    const res = await fetch(`${base}/school_credentials.json${keyQuery}`, {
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
      message: err instanceof Error ? err.message : 'Network error uploading credentials.',
    };
  }
}

export async function pullRemoteCredentials(
  config: CloudSyncConfig,
): Promise<{ok: boolean; credentials: SchoolCredential[]; message: string}> {
  if (!navigator.onLine) {
    return {ok: false, credentials: [], message: 'Offline — using local credentials.'};
  }
  const base = normalizeEndpoint(config.endpointUrl);
  if (!config.enabled || config.provider === 'none' || !base) {
    return {
      ok: false,
      credentials: [],
      message: 'Cloud sync is not configured yet.',
    };
  }

  try {
    const headers = buildAuthHeaders(config);
    let url = `${base}/credentials`;
    if (config.provider === 'supabase') {
      url = `${base}/rest/v1/school_credentials?select=*`;
    } else if (config.provider === 'firebase') {
      url = `${base}/school_credentials.json${config.publicKey ? `?auth=${encodeURIComponent(config.publicKey)}` : ''}`;
    }
    const res = await fetch(url, {method: 'GET', headers});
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
    const valid = list.filter(
      (c) => c && c.accountId && c.username && c.passwordSalt && c.passwordHash,
    );
    return {
      ok: true,
      credentials: valid,
      message: `Pulled ${valid.length} credential record(s).`,
    };
  } catch (err) {
    return {
      ok: false,
      credentials: [],
      message: err instanceof Error ? err.message : 'Network error pulling credentials.',
    };
  }
}

function mergeRemoteCollections(
  snapshot: SchoolDatabaseSnapshot,
  remote: Partial<SchoolDatabaseSnapshot> & {
    directorOffice?: SchoolDatabaseSnapshot['directorLogs'];
  },
): {
  patch: Partial<SchoolDatabaseSnapshot>;
  pulledCount: number;
  newConflicts: SyncConflict[];
} {
  let pulledCount = 0;
  const newConflicts: SyncConflict[] = [];
  const patch: Partial<SchoolDatabaseSnapshot> = {};

  if (Array.isArray(remote.students)) {
    let nextStudents = [...snapshot.students];
    for (const r of remote.students) {
      const merged = upsertPersonRecord(nextStudents, r, 'students');
      nextStudents = merged.nextList;
      if (merged.conflict) newConflicts.push(merged.conflict);
      pulledCount++;
    }
    patch.students = nextStudents;
  }

  if (Array.isArray(remote.teachers)) {
    let nextTeachers = [...snapshot.teachers];
    for (const r of remote.teachers) {
      const merged = upsertPersonRecord(nextTeachers, r, 'teachers');
      nextTeachers = merged.nextList;
      if (merged.conflict) newConflicts.push(merged.conflict);
      pulledCount++;
    }
    patch.teachers = nextTeachers;
  }

  if (Array.isArray(remote.classFolders) && remote.classFolders.length > 0) {
    const merged = mergeGenericRecordsById(snapshot.classFolders, remote.classFolders);
    if (merged.pulled > 0) patch.classFolders = merged.nextList;
    pulledCount += merged.pulled;
  }
  if (Array.isArray(remote.subjects) && remote.subjects.length > 0) {
    const merged = mergeGenericRecordsById(snapshot.subjects, remote.subjects);
    if (merged.pulled > 0) patch.subjects = merged.nextList;
    pulledCount += merged.pulled;
  }
  if (Array.isArray(remote.marks) && remote.marks.length > 0) {
    const merged = mergeGenericRecordsById(snapshot.marks, remote.marks);
    if (merged.pulled > 0) patch.marks = merged.nextList;
    pulledCount += merged.pulled;
  }
  if (Array.isArray(remote.attendance) && remote.attendance.length > 0) {
    const merged = mergeGenericRecordsById(snapshot.attendance, remote.attendance);
    if (merged.pulled > 0) patch.attendance = merged.nextList;
    pulledCount += merged.pulled;
  }
  if (Array.isArray(remote.timetable) && remote.timetable.length > 0) {
    const merged = mergeGenericRecordsById(snapshot.timetable, remote.timetable);
    if (merged.pulled > 0) patch.timetable = merged.nextList;
    pulledCount += merged.pulled;
  }
  const incomingDirector = [
    ...(Array.isArray(remote.directorLogs) ? remote.directorLogs : []),
    ...(Array.isArray(remote.directorOffice) ? remote.directorOffice : []),
  ];
  if (incomingDirector.length > 0) {
    const merged = mergeGenericRecordsById(snapshot.directorLogs, incomingDirector);
    if (merged.pulled > 0) patch.directorLogs = merged.nextList;
    pulledCount += merged.pulled;
  }

  return {patch, pulledCount, newConflicts};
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

  const allItems = buildFullSyncOutbox(snapshot);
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

        const res = await fetch(`${base}/sync`, {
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
      message: err instanceof Error ? err.message : 'Unable to upload data to cloud.',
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
): Promise<SyncResult> {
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

  try {
    if (config.provider === 'cloudflare-worker') {
      const chunks: SyncOutboxItem[][] = [];
      for (let i = 0; i < outbox.length; i += SYNC_BATCH_SIZE) {
        chunks.push(outbox.slice(i, i + SYNC_BATCH_SIZE));
      }
      if (chunks.length === 0) chunks.push([]);

      let remote: Partial<SchoolDatabaseSnapshot> = {};
      for (let i = 0; i < chunks.length; i++) {
        const chunk = chunks[i];
        const isLast = i === chunks.length - 1;
        const res = await fetch(`${base}/sync`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            deviceId: snapshot.settings.deviceId,
            since: isLast ? config.lastSyncedAt || null : now,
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
              : `Sync server failed (${errInfo.detail}).`,
            pushedCount,
            uploadedMediaCount: 0,
            pulledCount: 0,
            newConflicts: [],
            banned: errInfo.banned,
            banReason: errInfo.banReason,
          };
        }
        const json = (await res.json()) as Partial<SchoolDatabaseSnapshot>;
        if (isLast) remote = json;
        pushedCount += chunk.length;
      }

      const merged = mergeRemoteCollections(snapshot, remote);
      patch = merged.patch;
      pulledCount = merged.pulledCount;
      newConflicts.push(...merged.newConflicts);

      // Upload changed media assets when outbox contains media or settings media changed
      const hasMediaOutbox = outbox.some((item) => item.collection === 'media');
      if (hasMediaOutbox) {
        const mediaAssets = collectMediaAssets(snapshot);
        for (const asset of mediaAssets) {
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
              message: mediaRes.error || `Media upload failed (${asset.assetKey}).`,
              pushedCount,
              uploadedMediaCount,
              pulledCount,
              newConflicts,
              banned: mediaRes.banned,
              banReason: mediaRes.banReason,
            };
          }
          if (mediaRes.uploaded) uploadedMediaCount++;
        }
      }

      if (includeCredentials) {
        const credPull = await pullRemoteCredentials(config);
        if (!credPull.ok) {
          return {
            ok: false,
            status: 'error',
            message: credPull.message,
            pushedCount,
            uploadedMediaCount,
            pulledCount,
            newConflicts,
          };
        }
        if (credPull.credentials.length > 0) {
          patch.credentials = mergeCredentials(
            snapshot.credentials,
            credPull.credentials,
          );
        }
      }
    } else if (config.provider === 'supabase') {
      const res = await fetch(`${base}/rest/v1/school_sync_events`, {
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
      const res = await fetch(`${base}/sync_batches/${Date.now()}.json${keyQuery}`, {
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
      message: `Up to date • Synced ${new Date(now).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'})}`,
      pushedCount,
      uploadedMediaCount,
      pulledCount,
      newConflicts,
      mergedSnapshotPatch: patch,
      syncedAt: now,
    };
  } catch (err) {
    return {
      ok: false,
      status: 'error',
      message: err instanceof Error ? err.message : 'Unable to reach sync endpoint.',
      pushedCount: 0,
      uploadedMediaCount: 0,
      pulledCount: 0,
      newConflicts: [],
    };
  }
}

export function mergeCredentials(
  local: SchoolCredential[],
  remote: SchoolCredential[],
): SchoolCredential[] {
  const map = new Map<string, SchoolCredential>();
  for (const c of local) map.set(c.accountId, c);
  for (const r of remote) {
    const existing = map.get(r.accountId);
    if (!existing || Date.parse(r.passwordUpdatedAt) >= Date.parse(existing.passwordUpdatedAt)) {
      map.set(r.accountId, r);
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
    const res = await fetch(`${base}/devices/heartbeat`, {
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
      message: err instanceof Error ? err.message : 'Unable to reach device heartbeat endpoint.',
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
    const res = await fetch(`${base}/devices`, {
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
      message: err instanceof Error ? err.message : 'Network error loading devices.',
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
    const res = await fetch(`${base}/devices/manage`, {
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
      message: err instanceof Error ? err.message : 'Network error updating device.',
    };
  }
}
