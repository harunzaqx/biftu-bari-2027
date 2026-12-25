import type {D1Database, R2Bucket} from './worker-types';
import type {TelegramCardSlot} from './telegramCardRenderer';

export type TelegramLang = 'OM' | 'AM' | 'EN';

export interface TelegramEnrollmentEnv {
  DB: D1Database;
  MEDIA: R2Bucket;
  ALLOWED_ORIGINS?: string;
  PUBLIC_SITE_URL?: string;
  PUBLIC_SITE_ORIGIN?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_ADMIN_CHAT_ID?: string;
}

export interface TelegramRegFileMeta {
  r2DraftKey: string;
  telegramFileId: string;
  kind: 'photo' | 'document';
  contentType: string;
  byteSize: number;
}

export interface TelegramRegDraft {
  step:
    | 'choose_category'
    | 'choose_new_subtype'
    | 'enr_id'
    | 'g8_code'
    | 'oeb_id_opt'
    | 'oeb_id_req'
    | 'prev_school'
    | 'transfer_cert_no'
    | 'last_grade'
    | 'target_grade'
    | 'target_stream'
    | 'returning_oeb_opt'
    | 'full_name'
    | 'mother_name'
    | 'gender'
    | 'dob_ec'
    | 'student_phone'
    | 'fin_opt'
    | 'fan_opt'
    | 'address'
    | 'emergency_name'
    | 'emergency_phone'
    | 'portal_password'
    | 'STEP_4_PORTRAIT'
    | 'upload_portrait'
    | 'upload_ministry_card'
    | 'upload_transcript'
    | 'tx_ref'
    | 'upload_receipt'
    | 'confirm_preview';
  studentType?: 'New' | 'Promoted' | 'Repeated';
  newAdmissionSubtype?: 'GRADE_9' | 'TRANSFERRED';
  detectedReturningEnr?: string;
  enrollmentNumber?: string;
  existingFolderId?: string;
  grade?: number;
  section?: string;
  stream?: 'General' | 'Natural Science' | 'Social Science';
  previousStream?: 'General' | 'Natural Science' | 'Social Science';
  grade8AdmissionCode?: string;
  oebStuCode?: string;
  previousSchool?: string;
  transferCertNo?: string;
  lastGradeCompleted?: string;
  fullName?: string;
  motherName?: string;
  gender?: 'Male' | 'Female';
  dateOfBirthIso?: string;
  dateOfBirthDisplay?: string;
  phone?: string;
  fin?: string;
  fan?: string;
  address?: string;
  addressParts?: {
    region: string;
    zone: string;
    woreda: string;
    town: string;
    kebele: string;
  };
  emergencyContactName?: string;
  emergencyContactNumber?: string;
  portalCredSalt?: string;
  portalCredHash?: string;
  paymentTxRef?: string;
  portraitFile?: TelegramRegFileMeta;
  ministryCardFile?: TelegramRegFileMeta;
  transcriptFile?: TelegramRegFileMeta;
  receiptFile?: TelegramRegFileMeta;
  activeWizardMessageId?: number;
  lastPromptMessageId?: number;
  transientPromptIds?: number[];
  retakePortraitOnly?: boolean;
  pendingWarn?: {
    field: DuplicateCheckField;
    step: TelegramRegDraft['step'];
    value: string;
  };
  startedAt: string;
}

export type DuplicateCheckField =
  | 'fullName'
  | 'motherName'
  | 'oebStuCode'
  | 'grade8AdmissionCode'
  | 'fin'
  | 'fan'
  | 'paymentTxRef'
  | 'phone'
  | 'emergencyContactNumber'
  | 'transferCertNo';

export interface DuplicateCheckResult {
  exists: boolean;
  source: 'STUDENT_ROSTER' | 'PENDING_APPLICATION' | null;
  severity: 'BLOCK' | 'WARN' | null;
}

export interface PublicEnrollmentConfigLite {
  schoolName: string;
  academicYear: string;
  bankName: string;
  accountHolderName: string;
  accountNumber: string;
  paymentInstruction: string;
  newGrade9FeeEtb: number;
  newTransferredFeeEtb: number;
  promotedFeeEtb: number;
  repeatedFeeEtb: number;
}

export interface TelegramMessageMediaInput {
  photo?: Array<{file_id?: string; width?: number; height?: number; file_size?: number}>;
  document?: {file_id?: string; mime_type?: string; file_name?: string; file_size?: number};
  sticker?: {file_id?: string};
  voice?: {file_id?: string};
  audio?: {file_id?: string};
  video?: {file_id?: string};
  video_note?: {file_id?: string};
  animation?: {file_id?: string};
}

export interface InlineBtn {
  text: string;
  callback_data?: string;
  url?: string;
  web_app?: {url: string};
}

export interface EnrollmentWizardDeps {
  callTelegramApi: <T = unknown>(
    botToken: string,
    method: string,
    payload?: Record<string, unknown>,
  ) => Promise<{ok: boolean; result?: T; description?: string}>;
  sendTelegramMessage: (
    botToken: string,
    chatId: string,
    htmlText: string,
    inlineKeyboard?: InlineBtn[][],
  ) => Promise<boolean>;
  sendTelegramMessageWithId: (
    botToken: string,
    chatId: string,
    htmlText: string,
    inlineKeyboard?: InlineBtn[][],
  ) => Promise<{ok: boolean; messageId?: number}>;
  sendTelegramPhotoBytes?: (
    botToken: string,
    chatId: string,
    bytes: ArrayBuffer | Uint8Array,
    contentType: string,
    captionHtml?: string,
    inlineKeyboard?: InlineBtn[][],
  ) => Promise<{ok: boolean; messageId?: number}>;
  sendCelebrationMedia?: (
    botToken: string,
    chatId: string,
    env: TelegramEnrollmentEnv,
  ) => Promise<void>;
  editTelegramMessage: (
    botToken: string,
    chatId: string,
    messageId: number,
    htmlText: string,
    inlineKeyboard?: InlineBtn[][],
    isCaptionMessage?: boolean,
  ) => Promise<{ok: boolean; notModified?: boolean; description?: string; errorCode?: number}>;
  renderBotCard?: (
    botToken: string,
    chatId: string,
    slotKey: TelegramCardSlot,
    htmlCaption: string,
    inlineKeyboard?: InlineBtn[][],
    targetMessageId?: number,
    opts?: {allowLongSplit?: boolean; isCaptionMessage?: boolean; headerCaption?: string},
  ) => Promise<{
    ok: boolean;
    messageId?: number;
    secondaryMessageId?: number;
    mediaType?: 'photo' | 'animation';
    isCaptionMessage?: boolean;
  }>;
  deleteTelegramMessage: (botToken: string, chatId: string, messageId?: number) => Promise<void>;
  readPublicEnrollmentConfig: (db: D1Database) => Promise<PublicEnrollmentConfigLite>;
  resolvePublicSiteOrigin: (env: TelegramEnrollmentEnv, request?: Request) => string;
  normalizePhoneComparable: (raw: unknown) => string;
  extractEmergencyNumber: (obj: Record<string, unknown>) => string;
  extractEmergencyName: (obj: Record<string, unknown>) => string;
  checkEnrollmentFieldDuplicate?: (
    env: TelegramEnrollmentEnv,
    field: DuplicateCheckField,
    rawValue: unknown,
    opts?: {excludeEnrollmentId?: string},
  ) => Promise<DuplicateCheckResult>;
  isEnrollmentPaused: (env: TelegramEnrollmentEnv) => Promise<{paused: boolean; message?: string}>;
}

const MAX_PORTRAIT_BYTES = 3 * 1024 * 1024;
const MAX_DOCUMENT_BYTES = 3 * 1024 * 1024;
const MIN_PORTRAIT_DIMENSION_PX = 240;
const ALLOWED_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const ALLOWED_DOC_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'application/pdf']);

function escapeHtml(raw: unknown): string {
  const str = typeof raw === 'string' ? raw : raw == null ? '' : String(raw);
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export async function hashPortalPasswordWithFreshSalt(
  password: string,
): Promise<{passwordSalt: string; passwordHash: string}> {
  const saltBytes = new Uint8Array(16);
  crypto.getRandomValues(saltBytes);
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBytes.buffer,
      iterations: 100000,
      hash: 'SHA-256',
    },
    keyMaterial,
    256,
  );
  return {
    passwordSalt: bytesToBase64(saltBytes),
    passwordHash: bytesToBase64(new Uint8Array(derivedBits)),
  };
}

const ENROLLMENT_FIREWALL_BLOCK_MESSAGE =
  'Links, code, SQL syntax, or special script characters are not allowed.';

