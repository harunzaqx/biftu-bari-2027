import type {D1Database, R2Bucket} from './worker-types';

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
      '⚠️ <b>Barataa Mana Barumsaa Biftuu Barii keessa jirtaa?</b>\nKanaan dura Biftuu Bariitti barachaa yoo turte <b>Promoted</b> ykn <b>Repeated</b> filadhuuti ID <code>ENR-...</code> kee galchi — gonkumaa <b>New</b> hin filatin.',
    btnForgotEnr: '🪪 ID ENR Koo Dagadheera',
    btnCatNew: '🆕 Barataa Haaraa (New Student)',
    btnCatPromoted: '⬆️ Darbaa (Promoted)',
    btnCatRepeated: '🔁 Irra Deebi’aa (Repeated)',
    btnCancelReg: '✖️ Galmee Haqi',
    btnSkip: '⏭ Irra Darbi (Skip)',
    btnRestart: '✏️ Fooyyessi (Jalqabaa)',
    btnConfirmSubmit: '✅ Mirkaneessi & Ergi',
    chooseSubtypePrompt:
      'Tarkaanfii 1.1/4: Gosa Barataa Haaraa filadhaa:',
    btnSubGrade9: '🎓 Galmee Kutaa 9ffaa',
    btnSubTransferred: '🔄 Jijjiirraa (Transferred)',
    askEnrId:
      'Tarkaanfii 1.1/4: Lakkoofsa galmee keessanii (fakkeenya: <code>ENR-2019-0001</code>) ergaa:',
    enrNotFound:
      '❌ Barataan ID <code>ENR-...</code> kanaan galmaa’e hin argamne. Sirriitti galchaa ykn "ID ENR Koo Dagadheera" tuqaa.',
    askG8Code:
      'Tarkaanfii 2.1/4: Koodii Qormaata Kutaa 8ffaa (<b>lakkoofsa 7 qofa</b>, fakkeenya: <code>0054391</code>) barreessaa:',
    invalidG8Code:
      '⚠️ Koodiin Kutaa 8ffaa lakkoofsa 7 qofa ta’uu qaba (fakkeenya: <code>0054391</code>). Qubee ykn dheerina dogoggoraa hin fayyadaminaa.',
    askOebOpt:
      'Tarkaanfii 2.2/4: Yoo qabaattan ID Barataa OEB / STU (lakkoofsa 4–20 qofa, fakkeenyaaf <code>2018001234</code>) ergaa, ykn Irra Darbi tuqaa:',
    askOebReq:
      'Tarkaanfii 2.1/4: ID Barataa OEB / STU (<b>lakkoofsa 4–20 qofa</b>, qubee fi <code>STU-</code> malee) galchaa:',
    invalidOeb:
      '⚠️ ID OEB / STU lakkoofsa qofa (dijitii 4–20) ta’uu qaba; qubee ykn STU- hin barreessinaa.',
    askPrevSchool:
      'Tarkaanfii 2.2/4: Maqaa Mana Barumsaa duraanii guutuu barreessaa:',
    askLastGrade:
      'Tarkaanfii 2.3/4: Kutaa xumurtanii fi Stream yoo jiraate (fakkeenya: <code>Grade 10</code> ykn <code>Grade 11 Natural Science</code>) barreessaa:',
    askTargetGrade: 'Kutaa galmaa’uu barbaaddan filadhaa:',
    askTargetStream: 'Stream (Kutaa 11–12) filadhaa:',
    askFullName:
      'Tarkaanfii 3/4 (1/3): Maqaa guutuu barataa (Maqaa 3 — Maqaa, Abbaa, Akaakayyuu) barreessaa:',
    invalidFullName:
      '⚠️ Maqaa guutuu barataa sirrii (yoo xiqqaate maqaa 2–3) barreessaa.',
    askGender: 'Tarkaanfii 3/4 (2/3): Saala (Gender) filadhaa:',
    btnMale: '👨 Dhiira (Male)',
    btnFemale: '👩 Dubara (Female)',
    askDob:
      'Tarkaanfii 3/4 (3/3): Guyyaa dhalootaa Itoophiyaa (E.C.) bifa <code>DD/MM/YYYY</code> tiin ergaa (fakkeenya: <code>14/05/2002</code>):',
    invalidDob:
      '⚠️ Guyyaan dhalootaa E.C. bifa <code>DD/MM/YYYY</code> (fakkeenya: <code>14/05/2002</code>) sirrii ta’uu qaba.',
    askAddress:
      'Tarkaanfii 3.1/4: Teessoo keessan bifa <code>Naannoo / Godina / Aanaa / Ganda</code> (Region / Zone / Woreda / Kebele) barreessaa:',
    askEmName:
      'Tarkaanfii 3.2/4: Maqaa guutuu nama yeroo hatattamaa (Emergency Contact) barreessaa:',
    askEmPhone:
      'Tarkaanfii 3.3/4: Lakkoofsa bilbilaa nama hatattamaa (fakkeenya: <code>0912345678</code> ykn <code>+251912345678</code>) ergaa:',
    invalidPhone:
      '⚠️ Lakkoofsa bilbilaa sirrii Itoophiyaa (dijitii 9+) galchaa.',
    askPortalPwd:
      'Tarkaanfii 3.4/4: Jecha iccitii Poortaalii Barataa (xinnate qubee/lakkoofsa 6) galchaa ykn Irra Darbi (Skip) tuqaa.\n<i>(Nageenya keessaniif ergaan password battalumatti haqama.)</i>',
    invalidPwd:
      '⚠️ Jechi iccitii yoo xiqqaate arfii/lakkoofsa 6 ta’uu qaba. Irra deebi’aa yaalaa ykn Irra Darbi (Skip) tuqaa:',
    askPortrait:
      'Tarkaanfii 4.1/4: 📸 <b>Suuraa Barataa (Portrait Photo - Dirqama)</b>\nSuuraa fuula barataa qulqulluu fuulduraan ka’ame (Telegram Photo qofa, >= 240px, <= 3 MB) ergaa. Nagahee, PDF ykn sticker hin erginaa:',
    invalidPortrait:
      '⚠️ Suuraan kun fudhatama hin arganne. Maaloo suuraa fuula barataa qulqulluu (Telegram Photo qofa — nagahee, PDF ykn sticker hin erginaa) ergaa.',
    invalidPortraitNotPhoto:
      '⚠️ Maaloo suuraa fuula barataa qulqulluu (Telegram Photo qofa) ergaa — nagaheen, PDF, sticker ykn sagaleen asitti hin fudhataman.',
    invalidPortraitLowRes:
      '⚠️ Suuraan kun baay’ee xiqqaadha (guddina < 240px). Maaloo suuraa ifa fi guddina ga’aa qabu ergaa.',
    invalidPortraitTooLarge:
      '⚠️ Guddinni suuraa 3 MB caaleera. Maaloo suuraa <= 3 MB ta’e ergaa.',
    invalidPortraitAspect:
      '⚠️ Bifti suuraa kun screenshot ykn waraqaa dheeraa fakkaata. Maaloo suuraa fuula barataa sirrii (portrait framing) ergaa.',
    invalidPortraitBlank:
      '⚠️ Suuraan kun duwwaa, dukkanaa’aa ykn kan manca’e fakkaata. Maaloo suuraa fuula barataa ifa qabu irra deebi’aa ergaa.',
    btnRetakePortrait: '📸 Suuraa Barataa Irra Deebi’i (Retake)',
    portraitPreviewCaption:
      '📸 Ilaalcha Suuraa Barataa • Qulqullinaa fi fuulli sirriitti mul’achuu isaa mirkaneeffadhaa',
    askMinistryCard:
      'Tarkaanfii 4.2/4: 🪪 <b>Kaardii Miinistirii Kutaa 8ffaa (Dirqama)</b>\nSuuraa ykn PDF Kaardii Miinistirii Kutaa 8ffaa (<= 3 MB) ergaa:',
    askTranscript:
      'Tarkaanfii 4.2/4: 📄 <b>Tiraansikriiptii Mana Barumsaa Duraanii (Dirqama)</b>\nSuuraa ykn PDF Tiraansikriiptii (<= 3 MB) ergaa:',
    invalidDoc:
      '⚠️ Faayiliin kun hin fudhatamne. Suuraa (PNG/JPEG/WebP) ykn PDF <= 3 MB ergaa.',
    askTxRefPrefix: 'Tarkaanfii 4.3/4: 💳 <b>Kaffaltii & Nagahee CBE (Receipt - Dirqama)</b>',
    askTxRefPrompt:
      'Yoo qabaattan koodii daldalaa baankii (fakkeenya: <code>FT260...</code>) ergaa, ykn Irra Darbi tuqaa:',
    askReceipt:
      'Tarkaanfii 4.3/4: 📸 Amma <b>Suuraa ykn PDF Nagahee Kaffaltii CBE (Payment Receipt <= 3 MB)</b> ergaa:',
    mediaAlbumCaption: '📎 Faayiloota Galmee Keessanii (Mirkaneessaa)',
    previewHeader: '📋 <b>Xumura & Ilaalcha Galmee (Preview)</b>',
    previewFooter:
      'Odeeffannoo armaan olii fi suuraa fuula barataa sirriitti mirkaneessaa, ergasii <b>Mirkaneessi & Ergi</b> tuqaa.',
    submittedTitle: '✅ <b>Iyyannoon Galmee Keessanii Ergameera!</b>',
    submittedNote:
      'Iyyannoon keessan bulchiinsa mana barumsaaf ergameera. Akkuma Admin mirkaneessen ykn yaada kenneen kallattiin Telegram irratti beeksifamtu.',
    cancelled: '✅ Adeemsi galmee haqameera.',
  },
  AM: {
    stepPrefix: 'ደረጃ',
    step0Title: '📝 <b>የመስመር ላይ ምዝገባ — ቢፍቱ ባሪ ሁለተኛ ደረጃ ትምህርት ቤት</b>',
    step0Guard:
      '⚠️ <b>ቀደም ሲል በቢፍቱ ባሪ ትምህርት ቤት እየተማሩ ነው?</b>\nነባር ተማሪ ከሆኑ <b>Promoted</b> ወይም <b>Repeated</b> የሚለውን ይምረጡና <code>ENR-...</code> መለያዎን ያስገቡ — በፍጹም <b>New</b> አይምረጡ።',
    btnForgotEnr: '🪪 የENR መለያዬን ረስቻለሁ',
    btnCatNew: '🆕 አዲስ ተማሪ (New Student)',
    btnCatPromoted: '⬆️ ተዛዋሪ/ያለፈ (Promoted)',
    btnCatRepeated: '🔁 ደጋሚ (Repeated)',
    btnCancelReg: '✖️ ምዝገባ ሰርዝ',
    btnSkip: '⏭ እለፍ (Skip)',
    btnRestart: '✏️ አስተካክል (ከመጀመሪያ)',
    btnConfirmSubmit: '✅ አረጋግጥ እና ላክ',
    chooseSubtypePrompt: 'ደረጃ 1.1/4: የአዲስ ተማሪ ምድብ ይምረጡ:',
    btnSubGrade9: '🎓 የ9ኛ ክፍል መግቢያ',
    btnSubTransferred: '🔄 ከሌላ ትምህርት ቤት የመጣ',
    askEnrId:
      'ደረጃ 1.1/4: የነባር ተማሪ መለያዎን (ምሳሌ: <code>ENR-2019-0001</code>) ይላኩ:',
    enrNotFound:
      '❌ በዚህ <code>ENR-...</code> መለያ ንቁ ተማሪ አልተገኘም። እንደገና ይሞክሩ ወይም "የENR መለያዬን ረስቻለሁ" ይንኩ።',
    askG8Code:
      'ደረጃ 2.1/4: የ8ኛ ክፍል መግቢያ ኮድ (<b>7 አሃዞች ብቻ</b>፣ ምሳሌ: <code>0054391</code>) ያስገቡ:',
    invalidG8Code:
      '⚠️ የ8ኛ ክፍል ኮድ ትክክለኛ 7 አሃዞች ብቻ መሆን አለበት (ምሳሌ: <code>0054391</code>)።',
    askOebOpt:
      'ደረጃ 2.2/4: ካለዎት የOEB / STU መለያ (4–20 አሃዞች ብቻ) ያስገቡ፣ ወይም እለፍ ይንኩ:',
    askOebReq:
      'ደረጃ 2.1/4: የOEB የተማሪ መለያ (STU ቁጥር፣ <b>4–20 አሃዞች ብቻ</b> ያለ ፊደል/STU-) ያስገቡ:',
    invalidOeb:
      '⚠️ የOEB STU መለያ ቁጥር ብቻ (4–20 አሃዞች) መሆን አለበት፤ ፊደል ወይም STU- አይጠቀሙ።',
    askPrevSchool:
      'ደረጃ 2.2/4: የቀድሞ ትምህርት ቤትዎን ሙሉ ስም ያስገቡ:',
    askLastGrade:
      'ደረጃ 2.3/4: ያጠናቀቁትን ክፍል / Stream (ምሳሌ: <code>Grade 10</code>) ያስገቡ:',
    askTargetGrade: 'የሚመዘገቡበትን ክፍል ይምረጡ:',
    askTargetStream: 'Stream (ለ11–12ኛ ክፍል) ይምረጡ:',
    askFullName:
      'ደረጃ 3/4 (1/3): የተማሪውን ሙሉ ስም (3 ስም — ስም፣ የአባት፣ የአያት) ያስገቡ:',
    invalidFullName:
      '⚠️ እባክዎ ሙሉ ስም (ቢያንስ 2–3 ስሞች) በትክክል ያስገቡ።',
    askGender: 'ደረጃ 3/4 (2/3): ጾታ (Gender) ይምረጡ:',
    btnMale: '👨 ወንድ (Male)',
    btnFemale: '👩 ሴት (Female)',
    askDob:
      'ደረጃ 3/4 (3/3): የኢትዮጵያ የልደት ቀን (E.C.) በ <code>DD/MM/YYYY</code> መልክ ይላኩ (ምሳሌ: <code>14/05/2002</code>):',
    invalidDob:
      '⚠️ የልደት ቀን በ <code>DD/MM/YYYY</code> መልክ (ምሳሌ: <code>14/05/2002</code>) መሆን አለበት።',
    askAddress:
      'ደረጃ 3.1/4: አድራሻዎን በ <code>ክልል / ዞን / ወረዳ / ቀበሌ</code> (Region / Zone / Woreda / Kebele) መልክ ያስገቡ:',
    askEmName:
      'ደረጃ 3.2/4: የአደጋ ጊዜ ተጠሪ ሙሉ ስም (Emergency Contact Full Name) ያስገቡ:',
    askEmPhone:
      'ደረጃ 3.3/4: የአደጋ ጊዜ ተጠሪ ስልክ ቁጥር (ምሳሌ: <code>0912345678</code> ወይም <code>+251912345678</code>) ይላኩ:',
    invalidPhone: '⚠️ ትክክለኛ የስልክ ቁጥር (9+ አሃዞች) ያስገቡ።',
    askPortalPwd:
      'ደረጃ 3.4/4: ለተማሪ ፖርታል የይለፍ ቃል (ቢያንስ 6 ፊደል/ቁጥር) ይላኩ ወይም እለፍ (Skip) ይንኩ።\n<i>(ለደህንነት የይለፍ ቃሉ ወዲያውኑ ይሰረዛል።)</i>',
    invalidPwd:
      '⚠️ የይለፍ ቃል ቢያንስ 6 ቁምፊ መሆን አለበት። እንደገና ይሞክሩ ወይም እለፍ (Skip) ይንኩ:',
    askPortrait:
      'ደረጃ 4.1/4: 📸 <b>የተማሪ ፎቶ (Portrait Photo - ግዴታ)</b>\nየተማሪውን ግልጽ የፊት ፎቶ (Telegram Photo ብቻ፣ >= 240px፣ <= 3 MB) ይላኩ። ደረሰኝ፣ PDF ወይም ስቲከር አይላኩ:',
    invalidPortrait:
      '⚠️ ፎቶው ተቀባይነት አላገኘም። እባክዎ የተማሪ ግልጽ የፊት ፎቶ (Telegram Photo ብቻ) ይላኩ።',
    invalidPortraitNotPhoto:
      '⚠️ እባክዎ የተማሪ ግልጽ የፊት ፎቶ (Telegram Photo) ይላኩ — ደረሰኝ፣ PDF፣ ስቲከር ወይም ድምፅ እዚህ አይቀበሉም።',
    invalidPortraitLowRes:
      '⚠️ ፎቶው በጣም አነስተኛ ጥራት አለው (< 240px)። እባክዎ የጠራ የተማሪ ፎቶ ይላኩ።',
    invalidPortraitTooLarge:
      '⚠️ የፎቶው መጠን ከ 3 MB በላይ ነው። እባክዎ ከ 3 MB ያልበለጠ ፎቶ ይላኩ።',
    invalidPortraitAspect:
      '⚠️ የፎቶው ቅርጽ የባንክ ስክሪንሾት ወይም ረጅም ምስል ይመስላል። እባክዎ ትክክለኛ የተማሪ የፊት ፎቶ ይላኩ።',
    invalidPortraitBlank:
      '⚠️ ፎቶው ባዶ፣ ጨለማ ወይም የተበላሸ ይመስላል። እባክዎ በቂ ብርሃን ያለው የተማሪ ፎቶ ይላኩ።',
    btnRetakePortrait: '📸 ፎቶውን እንደገና አንሳ (Retake)',
    portraitPreviewCaption:
      '📸 የተማሪ ፎቶ ቅድመ እይታ • የፊት አቀማመጥና ጥራት ያረጋግጡ',
    askMinistryCard:
      'ደረጃ 4.2/4: 🪪 <b>የ8ኛ ክፍል ሚኒስትሪ ካርድ (ግዴታ)</b>\nየ8ኛ ክፍል ሚኒስትሪ ካርድ ፎቶ ወይም PDF (<= 3 MB) ይላኩ:',
    askTranscript:
      'ደረጃ 4.2/4: 📄 <b>የቀድሞ ትምህርት ቤት ትራንስክሪፕት (ግዴታ)</b>\nየትራንስክሪፕት ፎቶ ወይም PDF (<= 3 MB) ይላኩ:',
    invalidDoc:
      '⚠️ ፋይሉ ተቀባይነት የለውም። ፎቶ (PNG/JPEG/WebP) ወይም PDF <= 3 MB ይላኩ።',
    askTxRefPrefix: 'ደረጃ 4.3/4: 💳 <b>የCBE ክፍያ እና ደረሰኝ (Receipt - ግዴታ)</b>',
    askTxRefPrompt:
      'የባንክ ግብይት መለያ (ምሳሌ: <code>FT260...</code>) ካለዎት ይላኩ፣ ወይም እለፍ ይንኩ:',
    askReceipt:
      'ደረጃ 4.3/4: 📸 አሁን <b>የCBE ክፍያ ደረሰኝ ፎቶ ወይም PDF (<= 3 MB)</b> ይላኩ:',
    mediaAlbumCaption: '📎 የምዝገባ ፋይሎችዎ ማረጋገጫ',
    previewHeader: '📋 <b>የማመልከቻ ቅድመ እይታ (Summary & Preview)</b>',
    previewFooter:
      'ከላይ የተጠቀሱትን መረጃዎች እና የፎቶ ቅድመ እይታውን ካረጋገጡ በኋላ <b>አረጋግጥ እና ላክ</b> የሚለውን ይንኩ።',
    submittedTitle: '✅ <b>የመስመር ላይ ምዝገባዎ ተልኳል!</b>',
    submittedNote:
      'ማመልከቻዎ ለትምህርት ቤቱ አስተዳደር ደርሷል። አድሚኑ እንዳጸደቀው ወይም መልስ እንደሰጠ ወዲያውኑ በቴሌግራም ማሳወቂያ ይደርስዎታል።',
    cancelled: '✅ ምዝገባው ተሰርዟል።',
  },
  EN: {
    stepPrefix: 'Step',
    step0Title: '📝 <b>Online Self-Registration — Biftu Bari Secondary School</b>',
    step0Guard:
      '⚠️ <b>Already studying at Biftu Bari Secondary School?</b>\nChoose <b>Promoted</b> or <b>Repeated</b> and enter your <code>ENR-...</code> ID — never choose <b>New</b>.',
    btnForgotEnr: '🪪 Forgot my ENR ID',
    btnCatNew: '🆕 New Student',
    btnCatPromoted: '⬆️ Promoted (Returning)',
    btnCatRepeated: '🔁 Repeated (Returning)',
    btnCancelReg: '✖️ Cancel Registration',
    btnSkip: '⏭ Skip',
    btnRestart: '✏️ Edit Details (Restart)',
    btnConfirmSubmit: '✅ Confirm & Submit Application',
    chooseSubtypePrompt: 'Step 1.1/4: Select New Student admission type:',
    btnSubGrade9: '🎓 Grade 9 Admission',
    btnSubTransferred: '🔄 Transferred Student',
    askEnrId:
      'Step 1.1/4: Send your existing Student ID (example: <code>ENR-2019-0001</code>):',
    enrNotFound:
      '❌ No active student record matched that <code>ENR-...</code> ID. Try again or tap "Forgot my ENR ID".',
    askG8Code:
      'Step 2.1/4: Send your <b>7-digit Grade 8 Admission Code</b> (preserving leading zeros, e.g., <code>0054391</code>):',
    invalidG8Code:
      '⚠️ Grade 8 Admission Code must be exactly 7 digits (e.g., <code>0054391</code>). No letters or extra spaces.',
    askOebOpt:
      'Step 2.2/4: Optional — send your OEB STU ID (digits only, 4–20 digits) or tap Skip:',
    askOebReq:
      'Step 2.1/4: Send your <b>OEB Student ID (STU Number)</b> (digits only, 4–20 digits, no letters or <code>STU-</code> prefix):',
    invalidOeb:
      '⚠️ OEB STU ID must contain digits only (4–20 digits, no letters or STU- prefix).',
    askPrevSchool: 'Step 2.2/4: Send your full <b>Previous School Name</b>:',
    askLastGrade:
      'Step 2.3/4: Send your <b>Last Completed Grade / Stream</b> (e.g., <code>Grade 10</code> or <code>Grade 11 Natural Science</code>):',
    askTargetGrade: 'Select your target Grade:',
    askTargetStream: 'Select your target Stream (Grades 11–12):',
    askFullName:
      'Step 3/4 (1/3): Send the student’s <b>Full Name</b> (3 names: First, Father, Grandfather):',
    invalidFullName:
      '⚠️ Please enter the full name properly (at least 2–3 words).',
    askGender: 'Step 3/4 (2/3): Select Gender:',
    btnMale: '👨 Male',
    btnFemale: '👩 Female',
    askDob:
      'Step 3/4 (3/3): Send Ethiopian Date of Birth in <code>DD/MM/YYYY</code> E.C. format (e.g., <code>14/05/2002</code>):',
    invalidDob:
      '⚠️ Please send a valid Ethiopian Date of Birth in <code>DD/MM/YYYY</code> format (e.g., <code>14/05/2002</code>).',
    askAddress:
      'Step 3.1/4: Send Address as <code>Region / Zone / Woreda / Kebele</code>:',
    askEmName: 'Step 3.2/4: Send <b>Emergency Contact Full Name</b>:',
    askEmPhone:
      'Step 3.3/4: Send <b>Emergency Contact Phone Number</b> (e.g., <code>0912345678</code> or <code>+251912345678</code>):',
    invalidPhone:
      '⚠️ Please send a valid Ethiopian phone number (9+ digits).',
    askPortalPwd:
      'Step 3.4/4: Optional — send a <b>Student Portal Password</b> (min 6 characters) or tap Skip.\n<i>(Your password message is deleted immediately for security.)</i>',
    invalidPwd:
      '⚠️ Password must be at least 6 characters. Try again or tap Skip:',
    askPortrait:
      'Step 4.1/4: 📸 <b>Student Portrait Photo (Mandatory)</b>\nSend a clear front-facing student portrait photo (Telegram Photo only, >= 240px, <= 3 MB—receipts, PDFs, or stickers are not accepted):',
    invalidPortrait:
      '⚠️ Invalid portrait photo. Please send a clear front-facing student portrait photo (Telegram Photo only, <= 3 MB).',
    invalidPortraitNotPhoto:
      '⚠️ Please send a clear front-facing student portrait photo—receipts, PDFs, or stickers are not accepted here.',
    invalidPortraitLowRes:
      '⚠️ Photo resolution is too low (minimum 240 px on each side). Please send a crisp, full-size portrait photo.',
    invalidPortraitTooLarge:
      '⚠️ Photo size exceeds 3 MB. Please send a portrait photo up to 3 MB.',
    invalidPortraitAspect:
      '⚠️ Aspect ratio looks like a full-screen screenshot or receipt. Please send a standard front-facing student portrait photo.',
    invalidPortraitBlank:
      '⚠️ This image appears blank, solid-color, or corrupted. Please send a well-lit front-facing student selfie.',
    btnRetakePortrait: '📸 Retake Portrait Photo',
    portraitPreviewCaption:
      '📸 Student Portrait Preview • Check face framing & clarity',
    askMinistryCard:
      'Step 4.2/4: 🪪 <b>Grade 8 Ministry Card / Certificate (Mandatory)</b>\nSend a photo or PDF of your Grade 8 Ministry Card (<= 3 MB):',
    askTranscript:
      'Step 4.2/4: 📄 <b>Previous School Transcript (Mandatory)</b>\nSend a photo or PDF of your Previous School Transcript (<= 3 MB):',
    invalidDoc:
      '⚠️ Unsupported or oversized file. Send a PNG/JPEG/WebP photo or PDF up to 3 MB.',
    askTxRefPrefix: 'Step 4.3/4: 💳 <b>CBE Payment Instructions & Receipt (Mandatory)</b>',
    askTxRefPrompt:
      'Send your optional <code>FT...</code> bank transaction reference, or tap Skip:',
    askReceipt:
      'Step 4.3/4: 📸 Now upload your <b>CBE Payment Receipt Screenshot</b> (photo or PDF <= 3 MB):',
    mediaAlbumCaption: '📎 Uploaded Enrollment Files Preview',
    previewHeader: '📋 <b>Application Summary & Live Preview</b>',
    previewFooter:
      'Review every detail and the portrait preview, then tap <b>Confirm & Submit Application</b> or <b>Retake Portrait Photo</b>.',
    submittedTitle: '✅ <b>Online Registration Submitted!</b>',
    submittedNote:
      'Your application is now in the Admin review queue. You will automatically receive a Telegram notification here as soon as an Admin approves or reviews it.',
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

  const bankLines = [
    c.askTxRefPrefix,
    cfg.bankName ? `• Bank / Mobile Money: <b>${escapeHtml(cfg.bankName)}</b>` : '',
    cfg.accountHolderName
      ? `• Account Name: <b>${escapeHtml(cfg.accountHolderName)}</b>`
      : '',
    cfg.accountNumber
      ? `• Account Number: <code>${escapeHtml(cfg.accountNumber)}</code>`
      : '',
    `• Expected Fee: <b>${fee.toLocaleString()} ETB</b>`,
    cfg.paymentInstruction ? `• Note: <i>${escapeHtml(cfg.paymentInstruction)}</i>` : '',
    '',
    c.askTxRefPrompt,
  ].filter(Boolean);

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

  const formatFileStat = (label: string, meta?: TelegramRegFileMeta): string => {
    if (!meta) return `• ${label}: Missing`;
    const kb = Math.max(1, Math.round(meta.byteSize / 1024));
    const kindTag = meta.contentType === 'application/pdf' ? 'PDF' : 'Photo';
    return `• ${label}: Attached ✓ (${kindTag}, ${kb} KB)`;
  };

  const lines: string[] = [
    c.previewHeader,
    '',
    `• <b>Category:</b> ${escapeHtml(catLabel)}`,
    `• <b>Full Name:</b> ${escapeHtml(draft.fullName || '—')}`,
    `• <b>Gender:</b> ${escapeHtml(draft.gender || '—')}`,
    `• <b>Date of Birth (E.C.):</b> ${escapeHtml(
      draft.dateOfBirthDisplay || draft.dateOfBirthIso || '—',
    )}`,
    `• <b>Target Grade & Stream:</b> Grade ${escapeHtml(draft.grade ?? 9)} • ${escapeHtml(
      draft.stream || 'General',
    )}`,
    draft.enrollmentNumber
      ? `• <b>Returning ENR ID:</b> <code>${escapeHtml(draft.enrollmentNumber)}</code>`
      : '',
    draft.grade8AdmissionCode
      ? `• <b>Grade 8 Code:</b> <code>${escapeHtml(draft.grade8AdmissionCode)}</code>`
      : '',
    draft.oebStuCode
      ? `• <b>OEB STU ID:</b> <code>${escapeHtml(draft.oebStuCode)}</code>`
      : '',
    draft.previousSchool
      ? `• <b>Previous School:</b> ${escapeHtml(draft.previousSchool)}`
      : '',
    draft.lastGradeCompleted
      ? `• <b>Last Grade:</b> ${escapeHtml(draft.lastGradeCompleted)}`
      : '',
    `• <b>Address:</b> ${escapeHtml(draft.address || '—')}`,
    `• <b>Emergency Contact:</b> ${escapeHtml(
      draft.emergencyContactName || '—',
    )} (${escapeHtml(draft.emergencyContactNumber || '—')})`,
    `• <b>Portal Password:</b> ${draft.portalCredHash ? 'Set ✓' : 'Skipped'}`,
    `• <b>Expected Fee:</b> <b>${fee.toLocaleString()} ETB</b>`,
    `• <b>Bank Ref (FT...):</b> ${
      draft.paymentTxRef ? `<code>${escapeHtml(draft.paymentTxRef)}</code>` : 'Skipped'
    }`,
    '',
    formatFileStat('Portrait Photo', draft.portraitFile),
    draft.studentType === 'New' && draft.newAdmissionSubtype === 'GRADE_9'
      ? formatFileStat('Grade 8 Ministry Card', draft.ministryCardFile)
      : '',
    draft.studentType === 'New' && draft.newAdmissionSubtype === 'TRANSFERRED'
      ? formatFileStat('Previous Transcript', draft.transcriptFile)
      : '',
    formatFileStat('Payment Receipt', draft.receiptFile),
    '',
    c.previewFooter,
  ].filter(Boolean);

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
  if (adminChat) {
    const publicOrigin = deps.resolvePublicSiteOrigin(env);
    const catText =
      studentType === 'New'
        ? subtype === 'TRANSFERRED'
          ? 'Transferred'
          : 'Grade 9'
        : studentType;
    const alertMsg = [
      `📝 <b>New Telegram Online Application</b>`,
      `• Code: <code>${escapeHtml(applicationCode)}</code>`,
      `• Category: ${escapeHtml(catText)}`,
      `• Requested Grade: Grade ${grade}`,
      `• Fee: ${fee.toLocaleString()} ETB`,
    ].join('\n');
    const btns: InlineBtn[][] = publicOrigin
      ? [[{text: 'Open Admin Dashboard', url: `${publicOrigin}/`}]]
      : [];
    await deps.sendTelegramMessage(botToken, adminChat, alertMsg, btns);
  }

  const doneMsg = [
    c.submittedTitle,
    `• Application Code: <code>${escapeHtml(applicationCode)}</code>`,
    `• Fee: <b>${fee.toLocaleString()} ETB</b>`,
    '',
    c.submittedNote,
  ].join('\n');
  // Optional celebration GIF/sticker (isolated, non-blocking, 6s timeout)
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
          `${c.stepPrefix} ${streamCounter}: ${c.askTargetStream}`,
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
      )}</code>)\nCurrent: Grade ${existingGrade}${escapeHtml(draft.section)} · Recommended target: Grade ${suggestedGrade}\n\n${c.stepPrefix} 2.1/4: ${c.askTargetGrade}`,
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
      `${c.stepPrefix} 2.4/4: ${c.askTargetGrade}`,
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

  const publicOrigin = deps.resolvePublicSiteOrigin(env, params.request);

  for (const row of rows) {
    const lang = (row.preferred_lang || 'OM').toUpperCase();
    let msgText = '';
    if (params.decision === 'APPROVED') {
      const place =
        params.assignedGrade || params.assignedSection
          ? `Grade ${params.assignedGrade ?? ''}${params.assignedSection ?? ''}`
          : '';
      if (lang === 'AM') {
        msgText = `🎉 <b>የምዝገባ ማመልከቻዎ ጸድቋል!</b>\n• ኮድ: <code>${escapeHtml(
          params.applicationCode,
        )}</code>\n• አዲሱ ENR መለያ: <code>${escapeHtml(
          params.assignedEnrollmentId || '—',
        )}</code>\n${place ? `• ምደባ: <b>${escapeHtml(place)}</b>\n` : ''}\nውጤት እና ስራዎችን ለመከታተል በ /link ይገናኙ።`;
      } else if (lang === 'EN') {
        msgText = `🎉 <b>Your Registration Has Been Approved!</b>\n• Code: <code>${escapeHtml(
          params.applicationCode,
        )}</code>\n• Official ENR ID: <code>${escapeHtml(
          params.assignedEnrollmentId || '—',
        )}</code>\n${place ? `• Placement: <b>${escapeHtml(place)}</b>\n` : ''}\nUse /link with your ENR ID & portal password anytime to view marks and tasks.`;
      } else {
        msgText = `🎉 <b>Galmeen Keessan Mirkanaa’eera!</b>\n• Koodii: <code>${escapeHtml(
          params.applicationCode,
        )}</code>\n• ID ENR: <code>${escapeHtml(
          params.assignedEnrollmentId || '—',
        )}</code>\n${place ? `• Kutaa: <b>${escapeHtml(place)}</b>\n` : ''}\nQabxii fi hojii kutaaf /link fayyadamuun walqabsiisaa.`;
      }
      if (deps.sendCelebrationMedia) {
        await deps.sendCelebrationMedia(botToken, row.chat_id, env).catch(() => {});
      }
    } else {
      const reason = params.adminFeedback?.trim()
        ? `\n• Note: ${escapeHtml(params.adminFeedback.trim().slice(0, 300))}`
        : '';
      if (lang === 'AM') {
        msgText = `❌ <b>ማመልከቻዎ ውድቅ ተደርጓል</b>\n• ኮድ: <code>${escapeHtml(
          params.applicationCode,
        )}</code>${reason}\n\nእንደገና ለማመልከት /enroll ይጠቀሙ።`;
      } else if (lang === 'EN') {
        msgText = `❌ <b>Application Not Approved</b>\n• Code: <code>${escapeHtml(
          params.applicationCode,
        )}</code>${reason}\n\nTap /enroll to submit a corrected application.`;
      } else {
        msgText = `❌ <b>Iyyannoon Galmee Kufameera</b>\n• Koodii: <code>${escapeHtml(
          params.applicationCode,
        )}</code>${reason}\n\nIrra deebi’uuf /enroll tuqaa.`;
      }
    }

    const buttons: InlineBtn[][] = publicOrigin
      ? [[{text: 'Open School Portal', url: `${publicOrigin}/`}]]
      : [];
    await deps.sendTelegramMessage(botToken, row.chat_id, msgText, buttons);
  }
}
