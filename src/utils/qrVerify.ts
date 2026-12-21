import type {
  CardStatus,
  PublicVerificationPayload,
  RegistrationStatus,
  SchoolDatabaseSnapshot,
  StudentRecord,
  TeacherRecord,
} from '../types/school';
import {
  DEFAULT_CLOUDFLARE_SYNC_URL,
  resolveCloudflareSyncUrl,
  resolveEffectiveCloudSyncConfig,
} from './cloudSyncConfig';

function base64UrlEncode(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecode(input: string): string {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const binary = atob(padded + '='.repeat(padLen));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

export const DEFAULT_VERIFY_BASE_URL = '';

export const LEGACY_VERIFY_HOSTS = [] as const;

function resolveCanonicalVerifyBase(): string {
  const override = (
    (import.meta.env.VITE_VERIFY_BASE_URL as string | undefined) ||
    (import.meta.env.VITE_PUBLIC_SITE_URL as string | undefined) ||
    ''
  ).trim();
  if (override) {
    try {
      const parsed = new URL(override);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
      }
    } catch {
      // fall through to runtime window origin
    }
  }
  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin.replace(/\/+$/, '');
  }
  return DEFAULT_VERIFY_BASE_URL;
}

export const CANONICAL_VERIFY_BASE = resolveCanonicalVerifyBase();

function getAcceptedVerifyHosts(): Set<string> {
  const hosts = new Set<string>(LEGACY_VERIFY_HOSTS);
  const liveBase = resolveCanonicalVerifyBase();
  if (liveBase) {
    try {
      hosts.add(new URL(liveBase).hostname.toLowerCase());
    } catch {
      // ignore invalid URL
    }
  }
  if (typeof window !== 'undefined' && window.location?.hostname) {
    hosts.add(window.location.hostname.toLowerCase());
  }
  return hosts;
}

function normalizeRegStatus(raw: unknown): RegistrationStatus {
  if (raw === 'Transferred' || raw === 'Transferred Out') return 'Transferred';
  if (raw === 'Withdrawn') return 'Withdrawn';
  if (raw === 'Graduated') return 'Graduated';
  return 'Active';
}

function normalizeCardStatus(raw: unknown): CardStatus {
  if (raw === 'Revoked') return 'Revoked';
  if (raw === 'Expired') return 'Expired';
  return 'Active';
}

/**
 * Builds a strictly zero-PII verification token stamped with issue time (`iat`).
 * NEVER includes phone numbers, FIN, FAN, addresses, mother's name, or grades.
 */
export function buildStudentVerificationUrl(student: StudentRecord): string {
  const payload: PublicVerificationPayload = {
    v: 1,
    id: student.id,
    name: student.fullName,
    role: 'Student',
    detail: `Grade ${student.grade}${student.section} • ${student.stream}`,
    year: student.academicYear,
    reg: student.registrationStatus,
    card: student.cardStatus,
    school: 'Biftu Bari Secondary School',
    iat: Math.max(Date.now(), student.cardIssuedEpoch || 0),
    ver: student.cardVersion || 1,
  };
  const token = base64UrlEncode(JSON.stringify(payload));
  return `${CANONICAL_VERIFY_BASE}/?verify=1&id=${encodeURIComponent(student.id)}&t=${encodeURIComponent(token)}`;
}

export function buildTeacherVerificationUrl(teacher: TeacherRecord): string {
  const effectiveReg: RegistrationStatus =
    teacher.employmentStatus === 'Transferred Out'
      ? 'Transferred'
      : teacher.registrationStatus;
  const payload: PublicVerificationPayload = {
    v: 1,
    id: teacher.id,
    name: teacher.fullName,
    role: 'Teacher',
    detail: teacher.assignedRole,
    year: teacher.academicYear,
    reg: effectiveReg,
    card: teacher.cardStatus,
    school: 'Biftu Bari Secondary School',
    iat: Math.max(Date.now(), teacher.cardIssuedEpoch || 0),
    ver: teacher.cardVersion || 1,
  };
  const token = base64UrlEncode(JSON.stringify(payload));
  return `${CANONICAL_VERIFY_BASE}/?verify=1&id=${encodeURIComponent(teacher.id)}&t=${encodeURIComponent(token)}`;
}