const DANGEROUS_URL_OR_SCHEME_RE =
  /(?:https?:\/\/|ftp:\/\/|file:\/\/|javascript:|vbscript:|data:|mailto:|(?:^|[\s(])(?:www\.|t\.me\/|telegram\.me\/|wa\.me\/|bit\.ly\/)|\.(?:com|net|org|io|xyz|edu|gov|info|biz|me|tv|co|app|dev|uk|et|ru|cn|tk|top|site|online|shop|club|vip|ly|gg|link)(?=$|[^a-zA-Z0-9]))/i;
const DANGEROUS_TAG_OR_HANDLER_RE =
  /<\/?\s*[a-zA-Z!?]|<|>|\bon(?:error|load|click|mouseover|focus|submit|change|input)\s*=/i;
const DANGEROUS_CODE_SYNTAX_RE =
  /[{}\[\];`]|=>|\$\{|\b(?:function|eval|alert|prompt|confirm)\s*\(|\bnew\s+Function\b|\b(?:window|document|process)\s*\./i;
const DANGEROUS_SQL_RE =
  /(?:\b(?:SELECT|INSERT|UPDATE|DELETE|DROP|UNION|ALTER|EXEC|TRUNCATE)\b\s+|--|\/\*|\*\/|\b(?:OR|AND)\s+1\s*=\s*1\b)/i;

export const ENROLLMENT_PERSON_NAME_WHITELIST_RE =
  /^[A-Za-z\u00C0-\u024F\u1200-\u137F\u1380-\u139F\u2D80-\u2DDF\uAB00-\uAB2F\s'’.-]+$/;
export const ENROLLMENT_SCHOOL_NAME_WHITELIST_RE =
  /^[A-Za-z0-9\u00C0-\u024F\u1200-\u137F\u1380-\u139F\u2D80-\u2DDF\uAB00-\uAB2F\s'’.-]+$/;
export const ENROLLMENT_ADDRESS_WHITELIST_RE =
  /^[A-Za-z0-9\u00C0-\u024F\u1200-\u137F\u1380-\u139F\u2D80-\u2DDF\uAB00-\uAB2F\s,/-]+$/;
export const ENROLLMENT_PHONE_WHITELIST_RE = /^[0-9+\s-]+$/;
export const ENROLLMENT_ALNUM_HYPHEN_WHITELIST_RE = /^[A-Za-z0-9-]+$/;
export const ENROLLMENT_RETURNING_ENR_DETECT_RE = /\bENR-\d{4}-\d{3,5}\b/i;

export function hasDangerousEnrollmentText(rawValue: unknown): boolean {
  if (typeof rawValue !== 'string' || !rawValue) return false;
  return (
    DANGEROUS_URL_OR_SCHEME_RE.test(rawValue) ||
    DANGEROUS_TAG_OR_HANDLER_RE.test(rawValue) ||
    DANGEROUS_CODE_SYNTAX_RE.test(rawValue) ||
    DANGEROUS_SQL_RE.test(rawValue)
  );
}

export function hasUnsafePdfActiveContent(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 5) return true;
  if (
    bytes[0] !== 0x25 ||
    bytes[1] !== 0x50 ||
    bytes[2] !== 0x44 ||
    bytes[3] !== 0x46 ||
    bytes[4] !== 0x2d
  ) {
    return true;
  }
  const text = new TextDecoder('latin1').decode(bytes);
  return /\/(?:JavaScript|JS|OpenAction|Launch)(?=[\s<\[(\/>]|$)/.test(text);
}

function hasEmbeddedHtmlOrScriptHeader(bytes: Uint8Array): boolean {
  const limit = Math.min(bytes.byteLength, 512);
  let head = '';
  for (let i = 0; i < limit; i += 1) {
    head += String.fromCharCode(bytes[i]);
  }
  const lower = head.trimStart().toLowerCase();
  return (
    lower.includes('<script') ||
    lower.includes('<svg') ||
    lower.includes('<html') ||
    lower.includes('<!doctype') ||
    lower.includes('<?xml')
  );
}

export function sniffMagicMime(bytes: Uint8Array, allowed: Set<string>): string | null {
  let detected: string | null = null;
  if (bytes.byteLength >= 8) {
    if (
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
    } else if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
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
      bytes[0] === 0x47 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x38
    ) {
      detected = 'image/gif';
    } else if (
      bytes[4] === 0x66 &&
      bytes[5] === 0x74 &&
      bytes[6] === 0x79 &&
      bytes[7] === 0x70
    ) {
      detected = 'video/mp4';
    } else if (
      bytes[0] === 0x25 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x44 &&
      bytes[3] === 0x46 &&
      bytes[4] === 0x2d
    ) {
      detected = 'application/pdf';
    }
  } else if (
    bytes.length >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  ) {
    detected = 'application/pdf';
  } else if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    detected = 'image/jpeg';
  }
  return detected && allowed.has(detected) ? detected : null;
}

export function verifySafeBinaryUpload(
  bytes: Uint8Array,
  allowedTypes: Set<string>,
):
  | {ok: true; contentType: string}
  | {ok: false; reason: 'invalid_mime' | 'unsafe_pdf' | 'corrupt_header'} {
  if (!bytes || bytes.byteLength < 8) {
    return {ok: false, reason: 'corrupt_header'};
  }
  if (hasEmbeddedHtmlOrScriptHeader(bytes)) {
    return {ok: false, reason: 'invalid_mime'};
  }
  const detected = sniffMagicMime(bytes, allowedTypes);
  if (!detected) {
    return {ok: false, reason: 'invalid_mime'};
  }
  if (detected === 'application/pdf' && hasUnsafePdfActiveContent(bytes)) {
    return {ok: false, reason: 'unsafe_pdf'};
  }
  return {ok: true, contentType: detected};
}

const SKIP_PAYLOAD_TEXT_KEYS = new Set([
  'receiptDataUrl',
  'portraitDataUrl',
  'transcriptDataUrl',
  'ministryCardDataUrl',
  'grade8MinistryCardDataUrl',
  'portalCredential',
]);

export function assertCleanEnrollmentPayload(
  payload: Record<string, unknown>,
  opts?: {
    studentType?: 'New' | 'Promoted' | 'Repeated';
    newAdmissionSubtype?: 'GRADE_9' | 'TRANSFERRED';
  },
): {ok: true} | {ok: false; error: string; field?: string} {
  for (const [key, value] of Object.entries(payload)) {
    if (SKIP_PAYLOAD_TEXT_KEYS.has(key)) continue;
    if (typeof value === 'string') {
      if (hasDangerousEnrollmentText(value)) {
        return {ok: false, error: ENROLLMENT_FIREWALL_BLOCK_MESSAGE, field: key};
      }
    } else if (key === 'addressParts' && value && typeof value === 'object' && !Array.isArray(value)) {
      for (const [subKey, subVal] of Object.entries(value as Record<string, unknown>)) {
        if (typeof subVal === 'string') {
          if (hasDangerousEnrollmentText(subVal)) {
            return {
              ok: false,
              error: ENROLLMENT_FIREWALL_BLOCK_MESSAGE,
              field: `addressParts.${subKey}`,
            };
          }
          const trimmedSub = subVal.trim();
          if (trimmedSub && !ENROLLMENT_ADDRESS_WHITELIST_RE.test(trimmedSub)) {
            return {
              ok: false,
              error: ENROLLMENT_FIREWALL_BLOCK_MESSAGE,
              field: `addressParts.${subKey}`,
            };
          }
        }
      }
    }
  }

  const checkFieldRegex = (field: string, re: RegExp, raw?: unknown): string | null => {
    if (typeof raw !== 'string') return null;
    const val = raw.trim();
    if (!val) return null;
    return re.test(val) ? null : field;
  };

  const nameFields = ['fullName', 'motherName', 'emergencyContactName'] as const;
  for (const f of nameFields) {
    const bad = checkFieldRegex(f, ENROLLMENT_PERSON_NAME_WHITELIST_RE, payload[f]);
    if (bad) return {ok: false, error: ENROLLMENT_FIREWALL_BLOCK_MESSAGE, field: bad};
  }

  const badSchool = checkFieldRegex(
    'previousSchool',
    ENROLLMENT_SCHOOL_NAME_WHITELIST_RE,
    payload.previousSchool,
  );
  if (badSchool) return {ok: false, error: ENROLLMENT_FIREWALL_BLOCK_MESSAGE, field: badSchool};

  for (const addrField of ['address', 'originAddress'] as const) {
    const badAddr = checkFieldRegex(addrField, ENROLLMENT_ADDRESS_WHITELIST_RE, payload[addrField]);
    if (badAddr) return {ok: false, error: ENROLLMENT_FIREWALL_BLOCK_MESSAGE, field: badAddr};
  }

  for (const phoneField of ['phone', 'emergencyContactNumber'] as const) {
    const badPhone = checkFieldRegex(phoneField, ENROLLMENT_PHONE_WHITELIST_RE, payload[phoneField]);
    if (badPhone) return {ok: false, error: ENROLLMENT_FIREWALL_BLOCK_MESSAGE, field: badPhone};
  }

  const digitRules: Array<[string, RegExp]> = [
    ['grade8AdmissionCode', /^\d{7}$/],
    ['oebStuCode', /^\d{4,20}$/],
    ['fin', /^\d{12}$/],
    ['fan', /^\d{16}$/],
  ];
  for (const [f, re] of digitRules) {
    const raw = payload[f];
    if (typeof raw === 'string' && raw.trim()) {
      if (!re.test(raw.trim())) {
        return {
          ok: false,
          error: `${f} must contain digits only in the required format.`,
          field: f,
        };
      }
    }
  }

  for (const refField of ['transferCertNo', 'paymentTxRef', 'paymentReference'] as const) {
    const raw = payload[refField];
    if (typeof raw === 'string' && raw.trim()) {
      if (!ENROLLMENT_ALNUM_HYPHEN_WHITELIST_RE.test(raw.trim())) {
        return {
          ok: false,
          error: ENROLLMENT_FIREWALL_BLOCK_MESSAGE,
          field: refField,
        };
      }
    }
  }

  if (typeof payload.enrollmentNumber === 'string' && payload.enrollmentNumber.trim()) {
    if (!/^ENR-[A-Za-z0-9-]+$/.test(payload.enrollmentNumber.trim())) {
      return {
        ok: false,
        error: ENROLLMENT_FIREWALL_BLOCK_MESSAGE,
        field: 'enrollmentNumber',
      };
    }
  }

  if (opts?.studentType === 'New') {
    const subtype =
      opts.newAdmissionSubtype ||
      (payload.newAdmissionSubtype === 'TRANSFERRED' ? 'TRANSFERRED' : 'GRADE_9');
    const gradeVal = Number(payload.grade);
    const streamVal = typeof payload.stream === 'string' ? payload.stream.trim() : '';
    const lastGradeRaw =
      typeof payload.lastGradeCompleted === 'string'
        ? payload.lastGradeCompleted.trim()
        : typeof payload.lastGrade === 'string'
          ? payload.lastGrade.trim()
          : '';
    if (subtype === 'GRADE_9') {
      if (Number.isFinite(gradeVal) && gradeVal !== 9) {
        return {ok: false, error: 'Grade 9 admission must target Grade 9.', field: 'grade'};
      }
      if (streamVal && streamVal !== 'General') {
        return {ok: false, error: 'Grade 9 admission must use General stream.', field: 'stream'};
      }
    } else if (subtype === 'TRANSFERRED') {
      const normalizedLast = /^grade\s*8$|^8$/i.test(lastGradeRaw)
        ? 'Grade 8'
        : /^grade\s*9$|^9$/i.test(lastGradeRaw)
          ? 'Grade 9'
          : /^grade\s*10$|^10$/i.test(lastGradeRaw)
            ? 'Grade 10'
            : /^grade\s*11$|^11$/i.test(lastGradeRaw)
              ? 'Grade 11'
              : '';
      if (!normalizedLast) {
        return {
          ok: false,
          error: 'Last grade completed must be Grade 8, Grade 9, Grade 10, or Grade 11.',
          field: 'lastGradeCompleted',
        };
      }
      if (normalizedLast === 'Grade 8' && (gradeVal !== 9 || (streamVal && streamVal !== 'General'))) {
        return {
          ok: false,
          error: 'Students transferring after Grade 8 must enroll in Grade 9 (General stream).',
          field: 'grade',
        };
      }
      if (normalizedLast === 'Grade 9' && (gradeVal !== 10 || (streamVal && streamVal !== 'General'))) {
        return {
          ok: false,
          error: 'Students transferring after Grade 9 must enroll in Grade 10 (General stream).',
          field: 'grade',
        };
      }
      if (
        normalizedLast === 'Grade 10' &&
        ((gradeVal !== 11 && gradeVal !== 12) ||
          (streamVal && streamVal !== 'Natural Science' && streamVal !== 'Social Science'))
      ) {
        return {
          ok: false,
          error:
            'Students transferring after Grade 10 must enroll in Grade 11 or 12 (Natural Science or Social Science).',
          field: 'grade',
        };
      }
      if (
        normalizedLast === 'Grade 11' &&
        (gradeVal !== 12 ||
          (streamVal && streamVal !== 'Natural Science' && streamVal !== 'Social Science'))
      ) {
        return {
          ok: false,
          error:
            'Students transferring after Grade 11 must enroll in Grade 12 (Natural Science or Social Science).',
          field: 'grade',
        };
      }
    }
  }

  return {ok: true};
}

function validateImageQualityAndHeaders(
  bytes: Uint8Array,
  mime: string,
  width: number,
  height: number,
): boolean {
  // Check basic header/container completeness
  if (mime === 'image/png') {
    if (bytes.length < 33) return false;
    // IHDR chunk follows 8-byte PNG signature
    const hasIhdr =
      bytes[12] === 0x49 &&
      bytes[13] === 0x48 &&
      bytes[14] === 0x44 &&
      bytes[15] === 0x52;
    if (!hasIhdr) return false;
  } else if (mime === 'image/jpeg') {
    if (bytes.length < 200) return false;
  } else if (mime === 'image/webp') {
    if (bytes.length < 32) return false;
  }

  // Blank or solid-color compressed portrait guard: minimum bytes & bytes-per-pixel density
  const pixelCount = Math.max(1, width * height);
  if (bytes.byteLength < 3500 || bytes.byteLength / pixelCount < 0.01) {
    return false;
  }

  // Sample interior payload bytes to reject uniform/zero-filled/corrupted images
  const startOffset = Math.min(bytes.length, 64);
  const endOffset = Math.max(startOffset, bytes.length - 16);
  const span = endOffset - startOffset;
  if (span < 64) return false;

  const sampleTarget = Math.min(1024, span);
  const step = Math.max(1, Math.floor(span / sampleTarget));
  const seen = new Set<number>();
  let sum = 0;
  let sumSq = 0;
  let count = 0;
  for (let i = startOffset; i < endOffset; i += step) {
    const b = bytes[i];
    seen.add(b);
    sum += b;
    sumSq += b * b;
    count += 1;
  }
  if (count < 16 || seen.size < 20) return false;
  const mean = sum / count;
  const variance = sumSq / count - mean * mean;
  return Number.isFinite(variance) && variance >= 100;
}

function sanitizeDraftChatKey(chatId: string): string {
  return chatId.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64);
}

export async function cleanTrackedMessages(
  botToken: string,
  chatId: string,
  deleteFn: (botToken: string, chatId: string, messageId?: number) => Promise<void>,
  ids: Array<number | undefined | null>,
): Promise<void> {
  const unique = Array.from(
    new Set(
      ids.filter((id): id is number => typeof id === 'number' && Number.isInteger(id) && id > 0),
    ),
  );
  if (unique.length === 0) return;
  await Promise.all(
    unique.map(async (id) => {
      try {
        await deleteFn(botToken, chatId, id);
      } catch {
        // Ignore Telegram delete permission quirks / 48h limits so flow never aborts
      }
    }),
  );
}

async function cleanupWizardPrompts(
  botToken: string,
  chatId: string,
  draft: TelegramRegDraft | undefined,
  deps: Pick<EnrollmentWizardDeps, 'deleteTelegramMessage'>,
  ...extraIds: Array<number | undefined | null>
): Promise<void> {
  const toDelete: Array<number | undefined | null> = [
    draft?.activeWizardMessageId,
    draft?.lastPromptMessageId,
    ...(draft?.transientPromptIds ?? []),
    ...extraIds,
  ];
  if (draft) {
    draft.activeWizardMessageId = undefined;
    draft.lastPromptMessageId = undefined;
    draft.transientPromptIds = undefined;
  }
  await cleanTrackedMessages(botToken, chatId, deps.deleteTelegramMessage, toDelete);
}

function mapRegStepToCardSlot(draft: TelegramRegDraft): TelegramCardSlot {
  switch (draft.step) {
    case 'choose_category':
      return 'register_home';
    case 'choose_new_subtype':
    case 'enr_id':
      return 'register_step1_category';
    case 'g8_code':
    case 'oeb_id_opt':
    case 'oeb_id_req':
    case 'prev_school':
    case 'transfer_cert_no':
    case 'last_grade':
    case 'target_grade':
    case 'target_stream':
    case 'returning_oeb_opt':
      return 'register_step2_codes';
    case 'full_name':
    case 'mother_name':
    case 'gender':
    case 'dob_ec':
    case 'student_phone':
    case 'fin_opt':
    case 'fan_opt':
    case 'address':
    case 'emergency_name':
    case 'emergency_phone':
    case 'portal_password':
      return 'register_step3_personal';
    case 'STEP_4_PORTRAIT':
    case 'upload_portrait':
      return 'register_step4_selfie';
    case 'upload_ministry_card':
    case 'upload_transcript':
      return 'register_step4_documents';
    case 'tx_ref':
    case 'upload_receipt':
      return 'register_step4_payment';
    case 'confirm_preview':
      return 'register_preview';
    default:
      return 'register_home';
  }
}

async function sendWizardPrompt(
  botToken: string,
  chatId: string,
  draft: TelegramRegDraft,
  deps: EnrollmentWizardDeps,
  persistDraft: (draft?: TelegramRegDraft) => Promise<void>,
  htmlText: string,
  inlineKeyboard?: InlineBtn[][],
  preferredMessageId?: number,
  isCaptionMessage?: boolean,
): Promise<void> {
  const targetMessageId = preferredMessageId ?? draft.activeWizardMessageId ?? draft.lastPromptMessageId;
  if (targetMessageId) {
    draft.activeWizardMessageId = targetMessageId;
    draft.lastPromptMessageId = targetMessageId;
    draft.transientPromptIds = Array.from(
      new Set([...(draft.transientPromptIds ?? []), targetMessageId]),
    );
  }
  // Persist draft.step and activeWizardMessageId in D1 before calling Telegram API
  await persistDraft(draft);

  if (deps.renderBotCard) {
    const slotKey = mapRegStepToCardSlot(draft);
    const rendered = await deps.renderBotCard(
      botToken,
      chatId,
      slotKey,
      htmlText,
      inlineKeyboard,
      targetMessageId,
      {allowLongSplit: true, isCaptionMessage},
    );
    if (rendered.ok) {
      const nextIds = Array.from(
        new Set(
          [rendered.messageId ?? draft.activeWizardMessageId, rendered.secondaryMessageId].filter(
            (id): id is number => typeof id === 'number' && Number.isInteger(id) && id > 0,
          ),
        ),
      );
      const changedMain = Boolean(
        rendered.messageId && rendered.messageId !== draft.activeWizardMessageId,
      );
      const prevIds = draft.transientPromptIds ?? [];
      const changedIds =
        nextIds.length !== prevIds.length || nextIds.some((id, idx) => prevIds[idx] !== id);
      if (changedMain || changedIds) {
        if (rendered.messageId) {
          draft.activeWizardMessageId = rendered.messageId;
          draft.lastPromptMessageId = rendered.messageId;
        }
        draft.transientPromptIds = nextIds;
        await persistDraft(draft);
      }
      return;
    }
  }

  if (targetMessageId) {
    const edited = await deps.editTelegramMessage(
      botToken,
      chatId,
      targetMessageId,
      htmlText,
      inlineKeyboard,
      isCaptionMessage,
    );
    if (edited.ok) {
      return;
    }
    // Message was too old (>48h), deleted, or exceeded photo caption limit — remove stale card before sending fresh one
    await cleanTrackedMessages(botToken, chatId, deps.deleteTelegramMessage, [targetMessageId]);
  }

  // Fallback to sendMessage and update activeWizardMessageId only if uneditable or missing
  const sent = await deps.sendTelegramMessageWithId(botToken, chatId, htmlText, inlineKeyboard);
  if (sent.messageId) {
    draft.activeWizardMessageId = sent.messageId;
    draft.lastPromptMessageId = sent.messageId;
    draft.transientPromptIds = [sent.messageId];
    await persistDraft(draft);
  }
}

export async function cleanupDraftR2Files(
  r2: R2Bucket,
  draft?: TelegramRegDraft,
): Promise<void> {
  if (!draft) return;
  const keys = [
    draft.portraitFile?.r2DraftKey,
    draft.ministryCardFile?.r2DraftKey,
    draft.transcriptFile?.r2DraftKey,
    draft.receiptFile?.r2DraftKey,
  ].filter((k): k is string => Boolean(k));
  await Promise.all(keys.map((k) => r2.delete(k).catch(() => {})));
}

function resolveDraftFee(draft: TelegramRegDraft, cfg: PublicEnrollmentConfigLite): number {
  if (draft.studentType === 'New') {
    return draft.newAdmissionSubtype === 'TRANSFERRED'
      ? Number(cfg.newTransferredFeeEtb || 0)
      : Number(cfg.newGrade9FeeEtb || 0);
  }
  if (draft.studentType === 'Promoted') {
    return Number(cfg.promotedFeeEtb || 0);
  }
  return Number(cfg.repeatedFeeEtb || 0);
}

export function parseEthiopianDobInput(
  raw: string,
): {iso: string; display: string} | null {
  const clean = raw.trim();
  let day = 0;
  let month = 0;
  let year = 0;

  const dmy = /^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/.exec(clean);
  const ymd = /^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/.exec(clean);

  if (dmy) {
    day = Number(dmy[1]);
    month = Number(dmy[2]);
    year = Number(dmy[3]);
  } else if (ymd) {
    year = Number(ymd[1]);
    month = Number(ymd[2]);
    day = Number(ymd[3]);
  } else {
    return null;
  }

  if (!Number.isInteger(year) || year < 1970 || year > 2025) return null;
  if (!Number.isInteger(month) || month < 1 || month > 13) return null;
  const maxDay = month === 13 ? 6 : 30;
  if (!Number.isInteger(day) || day < 1 || day > maxDay) return null;

  const dd = String(day).padStart(2, '0');
  const mm = String(month).padStart(2, '0');
  const yyyy = String(year);
  return {
    iso: `${yyyy}-${mm}-${dd}`,
    display: `${dd}/${mm}/${yyyy}`,
  };
}

function parseAddressPartsInput(raw: string): {
  address: string;
  addressParts: {region: string; zone: string; woreda: string; town: string; kebele: string};
} | null {
  const clean = raw.trim().replace(/\s+/g, ' ');
  if (clean.length < 3) return null;
  const parts = clean
    .split(/[\/,;]+/)
    .map((p) => p.trim().slice(0, 80))
    .filter(Boolean);
  const region = parts[0] || clean.slice(0, 80);
  const zone = parts[1] || '';
  const woreda = parts[2] || '';
  const town = parts.length >= 5 ? parts[3] : '';
  const kebele = parts.length >= 5 ? parts[4] : parts[3] || '';
  return {
    address: clean.slice(0, 240),
    addressParts: {region, zone, woreda, town, kebele},
  };
}

const REG_COPY = {
  OM: {
    stepPrefix: 'Tarkaanfii',
    step0Title: '🎓 <b>Galmee Online — Mana Barumsaa Biiftuu Barii</b>',
    step0Guard:
      '<blockquote>⚠️ <b>Kanaan dura Mana Barumsaa Biiftuu Barii keessa barachaa turtanii?</b>\nYoo barataa deebi’aa taatan <b>Darbaa (Promoted)</b> ykn <b>Irra Deebi’aa (Repeated)</b> filadhaa — gonkumaa <b>Barataa Haaraa (New)</b> hin filatinaa.</blockquote>',
    step0TutorialTip:
      '<i>💡 Yeroo jalqabaatiif galmaa’aa jirtuu? Dogoggora irraa of eeguuf dura <b>🎬 Tutorial</b> ilaalaa.</i>',
    btnWatchTutorial: '🎬 Tutorial Ilaali (Viidiyoo)',
    btnTutorialShort: '🎬 Tutorial',
    btnForgotEnr: '🪪 ID ENR Koo Dagadheera',
    btnCatNew: '🆕 Barataa Haaraa (New Student)',
    btnCatPromoted: '⬆️ Darbaa (Promoted)',
    btnCatRepeated: '🔁 Irra Deebi’aa (Repeated)',
    btnCancelReg: '✖️ Galmee Haqi',
    btnSkip: '⏭ Irra Darbi (Skip)',
    btnRestart: '✏️ Fooyyessi (Jalqabaa)',
    btnConfirmSubmit: '✅ Mirkaneessi &amp; Ergi',
    chooseSubtypePrompt:
      '📝 <b>Tarkaanfii 1.1/4 • Gosa Barataa Haaraa</b>\nKaffaltii fi dokumentii sirrii isiniif agarsiisuuf gosa galmee keessanii filadhaa.',
    btnSubGrade9: '🎓 Galmee Kutaa 9ffaa',
    btnSubTransferred: '🔄 Jijjiirraa (Transferred)',
    askEnrId:
      '🆔 <b>Tarkaanfii 1.1/4 • ID Barataa Deebi’aa (ENR)</b>\nGalmee keessan duraanii adda baasuuf lakkoofsa eenyummaa barataa keessanii barreessaa.\n<i>Fakkeenya:</i> <code>ENR-2019-0001</code>',
    enrNotFound:
      '❌ <b>Barataan Hin Argamne</b>\nBarataan ID kanaan galmaa’e hin argamne. Lakkoofsa isaa mirkaneeffadhaa ykn "ID ENR Koo Dagadheera" tuqaa.',
    askG8Code:
      '🆔 <b>Tarkaanfii 2.1/4 • Koodii Qormaata Kutaa 8ffaa</b>\nKaardii miinistirii Kutaa 8ffaa irratti kan barreeffame koodii lakkoofsa 7 sirriitti (zeeroo jalqabaa osoo hin dhiisin) barreessaa.\n<i>Fakkeenya:</i> <code>0054391</code>',
    invalidG8Code:
      '⚠️ <b>Koodiin Sirrii Miti</b>\nKoodiin Kutaa 8ffaa lakkoofsa 7 qofa ta’uu qaba (qubee ykn iddoo duwwaa malee).\n<i>Fakkeenya:</i> <code>0054391</code>',
    askOebOpt:
      '🆔 <b>Tarkaanfii 2.2/4 • ID Barataa OEB / STU (Dirqama Miti)</b>\nYoo waraqaa barnootaa irratti qabaattan lakkoofsa 4–20 qofa galchaa, ykn <b>Irra Darbi</b> tuqaa.\n<i>Fakkeenya:</i> <code>2018001234</code>',
    askOebReq:
      '🆔 <b>Tarkaanfii 2.1/4 • ID Barataa OEB / STU (Dirqama)</b>\nBarataa jijjiirraa mirkaneessuuf lakkoofsa STU dijitii 4–20 qofa (qubee fi STU- malee) barreessaa.\n<i>Fakkeenya:</i> <code>2018001234</code>',
    invalidOeb:
      '⚠️ <b>ID OEB / STU Sirrii Miti</b>\nLakkoofsa qofa (dijitii 4–20) ta’uu qaba; qubee ykn <code>STU-</code> hin dabaliinaa.',
    askPrevSchool:
      '🏫 <b>Tarkaanfii 2.2/4 • Maqaa Mana Barumsaa Duraanii</b>\nTiraansikriiptii keessan mirkaneessuuf maqaa guutuu mana barumsaa itti barachaa turtan barreessaa.\n<i>Fakkeenya:</i> Kore Secondary School',
    askTransferCertNo:
      '📄 <b>Tarkaanfii 2.2.1/4 • Lakkoofsa Ragaa Jijjiirraa (Dirqama Miti)</b>\nWaraqaa jijjiirraa mana barumsaa duraanii irraa yoo qabaattan lakkoofsa isaa barreessaa, ykn <b>Irra Darbi</b> tuqaa.\n<i>Fakkeenya:</i> <code>TC-2018-0412</code>',
    askPrevStream:
      '🧭 <b>Tarkaanfii 2.5.1/4 • Stream Mana Barumsaa Duraanii</b>\nKutaa 11–12 irraa kan jijjiiramtan yoo ta’e, Stream mana barumsaa duraanii itti barachaa turtan filadhaa:',
    btnStreamNat: '🔬 Natural Science',
    btnStreamSoc: '⚖ Social Science',
    btnStreamGen: '📚 General',
    askReturningOebOpt:
      '🆔 <b>Tarkaanfii 1.2/4 • ID Barataa OEB / STU (Dirqama Miti)</b>\nYoo ID OEB/STU haaromsitan ykn galchuu barbaaddan lakkoofsa 4–20 qofa ergaa, ykn tuqaa itti fufaa.',
    btnKeepOeb: '✅ Isa Duraanii Eegi',
    askLastGrade:
      '🎓 <b>Tarkaanfii 2.3/4 • Kutaa Xumurame</b>\nKutaa itti aanutti sirriitti isin ramaduuf kutaa xumurtan armaan gaditti filadhaa:',
    askTargetGrade: 'Kutaa galmaa’uu barbaaddan filadhaa:',
    askTargetStream: 'Stream (Kutaa 11–12) filadhaa:',
    askFullName:
      '👤 <b>Tarkaanfii 3/4 • Maqaa Guutuu Barataa</b>\nGalmee fi kaardii eenyummaa irratti akka bahuuf maqaa guutuu barataa (Maqaa, Abbaa, Akaakayyuu) barreessaa.\n<i>Fakkeenya:</i> Tolaa Gammachuu Bultuu',
    invalidFullName:
      '⚠️ <b>Maqaan Guutuu Miti</b>\nMaaloo maqaa guutuu barataa (yoo xiqqaate maqaa 2–3, qubee qofa) sirriitti barreessaa.',
    askMotherName:
      '👩 <b>Tarkaanfii 3/4 • Maqaa Guutuu Haadhaa (Dirqama)</b>\nGalmee fi duuba kaardii eenyummaa irratti akka bahuuf maqaa guutuu haadhaa (yoo xiqqaate maqaa 2) barreessaa.\n<i>Fakkeenya:</i> Caaltuu Baqqalaa Tolaa',
    invalidMotherName:
      '⚠️ <b>Maqaan Haadhaa Guutuu Miti</b>\nMaaloo maqaa guutuu haadhaa (yoo xiqqaate maqaa 2, qubee qofa) sirriitti barreessaa.',
    askGender:
      '⚧️ <b>Tarkaanfii 3/4 • Saala (Gender)</b>\nGalmee barataa guutuuf saala barataa armaan gaditti filadhaa.',
    btnMale: '👨 Dhiira (Male)',
    btnFemale: '👩 Dubara (Female)',
    askDob:
      '🎂 <b>Tarkaanfii 3/4 • Guyyaa Dhalootaa (E.C.)</b>\nUmurii barataa galmeessuuf guyyaa dhalootaa Itoophiyaa (E.C.) bifa DD/MM/YYYY tiin ergaa.\n<i>Fakkeenya:</i> <code>14/05/2002</code>',
    invalidDob:
      '⚠️ <b>Guyyaan Dhalootaa Sirrii Miti</b>\nMaaloo guyyaa dhalootaa E.C. bifa DD/MM/YYYY tiin galchaa.\n<i>Fakkeenya:</i> <code>14/05/2002</code>',
    askStudentPhone:
      '📱 <b>Tarkaanfii 3/4 • Bilbila Barataa (Dirqama Miti)</b>\nBarataan bilbila dhuunfaa yoo qabaate ergaa (kun bilbila yeroo hatattamaa irraa adda), ykn <b>Irra Darbi</b> tuqaa.\n<i>Fakkeenya:</i> <code>0912345678</code> ykn <code>+251912345678</code>',
    askFinOpt:
      '🪪 <b>Tarkaanfii 3/4 • Fayda FIN (Lakkoofsa 12 • Dirqama Miti)</b>\nYoo kaardii Fayda qabaattan lakkoofsa 12 galchaa, ykn <b>Irra Darbi</b> tuqaa.\n<i>Fakkeenya:</i> <code>123456789012</code>',
    invalidFin:
      '⚠️ <b>FIN Sirrii Miti</b>\nFayda FIN lakkoofsa 12 qofa ta’uu qaba, ykn <b>Irra Darbi</b> tuqaa.',
    askFanOpt:
      '🪪 <b>Tarkaanfii 3/4 • Fayda FAN (Lakkoofsa 16 • Dirqama Miti)</b>\nYoo lakkoofsa FAN qabaattan lakkoofsa 16 galchaa, ykn <b>Irra Darbi</b> tuqaa.\n<i>Fakkeenya:</i> <code>1234567890123456</code>',
    invalidFan:
      '⚠️ <b>FAN Sirrii Miti</b>\nFayda FAN lakkoofsa 16 qofa ta’uu qaba, ykn <b>Irra Darbi</b> tuqaa.',
    askAddress:
      '📍 <b>Tarkaanfii 3.1/4 • Teessoo Barataa (Kutaa 5)</b>\nIddoo jireenyaa barataa Naannoo / Godina / Aanaa / Magaalaa / Ganda bifa kanaan barreessaa.\n<i>Fakkeenya:</i> Oromia / West Arsi / Kore / Kore / Kore 01',
    askEmName:
      '📞 <b>Tarkaanfii 3.2/4 • Maqaa Nama Yeroo Hatattamaa</b>\nYeroo barbaachisutti maatii qunnamuuf maqaa guutuu abbaa, haadha ykn guddistuu barreessaa.\n<i>Fakkeenya:</i> Gammachuu Bultuu Waqoo',
    askEmPhone:
      '📱 <b>Tarkaanfii 3.3/4 • Bilbila Nama Yeroo Hatattamaa</b>\nKutaa bulchiinsaa yeroo haalli hatattamaa uumamu akka bilbiluuf lakkoofsa bilbilaa hojjetu ergaa.\n<i>Fakkeenya:</i> <code>0912345678</code> ykn <code>+251912345678</code>',
    invalidPhone:
      '⚠️ <b>Lakkoofsi Bilbilaa Sirrii Miti</b>\nMaaloo lakkoofsa bilbilaa Itoophiyaa sirrii (09.../07.../+251..., dijitii 9+) galchaa.',
    askPortalPwd:
      '🔐 <b>Tarkaanfii 3.4/4 • Jecha Iccitii Poortaalii (Dirqama Miti)</b>\nBoodarra qabxii keessan marsariitii fi Telegram irratti ilaaluuf jecha iccitii (yoo xiqqaate arfii/lakkoofsa 6) filadhaa ykn <b>Irra Darbi</b> tuqaa.\n\n<blockquote>🔒 <i>Nageenya keessaniif ergaan password keessanii battalumatti haqama.</i></blockquote>',
    invalidPwd:
      '⚠️ <b>Jechi Iccitii Gabaabaadha</b>\nYoo xiqqaate arfii ykn lakkoofsa 6 ta’uu qaba. Irra deebi’aa galchaa ykn <b>Irra Darbi</b> tuqaa.',
    askPortrait:
      '📸 <b>Tarkaanfii 4.1/4 • Suuraa Barataa (Dirqama)</b>\nKaardii eenyummaa barataa irratti kan maxxanu suuraa fuulaa qulqulluu fuulduraan ka’ame ergaa.\n\n<blockquote>📸 <i>Ulaagaa:</i> Telegram Photo qofa (hanga 3 MB). Nagahee, PDF, ykn sticker asitti hin erginaa.</blockquote>',
    invalidPortrait:
      '⚠️ <b>Suuraan Hin Fudhatamne</b>\nMaaloo suuraa fuula barataa qulqulluu (Telegram Photo qofa) ergaa.',
    invalidPortraitNotPhoto:
      '⚠️ <b>Telegram Photo Qofa Ergaa</b>\nMaaloo suuraa fuula barataa qulqulluu ergaa — nagaheen, PDF, sticker ykn sagaleen asitti hin fudhataman.',
    invalidPortraitLowRes:
      '⚠️ <b>Qulqullinni Suuraa Xiqqaadha</b>\nSuuraan kun ifa miti (guddina 240px gadi). Maaloo suuraa ifa fi guddina ga’aa qabu ergaa.',
    invalidPortraitTooLarge:
      '⚠️ <b>Suuraan Guddaadha</b>\nGuddinni suuraa 3 MB caaleera. Maaloo suuraa hanga 3 MB ta’e ergaa.',
    invalidPortraitAspect:
      '⚠️ <b>Bifti Suuraa Sirrii Miti</b>\nSuuraan kun screenshot ykn waraqaa dheeraa fakkaata. Maaloo suuraa fuula barataa sirrii ergaa.',
    invalidPortraitBlank:
      '⚠️ <b>Suuraan Duwwaa / Dukkanaa’aa Fakkaata</b>\nMaaloo suuraa fuula barataa ifa ga’aa qabu irra deebi’aa ergaa.',
    btnRetakePortrait: '📸 Suuraa Barataa Irra Deebi’i',
    portraitPreviewCaption:
      '📸 <b>Ilaalcha Suuraa Barataa</b>\n<i>Fuulli barataa qulqullinaan mul’achuu isaa mirkaneeffadhaa.</i>',
    askMinistryCard:
      '🪪 <b>Tarkaanfii 4.2/4 • Kaardii Miinistirii Kutaa 8ffaa (Dirqama)</b>\nKutaa 9ffaa seenuu keessan mirkaneessuuf suuraa ifaa ykn PDF Kaardii Miinistirii Kutaa 8ffaa (hanga 3 MB) ergaa.\n<i>Fakkeenya:</i> Suuraa kaardii ykn faayilii PDF qulqulluu.',
    askTranscript:
      '📄 <b>Tarkaanfii 4.2/4 • Tiraansikriiptii Duraanii (Dirqama)</b>\nKutaa itti aanu mirkaneessuuf suuraa ifaa ykn PDF tiraansikriiptii mana barumsaa duraanii (hanga 3 MB) ergaa.\n<i>Fakkeenya:</i> Suuraa waraqaa ykn faayilii PDF qulqulluu.',
    invalidDoc:
      '⚠️ <b>Faayiliin Hin Fudhatamne</b>\nMaaloo suuraa (PNG / JPEG / WebP) ykn PDF qulqulluu hanga 3 MB ergaa.',
    unsafePdfBlocked:
      '🚫 <b>PDF Nageenya Hin Qabne Dhorkame</b>\nFaayiliin PDF kun koodii/iskiriipitii keessaa (/JavaScript ykn /Launch) qaba. Maaloo PDF qulqulluu ykn suuraa kaardii ergaa.',
    firewallBlocked:
      '🚫 <b>Galchiin Kun Hin Eeyyamamu</b>\nLiinkiin (URL), koodiin, ykn mallattooleen addaa hin eeyyamaman. Maaloo barreeffama ykn lakkoofsa qulqulluu qofa galchaa.',
    smartEnrDetected:
      '🔄 <b>ID Barataa Deebi’aa Argaman ({enr})</b>\nIsin barataa duraanii Biiftuu Barii fakkaattu. Galmee barataa haaraa dhiisanii gara <b>Barataa Deebi’aa</b> jijjiiruu barbaadduu?',
    askTxRefPrefix: '🧾 <b>Tarkaanfii 4.3/4 • Koodii Kaffaltii CBE (FT...)</b>',
    askTxRefPrompt:
      'Kaffaltii keessan dafanii mirkaneessuuf koodii baankii FT... barreessaa, ykn <b>Irra Darbi</b> tuqaa.\n<i>Fakkeenya:</i> <code>FT2601234567</code>',
    askReceipt:
      '🧾 <b>Tarkaanfii 4.3/4 • Nagahee Kaffaltii CBE (Dirqama)</b>\nKaffaltii galmee mirkaneessuuf suuraa ifaa ykn PDF nagahee baankii CBE (hanga 3 MB) ergaa.\n<i>Fakkeenya:</i> Screenshot nagahee CBE maqaa, hammi ETB fi FT... mul’isu.',
    mediaAlbumCaption: '📎 Faayiloota Galmee Keessanii (Mirkaneessaa)',
    previewHeader: '📋 <b>XUMURA &amp; ILAALCHA GALMEE</b>\n<i>Odeeffannoo keessan osoo hin ergin dura mirkaneeffadhaa:</i>',
    previewFooter:
      '<blockquote>✅ Odeeffannoo armaan olii fi suuraa barataa sirriitti ilaalaa, ergasii <b>Mirkaneessi &amp; Ergi</b> tuqaa.</blockquote>',
    submittedTitle:
      '🎓 <b>BIFTU BARI SECONDARY SCHOOL</b>\n<i>Nagahee Galmee Toora Interneetii (Official Receipt)</i>',
    submittedNote:
      '<blockquote>✅ Galmeen keessan milkaa’inaan ergameera. Kutaa Bulchiinsa Mana Barumsaa erga mirkaneessee booda, lakkoofsa eenyummaa barataa (ENR ID) keessan kallattiin Telegram irratti isiniif ergina.</blockquote>',
    cancelled: '✅ Adeemsi galmee haqameera.',
    dupSourceRoster: 'galmee barattoota mana barumsaa',
    dupSourcePending: 'iyyannoo galmee amma jiru',
    dupBlockG8:
      '🚫 <b>Koodiin Kutaa 8ffaa Kun Duraan Galmaa’eera</b>\nKoodiin kun {source} keessa jira. Maaloo koodii sirrii kan biraa galchaa ykn yoo barataa duraanii taatan gara <b>Barataa Deebi’aa</b> jijjiiraa.',
    dupBlockOeb:
      '🚫 <b>Lakkoofsi OEB STU Kun Duraan Galmaa’eera</b>\nLakkoofsi STU kun {source} keessa jira. Maaloo lakkoofsa STU sirrii kan biraa galchaa (ykn filannoo <b>Irra Darbi</b> tuqaa).',
    dupBlockFin:
      '🚫 <b>Lakkoofsi FIN Kun Duraan Galmaa’eera</b>\nFIN kun {source} keessa jira. Maaloo FIN sirrii kan biraa galchaa ykn <b>Irra Darbi</b> tuqaa.',
    dupBlockFan:
      '🚫 <b>Lakkoofsi FAN Kun Duraan Galmaa’eera</b>\nFAN kun {source} keessa jira. Maaloo FAN sirrii kan biraa galchaa ykn <b>Irra Darbi</b> tuqaa.',
    dupBlockTxRef:
      '🚫 <b>Koodiin Kaffaltii (FT...) Kun Duraan Fayyadameera</b>\nKoodiin kun {source} keessa jira. Maaloo nagahee haaraa fi koodii sirrii kan biraa galchaa.',
    dupBlockTransferCert:
      '🚫 <b>Lakkoofsi Waraqaa Jijjiirraa Kun Duraan Galmaa’eera</b>\nLakkoofsi kun {source} keessa jira. Maaloo lakkoofsa sirrii kan biraa galchaa ykn <b>Irra Darbi</b> tuqaa.',
    dupWarnName:
      '⚠️ <b>Maqaan Kun Galmee Biftu Bari Keessa Jira</b>\nMaqaan kun {source} keessa jira. Yoo barataa duraanii (Darbaa / Irra Deebi’aa) taatan armaan gadii tuqaa. Yoo nama biraa taatan itti fufuu dandeessu.',
    dupWarnMotherName:
      '⚠️ <b>Maqaan Haadhaa Kun Galmee Keessa Jira</b>\nMaqaan kun {source} keessa jira (obboleessa/obboleettii ta’uu danda’a). Sirreessuu ykn itti fufuu dandeessu.',
    dupWarnPhone:
      '⚠️ <b>Lakkoofsi Bilbilaa Kun Galmee Keessa Jira</b>\nLakkoofsi kun {source} keessa jira (bilbila maatii walfakkaataa ta’uu danda’a). Jijjiiruu ykn itti fufuu dandeessu.',
    btnSwitchReturning: '🔄 Gara Barataa Deebi’aa (Darbaa/Irra Deebi’aa) Jijjiiri',
    btnChangeInput: '✏️ Deebii Jijjiiri',
    btnContinueAnyway: '✅ Itti Fufi (Nama Biraa / Obboleessa)',
    switchReturningPrompt:
      '🔄 <b>Barataa Deebi’aa (Darbaa / Irra Deebi’aa)</b>\nMaaloo sadarkaa keessan filadhaa, ergasii lakkoofsa <code>ENR-...</code> keessan galchaa:',
  },
  AM: {
    stepPrefix: 'ደረጃ',
    step0Title: '🎓 <b>የመስመር ላይ ምዝገባ — ቢፍቱ ባሪ ሁለተኛ ደረጃ ትምህርት ቤት</b>',
    step0Guard:
      '<blockquote>⚠️ <b>ቀደም ሲል በቢፍቱ ባሪ ትምህርት ቤት እየተማሩ ነው?</b>\nነባር ተማሪ ከሆኑ <b>Darbaa (Promoted)</b> ወይም <b>Irra Deebi’aa (Repeated)</b> ይምረጡ — በፍጹም <b>አዲስ ተማሪ (New)</b> አይምረጡ።</blockquote>',
    step0TutorialTip:
      '<i>💡 ለመጀመሪያ ጊዜ እየተመዘገቡ ነው? የተለመዱ ስህተቶችን ለማስወገድ በመጀመሪያ <b>🎬 ቲቶሪያል</b> ይመልከቱ።</i>',
    btnWatchTutorial: '🎬 ቲቶሪያል ይመልከቱ (Tutorial Video)',
    btnTutorialShort: '🎬 ቲቶሪያል',
    btnForgotEnr: '🪪 የENR መለያዬን ረስቻለሁ',
    btnCatNew: '🆕 አዲስ ተማሪ (New Student)',
    btnCatPromoted: '⬆️ ተዛዋሪ/ያለፈ (Promoted)',
    btnCatRepeated: '🔁 ደጋሚ (Repeated)',
    btnCancelReg: '✖️ ምዝገባ ሰርዝ',
    btnSkip: '⏭ እለፍ (Skip)',
    btnRestart: '✏️ አስተካክል (ከመጀመሪያ)',
    btnConfirmSubmit: '✅ አረጋግጥ እና ላክ',
    chooseSubtypePrompt:
      '📝 <b>ደረጃ 1.1/4 • የአዲስ ተማሪ ምድብ</b>\nትክክለኛውን ክፍያ እና ሰነድ ለማሳየት የምዝገባ ምድብዎን ይምረጡ።',
    btnSubGrade9: '🎓 የ9ኛ ክፍል መግቢያ',
    btnSubTransferred: '🔄 ከሌላ ትምህርት ቤት የመጣ',
    askEnrId:
      '🆔 <b>ደረጃ 1.1/4 • የነባር ተማሪ ENR መለያ</b>\nያለፈው ዓመት መዝገብዎን ለማግኘት የቋሚ ተማሪ መለያዎን ይላኩ።\n<i>ምሳሌ:</i> <code>ENR-2019-0001</code>',
    enrNotFound:
      '❌ <b>ተማሪው አልተገኘም</b>\nበዚህ መለያ ንቁ ተማሪ አልተገኘም። ቁጥሩን ያረጋግጡ ወይም "የENR መለያዬን ረስቻለሁ" ይንኩ።',
    askG8Code:
      '🆔 <b>ደረጃ 2.1/4 • የ8ኛ ክፍል ሚኒስትሪ መግቢያ ኮድ</b>\nበ8ኛ ክፍል ሚኒስትሪ ካርድዎ ላይ ያለውን 7 አሃዝ ቁጥር (መጀመሪያ ላይ ያሉ ዜሮዎችን ሳያስቀሩ) ያስገቡ።\n<i>ምሳሌ:</i> <code>0054391</code>',
    invalidG8Code:
      '⚠️ <b>ኮዱ ትክክል አይደለም</b>\nየ8ኛ ክፍል ኮድ ትክክለኛ 7 አሃዞች ብቻ መሆን አለበት (ያለ ፊደል ወይም ክፍተት)።\n<i>ምሳሌ:</i> <code>0054391</code>',
    askOebOpt:
      '🆔 <b>ደረጃ 2.2/4 • የOEB / STU መለያ (አማራጭ)</b>\nበሰነድዎ ላይ ካለ 4–20 አሃዞችን ብቻ ያስገቡ፣ ወይም <b>እለፍ</b> ይንኩ።\n<i>ምሳሌ:</i> <code>2018001234</code>',
    askOebReq:
      '🆔 <b>ደረጃ 2.1/4 • የOEB / STU መለያ (ግዴታ)</b>\nዝውውርዎን ለማረጋገጥ የSTU ቁጥሩን (4–20 አሃዞች ብቻ፣ ያለ ፊደል/STU-) ያስገቡ።\n<i>ምሳሌ:</i> <code>2018001234</code>',
    invalidOeb:
      '⚠️ <b>የOEB STU መለያ ትክክል አይደለም</b>\nቁጥር ብቻ (4–20 አሃዞች) መሆን አለበት፤ ፊደል ወይም <code>STU-</code> አይጠቀሙ።',
    askPrevSchool:
      '🏫 <b>ደረጃ 2.2/4 • የቀድሞ ትምህርት ቤት ስም</b>\nትራንስክሪፕትዎን ለማረጋገጥ ቀደም ሲል የተማሩበትን ትምህርት ቤት ሙሉ ስም ያስገቡ።\n<i>ምሳሌ:</i> Kore Secondary School',
    askTransferCertNo:
      '📄 <b>ደረጃ 2.2.1/4 • የዝውውር ማረጋገጫ ቁጥር (አማራጭ)</b>\nየዝውውር ደብዳቤ ወይም ሰርተፊኬት ቁጥር ካለዎት ያስገቡ፣ ወይም <b>እለፍ</b> ይንኩ።\n<i>ምሳሌ:</i> <code>TC-2018-0412</code>',
    askPrevStream:
      '🧭 <b>ደረጃ 2.5.1/4 • የቀድሞ ትምህርት ቤት Stream</b>\nከ11–12ኛ ክፍል የመጡ ከሆኑ፣ በቀድሞ ትምህርት ቤትዎ የተማሩትን Stream ይምረጡ:',
    btnStreamNat: '🔬 Natural Science',
    btnStreamSoc: '⚖ Social Science',
    btnStreamGen: '📚 General',
    askReturningOebOpt:
      '🆔 <b>ደረጃ 1.2/4 • የOEB / STU መለያ (አማራጭ)</b>\nየOEB/STU ቁጥርዎን ለማረጋገጥ ወይም ለማዘመን 4–20 አሃዞችን ያስገቡ፣ ወይም ቀጣዩን ይንኩ።',
    btnKeepOeb: '✅ ያለውን አቆይ',
    askLastGrade:
      '🎓 <b>ደረጃ 2.3/4 • ያጠናቀቁት ክፍል</b>\nበትክክለኛው ክፍል ለመመደብ ያጠናቀቁትን ክፍል ከታች ይምረጡ:',
    askTargetGrade: 'የሚመዘገቡበትን ክፍል ይምረጡ:',
    askTargetStream: 'Stream (ለ11–12ኛ ክፍል) ይምረጡ:',
    askFullName:
      '👤 <b>ደረጃ 3/4 • የተማሪው ሙሉ ስም</b>\nበመዝገብና በመታወቂያ ካርድ ላይ እንዲወጣ ሙሉ ስም (ስም፣ የአባት ስም፣ የአያት ስም) ያስገቡ።\n<i>ምሳሌ:</i> ቶላ ገመቹ ቡልቱ',
    invalidFullName:
      '⚠️ <b>ሙሉ ስም አልተሟላም</b>\nእባክዎ ሙሉ ስም (ቢያንስ 2–3 ስሞች፣ ፊደሎች ብቻ) በትክክል ያስገቡ።',
    askMotherName:
      '👩 <b>ደረጃ 3/4 • የእናት ሙሉ ስም (ግዴታ)</b>\nበመዝገብና በመታወቂያ ካርድ ጀርባ ላይ እንዲወጣ የእናት ሙሉ ስም (ቢያንስ 2 ስሞች) ያስገቡ።\n<i>ምሳሌ:</i> ጫልቱ በቀለ ቶላ',
    invalidMotherName:
      '⚠️ <b>የእናት ሙሉ ስም አልተሟላም</b>\nእባክዎ የእናት ሙሉ ስም (ቢያንስ 2 ስሞች፣ ፊደሎች ብቻ) ያስገቡ።',
    askGender:
      '⚧️ <b>ደረጃ 3/4 • ጾታ (Gender)</b>\nየተማሪውን መረጃ ለማሟላት ከታች ጾታ ይምረጡ።',
    btnMale: '👨 ወንድ (Male)',
    btnFemale: '👩 ሴት (Female)',
    askDob:
      '🎂 <b>ደረጃ 3/4 • የልደት ቀን (E.C.)</b>\nዕድሜን ለመመዝገብ የኢትዮጵያ የልደት ቀን (E.C.) በ DD/MM/YYYY መልክ ይላኩ።\n<i>ምሳሌ:</i> <code>14/05/2002</code>',
    invalidDob:
      '⚠️ <b>የልደት ቀን ትክክል አይደለም</b>\nእባክዎ በ DD/MM/YYYY መልክ ያስገቡ።\n<i>ምሳሌ:</i> <code>14/05/2002</code>',
    askStudentPhone:
      '📱 <b>ደረጃ 3/4 • የተማሪ ስልክ ቁጥር (አማራጭ)</b>\nየተማሪ የግል ስልክ ቁጥር ካለ ያስገቡ (ከአደጋ ጊዜ ስልክ የተለየ)፣ ወይም <b>እለፍ</b> ይንኩ።\n<i>ምሳሌ:</i> <code>0912345678</code> ወይም <code>+251912345678</code>',
    askFinOpt:
      '🪪 <b>ደረጃ 3/4 • ፋይዳ FIN (12 አሃዝ • አማራጭ)</b>\nየፋይዳ መታወቂያ ቁጥር (FIN) ካለዎት 12 አሃዞችን ያስገቡ፣ ወይም <b>እለፍ</b> ይንኩ።\n<i>ምሳሌ:</i> <code>123456789012</code>',
    invalidFin:
      '⚠️ <b>FIN ትክክል አይደለም</b>\nየፋይዳ FIN ትክክለኛ 12 አሃዞች ብቻ መሆን አለበት፣ ወይም <b>እለፍ</b> ይንኩ።',
    askFanOpt:
      '🪪 <b>ደረጃ 3/4 • ፋይዳ FAN (16 አሃዝ • አማራጭ)</b>\nየፋይዳ FAN ቁጥር ካለዎት 16 አሃዞችን ያስገቡ፣ ወይም <b>እለፍ</b> ይንኩ።\n<i>ምሳሌ:</i> <code>1234567890123456</code>',
    invalidFan:
      '⚠️ <b>FAN ትክክል አይደለም</b>\nየፋይዳ FAN ትክክለኛ 16 አሃዞች ብቻ መሆን አለበት፣ ወይም <b>እለፍ</b> ይንኩ።',
    askAddress:
      '📍 <b>ደረጃ 3.1/4 • መኖሪያ አድራሻ (5 ክፍሎች)</b>\nአድራሻዎን በ ክልል / ዞን / ወረዳ / ከተማ / ቀበሌ መልክ ያስገቡ።\n<i>ምሳሌ:</i> Oromia / West Arsi / Kore / Kore / Kore 01',
    askEmName:
      '📞 <b>ደረጃ 3.2/4 • የአደጋ ጊዜ ተጠሪ ሙሉ ስም</b>\nአስፈላጊ ሲሆን ቤተሰብን ለማግኘት የወላጅ ወይም የአሳዳጊ ሙሉ ስም ያስገቡ።\n<i>ምሳሌ:</i> ገመቹ ቡልቱ ዋቆ',
    askEmPhone:
      '📱 <b>ደረጃ 3.3/4 • የአደጋ ጊዜ ተጠሪ ስልክ</b>\nትምህርት ቤቱ በአስቸኳይ ጊዜ መደወል እንዲችል የሚሰራ ስልክ ቁጥር ይላኩ።\n<i>ምሳሌ:</i> <code>0912345678</code> ወይም <code>+251912345678</code>',
    invalidPhone:
      '⚠️ <b>ስልክ ቁጥሩ ትክክል አይደለም</b>\nትክክለኛ የኢትዮጵያ ስልክ ቁጥር (09.../07.../+251..., 9+ አሃዞች) ያስገቡ።',
    askPortalPwd:
      '🔐 <b>ደረጃ 3.4/4 • የፖርታል የይለፍ ቃል (አማራጭ)</b>\nወደፊት ውጤትዎን በድረ-ገጽና በቴሌግራም ለማየት የይለፍ ቃል (ቢያንስ 6 ቁምፊ) ይላኩ ወይም <b>እለፍ</b> ይንኩ።\n\n<blockquote>🔒 <i>ለደህንነትዎ የይለፍ ቃል መልዕክትዎ ወዲያውኑ ይሰረዛል።</i></blockquote>',
    invalidPwd:
      '⚠️ <b>የይለፍ ቃሉ አጭር ነው</b>\nቢያንስ 6 ቁምፊ መሆን አለበት። እንደገና ይሞክሩ ወይም <b>እለፍ</b> ይንኩ።',
    askPortrait:
      '📸 <b>ደረጃ 4.1/4 • የተማሪ ፎቶ (ግዴታ)</b>\nበተማሪ መታወቂያ ካርድ ላይ የሚወጣ ግልጽ የፊት ፎቶ ይላኩ።\n\n<blockquote>📸 <i>መስፈርት:</i> Telegram Photo ብቻ (እስከ 3 MB)። ደረሰኝ፣ PDF ወይም ስቲከር አይላኩ።</blockquote>',
    invalidPortrait:
      '⚠️ <b>ፎቶው ተቀባይነት አላገኘም</b>\nእባክዎ የተማሪ ግልጽ የፊት ፎቶ (Telegram Photo ብቻ) ይላኩ።',
    invalidPortraitNotPhoto:
      '⚠️ <b>Telegram Photo ብቻ ይላኩ</b>\nእባክዎ የተማሪ ግልጽ የፊት ፎቶ ይላኩ — ደረሰኝ፣ PDF፣ ስቲከር ወይም ድምፅ እዚህ አይቀበሉም።',
    invalidPortraitLowRes:
      '⚠️ <b>የፎቶው ጥራት ዝቅተኛ ነው</b>\nፎቶው ግልጽ አይደለም (ከ240px በታች)። እባክዎ የጠራ ፎቶ ይላኩ።',
    invalidPortraitTooLarge:
      '⚠️ <b>ፎቶው ከ 3 MB በላይ ነው</b>\nእባክዎ እስከ 3 MB የሆነ ፎቶ ይላኩ።',
    invalidPortraitAspect:
      '⚠️ <b>የፎቶው ቅርጽ ትክክል አይደለም</b>\nየባንክ ስክሪንሾት ወይም ረጅም ምስል ይመስላል። እባክዎ ትክክለኛ የፊት ፎቶ ይላኩ።',
    invalidPortraitBlank:
      '⚠️ <b>ፎቶው ባዶ ወይም ጨለማ ይመስላል</b>\nእባክዎ በቂ ብርሃን ያለው የተማሪ ፎቶ ይላኩ።',
    btnRetakePortrait: '📸 ፎቶውን እንደገና አንሳ',
    portraitPreviewCaption:
      '📸 <b>የተማሪ ፎቶ ቅድመ እይታ</b>\n<i>የፊት አቀማመጥና ጥራት ያረጋግጡ።</i>',
    askMinistryCard:
      '🪪 <b>ደረጃ 4.2/4 • የ8ኛ ክፍል ሚኒስትሪ ካርድ (ግዴታ)</b>\nየ9ኛ ክፍል መግቢያዎን ለማረጋገጥ ግልጽ ፎቶ ወይም PDF (እስከ 3 MB) ይላኩ።\n<i>ምሳሌ:</i> የተጠራ የካርድ ፎቶ ወይም PDF።',
    askTranscript:
      '📄 <b>ደረጃ 4.2/4 • የቀድሞ ትምህርት ቤት ትራንስክሪፕት (ግዴታ)</b>\nክፍልዎን ለማረጋገጥ የትራንስክሪፕት ግልጽ ፎቶ ወይም PDF (እስከ 3 MB) ይላኩ።\n<i>ምሳሌ:</i> የተጠራ የሰነድ ፎቶ ወይም PDF።',
    invalidDoc:
      '⚠️ <b>ፋይሉ ተቀባይነት የለውም</b>\nእባክዎ ንጹህ ፎቶ (PNG / JPEG / WebP) ወይም PDF እስከ 3 MB ይላኩ።',
    unsafePdfBlocked:
      '🚫 <b>ደህንነቱ ያልተጠበቀ PDF ታግዷል</b>\nይህ PDF የስክሪፕት ትዕዛዝ (/JavaScript ወይም /Launch) ይዟል። እባክዎ ንጹህ PDF ወይም ፎቶ ይላኩ።',
    firewallBlocked:
      '🚫 <b>ይህ ግብዓት አይፈቀድም</b>\nሊንኮች (URL)፣ ኮድ ወይም የስክሪፕት ምልክቶች አይፈቀዱም። እባክዎ ትክክለኛ ጽሑፍ ወይም ቁጥር ብቻ ያስገቡ።',
    smartEnrDetected:
      '🔄 <b>የነባር ተማሪ መለያ ({enr}) ተገኝቷል</b>\nቀደም ሲል የቢፍቱ ባሪ ተማሪ ይመስላሉ። ወደ <b>ነባር ተማሪ (ያለፈ/ደጋሚ)</b> መቀየር ይፈልጋሉ?',
    askTxRefPrefix: '🧾 <b>ደረጃ 4.3/4 • የCBE ክፍያ መለያ (FT...)</b>',
    askTxRefPrompt:
      'ክፍያዎ ፈጥኖ እንዲረጋገጥ የባንክ FT... ኮድ ይላኩ፣ ወይም <b>እለፍ</b> ይንኩ።\n<i>ምሳሌ:</i> <code>FT2601234567</code>',
    askReceipt:
      '🧾 <b>ደረጃ 4.3/4 • የCBE ክፍያ ደረሰኝ (ግዴታ)</b>\nክፍያውን ለማረጋገጥ ስም፣ መጠን (ETB) እና FT... የሚያሳይ ግልጽ የCBE ደረሰኝ ፎቶ ወይም PDF (እስከ 3 MB) ይላኩ።\n<i>ምሳሌ:</i> ግልጽ የCBE ስክሪንሾት ወይም PDF።',
    mediaAlbumCaption: '📎 የምዝገባ ፋይሎችዎ ማረጋገጫ',
    previewHeader: '📋 <b>የማመልከቻ ማጠቃለያ እና ቅድመ እይታ</b>\n<i>ከመላክዎ በፊት መረጃዎን በትክክል ያረጋግጡ:</i>',
    previewFooter:
      '<blockquote>✅ ከላይ የተጠቀሱትን መረጃዎች እና ፎቶ ካረጋገጡ በኋላ <b>አረጋግጥ እና ላክ</b> የሚለውን ይንኩ።</blockquote>',
    submittedTitle:
      '🎓 <b>BIFTU BARI SECONDARY SCHOOL</b>\n<i>ይፋዊ የመስመር ላይ ምዝገባ ደረሰኝ</i>',
    submittedNote:
      '<blockquote>✅ ምዝገባዎ በተሳካ ሁኔታ ተልኳል። የትምህርት ቤቱ አስተዳደር እንዳረጋገጠው የቋሚ ተማሪ መለያ ቁጥርዎን (ENR ID) በቀጥታ በቴሌግራም እንልክልዎታለን።</blockquote>',
    cancelled: '✅ ምዝገባው ተሰርዟል።',
    dupSourceRoster: 'የትምህርት ቤቱ ተማሪዎች መዝገብ',
    dupSourcePending: 'በሂደት ላይ ያለ ማመልከቻ',
    dupBlockG8:
      '🚫 <b>ይህ የ8ኛ ክፍል ኮድ ቀደም ሲል ተመዝግቧል</b>\nይህ ኮድ በ{source} ውስጥ አለ። እባክዎ ሌላ ትክክለኛ ኮድ ያስገቡ ወይም ነባር ተማሪ ከሆኑ ወደ <b>ነባር ተማሪ</b> ይቀይሩ።',
    dupBlockOeb:
      '🚫 <b>ይህ የOEB STU መለያ ቀደም ሲል ተመዝግቧል</b>\nይህ STU ቁጥር በ{source} ውስጥ አለ። እባክዎ ሌላ ትክክለኛ STU ያስገቡ (ወይም አማራጭ ከሆነ <b>እለፍ</b> ይንኩ)።',
    dupBlockFin:
      '🚫 <b>ይህ FIN ቁጥር ቀደም ሲል ተመዝግቧል</b>\nይህ FIN በ{source} ውስጥ አለ። እባክዎ ሌላ ትክክለኛ FIN ያስገቡ ወይም <b>እለፍ</b> ይንኩ።',
    dupBlockFan:
      '🚫 <b>ይህ FAN ቁጥር ቀደም ሲል ተመዝግቧል</b>\nይህ FAN በ{source} ውስጥ አለ። እባክዎ ሌላ ትክክለኛ FAN ያስገቡ ወይም <b>እለፍ</b> ይንኩ።',
    dupBlockTxRef:
      '🚫 <b>ይህ የክፍያ ማመሳከሪያ (FT...) ቀደም ሲል ጥቅም ላይ ውሏል</b>\nይህ ኮድ በ{source} ውስጥ አለ። እባክዎ ሌላ አዲስ እና ትክክለኛ የክፍያ ኮድ ያስገቡ።',
    dupBlockTransferCert:
      '🚫 <b>ይህ የዝውውር ሰርተፊኬት ቁጥር ቀደም ሲል ተመዝግቧል</b>\nይህ ቁጥር በ{source} ውስጥ አለ። እባክዎ ሌላ ትክክለኛ ቁጥር ያስገቡ ወይም <b>እለፍ</b> ይንኩ።',
    dupWarnName:
      '⚠️ <b>ይህ ስም በቢፍቱ ባሪ መዝገብ ውስጥ አለ</b>\nይህ ስም በ{source} ውስጥ ተገኝቷል። ነባር ተማሪ (ያለፈ/ደጋሚ) ከሆኑ ከታች ያለውን ቁልፍ ይንኩ። የተለየ ሰው ከሆኑ መቀጠል ይችላሉ።',
    dupWarnMotherName:
      '⚠️ <b>ይህ የእናት ስም በመዝገብ ውስጥ አለ</b>\nይህ ስም በ{source} ውስጥ ተገኝቷል (ወንድም/እህት ሊሆኑ ይችላሉ)። ማስተካከል ወይም መቀጠል ይችላሉ።',
    dupWarnPhone:
      '⚠️ <b>ይህ ስልክ ቁጥር በመዝገብ ውስጥ አለ</b>\nይህ ቁጥር በ{source} ውስጥ ተገኝቷል (የቤተሰብ የጋራ ስልክ ሊሆን ይችላል)። መቀየር ወይም መቀጠል ይችላሉ።',
    btnSwitchReturning: '🔄 ወደ ነባር ተማሪ (ያለፈ/ደጋሚ) ቀይር',
    btnChangeInput: '✏️ መረጃ ቀይር',
    btnContinueAnyway: '✅ ቀጥል (የተለየ ሰው / ወንድም-እህት)',
    switchReturningPrompt:
      '🔄 <b>ነባር ተማሪ (ያለፈ / ደጋሚ)</b>\nእባክዎ ምድብዎን ይምረጡ እና የ<code>ENR-...</code> መለያዎን ያስገቡ:',
  },
  EN: {
    stepPrefix: 'Step',
    step0Title: '🎓 <b>Online Registration — Biftu Bari Secondary School</b>',
    step0Guard:
      '<blockquote>⚠️ <b>Already studying at Biftu Bari Secondary School?</b>\nChoose <b>Promoted</b> or <b>Repeated</b> and enter your <code>ENR-...</code> ID — never choose <b>New</b>.</blockquote>',
    step0TutorialTip:
      '<i>💡 First time registering? Watch the <b>🎬 Tutorial</b> first to avoid common mistakes.</i>',
    btnWatchTutorial: '🎬 Watch Tutorial',
    btnTutorialShort: '🎬 Tutorial',
    btnForgotEnr: '🪪 Forgot my ENR ID',
    btnCatNew: '🆕 New Student',
    btnCatPromoted: '⬆️ Promoted (Returning)',
    btnCatRepeated: '🔁 Repeated (Returning)',
    btnCancelReg: '✖️ Cancel Registration',
    btnSkip: '⏭ Skip',
    btnRestart: '✏️ Edit Details (Restart)',
    btnConfirmSubmit: '✅ Confirm &amp; Submit Application',
    chooseSubtypePrompt:
      '📝 <b>Step 1.1 of 4 • Admission Category</b>\nChoose your admission path so we can show the right fee and required documents.',
    btnSubGrade9: '🎓 Grade 9 Admission',
    btnSubTransferred: '🔄 Transferred Student',
    askEnrId:
      '🆔 <b>Step 1.1 of 4 • Returning Student ENR ID</b>\nEnter your existing Student ID so we can pull up your previous school record.\n<i>Example:</i> <code>ENR-2019-0001</code>',
    enrNotFound:
      '❌ <b>Student ID Not Found</b>\nNo active student record matched that ID. Double-check the number or tap "Forgot my ENR ID".',
    askG8Code:
      '🆔 <b>Step 2.1 of 4 • Grade 8 Ministry Admission Code</b>\nEnter the exact 7-digit admission number printed on your Grade 8 Ministry certificate, including any leading zeros.\n<i>Example:</i> <code>0054391</code>',
    invalidG8Code:
      '⚠️ <b>Invalid Grade 8 Code</b>\nThe Grade 8 admission code must be exactly 7 digits with no letters or spaces.\n<i>Example:</i> <code>0054391</code>',
    askOebOpt:
      '🆔 <b>Step 2.2 of 4 • OEB Student ID (Optional)</b>\nIf your certificate lists an OEB / STU number, enter 4–20 digits only, or tap <b>Skip</b>.\n<i>Example:</i> <code>2018001234</code>',
    askOebReq:
      '🆔 <b>Step 2.1 of 4 • OEB Student ID (Mandatory)</b>\nEnter your OEB STU number using digits only (4–20 digits, without letters or STU- prefix) so we can verify your transfer record.\n<i>Example:</i> <code>2018001234</code>',
    invalidOeb:
      '⚠️ <b>Invalid OEB Student ID</b>\nEnter digits only (4–20 digits, no letters or <code>STU-</code> prefix).',
    askPrevSchool:
      '🏫 <b>Step 2.2 of 4 • Previous School Name</b>\nType the full name of the school you last attended so the Registrar can verify your transcript.\n<i>Example:</i> Kore Secondary School',
    askTransferCertNo:
      '📄 <b>Step 2.2.1 of 4 • Transfer Certificate No. (Optional)</b>\nEnter the reference number on your official transfer letter/certificate if available, or tap <b>Skip</b>.\n<i>Example:</i> <code>TC-2018-0412</code>',
    askPrevStream:
      '🧭 <b>Step 2.5.1 of 4 • Previous School Stream</b>\nSelect the academic stream you studied at your previous school (Grades 11–12):',
    btnStreamNat: '🔬 Natural Science',
    btnStreamSoc: '⚖ Social Science',
    btnStreamGen: '📚 General',
    askReturningOebOpt:
      '🆔 <b>Step 1.2 of 4 • OEB / STU Student ID (Optional)</b>\nEnter 4–20 digits to provide or update your OEB STU ID, or tap the button below to continue.',
    btnKeepOeb: '✅ Keep Current ID',
    askLastGrade:
      '🎓 <b>Step 2.3 of 4 • Last Grade Completed</b>\nSelect the last grade you completed below so we can place you accurately:',
    askTargetGrade: 'Select the grade you are enrolling in:',
    askTargetStream: 'Select your academic stream (Grades 11–12):',
    askFullName:
      '👤 <b>Step 3 of 4 • Student Full Name</b>\nEnter the student’s full name (First, Father’s, and Grandfather’s name) exactly as it should appear on official records and ID cards.\n<i>Example:</i> Tola Gemechu Bultu',
    invalidFullName:
      '⚠️ <b>Full Name Required</b>\nPlease enter at least 2–3 names using clean letters only.',
    askMotherName:
      '👩 <b>Step 3 of 4 • Mother’s Full Name (Mandatory)</b>\nEnter the mother’s full name (at least 2 names) for official school records and the back of the ID card.\n<i>Example:</i> Chaltu Bekele Tola',
    invalidMotherName:
      '⚠️ <b>Mother’s Full Name Required</b>\nPlease enter at least 2 names using clean letters only.',
    askGender:
      '⚧️ <b>Step 3 of 4 • Gender</b>\nSelect the student’s gender to complete their official profile.',
    btnMale: '👨 Male',
    btnFemale: '👩 Female',
    askDob:
      '🎂 <b>Step 3 of 4 • Date of Birth (E.C.)</b>\nEnter the Ethiopian Calendar date of birth using DD/MM/YYYY format.\n<i>Example:</i> <code>14/05/2002</code>',
    invalidDob:
      '⚠️ <b>Invalid Date of Birth</b>\nPlease use DD/MM/YYYY Ethiopian Calendar format.\n<i>Example:</i> <code>14/05/2002</code>',
    askStudentPhone:
      '📱 <b>Step 3 of 4 • Student Mobile Phone (Optional)</b>\nIf the student has a personal phone (separate from Emergency Contact), send it now, or tap <b>Skip</b>.\n<i>Example:</i> <code>0912345678</code> or <code>+251912345678</code>',
    askFinOpt:
      '🪪 <b>Step 3 of 4 • Fayda FIN (12 Digits • Optional)</b>\nEnter the 12-digit Fayda Identification Number if available, or tap <b>Skip</b>.\n<i>Example:</i> <code>123456789012</code>',
    invalidFin:
      '⚠️ <b>Invalid Fayda FIN</b>\nFIN must be exactly 12 digits, or tap <b>Skip</b>.',
    askFanOpt:
      '🪪 <b>Step 3 of 4 • Fayda FAN (16 Digits • Optional)</b>\nEnter the 16-digit Fayda Alias Number if available, or tap <b>Skip</b>.\n<i>Example:</i> <code>1234567890123456</code>',
    invalidFan:
      '⚠️ <b>Invalid Fayda FAN</b>\nFAN must be exactly 16 digits, or tap <b>Skip</b>.',
    askAddress:
      '📍 <b>Step 3.1 of 4 • Residential Address (5 Parts)</b>\nEnter the student’s current address as Region / Zone / Woreda / Town / Kebele.\n<i>Example:</i> Oromia / West Arsi / Kore / Kore / Kore 01',
    askEmName:
      '📞 <b>Step 3.2 of 4 • Emergency Contact Name</b>\nEnter the full name of a parent or guardian we can reach if needed.\n<i>Example:</i> Gemechu Bultu Wako',
    askEmPhone:
      '📱 <b>Step 3.3 of 4 • Emergency Contact Phone</b>\nProvide an active mobile number for the parent or guardian listed above.\n<i>Example:</i> <code>0912345678</code> or <code>+251912345678</code>',
    invalidPhone:
      '⚠️ <b>Invalid Phone Number</b>\nPlease enter a valid Ethiopian phone number (09.../07.../+251..., 9+ digits).',
    askPortalPwd:
      '🔐 <b>Step 3.4 of 4 • Student Portal Password (Optional)</b>\nChoose a password (at least 6 characters) so you can later sign in to view marks and notices, or tap <b>Skip</b>.\n\n<blockquote>🔒 <i>For your privacy, your password message is deleted immediately.</i></blockquote>',
    invalidPwd:
      '⚠️ <b>Password Too Short</b>\nPlease use at least 6 characters, or tap <b>Skip</b>.',
    askPortrait:
      '📸 <b>Step 4.1 of 4 • Student Portrait Photo (Mandatory)</b>\nUpload a clear, well-lit, front-facing photo of the student for their official ID card.\n\n<blockquote>📸 <i>Rules:</i> Send as a Telegram Photo (up to 3 MB). Receipts, PDFs, or stickers are not accepted here.</blockquote>',
    invalidPortrait:
      '⚠️ <b>Invalid Portrait Photo</b>\nPlease send a clear front-facing student portrait photo (Telegram Photo only, up to 3 MB).',
    invalidPortraitNotPhoto:
      '⚠️ <b>Telegram Photo Required</b>\nPlease send a clear front-facing student portrait photo — receipts, PDFs, or stickers are not accepted here.',
    invalidPortraitLowRes:
      '⚠️ <b>Low Resolution Photo</b>\nMinimum size is 240 px on each side. Please send a crisp, full-size portrait photo.',
    invalidPortraitTooLarge:
      '⚠️ <b>File Too Large</b>\nPhoto size exceeds 3 MB. Please send a portrait photo up to 3 MB.',
    invalidPortraitAspect:
      '⚠️ <b>Invalid Aspect Ratio</b>\nThis image looks like a screenshot or receipt. Please send a standard front-facing student portrait photo.',
    invalidPortraitBlank:
      '⚠️ <b>Photo Blank or Unclear</b>\nThis image appears blank or dark. Please send a well-lit front-facing student portrait photo.',
    btnRetakePortrait: '📸 Retake Portrait Photo',
    portraitPreviewCaption:
      '📸 <b>Student Portrait Preview</b>\n<i>Confirm the face is centered and clear before submitting.</i>',
    askMinistryCard:
      '🪪 <b>Step 4.2 of 4 • Grade 8 Ministry Card (Mandatory)</b>\nUpload a clear photo or PDF of your Grade 8 Ministry Certificate (up to 3 MB) so our office can confirm your eligibility.\n<i>Example:</i> A sharp photo or PDF scan showing your name and admission number.',
    askTranscript:
      '📄 <b>Step 4.2 of 4 • Previous School Transcript (Mandatory)</b>\nUpload a clear photo or PDF of your previous school transcript (up to 3 MB) so we can verify your grade placement.\n<i>Example:</i> A sharp photo or PDF scan of your official transcript.',
    invalidDoc:
      '⚠️ <b>Unsupported or Oversized File</b>\nPlease send a clean PNG, JPEG, WebP photo or flat PDF file up to 3 MB.',
    unsafePdfBlocked:
      '🚫 <b>Unsafe PDF Blocked</b>\nThis PDF contains active scripts or launch actions (/JavaScript, /JS, /OpenAction, or /Launch). Please upload a clean flat PDF or photo.',
    firewallBlocked:
      '🚫 <b>Unsafe Input Blocked</b>\nLinks, code, SQL syntax, or script characters are not allowed. Please enter clean text or numbers only.',
    smartEnrDetected:
      '🔄 <b>Returning Student ID Detected ({enr})</b>\nIt looks like you entered an existing Biftu Bari Student ID. Already studying here? Tap below to switch to Returning Student.',
    askTxRefPrefix: '🧾 <b>Step 4.3 of 4 • CBE Transaction Reference (Optional)</b>',
    askTxRefPrompt:
      'Typing your bank FT... reference helps our office verify your payment faster, or tap <b>Skip</b>.\n<i>Example:</i> <code>FT2601234567</code>',
    askReceipt:
      '🧾 <b>Step 4.3 of 4 • CBE Bank Payment Receipt (Mandatory)</b>\nUpload a clear photo or PDF of your Commercial Bank of Ethiopia payment receipt (up to 3 MB) showing the paid ETB amount and FT... reference.\n<i>Example:</i> Sharp CBE screenshot or PDF receipt.',
    mediaAlbumCaption: '📎 Uploaded Enrollment Files Preview',
    previewHeader: '📋 <b>APPLICATION SUMMARY &amp; REVIEW</b>\n<i>Please double-check every detail before submitting:</i>',
    previewFooter:
      '<blockquote>✅ Check your details and portrait preview above, then tap <b>Confirm &amp; Submit Application</b>.</blockquote>',
    submittedTitle:
      '🎓 <b>BIFTU BARI SECONDARY SCHOOL</b>\n<i>Official Online Registration Receipt</i>',
    submittedNote:
      '<blockquote>✅ Your application has been received by the Registrar’s Office. Once our team verifies your documents and bank receipt, your official Student ID (ENR) will be sent directly to this chat.</blockquote>',
    cancelled: '✅ Registration cancelled.',
    dupSourceRoster: 'the school student roster',
    dupSourcePending: 'an existing enrollment application',
    dupBlockG8:
      '🚫 <b>Grade 8 Code Already Registered</b>\nThis code already exists in {source}. Please enter a different valid code, or switch to <b>Returning Student</b> if you already study here.',
    dupBlockOeb:
      '🚫 <b>OEB STU ID Already Registered</b>\nThis STU ID already exists in {source}. Please enter a different valid STU ID (or tap <b>Skip</b> if optional).',
    dupBlockFin:
      '🚫 <b>FIN Already Registered</b>\nThis 12-digit FIN already exists in {source}. Please enter a different valid FIN or tap <b>Skip</b>.',
    dupBlockFan:
      '🚫 <b>FAN Already Registered</b>\nThis 16-digit FAN already exists in {source}. Please enter a different valid FAN or tap <b>Skip</b>.',
    dupBlockTxRef:
      '🚫 <b>Transaction Reference Already Used</b>\nThis payment reference already exists in {source}. Please enter a different valid receipt reference.',
    dupBlockTransferCert:
      '🚫 <b>Transfer Certificate Number Already Registered</b>\nThis certificate number already exists in {source}. Please enter a different number or tap <b>Skip</b>.',
    dupWarnName:
      '⚠️ <b>Name Already Exists in Biftu Bari Records</b>\nThis exact name was found in {source}. If you are already studying here, tap below to switch to Returning Student. Otherwise you may continue.',
    dupWarnMotherName:
      '⚠️ <b>Mother’s Name Matches an Existing Record</b>\nThis name was found in {source} (e.g., a sibling). You may change it or continue.',
    dupWarnPhone:
      '⚠️ <b>Phone Number Matches an Existing Record</b>\nThis phone number was found in {source} (e.g., a shared family phone). You may change it or continue.',
    btnSwitchReturning: '🔄 Switch to Returning Student',
    btnChangeInput: '✏️ Change Input',
    btnContinueAnyway: '✅ Continue Anyway (Different Person / Sibling)',
    switchReturningPrompt:
      '🔄 <b>Returning Student (Promoted / Repeated)</b>\nChoose your category below, then enter your existing <code>ENR-...</code> ID:',
  },
} as const;

function mainMenuButtonRow(lang: TelegramLang): InlineBtn[] {
  const label =
    lang === 'AM' ? '🏠 ዋና ማውጫ' : lang === 'EN' ? '🏠 Main Menu' : '🏠 Menu Guddaa';
  return [{text: label, callback_data: 'menu:home'}];
}

function cancelButtonRow(lang: TelegramLang): InlineBtn[] {
  return [{text: REG_COPY[lang].btnCancelReg, callback_data: 'reg:cancel'}];
}

function errorActionRows(lang: TelegramLang, ...extraRows: InlineBtn[][]): InlineBtn[][] {
  return [
    ...extraRows,
    [
      {text: REG_COPY[lang].btnTutorialShort, callback_data: 'menu:tutorial'},
      {text: REG_COPY[lang].btnCancelReg, callback_data: 'reg:cancel'},
    ],
    mainMenuButtonRow(lang),
  ];
}

function lastGradeInlineKeyboard(lang: TelegramLang): InlineBtn[][] {
  return [
    [
      {text: '🎓 Grade 8', callback_data: 'reg:last_grade:8'},
      {text: '🎓 Grade 9', callback_data: 'reg:last_grade:9'},
    ],
    [
      {text: '🎓 Grade 10', callback_data: 'reg:last_grade:10'},
      {text: '🎓 Grade 11', callback_data: 'reg:last_grade:11'},
    ],
    cancelButtonRow(lang),
  ];
}

function targetGradeInlineKeyboard(lang: TelegramLang, grades: number[]): InlineBtn[][] {
  const rows: InlineBtn[][] = [];
  for (let i = 0; i < grades.length; i += 2) {
    rows.push(
      grades.slice(i, i + 2).map((g) => ({
        text: `🎓 Grade ${g}`,
        callback_data: `reg:grade:${g}`,
      })),
    );
  }
  rows.push(cancelButtonRow(lang));
  return rows;
}

function targetStreamInlineKeyboard(lang: TelegramLang): InlineBtn[][] {
  const c = REG_COPY[lang];
  return [
    [
      {text: c.btnStreamNat, callback_data: 'reg:stream:Natural Science'},
      {text: c.btnStreamSoc, callback_data: 'reg:stream:Social Science'},
    ],
    cancelButtonRow(lang),
  ];
}

export async function startRegistrationWizard(
  botToken: string,
  chatId: string,
  lang: TelegramLang,
  env: TelegramEnrollmentEnv,
  deps: EnrollmentWizardDeps,
  persistDraft: (draft?: TelegramRegDraft) => Promise<void>,
  existingWizardMessageId?: number,
): Promise<void> {
  const paused = await deps.isEnrollmentPaused(env);
  if (paused.paused) {
    const pausedText = `⏸ <b>Online Registration Paused</b>\n${escapeHtml(
      paused.message ||
        'Online enrollment submissions are temporarily paused for maintenance.',
    )}`;
    const kb: InlineBtn[][] = [mainMenuButtonRow(lang)];
    if (existingWizardMessageId) {
      const edited = await deps.editTelegramMessage(botToken, chatId, existingWizardMessageId, pausedText, kb);
      if (edited.ok) return;
    }
    await deps.sendTelegramMessage(botToken, chatId, pausedText, kb);
    return;
  }

  const draft: TelegramRegDraft = {
    step: 'choose_category',
    startedAt: new Date().toISOString(),
    ...(existingWizardMessageId ? {activeWizardMessageId: existingWizardMessageId} : {}),
  };

  const c = REG_COPY[lang];
  await sendWizardPrompt(
    botToken,
    chatId,
    draft,
    deps,
    persistDraft,
    `${c.step0Title}\n\n${c.step0Guard}\n\n${c.step0TutorialTip}`,
    [
      [{text: c.btnWatchTutorial, callback_data: 'menu:tutorial'}],
      [{text: c.btnForgotEnr, callback_data: 'menu:findid'}],
      [{text: c.btnCatNew, callback_data: 'reg:cat:New'}],
      [
        {text: c.btnCatPromoted, callback_data: 'reg:cat:Promoted'},
        {text: c.btnCatRepeated, callback_data: 'reg:cat:Repeated'},
      ],
      cancelButtonRow(lang),
    ],
    existingWizardMessageId,
  );
}

async function promptForReceiptOrTxRef(
  botToken: string,
  chatId: string,
  lang: TelegramLang,
  draft: TelegramRegDraft,
  env: TelegramEnrollmentEnv,
  deps: EnrollmentWizardDeps,
  persistDraft: (draft?: TelegramRegDraft) => Promise<void>,
): Promise<void> {
  const c = REG_COPY[lang];
  const cfg = await deps.readPublicEnrollmentConfig(env.DB);
  const fee = resolveDraftFee(draft, cfg);
  draft.step = 'tx_ref';

  const bankInfoRows = [
    cfg.bankName ? `🏦 <b>Bank:</b> ${escapeHtml(cfg.bankName)}` : '',
    cfg.accountHolderName
      ? `👤 <b>Account Name:</b> ${escapeHtml(cfg.accountHolderName)}`
      : '',
    cfg.accountNumber
      ? `💳 <b>Account Number:</b> <code>${escapeHtml(cfg.accountNumber)}</code>`
      : '',
    `💰 <b>Expected Fee:</b> <b>${escapeHtml(fee.toLocaleString())} ETB</b>`,
    cfg.paymentInstruction ? `📌 <i>${escapeHtml(cfg.paymentInstruction)}</i>` : '',
  ].filter(Boolean);

  const bankLines = [
    c.askTxRefPrefix,
    '',
    `<blockquote>${bankInfoRows.join('\n')}</blockquote>`,
    '',
    c.askTxRefPrompt,
  ];

  await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, bankLines.join('\n'), [
    [{text: c.btnSkip, callback_data: 'reg:skip_txref'}],
    cancelButtonRow(lang),
  ]);
}

async function downloadTelegramMediaToDraftR2(
  botToken: string,
  chatId: string,
  env: TelegramEnrollmentEnv,
  deps: EnrollmentWizardDeps,
  msg: TelegramMessageMediaInput,
  options: {
    slot: 'portrait' | 'ministryCard' | 'transcript' | 'receipt';
    portraitOnly: boolean;
  },
): Promise<{ok: true; file: TelegramRegFileMeta} | {ok: false; reason: string}> {
  let fileId = '';
  let kind: 'photo' | 'document' = 'photo';
  let portraitWidth = 0;
  let portraitHeight = 0;

  if (options.portraitOnly) {
    if (
      msg.document ||
      msg.sticker ||
      msg.voice ||
      msg.audio ||
      msg.video ||
      msg.video_note ||
      msg.animation ||
      !Array.isArray(msg.photo) ||
      msg.photo.length === 0
    ) {
      return {ok: false, reason: 'not_photo'};
    }
    const best = msg.photo.reduce((prev, cur) =>
      Number(cur?.width || 0) * Number(cur?.height || 0) >=
      Number(prev?.width || 0) * Number(prev?.height || 0)
        ? cur
        : prev,
    );
    const w = Number(best?.width || 0);
    const h = Number(best?.height || 0);
    if (!best?.file_id || Math.min(w, h) < MIN_PORTRAIT_DIMENSION_PX) {
      return {ok: false, reason: 'low_resolution'};
    }
    if (w / h > 1.65 || h / w > 1.85) {
      return {ok: false, reason: 'extreme_aspect'};
    }
    if (typeof best.file_size === 'number' && best.file_size > MAX_PORTRAIT_BYTES) {
      return {ok: false, reason: 'too_large'};
    }
    fileId = best.file_id;
    portraitWidth = w;
    portraitHeight = h;
    kind = 'photo';
  } else if (Array.isArray(msg.photo) && msg.photo.length > 0) {
    const best = msg.photo[msg.photo.length - 1];
    if (!best?.file_id) return {ok: false, reason: 'missing_file'};
    if (typeof best.file_size === 'number' && best.file_size > MAX_DOCUMENT_BYTES) {
      return {ok: false, reason: 'too_large'};
    }
    fileId = best.file_id;
    kind = 'photo';
  } else if (msg.document?.file_id) {
    if (typeof msg.document.file_size === 'number' && msg.document.file_size > MAX_DOCUMENT_BYTES) {
      return {ok: false, reason: 'too_large'};
    }
    const docMime = (msg.document.mime_type || '').trim().toLowerCase();
    const docName = (msg.document.file_name || '').trim().toLowerCase();
    if (
      docMime &&
      (docMime.includes('svg') ||
        docMime.includes('html') ||
        docMime.includes('javascript') ||
        docMime.includes('json') ||
        !ALLOWED_DOC_TYPES.has(docMime))
    ) {
      return {ok: false, reason: 'invalid_mime'};
    }
    if (
      docName &&
      /\.(?:html?|svg|js|mjs|ts|tsx|jsx|json|xml|exe|bat|cmd|sh|ps1|php|py|rb|pl|jar|apk|zip|rar|7z|iso|dll)$/i.test(
        docName,
      )
    ) {
      return {ok: false, reason: 'invalid_mime'};
    }
    fileId = msg.document.file_id;
    kind = 'document';
  } else {
    return {ok: false, reason: 'missing_file'};
  }

  const getFileRes = await deps.callTelegramApi<{file_path?: string; file_size?: number}>(
    botToken,
    'getFile',
    {file_id: fileId},
  );
  const filePath = getFileRes.result?.file_path;
  if (!getFileRes.ok || !filePath) {
    return {ok: false, reason: 'telegram_getfile_failed'};
  }

  const downloadRes = await fetch(
    `https://api.telegram.org/file/bot${botToken.trim()}/${filePath}`,
    {signal: AbortSignal.timeout(15000)},
  );
  if (!downloadRes.ok) {
    return {ok: false, reason: 'download_failed'};
  }

  const bytes = new Uint8Array(await downloadRes.arrayBuffer());
  const limit = options.portraitOnly ? MAX_PORTRAIT_BYTES : MAX_DOCUMENT_BYTES;
  if (bytes.byteLength === 0 || bytes.byteLength > limit) {
    return {ok: false, reason: 'too_large'};
  }

  const allowedSet = options.portraitOnly ? ALLOWED_IMAGE_TYPES : ALLOWED_DOC_TYPES;
  const verified = verifySafeBinaryUpload(bytes, allowedSet);
  if (!verified.ok) {
    if (verified.reason === 'unsafe_pdf') {
      return {ok: false, reason: 'unsafe_pdf'};
    }
    return {ok: false, reason: options.portraitOnly ? 'blank_or_corrupt' : 'invalid_mime'};
  }
  const contentType = verified.contentType;

  if (options.portraitOnly) {
    const validPortrait = validateImageQualityAndHeaders(
      bytes,
      contentType,
      portraitWidth,
      portraitHeight,
    );
    if (!validPortrait) {
      return {ok: false, reason: 'blank_or_corrupt'};
    }
  }

  const safeChat = sanitizeDraftChatKey(chatId);
  const r2DraftKey = `media/telegramDraft/${safeChat}/${options.slot}`;
  await env.MEDIA.put(r2DraftKey, bytes, {
    httpMetadata: {
      contentType,
      cacheControl: 'private, no-store',
    },
    customMetadata: {
      chatId: safeChat,
      slot: options.slot,
      uploadedAt: new Date().toISOString(),
    },
  });

  return {
    ok: true,
    file: {
      r2DraftKey,
      telegramFileId: fileId,
      kind,
      contentType,
      byteSize: bytes.byteLength,
    },
  };
}

