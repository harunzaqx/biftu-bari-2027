import type {D1Database, R2Bucket} from './worker-types';
import {
  cleanTrackedMessages,
  cleanupDraftR2Files,
  handleRegistrationCallback,
  handleRegistrationMessage,
  pushApplicantDecisionTelegramAlert,
  startRegistrationWizard,
  type DuplicateCheckField,
  type DuplicateCheckResult,
  type EnrollmentWizardDeps,
  type PublicEnrollmentConfigLite,
  type TelegramRegDraft,
} from './telegramEnrollment';
import {
  TELEGRAM_CARD_META,
  TELEGRAM_CARD_SLOTS,
  isValidTelegramCardSlot,
  renderTelegramCardPng,
  type TelegramCardSlot,
} from './telegramCardRenderer';
import {
  sanitizeSafeHttpUrl,
  searchRelaxFullTracks,
  searchRelaxRadioStations,
} from './relaxService';

export type TelegramLang = 'OM' | 'AM' | 'EN';
export type TelegramLinkRole = 'STUDENT' | 'TEACHER' | 'ADMIN';

export interface TelegramBotEnv {
  DB: D1Database;
  MEDIA: R2Bucket;
  SCHOOL_SYNC_KEY: string;
  ALLOWED_ORIGINS?: string;
  PUBLIC_SITE_URL?: string;
  PUBLIC_SITE_ORIGIN?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_WEBHOOK_SECRET?: string;
  TELEGRAM_ADMIN_CHAT_ID?: string;
  TELEGRAM_STAFF_CHAT_ID?: string;
  TELEGRAM_STUDENT_CHAT_ID?: string;
  YOUTUBE_API_KEY?: string;
}

export interface TelegramBotDeps {
  constantTimeEqual: (a: string, b: string) => Promise<boolean>;
  verifyPbkdf2Password: (
    password: string,
    saltBase64: string,
    expectedHashBase64: string,
  ) => Promise<boolean>;
  sha256Hex?: (raw: string) => Promise<string>;
  resolvePublicSiteOrigin: (env: TelegramBotEnv, request?: Request) => string;
  normalizeNameExact: (raw: unknown) => string;
  normalizePhoneComparable: (raw: unknown) => string;
  extractEmergencyNumber: (obj: Record<string, unknown>) => string;
  extractEmergencyName: (obj: Record<string, unknown>) => string;
  readPublicEnrollmentConfig: (db: D1Database) => Promise<PublicEnrollmentConfigLite>;
  checkEnrollmentFieldDuplicate?: (
    env: TelegramBotEnv,
    field: DuplicateCheckField,
    rawValue: unknown,
    opts?: {excludeEnrollmentId?: string},
  ) => Promise<DuplicateCheckResult>;
  isEnrollmentPaused: (env: TelegramBotEnv) => Promise<{paused: boolean; message?: string}>;
}

interface TelegramLinkRow {
  chat_id: string;
  role: TelegramLinkRole;
  linked_record_id: string;
  section_id: string | null;
  preferred_lang: string;
  state_json: string | null;
  linked_at: string;
  updated_at: string;
}

interface TelegramChatStateRow {
  chat_id: string;
  preferred_lang: string;
  state_json: string | null;
  updated_at: string;
}

interface TelegramConversationState {
  step?:
    | 'await_status_code'
    | 'await_lang_pick'
    | 'await_celebration_sticker'
    | 'await_section_card'
    | 'findid_name'
    | 'findid_dob'
    | 'findid_phone'
    | 'link_id'
    | 'link_password'
    | 'teacher_note_text';
  pendingFullName?: string;
  pendingDob?: string;
  pendingLinkRoleHint?: TelegramLinkRole;
  pendingLinkIdentifier?: string;
  pendingCardSlot?: TelegramCardSlot;
  pendingNoteSectionId?: string;
  findIdAttempts?: number[];
  activeWizardMessageId?: number;
  lastPromptMessageId?: number;
  transientPromptIds?: number[];
  reg?: TelegramRegDraft;
}

interface InlineButton {
  text: string;
  callback_data?: string;
  url?: string;
  web_app?: {url: string};
}

interface TelegramUpdate {
  update_id?: number;
  message?: {
    message_id?: number;
    text?: string;
    caption?: string;
    photo?: Array<{file_id?: string; width?: number; height?: number; file_size?: number}>;
    document?: {file_id?: string; mime_type?: string; file_name?: string; file_size?: number};
    sticker?: {file_id?: string; is_animated?: boolean; is_video?: boolean; file_size?: number};
    voice?: {file_id?: string};
    audio?: {file_id?: string};
    video?: {file_id?: string; mime_type?: string; file_size?: number};
    video_note?: {file_id?: string};
    animation?: {file_id?: string; mime_type?: string; file_size?: number};
    reply_to_message?: {
      message_id?: number;
      photo?: Array<{file_id?: string; width?: number; height?: number; file_size?: number}>;
      animation?: {file_id?: string; mime_type?: string; file_size?: number};
      video?: {file_id?: string; mime_type?: string; file_size?: number};
      sticker?: {file_id?: string; is_animated?: boolean; is_video?: boolean; file_size?: number};
      document?: {file_id?: string; mime_type?: string; file_name?: string; file_size?: number};
    };
    chat?: {id?: number | string; type?: string};
    from?: {id?: number | string; first_name?: string; language_code?: string};
  };
  callback_query?: {
    id?: string;
    data?: string;
    from?: {id?: number | string; first_name?: string; language_code?: string};
    message?: {
      message_id?: number;
      text?: string;
      caption?: string;
      chat?: {id?: number | string; type?: string};
    };
  };
}

export interface TelegramRichMediaConfig {
  welcomeStickerId?: string;
  successAnimationId?: string;
  celebrationStickerId?: string;
  celebrationStickerR2Key?: string;
  celebrationStickerSize?: number;
  celebrationStickerContentType?: string;
  guideVideoR2Key?: string;
  guideVideoFileId?: string;
  guideMediaSize?: number;
  guideMediaContentType?: string;
  logoAnimationR2Key?: string;
  logoAnimationFileId?: string;
  logoAnimationSize?: number;
  logoAnimationContentType?: string;
}

export interface TelegramSectionMediaEntry {
  source: 'auto' | 'custom';
  mediaType: 'photo' | 'animation';
  fileId?: string;
  r2Key?: string;
  contentType?: string;
  size?: number;
  updatedAt?: string;
}

const BOT_LOGO_MEDIA_STATE_KEY = '__BOT_LOGO_MEDIA__';
const BOT_SECTION_MEDIA_STATE_KEY = '__BOT_SECTION_MEDIA__';

let telegramTablesReady = false;
const recentProcessedUpdateIds = new Set<number>();

async function markTelegramUpdateProcessed(db: D1Database, updateId: number): Promise<boolean> {
  if (!Number.isFinite(updateId) || updateId <= 0) return true;
  if (recentProcessedUpdateIds.has(updateId)) {
    return false;
  }
  const nowIso = new Date().toISOString();
  try {
    const res = await db
      .prepare(
        `INSERT OR IGNORE INTO telegram_processed_updates (update_id, processed_at)
         VALUES (?, ?)`,
      )
      .bind(Math.floor(updateId), nowIso)
      .run();
    const inserted = (res.meta?.changes ?? 1) > 0;
    if (!inserted) {
      return false;
    }
    if (recentProcessedUpdateIds.size > 1000) {
      recentProcessedUpdateIds.clear();
    }
    recentProcessedUpdateIds.add(updateId);
    // Periodically prune processed IDs older than 24 hours
    if (Math.random() < 0.05) {
      const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      await db
        .prepare(`DELETE FROM telegram_processed_updates WHERE processed_at < ?`)
        .bind(cutoff)
        .run()
        .catch(() => {});
    }
    return true;
  } catch {
    return true;
  }
}

export async function ensureTelegramTables(db: D1Database): Promise<void> {
  if (telegramTablesReady) return;
  try {
    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS telegram_links (
           chat_id TEXT PRIMARY KEY,
           role TEXT NOT NULL CHECK (role IN ('STUDENT', 'TEACHER', 'ADMIN')),
           linked_record_id TEXT NOT NULL,
           section_id TEXT,
           preferred_lang TEXT NOT NULL DEFAULT 'OM',
           state_json TEXT,
           linked_at TEXT NOT NULL,
           updated_at TEXT NOT NULL
         )`,
      )
      .run();
    await db
      .prepare(
        `CREATE INDEX IF NOT EXISTS idx_telegram_links_section
           ON telegram_links (role, section_id)`,
      )
      .run();
    await db
      .prepare(
        `CREATE INDEX IF NOT EXISTS idx_telegram_links_record
           ON telegram_links (role, linked_record_id)`,
      )
      .run();
    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS telegram_chat_states (
           chat_id TEXT PRIMARY KEY,
           preferred_lang TEXT NOT NULL DEFAULT 'OM',
           state_json TEXT,
           updated_at TEXT NOT NULL
         )`,
      )
      .run();
    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS telegram_media_config (
           id INTEGER PRIMARY KEY CHECK (id = 1),
           welcome_sticker_id TEXT,
           success_animation_id TEXT,
           guide_video_r2_key TEXT,
           guide_video_file_id TEXT,
           updated_at TEXT NOT NULL
         )`,
      )
      .run();
    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS telegram_processed_updates (
           update_id INTEGER PRIMARY KEY,
           processed_at TEXT NOT NULL
         )`,
      )
      .run();
    telegramTablesReady = true;
  } catch {
    // Allow retry on next invocation
  }
}

export function normalizeTelegramLang(raw: unknown): TelegramLang {
  const s = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
  if (s === 'AM' || s === 'AMHARIC') return 'AM';
  if (s === 'EN' || s === 'ENGLISH') return 'EN';
  return 'OM';
}

function escapeHtml(raw: unknown): string {
  const str = typeof raw === 'string' ? raw : raw == null ? '' : String(raw);
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw) as T;
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function safeJsonStringArray(raw: string | null | undefined): string[] {
  const parsed = safeParseJson<unknown>(raw, []);
  return Array.isArray(parsed)
    ? parsed.filter((x): x is string => typeof x === 'string')
    : [];
}

async function callTelegramApi<T = unknown>(
  botToken: string,
  method: string,
  payload?: Record<string, unknown>,
): Promise<{ok: boolean; result?: T; description?: string; errorCode?: number}> {
  if (!botToken.trim()) {
    return {ok: false, description: 'Bot token missing'};
  }
  try {
    const res = await fetch(`https://api.telegram.org/bot${botToken.trim()}/${method}`, {
      method: payload ? 'POST' : 'GET',
      headers: payload ? {'Content-Type': 'application/json'} : undefined,
      body: payload ? JSON.stringify(payload) : undefined,
      signal: AbortSignal.timeout(8000),
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      result?: T;
      description?: string;
      error_code?: number;
    } | null;
    if (!res.ok || !data?.ok) {
      return {
        ok: false,
        description: data?.description || `HTTP ${res.status}`,
        errorCode: data?.error_code ?? res.status,
      };
    }
    return {ok: true, result: data.result};
  } catch (err) {
    return {
      ok: false,
      description: err instanceof Error ? err.message : 'Telegram API unreachable',
    };
  }
}

export async function sendTelegramMessageWithId(
  botToken: string,
  chatId: string,
  htmlText: string,
  inlineKeyboard?: InlineButton[][],
): Promise<{ok: boolean; messageId?: number}> {
  if (!botToken.trim() || !chatId.trim()) return {ok: false};
  const payload: Record<string, unknown> = {
    chat_id: chatId.trim(),
    text: htmlText.slice(0, 4090),
    parse_mode: 'HTML',
    disable_web_page_preview: true,
  };
  if (inlineKeyboard && inlineKeyboard.length > 0) {
    payload.reply_markup = {inline_keyboard: inlineKeyboard};
  }
  const res = await callTelegramApi<{message_id?: number}>(botToken, 'sendMessage', payload);
  return {
    ok: res.ok,
    messageId: typeof res.result?.message_id === 'number' ? res.result.message_id : undefined,
  };
}

export async function sendTelegramMessage(
  botToken: string,
  chatId: string,
  htmlText: string,
  inlineKeyboard?: InlineButton[][],
): Promise<boolean> {
  const res = await sendTelegramMessageWithId(botToken, chatId, htmlText, inlineKeyboard);
  return res.ok;
}

export async function sendPasswordResetTelegramLink(
  botToken: string,
  chatId: string,
  username: string,
  resetUrl: string,
  expiresInSec = 120,
): Promise<boolean> {
  const mins = Math.max(1, Math.round(expiresInSec / 60));
  const safeUser = escapeHtml(username);
  const text =
    `🔐 <b>Biftu Bari Password Reset Request</b>\n\n` +
    `Account: <code>${safeUser}</code>\n` +
    `Your Recovery PIN and registered phone number were verified.\n\n` +
    `⏱ This single-use link expires in <b>${mins} minutes</b>.\n` +
    `Open it in the <b>same browser</b> where you requested the reset and re-enter your Recovery PIN to set a new password.\n\n` +
    `If you did not request this reset, ignore this message — your account remains locked and safe.`;
  return await sendTelegramMessage(botToken, chatId, text, [
    [{text: '🔐 Reset Password Now', url: resetUrl}],
  ]);
}

export async function sendTelegramAudio(
  botToken: string,
  chatId: string,
  audioUrl: string,
  opts?: {
    title?: string;
    performer?: string;
    captionHtml?: string;
    durationSec?: number;
  },
): Promise<boolean> {
  const safeUrl = sanitizeSafeHttpUrl(audioUrl, false);
  if (!botToken.trim() || !chatId.trim() || !safeUrl) return false;
  const payload: Record<string, unknown> = {
    chat_id: chatId.trim(),
    audio: safeUrl,
  };
  if (opts?.title) payload.title = opts.title.slice(0, 120);
  if (opts?.performer) payload.performer = opts.performer.slice(0, 100);
  if (opts?.captionHtml) {
    payload.caption = opts.captionHtml.slice(0, 1020);
    payload.parse_mode = 'HTML';
  }
  if (typeof opts?.durationSec === 'number' && opts.durationSec > 0) {
    payload.duration = Math.min(3600, Math.round(opts.durationSec));
  }
  const res = await callTelegramApi(botToken, 'sendAudio', payload);
  return res.ok;
}

export async function editTelegramMessageCaption(
  botToken: string,
  chatId: string,
  messageId: number,
  captionHtml: string,
  inlineKeyboard?: InlineButton[][],
): Promise<{ok: boolean; notModified?: boolean; description?: string; errorCode?: number}> {
  if (!botToken.trim() || !chatId.trim() || !messageId) return {ok: false};
  if (captionHtml.length > 1020) {
    return {ok: false, description: 'Caption exceeds 1024 character limit'};
  }
  const payload: Record<string, unknown> = {
    chat_id: chatId.trim(),
    message_id: messageId,
    caption: captionHtml.slice(0, 1020),
    parse_mode: 'HTML',
    reply_markup: {
      inline_keyboard: inlineKeyboard && inlineKeyboard.length > 0 ? inlineKeyboard : [],
    },
  };
  const res = await callTelegramApi(botToken, 'editMessageCaption', payload);
  if (!res.ok) {
    const desc = (res.description || '').toLowerCase();
    if (desc.includes('message is not modified')) {
      return {ok: true, notModified: true};
    }
  }
  return {
    ok: res.ok,
    description: res.description,
    errorCode: res.errorCode,
  };
}

export async function editTelegramMessage(
  botToken: string,
  chatId: string,
  messageId: number,
  htmlText: string,
  inlineKeyboard?: InlineButton[][],
  isCaptionMessage?: boolean,
): Promise<{ok: boolean; notModified?: boolean; description?: string; errorCode?: number}> {
  if (!botToken.trim() || !chatId.trim() || !messageId) return {ok: false};
  if (isCaptionMessage === true) {
    return await editTelegramMessageCaption(
      botToken,
      chatId,
      messageId,
      htmlText,
      inlineKeyboard,
    );
  }
  const payload: Record<string, unknown> = {
    chat_id: chatId.trim(),
    message_id: messageId,
    text: htmlText.slice(0, 4090),
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    reply_markup: {
      inline_keyboard: inlineKeyboard && inlineKeyboard.length > 0 ? inlineKeyboard : [],
    },
  };
  const res = await callTelegramApi(botToken, 'editMessageText', payload);
  if (!res.ok) {
    const desc = (res.description || '').toLowerCase();
    if (desc.includes('message is not modified')) {
      return {ok: true, notModified: true};
    }
    if (desc.includes('there is no text in the message to edit') && htmlText.length <= 1020) {
      return await editTelegramMessageCaption(
        botToken,
        chatId,
        messageId,
        htmlText,
        inlineKeyboard,
      );
    }
  }
  return {
    ok: res.ok,
    description: res.description,
    errorCode: res.errorCode,
  };
}

async function deleteTelegramMessage(
  botToken: string,
  chatId: string,
  messageId?: number,
): Promise<void> {
  if (!botToken.trim() || !chatId.trim() || !messageId) return;
  try {
    await callTelegramApi(botToken, 'deleteMessage', {
      chat_id: chatId.trim(),
      message_id: messageId,
    });
  } catch {
    // Ignore Telegram delete permission quirks
  }
}

async function downloadTelegramFileToR2(
  botToken: string,
  env: Pick<TelegramBotEnv, 'MEDIA'>,
  fileId: string,
  r2Key: string,
  opts: {maxBytes: number; fallbackContentType: string; kind: string},
): Promise<{ok: true; r2Key: string; contentType: string; size: number} | {ok: false; reason: string}> {
  if (!botToken.trim() || !fileId.trim()) return {ok: false, reason: 'missing_file'};
  try {
    const getFileRes = await callTelegramApi<{file_path?: string; file_size?: number}>(
      botToken,
      'getFile',
      {file_id: fileId.trim()},
    );
    const filePath = getFileRes.result?.file_path;
    if (!getFileRes.ok || !filePath) {
      return {ok: false, reason: 'getfile_failed'};
    }
    const dlRes = await fetch(`https://api.telegram.org/file/bot${botToken.trim()}/${filePath}`, {
      signal: AbortSignal.timeout(15000),
    });
    if (!dlRes.ok) {
      return {ok: false, reason: 'download_failed'};
    }
    const bytes = new Uint8Array(await dlRes.arrayBuffer());
    if (bytes.byteLength === 0) return {ok: false, reason: 'empty'};
    if (bytes.byteLength > opts.maxBytes) return {ok: false, reason: 'too_large'};
    const ct = dlRes.headers.get('content-type')?.split(';')[0]?.trim() || opts.fallbackContentType;
    const contentType = ct && ct !== 'application/octet-stream' ? ct : opts.fallbackContentType;
    await env.MEDIA.put(r2Key, bytes, {
      httpMetadata: {
        contentType,
        cacheControl: 'public, max-age=3600',
      },
      customMetadata: {
        kind: opts.kind,
        source: 'telegram-admin',
        uploadedAt: new Date().toISOString(),
      },
    });
    return {ok: true, r2Key, contentType, size: bytes.byteLength};
  } catch {
    return {ok: false, reason: 'exception'};
  }
}

async function answerCallbackQuery(
  botToken: string,
  callbackQueryId?: string,
  text?: string,
): Promise<void> {
  if (!botToken.trim() || !callbackQueryId) return;
  await callTelegramApi(botToken, 'answerCallbackQuery', {
    callback_query_id: callbackQueryId,
    ...(text ? {text: text.slice(0, 180)} : {}),
  });
}

async function callTelegramFormApi<T = unknown>(
  botToken: string,
  method: string,
  formData: FormData,
  timeoutMs = 6000,
): Promise<{ok: boolean; result?: T; description?: string; errorCode?: number}> {
  if (!botToken.trim()) {
    return {ok: false, description: 'Bot token missing'};
  }
  try {
    const res = await fetch(`https://api.telegram.org/bot${botToken.trim()}/${method}`, {
      method: 'POST',
      body: formData,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      result?: T;
      description?: string;
      error_code?: number;
    } | null;
    if (!res.ok || !data?.ok) {
      return {
        ok: false,
        description: data?.description || `HTTP ${res.status}`,
        errorCode: data?.error_code ?? res.status,
      };
    }
    return {ok: true, result: data.result};
  } catch (err) {
    return {
      ok: false,
      description: err instanceof Error ? err.message : 'Telegram media request timed out',
    };
  }
}

function toBlobPart(data: ArrayBuffer | Uint8Array): ArrayBuffer {
  if (data instanceof ArrayBuffer) return data;
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  return copy.buffer;
}

export async function sendTelegramPhotoBytes(
  botToken: string,
  chatId: string,
  bytes: ArrayBuffer | Uint8Array,
  contentType: string,
  captionHtml?: string,
  inlineKeyboard?: InlineButton[][],
): Promise<{ok: boolean; messageId?: number}> {
  if (!botToken.trim() || !chatId.trim()) return {ok: false};
  try {
    const ext = contentType.includes('png') ? 'png' : contentType.includes('webp') ? 'webp' : 'jpg';
    const form = new FormData();
    form.set('chat_id', chatId.trim());
    form.set('photo', new Blob([toBlobPart(bytes)], {type: contentType || 'image/jpeg'}), `portrait.${ext}`);
    if (captionHtml) {
      form.set('caption', captionHtml.slice(0, 1020));
      form.set('parse_mode', 'HTML');
    }
    if (inlineKeyboard && inlineKeyboard.length > 0) {
      form.set('reply_markup', JSON.stringify({inline_keyboard: inlineKeyboard}));
    }
    const res = await callTelegramFormApi<{message_id?: number}>(botToken, 'sendPhoto', form, 6000);
    return {
      ok: res.ok,
      messageId: typeof res.result?.message_id === 'number' ? res.result.message_id : undefined,
    };
  } catch {
    return {ok: false};
  }
}

export async function sendTelegramDocumentBytes(
  botToken: string,
  chatId: string,
  bytes: ArrayBuffer | Uint8Array,
  filename: string,
  contentType: string,
  captionHtml?: string,
  inlineKeyboard?: InlineButton[][],
): Promise<{ok: boolean; messageId?: number}> {
  if (!botToken.trim() || !chatId.trim()) return {ok: false};
  try {
    const form = new FormData();
    form.set('chat_id', chatId.trim());
    form.set(
      'document',
      new Blob([toBlobPart(bytes)], {type: contentType || 'application/pdf'}),
      filename || 'Biftu-Bari-ID.pdf',
    );
    if (captionHtml) {
      form.set('caption', captionHtml.slice(0, 1020));
      form.set('parse_mode', 'HTML');
    }
    if (inlineKeyboard && inlineKeyboard.length > 0) {
      form.set('reply_markup', JSON.stringify({inline_keyboard: inlineKeyboard}));
    }
    const res = await callTelegramFormApi<{message_id?: number}>(botToken, 'sendDocument', form, 12000);
    return {
      ok: res.ok,
      messageId: typeof res.result?.message_id === 'number' ? res.result.message_id : undefined,
    };
  } catch {
    return {ok: false};
  }
}

type BinaryMediaInput = {
  bytes: ArrayBuffer | Uint8Array;
  contentType: string;
  filename?: string;
};

export async function sendTelegramAnimation(
  botToken: string,
  chatId: string,
  animation: string | BinaryMediaInput,
  captionHtml?: string,
  inlineKeyboard?: InlineButton[][],
  disableNotification?: boolean,
): Promise<{ok: boolean; messageId?: number; fileId?: string}> {
  if (!botToken.trim() || !chatId.trim()) return {ok: false};
  try {
    type AnimApiResult = {
      message_id?: number;
      animation?: {file_id?: string};
      video?: {file_id?: string};
      document?: {file_id?: string};
    };
    const extractFileId = (r?: AnimApiResult): string | undefined =>
      r?.animation?.file_id || r?.video?.file_id || r?.document?.file_id || undefined;

    if (typeof animation === 'string') {
      const ref = animation.trim();
      if (!ref) return {ok: false};
      const payload: Record<string, unknown> = {
        chat_id: chatId.trim(),
        animation: ref,
      };
      if (captionHtml) {
        payload.caption = captionHtml.slice(0, 1020);
        payload.parse_mode = 'HTML';
      }
      if (inlineKeyboard && inlineKeyboard.length > 0) {
        payload.reply_markup = {inline_keyboard: inlineKeyboard};
      }
      if (disableNotification) {
        payload.disable_notification = true;
      }
      const res = await callTelegramApi<AnimApiResult>(botToken, 'sendAnimation', payload);
      return {
        ok: res.ok,
        messageId: typeof res.result?.message_id === 'number' ? res.result.message_id : undefined,
        fileId: extractFileId(res.result),
      };
    }
    const form = new FormData();
    form.set('chat_id', chatId.trim());
    const ext = animation.contentType.includes('mp4') ? 'mp4' : 'gif';
    form.set(
      'animation',
      new Blob([toBlobPart(animation.bytes)], {type: animation.contentType || 'image/gif'}),
      animation.filename || `guide.${ext}`,
    );
    if (captionHtml) {
      form.set('caption', captionHtml.slice(0, 1020));
      form.set('parse_mode', 'HTML');
    }
    if (inlineKeyboard && inlineKeyboard.length > 0) {
      form.set('reply_markup', JSON.stringify({inline_keyboard: inlineKeyboard}));
    }
    if (disableNotification) {
      form.set('disable_notification', 'true');
    }
    const res = await callTelegramFormApi<AnimApiResult>(
      botToken,
      'sendAnimation',
      form,
      6000,
    );
    return {
      ok: res.ok,
      messageId: typeof res.result?.message_id === 'number' ? res.result.message_id : undefined,
      fileId: extractFileId(res.result),
    };
  } catch {
    return {ok: false};
  }
}

export async function sendTelegramSticker(
  botToken: string,
  chatId: string,
  sticker: string | BinaryMediaInput,
  disableNotification?: boolean,
): Promise<{ok: boolean; messageId?: number; fileId?: string}> {
  if (!botToken.trim() || !chatId.trim()) return {ok: false};
  try {
    type StickerApiResult = {
      message_id?: number;
      sticker?: {file_id?: string};
      document?: {file_id?: string};
    };
    const extractFileId = (r?: StickerApiResult): string | undefined =>
      r?.sticker?.file_id || r?.document?.file_id || undefined;

    if (typeof sticker === 'string') {
      const ref = sticker.trim();
      if (!ref) return {ok: false};
      const res = await callTelegramApi<StickerApiResult>(botToken, 'sendSticker', {
        chat_id: chatId.trim(),
        sticker: ref,
        ...(disableNotification ? {disable_notification: true} : {}),
      });
      return {
        ok: res.ok,
        messageId: typeof res.result?.message_id === 'number' ? res.result.message_id : undefined,
        fileId: extractFileId(res.result) || (res.ok ? ref : undefined),
      };
    }
    const form = new FormData();
    form.set('chat_id', chatId.trim());
    const ext = sticker.contentType.includes('tgsticker') || sticker.filename?.endsWith('.tgs')
      ? 'tgs'
      : 'webp';
    form.set(
      'sticker',
      new Blob([toBlobPart(sticker.bytes)], {type: sticker.contentType || 'image/webp'}),
      sticker.filename || `sticker.${ext}`,
    );
    if (disableNotification) {
      form.set('disable_notification', 'true');
    }
    const res = await callTelegramFormApi<StickerApiResult>(
      botToken,
      'sendSticker',
      form,
      6000,
    );
    return {
      ok: res.ok,
      messageId: typeof res.result?.message_id === 'number' ? res.result.message_id : undefined,
      fileId: extractFileId(res.result),
    };
  } catch {
    return {ok: false};
  }
}

export async function sendTelegramVideo(
  botToken: string,
  chatId: string,
  video: string | BinaryMediaInput,
  captionHtml?: string,
  inlineKeyboard?: InlineButton[][],
): Promise<{ok: boolean; messageId?: number}> {
  if (!botToken.trim() || !chatId.trim()) return {ok: false};
  try {
    if (typeof video === 'string') {
      const ref = video.trim();
      if (!ref) return {ok: false};
      const payload: Record<string, unknown> = {
        chat_id: chatId.trim(),
        video: ref,
        supports_streaming: true,
      };
      if (captionHtml) {
        payload.caption = captionHtml.slice(0, 1020);
        payload.parse_mode = 'HTML';
      }
      if (inlineKeyboard && inlineKeyboard.length > 0) {
        payload.reply_markup = {inline_keyboard: inlineKeyboard};
      }
      const res = await callTelegramApi<{message_id?: number}>(botToken, 'sendVideo', payload);
      return {
        ok: res.ok,
        messageId: typeof res.result?.message_id === 'number' ? res.result.message_id : undefined,
      };
    }
    const form = new FormData();
    form.set('chat_id', chatId.trim());
    form.set('supports_streaming', 'true');
    form.set(
      'video',
      new Blob([toBlobPart(video.bytes)], {type: video.contentType || 'video/mp4'}),
      video.filename || 'guide.mp4',
    );
    if (captionHtml) {
      form.set('caption', captionHtml.slice(0, 1020));
      form.set('parse_mode', 'HTML');
    }
    if (inlineKeyboard && inlineKeyboard.length > 0) {
      form.set('reply_markup', JSON.stringify({inline_keyboard: inlineKeyboard}));
    }
    const res = await callTelegramFormApi<{message_id?: number}>(botToken, 'sendVideo', form, 6000);
    return {
      ok: res.ok,
      messageId: typeof res.result?.message_id === 'number' ? res.result.message_id : undefined,
    };
  } catch {
    return {ok: false};
  }
}

export async function saveLogoAnimationConfigToD1(
  db: D1Database,
  patch: {
    logoAnimationR2Key?: string | null;
    logoAnimationFileId?: string | null;
    celebrationStickerId?: string | null;
    celebrationStickerR2Key?: string | null;
  },
): Promise<void> {
  await ensureTelegramTables(db);
  const now = new Date().toISOString();
  const existingRow = await db
    .prepare(`SELECT state_json FROM telegram_chat_states WHERE chat_id = ? LIMIT 1`)
    .bind(BOT_LOGO_MEDIA_STATE_KEY)
    .first<{state_json: string | null}>()
    .catch(() => null);
  const prev = safeParseJson<{
    logoAnimationR2Key?: string;
    logoAnimationFileId?: string;
    celebrationStickerId?: string;
    celebrationStickerR2Key?: string;
  }>(existingRow?.state_json, {});
  const next: {
    logoAnimationR2Key?: string;
    logoAnimationFileId?: string;
    celebrationStickerId?: string;
    celebrationStickerR2Key?: string;
  } = {
    ...(prev.logoAnimationR2Key ? {logoAnimationR2Key: prev.logoAnimationR2Key} : {}),
    ...(prev.logoAnimationFileId ? {logoAnimationFileId: prev.logoAnimationFileId} : {}),
    ...(prev.celebrationStickerId ? {celebrationStickerId: prev.celebrationStickerId} : {}),
    ...(prev.celebrationStickerR2Key
      ? {celebrationStickerR2Key: prev.celebrationStickerR2Key}
      : {}),
  };
  if (patch.logoAnimationR2Key !== undefined) {
    if (patch.logoAnimationR2Key) {
      next.logoAnimationR2Key = patch.logoAnimationR2Key.trim();
    } else {
      delete next.logoAnimationR2Key;
    }
  }
  if (patch.logoAnimationFileId !== undefined) {
    if (patch.logoAnimationFileId) {
      next.logoAnimationFileId = patch.logoAnimationFileId.trim();
    } else {
      delete next.logoAnimationFileId;
    }
  }
  if (patch.celebrationStickerId !== undefined) {
    if (patch.celebrationStickerId) {
      next.celebrationStickerId = patch.celebrationStickerId.trim();
    } else {
      delete next.celebrationStickerId;
    }
  }
  if (patch.celebrationStickerR2Key !== undefined) {
    if (patch.celebrationStickerR2Key) {
      next.celebrationStickerR2Key = patch.celebrationStickerR2Key.trim();
    } else {
      delete next.celebrationStickerR2Key;
    }
  }

  await db
    .prepare(
      `INSERT INTO telegram_chat_states (chat_id, preferred_lang, state_json, updated_at)
       VALUES (?, 'OM', ?, ?)
       ON CONFLICT (chat_id) DO UPDATE SET
         state_json = excluded.state_json,
         updated_at = excluded.updated_at`,
    )
    .bind(BOT_LOGO_MEDIA_STATE_KEY, JSON.stringify(next), now)
    .run();

  try {
    const settingsRow = await db
      .prepare(
        `SELECT record_id, payload_json
         FROM sync_records
         WHERE collection = 'settings' AND deleted_at IS NULL
         ORDER BY updated_at DESC
         LIMIT 1`,
      )
      .first<{record_id: string; payload_json: string}>();
    if (settingsRow?.record_id && settingsRow.payload_json) {
      const parsed = safeParseJson<Record<string, unknown>>(settingsRow.payload_json, {});
      if (patch.logoAnimationR2Key !== undefined) {
        parsed.telegramLogoAnimationR2Key = patch.logoAnimationR2Key || '';
      }
      if (patch.logoAnimationFileId !== undefined) {
        parsed.telegramLogoAnimationFileId = patch.logoAnimationFileId || '';
      }
      if (patch.celebrationStickerId !== undefined) {
        parsed.telegramCelebrationStickerId = patch.celebrationStickerId || '';
      }
      await db
        .prepare(
          `UPDATE sync_records SET payload_json = ?, updated_at = ? WHERE collection = 'settings' AND record_id = ?`,
        )
        .bind(JSON.stringify(parsed), now, settingsRow.record_id)
        .run();
    }
  } catch {
    // Settings row optional until first full sync
  }
}

export async function primeTelegramCelebrationStickerFileId(
  env: TelegramBotEnv,
  bytes: ArrayBuffer | Uint8Array,
  contentType: string,
  filename?: string,
): Promise<{fileId?: string; attempted: boolean}> {
  const botToken = env.TELEGRAM_BOT_TOKEN?.trim() || '';
  const adminChat = env.TELEGRAM_ADMIN_CHAT_ID?.trim() || '';
  if (!botToken || !adminChat) {
    return {attempted: false};
  }
  try {
    const res = await sendTelegramSticker(
      botToken,
      adminChat,
      {bytes, contentType, filename},
      true,
    );
    if (res.ok && res.fileId) {
      await saveLogoAnimationConfigToD1(env.DB, {
        celebrationStickerR2Key: 'branding/celebration-sticker',
        celebrationStickerId: res.fileId,
      });
      return {attempted: true, fileId: res.fileId};
    }
    return {attempted: true};
  } catch {
    return {attempted: true};
  }
}

export async function primeTelegramLogoAnimationFileId(
  env: TelegramBotEnv,
  bytes: ArrayBuffer | Uint8Array,
  contentType: string,
): Promise<{fileId?: string; attempted: boolean}> {
  const botToken = env.TELEGRAM_BOT_TOKEN?.trim() || '';
  const adminChat = env.TELEGRAM_ADMIN_CHAT_ID?.trim() || '';
  if (!botToken || !adminChat) {
    return {attempted: false};
  }
  try {
    const ext = contentType.includes('gif') ? 'gif' : 'mp4';
    const res = await sendTelegramAnimation(
      botToken,
      adminChat,
      {bytes, contentType, filename: `biftu-bari-logo.${ext}`},
      '✅ <b>Animated /start logo cached</b> for <code>@BiftuBariSchoolBot</code>.',
      undefined,
      true,
    );
    if (res.ok && res.fileId) {
      await saveLogoAnimationConfigToD1(env.DB, {
        logoAnimationR2Key: 'branding/biftu-bari-logo.mp4',
        logoAnimationFileId: res.fileId,
      });
      return {attempted: true, fileId: res.fileId};
    }
    return {attempted: true};
  } catch {
    return {attempted: true};
  }
}

export async function readTelegramRichMediaSettings(
  env: Pick<TelegramBotEnv, 'DB' | 'MEDIA'>,
): Promise<TelegramRichMediaConfig> {
  await ensureTelegramTables(env.DB);
  let welcomeStickerId = '';
  let successAnimationId = '';
  let celebrationStickerId = '';
  let celebrationStickerR2Key = '';
  let guideVideoR2Key = '';
  let guideVideoFileId = '';
  let logoAnimationR2Key = '';
  let logoAnimationFileId = '';

  try {
    const [configRow, logoStateRow, settingsRow] = await Promise.all([
      env.DB.prepare(
        `SELECT welcome_sticker_id, success_animation_id, guide_video_r2_key, guide_video_file_id
         FROM telegram_media_config
         WHERE id = 1
         LIMIT 1`,
      ).first<{
        welcome_sticker_id: string | null;
        success_animation_id: string | null;
        guide_video_r2_key: string | null;
        guide_video_file_id: string | null;
      }>(),
      env.DB.prepare(`SELECT state_json FROM telegram_chat_states WHERE chat_id = ? LIMIT 1`)
        .bind(BOT_LOGO_MEDIA_STATE_KEY)
        .first<{state_json: string | null}>(),
      env.DB.prepare(
        `SELECT payload_json
         FROM sync_records
         WHERE collection = 'settings' AND deleted_at IS NULL
         ORDER BY updated_at DESC
         LIMIT 1`,
      ).first<{payload_json: string}>(),
    ]);

    if (configRow) {
      welcomeStickerId = (configRow.welcome_sticker_id || '').trim();
      successAnimationId = (configRow.success_animation_id || '').trim();
      guideVideoR2Key = (configRow.guide_video_r2_key || '').trim();
      guideVideoFileId = (configRow.guide_video_file_id || '').trim();
    }

    if (logoStateRow?.state_json) {
      const parsedLogo = safeParseJson<{
        logoAnimationR2Key?: string;
        logoAnimationFileId?: string;
        celebrationStickerId?: string;
        celebrationStickerR2Key?: string;
      }>(logoStateRow.state_json, {});
      if (typeof parsedLogo.logoAnimationR2Key === 'string') {
        logoAnimationR2Key = parsedLogo.logoAnimationR2Key.trim();
      }
      if (typeof parsedLogo.logoAnimationFileId === 'string') {
        logoAnimationFileId = parsedLogo.logoAnimationFileId.trim();
      }
      if (typeof parsedLogo.celebrationStickerId === 'string') {
        celebrationStickerId = parsedLogo.celebrationStickerId.trim();
      }
      if (typeof parsedLogo.celebrationStickerR2Key === 'string') {
        celebrationStickerR2Key = parsedLogo.celebrationStickerR2Key.trim();
      }
    }

    if (settingsRow?.payload_json) {
      const parsed = safeParseJson<Record<string, unknown>>(settingsRow.payload_json, {});
      if (!welcomeStickerId && typeof parsed.telegramWelcomeStickerId === 'string') {
        welcomeStickerId = parsed.telegramWelcomeStickerId.trim();
      }
      if (!successAnimationId && typeof parsed.telegramSuccessAnimationId === 'string') {
        successAnimationId = parsed.telegramSuccessAnimationId.trim();
      }
      if (!celebrationStickerId && typeof parsed.telegramCelebrationStickerId === 'string') {
        celebrationStickerId = parsed.telegramCelebrationStickerId.trim();
      }
      if (!guideVideoR2Key && typeof parsed.telegramGuideVideoR2Key === 'string') {
        guideVideoR2Key = parsed.telegramGuideVideoR2Key.trim();
      }
      if (!guideVideoFileId && typeof parsed.telegramGuideVideoFileId === 'string') {
        guideVideoFileId = parsed.telegramGuideVideoFileId.trim();
      }
      if (!logoAnimationR2Key && typeof parsed.telegramLogoAnimationR2Key === 'string') {
        logoAnimationR2Key = parsed.telegramLogoAnimationR2Key.trim();
      }
      if (!logoAnimationFileId && typeof parsed.telegramLogoAnimationFileId === 'string') {
        logoAnimationFileId = parsed.telegramLogoAnimationFileId.trim();
      }
    }
  } catch {
    // Non-blocking D1 lookup fallback
  }

  let guideMediaSize: number | undefined;
  let guideMediaContentType: string | undefined;
  try {
    const keyToHead = guideVideoR2Key || 'branding/telegramGuideMedia';
    const head =
      (await env.MEDIA.head(keyToHead)) ??
      (keyToHead.startsWith('media/') ? null : await env.MEDIA.head(`media/${keyToHead}`));
    if (head) {
      guideMediaSize = head.size;
      guideMediaContentType = head.httpMetadata?.contentType;
      if (!guideVideoR2Key && !guideVideoFileId) {
        guideVideoR2Key = keyToHead;
      }
    }
  } catch {
    // Ignore R2 head probe failures
  }

  let logoAnimationSize: number | undefined;
  let logoAnimationContentType: string | undefined;
  try {
    const logoKeyToHead = logoAnimationR2Key || 'branding/biftu-bari-logo.mp4';
    const logoHead =
      (await env.MEDIA.head(logoKeyToHead)) ??
      (logoKeyToHead.startsWith('media/') ? null : await env.MEDIA.head(`media/${logoKeyToHead}`));
    if (logoHead) {
      logoAnimationSize = logoHead.size;
      logoAnimationContentType = logoHead.httpMetadata?.contentType;
      if (!logoAnimationR2Key) {
        logoAnimationR2Key = logoKeyToHead;
      }
    }
  } catch {
    // Ignore R2 head probe failures
  }

  let celebrationStickerSize: number | undefined;
  let celebrationStickerContentType: string | undefined;
  try {
    const stickerKeyToHead = celebrationStickerR2Key || 'branding/celebration-sticker';
    const stickerHead =
      (await env.MEDIA.head(stickerKeyToHead)) ??
      (stickerKeyToHead.startsWith('media/')
        ? null
        : await env.MEDIA.head(`media/${stickerKeyToHead}`));
    if (stickerHead) {
      celebrationStickerSize = stickerHead.size;
      celebrationStickerContentType = stickerHead.httpMetadata?.contentType;
      if (!celebrationStickerR2Key) {
        celebrationStickerR2Key = stickerKeyToHead;
      }
    }
  } catch {
    // Ignore R2 head probe failures
  }

  return {
    ...(welcomeStickerId ? {welcomeStickerId} : {}),
    ...(successAnimationId ? {successAnimationId} : {}),
    ...(celebrationStickerId ? {celebrationStickerId} : {}),
    ...(celebrationStickerR2Key ? {celebrationStickerR2Key} : {}),
    ...(celebrationStickerSize !== undefined ? {celebrationStickerSize} : {}),
    ...(celebrationStickerContentType ? {celebrationStickerContentType} : {}),
    ...(guideVideoR2Key ? {guideVideoR2Key} : {}),
    ...(guideVideoFileId ? {guideVideoFileId} : {}),
    ...(guideMediaSize !== undefined ? {guideMediaSize} : {}),
    ...(guideMediaContentType ? {guideMediaContentType} : {}),
    ...(logoAnimationR2Key ? {logoAnimationR2Key} : {}),
    ...(logoAnimationFileId ? {logoAnimationFileId} : {}),
    ...(logoAnimationSize !== undefined ? {logoAnimationSize} : {}),
    ...(logoAnimationContentType ? {logoAnimationContentType} : {}),
  };
}

async function sendWelcomeStickerMedia(
  botToken: string,
  chatId: string,
  env: TelegramBotEnv,
): Promise<void> {
  try {
    const media = await readTelegramRichMediaSettings(env);
    if (!media.welcomeStickerId) return;
    await sendTelegramSticker(botToken, chatId, media.welcomeStickerId);
  } catch {
    // Non-blocking visual greeting
  }
}

async function sendAnimatedStartCard(
  botToken: string,
  chatId: string,
  env: TelegramBotEnv,
  captionHtml: string,
  inlineKeyboard: InlineButton[][],
): Promise<{ok: boolean; messageId?: number}> {
  try {
    const media = await readTelegramRichMediaSettings(env);
    if (media.logoAnimationFileId) {
      const sentById = await sendTelegramAnimation(
        botToken,
        chatId,
        media.logoAnimationFileId,
        captionHtml,
        inlineKeyboard,
      );
      if (sentById.ok && sentById.messageId) {
        return {ok: true, messageId: sentById.messageId};
      }
    }

    const r2Key = media.logoAnimationR2Key || 'branding/biftu-bari-logo.mp4';
    const obj =
      (await env.MEDIA.get(r2Key)) ??
      (r2Key.startsWith('media/') ? null : await env.MEDIA.get(`media/${r2Key}`));
    if (!obj) {
      return {ok: false};
    }
    const bytes = await obj.arrayBuffer();
    if (bytes.byteLength === 0) {
      return {ok: false};
    }
    const contentType = obj.httpMetadata?.contentType || 'video/mp4';
    const ext = contentType.includes('gif') ? 'gif' : 'mp4';
    const sentByR2 = await sendTelegramAnimation(
      botToken,
      chatId,
      {bytes, contentType, filename: `biftu-bari-logo.${ext}`},
      captionHtml,
      inlineKeyboard,
    );
    if (sentByR2.ok && sentByR2.fileId) {
      await saveLogoAnimationConfigToD1(env.DB, {
        logoAnimationR2Key: r2Key,
        logoAnimationFileId: sentByR2.fileId,
      }).catch(() => {});
    }
    return sentByR2.ok && sentByR2.messageId
      ? {ok: true, messageId: sentByR2.messageId}
      : {ok: false};
  } catch {
    return {ok: false};
  }
}

export async function readTelegramSectionMediaMap(
  db: D1Database,
): Promise<Partial<Record<TelegramCardSlot, TelegramSectionMediaEntry>>> {
  await ensureTelegramTables(db);
  try {
    const row = await db
      .prepare(`SELECT state_json FROM telegram_chat_states WHERE chat_id = ? LIMIT 1`)
      .bind(BOT_SECTION_MEDIA_STATE_KEY)
      .first<{state_json: string | null}>();
    if (!row?.state_json) return {};
    const parsed = safeParseJson<Record<string, unknown>>(row.state_json, {});
    const out: Partial<Record<TelegramCardSlot, TelegramSectionMediaEntry>> = {};
    for (const slot of TELEGRAM_CARD_SLOTS) {
      const raw = parsed[slot];
      if (!raw || typeof raw !== 'object') continue;
      const obj = raw as Record<string, unknown>;
      out[slot] = {
        source: obj.source === 'custom' ? 'custom' : 'auto',
        mediaType: obj.mediaType === 'animation' ? 'animation' : 'photo',
        ...(typeof obj.fileId === 'string' && obj.fileId.trim() ? {fileId: obj.fileId.trim()} : {}),
        ...(typeof obj.r2Key === 'string' && obj.r2Key.trim() ? {r2Key: obj.r2Key.trim()} : {}),
        ...(typeof obj.contentType === 'string' && obj.contentType.trim()
          ? {contentType: obj.contentType.trim()}
          : {}),
        ...(typeof obj.size === 'number' && Number.isFinite(obj.size) ? {size: obj.size} : {}),
        ...(typeof obj.updatedAt === 'string' && obj.updatedAt.trim()
          ? {updatedAt: obj.updatedAt.trim()}
          : {}),
      };
    }
    return out;
  } catch {
    return {};
  }
}

export async function buildFullTelegramSectionMediaStatus(
  db: D1Database,
): Promise<Record<TelegramCardSlot, TelegramSectionMediaEntry>> {
  const existing = await readTelegramSectionMediaMap(db);
  const full = {} as Record<TelegramCardSlot, TelegramSectionMediaEntry>;
  for (const slot of TELEGRAM_CARD_SLOTS) {
    full[slot] = existing[slot] ?? {
      source: 'auto',
      mediaType: 'photo',
      r2Key: `branding/telegram-auto/${slot}.png`,
    };
  }
  return full;
}

async function persistTelegramSectionMediaMap(
  db: D1Database,
  map: Partial<Record<TelegramCardSlot, TelegramSectionMediaEntry>>,
): Promise<void> {
  const now = new Date().toISOString();
  const json = JSON.stringify(map);
  await db
    .prepare(
      `INSERT INTO telegram_chat_states (chat_id, preferred_lang, state_json, updated_at)
       VALUES (?, 'OM', ?, ?)
       ON CONFLICT (chat_id) DO UPDATE SET
         state_json = excluded.state_json,
         updated_at = excluded.updated_at`,
    )
    .bind(BOT_SECTION_MEDIA_STATE_KEY, json, now)
    .run();

  try {
    const settingsRow = await db
      .prepare(
        `SELECT record_id, payload_json
         FROM sync_records
         WHERE collection = 'settings' AND deleted_at IS NULL
         ORDER BY updated_at DESC
         LIMIT 1`,
      )
      .first<{record_id: string; payload_json: string}>();
    if (settingsRow?.record_id && settingsRow.payload_json) {
      const parsed = safeParseJson<Record<string, unknown>>(settingsRow.payload_json, {});
      parsed.telegramSectionMedia = map;
      await db
        .prepare(
          `UPDATE sync_records SET payload_json = ?, updated_at = ? WHERE collection = 'settings' AND record_id = ?`,
        )
        .bind(JSON.stringify(parsed), now, settingsRow.record_id)
        .run();
    }
  } catch {
    // Settings row optional until first full sync
  }
}

export async function saveTelegramSectionMediaEntry(
  db: D1Database,
  slot: TelegramCardSlot,
  entry: TelegramSectionMediaEntry,
): Promise<void> {
  await ensureTelegramTables(db);
  const current = await readTelegramSectionMediaMap(db);
  current[slot] = {
    source: entry.source,
    mediaType: entry.mediaType,
    ...(entry.fileId ? {fileId: entry.fileId.trim()} : {}),
    ...(entry.r2Key ? {r2Key: entry.r2Key.trim()} : {}),
    ...(entry.contentType ? {contentType: entry.contentType.trim()} : {}),
    ...(typeof entry.size === 'number' ? {size: entry.size} : {}),
    updatedAt: entry.updatedAt || new Date().toISOString(),
  };
  await persistTelegramSectionMediaMap(db, current);
}

export async function resetTelegramSectionMediaSlot(
  db: D1Database,
  r2: R2Bucket,
  slot: TelegramCardSlot,
): Promise<void> {
  await ensureTelegramTables(db);
  const customKey = `branding/telegram-custom/${slot}`;
  await r2.delete(customKey).catch(() => {});
  await r2.delete(`media/${customKey}`).catch(() => {});
  const current = await readTelegramSectionMediaMap(db);
  delete current[slot];
  await persistTelegramSectionMediaMap(db, current);
}

export async function getOrGenerateAutoCardBytes(
  env: Pick<TelegramBotEnv, 'MEDIA'>,
  slot: TelegramCardSlot,
): Promise<Uint8Array> {
  const autoKey = `branding/telegram-auto/${slot}.png`;
  try {
    const cached = await env.MEDIA.get(autoKey);
    if (cached) {
      const ab = await cached.arrayBuffer();
      if (ab.byteLength > 0) return new Uint8Array(ab);
    }
  } catch {
    // Fall through to fresh render
  }
  const png = await renderTelegramCardPng(slot);
  try {
    await env.MEDIA.put(autoKey, png, {
      httpMetadata: {
        contentType: 'image/png',
        cacheControl: 'public, max-age=86400',
      },
      customMetadata: {
        slot,
        source: 'auto',
      },
    });
  } catch {
    // R2 cache optional; still return rendered bytes
  }
  return png;
}

export async function primeTelegramSectionCardFileId(
  env: TelegramBotEnv,
  slot: TelegramCardSlot,
  bytes: ArrayBuffer | Uint8Array,
  contentType: string,
  mediaType: 'photo' | 'animation',
  filename?: string,
): Promise<{fileId?: string; attempted: boolean}> {
  const botToken = env.TELEGRAM_BOT_TOKEN?.trim() || '';
  const adminChat = env.TELEGRAM_ADMIN_CHAT_ID?.trim() || '';
  if (!botToken || !adminChat) return {attempted: false};
  try {
    const meta = TELEGRAM_CARD_META[slot];
    const caption = `✅ <b>Card updated:</b> <code>${escapeHtml(slot)}</code> — ${escapeHtml(meta.title)}`;
    let fileId: string | undefined;
    if (mediaType === 'animation') {
      const res = await sendTelegramAnimation(
        botToken,
        adminChat,
        {bytes, contentType, filename: filename || `${slot}.mp4`},
        caption,
        undefined,
        true,
      );
      if (res.ok && res.fileId) fileId = res.fileId;
    } else {
      const ext = contentType.includes('webp')
        ? 'webp'
        : contentType.includes('jpeg') || contentType.includes('jpg')
          ? 'jpg'
          : 'png';
      const form = new FormData();
      form.set('chat_id', adminChat);
      form.set(
        'photo',
        new Blob([toBlobPart(bytes)], {type: contentType || 'image/png'}),
        filename || `${slot}.${ext}`,
      );
      form.set('caption', caption);
      form.set('parse_mode', 'HTML');
      form.set('disable_notification', 'true');
      const res = await callTelegramFormApi<{
        message_id?: number;
        photo?: Array<{file_id?: string}>;
      }>(botToken, 'sendPhoto', form, 6000);
      if (res.ok && Array.isArray(res.result?.photo) && res.result!.photo.length > 0) {
        fileId = res.result!.photo[res.result!.photo.length - 1]?.file_id;
      }
    }
    if (fileId) {
      await saveTelegramSectionMediaEntry(env.DB, slot, {
        source: 'custom',
        mediaType,
        fileId,
        r2Key: `branding/telegram-custom/${slot}`,
        contentType,
        size: bytes.byteLength,
        updatedAt: new Date().toISOString(),
      });
      return {attempted: true, fileId};
    }
    return {attempted: true};
  } catch {
    return {attempted: true};
  }
}

type TelegramMediaApiResult = {
  message_id?: number;
  photo?: Array<{file_id?: string}>;
  animation?: {file_id?: string};
  video?: {file_id?: string};
  document?: {file_id?: string};
};

function extractReturnedMediaFileId(
  r: TelegramMediaApiResult | undefined,
  mediaType: 'photo' | 'animation',
): string | undefined {
  if (!r) return undefined;
  if (mediaType === 'animation') {
    return r.animation?.file_id || r.video?.file_id || r.document?.file_id || undefined;
  }
  if (Array.isArray(r.photo) && r.photo.length > 0) {
    return r.photo[r.photo.length - 1]?.file_id || undefined;
  }
  return r.document?.file_id || undefined;
}

function buildCompactCardHeader(slot: TelegramCardSlot): string {
  const m = TELEGRAM_CARD_META[slot];
  return `✦ <b>${escapeHtml(m.title)}</b> • <i>${escapeHtml(m.badge)}</i>\n<code>${escapeHtml(m.subtitle)}</code>`;
}

export async function renderBotCard(
  botToken: string,
  chatId: string,
  env: Pick<TelegramBotEnv, 'DB' | 'MEDIA'>,
  slotKey: TelegramCardSlot,
  htmlCaption: string,
  inlineKeyboard?: InlineButton[][],
  targetMessageId?: number,
  opts?: {allowLongSplit?: boolean; isCaptionMessage?: boolean; headerCaption?: string},
): Promise<{
  ok: boolean;
  messageId?: number;
  secondaryMessageId?: number;
  mediaType?: 'photo' | 'animation';
  isCaptionMessage?: boolean;
}> {
  if (!botToken.trim() || !chatId.trim()) return {ok: false};

  const shouldSplitLong = htmlCaption.length > 1020 && Boolean(opts?.allowLongSplit);
  const cardCaption =
    htmlCaption.length > 1020
      ? (opts?.headerCaption || buildCompactCardHeader(slotKey)).slice(0, 1020)
      : htmlCaption;
  const cardKeyboard = shouldSplitLong ? undefined : inlineKeyboard;

  // Resolve media source: custom telegramSectionMedia entry takes priority (including /start welcome).
  // For welcome, fall back to animated logo when no custom welcome card is set, then auto banner.
  let mediaSource: 'auto' | 'custom' | 'logo' = 'auto';
  let mediaType: 'photo' | 'animation' = 'photo';
  let cachedFileId = '';
  let customR2Key = '';
  let customContentType = 'image/png';
  let customSize: number | undefined;

  const map = await readTelegramSectionMediaMap(env.DB);
  const entry = map[slotKey];
  if (entry && entry.source === 'custom' && (entry.fileId || entry.r2Key)) {
    mediaSource = 'custom';
    mediaType = entry.mediaType === 'animation' ? 'animation' : 'photo';
    cachedFileId = entry.fileId || '';
    customR2Key = entry.r2Key || `branding/telegram-custom/${slotKey}`;
    customContentType =
      entry.contentType || (mediaType === 'animation' ? 'video/mp4' : 'image/png');
    customSize = entry.size;
  } else {
    if (slotKey === 'welcome') {
      const rich = await readTelegramRichMediaSettings(env);
      if (rich.logoAnimationFileId || rich.logoAnimationR2Key) {
        mediaSource = 'logo';
        mediaType = 'animation';
        cachedFileId = rich.logoAnimationFileId || '';
        customR2Key = rich.logoAnimationR2Key || 'branding/biftu-bari-logo.mp4';
        customContentType = rich.logoAnimationContentType || 'video/mp4';
        customSize = rich.logoAnimationSize;
      }
    }
    if (mediaSource === 'auto' && entry && entry.source === 'auto') {
      mediaType = 'photo';
      cachedFileId = entry.fileId || '';
    }
  }

  const cacheFileId = async (newFileId?: string, size?: number, contentType?: string) => {
    if (!newFileId) return;
    if (mediaSource === 'logo') {
      await saveLogoAnimationConfigToD1(env.DB, {
        logoAnimationR2Key: customR2Key || 'branding/biftu-bari-logo.mp4',
        logoAnimationFileId: newFileId,
      }).catch(() => {});
      return;
    }
    await saveTelegramSectionMediaEntry(env.DB, slotKey, {
      source: mediaSource === 'custom' ? 'custom' : 'auto',
      mediaType,
      fileId: newFileId,
      r2Key:
        mediaSource === 'custom'
          ? customR2Key || `branding/telegram-custom/${slotKey}`
          : `branding/telegram-auto/${slotKey}.png`,
      contentType: contentType || (mediaType === 'animation' ? customContentType : 'image/png'),
      ...(typeof size === 'number' ? {size} : typeof customSize === 'number' ? {size: customSize} : {}),
      updatedAt: new Date().toISOString(),
    }).catch(() => {});
  };

  const loadBytes = async (): Promise<{
    bytes: Uint8Array;
    contentType: string;
    filename: string;
  } | null> => {
    try {
      if (mediaSource === 'logo' || mediaSource === 'custom') {
        const key =
          customR2Key ||
          (mediaSource === 'logo'
            ? 'branding/biftu-bari-logo.mp4'
            : `branding/telegram-custom/${slotKey}`);
        const obj =
          (await env.MEDIA.get(key)) ??
          (key.startsWith('media/') ? null : await env.MEDIA.get(`media/${key}`));
        if (obj) {
          const ab = await obj.arrayBuffer();
          if (ab.byteLength > 0) {
            const ct = obj.httpMetadata?.contentType || customContentType;
            const ext = ct.includes('mp4')
              ? 'mp4'
              : ct.includes('gif')
                ? 'gif'
                : ct.includes('webp')
                  ? 'webp'
                  : ct.includes('jpeg') || ct.includes('jpg')
                    ? 'jpg'
                    : 'png';
            return {bytes: new Uint8Array(ab), contentType: ct, filename: `${slotKey}.${ext}`};
          }
        }
        // Custom R2 missing: fall back to auto banner
        if (mediaSource === 'custom') {
          mediaSource = 'auto';
          mediaType = 'photo';
        } else {
          return null;
        }
      }
      const autoPng = await getOrGenerateAutoCardBytes(env, slotKey);
      return {bytes: autoPng, contentType: 'image/png', filename: `${slotKey}.png`};
    } catch {
      return null;
    }
  };

  const maybeSendSplitBody = async (): Promise<number | undefined> => {
    if (shouldSplitLong) {
      const splitSent = await sendTelegramMessageWithId(botToken, chatId, htmlCaption, inlineKeyboard);
      return splitSent.messageId;
    }
    return undefined;
  };

  // Attempt 1: In-place editMessageMedia when targetMessageId is provided
  if (targetMessageId) {
    const replyMarkup = {
      inline_keyboard: cardKeyboard && cardKeyboard.length > 0 ? cardKeyboard : [],
    };
    if (cachedFileId) {
      const editJson = await callTelegramApi<TelegramMediaApiResult>(
        botToken,
        'editMessageMedia',
        {
          chat_id: chatId.trim(),
          message_id: targetMessageId,
          media: {
            type: mediaType,
            media: cachedFileId,
            caption: cardCaption,
            parse_mode: 'HTML',
          },
          reply_markup: replyMarkup,
        },
      );
      if (editJson.ok) {
        const returnedId = extractReturnedMediaFileId(editJson.result, mediaType);
        if (returnedId && returnedId !== cachedFileId) {
          await cacheFileId(returnedId);
        }
        const secondaryMessageId = await maybeSendSplitBody();
        return {
          ok: true,
          messageId: targetMessageId,
          ...(secondaryMessageId ? {secondaryMessageId} : {}),
          mediaType,
          isCaptionMessage: true,
        };
      }
      const desc = (editJson.description || '').toLowerCase();
      if (desc.includes('message is not modified')) {
        const secondaryMessageId = await maybeSendSplitBody();
        return {
          ok: true,
          messageId: targetMessageId,
          ...(secondaryMessageId ? {secondaryMessageId} : {}),
          mediaType,
          isCaptionMessage: true,
        };
      }
    }

    // Retry editMessageMedia with multipart upload from R2 or auto renderer
    const loaded = await loadBytes();
    if (loaded) {
      const form = new FormData();
      form.set('chat_id', chatId.trim());
      form.set('message_id', String(targetMessageId));
      form.set(
        'media',
        JSON.stringify({
          type: mediaType,
          media: 'attach://banner',
          caption: cardCaption,
          parse_mode: 'HTML',
        }),
      );
      form.set(
        'banner',
        new Blob([toBlobPart(loaded.bytes)], {type: loaded.contentType}),
        loaded.filename,
      );
      form.set('reply_markup', JSON.stringify(replyMarkup));
      const editMultipart = await callTelegramFormApi<TelegramMediaApiResult>(
        botToken,
        'editMessageMedia',
        form,
        7500,
      );
      if (editMultipart.ok) {
        const returnedId = extractReturnedMediaFileId(editMultipart.result, mediaType);
        await cacheFileId(returnedId, loaded.bytes.byteLength, loaded.contentType);
        const secondaryMessageId = await maybeSendSplitBody();
        return {
          ok: true,
          messageId: targetMessageId,
          ...(secondaryMessageId ? {secondaryMessageId} : {}),
          mediaType,
          isCaptionMessage: true,
        };
      }
      const desc = (editMultipart.description || '').toLowerCase();
      if (desc.includes('message is not modified')) {
        const secondaryMessageId = await maybeSendSplitBody();
        return {
          ok: true,
          messageId: targetMessageId,
          ...(secondaryMessageId ? {secondaryMessageId} : {}),
          mediaType,
          isCaptionMessage: true,
        };
      }
    }
  }

  // Attempt 2: Send fresh card via sendPhoto / sendAnimation (cached file_id first, then multipart)
  const sendFreshWithFileId = async (): Promise<{
    ok: boolean;
    messageId?: number;
    fileId?: string;
  }> => {
    if (!cachedFileId) return {ok: false};
    if (mediaType === 'animation') {
      return await sendTelegramAnimation(
        botToken,
        chatId,
        cachedFileId,
        cardCaption,
        cardKeyboard,
      );
    }
    const payload: Record<string, unknown> = {
      chat_id: chatId.trim(),
      photo: cachedFileId,
      caption: cardCaption,
      parse_mode: 'HTML',
    };
    if (cardKeyboard && cardKeyboard.length > 0) {
      payload.reply_markup = {inline_keyboard: cardKeyboard};
    }
    const res = await callTelegramApi<TelegramMediaApiResult>(botToken, 'sendPhoto', payload);
    return {
      ok: res.ok,
      messageId: typeof res.result?.message_id === 'number' ? res.result.message_id : undefined,
      fileId: extractReturnedMediaFileId(res.result, 'photo'),
    };
  };

  let fresh = await sendFreshWithFileId();
  if (!fresh.ok) {
    const loaded = await loadBytes();
    if (loaded) {
      if (mediaType === 'animation') {
        fresh = await sendTelegramAnimation(
          botToken,
          chatId,
          {bytes: loaded.bytes, contentType: loaded.contentType, filename: loaded.filename},
          cardCaption,
          cardKeyboard,
        );
      } else {
        const form = new FormData();
        form.set('chat_id', chatId.trim());
        form.set(
          'photo',
          new Blob([toBlobPart(loaded.bytes)], {type: loaded.contentType}),
          loaded.filename,
        );
        form.set('caption', cardCaption);
        form.set('parse_mode', 'HTML');
        if (cardKeyboard && cardKeyboard.length > 0) {
          form.set('reply_markup', JSON.stringify({inline_keyboard: cardKeyboard}));
        }
        const res = await callTelegramFormApi<TelegramMediaApiResult>(
          botToken,
          'sendPhoto',
          form,
          7500,
        );
        fresh = {
          ok: res.ok,
          messageId:
            typeof res.result?.message_id === 'number' ? res.result.message_id : undefined,
          fileId: extractReturnedMediaFileId(res.result, 'photo'),
        };
      }
      if (fresh.ok && fresh.fileId) {
        await cacheFileId(fresh.fileId, loaded.bytes.byteLength, loaded.contentType);
      }
    }
  } else if (fresh.fileId && fresh.fileId !== cachedFileId) {
    await cacheFileId(fresh.fileId);
  }

  if (fresh.ok && fresh.messageId) {
    if (targetMessageId && targetMessageId !== fresh.messageId) {
      await deleteTelegramMessage(botToken, chatId, targetMessageId);
    }
    const secondaryMessageId = await maybeSendSplitBody();
    return {
      ok: true,
      messageId: fresh.messageId,
      ...(secondaryMessageId ? {secondaryMessageId} : {}),
      mediaType,
      isCaptionMessage: true,
    };
  }

  // Attempt 3: Graceful text/caption fallback so users are never blocked
  if (targetMessageId && htmlCaption.length <= 4090) {
    const editedFallback = await editTelegramMessage(
      botToken,
      chatId,
      targetMessageId,
      htmlCaption,
      inlineKeyboard,
      opts?.isCaptionMessage,
    );
    if (editedFallback.ok) {
      return {ok: true, messageId: targetMessageId, isCaptionMessage: opts?.isCaptionMessage};
    }
  }
  const sentText = await sendTelegramMessageWithId(botToken, chatId, htmlCaption, inlineKeyboard);
  if (targetMessageId && sentText.messageId && targetMessageId !== sentText.messageId) {
    await deleteTelegramMessage(botToken, chatId, targetMessageId);
  }
  return {
    ok: sentText.ok,
    messageId: sentText.messageId,
    isCaptionMessage: false,
  };
}

export async function sendCelebrationMedia(
  botToken: string,
  chatId: string,
  env: Pick<TelegramBotEnv, 'DB' | 'MEDIA'>,
): Promise<void> {
  try {
    const media = await readTelegramRichMediaSettings(env);
    if (media.celebrationStickerId) {
      const stickerRes = await sendTelegramSticker(botToken, chatId, media.celebrationStickerId);
      if (stickerRes.ok) return;
    }
    if (media.celebrationStickerR2Key) {
      const obj =
        (await env.MEDIA.get(media.celebrationStickerR2Key)) ??
        (media.celebrationStickerR2Key.startsWith('media/')
          ? null
          : await env.MEDIA.get(`media/${media.celebrationStickerR2Key}`));
      if (obj) {
        const bytes = await obj.arrayBuffer();
        if (bytes.byteLength > 0) {
          const ct = obj.httpMetadata?.contentType || 'image/webp';
          const ext = ct.includes('tgsticker') ? 'tgs' : 'webp';
          const sent = await sendTelegramSticker(botToken, chatId, {
            bytes,
            contentType: ct,
            filename: `celebration.${ext}`,
          });
          if (sent.ok && sent.fileId) {
            await saveLogoAnimationConfigToD1(env.DB, {
              celebrationStickerR2Key: media.celebrationStickerR2Key,
              celebrationStickerId: sent.fileId,
            }).catch(() => {});
          }
          if (sent.ok) return;
        }
      }
    }
    if (!media.successAnimationId) return;
    const animRes = await sendTelegramAnimation(botToken, chatId, media.successAnimationId);
    if (!animRes.ok) {
      await sendTelegramSticker(botToken, chatId, media.successAnimationId);
    }
  } catch {
    // Non-blocking celebration sticker/GIF
  }
}

async function sendGuidePreviewMedia(
  botToken: string,
  chatId: string,
  lang: TelegramLang,
  env: TelegramBotEnv,
  inlineKeyboard?: InlineButton[][],
): Promise<{ok: boolean; messageId?: number}> {
  try {
    const media = await readTelegramRichMediaSettings(env);
    const captionMap: Record<TelegramLang, string> = {
      OM: '🎬 <b>Qajeelfama Galmee Online Biftuu Barii</b>\nViidiyoo gabaabaa tarkaanfii 4n galmee agarsiisu.',
      AM: '🎬 <b>የቢፍቱ ባሪ የመስመር ላይ ምዝገባ መመሪያ</b>\nበ4 ደረጃዎች የሚጠናቀቅ አጭር የምዝገባ መመሪያ።',
      EN: '🎬 <b>Biftu Bari Online Registration Preview</b>\nQuick 4-step walkthrough for online enrollment.',
    };
    const caption = captionMap[lang];
    const kb = inlineKeyboard && inlineKeyboard.length > 0 ? inlineKeyboard : [mainMenuButtonRow(lang)];

    if (media.guideVideoFileId) {
      const vidRes = await sendTelegramVideo(botToken, chatId, media.guideVideoFileId, caption, kb);
      if (vidRes.ok) {
        return {ok: true, messageId: vidRes.messageId};
      }
      const animRes = await sendTelegramAnimation(botToken, chatId, media.guideVideoFileId, caption, kb);
      return {ok: animRes.ok, messageId: animRes.messageId};
    }

    if (media.guideVideoR2Key) {
      const key = media.guideVideoR2Key;
      const obj =
        (await env.MEDIA.get(key)) ??
        (key.startsWith('media/') ? null : await env.MEDIA.get(`media/${key}`));
      if (!obj) return {ok: false};
      const bytes = await obj.arrayBuffer();
      if (bytes.byteLength === 0) return {ok: false};
      const contentType = obj.httpMetadata?.contentType || 'video/mp4';
      if (contentType.includes('gif')) {
        const animRes = await sendTelegramAnimation(
          botToken,
          chatId,
          {bytes, contentType, filename: 'biftu_guide.gif'},
          caption,
          kb,
        );
        return {ok: animRes.ok, messageId: animRes.messageId};
      }
      const vidRes = await sendTelegramVideo(
        botToken,
        chatId,
        {bytes, contentType, filename: 'biftu_guide.mp4'},
        caption,
        kb,
      );
      return {ok: vidRes.ok, messageId: vidRes.messageId};
    }
    return {ok: false};
  } catch {
    return {ok: false};
  }
}

const LABELS = {
  OM: {
    schoolTitle: '🎓 <b>BIFTU BARI SECONDARY SCHOOL</b>',
    welcomeIntro:
      '<i>Mana Barumsaa Sadarkaa 2ffaa Biiftuu Barii • Aanaa Koree, Arsii Lixaa</i>\n\n' +
      '📅 <b>Bara Barnootaa:</b> 2019 E.C. (2026–27)\n' +
      '🌐 <b>Afaanota:</b> Afaan Oromo • አማርኛ • English\n\n' +
      '<blockquote>Baga nagaan dhuftan! Galmee toora interneetii, haala iyyannoo, qabxii fi beeksisa argachuuf qabduu armaan gadii tuqaa.</blockquote>',
    btnStatus: '📋 Haala Galmee',
    btnFindId: '🆔 ID Barbaadi',
    btnStudentPortal: '🎓 Poortaalii Barataa',
    btnTeacherPortal: '👨‍🏫 Poortaalii Barsiisaa',
    btnGuide: '🎬 Tutorial (Viidiyoo Leenjii)',
    btnTutorial: '🎬 Tutorial (Viidiyoo Leenjii)',
    btnTutorialCompact: '🎬 Tutorial',
    btnWatchTutorialVideo: '▶️ Viidiyoo Leenjii Ilaali',
    btnResumeReg: '↩️ Galmee Itti Fufi',
    tutorialVideoMissing:
      '🎬 <b>Viidiyoon Leenjii Ammaaf Hin Olkaa’amne</b>\n<i>Qajeelfama barreeffamaa fi seera "Hin Godhinaa" armaan olii dubbisuun tarkaanfii 4n galmee xumuraa.</i>',
    btnAbout: '🏛 Mana Barumsaa',
    btnEnrollOnline: '📝 Galmee Online',
    btnEnroll: '🌐 Marsariitii',
    btnVerify: '✅ Mirkaneessa ID',
    btnLang: '🌐 Afaan',
    btnPending: '⏳ Eeggachaa',
    btnSummary: '📊 Gabaasa',
    btnMarks: '📊 Qabxii',
    btnTasks: '📚 Hojiilee',
    btnNotices: '📢 Beeksisa',
    btnMyClasses: '🏫 Kutaawwan Koo',
    btnUnlink: '🔓 Addaan Kuti',
    btnClean: '🧹 Qulqulleessi (/clean)',
    btnCancel: '✖️ Haqi',
    btnOpenMiniApp: '🎓 Open School Portal (Mini App)',
    cleanedMsg:
      '✅ <b>Ergaaleen Yeroo Qulqullaa’aniiru</b>\n<i>Nageenya ragaalee keessaniif nagaheen galmee fi qabxiin hin tuqamne.</i>',
    langChoosePrompt: '🌐 <b>Afaan Filadhaa</b>\nAfaan ittiin tajaajilamtan filadhaa:',
    langSaved: '✅ Afaan keessan gara <b>Afaan Oromo</b>tti jijjiirameera.',
    askAppCode:
      '📋 <b>Hordoffii Haala Galmee</b>\nIyyannoon keessan sadarkaa kam akka irra jiru ilaaluuf koodii galmee yeroo xumurtan isiniif kenname barreessaa.\n<i>Fakkeenya:</i> <code>APP-2019-0012</code>',
    invalidAppCode:
      '⚠️ <b>Koodiin Sirrii Miti</b>\nMaaloo koodii sirrii <code>APP-YYYY-XXXX</code> galchaa (<i>Fakkeenya:</i> <code>APP-2019-0012</code>) ykn <code>/cancel</code> tuqaa.',
    appNotFound: '❌ Iyyannoon koodii kanaan galmaa’e hin argamne. Lakkoofsa isaa irra deebi’aa mirkaneeffadhaa.',
    statusPending: 'Pending Office Review — Ragaan keessan qoratamaa jira',
    statusApproved: 'Approved — Baga gara Biiftuu Barii nagaan dhuftan!',
    statusRejected: 'Action Needed — Maaloo yaada armaan gadii dubbisaatii sirreessaa',
    findIdStart:
      '🆔 <b>Barbaacha ID Barataa (ENR) • Tarkaanfii 1/3</b>\nGalmee mana barumsaa irraa ID keessan adda baasuuf maqaa guutuu barataa (maqaa 3) akkuma galmeeffametti barreessaa.\n<i>Fakkeenya:</i> Tolaa Gammachuu Bultuu',
    findIdAskDob:
      '🎂 <b>Barbaacha ID Barataa (ENR) • Tarkaanfii 2/3</b>\nEenyummaa barataa mirkaneessuuf guyyaa dhalootaa Itoophiyaa (E.C.) bifa YYYY-MM-DD tiin barreessaa.\n<i>Fakkeenya:</i> <code>2002-05-14</code>',
    findIdInvalidDob:
      '⚠️ <b>Bifa Sirrii Miti</b>\nGuyyaan dhalootaa bifa YYYY-MM-DD (lakkoofsa qofa) ta’uu qaba.\n<i>Fakkeenya:</i> <code>2002-05-14</code>',
    findIdAskPhone:
      '📱 <b>Barbaacha ID Barataa (ENR) • Tarkaanfii 3/3</b>\nMirkaneessa dhumaa gochuuf lakkoofsa bilbilaa maatii ykn nama yeroo hatattamaa yeroo galmee kenname barreessaa.\n<i>Fakkeenya:</i> <code>0912345678</code>',
    findIdRateLimited:
      '⏳ <b>Yaaliin Heddummaateera</b>\nNageenya keessaniif maaloo daqiiqaa 15 booda irra deebi’aa yaalaa.',
    findIdNotFound:
      '❌ <b>Ragaan Barataa Hin Argamne</b>\nMaqaa guutuu, guyyaa dhalootaa E.C. fi bilbila hatattamaa sirriitti galchuu keessan mirkaneeffadhaa.',
    findIdFound: '✅ <b>ID Barataa Deebi’aa Argamera</b>',
    linkPromptId:
      '🔐 <b>Poortaalii Walqabsiisuu • Tarkaanfii 1/2</b>\nQabxii, hojii manaa fi beeksisa argachuuf lakkoofsa ENR barataa ykn maqaa fayyadamaa barsiisaa/admin barreessaa.\n<i>Fakkeenya:</i> <code>ENR-2019-0001</code>',
    linkPromptPassword:
      '🔑 <b>Poortaalii Walqabsiisuu • Tarkaanfii 2/2</b>\n<b>Koodii Telegram Yeroo Tokkoo (dijitii 6)</b> poortaalii barataa irraa fudhattan (<i>gorfamaa — password hin barbaachisu!</i>) ykn jecha iccitii poortaalii keessanii ergaa.\n\n<blockquote>🔒 <i>Nageenya keessaniif ergaan keessan battalumatti haqama.</i></blockquote>',
    linkFailed:
      '❌ <b>Walqabsiisuun Hin Milkoofne</b>\nID/Username, koodiin dijitii 6 (yeroo daqiiqaa 5) ykn jechi iccitii sirrii miti, ykn herregni cufameera. Irra deebi’uuf <code>/link</code> tuqaa.',
    linkSuccessStudent:
      '✅ Poortaaliin Barataa Walqabateera\n\n🪪 Waraqaa Eenyummaa (PDF): /idcard\n📊 Qabxii: /marks\n📚 Hojiilee Manaa: /tasks\n📢 Beeksisa: /notices\n🎬 Tutorial: /tutorial\n\n<blockquote>Herregni keessan sirriitti mirkanaa’eera. Qabduu armaan gadii ykn <code>/tutorial</code> tuquun ID Card PDF buufachuu fi tajaajila ilaalaa.</blockquote>',
    linkSuccessTeacher:
      '✅ Poortaaliin Barsiisaa Walqabateera\n\n🏫 Kutaawwan Koo: /myclasses\n📢 Beeksisa: Ergaaleen hojii kallattiin isiniif dhufu.\n\n<blockquote>Herregni barsiisaa keessanii sirriitti mirkanaa’eera.</blockquote>',
    linkSuccessAdmin:
      '✅ Poortaaliin Admin Walqabateera\n\n⏳ Iyyannoowwan Eeggachaa: /pending\n📊 Gabaasa Mana Barumsaa: /summary\n\n<blockquote>Herregni bulchiinsaa keessanii sirriitti mirkanaa’eera.</blockquote>',
    unlinked: '🔓 Herregni Telegram keessanii addaan citeera. Deebi’uuf <code>/link</code> fayyadamaa.',
    notLinkedStudent:
      '🔒 Ajaja kana fayyadamuuf dura poortaalii barataa keessan <code>/link</code> tiin walqabsiisaa.',
    notLinkedTeacher:
      '🔒 Ajaja kana fayyadamuuf dura poortaalii barsiisaa keessan <code>/link</code> tiin walqabsiisaa.',
    adminOnly: '⛔ Ajajni kun Admin Mana Barumsaa qofaaf hayyamame.',
    cancelled: '✅ Adeemsi haqameera.',
    guideMsg:
      '🎬 <b>Tutorial — Qajeelfama Galmee Online (Tarkaanfii 4)</b>\n' +
      '<i>Mana Barumsaa Sadarkaa 2ffaa Biiftuu Barii</i>\n\n' +
      '<b>1. Gosa Barataa:</b> Haaraa (Grade 9 / Jijjiirraa) ykn Deebi’aa (ENR ID)\n' +
      '<b>2. Odeeffannoo Barnootaa:</b> Koodii Kutaa 8ffaa (dijitii 7) ykn ID OEB/STU (lakkoofsa qofa)\n' +
      '<b>3. Odeeffannoo Dhuunfaa:</b> Maqaa guutuu, guyyaa dhalootaa E.C., teessoo fi bilbila maatii\n' +
      '<b>4. Suuraa, Kaardii &amp; Nagahee CBE:</b> Suuraa fuulaa, kaardii/tiraansikriiptii fi nagahee FT...\n\n' +
      '🚫 <b>Hin Godhinaa (Dogoggora Beekamoo):</b>\n' +
      '• Yoo barataa Biiftuu Barii duraanii taatan gonkumaa <b>Haaraa (New)</b> hin filatinaa — <b>Darbaa/Irra Deebi’aa</b> + ENR ID fayyadamaa.\n' +
      '• Koodii Kutaa 8ffaa irraa zeeroo jalqabaa hin haqinaa (fakkeenyaaf <code>0054391</code>).\n' +
      '• ID OEB/STU keessa qubee ykn <code>STU-</code> hin dabaliinaa (dijitii qofa).\n' +
      '• Suuraa barataa bakkatti nagahee, PDF ykn sticker hin erginaa — suuraa fuulaa qulqulluu qofa.\n' +
      '• Nagahee CBE yeroo tokko fayyadame (FT...) irra deebitanii hin erginaa.\n\n' +
      '<blockquote>✅ Erga mirkanaa’ee booda <code>/link</code> + ENR ID keessaniin walqabsiisuun Waraqaa Eenyummaa (PDF) <code>/id</code> irratti buufachuu dandeessu.</blockquote>',
    noTasks: '📚 Ammaaf hojiin manaa ykn yaadannoon kutaaf ergame hin jiru.',
    noNotices: '📢 Ammaaf beeksisni haaraan hin jiru.',
    noMarks: '📊 Qabxiin bara kanaa ammaaf hin galmoofne.',
    detailedHiddenNote:
      '<blockquote>ℹ️ <i>Bulchiinsi Mana Barumsaa qabxii bal’aa dhoksuu filateera; ida’ama qofa agarsiisa.</i></blockquote>',
  },
  AM: {
    schoolTitle: '🎓 <b>BIFTU BARI SECONDARY SCHOOL</b>',
    welcomeIntro:
      '<i>ቢፍቱ ባሪ ሁለተኛ ደረጃ ትምህርት ቤት • ኮሬ ወረዳ፣ ምዕራብ አርሲ</i>\n\n' +
      '📅 <b>የትምህርት ዘመን:</b> 2019 E.C. (2026–27)\n' +
      '🌐 <b>ቋንቋዎች:</b> Afaan Oromo • አማርኛ • English\n\n' +
      '<blockquote>እንኳን በደህና መጡ! ለመስመር ላይ ምዝገባ፣ የማመልከቻ ሁኔታ፣ ውጤት እና ማስታወቂያ ከታች ያሉትን ቁልፎች ይንኩ።</blockquote>',
    btnStatus: '📋 የምዝገባ ሁኔታ',
    btnFindId: '🆔 ENR መፈለጊያ',
    btnStudentPortal: '🎓 የተማሪ ፖርታል',
    btnTeacherPortal: '👨‍🏫 የመምህር ፖርታል',
    btnGuide: '🎬 ቲቶሪያል (Tutorial Video)',
    btnTutorial: '🎬 ቲቶሪያል (Tutorial Video)',
    btnTutorialCompact: '🎬 ቲቶሪያል',
    btnWatchTutorialVideo: '▶️ የቲቶሪያል ቪዲዮ ይመልከቱ',
    btnResumeReg: '↩️ ምዝገባውን ቀጥል',
    tutorialVideoMissing:
      '🎬 <b>የቲቶሪያል ቪዲዮ ገና አልተጫነም</b>\n<i>ከላይ ያሉትን 4 ደረጃዎች እና "አታድርጉ" መመሪያዎች በመከተል ምዝገባዎን በትክክል ያጠናቅቁ።</i>',
    btnAbout: '🏛 ስለ ትምህርት ቤቱ',
    btnEnrollOnline: '📝 ምዝገባ ጀምር',
    btnEnroll: '🌐 ድረ-ገጽ',
    btnVerify: '✅ መታወቂያ አረጋግጥ',
    btnLang: '🌐 ቋንቋ',
    btnPending: '⏳ በመጠባበቅ ላይ',
    btnSummary: '📊 ሪፖርት',
    btnMarks: '📊 ውጤቴ',
    btnTasks: '📚 ስራዎች',
    btnNotices: '📢 ማስታወቂያ',
    btnMyClasses: '🏫 ክፍሎቼ',
    btnUnlink: '🔓 ማቋረጥ',
    btnClean: '🧹 አጽዳ (/clean)',
    btnCancel: '✖️ ሰርዝ',
    btnOpenMiniApp: '🎓 Open School Portal (Mini App)',
    cleanedMsg:
      '✅ <b>ጊዜያዊ መልዕክቶች ተጽድተዋል</b>\n<i>ዋና የምዝገባ ደረሰኞች እና ውጤቶች አልተነኩም።</i>',
    langChoosePrompt: '🌐 <b>ቋንቋ ይምረጡ</b>\nየሚጠቀሙበትን ቋንቋ ይምረጡ:',
    langSaved: '✅ ቋንቋዎ ወደ <b>አማርኛ</b> ተቀይሯል።',
    askAppCode:
      '📋 <b>የማመልከቻ ሁኔታ መከታተያ</b>\nምዝገባዎ ያለበትን ደረጃ ለማየት በምዝገባ መጨረሻ የተሰጠዎትን የማመልከቻ ኮድ ይላኩ።\n<i>ምሳሌ:</i> <code>APP-2019-0012</code>',
    invalidAppCode:
      '⚠️ <b>ትክክለኛ የማመልከቻ ኮድ አይደለም</b>\nእባክዎ ትክክለኛ <code>APP-YYYY-XXXX</code> ኮድ ያስገቡ (<i>ምሳሌ:</i> <code>APP-2019-0012</code>) ወይም <code>/cancel</code> ይንኩ።',
    appNotFound: '❌ በዚህ ኮድ የተመዘገበ ማመልከቻ አልተገኘም። ቁጥሩን እንደገና ያረጋግጡ።',
    statusPending: 'Pending Office Review — ሰነዶችዎ በመታየት ላይ ናቸው',
    statusApproved: 'Approved — እንኳን ወደ ቢፍቱ ባሪ በደህና መጡ!',
    statusRejected: 'Action Needed — እባክዎ ከታች ያለውን ማስታወሻ አይተው ያስተካክሉ',
    findIdStart:
      '🆔 <b>የተማሪ መለያ (ENR) መፈለጊያ • ደረጃ 1/3</b>\nመለያዎን ከትምህርት ቤቱ መዝገብ ለማግኘት የተማሪውን ሙሉ ስም (3 ስሞች) እንደተመዘገበው ይላኩ።\n<i>ምሳሌ:</i> ቶላ ገመቹ ቡልቱ',
    findIdAskDob:
      '🎂 <b>የተማሪ መለያ (ENR) መፈለጊያ • ደረጃ 2/3</b>\nማንነትዎን ለማረጋገጥ የኢትዮጵያ የልደት ቀን (E.C.) በ YYYY-MM-DD መልክ ይላኩ።\n<i>ምሳሌ:</i> <code>2002-05-14</code>',
    findIdInvalidDob:
      '⚠️ <b>ቅርጹ ትክክል አይደለም</b>\nየልደት ቀን በ YYYY-MM-DD (ቁጥር ብቻ) መሆን አለበት።\n<i>ምሳሌ:</i> <code>2002-05-14</code>',
    findIdAskPhone:
      '📱 <b>የተማሪ መለያ (ENR) መፈለጊያ • ደረጃ 3/3</b>\nየመጨረሻ ማረጋገጫ ለማድረግ በምዝገባ ወቅት የተሰጠውን የአደጋ ጊዜ ተጠሪ ስልክ ቁጥር ይላኩ።\n<i>ምሳሌ:</i> <code>0912345678</code>',
    findIdRateLimited:
      '⏳ <b>ብዙ ሙከራዎች ተደርገዋል</b>\nለደህንነትዎ እባክዎ ከ15 ደቂቃ በኋላ እንደገና ይሞክሩ።',
    findIdNotFound:
      '❌ <b>ተዛማጅ የተማሪ መረጃ አልተገኘም</b>\nሙሉ ስም፣ የልደት ቀን (E.C.) እና የአደጋ ጊዜ ስልክ በትክክል መግባታቸውን ያረጋግጡ።',
    findIdFound: '✅ <b>የነባር ተማሪ መለያ ተገኝቷል</b>',
    linkPromptId:
      '🔐 <b>ፖርታል ማገናኘት • ደረጃ 1/2</b>\nውጤት፣ የቤት ስራ እና ማስታወቂያዎችን ለማየት የተማሪ ENR መለያዎን ወይም የመምህር/አድሚን የተጠቃሚ ስምዎን ይላኩ።\n<i>ምሳሌ:</i> <code>ENR-2019-0001</code>',
    linkPromptPassword:
      '🔑 <b>ፖርታል ማገናኘት • ደረጃ 2/2</b>\nከተማሪ ፖርታል ያገኙትን <b>ባለ 6-አሃዝ የአንድ ጊዜ ኮድ</b> (<i>የሚመከር — የይለፍ ቃል አያስፈልግም!</i>) ወይም የፖርታል የይለፍ ቃልዎን ይላኩ።\n\n<blockquote>🔒 <i>ለደህንነትዎ ሲባል መልዕክትዎ ወዲያውኑ ይሰረዛል።</i></blockquote>',
    linkFailed:
      '❌ <b>ማገናኘት አልተቻለም</b>\nመለያ፣ ባለ 6-አሃዝ ኮድ (የ5 ደቂቃ ጊዜ) ወይም የይለፍ ቃል ትክክል አይደለም ወይም መለያው ታግዷል። <code>/link</code> በመንካት እንደገና ይሞክሩ።',
    linkSuccessStudent:
      '✅ የተማሪ ፖርታል ተገናኝቷል\n\n🪪 መታወቂያ (PDF): /idcard\n📊 ውጤቴ: /marks\n📚 የቤት ስራዎች: /tasks\n📢 ማስታወቂያዎች: /notices\n🎬 ቲቶሪያል: /tutorial\n\n<blockquote>መለያዎ በተሳካ ሁኔታ ተረጋግጧል። መታወቂያ (PDF) ለማውረድና አገልግሎቶችን ለማየት ከታች ያሉትን ቁልፎች ወይም <code>/tutorial</code> ይንኩ።</blockquote>',
    linkSuccessTeacher:
      '✅ የመምህር ፖርታል ተገናኝቷል\n\n🏫 ክፍሎቼ: /myclasses\n📢 ማስታወቂያዎች: የስራ ማሳወቂያዎች በቀጥታ ይደርስዎታል።\n\n<blockquote>የመምህር መለያዎ በተሳካ ሁኔታ ተረጋግጧል።</blockquote>',
    linkSuccessAdmin:
      '✅ የአድሚን ፖርታል ተገናኝቷል\n\n⏳ በመጠባበቅ ላይ ያሉ: /pending\n📊 የትምህርት ቤቱ ሪፖርት: /summary\n\n<blockquote>የአስተዳደር መለያዎ በተሳካ ሁኔታ ተረጋግጧል።</blockquote>',
    unlinked: '🔓 መለያዎ ተቋርጧል። እንደገና ለማገናኘት /link ይጠቀሙ።',
    notLinkedStudent:
      '🔒 ይህን ትዕዛዝ ለመጠቀም በመጀመሪያ የተማሪ ፖርታልዎን በ /link ያገናኙ።',
    notLinkedTeacher:
      '🔒 ይህን ትዕዛዝ ለመጠቀም በመጀመሪያ የመምህር ፖርታልዎን በ /link ያገናኙ።',
    adminOnly: '⛔ ይህ ትዕዛዝ ለትምህርት ቤቱ አድሚን ብቻ የተፈቀደ ነው።',
    cancelled: '✅ ሂደቱ ተሰርዟል።',
    guideMsg:
      '🎬 <b>ቲቶሪያል — የመስመር ላይ ምዝገባ መመሪያ (4 ደረጃዎች)</b>\n' +
      '<i>ቢፍቱ ባሪ ሁለተኛ ደረጃ ትምህርት ቤት</i>\n\n' +
      '<b>1. የተማሪ ምድብ:</b> አዲስ (9ኛ ክፍል / ዝውውር) ወይም ነባር (ENR መለያ)\n' +
      '<b>2. የትምህርት መረጃ:</b> የ8ኛ ክፍል ኮድ (7 አሃዞች) ወይም የOEB/STU መለያ (ቁጥር ብቻ)\n' +
      '<b>3. የግል መረጃ:</b> ሙሉ ስም፣ የልደት ቀን (E.C.)፣ አድራሻ እና የቤተሰብ ስልክ\n' +
      '<b>4. ፎቶ፣ ሰነድና የCBE ደረሰኝ:</b> ግልጽ ፎቶ፣ ካርድ/ትራንስክሪፕት እና FT... ደረሰኝ\n\n' +
      '🚫 <b>አታድርጉ (የተለመዱ ስህተቶች):</b>\n' +
      '• ነባር የቢፍቱ ባሪ ተማሪ ከሆኑ በፍጹም <b>አዲስ (New)</b> አይምረጡ — <b>Darbaa/Irra Deebi’aa</b> + ENR ID ይጠቀሙ።\n' +
      '• ከ8ኛ ክፍል ኮድ መጀመሪያ ያሉ ዜሮዎችን አይዝለሉ (ለምሳሌ <code>0054391</code>)።\n' +
      '• በOEB/STU መለያ ውስጥ ፊደል ወይም <code>STU-</code> አይጨምሩ (ቁጥር ብቻ)።\n' +
      '• በተማሪ ፎቶ ቦታ ደረሰኝ፣ PDF ወይም ስቲከር አይላኩ — ግልጽ የፊት ፎቶ ብቻ።\n' +
      '• ከዚህ በፊት የተጠቀሙበትን የCBE FT... ደረሰኝ ደግመው አይላኩ።\n\n' +
      '<blockquote>✅ ሲጸድቅ በ <code>/link</code> + ENR መለያዎ በመገናኘት ባለሁለት ገጽ መታወቂያ (PDF) በ <code>/id</code> ማውረድ ይችላሉ።</blockquote>',
    noTasks: '📚 ለአሁኑ ለክፍልዎ የተላከ የቤት ስራ ወይም ማስታወቂያ የለም።',
    noNotices: '📢 ለአሁኑ አዲስ ማስታወቂያ የለም።',
    noMarks: '📊 ለዚህ የትምህርት ዘመን የተመዘገበ ውጤት ገና የለም።',
    detailedHiddenNote:
      '<blockquote>ℹ️ <i>ትምህርት ቤቱ ዝርዝር ነጥቦችን መደበቅን መርጧል፤ ጠቅላላ ውጤት ብቻ ይታያል።</i></blockquote>',
  },
  EN: {
    schoolTitle: '🎓 <b>BIFTU BARI SECONDARY SCHOOL</b>',
    welcomeIntro:
      '<i>Kore Woreda • West Arsi Zone • Oromia</i>\n\n' +
      '📅 <b>Academic Year:</b> 2019 E.C. (2026–27)\n' +
      '🌐 <b>Languages:</b> Afaan Oromo • አማርኛ • English\n\n' +
      '<blockquote>Welcome! Choose a service below to register online, check your application status, view marks, or read school notices.</blockquote>',
    btnStatus: '📋 Check Status',
    btnFindId: '🆔 Find ENR ID',
    btnStudentPortal: '🎓 Student Portal',
    btnTeacherPortal: '👨‍🏫 Teacher Portal',
    btnGuide: '🎬 Tutorial',
    btnTutorial: '🎬 Tutorial',
    btnTutorialCompact: '🎬 Tutorial',
    btnWatchTutorialVideo: '▶️ Watch Tutorial Video',
    btnResumeReg: '↩️ Resume Registration',
    tutorialVideoMissing:
      '🎬 <b>Tutorial Video Not Uploaded Yet</b>\n<i>Follow the 4-step guide and "Do Not Do" checklist above to complete your registration smoothly.</i>',
    btnAbout: '🏛 School Info',
    btnEnrollOnline: '📝 Register',
    btnEnroll: '🌐 Web Form',
    btnVerify: '✅ Verify ID',
    btnLang: '🌐 Language',
    btnPending: '⏳ Pending',
    btnSummary: '📊 Summary',
    btnMarks: '📊 Marks',
    btnTasks: '📚 Tasks',
    btnNotices: '📢 Notices',
    btnMyClasses: '🏫 My Classes',
    btnUnlink: '🔓 Unlink',
    btnClean: '🧹 Clear Prompts (/clean)',
    btnCancel: '✖️ Cancel',
    btnOpenMiniApp: '🎓 Open School Portal (Mini App)',
    cleanedMsg:
      '✅ <b>Temporary Messages Cleared</b>\n<i>Your official receipts, marks, and school notices remain safely saved.</i>',
    langChoosePrompt: '🌐 <b>Choose Language</b>\nSelect your preferred language:',
    langSaved: '✅ Your language has been switched to <b>English</b>.',
    askAppCode:
      '📋 <b>Application Status Tracker</b>\nEnter the application code given when you submitted your registration to see the Registrar’s latest update.\n<i>Example:</i> <code>APP-2019-0012</code>',
    invalidAppCode:
      '⚠️ <b>Invalid Application Code</b>\nPlease enter a valid code in <code>APP-YYYY-XXXX</code> format (<i>Example:</i> <code>APP-2019-0012</code>) or tap <code>/cancel</code>.',
    appNotFound: '❌ No application was found matching that code. Please double-check the number and try again.',
    statusPending: 'Pending Office Review — Your documents are currently being checked',
    statusApproved: 'Approved — Welcome to Biftu Bari Secondary School!',
    statusRejected: 'Action Needed — Please review the note below and resubmit',
    findIdStart:
      '🆔 <b>Find Forgotten Student ID • Step 1 of 3</b>\nTo locate your returning Student ID (ENR), enter the student’s full name (3 names) exactly as registered.\n<i>Example:</i> Tola Gemechu Bultu',
    findIdAskDob:
      '🎂 <b>Find Forgotten Student ID • Step 2 of 3</b>\nTo confirm the student’s identity, enter the Ethiopian Date of Birth (E.C.) as YYYY-MM-DD.\n<i>Example:</i> <code>2002-05-14</code>',
    findIdInvalidDob:
      '⚠️ <b>Invalid Date Format</b>\nPlease enter the E.C. date of birth using YYYY-MM-DD (numbers only).\n<i>Example:</i> <code>2002-05-14</code>',
    findIdAskPhone:
      '📱 <b>Find Forgotten Student ID • Step 3 of 3</b>\nFor final verification, enter the parent or guardian emergency contact phone number saved on the student’s record.\n<i>Example:</i> <code>0912345678</code>',
    findIdRateLimited:
      '⏳ <b>Too Many Attempts</b>\nFor account safety, please wait 15 minutes before trying again.',
    findIdNotFound:
      '❌ <b>No Matching Student Record</b>\nDouble-check the full name, E.C. date of birth, and emergency contact number.',
    findIdFound: '✅ <b>Returning Student ID Found</b>',
    linkPromptId:
      '🔐 <b>Connect School Portal • Step 1 of 2</b>\nTo receive marks, tasks, and notices directly in Telegram, enter your Student ENR ID or Staff/Admin username.\n<i>Example:</i> <code>ENR-2019-0001</code>',
    linkPromptPassword:
      '🔑 <b>Connect School Portal • Step 2 of 2</b>\nSend your <b>6-digit 1-Time Portal Code</b> (<i>recommended — no password typed in Telegram!</i>) or your portal password.\n\n<blockquote>🔒 <i>For your privacy, your message is deleted immediately.</i></blockquote>',
    linkFailed:
      '❌ <b>Sign-In Failed</b>\nInvalid ID/username, expired 6-digit code, or wrong password, or account is disabled. Tap <code>/link</code> to try again.',
    linkSuccessStudent:
      '✅ <b>Student Portal Connected</b>\n\n🪪 <b>ID Card (PDF):</b> /idcard\n📊 <b>Marks &amp; Grades:</b> /marks\n📚 <b>Class Tasks:</b> /tasks\n📢 <b>School Notices:</b> /notices\n🎬 <b>Tutorial:</b> /tutorial\n\n<blockquote>Your account is verified. Tap the buttons below to download your official two-sided ID PDF or open <code>/tutorial</code> anytime for help.</blockquote>',
    linkSuccessTeacher:
      '✅ <b>Teacher Portal Connected</b>\n\n🏫 <b>My Classes:</b> <code>/myclasses</code>\n📢 <b>Staff Notices:</b> Delivered directly to this chat.\n\n<blockquote>Your teacher account is verified and active.</blockquote>',
    linkSuccessAdmin:
      '✅ <b>Admin Portal Connected</b>\n\n⏳ <b>Pending Applications:</b> <code>/pending</code>\n📊 <b>School Summary:</b> <code>/summary</code>\n\n<blockquote>Your administrator account is verified and active.</blockquote>',
    unlinked: '🔓 Your Telegram chat has been unlinked. Use <code>/link</code> anytime to reconnect.',
    notLinkedStudent:
      '🔒 Link your student account first using <code>/link</code> before checking marks or tasks.',
    notLinkedTeacher:
      '🔒 Link your teacher account first using <code>/link</code> before viewing classes.',
    adminOnly: '⛔ This command is restricted to verified School Admin accounts.',
    cancelled: '✅ Action cancelled.',
    guideMsg:
      '🎬 <b>Tutorial — 4-Step Online Registration Guide</b>\n' +
      '<i>Biftu Bari Secondary School</i>\n\n' +
      '<b>1. Admission Category:</b> New (Grade 9 / Transferred) or Returning (Promoted / Repeated with ENR ID)\n' +
      '<b>2. Academic Details:</b> Grade 8 code (7 digits with leading zeros) or OEB/STU ID (digits only)\n' +
      '<b>3. Student Profile:</b> Full name, Mother’s name, E.C. DOB, 5-part address &amp; emergency contact\n' +
      '<b>4. Portrait, Docs &amp; CBE Receipt:</b> Clear front-facing portrait, Ministry Card/Transcript &amp; FT... receipt\n\n' +
      '🚫 <b>Do Not Do (Avoid Common Mistakes):</b>\n' +
      '• Returning Biftu Bari students must NEVER choose <b>New</b> — choose <b>Promoted / Repeated</b> + your <code>ENR-...</code> ID.\n' +
      '• Keep leading zeros on your 7-digit Grade 8 code (e.g., <code>0054391</code>).\n' +
      '• Enter digits only for OEB STU ID — do not include letters or <code>STU-</code>.\n' +
      '• Never upload a bank receipt, PDF, or sticker as your portrait photo — upload a clear front-facing photo.\n' +
      '• Never reuse an already-submitted CBE FT... receipt.\n\n' +
      '<blockquote>✅ Once approved, use <code>/link</code> with your ENR ID &amp; password to download your two-sided Student ID PDF via <code>/id</code>.</blockquote>',
    noTasks: '📚 No assignments, worksheets, or notes posted for your section yet.',
    noNotices: '📢 No active announcements right now.',
    noMarks: '📊 No marks have been recorded for the active academic year yet.',
    detailedHiddenNote:
      '<blockquote>ℹ️ <i>School Administration currently shows subject totals only (component scores hidden).</i></blockquote>',
  },
} as const;

const TRILINGUAL_START_PROMPT = [
  '🎓 <b>BIFTU BARI SECONDARY SCHOOL</b>',
  '<i>Kore Woreda • West Arsi Zone • Oromia</i>',
  '',
  '<b>Baga nagaan dhuftan!</b> • <b>እንኳን በደህና መጡ!</b> • <b>Welcome!</b>',
  '',
  '<blockquote>Maaloo afaan keessan filadhaa\nቋንቋ ይምረጡ\nChoose your language:</blockquote>',
  '',
  '<i>🎬 Yeroo jalqabaatiif? Menu irraa <b>🎬 Tutorial</b> ilaalaa · ለመጀመሪያ ጊዜ? በዋናው ማውጫ <b>🎬 ቲቶሪያል</b> ይመልከቱ · First time? Watch <b>🎬 Tutorial</b> on the Main Menu.</i>',
].join('\n');

const TRILINGUAL_LANG_BUTTONS: InlineButton[][] = [
  [{text: '✦ Afaan Oromo', callback_data: 'lang:OM'}],
  [{text: '✦ አማርኛ (Amharic)', callback_data: 'lang:AM'}],
  [{text: '✦ English', callback_data: 'lang:EN'}],
];

function isConfiguredAdminChat(env: TelegramBotEnv, chatId: string): boolean {
  const adminChat = env.TELEGRAM_ADMIN_CHAT_ID?.trim();
  return Boolean(adminChat && adminChat === chatId.trim());
}

async function getChatContext(
  db: D1Database,
  chatId: string,
): Promise<{
  link: TelegramLinkRow | null;
  lang: TelegramLang;
  state: TelegramConversationState;
}> {
  const [linkRow, stateRow] = await Promise.all([
    db
      .prepare(`SELECT * FROM telegram_links WHERE chat_id = ? LIMIT 1`)
      .bind(chatId)
      .first<TelegramLinkRow>(),
    db
      .prepare(`SELECT * FROM telegram_chat_states WHERE chat_id = ? LIMIT 1`)
      .bind(chatId)
      .first<TelegramChatStateRow>(),
  ]);

  const lang = normalizeTelegramLang(
    linkRow?.preferred_lang || stateRow?.preferred_lang || 'OM',
  );
  const linkState = safeParseJson<TelegramConversationState>(linkRow?.state_json, {});
  const tempState = safeParseJson<TelegramConversationState>(stateRow?.state_json, {});
  const mergedState: TelegramConversationState = {
    ...linkState,
    ...tempState,
    findIdAttempts: tempState.findIdAttempts ?? linkState.findIdAttempts,
    activeWizardMessageId: tempState.activeWizardMessageId ?? linkState.activeWizardMessageId,
    lastPromptMessageId: tempState.lastPromptMessageId ?? linkState.lastPromptMessageId,
    transientPromptIds: tempState.transientPromptIds ?? linkState.transientPromptIds,
  };
  return {link: linkRow ?? null, lang, state: mergedState};
}

function isVerifiedLinkRecord(link: TelegramLinkRow | null): boolean {
  if (!link) return false;
  const id = (link.linked_record_id || '').trim();
  return id !== '' && id !== 'DRAFT' && !id.startsWith('APP-');
}

function isVerifiedStudentLink(link: TelegramLinkRow | null): boolean {
  return isVerifiedLinkRecord(link) && link?.role === 'STUDENT';
}

function isVerifiedTeacherLink(link: TelegramLinkRow | null): boolean {
  return isVerifiedLinkRecord(link) && link?.role === 'TEACHER';
}

function isVerifiedAdminLink(link: TelegramLinkRow | null): boolean {
  return isVerifiedLinkRecord(link) && link?.role === 'ADMIN';
}

async function saveChatState(
  db: D1Database,
  chatId: string,
  lang: TelegramLang,
  state: TelegramConversationState,
  linkRow: TelegramLinkRow | null,
  forcePersistLink = false,
): Promise<TelegramLinkRow | null> {
  const now = new Date().toISOString();
  const stateJson = Object.keys(state).length > 0 ? JSON.stringify(state) : null;
  await db
    .prepare(
      `INSERT INTO telegram_chat_states (chat_id, preferred_lang, state_json, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT (chat_id) DO UPDATE SET
         preferred_lang = excluded.preferred_lang,
         state_json = excluded.state_json,
         updated_at = excluded.updated_at`,
    )
    .bind(chatId, lang, stateJson, now)
    .run();

  if (linkRow) {
    await db
      .prepare(
        `UPDATE telegram_links SET preferred_lang = ?, state_json = ?, updated_at = ? WHERE chat_id = ?`,
      )
      .bind(lang, stateJson, now, chatId)
      .run();
    return {
      ...linkRow,
      preferred_lang: lang,
      state_json: stateJson,
      updated_at: now,
    };
  }

  const hasTrackedDraftOrWizard = Boolean(
    forcePersistLink ||
      state.reg ||
      state.step ||
      state.activeWizardMessageId ||
      state.lastPromptMessageId ||
      (state.transientPromptIds && state.transientPromptIds.length > 0),
  );
  if (hasTrackedDraftOrWizard) {
    await db
      .prepare(
        `INSERT INTO telegram_links (chat_id, role, linked_record_id, section_id, preferred_lang, state_json, linked_at, updated_at)
         VALUES (?, 'STUDENT', 'DRAFT', NULL, ?, ?, ?, ?)
         ON CONFLICT (chat_id) DO UPDATE SET
           preferred_lang = excluded.preferred_lang,
           state_json = excluded.state_json,
           updated_at = excluded.updated_at`,
      )
      .bind(chatId, lang, stateJson, now, now)
      .run();
    return {
      chat_id: chatId,
      role: 'STUDENT',
      linked_record_id: 'DRAFT',
      section_id: null,
      preferred_lang: lang,
      state_json: stateJson,
      linked_at: now,
      updated_at: now,
    };
  }

  return null;
}

function collectBotTransientIds(state: TelegramConversationState): number[] {
  const ids: number[] = [];
  if (typeof state.activeWizardMessageId === 'number') ids.push(state.activeWizardMessageId);
  if (typeof state.lastPromptMessageId === 'number') ids.push(state.lastPromptMessageId);
  if (Array.isArray(state.transientPromptIds)) {
    for (const id of state.transientPromptIds) {
      if (typeof id === 'number') ids.push(id);
    }
  }
  if (state.reg) {
    if (typeof state.reg.activeWizardMessageId === 'number') ids.push(state.reg.activeWizardMessageId);
    if (typeof state.reg.lastPromptMessageId === 'number') ids.push(state.reg.lastPromptMessageId);
    if (Array.isArray(state.reg.transientPromptIds)) {
      for (const id of state.reg.transientPromptIds) {
        if (typeof id === 'number') ids.push(id);
      }
    }
  }
  return ids;
}

async function sendBotTransientPrompt(
  botToken: string,
  env: TelegramBotEnv,
  chatId: string,
  lang: TelegramLang,
  nextState: TelegramConversationState,
  linkRow: TelegramLinkRow | null,
  htmlText: string,
  inlineKeyboard?: InlineButton[][],
  priorState?: TelegramConversationState,
  preferredMessageId?: number,
  ...extraDeleteIds: Array<number | undefined | null>
): Promise<TelegramLinkRow | null> {
  // Always delete user's transient input message(s) cleanly inside isolated try/catch
  if (extraDeleteIds.length > 0) {
    await cleanTrackedMessages(botToken, chatId, deleteTelegramMessage, extraDeleteIds);
  }

  const slotForState = (st: TelegramConversationState): TelegramCardSlot | undefined => {
    switch (st.step) {
      case 'await_status_code':
        return 'status_tracker';
      case 'findid_name':
      case 'findid_dob':
      case 'findid_phone':
        return 'find_enr_id';
      case 'link_id':
      case 'link_password':
        return st.pendingLinkRoleHint === 'TEACHER' ? 'teacher_portal' : 'student_login';
      case 'await_lang_pick':
        return 'menu';
      default:
        return undefined;
    }
  };

  const existingWizardId =
    preferredMessageId ??
    priorState?.activeWizardMessageId ??
    priorState?.lastPromptMessageId ??
    priorState?.reg?.activeWizardMessageId;
  const targetSlot = slotForState(nextState);

  if (targetSlot) {
    if (!existingWizardId && priorState) {
      await cleanTrackedMessages(
        botToken,
        chatId,
        deleteTelegramMessage,
        collectBotTransientIds(priorState),
      );
    }
    const pendingState: TelegramConversationState = {
      ...nextState,
      ...(existingWizardId
        ? {
            activeWizardMessageId: existingWizardId,
            lastPromptMessageId: existingWizardId,
            transientPromptIds: [existingWizardId],
          }
        : {}),
    };
    let updatedLink = await saveChatState(env.DB, chatId, lang, pendingState, linkRow);
    const rendered = await renderBotCard(
      botToken,
      chatId,
      env,
      targetSlot,
      htmlText,
      inlineKeyboard,
      existingWizardId,
      {allowLongSplit: true},
    );
    if (rendered.ok && rendered.messageId) {
      const trackedIds = Array.from(
        new Set(
          [rendered.messageId, rendered.secondaryMessageId].filter(
            (id): id is number => typeof id === 'number' && Number.isInteger(id) && id > 0,
          ),
        ),
      );
      updatedLink = await saveChatState(
        env.DB,
        chatId,
        lang,
        {
          ...nextState,
          activeWizardMessageId: rendered.messageId,
          lastPromptMessageId: rendered.messageId,
          transientPromptIds: trackedIds,
        },
        updatedLink,
      );
      return updatedLink;
    }
    if (!rendered.ok && existingWizardId) {
      await cleanTrackedMessages(botToken, chatId, deleteTelegramMessage, [existingWizardId]);
    }
    return updatedLink;
  }

  if (existingWizardId) {
    const editedState: TelegramConversationState = {
      ...nextState,
      activeWizardMessageId: existingWizardId,
      lastPromptMessageId: existingWizardId,
      transientPromptIds: [existingWizardId],
    };
    const updatedLink = await saveChatState(env.DB, chatId, lang, editedState, linkRow);
    const edited = await editTelegramMessage(
      botToken,
      chatId,
      existingWizardId,
      htmlText,
      inlineKeyboard,
    );
    if (edited.ok) {
      return updatedLink;
    }
    // Message was too old or uneditable — remove stale card if possible and fall back to sendMessage
    await cleanTrackedMessages(botToken, chatId, deleteTelegramMessage, [existingWizardId]);
  } else if (priorState) {
    // Launching via slash command with no preferred message: clear any orphaned prior wizard prompt
    await cleanTrackedMessages(botToken, chatId, deleteTelegramMessage, collectBotTransientIds(priorState));
  }

  const preSendState: TelegramConversationState = {
    ...nextState,
    activeWizardMessageId: undefined,
    lastPromptMessageId: undefined,
    transientPromptIds: undefined,
  };
  let updatedLink = await saveChatState(env.DB, chatId, lang, preSendState, linkRow);
  const sent = await sendTelegramMessageWithId(botToken, chatId, htmlText, inlineKeyboard);
  if (sent.messageId) {
    updatedLink = await saveChatState(
      env.DB,
      chatId,
      lang,
      {
        ...preSendState,
        activeWizardMessageId: sent.messageId,
        lastPromptMessageId: sent.messageId,
        transientPromptIds: [sent.messageId],
      },
      updatedLink,
    );
  }
  return updatedLink;
}

async function editOrSendWithKeyboard(
  botToken: string,
  chatId: string,
  htmlText: string,
  inlineKeyboard?: InlineButton[][],
  targetMessageId?: number,
  isCaptionMessage?: boolean,
): Promise<number | undefined> {
  if (targetMessageId) {
    const edited = await editTelegramMessage(
      botToken,
      chatId,
      targetMessageId,
      htmlText,
      inlineKeyboard,
      isCaptionMessage,
    );
    if (edited.ok) {
      return targetMessageId;
    }
  }
  const sent = await sendTelegramMessageWithId(botToken, chatId, htmlText, inlineKeyboard);
  if (targetMessageId && sent.messageId && sent.messageId !== targetMessageId) {
    await deleteTelegramMessage(botToken, chatId, targetMessageId);
  }
  return sent.messageId;
}

async function restoreMainMenuInPlace(
  botToken: string,
  env: TelegramBotEnv,
  chatId: string,
  lang: TelegramLang,
  publicOrigin: string,
  link: TelegramLinkRow | null,
  isAdminChat: boolean,
  targetMessageId?: number,
  prefixBanner?: string,
  isCaptionMessage?: boolean,
): Promise<void> {
  const t = LABELS[lang];
  const body = prefixBanner
    ? `${prefixBanner}\n\n${t.schoolTitle}\n${t.welcomeIntro}`
    : `${t.schoolTitle}\n${t.welcomeIntro}`;
  await renderBotCard(
    botToken,
    chatId,
    env,
    'menu',
    body,
    buildMainMenuKeyboard(lang, publicOrigin, link, isAdminChat),
    targetMessageId,
    {allowLongSplit: true, isCaptionMessage},
  );
}

function buildWizardHandlers(
  env: TelegramBotEnv,
  deps: TelegramBotDeps,
  chatId: string,
  lang: TelegramLang,
  initialAttempts: number[] | undefined,
  initialLink: TelegramLinkRow | null,
): {
  wizardDeps: EnrollmentWizardDeps;
  persistDraft: (next?: TelegramRegDraft) => Promise<void>;
  clearDraftAndLinkApp: (applicationCode: string) => Promise<void>;
} {
  let activeLink = initialLink;
  const wizardDeps: EnrollmentWizardDeps = {
    callTelegramApi,
    sendTelegramMessage,
    sendTelegramMessageWithId,
    sendTelegramPhotoBytes,
    sendCelebrationMedia: async (bToken, cId, wEnv) =>
      sendCelebrationMedia(bToken, cId, wEnv as unknown as TelegramBotEnv),
    editTelegramMessage,
    renderBotCard: async (
      bToken,
      cId,
      slotKey,
      htmlCaption,
      inlineKeyboard,
      targetMessageId,
      opts,
    ) => renderBotCard(bToken, cId, env, slotKey, htmlCaption, inlineKeyboard, targetMessageId, opts),
    deleteTelegramMessage,
    readPublicEnrollmentConfig: deps.readPublicEnrollmentConfig,
    resolvePublicSiteOrigin: (wEnv, req) =>
      deps.resolvePublicSiteOrigin(wEnv as unknown as TelegramBotEnv, req),
    normalizePhoneComparable: deps.normalizePhoneComparable,
    extractEmergencyNumber: deps.extractEmergencyNumber,
    extractEmergencyName: deps.extractEmergencyName,
    ...(deps.checkEnrollmentFieldDuplicate
      ? {
          checkEnrollmentFieldDuplicate: (wEnv, field, rawValue, opts) =>
            deps.checkEnrollmentFieldDuplicate!(
              wEnv as unknown as TelegramBotEnv,
              field,
              rawValue,
              opts,
            ),
        }
      : {}),
    isEnrollmentPaused: (wEnv) => deps.isEnrollmentPaused(wEnv as unknown as TelegramBotEnv),
  };

  const persistDraft = async (next?: TelegramRegDraft): Promise<void> => {
    const activeId = next?.activeWizardMessageId ?? next?.lastPromptMessageId;
    const nextState: TelegramConversationState = {
      ...(initialAttempts ? {findIdAttempts: initialAttempts} : {}),
      ...(activeId ? {activeWizardMessageId: activeId} : {}),
      ...(next?.lastPromptMessageId ? {lastPromptMessageId: next.lastPromptMessageId} : {}),
      ...(next?.transientPromptIds?.length ? {transientPromptIds: next.transientPromptIds} : {}),
      ...(next ? {reg: next} : {}),
    };
    activeLink = await saveChatState(env.DB, chatId, lang, nextState, activeLink);
  };

  const clearDraftAndLinkApp = async (applicationCode: string): Promise<void> => {
    const now = new Date().toISOString();
    const cleanedState: TelegramConversationState = initialAttempts
      ? {findIdAttempts: initialAttempts}
      : {};
    const stateJson = Object.keys(cleanedState).length > 0 ? JSON.stringify(cleanedState) : null;

    await env.DB.prepare(
      `INSERT INTO telegram_chat_states (chat_id, preferred_lang, state_json, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT (chat_id) DO UPDATE SET
         preferred_lang = excluded.preferred_lang,
         state_json = excluded.state_json,
         updated_at = excluded.updated_at`,
    )
      .bind(chatId, lang, stateJson, now)
      .run();

    if (isVerifiedLinkRecord(activeLink)) {
      await env.DB.prepare(
        `UPDATE telegram_links SET preferred_lang = ?, state_json = ?, updated_at = ? WHERE chat_id = ?`,
      )
        .bind(lang, stateJson, now, chatId)
        .run();
    } else {
      await env.DB.prepare(
        `INSERT INTO telegram_links (chat_id, role, linked_record_id, section_id, preferred_lang, state_json, linked_at, updated_at)
         VALUES (?, 'STUDENT', ?, NULL, ?, ?, ?, ?)
         ON CONFLICT (chat_id) DO UPDATE SET
           role = 'STUDENT',
           linked_record_id = excluded.linked_record_id,
           section_id = NULL,
           preferred_lang = excluded.preferred_lang,
           state_json = excluded.state_json,
           updated_at = excluded.updated_at`,
      )
        .bind(chatId, applicationCode, lang, stateJson, now, now)
        .run();
    }
  };

  return {wizardDeps, persistDraft, clearDraftAndLinkApp};
}

function buildPortalLaunchButton(label: string, publicOrigin: string): InlineButton | null {
  const clean = publicOrigin.trim().replace(/\/+$/, '');
  if (!clean) return null;
  if (/^https:\/\//i.test(clean)) {
    return {text: label, web_app: {url: clean}};
  }
  return {text: label, url: clean};
}

function resolveEnvPublicOrigin(env: TelegramBotEnv): string {
  const explicitUrl = env.PUBLIC_SITE_URL?.trim();
  if (explicitUrl && /^https?:\/\//i.test(explicitUrl)) {
    return explicitUrl.replace(/\/+$/, '');
  }
  const explicitOrigin = env.PUBLIC_SITE_ORIGIN?.trim();
  if (explicitOrigin && /^https?:\/\//i.test(explicitOrigin)) {
    return explicitOrigin.replace(/\/+$/, '');
  }
  const origins = env.ALLOWED_ORIGINS?.split(',').map((o) => o.trim()).filter(Boolean) || [];
  const httpsOrigin = origins.find((o) => o.startsWith('https://'));
  if (httpsOrigin) return httpsOrigin.replace(/\/+$/, '');
  if (origins[0]) return origins[0].replace(/\/+$/, '');
  return '';
}

function mainMenuButtonRow(lang: TelegramLang): InlineButton[] {
  const label =
    lang === 'AM' ? '🏠 ዋና ማውጫ' : lang === 'EN' ? '🏠 Main Menu' : '🏠 Menu Guddaa';
  return [{text: label, callback_data: 'menu:home'}];
}

function getStudentPortalInlineKeyboard(lang: TelegramLang): InlineButton[][] {
  if (lang === 'AM') {
    return [
      [
        {text: '🪪 መታወቂያ (PDF)', callback_data: 'stu_cmd:idpdf'},
        {text: '📊 ውጤት (Marks)', callback_data: 'stu_cmd:marks'},
      ],
      [
        {text: '📚 የቤት ስራዎች', callback_data: 'stu_cmd:tasks'},
        {text: '📢 ማስታወቂያዎች', callback_data: 'stu_cmd:notices'},
      ],
      [
        {text: '🎬 ቲቶሪያል', callback_data: 'menu:tutorial'},
        {text: '🏠 ዋና ማውጫ', callback_data: 'menu:home'},
        {text: '🔓 አቋርጥ', callback_data: 'stu_cmd:unlink'},
      ],
    ];
  }
  if (lang === 'EN') {
    return [
      [
        {text: '🪪 ID Card (PDF)', callback_data: 'stu_cmd:idpdf'},
        {text: '📊 Marks', callback_data: 'stu_cmd:marks'},
      ],
      [
        {text: '📚 Tasks & Notes', callback_data: 'stu_cmd:tasks'},
        {text: '📢 Notices', callback_data: 'stu_cmd:notices'},
      ],
      [
        {text: '🎬 Tutorial', callback_data: 'menu:tutorial'},
        {text: '🏠 Main Menu', callback_data: 'menu:home'},
        {text: '🔓 Unlink', callback_data: 'stu_cmd:unlink'},
      ],
    ];
  }
  return [
    [
      {text: '🪪 ID Card (PDF)', callback_data: 'stu_cmd:idpdf'},
      {text: '📊 Qabxii (Marks)', callback_data: 'stu_cmd:marks'},
    ],
    [
      {text: '📚 Hojiilee Manaa', callback_data: 'stu_cmd:tasks'},
      {text: '📢 Beeksisa', callback_data: 'stu_cmd:notices'},
    ],
    [
      {text: '🎬 Tutorial', callback_data: 'menu:tutorial'},
      {text: '🏠 Menu Guddaa', callback_data: 'menu:home'},
      {text: '🔓 Addaan Kuti', callback_data: 'stu_cmd:unlink'},
    ],
  ];
}

function buildMainMenuKeyboard(
  lang: TelegramLang,
  publicOrigin: string,
  link: TelegramLinkRow | null,
  isAdminChat: boolean,
): InlineButton[][] {
  const t = LABELS[lang];
  const cleanOrigin = publicOrigin.trim().replace(/\/+$/, '');
  const rows: InlineButton[][] = [
    [
      {text: t.btnEnrollOnline, callback_data: 'reg:start'},
      {text: t.btnStatus, callback_data: 'menu:status'},
    ],
    [
      {text: t.btnFindId, callback_data: 'menu:findid'},
      {text: t.btnStudentPortal, callback_data: 'menu:student'},
    ],
    [
      {text: t.btnTeacherPortal, callback_data: 'menu:teacher'},
      {text: t.btnLang, callback_data: 'menu:lang'},
    ],
  ];

  if (cleanOrigin) {
    rows.push([
      {text: t.btnTutorial, callback_data: 'menu:tutorial'},
      {text: t.btnAbout, url: `${cleanOrigin}/?about=1`},
    ]);
    rows.push([
      {text: t.btnEnroll, url: `${cleanOrigin}/?enroll=1`},
      {text: t.btnVerify, url: `${cleanOrigin}/?verify=1`},
    ]);
  } else {
    rows.push([{text: t.btnTutorial, callback_data: 'menu:tutorial'}]);
  }

  if (isVerifiedStudentLink(link)) {
    const idBtnLabel =
      lang === 'AM' ? '🪪 መታወቂያ (PDF)' : lang === 'EN' ? '🪪 ID Card' : '🪪 ID Card (PDF)';
    rows.push([
      {text: idBtnLabel, callback_data: 'stu_cmd:idpdf'},
      {text: t.btnMarks, callback_data: 'stu_cmd:marks'},
    ]);
    rows.push([
      {text: t.btnTasks, callback_data: 'stu_cmd:tasks'},
      {text: t.btnNotices, callback_data: 'stu_cmd:notices'},
    ]);
    rows.push([{text: t.btnUnlink, callback_data: 'stu_cmd:unlink'}]);
  } else if (isVerifiedTeacherLink(link)) {
    rows.push([
      {text: t.btnMyClasses, callback_data: 'action:myclasses'},
      {text: "📅 Today's Periods", callback_data: 'action:t_today'},
    ]);
    rows.push([
      {text: '📋 My Homeroom', callback_data: 'action:t_homeroom'},
      {text: '📢 Quick Class Note', callback_data: 'action:t_note'},
    ]);
    rows.push([{text: t.btnUnlink, callback_data: 'action:unlink'}]);
  }

  if (isAdminChat || isVerifiedAdminLink(link)) {
    rows.push([
      {text: t.btnPending, callback_data: 'action:pending'},
      {text: t.btnSummary, callback_data: 'action:summary'},
    ]);
  }

  rows.push([{text: t.btnClean, callback_data: 'action:clean'}]);

  const miniAppBtn = buildPortalLaunchButton(t.btnOpenMiniApp, cleanOrigin);
  if (miniAppBtn) {
    rows.push([miniAppBtn]);
  }
  return rows;
}

function formatCategoryBadge(
  studentType: string,
  subtype: string | null | undefined,
): string {
  if (studentType === 'New') {
    return subtype === 'TRANSFERRED' ? 'Transferred' : 'Grade 9';
  }
  if (studentType === 'Promoted' || studentType === 'Repeated') {
    return studentType;
  }
  return 'Applicant';
}

async function sendApplicationStatusResult(
  botToken: string,
  chatId: string,
  lang: TelegramLang,
  env: TelegramBotEnv,
  rawCode: string,
  state?: TelegramConversationState,
  linkRow?: TelegramLinkRow | null,
  ...extraDeleteIds: Array<number | undefined | null>
): Promise<boolean> {
  const t = LABELS[lang];
  const code = rawCode.trim().toUpperCase();
  if (!/^APP-\d{4}-\d{4,6}$/.test(code)) {
    if (state) {
      await sendBotTransientPrompt(
        botToken,
        env,
        chatId,
        lang,
        {step: 'await_status_code', findIdAttempts: state.findIdAttempts},
        linkRow ?? null,
        t.invalidAppCode,
        [[{text: t.btnCancel, callback_data: 'action:cancel'}]],
        state,
        undefined,
        ...extraDeleteIds,
      );
    } else {
      await sendTelegramMessage(botToken, chatId, t.invalidAppCode, [
        [{text: t.btnCancel, callback_data: 'action:cancel'}],
      ]);
    }
    return false;
  }

  if (state || extraDeleteIds.length > 0) {
    await cleanTrackedMessages(botToken, chatId, deleteTelegramMessage, [
      ...(state ? collectBotTransientIds(state) : []),
      ...extraDeleteIds,
    ]);
  }

  const row = await env.DB.prepare(
    `SELECT application_code, student_type, new_admission_subtype, expected_fee_etb, decision_status,
            admin_feedback, assigned_enrollment_id, assigned_grade, assigned_section, submitted_at
     FROM online_enrollments
     WHERE application_code = ?
     LIMIT 1`,
  )
    .bind(code)
    .first<{
      application_code: string;
      student_type: string;
      new_admission_subtype: string | null;
      expected_fee_etb: number | null;
      decision_status: 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED';
      admin_feedback: string;
      assigned_enrollment_id: string | null;
      assigned_grade: number | null;
      assigned_section: string | null;
      submitted_at: string;
    }>();

  if (!row) {
    await editOrSendWithKeyboard(
      botToken,
      chatId,
      t.appNotFound,
      [mainMenuButtonRow(lang)],
      state?.activeWizardMessageId ?? state?.lastPromptMessageId,
    );
    return true;
  }

  const categoryLabel = formatCategoryBadge(row.student_type, row.new_admission_subtype);
  const statusLabel =
    row.decision_status === 'APPROVED'
      ? t.statusApproved
      : row.decision_status === 'REJECTED'
        ? t.statusRejected
        : t.statusPending;
  const feeValue = Number(row.expected_fee_etb ?? 0);

  const statusIcon =
    row.decision_status === 'APPROVED'
      ? '✅'
      : row.decision_status === 'REJECTED'
        ? '⚠️'
        : '⏳';
  const lines: string[] = [
    `📋 <b>APPLICATION STATUS REPORT</b>`,
    `<i>Biftu Bari Secondary School • Registrar’s Office</i>`,
    '',
    `🆔 <b>Application Code:</b> <code>${escapeHtml(row.application_code)}</code>`,
    `🎓 <b>Category:</b> ${escapeHtml(categoryLabel)}`,
    `💳 <b>Registration Fee:</b> ${escapeHtml(feeValue.toLocaleString())} ETB`,
    `${statusIcon} <b>Current Status:</b> ${escapeHtml(statusLabel)}`,
  ];

  if (row.decision_status === 'APPROVED') {
    if (row.assigned_enrollment_id) {
      lines.push(`🪪 <b>Official Student ID:</b> <code>${escapeHtml(row.assigned_enrollment_id)}</code>`);
    }
    if (row.assigned_grade || row.assigned_section) {
      lines.push(
        `🏫 <b>Assigned Class:</b> Grade ${escapeHtml(row.assigned_grade ?? '')}${escapeHtml(row.assigned_section ?? '')}`,
      );
    }
    lines.push(
      `\n<blockquote>✅ Your Student ID is ready! Tap <code>/link</code> with your ENR ID and password to download your two-sided ID PDF (<code>/id</code>) — see 🎬 Tutorial (<code>/tutorial</code>) if you need help.</blockquote>`,
    );
  } else if (row.decision_status === 'REJECTED') {
    const note = row.admin_feedback?.trim()
      ? `\n\n📝 <b>Office Note:</b> ${escapeHtml(row.admin_feedback.trim().slice(0, 300))}`
      : '';
    lines.push(
      `${note}\n<blockquote>Please review the note above, correct your details, and submit again using <code>/enroll</code>.</blockquote>`,
    );
  } else {
    lines.push(
      `\n<blockquote>⏳ Our Registrar’s Office is reviewing your submitted documents and bank receipt. You will receive an automatic update right in this chat once finalized.</blockquote>`,
    );
  }

  const statusKb: InlineButton[][] =
    row.decision_status === 'APPROVED'
      ? [
          [{text: t.btnTutorialCompact, callback_data: 'menu:tutorial'}],
          mainMenuButtonRow(lang),
        ]
      : [mainMenuButtonRow(lang)];

  await renderBotCard(
    botToken,
    chatId,
    env,
    'status_tracker',
    lines.join('\n'),
    statusKb,
    undefined,
    {allowLongSplit: true},
  );
  return true;
}

async function sendStudentMarks(
  botToken: string,
  chatId: string,
  lang: TelegramLang,
  env: TelegramBotEnv,
  studentId: string,
  targetMessageId?: number,
  isCaptionMessage?: boolean,
): Promise<{messageId?: number; secondaryMessageId?: number}> {
  const t = LABELS[lang];
  const [studentRes, marksRes, subjectsRes, settingsRes, foldersRes] = await Promise.all([
    env.DB.prepare(
      `SELECT payload_json, deleted_at FROM sync_records WHERE collection = 'students' AND record_id = ? LIMIT 1`,
    )
      .bind(studentId)
      .first<{payload_json: string; deleted_at: string | null}>(),
    env.DB.prepare(
      `SELECT payload_json FROM sync_records WHERE collection = 'marks' AND deleted_at IS NULL AND json_extract(payload_json, '$.studentId') = ?`,
    )
      .bind(studentId)
      .all<{payload_json: string}>(),
    env.DB.prepare(
      `SELECT payload_json FROM sync_records WHERE collection = 'subjects' AND deleted_at IS NULL`,
    ).all<{payload_json: string}>(),
    env.DB.prepare(
      `SELECT payload_json FROM sync_records WHERE collection = 'settings' AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 1`,
    ).first<{payload_json: string}>(),
    env.DB.prepare(
      `SELECT record_id, payload_json FROM sync_records WHERE collection = 'classFolders' AND deleted_at IS NULL`,
    ).all<{record_id: string; payload_json: string}>(),
  ]);

  if (!studentRes || studentRes.deleted_at) {
    const shownId = await editOrSendWithKeyboard(
      botToken,
      chatId,
      t.noMarks,
      getStudentPortalInlineKeyboard(lang),
      targetMessageId,
      isCaptionMessage,
    );
    return {messageId: shownId};
  }

  const student = safeParseJson<Record<string, unknown>>(studentRes.payload_json, {});
  const settings = safeParseJson<Record<string, unknown>>(settingsRes?.payload_json, {});
  const academicYear =
    typeof settings.academicYear === 'string' && settings.academicYear.trim()
      ? settings.academicYear.trim()
      : typeof student.academicYear === 'string'
        ? student.academicYear
        : '2019';
  const activeSemester: 'S1' | 'S2' = settings.activeSemester === 'S2' ? 'S2' : 'S1';
  const showDetailedMarks = settings.showDetailedStudentMarks === true;
  const defaultPassMark =
    typeof settings.passMark === 'number' && Number.isFinite(settings.passMark)
      ? settings.passMark
      : 50;

  let classLabel = '—';
  const folderId = typeof student.folderId === 'string' ? student.folderId : '';
  if (folderId) {
    for (const r of foldersRes.results || []) {
      if (r.record_id === folderId) {
        const f = safeParseJson<{label?: unknown}>(r.payload_json, {});
        classLabel = typeof f.label === 'string' && f.label.trim() ? f.label.trim() : folderId;
        break;
      }
    }
  } else if (student.grade) {
    classLabel = `Grade ${String(student.grade)}${typeof student.section === 'string' ? student.section : ''}`;
  }

  const subjectMap = new Map<string, {name: string; passThreshold: number}>();
  for (const row of subjectsRes.results || []) {
    const sub = safeParseJson<Record<string, unknown>>(row.payload_json, {});
    if (typeof sub.id === 'string' && !sub.deletedAt && sub.status !== 'archived') {
      subjectMap.set(sub.id, {
        name: typeof sub.name === 'string' ? sub.name : sub.id,
        passThreshold:
          typeof sub.passThreshold === 'number' && Number.isFinite(sub.passThreshold)
            ? sub.passThreshold
            : defaultPassMark,
      });
    }
  }

  const semMarks: Array<Record<string, unknown>> = [];
  for (const row of marksRes.results || []) {
    const m = safeParseJson<Record<string, unknown>>(row.payload_json, {});
    if (!m || m.deletedAt || m.studentId !== studentId) continue;
    if (academicYear && m.academicYear && m.academicYear !== academicYear) continue;
    if (m.semester === activeSemester) semMarks.push(m);
  }

  if (semMarks.length === 0) {
    const shownId = await editOrSendWithKeyboard(
      botToken,
      chatId,
      t.noMarks,
      getStudentPortalInlineKeyboard(lang),
      targetMessageId,
      isCaptionMessage,
    );
    return {messageId: shownId};
  }

  const studentName = String(student.fullName || studentId).slice(0, 40);
  const studentHeader = [
    `📊 <b>STUDENT MARKS &amp; GRADES</b>`,
    `<i>Biftu Bari Secondary School • ${escapeHtml(activeSemester)} (${escapeHtml(academicYear)} E.C.)</i>`,
    '',
    `👤 <b>Student Name:</b> ${escapeHtml(studentName)}`,
    `🆔 <b>Student ID:</b> <code>${escapeHtml(studentId)}</code>`,
    `🏫 <b>Class:</b> ${escapeHtml(classLabel)}`,
  ].join('\n');
  const lines: string[] = [studentHeader, ''];

  let sum = 0;
  let graded = 0;
  semMarks.sort((a, b) => {
    const subA = subjectMap.get(String(a.subjectId || ''))?.name || String(a.subjectId || '');
    const subB = subjectMap.get(String(b.subjectId || ''))?.name || String(b.subjectId || '');
    return subA.localeCompare(subB);
  });

  const subjectCards: string[] = [];
  for (const m of semMarks) {
    const subId = typeof m.subjectId === 'string' ? m.subjectId : '';
    const meta = subjectMap.get(subId);
    const name = meta?.name || subId;
    const pass = meta?.passThreshold ?? defaultPassMark;
    const absentSkip = Boolean(m.absentSkip);
    const continuous = Number(m.continuous ?? 0);
    const midterm = Number(m.midterm ?? 0);
    const finalExam = Number(m.finalExam ?? 0);
    const total = Number(m.total ?? continuous + midterm + finalExam);

    if (absentSkip) {
      subjectCards.push(`⚪ <b>${escapeHtml(name)}</b> · <i>Absent / Skipped</i>`);
      continue;
    }

    sum += total;
    graded += 1;
    const statusIcon = total >= pass ? '✅' : '⚠️';

    if (!showDetailedMarks) {
      subjectCards.push(`${statusIcon} <b>${escapeHtml(name)}:</b> ${total.toFixed(1)} / 100`);
    } else {
      const comps = Array.isArray(m.components) && m.components.length > 0
        ? m.components
            .map((c: unknown) => {
              const obj = c as {label?: unknown; score?: unknown};
              return `${escapeHtml(String(obj.label || 'Part').slice(0, 20))}: ${Number(obj.score ?? 0)}`;
            })
            .join(' · ')
        : `CA ${continuous} · Mid ${midterm} · Final ${finalExam}`;
      subjectCards.push(
        `${statusIcon} <b>${escapeHtml(name)}:</b> ${total.toFixed(1)} / 100\n   <i>${comps}</i>`,
      );
    }
  }

  lines.push(subjectCards.join('\n'));

  if (graded > 0) {
    lines.push(
      `\n<blockquote>📈 <b>Semester Average:</b> ${(sum / graded).toFixed(2)}% • <b>Subjects Graded:</b> ${graded}</blockquote>`,
    );
  }
  if (!showDetailedMarks) {
    lines.push(t.detailedHiddenNote);
  }

  const rendered = await renderBotCard(
    botToken,
    chatId,
    env,
    'student_marks',
    lines.join('\n'),
    getStudentPortalInlineKeyboard(lang),
    targetMessageId,
    {
      allowLongSplit: true,
      isCaptionMessage,
      headerCaption: studentHeader,
    },
  );
  return {messageId: rendered.messageId, secondaryMessageId: rendered.secondaryMessageId};
}

interface SectionMaterialTaskRow {
  material_id: string;
  title: string;
  category: string;
  subject_id: string | null;
  body_text: string;
  due_date_ec: string | null;
  due_date_gc: string | null;
  author_name: string;
  attachment_r2_key: string | null;
  attachment_name: string | null;
  attachment_mime: string | null;
}

function sanitizeDownloadFilename(raw: string, fallback = 'Study-Material'): string {
  const cleaned = (raw || '')
    .normalize('NFKD')
    .replace(/[\u0000-\u001F\u007F/\\:*?"<>|]+/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 60);
  return cleaned || fallback;
}

function formatMaterialDueLine(dueEc: string | null, dueGc: string | null): string {
  const ec = dueEc?.trim();
  const gc = dueGc?.trim();
  if (ec && gc) return `${ec} E.C. / ${gc} G.C.`;
  if (ec) return `${ec} E.C.`;
  if (gc) return `${gc} G.C.`;
  return '';
}

function buildMaterialDownloadButtons(
  rows: SectionMaterialTaskRow[],
  lang: TelegramLang,
): InlineButton[][] {
  const buttons: InlineButton[] = [];
  const top = rows.slice(0, 6);
  for (let idx = 0; idx < top.length; idx++) {
    const m = top[idx];
    const callbackData = `stu:dl_mat:${m.material_id}`;
    if (!m.material_id || callbackData.length > 64) continue;
    const rawTitle = (m.title || '').trim();
    const shortTitle = rawTitle.length > 16 ? `${rawTitle.slice(0, 15)}…` : rawTitle || `Item ${idx + 1}`;
    const label =
      lang === 'AM'
        ? `📥 አውርድ #${idx + 1}: ${shortTitle}`
        : lang === 'EN'
          ? `📥 Download #${idx + 1}: ${shortTitle}`
          : `📥 Buufadhu #${idx + 1}: ${shortTitle}`;
    buttons.push({text: label, callback_data: callbackData});
  }

  const buttonRows: InlineButton[][] = [];
  for (let i = 0; i < buttons.length; i += 2) {
    buttonRows.push(buttons.slice(i, i + 2));
  }
  return buttonRows;
}

async function handleStudentMaterialDownload(
  botToken: string,
  chatId: string,
  lang: TelegramLang,
  env: TelegramBotEnv,
  link: TelegramLinkRow,
  materialId: string,
): Promise<void> {
  if (!isVerifiedStudentLink(link) || !link.section_id || !materialId.trim()) {
    await callTelegramApi(botToken, 'sendMessage', {
      chat_id: chatId,
      text: LABELS[lang].notLinkedStudent,
      parse_mode: 'HTML',
    });
    return;
  }

  const material = await env.DB.prepare(
    `SELECT material_id, title, category, subject_id, body_text, due_date_ec, due_date_gc,
            author_name, attachment_r2_key, attachment_name, attachment_mime
     FROM section_materials
     WHERE material_id = ?
       AND section_id = ?
       AND deleted_at IS NULL
       AND category IN ('SHORT_NOTE', 'WORKSHEET', 'ASSIGNMENT')
     LIMIT 1`,
  )
    .bind(materialId.trim(), link.section_id)
    .first<SectionMaterialTaskRow>();

  if (!material) {
    const notFoundText =
      lang === 'AM'
        ? '⚠️ ይህ መረጃ አልተገኘም ወይም ለክፍልዎ አልተፈቀደም።'
        : lang === 'EN'
          ? '⚠️ This study material was not found or is not assigned to your section.'
          : '⚠️ Barruun kun hin argamne ykn kutaa keessaniif hin hayyamamne.';
    await callTelegramApi(botToken, 'sendMessage', {
      chat_id: chatId,
      text: notFoundText,
      parse_mode: 'HTML',
    });
    return;
  }

  const [folderRes, subjectsRes] = await Promise.all([
    env.DB.prepare(
      `SELECT payload_json FROM sync_records WHERE collection = 'classFolders' AND record_id = ? AND deleted_at IS NULL LIMIT 1`,
    )
      .bind(link.section_id)
      .first<{payload_json: string}>(),
    material.subject_id
      ? env.DB.prepare(
          `SELECT payload_json FROM sync_records WHERE collection = 'subjects' AND record_id = ? AND deleted_at IS NULL LIMIT 1`,
        )
          .bind(material.subject_id)
          .first<{payload_json: string}>()
      : Promise.resolve(null),
  ]);

  const fldObj = folderRes ? safeParseJson<{label?: unknown}>(folderRes.payload_json, {}) : {};
  const classLabel =
    typeof fldObj.label === 'string' && fldObj.label.trim() ? fldObj.label.trim() : link.section_id;
  const subjObj = subjectsRes ? safeParseJson<{name?: unknown}>(subjectsRes.payload_json, {}) : {};
  const subjectName =
    typeof subjObj.name === 'string' && subjObj.name.trim()
      ? subjObj.name.trim()
      : material.subject_id || '';
  const categoryLabel = material.category.replace(/_/g, ' ');
  const dueLine = formatMaterialDueLine(material.due_date_ec, material.due_date_gc);

  const captionLines = [
    `📚 <b>${escapeHtml(material.title)}</b> [<code>${escapeHtml(categoryLabel)}</code>]`,
    ...(subjectName ? [`📘 <b>Subject:</b> ${escapeHtml(subjectName)}`] : []),
    `🏫 <b>Class:</b> ${escapeHtml(classLabel)}`,
    `👤 <b>Teacher:</b> ${escapeHtml(material.author_name)}`,
    ...(dueLine ? [`📅 <b>Due Date:</b> ${escapeHtml(dueLine)}`] : []),
  ];
  const captionHtml = captionLines.join('\n');

  const r2Key = material.attachment_r2_key?.trim() || '';
  if (r2Key) {
    try {
      const obj = await env.MEDIA.get(r2Key);
      if (obj) {
        const bytes = await obj.arrayBuffer();
        const filename =
          material.attachment_name?.trim() ||
          `Biftu-Bari-${sanitizeDownloadFilename(material.title)}.pdf`;
        const contentType =
          material.attachment_mime?.trim() ||
          obj.httpMetadata?.contentType ||
          'application/octet-stream';
        const sent = await sendTelegramDocumentBytes(
          botToken,
          chatId,
          bytes,
          filename,
          contentType,
          captionHtml,
        );
        if (sent.ok) return;
      }
    } catch {
      // Fall through to polite error notice below if R2 fetch fails
    }
    const missingFileMsg =
      lang === 'AM'
        ? '⚠️ የተያያዘው ፋይል በአሁኑ ጊዜ ማውረድ አልተቻለም። እባክዎ ቆይተው ይሞክሩ።'
        : lang === 'EN'
          ? '⚠️ The attached file is temporarily unavailable in storage. Please try again later.'
          : '⚠️ Faayilli maxxanfame yeroof hin argamne. Maaloo turtanii irra deebi’aa yaalaa.';
    await callTelegramApi(botToken, 'sendMessage', {
      chat_id: chatId,
      text: missingFileMsg,
      parse_mode: 'HTML',
    });
    return;
  }

  // Case B — Text-only note: generate a clean, printable UTF-8 study sheet
  const sheetLines = [
    '==================================================',
    'BIFTU BARI SECONDARY SCHOOL — DIGITAL LEARNING HUB',
    '==================================================',
    `Title & Category : ${material.title} [${categoryLabel}]`,
    ...(subjectName ? [`Subject          : ${subjectName}`] : []),
    `Class & Section  : ${classLabel}`,
    `Teacher / Author : ${material.author_name}`,
    ...(dueLine ? [`Due Date         : ${dueLine}`] : []),
    '--------------------------------------------------',
    'FULL NOTE / INSTRUCTIONS',
    '--------------------------------------------------',
    material.body_text || '(No additional text provided.)',
    '==================================================',
    'Downloaded via @BiftuBariSchoolBot • Read offline anytime',
    '',
  ];
  const docBytes = new TextEncoder().encode(sheetLines.join('\n'));
  const docFilename = `Biftu-Bari-${sanitizeDownloadFilename(material.title)}.txt`;

  await sendTelegramDocumentBytes(
    botToken,
    chatId,
    docBytes,
    docFilename,
    'text/plain; charset=utf-8',
    captionHtml,
  );
}

async function sendStudentTasks(
  botToken: string,
  chatId: string,
  lang: TelegramLang,
  env: TelegramBotEnv,
  sectionId: string | null,
  studentId?: string | null,
  targetMessageId?: number,
  isCaptionMessage?: boolean,
): Promise<{messageId?: number; secondaryMessageId?: number}> {
  const t = LABELS[lang];
  if (!sectionId) {
    const shownId = await editOrSendWithKeyboard(
      botToken,
      chatId,
      t.noTasks,
      getStudentPortalInlineKeyboard(lang),
      targetMessageId,
      isCaptionMessage,
    );
    return {messageId: shownId};
  }

  const [matsRes, subjectsRes, studentRes, folderRes] = await Promise.all([
    env.DB.prepare(
      `SELECT material_id, title, category, subject_id, body_text, due_date_ec, due_date_gc,
              author_name, attachment_r2_key, attachment_name, attachment_mime
       FROM section_materials
       WHERE section_id = ?
         AND deleted_at IS NULL
         AND category IN ('SHORT_NOTE', 'WORKSHEET', 'ASSIGNMENT')
       ORDER BY updated_at DESC
       LIMIT 10`,
    )
      .bind(sectionId)
      .all<SectionMaterialTaskRow>(),
    env.DB.prepare(
      `SELECT payload_json FROM sync_records WHERE collection = 'subjects' AND deleted_at IS NULL`,
    ).all<{payload_json: string}>(),
    studentId
      ? env.DB.prepare(
          `SELECT payload_json FROM sync_records WHERE collection = 'students' AND record_id = ? AND deleted_at IS NULL LIMIT 1`,
        )
          .bind(studentId)
          .first<{payload_json: string}>()
      : Promise.resolve(null),
    env.DB.prepare(
      `SELECT payload_json FROM sync_records WHERE collection = 'classFolders' AND record_id = ? AND deleted_at IS NULL LIMIT 1`,
    )
      .bind(sectionId)
      .first<{payload_json: string}>(),
  ]);

  const subjectNames = new Map<string, string>();
  for (const row of subjectsRes.results || []) {
    const s = safeParseJson<{id?: unknown; name?: unknown}>(row.payload_json, {});
    if (typeof s.id === 'string' && typeof s.name === 'string') {
      subjectNames.set(s.id, s.name);
    }
  }

  const rows = matsRes.results || [];
  if (rows.length === 0) {
    const shownId = await editOrSendWithKeyboard(
      botToken,
      chatId,
      t.noTasks,
      getStudentPortalInlineKeyboard(lang),
      targetMessageId,
      isCaptionMessage,
    );
    return {messageId: shownId};
  }

  const stuObj = studentRes ? safeParseJson<Record<string, unknown>>(studentRes.payload_json, {}) : {};
  const stuName = String(stuObj.fullName || studentId || 'Verified Student').slice(0, 40);
  const fldObj = folderRes ? safeParseJson<{label?: unknown}>(folderRes.payload_json, {}) : {};
  const classLabel = typeof fldObj.label === 'string' && fldObj.label.trim() ? fldObj.label.trim() : sectionId;

  const cards = rows.map((m, idx) => {
    const subj = m.subject_id ? subjectNames.get(m.subject_id) || m.subject_id : '';
    const due = m.due_date_ec || m.due_date_gc || '';
    const cat = m.category.replace('_', ' ');
    const clip = m.attachment_r2_key?.trim() ? ' 📎' : '';
    return `<blockquote>${idx + 1}. <b>${escapeHtml(m.title)}</b>${clip} [<code>${escapeHtml(cat)}</code>]\n${
      subj ? `📘 ${escapeHtml(subj)} · ` : ''
    }${due ? `Due: <code>${escapeHtml(due)}</code> · ` : ''}<i>${escapeHtml(m.author_name)}</i>\n${escapeHtml(
      m.body_text.slice(0, 140),
    )}${m.body_text.length > 140 ? '…' : ''}</blockquote>`;
  });

  const header = [
    `📚 <b>CLASS TASKS &amp; STUDY NOTES</b>`,
    `👤 <b>Student Name:</b> ${escapeHtml(stuName)}`,
    `🆔 <b>Student ID:</b> <code>${escapeHtml(studentId || '—')}</code>`,
    `🏫 <b>Class:</b> ${escapeHtml(classLabel)} • <b>Items:</b> ${rows.length}`,
  ].join('\n');

  const downloadRows = buildMaterialDownloadButtons(rows, lang);
  const keyboard: InlineButton[][] = [...downloadRows, ...getStudentPortalInlineKeyboard(lang)];

  const rendered = await renderBotCard(
    botToken,
    chatId,
    env,
    'student_tasks',
    `${header}\n\n${cards.join('\n')}`,
    keyboard,
    targetMessageId,
    {
      allowLongSplit: true,
      isCaptionMessage,
      headerCaption: header,
    },
  );
  return {messageId: rendered.messageId, secondaryMessageId: rendered.secondaryMessageId};
}

async function sendStudentNotices(
  botToken: string,
  chatId: string,
  lang: TelegramLang,
  env: TelegramBotEnv,
  studentId: string,
  sectionId: string | null,
  targetMessageId?: number,
  isCaptionMessage?: boolean,
): Promise<{messageId?: number; secondaryMessageId?: number}> {
  const t = LABELS[lang];
  const [secNotices, adminNotices] = await Promise.all([
    sectionId
      ? env.DB.prepare(
          `SELECT title, body_text, author_name, created_at
           FROM section_materials
           WHERE section_id = ?
             AND deleted_at IS NULL
             AND category = 'ANNOUNCEMENT'
           ORDER BY created_at DESC
           LIMIT 5`,
        )
          .bind(sectionId)
          .all<{title: string; body_text: string; author_name: string; created_at: string}>()
      : Promise.resolve({results: [] as Array<{title: string; body_text: string; author_name: string; created_at: string}>}),
    env.DB.prepare(
      `SELECT title, body_text, author_name, priority, audience_group, student_scope,
              target_section_ids_json, target_student_ids_json, created_at
       FROM admin_announcements
       WHERE deleted_at IS NULL
         AND audience_group IN ('STUDENTS', 'BOTH')
       ORDER BY created_at DESC
       LIMIT 20`,
    ).all<{
      title: string;
      body_text: string;
      author_name: string;
      priority: string;
      audience_group: string;
      student_scope: string | null;
      target_section_ids_json: string | null;
      target_student_ids_json: string | null;
      created_at: string;
    }>(),
  ]);

  const matchedAdmin = (adminNotices.results || [])
    .filter((a) => {
      const targetSections = safeJsonStringArray(a.target_section_ids_json);
      const targetStudents = safeJsonStringArray(a.target_student_ids_json);
      if (targetStudents.length > 0 && targetStudents.includes(studentId)) return true;
      if (sectionId && targetSections.length > 0 && targetSections.includes(sectionId)) return true;
      if (targetSections.length === 0 && targetStudents.length === 0) return true;
      return a.student_scope === 'ALL';
    })
    .slice(0, 6);

  const combined: string[] = [];
  for (const a of matchedAdmin) {
    const urg = a.priority === 'URGENT' ? '🚨 ' : '';
    combined.push(
      `${urg}<b>${escapeHtml(a.title)}</b> (${escapeHtml(a.author_name)})\n${escapeHtml(
        a.body_text.slice(0, 260),
      )}`,
    );
  }
  for (const n of secNotices.results || []) {
    combined.push(
      `📌 <b>${escapeHtml(n.title)}</b> (${escapeHtml(n.author_name)})\n${escapeHtml(
        n.body_text.slice(0, 260),
      )}`,
    );
  }

  if (combined.length === 0) {
    const shownId = await editOrSendWithKeyboard(
      botToken,
      chatId,
      t.noNotices,
      getStudentPortalInlineKeyboard(lang),
      targetMessageId,
      isCaptionMessage,
    );
    return {messageId: shownId};
  }

  const header = `📢 <b>SCHOOL &amp; CLASS NOTICES</b>\n<i>Biftu Bari Secondary School • ${Math.min(8, combined.length)} notice(s)</i>`;
  const rendered = await renderBotCard(
    botToken,
    chatId,
    env,
    'student_tasks',
    `📢 <b>School &amp; Class Notices</b>\n────────────────────\n${combined.slice(0, 8).join('\n\n')}`,
    getStudentPortalInlineKeyboard(lang),
    targetMessageId,
    {
      allowLongSplit: true,
      isCaptionMessage,
      headerCaption: header,
    },
  );
  return {messageId: rendered.messageId, secondaryMessageId: rendered.secondaryMessageId};
}

async function resolveLinkedStudentMeta(
  env: TelegramBotEnv,
  studentId: string,
  fallbackSectionId: string | null,
): Promise<{
  found: boolean;
  fullName: string;
  grade: string;
  section: string;
  classLabel: string;
  stream: string;
  academicYear: string;
  idCardPdfR2Key: string | null;
}> {
  const [studentRes, settingsRes, foldersRes] = await Promise.all([
    env.DB.prepare(
      `SELECT payload_json, deleted_at FROM sync_records WHERE collection = 'students' AND record_id = ? LIMIT 1`,
    )
      .bind(studentId)
      .first<{payload_json: string; deleted_at: string | null}>(),
    env.DB.prepare(
      `SELECT payload_json FROM sync_records WHERE collection = 'settings' AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 1`,
    ).first<{payload_json: string}>(),
    env.DB.prepare(
      `SELECT record_id, payload_json FROM sync_records WHERE collection = 'classFolders' AND deleted_at IS NULL`,
    ).all<{record_id: string; payload_json: string}>(),
  ]);

  const settings = safeParseJson<Record<string, unknown>>(settingsRes?.payload_json, {});
  const defaultYear =
    typeof settings.academicYear === 'string' && settings.academicYear.trim()
      ? settings.academicYear.trim()
      : '2019';

  if (!studentRes || studentRes.deleted_at) {
    return {
      found: false,
      fullName: studentId,
      grade: '—',
      section: '—',
      classLabel: fallbackSectionId || '—',
      stream: 'General',
      academicYear: defaultYear,
      idCardPdfR2Key: null,
    };
  }

  const stu = safeParseJson<Record<string, unknown>>(studentRes.payload_json, {});
  const fullName = String(stu.fullName || studentId).trim().slice(0, 80);
  const gradeRaw = String(stu.grade ?? '').trim();
  const sectionRaw = String(stu.section ?? '').trim();
  const stream =
    typeof stu.stream === 'string' && stu.stream.trim()
      ? stu.stream.trim()
      : Number(stu.grade) >= 11
        ? 'Natural Science'
        : 'General';
  const academicYear =
    typeof stu.academicYear === 'string' && stu.academicYear.trim()
      ? stu.academicYear.trim()
      : defaultYear;
  const folderId =
    typeof stu.folderId === 'string' && stu.folderId.trim()
      ? stu.folderId.trim()
      : fallbackSectionId || '';

  let classLabel = gradeRaw ? `Grade ${gradeRaw}${sectionRaw ? ` - ${sectionRaw}` : ''}` : folderId || '—';
  if (folderId) {
    for (const r of foldersRes.results || []) {
      if (r.record_id === folderId) {
        const f = safeParseJson<{label?: unknown}>(r.payload_json, {});
        if (typeof f.label === 'string' && f.label.trim()) {
          classLabel = f.label.trim();
        }
        break;
      }
    }
  }

  const idCardPdfR2Key =
    typeof stu.idCardPdfR2Key === 'string' && /^id-cards\/[A-Za-z0-9_-]{3,40}\.pdf$/.test(stu.idCardPdfR2Key.trim())
      ? stu.idCardPdfR2Key.trim()
      : null;

  return {
    found: true,
    fullName,
    grade: gradeRaw || '—',
    section: sectionRaw || '—',
    classLabel,
    stream,
    academicYear,
    idCardPdfR2Key,
  };
}

async function sendStudentPortalHome(
  botToken: string,
  chatId: string,
  lang: TelegramLang,
  env: TelegramBotEnv,
  link: TelegramLinkRow,
  targetMessageId?: number,
  isCaptionMessage?: boolean,
): Promise<{messageId?: number}> {
  const meta = await resolveLinkedStudentMeta(env, link.linked_record_id, link.section_id);
  const studentId = link.linked_record_id;

  const lines =
    lang === 'AM'
      ? [
          '🎓 <b>የተማሪ ፖርታል • Biftu Bari</b>',
          '',
          `👤 <b>ሙሉ ስም:</b> ${escapeHtml(meta.fullName)}`,
          `🆔 <b>መለያ ቁጥር:</b> <code>${escapeHtml(studentId)}</code>`,
          `🏫 <b>ክፍል:</b> ${escapeHtml(meta.classLabel)} (${escapeHtml(meta.academicYear)} E.C.)`,
          '',
          '🪪 መታወቂያ (PDF): /idcard',
          '📊 ውጤት: /marks',
          '📚 የቤት ስራዎች: /tasks',
          '📢 ማስታወቂያዎች: /notices',
          '🎬 ቲቶሪያል: /tutorial',
          '',
          '<blockquote>ፈጣን አገልግሎት እና የID ካርድ PDF (/id) ለማውረድ ከታች ያሉትን ቁልፎች ወይም <b>🎬 ቲቶሪያል</b> ይንኩ።</blockquote>',
        ]
      : lang === 'EN'
        ? [
            '🎓 <b>STUDENT PORTAL • Biftu Bari</b>',
            '',
            `👤 <b>Full Name:</b> ${escapeHtml(meta.fullName)}`,
            `🆔 <b>Official ID:</b> <code>${escapeHtml(studentId)}</code>`,
            `🏫 <b>Grade &amp; Section:</b> ${escapeHtml(meta.classLabel)} (${escapeHtml(meta.academicYear)} E.C.)`,
            '',
            '🪪 ID Card (PDF): /idcard',
            '📊 Marks &amp; Grades: /marks',
            '📚 Class Tasks: /tasks',
            '📢 School Notices: /notices',
            '🎬 Tutorial: /tutorial',
            '',
            '<blockquote>Tap any button below to download your official two-sided ID PDF (<code>/id</code>) or check <b>🎬 Tutorial</b> for help.</blockquote>',
          ]
        : [
            '🎓 <b>POORTAALII BARATAA • Biftu Bari</b>',
            '',
            `👤 <b>Maqaa Guutuu:</b> ${escapeHtml(meta.fullName)}`,
            `🆔 <b>ID Barataa:</b> <code>${escapeHtml(studentId)}</code>`,
            `🏫 <b>Kutaa &amp; Section:</b> ${escapeHtml(meta.classLabel)} (${escapeHtml(meta.academicYear)} E.C.)`,
            '',
            '🪪 Waraqaa Eenyummaa (PDF): /idcard',
            '📊 Qabxii: /marks',
            '📚 Hojiilee Manaa: /tasks',
            '📢 Beeksisa: /notices',
            '🎬 Tutorial: /tutorial',
            '',
            '<blockquote>Waraqaa Eenyummaa (PDF) buufachuuf (<code>/id</code>) ykn gargaarsaaf qabduu armaan gadii fi <b>🎬 Tutorial</b> tuqaa.</blockquote>',
          ];

  const rendered = await renderBotCard(
    botToken,
    chatId,
    env,
    'student_marks',
    lines.join('\n'),
    getStudentPortalInlineKeyboard(lang),
    targetMessageId,
    {
      isCaptionMessage,
      allowLongSplit: false,
    },
  );
  return {messageId: rendered.messageId};
}

async function sendStudentIdCardPdf(
  botToken: string,
  chatId: string,
  lang: TelegramLang,
  env: TelegramBotEnv,
  link: TelegramLinkRow,
  _publicOrigin: string,
  targetMessageId?: number,
  isCaptionMessage?: boolean,
): Promise<void> {
  const studentId = link.linked_record_id.trim();
  const meta = await resolveLinkedStudentMeta(env, studentId, link.section_id);
  const keyboard = getStudentPortalInlineKeyboard(lang);

  if (!meta.found) {
    const missingMsg =
      lang === 'AM'
        ? '❌ የተማሪ መረጃ አልተገኘም። እባክዎ ትምህርት ቤቱን ያነጋግሩ።'
        : lang === 'EN'
          ? '❌ Student record not found. Please contact the Registrar Office.'
          : '❌ Ragaan barataa hin argamne. Maaloo waajjira mana barumsaa qunnamaa.';
    await editOrSendWithKeyboard(botToken, chatId, missingMsg, keyboard, targetMessageId, isCaptionMessage);
    return;
  }

  const safeFilenameId = studentId.replace(/[^A-Za-z0-9_-]/g, '_');
  const filename = `Biftu-Bari-ID-${safeFilenameId}.pdf`;
  const canonicalPdfKey = `id-cards/${studentId}.pdf`;
  let pdfBytes: Uint8Array | null = null;

  // Strictly download pre-existing official ID PDF uploaded to Cloudflare R2 by the web portal.
  // The bot NEVER generates fallback PDFs or writes to id-cards/ in R2.
  const candidateKeys = Array.from(
    new Set(
      [meta.idCardPdfR2Key, canonicalPdfKey].filter(
        (k): k is string => Boolean(k && /^id-cards\/[A-Za-z0-9_-]{3,40}\.pdf$/.test(k)),
      ),
    ),
  );
  for (const key of candidateKeys) {
    try {
      const obj = await env.MEDIA.get(key);
      if (obj) {
        const ab = await obj.arrayBuffer();
        const bytes = new Uint8Array(ab);
        if (bytes.byteLength > 0) {
          pdfBytes = bytes;
          break;
        }
      }
    } catch {
      pdfBytes = null;
    }
  }

  if (!pdfBytes) {
    const notIssuedMsg =
      lang === 'AM'
        ? '🪪 ይፋዊ የተማሪ መታወቂያ ካርድዎ ገና በትምህርት ቤቱ ሬጅስትራር ወይም በክፍል ኃላፊ መምህርዎ ወደ ክላውድ (Cloud) አልተጫነም። ከተዘጋጀ በኋላ እባክዎ ቆይተው ይሞክሩ።'
        : lang === 'EN'
          ? '🪪 Your official Student ID card has not yet been issued and uploaded to the cloud by the School Registrar or your Homeroom Teacher. Please check back once your class ID cards are published.'
          : "🪪 Kaardiin Eenyummaa (ID) keessan kan ofiisaa ammallee Waajjira Galmee / Barsiisaa Kutaa keessaniin gara kuusaa duumessaa (Cloud) hin ol-fe'amne. Erga qophaa'ee ol-fe'amee booda deebi'aatii yaalaa.";
    await editOrSendWithKeyboard(botToken, chatId, notIssuedMsg, keyboard, targetMessageId, isCaptionMessage);
    return;
  }

  const caption =
    lang === 'AM'
      ? `🪪 <b>የተማሪ መታወቂያ ካርድ (ISO ID-1 PDF)</b>\n👤 ${escapeHtml(meta.fullName)}\n🆔 <code>${escapeHtml(studentId)}</code> • ${escapeHtml(meta.classLabel)}\n📅 ${escapeHtml(meta.academicYear)} E.C. • ፊትና ጀርባ + QR ማረጋገጫ + 50mm መለኪያ`
      : lang === 'EN'
        ? `🪪 <b>Official Student ID Card (ISO ID-1 PDF)</b>\n👤 ${escapeHtml(meta.fullName)}\n🆔 <code>${escapeHtml(studentId)}</code> • ${escapeHtml(meta.classLabel)}\n📅 ${escapeHtml(meta.academicYear)} E.C. • Front & Back sheet with QR + 50mm ruler`
        : `🪪 <b>Waraqaa Eenyummaa Barataa (ISO ID-1 PDF)</b>\n👤 ${escapeHtml(meta.fullName)}\n🆔 <code>${escapeHtml(studentId)}</code> • ${escapeHtml(meta.classLabel)}\n📅 ${escapeHtml(meta.academicYear)} E.C. • Fuula & Duuba + QR mirkaneessaa + safartuu 50mm`;

  // Permanent deliverable PDF — NEVER tracked or auto-deleted
  await sendTelegramDocumentBytes(
    botToken,
    chatId,
    pdfBytes,
    filename,
    'application/pdf',
    caption,
    keyboard,
  );
}

async function sendTeacherClasses(
  botToken: string,
  chatId: string,
  lang: TelegramLang,
  env: TelegramBotEnv,
  teacherRecordId: string,
  targetMessageId?: number,
  isCaptionMessage?: boolean,
): Promise<{messageId?: number; secondaryMessageId?: number}> {
  const t = LABELS[lang];
  const teacherKb: InlineButton[][] = [
    [
      mainMenuButtonRow(lang)[0],
      {text: t.btnUnlink, callback_data: 'action:unlink'},
    ],
  ];
  const [teacherRes, foldersRes, subjectsRes] = await Promise.all([
    env.DB.prepare(
      `SELECT payload_json FROM sync_records WHERE collection = 'teachers' AND record_id = ? AND deleted_at IS NULL LIMIT 1`,
    )
      .bind(teacherRecordId)
      .first<{payload_json: string}>(),
    env.DB.prepare(
      `SELECT record_id, payload_json FROM sync_records WHERE collection = 'classFolders' AND deleted_at IS NULL`,
    ).all<{record_id: string; payload_json: string}>(),
    env.DB.prepare(
      `SELECT record_id, payload_json FROM sync_records WHERE collection = 'subjects' AND deleted_at IS NULL`,
    ).all<{record_id: string; payload_json: string}>(),
  ]);

  if (!teacherRes) {
    const shownId = await editOrSendWithKeyboard(
      botToken,
      chatId,
      '👩‍🏫 No active teacher profile record found.',
      teacherKb,
      targetMessageId,
      isCaptionMessage,
    );
    return {messageId: shownId};
  }

  const teacher = safeParseJson<Record<string, unknown>>(teacherRes.payload_json, {});
  const folderMap = new Map<string, string>();
  for (const r of foldersRes.results || []) {
    const f = safeParseJson<{label?: unknown}>(r.payload_json, {});
    folderMap.set(r.record_id, typeof f.label === 'string' ? f.label : r.record_id);
  }
  const subjectMap = new Map<string, string>();
  for (const r of subjectsRes.results || []) {
    const s = safeParseJson<{name?: unknown}>(r.payload_json, {});
    subjectMap.set(r.record_id, typeof s.name === 'string' ? s.name : r.record_id);
  }

  const homeroomId =
    typeof teacher.homeroomFolderId === 'string' ? teacher.homeroomFolderId : '';
  const assignedFolderIds = Array.isArray(teacher.assignedFolderIds)
    ? teacher.assignedFolderIds.filter((x): x is string => typeof x === 'string')
    : [];
  const subjects = Array.isArray(teacher.subjects)
    ? teacher.subjects.filter((x): x is string => typeof x === 'string')
    : [];
  const pairs = Array.isArray(teacher.subjectSectionPairs)
    ? teacher.subjectSectionPairs.filter((x): x is string => typeof x === 'string')
    : [];

  const lines: string[] = [
    `👩‍🏫 <b>${escapeHtml(teacher.fullName || 'Teacher')}</b>`,
    '────────────────────',
  ];
  if (homeroomId) {
    lines.push(`🏫 <b>Homeroom Class:</b> <b>${escapeHtml(folderMap.get(homeroomId) || homeroomId)}</b>`);
  }
  if (assignedFolderIds.length > 0) {
    lines.push(
      `📋 <b>Assigned Sections:</b> ${assignedFolderIds
        .map((id) => `<code>${escapeHtml(folderMap.get(id) || id)}</code>`)
        .join(' · ')}`,
    );
  }
  if (pairs.length > 0) {
    lines.push('');
    lines.push('📚 <b>Subject Assignments:</b>');
    for (const pair of pairs.slice(0, 18)) {
      const [subId, secId] = pair.split('::');
      lines.push(
        `• ${escapeHtml(subjectMap.get(subId) || subId)} → <code>${escapeHtml(
          folderMap.get(secId) || secId,
        )}</code>`,
      );
    }
  } else if (subjects.length > 0) {
    lines.push(
      `📚 <b>Subjects:</b> ${subjects.map((id) => escapeHtml(subjectMap.get(id) || id)).join(', ')}`,
    );
  }

  const rendered = await renderBotCard(
    botToken,
    chatId,
    env,
    'teacher_portal',
    lines.join('\n'),
    teacherKb,
    targetMessageId,
    {
      allowLongSplit: true,
      isCaptionMessage,
      headerCaption: `👨‍🏫 <b>TEACHER PORTAL</b>\n👤 <b>Teacher:</b> ${escapeHtml(String(teacher.fullName || 'Teacher').slice(0, 40))}\n🏫 <b>Assigned Sections:</b> ${assignedFolderIds.length}`,
    },
  );
  return {messageId: rendered.messageId, secondaryMessageId: rendered.secondaryMessageId};
}

function getEatNowParts(): {weekday: 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | null; dateIso: string} {
  const eat = new Date(Date.now() + 3 * 60 * 60 * 1000);
  const dateIso = eat.toISOString().slice(0, 10);
  const d = eat.getUTCDay();
  const map: Record<number, 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri'> = {
    1: 'Mon',
    2: 'Tue',
    3: 'Wed',
    4: 'Thu',
    5: 'Fri',
  };
  return {weekday: map[d] || null, dateIso};
}

async function sendTeacherTodayPeriods(
  botToken: string,
  chatId: string,
  lang: TelegramLang,
  env: TelegramBotEnv,
  teacherId: string,
  targetMessageId?: number,
  isCaptionMessage?: boolean,
): Promise<number | undefined> {
  const {weekday, dateIso} = getEatNowParts();
  const navRows: InlineButton[][] = [
    [
      {text: '📚 My Classes', callback_data: 'action:myclasses'},
      {text: '📋 My Homeroom', callback_data: 'action:t_homeroom'},
    ],
    mainMenuButtonRow(lang),
  ];

  if (!weekday) {
    return await editOrSendWithKeyboard(
      botToken,
      chatId,
      `📅 <b>TODAY'S TEACHING PERIODS</b>\n<i>${escapeHtml(dateIso)} (EAT)</i>\n\n🎉 It's the weekend — no regular teaching periods scheduled today.`,
      navRows,
      targetMessageId,
      isCaptionMessage,
    );
  }

  const [slotsRes, foldersRes, subjectsRes] = await Promise.all([
    env.DB.prepare(
      `SELECT record_id, payload_json FROM sync_records WHERE collection = 'timetable' AND deleted_at IS NULL`,
    ).all<{record_id: string; payload_json: string}>(),
    env.DB.prepare(
      `SELECT record_id, payload_json FROM sync_records WHERE collection = 'classFolders' AND deleted_at IS NULL`,
    ).all<{record_id: string; payload_json: string}>(),
    env.DB.prepare(
      `SELECT record_id, payload_json FROM sync_records WHERE collection = 'subjects' AND deleted_at IS NULL`,
    ).all<{record_id: string; payload_json: string}>(),
  ]);

  const folderMap = new Map<string, string>();
  for (const r of foldersRes.results || []) {
    const f = safeParseJson<{label?: unknown}>(r.payload_json, {});
    folderMap.set(r.record_id, typeof f.label === 'string' ? f.label : r.record_id);
  }
  const subjectMap = new Map<string, string>();
  for (const r of subjectsRes.results || []) {
    const s = safeParseJson<{name?: unknown}>(r.payload_json, {});
    subjectMap.set(r.record_id, typeof s.name === 'string' ? s.name : r.record_id);
  }

  const mySlots = (slotsRes.results || [])
    .map((r) => safeParseJson<Record<string, unknown>>(r.payload_json, {}))
    .filter(
      (s) =>
        !s.deletedAt &&
        String(s.day || '') === weekday &&
        (String(s.teacherId || '') === teacherId || String(s.substituteTeacherId || '') === teacherId),
    )
    .sort((a, b) => Number(a.period || 0) - Number(b.period || 0));

  const lines: string[] = [
    `📅 <b>TODAY'S TEACHING PERIODS</b>`,
    `<i>${escapeHtml(weekday)} · ${escapeHtml(dateIso)} (EAT)</i>`,
    '────────────────────',
  ];

  if (mySlots.length === 0) {
    lines.push('No teaching periods scheduled for you today.');
  } else {
    for (const s of mySlots) {
      const period = Number(s.period || 0);
      const subj = subjectMap.get(String(s.subjectId || '')) || String(s.subjectId || 'Subject');
      const sec = folderMap.get(String(s.folderId || '')) || String(s.folderId || 'Section');
      const room = typeof s.room === 'string' && s.room.trim() ? ` • Room ${escapeHtml(s.room)}` : '';
      lines.push(`• <b>Period ${period}:</b> ${escapeHtml(subj)} — <code>${escapeHtml(sec)}</code>${room}`);
    }
  }

  return await editOrSendWithKeyboard(
    botToken,
    chatId,
    lines.join('\n'),
    navRows,
    targetMessageId,
    isCaptionMessage,
  );
}

async function sendTeacherHomeroomSummary(
  botToken: string,
  chatId: string,
  lang: TelegramLang,
  env: TelegramBotEnv,
  teacherId: string,
  targetMessageId?: number,
  isCaptionMessage?: boolean,
): Promise<number | undefined> {
  const navRows: InlineButton[][] = [
    [
      {text: "📅 Today's Periods", callback_data: 'action:t_today'},
      {text: '📢 Quick Class Note', callback_data: 'action:t_note'},
    ],
    mainMenuButtonRow(lang),
  ];

  const teacherRes = await env.DB.prepare(
    `SELECT payload_json FROM sync_records WHERE collection = 'teachers' AND record_id = ? AND deleted_at IS NULL`,
  )
    .bind(teacherId)
    .first<{payload_json: string}>();

  const teacher = safeParseJson<Record<string, unknown>>(teacherRes?.payload_json || '{}', {});
  const homeroomId = typeof teacher.homeroomFolderId === 'string' ? teacher.homeroomFolderId : '';
  if (!homeroomId) {
    return await editOrSendWithKeyboard(
      botToken,
      chatId,
      `📋 <b>MY HOMEROOM SUMMARY</b>\n\nYou are not currently assigned as a homeroom teacher.`,
      navRows,
      targetMessageId,
      isCaptionMessage,
    );
  }

  const {dateIso} = getEatNowParts();
  const [folderRes, studentsRes, attendanceRes] = await Promise.all([
    env.DB.prepare(
      `SELECT payload_json FROM sync_records WHERE collection = 'classFolders' AND record_id = ? AND deleted_at IS NULL`,
    )
      .bind(homeroomId)
      .first<{payload_json: string}>(),
    env.DB.prepare(
      `SELECT payload_json FROM sync_records WHERE collection = 'students' AND deleted_at IS NULL`,
    ).all<{payload_json: string}>(),
    env.DB.prepare(
      `SELECT payload_json FROM sync_records WHERE collection = 'attendance' AND deleted_at IS NULL`,
    ).all<{payload_json: string}>(),
  ]);

  const folder = safeParseJson<{label?: unknown}>(folderRes?.payload_json || '{}', {});
  const sectionLabel = typeof folder.label === 'string' ? folder.label : homeroomId;

  let totalStudents = 0;
  let maleCount = 0;
  let femaleCount = 0;
  for (const r of studentsRes.results || []) {
    const st = safeParseJson<Record<string, unknown>>(r.payload_json, {});
    if (st.deletedAt || st.registrationStatus !== 'Active' || st.folderId !== homeroomId) continue;
    totalStudents += 1;
    if (st.gender === 'Female') femaleCount += 1;
    else maleCount += 1;
  }

  let present = 0;
  let absent = 0;
  let late = 0;
  let excused = 0;
  for (const r of attendanceRes.results || []) {
    const att = safeParseJson<Record<string, unknown>>(r.payload_json, {});
    if (att.deletedAt || att.folderId !== homeroomId || att.date !== dateIso) continue;
    if (att.status === 'Present') present += 1;
    else if (att.status === 'Absent') absent += 1;
    else if (att.status === 'Late') late += 1;
    else if (att.status === 'Excused') excused += 1;
  }

  const lines = [
    `📋 <b>MY HOMEROOM SUMMARY</b>`,
    `<i>Section: <b>${escapeHtml(sectionLabel)}</b> • ${escapeHtml(dateIso)}</i>`,
    '────────────────────',
    `👥 <b>Active Students:</b> ${totalStudents} (M: ${maleCount} · F: ${femaleCount})`,
    '',
    `📊 <b>Today's Attendance:</b>`,
    present + absent + late + excused === 0
      ? '• No attendance records submitted for today yet.'
      : `• ✅ Present: <b>${present}</b>  |  ❌ Absent: <b>${absent}</b>\n• ⏰ Late: <b>${late}</b>  |  📝 Excused: <b>${excused}</b>`,
  ];

  return await editOrSendWithKeyboard(
    botToken,
    chatId,
    lines.join('\n'),
    navRows,
    targetMessageId,
    isCaptionMessage,
  );
}

async function getTeacherAllowedSectionIds(env: TelegramBotEnv, teacherId: string): Promise<string[]> {
  const teacherRes = await env.DB.prepare(
    `SELECT payload_json FROM sync_records WHERE collection = 'teachers' AND record_id = ? AND deleted_at IS NULL`,
  )
    .bind(teacherId)
    .first<{payload_json: string}>();
  const teacher = safeParseJson<Record<string, unknown>>(teacherRes?.payload_json || '{}', {});
  const ids = new Set<string>();
  if (typeof teacher.homeroomFolderId === 'string' && teacher.homeroomFolderId.trim()) {
    ids.add(teacher.homeroomFolderId.trim());
  }
  if (Array.isArray(teacher.assignedFolderIds)) {
    for (const f of teacher.assignedFolderIds) {
      if (typeof f === 'string' && f.trim()) ids.add(f.trim());
    }
  }
  return Array.from(ids);
}

async function sendTeacherQuickNotePicker(
  botToken: string,
  chatId: string,
  lang: TelegramLang,
  env: TelegramBotEnv,
  teacherId: string,
  targetMessageId?: number,
  isCaptionMessage?: boolean,
): Promise<number | undefined> {
  const allowedIds = await getTeacherAllowedSectionIds(env, teacherId);
  if (allowedIds.length === 0) {
    return await editOrSendWithKeyboard(
      botToken,
      chatId,
      `📢 <b>SEND QUICK CLASS NOTE</b>\n\nNo assigned sections found for your teacher profile.`,
      [mainMenuButtonRow(lang)],
      targetMessageId,
      isCaptionMessage,
    );
  }

  const foldersRes = await env.DB.prepare(
    `SELECT record_id, payload_json FROM sync_records WHERE collection = 'classFolders' AND deleted_at IS NULL`,
  ).all<{record_id: string; payload_json: string}>();
  const folderMap = new Map<string, string>();
  for (const r of foldersRes.results || []) {
    const f = safeParseJson<{label?: unknown}>(r.payload_json, {});
    folderMap.set(r.record_id, typeof f.label === 'string' ? f.label : r.record_id);
  }

  const buttons: InlineButton[][] = [];
  for (let i = 0; i < allowedIds.length; i += 2) {
    const row: InlineButton[] = [];
    for (const secId of allowedIds.slice(i, i + 2)) {
      row.push({
        text: `🏫 ${folderMap.get(secId) || secId}`,
        callback_data: `t_note_sec:${secId}`,
      });
    }
    buttons.push(row);
  }
  buttons.push(mainMenuButtonRow(lang));

  return await editOrSendWithKeyboard(
    botToken,
    chatId,
    `📢 <b>SEND QUICK CLASS NOTE</b>\n\nChoose a section to post a quick notice (students linked to that section will receive an instant Telegram alert):`,
    buttons,
    targetMessageId,
    isCaptionMessage,
  );
}

async function sendAdminPendingApprovals(
  botToken: string,
  chatId: string,
  lang: TelegramLang,
  env: TelegramBotEnv,
  publicOrigin: string,
  targetMessageId?: number,
  isCaptionMessage?: boolean,
  bannerNote?: string,
): Promise<number | undefined> {
  const [agg, latestRows] = await Promise.all([
    env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM online_enrollments WHERE decision_status = 'PENDING_APPROVAL'`,
    ).first<{cnt: number}>(),
    env.DB.prepare(
      `SELECT application_code, student_type, new_admission_subtype, applicant_json, submitted_at
       FROM online_enrollments
       WHERE decision_status = 'PENDING_APPROVAL'
       ORDER BY submitted_at DESC
       LIMIT 8`,
    ).all<{
      application_code: string;
      student_type: string;
      new_admission_subtype: string | null;
      applicant_json: string;
      submitted_at: string;
    }>(),
  ]);

  const count = Number(agg?.cnt || 0);
  const banner = bannerNote ? `${bannerNote}\n\n` : '';
  if (count === 0) {
    return await editOrSendWithKeyboard(
      botToken,
      chatId,
      `${banner}⏳ <b>PENDING REGISTRATIONS</b>\n<i>Biftu Bari Secondary School • Registrar’s Office</i>\n\n✅ There are currently no applications waiting for review.`,
      [mainMenuButtonRow(lang)],
      targetMessageId,
      isCaptionMessage,
    );
  }

  const lines: string[] = [
    `${banner}⏳ <b>PENDING REGISTRATIONS (${count})</b>`,
    `<i>Biftu Bari Secondary School • Registrar’s Office</i>`,
    '',
    `📋 <b>Awaiting Review:</b> ${count} application${count === 1 ? '' : 's'}`,
    '',
  ];
  const reviewButtons: InlineButton[][] = [];
  const rows = latestRows.results || [];
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    const app = safeParseJson<{fullName?: unknown; grade?: unknown}>(row.applicant_json, {});
    const cat = formatCategoryBadge(row.student_type, row.new_admission_subtype);
    const grade = app.grade ? `G${escapeHtml(app.grade)}` : 'G—';
    const name = typeof app.fullName === 'string' && app.fullName.trim() ? ` — ${escapeHtml(app.fullName.trim().slice(0, 22))}` : '';
    lines.push(
      `• <code>${escapeHtml(row.application_code)}</code>${name} (${escapeHtml(cat)} • ${grade})`,
    );
    const btn: InlineButton = {
      text: `🔍 ${row.application_code}`,
      callback_data: `adm_app:${row.application_code}`,
    };
    if (i % 2 === 0) reviewButtons.push([btn]);
    else reviewButtons[reviewButtons.length - 1].push(btn);
  }
  lines.push('\n<blockquote>Tap an application button below to inspect details and Approve or Reject directly inside Telegram.</blockquote>');

  const dashBtn = buildPortalLaunchButton('🎓 Open Admin Dashboard', publicOrigin);
  const buttons: InlineButton[][] = [
    ...reviewButtons,
    ...(dashBtn ? [[dashBtn]] : []),
    mainMenuButtonRow(lang),
  ];
  return await editOrSendWithKeyboard(
    botToken,
    chatId,
    lines.join('\n'),
    buttons,
    targetMessageId,
    isCaptionMessage,
  );
}

async function sendAdminApplicationReviewCard(
  botToken: string,
  chatId: string,
  lang: TelegramLang,
  env: TelegramBotEnv,
  appCode: string,
  targetMessageId?: number,
  isCaptionMessage?: boolean,
): Promise<number | undefined> {
  const row = await env.DB.prepare(
    `SELECT application_code, student_type, new_admission_subtype, decision_status, payment_tx_ref, applicant_json, submitted_at
     FROM online_enrollments
     WHERE application_code = ?`,
  )
    .bind(appCode)
    .first<{
      application_code: string;
      student_type: string;
      new_admission_subtype: string | null;
      decision_status: string;
      payment_tx_ref: string | null;
      applicant_json: string;
      submitted_at: string;
    }>();

  if (!row) {
    return await editOrSendWithKeyboard(
      botToken,
      chatId,
      `Application <code>${escapeHtml(appCode)}</code> was not found.`,
      [[{text: '⬅️ Back to Pending', callback_data: 'action:pending'}], mainMenuButtonRow(lang)],
      targetMessageId,
      isCaptionMessage,
    );
  }

  const app = safeParseJson<Record<string, unknown>>(row.applicant_json, {});
  const cat = formatCategoryBadge(row.student_type, row.new_admission_subtype);
  const lines = [
    `📝 <b>APPLICATION REVIEW</b>`,
    '────────────────────',
    `🔖 <b>Code:</b> <code>${escapeHtml(row.application_code)}</code>`,
    `👤 <b>Name:</b> ${escapeHtml(String(app.fullName || '—'))}`,
    `🎓 <b>Track:</b> ${escapeHtml(cat)} • Grade ${escapeHtml(String(app.grade || '—'))}${app.stream && app.stream !== 'General' ? ` (${escapeHtml(String(app.stream))})` : ''}`,
    `📱 <b>Phone:</b> ${escapeHtml(String(app.emergencyContactNumber || app.phone || '—'))}`,
    `💳 <b>CBE TX Ref:</b> <code>${escapeHtml(row.payment_tx_ref || String(app.paymentTxRef || 'None'))}</code>`,
    `📅 <b>Submitted:</b> ${escapeHtml(String(row.submitted_at || '').slice(0, 10))}`,
    `📌 <b>Status:</b> <code>${escapeHtml(row.decision_status)}</code>`,
  ];

  const buttons: InlineButton[][] = [];
  if (row.decision_status === 'PENDING_APPROVAL') {
    buttons.push([
      {text: '✅ Approve', callback_data: `adm_ok:${row.application_code}`},
      {text: '❌ Reject', callback_data: `adm_no:${row.application_code}`},
    ]);
  }
  buttons.push([{text: '⬅️ Back to Queue', callback_data: 'action:pending'}]);
  buttons.push(mainMenuButtonRow(lang));

  return await editOrSendWithKeyboard(
    botToken,
    chatId,
    lines.join('\n'),
    buttons,
    targetMessageId,
    isCaptionMessage,
  );
}

async function sendAdminSummary(
  botToken: string,
  chatId: string,
  lang: TelegramLang,
  env: TelegramBotEnv,
  publicOrigin: string,
  targetMessageId?: number,
  isCaptionMessage?: boolean,
): Promise<number | undefined> {
  const [countsRes, pendingRes, cbeRes, tgRes] = await Promise.all([
    env.DB.prepare(
      `SELECT collection, COUNT(*) AS cnt
       FROM sync_records
       WHERE deleted_at IS NULL
         AND collection IN ('students', 'teachers', 'classFolders', 'subjects')
       GROUP BY collection`,
    ).all<{collection: string; cnt: number}>(),
    env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM online_enrollments WHERE decision_status = 'PENDING_APPROVAL'`,
    ).first<{cnt: number}>(),
    env.DB.prepare(`SELECT COUNT(*) AS cnt FROM cbe_payment_sms`).first<{cnt: number}>(),
    env.DB.prepare(
      `SELECT role, COUNT(*) AS cnt
       FROM telegram_links
       WHERE linked_record_id != 'DRAFT' AND linked_record_id NOT LIKE 'APP-%'
       GROUP BY role`,
    ).all<{role: string; cnt: number}>(),
  ]);

  const counts: Record<string, number> = {};
  for (const r of countsRes.results || []) {
    counts[r.collection] = Number(r.cnt || 0);
  }
  const tgCounts: Record<string, number> = {};
  for (const r of tgRes.results || []) {
    tgCounts[r.role] = Number(r.cnt || 0);
  }

  const lines = [
    `📊 <b>SCHOOL SUMMARY REPORT</b>`,
    `<i>Biftu Bari Secondary School • Registrar’s Office</i>`,
    '',
    `⏳ <b>Pending Applications:</b> ${Number(pendingRes?.cnt || 0)}`,
    `🎓 <b>Active Students:</b> ${counts.students || 0}`,
    `👨‍🏫 <b>Active Teachers:</b> ${counts.teachers || 0}`,
    `🏫 <b>Class Sections:</b> ${counts.classFolders || 0} • <b>Subjects:</b> ${counts.subjects || 0}`,
    `🏦 <b>CBE SMS Receipts:</b> ${Number(cbeRes?.cnt || 0)}`,
    `🔗 <b>Connected Telegram Chats:</b> ${tgCounts.STUDENT || 0} Students • ${(tgCounts.TEACHER || 0) + (tgCounts.ADMIN || 0)} Staff`,
  ];

  const dashBtn = buildPortalLaunchButton('🎓 Open Admin Dashboard', publicOrigin);
  const buttons: InlineButton[][] = dashBtn
    ? [[dashBtn], mainMenuButtonRow(lang)]
    : [mainMenuButtonRow(lang)];
  return await editOrSendWithKeyboard(
    botToken,
    chatId,
    lines.join('\n'),
    buttons,
    targetMessageId,
    isCaptionMessage,
  );
}

async function handleLinkPasswordAttempt(
  botToken: string,
  chatId: string,
  lang: TelegramLang,
  env: TelegramBotEnv,
  deps: TelegramBotDeps,
  identifier: string,
  password: string,
  linkRow: TelegramLinkRow | null,
  activeWizardMessageId?: number,
): Promise<void> {
  const t = LABELS[lang];
  const cleanId = identifier.trim();
  const showFailedInPlace = async (): Promise<void> => {
    await saveChatState(
      env.DB,
      chatId,
      lang,
      activeWizardMessageId ? {activeWizardMessageId} : {},
      linkRow,
    );
    await editOrSendWithKeyboard(
      botToken,
      chatId,
      t.linkFailed,
      [
        [{text: t.btnCancel, callback_data: 'action:cancel'}],
        mainMenuButtonRow(lang),
      ],
      activeWizardMessageId,
    );
  };

  if (!cleanId || cleanId.length > 80 || !password || password.length > 200) {
    await showFailedInPlace();
    return;
  }

  const secretInput = password.trim();
  let tgRole: TelegramLinkRole = 'STUDENT';
  let linkedRecordId = '';
  let sectionId: string | null = null;
  let linkedViaOneTimeCode = false;

  // Fast, passwordless path: 6-digit single-use Telegram link code generated inside Student Portal
  if (/^\d{6}$/.test(secretInput) && typeof deps.sha256Hex === 'function') {
    const nowIso = new Date().toISOString();
    // Resolve studentId if user entered a username instead of ENR ID
    let candidateStudentId = cleanId;
    try {
      const credLookup = await env.DB.prepare(
        `SELECT student_id, disabled FROM school_credentials
         WHERE deleted_at IS NULL AND role = 'Student'
           AND (UPPER(username) = UPPER(?) OR UPPER(COALESCE(student_id, '')) = UPPER(?))
         LIMIT 1`,
      )
        .bind(cleanId, cleanId)
        .first<{student_id: string | null; disabled: number | null}>();
      if (credLookup?.disabled) {
        await showFailedInPlace();
        return;
      }
      if (credLookup?.student_id) {
        candidateStudentId = credLookup.student_id.trim();
      }
    } catch {
      // keep cleanId fallback
    }

    const pepper = (env.SCHOOL_SYNC_KEY || '').trim() || 'bb-tg-link';
    const expectedHash = await deps.sha256Hex(
      `${candidateStudentId.toUpperCase()}:${secretInput}:${pepper}`,
    );
    try {
      const codeRow = await env.DB.prepare(
        `SELECT code_id, student_id
         FROM telegram_link_codes
         WHERE UPPER(student_id) = UPPER(?)
           AND code_hash = ?
           AND used_at IS NULL
           AND expires_at > ?
         LIMIT 1`,
      )
        .bind(candidateStudentId, expectedHash, nowIso)
        .first<{code_id: string; student_id: string}>();

      if (codeRow) {
        const consumeRes = await env.DB.prepare(
          `UPDATE telegram_link_codes
           SET used_at = ?
           WHERE code_id = ? AND used_at IS NULL`,
        )
          .bind(nowIso, codeRow.code_id)
          .run();
        const consumed = Number(
          (consumeRes as {meta?: {changes?: number}}).meta?.changes || 0,
        );
        if (consumed === 1) {
          const stuRow = await env.DB.prepare(
            `SELECT payload_json FROM sync_records WHERE collection = 'students' AND UPPER(record_id) = UPPER(?) AND deleted_at IS NULL LIMIT 1`,
          )
            .bind(codeRow.student_id)
            .first<{payload_json: string}>();
          if (stuRow) {
            const stu = safeParseJson<Record<string, unknown>>(stuRow.payload_json, {});
            tgRole = 'STUDENT';
            linkedRecordId = codeRow.student_id.trim();
            sectionId =
              typeof stu.folderId === 'string' && stu.folderId.trim()
                ? stu.folderId.trim()
                : null;
            linkedViaOneTimeCode = true;
          }
        }
      }
    } catch {
      // fall through to standard password check if table not yet migrated
    }
  }

  if (!linkedViaOneTimeCode) {
    const cred = await env.DB.prepare(
      `SELECT account_id, username, role, teacher_id, student_id, password_salt, password_hash, disabled
       FROM school_credentials
       WHERE deleted_at IS NULL
         AND (UPPER(username) = UPPER(?) OR UPPER(COALESCE(student_id, '')) = UPPER(?))
       LIMIT 1`,
    )
      .bind(cleanId, cleanId)
      .first<{
        account_id: string;
        username: string;
        role: 'MASTER_ADMIN' | 'Admin' | 'Teacher' | 'Student';
        teacher_id: string | null;
        student_id: string | null;
        password_salt: string;
        password_hash: string;
        disabled: number | null;
      }>();

    if (!cred || Boolean(cred.disabled)) {
      await showFailedInPlace();
      return;
    }

    const valid = await deps.verifyPbkdf2Password(
      password,
      cred.password_salt,
      cred.password_hash,
    );
    if (!valid) {
      await showFailedInPlace();
      return;
    }

    linkedRecordId = cred.account_id;
    if (cred.role === 'Student') {
      tgRole = 'STUDENT';
      linkedRecordId = (cred.student_id || cleanId).trim();
      const stuRow = await env.DB.prepare(
        `SELECT payload_json FROM sync_records WHERE collection = 'students' AND record_id = ? AND deleted_at IS NULL LIMIT 1`,
      )
        .bind(linkedRecordId)
        .first<{payload_json: string}>();
      if (!stuRow) {
        await showFailedInPlace();
        return;
      }
      const stu = safeParseJson<Record<string, unknown>>(stuRow.payload_json, {});
      sectionId = typeof stu.folderId === 'string' && stu.folderId.trim() ? stu.folderId.trim() : null;
    } else if (cred.role === 'Teacher') {
      tgRole = 'TEACHER';
      linkedRecordId = (cred.teacher_id || cred.account_id).trim();
      const tRow = await env.DB.prepare(
        `SELECT payload_json FROM sync_records WHERE collection = 'teachers' AND record_id = ? AND deleted_at IS NULL LIMIT 1`,
      )
        .bind(linkedRecordId)
        .first<{payload_json: string}>();
      if (tRow) {
        const teacher = safeParseJson<Record<string, unknown>>(tRow.payload_json, {});
        const homeroom =
          typeof teacher.homeroomFolderId === 'string' ? teacher.homeroomFolderId.trim() : '';
        const assigned = Array.isArray(teacher.assignedFolderIds)
          ? teacher.assignedFolderIds.find((x): x is string => typeof x === 'string' && x.trim().length > 0)
          : undefined;
        sectionId = homeroom || assigned?.trim() || null;
      }
    } else {
      tgRole = 'ADMIN';
      linkedRecordId = cred.account_id;
      sectionId = null;
    }
  }

  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO telegram_links (chat_id, role, linked_record_id, section_id, preferred_lang, state_json, linked_at, updated_at)
     VALUES (?, ?, ?, ?, ?, NULL, ?, ?)
     ON CONFLICT (chat_id) DO UPDATE SET
       role = excluded.role,
       linked_record_id = excluded.linked_record_id,
       section_id = excluded.section_id,
       preferred_lang = excluded.preferred_lang,
       state_json = NULL,
       updated_at = excluded.updated_at`,
  )
    .bind(chatId, tgRole, linkedRecordId, sectionId, lang, now, now)
    .run();

  await env.DB.prepare(
    `INSERT INTO telegram_chat_states (chat_id, preferred_lang, state_json, updated_at)
     VALUES (?, ?, NULL, ?)
     ON CONFLICT (chat_id) DO UPDATE SET
       preferred_lang = excluded.preferred_lang,
       state_json = NULL,
       updated_at = excluded.updated_at`,
  )
    .bind(chatId, lang, now)
    .run();

  if (activeWizardMessageId) {
    await cleanTrackedMessages(botToken, chatId, deleteTelegramMessage, [activeWizardMessageId]);
  }

  const successMsg =
    tgRole === 'STUDENT'
      ? t.linkSuccessStudent
      : tgRole === 'TEACHER'
        ? t.linkSuccessTeacher
        : t.linkSuccessAdmin;
  // Send celebration sticker (non-blocking) right alongside permanent Linked Account Confirmation
  await sendCelebrationMedia(botToken, chatId, env).catch(() => {});
  await sendTelegramMessage(
    botToken,
    chatId,
    successMsg,
    tgRole === 'STUDENT' ? getStudentPortalInlineKeyboard(lang) : [mainMenuButtonRow(lang)],
  );
}

async function handleFindIdFinalCheck(
  botToken: string,
  chatId: string,
  lang: TelegramLang,
  env: TelegramBotEnv,
  deps: TelegramBotDeps,
  state: TelegramConversationState,
  emergencyInput: string,
  linkRow: TelegramLinkRow | null,
): Promise<void> {
  const t = LABELS[lang];
  const now = Date.now();
  const windowStart = now - 15 * 60 * 1000;
  const recentAttempts = (state.findIdAttempts || []).filter((ts) => ts > windowStart);
  const wizardId = state.activeWizardMessageId ?? state.lastPromptMessageId;

  if (recentAttempts.length >= 5) {
    const shownId = await editOrSendWithKeyboard(
      botToken,
      chatId,
      t.findIdRateLimited,
      [
        [{text: t.btnCancel, callback_data: 'action:cancel'}],
        mainMenuButtonRow(lang),
      ],
      wizardId,
    );
    await saveChatState(
      env.DB,
      chatId,
      lang,
      {
        findIdAttempts: recentAttempts,
        ...(shownId ? {activeWizardMessageId: shownId} : {}),
      },
      linkRow,
    );
    return;
  }

  recentAttempts.push(now);

  const targetName = deps.normalizeNameExact(state.pendingFullName);
  const targetDob = (state.pendingDob || '').trim();
  const targetEmergency = deps.normalizePhoneComparable(emergencyInput);

  const showNotFound = async (): Promise<void> => {
    const shownId = await editOrSendWithKeyboard(
      botToken,
      chatId,
      t.findIdNotFound,
      [
        [{text: t.btnFindId, callback_data: 'menu:findid'}],
        [{text: t.btnCancel, callback_data: 'action:cancel'}],
        mainMenuButtonRow(lang),
      ],
      wizardId,
    );
    await saveChatState(
      env.DB,
      chatId,
      lang,
      {
        findIdAttempts: recentAttempts,
        ...(shownId ? {activeWizardMessageId: shownId} : {}),
      },
      linkRow,
    );
  };

  if (!targetName || !/^\d{4}-\d{2}-\d{2}$/.test(targetDob) || targetEmergency.length < 9) {
    await showNotFound();
    return;
  }

  const res = await env.DB.prepare(
    `SELECT record_id, payload_json
     FROM sync_records
     WHERE collection = 'students' AND deleted_at IS NULL`,
  ).all<{record_id: string; payload_json: string}>();

  for (const row of res.results || []) {
    const payload = safeParseJson<Record<string, unknown>>(row.payload_json, {});
    if (!payload || payload.deletedAt) continue;
    const status = typeof payload.registrationStatus === 'string' ? payload.registrationStatus : 'Active';
    if (status !== 'Active') continue;

    const rowName = deps.normalizeNameExact(payload.fullName);
    const rowDob = typeof payload.dateOfBirth === 'string' ? payload.dateOfBirth.trim() : '';
    const rowEmergency = deps.normalizePhoneComparable(deps.extractEmergencyNumber(payload));

    if (rowName === targetName && rowDob === targetDob && rowEmergency === targetEmergency) {
      const gradeNum = Number(payload.grade);
      const safeGrade = Number.isInteger(gradeNum) && gradeNum >= 9 && gradeNum <= 12 ? gradeNum : 9;
      const safeSection =
        typeof payload.section === 'string' && payload.section.trim()
          ? payload.section.trim().toUpperCase().slice(0, 12)
          : 'A';
      const safeStream =
        safeGrade <= 10
          ? 'General'
          : payload.stream === 'Social Science'
            ? 'Social Science'
            : 'Natural Science';

      await cleanTrackedMessages(botToken, chatId, deleteTelegramMessage, collectBotTransientIds(state));
      await saveChatState(
        env.DB,
        chatId,
        lang,
        {findIdAttempts: recentAttempts},
        linkRow,
      );

      const msg = [
        t.findIdFound,
        '────────────────────',
        `🆔 <b>ENR ID:</b> <code>${escapeHtml(row.record_id)}</code>`,
        `🎓 <b>Grade / Section:</b> Grade ${escapeHtml(safeGrade)}${escapeHtml(safeSection)}`,
        `📘 <b>Stream:</b> ${escapeHtml(safeStream)}`,
      ].join('\n');
      // Standalone permanent Found ENR-... ID Result
      await renderBotCard(
        botToken,
        chatId,
        env,
        'find_enr_id',
        msg,
        [mainMenuButtonRow(lang)],
        undefined,
        {allowLongSplit: true},
      );
      return;
    }
  }

  await showNotFound();
}

export async function handlePostTelegramWebhook(
  request: Request,
  env: TelegramBotEnv,
  deps: TelegramBotDeps,
): Promise<Response> {
  const expectedSecret = env.TELEGRAM_WEBHOOK_SECRET?.trim() || '';
  const providedSecret = request.headers.get('X-Telegram-Bot-Api-Secret-Token')?.trim() || '';
  if (
    !expectedSecret ||
    !providedSecret ||
    !(await deps.constantTimeEqual(providedSecret, expectedSecret))
  ) {
    return new Response(JSON.stringify({ok: false, error: 'Unauthorized'}), {
      status: 401,
      headers: {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'},
    });
  }

  const botToken = env.TELEGRAM_BOT_TOKEN?.trim() || '';
  if (!botToken) {
    return new Response(JSON.stringify({ok: true}), {
      status: 200,
      headers: {'Content-Type': 'application/json; charset=utf-8'},
    });
  }

  const contentLength = Number(request.headers.get('Content-Length') || '');
  if (Number.isFinite(contentLength) && contentLength > 262_144) {
    return new Response(JSON.stringify({ok: false, error: 'Payload too large'}), {
      status: 413,
      headers: {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'},
    });
  }

  let update: TelegramUpdate;
  try {
    update = (await request.json()) as TelegramUpdate;
  } catch {
    return new Response(JSON.stringify({ok: true}), {
      status: 200,
      headers: {'Content-Type': 'application/json; charset=utf-8'},
    });
  }

  await ensureTelegramTables(env.DB);
  if (typeof update.update_id === 'number') {
    const isFresh = await markTelegramUpdateProcessed(env.DB, update.update_id);
    if (!isFresh) {
      return new Response(JSON.stringify({ok: true, duplicate: true}), {
        status: 200,
        headers: {'Content-Type': 'application/json; charset=utf-8'},
      });
    }
  }
  const publicOrigin = deps.resolvePublicSiteOrigin(env, request);

  try {
    if (update.callback_query) {
      const cq = update.callback_query;
      const chatIdRaw = cq.message?.chat?.id ?? cq.from?.id;
      const chatId = chatIdRaw != null ? String(chatIdRaw) : '';
      await answerCallbackQuery(botToken, cq.id);
      if (!chatId) {
        return new Response(JSON.stringify({ok: true}), {
          status: 200,
          headers: {'Content-Type': 'application/json; charset=utf-8'},
        });
      }

      const data = (cq.data || '').trim();
      const ctx = await getChatContext(env.DB, chatId);
      const isAdminChat = isConfiguredAdminChat(env, chatId);
      const t = LABELS[ctx.lang];

      if (data.startsWith('reg:')) {
        const {wizardDeps, persistDraft, clearDraftAndLinkApp} = buildWizardHandlers(
          env,
          deps,
          chatId,
          ctx.lang,
          ctx.state.findIdAttempts,
          ctx.link,
        );
        await handleRegistrationCallback(
          data,
          botToken,
          chatId,
          ctx.lang,
          ctx.state.reg,
          env,
          wizardDeps,
          persistDraft,
          clearDraftAndLinkApp,
          cq.message?.message_id,
          async (targetMsgId, statusBanner) => {
            await saveChatState(
              env.DB,
              chatId,
              ctx.lang,
              {findIdAttempts: ctx.state.findIdAttempts},
              ctx.link,
            );
            await restoreMainMenuInPlace(
              botToken,
              env,
              chatId,
              ctx.lang,
              publicOrigin,
              ctx.link,
              isAdminChat,
              targetMsgId,
              statusBanner,
              cq.message?.caption !== undefined,
            );
          },
        );
      } else if (data.startsWith('lang:')) {
        const nextLang = normalizeTelegramLang(data.slice(5));
        await cleanupDraftR2Files(env.MEDIA, ctx.state.reg);
        const updatedLink = await saveChatState(
          env.DB,
          chatId,
          nextLang,
          {findIdAttempts: ctx.state.findIdAttempts},
          ctx.link,
          true,
        );
        const nt = LABELS[nextLang];
        await restoreMainMenuInPlace(
          botToken,
          env,
          chatId,
          nextLang,
          publicOrigin,
          updatedLink,
          isAdminChat,
          cq.message?.message_id ?? ctx.state.activeWizardMessageId,
          nt.langSaved,
          cq.message?.caption !== undefined,
        );
      } else if (data === 'menu:lang') {
        await sendBotTransientPrompt(
          botToken,
          env,
          chatId,
          ctx.lang,
          {
            step: 'await_lang_pick',
            findIdAttempts: ctx.state.findIdAttempts,
            ...(ctx.state.reg ? {reg: ctx.state.reg} : {}),
          },
          ctx.link,
          t.langChoosePrompt,
          [
            ...TRILINGUAL_LANG_BUTTONS,
            [{text: t.btnCancel, callback_data: 'action:cancel'}],
          ],
          ctx.state,
          cq.message?.message_id,
        );
      } else if (data === 'menu:tutorial' || data === 'menu:guide') {
        const cleanOrigin = publicOrigin.trim().replace(/\/+$/, '');
        const buttons: InlineButton[][] = [
          [{text: t.btnWatchTutorialVideo, callback_data: 'menu:tutorial_video'}],
          ctx.state.reg
            ? [{text: t.btnResumeReg, callback_data: 'reg:resume'}]
            : [{text: t.btnEnrollOnline, callback_data: 'reg:start'}],
        ];
        if (cleanOrigin) {
          buttons.push([{text: '🌐 Web Guide', url: `${cleanOrigin}/?guide=1`}]);
        }
        buttons.push(mainMenuButtonRow(ctx.lang));

        const targetId = cq.message?.message_id ?? ctx.state.activeWizardMessageId;
        const rendered = await renderBotCard(
          botToken,
          chatId,
          env,
          'guide',
          t.guideMsg,
          buttons,
          targetId,
          {allowLongSplit: true, isCaptionMessage: cq.message?.caption !== undefined},
        );
        const videoRes = await sendGuidePreviewMedia(botToken, chatId, ctx.lang, env, [
          [
            ctx.state.reg
              ? {text: t.btnResumeReg, callback_data: 'reg:resume'}
              : {text: t.btnEnrollOnline, callback_data: 'reg:start'},
            ...mainMenuButtonRow(ctx.lang),
          ],
        ]).catch(() => ({ok: false}));
        const transientIds = [
          rendered.messageId,
          rendered.secondaryMessageId,
          videoRes && 'messageId' in videoRes ? videoRes.messageId : undefined,
        ].filter((id): id is number => typeof id === 'number' && id > 0);
        await saveChatState(
          env.DB,
          chatId,
          ctx.lang,
          {
            findIdAttempts: ctx.state.findIdAttempts,
            ...(ctx.state.reg ? {reg: ctx.state.reg} : {}),
            ...(rendered.messageId ? {activeWizardMessageId: rendered.messageId, lastPromptMessageId: rendered.messageId} : {}),
            transientPromptIds: Array.from(new Set([...collectBotTransientIds(ctx.state), ...transientIds])),
          },
          ctx.link,
        );
      } else if (data === 'menu:tutorial_video') {
        const videoKb: InlineButton[][] = [
          [
            ctx.state.reg
              ? {text: t.btnResumeReg, callback_data: 'reg:resume'}
              : {text: t.btnEnrollOnline, callback_data: 'reg:start'},
            ...mainMenuButtonRow(ctx.lang),
          ],
        ];
        const videoRes = await sendGuidePreviewMedia(botToken, chatId, ctx.lang, env, videoKb).catch(() => ({
          ok: false,
        }));
        if (videoRes.ok) {
          const vId = 'messageId' in videoRes ? videoRes.messageId : undefined;
          if (vId) {
            await saveChatState(
              env.DB,
              chatId,
              ctx.lang,
              {
                ...ctx.state,
                transientPromptIds: Array.from(new Set([...collectBotTransientIds(ctx.state), vId])),
              },
              ctx.link,
            );
          }
        } else {
          await renderBotCard(
            botToken,
            chatId,
            env,
            'guide',
            `${t.guideMsg}\n\n${t.tutorialVideoMissing}`,
            [
              ctx.state.reg
                ? [{text: t.btnResumeReg, callback_data: 'reg:resume'}]
                : [{text: t.btnEnrollOnline, callback_data: 'reg:start'}],
              mainMenuButtonRow(ctx.lang),
            ],
            cq.message?.message_id ?? ctx.state.activeWizardMessageId,
            {allowLongSplit: true, isCaptionMessage: cq.message?.caption !== undefined},
          );
        }
      } else if (data === 'menu:status') {
        await cleanupDraftR2Files(env.MEDIA, ctx.state.reg);
        await sendBotTransientPrompt(
          botToken,
          env,
          chatId,
          ctx.lang,
          {step: 'await_status_code', findIdAttempts: ctx.state.findIdAttempts},
          ctx.link,
          t.askAppCode,
          [[{text: t.btnCancel, callback_data: 'action:cancel'}]],
          ctx.state,
          cq.message?.message_id,
        );
      } else if (data === 'menu:findid') {
        await cleanupDraftR2Files(env.MEDIA, ctx.state.reg);
        await sendBotTransientPrompt(
          botToken,
          env,
          chatId,
          ctx.lang,
          {step: 'findid_name', findIdAttempts: ctx.state.findIdAttempts},
          ctx.link,
          t.findIdStart,
          [[{text: t.btnCancel, callback_data: 'action:cancel'}]],
          ctx.state,
          cq.message?.message_id,
        );
      } else if (data === 'menu:home') {
        await cleanupDraftR2Files(env.MEDIA, ctx.state.reg);
        await saveChatState(
          env.DB,
          chatId,
          ctx.lang,
          {findIdAttempts: ctx.state.findIdAttempts},
          ctx.link,
        );
        await restoreMainMenuInPlace(
          botToken,
          env,
          chatId,
          ctx.lang,
          publicOrigin,
          ctx.link,
          isAdminChat,
          cq.message?.message_id ?? ctx.state.activeWizardMessageId,
          undefined,
          cq.message?.caption !== undefined,
        );
      } else if (data === 'menu:student') {
        if (isVerifiedStudentLink(ctx.link)) {
          const shown = await sendStudentPortalHome(
            botToken,
            chatId,
            ctx.lang,
            env,
            ctx.link!,
            cq.message?.message_id,
            cq.message?.caption !== undefined,
          );
          if (shown.messageId) {
            await saveChatState(
              env.DB,
              chatId,
              ctx.lang,
              {
                findIdAttempts: ctx.state.findIdAttempts,
                activeWizardMessageId: shown.messageId,
                lastPromptMessageId: shown.messageId,
                transientPromptIds: [shown.messageId],
              },
              ctx.link,
            );
          }
        } else {
          await cleanupDraftR2Files(env.MEDIA, ctx.state.reg);
          const nextState: TelegramConversationState = {
            step: 'link_id',
            pendingLinkRoleHint: 'STUDENT',
            findIdAttempts: ctx.state.findIdAttempts,
            activeWizardMessageId: cq.message?.message_id,
          };
          await saveChatState(env.DB, chatId, ctx.lang, nextState, ctx.link);
          await renderBotCard(
            botToken,
            chatId,
            env,
            'student_login',
            t.linkPromptId,
            [
              [{text: t.btnCancel, callback_data: 'action:cancel'}],
              mainMenuButtonRow(ctx.lang),
            ],
            cq.message?.message_id,
            {isCaptionMessage: cq.message?.caption !== undefined},
          );
        }
      } else if (data === 'menu:teacher') {
        if (isVerifiedTeacherLink(ctx.link)) {
          const shown = await sendTeacherClasses(
            botToken,
            chatId,
            ctx.lang,
            env,
            ctx.link!.linked_record_id,
            cq.message?.message_id,
            cq.message?.caption !== undefined,
          );
          if (shown.messageId) {
            const ids = [shown.messageId, shown.secondaryMessageId].filter(
              (id): id is number => typeof id === 'number' && id > 0,
            );
            await saveChatState(
              env.DB,
              chatId,
              ctx.lang,
              {
                findIdAttempts: ctx.state.findIdAttempts,
                activeWizardMessageId: shown.messageId,
                lastPromptMessageId: shown.messageId,
                transientPromptIds: ids,
              },
              ctx.link,
            );
          }
        } else {
          await cleanupDraftR2Files(env.MEDIA, ctx.state.reg);
          await sendBotTransientPrompt(
            botToken,
            env,
            chatId,
            ctx.lang,
            {
              step: 'link_id',
              pendingLinkRoleHint: 'TEACHER',
              findIdAttempts: ctx.state.findIdAttempts,
            },
            ctx.link,
            t.linkPromptId,
            [
              [{text: t.btnCancel, callback_data: 'action:cancel'}],
              mainMenuButtonRow(ctx.lang),
            ],
            ctx.state,
            cq.message?.message_id,
          );
        }
      } else if (data === 'stu_cmd:idpdf' || data === 'stu_cmd:idcard') {
        if (isVerifiedStudentLink(ctx.link)) {
          await sendStudentIdCardPdf(
            botToken,
            chatId,
            ctx.lang,
            env,
            ctx.link!,
            publicOrigin,
            cq.message?.message_id,
            cq.message?.caption !== undefined,
          );
        } else {
          await editOrSendWithKeyboard(
            botToken,
            chatId,
            t.notLinkedStudent,
            [mainMenuButtonRow(ctx.lang)],
            cq.message?.message_id,
            cq.message?.caption !== undefined,
          );
        }
      } else if (data === 'stu_cmd:marks' || data === 'action:marks') {
        if (isVerifiedStudentLink(ctx.link)) {
          const shown = await sendStudentMarks(
            botToken,
            chatId,
            ctx.lang,
            env,
            ctx.link!.linked_record_id,
            cq.message?.message_id,
            cq.message?.caption !== undefined,
          );
          if (shown.messageId) {
            const ids = [shown.messageId, shown.secondaryMessageId].filter(
              (id): id is number => typeof id === 'number' && id > 0,
            );
            await saveChatState(
              env.DB,
              chatId,
              ctx.lang,
              {
                findIdAttempts: ctx.state.findIdAttempts,
                activeWizardMessageId: shown.messageId,
                lastPromptMessageId: shown.messageId,
                transientPromptIds: ids,
              },
              ctx.link,
            );
          }
        } else {
          await editOrSendWithKeyboard(
            botToken,
            chatId,
            t.notLinkedStudent,
            [mainMenuButtonRow(ctx.lang)],
            cq.message?.message_id,
            cq.message?.caption !== undefined,
          );
        }
      } else if (data === 'stu_cmd:tasks' || data === 'action:tasks') {
        if (isVerifiedStudentLink(ctx.link)) {
          const shown = await sendStudentTasks(
            botToken,
            chatId,
            ctx.lang,
            env,
            ctx.link!.section_id,
            ctx.link!.linked_record_id,
            cq.message?.message_id,
            cq.message?.caption !== undefined,
          );
          if (shown.messageId) {
            const ids = [shown.messageId, shown.secondaryMessageId].filter(
              (id): id is number => typeof id === 'number' && id > 0,
            );
            await saveChatState(
              env.DB,
              chatId,
              ctx.lang,
              {
                findIdAttempts: ctx.state.findIdAttempts,
                activeWizardMessageId: shown.messageId,
                lastPromptMessageId: shown.messageId,
                transientPromptIds: ids,
              },
              ctx.link,
            );
          }
        } else {
          await editOrSendWithKeyboard(
            botToken,
            chatId,
            t.notLinkedStudent,
            [mainMenuButtonRow(ctx.lang)],
            cq.message?.message_id,
            cq.message?.caption !== undefined,
          );
        }
      } else if (data.startsWith('stu:dl_mat:')) {
        if (isVerifiedStudentLink(ctx.link)) {
          const materialId = data.slice('stu:dl_mat:'.length).trim();
          await handleStudentMaterialDownload(
            botToken,
            chatId,
            ctx.lang,
            env,
            ctx.link!,
            materialId,
          );
        } else {
          await editOrSendWithKeyboard(
            botToken,
            chatId,
            t.notLinkedStudent,
            [mainMenuButtonRow(ctx.lang)],
            cq.message?.message_id,
            cq.message?.caption !== undefined,
          );
        }
      } else if (data === 'stu_cmd:notices' || data === 'action:notices') {
        if (isVerifiedStudentLink(ctx.link)) {
          const shown = await sendStudentNotices(
            botToken,
            chatId,
            ctx.lang,
            env,
            ctx.link!.linked_record_id,
            ctx.link!.section_id,
            cq.message?.message_id,
            cq.message?.caption !== undefined,
          );
          if (shown.messageId) {
            const ids = [shown.messageId, shown.secondaryMessageId].filter(
              (id): id is number => typeof id === 'number' && id > 0,
            );
            await saveChatState(
              env.DB,
              chatId,
              ctx.lang,
              {
                findIdAttempts: ctx.state.findIdAttempts,
                activeWizardMessageId: shown.messageId,
                lastPromptMessageId: shown.messageId,
                transientPromptIds: ids,
              },
              ctx.link,
            );
          }
        } else {
          await editOrSendWithKeyboard(
            botToken,
            chatId,
            t.notLinkedStudent,
            [mainMenuButtonRow(ctx.lang)],
            cq.message?.message_id,
            cq.message?.caption !== undefined,
          );
        }
      } else if (data === 'stu_cmd:unlink') {
        await cleanTrackedMessages(botToken, chatId, deleteTelegramMessage, collectBotTransientIds(ctx.state));
        await cleanupDraftR2Files(env.MEDIA, ctx.state.reg);
        await env.DB.prepare(`DELETE FROM telegram_links WHERE chat_id = ?`).bind(chatId).run();
        await saveChatState(
          env.DB,
          chatId,
          ctx.lang,
          {findIdAttempts: ctx.state.findIdAttempts},
          null,
        );
        await editOrSendWithKeyboard(
          botToken,
          chatId,
          t.unlinked,
          [mainMenuButtonRow(ctx.lang)],
          cq.message?.message_id,
          cq.message?.caption !== undefined,
        );
      } else if (data === 'action:myclasses') {
        if (isVerifiedTeacherLink(ctx.link)) {
          const shown = await sendTeacherClasses(
            botToken,
            chatId,
            ctx.lang,
            env,
            ctx.link!.linked_record_id,
            cq.message?.message_id,
            cq.message?.caption !== undefined,
          );
          if (shown.messageId) {
            const ids = [shown.messageId, shown.secondaryMessageId].filter(
              (id): id is number => typeof id === 'number' && id > 0,
            );
            await saveChatState(
              env.DB,
              chatId,
              ctx.lang,
              {
                findIdAttempts: ctx.state.findIdAttempts,
                activeWizardMessageId: shown.messageId,
                lastPromptMessageId: shown.messageId,
                transientPromptIds: ids,
              },
              ctx.link,
            );
          }
        } else {
          await editOrSendWithKeyboard(
            botToken,
            chatId,
            t.notLinkedTeacher,
            [mainMenuButtonRow(ctx.lang)],
            cq.message?.message_id,
            cq.message?.caption !== undefined,
          );
        }
      } else if (data === 'action:t_today') {
        if (isVerifiedTeacherLink(ctx.link)) {
          await sendTeacherTodayPeriods(
            botToken,
            chatId,
            ctx.lang,
            env,
            ctx.link!.linked_record_id,
            cq.message?.message_id,
            cq.message?.caption !== undefined,
          );
        } else {
          await editOrSendWithKeyboard(
            botToken,
            chatId,
            t.notLinkedTeacher,
            [mainMenuButtonRow(ctx.lang)],
            cq.message?.message_id,
            cq.message?.caption !== undefined,
          );
        }
      } else if (data === 'action:t_homeroom') {
        if (isVerifiedTeacherLink(ctx.link)) {
          await sendTeacherHomeroomSummary(
            botToken,
            chatId,
            ctx.lang,
            env,
            ctx.link!.linked_record_id,
            cq.message?.message_id,
            cq.message?.caption !== undefined,
          );
        } else {
          await editOrSendWithKeyboard(
            botToken,
            chatId,
            t.notLinkedTeacher,
            [mainMenuButtonRow(ctx.lang)],
            cq.message?.message_id,
            cq.message?.caption !== undefined,
          );
        }
      } else if (data === 'action:t_note') {
        if (isVerifiedTeacherLink(ctx.link)) {
          await sendTeacherQuickNotePicker(
            botToken,
            chatId,
            ctx.lang,
            env,
            ctx.link!.linked_record_id,
            cq.message?.message_id,
            cq.message?.caption !== undefined,
          );
        } else {
          await editOrSendWithKeyboard(
            botToken,
            chatId,
            t.notLinkedTeacher,
            [mainMenuButtonRow(ctx.lang)],
            cq.message?.message_id,
            cq.message?.caption !== undefined,
          );
        }
      } else if (data.startsWith('t_note_sec:')) {
        if (!isVerifiedTeacherLink(ctx.link)) {
          await editOrSendWithKeyboard(
            botToken,
            chatId,
            t.notLinkedTeacher,
            [mainMenuButtonRow(ctx.lang)],
            cq.message?.message_id,
            cq.message?.caption !== undefined,
          );
        } else {
          const secId = data.slice('t_note_sec:'.length).trim();
          const allowedIds = await getTeacherAllowedSectionIds(env, ctx.link!.linked_record_id);
          if (!allowedIds.includes(secId)) {
            await editOrSendWithKeyboard(
              botToken,
              chatId,
              '⚠️ You are not assigned to that section.',
              [mainMenuButtonRow(ctx.lang)],
              cq.message?.message_id,
              cq.message?.caption !== undefined,
            );
          } else {
            await saveChatState(
              env.DB,
              chatId,
              ctx.lang,
              {
                ...ctx.state,
                step: 'teacher_note_text',
                pendingNoteSectionId: secId,
                activeWizardMessageId: cq.message?.message_id,
              },
              ctx.link,
            );
            await editOrSendWithKeyboard(
              botToken,
              chatId,
              `📢 <b>SEND QUICK CLASS NOTE</b>\n\nSection: <code>${escapeHtml(secId)}</code>\n\nReply with the announcement message you want to send to students in this section:`,
              [mainMenuButtonRow(ctx.lang)],
              cq.message?.message_id,
              cq.message?.caption !== undefined,
            );
          }
        }
      } else if (data === 'action:pending') {
        if (isAdminChat || isVerifiedAdminLink(ctx.link)) {
          await sendAdminPendingApprovals(
            botToken,
            chatId,
            ctx.lang,
            env,
            publicOrigin,
            cq.message?.message_id,
            cq.message?.caption !== undefined,
          );
        } else {
          await editOrSendWithKeyboard(
            botToken,
            chatId,
            t.adminOnly,
            [mainMenuButtonRow(ctx.lang)],
            cq.message?.message_id,
            cq.message?.caption !== undefined,
          );
        }
      } else if (data.startsWith('adm_app:')) {
        if (isAdminChat || isVerifiedAdminLink(ctx.link)) {
          const appCode = data.slice('adm_app:'.length).trim();
          await sendAdminApplicationReviewCard(
            botToken,
            chatId,
            ctx.lang,
            env,
            appCode,
            cq.message?.message_id,
            cq.message?.caption !== undefined,
          );
        } else {
          await editOrSendWithKeyboard(
            botToken,
            chatId,
            t.adminOnly,
            [mainMenuButtonRow(ctx.lang)],
            cq.message?.message_id,
            cq.message?.caption !== undefined,
          );
        }
      } else if (data.startsWith('adm_ok:') || data.startsWith('adm_no:')) {
        if (!(isAdminChat || isVerifiedAdminLink(ctx.link))) {
          await editOrSendWithKeyboard(
            botToken,
            chatId,
            t.adminOnly,
            [mainMenuButtonRow(ctx.lang)],
            cq.message?.message_id,
            cq.message?.caption !== undefined,
          );
        } else {
          const isApprove = data.startsWith('adm_ok:');
          const appCode = data.slice(isApprove ? 'adm_ok:'.length : 'adm_no:'.length).trim();
          const decision: 'APPROVED' | 'REJECTED' = isApprove ? 'APPROVED' : 'REJECTED';
          const nowIso = new Date().toISOString();
          const feedback = isApprove
            ? 'Approved via @BiftuBariSchoolBot Admin Desk.'
            : 'Rejected via @BiftuBariSchoolBot Admin Desk.';
          const upd = await env.DB.prepare(
            `UPDATE online_enrollments
             SET decision_status = ?, admin_feedback = ?, decided_at = ?, updated_at = ?
             WHERE application_code = ? AND decision_status = 'PENDING_APPROVAL'`,
          )
            .bind(decision, feedback, nowIso, nowIso, appCode)
            .run();
          const changed = Number((upd as {meta?: {changes?: number}})?.meta?.changes || 0) > 0;
          if (changed) {
            await pushApplicantDecisionTelegramAlert(
              env,
              {
                sendTelegramMessage,
                resolvePublicSiteOrigin: (wEnv, req) =>
                  deps.resolvePublicSiteOrigin(wEnv as unknown as TelegramBotEnv, req),
                sendCelebrationMedia: async (bToken, cId, wEnv) =>
                  sendCelebrationMedia(bToken, cId, wEnv as unknown as TelegramBotEnv),
              },
              {
                applicationCode: appCode,
                decision,
                adminFeedback: feedback,
                request,
              },
            ).catch(() => {});
          }
          const banner = changed
            ? isApprove
              ? `✅ <b>Approved</b> <code>${escapeHtml(appCode)}</code> and notified the applicant.`
              : `❌ <b>Rejected</b> <code>${escapeHtml(appCode)}</code> and notified the applicant.`
            : `ℹ️ <code>${escapeHtml(appCode)}</code> was already processed.`;
          await sendAdminPendingApprovals(
            botToken,
            chatId,
            ctx.lang,
            env,
            publicOrigin,
            cq.message?.message_id,
            cq.message?.caption !== undefined,
            banner,
          );
        }
      } else if (data === 'action:summary') {
        if (isAdminChat || isVerifiedAdminLink(ctx.link)) {
          await sendAdminSummary(
            botToken,
            chatId,
            ctx.lang,
            env,
            publicOrigin,
            cq.message?.message_id,
            cq.message?.caption !== undefined,
          );
        } else {
          await editOrSendWithKeyboard(
            botToken,
            chatId,
            t.adminOnly,
            [mainMenuButtonRow(ctx.lang)],
            cq.message?.message_id,
            cq.message?.caption !== undefined,
          );
        }
      } else if (data === 'action:clean') {
        const toClean = collectBotTransientIds(ctx.state).filter(
          (id) => id !== cq.message?.message_id || id === ctx.state.activeWizardMessageId,
        );
        await cleanTrackedMessages(botToken, chatId, deleteTelegramMessage, toClean);
        if (ctx.state.reg) {
          ctx.state.reg.activeWizardMessageId = undefined;
          ctx.state.reg.lastPromptMessageId = undefined;
          ctx.state.reg.transientPromptIds = undefined;
        }
        await saveChatState(
          env.DB,
          chatId,
          ctx.lang,
          {
            ...ctx.state,
            activeWizardMessageId: undefined,
            lastPromptMessageId: undefined,
            transientPromptIds: undefined,
          },
          ctx.link,
        );
        await sendTelegramMessage(botToken, chatId, t.cleanedMsg, [mainMenuButtonRow(ctx.lang)]);
      } else if (data === 'action:unlink') {
        await cleanTrackedMessages(botToken, chatId, deleteTelegramMessage, collectBotTransientIds(ctx.state));
        await cleanupDraftR2Files(env.MEDIA, ctx.state.reg);
        await env.DB.prepare(`DELETE FROM telegram_links WHERE chat_id = ?`).bind(chatId).run();
        await saveChatState(
          env.DB,
          chatId,
          ctx.lang,
          {findIdAttempts: ctx.state.findIdAttempts},
          null,
        );
        await editOrSendWithKeyboard(
          botToken,
          chatId,
          t.unlinked,
          [mainMenuButtonRow(ctx.lang)],
          cq.message?.message_id,
          cq.message?.caption !== undefined,
        );
      } else if (data === 'action:cancel') {
        await cleanupDraftR2Files(env.MEDIA, ctx.state.reg);
        await saveChatState(
          env.DB,
          chatId,
          ctx.lang,
          {findIdAttempts: ctx.state.findIdAttempts},
          ctx.link,
        );
        await restoreMainMenuInPlace(
          botToken,
          env,
          chatId,
          ctx.lang,
          publicOrigin,
          ctx.link,
          isAdminChat,
          cq.message?.message_id ?? ctx.state.activeWizardMessageId,
          t.cancelled,
          cq.message?.caption !== undefined,
        );
      }

      return new Response(JSON.stringify({ok: true}), {
        status: 200,
        headers: {'Content-Type': 'application/json; charset=utf-8'},
      });
    }

    const msg = update.message;
    const chatId = msg?.chat?.id != null ? String(msg.chat.id) : '';
    const isPrivateChat = msg?.chat?.type === 'private';
    const userMsgIdToDelete = isPrivateChat ? msg?.message_id : undefined;
    const text = typeof msg?.text === 'string' ? msg.text.trim() : '';
    const captionText = typeof msg?.caption === 'string' ? msg.caption.trim() : '';
    const hasMedia = Boolean(
      (Array.isArray(msg?.photo) && msg.photo.length > 0) || msg?.document?.file_id,
    );
    const hasUnsupportedMedia = Boolean(
      msg?.sticker?.file_id ||
        msg?.voice?.file_id ||
        msg?.audio?.file_id ||
        msg?.video?.file_id ||
        msg?.video_note?.file_id ||
        msg?.animation?.file_id,
    );
    if (!chatId || (!text && !captionText && !hasMedia && !hasUnsupportedMedia)) {
      return new Response(JSON.stringify({ok: true}), {
        status: 200,
        headers: {'Content-Type': 'application/json; charset=utf-8'},
      });
    }

    const ctx = await getChatContext(env.DB, chatId);
    const isAdminChat = isConfiguredAdminChat(env, chatId);
    const t = LABELS[ctx.lang];

    // Admin direct send of animated school logo with caption /setlogo (<= 20 MB)
    const captionCmd = captionText.split(/\s+/)[0]?.split('@')[0]?.toLowerCase() || '';
    const textCmd = text.split(/\s+/)[0]?.split('@')[0]?.toLowerCase() || '';
    if (captionCmd === '/setlogo' || (textCmd === '/setlogo' && isAdminChat)) {
      if (!isAdminChat) {
        await sendTelegramMessage(botToken, chatId, t.adminOnly);
        return new Response(JSON.stringify({ok: true}), {
          status: 200,
          headers: {'Content-Type': 'application/json; charset=utf-8'},
        });
      }
      const docMime = (msg?.document?.mime_type || '').toLowerCase();
      const docName = (msg?.document?.file_name || '').toLowerCase();
      const isSupportedDoc =
        Boolean(msg?.document?.file_id) &&
        (docMime.startsWith('video/') ||
          docMime === 'image/gif' ||
          /\.(mp4|gif)$/i.test(docName));
      const extractedLogoFileId =
        msg?.animation?.file_id ||
        msg?.video?.file_id ||
        (isSupportedDoc ? msg?.document?.file_id : undefined);
      const extractedLogoSize =
        msg?.animation?.file_size ??
        msg?.video?.file_size ??
        (isSupportedDoc ? msg?.document?.file_size : undefined);

      if (!extractedLogoFileId) {
        await sendTelegramMessage(
          botToken,
          chatId,
          '⚠️ Please attach <code>biftu-bari-logo.mp4</code> (or GIF/MP4 animation up to 20 MB) with caption <code>/setlogo</code>.',
        );
        return new Response(JSON.stringify({ok: true}), {
          status: 200,
          headers: {'Content-Type': 'application/json; charset=utf-8'},
        });
      }

      const MAX_TELEGRAM_SETLOGO_BYTES = 20 * 1024 * 1024;
      if (typeof extractedLogoSize === 'number' && extractedLogoSize > MAX_TELEGRAM_SETLOGO_BYTES) {
        await sendTelegramMessage(
          botToken,
          chatId,
          '⚠️ Animated logo exceeds Telegram <b>20 MB</b> limit. Please compress <code>biftu-bari-logo.mp4</code> to 20 MB or smaller and resend with <code>/setlogo</code>.',
        );
        return new Response(JSON.stringify({ok: true}), {
          status: 200,
          headers: {'Content-Type': 'application/json; charset=utf-8'},
        });
      }

      await saveLogoAnimationConfigToD1(env.DB, {
        logoAnimationFileId: extractedLogoFileId,
      });

      const confirmHtml =
        `✅ <b>Animated /start logo saved!</b>\n` +
        `Telegram <code>file_id</code> cached in D1:\n` +
        `<code>${escapeHtml(extractedLogoFileId)}</code>\n\n` +
        `Send /start to test the looping animated welcome.`;

      const previewAnim = await sendTelegramAnimation(
        botToken,
        chatId,
        extractedLogoFileId,
        confirmHtml,
      );
      if (previewAnim.ok && previewAnim.fileId && previewAnim.fileId !== extractedLogoFileId) {
        await saveLogoAnimationConfigToD1(env.DB, {
          logoAnimationFileId: previewAnim.fileId,
        }).catch(() => {});
      } else if (!previewAnim.ok) {
        const previewVideo = await sendTelegramVideo(
          botToken,
          chatId,
          extractedLogoFileId,
          confirmHtml,
        );
        if (!previewVideo.ok) {
          await sendTelegramMessage(botToken, chatId, confirmHtml);
        }
      }
      return new Response(JSON.stringify({ok: true}), {
        status: 200,
        headers: {'Content-Type': 'application/json; charset=utf-8'},
      });
    }

    // Admin /setsticker: supports reply to sticker, .webp/.tgs document with caption /setsticker, /setsticker <file_id>, or bare /setsticker
    if (captionCmd === '/setsticker' || textCmd === '/setsticker') {
      if (!isAdminChat) {
        await sendTelegramMessage(botToken, chatId, t.adminOnly);
        return new Response(JSON.stringify({ok: true}), {
          status: 200,
          headers: {'Content-Type': 'application/json; charset=utf-8'},
        });
      }

      const stickerDoc = msg?.document || msg?.reply_to_message?.document;
      const stickerDocMime = (stickerDoc?.mime_type || '').toLowerCase();
      const stickerDocName = (stickerDoc?.file_name || '').toLowerCase();
      const isStickerDoc =
        Boolean(stickerDoc?.file_id) &&
        (stickerDocMime === 'image/webp' ||
          stickerDocMime === 'application/x-tgsticker' ||
          /\.(webp|tgs)$/i.test(stickerDocName));

      const stickerArg = text.startsWith('/')
        ? text.split(/\s+/).slice(1).join('').trim()
        : '';

      const extractedStickerId =
        msg?.sticker?.file_id ||
        msg?.reply_to_message?.sticker?.file_id ||
        (isStickerDoc ? stickerDoc?.file_id : undefined) ||
        (stickerArg.length >= 16 && /^[A-Za-z0-9_-]+$/.test(stickerArg) ? stickerArg : undefined);

      const extractedStickerSize =
        msg?.sticker?.file_size ??
        msg?.reply_to_message?.sticker?.file_size ??
        (isStickerDoc ? stickerDoc?.file_size : undefined);

      if (!extractedStickerId) {
        await sendBotTransientPrompt(
          botToken,
          env,
          chatId,
          ctx.lang,
          {
            step: 'await_celebration_sticker',
            findIdAttempts: ctx.state.findIdAttempts,
          },
          ctx.link,
          '🎉 <b>Set Celebration Sticker</b>\n────────────────────\nSend any Telegram sticker (<code>.webp</code> or animated <code>.tgs</code>), reply <code>/setsticker</code> to a sticker, or paste a sticker <code>file_id</code> below.',
          [
            [{text: t.btnCancel, callback_data: 'action:cancel'}],
            mainMenuButtonRow(ctx.lang),
          ],
          ctx.state,
          undefined,
          userMsgIdToDelete,
        );
        return new Response(JSON.stringify({ok: true}), {
          status: 200,
          headers: {'Content-Type': 'application/json; charset=utf-8'},
        });
      }

      const MAX_STICKER_BYTES = 2 * 1024 * 1024;
      if (typeof extractedStickerSize === 'number' && extractedStickerSize > MAX_STICKER_BYTES) {
        await sendTelegramMessage(
          botToken,
          chatId,
          '⚠️ Celebration sticker exceeds the <b>2 MB</b> limit. Please send a smaller <code>.webp</code> or <code>.tgs</code> sticker.',
        );
        return new Response(JSON.stringify({ok: true}), {
          status: 200,
          headers: {'Content-Type': 'application/json; charset=utf-8'},
        });
      }

      await saveLogoAnimationConfigToD1(env.DB, {
        celebrationStickerId: extractedStickerId,
      });
      await saveChatState(
        env.DB,
        chatId,
        ctx.lang,
        {findIdAttempts: ctx.state.findIdAttempts},
        ctx.link,
      );

      const previewRes = await sendTelegramSticker(botToken, chatId, extractedStickerId);
      if (previewRes.ok && previewRes.fileId && previewRes.fileId !== extractedStickerId) {
        await saveLogoAnimationConfigToD1(env.DB, {
          celebrationStickerId: previewRes.fileId,
        }).catch(() => {});
      }

      const finalStickerId = previewRes.fileId || extractedStickerId;
      const stickerConfirmHtml =
        `✅ <b>Celebration sticker saved!</b>\n` +
        `Telegram <code>file_id</code> cached in D1:\n` +
        `<code>${escapeHtml(finalStickerId)}</code>\n\n` +
        `<blockquote>This sticker will play automatically alongside Online Registration receipts, portal link confirmations, and Approved status alerts.</blockquote>`;
      await sendTelegramMessage(botToken, chatId, stickerConfirmHtml);

      return new Response(JSON.stringify({ok: true}), {
        status: 200,
        headers: {'Content-Type': 'application/json; charset=utf-8'},
      });
    }

    // If single-message `/link ID PASSWORD`, delete previous transient prompt + password message immediately (private chats only)
    if (/^\/link(?:@\w+)?\s+\S+\s+\S+/i.test(text)) {
      if (userMsgIdToDelete) {
        await cleanTrackedMessages(botToken, chatId, deleteTelegramMessage, [userMsgIdToDelete]);
      }
      const parts = text.split(/\s+/);
      const identifier = parts[1] || '';
      const password = parts.slice(2).join(' ');
      await handleLinkPasswordAttempt(
        botToken,
        chatId,
        ctx.lang,
        env,
        deps,
        identifier,
        password,
        ctx.link,
        ctx.state.activeWizardMessageId,
      );
      return new Response(JSON.stringify({ok: true}), {
        status: 200,
        headers: {'Content-Type': 'application/json; charset=utf-8'},
      });
    }

    // Admin /cards: list all 18 visual card slots with Auto/Custom status
    if (textCmd === '/cards' && isAdminChat) {
      const cardMap = await buildFullTelegramSectionMediaStatus(env.DB);
      const groupOrder: Array<{
        key: 'core' | 'registration' | 'portals' | 'guides';
        label: string;
      }> = [
        {key: 'core', label: 'CORE MENUS'},
        {key: 'registration', label: 'REGISTRATION STEPS 0–4'},
        {key: 'portals', label: 'STUDENT & TEACHER PORTALS'},
        {key: 'guides', label: 'PUBLIC GUIDES & LOOKUPS'},
      ];
      const out: string[] = [
        '✦ <b>TELEGRAM CARD BANNER SLOTS (18)</b>',
        '<i>Auto banners generate on demand. Override any slot with a custom photo/GIF/MP4:</i>',
      ];
      for (const g of groupOrder) {
        out.push(`\n<b>${g.label}</b>`);
        for (const slot of TELEGRAM_CARD_SLOTS) {
          if (TELEGRAM_CARD_META[slot].group !== g.key) continue;
          const entry = cardMap[slot];
          const badge =
            entry?.source === 'custom'
              ? `Custom (${entry.mediaType === 'animation' ? 'Anim' : 'Photo'} ✓)`
              : 'Auto';
          out.push(`• <code>/setcard ${slot}</code> — ${badge}`);
        }
      }
      out.push(
        '\n<blockquote><b>Tips:</b>\n• Send photo/GIF/MP4 with caption <code>/setcard slot</code>\n• Reply <code>/setcard slot</code> to any media\n• Reset to auto: <code>/setcard slot reset</code></blockquote>',
      );
      await sendTelegramMessage(botToken, chatId, out.join('\n'));
      return new Response(JSON.stringify({ok: true}), {
        status: 200,
        headers: {'Content-Type': 'application/json; charset=utf-8'},
      });
    }

    // Admin /setcard <slot>: override or reset any of the 18 visual card banner slots
    if (captionCmd === '/setcard' || textCmd === '/setcard') {
      if (!isAdminChat) {
        await sendTelegramMessage(botToken, chatId, t.adminOnly);
        return new Response(JSON.stringify({ok: true}), {
          status: 200,
          headers: {'Content-Type': 'application/json; charset=utf-8'},
        });
      }
      const rawLine = (captionCmd === '/setcard' ? captionText : text).trim();
      const parts = rawLine.split(/\s+/);
      const rawSlot = (parts[1] || '').trim();
      const rawArg2 = (parts[2] || '').trim();

      if (!rawSlot || !isValidTelegramCardSlot(rawSlot)) {
        await sendTelegramMessage(
          botToken,
          chatId,
          `⚠️ Unknown card slot. Send <code>/cards</code> to list all 18 valid slot keys, then use:\n<code>/setcard &lt;slot&gt;</code> (attach media, reply to media, or send next)\n<code>/setcard &lt;slot&gt; reset</code> (restore auto banner)`,
        );
        return new Response(JSON.stringify({ok: true}), {
          status: 200,
          headers: {'Content-Type': 'application/json; charset=utf-8'},
        });
      }

      const slot: TelegramCardSlot = rawSlot;
      if (rawArg2.toLowerCase() === 'reset' || rawArg2.toLowerCase() === 'auto') {
        await resetTelegramSectionMediaSlot(env.DB, env.MEDIA, slot);
        await saveChatState(
          env.DB,
          chatId,
          ctx.lang,
          {findIdAttempts: ctx.state.findIdAttempts},
          ctx.link,
        );
        await renderBotCard(
          botToken,
          chatId,
          env,
          slot,
          `✅ <b>Card reset to Auto Banner:</b> <code>${escapeHtml(slot)}</code>\n<i>${escapeHtml(TELEGRAM_CARD_META[slot].title)}</i>`,
        );
        return new Response(JSON.stringify({ok: true}), {
          status: 200,
          headers: {'Content-Type': 'application/json; charset=utf-8'},
        });
      }

      const pickCardMedia = (
        srcMsg:
          | TelegramUpdate['message']
          | NonNullable<TelegramUpdate['message']>['reply_to_message'],
      ): {fileId: string; mediaType: 'photo' | 'animation'; size?: number; contentType?: string} | null => {
        if (!srcMsg) return null;
        if (srcMsg.animation?.file_id) {
          return {
            fileId: srcMsg.animation.file_id,
            mediaType: 'animation',
            size: srcMsg.animation.file_size,
            contentType: srcMsg.animation.mime_type || 'video/mp4',
          };
        }
        if (srcMsg.video?.file_id) {
          return {
            fileId: srcMsg.video.file_id,
            mediaType: 'animation',
            size: srcMsg.video.file_size,
            contentType: srcMsg.video.mime_type || 'video/mp4',
          };
        }
        if (Array.isArray(srcMsg.photo) && srcMsg.photo.length > 0) {
          const largest = srcMsg.photo[srcMsg.photo.length - 1];
          if (largest?.file_id) {
            return {
              fileId: largest.file_id,
              mediaType: 'photo',
              size: largest.file_size,
              contentType: 'image/jpeg',
            };
          }
        }
        if (srcMsg.document?.file_id) {
          const mime = (srcMsg.document.mime_type || '').toLowerCase();
          const fname = (srcMsg.document.file_name || '').toLowerCase();
          if (mime.startsWith('video/') || mime === 'image/gif' || /\.(mp4|gif)$/i.test(fname)) {
            return {
              fileId: srcMsg.document.file_id,
              mediaType: 'animation',
              size: srcMsg.document.file_size,
              contentType: mime || 'video/mp4',
            };
          }
          if (mime.startsWith('image/') || /\.(png|jpe?g|webp)$/i.test(fname)) {
            return {
              fileId: srcMsg.document.file_id,
              mediaType: 'photo',
              size: srcMsg.document.file_size,
              contentType: mime || 'image/png',
            };
          }
        }
        return null;
      };

      const extracted =
        pickCardMedia(msg) ||
        pickCardMedia(msg?.reply_to_message) ||
        (rawArg2.length >= 16 && /^[A-Za-z0-9_-]+$/.test(rawArg2)
          ? {fileId: rawArg2, mediaType: 'photo' as const}
          : null);

      if (!extracted) {
        await sendBotTransientPrompt(
          botToken,
          env,
          chatId,
          ctx.lang,
          {
            step: 'await_section_card',
            pendingCardSlot: slot,
            findIdAttempts: ctx.state.findIdAttempts,
          },
          ctx.link,
          `🎨 <b>Set Custom Banner:</b> <code>${escapeHtml(slot)}</code>\n<i>${escapeHtml(TELEGRAM_CARD_META[slot].title)}</i>\n\nSend a photo (<code>.png/.jpg/.webp</code>), looping <code>.gif/.mp4</code> animation, or paste a Telegram <code>file_id</code> below.\nTo restore the auto banner, send <code>/setcard ${escapeHtml(slot)} reset</code>.`,
          [
            [{text: t.btnCancel, callback_data: 'action:cancel'}],
            mainMenuButtonRow(ctx.lang),
          ],
          ctx.state,
          undefined,
          userMsgIdToDelete,
        );
        return new Response(JSON.stringify({ok: true}), {
          status: 200,
          headers: {'Content-Type': 'application/json; charset=utf-8'},
        });
      }

      if (typeof extracted.size === 'number' && extracted.size > 5 * 1024 * 1024) {
        await sendTelegramMessage(
          botToken,
          chatId,
          '⚠️ Custom card media exceeds the <b>5 MB</b> limit. Please send a smaller photo, GIF, or MP4.',
        );
        return new Response(JSON.stringify({ok: true}), {
          status: 200,
          headers: {'Content-Type': 'application/json; charset=utf-8'},
        });
      }

      await saveTelegramSectionMediaEntry(env.DB, slot, {
        source: 'custom',
        mediaType: extracted.mediaType,
        fileId: extracted.fileId,
        contentType: extracted.contentType,
        size: extracted.size,
        updatedAt: new Date().toISOString(),
      });
      await saveChatState(
        env.DB,
        chatId,
        ctx.lang,
        {findIdAttempts: ctx.state.findIdAttempts},
        ctx.link,
      );
      await renderBotCard(
        botToken,
        chatId,
        env,
        slot,
        `✅ <b>Custom banner saved:</b> <code>${escapeHtml(slot)}</code>\nType: <code>${extracted.mediaType}</code> · <i>${escapeHtml(TELEGRAM_CARD_META[slot].title)}</i>`,
      );
      return new Response(JSON.stringify({ok: true}), {
        status: 200,
        headers: {'Content-Type': 'application/json; charset=utf-8'},
      });
    }

    // Slash commands override active conversational step (unless entering a password that isn't a known bot command)
    const KNOWN_BOT_COMMANDS = new Set([
      '/start',
      '/menu',
      '/help',
      '/cancel',
      '/clean',
      '/lang',
      '/status',
      '/findid',
      '/register',
      '/enroll',
      '/tutorial',
      '/guide',
      '/verify',
      '/about',
      '/link',
      '/unlink',
      '/id',
      '/idcard',
      '/marks',
      '/tasks',
      '/notices',
      '/myclasses',
      '/pending',
      '/summary',
      '/setlogo',
      '/setsticker',
      '/setcard',
      '/cards',
      '/relax',
      '/radio',
    ]);
    const rawFirstToken = text.startsWith('/') ? text.split(/\s+/)[0].split('@')[0].toLowerCase() : '';
    const shouldHandleAsSlashCommand =
      text.startsWith('/') &&
      (ctx.state.reg?.step !== 'portal_password' || KNOWN_BOT_COMMANDS.has(rawFirstToken));

    if (shouldHandleAsSlashCommand) {
      const [rawCmd, ...args] = text.split(/\s+/);
      const cmd = rawCmd.split('@')[0].toLowerCase();
      const argText = args.join(' ').trim();

      // Strictly private Master Admin Relax & World Radio commands (silent for non-admins, hidden from public menus)
      if (cmd === '/relax' || cmd === '/radio') {
        if (!isAdminChat) {
          return new Response(JSON.stringify({ok: true}), {
            status: 200,
            headers: {'Content-Type': 'application/json; charset=utf-8'},
          });
        }
        const relaxOrigin = deps.resolvePublicSiteOrigin(env, request).replace(/\/+$/, '');
        if (cmd === '/relax') {
          const query = argText.slice(0, 120);
          if (!query) {
            const buttons: InlineButton[][] = relaxOrigin
              ? [
                  [{text: '▶ Open Relax Lounge', url: `${relaxOrigin}/?relax=1&mode=full`}],
                  mainMenuButtonRow(ctx.lang),
                ]
              : [mainMenuButtonRow(ctx.lang)];
            await sendTelegramMessage(
              botToken,
              chatId,
              [
                '✦ <b>PRIVATE RELAX LOUNGE</b>',
                '<i>Send a song or artist to hear a quick preview and launch full-length playback:</i>',
                '• <code>/relax Teddy Afro</code>',
                '• <code>/relax Hachalu Hundessa</code>',
                '• <code>/radio Ethiopia</code>',
              ].join('\n'),
              buttons,
            );
            return new Response(JSON.stringify({ok: true}), {
              status: 200,
              headers: {'Content-Type': 'application/json; charset=utf-8'},
            });
          }

          const result = await searchRelaxFullTracks(query, env, 'full');
          const topTracks = result.tracks.slice(0, 5);
          if (topTracks.length === 0) {
            await sendTelegramMessage(
              botToken,
              chatId,
              `✦ <b>No tracks found for</b> <code>${escapeHtml(query)}</code>\n<i>Try a shorter song title or artist name.</i>`,
              [mainMenuButtonRow(ctx.lang)],
            );
            return new Response(JSON.stringify({ok: true}), {
              status: 200,
              headers: {'Content-Type': 'application/json; charset=utf-8'},
            });
          }

          const lead = topTracks[0];
          if (lead.previewUrl) {
            try {
              // Permanent deliverable audio preview — NEVER auto-deleted
              await sendTelegramAudio(botToken, chatId, lead.previewUrl, {
                title: lead.title,
                performer: lead.artist,
                durationSec: 30,
                captionHtml: `🎧 <b>${escapeHtml(lead.title)}</b> — ${escapeHtml(lead.artist)}\n<i>Instant preview · Full duration: ${escapeHtml(lead.durationLabel)}</i>`,
              });
            } catch {
              // preview delivery is best-effort
            }
          }

          const lines: string[] = [
            `✦ <b>RELAX FULL-TRACK SEARCH</b> · <code>${escapeHtml(query)}</code>`,
            '',
          ];
          topTracks.forEach((tr, idx) => {
            lines.push(
              `<b>${idx + 1}.</b> ${escapeHtml(tr.title)} — <i>${escapeHtml(tr.artist)}</i> (<code>${escapeHtml(tr.durationLabel)}</code>)`,
            );
          });
          lines.push(
            '\n<blockquote><i>Tap below to listen to the full-length song in your private Relax Lounge or on YouTube Music.</i></blockquote>',
          );

          const buttons: InlineButton[][] = [];
          if (relaxOrigin) {
            buttons.push([
              {
                text: '▶ Listen Full Song',
                url: `${relaxOrigin}/?relax=1&mode=full&q=${encodeURIComponent(query)}`,
              },
            ]);
          }
          const safeYtUrl = sanitizeSafeHttpUrl(lead.youtubeMusicUrl, false);
          if (safeYtUrl) {
            buttons.push([{text: '🎵 Open on YouTube Music', url: safeYtUrl}]);
          }
          buttons.push(mainMenuButtonRow(ctx.lang));

          await sendTelegramMessage(botToken, chatId, lines.join('\n'), buttons);
          return new Response(JSON.stringify({ok: true}), {
            status: 200,
            headers: {'Content-Type': 'application/json; charset=utf-8'},
          });
        }

        // /radio <country or genre>
        const radioQuery = (argText || 'Ethiopia').slice(0, 120);
        const radioResult = await searchRelaxRadioStations(radioQuery);
        const topStations = radioResult.stations.slice(0, 6);
        if (topStations.length === 0) {
          await sendTelegramMessage(
            botToken,
            chatId,
            `✦ <b>No live 24/7 stations found for</b> <code>${escapeHtml(radioQuery)}</code>\n<i>Try Ethiopia, Oromo, Jazz, Lo-Fi, or Piano.</i>`,
            [mainMenuButtonRow(ctx.lang)],
          );
          return new Response(JSON.stringify({ok: true}), {
            status: 200,
            headers: {'Content-Type': 'application/json; charset=utf-8'},
          });
        }

        const lines: string[] = [
          `✦ <b>WORLD RADIO 24/7</b> · <code>${escapeHtml(radioQuery)}</code>`,
          '',
        ];
        topStations.forEach((st, idx) => {
          const meta = [st.country, st.bitrate ? `${st.bitrate}kbps` : st.codec]
            .filter(Boolean)
            .join(' · ');
          const safeStream = sanitizeSafeHttpUrl(st.streamUrl, true);
          const linkText = safeStream
            ? `<a href="${escapeHtml(safeStream)}">${escapeHtml(st.name)}</a>`
            : escapeHtml(st.name);
          lines.push(`<b>${idx + 1}.</b> ${linkText} — <i>${escapeHtml(meta)}</i>`);
        });
        lines.push(
          '\n<blockquote><i>Open the private Radio Lounge for continuous background playback and sleep timer.</i></blockquote>',
        );

        const buttons: InlineButton[][] = [];
        if (relaxOrigin) {
          buttons.push([
            {
              text: '▶ Open Radio Lounge',
              url: `${relaxOrigin}/?relax=1&mode=radio&q=${encodeURIComponent(radioQuery)}`,
            },
          ]);
        }
        buttons.push(mainMenuButtonRow(ctx.lang));

        await sendTelegramMessage(botToken, chatId, lines.join('\n'), buttons);
        return new Response(JSON.stringify({ok: true}), {
          status: 200,
          headers: {'Content-Type': 'application/json; charset=utf-8'},
        });
      }

      if (cmd === '/start') {
        await cleanTrackedMessages(botToken, chatId, deleteTelegramMessage, collectBotTransientIds(ctx.state));
        await cleanupDraftR2Files(env.MEDIA, ctx.state.reg);
        const deepLinkMatch = /^lang_(OM|AM|EN)$/i.exec(argText);
        if (deepLinkMatch) {
          const nextLang = normalizeTelegramLang(deepLinkMatch[1].toUpperCase());
          const updatedLink = await saveChatState(
            env.DB,
            chatId,
            nextLang,
            {findIdAttempts: ctx.state.findIdAttempts},
            ctx.link,
            true,
          );
          const nt = LABELS[nextLang];
          await renderBotCard(
            botToken,
            chatId,
            env,
            'menu',
            `${nt.langSaved}\n\n${nt.schoolTitle}\n${nt.welcomeIntro}`,
            buildMainMenuKeyboard(nextLang, publicOrigin, updatedLink, isAdminChat),
            undefined,
            {allowLongSplit: true},
          );
        } else {
          const startCard = await renderBotCard(
            botToken,
            chatId,
            env,
            'welcome',
            TRILINGUAL_START_PROMPT,
            TRILINGUAL_LANG_BUTTONS,
          );
          if (startCard.ok && startCard.messageId) {
            await saveChatState(
              env.DB,
              chatId,
              ctx.lang,
              {
                step: 'await_lang_pick',
                findIdAttempts: ctx.state.findIdAttempts,
                activeWizardMessageId: startCard.messageId,
                lastPromptMessageId: startCard.messageId,
                transientPromptIds: [startCard.messageId],
              },
              ctx.link,
            );
          } else {
            await sendWelcomeStickerMedia(botToken, chatId, env).catch(() => {});
            await sendBotTransientPrompt(
              botToken,
              env,
              chatId,
              ctx.lang,
              {step: 'await_lang_pick', findIdAttempts: ctx.state.findIdAttempts},
              ctx.link,
              TRILINGUAL_START_PROMPT,
              TRILINGUAL_LANG_BUTTONS,
            );
          }
        }
      } else if (cmd === '/menu' || cmd === '/help') {
        await cleanTrackedMessages(botToken, chatId, deleteTelegramMessage, collectBotTransientIds(ctx.state));
        await cleanupDraftR2Files(env.MEDIA, ctx.state.reg);
        await saveChatState(
          env.DB,
          chatId,
          ctx.lang,
          {findIdAttempts: ctx.state.findIdAttempts},
          ctx.link,
        );
        await renderBotCard(
          botToken,
          chatId,
          env,
          'menu',
          `${t.schoolTitle}\n${t.welcomeIntro}`,
          buildMainMenuKeyboard(ctx.lang, publicOrigin, ctx.link, isAdminChat),
          undefined,
          {allowLongSplit: true},
        );
      } else if (cmd === '/clean') {
        await cleanTrackedMessages(botToken, chatId, deleteTelegramMessage, [
          ...collectBotTransientIds(ctx.state),
          userMsgIdToDelete,
        ]);
        if (ctx.state.reg) {
          ctx.state.reg.activeWizardMessageId = undefined;
          ctx.state.reg.lastPromptMessageId = undefined;
          ctx.state.reg.transientPromptIds = undefined;
        }
        await saveChatState(
          env.DB,
          chatId,
          ctx.lang,
          {
            ...ctx.state,
            activeWizardMessageId: undefined,
            lastPromptMessageId: undefined,
            transientPromptIds: undefined,
          },
          ctx.link,
        );
        await sendTelegramMessage(botToken, chatId, t.cleanedMsg, [mainMenuButtonRow(ctx.lang)]);
      } else if (cmd === '/cancel') {
        await cleanTrackedMessages(botToken, chatId, deleteTelegramMessage, [userMsgIdToDelete]);
        await cleanupDraftR2Files(env.MEDIA, ctx.state.reg);
        await saveChatState(
          env.DB,
          chatId,
          ctx.lang,
          {findIdAttempts: ctx.state.findIdAttempts},
          ctx.link,
        );
        await restoreMainMenuInPlace(
          botToken,
          env,
          chatId,
          ctx.lang,
          publicOrigin,
          ctx.link,
          isAdminChat,
          ctx.state.activeWizardMessageId ?? ctx.state.lastPromptMessageId,
          t.cancelled,
        );
      } else if (cmd === '/lang') {
        if (argText) {
          const nextLang = normalizeTelegramLang(argText);
          await cleanTrackedMessages(botToken, chatId, deleteTelegramMessage, [
            ...collectBotTransientIds(ctx.state),
            userMsgIdToDelete,
          ]);
          if (ctx.state.reg) {
            ctx.state.reg.activeWizardMessageId = undefined;
            ctx.state.reg.lastPromptMessageId = undefined;
            ctx.state.reg.transientPromptIds = undefined;
          }
          await saveChatState(
            env.DB,
            chatId,
            nextLang,
            {findIdAttempts: ctx.state.findIdAttempts, ...(ctx.state.reg ? {reg: ctx.state.reg} : {})},
            ctx.link,
            true,
          );
          await sendTelegramMessage(botToken, chatId, LABELS[nextLang].langSaved, [
            mainMenuButtonRow(nextLang),
          ]);
        } else {
          await sendBotTransientPrompt(
            botToken,
            env,
            chatId,
            ctx.lang,
            {
              step: 'await_lang_pick',
              findIdAttempts: ctx.state.findIdAttempts,
              ...(ctx.state.reg ? {reg: ctx.state.reg} : {}),
            },
            ctx.link,
            t.langChoosePrompt,
            [
              ...TRILINGUAL_LANG_BUTTONS,
              [{text: t.btnCancel, callback_data: 'action:cancel'}],
            ],
            ctx.state,
            undefined,
            userMsgIdToDelete,
          );
        }
      } else if (cmd === '/status') {
        await cleanupDraftR2Files(env.MEDIA, ctx.state.reg);
        if (argText) {
          const done = await sendApplicationStatusResult(
            botToken,
            chatId,
            ctx.lang,
            env,
            argText,
            ctx.state,
            ctx.link,
            userMsgIdToDelete,
          );
          if (done) {
            await saveChatState(
              env.DB,
              chatId,
              ctx.lang,
              {findIdAttempts: ctx.state.findIdAttempts},
              ctx.link,
            );
          }
        } else {
          await sendBotTransientPrompt(
            botToken,
            env,
            chatId,
            ctx.lang,
            {step: 'await_status_code', findIdAttempts: ctx.state.findIdAttempts},
            ctx.link,
            t.askAppCode,
            [
              [{text: t.btnCancel, callback_data: 'action:cancel'}],
              mainMenuButtonRow(ctx.lang),
            ],
            ctx.state,
            undefined,
            userMsgIdToDelete,
          );
        }
      } else if (cmd === '/findid') {
        await cleanupDraftR2Files(env.MEDIA, ctx.state.reg);
        await sendBotTransientPrompt(
          botToken,
          env,
          chatId,
          ctx.lang,
          {step: 'findid_name', findIdAttempts: ctx.state.findIdAttempts},
          ctx.link,
          t.findIdStart,
          [
            [{text: t.btnCancel, callback_data: 'action:cancel'}],
            mainMenuButtonRow(ctx.lang),
          ],
          ctx.state,
          undefined,
          userMsgIdToDelete,
        );
      } else if (cmd === '/register' || cmd === '/enroll') {
        await cleanTrackedMessages(botToken, chatId, deleteTelegramMessage, [
          ...collectBotTransientIds(ctx.state),
          userMsgIdToDelete,
        ]);
        await cleanupDraftR2Files(env.MEDIA, ctx.state.reg);
        const {wizardDeps, persistDraft} = buildWizardHandlers(
          env,
          deps,
          chatId,
          ctx.lang,
          ctx.state.findIdAttempts,
          ctx.link,
        );
        await startRegistrationWizard(botToken, chatId, ctx.lang, env, wizardDeps, persistDraft);
      } else if (
        cmd === '/tutorial' ||
        cmd === '/guide' ||
        cmd === '/verify' ||
        cmd === '/about'
      ) {
        if (userMsgIdToDelete) {
          await cleanTrackedMessages(botToken, chatId, deleteTelegramMessage, [
            ...collectBotTransientIds(ctx.state),
            userMsgIdToDelete,
          ]);
        }
        const buttons: InlineButton[][] = [];
        const isTutorialCmd = cmd === '/tutorial' || cmd === '/guide';
        let videoMessageId: number | undefined;
        if (isTutorialCmd) {
          buttons.push([{text: t.btnWatchTutorialVideo, callback_data: 'menu:tutorial_video'}]);
          buttons.push(
            ctx.state.reg
              ? [{text: t.btnResumeReg, callback_data: 'reg:resume'}]
              : [{text: t.btnEnrollOnline, callback_data: 'reg:start'}],
          );
          if (publicOrigin) buttons.push([{text: '🌐 Web Guide', url: `${publicOrigin}/?guide=1`}]);
        } else if (publicOrigin) {
          if (cmd === '/verify') buttons.push([{text: t.btnVerify, url: `${publicOrigin}/?verify=1`}]);
          if (cmd === '/about') buttons.push([{text: t.btnAbout, url: `${publicOrigin}/?about=1`}]);
        }
        buttons.push(mainMenuButtonRow(ctx.lang));
        const rendered = await renderBotCard(
          botToken,
          chatId,
          env,
          isTutorialCmd ? 'guide' : 'about',
          t.guideMsg,
          buttons,
          undefined,
          {allowLongSplit: true},
        );
        if (isTutorialCmd) {
          const videoRes = await sendGuidePreviewMedia(botToken, chatId, ctx.lang, env, [
            [
              ctx.state.reg
                ? {text: t.btnResumeReg, callback_data: 'reg:resume'}
                : {text: t.btnEnrollOnline, callback_data: 'reg:start'},
              ...mainMenuButtonRow(ctx.lang),
            ],
          ]).catch(() => ({ok: false}));
          if (videoRes && 'messageId' in videoRes) {
            videoMessageId = videoRes.messageId;
          }
          const transientIds = [
            rendered.messageId,
            rendered.secondaryMessageId,
            videoMessageId,
          ].filter((id): id is number => typeof id === 'number' && id > 0);
          if (transientIds.length > 0) {
            await saveChatState(
              env.DB,
              chatId,
              ctx.lang,
              {
                findIdAttempts: ctx.state.findIdAttempts,
                ...(ctx.state.reg ? {reg: ctx.state.reg} : {}),
                ...(rendered.messageId ? {activeWizardMessageId: rendered.messageId, lastPromptMessageId: rendered.messageId} : {}),
                transientPromptIds: transientIds,
              },
              ctx.link,
            );
          }
        }
      } else if (cmd === '/link') {
        await cleanupDraftR2Files(env.MEDIA, ctx.state.reg);
        if (argText) {
          await sendBotTransientPrompt(
            botToken,
            env,
            chatId,
            ctx.lang,
            {
              step: 'link_password',
              pendingLinkIdentifier: argText,
              findIdAttempts: ctx.state.findIdAttempts,
            },
            ctx.link,
            t.linkPromptPassword,
            [
              [{text: t.btnCancel, callback_data: 'action:cancel'}],
              mainMenuButtonRow(ctx.lang),
            ],
            ctx.state,
            undefined,
            userMsgIdToDelete,
          );
        } else {
          await sendBotTransientPrompt(
            botToken,
            env,
            chatId,
            ctx.lang,
            {step: 'link_id', findIdAttempts: ctx.state.findIdAttempts},
            ctx.link,
            t.linkPromptId,
            [
              [{text: t.btnCancel, callback_data: 'action:cancel'}],
              mainMenuButtonRow(ctx.lang),
            ],
            ctx.state,
            undefined,
            userMsgIdToDelete,
          );
        }
      } else if (cmd === '/unlink') {
        await cleanTrackedMessages(botToken, chatId, deleteTelegramMessage, collectBotTransientIds(ctx.state));
        await cleanupDraftR2Files(env.MEDIA, ctx.state.reg);
        await env.DB.prepare(`DELETE FROM telegram_links WHERE chat_id = ?`).bind(chatId).run();
        await saveChatState(
          env.DB,
          chatId,
          ctx.lang,
          {findIdAttempts: ctx.state.findIdAttempts},
          null,
        );
        await sendTelegramMessage(botToken, chatId, t.unlinked, [mainMenuButtonRow(ctx.lang)]);
      } else if (cmd === '/idcard' || cmd === '/id') {
        if (isVerifiedStudentLink(ctx.link)) {
          await sendStudentIdCardPdf(botToken, chatId, ctx.lang, env, ctx.link!, publicOrigin);
        } else {
          await sendTelegramMessage(botToken, chatId, t.notLinkedStudent, [mainMenuButtonRow(ctx.lang)]);
        }
      } else if (cmd === '/marks') {
        if (isVerifiedStudentLink(ctx.link)) {
          await sendStudentMarks(botToken, chatId, ctx.lang, env, ctx.link!.linked_record_id);
        } else {
          await sendTelegramMessage(botToken, chatId, t.notLinkedStudent, [mainMenuButtonRow(ctx.lang)]);
        }
      } else if (cmd === '/tasks') {
        if (isVerifiedStudentLink(ctx.link)) {
          await sendStudentTasks(
            botToken,
            chatId,
            ctx.lang,
            env,
            ctx.link!.section_id,
            ctx.link!.linked_record_id,
          );
        } else {
          await sendTelegramMessage(botToken, chatId, t.notLinkedStudent, [mainMenuButtonRow(ctx.lang)]);
        }
      } else if (cmd === '/notices') {
        if (isVerifiedStudentLink(ctx.link)) {
          await sendStudentNotices(
            botToken,
            chatId,
            ctx.lang,
            env,
            ctx.link!.linked_record_id,
            ctx.link!.section_id,
          );
        } else {
          await sendTelegramMessage(botToken, chatId, t.notLinkedStudent, [mainMenuButtonRow(ctx.lang)]);
        }
      } else if (cmd === '/myclasses') {
        if (isVerifiedTeacherLink(ctx.link)) {
          await sendTeacherClasses(botToken, chatId, ctx.lang, env, ctx.link!.linked_record_id);
        } else {
          await sendTelegramMessage(botToken, chatId, t.notLinkedTeacher, [mainMenuButtonRow(ctx.lang)]);
        }
      } else if (cmd === '/pending') {
        if (isAdminChat || isVerifiedAdminLink(ctx.link)) {
          await sendAdminPendingApprovals(botToken, chatId, ctx.lang, env, publicOrigin);
        } else {
          await sendTelegramMessage(botToken, chatId, t.adminOnly, [mainMenuButtonRow(ctx.lang)]);
        }
      } else if (cmd === '/summary') {
        if (isAdminChat || isVerifiedAdminLink(ctx.link)) {
          await sendAdminSummary(botToken, chatId, ctx.lang, env, publicOrigin);
        } else {
          await sendTelegramMessage(botToken, chatId, t.adminOnly, [mainMenuButtonRow(ctx.lang)]);
        }
      } else {
        await renderBotCard(
          botToken,
          chatId,
          env,
          'menu',
          `${t.schoolTitle}\n${t.welcomeIntro}`,
          buildMainMenuKeyboard(ctx.lang, publicOrigin, ctx.link, isAdminChat),
          undefined,
          {allowLongSplit: true},
        );
      }

      return new Response(JSON.stringify({ok: true}), {
        status: 200,
        headers: {'Content-Type': 'application/json; charset=utf-8'},
      });
    }

    if (ctx.state.reg) {
      const {wizardDeps, persistDraft} = buildWizardHandlers(
        env,
        deps,
        chatId,
        ctx.lang,
        ctx.state.findIdAttempts,
        ctx.link,
      );
      await handleRegistrationMessage(
        {
          message_id: msg?.message_id,
          text,
          photo: msg?.photo,
          document: msg?.document,
          sticker: msg?.sticker,
          voice: msg?.voice,
          audio: msg?.audio,
          video: msg?.video,
          video_note: msg?.video_note,
          animation: msg?.animation,
        },
        botToken,
        chatId,
        ctx.lang,
        ctx.state.reg,
        env,
        wizardDeps,
        persistDraft,
        isPrivateChat,
      );
      return new Response(JSON.stringify({ok: true}), {
        status: 200,
        headers: {'Content-Type': 'application/json; charset=utf-8'},
      });
    }

    if (ctx.state.step === 'await_celebration_sticker' && isAdminChat) {
      const stickerDoc = msg?.document;
      const stickerDocMime = (stickerDoc?.mime_type || '').toLowerCase();
      const stickerDocName = (stickerDoc?.file_name || '').toLowerCase();
      const isStickerDoc =
        Boolean(stickerDoc?.file_id) &&
        (stickerDocMime === 'image/webp' ||
          stickerDocMime === 'application/x-tgsticker' ||
          /\.(webp|tgs)$/i.test(stickerDocName));
      const trimmedId = text.trim();
      const isDirectMedia = Boolean(msg?.sticker?.file_id || isStickerDoc);
      const extractedStickerId =
        msg?.sticker?.file_id ||
        (isStickerDoc ? stickerDoc?.file_id : undefined) ||
        (trimmedId.length >= 16 && /^[A-Za-z0-9_-]+$/.test(trimmedId) ? trimmedId : undefined);
      const extractedStickerSize =
        msg?.sticker?.file_size ?? (isStickerDoc ? stickerDoc?.file_size : undefined);

      if (!extractedStickerId) {
        await sendBotTransientPrompt(
          botToken,
          env,
          chatId,
          ctx.lang,
          {
            step: 'await_celebration_sticker',
            findIdAttempts: ctx.state.findIdAttempts,
          },
          ctx.link,
          '⚠️ Please send a valid Telegram sticker (<code>.webp</code> or <code>.tgs</code>) or paste a sticker <code>file_id</code>.',
          [
            [{text: t.btnCancel, callback_data: 'action:cancel'}],
            mainMenuButtonRow(ctx.lang),
          ],
          ctx.state,
          undefined,
          userMsgIdToDelete,
        );
        return new Response(JSON.stringify({ok: true}), {
          status: 200,
          headers: {'Content-Type': 'application/json; charset=utf-8'},
        });
      }

      if (typeof extractedStickerSize === 'number' && extractedStickerSize > 2 * 1024 * 1024) {
        await sendBotTransientPrompt(
          botToken,
          env,
          chatId,
          ctx.lang,
          {
            step: 'await_celebration_sticker',
            findIdAttempts: ctx.state.findIdAttempts,
          },
          ctx.link,
          '⚠️ Celebration sticker exceeds the <b>2 MB</b> limit. Please send a smaller <code>.webp</code> or <code>.tgs</code> sticker.',
          [
            [{text: t.btnCancel, callback_data: 'action:cancel'}],
            mainMenuButtonRow(ctx.lang),
          ],
          ctx.state,
          undefined,
          userMsgIdToDelete,
        );
        return new Response(JSON.stringify({ok: true}), {
          status: 200,
          headers: {'Content-Type': 'application/json; charset=utf-8'},
        });
      }

      // Safe Download-Before-Delete: download sticker bytes to R2 BEFORE deleting user's message
      let uploadedR2Key: string | undefined;
      if (isDirectMedia) {
        const dl = await downloadTelegramFileToR2(
          botToken,
          env,
          extractedStickerId,
          'branding/celebration-sticker',
          {
            maxBytes: 2 * 1024 * 1024,
            fallbackContentType:
              stickerDocMime || (stickerDocName.endsWith('.tgs') ? 'application/x-tgsticker' : 'image/webp'),
            kind: 'celebration-sticker',
          },
        );
        if (dl.ok) {
          uploadedR2Key = dl.r2Key;
        }
      }

      await saveLogoAnimationConfigToD1(env.DB, {
        celebrationStickerId: extractedStickerId,
        ...(uploadedR2Key ? {celebrationStickerR2Key: uploadedR2Key} : {}),
      });
      await saveChatState(
        env.DB,
        chatId,
        ctx.lang,
        {findIdAttempts: ctx.state.findIdAttempts},
        ctx.link,
      );
      await cleanTrackedMessages(botToken, chatId, deleteTelegramMessage, [
        ...collectBotTransientIds(ctx.state),
        userMsgIdToDelete,
      ]);

      const previewRes = await sendTelegramSticker(botToken, chatId, extractedStickerId);
      if (previewRes.ok && previewRes.fileId && previewRes.fileId !== extractedStickerId) {
        await saveLogoAnimationConfigToD1(env.DB, {
          celebrationStickerId: previewRes.fileId,
        }).catch(() => {});
      }

      const finalStickerId = previewRes.fileId || extractedStickerId;
      await sendTelegramMessage(
        botToken,
        chatId,
        `✅ <b>Celebration sticker saved!</b>\nTelegram <code>file_id</code> cached in D1:\n<code>${escapeHtml(
          finalStickerId,
        )}</code>\n\n<blockquote>This sticker will play automatically alongside Online Registration receipts, portal link confirmations, and Approved status alerts.</blockquote>`,
        [mainMenuButtonRow(ctx.lang)],
      );
      return new Response(JSON.stringify({ok: true}), {
        status: 200,
        headers: {'Content-Type': 'application/json; charset=utf-8'},
      });
    }

    if (ctx.state.step === 'await_section_card' && isAdminChat && ctx.state.pendingCardSlot) {
      const slot = ctx.state.pendingCardSlot;
      const trimmedId = text.trim();
      let isDirectMedia = false;
      let extracted: {
        fileId: string;
        mediaType: 'photo' | 'animation';
        size?: number;
        contentType?: string;
      } | null = null;

      if (msg?.animation?.file_id) {
        isDirectMedia = true;
        extracted = {
          fileId: msg.animation.file_id,
          mediaType: 'animation',
          size: msg.animation.file_size,
          contentType: msg.animation.mime_type || 'video/mp4',
        };
      } else if (msg?.video?.file_id) {
        isDirectMedia = true;
        extracted = {
          fileId: msg.video.file_id,
          mediaType: 'animation',
          size: msg.video.file_size,
          contentType: msg.video.mime_type || 'video/mp4',
        };
      } else if (Array.isArray(msg?.photo) && msg.photo.length > 0) {
        const largest = msg.photo[msg.photo.length - 1];
        if (largest?.file_id) {
          isDirectMedia = true;
          extracted = {
            fileId: largest.file_id,
            mediaType: 'photo',
            size: largest.file_size,
            contentType: 'image/jpeg',
          };
        }
      } else if (msg?.document?.file_id) {
        const mime = (msg.document.mime_type || '').toLowerCase();
        const fname = (msg.document.file_name || '').toLowerCase();
        if (mime.startsWith('video/') || mime === 'image/gif' || /\.(mp4|gif)$/i.test(fname)) {
          isDirectMedia = true;
          extracted = {
            fileId: msg.document.file_id,
            mediaType: 'animation',
            size: msg.document.file_size,
            contentType: mime || 'video/mp4',
          };
        } else if (mime.startsWith('image/') || /\.(png|jpe?g|webp)$/i.test(fname)) {
          isDirectMedia = true;
          extracted = {
            fileId: msg.document.file_id,
            mediaType: 'photo',
            size: msg.document.file_size,
            contentType: mime || 'image/png',
          };
        }
      } else if (trimmedId.length >= 16 && /^[A-Za-z0-9_-]+$/.test(trimmedId)) {
        extracted = {fileId: trimmedId, mediaType: 'photo'};
      }

      if (!extracted) {
        await sendBotTransientPrompt(
          botToken,
          env,
          chatId,
          ctx.lang,
          {
            step: 'await_section_card',
            pendingCardSlot: slot,
            findIdAttempts: ctx.state.findIdAttempts,
          },
          ctx.link,
          `⚠️ Please send a photo (<code>.png/.jpg/.webp</code>), looping <code>.gif/.mp4</code>, or a Telegram <code>file_id</code> for <code>${escapeHtml(slot)}</code>.`,
          [
            [{text: t.btnCancel, callback_data: 'action:cancel'}],
            mainMenuButtonRow(ctx.lang),
          ],
          ctx.state,
          undefined,
          userMsgIdToDelete,
        );
        return new Response(JSON.stringify({ok: true}), {
          status: 200,
          headers: {'Content-Type': 'application/json; charset=utf-8'},
        });
      }

      if (typeof extracted.size === 'number' && extracted.size > 5 * 1024 * 1024) {
        await sendBotTransientPrompt(
          botToken,
          env,
          chatId,
          ctx.lang,
          {
            step: 'await_section_card',
            pendingCardSlot: slot,
            findIdAttempts: ctx.state.findIdAttempts,
          },
          ctx.link,
          `⚠️ Media exceeds the <b>5 MB</b> limit. Please send a smaller photo, GIF, or MP4 for <code>${escapeHtml(slot)}</code>.`,
          [
            [{text: t.btnCancel, callback_data: 'action:cancel'}],
            mainMenuButtonRow(ctx.lang),
          ],
          ctx.state,
          undefined,
          userMsgIdToDelete,
        );
        return new Response(JSON.stringify({ok: true}), {
          status: 200,
          headers: {'Content-Type': 'application/json; charset=utf-8'},
        });
      }

      // Safe Download-Before-Delete: download card bytes to R2 BEFORE deleting user's message
      let uploadedR2Key: string | undefined;
      let uploadedContentType = extracted.contentType;
      let uploadedSize = extracted.size;
      if (isDirectMedia) {
        const dl = await downloadTelegramFileToR2(
          botToken,
          env,
          extracted.fileId,
          `branding/telegram-custom/${slot}`,
          {
            maxBytes: 5 * 1024 * 1024,
            fallbackContentType:
              extracted.contentType || (extracted.mediaType === 'animation' ? 'video/mp4' : 'image/png'),
            kind: `telegram-card:${slot}`,
          },
        );
        if (dl.ok) {
          uploadedR2Key = dl.r2Key;
          uploadedContentType = dl.contentType;
          uploadedSize = dl.size;
        }
      }

      await saveTelegramSectionMediaEntry(env.DB, slot, {
        source: 'custom',
        mediaType: extracted.mediaType,
        fileId: extracted.fileId,
        ...(uploadedR2Key ? {r2Key: uploadedR2Key} : {}),
        contentType: uploadedContentType,
        size: uploadedSize,
        updatedAt: new Date().toISOString(),
      });
      await saveChatState(
        env.DB,
        chatId,
        ctx.lang,
        {findIdAttempts: ctx.state.findIdAttempts},
        ctx.link,
      );
      await cleanTrackedMessages(botToken, chatId, deleteTelegramMessage, [
        ...collectBotTransientIds(ctx.state),
        userMsgIdToDelete,
      ]);
      await renderBotCard(
        botToken,
        chatId,
        env,
        slot,
        `✅ <b>Custom banner saved:</b> <code>${escapeHtml(slot)}</code>\nType: <code>${extracted.mediaType}</code> · <i>${escapeHtml(TELEGRAM_CARD_META[slot].title)}</i>`,
        [mainMenuButtonRow(ctx.lang)],
      );
      return new Response(JSON.stringify({ok: true}), {
        status: 200,
        headers: {'Content-Type': 'application/json; charset=utf-8'},
      });
    }

    if (!text && !hasMedia && hasUnsupportedMedia) {
      return new Response(JSON.stringify({ok: true}), {
        status: 200,
        headers: {'Content-Type': 'application/json; charset=utf-8'},
      });
    }

    // Conversational multi-step continuation
    if (ctx.state.step === 'await_status_code') {
      const done = await sendApplicationStatusResult(
        botToken,
        chatId,
        ctx.lang,
        env,
        text,
        ctx.state,
        ctx.link,
        userMsgIdToDelete,
      );
      if (done) {
        await saveChatState(
          env.DB,
          chatId,
          ctx.lang,
          {findIdAttempts: ctx.state.findIdAttempts},
          ctx.link,
        );
      }
    } else if (ctx.state.step === 'findid_name') {
      await sendBotTransientPrompt(
        botToken,
        env,
        chatId,
        ctx.lang,
        {
          step: 'findid_dob',
          pendingFullName: text.slice(0, 120),
          findIdAttempts: ctx.state.findIdAttempts,
        },
        ctx.link,
        t.findIdAskDob,
        [
          [{text: t.btnCancel, callback_data: 'action:cancel'}],
          mainMenuButtonRow(ctx.lang),
        ],
        ctx.state,
        undefined,
        userMsgIdToDelete,
      );
    } else if (ctx.state.step === 'findid_dob') {
      const cleanedDob = text.trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanedDob)) {
        await sendBotTransientPrompt(
          botToken,
          env,
          chatId,
          ctx.lang,
          {
            step: 'findid_dob',
            pendingFullName: ctx.state.pendingFullName,
            findIdAttempts: ctx.state.findIdAttempts,
          },
          ctx.link,
          t.findIdInvalidDob,
          [
            [{text: t.btnCancel, callback_data: 'action:cancel'}],
            mainMenuButtonRow(ctx.lang),
          ],
          ctx.state,
          undefined,
          userMsgIdToDelete,
        );
      } else {
        await sendBotTransientPrompt(
          botToken,
          env,
          chatId,
          ctx.lang,
          {
            step: 'findid_phone',
            pendingFullName: ctx.state.pendingFullName,
            pendingDob: cleanedDob,
            findIdAttempts: ctx.state.findIdAttempts,
          },
          ctx.link,
          t.findIdAskPhone,
          [
            [{text: t.btnCancel, callback_data: 'action:cancel'}],
            mainMenuButtonRow(ctx.lang),
          ],
          ctx.state,
          undefined,
          userMsgIdToDelete,
        );
      }
    } else if (ctx.state.step === 'findid_phone') {
      if (userMsgIdToDelete) {
        await cleanTrackedMessages(botToken, chatId, deleteTelegramMessage, [userMsgIdToDelete]);
      }
      await handleFindIdFinalCheck(
        botToken,
        chatId,
        ctx.lang,
        env,
        deps,
        ctx.state,
        text,
        ctx.link,
      );
    } else if (ctx.state.step === 'link_id') {
      await sendBotTransientPrompt(
        botToken,
        env,
        chatId,
        ctx.lang,
        {
          step: 'link_password',
          pendingLinkRoleHint: ctx.state.pendingLinkRoleHint,
          pendingLinkIdentifier: text.slice(0, 80),
          findIdAttempts: ctx.state.findIdAttempts,
        },
        ctx.link,
        t.linkPromptPassword,
        [
          [{text: t.btnCancel, callback_data: 'action:cancel'}],
          mainMenuButtonRow(ctx.lang),
        ],
        ctx.state,
        undefined,
        userMsgIdToDelete,
      );
    } else if (ctx.state.step === 'link_password') {
      if (userMsgIdToDelete) {
        await cleanTrackedMessages(botToken, chatId, deleteTelegramMessage, [userMsgIdToDelete]);
      }
      await handleLinkPasswordAttempt(
        botToken,
        chatId,
        ctx.lang,
        env,
        deps,
        ctx.state.pendingLinkIdentifier || '',
        text,
        ctx.link,
        ctx.state.activeWizardMessageId,
      );
    } else if (
      ctx.state.step === 'teacher_note_text' &&
      isVerifiedTeacherLink(ctx.link) &&
      ctx.state.pendingNoteSectionId
    ) {
      const sectionId = ctx.state.pendingNoteSectionId;
      const bodyText = text.trim().slice(0, 1200);
      if (!bodyText) {
        await editOrSendWithKeyboard(
          botToken,
          chatId,
          '⚠️ Please send a non-empty class note message.',
          [mainMenuButtonRow(ctx.lang)],
          ctx.state.activeWizardMessageId,
        );
      } else {
        const nowIso = new Date().toISOString();
        const matId = `TNOTE-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const teacherRec = await env.DB.prepare(
          `SELECT payload_json FROM sync_records WHERE collection = 'teachers' AND record_id = ? AND deleted_at IS NULL`,
        )
          .bind(ctx.link!.linked_record_id)
          .first<{payload_json: string}>();
        const tObj = safeParseJson<{fullName?: unknown}>(teacherRec?.payload_json || '{}', {});
        const authorName =
          typeof tObj.fullName === 'string' && tObj.fullName.trim()
            ? tObj.fullName.trim()
            : ctx.link!.linked_record_id || 'Teacher';
        const title = bodyText.split('\n')[0].slice(0, 80);

        await env.DB.prepare(
          `INSERT INTO section_materials (
            material_id, batch_id, section_id, subject_id,
            author_account_id, author_name, author_role, category,
            title, body_text, due_date_ec, due_date_gc,
            attachment_r2_key, attachment_name, attachment_mime,
            created_at, updated_at, deleted_at, purge_at
          ) VALUES (?, ?, ?, NULL, ?, ?, 'Teacher', 'NOTICE', ?, ?, NULL, NULL, NULL, NULL, NULL, ?, ?, NULL, NULL)`,
        )
          .bind(
            matId,
            matId,
            sectionId,
            ctx.link!.linked_record_id,
            authorName,
            title,
            bodyText,
            nowIso,
            nowIso,
          )
          .run();

        await pushSectionMaterialTelegramAlerts(env, {
          sectionIds: [sectionId],
          category: 'NOTICE',
          title,
          authorName,
        }).catch(() => {});

        await saveChatState(
          env.DB,
          chatId,
          ctx.lang,
          {findIdAttempts: ctx.state.findIdAttempts},
          ctx.link,
        );
        await editOrSendWithKeyboard(
          botToken,
          chatId,
          `✅ <b>Class Note Sent!</b>\n\nPosted to section <code>${escapeHtml(sectionId)}</code> and alerted linked students.`,
          buildMainMenuKeyboard(ctx.lang, publicOrigin, ctx.link, isAdminChat),
          ctx.state.activeWizardMessageId,
        );
      }
    } else if (ctx.state.step === 'await_lang_pick') {
      await sendBotTransientPrompt(
        botToken,
        env,
        chatId,
        ctx.lang,
        {
          step: 'await_lang_pick',
          findIdAttempts: ctx.state.findIdAttempts,
          ...(ctx.state.reg ? {reg: ctx.state.reg} : {}),
        },
        ctx.link,
        TRILINGUAL_START_PROMPT,
        TRILINGUAL_LANG_BUTTONS,
        ctx.state,
        undefined,
        userMsgIdToDelete,
      );
    } else {
      await renderBotCard(
        botToken,
        chatId,
        env,
        'menu',
        `${t.schoolTitle}\n${t.welcomeIntro}`,
        buildMainMenuKeyboard(ctx.lang, publicOrigin, ctx.link, isAdminChat),
        undefined,
        {allowLongSplit: true},
      );
    }
  } catch {
    // Always return HTTP 200 for handled updates to prevent Telegram retry loops
  }

  return new Response(JSON.stringify({ok: true}), {
    status: 200,
    headers: {'Content-Type': 'application/json; charset=utf-8'},
  });
}

export async function pushAdminNewEnrollmentAlert(
  env: TelegramBotEnv,
  deps: TelegramBotDeps,
  params: {
    applicationCode: string;
    studentType: string;
    newAdmissionSubtype?: string | null;
    grade: number;
    request?: Request;
  },
): Promise<void> {
  const botToken = env.TELEGRAM_BOT_TOKEN?.trim() || '';
  const adminChat = env.TELEGRAM_ADMIN_CHAT_ID?.trim() || '';
  if (!botToken || !adminChat) return;

  const publicOrigin = deps.resolvePublicSiteOrigin(env, params.request);
  const category = formatCategoryBadge(params.studentType, params.newAdmissionSubtype);
  const text = [
    `📝 <b>New Online Application</b>`,
    '────────────────────',
    `🆔 <b>Code:</b> <code>${escapeHtml(params.applicationCode)}</code>`,
    `🏷️ <b>Category:</b> ${escapeHtml(category)}`,
    `🎓 <b>Requested Grade:</b> Grade ${escapeHtml(params.grade)}`,
  ].join('\n');

  const buttons: InlineButton[][] = publicOrigin
    ? [[{text: 'Open Admin Dashboard', url: `${publicOrigin}/`}]]
    : [];
  await sendTelegramMessage(botToken, adminChat, text, buttons);
}

export async function pushAdminCbePaymentSmsAlert(
  env: TelegramBotEnv,
  params: {
    txRef: string;
    amountEtb: number;
    matchedApplicationCode?: string | null;
  },
): Promise<void> {
  const botToken = env.TELEGRAM_BOT_TOKEN?.trim() || '';
  const adminChat = env.TELEGRAM_ADMIN_CHAT_ID?.trim() || '';
  if (!botToken || !adminChat) return;

  const lines = [
    `🏦 <b>Verified CBE School Account Credit</b>`,
    '────────────────────',
    `🧾 <b>Ref:</b> <code>${escapeHtml(params.txRef)}</code>`,
    `💰 <b>Amount:</b> <b>${escapeHtml(params.amountEtb.toFixed(2))} ETB</b>`,
  ];
  if (params.matchedApplicationCode) {
    lines.push(`🆔 <b>Matched App:</b> <code>${escapeHtml(params.matchedApplicationCode)}</code>`);
  }
  await sendTelegramMessage(botToken, adminChat, lines.join('\n'));
}

export async function pushSectionMaterialTelegramAlerts(
  env: TelegramBotEnv,
  params: {
    sectionIds: string[];
    category: string;
    title: string;
    authorName: string;
    dueDateEc?: string | null;
  },
): Promise<void> {
  const botToken = env.TELEGRAM_BOT_TOKEN?.trim() || '';
  if (!botToken || params.sectionIds.length === 0) return;

  await ensureTelegramTables(env.DB);
  const placeholders = params.sectionIds.map(() => '?').join(', ');
  const linked = await env.DB.prepare(
    `SELECT chat_id, preferred_lang
     FROM telegram_links
     WHERE role = 'STUDENT'
       AND linked_record_id != 'DRAFT'
       AND linked_record_id NOT LIKE 'APP-%'
       AND section_id IN (${placeholders})`,
  )
    .bind(...params.sectionIds)
    .all<{chat_id: string; preferred_lang: string}>();

  const headerMap: Record<TelegramLang, string> = {
    OM: '📚 Hojiin / Beeksisni Haaraan Kutaa Keessaniif Ergame',
    AM: '📚 አዲስ የክፍል ትምህርት / ማስታወቂያ ተልኳል',
    EN: '📚 New Section Material Posted',
  };

  for (const row of linked.results || []) {
    const lang = normalizeTelegramLang(row.preferred_lang);
    const lines = [
      `<b>${headerMap[lang]}</b>`,
      '────────────────────',
      `📌 <b>${escapeHtml(params.title)}</b> [<code>${escapeHtml(params.category.replace('_', ' '))}</code>]`,
      `👩‍🏫 <b>Teacher:</b> ${escapeHtml(params.authorName)}`,
    ];
    if (params.dueDateEc) {
      lines.push(`📅 <b>Due (E.C.):</b> <code>${escapeHtml(params.dueDateEc)}</code>`);
    }
    await sendTelegramMessage(
      botToken,
      row.chat_id,
      lines.join('\n'),
      getStudentPortalInlineKeyboard(lang),
    );
  }
}

export async function pushLinkedAnnouncementTelegramAlerts(
  env: TelegramBotEnv,
  params: {
    audienceGroup: 'STAFF' | 'STUDENTS' | 'BOTH';
    staffScope?: string | null;
    targetTeacherIds: string[];
    studentScope?: string | null;
    targetSectionIds: string[];
    targetStudentIds: string[];
    priority: string;
    title: string;
    bodyText: string;
  },
): Promise<number> {
  const botToken = env.TELEGRAM_BOT_TOKEN?.trim() || '';
  if (!botToken) return 0;

  await ensureTelegramTables(env.DB);
  const recipients = new Map<string, TelegramLang>();

  if (params.audienceGroup === 'STAFF' || params.audienceGroup === 'BOTH') {
    const staffLinks = await env.DB.prepare(
      `SELECT chat_id, linked_record_id, preferred_lang
       FROM telegram_links
       WHERE role IN ('TEACHER', 'ADMIN')
         AND linked_record_id != 'DRAFT'
         AND linked_record_id NOT LIKE 'APP-%'`,
    ).all<{chat_id: string; linked_record_id: string; preferred_lang: string}>();

    let homeroomTeacherIds: Set<string> | null = null;
    if (params.staffScope === 'HOMEROOM_ONLY') {
      homeroomTeacherIds = new Set<string>();
      const teacherRows = await env.DB.prepare(
        `SELECT record_id, payload_json FROM sync_records WHERE collection = 'teachers' AND deleted_at IS NULL`,
      ).all<{record_id: string; payload_json: string}>();
      for (const tr of teacherRows.results || []) {
        const t = safeParseJson<{homeroomFolderId?: unknown}>(tr.payload_json, {});
        if (typeof t.homeroomFolderId === 'string' && t.homeroomFolderId.trim()) {
          homeroomTeacherIds.add(tr.record_id);
        }
      }
    }

    const targetSet = new Set(params.targetTeacherIds);
    for (const r of staffLinks.results || []) {
      if (params.staffScope === 'SELECTED_STAFF' || targetSet.size > 0) {
        if (!targetSet.has(r.linked_record_id)) continue;
      } else if (homeroomTeacherIds !== null) {
        if (!homeroomTeacherIds.has(r.linked_record_id)) continue;
      }
      recipients.set(r.chat_id, normalizeTelegramLang(r.preferred_lang));
    }
  }

  if (params.audienceGroup === 'STUDENTS' || params.audienceGroup === 'BOTH') {
    const stuLinks = await env.DB.prepare(
      `SELECT chat_id, linked_record_id, section_id, preferred_lang
       FROM telegram_links
       WHERE role = 'STUDENT'
         AND linked_record_id != 'DRAFT'
         AND linked_record_id NOT LIKE 'APP-%'`,
    ).all<{
      chat_id: string;
      linked_record_id: string;
      section_id: string | null;
      preferred_lang: string;
    }>();

    let monitorStudentIds: Set<string> | null = null;
    if (params.studentScope === 'CLASS_MONITORS') {
      monitorStudentIds = new Set<string>();
      const stuRows = await env.DB.prepare(
        `SELECT record_id, payload_json FROM sync_records WHERE collection = 'students' AND deleted_at IS NULL`,
      ).all<{record_id: string; payload_json: string}>();
      for (const sr of stuRows.results || []) {
        const s = safeParseJson<{isMonitor?: unknown}>(sr.payload_json, {});
        if (Boolean(s.isMonitor)) {
          monitorStudentIds.add(sr.record_id);
        }
      }
    }

    const secSet = new Set(params.targetSectionIds);
    const stuSet = new Set(params.targetStudentIds);
    for (const r of stuLinks.results || []) {
      if (monitorStudentIds !== null) {
        if (!monitorStudentIds.has(r.linked_record_id)) continue;
      } else if (params.studentScope === 'SELECTED_SECTIONS' || secSet.size > 0) {
        if (!r.section_id || !secSet.has(r.section_id)) continue;
      } else if (stuSet.size > 0) {
        if (!stuSet.has(r.linked_record_id)) continue;
      }
      recipients.set(r.chat_id, normalizeTelegramLang(r.preferred_lang));
    }
  }

  let sentCount = 0;
  const header =
    params.priority === 'URGENT' ? '🚨 <b>URGENT</b>' : '📢 <b>SCHOOL NOTICE</b>';
  const msgText = `${header}\n<b>${escapeHtml(params.title)}</b>\n────────────────────\n${escapeHtml(
    params.bodyText.slice(0, 1200),
  )}\n\n<i>— Biftu Bari Secondary School</i>`;

  for (const [chatId] of recipients) {
    const ok = await sendTelegramMessage(botToken, chatId, msgText);
    if (ok) sentCount += 1;
  }
  return sentCount;
}

export async function handleAdminTelegramSetup(
  request: Request,
  env: TelegramBotEnv,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  await ensureTelegramTables(env.DB);

  let body: {
    action?: unknown;
    welcomeStickerId?: unknown;
    successAnimationId?: unknown;
    celebrationStickerId?: unknown;
    celebrationStickerR2Key?: unknown;
    guideVideoR2Key?: unknown;
    guideVideoFileId?: unknown;
    logoAnimationR2Key?: unknown;
    logoAnimationFileId?: unknown;
    clearGuideMedia?: unknown;
    clearLogoAnimation?: unknown;
    clearCelebrationSticker?: unknown;
  } = {};
  if (request.method === 'POST') {
    body = (await request.json().catch(() => ({}))) as typeof body;
  }
  const action =
    request.method === 'GET'
      ? 'status'
      : body.action === 'status' || body.action === 'test_alert' || body.action === 'save_media'
        ? body.action
        : 'setup';

  if (action === 'save_media') {
    const existing = await readTelegramRichMediaSettings(env);
    const welcomeStickerId =
      typeof body.welcomeStickerId === 'string'
        ? body.welcomeStickerId.trim().slice(0, 220)
        : existing.welcomeStickerId || '';
    const successAnimationId =
      typeof body.successAnimationId === 'string'
        ? body.successAnimationId.trim().slice(0, 220)
        : existing.successAnimationId || '';
    let celebrationStickerId =
      body.clearCelebrationSticker === true
        ? ''
        : typeof body.celebrationStickerId === 'string'
          ? body.celebrationStickerId.trim().slice(0, 220)
          : existing.celebrationStickerId || '';
    let celebrationStickerR2Key =
      body.clearCelebrationSticker === true
        ? ''
        : typeof body.celebrationStickerR2Key === 'string'
          ? body.celebrationStickerR2Key.trim().slice(0, 180)
          : existing.celebrationStickerR2Key || '';

    if (body.clearCelebrationSticker === true) {
      await env.MEDIA.delete('branding/celebration-sticker').catch(() => {});
      await env.MEDIA.delete('media/branding/celebration-sticker').catch(() => {});
      celebrationStickerId = '';
      celebrationStickerR2Key = '';
    }

    const guideVideoFileId =
      typeof body.guideVideoFileId === 'string'
        ? body.guideVideoFileId.trim().slice(0, 220)
        : existing.guideVideoFileId || '';
    let guideVideoR2Key =
      body.clearGuideMedia === true
        ? ''
        : typeof body.guideVideoR2Key === 'string'
          ? body.guideVideoR2Key.trim().slice(0, 180)
          : existing.guideVideoR2Key || '';

    if (body.clearGuideMedia === true) {
      await env.MEDIA.delete('branding/telegramGuideMedia').catch(() => {});
      await env.MEDIA.delete('media/branding/telegramGuideMedia').catch(() => {});
      guideVideoR2Key = '';
    }

    let logoAnimationFileId =
      body.clearLogoAnimation === true
        ? ''
        : typeof body.logoAnimationFileId === 'string'
          ? body.logoAnimationFileId.trim().slice(0, 220)
          : existing.logoAnimationFileId || '';
    let logoAnimationR2Key =
      body.clearLogoAnimation === true
        ? ''
        : typeof body.logoAnimationR2Key === 'string'
          ? body.logoAnimationR2Key.trim().slice(0, 180)
          : existing.logoAnimationR2Key || '';

    if (body.clearLogoAnimation === true) {
      await env.MEDIA.delete('branding/biftu-bari-logo.mp4').catch(() => {});
      await env.MEDIA.delete('media/branding/biftu-bari-logo.mp4').catch(() => {});
      logoAnimationFileId = '';
      logoAnimationR2Key = '';
    }

    const now = new Date().toISOString();
    await env.DB.prepare(
      `INSERT INTO telegram_media_config
         (id, welcome_sticker_id, success_animation_id, guide_video_r2_key, guide_video_file_id, updated_at)
       VALUES (1, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET
         welcome_sticker_id = excluded.welcome_sticker_id,
         success_animation_id = excluded.success_animation_id,
         guide_video_r2_key = excluded.guide_video_r2_key,
         guide_video_file_id = excluded.guide_video_file_id,
         updated_at = excluded.updated_at`,
    )
      .bind(
        welcomeStickerId || null,
        successAnimationId || null,
        guideVideoR2Key || null,
        guideVideoFileId || null,
        now,
      )
      .run();

    if (
      body.clearLogoAnimation === true ||
      body.clearCelebrationSticker === true ||
      typeof body.logoAnimationFileId === 'string' ||
      typeof body.logoAnimationR2Key === 'string' ||
      typeof body.celebrationStickerId === 'string' ||
      typeof body.celebrationStickerR2Key === 'string'
    ) {
      await saveLogoAnimationConfigToD1(env.DB, {
        ...(body.clearLogoAnimation === true ||
        typeof body.logoAnimationR2Key === 'string'
          ? {logoAnimationR2Key: logoAnimationR2Key || null}
          : {}),
        ...(body.clearLogoAnimation === true ||
        typeof body.logoAnimationFileId === 'string'
          ? {logoAnimationFileId: logoAnimationFileId || null}
          : {}),
        ...(body.clearCelebrationSticker === true ||
        typeof body.celebrationStickerId === 'string'
          ? {celebrationStickerId: celebrationStickerId || null}
          : {}),
        ...(body.clearCelebrationSticker === true ||
        typeof body.celebrationStickerR2Key === 'string'
          ? {celebrationStickerR2Key: celebrationStickerR2Key || null}
          : {}),
      });
    }

    const [updatedMedia, sectionMedia] = await Promise.all([
      readTelegramRichMediaSettings(env),
      buildFullTelegramSectionMediaStatus(env.DB),
    ]);
    return new Response(
      JSON.stringify({
        ok: true,
        mediaSaved: true,
        mediaConfig: updatedMedia,
        sectionMedia,
      }),
      {
        status: 200,
        headers: {
          ...corsHeaders,
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      },
    );
  }

  const botToken = env.TELEGRAM_BOT_TOKEN?.trim() || '';
  const webhookSecret = env.TELEGRAM_WEBHOOK_SECRET?.trim() || '';
  const adminChatConfigured = Boolean(env.TELEGRAM_ADMIN_CHAT_ID?.trim());

  const [linkCountsRes, mediaConfig, sectionMedia] = await Promise.all([
    env.DB.prepare(
      `SELECT role, COUNT(*) AS cnt
       FROM telegram_links
       WHERE linked_record_id != 'DRAFT' AND linked_record_id NOT LIKE 'APP-%'
       GROUP BY role`,
    ).all<{role: string; cnt: number}>(),
    readTelegramRichMediaSettings(env),
    buildFullTelegramSectionMediaStatus(env.DB),
  ]);
  let linkedStudents = 0;
  let linkedTeachers = 0;
  let linkedAdmins = 0;
  for (const r of linkCountsRes.results || []) {
    if (r.role === 'STUDENT') linkedStudents = Number(r.cnt || 0);
    else if (r.role === 'TEACHER') linkedTeachers = Number(r.cnt || 0);
    else if (r.role === 'ADMIN') linkedAdmins = Number(r.cnt || 0);
  }

  const workerOrigin = new URL(request.url).origin;
  const expectedWebhookUrl = `${workerOrigin}/telegram/webhook`;

  if (!botToken || !webhookSecret) {
    return new Response(
      JSON.stringify({
        ok: true,
        configured: false,
        botTokenConfigured: Boolean(botToken),
        webhookSecretConfigured: Boolean(webhookSecret),
        adminChatConfigured,
        expectedWebhookUrl,
        mediaConfig,
        sectionMedia,
        linkedCounts: {
          students: linkedStudents,
          teachers: linkedTeachers,
          admins: linkedAdmins,
        },
        message: !botToken
          ? 'TELEGRAM_BOT_TOKEN secret is not set on the Cloudflare Worker.'
          : 'TELEGRAM_WEBHOOK_SECRET secret is not set on the Cloudflare Worker.',
      }),
      {
        status: 200,
        headers: {
          ...corsHeaders,
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      },
    );
  }

  if (action === 'test_alert') {
    if (!adminChatConfigured) {
      return new Response(
        JSON.stringify({
          ok: false,
          configured: true,
          botTokenConfigured: true,
          webhookSecretConfigured: true,
          adminChatConfigured: false,
          error: 'TELEGRAM_ADMIN_CHAT_ID secret is not set on the Cloudflare Worker.',
        }),
        {
          status: 400,
          headers: {
            ...corsHeaders,
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
          },
        },
      );
    }
    const adminChat = env.TELEGRAM_ADMIN_CHAT_ID!.trim();
    const sent = await sendTelegramMessage(
      botToken,
      adminChat,
      `✅ <b>Biftu Bari Telegram Companion Bot Test Alert</b>\nAdmin notification channel is connected and working.\nTime: <code>${new Date().toISOString()}</code>`,
    );
    return new Response(
      JSON.stringify({
        ok: sent,
        testAlertSent: sent,
        mediaConfig,
        sectionMedia,
        ...(sent ? {} : {error: 'Telegram rejected the message for TELEGRAM_ADMIN_CHAT_ID.'}),
      }),
      {
        status: sent ? 200 : 502,
        headers: {
          ...corsHeaders,
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      },
    );
  }

  let setupWarning: string | undefined;
  let menuButtonRegistered = false;
  const miniAppOrigin = resolveEnvPublicOrigin(env);
  if (action === 'setup') {
    const setRes = await callTelegramApi(botToken, 'setWebhook', {
      url: expectedWebhookUrl,
      secret_token: webhookSecret,
      allowed_updates: ['message', 'callback_query'],
      drop_pending_updates: false,
    });
    if (!setRes.ok) {
      setupWarning = setRes.description || 'setWebhook failed.';
    }

    await callTelegramApi(botToken, 'setMyCommands', {
      commands: [
        {command: 'start', description: 'Main menu (Afaan Oromo / Amharic / EN)'},
        {command: 'enroll', description: 'Start online self-registration inside Telegram'},
        {command: 'tutorial', description: 'Watch registration tutorial video & guide'},
        {command: 'guide', description: 'View registration steps & Do-Not-Do tips'},
        {command: 'status', description: 'Check online application status (APP-...)'},
        {command: 'findid', description: 'Find returning student ENR ID'},
        {command: 'link', description: 'Link Student or Staff portal account'},
        {command: 'marks', description: 'View student marks'},
        {command: 'tasks', description: 'View section notes & assignments'},
        {command: 'notices', description: 'View school & section notices'},
        {command: 'myclasses', description: 'View teacher sections & subjects'},
        {command: 'lang', description: 'Switch language (OM / AM / EN)'},
        {command: 'clean', description: 'Clear temporary wizard messages'},
        {command: 'unlink', description: 'Unlink Telegram account'},
      ],
    });

    if (miniAppOrigin && /^https:\/\//i.test(miniAppOrigin)) {
      const menuRes = await callTelegramApi(botToken, 'setChatMenuButton', {
        menu_button: {
          type: 'web_app',
          text: 'Open Portal',
          web_app: {url: miniAppOrigin},
        },
      });
      menuButtonRegistered = Boolean(menuRes.ok);
    }
  }

  const [meRes, infoRes] = await Promise.all([
    callTelegramApi<{id: number; username?: string; first_name?: string}>(botToken, 'getMe'),
    callTelegramApi<{
      url?: string;
      pending_update_count?: number;
      last_error_message?: string;
      last_error_date?: number;
    }>(botToken, 'getWebhookInfo'),
  ]);

  const botUsername = meRes.result?.username || null;
  const webhookUrl = infoRes.result?.url || '';
  const webhookSynced = Boolean(webhookUrl && webhookUrl === expectedWebhookUrl);

  return new Response(
    JSON.stringify({
      ok: !setupWarning,
      configured: Boolean(botToken && webhookSecret && meRes.ok),
      botTokenConfigured: true,
      webhookSecretConfigured: true,
      adminChatConfigured,
      botUsername,
      botFirstName: meRes.result?.first_name || null,
      webhookUrl,
      expectedWebhookUrl,
      webhookSynced,
      menuButtonRegistered,
      pendingUpdateCount: Number(infoRes.result?.pending_update_count || 0),
      lastErrorMessage: infoRes.result?.last_error_message || null,
      mediaConfig,
      sectionMedia,
      linkedCounts: {
        students: linkedStudents,
        teachers: linkedTeachers,
        admins: linkedAdmins,
      },
      ...(setupWarning ? {error: setupWarning} : {}),
    }),
    {
      status: setupWarning ? 502 : 200,
      headers: {
        ...corsHeaders,
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    },
  );
}

const WEBAPP_APP_CODE_RE = /\bAPP-[A-Z0-9-]{4,32}\b/i;

function webAppBytesToHex(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

function extractActiveAppCode(
  linkedRecordId: string | null | undefined,
  linkStateJson: string | null | undefined,
  chatStateJson: string | null | undefined,
): string | null {
  if (typeof linkedRecordId === 'string' && /^APP-/i.test(linkedRecordId.trim())) {
    return linkedRecordId.trim().toUpperCase();
  }
  for (const raw of [linkStateJson, chatStateJson]) {
    if (typeof raw !== 'string' || !raw) continue;
    const match = raw.match(WEBAPP_APP_CODE_RE);
    if (match) return match[0].toUpperCase();
  }
  return null;
}

export async function handlePostTelegramWebAppAuth(
  request: Request,
  env: TelegramBotEnv,
  deps: Pick<TelegramBotDeps, 'constantTimeEqual'>,
  corsHeaders: Record<string, string>,
): Promise<Response> {
  const respond = (body: Record<string, unknown>, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: {
        ...corsHeaders,
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });

  const botToken = env.TELEGRAM_BOT_TOKEN?.trim() || '';
  if (!botToken) {
    return respond({ok: false, error: 'Telegram integration is not configured.'}, 503);
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return respond({ok: false, error: 'Invalid JSON request body.'}, 400);
  }

  const initData =
    rawBody &&
    typeof rawBody === 'object' &&
    typeof (rawBody as {initData?: unknown}).initData === 'string'
      ? (rawBody as {initData: string}).initData.trim()
      : '';

  if (!initData || initData.length > 8192) {
    return respond({ok: false, error: 'Missing or invalid Telegram initData.'}, 400);
  }

  const params = new URLSearchParams(initData);
  const providedHash = (params.get('hash') || '').trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(providedHash)) {
    return respond({ok: false, error: 'Invalid Telegram signature format.'}, 401);
  }

  const pairs: Array<[string, string]> = [];
  for (const [k, v] of params.entries()) {
    if (k === 'hash') continue;
    pairs.push([k, v]);
  }
  pairs.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const dataCheckString = pairs.map(([k, v]) => `${k}=${v}`).join('\n');

  const enc = new TextEncoder();
  const webAppKey = await crypto.subtle.importKey(
    'raw',
    enc.encode('WebAppData'),
    {name: 'HMAC', hash: 'SHA-256'},
    false,
    ['sign'],
  );
  const secretKeyBytes = await crypto.subtle.sign('HMAC', webAppKey, enc.encode(botToken));
  const dataKey = await crypto.subtle.importKey(
    'raw',
    secretKeyBytes,
    {name: 'HMAC', hash: 'SHA-256'},
    false,
    ['sign'],
  );
  const expectedBytes = await crypto.subtle.sign('HMAC', dataKey, enc.encode(dataCheckString));
  const expectedHash = webAppBytesToHex(expectedBytes);

  const hashValid = await deps.constantTimeEqual(expectedHash, providedHash);
  if (!hashValid) {
    return respond({ok: false, error: 'Invalid Telegram signature.'}, 401);
  }

  const authDateRaw = Number(params.get('auth_date') || '');
  const nowSec = Math.floor(Date.now() / 1000);
  if (
    !Number.isFinite(authDateRaw) ||
    authDateRaw <= 0 ||
    authDateRaw > nowSec + 300 ||
    nowSec - authDateRaw > 86400
  ) {
    return respond({ok: false, error: 'Telegram session expired. Please reopen the Mini App.'}, 401);
  }

  const userRaw = params.get('user') || '';
  const parsedUser = safeParseJson<{id?: number | string}>(userRaw, {});
  const chatId =
    parsedUser.id !== undefined && /^\d{1,20}$/.test(String(parsedUser.id).trim())
      ? String(parsedUser.id).trim()
      : '';
  if (!chatId) {
    return respond({ok: false, error: 'Missing verified Telegram user ID.'}, 401);
  }

  await ensureTelegramTables(env.DB);
  const [linkRow, chatStateRow] = await Promise.all([
    env.DB.prepare(`SELECT * FROM telegram_links WHERE chat_id = ? LIMIT 1`)
      .bind(chatId)
      .first<TelegramLinkRow>(),
    env.DB.prepare(`SELECT * FROM telegram_chat_states WHERE chat_id = ? LIMIT 1`)
      .bind(chatId)
      .first<TelegramChatStateRow>(),
  ]);

  const preferredLang = normalizeTelegramLang(
    linkRow?.preferred_lang || chatStateRow?.preferred_lang || 'OM',
  );
  const activeAppCode = extractActiveAppCode(
    linkRow?.linked_record_id,
    linkRow?.state_json,
    chatStateRow?.state_json,
  );

  // Admin recognition (env.TELEGRAM_ADMIN_CHAT_ID or explicit ADMIN link)
  if (isConfiguredAdminChat(env, chatId) || linkRow?.role === 'ADMIN') {
    return respond({
      ok: true,
      linkedRole: 'ADMIN',
      preferredLang,
      activeAppCode,
    });
  }

  // Linked Teacher recognition (safe public display fields only)
  if (linkRow?.role === 'TEACHER' && linkRow.linked_record_id) {
    const teacherRes = await env.DB.prepare(
      `SELECT payload_json FROM sync_records WHERE collection = 'teachers' AND record_id = ? AND deleted_at IS NULL LIMIT 1`,
    )
      .bind(linkRow.linked_record_id)
      .first<{payload_json: string}>();
    if (teacherRes?.payload_json) {
      const teacher = safeParseJson<Record<string, unknown>>(teacherRes.payload_json, {});
      const fullName =
        typeof teacher.fullName === 'string'
          ? teacher.fullName.trim().slice(0, 120)
          : typeof teacher.name === 'string'
            ? teacher.name.trim().slice(0, 120)
            : '';
      const username =
        typeof teacher.username === 'string' ? teacher.username.trim().slice(0, 80) : '';
      return respond({
        ok: true,
        linkedRole: 'TEACHER',
        username,
        fullName,
        preferredLang,
      });
    }
  }

  // Linked Student recognition (explicit allow-list: NEVER return password hashes, FIN, FAN, or oebStuCode)
  if (
    linkRow?.role === 'STUDENT' &&
    linkRow.linked_record_id &&
    !/^APP-/i.test(linkRow.linked_record_id.trim())
  ) {
    const studentRes = await env.DB.prepare(
      `SELECT payload_json FROM sync_records WHERE collection = 'students' AND record_id = ? AND deleted_at IS NULL LIMIT 1`,
    )
      .bind(linkRow.linked_record_id)
      .first<{payload_json: string}>();
    if (studentRes?.payload_json) {
      const stu = safeParseJson<Record<string, unknown>>(studentRes.payload_json, {});
      const enrollmentId =
        typeof stu.id === 'string' && stu.id.trim()
          ? stu.id.trim().slice(0, 64)
          : linkRow.linked_record_id.trim().slice(0, 64);
      const fullName =
        typeof stu.fullName === 'string'
          ? stu.fullName.trim().slice(0, 120)
          : typeof stu.name === 'string'
            ? stu.name.trim().slice(0, 120)
            : '';
      const grade =
        typeof stu.grade === 'string' || typeof stu.grade === 'number'
          ? String(stu.grade).trim().slice(0, 16)
          : '';
      const section =
        typeof stu.section === 'string' ? stu.section.trim().slice(0, 16) : '';
      const stream =
        typeof stu.stream === 'string' ? stu.stream.trim().slice(0, 40) : '';

      return respond({
        ok: true,
        linkedRole: 'STUDENT',
        enrollmentId,
        fullName,
        grade,
        section,
        stream,
        preferredLang,
        activeAppCode,
      });
    }
  }

  // Guest (unlinked or pending APP-... application)
  return respond({
    ok: true,
    linkedRole: 'GUEST',
    activeAppCode,
    preferredLang,
  });
}