export function parseVerificationToken(
  tokenParam: string | null,
): PublicVerificationPayload | null {
  if (!tokenParam) return null;
  try {
    const raw = JSON.parse(base64UrlDecode(tokenParam)) as Partial<PublicVerificationPayload>;
    if (!raw || raw.v !== 1 || !raw.id || !raw.name || !raw.role) {
      return null;
    }
    const iat =
      typeof raw.iat === 'number' && Number.isFinite(raw.iat) && raw.iat > 0
        ? Math.floor(raw.iat)
        : undefined;
    const ver =
      typeof raw.ver === 'number' && Number.isFinite(raw.ver) && raw.ver >= 1
        ? Math.floor(raw.ver)
        : undefined;
    return {
      v: 1,
      id: String(raw.id),
      name: String(raw.name),
      role: raw.role === 'Teacher' ? 'Teacher' : 'Student',
      detail: String(raw.detail || ''),
      year: String(raw.year || ''),
      reg: normalizeRegStatus(raw.reg),
      card: normalizeCardStatus(raw.card),
      school: 'Biftu Bari Secondary School',
      ...(iat ? {iat} : {}),
      ...(ver ? {ver} : {}),
    };
  } catch {
    return null;
  }
}

export function extractTokenFromScannedText(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    const acceptedHosts = getAcceptedVerifyHosts();
    if (!acceptedHosts.has(url.hostname.toLowerCase())) {
      return null;
    }
    if (url.searchParams.get('verify') !== '1') {
      return null;
    }
    return url.searchParams.get('t');
  } catch {
    const match = trimmed.match(/[?&]t=([^&]+)/);
    return match ? decodeURIComponent(match[1]) : null;
  }
}

export interface VerificationBadge {
  label: string;
  tone: 'success' | 'warning' | 'danger';
  valid: boolean;
}

export function computeVerificationBadge(
  reg: string,
  card: string,
): VerificationBadge {
  if (reg === 'Transferred' || reg === 'Transferred Out') {
    return {label: 'TRANSFERRED', tone: 'warning', valid: false};
  }
  if (reg === 'Withdrawn') {
    return {label: 'WITHDRAWN', tone: 'danger', valid: false};
  }
  if (card === 'Revoked') {
    return {label: 'REVOKED', tone: 'danger', valid: false};
  }
  if (reg === 'Graduated') {
    return {label: 'GRADUATED', tone: 'warning', valid: false};
  }
  if (card === 'Expired') {
    return {label: 'INVALID / EXPIRED', tone: 'danger', valid: false};
  }
  if (reg === 'Active' && card === 'Active') {
    return {label: 'REGISTERED • CARD ACTIVE', tone: 'success', valid: true};
  }
  return {label: 'INVALID', tone: 'danger', valid: false};
}

export function isTokenBeforePurge(
  tokenIat: number | undefined,
  demoDataPurgedAt: string | undefined,
): boolean {
  if (!demoDataPurgedAt || !tokenIat) return false;
  const purgedMs = Date.parse(demoDataPurgedAt);
  if (!Number.isFinite(purgedMs)) return false;
  return tokenIat <= purgedMs;
}

export function isTokenSupersededByReissue(
  tokenIat: number | undefined,
  cardIssuedEpoch: number | undefined | null,
  tokenVer?: number,
  liveCardVersion?: number | null,
): boolean {
  if (
    typeof liveCardVersion === 'number' &&
    Number.isFinite(liveCardVersion) &&
    liveCardVersion > 1
  ) {
    if (!tokenVer || tokenVer < liveCardVersion) return true;
  }
  if (typeof cardIssuedEpoch !== 'number' || !Number.isFinite(cardIssuedEpoch)) {
    return false;
  }
  return !tokenIat || tokenIat < cardIssuedEpoch;
}

export interface PublicVerifyApiResponse {
  ok?: boolean;
  verified?: boolean;
  exists?: boolean;
  id?: string;
  role?: 'Student' | 'Teacher';
  fullName?: string;
  gradeOrTitle?: string;
  section?: string;
  status?: string;
  cardStatus?: string;
  cardIssuedAt?: string;
  cardIssuedEpoch?: number;
  cardVersion?: number;
  demoDataPurgedAt?: string;
}