async function sendLivePreviewAndConfirm(
  botToken: string,
  chatId: string,
  lang: TelegramLang,
  draft: TelegramRegDraft,
  env: TelegramEnrollmentEnv,
  deps: EnrollmentWizardDeps,
  persistDraft: (draft?: TelegramRegDraft) => Promise<void>,
): Promise<void> {
  const c = REG_COPY[lang];
  const cfg = await deps.readPublicEnrollmentConfig(env.DB);
  const fee = resolveDraftFee(draft, cfg);

  draft.step = 'confirm_preview';

  const catLabel =
    draft.studentType === 'New'
      ? draft.newAdmissionSubtype === 'TRANSFERRED'
        ? 'New • Transferred'
        : 'New • Grade 9'
      : draft.studentType || 'New';

  const formatFileStat = (icon: string, label: string, meta?: TelegramRegFileMeta): string => {
    if (!meta) return `${icon} <b>${escapeHtml(label)}:</b> ⚠️ Missing`;
    const kb = Math.max(1, Math.round(meta.byteSize / 1024));
    const kindTag = meta.contentType === 'application/pdf' ? 'PDF' : 'Photo';
    return `${icon} <b>${escapeHtml(label)}:</b> ✅ <code>${kindTag} · ${kb} KB</code>`;
  };

  const summaryRows: string[] = [
    `👤 <b>Student Name:</b> ${escapeHtml(draft.fullName || '—')}`,
    `🎓 <b>Category &amp; Grade:</b> ${escapeHtml(catLabel)} • Grade ${escapeHtml(draft.grade ?? 9)} (${escapeHtml(draft.stream || 'General')})`,
    `💳 <b>Registration Fee:</b> ${escapeHtml(fee.toLocaleString())} ETB`,
    `⏳ <b>Status:</b> Ready to Submit`,
  ];

  const detailLines: string[] = [
    draft.motherName ? `👩 <b>Mother’s Name:</b> ${escapeHtml(draft.motherName)}` : '',
    `⚧️ <b>Gender:</b> ${escapeHtml(draft.gender || '—')} • 🎂 <b>DOB (E.C.):</b> ${escapeHtml(
      draft.dateOfBirthDisplay || draft.dateOfBirthIso || '—',
    )}`,
    draft.enrollmentNumber
      ? `🆔 <b>Returning ENR ID:</b> <code>${escapeHtml(draft.enrollmentNumber)}</code>`
      : '',
    draft.grade8AdmissionCode
      ? `🆔 <b>Grade 8 Code:</b> <code>${escapeHtml(draft.grade8AdmissionCode)}</code>`
      : '',
    draft.oebStuCode
      ? `🆔 <b>OEB STU ID:</b> <code>${escapeHtml(draft.oebStuCode)}</code>`
      : '',
    draft.previousSchool
      ? `🏫 <b>Previous School:</b> ${escapeHtml(draft.previousSchool)}`
      : '',
    draft.transferCertNo
      ? `📄 <b>Transfer Cert No.:</b> <code>${escapeHtml(draft.transferCertNo)}</code>`
      : '',
    draft.lastGradeCompleted
      ? `🎓 <b>Last Grade Completed:</b> ${escapeHtml(draft.lastGradeCompleted)}`
      : '',
    draft.phone ? `📱 <b>Student Phone:</b> <code>${escapeHtml(draft.phone)}</code>` : '',
    draft.fin || draft.fan
      ? `🪪 <b>Fayda FIN:</b> ${draft.fin ? `<code>${escapeHtml(draft.fin)}</code>` : '—'} • <b>FAN:</b> ${
          draft.fan ? `<code>${escapeHtml(draft.fan)}</code>` : '—'
        }`
      : '',
    `📍 <b>Address:</b> ${escapeHtml(draft.address || '—')}`,
    `📞 <b>Emergency Contact:</b> ${escapeHtml(
      draft.emergencyContactName || '—',
    )} (<code>${escapeHtml(draft.emergencyContactNumber || '—')}</code>)`,
    `🔐 <b>Portal Password:</b> ${draft.portalCredHash ? '✅ Saved' : '⏭ Skipped'} • 🧾 <b>Bank Ref:</b> ${
      draft.paymentTxRef ? `<code>${escapeHtml(draft.paymentTxRef)}</code>` : '⏭ Skipped'
    }`,
    formatFileStat('📸', 'Portrait Photo', draft.portraitFile),
    draft.studentType === 'New' && draft.newAdmissionSubtype === 'GRADE_9'
      ? formatFileStat('🪪', 'Grade 8 Ministry Card', draft.ministryCardFile)
      : '',
    draft.studentType === 'New' && draft.newAdmissionSubtype === 'TRANSFERRED'
      ? formatFileStat('📄', 'Previous Transcript', draft.transcriptFile)
      : '',
    formatFileStat('🧾', 'Payment Receipt', draft.receiptFile),
  ].filter(Boolean);

  const lines: string[] = [
    c.previewHeader,
    '',
    summaryRows.join('\n'),
    '',
    detailLines.join('\n'),
    '',
    c.previewFooter,
  ];

  // Remove any previously attached temporary photo preview before replacing summary
  const oldExtraIds = (draft.transientPromptIds ?? []).filter(
    (id) => id !== draft.activeWizardMessageId && id !== draft.lastPromptMessageId,
  );
  if (oldExtraIds.length > 0) {
    await cleanTrackedMessages(botToken, chatId, deps.deleteTelegramMessage, oldExtraIds);
  }

  await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, lines.join('\n'), [
    [{text: c.btnConfirmSubmit, callback_data: 'reg:confirm'}],
    [{text: c.btnRetakePortrait, callback_data: 'reg:retake_portrait'}],
    [
      {text: c.btnRestart, callback_data: 'reg:restart'},
      {text: c.btnCancelReg, callback_data: 'reg:cancel'},
    ],
  ]);

  if (draft.portraitFile?.r2DraftKey && deps.sendTelegramPhotoBytes) {
    try {
      const portraitObj = await env.MEDIA.get(draft.portraitFile.r2DraftKey);
      if (portraitObj) {
        const bytes = await portraitObj.arrayBuffer();
        const sentPhoto = await deps.sendTelegramPhotoBytes(
          botToken,
          chatId,
          bytes,
          draft.portraitFile.contentType || 'image/jpeg',
          c.portraitPreviewCaption,
          [
            [{text: c.btnConfirmSubmit, callback_data: 'reg:confirm'}],
            [{text: c.btnRetakePortrait, callback_data: 'reg:retake_portrait'}],
          ],
        );
        if (sentPhoto.messageId) {
          const baseIds = draft.activeWizardMessageId ? [draft.activeWizardMessageId] : [];
          draft.transientPromptIds = [...baseIds, sentPhoto.messageId];
          await persistDraft(draft);
        }
      }
    } catch {
      // Non-fatal: summary card above still works cleanly
    }
  }
}

