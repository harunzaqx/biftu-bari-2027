import type {
  CloudSyncConfig,
  DuplicateStudentMatch,
  NewAdmissionSubtype,
  OnlineEnrollmentApplicantProfile,
  OnlineEnrollmentApplication,
  OnlineEnrollmentDecisionStatus,
  OnlineEnrollmentSummary,
  PublicEnrollmentConfig,
  PublicEnrollmentStatus,
  PublicVerifyMatch,
  StudentAdmissionType,
} from '../types/school';

import {resolveCloudflareSyncUrl} from '../utils/cloudSyncConfig';

export const DEFAULT_ENROLLMENT_WORKER_URL = resolveCloudflareSyncUrl();

export function resolveEnrollmentWorkerBaseUrl(
  cloudSync?: Partial<CloudSyncConfig>,
): string {
  const raw = cloudSync?.endpointUrl?.trim();
  if (raw && /^https?:\/\//i.test(raw)) {
    return raw.replace(/\/+$/, '');
  }
  return resolveCloudflareSyncUrl();
}

export function extractEnrollmentIdFromQrText(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Try parsing as URL first (?id=ENR-...)
  try {
    const parsedUrl = new URL(trimmed);
    const idParam = parsedUrl.searchParams.get('id')?.trim().toUpperCase();
    if (idParam && /^ENR-[A-Z0-9-]{3,48}$/.test(idParam)) {
      return idParam;
    }
  } catch {
    // not a URL — check raw text
  }

  // Try JSON payload {"id":"ENR-..."}
  if (trimmed.startsWith('{')) {
    try {
      const obj = JSON.parse(trimmed) as {id?: unknown; enrollmentId?: unknown};
      const candidate = String(obj.id || obj.enrollmentId || '').trim().toUpperCase();
      if (/^ENR-[A-Z0-9-]{3,48}$/.test(candidate)) {
        return candidate;
      }
    } catch {
      // ignore invalid JSON
    }
  }

  // Direct ENR-... regex extraction anywhere in text
  const match = trimmed.toUpperCase().match(/\bENR-[A-Z0-9-]{3,48}\b/);
  return match ? match[0] : null;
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

export async function verifyExistingStudentById(
  enrollmentNumber: string,
  baseUrl = DEFAULT_ENROLLMENT_WORKER_URL,
  timeoutMs = 8000,
): Promise<{ok: boolean; match?: PublicVerifyMatch; error?: string}> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {ok: false, error: 'Internet connection is required to verify your Enrollment Number.'};
  }
  const cleanId = enrollmentNumber.trim().toUpperCase();
  if (!/^ENR-[A-Z0-9-]{3,48}$/.test(cleanId)) {
    return {ok: false, error: 'Enter a valid Enrollment Number (e.g., ENR-2026-0001).'};
  }
  try {
    const res = await fetchWithTimeout(
      `${baseUrl.replace(/\/+$/, '')}/public/verify?id=${encodeURIComponent(cleanId)}`,
      {method: 'GET', cache: 'no-store'},
      timeoutMs,
    );
    const data = (await res.json()) as PublicVerifyMatch;
    if (!res.ok || !data.ok) {
      return {ok: false, error: 'Could not verify that Enrollment Number right now.'};
    }
    if (!data.exists || data.role === 'Teacher') {
      return {ok: false, error: 'No active student record was found with that Enrollment Number.'};
    }
    return {
      ok: true,
      match: {
        ok: true,
        verified: Boolean(data.verified),
        exists: true,
        id: data.id || cleanId,
        role: 'Student',
        fullName: data.fullName || cleanId,
        gradeOrTitle: data.gradeOrTitle || '',
        section: data.section || '',
        status: data.status || 'Active',
        cardStatus: data.cardStatus || 'Active',
      },
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return {ok: false, error: 'Verification timed out. Please check your connection and try again.'};
    }
    return {ok: false, error: 'Unable to reach school verification service.'};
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
    const legacyNew = Number(data.fees?.New || 0);
    const legacyPromoted = Number(data.fees?.Promoted || 0);
    const legacyRepeated = Number(data.fees?.Repeated || 0);
    const newGrade9FeeEtb =
      data.newGrade9FeeEtb !== undefined ? Number(data.newGrade9FeeEtb || 0) : legacyNew;
    const newTransferredFeeEtb =
      data.newTransferredFeeEtb !== undefined ? Number(data.newTransferredFeeEtb || 0) : legacyNew;
    const promotedFeeEtb =
      data.promotedFeeEtb !== undefined ? Number(data.promotedFeeEtb || 0) : legacyPromoted;
    const repeatedFeeEtb =
      data.repeatedFeeEtb !== undefined ? Number(data.repeatedFeeEtb || 0) : legacyRepeated;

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
          New: newGrade9FeeEtb,
          Promoted: promotedFeeEtb,
          Repeated: repeatedFeeEtb,
        },
        newGrade9FeeEtb,
        newTransferredFeeEtb,
        promotedFeeEtb,
        repeatedFeeEtb,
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

