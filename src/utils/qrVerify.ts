import type {
  PublicVerificationPayload,
  StudentRecord,
  TeacherRecord,
} from '../types/school';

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

const CANONICAL_VERIFY_BASE = 'https://biftu-bari-school-2026.vercel.app';

/**
 * Builds a strictly zero-PII verification token.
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
  };
  const token = base64UrlEncode(JSON.stringify(payload));
  return `${CANONICAL_VERIFY_BASE}/?verify=1&id=${encodeURIComponent(student.id)}&t=${encodeURIComponent(token)}`;
}

export function buildTeacherVerificationUrl(teacher: TeacherRecord): string {
  const payload: PublicVerificationPayload = {
    v: 1,
    id: teacher.id,
    name: teacher.fullName,
    role: 'Teacher',
    detail: teacher.assignedRole,
    year: teacher.academicYear,
    reg: teacher.registrationStatus,
    card: teacher.cardStatus,
    school: 'Biftu Bari Secondary School',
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
    return {
      v: 1,
      id: String(raw.id),
      name: String(raw.name),
      role: raw.role === 'Teacher' ? 'Teacher' : 'Student',
      detail: String(raw.detail || ''),
      year: String(raw.year || ''),
      reg:
        raw.reg === 'Transferred' || raw.reg === 'Withdrawn'
          ? raw.reg
          : 'Active',
      card:
        raw.card === 'Revoked' || raw.card === 'Expired' ? raw.card : 'Active',
      school: 'Biftu Bari Secondary School',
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
    return url.searchParams.get('t');
  } catch {
    const match = trimmed.match(/[?&]t=([^&]+)/);
    return match ? decodeURIComponent(match[1]) : null;
  }
}

export function computeVerificationBadge(
  reg: string,
  card: string,
): {
  label: string;
  tone: 'success' | 'warning' | 'danger';
  valid: boolean;
} {
  if (reg === 'Transferred') {
    return {label: 'TRANSFERRED', tone: 'warning', valid: false};
  }
  if (reg === 'Withdrawn') {
    return {label: 'WITHDRAWN', tone: 'danger', valid: false};
  }
  if (card === 'Revoked') {
    return {label: 'REVOKED', tone: 'danger', valid: false};
  }
  if (card === 'Expired') {
    return {label: 'INVALID / EXPIRED', tone: 'danger', valid: false};
  }
  if (reg === 'Active' && card === 'Active') {
    return {label: 'REGISTERED • CARD ACTIVE', tone: 'success', valid: true};
  }
  return {label: 'INVALID', tone: 'danger', valid: false};
}
