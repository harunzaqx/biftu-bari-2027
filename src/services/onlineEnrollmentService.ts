import type {
  CloudSyncConfig,
  OnlineEnrollmentApplicantProfile,
  OnlineEnrollmentApplication,
  OnlineEnrollmentDecisionStatus,
  OnlineEnrollmentSummary,
  PublicEnrollmentConfig,
  PublicEnrollmentStatus,
  StudentAdmissionType,
} from '../types/school';

export const DEFAULT_ENROLLMENT_WORKER_URL =
  'https://biftu-bari-2027.harunaman281.workers.dev';

export function resolveEnrollmentWorkerBaseUrl(
  cloudSync?: Partial<CloudSyncConfig>,
): string {
  const raw = cloudSync?.endpointUrl?.trim();
  if (raw && /^https?:\/\//i.test(raw)) {
    return raw.replace(/\/+$/, '');
  }
  return DEFAULT_ENROLLMENT_WORKER_URL;
}

function buildAdminHeaders(
  cloudSync: CloudSyncConfig,
  deviceId: string,
): Record<string, string> {
  const headers: Record<string, string> = {
    'X-School-Device-Id': deviceId,
  };
  if (cloudSync.publicKey?.trim()) {
    headers['X-School-Sync-Key'] = cloudSync.publicKey.trim();
  }
  return headers;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {...init, signal: controller.signal});
  } finally {
    window.clearTimeout(timer);
  }
}

export async function fetchPublicEnrollmentConfig(
  baseUrl = DEFAULT_ENROLLMENT_WORKER_URL,
  timeoutMs = 8000,
): Promise<{ok: boolean; config?: PublicEnrollmentConfig; error?: string}> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {ok: false, error: 'You are currently offline. Connect to the internet to load enrollment details.'};
  }
  try {
    const res = await fetchWithTimeout(
      `${baseUrl.replace(/\/+$/, '')}/public/enrollment-config`,
      {method: 'GET', cache: 'no-store'},
      timeoutMs,
    );
    const data = (await res.json()) as {ok?: boolean; error?: string} & Partial<PublicEnrollmentConfig>;
    if (!res.ok || !data.ok) {
      return {ok: false, error: data.error || 'Could not load enrollment fee details.'};
    }
    return {
      ok: true,
      config: {
        schoolName: data.schoolName || 'Biftu Bari Secondary School',
        academicYear: data.academicYear || '2019',
        bankName: data.bankName || '',
        accountHolderName: data.accountHolderName || '',
        accountNumber: data.accountNumber || '',
        paymentInstruction: data.paymentInstruction || '',
        fees: {
          New: Number(data.fees?.New || 0),
          Promoted: Number(data.fees?.Promoted || 0),
          Repeated: Number(data.fees?.Repeated || 0),
        },
        configured: Boolean(data.configured),
      },
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return {ok: false, error: 'Connection timed out while loading enrollment details.'};
    }
    return {ok: false, error: 'Unable to reach school enrollment service.'};
  }
}

export interface SubmitPublicEnrollmentPayload extends OnlineEnrollmentApplicantProfile {
  studentType: StudentAdmissionType;
  receiptDataUrl: string;
  portraitDataUrl?: string;
  portalCredential?: {
    passwordSalt: string;
    passwordHash: string;
  };
}

export async function submitPublicEnrollment(
  payload: SubmitPublicEnrollmentPayload,
  baseUrl = DEFAULT_ENROLLMENT_WORKER_URL,
  timeoutMs = 20000,
): Promise<{
  ok: boolean;
  applicationCode?: string;
  expectedFeeEtb?: number;
  studentType?: StudentAdmissionType;
  submittedAt?: string;
  error?: string;
}> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {ok: false, error: 'Internet connection is required to submit your online application.'};
  }
  try {
    const res = await fetchWithTimeout(
      `${baseUrl.replace(/\/+$/, '')}/public/enroll`,
      {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(payload),
      },
      timeoutMs,
    );
    const data = (await res.json()) as {
      ok?: boolean;
      applicationCode?: string;
      expectedFeeEtb?: number;
      studentType?: StudentAdmissionType;
      submittedAt?: string;
      error?: string;
    };
    if (!res.ok || !data.ok || !data.applicationCode) {
      return {ok: false, error: data.error || 'Could not submit your application. Please try again.'};
    }
    return {
      ok: true,
      applicationCode: data.applicationCode,
      expectedFeeEtb: data.expectedFeeEtb,
      studentType: data.studentType,
      submittedAt: data.submittedAt,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return {ok: false, error: 'Upload timed out. Check your connection or try a smaller receipt image.'};
    }
    return {ok: false, error: 'Network error while submitting your application.'};
  }
}