function dataUrlToBlobFallback(dataUrl: string): Blob | null {
  const match = /^data:([^;]+);base64,(.+)$/.exec(dataUrl.trim());
  if (!match) return null;
  try {
    const binary = atob(match[2]);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], {type: match[1]});
  } catch {
    return null;
  }
}

export type SubmitPublicEnrollmentPayload =
  | (OnlineEnrollmentApplicantProfile & {
      studentType: 'New';
      newAdmissionSubtype: NewAdmissionSubtype;
      receiptBlob?: Blob;
      receiptFileName?: string;
      receiptDataUrl?: string;
      transcriptBlob?: Blob;
      transcriptFileName?: string;
      transcriptDataUrl?: string;
      ministryCardBlob?: Blob;
      ministryCardFileName?: string;
      ministryCardDataUrl?: string;
      portraitBlob?: Blob;
      portraitFileName?: string;
      portraitDataUrl?: string;
      paymentTxRef?: string;
      portalCredential?: {
        passwordSalt: string;
        passwordHash: string;
      };
    })
  | {
      studentType: 'Promoted' | 'Repeated';
      enrollmentNumber: string;
      oebStuCode?: string;
      paymentReference?: string;
      paymentTxRef?: string;
      receiptBlob?: Blob;
      receiptFileName?: string;
      receiptDataUrl?: string;
    };

export async function submitPublicEnrollment(
  payload: SubmitPublicEnrollmentPayload,
  baseUrl = DEFAULT_ENROLLMENT_WORKER_URL,
  timeoutMs = 30000,
): Promise<{
  ok: boolean;
  applicationCode?: string;
  enrollmentNumber?: string;
  expectedFeeEtb?: number;
  studentType?: StudentAdmissionType;
  newAdmissionSubtype?: NewAdmissionSubtype;
  submittedAt?: string;
  error?: string;
}> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {ok: false, error: 'Could not reach school server. Please check connection and tap Submit again.'};
  }
  if (!baseUrl || !/^https?:\/\//i.test(baseUrl)) {
    return {ok: false, error: 'Could not reach school server. Please check connection and tap Submit again.'};
  }
  try {
    const formData = new FormData();
    if (payload.studentType === 'New') {
      const {
        receiptBlob,
        receiptFileName,
        receiptDataUrl,
        transcriptBlob,
        transcriptFileName,
        transcriptDataUrl,
        ministryCardBlob,
        ministryCardFileName,
        ministryCardDataUrl,
        portraitBlob,
        portraitFileName,
        portraitDataUrl,
        ...metadata
      } = payload;
      formData.append('metadata', JSON.stringify(metadata));

      const finalReceipt =
        receiptBlob || (receiptDataUrl ? dataUrlToBlobFallback(receiptDataUrl) : null);
      if (finalReceipt) {
        formData.append('receipt', finalReceipt, receiptFileName || 'receipt.webp');
      }

      const finalTranscript =
        transcriptBlob || (transcriptDataUrl ? dataUrlToBlobFallback(transcriptDataUrl) : null);
      if (finalTranscript) {
        formData.append(
          'transcript',
          finalTranscript,
          transcriptFileName ||
            (finalTranscript.type === 'application/pdf' ? 'transcript.pdf' : 'transcript.webp'),
        );
      }

      const finalMinistryCard =
        ministryCardBlob || (ministryCardDataUrl ? dataUrlToBlobFallback(ministryCardDataUrl) : null);
      if (finalMinistryCard) {
        formData.append(
          'ministryCard',
          finalMinistryCard,
          ministryCardFileName ||
            (finalMinistryCard.type === 'application/pdf'
              ? 'ministry-card.pdf'
              : 'ministry-card.webp'),
        );
      }

      const finalPortrait =
        portraitBlob || (portraitDataUrl ? dataUrlToBlobFallback(portraitDataUrl) : null);
      if (finalPortrait) {
        formData.append('portrait', finalPortrait, portraitFileName || 'portrait.webp');
      }
    } else {
      const {receiptBlob, receiptFileName, receiptDataUrl, ...metadata} = payload;
      formData.append('metadata', JSON.stringify(metadata));
      const finalReceipt =
        receiptBlob || (receiptDataUrl ? dataUrlToBlobFallback(receiptDataUrl) : null);
      if (finalReceipt) {
        formData.append('receipt', finalReceipt, receiptFileName || 'receipt.webp');
      }
    }

    const res = await fetchWithTimeout(
      `${baseUrl.replace(/\/+$/, '')}/public/enroll`,
      {
        method: 'POST',
        body: formData,
      },
      timeoutMs,
    );
    const data = (await res.json()) as {
      ok?: boolean;
      applicationCode?: string;
      enrollmentNumber?: string;
      expectedFeeEtb?: number;
      studentType?: StudentAdmissionType;
      newAdmissionSubtype?: NewAdmissionSubtype;
      submittedAt?: string;
      error?: string;
    };
    if (!res.ok || !data.ok || !data.applicationCode) {
      return {ok: false, error: data.error || 'Could not submit your application. Please try again.'};
    }
    return {
      ok: true,
      applicationCode: data.applicationCode,
      enrollmentNumber: data.enrollmentNumber,
      expectedFeeEtb: data.expectedFeeEtb,
      studentType: data.studentType,
      newAdmissionSubtype: data.newAdmissionSubtype,
      submittedAt: data.submittedAt,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return {ok: false, error: 'Upload timed out after 30s. Tap Submit again to retry immediately.'};
    }
    return {ok: false, error: 'Network error while submitting your application. Your form and files are kept — tap Submit to retry.'};
  }
}

