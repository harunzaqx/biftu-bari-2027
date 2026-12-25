import type {
  AdminAnnouncementItem,
  CloudSyncConfig,
  SectionMaterialCategory,
  SectionMaterialItem,
} from '../types/school';
import {resolveCloudflareSyncUrl} from '../utils/cloudSyncConfig';

function resolveBaseUrl(cloudSync?: Partial<CloudSyncConfig>): string {
  const raw = cloudSync?.endpointUrl?.trim();
  if (raw && /^https?:\/\//i.test(raw)) {
    return raw.replace(/\/+$/, '');
  }
  return resolveCloudflareSyncUrl();
}

function buildAdminHeaders(
  cloudSync: CloudSyncConfig,
  deviceId: string,
  includeJson = false,
): Record<string, string> {
  const headers: Record<string, string> = {
    'X-School-Device-Id': deviceId,
  };
  if (cloudSync.publicKey?.trim()) {
    headers['X-School-Sync-Key'] = cloudSync.publicKey.trim();
  }
  if (includeJson) {
    headers['Content-Type'] = 'application/json';
  }
  return headers;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 15000,
): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {...init, signal: controller.signal});
  } finally {
    window.clearTimeout(timer);
  }
}

export async function fetchSectionMaterials(
  cloudSync: CloudSyncConfig,
  deviceId: string,
  filter?: {sectionId?: string; authorAccountId?: string},
): Promise<{ok: boolean; materials: SectionMaterialItem[]; error?: string}> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {ok: false, materials: [], error: 'Offline'};
  }
  const base = resolveBaseUrl(cloudSync);
  if (!base || !cloudSync.publicKey?.trim()) {
    return {ok: false, materials: [], error: 'Cloud sync is not configured.'};
  }
  const qs = new URLSearchParams();
  if (filter?.sectionId) qs.set('sectionId', filter.sectionId);
  if (filter?.authorAccountId) qs.set('authorAccountId', filter.authorAccountId);
  try {
    const res = await fetchWithTimeout(
      `${base}/admin/materials${qs.toString() ? `?${qs.toString()}` : ''}`,
      {method: 'GET', headers: buildAdminHeaders(cloudSync, deviceId), cache: 'no-store'},
    );
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      materials?: SectionMaterialItem[];
      error?: string;
    };
    if (!res.ok || !data.ok) {
      return {ok: false, materials: [], error: data.error || `HTTP ${res.status}`};
    }
    return {ok: true, materials: data.materials || []};
  } catch {
    return {ok: false, materials: [], error: 'Could not reach school server.'};
  }
}

export async function publishSectionMaterial(
  cloudSync: CloudSyncConfig,
  deviceId: string,
  payload: {
    authorAccountId: string;
    authorName: string;
    authorRole: 'Admin' | 'Teacher';
    teacherId?: string;
    sectionIds: string[];
    subjectId?: string;
    category: SectionMaterialCategory;
    title: string;
    bodyText: string;
    dueDateEc?: string;
    dueDateGc?: string;
    attachmentFile?: File | null;
  },
): Promise<{ok: boolean; batchId?: string; materialIds?: string[]; error?: string}> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {ok: false, error: 'Internet connection is required to publish learning materials.'};
  }
  const base = resolveBaseUrl(cloudSync);
  if (!base || !cloudSync.publicKey?.trim()) {
    return {ok: false, error: 'Cloud sync is not configured.'};
  }
  const {attachmentFile, ...meta} = payload;
  try {
    let res: Response;
    if (attachmentFile) {
      const formData = new FormData();
      formData.append('metadata', JSON.stringify(meta));
      formData.append('attachment', attachmentFile, attachmentFile.name);
      res = await fetchWithTimeout(
        `${base}/admin/materials`,
        {
          method: 'POST',
          headers: buildAdminHeaders(cloudSync, deviceId, false),
          body: formData,
        },
        30000,
      );
    } else {
      res = await fetchWithTimeout(
        `${base}/admin/materials`,
        {
          method: 'POST',
          headers: buildAdminHeaders(cloudSync, deviceId, true),
          body: JSON.stringify(meta),
        },
        15000,
      );
    }
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      batchId?: string;
      materialIds?: string[];
      error?: string;
    };
    if (!res.ok || !data.ok) {
      return {ok: false, error: data.error || `Could not publish (HTTP ${res.status}).`};
    }
    return {ok: true, batchId: data.batchId, materialIds: data.materialIds};
  } catch {
    return {ok: false, error: 'Network error while publishing material.'};
  }
}

