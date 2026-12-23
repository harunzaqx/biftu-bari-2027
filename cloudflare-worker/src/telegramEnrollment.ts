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
    | 'last_grade'
    | 'target_grade'
    | 'target_stream'
    | 'full_name'
    | 'gender'
    | 'dob_ec'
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
  enrollmentNumber?: string;
  existingFolderId?: string;
  grade?: number;
  section?: string;
  stream?: 'General' | 'Natural Science' | 'Social Science';
  grade8AdmissionCode?: string;
  oebStuCode?: string;
  previousSchool?: string;
  lastGradeCompleted?: string;
  fullName?: string;
  gender?: 'Male' | 'Female';
  dateOfBirthIso?: string;
  dateOfBirthDisplay?: string;
  address?: string;
  addressParts?: {
    region: string;
    zone: string;
    woreda: string;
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
  startedAt: string;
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
    mediaType?: 'photo' | 'animation';
    isCaptionMessage?: boolean;
  }>;
  deleteTelegramMessage: (botToken: string, chatId: string, messageId?: number) => Promise<void>;
  readPublicEnrollmentConfig: (db: D1Database) => Promise<PublicEnrollmentConfigLite>;
  resolvePublicSiteOrigin: (env: TelegramEnrollmentEnv, request?: Request) => string;
  normalizePhoneComparable: (raw: unknown) => string;
  extractEmergencyNumber: (obj: Record<string, unknown>) => string;
  extractEmergencyName: (obj: Record<string, unknown>) => string;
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