async function generateEcApplicationCode(
  db: D1Database,
  academicYearRaw: string,
): Promise<string> {
  const ecYear = /^\d{4}$/.test(academicYearRaw.trim()) ? academicYearRaw.trim() : '2019';
  const prefix = `APP-${ecYear}-`;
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
    const parsedNum = parseInt(existing.application_code.slice(prefix.length), 10);
    if (Number.isFinite(parsedNum) && parsedNum >= 1) {
      nextNum = parsedNum + 1;
    }
  }
  return `${prefix}${String(nextNum).padStart(4, '0')}`;
}

async function finalizeAndSubmitTelegramEnrollment(
  botToken: string,
  chatId: string,
  lang: TelegramLang,
  draft: TelegramRegDraft,
  env: TelegramEnrollmentEnv,
  deps: EnrollmentWizardDeps,
  clearDraftAndLinkApp: (applicationCode: string) => Promise<void>,
): Promise<void> {
  const c = REG_COPY[lang];
  const cfg = await deps.readPublicEnrollmentConfig(env.DB);
  const fee = resolveDraftFee(draft, cfg);

  if (!draft.receiptFile || !draft.portraitFile) {
    await deps.sendTelegramMessage(botToken, chatId, c.invalidDoc, [
      [{text: c.btnRestart, callback_data: 'reg:restart'}],
      mainMenuButtonRow(lang),
    ]);
    return;
  }
  if (draft.studentType === 'New') {
    if (draft.newAdmissionSubtype === 'GRADE_9' && !draft.ministryCardFile) {
      await deps.sendTelegramMessage(botToken, chatId, c.invalidDoc, [
        [{text: c.btnRestart, callback_data: 'reg:restart'}],
        mainMenuButtonRow(lang),
      ]);
      return;
    }
    if (draft.newAdmissionSubtype === 'TRANSFERRED' && !draft.transcriptFile) {
      await deps.sendTelegramMessage(botToken, chatId, c.invalidDoc, [
        [{text: c.btnRestart, callback_data: 'reg:restart'}],
        mainMenuButtonRow(lang),
      ]);
      return;
    }
  }

  const [receiptObj, portraitObj, ministryObj, transcriptObj] = await Promise.all([
    env.MEDIA.get(draft.receiptFile.r2DraftKey),
    env.MEDIA.get(draft.portraitFile.r2DraftKey),
    draft.ministryCardFile ? env.MEDIA.get(draft.ministryCardFile.r2DraftKey) : Promise.resolve(null),
    draft.transcriptFile ? env.MEDIA.get(draft.transcriptFile.r2DraftKey) : Promise.resolve(null),
  ]);

  if (!receiptObj || !portraitObj) {
    await deps.sendTelegramMessage(botToken, chatId, c.invalidDoc, [
      [{text: c.btnRestart, callback_data: 'reg:restart'}],
      mainMenuButtonRow(lang),
    ]);
    return;
  }
  if (draft.studentType === 'New' && draft.newAdmissionSubtype === 'GRADE_9' && !ministryObj) {
    await deps.sendTelegramMessage(botToken, chatId, c.invalidDoc, [
      [{text: c.btnRestart, callback_data: 'reg:restart'}],
      mainMenuButtonRow(lang),
    ]);
    return;
  }
  if (
    draft.studentType === 'New' &&
    draft.newAdmissionSubtype === 'TRANSFERRED' &&
    !transcriptObj
  ) {
    await deps.sendTelegramMessage(botToken, chatId, c.invalidDoc, [
      [{text: c.btnRestart, callback_data: 'reg:restart'}],
      mainMenuButtonRow(lang),
    ]);
    return;
  }

  const [receiptBuf, portraitBuf, ministryBuf, transcriptBuf] = await Promise.all([
    receiptObj.arrayBuffer(),
    portraitObj.arrayBuffer(),
    ministryObj ? ministryObj.arrayBuffer() : Promise.resolve(null),
    transcriptObj ? transcriptObj.arrayBuffer() : Promise.resolve(null),
  ]);

  const receiptCheck = verifySafeBinaryUpload(new Uint8Array(receiptBuf), ALLOWED_DOC_TYPES);
  const portraitCheck = verifySafeBinaryUpload(new Uint8Array(portraitBuf), ALLOWED_IMAGE_TYPES);
  const ministryCheck = ministryBuf
    ? verifySafeBinaryUpload(new Uint8Array(ministryBuf), ALLOWED_DOC_TYPES)
    : null;
  const transcriptCheck = transcriptBuf
    ? verifySafeBinaryUpload(new Uint8Array(transcriptBuf), ALLOWED_DOC_TYPES)
    : null;

  if (
    !receiptCheck.ok ||
    !portraitCheck.ok ||
    (ministryCheck && !ministryCheck.ok) ||
    (transcriptCheck && !transcriptCheck.ok)
  ) {
    const hasUnsafePdf =
      (!receiptCheck.ok && receiptCheck.reason === 'unsafe_pdf') ||
      (ministryCheck && !ministryCheck.ok && ministryCheck.reason === 'unsafe_pdf') ||
      (transcriptCheck && !transcriptCheck.ok && transcriptCheck.reason === 'unsafe_pdf');
    await deps.sendTelegramMessage(
      botToken,
      chatId,
      hasUnsafePdf ? c.unsafePdfBlocked : c.invalidDoc,
      [[{text: c.btnRestart, callback_data: 'reg:restart'}], mainMenuButtonRow(lang)],
    );
    return;
  }

  const studentType = draft.studentType || 'New';
  const subtype = studentType === 'New' ? draft.newAdmissionSubtype || 'GRADE_9' : null;
  let grade = Number(draft.grade || 9);
  let lastGradeCompleted = draft.lastGradeCompleted;
  let stream: 'General' | 'Natural Science' | 'Social Science' =
    grade <= 10 ? 'General' : draft.stream === 'Social Science' ? 'Social Science' : 'Natural Science';

  if (studentType === 'New' && subtype === 'GRADE_9') {
    lastGradeCompleted = 'Grade 8';
    grade = 9;
    stream = 'General';
  } else if (studentType === 'New' && subtype === 'TRANSFERRED') {
    if (lastGradeCompleted === 'Grade 8') {
      grade = 9;
      stream = 'General';
    } else if (lastGradeCompleted === 'Grade 9') {
      grade = 10;
      stream = 'General';
    } else if (lastGradeCompleted === 'Grade 10') {
      grade = grade === 12 ? 12 : 11;
      stream = draft.stream === 'Social Science' ? 'Social Science' : 'Natural Science';
    } else if (lastGradeCompleted === 'Grade 11') {
      grade = 12;
      stream = draft.stream === 'Social Science' ? 'Social Science' : 'Natural Science';
    }
  }

  const applicantProfile: Record<string, unknown> = {
    ...(subtype ? {newAdmissionSubtype: subtype} : {}),
    ...(draft.enrollmentNumber ? {enrollmentNumber: draft.enrollmentNumber} : {}),
    ...(draft.existingFolderId ? {existingFolderId: draft.existingFolderId} : {}),
    fullName: draft.fullName || draft.enrollmentNumber || 'Applicant',
    ...(draft.motherName ? {motherName: draft.motherName} : {}),
    gender: draft.gender === 'Female' ? 'Female' : 'Male',
    dateOfBirth: draft.dateOfBirthIso || '2010-01-01',
    grade,
    section: draft.section || 'A',
    stream,
    ...(draft.phone ? {phone: draft.phone} : {}),
    ...(draft.fin ? {fin: draft.fin} : {}),
    ...(draft.fan ? {fan: draft.fan} : {}),
    emergencyContactName: draft.emergencyContactName || '',
    emergencyContactNumber: draft.emergencyContactNumber || '',
    address: draft.address || '',
    ...(draft.addressParts ? {addressParts: draft.addressParts} : {}),
    ...(draft.oebStuCode ? {oebStuCode: draft.oebStuCode} : {}),
    ...(draft.grade8AdmissionCode ? {grade8AdmissionCode: draft.grade8AdmissionCode} : {}),
    ...(draft.previousSchool ? {previousSchool: draft.previousSchool} : {}),
    ...(draft.transferCertNo ? {transferCertNo: draft.transferCertNo} : {}),
    ...(lastGradeCompleted
      ? {lastGrade: lastGradeCompleted, lastGradeCompleted}
      : {}),
    paymentTxRef: draft.paymentTxRef || '',
    submittedVia: 'TELEGRAM_BOT',
  };

  const firewallResult = assertCleanEnrollmentPayload(applicantProfile, {
    studentType,
    ...(subtype ? {newAdmissionSubtype: subtype} : {}),
  });
  if (!firewallResult.ok) {
    await deps.sendTelegramMessage(botToken, chatId, c.firewallBlocked, [
      [{text: c.btnRestart, callback_data: 'reg:restart'}],
      mainMenuButtonRow(lang),
    ]);
    return;
  }

  const applicationCode = await generateEcApplicationCode(env.DB, cfg.academicYear);
  const receiptKey = `enrollmentReceipt/${applicationCode}`;
  const portraitKey = `enrollmentPortrait/${applicationCode}`;
  const ministryCardKey = ministryBuf ? `enrollmentMinistryCard/${applicationCode}` : null;
  const transcriptKey = transcriptBuf ? `enrollmentTranscript/${applicationCode}` : null;
  const now = new Date().toISOString();

  await env.MEDIA.put(`media/${receiptKey}`, receiptBuf, {
    httpMetadata: {
      contentType: receiptCheck.contentType,
      cacheControl: 'private, no-store',
    },
    customMetadata: {
      applicationCode,
      kind: 'enrollmentReceipt',
      uploadedAt: now,
    },
  });

  await env.MEDIA.put(`media/${portraitKey}`, portraitBuf, {
    httpMetadata: {
      contentType: portraitCheck.contentType,
      cacheControl: 'private, no-store',
    },
    customMetadata: {
      applicationCode,
      kind: 'enrollmentPortrait',
      uploadedAt: now,
    },
  });

  if (ministryBuf && ministryCheck?.ok && ministryCardKey) {
    await env.MEDIA.put(`media/${ministryCardKey}`, ministryBuf, {
      httpMetadata: {
        contentType: ministryCheck.contentType,
        cacheControl: 'private, no-store',
      },
      customMetadata: {
        applicationCode,
        kind: 'enrollmentMinistryCard',
        uploadedAt: now,
      },
    });
  }

  if (transcriptBuf && transcriptCheck?.ok && transcriptKey) {
    await env.MEDIA.put(`media/${transcriptKey}`, transcriptBuf, {
      httpMetadata: {
        contentType: transcriptCheck.contentType,
        cacheControl: 'private, no-store',
      },
      customMetadata: {
        applicationCode,
        kind: 'enrollmentTranscript',
        uploadedAt: now,
      },
    });
  }

  try {
    await env.DB.prepare(
      `INSERT INTO online_enrollments (
        application_code, student_type, new_admission_subtype, expected_fee_etb, applicant_json,
        portal_cred_salt, portal_cred_hash, receipt_r2_key, transcript_r2_key, ministry_card_r2_key,
        portrait_r2_key, payment_tx_ref,
        decision_status, admin_feedback, assigned_enrollment_id,
        assigned_grade, assigned_section, submitted_at, decided_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_APPROVAL', '', NULL, NULL, NULL, ?, NULL, ?)`,
    )
      .bind(
        applicationCode,
        studentType,
        subtype,
        fee,
        JSON.stringify(applicantProfile),
        draft.portalCredSalt || null,
        draft.portalCredHash || null,
        receiptKey,
        transcriptKey,
        ministryCardKey,
        portraitKey,
        draft.paymentTxRef || null,
        now,
        now,
      )
      .run();
  } catch (err) {
    await env.MEDIA.delete(`media/${receiptKey}`).catch(() => {});
    await env.MEDIA.delete(`media/${portraitKey}`).catch(() => {});
    if (ministryCardKey) await env.MEDIA.delete(`media/${ministryCardKey}`).catch(() => {});
    if (transcriptKey) await env.MEDIA.delete(`media/${transcriptKey}`).catch(() => {});
    throw err;
  }

  await cleanupDraftR2Files(env.MEDIA, draft);
  await cleanupWizardPrompts(botToken, chatId, draft, deps);
  await clearDraftAndLinkApp(applicationCode);

  const adminChat = env.TELEGRAM_ADMIN_CHAT_ID?.trim() || '';
  const catText =
    studentType === 'New'
      ? subtype === 'TRANSFERRED'
        ? 'New · Transferred'
        : 'New · Grade 9'
      : studentType;

  if (adminChat) {
    const publicOrigin = deps.resolvePublicSiteOrigin(env).trim().replace(/\/+$/, '');
    const alertMsg = [
      `📥 <b>NEW ONLINE REGISTRATION RECEIVED</b>`,
      `<i>Biftu Bari Secondary School • Registrar’s Office</i>`,
      '',
      `🆔 <b>Application Code:</b> <code>${escapeHtml(applicationCode)}</code>`,
      `👤 <b>Student Name:</b> ${escapeHtml(draft.fullName || draft.enrollmentNumber || 'Applicant')}`,
      `🎓 <b>Category &amp; Grade:</b> ${escapeHtml(catText)} • Grade ${escapeHtml(grade)} (${escapeHtml(stream)})`,
      `💳 <b>Registration Fee:</b> ${escapeHtml(fee.toLocaleString())} ETB`,
      `⏳ <b>Current Status:</b> Pending Office Review`,
    ].join('\n');
    const btns: InlineBtn[][] = publicOrigin
      ? [
          [
            /^https:\/\//i.test(publicOrigin)
              ? {text: '🎓 Open Admin Dashboard', web_app: {url: publicOrigin}}
              : {text: '🎓 Open Admin Dashboard', url: `${publicOrigin}/`},
          ],
        ]
      : [];
    await deps.sendTelegramMessage(botToken, adminChat, alertMsg, btns);
  }

  const doneMsg = [
    c.submittedTitle,
    '',
    `🆔 <b>Application Code:</b> <code>${escapeHtml(applicationCode)}</code>`,
    `👤 <b>Student Name:</b> ${escapeHtml(draft.fullName || draft.enrollmentNumber || 'Applicant')}`,
    `🎓 <b>Category &amp; Grade:</b> ${escapeHtml(catText)} • Grade ${escapeHtml(grade)} (${escapeHtml(stream)})`,
    `💳 <b>Registration Fee:</b> ${escapeHtml(fee.toLocaleString())} ETB`,
    draft.paymentTxRef
      ? `🏦 <b>Bank Reference:</b> <code>${escapeHtml(draft.paymentTxRef)}</code>`
      : '',
    `⏳ <b>Current Status:</b> Pending Office Review`,
    '',
    c.submittedNote,
  ]
    .filter((line) => line !== undefined)
    .join('\n')
    .replace(/\n{3,}/g, '\n\n');
  // Optional celebration sticker / GIF (isolated, non-blocking)
  if (deps.sendCelebrationMedia) {
    await deps.sendCelebrationMedia(botToken, chatId, env).catch(() => {});
  }
  // Permanent Application Submitted Receipt — never tracked in lastPromptMessageId
  await deps.sendTelegramMessage(botToken, chatId, doneMsg, [mainMenuButtonRow(lang)]);
}