export async function fetchPublicEnrollmentStatus(
  codeOrEnrollmentId: string,
  baseUrl = DEFAULT_ENROLLMENT_WORKER_URL,
  timeoutMs = 8000,
): Promise<{ok: boolean; status?: PublicEnrollmentStatus; error?: string}> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {ok: false, error: 'Internet connection is required to check application status.'};
  }
  const cleanCode = codeOrEnrollmentId.trim().toUpperCase();
  if (!cleanCode) {
    return {
      ok: false,
      error: 'Enter your Enrollment Number (e.g., ENR-2026-0001) or Application Code (e.g., APP-2026-0001).',
    };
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
  timeoutMs = 15_000,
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
        headers: {
          ...buildAdminHeaders(cloudSync, deviceId),
          'Cache-Control': 'no-store',
        },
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
  status?: 'APPROVED',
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
  if (!baseUrl) {
    return {ok: false, error: 'Cloud Sync endpoint URL is not configured.'};
  }
  try {
    const qs = status ? `?status=${encodeURIComponent(status)}` : '';
    const res = await fetchWithTimeout(
      `${baseUrl}/admin/enrollments${qs}`,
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

export async function findReturningEnrollmentId(
  params: {
    fullName: string;
    dateOfBirth: string;
    emergencyContactNumber: string;
  },
  baseUrl = DEFAULT_ENROLLMENT_WORKER_URL,
  timeoutMs = 10000,
): Promise<{
  ok: boolean;
  enrollmentId?: string;
  grade?: number;
  section?: string;
  stream?: string;
  rateLimited?: boolean;
  error?: string;
}> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {ok: false, error: 'Internet connection is required to find your Enrollment ID.'};
  }
  const cleanName = params.fullName.trim();
  const cleanDob = params.dateOfBirth.trim();
  const cleanEmergency = params.emergencyContactNumber.trim();
  if (!cleanName || !cleanDob || !cleanEmergency) {
    return {
      ok: false,
      error: 'Enter your exact full name, Ethiopian date of birth, and emergency contact number.',
    };
  }
  try {
    const res = await fetchWithTimeout(
      `${baseUrl.replace(/\/+$/, '')}/public/find-enrollment-id`,
      {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          fullName: cleanName,
          dateOfBirth: cleanDob,
          emergencyContactNumber: cleanEmergency,
        }),
      },
      timeoutMs,
    );
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      enrollmentId?: string;
      grade?: number;
      section?: string;
      stream?: string;
      error?: string;
    };
    if (res.status === 429) {
      return {
        ok: false,
        rateLimited: true,
        error: data.error || 'Too many requests. Please wait a minute and try again.',
      };
    }
    if (!res.ok || !data.ok || !data.enrollmentId) {
      return {ok: false, error: data.error || 'No matching active student record found.'};
    }
    return {
      ok: true,
      enrollmentId: data.enrollmentId,
      grade: Number(data.grade || 9),
      section: data.section || 'A',
      stream: data.stream || 'General',
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return {ok: false, error: 'Request timed out. Please try again.'};
    }
    return {ok: false, error: 'Unable to reach school lookup service.'};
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
    mergeIntoEnrollmentId?: string;
    allowSeparate?: boolean;
    assignedGrade?: number;
    assignedSection?: string;
    folderId?: string;
  },
  timeoutMs = 12000,
): Promise<{
  ok: boolean;
  summary?: OnlineEnrollmentSummary;
  decidedAt?: string;
  portalCredentialProvisioned?: boolean;
  student?: Record<string, unknown>;
  duplicateCode?: 'DUPLICATE_STUDENT_FOUND' | 'DUPLICATE_OEB_STU_CODE';
  existingStudent?: DuplicateStudentMatch;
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
      code?: string;
      error?: string;
      decidedAt?: string;
      portalCredentialProvisioned?: boolean;
      student?: Record<string, unknown>;
      existingStudent?: DuplicateStudentMatch;
      pendingCount?: number;
      latestPendingAt?: string | null;
      latestApplicationCode?: string | null;
    };
    if (!res.ok || !data.ok) {
      return {
        ok: false,
        duplicateCode:
          data.code === 'DUPLICATE_STUDENT_FOUND' || data.code === 'DUPLICATE_OEB_STU_CODE'
            ? data.code
            : undefined,
        existingStudent: data.existingStudent,
        error: data.error || `Could not save decision (HTTP ${res.status}).`,
      };
    }
    return {
      ok: true,
      decidedAt: data.decidedAt,
      portalCredentialProvisioned: Boolean(data.portalCredentialProvisioned),
      student: data.student,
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
  if (!/^enrollment(?:Receipt|Portrait|Transcript|MinistryCard)\/APP-\d{4}-\d{4,6}$/.test(mediaKey)) {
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