function sniffMagicMime(bytes: Uint8Array, allowed: Set<string>): string | null {
  let detected: string | null = null;
  if (
    bytes.length >= 8 &&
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
  } else if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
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
    bytes.length >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  ) {
    detected = 'application/pdf';
  }
  return detected && allowed.has(detected) ? detected : null;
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
    case 'last_grade':
    case 'target_grade':
    case 'target_stream':
      return 'register_step2_codes';
    case 'full_name':
    case 'gender':
    case 'dob_ec':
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
): Promise<void> {
  const targetMessageId = preferredMessageId ?? draft.activeWizardMessageId ?? draft.lastPromptMessageId;
  if (targetMessageId) {
    draft.activeWizardMessageId = targetMessageId;
    draft.lastPromptMessageId = targetMessageId;
    draft.transientPromptIds = [targetMessageId];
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
      {allowLongSplit: true},
    );
    if (rendered.ok) {
      if (rendered.messageId && rendered.messageId !== draft.activeWizardMessageId) {
        draft.activeWizardMessageId = rendered.messageId;
        draft.lastPromptMessageId = rendered.messageId;
        draft.transientPromptIds = [rendered.messageId];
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
    );
    if (edited.ok) {
      return;
    }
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
  addressParts: {region: string; zone: string; woreda: string; kebele: string};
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
  const kebele = parts[3] || '';
  return {
    address: clean.slice(0, 240),
    addressParts: {region, zone, woreda, kebele},
  };
}

const REG_COPY = {
  OM: {
    stepPrefix: 'Tarkaanfii',
    step0Title: '📝 <b>Galmee Online — Mana Barumsaa Biftuu Barii</b>',
    step0Guard:
      '<blockquote>⚠️ <b>Barataa Mana Barumsaa Biftuu Barii keessa jirtaa?</b>\nKanaan dura Biftuu Bariitti barachaa yoo turte <b>Promoted</b> ykn <b>Repeated</b> filadhuuti ID <code>ENR-...</code> kee galchi — gonkumaa <b>New</b> hin filatin.</blockquote>',
    btnForgotEnr: '🪪 ID ENR Koo Dagadheera',
    btnCatNew: '🆕 Barataa Haaraa (New Student)',
    btnCatPromoted: '⬆️ Darbaa (Promoted)',
    btnCatRepeated: '🔁 Irra Deebi’aa (Repeated)',
    btnCancelReg: '✖️ Galmee Haqi',
    btnSkip: '⏭ Irra Darbi (Skip)',
    btnRestart: '✏️ Fooyyessi (Jalqabaa)',
    btnConfirmSubmit: '✅ Mirkaneessi &amp; Ergi',
    chooseSubtypePrompt:
      '📝 <b>Tarkaanfii 1.1/4 · Gosa Barataa Haaraa</b>\nGosa galmee keessanii filadhaa:',
    btnSubGrade9: '🎓 Galmee Kutaa 9ffaa',
    btnSubTransferred: '🔄 Jijjiirraa (Transferred)',
    askEnrId:
      '🆔 <b>Tarkaanfii 1.1/4 · ID Barataa Deebi’aa</b>\nLakkoofsa galmee keessanii ergaa (<i>fakkeenya:</i> <code>ENR-2019-0001</code>):',
    enrNotFound:
      '❌ <b>Barataan Hin Argamne</b>\nBarataan ID <code>ENR-...</code> kanaan galmaa’e hin argamne. Sirriitti galchaa ykn qabduu "ID ENR Koo Dagadheera" tuqaa.',
    askG8Code:
      '🆔 <b>Tarkaanfii 2.1/4 · Koodii Qormaata Kutaa 8ffaa</b>\nKoodii <b>lakkoofsa 7 qofa</b> galchaa (<i>fakkeenya:</i> <code>0054391</code>):',
    invalidG8Code:
      '⚠️ <b>Koodiin Sirrii Miti</b>\nKoodiin Kutaa 8ffaa lakkoofsa 7 qofa ta’uu qaba (<i>fakkeenya:</i> <code>0054391</code>). Qubee ykn iddoo duwwaa hin dabaliinaa.',
    askOebOpt:
      '🆔 <b>Tarkaanfii 2.2/4 · ID Barataa OEB / STU (Dirqama Miti)</b>\nYoo qabaattan lakkoofsa 4–20 qofa galchaa (<i>fakkeenya:</i> <code>2018001234</code>), ykn <b>Irra Darbi</b> tuqaa:',
    askOebReq:
      '🆔 <b>Tarkaanfii 2.1/4 · ID Barataa OEB / STU (Dirqama)</b>\nLakkoofsa STU <b>dijitii 4–20 qofa</b> (qubee fi <code>STU-</code> malee) galchaa:',
    invalidOeb:
      '⚠️ <b>ID OEB / STU Sirrii Miti</b>\nLakkoofsa qofa (dijitii 4–20) ta’uu qaba; qubee ykn <code>STU-</code> hin barreessinaa.',
    askPrevSchool:
      '🏫 <b>Tarkaanfii 2.2/4 · Mana Barumsaa Duraanii</b>\nMaqaa Mana Barumsaa duraanii guutuu barreessaa:',
    askLastGrade:
      '🎓 <b>Tarkaanfii 2.3/4 · Kutaa Xumurame</b>\nKutaa xumurtanii fi Stream yoo jiraate barreessaa (<i>fakkeenya:</i> <code>Grade 10</code> ykn <code>Grade 11 Natural Science</code>):',
    askTargetGrade: 'Kutaa galmaa’uu barbaaddan filadhaa:',
    askTargetStream: 'Stream (Kutaa 11–12) filadhaa:',
    askFullName:
      '👤 <b>Tarkaanfii 3/4 (1/3) · Maqaa Guutuu</b>\nMaqaa guutuu barataa barreessaa (<i>Maqaa 3: Maqaa, Abbaa, Akaakayyuu</i>):',
    invalidFullName:
      '⚠️ <b>Maqaan Guutuu Miti</b>\nMaaloo maqaa guutuu barataa (yoo xiqqaate maqaa 2–3) sirriitti barreessaa.',
    askGender: '⚧️ <b>Tarkaanfii 3/4 (2/3) · Saala (Gender)</b>\nSaala barataa filadhaa:',
    btnMale: '👨 Dhiira (Male)',
    btnFemale: '👩 Dubara (Female)',
    askDob:
      '🎂 <b>Tarkaanfii 3/4 (3/3) · Guyyaa Dhalootaa (E.C.)</b>\nGuyyaa dhalootaa Itoophiyaa bifa <code>DD/MM/YYYY</code> tiin ergaa (<i>fakkeenya:</i> <code>14/05/2002</code>):',
    invalidDob:
      '⚠️ <b>Guyyaan Dhalootaa Sirrii Miti</b>\nGuyyaa dhalootaa E.C. bifa <code>DD/MM/YYYY</code> tiin galchaa (<i>fakkeenya:</i> <code>14/05/2002</code>).',
    askAddress:
      '📍 <b>Tarkaanfii 3.1/4 · Teessoo Barataa</b>\nTeessoo keessan bifa <code>Naannoo / Godina / Aanaa / Ganda</code> (<i>Region / Zone / Woreda / Kebele</i>) tiin barreessaa:',
    askEmName:
      '📞 <b>Tarkaanfii 3.2/4 · Nama Yeroo Hatattamaa</b>\nMaqaa guutuu maatii ykn nama yeroo hatattamaa (<i>Emergency Contact</i>) barreessaa:',
    askEmPhone:
      '📱 <b>Tarkaanfii 3.3/4 · Bilbila Hatattamaa</b>\nLakkoofsa bilbilaa nama hatattamaa ergaa (<i>fakkeenya:</i> <code>0912345678</code> ykn <code>+251912345678</code>):',
    invalidPhone:
      '⚠️ <b>Lakkoofsi Bilbilaa Sirrii Miti</b>\nMaaloo lakkoofsa bilbilaa sirrii Itoophiyaa (dijitii 9+) galchaa.',
    askPortalPwd:
      '🔐 <b>Tarkaanfii 3.4/4 · Jecha Iccitii Poortaalii (Password)</b>\nJecha iccitii barataa (yoo xiqqaate arfii/lakkoofsa 6) galchaa ykn <b>Irra Darbi (Skip)</b> tuqaa.\n\n<blockquote>🔒 <i>Nageenya keessaniif ergaan password keessanii battalumatti haqama; salt + PBKDF2 tiin eegama.</i></blockquote>',
    invalidPwd:
      '⚠️ <b>Jechi Iccitii Gabaabaadha</b>\nYoo xiqqaate arfii ykn lakkoofsa 6 ta’uu qaba. Irra deebi’aa galchaa ykn <b>Irra Darbi (Skip)</b> tuqaa:',
    askPortrait:
      '📸 <b>Tarkaanfii 4.1/4 · Suuraa Barataa (Portrait Photo - Dirqama)</b>\nSuuraa fuula barataa qulqulluu fuulduraan ka’ame ergaa.\n\n<blockquote>📸 <i>Ulaagaa Suuraa:</i> Telegram Photo qofa (<code>&gt;= 240px</code>, <code>&lt;= 3 MB</code>). Nagahee, PDF, ykn sticker hin erginaa.</blockquote>',
    invalidPortrait:
      '⚠️ <b>Suuraan Hin Fudhatamne</b>\nMaaloo suuraa fuula barataa qulqulluu (Telegram Photo qofa — nagahee, PDF ykn sticker hin erginaa) ergaa.',
    invalidPortraitNotPhoto:
      '⚠️ <b>Telegram Photo Qofa Ergaa</b>\nMaaloo suuraa fuula barataa qulqulluu ergaa — nagaheen, PDF, sticker ykn sagaleen asitti hin fudhataman.',
    invalidPortraitLowRes:
      '⚠️ <b>Qulqullinni Suuraa Xiqqaadha</b>\nSuuraan kun <code>&lt; 240px</code> waan ta’eef ifa miti. Maaloo suuraa ifa fi guddina ga’aa qabu ergaa.',
    invalidPortraitTooLarge:
      '⚠️ <b>Suuraan Guddaadha</b>\nGuddinni suuraa <code>3 MB</code> caaleera. Maaloo suuraa <code>&lt;= 3 MB</code> ta’e ergaa.',
    invalidPortraitAspect:
      '⚠️ <b>Bifti Suuraa Sirrii Miti</b>\nSuuraan kun screenshot ykn waraqaa dheeraa fakkaata. Maaloo suuraa fuula barataa sirrii (<i>portrait</i>) ergaa.',
    invalidPortraitBlank:
      '⚠️ <b>Suuraan Duwwaa / Dukkanaa’aa Fakkaata</b>\nMaaloo suuraa fuula barataa ifaa fi ifa ga’aa qabu irra deebi’aa ergaa.',
    btnRetakePortrait: '📸 Suuraa Barataa Irra Deebi’i',
    portraitPreviewCaption:
      '📸 <b>Ilaalcha Suuraa Barataa</b>\n<i>Qulqullinaa fi fuulli sirriitti mul’achuu isaa mirkaneeffadhaa.</i>',
    askMinistryCard:
      '🪪 <b>Tarkaanfii 4.2/4 · Kaardii Miinistirii Kutaa 8ffaa (Dirqama)</b>\nSuuraa ykn PDF Kaardii Miinistirii Kutaa 8ffaa (<code>&lt;= 3 MB</code>) ergaa:',
    askTranscript:
      '📄 <b>Tarkaanfii 4.2/4 · Tiraansikriiptii Duraanii (Dirqama)</b>\nSuuraa ykn PDF Tiraansikriiptii Mana Barumsaa Duraanii (<code>&lt;= 3 MB</code>) ergaa:',
    invalidDoc:
      '⚠️ <b>Faayiliin Hin Fudhatamne</b>\nMaaloo suuraa (<code>PNG / JPEG / WebP</code>) ykn <code>PDF</code> hanga <code>3 MB</code> ergaa.',
    askTxRefPrefix: '🧾 <b>Tarkaanfii 4.3/4 · Kaffaltii &amp; Nagahee CBE (Dirqama)</b>',
    askTxRefPrompt:
      'Yoo qabaattan koodii daldalaa baankii (<i>fakkeenya:</i> <code>FT260...</code>) ergaa, ykn <b>Irra Darbi</b> tuqaa:',
    askReceipt:
      '🧾 <b>Tarkaanfii 4.3/4 · Nagahee Kaffaltii CBE (Receipt - Dirqama)</b>\nAmma suuraa ykn PDF nagahee kaffaltii CBE (<code>&lt;= 3 MB</code>) ergaa:',
    mediaAlbumCaption: '📎 Faayiloota Galmee Keessanii (Mirkaneessaa)',
    previewHeader: '✦ <b>XUMURA &amp; ILAALCHA GALMEE (PREVIEW)</b>',
    previewFooter:
      '<blockquote>✅ Odeeffannoo armaan olii fi suuraa barataa sirriitti mirkaneessaa, ergasii <b>Mirkaneessi &amp; Ergi</b> tuqaa.</blockquote>',
    submittedTitle: '✦ <b>IYYANNOON GALMEE ERGAMEERA</b>',
    submittedNote:
      '<blockquote>⏳ Iyyannoon keessan bulchiinsa mana barumsaaf ergameera.\nAkkuma Admin mirkaneessen kallattiin Telegram irratti beeksifamtu. Yeroo barbaaddan <code>/status APP-...</code> tiin hordofaa.</blockquote>',
    cancelled: '✅ Adeemsi galmee haqameera.',
  },
  AM: {
    stepPrefix: 'ደረጃ',
    step0Title: '📝 <b>የመስመር ላይ ምዝገባ — ቢፍቱ ባሪ ሁለተኛ ደረጃ ትምህርት ቤት</b>',
    step0Guard:
      '<blockquote>⚠️ <b>ቀደም ሲል በቢፍቱ ባሪ ትምህርት ቤት እየተማሩ ነው?</b>\nነባር ተማሪ ከሆኑ <b>Promoted</b> ወይም <b>Repeated</b> የሚለውን ይምረጡና <code>ENR-...</code> መለያዎን ያስገቡ — በፍጹም <b>New</b> አይምረጡ።</blockquote>',
    btnForgotEnr: '🪪 የENR መለያዬን ረስቻለሁ',
    btnCatNew: '🆕 አዲስ ተማሪ (New Student)',
    btnCatPromoted: '⬆️ ተዛዋሪ/ያለፈ (Promoted)',
    btnCatRepeated: '🔁 ደጋሚ (Repeated)',
    btnCancelReg: '✖️ ምዝገባ ሰርዝ',
    btnSkip: '⏭ እለፍ (Skip)',
    btnRestart: '✏️ አስተካክል (ከመጀመሪያ)',
    btnConfirmSubmit: '✅ አረጋግጥ እና ላክ',
    chooseSubtypePrompt:
      '📝 <b>ደረጃ 1.1/4 · የአዲስ ተማሪ ምድብ</b>\nየምዝገባ ምድብዎን ይምረጡ:',
    btnSubGrade9: '🎓 የ9ኛ ክፍል መግቢያ',
    btnSubTransferred: '🔄 ከሌላ ትምህርት ቤት የመጣ',
    askEnrId:
      '🆔 <b>ደረጃ 1.1/4 · የነባር ተማሪ ENR መለያ</b>\nየተማሪ መለያዎን ይላኩ (<i>ምሳሌ:</i> <code>ENR-2019-0001</code>):',
    enrNotFound:
      '❌ <b>ተማሪው አልተገኘም</b>\nበዚህ <code>ENR-...</code> መለያ ንቁ ተማሪ አልተገኘም። እንደገና ይሞክሩ ወይም "የENR መለያዬን ረስቻለሁ" ይንኩ።',
    askG8Code:
      '🆔 <b>ደረጃ 2.1/4 · የ8ኛ ክፍል መግቢያ ኮድ</b>\nየ8ኛ ክፍል መግቢያ ኮድ (<b>7 አሃዞች ብቻ</b>፣ <i>ምሳሌ:</i> <code>0054391</code>) ያስገቡ:',
    invalidG8Code:
      '⚠️ <b>ኮዱ ትክክል አይደለም</b>\nየ8ኛ ክፍል ኮድ ትክክለኛ 7 አሃዞች ብቻ መሆን አለበት (<i>ምሳሌ:</i> <code>0054391</code>)።',
    askOebOpt:
      '🆔 <b>ደረጃ 2.2/4 · የOEB / STU መለያ (አማራጭ)</b>\nካለዎት 4–20 አሃዞችን ብቻ ያስገቡ (<i>ምሳሌ:</i> <code>2018001234</code>)፣ ወይም <b>እለፍ</b> ይንኩ:',
    askOebReq:
      '🆔 <b>ደረጃ 2.1/4 · የOEB / STU መለያ (ግዴታ)</b>\nየSTU ቁጥር (<b>4–20 አሃዞች ብቻ</b>፣ ያለ ፊደል/<code>STU-</code>) ያስገቡ:',
    invalidOeb:
      '⚠️ <b>የOEB STU መለያ ትክክል አይደለም</b>\nቁጥር ብቻ (4–20 አሃዞች) መሆን አለበት፤ ፊደል ወይም <code>STU-</code> አይጠቀሙ።',
    askPrevSchool:
      '🏫 <b>ደረጃ 2.2/4 · የቀድሞ ትምህርት ቤት</b>\nየቀድሞ ትምህርት ቤትዎን ሙሉ ስም ያስገቡ:',
    askLastGrade:
      '🎓 <b>ደረጃ 2.3/4 · ያጠናቀቁት ክፍል</b>\nያጠናቀቁትን ክፍል / Stream ያስገቡ (<i>ምሳሌ:</i> <code>Grade 10</code>):',
    askTargetGrade: 'የሚመዘገቡበትን ክፍል ይምረጡ:',
    askTargetStream: 'Stream (ለ11–12ኛ ክፍል) ይምረጡ:',
    askFullName:
      '👤 <b>ደረጃ 3/4 (1/3) · ሙሉ ስም</b>\nየተማሪውን ሙሉ ስም ያስገቡ (<i>3 ስም — ስም፣ የአባት፣ የአያት</i>):',
    invalidFullName:
      '⚠️ <b>ሙሉ ስም አልተሟላም</b>\nእባክዎ ሙሉ ስም (ቢያንስ 2–3 ስሞች) በትክክል ያስገቡ።',
    askGender: '⚧️ <b>ደረጃ 3/4 (2/3) · ጾታ (Gender)</b>\nየተማሪውን ጾታ ይምረጡ:',
    btnMale: '👨 ወንድ (Male)',
    btnFemale: '👩 ሴት (Female)',
    askDob:
      '🎂 <b>ደረጃ 3/4 (3/3) · የልደት ቀን (E.C.)</b>\nየኢትዮጵያ የልደት ቀን በ <code>DD/MM/YYYY</code> መልክ ይላኩ (<i>ምሳሌ:</i> <code>14/05/2002</code>):',
    invalidDob:
      '⚠️ <b>የልደት ቀን ትክክል አይደለም</b>\nበ <code>DD/MM/YYYY</code> መልክ ያስገቡ (<i>ምሳሌ:</i> <code>14/05/2002</code>)።',
    askAddress:
      '📍 <b>ደረጃ 3.1/4 · አድራሻ</b>\nአድራሻዎን በ <code>ክልል / ዞን / ወረዳ / ቀበሌ</code> (<i>Region / Zone / Woreda / Kebele</i>) መልክ ያስገቡ:',
    askEmName:
      '📞 <b>ደረጃ 3.2/4 · የአደጋ ጊዜ ተጠሪ</b>\nየአደጋ ጊዜ ተጠሪ ሙሉ ስም (<i>Emergency Contact</i>) ያስገቡ:',
    askEmPhone:
      '📱 <b>ደረጃ 3.3/4 · የአደጋ ጊዜ ስልክ</b>\nየአደጋ ጊዜ ተጠሪ ስልክ ቁጥር ይላኩ (<i>ምሳሌ:</i> <code>0912345678</code> ወይም <code>+251912345678</code>):',
    invalidPhone:
      '⚠️ <b>ስልክ ቁጥሩ ትክክል አይደለም</b>\nትክክለኛ የስልክ ቁጥር (9+ አሃዞች) ያስገቡ።',
    askPortalPwd:
      '🔐 <b>ደረጃ 3.4/4 · የፖርታል የይለፍ ቃል (Password)</b>\nለተማሪ ፖርታል የይለፍ ቃል (ቢያንስ 6 ቁምፊ) ይላኩ ወይም <b>እለፍ (Skip)</b> ይንኩ።\n\n<blockquote>🔒 <i>ለደህንነት የይለፍ ቃል መልዕክትዎ ወዲያውኑ ይሰረዛል።</i></blockquote>',
    invalidPwd:
      '⚠️ <b>የይለፍ ቃሉ አጭር ነው</b>\nቢያንስ 6 ቁምፊ መሆን አለበት። እንደገና ይሞክሩ ወይም <b>እለፍ (Skip)</b> ይንኩ:',
    askPortrait:
      '📸 <b>ደረጃ 4.1/4 · የተማሪ ፎቶ (Portrait Photo - ግዴታ)</b>\nየተማሪውን ግልጽ የፊት ፎቶ ይላኩ።\n\n<blockquote>📸 <i>መስፈርት:</i> Telegram Photo ብቻ (<code>&gt;= 240px</code>, <code>&lt;= 3 MB</code>)። ደረሰኝ፣ PDF ወይም ስቲከር አይላኩ።</blockquote>',
    invalidPortrait:
      '⚠️ <b>ፎቶው ተቀባይነት አላገኘም</b>\nእባክዎ የተማሪ ግልጽ የፊት ፎቶ (Telegram Photo ብቻ) ይላኩ።',
    invalidPortraitNotPhoto:
      '⚠️ <b>Telegram Photo ብቻ ይላኩ</b>\nእባክዎ የተማሪ ግልጽ የፊት ፎቶ ይላኩ — ደረሰኝ፣ PDF፣ ስቲከር ወይም ድምፅ እዚህ አይቀበሉም።',
    invalidPortraitLowRes:
      '⚠️ <b>የፎቶው ጥራት ዝቅተኛ ነው</b>\nመጠኑ <code>&lt; 240px</code> ነው። እባክዎ የጠራ የተማሪ ፎቶ ይላኩ።',
    invalidPortraitTooLarge:
      '⚠️ <b>ፎቶው ከ 3 MB በላይ ነው</b>\nእባክዎ <code>&lt;= 3 MB</code> የሆነ ፎቶ ይላኩ።',
    invalidPortraitAspect:
      '⚠️ <b>የፎቶው ቅርጽ ትክክል አይደለም</b>\nየባንክ ስክሪንሾት ወይም ረጅም ምስል ይመስላል። እባክዎ ትክክለኛ የፊት ፎቶ ይላኩ።',
    invalidPortraitBlank:
      '⚠️ <b>ፎቶው ባዶ ወይም ጨለማ ይመስላል</b>\nእባክዎ በቂ ብርሃን ያለው የተማሪ ፎቶ ይላኩ።',
    btnRetakePortrait: '📸 ፎቶውን እንደገና አንሳ',
    portraitPreviewCaption:
      '📸 <b>የተማሪ ፎቶ ቅድመ እይታ</b>\n<i>የፊት አቀማመጥና ጥራት ያረጋግጡ።</i>',
    askMinistryCard:
      '🪪 <b>ደረጃ 4.2/4 · የ8ኛ ክፍል ሚኒስትሪ ካርድ (ግዴታ)</b>\nየ8ኛ ክፍል ሚኒስትሪ ካርድ ፎቶ ወይም PDF (<code>&lt;= 3 MB</code>) ይላኩ:',
    askTranscript:
      '📄 <b>ደረጃ 4.2/4 · የቀድሞ ትምህርት ቤት ትራንስክሪፕት (ግዴታ)</b>\nየትራንስክሪፕት ፎቶ ወይም PDF (<code>&lt;= 3 MB</code>) ይላኩ:',
    invalidDoc:
      '⚠️ <b>ፋይሉ ተቀባይነት የለውም</b>\nእባክዎ ፎቶ (<code>PNG / JPEG / WebP</code>) ወይም <code>PDF</code> እስከ <code>3 MB</code> ይላኩ።',
    askTxRefPrefix: '🧾 <b>ደረጃ 4.3/4 · የCBE ክፍያ እና ደረሰኝ (ግዴታ)</b>',
    askTxRefPrompt:
      'የባንክ ግብይት መለያ (<i>ምሳሌ:</i> <code>FT260...</code>) ካለዎት ይላኩ፣ ወይም <b>እለፍ</b> ይንኩ:',
    askReceipt:
      '🧾 <b>ደረጃ 4.3/4 · የCBE ክፍያ ደረሰኝ (Receipt - ግዴታ)</b>\nአሁን የCBE ደረሰኝ ፎቶ ወይም PDF (<code>&lt;= 3 MB</code>) ይላኩ:',
    mediaAlbumCaption: '📎 የምዝገባ ፋይሎችዎ ማረጋገጫ',
    previewHeader: '✦ <b>የማመልከቻ ቅድመ እይታ (SUMMARY)</b>',
    previewFooter:
      '<blockquote>✅ ከላይ የተጠቀሱትን መረጃዎች እና ፎቶ ካረጋገጡ በኋላ <b>አረጋግጥ እና ላክ</b> የሚለውን ይንኩ።</blockquote>',
    submittedTitle: '✦ <b>የመስመር ላይ ምዝገባዎ ተልኳል</b>',
    submittedNote:
      '<blockquote>⏳ ማመልከቻዎ ለትምህርት ቤቱ አስተዳደር ደርሷል።\nአድሚኑ እንዳጸደቀው ወዲያውኑ በቴሌግራም ማሳወቂያ ይደርስዎታል። በ <code>/status APP-...</code> መከታተል ይችላሉ።</blockquote>',
    cancelled: '✅ ምዝገባው ተሰርዟል።',
  },
  EN: {
    stepPrefix: 'Step',
    step0Title: '📝 <b>Online Self-Registration — Biftu Bari Secondary School</b>',
    step0Guard:
      '<blockquote>⚠️ <b>Already studying at Biftu Bari Secondary School?</b>\nChoose <b>Promoted</b> or <b>Repeated</b> and enter your <code>ENR-...</code> ID — never choose <b>New</b>.</blockquote>',
    btnForgotEnr: '🪪 Forgot my ENR ID',
    btnCatNew: '🆕 New Student',
    btnCatPromoted: '⬆️ Promoted (Returning)',
    btnCatRepeated: '🔁 Repeated (Returning)',
    btnCancelReg: '✖️ Cancel Registration',
    btnSkip: '⏭ Skip',
    btnRestart: '✏️ Edit Details (Restart)',
    btnConfirmSubmit: '✅ Confirm &amp; Submit Application',
    chooseSubtypePrompt:
      '📝 <b>Step 1.1/4 · Admission Category</b>\nSelect New Student admission type:',
    btnSubGrade9: '🎓 Grade 9 Admission',
    btnSubTransferred: '🔄 Transferred Student',
    askEnrId:
      '🆔 <b>Step 1.1/4 · Returning Student ENR ID</b>\nSend your existing Student ID (<i>example:</i> <code>ENR-2019-0001</code>):',
    enrNotFound:
      '❌ <b>Student ID Not Found</b>\nNo active student record matched that <code>ENR-...</code> ID. Double-check or tap "Forgot my ENR ID".',
    askG8Code:
      '🆔 <b>Step 2.1/4 · Grade 8 Admission Code</b>\nSend your <b>7-digit Grade 8 Admission Code</b> (preserving leading zeros, <i>e.g.,</i> <code>0054391</code>):',
    invalidG8Code:
      '⚠️ <b>Invalid Grade 8 Code</b>\nCode must be exactly 7 digits (<i>e.g.,</i> <code>0054391</code>) with no letters or spaces.',
    askOebOpt:
      '🆔 <b>Step 2.2/4 · OEB / STU ID (Optional)</b>\nSend your OEB STU ID (4–20 digits only, <i>e.g.,</i> <code>2018001234</code>) or tap <b>Skip</b>:',
    askOebReq:
      '🆔 <b>Step 2.1/4 · OEB Student ID (Mandatory)</b>\nSend your <b>OEB STU Number</b> (4–20 digits only, without letters or <code>STU-</code> prefix):',
    invalidOeb:
      '⚠️ <b>Invalid OEB STU ID</b>\nMust contain digits only (4–20 digits, no letters or <code>STU-</code> prefix).',
    askPrevSchool:
      '🏫 <b>Step 2.2/4 · Previous School</b>\nSend your full <b>Previous School Name</b>:',
    askLastGrade:
      '🎓 <b>Step 2.3/4 · Last Grade Completed</b>\nSend your <b>Last Completed Grade / Stream</b> (<i>e.g.,</i> <code>Grade 10</code> or <code>Grade 11 Natural Science</code>):',
    askTargetGrade: 'Select your target Grade:',
    askTargetStream: 'Select your target Stream (Grades 11–12):',
    askFullName:
      '👤 <b>Step 3/4 (1/3) · Student Full Name</b>\nSend the student’s <b>Full Name</b> (<i>3 names: First, Father, Grandfather</i>):',
    invalidFullName:
      '⚠️ <b>Full Name Required</b>\nPlease enter the full name properly (at least 2–3 words).',
    askGender: '⚧️ <b>Step 3/4 (2/3) · Gender</b>\nSelect Gender:',
    btnMale: '👨 Male',
    btnFemale: '👩 Female',
    askDob:
      '🎂 <b>Step 3/4 (3/3) · Date of Birth (E.C.)</b>\nSend Ethiopian Date of Birth in <code>DD/MM/YYYY</code> format (<i>e.g.,</i> <code>14/05/2002</code>):',
    invalidDob:
      '⚠️ <b>Invalid Date of Birth</b>\nPlease use <code>DD/MM/YYYY</code> E.C. format (<i>e.g.,</i> <code>14/05/2002</code>).',
    askAddress:
      '📍 <b>Step 3.1/4 · Residential Address</b>\nSend Address as <code>Region / Zone / Woreda / Kebele</code>:',
    askEmName:
      '📞 <b>Step 3.2/4 · Emergency Contact Name</b>\nSend <b>Emergency Contact Full Name</b>:',
    askEmPhone:
      '📱 <b>Step 3.3/4 · Emergency Contact Phone</b>\nSend <b>Emergency Contact Phone Number</b> (<i>e.g.,</i> <code>0912345678</code> or <code>+251912345678</code>):',
    invalidPhone:
      '⚠️ <b>Invalid Phone Number</b>\nPlease send a valid Ethiopian phone number (9+ digits).',
    askPortalPwd:
      '🔐 <b>Step 3.4/4 · Student Portal Password (Optional)</b>\nSend a <b>Student Portal Password</b> (min 6 characters) or tap <b>Skip</b>.\n\n<blockquote>🔒 <i>For security, your password message is deleted immediately and hashed cleanly.</i></blockquote>',
    invalidPwd:
      '⚠️ <b>Password Too Short</b>\nPassword must be at least 6 characters. Try again or tap <b>Skip</b>:',
    askPortrait:
      '📸 <b>Step 4.1/4 · Student Portrait Photo (Mandatory)</b>\nSend a clear front-facing student portrait photo.\n\n<blockquote>📸 <i>Rules:</i> Telegram Photo only (<code>&gt;= 240px</code>, <code>&lt;= 3 MB</code>). Receipts, PDFs, or stickers are not accepted.</blockquote>',
    invalidPortrait:
      '⚠️ <b>Invalid Portrait Photo</b>\nPlease send a clear front-facing student portrait photo (Telegram Photo only, <code>&lt;= 3 MB</code>).',
    invalidPortraitNotPhoto:
      '⚠️ <b>Telegram Photo Required</b>\nPlease send a clear front-facing student portrait photo — receipts, PDFs, or stickers are not accepted here.',
    invalidPortraitLowRes:
      '⚠️ <b>Low Resolution Photo</b>\nMinimum size is <code>240 px</code> on each side. Please send a crisp, full-size portrait photo.',
    invalidPortraitTooLarge:
      '⚠️ <b>File Too Large</b>\nPhoto size exceeds <code>3 MB</code>. Please send a portrait photo up to <code>3 MB</code>.',
    invalidPortraitAspect:
      '⚠️ <b>Invalid Aspect Ratio</b>\nThis image looks like a screenshot or receipt. Please send a standard front-facing student portrait photo.',
    invalidPortraitBlank:
      '⚠️ <b>Photo Blank or Unclear</b>\nThis image appears blank, solid-color, or corrupted. Please send a well-lit front-facing student selfie.',
    btnRetakePortrait: '📸 Retake Portrait Photo',
    portraitPreviewCaption:
      '📸 <b>Student Portrait Preview</b>\n<i>Verify face framing &amp; clarity before submitting.</i>',
    askMinistryCard:
      '🪪 <b>Step 4.2/4 · Grade 8 Ministry Card (Mandatory)</b>\nSend a photo or PDF of your Grade 8 Ministry Card (<code>&lt;= 3 MB</code>):',
    askTranscript:
      '📄 <b>Step 4.2/4 · Previous School Transcript (Mandatory)</b>\nSend a photo or PDF of your Previous School Transcript (<code>&lt;= 3 MB</code>):',
    invalidDoc:
      '⚠️ <b>Unsupported or Oversized File</b>\nSend a <code>PNG / JPEG / WebP</code> photo or <code>PDF</code> up to <code>3 MB</code>.',
    askTxRefPrefix: '🧾 <b>Step 4.3/4 · CBE Payment &amp; Receipt (Mandatory)</b>',
    askTxRefPrompt:
      'Send your optional <code>FT...</code> bank transaction reference, or tap <b>Skip</b>:',
    askReceipt:
      '🧾 <b>Step 4.3/4 · CBE Payment Receipt (Mandatory)</b>\nNow upload your <b>CBE Payment Receipt</b> (photo or PDF <code>&lt;= 3 MB</code>):',
    mediaAlbumCaption: '📎 Uploaded Enrollment Files Preview',
    previewHeader: '✦ <b>APPLICATION SUMMARY • PREVIEW</b>',
    previewFooter:
      '<blockquote>✅ Review every detail and the portrait preview, then tap <b>Confirm &amp; Submit Application</b> or <b>Retake Portrait Photo</b>.</blockquote>',
    submittedTitle: '✦ <b>REGISTRATION SUBMITTED</b>',
    submittedNote:
      '<blockquote>⏳ Your application is in the Admin review queue.\nYou will receive an instant Telegram notification once approved. Track anytime with <code>/status APP-...</code>.</blockquote>',
    cancelled: '✅ Registration cancelled.',
  },
} as const;

function cancelButtonRow(lang: TelegramLang): InlineBtn[] {
  return [{text: REG_COPY[lang].btnCancelReg, callback_data: 'reg:cancel'}];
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
    if (existingWizardMessageId) {
      const edited = await deps.editTelegramMessage(botToken, chatId, existingWizardMessageId, pausedText, []);
      if (edited.ok) return;
    }
    await deps.sendTelegramMessage(botToken, chatId, pausedText);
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
    `${c.step0Title}\n\n${c.step0Guard}`,
    [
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
  const contentType = sniffMagicMime(bytes, allowedSet);
  if (!contentType) {
    return {ok: false, reason: options.portraitOnly ? 'blank_or_corrupt' : 'invalid_mime'};
  }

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

  const hudRows: string[] = [
    `[ TYPE    ]  ${escapeHtml(catLabel)}`,
    `[ NAME    ]  ${escapeHtml(draft.fullName || '—')}`,
    `[ GRADE   ]  Grade ${escapeHtml(draft.grade ?? 9)} • ${escapeHtml(draft.stream || 'General')}`,
    `[ FEE     ]  ${escapeHtml(fee.toLocaleString())} ETB`,
    `[ STATUS  ]  READY TO SUBMIT`,
  ];

  const detailLines: string[] = [
    `⚧️ <b>Gender:</b> ${escapeHtml(draft.gender || '—')} · 🎂 <b>DOB:</b> <code>${escapeHtml(
      draft.dateOfBirthDisplay || draft.dateOfBirthIso || '—',
    )}</code>`,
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
    draft.lastGradeCompleted
      ? `🎓 <b>Last Grade:</b> ${escapeHtml(draft.lastGradeCompleted)}`
      : '',
    `📍 <b>Address:</b> ${escapeHtml(draft.address || '—')}`,
    `📞 <b>Emergency:</b> ${escapeHtml(
      draft.emergencyContactName || '—',
    )} (<code>${escapeHtml(draft.emergencyContactNumber || '—')}</code>)`,
    `🔐 <b>Portal Password:</b> ${draft.portalCredHash ? '✅ Configured' : '⏭ Skipped'} · 🧾 <b>Ref:</b> ${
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
    `<pre>${hudRows.join('\n')}</pre>`,
    detailLines.join('\n'),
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
    ]);
    return;
  }
  if (draft.studentType === 'New') {
    if (draft.newAdmissionSubtype === 'GRADE_9' && !draft.ministryCardFile) {
      await deps.sendTelegramMessage(botToken, chatId, c.invalidDoc, [
        [{text: c.btnRestart, callback_data: 'reg:restart'}],
      ]);
      return;
    }
    if (draft.newAdmissionSubtype === 'TRANSFERRED' && !draft.transcriptFile) {
      await deps.sendTelegramMessage(botToken, chatId, c.invalidDoc, [
        [{text: c.btnRestart, callback_data: 'reg:restart'}],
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
    ]);
    return;
  }
  if (draft.studentType === 'New' && draft.newAdmissionSubtype === 'GRADE_9' && !ministryObj) {
    await deps.sendTelegramMessage(botToken, chatId, c.invalidDoc, [
      [{text: c.btnRestart, callback_data: 'reg:restart'}],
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
    ]);
    return;
  }

  const applicationCode = await generateEcApplicationCode(env.DB, cfg.academicYear);
  const receiptKey = `enrollmentReceipt/${applicationCode}`;
  const portraitKey = `enrollmentPortrait/${applicationCode}`;
  const ministryCardKey = ministryObj ? `enrollmentMinistryCard/${applicationCode}` : null;
  const transcriptKey = transcriptObj ? `enrollmentTranscript/${applicationCode}` : null;
  const now = new Date().toISOString();

  await env.MEDIA.put(`media/${receiptKey}`, await receiptObj.arrayBuffer(), {
    httpMetadata: {
      contentType: draft.receiptFile.contentType,
      cacheControl: 'private, no-store',
    },
    customMetadata: {
      applicationCode,
      kind: 'enrollmentReceipt',
      uploadedAt: now,
    },
  });

  await env.MEDIA.put(`media/${portraitKey}`, await portraitObj.arrayBuffer(), {
    httpMetadata: {
      contentType: draft.portraitFile.contentType,
      cacheControl: 'private, no-store',
    },
    customMetadata: {
      applicationCode,
      kind: 'enrollmentPortrait',
      uploadedAt: now,
    },
  });

  if (ministryObj && ministryCardKey && draft.ministryCardFile) {
    await env.MEDIA.put(`media/${ministryCardKey}`, await ministryObj.arrayBuffer(), {
      httpMetadata: {
        contentType: draft.ministryCardFile.contentType,
        cacheControl: 'private, no-store',
      },
      customMetadata: {
        applicationCode,
        kind: 'enrollmentMinistryCard',
        uploadedAt: now,
      },
    });
  }

  if (transcriptObj && transcriptKey && draft.transcriptFile) {
    await env.MEDIA.put(`media/${transcriptKey}`, await transcriptObj.arrayBuffer(), {
      httpMetadata: {
        contentType: draft.transcriptFile.contentType,
        cacheControl: 'private, no-store',
      },
      customMetadata: {
        applicationCode,
        kind: 'enrollmentTranscript',
        uploadedAt: now,
      },
    });
  }

  const studentType = draft.studentType || 'New';
  const subtype = studentType === 'New' ? draft.newAdmissionSubtype || 'GRADE_9' : null;
  const grade = Number(draft.grade || 9);
  const stream =
    grade <= 10 ? 'General' : draft.stream === 'Social Science' ? 'Social Science' : 'Natural Science';

  const applicantProfile: Record<string, unknown> = {
    ...(subtype ? {newAdmissionSubtype: subtype} : {}),
    ...(draft.enrollmentNumber ? {enrollmentNumber: draft.enrollmentNumber} : {}),
    ...(draft.existingFolderId ? {existingFolderId: draft.existingFolderId} : {}),
    fullName: draft.fullName || draft.enrollmentNumber || 'Applicant',
    gender: draft.gender === 'Female' ? 'Female' : 'Male',
    dateOfBirth: draft.dateOfBirthIso || '2010-01-01',
    grade,
    section: draft.section || 'A',
    stream,
    emergencyContactName: draft.emergencyContactName || '',
    emergencyContactNumber: draft.emergencyContactNumber || '',
    address: draft.address || '',
    ...(draft.addressParts ? {addressParts: draft.addressParts} : {}),
    ...(draft.oebStuCode ? {oebStuCode: draft.oebStuCode} : {}),
    ...(draft.grade8AdmissionCode ? {grade8AdmissionCode: draft.grade8AdmissionCode} : {}),
    ...(draft.previousSchool ? {previousSchool: draft.previousSchool} : {}),
    ...(draft.lastGradeCompleted
      ? {lastGrade: draft.lastGradeCompleted, lastGradeCompleted: draft.lastGradeCompleted}
      : {}),
    paymentTxRef: draft.paymentTxRef || '',
    submittedVia: 'TELEGRAM_BOT',
  };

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
      `✦ <b>NEW ONLINE APPLICATION</b>`,
      `<pre>[ APP ID  ]  ${escapeHtml(applicationCode)}\n[ TYPE    ]  ${escapeHtml(catText)}\n[ GRADE   ]  Grade ${escapeHtml(grade)} • ${escapeHtml(stream)}\n[ FEE     ]  ${escapeHtml(fee.toLocaleString())} ETB\n[ STATUS  ]  PENDING APPROVAL</pre>`,
      `👤 <b>Applicant:</b> ${escapeHtml(draft.fullName || draft.enrollmentNumber || 'Applicant')}`,
    ].join('\n');
    const btns: InlineBtn[][] = publicOrigin
      ? [
          [
            /^https:\/\//i.test(publicOrigin)
              ? {text: '✦ Open Admin Dashboard', web_app: {url: publicOrigin}}
              : {text: '✦ Open Admin Dashboard', url: `${publicOrigin}/`},
          ],
        ]
      : [];
    await deps.sendTelegramMessage(botToken, adminChat, alertMsg, btns);
  }

  const receiptHudRows: string[] = [
    `[ APP ID  ]  ${escapeHtml(applicationCode)}`,
    `[ TYPE    ]  ${escapeHtml(catText)}`,
    `[ FEE     ]  ${escapeHtml(fee.toLocaleString())} ETB`,
    `[ STATUS  ]  PENDING APPROVAL`,
  ];
  const doneMsg = [
    c.submittedTitle,
    `<pre>${receiptHudRows.join('\n')}</pre>`,
    `👤 <b>Student:</b> ${escapeHtml(draft.fullName || draft.enrollmentNumber || 'Applicant')} · <b>Grade ${escapeHtml(grade)}</b> (${escapeHtml(stream)})`,
    draft.paymentTxRef
      ? `🏦 <b>Bank Ref:</b> <code>${escapeHtml(draft.paymentTxRef)}</code>`
      : '',
    c.submittedNote,
  ]
    .filter(Boolean)
    .join('\n');
  // Optional celebration sticker / GIF (isolated, non-blocking)
  if (deps.sendCelebrationMedia) {
    await deps.sendCelebrationMedia(botToken, chatId, env).catch(() => {});
  }
  // Permanent Application Submitted Receipt — never tracked in lastPromptMessageId
  await deps.sendTelegramMessage(botToken, chatId, doneMsg);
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
      const edited = await deps.editTelegramMessage(botToken, chatId, editId, c.cancelled, []);
      if (!edited.ok) await deps.sendTelegramMessage(botToken, chatId, c.cancelled);
    } else {
      await deps.sendTelegramMessage(botToken, chatId, c.cancelled);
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

  if (data.startsWith('reg:cat:')) {
    const cat = data.slice('reg:cat:'.length);
    const cfg = await deps.readPublicEnrollmentConfig(env.DB);
    if (cat === 'New') {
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
      draft.grade = 9;
      draft.stream = 'General';
      draft.step = 'g8_code';
      await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askG8Code, [
        cancelButtonRow(lang),
      ]);
      return true;
    }
    if (sub === 'TRANSFERRED') {
      draft.newAdmissionSubtype = 'TRANSFERRED';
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

  if (data.startsWith('reg:grade:') && draft.step === 'target_grade') {
    const g = Number(data.slice('reg:grade:'.length));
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
          [
            [
              {text: '🔬 Natural Science', callback_data: 'reg:stream:Natural Science'},
              {text: '⚖️ Social Science', callback_data: 'reg:stream:Social Science'},
            ],
            cancelButtonRow(lang),
          ],
        );
      } else {
        draft.stream = 'General';
        if (draft.studentType === 'New') {
          draft.step = 'full_name';
          await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askFullName, [
            cancelButtonRow(lang),
          ]);
        } else {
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

export async function handleRegistrationMessage(
  msg: TelegramMessageMediaInput & {message_id?: number; text?: string},
  botToken: string,
  chatId: string,
  lang: TelegramLang,
  draft: TelegramRegDraft,
  env: TelegramEnrollmentEnv,
  deps: EnrollmentWizardDeps,
  persistDraft: (next?: TelegramRegDraft) => Promise<void>,
): Promise<void> {
  const c = REG_COPY[lang];
  const text = typeof msg.text === 'string' ? msg.text.trim() : '';
  const hasMedia = Boolean(
    (Array.isArray(msg.photo) && msg.photo.length > 0) || msg.document?.file_id,
  );
  // Delete only the user's transient text input immediately (isolated try/catch); keep activeWizardMessageId for editMessageText
  if (!hasMedia && msg.message_id) {
    await cleanTrackedMessages(botToken, chatId, deps.deleteTelegramMessage, [msg.message_id]);
  }

  if (draft.step === 'enr_id') {
    const enr = text.toUpperCase();
    if (!/^ENR-[A-Z0-9-]{3,48}$/.test(enr)) {
      await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.enrNotFound, [
        [{text: c.btnForgotEnr, callback_data: 'menu:findid'}],
        cancelButtonRow(lang),
      ]);
      return;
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
      await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.enrNotFound, [
        [{text: c.btnForgotEnr, callback_data: 'menu:findid'}],
        cancelButtonRow(lang),
      ]);
      return;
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
    draft.emergencyContactName = deps.extractEmergencyName(payload);
    draft.emergencyContactNumber = deps.extractEmergencyNumber(payload);
    draft.oebStuCode =
      typeof payload.oebStuCode === 'string' && /^\d{4,20}$/.test(payload.oebStuCode.trim())
        ? payload.oebStuCode.trim()
        : undefined;
    draft.step = 'target_grade';

    const suggestedGrade =
      draft.studentType === 'Promoted' ? Math.min(12, existingGrade + 1) : existingGrade;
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
      )} · Recommended: Grade ${escapeHtml(suggestedGrade)}\n\n🎓 <b>${escapeHtml(
        c.stepPrefix,
      )} 2.1/4 · Target Grade</b>\n${c.askTargetGrade}`,
      [
        [
          {text: 'Grade 9', callback_data: 'reg:grade:9'},
          {text: 'Grade 10', callback_data: 'reg:grade:10'},
        ],
        [
          {text: 'Grade 11', callback_data: 'reg:grade:11'},
          {text: 'Grade 12', callback_data: 'reg:grade:12'},
        ],
        cancelButtonRow(lang),
      ],
    );
    return;
  }

  if (draft.step === 'g8_code') {
    if (!/^\d{7}$/.test(text)) {
      await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.invalidG8Code, [
        cancelButtonRow(lang),
      ]);
      return;
    }
    draft.grade8AdmissionCode = text;
    draft.step = 'oeb_id_opt';
    await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askOebOpt, [
      [{text: c.btnSkip, callback_data: 'reg:skip_oeb'}],
      cancelButtonRow(lang),
    ]);
    return;
  }

  if (draft.step === 'oeb_id_opt') {
    if (!/^\d{4,20}$/.test(text)) {
      await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.invalidOeb, [
        [{text: c.btnSkip, callback_data: 'reg:skip_oeb'}],
        cancelButtonRow(lang),
      ]);
      return;
    }
    draft.oebStuCode = text;
    draft.step = 'full_name';
    await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askFullName, [
      cancelButtonRow(lang),
    ]);
    return;
  }

  if (draft.step === 'oeb_id_req') {
    if (!/^\d{4,20}$/.test(text)) {
      await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.invalidOeb, [
        cancelButtonRow(lang),
      ]);
      return;
    }
    draft.oebStuCode = text;
    draft.step = 'prev_school';
    await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askPrevSchool, [
      cancelButtonRow(lang),
    ]);
    return;
  }

  if (draft.step === 'prev_school') {
    if (text.length < 2) {
      await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askPrevSchool, [
        cancelButtonRow(lang),
      ]);
      return;
    }
    draft.previousSchool = text.slice(0, 140);
    draft.step = 'last_grade';
    await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askLastGrade, [
      cancelButtonRow(lang),
    ]);
    return;
  }

  if (draft.step === 'last_grade') {
    if (!text) {
      await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askLastGrade, [
        cancelButtonRow(lang),
      ]);
      return;
    }
    draft.lastGradeCompleted = text.slice(0, 40);
    draft.step = 'target_grade';
    await sendWizardPrompt(
      botToken,
      chatId,
      draft,
      deps,
      persistDraft,
      `🎓 <b>${escapeHtml(c.stepPrefix)} 2.4/4 · Target Grade</b>\n${c.askTargetGrade}`,
      [
        [
          {text: 'Grade 9', callback_data: 'reg:grade:9'},
          {text: 'Grade 10', callback_data: 'reg:grade:10'},
        ],
        [
          {text: 'Grade 11', callback_data: 'reg:grade:11'},
          {text: 'Grade 12', callback_data: 'reg:grade:12'},
        ],
        cancelButtonRow(lang),
      ],
    );
    return;
  }

  if (draft.step === 'full_name') {
    const words = text.split(/\s+/).filter(Boolean);
    if (text.length < 5 || words.length < 2) {
      await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.invalidFullName, [
        cancelButtonRow(lang),
      ]);
      return;
    }
    draft.fullName = text.slice(0, 120);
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
      await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.invalidDob, [
        cancelButtonRow(lang),
      ]);
      return;
    }
    draft.dateOfBirthIso = parsedDob.iso;
    draft.dateOfBirthDisplay = parsedDob.display;
    draft.step = 'address';
    await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askAddress, [
      cancelButtonRow(lang),
    ]);
    return;
  }

  if (draft.step === 'address') {
    const parsedAddr = parseAddressPartsInput(text);
    if (!parsedAddr) {
      await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askAddress, [
        cancelButtonRow(lang),
      ]);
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
    if (text.length < 2) {
      await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.askEmName, [
        cancelButtonRow(lang),
      ]);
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
    if (deps.normalizePhoneComparable(text).length < 9) {
      await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.invalidPhone, [
        cancelButtonRow(lang),
      ]);
      return;
    }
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
      await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.invalidPwd, [
        [{text: c.btnSkip, callback_data: 'reg:skip_pwd'}],
        cancelButtonRow(lang),
      ]);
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
    if (msg.message_id) {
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
      await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, portraitErrText, [
        cancelButtonRow(lang),
      ]);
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
    if (msg.message_id) {
      await cleanTrackedMessages(botToken, chatId, deps.deleteTelegramMessage, [msg.message_id]);
    }
    if (!res.ok) {
      await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.invalidDoc, [
        cancelButtonRow(lang),
      ]);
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
    if (msg.message_id) {
      await cleanTrackedMessages(botToken, chatId, deps.deleteTelegramMessage, [msg.message_id]);
    }
    if (!res.ok) {
      await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.invalidDoc, [
        cancelButtonRow(lang),
      ]);
      return;
    }
    draft.transcriptFile = res.file;
    await promptForReceiptOrTxRef(botToken, chatId, lang, draft, env, deps, persistDraft);
    return;
  }

  if (draft.step === 'tx_ref') {
    const cleanedRef = text.toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 64);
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
    if (msg.message_id) {
      await cleanTrackedMessages(botToken, chatId, deps.deleteTelegramMessage, [msg.message_id]);
    }
    if (!res.ok) {
      await sendWizardPrompt(botToken, chatId, draft, deps, persistDraft, c.invalidDoc, [
        cancelButtonRow(lang),
      ]);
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
      const hud = `<pre>[ APP ID  ]  ${escapeHtml(params.applicationCode)}\n[ ENR ID  ]  ${escapeHtml(
        params.assignedEnrollmentId || '—',
      )}\n[ CLASS   ]  ${escapeHtml(place)}\n[ STATUS  ]  APPROVED</pre>`;
      if (lang === 'AM') {
        msgText = [
          `✦ <b>የምዝገባ ማመልከቻዎ ጸድቋል</b>`,
          hud,
          `<blockquote>🔗 <i>ውጤት፣ የቤት ስራ እና ማስታወቂያዎችን ለማግኘት በ <code>/link</code> ይገናኙ።</i></blockquote>`,
        ].join('\n');
      } else if (lang === 'EN') {
        msgText = [
          `✦ <b>REGISTRATION APPROVED</b>`,
          hud,
          `<blockquote>🔗 <i>Tap <code>/link</code> with your ENR ID &amp; portal password anytime to view marks, tasks, and notices.</i></blockquote>`,
        ].join('\n');
      } else {
        msgText = [
          `✦ <b>GALMEEN KEESSAN MIRKANAA’EERA</b>`,
          hud,
          `<blockquote>🔗 <i>Qabxii, hojii manaa fi beeksisa hordofuuf <code>/link</code> tuqaa walqabsiisaa.</i></blockquote>`,
        ].join('\n');
      }
      if (deps.sendCelebrationMedia) {
        await deps.sendCelebrationMedia(botToken, row.chat_id, env).catch(() => {});
      }
    } else {
      const hud = `<pre>[ APP ID  ]  ${escapeHtml(params.applicationCode)}\n[ STATUS  ]  REJECTED</pre>`;
      const reason = params.adminFeedback?.trim()
        ? `\n📝 <b>Feedback:</b> <i>${escapeHtml(params.adminFeedback.trim().slice(0, 300))}</i>`
        : '';
      if (lang === 'AM') {
        msgText =
          `✦ <b>ማመልከቻዎ ውድቅ ተደርጓል</b>\n${hud}${reason}\n<blockquote>ℹ️ <i>መረጃዎን አስተካክለው እንደገና ለማመልከት <code>/enroll</code> ይጠቀሙ።</i></blockquote>`;
      } else if (lang === 'EN') {
        msgText =
          `✦ <b>APPLICATION NOT APPROVED</b>\n${hud}${reason}\n<blockquote>ℹ️ <i>Tap <code>/enroll</code> to submit a corrected application.</i></blockquote>`;
      } else {
        msgText =
          `✦ <b>IYYANNOON GALMEE KUFAMEERA</b>\n${hud}${reason}\n<blockquote>ℹ️ <i>Sirreessitanii irra deebi’uuf <code>/enroll</code> tuqaa.</i></blockquote>`;
      }
    }

    const buttons: InlineBtn[][] = publicOrigin
      ? [
          [
            /^https:\/\//i.test(publicOrigin)
              ? {text: '✦ Open School Portal (Mini App)', web_app: {url: publicOrigin}}
              : {text: '✦ Open School Portal', url: `${publicOrigin}/`},
          ],
        ]
      : [];
    await deps.sendTelegramMessage(botToken, row.chat_id, msgText, buttons);
  }
}