export async function handleRegistrationCallback(
  data: string,
  botToken: string,
  chatId: string,
  lang: TelegramLang,
  draft: TelegramRegDraft | undefined,
  env: TelegramEnrollmentEnv,
  deps: EnrollmentWizardDeps,
  persistDraft: (next?: TelegramRegDraft) => Promise<void>,
  clearDraftAndLinkApp: (applicationCode: string) => Promise<void>,
  callbackMessageId?: number,
  onRestoreMainMenu?: (targetMessageId?: number, statusBanner?: string) => Promise<void>,
): Promise<boolean> {
  if (!data.startsWith('reg:')) return false;
  const c = REG_COPY[lang];

  if (data === 'reg:start') {
    if (draft?.activeWizardMessageId && callbackMessageId && draft.activeWizardMessageId !== callbackMessageId) {
      await cleanupWizardPrompts(botToken, chatId, draft, deps);
    }
    await cleanupDraftR2Files(env.MEDIA, draft);
    await startRegistrationWizard(
      botToken,
      chatId,
      lang,
      env,
      deps,
      persistDraft,
      callbackMessageId,
    );
    return true;
  }

  if (data === 'reg:cancel') {
    await cleanupDraftR2Files(env.MEDIA, draft);
    const editId = callbackMessageId ?? draft?.activeWizardMessageId;
    await persistDraft(undefined);
    if (onRestoreMainMenu) {
      await onRestoreMainMenu(editId, c.cancelled);
    } else if (editId) {
      const kb: InlineBtn[][] = [mainMenuButtonRow(lang)];
      const edited = await deps.editTelegramMessage(botToken, chatId, editId, c.cancelled, kb);
      if (!edited.ok) await deps.sendTelegramMessage(botToken, chatId, c.cancelled, kb);
    } else {
      await deps.sendTelegramMessage(botToken, chatId, c.cancelled, [mainMenuButtonRow(lang)]);
    }
    return true;
  }

  if (data === 'reg:restart') {
    await cleanupDraftR2Files(env.MEDIA, draft);
    await startRegistrationWizard(
      botToken,
      chatId,
      lang,
      env,
      deps,
      persistDraft,
      callbackMessageId ?? draft?.activeWizardMessageId,
    );
    return true;
  }

  if (!draft) {
    await startRegistrationWizard(
      botToken,
      chatId,
      lang,
      env,
      deps,
      persistDraft,
      callbackMessageId,
    );
    return true;
  }

  if (callbackMessageId) {
    draft.activeWizardMessageId = callbackMessageId;
    draft.lastPromptMessageId = callbackMessageId;
  }

  if (data === 'reg:resume') {
    const s = draft.step;
    if (s === 'choose_category') {
      await startRegistrationWizard(botToken, chatId, lang, env, deps, persistDraft, callbackMessageId);
      return true;
    }
    if (s === 'choose_new_subtype') {
      await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.chooseSubtypePrompt, [
        [{text: c.btnSubGrade9, callback_data: 'reg:sub:GRADE_9'}],
        [{text: c.btnSubTransferred, callback_data: 'reg:sub:TRANSFERRED'}],
        cancelButtonRow(lang),
      ]);
      return true;
    }
    if (s === 'enr_id') {
      await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askEnrId, [
        [{text: c.btnForgotEnr, callback_data: 'menu:findid'}],
        cancelButtonRow(lang),
      ]);
      return true;
    }
    if (s === 'returning_oeb_opt') {
      const actionRow: InlineBtn[] = draft.oebStuCode
        ? [
            {text: c.btnKeepOeb, callback_data: 'reg:keep_returning_oeb'},
            {text: c.btnSkip, callback_data: 'reg:skip_returning_oeb'},
          ]
        : [{text: c.btnSkip, callback_data: 'reg:skip_returning_oeb'}];
      await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askReturningOebOpt, [
        actionRow,
        cancelButtonRow(lang),
      ]);
      return true;
    }
    if (s === 'target_grade') {
      const allowedGrades =
        draft.studentType === 'New' &&
        draft.newAdmissionSubtype === 'TRANSFERRED' &&
        draft.lastGradeCompleted === 'Grade 10'
          ? [11, 12]
          : [9, 10, 11, 12];
      await sendWizardPrompt(
        botToken,
        chatId,
        draft,
        deps,
        persistDraft,
        `🎓 <b>${escapeHtml(c.stepPrefix)} · Target Grade</b>\n${c.askTargetGrade}`,
        targetGradeInlineKeyboard(lang, allowedGrades),
      );
      return true;
    }
    if (s === 'target_stream') {
      await sendWizardPrompt(
        botToken,
        chatId,
        draft,
        deps,
        persistDraft,
        c.askTargetStream,
        targetStreamInlineKeyboard(lang),
      );
      return true;
    }
    if (s === 'last_grade') {
      await sendWizardPrompt(
        botToken,
        chatId,
        draft,
        deps,
        persistDraft,
        c.askLastGrade,
        lastGradeInlineKeyboard(lang),
      );
      return true;
    }
    if (s === 'oeb_id_opt' && draft.studentType === 'New' && draft.newAdmissionSubtype === 'GRADE_9') {
      draft.lastGradeCompleted = 'Grade 8';
      draft.grade = 9;
      draft.stream = 'General';
      draft.oebStuCode = undefined;
      draft.step = 'full_name';
      await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askFullName, [
        cancelButtonRow(lang),
      ]);
      return true;
    }
    if (s === 'gender') {
      await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askGender, [
        [
          {text: c.btnMale, callback_data: 'reg:gender:Male'},
          {text: c.btnFemale, callback_data: 'reg:gender:Female'},
        ],
        cancelButtonRow(lang),
      ]);
      return true;
    }
    if (s === 'confirm_preview') {
      await sendLivePreviewAndConfirm(botToken, chatId, lang, draft, env, deps, persistDraft);
      return true;
    }
    if (s === 'tx_ref') {
      await promptForReceiptOrTxRef(botToken, chatId, lang, draft, env, deps, persistDraft);
      return true;
    }
    const promptByStep: Record<string, {msg: string; skip?: string}> = {
      g8_code: {msg: c.askG8Code},
      oeb_id_opt: {msg: c.askOebOpt, skip: 'reg:skip_oeb'},
      oeb_id_req: {msg: c.askOebReq},
      prev_school: {msg: c.askPrevSchool},
      transfer_cert_no: {msg: c.askTransferCertNo, skip: 'reg:skip_tcert'},
      full_name: {msg: c.askFullName},
      mother_name: {msg: c.askMotherName},
      dob_ec: {msg: c.askDob},
      student_phone: {msg: c.askStudentPhone, skip: 'reg:skip_phone'},
      fin_opt: {msg: c.askFinOpt, skip: 'reg:skip_fin'},
      fan_opt: {msg: c.askFanOpt, skip: 'reg:skip_fan'},
      address: {msg: c.askAddress},
      emergency_name: {msg: c.askEmName},
      emergency_phone: {msg: c.askEmPhone},
      portal_password: {msg: c.askPortalPwd, skip: 'reg:skip_pwd'},
      STEP_4_PORTRAIT: {msg: c.askPortrait},
      upload_portrait: {msg: c.askPortrait},
      upload_ministry_card: {msg: c.askMinistryCard},
      upload_transcript: {msg: c.askTranscript},
      upload_receipt: {msg: c.askReceipt},
    };
    const found = promptByStep[s];
    if (found) {
      const rows: InlineBtn[][] = found.skip
        ? [[{text: c.btnSkip, callback_data: found.skip}], cancelButtonRow(lang)]
        : [cancelButtonRow(lang)];
      await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, found.msg, rows);
      return true;
    }
    await startRegistrationWizard(botToken, chatId, lang, env, deps, persistDraft, callbackMessageId);
    return true;
  }

  if (data === 'reg:warn_switch_returning') {
    const savedDetectedEnr = draft.detectedReturningEnr;
    draft.pendingWarn = undefined;
    draft.studentType = undefined;
    draft.newAdmissionSubtype = undefined;
    draft.grade8AdmissionCode = undefined;
    draft.oebStuCode = undefined;
    draft.previousSchool = undefined;
    draft.transferCertNo = undefined;
    draft.lastGradeCompleted = undefined;
    draft.previousStream = undefined;
    draft.fin = undefined;
    draft.fan = undefined;
    draft.detectedReturningEnr = savedDetectedEnr;
    draft.step = 'choose_category';
    const cfg = await deps.readPublicEnrollmentConfig(env.DB);
    await sendWizardPrompt(
      botToken,
      chatId,
      draft,
      deps,
      persistDraft,
      c.switchReturningPrompt,
      [
        [
          {
            text: `${c.btnCatPromoted} (${cfg.promotedFeeEtb.toLocaleString()} ETB)`,
            callback_data: 'reg:cat:Promoted',
          },
        ],
        [
          {
            text: `${c.btnCatRepeated} (${cfg.repeatedFeeEtb.toLocaleString()} ETB)`,
            callback_data: 'reg:cat:Repeated',
          },
        ],
        [{text: c.btnForgotEnr, callback_data: 'menu:findid'}],
        cancelButtonRow(lang),
      ],
    );
    return true;
  }

  if (data === 'reg:warn_edit' && draft.pendingWarn) {
    const step = draft.pendingWarn.step;
    draft.pendingWarn = undefined;
    if (step === 'full_name') {
      await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askFullName, [
        cancelButtonRow(lang),
      ]);
      return true;
    }
    if (step === 'mother_name') {
      await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askMotherName, [
        cancelButtonRow(lang),
      ]);
      return true;
    }
    if (step === 'student_phone') {
      await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askStudentPhone, [
        [{text: c.btnSkip, callback_data: 'reg:skip_phone'}],
        cancelButtonRow(lang),
      ]);
      return true;
    }
    if (step === 'emergency_phone') {
      await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askEmPhone, [
        cancelButtonRow(lang),
      ]);
      return true;
    }
  }

  if (data === 'reg:warn_continue' && draft.pendingWarn) {
    const pending = draft.pendingWarn;
    draft.pendingWarn = undefined;
    if (pending.field === 'fullName' && pending.step === 'full_name') {
      draft.fullName = pending.value.slice(0, 120);
      draft.step = 'mother_name';
      await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askMotherName, [
        cancelButtonRow(lang),
      ]);
      return true;
    }
    if (pending.field === 'motherName' && pending.step === 'mother_name') {
      draft.motherName = pending.value.slice(0, 120);
      draft.step = 'gender';
      await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askGender, [
        [
          {text: c.btnMale, callback_data: 'reg:gender:Male'},
          {text: c.btnFemale, callback_data: 'reg:gender:Female'},
        ],
        cancelButtonRow(lang),
      ]);
      return true;
    }
    if (pending.field === 'phone' && pending.step === 'student_phone') {
      draft.phone = pending.value.slice(0, 40);
      if (draft.studentType !== 'New') {
        draft.step = draft.address ? 'portal_password' : 'address';
        await sendWizardPrompt(
          botToken,
          chatId,
          draft,
          deps,
          persistDraft,
          draft.step === 'address' ? c.askAddress : c.askPortalPwd,
          draft.step === 'portal_password'
            ? [[{text: c.btnSkip, callback_data: 'reg:skip_pwd'}], cancelButtonRow(lang)]
            : [cancelButtonRow(lang)],
        );
        return true;
      }
      draft.step = 'fin_opt';
      await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askFinOpt, [
        [{text: c.btnSkip, callback_data: 'reg:skip_fin'}],
        cancelButtonRow(lang),
      ]);
      return true;
    }
    if (pending.field === 'emergencyContactNumber' && pending.step === 'emergency_phone') {
      draft.emergencyContactNumber = pending.value.slice(0, 40);
      draft.step = 'portal_password';
      await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askPortalPwd, [
        [{text: c.btnSkip, callback_data: 'reg:skip_pwd'}],
        cancelButtonRow(lang),
      ]);
      return true;
    }
  }

  if (data.startsWith('reg:cat:')) {
    const cat = data.slice('reg:cat:'.length);
    const cfg = await deps.readPublicEnrollmentConfig(env.DB);
    if (cat === 'New') {
      draft.detectedReturningEnr = undefined;
      draft.studentType = 'New';
      draft.step = 'choose_new_subtype';
      await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.chooseSubtypePrompt, [
        [
          {
            text: `${c.btnSubGrade9} (${cfg.newGrade9FeeEtb.toLocaleString()} ETB)`,
            callback_data: 'reg:sub:GRADE_9',
          },
        ],
        [
          {
            text: `${c.btnSubTransferred} (${cfg.newTransferredFeeEtb.toLocaleString()} ETB)`,
            callback_data: 'reg:sub:TRANSFERRED',
          },
        ],
        cancelButtonRow(lang),
      ]);
      return true;
    }

    if (cat === 'Promoted' || cat === 'Repeated') {
      draft.studentType = cat;
      const prefilledEnr = draft.detectedReturningEnr;
      draft.detectedReturningEnr = undefined;
      if (prefilledEnr && /^ENR-[A-Z0-9-]{3,48}$/.test(prefilledEnr)) {
        const matched = await lookupReturningEnrAndAdvance(
          prefilledEnr,
          botToken,
          chatId,
          lang,
          draft,
          env,
          deps,
          persistDraft,
        );
        if (matched) return true;
      }
      draft.step = 'enr_id';
      const fee = cat === 'Promoted' ? cfg.promotedFeeEtb : cfg.repeatedFeeEtb;
      await sendWizardPrompt(
        botToken,
        chatId,
        draft,
        deps,
        persistDraft,
        `${c.askEnrId}\n<i>Fee: ${fee.toLocaleString()} ETB</i>`,
        [[{text: c.btnForgotEnr, callback_data: 'menu:findid'}], cancelButtonRow(lang)],
      );
      return true;
    }
  }

  if (data.startsWith('reg:sub:') && draft.studentType === 'New') {
    const sub = data.slice('reg:sub:'.length);
    if (sub === 'GRADE_9') {
      draft.newAdmissionSubtype = 'GRADE_9';
      draft.lastGradeCompleted = 'Grade 8';
      draft.grade = 9;
      draft.stream = 'General';
      draft.oebStuCode = undefined;
      draft.previousSchool = undefined;
      draft.previousStream = undefined;
      draft.step = 'g8_code';
      await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askG8Code, [
        cancelButtonRow(lang),
      ]);
      return true;
    }
    if (sub === 'TRANSFERRED') {
      draft.newAdmissionSubtype = 'TRANSFERRED';
      draft.previousStream = undefined;
      draft.step = 'oeb_id_req';
      await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askOebReq, [
        cancelButtonRow(lang),
      ]);
      return true;
    }
  }

  if (data === 'reg:skip_oeb' && draft.step === 'oeb_id_opt') {
    draft.oebStuCode = undefined;
    draft.step = 'full_name';
    await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askFullName, [
      cancelButtonRow(lang),
    ]);
    return true;
  }

  if (
    (data === 'reg:skip_returning_oeb' || data === 'reg:keep_returning_oeb') &&
    draft.step === 'returning_oeb_opt'
  ) {
    if (data === 'reg:skip_returning_oeb') {
      draft.oebStuCode = undefined;
    }
    draft.step = 'target_grade';
    const suggestedGrade = draft.grade || 9;
    await sendWizardPrompt(
      botToken,
      chatId,
      draft,
      deps,
      persistDraft,
      `✅ <b>${escapeHtml(draft.fullName || draft.enrollmentNumber || '')}</b> (<code>${escapeHtml(
        draft.enrollmentNumber || '',
      )}</code>)${
        draft.oebStuCode ? `\nOEB STU ID: <code>${escapeHtml(draft.oebStuCode)}</code>` : ''
      }\nRecommended: Grade ${escapeHtml(suggestedGrade)}\n\n🎓 <b>${escapeHtml(
        c.stepPrefix,
      )} 2.1/4 · Target Grade</b>\n${c.askTargetGrade}`,
      targetGradeInlineKeyboard(lang, [9, 10, 11, 12]),
    );
    return true;
  }

  if (data === 'reg:skip_tcert' && draft.step === 'transfer_cert_no') {
    draft.transferCertNo = undefined;
    draft.step = 'last_grade';
    await sendWizardPrompt(
      botToken,
      chatId,
      draft,
      deps,
      persistDraft,
      c.askLastGrade,
      lastGradeInlineKeyboard(lang),
    );
    return true;
  }

  if (data.startsWith('reg:last_grade:') && draft.step === 'last_grade') {
    const selectedLast = data.slice('reg:last_grade:'.length).trim();
    if (selectedLast === '8') {
      draft.lastGradeCompleted = 'Grade 8';
      draft.grade = 9;
      draft.stream = 'General';
      draft.step = 'full_name';
      await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askFullName, [
        cancelButtonRow(lang),
      ]);
      return true;
    }
    if (selectedLast === '9') {
      draft.lastGradeCompleted = 'Grade 9';
      draft.grade = 10;
      draft.stream = 'General';
      draft.step = 'full_name';
      await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askFullName, [
        cancelButtonRow(lang),
      ]);
      return true;
    }
    if (selectedLast === '10') {
      draft.lastGradeCompleted = 'Grade 10';
      draft.grade = undefined;
      draft.stream = undefined;
      draft.step = 'target_grade';
      await sendWizardPrompt(
        botToken,
        chatId,
        draft,
        deps,
        persistDraft,
        `🎓 <b>${escapeHtml(c.stepPrefix)} 2.4/4 · Target Grade</b>\n${c.askTargetGrade}`,
        targetGradeInlineKeyboard(lang, [11, 12]),
      );
      return true;
    }
    if (selectedLast === '11') {
      draft.lastGradeCompleted = 'Grade 11';
      draft.grade = 12;
      draft.stream = undefined;
      draft.step = 'target_stream';
      await sendWizardPrompt(
        botToken,
        chatId,
        draft,
        deps,
        persistDraft,
        `🎓 <b>${escapeHtml(c.stepPrefix)} 2.5/4 · Stream (Grade 12)</b>\n${c.askTargetStream}`,
        targetStreamInlineKeyboard(lang),
      );
      return true;
    }
    return true;
  }

  if (data.startsWith('reg:grade:') && draft.step === 'target_grade') {
    const g = Number(data.slice('reg:grade:'.length));
    const isTransferredGrade10 =
      draft.studentType === 'New' &&
      draft.newAdmissionSubtype === 'TRANSFERRED' &&
      draft.lastGradeCompleted === 'Grade 10';
    if (isTransferredGrade10 && g !== 11 && g !== 12) {
      await sendWizardPrompt(
        botToken,
        chatId,
        draft,
        deps,
        persistDraft,
        `🎓 <b>${escapeHtml(c.stepPrefix)} 2.4/4 · Target Grade</b>\n${c.askTargetGrade}`,
        targetGradeInlineKeyboard(lang, [11, 12]),
      );
      return true;
    }
    if (Number.isInteger(g) && g >= 9 && g <= 12) {
      draft.grade = g;
      if (g >= 11) {
        draft.step = 'target_stream';
        const streamCounter = draft.studentType === 'New' ? '2.5/4' : '2.2/4';
        await sendWizardPrompt(
          botToken,
          chatId,
          draft,
          deps,
          persistDraft,
          `🎓 <b>${escapeHtml(c.stepPrefix)} ${streamCounter} · Stream</b>\n${c.askTargetStream}`,
          targetStreamInlineKeyboard(lang),
        );
      } else {
        draft.stream = 'General';
        if (draft.studentType === 'New') {
          draft.step = 'full_name';
          await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askFullName, [
            cancelButtonRow(lang),
          ]);
        } else {
          draft.step = draft.phone ? (draft.address ? 'portal_password' : 'address') : 'student_phone';
          await sendWizardPrompt(
            botToken,
            chatId,
            draft,
            deps,
            persistDraft,
            draft.step === 'student_phone'
              ? c.askStudentPhone
              : draft.step === 'address'
                ? c.askAddress
                : c.askPortalPwd,
            draft.step === 'student_phone'
              ? [[{text: c.btnSkip, callback_data: 'reg:skip_phone'}], cancelButtonRow(lang)]
              : draft.step === 'portal_password'
                ? [[{text: c.btnSkip, callback_data: 'reg:skip_pwd'}], cancelButtonRow(lang)]
                : [cancelButtonRow(lang)],
          );
        }
      }
    }
    return true;
  }

  if (data.startsWith('reg:stream:') && draft.step === 'target_stream') {
    const s = data.slice('reg:stream:'.length);
    draft.stream = s === 'Social Science' ? 'Social Science' : 'Natural Science';
    if (draft.studentType === 'New') {
      draft.step = 'full_name';
      await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askFullName, [
        cancelButtonRow(lang),
      ]);
    } else {
      draft.step = draft.phone ? (draft.address ? 'portal_password' : 'address') : 'student_phone';
      await sendWizardPrompt(
        botToken,
        chatId,
        draft,
        deps,
        persistDraft,
        draft.step === 'student_phone'
          ? c.askStudentPhone
          : draft.step === 'address'
            ? c.askAddress
            : c.askPortalPwd,
        draft.step === 'student_phone'
          ? [[{text: c.btnSkip, callback_data: 'reg:skip_phone'}], cancelButtonRow(lang)]
          : draft.step === 'portal_password'
            ? [[{text: c.btnSkip, callback_data: 'reg:skip_pwd'}], cancelButtonRow(lang)]
            : [cancelButtonRow(lang)],
      );
    }
    return true;
  }

  if (data.startsWith('reg:gender:') && draft.step === 'gender') {
    const g = data.slice('reg:gender:'.length);
    draft.gender = g === 'Female' ? 'Female' : 'Male';
    draft.step = 'dob_ec';
    await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askDob, [
      cancelButtonRow(lang),
    ]);
    return true;
  }

  if (data === 'reg:skip_phone' && draft.step === 'student_phone') {
    draft.phone = undefined;
    if (draft.studentType !== 'New') {
      draft.step = draft.address ? 'portal_password' : 'address';
      await sendWizardPrompt(
        botToken,
        chatId,
        draft,
        deps,
        persistDraft,
        draft.step === 'address' ? c.askAddress : c.askPortalPwd,
        draft.step === 'portal_password'
          ? [[{text: c.btnSkip, callback_data: 'reg:skip_pwd'}], cancelButtonRow(lang)]
          : [cancelButtonRow(lang)],
      );
      return true;
    }
    draft.step = 'fin_opt';
    await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askFinOpt, [
      [{text: c.btnSkip, callback_data: 'reg:skip_fin'}],
      cancelButtonRow(lang),
    ]);
    return true;
  }

  if (data === 'reg:skip_fin' && draft.step === 'fin_opt') {
    draft.fin = undefined;
    draft.step = 'fan_opt';
    await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askFanOpt, [
      [{text: c.btnSkip, callback_data: 'reg:skip_fan'}],
      cancelButtonRow(lang),
    ]);
    return true;
  }

  if (data === 'reg:skip_fan' && draft.step === 'fan_opt') {
    draft.fan = undefined;
    draft.step = 'address';
    await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askAddress, [
      cancelButtonRow(lang),
    ]);
    return true;
  }

  if (data === 'reg:skip_pwd' && draft.step === 'portal_password') {
    draft.portalCredSalt = undefined;
    draft.portalCredHash = undefined;
    draft.step = 'STEP_4_PORTRAIT';
    await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askPortrait, [
      cancelButtonRow(lang),
    ]);
    return true;
  }

  if (data === 'reg:skip_txref' && draft.step === 'tx_ref') {
    draft.paymentTxRef = undefined;
    draft.step = 'upload_receipt';
    await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askReceipt, [
      cancelButtonRow(lang),
    ]);
    return true;
  }

  if (data === 'reg:retake_portrait' && draft.step === 'confirm_preview') {
    const oldExtraIds = (draft.transientPromptIds ?? []).filter(
      (id) => id !== draft.activeWizardMessageId && id !== draft.lastPromptMessageId,
    );
    if (callbackMessageId && callbackMessageId !== draft.activeWizardMessageId) {
      oldExtraIds.push(callbackMessageId);
    }
    if (oldExtraIds.length > 0) {
      await cleanTrackedMessages(botToken, chatId, deps.deleteTelegramMessage, oldExtraIds);
    }
    draft.retakePortraitOnly = true;
    draft.step = 'STEP_4_PORTRAIT';
    await sendWizardPrompt(
      botToken,
      chatId,
      draft,
      deps,
      persistDraft,
      c.askPortrait,
      [cancelButtonRow(lang)],
      draft.activeWizardMessageId,
    );
    return true;
  }

  if (data === 'reg:confirm' && draft.step === 'confirm_preview') {
    await finalizeAndSubmitTelegramEnrollment(
      botToken,
      chatId,
      lang,
      draft,
      env,
      deps,
      clearDraftAndLinkApp,
    );
    return true;
  }

  return true;
}