export async function deleteSectionMaterial(
  cloudSync: CloudSyncConfig,
  deviceId: string,
  materialId: string,
): Promise<{ok: boolean; error?: string}> {
  const base = resolveBaseUrl(cloudSync);
  if (!base || !cloudSync.publicKey?.trim()) {
    return {ok: false, error: 'Cloud sync is not configured.'};
  }
  try {
    const res = await fetchWithTimeout(
      `${base}/admin/materials/${encodeURIComponent(materialId)}`,
      {method: 'DELETE', headers: buildAdminHeaders(cloudSync, deviceId)},
    );
    const data = (await res.json().catch(() => ({}))) as {ok?: boolean; error?: string};
    if (!res.ok || !data.ok) {
      return {ok: false, error: data.error || `HTTP ${res.status}`};
    }
    return {ok: true};
  } catch {
    return {ok: false, error: 'Network error while deleting material.'};
  }
}

export async function downloadStudentMaterialAttachment(
  endpointUrl: string,
  enrollmentCode: string,
  password: string,
  materialId: string,
  fallbackFileName = 'attachment',
): Promise<{ok: boolean; error?: string}> {
  const base = (endpointUrl || resolveCloudflareSyncUrl()).replace(/\/+$/, '');
  if (!base) {
    return {ok: false, error: 'Server URL is not configured.'};
  }
  try {
    const res = await fetchWithTimeout(
      `${base}/student/material-attachment`,
      {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({enrollmentCode, password, materialId}),
      },
      25000,
    );
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as {error?: string};
      return {ok: false, error: data.error || 'Could not download attachment.'};
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fallbackFileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
    return {ok: true};
  } catch {
    return {ok: false, error: 'Network error while downloading attachment.'};
  }
}

export async function fetchAdminAnnouncements(
  cloudSync: CloudSyncConfig,
  deviceId: string,
): Promise<{ok: boolean; announcements: AdminAnnouncementItem[]; error?: string}> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {ok: false, announcements: [], error: 'Offline'};
  }
  const base = resolveBaseUrl(cloudSync);
  if (!base || !cloudSync.publicKey?.trim()) {
    return {ok: false, announcements: [], error: 'Cloud sync is not configured.'};
  }
  try {
    const res = await fetchWithTimeout(
      `${base}/admin/announcements`,
      {method: 'GET', headers: buildAdminHeaders(cloudSync, deviceId), cache: 'no-store'},
    );
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      announcements?: AdminAnnouncementItem[];
      error?: string;
    };
    if (!res.ok || !data.ok) {
      return {ok: false, announcements: [], error: data.error || `HTTP ${res.status}`};
    }
    return {ok: true, announcements: data.announcements || []};
  } catch {
    return {ok: false, announcements: [], error: 'Could not load announcements.'};
  }
}

export async function fetchStaffAnnouncements(
  cloudSync: CloudSyncConfig,
  deviceId: string,
  teacherId: string,
): Promise<{ok: boolean; announcements: AdminAnnouncementItem[]; error?: string}> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {ok: false, announcements: [], error: 'Offline'};
  }
  const base = resolveBaseUrl(cloudSync);
  if (!base || !cloudSync.publicKey?.trim() || !teacherId) {
    return {ok: false, announcements: [], error: 'Not configured'};
  }
  try {
    const res = await fetchWithTimeout(
      `${base}/staff/announcements?teacherId=${encodeURIComponent(teacherId)}`,
      {method: 'GET', headers: buildAdminHeaders(cloudSync, deviceId), cache: 'no-store'},
    );
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      announcements?: AdminAnnouncementItem[];
      error?: string;
    };
    if (!res.ok || !data.ok) {
      return {ok: false, announcements: [], error: data.error || `HTTP ${res.status}`};
    }
    return {ok: true, announcements: data.announcements || []};
  } catch {
    return {ok: false, announcements: [], error: 'Could not load staff notices.'};
  }
}