export async function queryCloudPublicVerify(
  id: string,
  customEndpoint?: string,
): Promise<PublicVerifyApiResponse | null> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return null;
  }
  const cfg = resolveEffectiveCloudSyncConfig(null);
  const endpoint = (
    customEndpoint ||
    cfg.endpointUrl ||
    resolveCloudflareSyncUrl() ||
    DEFAULT_CLOUDFLARE_SYNC_URL
  ).replace(/\/+$/, '');
  if (!endpoint || !/^https?:\/\//i.test(endpoint)) {
    return null;
  }
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 4500);
  try {
    const resp = await fetch(
      `${endpoint}/public/verify?id=${encodeURIComponent(id)}`,
      {method: 'GET', cache: 'no-store', signal: controller.signal},
    );
    if (!resp.ok) return null;
    const json = (await resp.json()) as PublicVerifyApiResponse;
    if (json && typeof json.exists === 'boolean') {
      return json;
    }
    return null;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

export interface LiveVerificationResolution {
  exists: boolean;
  payload: PublicVerificationPayload;
  badge: VerificationBadge;
  detailNote: string;
}

/**
 * Strictly validates a scanned QR verification payload against the authenticated
 * app's hydrated IndexedDB snapshot (students, teachers, archives, and demo purge epoch).
 * Never trusts `t` alone when the person is missing, deleted, or purged.
 */
export function resolveLiveVerificationAgainstSnapshot(
  parsed: PublicVerificationPayload,
  snapshot: SchoolDatabaseSnapshot,
): LiveVerificationResolution {
  if (isTokenBeforePurge(parsed.iat, snapshot.settings?.demoDataPurgedAt)) {
    return {
      exists: false,
      payload: {
        ...parsed,
        card: 'Revoked',
      },
      badge: {
        label: 'NOT FOUND • DELETED OR PURGED',
        tone: 'danger',
        valid: false,
      },
      detailNote: 'Record no longer exists in Biftu Bari Secondary School registry.',
    };
  }

  const student = snapshot.students.find((s) => s.id === parsed.id);
  if (student) {
    if (student.deletedAt) {
      return {
        exists: false,
        payload: {
          ...parsed,
          card: 'Revoked',
        },
        badge: {
          label: 'NOT FOUND • DELETED OR PURGED',
          tone: 'danger',
          valid: false,
        },
        detailNote: 'Record no longer exists in Biftu Bari Secondary School registry.',
      };
    }

    const superseded = isTokenSupersededByReissue(
      parsed.iat,
      student.cardIssuedEpoch,
      parsed.ver,
      student.cardVersion,
    );
    const liveReg = normalizeRegStatus(student.registrationStatus);
    const liveCard: CardStatus = superseded ? 'Revoked' : normalizeCardStatus(student.cardStatus);
    const badge = computeVerificationBadge(liveReg, liveCard);
    return {
      exists: true,
      payload: {
        ...parsed,
        name: student.fullName,
        role: 'Student',
        detail: `Grade ${student.grade}${student.section} • ${student.stream}`,
        year: student.academicYear,
        reg: liveReg,
        card: liveCard,
      },
      badge,
      detailNote: superseded
        ? 'A newer card was reissued for this student. This previous card is revoked.'
        : 'Matched live against Biftu Bari Secondary School local registry.',
    };
  }

  const teacher = snapshot.teachers.find((t) => t.id === parsed.id);
  if (teacher) {
    if (teacher.deletedAt) {
      return {
        exists: false,
        payload: {
          ...parsed,
          card: 'Revoked',
        },
        badge: {
          label: 'NOT FOUND • DELETED OR PURGED',
          tone: 'danger',
          valid: false,
        },
        detailNote: 'Record no longer exists in Biftu Bari Secondary School registry.',
      };
    }

    const superseded = isTokenSupersededByReissue(
      parsed.iat,
      teacher.cardIssuedEpoch,
      parsed.ver,
      teacher.cardVersion,
    );
    const liveReg: RegistrationStatus =
      teacher.employmentStatus === 'Transferred Out'
        ? 'Transferred'
        : normalizeRegStatus(teacher.registrationStatus);
    const liveCard: CardStatus = superseded ? 'Revoked' : normalizeCardStatus(teacher.cardStatus);
    const badge = computeVerificationBadge(liveReg, liveCard);
    return {
      exists: true,
      payload: {
        ...parsed,
        name: teacher.fullName,
        role: 'Teacher',
        detail: teacher.assignedRole,
        year: teacher.academicYear,
        reg: liveReg,
        card: liveCard,
      },
      badge,
      detailNote: superseded
        ? 'A newer card was reissued for this staff member. This previous card is revoked.'
        : 'Matched live against Biftu Bari Secondary School local registry.',
    };
  }

  const archived = snapshot.previousTranscripts?.find(
    (pt) => pt.studentId === parsed.id,
  );
  if (archived) {
    const liveReg: RegistrationStatus =
      archived.decision === 'Graduated' ? 'Graduated' : parsed.reg;
    const liveCard: CardStatus =
      parsed.card === 'Revoked' ? 'Revoked' : 'Expired';
    return {
      exists: true,
      payload: {
        ...parsed,
        reg: liveReg,
        card: liveCard,
      },
      badge: computeVerificationBadge(liveReg, liveCard),
      detailNote: 'Matched in archived school transcript records.',
    };
  }

  return {
    exists: false,
    payload: {
      ...parsed,
      card: 'Revoked',
    },
    badge: {
      label: 'NOT FOUND • DELETED OR PURGED',
      tone: 'danger',
      valid: false,
    },
    detailNote: 'Record no longer exists in Biftu Bari Secondary School registry.',
  };
}