const ENROLLMENT_MEDIA_UPLOAD_STEPS = new Set<TelegramRegDraft['step']>([
  'STEP_4_PORTRAIT',
  'upload_portrait',
  'upload_ministry_card',
  'upload_transcript',
  'upload_receipt',
]);

async function lookupReturningEnrAndAdvance(
  rawEnr: string,
  botToken: string,
  chatId: string,
  lang: TelegramLang,
  draft: TelegramRegDraft,
  env: TelegramEnrollmentEnv,
  deps: EnrollmentWizardDeps,
  persistDraft: (next?: TelegramRegDraft) => Promise<void>,
): Promise<boolean> {
  const c = REG_COPY[lang];
  const enr = rawEnr.trim().toUpperCase();
  if (!/^ENR-[A-Z0-9-]{3,48}$/.test(enr)) {
    return false;
  }

  const row = await env.DB.prepare(
    `SELECT record_id, payload_json
     FROM sync_records
     WHERE collection = 'students' AND UPPER(record_id) = ? AND deleted_at IS NULL
     LIMIT 1`,
  )
    .bind(enr)
    .first<{record_id: string; payload_json: string}>();

  let payload: Record<string, unknown> | null = null;
  if (row?.payload_json) {
    try {
      payload = JSON.parse(row.payload_json) as Record<string, unknown>;
    } catch {
      payload = null;
    }
  }
  if (!row || !payload || payload.deletedAt || payload.registrationStatus === 'Withdrawn') {
    return false;
  }

  const existingGrade = Number(payload.grade || 9);
  draft.enrollmentNumber = row.record_id.toUpperCase();
  draft.existingFolderId =
    typeof payload.folderId === 'string' ? payload.folderId : undefined;
  draft.fullName =
    typeof payload.fullName === 'string' && payload.fullName.trim()
      ? payload.fullName.trim()
      : row.record_id;
  draft.gender = payload.gender === 'Female' ? 'Female' : 'Male';
  draft.dateOfBirthIso =
    typeof payload.dateOfBirth === 'string' && payload.dateOfBirth.trim()
      ? payload.dateOfBirth.trim()
      : '2010-01-01';
  draft.dateOfBirthDisplay = draft.dateOfBirthIso;
  draft.section =
    typeof payload.section === 'string' && payload.section.trim()
      ? payload.section.trim().toUpperCase().slice(0, 12)
      : 'A';
  draft.address = typeof payload.address === 'string' ? payload.address.trim() : '';
  if (payload.addressParts && typeof payload.addressParts === 'object') {
    const ap = payload.addressParts as Record<string, unknown>;
    draft.addressParts = {
      region: typeof ap.region === 'string' ? ap.region : '',
      zone: typeof ap.zone === 'string' ? ap.zone : '',
      woreda: typeof ap.woreda === 'string' ? ap.woreda : '',
      town: typeof ap.town === 'string' ? ap.town : '',
      kebele: typeof ap.kebele === 'string' ? ap.kebele : '',
    };
  }
  draft.motherName =
    typeof payload.motherName === 'string' && payload.motherName.trim()
      ? payload.motherName.trim()
      : undefined;
  draft.phone =
    typeof payload.phone === 'string' && payload.phone.trim()
      ? payload.phone.trim()
      : undefined;
  draft.fin =
    typeof payload.fin === 'string' && /^\d{12}$/.test(payload.fin.replace(/\D/g, ''))
      ? payload.fin.replace(/\D/g, '')
      : undefined;
  draft.fan =
    typeof payload.fan === 'string' && /^\d{16}$/.test(payload.fan.replace(/\D/g, ''))
      ? payload.fan.replace(/\D/g, '')
      : undefined;
  draft.emergencyContactName = deps.extractEmergencyName(payload);
  draft.emergencyContactNumber = deps.extractEmergencyNumber(payload);
  draft.oebStuCode =
    typeof payload.oebStuCode === 'string' && /^\d{4,20}$/.test(payload.oebStuCode.trim())
      ? payload.oebStuCode.trim()
      : undefined;
  const suggestedGrade =
    draft.studentType === 'Promoted' ? Math.min(12, existingGrade + 1) : existingGrade;
  draft.grade = suggestedGrade;
  draft.step = 'returning_oeb_opt';

  const currentOebLine = draft.oebStuCode
    ? `\nCurrent OEB STU ID: <code>${escapeHtml(draft.oebStuCode)}</code>`
    : '\nNo OEB STU ID on file yet.';
  const actionRow: InlineBtn[] = draft.oebStuCode
    ? [
        {text: c.btnKeepOeb, callback_data: 'reg:keep_returning_oeb'},
        {text: c.btnSkip, callback_data: 'reg:skip_returning_oeb'},
      ]
    : [{text: c.btnSkip, callback_data: 'reg:skip_returning_oeb'}];

  await sendWizardPrompt(
    botToken,
    chatId,
    draft,
    deps,
    persistDraft,
    `✅ <b>${escapeHtml(draft.fullName)}</b> (<code>${escapeHtml(
      draft.enrollmentNumber,
    )}</code>)\nCurrent: Grade ${escapeHtml(existingGrade)}${escapeHtml(
      draft.section,
    )} · Recommended: Grade ${escapeHtml(suggestedGrade)}${currentOebLine}\n\n${c.askReturningOebOpt}`,
    [actionRow, cancelButtonRow(lang)],
  );
  return true;
}