export async function sendAdminAnnouncement(
  cloudSync: CloudSyncConfig,
  deviceId: string,
  payload: {
    authorAccountId: string;
    authorName: string;
    audienceGroup: 'STAFF' | 'STUDENTS' | 'BOTH';
    staffScope?: string;
    targetTeacherIds?: string[];
    studentScope?: string;
    targetSectionIds?: string[];
    targetStudentIds?: string[];
    priority: 'NORMAL' | 'URGENT';
    title: string;
    bodyText: string;
    channels: Array<'PORTAL' | 'TELEGRAM' | 'WHATSAPP' | 'SMS'>;
    smsRecipients?: string[];
  },
): Promise<{
  ok: boolean;
  announcementId?: string;
  channelsSent?: string[];
  dispatchNotes?: string[];
  error?: string;
}> {
  const base = resolveBaseUrl(cloudSync);
  if (!base || !cloudSync.publicKey?.trim()) {
    return {ok: false, error: 'Cloud sync is not configured.'};
  }
  try {
    const res = await fetchWithTimeout(
      `${base}/admin/announcements`,
      {
        method: 'POST',
        headers: buildAdminHeaders(cloudSync, deviceId, true),
        body: JSON.stringify(payload),
      },
      20000,
    );
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      announcementId?: string;
      channelsSent?: string[];
      dispatchNotes?: string[];
      error?: string;
    };
    if (!res.ok || !data.ok) {
      return {ok: false, error: data.error || `Could not send notice (HTTP ${res.status}).`};
    }
    return {
      ok: true,
      announcementId: data.announcementId,
      channelsSent: data.channelsSent,
      dispatchNotes: data.dispatchNotes,
    };
  } catch {
    return {ok: false, error: 'Network error while sending announcement.'};
  }
}

export async function deleteAdminAnnouncement(
  cloudSync: CloudSyncConfig,
  deviceId: string,
  announcementId: string,
): Promise<{ok: boolean; error?: string}> {
  const base = resolveBaseUrl(cloudSync);
  if (!base || !cloudSync.publicKey?.trim()) {
    return {ok: false, error: 'Cloud sync is not configured.'};
  }
  try {
    const res = await fetchWithTimeout(
      `${base}/admin/announcements/${encodeURIComponent(announcementId)}`,
      {method: 'DELETE', headers: buildAdminHeaders(cloudSync, deviceId)},
    );
    const data = (await res.json().catch(() => ({}))) as {ok?: boolean; error?: string};
    if (!res.ok || !data.ok) {
      return {ok: false, error: data.error || `HTTP ${res.status}`};
    }
    return {ok: true};
  } catch {
    return {ok: false, error: 'Network error while deleting announcement.'};
  }
}

// ---------------- LocalStorage state helpers (Zero-backend instant UX) ----------------

const DONE_TASKS_KEY = 'biftu_bari_done_tasks_v1';
const READ_NOTICES_KEY = 'biftu_bari_read_notices_v1';

export function readCompletedTaskIds(enrollmentCode: string): Set<string> {
  try {
    const raw = localStorage.getItem(`${DONE_TASKS_KEY}_${enrollmentCode.trim().toUpperCase()}`);
    if (!raw) return new Set();
    const arr = JSON.parse(raw) as unknown;
    return Array.isArray(arr)
      ? new Set(arr.filter((x): x is string => typeof x === 'string'))
      : new Set();
  } catch {
    return new Set();
  }
}

export function toggleCompletedTaskId(enrollmentCode: string, materialId: string): Set<string> {
  const set = readCompletedTaskIds(enrollmentCode);
  if (set.has(materialId)) set.delete(materialId);
  else set.add(materialId);
  try {
    localStorage.setItem(
      `${DONE_TASKS_KEY}_${enrollmentCode.trim().toUpperCase()}`,
      JSON.stringify(Array.from(set)),
    );
  } catch {
    // ignore storage quota errors
  }
  return set;
}

export function readAcknowledgedNoticeIds(scopeKey: string): Set<string> {
  try {
    const raw = localStorage.getItem(`${READ_NOTICES_KEY}_${scopeKey.trim().toUpperCase()}`);
    if (!raw) return new Set();
    const arr = JSON.parse(raw) as unknown;
    return Array.isArray(arr)
      ? new Set(arr.filter((x): x is string => typeof x === 'string'))
      : new Set();
  } catch {
    return new Set();
  }
}

export function markNoticeRead(scopeKey: string, announcementId: string): Set<string> {
  const set = readAcknowledgedNoticeIds(scopeKey);
  set.add(announcementId);
  try {
    localStorage.setItem(
      `${READ_NOTICES_KEY}_${scopeKey.trim().toUpperCase()}`,
      JSON.stringify(Array.from(set)),
    );
  } catch {
    // ignore storage quota errors
  }
  return set;
}