export async function fetchPublicEnrollmentStatus(
  applicationCode: string,
  baseUrl = DEFAULT_ENROLLMENT_WORKER_URL,
  timeoutMs = 8000,
): Promise<{ok: boolean; status?: PublicEnrollmentStatus; error?: string}> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {ok: false, error: 'Internet connection is required to check application status.'};
  }
  const cleanCode = applicationCode.trim().toUpperCase();
  if (!cleanCode) {
    return {ok: false, error: 'Enter your application code (e.g., APP-2026-0001).'};
  }
  try {
    const res = await fetchWithTimeout(
      `${baseUrl.replace(/\/+$/, '')}/public/enrollment-status?code=${encodeURIComponent(cleanCode)}`,
      {method: 'GET', cache: 'no-store'},
      timeoutMs,
    );
    const data = (await res.json()) as PublicEnrollmentStatus;
    if (!res.ok) {
      return {ok: false, error: 'Could not check status right now.'};
    }
    return {ok: true, status: data};
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return {ok: false, error: 'Request timed out while checking application status.'};
    }
    return {ok: false, error: 'Unable to reach school enrollment service.'};
  }
}

export async function fetchAdminEnrollmentSummary(
  cloudSync: CloudSyncConfig,
  deviceId: string,
  timeoutMs = 4000,
): Promise<{ok: boolean; summary?: OnlineEnrollmentSummary; error?: string}> {
  if (
    typeof navigator !== 'undefined' &&
    navigator.onLine === false
  ) {
    return {ok: false, error: 'Offline'};
  }
  if (cloudSync.provider !== 'cloudflare-worker' || !cloudSync.publicKey?.trim()) {
    return {ok: false, error: 'Cloud sync key not configured'};
  }
  const baseUrl = resolveEnrollmentWorkerBaseUrl(cloudSync);
  try {
    const res = await fetchWithTimeout(
      `${baseUrl}/admin/enrollments?summary=1`,
      {
        method: 'GET',
        headers: buildAdminHeaders(cloudSync, deviceId),
        cache: 'no-store',
      },
      timeoutMs,
    );
    if (!res.ok) {
      return {ok: false, error: `HTTP ${res.status}`};
    }
    const data = (await res.json()) as {
      ok?: boolean;
      pendingCount?: number;
      latestPendingAt?: string | null;
      latestApplicationCode?: string | null;
    };
    if (!data.ok) {
      return {ok: false, error: 'Invalid response'};
    }
    return {
      ok: true,
      summary: {
        pendingCount: Number(data.pendingCount || 0),
        latestPendingAt: data.latestPendingAt || null,
        latestApplicationCode: data.latestApplicationCode || null,
      },
    };
  } catch {
    return {ok: false, error: 'Network error'};
  }
}