export async function handleRegistrationMessage(
  msg: TelegramMessageMediaInput & {message_id?: number; text?: string},
  botToken: string,
  chatId: string,
  lang: TelegramLang,
  draft: TelegramRegDraft,
  env: TelegramEnrollmentEnv,
  deps: EnrollmentWizardDeps,
  persistDraft: (next?: TelegramRegDraft) => Promise<void>,
  isPrivateChat = true,
): Promise<void> {
  const c = REG_COPY[lang];
  const text = typeof msg.text === 'string' ? msg.text.trim() : '';
  const hasAnyMedia = Boolean(
    (Array.isArray(msg.photo) && msg.photo.length > 0) ||
      msg.document?.file_id ||
      msg.sticker?.file_id ||
      msg.voice?.file_id ||
      msg.audio?.file_id ||
      msg.video?.file_id ||
      msg.video_note?.file_id ||
      msg.animation?.file_id,
  );
  const isMediaStep = ENROLLMENT_MEDIA_UPLOAD_STEPS.has(draft.step);

  // Private chats only: delete user's incoming message cleanly while keeping activeWizardMessageId intact for in-place editing
  if (isPrivateChat && msg.message_id && (!hasAnyMedia || !isMediaStep)) {
    await cleanTrackedMessages(botToken, chatId, deps.deleteTelegramMessage, [msg.message_id]);
  }

  // Smart ENR detector on ANY New Student text step (excluding upload steps and password step)
  if (
    draft.studentType === 'New' &&
    !isMediaStep &&
    draft.step !== 'portal_password' &&
    text
  ) {
    const enrMatch = ENROLLMENT_RETURNING_ENR_DETECT_RE.exec(text);
    if (enrMatch) {
      const detectedEnr = enrMatch[0].toUpperCase();
      draft.detectedReturningEnr = detectedEnr;
      await sendWizardPrompt(
        botToken,
        chatId,
        draft,
        deps,
        persistDraft,
        c.smartEnrDetected.replace('{enr}', escapeHtml(detectedEnr)),
        errorActionRows(lang, [
          {text: c.btnSwitchReturning, callback_data: 'reg:warn_switch_returning'},
        ]),
      );
      return;
    }
  }

  // Server-side text firewall before per-step parsing
  if (!isMediaStep && text) {
    if (draft.step === 'portal_password') {
      if (/(?:https?:\/\/|javascript:|vbscript:|data:|<|>)/i.test(text)) {
        await sendWizardPrompt(
          botToken,
          chatId,
          draft,
          deps,
          persistDraft,
          c.firewallBlocked,
          errorActionRows(lang, [{text: c.btnSkip, callback_data: 'reg:skip_pwd'}]),
        );
        return;
      }
    } else if (hasDangerousEnrollmentText(text)) {
      await sendWizardPrompt(
        botToken,
        chatId,
        draft,
        deps,
        persistDraft,
        c.firewallBlocked,
        errorActionRows(lang),
      );
      return;
    }
  }

  if (draft.step === 'enr_id') {
    const matched = await lookupReturningEnrAndAdvance(
      text,
      botToken,
      chatId,
      lang,
      draft,
      env,
      deps,
      persistDraft,
    );
    if (!matched) {
      await sendWizardPrompt(
        botToken,
        chatId,
        draft,
        deps,
        persistDraft,
        c.enrNotFound,
        errorActionRows(lang, [{text: c.btnForgotEnr, callback_data: 'menu:findid'}]),
      );
    }
    return;
  }

  if (draft.step === 'returning_oeb_opt') {
    if (!/^\d{4,20}$/.test(text)) {
      const actionRow: InlineBtn[] = draft.oebStuCode
        ? [
            {text: c.btnKeepOeb, callback_data: 'reg:keep_returning_oeb'},
            {text: c.btnSkip, callback_data: 'reg:skip_returning_oeb'},
          ]
        : [{text: c.btnSkip, callback_data: 'reg:skip_returning_oeb'}];
      await sendWizardPrompt(
        botToken,
        chatId,
        draft,
        deps,
        persistDraft,
        c.invalidOeb,
        errorActionRows(lang, actionRow),
      );
      return;
    }
    if (deps.checkEnrollmentFieldDuplicate) {
      const dup = await deps
        .checkEnrollmentFieldDuplicate(env, 'oebStuCode', text, {
          excludeEnrollmentId: draft.enrollmentNumber,
        })
        .catch(() => ({exists: false, source: null, severity: null} as DuplicateCheckResult));
      if (dup.exists && dup.severity === 'BLOCK') {
        const src = dup.source === 'STUDENT_ROSTER' ? c.dupSourceRoster : c.dupSourcePending;
        const actionRow: InlineBtn[] = draft.oebStuCode
          ? [
              {text: c.btnKeepOeb, callback_data: 'reg:keep_returning_oeb'},
              {text: c.btnSkip, callback_data: 'reg:skip_returning_oeb'},
            ]
          : [{text: c.btnSkip, callback_data: 'reg:skip_returning_oeb'}];
        await sendWizardPrompt(
          botToken,
          chatId,
          draft,
          deps,
          persistDraft,
          c.dupBlockOeb.replace('{source}', src),
          errorActionRows(lang, actionRow),
        );
        return;
      }
    }
    draft.pendingWarn = undefined;
    draft.oebStuCode = text;
    draft.step = 'target_grade';
    await sendWizardPrompt(
      botToken,
      chatId,
      draft,
      deps,
      persistDraft,
      `✅ <b>${escapeHtml(draft.fullName || draft.enrollmentNumber || '')}</b> (<code>${escapeHtml(
        draft.enrollmentNumber || '',
      )}</code>)\nOEB STU ID: <code>${escapeHtml(draft.oebStuCode)}</code>\n\n🎓 <b>${escapeHtml(
        c.stepPrefix,
      )} 2.1/4 · Target Grade</b>\n${c.askTargetGrade}`,
      targetGradeInlineKeyboard(lang, [9, 10, 11, 12]),
    );
    return;
  }

  if (draft.step === 'g8_code') {
    if (!/^\d{7}$/.test(text)) {
      await sendWizardPrompt(
        botToken,
        chatId,
        draft,
        deps,
        persistDraft,
        c.invalidG8Code,
        errorActionRows(lang),
      );
      return;
    }
    if (deps.checkEnrollmentFieldDuplicate) {
      const dup = await deps
        .checkEnrollmentFieldDuplicate(env, 'grade8AdmissionCode', text)
        .catch(() => ({exists: false, source: null, severity: null} as DuplicateCheckResult));
      if (dup.exists && dup.severity === 'BLOCK') {
        const src = dup.source === 'STUDENT_ROSTER' ? c.dupSourceRoster : c.dupSourcePending;
        await sendWizardPrompt(
          botToken,
          chatId,
          draft,
          deps,
          persistDraft,
          c.dupBlockG8.replace('{source}', src),
          errorActionRows(lang, [{text: c.btnSwitchReturning, callback_data: 'reg:warn_switch_returning'}]),
        );
        return;
      }
    }
    draft.pendingWarn = undefined;
    draft.grade8AdmissionCode = text;
    draft.lastGradeCompleted = 'Grade 8';
    draft.grade = 9;
    draft.stream = 'General';
    draft.oebStuCode = undefined;
    draft.previousSchool = undefined;
    draft.previousStream = undefined;
    draft.step = 'full_name';
    await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askFullName, [
      cancelButtonRow(lang),
    ]);
    return;
  }

  if (draft.step === 'oeb_id_opt') {
    if (!/^\d{4,20}$/.test(text)) {
      await sendWizardPrompt(
        botToken,
        chatId,
        draft,
        deps,
        persistDraft,
        c.invalidOeb,
        errorActionRows(lang, [{text: c.btnSkip, callback_data: 'reg:skip_oeb'}]),
      );
      return;
    }
    if (deps.checkEnrollmentFieldDuplicate) {
      const dup = await deps
        .checkEnrollmentFieldDuplicate(env, 'oebStuCode', text)
        .catch(() => ({exists: false, source: null, severity: null} as DuplicateCheckResult));
      if (dup.exists && dup.severity === 'BLOCK') {
        const src = dup.source === 'STUDENT_ROSTER' ? c.dupSourceRoster : c.dupSourcePending;
        await sendWizardPrompt(
          botToken,
          chatId,
          draft,
          deps,
          persistDraft,
          c.dupBlockOeb.replace('{source}', src),
          errorActionRows(lang, [{text: c.btnSkip, callback_data: 'reg:skip_oeb'}]),
        );
        return;
      }
    }
    draft.pendingWarn = undefined;
    draft.oebStuCode = text;
    draft.step = 'full_name';
    await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askFullName, [
      cancelButtonRow(lang),
    ]);
    return;
  }

  if (draft.step === 'oeb_id_req') {
    if (!/^\d{4,20}$/.test(text)) {
      await sendWizardPrompt(
        botToken,
        chatId,
        draft,
        deps,
        persistDraft,
        c.invalidOeb,
        errorActionRows(lang),
      );
      return;
    }
    if (deps.checkEnrollmentFieldDuplicate) {
      const dup = await deps
        .checkEnrollmentFieldDuplicate(env, 'oebStuCode', text)
        .catch(() => ({exists: false, source: null, severity: null} as DuplicateCheckResult));
      if (dup.exists && dup.severity === 'BLOCK') {
        const src = dup.source === 'STUDENT_ROSTER' ? c.dupSourceRoster : c.dupSourcePending;
        await sendWizardPrompt(
          botToken,
          chatId,
          draft,
          deps,
          persistDraft,
          c.dupBlockOeb.replace('{source}', src),
          errorActionRows(lang, [{text: c.btnSwitchReturning, callback_data: 'reg:warn_switch_returning'}]),
        );
        return;
      }
    }
    draft.pendingWarn = undefined;
    draft.oebStuCode = text;
    draft.step = 'prev_school';
    await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askPrevSchool, [
      cancelButtonRow(lang),
    ]);
    return;
  }

  if (draft.step === 'prev_school') {
    if (text.length < 2 || !ENROLLMENT_SCHOOL_NAME_WHITELIST_RE.test(text)) {
      await sendWizardPrompt(
        botToken,
        chatId,
        draft,
        deps,
        persistDraft,
        text.length >= 2 ? c.firewallBlocked : c.askPrevSchool,
        errorActionRows(lang),
      );
      return;
    }
    draft.previousSchool = text.slice(0, 140);
    draft.step = 'transfer_cert_no';
    await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askTransferCertNo, [
      [{text: c.btnSkip, callback_data: 'reg:skip_tcert'}],
      cancelButtonRow(lang),
    ]);
    return;
  }

  if (draft.step === 'transfer_cert_no') {
    if (!text || !ENROLLMENT_ALNUM_HYPHEN_WHITELIST_RE.test(text)) {
      await sendWizardPrompt(
        botToken,
        chatId,
        draft,
        deps,
        persistDraft,
        c.firewallBlocked,
        errorActionRows(lang, [{text: c.btnSkip, callback_data: 'reg:skip_tcert'}]),
      );
      return;
    }
    const cleanedCert = text.slice(0, 64);
    if (cleanedCert && deps.checkEnrollmentFieldDuplicate) {
      const dup = await deps
        .checkEnrollmentFieldDuplicate(env, 'transferCertNo', cleanedCert)
        .catch(() => ({exists: false, source: null, severity: null} as DuplicateCheckResult));
      if (dup.exists && dup.severity === 'BLOCK') {
        const src = dup.source === 'STUDENT_ROSTER' ? c.dupSourceRoster : c.dupSourcePending;
        await sendWizardPrompt(
          botToken,
          chatId,
          draft,
          deps,
          persistDraft,
          c.dupBlockTransferCert.replace('{source}', src),
          errorActionRows(lang, [{text: c.btnSkip, callback_data: 'reg:skip_tcert'}]),
        );
        return;
      }
    }
    draft.pendingWarn = undefined;
    draft.transferCertNo = cleanedCert || undefined;
    draft.step = 'last_grade';
    await sendWizardPrompt(
      botToken,
      chatId,
      draft,
      deps,
      persistDraft,
      c.askLastGrade,
      lastGradeInlineKeyboard(lang),
    );
    return;
  }

  if (draft.step === 'last_grade') {
    await sendWizardPrompt(
      botToken,
      chatId,
      draft,
      deps,
      persistDraft,
      c.askLastGrade,
      lastGradeInlineKeyboard(lang),
    );
    return;
  }

  if (draft.step === 'full_name') {
    const words = text.split(/\s+/).filter(Boolean);
    if (text.length < 5 || words.length < 2 || !ENROLLMENT_PERSON_NAME_WHITELIST_RE.test(text)) {
      await sendWizardPrompt(
        botToken,
        chatId,
        draft,
        deps,
        persistDraft,
        c.invalidFullName,
        errorActionRows(lang),
      );
      return;
    }
    if (deps.checkEnrollmentFieldDuplicate) {
      const dup = await deps
        .checkEnrollmentFieldDuplicate(env, 'fullName', text)
        .catch(() => ({exists: false, source: null, severity: null} as DuplicateCheckResult));
      if (dup.exists) {
        const src = dup.source === 'STUDENT_ROSTER' ? c.dupSourceRoster : c.dupSourcePending;
        draft.pendingWarn = {field: 'fullName', step: 'full_name', value: text.slice(0, 120)};
        await sendWizardPrompt(
          botToken,
          chatId,
          draft,
          deps,
          persistDraft,
          c.dupWarnName.replace('{source}', src),
          errorActionRows(
            lang,
            [{text: c.btnSwitchReturning, callback_data: 'reg:warn_switch_returning'}],
            [
              {text: c.btnChangeInput, callback_data: 'reg:warn_edit'},
              {text: c.btnContinueAnyway, callback_data: 'reg:warn_continue'},
            ],
          ),
        );
        return;
      }
    }
    draft.pendingWarn = undefined;
    draft.fullName = text.slice(0, 120);
    draft.step = 'mother_name';
    await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askMotherName, [
      cancelButtonRow(lang),
    ]);
    return;
  }

  if (draft.step === 'mother_name') {
    const words = text.split(/\s+/).filter(Boolean);
    if (text.length < 4 || words.length < 2 || !ENROLLMENT_PERSON_NAME_WHITELIST_RE.test(text)) {
      await sendWizardPrompt(
        botToken,
        chatId,
        draft,
        deps,
        persistDraft,
        c.invalidMotherName,
        errorActionRows(lang),
      );
      return;
    }
    if (deps.checkEnrollmentFieldDuplicate) {
      const dup = await deps
        .checkEnrollmentFieldDuplicate(env, 'motherName', text)
        .catch(() => ({exists: false, source: null, severity: null} as DuplicateCheckResult));
      if (dup.exists) {
        const src = dup.source === 'STUDENT_ROSTER' ? c.dupSourceRoster : c.dupSourcePending;
        draft.pendingWarn = {field: 'motherName', step: 'mother_name', value: text.slice(0, 120)};
        await sendWizardPrompt(
          botToken,
          chatId,
          draft,
          deps,
          persistDraft,
          c.dupWarnMotherName.replace('{source}', src),
          errorActionRows(lang, [
            {text: c.btnChangeInput, callback_data: 'reg:warn_edit'},
            {text: c.btnContinueAnyway, callback_data: 'reg:warn_continue'},
          ]),
        );
        return;
      }
    }
    draft.pendingWarn = undefined;
    draft.motherName = text.slice(0, 120);
    draft.step = 'gender';
    await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askGender, [
      [
        {text: c.btnMale, callback_data: 'reg:gender:Male'},
        {text: c.btnFemale, callback_data: 'reg:gender:Female'},
      ],
      cancelButtonRow(lang),
    ]);
    return;
  }

  if (draft.step === 'dob_ec') {
    const parsedDob = parseEthiopianDobInput(text);
    if (!parsedDob) {
      await sendWizardPrompt(
        botToken,
        chatId,
        draft,
        deps,
        persistDraft,
        c.invalidDob,
        errorActionRows(lang),
      );
      return;
    }
    draft.dateOfBirthIso = parsedDob.iso;
    draft.dateOfBirthDisplay = parsedDob.display;
    draft.step = 'student_phone';
    await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askStudentPhone, [
      [{text: c.btnSkip, callback_data: 'reg:skip_phone'}],
      cancelButtonRow(lang),
    ]);
    return;
  }

  if (draft.step === 'student_phone') {
    if (!ENROLLMENT_PHONE_WHITELIST_RE.test(text) || deps.normalizePhoneComparable(text).length < 9) {
      await sendWizardPrompt(
        botToken,
        chatId,
        draft,
        deps,
        persistDraft,
        c.invalidPhone,
        errorActionRows(lang, [{text: c.btnSkip, callback_data: 'reg:skip_phone'}]),
      );
      return;
    }
    if (deps.checkEnrollmentFieldDuplicate) {
      const dup = await deps
        .checkEnrollmentFieldDuplicate(env, 'phone', text, {
          excludeEnrollmentId: draft.enrollmentNumber,
        })
        .catch(() => ({exists: false, source: null, severity: null} as DuplicateCheckResult));
      if (dup.exists) {
        const src = dup.source === 'STUDENT_ROSTER' ? c.dupSourceRoster : c.dupSourcePending;
        draft.pendingWarn = {field: 'phone', step: 'student_phone', value: text.slice(0, 40)};
        await sendWizardPrompt(
          botToken,
          chatId,
          draft,
          deps,
          persistDraft,
          c.dupWarnPhone.replace('{source}', src),
          errorActionRows(lang, [
            {text: c.btnChangeInput, callback_data: 'reg:warn_edit'},
            {text: c.btnContinueAnyway, callback_data: 'reg:warn_continue'},
          ]),
        );
        return;
      }
    }
    draft.pendingWarn = undefined;
    draft.phone = text.slice(0, 40);
    if (draft.studentType !== 'New') {
      draft.step = draft.address ? 'portal_password' : 'address';
      await sendWizardPrompt(
        botToken,
        chatId,
        draft,
        deps,
        persistDraft,
        draft.step === 'address' ? c.askAddress : c.askPortalPwd,
        draft.step === 'portal_password'
          ? [[{text: c.btnSkip, callback_data: 'reg:skip_pwd'}], cancelButtonRow(lang)]
          : [cancelButtonRow(lang)],
      );
      return;
    }
    draft.step = 'fin_opt';
    await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askFinOpt, [
      [{text: c.btnSkip, callback_data: 'reg:skip_fin'}],
      cancelButtonRow(lang),
    ]);
    return;
  }

  if (draft.step === 'fin_opt') {
    if (!/^\d{12}$/.test(text)) {
      await sendWizardPrompt(
        botToken,
        chatId,
        draft,
        deps,
        persistDraft,
        c.invalidFin,
        errorActionRows(lang, [{text: c.btnSkip, callback_data: 'reg:skip_fin'}]),
      );
      return;
    }
    if (deps.checkEnrollmentFieldDuplicate) {
      const dup = await deps
        .checkEnrollmentFieldDuplicate(env, 'fin', text)
        .catch(() => ({exists: false, source: null, severity: null} as DuplicateCheckResult));
      if (dup.exists && dup.severity === 'BLOCK') {
        const src = dup.source === 'STUDENT_ROSTER' ? c.dupSourceRoster : c.dupSourcePending;
        await sendWizardPrompt(
          botToken,
          chatId,
          draft,
          deps,
          persistDraft,
          c.dupBlockFin.replace('{source}', src),
          errorActionRows(lang, [{text: c.btnSkip, callback_data: 'reg:skip_fin'}]),
        );
        return;
      }
    }
    draft.pendingWarn = undefined;
    draft.fin = text;
    draft.step = 'fan_opt';
    await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askFanOpt, [
      [{text: c.btnSkip, callback_data: 'reg:skip_fan'}],
      cancelButtonRow(lang),
    ]);
    return;
  }

  if (draft.step === 'fan_opt') {
    if (!/^\d{16}$/.test(text)) {
      await sendWizardPrompt(
        botToken,
        chatId,
        draft,
        deps,
        persistDraft,
        c.invalidFan,
        errorActionRows(lang, [{text: c.btnSkip, callback_data: 'reg:skip_fan'}]),
      );
      return;
    }
    if (deps.checkEnrollmentFieldDuplicate) {
      const dup = await deps
        .checkEnrollmentFieldDuplicate(env, 'fan', text)
        .catch(() => ({exists: false, source: null, severity: null} as DuplicateCheckResult));
      if (dup.exists && dup.severity === 'BLOCK') {
        const src = dup.source === 'STUDENT_ROSTER' ? c.dupSourceRoster : c.dupSourcePending;
        await sendWizardPrompt(
          botToken,
          chatId,
          draft,
          deps,
          persistDraft,
          c.dupBlockFan.replace('{source}', src),
          errorActionRows(lang, [{text: c.btnSkip, callback_data: 'reg:skip_fan'}]),
        );
        return;
      }
    }
    draft.pendingWarn = undefined;
    draft.fan = text;
    draft.step = 'address';
    await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askAddress, [
      cancelButtonRow(lang),
    ]);
    return;
  }

  if (draft.step === 'address') {
    if (!ENROLLMENT_ADDRESS_WHITELIST_RE.test(text)) {
      await sendWizardPrompt(
        botToken,
        chatId,
        draft,
        deps,
        persistDraft,
        c.firewallBlocked,
        errorActionRows(lang),
      );
      return;
    }
    const parsedAddr = parseAddressPartsInput(text);
    if (!parsedAddr) {
      await sendWizardPrompt(
        botToken,
        chatId,
        draft,
        deps,
        persistDraft,
        c.askAddress,
        errorActionRows(lang),
      );
      return;
    }
    draft.address = parsedAddr.address;
    draft.addressParts = parsedAddr.addressParts;
    if (draft.studentType !== 'New' && draft.emergencyContactName && draft.emergencyContactNumber) {
      draft.step = 'portal_password';
      await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askPortalPwd, [
        [{text: c.btnSkip, callback_data: 'reg:skip_pwd'}],
        cancelButtonRow(lang),
      ]);
      return;
    }
    draft.step = 'emergency_name';
    await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askEmName, [
      cancelButtonRow(lang),
    ]);
    return;
  }

  if (draft.step === 'emergency_name') {
    if (text.length < 2 || !ENROLLMENT_PERSON_NAME_WHITELIST_RE.test(text)) {
      await sendWizardPrompt(
        botToken,
        chatId,
        draft,
        deps,
        persistDraft,
        text.length >= 2 ? c.firewallBlocked : c.askEmName,
        errorActionRows(lang),
      );
      return;
    }
    draft.emergencyContactName = text.slice(0, 120);
    draft.step = 'emergency_phone';
    await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askEmPhone, [
      cancelButtonRow(lang),
    ]);
    return;
  }

  if (draft.step === 'emergency_phone') {
    if (!ENROLLMENT_PHONE_WHITELIST_RE.test(text) || deps.normalizePhoneComparable(text).length < 9) {
      await sendWizardPrompt(
        botToken,
        chatId,
        draft,
        deps,
        persistDraft,
        c.invalidPhone,
        errorActionRows(lang),
      );
      return;
    }
    if (deps.checkEnrollmentFieldDuplicate) {
      const dup = await deps
        .checkEnrollmentFieldDuplicate(env, 'emergencyContactNumber', text, {
          excludeEnrollmentId: draft.enrollmentNumber,
        })
        .catch(() => ({exists: false, source: null, severity: null} as DuplicateCheckResult));
      if (dup.exists) {
        const src = dup.source === 'STUDENT_ROSTER' ? c.dupSourceRoster : c.dupSourcePending;
        draft.pendingWarn = {
          field: 'emergencyContactNumber',
          step: 'emergency_phone',
          value: text.slice(0, 40),
        };
        await sendWizardPrompt(
          botToken,
          chatId,
          draft,
          deps,
          persistDraft,
          c.dupWarnPhone.replace('{source}', src),
          errorActionRows(lang, [
            {text: c.btnChangeInput, callback_data: 'reg:warn_edit'},
            {text: c.btnContinueAnyway, callback_data: 'reg:warn_continue'},
          ]),
        );
        return;
      }
    }
    draft.pendingWarn = undefined;
    draft.emergencyContactNumber = text.slice(0, 40);
    draft.step = 'portal_password';
    await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askPortalPwd, [
      [{text: c.btnSkip, callback_data: 'reg:skip_pwd'}],
      cancelButtonRow(lang),
    ]);
    return;
  }

  if (draft.step === 'portal_password') {
    if (text.length < 6 || text.length > 160) {
      await sendWizardPrompt(
        botToken,
        chatId,
        draft,
        deps,
        persistDraft,
        c.invalidPwd,
        errorActionRows(lang, [{text: c.btnSkip, callback_data: 'reg:skip_pwd'}]),
      );
      return;
    }
    const cred = await hashPortalPasswordWithFreshSalt(text);
    draft.portalCredSalt = cred.passwordSalt;
    draft.portalCredHash = cred.passwordHash;
    draft.step = 'STEP_4_PORTRAIT';
    await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askPortrait, [
      cancelButtonRow(lang),
    ]);
    return;
  }

  if (draft.step === 'STEP_4_PORTRAIT' || draft.step === 'upload_portrait') {
    const res = await downloadTelegramMediaToDraftR2(botToken, chatId, env, deps, msg, {
      slot: 'portrait',
      portraitOnly: true,
    });
    if (isPrivateChat && msg.message_id) {
      await cleanTrackedMessages(botToken, chatId, deps.deleteTelegramMessage, [msg.message_id]);
    }
    if (!res.ok) {
      const portraitErrText =
        res.reason === 'not_photo'
          ? c.invalidPortraitNotPhoto
          : res.reason === 'low_resolution'
            ? c.invalidPortraitLowRes
            : res.reason === 'too_large'
              ? c.invalidPortraitTooLarge
              : res.reason === 'extreme_aspect'
                ? c.invalidPortraitAspect
                : res.reason === 'blank_or_corrupt'
                  ? c.invalidPortraitBlank
                  : c.invalidPortrait;
      await sendWizardPrompt(
        botToken,
        chatId,
        draft,
        deps,
        persistDraft,
        portraitErrText,
        errorActionRows(lang),
      );
      return;
    }
    draft.portraitFile = res.file;
    if (draft.retakePortraitOnly && draft.receiptFile) {
      draft.retakePortraitOnly = false;
      await sendLivePreviewAndConfirm(botToken, chatId, lang, draft, env, deps, persistDraft);
      return;
    }
    draft.retakePortraitOnly = false;
    if (draft.studentType === 'New') {
      if (draft.newAdmissionSubtype === 'GRADE_9') {
        draft.step = 'upload_ministry_card';
        await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askMinistryCard, [
          cancelButtonRow(lang),
        ]);
      } else {
        draft.step = 'upload_transcript';
        await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askTranscript, [
          cancelButtonRow(lang),
        ]);
      }
      return;
    }
    await promptForReceiptOrTxRef(botToken, chatId, lang, draft, env, deps, persistDraft);
    return;
  }

  if (draft.step === 'upload_ministry_card') {
    const res = await downloadTelegramMediaToDraftR2(botToken, chatId, env, deps, msg, {
      slot: 'ministryCard',
      portraitOnly: false,
    });
    if (isPrivateChat && msg.message_id) {
      await cleanTrackedMessages(botToken, chatId, deps.deleteTelegramMessage, [msg.message_id]);
    }
    if (!res.ok) {
      await sendWizardPrompt(
        botToken,
        chatId,
        draft,
        deps,
        persistDraft,
        res.reason === 'unsafe_pdf' ? c.unsafePdfBlocked : c.invalidDoc,
        errorActionRows(lang),
      );
      return;
    }
    draft.ministryCardFile = res.file;
    await promptForReceiptOrTxRef(botToken, chatId, lang, draft, env, deps, persistDraft);
    return;
  }

  if (draft.step === 'upload_transcript') {
    const res = await downloadTelegramMediaToDraftR2(botToken, chatId, env, deps, msg, {
      slot: 'transcript',
      portraitOnly: false,
    });
    if (isPrivateChat && msg.message_id) {
      await cleanTrackedMessages(botToken, chatId, deps.deleteTelegramMessage, [msg.message_id]);
    }
    if (!res.ok) {
      await sendWizardPrompt(
        botToken,
        chatId,
        draft,
        deps,
        persistDraft,
        res.reason === 'unsafe_pdf' ? c.unsafePdfBlocked : c.invalidDoc,
        errorActionRows(lang),
      );
      return;
    }
    draft.transcriptFile = res.file;
    await promptForReceiptOrTxRef(botToken, chatId, lang, draft, env, deps, persistDraft);
    return;
  }

  if (draft.step === 'tx_ref') {
    if (!text || !ENROLLMENT_ALNUM_HYPHEN_WHITELIST_RE.test(text)) {
      await sendWizardPrompt(
        botToken,
        chatId,
        draft,
        deps,
        persistDraft,
        c.firewallBlocked,
        errorActionRows(lang, [{text: c.btnSkip, callback_data: 'reg:skip_txref'}]),
      );
      return;
    }
    const cleanedRef = text.toUpperCase().slice(0, 64);
    if (cleanedRef && deps.checkEnrollmentFieldDuplicate) {
      const dup = await deps
        .checkEnrollmentFieldDuplicate(env, 'paymentTxRef', cleanedRef, {
          excludeEnrollmentId: draft.enrollmentNumber,
        })
        .catch(() => ({exists: false, source: null, severity: null} as DuplicateCheckResult));
      if (dup.exists && dup.severity === 'BLOCK') {
        const src = dup.source === 'STUDENT_ROSTER' ? c.dupSourceRoster : c.dupSourcePending;
        await sendWizardPrompt(
          botToken,
          chatId,
          draft,
          deps,
          persistDraft,
          c.dupBlockTxRef.replace('{source}', src),
          errorActionRows(lang, [{text: c.btnSkip, callback_data: 'reg:skip_txref'}]),
        );
        return;
      }
    }
    draft.pendingWarn = undefined;
    draft.paymentTxRef = cleanedRef || undefined;
    draft.step = 'upload_receipt';
    await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askReceipt, [
      cancelButtonRow(lang),
    ]);
    return;
  }

  if (draft.step === 'upload_receipt') {
    const res = await downloadTelegramMediaToDraftR2(botToken, chatId, env, deps, msg, {
      slot: 'receipt',
      portraitOnly: false,
    });
    if (isPrivateChat && msg.message_id) {
      await cleanTrackedMessages(botToken, chatId, deps.deleteTelegramMessage, [msg.message_id]);
    }
    if (!res.ok) {
      await sendWizardPrompt(
        botToken,
        chatId,
        draft,
        deps,
        persistDraft,
        res.reason === 'unsafe_pdf' ? c.unsafePdfBlocked : c.invalidDoc,
        errorActionRows(lang),
      );
      return;
    }
    draft.receiptFile = res.file;
    await sendLivePreviewAndConfirm(botToken, chatId, lang, draft, env, deps, persistDraft);
    return;
  }
}

export async function pushApplicantDecisionTelegramAlert(
  env: TelegramEnrollmentEnv,
  deps: Pick<
    EnrollmentWizardDeps,
    'sendTelegramMessage' | 'resolvePublicSiteOrigin' | 'sendCelebrationMedia'
  >,
  params: {
    applicationCode: string;
    decision: 'APPROVED' | 'REJECTED';
    assignedEnrollmentId?: string | null;
    assignedGrade?: number | null;
    assignedSection?: string | null;
    adminFeedback?: string | null;
    request?: Request;
  },
): Promise<void> {
  const botToken = env.TELEGRAM_BOT_TOKEN?.trim() || '';
  if (!botToken) return;

  const linked = params.assignedEnrollmentId
    ? await env.DB.prepare(
        `SELECT DISTINCT chat_id, preferred_lang
         FROM telegram_links
         WHERE role = 'STUDENT' AND linked_record_id IN (?, ?)`,
      )
        .bind(params.applicationCode, params.assignedEnrollmentId)
        .all<{chat_id: string; preferred_lang: string}>()
    : await env.DB.prepare(
        `SELECT chat_id, preferred_lang
         FROM telegram_links
         WHERE role = 'STUDENT' AND linked_record_id = ?`,
      )
        .bind(params.applicationCode)
        .all<{chat_id: string; preferred_lang: string}>();

  const rows = linked.results || [];
  if (rows.length === 0) return;

  const publicOrigin = deps.resolvePublicSiteOrigin(env, params.request).trim().replace(/\/+$/, '');

  for (const row of rows) {
    const lang = (row.preferred_lang || 'OM').toUpperCase();
    let msgText = '';
    if (params.decision === 'APPROVED') {
      const place =
        params.assignedGrade || params.assignedSection
          ? `Grade ${params.assignedGrade ?? ''}${params.assignedSection ?? ''}`
          : '—';
      const summary = [
        `🆔 <b>Application Code:</b> <code>${escapeHtml(params.applicationCode)}</code>`,
        `🪪 <b>Official Student ID:</b> <code>${escapeHtml(params.assignedEnrollmentId || '—')}</code>`,
        `🏫 <b>Assigned Class:</b> ${escapeHtml(place)}`,
        `✅ <b>Current Status:</b> Approved`,
      ].join('\n');
      if (lang === 'AM') {
        msgText = [
          `🎓 <b>የምዝገባ ማመልከቻዎ ጸድቋል</b>`,
          `<i>ቢፍቱ ባሪ ሁለተኛ ደረጃ ትምህርት ቤት</i>`,
          '',
          summary,
          '',
          `<blockquote>✅ እንኳን ወደ ቢፍቱ ባሪ በደህና መጡ! ውጤት፣ የቤት ስራ እና ባለሁለት ገጽ መታወቂያ (<code>/id</code> PDF) ለማግኘት በ <code>/link</code> ይገናኙ — እርዳታ ከፈለጉ <b>🎬 ቲቶሪያል</b> (<code>/tutorial</code>) ይመልከቱ።</blockquote>`,
        ].join('\n');
      } else if (lang === 'EN') {
        msgText = [
          `🎓 <b>REGISTRATION APPROVED</b>`,
          `<i>Biftu Bari Secondary School • Registrar’s Office</i>`,
          '',
          summary,
          '',
          `<blockquote>✅ Welcome to Biftu Bari Secondary School! Use <code>/link</code> with your ENR ID and password to view marks and download your official two-sided ID PDF (<code>/id</code>) — see <b>🎬 Tutorial</b> (<code>/tutorial</code>) for help.</blockquote>`,
        ].join('\n');
      } else {
        msgText = [
          `🎓 <b>GALMEEN KEESSAN MIRKANAA’EERA</b>`,
          `<i>Mana Barumsaa Sadarkaa 2ffaa Biiftuu Barii</i>`,
          '',
          summary,
          '',
          `<blockquote>✅ Baga gara Biiftuu Barii nagaan dhuftan! Qabxii, hojii manaa fi Waraqaa Eenyummaa (<code>/id</code> PDF) buufachuuf <code>/link</code> tuqaa walqabsiisaa — gargaarsaaf <b>🎬 Tutorial</b> (<code>/tutorial</code>) ilaalaa.</blockquote>`,
        ].join('\n');
      }
      if (deps.sendCelebrationMedia) {
        await deps.sendCelebrationMedia(botToken, row.chat_id, env).catch(() => {});
      }
    } else {
      const summary = [
        `🆔 <b>Application Code:</b> <code>${escapeHtml(params.applicationCode)}</code>`,
        `⚠️ <b>Current Status:</b> Action Needed`,
      ].join('\n');
      const reason = params.adminFeedback?.trim()
        ? `\n\n📝 <b>Office Note:</b> ${escapeHtml(params.adminFeedback.trim().slice(0, 300))}`
        : '';
      if (lang === 'AM') {
        msgText =
          `⚠️ <b>ማመልከቻዎ ማስተካከያ ያስፈልገዋል</b>\n<i>ቢፍቱ ባሪ ሁለተኛ ደረጃ ትምህርት ቤት</i>\n\n${summary}${reason}\n\n<blockquote>እባክዎ ማስታወሻውን ተመልክተው መረጃዎን በማስተካከል በ <code>/enroll</code> እንደገና ይላኩ።</blockquote>`;
      } else if (lang === 'EN') {
        msgText =
          `⚠️ <b>APPLICATION UPDATE — ACTION NEEDED</b>\n<i>Biftu Bari Secondary School • Registrar’s Office</i>\n\n${summary}${reason}\n\n<blockquote>Please review the note above, correct your details, and submit again using <code>/enroll</code>.</blockquote>`;
      } else {
        msgText =
          `⚠️ <b>IYYANNOON KEESSAN SIRREEFFAMA BARBAADA</b>\n<i>Mana Barumsaa Sadarkaa 2ffaa Biiftuu Barii</i>\n\n${summary}${reason}\n\n<blockquote>Maaloo yaada armaan olii dubbisaa sirreessuun <code>/enroll</code> tuqaa irra deebi’aa ergaa.</blockquote>`;
      }
    }

    const rowLang: TelegramLang = lang === 'AM' ? 'AM' : lang === 'EN' ? 'EN' : 'OM';
    const buttons: InlineBtn[][] = [
      [{text: REG_COPY[rowLang].btnTutorialShort, callback_data: 'menu:tutorial'}],
      ...(publicOrigin
        ? [
            [
              /^https:\/\//i.test(publicOrigin)
                ? {text: '🎓 Open School Portal (Mini App)', web_app: {url: publicOrigin}}
                : {text: '🎓 Open School Portal', url: `${publicOrigin}/`},
            ],
          ]
        : []),
      mainMenuButtonRow(rowLang),
    ];
    await deps.sendTelegramMessage(botToken, row.chat_id, msgText, buttons);
  }
}