export async function fetchAdminEnrollments(
  cloudSync: CloudSyncConfig,
  deviceId: string,
  timeoutMs = 12000,
): Promise<{
  ok: boolean;
  summary?: OnlineEnrollmentSummary;
  applications?: OnlineEnrollmentApplication[];
  error?: string;
}> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {ok: false, error: 'Offline • Connect to view online enrollment applications.'};
  }
  if (cloudSync.provider !== 'cloudflare-worker' || !cloudSync.publicKey?.trim()) {
    return {ok: false, error: 'Configure Cloud Sync endpoint and key in Settings first.'};
  }
  const baseUrl = resolveEnrollmentWorkerBaseUrl(cloudSync);
  try {
    const res = await fetchWithTimeout(
      `${baseUrl}/admin/enrollments`,
      {
        method: 'GET',
        headers: buildAdminHeaders(cloudSync, deviceId),
        cache: 'no-store',
      },
      timeoutMs,
    );
    const data = (await res.json()) as {
      ok?: boolean;
      error?: string;
      pendingCount?: number;
      latestPendingAt?: string | null;
      latestApplicationCode?: string | null;
      applications?: OnlineEnrollmentApplication[];
    };
    if (!res.ok || !data.ok) {
      return {ok: false, error: data.error || `Failed to load applications (HTTP ${res.status}).`};
    }
    return {
      ok: true,
      summary: {
        pendingCount: Number(data.pendingCount || 0),
        latestPendingAt: data.latestPendingAt || null,
        latestApplicationCode: data.latestApplicationCode || null,
      },
      applications: Array.isArray(data.applications) ? data.applications : [],
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return {ok: false, error: 'Request timed out while loading online applications.'};
    }
    return {ok: false, error: 'Network error while loading online applications.'};
  }
}

export async function decideAdminEnrollment(
  cloudSync: CloudSyncConfig,
  deviceId: string,
  payload: {
    applicationCode: string;
    decision: Exclude<OnlineEnrollmentDecisionStatus, 'PENDING_APPROVAL'>;
    adminFeedback?: string;
    assignedEnrollmentId?: string;
    assignedGrade?: number;
    assignedSection?: string;
  },
  timeoutMs = 12000,
): Promise<{
  ok: boolean;
  summary?: OnlineEnrollmentSummary;
  decidedAt?: string;
  portalCredentialProvisioned?: boolean;
  error?: string;
}> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {ok: false, error: 'Internet connection is required to finalize an application decision.'};
  }
  const baseUrl = resolveEnrollmentWorkerBaseUrl(cloudSync);
  try {
    const res = await fetchWithTimeout(
      `${baseUrl}/admin/enrollments/decide`,
      {
        method: 'POST',
        headers: {
          ...buildAdminHeaders(cloudSync, deviceId),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({...payload, deviceId}),
      },
      timeoutMs,
    );
    const data = (await res.json()) as {
      ok?: boolean;
      error?: string;
      decidedAt?: string;
      portalCredentialProvisioned?: boolean;
      pendingCount?: number;
      latestPendingAt?: string | null;
      latestApplicationCode?: string | null;
    };
    if (!res.ok || !data.ok) {
      return {ok: false, error: data.error || `Could not save decision (HTTP ${res.status}).`};
    }
    return {
      ok: true,
      decidedAt: data.decidedAt,
      portalCredentialProvisioned: Boolean(data.portalCredentialProvisioned),
      summary: {
        pendingCount: Number(data.pendingCount || 0),
        latestPendingAt: data.latestPendingAt || null,
        latestApplicationCode: data.latestApplicationCode || null,
      },
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return {ok: false, error: 'Decision request timed out. Refresh to check status.'};
    }
    return {ok: false, error: 'Network error while saving decision.'};
  }
}

export async function fetchPrivateEnrollmentMediaBlob(
  cloudSync: CloudSyncConfig,
  deviceId: string,
  mediaKey: string,
  timeoutMs = 12000,
): Promise<{ok: boolean; blob?: Blob; error?: string}> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {ok: false, error: 'Offline'};
  }
  if (!/^enrollment(?:Receipt|Portrait)\/APP-\d{4}-\d{4,6}$/.test(mediaKey)) {
    return {ok: false, error: 'Invalid media key'};
  }
  const baseUrl = resolveEnrollmentWorkerBaseUrl(cloudSync);
  try {
    const res = await fetchWithTimeout(
      `${baseUrl}/media/${mediaKey}`,
      {
        method: 'GET',
        headers: buildAdminHeaders(cloudSync, deviceId),
        cache: 'no-store',
      },
      timeoutMs,
    );
    if (!res.ok) {
      return {ok: false, error: `Could not load image (HTTP ${res.status}).`};
    }
    const blob = await res.blob();
    return {ok: true, blob};
  } catch {
    return {ok: false, error: 'Timed out loading image.'};
  }
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read image data.'));
    reader.readAsDataURL(blob);
  });
}
