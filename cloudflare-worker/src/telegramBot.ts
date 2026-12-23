import type {D1Database, R2Bucket} from './worker-types';
import {
  cleanTrackedMessages,
  cleanupDraftR2Files,
  handleRegistrationCallback,
  handleRegistrationMessage,
  startRegistrationWizard,
  type EnrollmentWizardDeps,
  type PublicEnrollmentConfigLite,
  type TelegramRegDraft,
} from './telegramEnrollment';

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
}

export interface TelegramBotDeps {
  constantTimeEqual: (a: string, b: string) => Promise<boolean>;
  verifyPbkdf2Password: (
    password: string,
    saltBase64: string,
    expectedHashBase64: string,
  ) => Promise<boolean>;
  resolvePublicSiteOrigin: (env: TelegramBotEnv, request?: Request) => string;
  normalizeNameExact: (raw: unknown) => string;
  normalizePhoneComparable: (raw: unknown) => string;
  extractEmergencyNumber: (obj: Record<string, unknown>) => string;
  extractEmergencyName: (obj: Record<string, unknown>) => string;
  readPublicEnrollmentConfig: (db: D1Database) => Promise<PublicEnrollmentConfigLite>;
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
    | 'findid_name'
    | 'findid_dob'
    | 'findid_phone'
    | 'link_id'
    | 'link_password';
  pendingFullName?: string;
  pendingDob?: string;
  pendingLinkRoleHint?: TelegramLinkRole;
  pendingLinkIdentifier?: string;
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
}

interface TelegramUpdate {
  update_id?: number;
  message?: {
    message_id?: number;
    text?: string;
    photo?: Array<{file_id?: string; width?: number; height?: number; file_size?: number}>;
    document?: {file_id?: string; mime_type?: string; file_name?: string; file_size?: number};
    chat?: {id?: number | string; type?: string};
    from?: {id?: number | string; first_name?: string; language_code?: string};
  };
  callback_query?: {
    id?: string;
    data?: string;
    from?: {id?: number | string; first_name?: string; language_code?: string};
    message?: {
      message_id?: number;
      chat?: {id?: number | string; type?: string};
    };
  };
}

let telegramTablesReady = false;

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

export async function editTelegramMessage(
  botToken: string,
  chatId: string,
  messageId: number,
  htmlText: string,
  inlineKeyboard?: InlineButton[][],
): Promise<{ok: boolean; notModified?: boolean; description?: string; errorCode?: number}> {
  if (!botToken.trim() || !chatId.trim() || !messageId) return {ok: false};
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

const LABELS = {
  OM: {
    schoolTitle: '🏫 <b>Mana Barumsaa Sadarkaa 2ffaa Biftuu Barii</b>',
    welcomeIntro:
      'Baga nagaan dhuftan! Tajaajila barnootaa fi galmee Mana Barumsaa Biftuu Barii Telegram irraa argachuuf filannoo armaan gadii tuqaa.',
    btnStatus: '🔎 Haala Galmee',
    btnFindId: '🪪 ID Barataa Barbaadi',
    btnStudentPortal: '🎓 Poortaalii Barataa',
    btnTeacherPortal: '👩‍🏫 Poortaalii Barsiisaa',
    btnGuide: '📘 Qajeelfama Galmee',
    btnAbout: 'ℹ️ Odeeffannoo Mana Barumsaa',
    btnEnrollOnline: '📝 Galmee Online',
    btnEnroll: '🌐 Galmee Marsariitii',
    btnVerify: '✅ Mirkaneessa ID',
    btnLang: '🌐 Jijjiiri Afaan',
    btnPending: '⏳ Galmee Eeggachaa',
    btnSummary: '📊 Gabaasa Gabaabaa',
    btnMarks: '📊 Qabxii (/marks)',
    btnTasks: '📚 Hojiilee (/tasks)',
    btnNotices: '📢 Beeksisa (/notices)',
    btnMyClasses: '🏫 Kutaawwan Koo',
    btnUnlink: '🔓 Addaan Kuti (/unlink)',
    btnClean: '🧹 Qulqulleessi (/clean)',
    btnCancel: '✖️ Haqi',
    cleanedMsg:
      '✅ Ergaawwan tarkaanfii yeroo qulqullaa’aniiru. Ragaaleen barbaachisoon hin tuqamne.',
    langChoosePrompt: '🌐 Afaan ittiin tajaajilamtan filadhaa:',
    langSaved: '✅ Afaan keessan gara <b>Afaan Oromo</b>tti jijjiirameera.',
    askAppCode:
      '🔎 <b>Haala Galmee Ilaaluu</b>\nKoodii iyyannoo keessanii (fakkeenyaaf: <code>APP-2019-0012</code>) ergaa:',
    invalidAppCode:
      '⚠️ Koodiin galmee sirrii miti. Fakkeenya: <code>APP-2019-0012</code>. Irra deebi’aa yaalaa ykn /cancel tuqaa.',
    appNotFound: '❌ Iyyannoon koodii kanaan galmaa’e hin argamne.',
    statusPending: '⏳ Eeggachaa Jira (Admin Mirkaneeffannoo)',
    statusApproved: '✅ Mirkanaa’eera (Approved)',
    statusRejected: '❌ Kufameera (Rejected)',
    findIdStart:
      '🪪 <b>ID Barataa Deebi’aa Barbaaduu (ENR)</b>\nTarkaanfii 1/3: Maqaa guutuu barataa (akkuma galmeeffametti) barreessaa:',
    findIdAskDob:
      'Tarkaanfii 2/3: Guyyaa dhalootaa Itoophiyaa (E.C.) bifa <code>YYYY-MM-DD</code> tiin barreessaa (fakkeenyaaf: <code>2002-05-14</code>):',
    findIdInvalidDob:
      '⚠️ Guyyaan dhalootaa bifa <code>YYYY-MM-DD</code> (lakkoofsa qofa) ta’uu qaba.',
    findIdAskPhone:
      'Tarkaanfii 3/3: Lakkoofsa bilbilaa nama yeroo hatattamaa (Emergency Contact) barreessaa:',
    findIdRateLimited:
      '⏳ Yaalii hedduu gootan. Daqiiqaa 15 booda irra deebi’aa yaalaa.',
    findIdNotFound:
      '❌ Ragaan barataa galmaa’e hin argamne. Maqaa guutuu, guyyaa dhalootaa E.C. fi bilbila hatattamaa sirriitti galchuu keessan mirkaneeffadhaa.',
    findIdFound: '✅ <b>ID Barataa Keessan Argamameera</b>',
    linkPromptId:
      '🔐 <b>Herrega Walqabsiisuu</b>\nLakkoofsa ENR barataa (<code>ENR-...</code>) ykn maqaa fayyadamaa (username) barsiisaa/admin ergaa:',
    linkPromptPassword:
      '🔑 Jecha iccitii (Password) keessan ergaa.\n<i>(Nageenya keessaniif ergaan password keessanii battalumatti haqama.)</i>',
    linkFailed:
      '❌ ID/Username ykn jechi iccitii sirrii miti, ykn herregni cufameera. Irra deebi’aa /link tuqaa.',
    linkSuccessStudent:
      '✅ <b>Poortaalii Barataatti Walqabateera!</b>\nAmma /marks, /tasks fi /notices fayyadamuu dandeessu.',
    linkSuccessTeacher:
      '✅ <b>Poortaalii Barsiisaatti Walqabateera!</b>\nAmma /myclasses fi beeksisa hojjettootaa argachuu dandeessu.',
    linkSuccessAdmin:
      '✅ <b>Poortaalii Adminitti Walqabateera!</b>\nAmma /pending fi /summary fayyadamuu dandeessu.',
    unlinked: '🔓 Herregni Telegram keessanii addaan citeera. Deebi’uuf /link fayyadamaa.',
    notLinkedStudent:
      '🔒 Ajaja kana fayyadamuuf dura poortaalii barataa keessan /link tiin walqabsiisaa.',
    notLinkedTeacher:
      '🔒 Ajaja kana fayyadamuuf dura poortaalii barsiisaa keessan /link tiin walqabsiisaa.',
    adminOnly: '⛔ Ajajni kun Admin Mana Barumsaa qofaaf hayyamame.',
    cancelled: '✅ Adeemsi haqameera.',
    guideMsg:
      '📘 <b>Qajeelfama Galmee fi Odeeffannoo</b>\nMarsariitii mana barumsaa banuuf qabduu armaan gadii tuqaa:',
    noTasks: '📚 Ammaaf hojiin manaa ykn yaadannoon kutaaf ergame hin jiru.',
    noNotices: '📢 Ammaaf beeksisni haaraan hin jiru.',
    noMarks: '📊 Qabxiin bara kanaa ammaaf hin galmoofne.',
    detailedHiddenNote:
      '<i>Ibsa: Bulchiinsi Mana Barumsaa qabxii bal’aa (Continuous/Midterm/Final) dhoksuu filateera; ida’ama qofa agarsiisa.</i>',
  },
  AM: {
    schoolTitle: '🏫 <b>ቢፍቱ ባሪ ሁለተኛ ደረጃ ትምህርት ቤት</b>',
    welcomeIntro:
      'እንኳን ደህና መጡ! የቢፍቱ ባሪ ትምህርት ቤት አገልግሎቶችን በቴሌግራም ለማግኘት ከታች ያለውን አማራጭ ይምረጡ።',
    btnStatus: '🔎 የምዝገባ ሁኔታ',
    btnFindId: '🪪 ENR መለያ መፈለጊያ',
    btnStudentPortal: '🎓 የተማሪ ፖርታል',
    btnTeacherPortal: '👩‍🏫 የመምህር ፖርታል',
    btnGuide: '📘 የምዝገባ መመሪያ',
    btnAbout: 'ℹ️ ስለ ትምህርት ቤቱ',
    btnEnrollOnline: '📝 በቴሌግራም ይመዝገቡ',
    btnEnroll: '🌐 በድረ-ገጽ ይመዝገቡ',
    btnVerify: '✅ መታወቂያ ማረጋገጫ',
    btnLang: '🌐 ቋንቋ ቀይር',
    btnPending: '⏳ በመጠባበቅ ላይ ያሉ',
    btnSummary: '📊 አጭር ሪፖርት',
    btnMarks: '📊 ውጤቴ (/marks)',
    btnTasks: '📚 ስራዎች (/tasks)',
    btnNotices: '📢 ማስታወቂያ (/notices)',
    btnMyClasses: '🏫 ክፍሎቼ',
    btnUnlink: '🔓 ማቋረጥ (/unlink)',
    btnClean: '🧹 አጽዳ (/clean)',
    btnCancel: '✖️ ሰርዝ',
    cleanedMsg:
      '✅ ጊዜያዊ የሂደት መልዕክቶች ተጽድተዋል። ዋና ማስረጃዎች እና ውጤቶች አልተነኩም።',
    langChoosePrompt: '🌐 የሚጠቀሙበትን ቋንቋ ይምረጡ:',
    langSaved: '✅ ቋንቋዎ ወደ <b>አማርኛ</b> ተቀይሯል።',
    askAppCode:
      '🔎 <b>የምዝገባ ሁኔታ መከታተያ</b>\nየማመልከቻ ኮድዎን (ምሳሌ: <code>APP-2019-0012</code>) ይላኩ:',
    invalidAppCode:
      '⚠️ ትክክለኛ የማመልከቻ ኮድ አይደለም። ምሳሌ: <code>APP-2019-0012</code>። እንደገና ይሞክሩ ወይም /cancel ይንኩ።',
    appNotFound: '❌ በዚህ ኮድ የተመዘገበ ማመልከቻ አልተገኘም።',
    statusPending: '⏳ በመጠባበቅ ላይ (የአስተዳደር ማረጋገጫ)',
    statusApproved: '✅ ጸድቋል (Approved)',
    statusRejected: '❌ ውድቅ ተደርጓል (Rejected)',
    findIdStart:
      '🪪 <b>የነባር ተማሪ ENR መለያ መፈለጊያ</b>\nደረጃ 1/3: የተማሪውን ሙሉ ስም (እንደተመዘገበው) ያስገቡ:',
    findIdAskDob:
      'ደረጃ 2/3: የኢትዮጵያ የልደት ቀን (E.C.) በ <code>YYYY-MM-DD</code> መልክ ያስገቡ (ምሳሌ: <code>2002-05-14</code>):',
    findIdInvalidDob:
      '⚠️ የልደት ቀን በ <code>YYYY-MM-DD</code> መልክ መሆን አለበት።',
    findIdAskPhone:
      'ደረጃ 3/3: የአደጋ ጊዜ ተጠሪ ስልክ ቁጥር ያስገቡ:',
    findIdRateLimited:
      '⏳ በጣም ብዙ ሙከራዎች አድርገዋል። እባክዎ ከ15 ደቂቃ በኋላ ይሞክሩ።',
    findIdNotFound:
      '❌ ተዛማጅ ንቁ የተማሪ መረጃ አልተገኘም። ሙሉ ስም፣ የልደት ቀን (E.C.) እና የአደጋ ጊዜ ስልክ በትክክል መግባታቸውን ያረጋግጡ።',
    findIdFound: '✅ <b>የተማሪ ENR መለያዎ ተገኝቷል</b>',
    linkPromptId:
      '🔐 <b>መለያን ከቴሌግራም ጋር ማገናኘት</b>\nየተማሪ ENR መለያ (<code>ENR-...</code>) ወይም የመምህር/አድሚን የተጠቃሚ ስም (username) ይላኩ:',
    linkPromptPassword:
      '🔑 የይለፍ ቃልዎን (Password) ይላኩ።\n<i>(ለደህንነትዎ ሲባል የይለፍ ቃል መልዕክትዎ ወዲያውኑ ይሰረዛል።)</i>',
    linkFailed:
      '❌ መለያ ወይም የይለፍ ቃል ትክክል አይደለም ወይም መለያው ታግዷል። /link በመንካት እንደገና ይሞክሩ።',
    linkSuccessStudent:
      '✅ <b>የተማሪ ፖርታልዎ ተገናኝቷል!</b>\nአሁን /marks፣ /tasks እና /notices መጠቀም ይችላሉ።',
    linkSuccessTeacher:
      '✅ <b>የመምህር ፖርታልዎ ተገናኝቷል!</b>\nአሁን /myclasses እና የሰራተኞች ማስታወቂያ መቀበል ይችላሉ።',
    linkSuccessAdmin:
      '✅ <b>የአድሚን ፖርታልዎ ተገናኝቷል!</b>\nአሁን /pending እና /summary መጠቀም ይችላሉ።',
    unlinked: '🔓 መለያዎ ተቋርጧል። እንደገና ለማገናኘት /link ይጠቀሙ።',
    notLinkedStudent:
      '🔒 ይህን ትዕዛዝ ለመጠቀም በመጀመሪያ የተማሪ ፖርታልዎን በ /link ያገናኙ።',
    notLinkedTeacher:
      '🔒 ይህን ትዕዛዝ ለመጠቀም በመጀመሪያ የመምህር ፖርታልዎን በ /link ያገናኙ።',
    adminOnly: '⛔ ይህ ትዕዛዝ ለትምህርት ቤቱ አድሚን ብቻ የተፈቀደ ነው።',
    cancelled: '✅ ሂደቱ ተሰርዟል።',
    guideMsg:
      '📘 <b>የምዝገባ መመሪያ እና የትምህርት ቤት መረጃ</b>\nገጹን ለመክፈት ከታች ያለውን ቁልፍ ይንኩ:',
    noTasks: '📚 ለአሁኑ ለክፍልዎ የተላከ የቤት ስራ ወይም ማስታወሻ የለም።',
    noNotices: '📢 ለአሁኑ አዲስ ማስታወቂያ የለም።',
    noMarks: '📊 ለዚህ የትምህርት ዘመን የተመዘገበ ውጤት ገና የለም።',
    detailedHiddenNote:
      '<i>ማሳሰቢያ: ትምህርት ቤቱ ዝርዝር ነጥቦችን መደበቅን መርጧል፤ ጠቅላላ ውጤት ብቻ ይታያል።</i>',
  },
  EN: {
    schoolTitle: '🏫 <b>Biftu Bari Secondary School</b>',
    welcomeIntro:
      'Welcome! Choose an action below to check enrollment, recover an ENR ID, or open your verified Student/Teacher companion.',
    btnStatus: '🔎 Application Status',
    btnFindId: '🪪 Find ENR ID',
    btnStudentPortal: '🎓 Student Portal',
    btnTeacherPortal: '👩‍🏫 Teacher Portal',
    btnGuide: '📘 Registration Guide',
    btnAbout: 'ℹ️ School Info',
    btnEnrollOnline: '📝 Online Registration',
    btnEnroll: '🌐 Web Registration',
    btnVerify: '✅ Verify Student ID',
    btnLang: '🌐 Change Language',
    btnPending: '⏳ Pending Approvals',
    btnSummary: '📊 School Summary',
    btnMarks: '📊 Marks (/marks)',
    btnTasks: '📚 Tasks (/tasks)',
    btnNotices: '📢 Notices (/notices)',
    btnMyClasses: '🏫 My Classes',
    btnUnlink: '🔓 Unlink (/unlink)',
    btnClean: '🧹 Clear Prompts (/clean)',
    btnCancel: '✖️ Cancel',
    cleanedMsg:
      '✅ Temporary step prompts cleared. Essential receipts, marks, and notices are untouched.',
    langChoosePrompt: '🌐 Choose your preferred language:',
    langSaved: '✅ Your language has been switched to <b>English</b>.',
    askAppCode:
      '🔎 <b>Public Application Tracker</b>\nSend your application code (example: <code>APP-2019-0012</code>):',
    invalidAppCode:
      '⚠️ Invalid application code format. Example: <code>APP-2019-0012</code>. Try again or tap /cancel.',
    appNotFound: '❌ No application was found matching that code.',
    statusPending: '⏳ Pending Admin Approval',
    statusApproved: '✅ Approved',
    statusRejected: '❌ Rejected',
    findIdStart:
      '🪪 <b>Returning Student ENR ID Finder</b>\nStep 1/3: Send the student’s exact <b>Full Name</b> as registered:',
    findIdAskDob:
      'Step 2/3: Send Ethiopian Date of Birth (E.C.) as <code>YYYY-MM-DD</code> (example: <code>2002-05-14</code>):',
    findIdInvalidDob:
      '⚠️ Date of birth must use <code>YYYY-MM-DD</code> format.',
    findIdAskPhone:
      'Step 3/3: Send the registered <b>Emergency Contact Number</b>:',
    findIdRateLimited:
      '⏳ Too many lookup attempts. Please wait 15 minutes and try again.',
    findIdNotFound:
      '❌ No matching active student record was found. Double-check full name, E.C. date of birth, and emergency contact number.',
    findIdFound: '✅ <b>Returning Student ID Found</b>',
    linkPromptId:
      '🔐 <b>Link Your School Account</b>\nSend your Student ENR ID (<code>ENR-...</code>) or Staff/Admin username:',
    linkPromptPassword:
      '🔑 Now send your portal <b>password</b>.\n<i>(For security, your password message is deleted immediately.)</i>',
    linkFailed:
      '❌ Invalid ID/username or password, or account is disabled. Tap /link to try again.',
    linkSuccessStudent:
      '✅ <b>Student Account Linked!</b>\nYou can now use /marks, /tasks, and /notices.',
    linkSuccessTeacher:
      '✅ <b>Teacher Account Linked!</b>\nYou can now use /myclasses and receive staff notices.',
    linkSuccessAdmin:
      '✅ <b>Admin Account Linked!</b>\nYou can now use /pending and /summary.',
    unlinked: '🔓 Your Telegram chat has been unlinked. Use /link anytime to reconnect.',
    notLinkedStudent:
      '🔒 Link your student account first using /link before checking marks or tasks.',
    notLinkedTeacher:
      '🔒 Link your teacher account first using /link before viewing classes.',
    adminOnly: '⛔ This command is restricted to verified School Admin accounts.',
    cancelled: '✅ Cancelled.',
    guideMsg:
      '📘 <b>School Information & Public Portal</b>\nTap a button below to open the official school page:',
    noTasks: '📚 No assignments, worksheets, or notes posted for your section yet.',
    noNotices: '📢 No active announcements right now.',
    noMarks: '📊 No marks have been recorded for the active academic year yet.',
    detailedHiddenNote:
      '<i>Note: School Administration currently shows subject totals only (component scores hidden).</i>',
  },
} as const;

const TRILINGUAL_START_PROMPT =
  'Baga gara Mana Barumsaa Sadarkaa 2ffaa Biftu Bari nagaan dhuftan! / እንኳን ወደ ቢፍቱ ባሪ ሁለተኛ ደረጃ ትምህርት ቤት በደህና መጡ! / Welcome to Biftu Bari Secondary School! — Maaloo afaan keessan filadhaa / ቋንቋ ይምረጡ / Choose your language:';

const TRILINGUAL_LANG_BUTTONS: InlineButton[][] = [
  [{text: 'Afaan Oromo', callback_data: 'lang:OM'}],
  [{text: 'አማርኛ (Amharic)', callback_data: 'lang:AM'}],
  [{text: 'English', callback_data: 'lang:EN'}],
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

  const existingWizardId =
    preferredMessageId ??
    priorState?.activeWizardMessageId ??
    priorState?.lastPromptMessageId ??
    priorState?.reg?.activeWizardMessageId;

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
): Promise<number | undefined> {
  if (targetMessageId) {
    const edited = await editTelegramMessage(
      botToken,
      chatId,
      targetMessageId,
      htmlText,
      inlineKeyboard,
    );
    if (edited.ok) {
      return targetMessageId;
    }
  }
  const sent = await sendTelegramMessageWithId(botToken, chatId, htmlText, inlineKeyboard);
  return sent.messageId;
}

async function restoreMainMenuInPlace(
  botToken: string,
  chatId: string,
  lang: TelegramLang,
  publicOrigin: string,
  link: TelegramLinkRow | null,
  isAdminChat: boolean,
  targetMessageId?: number,
  prefixBanner?: string,
): Promise<void> {
  const t = LABELS[lang];
  const body = prefixBanner
    ? `${prefixBanner}\n\n${t.schoolTitle}\n${t.welcomeIntro}`
    : `${t.schoolTitle}\n${t.welcomeIntro}`;
  await editOrSendWithKeyboard(
    botToken,
    chatId,
    body,
    buildMainMenuKeyboard(lang, publicOrigin, link, isAdminChat),
    targetMessageId,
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
    editTelegramMessage,
    deleteTelegramMessage,
    readPublicEnrollmentConfig: deps.readPublicEnrollmentConfig,
    resolvePublicSiteOrigin: (wEnv, req) =>
      deps.resolvePublicSiteOrigin(wEnv as unknown as TelegramBotEnv, req),
    normalizePhoneComparable: deps.normalizePhoneComparable,
    extractEmergencyNumber: deps.extractEmergencyNumber,
    extractEmergencyName: deps.extractEmergencyName,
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

function buildMainMenuKeyboard(
  lang: TelegramLang,
  publicOrigin: string,
  link: TelegramLinkRow | null,
  isAdminChat: boolean,
): InlineButton[][] {
  const t = LABELS[lang];
  const rows: InlineButton[][] = [
    [{text: t.btnEnrollOnline, callback_data: 'reg:start'}],
    [{text: t.btnStatus, callback_data: 'menu:status'}],
    [{text: t.btnFindId, callback_data: 'menu:findid'}],
    [{text: t.btnStudentPortal, callback_data: 'menu:student'}],
    [{text: t.btnTeacherPortal, callback_data: 'menu:teacher'}],
  ];

  if (publicOrigin) {
    rows.push([{text: t.btnGuide, url: `${publicOrigin}/?guide=1`}]);
    rows.push([{text: t.btnAbout, url: `${publicOrigin}/?about=1`}]);
    rows.push([{text: t.btnEnroll, url: `${publicOrigin}/?enroll=1`}]);
    rows.push([{text: t.btnVerify, url: `${publicOrigin}/?verify=1`}]);
  }

  if (isVerifiedStudentLink(link)) {
    rows.push([
      {text: t.btnMarks, callback_data: 'action:marks'},
      {text: t.btnTasks, callback_data: 'action:tasks'},
    ]);
    rows.push([
      {text: t.btnNotices, callback_data: 'action:notices'},
      {text: t.btnUnlink, callback_data: 'action:unlink'},
    ]);
  } else if (isVerifiedTeacherLink(link)) {
    rows.push([
      {text: t.btnMyClasses, callback_data: 'action:myclasses'},
      {text: t.btnUnlink, callback_data: 'action:unlink'},
    ]);
  }

  if (isAdminChat || isVerifiedAdminLink(link)) {
    rows.push([
      {text: t.btnPending, callback_data: 'action:pending'},
      {text: t.btnSummary, callback_data: 'action:summary'},
    ]);
  }

  rows.push([{text: t.btnLang, callback_data: 'menu:lang'}]);
  rows.push([{text: t.btnClean, callback_data: 'action:clean'}]);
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
    `SELECT application_code, student_type, new_admission_subtype, decision_status,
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
      decision_status: 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED';
      admin_feedback: string;
      assigned_enrollment_id: string | null;
      assigned_grade: number | null;
      assigned_section: string | null;
      submitted_at: string;
    }>();

  if (!row) {
    await sendTelegramMessage(botToken, chatId, t.appNotFound);
    return true;
  }

  const categoryLabel = formatCategoryBadge(row.student_type, row.new_admission_subtype);
  const statusLabel =
    row.decision_status === 'APPROVED'
      ? t.statusApproved
      : row.decision_status === 'REJECTED'
        ? t.statusRejected
        : t.statusPending;

  const lines: string[] = [
    `🔎 <b>${escapeHtml(row.application_code)}</b>`,
    `• Category / Gosa: ${escapeHtml(categoryLabel)}`,
    `• Status / Haala: ${statusLabel}`,
  ];

  if (row.decision_status === 'APPROVED') {
    if (row.assigned_enrollment_id) {
      lines.push(`• ENR ID: <code>${escapeHtml(row.assigned_enrollment_id)}</code>`);
    }
    if (row.assigned_grade || row.assigned_section) {
      lines.push(
        `• Placement: Grade ${escapeHtml(row.assigned_grade ?? '')}${escapeHtml(row.assigned_section ?? '')}`,
      );
    }
  } else if (row.decision_status === 'REJECTED' && row.admin_feedback?.trim()) {
    lines.push(`• Note: ${escapeHtml(row.admin_feedback.trim().slice(0, 300))}`);
  }

  await sendTelegramMessage(botToken, chatId, lines.join('\n'));
  return true;
}

async function sendStudentMarks(
  botToken: string,
  chatId: string,
  lang: TelegramLang,
  env: TelegramBotEnv,
  studentId: string,
): Promise<void> {
  const t = LABELS[lang];
  const [studentRes, marksRes, subjectsRes, settingsRes] = await Promise.all([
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
  ]);

  if (!studentRes || studentRes.deleted_at) {
    await sendTelegramMessage(botToken, chatId, t.noMarks);
    return;
  }

  const student = safeParseJson<Record<string, unknown>>(studentRes.payload_json, {});
  const settings = safeParseJson<Record<string, unknown>>(settingsRes?.payload_json, {});
  const academicYear =
    typeof settings.academicYear === 'string' && settings.academicYear.trim()
      ? settings.academicYear.trim()
      : typeof student.academicYear === 'string'
        ? student.academicYear
        : '';
  const activeSemester: 'S1' | 'S2' = settings.activeSemester === 'S2' ? 'S2' : 'S1';
  const showDetailedMarks = settings.showDetailedStudentMarks === true;
  const defaultPassMark =
    typeof settings.passMark === 'number' && Number.isFinite(settings.passMark)
      ? settings.passMark
      : 50;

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
    await sendTelegramMessage(botToken, chatId, t.noMarks);
    return;
  }

  const lines: string[] = [
    `📊 <b>${escapeHtml(student.fullName || studentId)}</b> (<code>${escapeHtml(studentId)}</code>)`,
    `Semester: <b>${activeSemester}</b>${academicYear ? ` · ${escapeHtml(academicYear)} E.C.` : ''}`,
    '',
  ];

  let sum = 0;
  let graded = 0;
  semMarks.sort((a, b) => {
    const subA = subjectMap.get(String(a.subjectId || ''))?.name || String(a.subjectId || '');
    const subB = subjectMap.get(String(b.subjectId || ''))?.name || String(b.subjectId || '');
    return subA.localeCompare(subB);
  });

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
      lines.push(`• <b>${escapeHtml(name)}</b>: Absent / Skipped`);
      continue;
    }

    sum += total;
    graded += 1;
    const statusIcon = total >= pass ? '✅' : '⚠️';

    if (!showDetailedMarks) {
      lines.push(`${statusIcon} <b>${escapeHtml(name)}</b>: <b>${total.toFixed(1)}</b>/100`);
    } else {
      const comps = Array.isArray(m.components) && m.components.length > 0
        ? m.components
            .map((c: unknown) => {
              const obj = c as {label?: unknown; score?: unknown};
              return `${escapeHtml(String(obj.label || 'Part').slice(0, 20))}: ${Number(obj.score ?? 0)}`;
            })
            .join(', ')
        : `CA ${continuous} · Mid ${midterm} · Final ${finalExam}`;
      lines.push(
        `${statusIcon} <b>${escapeHtml(name)}</b>: <b>${total.toFixed(1)}</b>/100\n   <i>(${comps})</i>`,
      );
    }
  }

  if (graded > 0) {
    lines.push('');
    lines.push(`📈 <b>Average:</b> ${(sum / graded).toFixed(2)}% (${graded} subjects)`);
  }
  if (!showDetailedMarks) {
    lines.push(t.detailedHiddenNote);
  }

  await sendTelegramMessage(botToken, chatId, lines.join('\n'));
}

async function sendStudentTasks(
  botToken: string,
  chatId: string,
  lang: TelegramLang,
  env: TelegramBotEnv,
  sectionId: string | null,
): Promise<void> {
  const t = LABELS[lang];
  if (!sectionId) {
    await sendTelegramMessage(botToken, chatId, t.noTasks);
    return;
  }

  const [matsRes, subjectsRes] = await Promise.all([
    env.DB.prepare(
      `SELECT title, category, subject_id, body_text, due_date_ec, due_date_gc, author_name
       FROM section_materials
       WHERE section_id = ?
         AND deleted_at IS NULL
         AND category IN ('SHORT_NOTE', 'WORKSHEET', 'ASSIGNMENT')
       ORDER BY updated_at DESC
       LIMIT 10`,
    )
      .bind(sectionId)
      .all<{
        title: string;
        category: string;
        subject_id: string | null;
        body_text: string;
        due_date_ec: string | null;
        due_date_gc: string | null;
        author_name: string;
      }>(),
    env.DB.prepare(
      `SELECT payload_json FROM sync_records WHERE collection = 'subjects' AND deleted_at IS NULL`,
    ).all<{payload_json: string}>(),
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
    await sendTelegramMessage(botToken, chatId, t.noTasks);
    return;
  }

  const lines = rows.map((m, idx) => {
    const subj = m.subject_id ? subjectNames.get(m.subject_id) || m.subject_id : '';
    const due = m.due_date_ec || m.due_date_gc || '';
    const cat = m.category.replace('_', ' ');
    return `${idx + 1}. <b>${escapeHtml(m.title)}</b> [${escapeHtml(cat)}]\n   ${
      subj ? `${escapeHtml(subj)} · ` : ''
    }${due ? `Due: <code>${escapeHtml(due)}</code> · ` : ''}By ${escapeHtml(m.author_name)}\n   ${escapeHtml(
      m.body_text.slice(0, 140),
    )}${m.body_text.length > 140 ? '…' : ''}`;
  });

  await sendTelegramMessage(
    botToken,
    chatId,
    `📚 <b>Section Tasks & Notes</b>\n\n${lines.join('\n\n')}`,
  );
}

async function sendStudentNotices(
  botToken: string,
  chatId: string,
  lang: TelegramLang,
  env: TelegramBotEnv,
  studentId: string,
  sectionId: string | null,
): Promise<void> {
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
    await sendTelegramMessage(botToken, chatId, t.noNotices);
    return;
  }

  await sendTelegramMessage(
    botToken,
    chatId,
    `📢 <b>School & Class Notices</b>\n\n${combined.slice(0, 8).join('\n\n')}`,
  );
}

async function sendTeacherClasses(
  botToken: string,
  chatId: string,
  env: TelegramBotEnv,
  teacherRecordId: string,
): Promise<void> {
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
    await sendTelegramMessage(botToken, chatId, '👩‍🏫 No active teacher profile record found.');
    return;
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
  ];
  if (homeroomId) {
    lines.push(`• Homeroom Class: <b>${escapeHtml(folderMap.get(homeroomId) || homeroomId)}</b>`);
  }
  if (assignedFolderIds.length > 0) {
    lines.push(
      `• Assigned Sections: ${assignedFolderIds
        .map((id) => escapeHtml(folderMap.get(id) || id))
        .join(', ')}`,
    );
  }
  if (pairs.length > 0) {
    lines.push('');
    lines.push('<b>Subject Assignments:</b>');
    for (const pair of pairs.slice(0, 18)) {
      const [subId, secId] = pair.split('::');
      lines.push(
        `• ${escapeHtml(subjectMap.get(subId) || subId)} → ${escapeHtml(
          folderMap.get(secId) || secId,
        )}`,
      );
    }
  } else if (subjects.length > 0) {
    lines.push(
      `• Subjects: ${subjects.map((id) => escapeHtml(subjectMap.get(id) || id)).join(', ')}`,
    );
  }

  await sendTelegramMessage(botToken, chatId, lines.join('\n'));
}

async function sendAdminPendingApprovals(
  botToken: string,
  chatId: string,
  env: TelegramBotEnv,
  publicOrigin: string,
): Promise<void> {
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
  if (count === 0) {
    await sendTelegramMessage(botToken, chatId, '✅ No pending online enrollment applications.');
    return;
  }

  const lines: string[] = [`⏳ <b>Pending Online Approvals (${count})</b>`, ''];
  for (const row of latestRows.results || []) {
    const app = safeParseJson<{grade?: unknown; stream?: unknown}>(row.applicant_json, {});
    const cat = formatCategoryBadge(row.student_type, row.new_admission_subtype);
    const grade = app.grade ? `Grade ${app.grade}` : 'Grade —';
    lines.push(
      `• <code>${escapeHtml(row.application_code)}</code> · ${escapeHtml(cat)} · ${escapeHtml(grade)}`,
    );
  }

  const buttons: InlineButton[][] = publicOrigin
    ? [[{text: 'Open Admin Dashboard', url: `${publicOrigin}/`}]]
    : [];
  await sendTelegramMessage(botToken, chatId, lines.join('\n'), buttons);
}

async function sendAdminSummary(
  botToken: string,
  chatId: string,
  env: TelegramBotEnv,
  publicOrigin: string,
): Promise<void> {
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
    `📊 <b>Biftu Bari School Snapshot</b>`,
    `• Active Students: <b>${counts.students || 0}</b>`,
    `• Active Teachers: <b>${counts.teachers || 0}</b>`,
    `• Class Sections: <b>${counts.classFolders || 0}</b>`,
    `• Subjects: <b>${counts.subjects || 0}</b>`,
    `• Pending Approvals: <b>${Number(pendingRes?.cnt || 0)}</b>`,
    `• Verified CBE SMS Credits: <b>${Number(cbeRes?.cnt || 0)}</b>`,
    `• Linked Telegram: Students ${tgCounts.STUDENT || 0} · Staff ${(tgCounts.TEACHER || 0) + (tgCounts.ADMIN || 0)}`,
  ];

  const buttons: InlineButton[][] = publicOrigin
    ? [[{text: 'Open Admin Dashboard', url: `${publicOrigin}/`}]]
    : [];
  await sendTelegramMessage(botToken, chatId, lines.join('\n'), buttons);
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
      [[{text: t.btnCancel, callback_data: 'action:cancel'}]],
      activeWizardMessageId,
    );
  };

  if (!cleanId || cleanId.length > 80 || !password || password.length > 200) {
    await showFailedInPlace();
    return;
  }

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

  let tgRole: TelegramLinkRole = 'STUDENT';
  let linkedRecordId = cred.account_id;
  let sectionId: string | null = null;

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
  // Permanent standalone Linked Account Confirmation
  await sendTelegramMessage(botToken, chatId, successMsg);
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
      [[{text: t.btnCancel, callback_data: 'action:cancel'}]],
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
        `• ENR ID: <code>${escapeHtml(row.record_id)}</code>`,
        `• Grade / Section: Grade ${safeGrade}${escapeHtml(safeSection)}`,
        `• Stream: ${escapeHtml(safeStream)}`,
      ].join('\n');
      // Standalone permanent Found ENR-... ID Result
      await sendTelegramMessage(botToken, chatId, msg);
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
              chatId,
              ctx.lang,
              publicOrigin,
              ctx.link,
              isAdminChat,
              targetMsgId,
              statusBanner,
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
          chatId,
          nextLang,
          publicOrigin,
          updatedLink,
          isAdminChat,
          cq.message?.message_id ?? ctx.state.activeWizardMessageId,
          nt.langSaved,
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
      } else if (data === 'menu:student') {
        if (isVerifiedStudentLink(ctx.link)) {
          await editOrSendWithKeyboard(
            botToken,
            chatId,
            `${t.schoolTitle}\n`,
            buildMainMenuKeyboard(ctx.lang, publicOrigin, ctx.link, isAdminChat),
            cq.message?.message_id,
          );
        } else {
          await cleanupDraftR2Files(env.MEDIA, ctx.state.reg);
          await sendBotTransientPrompt(
            botToken,
            env,
            chatId,
            ctx.lang,
            {
              step: 'link_id',
              pendingLinkRoleHint: 'STUDENT',
              findIdAttempts: ctx.state.findIdAttempts,
            },
            ctx.link,
            t.linkPromptId,
            [[{text: t.btnCancel, callback_data: 'action:cancel'}]],
            ctx.state,
            cq.message?.message_id,
          );
        }
      } else if (data === 'menu:teacher') {
        if (isVerifiedTeacherLink(ctx.link)) {
          await sendTeacherClasses(botToken, chatId, env, ctx.link!.linked_record_id);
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
            [[{text: t.btnCancel, callback_data: 'action:cancel'}]],
            ctx.state,
            cq.message?.message_id,
          );
        }
      } else if (data === 'action:marks') {
        if (isVerifiedStudentLink(ctx.link)) {
          await sendStudentMarks(botToken, chatId, ctx.lang, env, ctx.link!.linked_record_id);
        } else {
          await sendTelegramMessage(botToken, chatId, t.notLinkedStudent);
        }
      } else if (data === 'action:tasks') {
        if (isVerifiedStudentLink(ctx.link)) {
          await sendStudentTasks(botToken, chatId, ctx.lang, env, ctx.link!.section_id);
        } else {
          await sendTelegramMessage(botToken, chatId, t.notLinkedStudent);
        }
      } else if (data === 'action:notices') {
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
          await sendTelegramMessage(botToken, chatId, t.notLinkedStudent);
        }
      } else if (data === 'action:myclasses') {
        if (isVerifiedTeacherLink(ctx.link)) {
          await sendTeacherClasses(botToken, chatId, env, ctx.link!.linked_record_id);
        } else {
          await sendTelegramMessage(botToken, chatId, t.notLinkedTeacher);
        }
      } else if (data === 'action:pending') {
        if (isAdminChat || isVerifiedAdminLink(ctx.link)) {
          await sendAdminPendingApprovals(botToken, chatId, env, publicOrigin);
        } else {
          await sendTelegramMessage(botToken, chatId, t.adminOnly);
        }
      } else if (data === 'action:summary') {
        if (isAdminChat || isVerifiedAdminLink(ctx.link)) {
          await sendAdminSummary(botToken, chatId, env, publicOrigin);
        } else {
          await sendTelegramMessage(botToken, chatId, t.adminOnly);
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
        await sendTelegramMessage(botToken, chatId, t.cleanedMsg);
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
        await sendTelegramMessage(botToken, chatId, t.unlinked);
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
          chatId,
          ctx.lang,
          publicOrigin,
          ctx.link,
          isAdminChat,
          cq.message?.message_id ?? ctx.state.activeWizardMessageId,
          t.cancelled,
        );
      }

      return new Response(JSON.stringify({ok: true}), {
        status: 200,
        headers: {'Content-Type': 'application/json; charset=utf-8'},
      });
    }

    const msg = update.message;
    const chatId = msg?.chat?.id != null ? String(msg.chat.id) : '';
    const text = typeof msg?.text === 'string' ? msg.text.trim() : '';
    const hasMedia = Boolean(
      (Array.isArray(msg?.photo) && msg.photo.length > 0) || msg?.document?.file_id,
    );
    if (!chatId || (!text && !hasMedia)) {
      return new Response(JSON.stringify({ok: true}), {
        status: 200,
        headers: {'Content-Type': 'application/json; charset=utf-8'},
      });
    }

    const ctx = await getChatContext(env.DB, chatId);
    const isAdminChat = isConfiguredAdminChat(env, chatId);
    const t = LABELS[ctx.lang];

    // If single-message `/link ID PASSWORD`, delete previous transient prompt + password message immediately
    if (/^\/link(?:@\w+)?\s+\S+\s+\S+/i.test(text)) {
      await cleanTrackedMessages(botToken, chatId, deleteTelegramMessage, [msg?.message_id]);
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
      '/guide',
      '/verify',
      '/about',
      '/link',
      '/unlink',
      '/marks',
      '/tasks',
      '/notices',
      '/myclasses',
      '/pending',
      '/summary',
    ]);
    const rawFirstToken = text.startsWith('/') ? text.split(/\s+/)[0].split('@')[0].toLowerCase() : '';
    const shouldHandleAsSlashCommand =
      text.startsWith('/') &&
      (ctx.state.reg?.step !== 'portal_password' || KNOWN_BOT_COMMANDS.has(rawFirstToken));

    if (shouldHandleAsSlashCommand) {
      const [rawCmd, ...args] = text.split(/\s+/);
      const cmd = rawCmd.split('@')[0].toLowerCase();
      const argText = args.join(' ').trim();

      if (cmd === '/start') {
        await cleanTrackedMessages(botToken, chatId, deleteTelegramMessage, collectBotTransientIds(ctx.state));
        await cleanupDraftR2Files(env.MEDIA, ctx.state.reg);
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
        await sendTelegramMessage(
          botToken,
          chatId,
          `${t.schoolTitle}\n${t.welcomeIntro}`,
          buildMainMenuKeyboard(ctx.lang, publicOrigin, ctx.link, isAdminChat),
        );
      } else if (cmd === '/clean') {
        await cleanTrackedMessages(botToken, chatId, deleteTelegramMessage, [
          ...collectBotTransientIds(ctx.state),
          msg?.message_id,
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
        await sendTelegramMessage(botToken, chatId, t.cleanedMsg);
      } else if (cmd === '/cancel') {
        await cleanTrackedMessages(botToken, chatId, deleteTelegramMessage, [msg?.message_id]);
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
            msg?.message_id,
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
          await sendTelegramMessage(botToken, chatId, LABELS[nextLang].langSaved);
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
            msg?.message_id,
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
            msg?.message_id,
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
            [[{text: t.btnCancel, callback_data: 'action:cancel'}]],
            ctx.state,
            undefined,
            msg?.message_id,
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
          [[{text: t.btnCancel, callback_data: 'action:cancel'}]],
          ctx.state,
          undefined,
          msg?.message_id,
        );
      } else if (cmd === '/register' || cmd === '/enroll') {
        await cleanTrackedMessages(botToken, chatId, deleteTelegramMessage, [
          ...collectBotTransientIds(ctx.state),
          msg?.message_id,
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
        cmd === '/guide' ||
        cmd === '/verify' ||
        cmd === '/about'
      ) {
        const buttons: InlineButton[][] = [];
        if (publicOrigin) {
          if (cmd === '/guide') buttons.push([{text: t.btnGuide, url: `${publicOrigin}/?guide=1`}]);
          if (cmd === '/verify') buttons.push([{text: t.btnVerify, url: `${publicOrigin}/?verify=1`}]);
          if (cmd === '/about') buttons.push([{text: t.btnAbout, url: `${publicOrigin}/?about=1`}]);
        }
        await sendTelegramMessage(botToken, chatId, t.guideMsg, buttons);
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
            [[{text: t.btnCancel, callback_data: 'action:cancel'}]],
            ctx.state,
            undefined,
            msg?.message_id,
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
            [[{text: t.btnCancel, callback_data: 'action:cancel'}]],
            ctx.state,
            undefined,
            msg?.message_id,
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
        await sendTelegramMessage(botToken, chatId, t.unlinked);
      } else if (cmd === '/marks') {
        if (isVerifiedStudentLink(ctx.link)) {
          await sendStudentMarks(botToken, chatId, ctx.lang, env, ctx.link!.linked_record_id);
        } else {
          await sendTelegramMessage(botToken, chatId, t.notLinkedStudent);
        }
      } else if (cmd === '/tasks') {
        if (isVerifiedStudentLink(ctx.link)) {
          await sendStudentTasks(botToken, chatId, ctx.lang, env, ctx.link!.section_id);
        } else {
          await sendTelegramMessage(botToken, chatId, t.notLinkedStudent);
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
          await sendTelegramMessage(botToken, chatId, t.notLinkedStudent);
        }
      } else if (cmd === '/myclasses') {
        if (isVerifiedTeacherLink(ctx.link)) {
          await sendTeacherClasses(botToken, chatId, env, ctx.link!.linked_record_id);
        } else {
          await sendTelegramMessage(botToken, chatId, t.notLinkedTeacher);
        }
      } else if (cmd === '/pending') {
        if (isAdminChat || isVerifiedAdminLink(ctx.link)) {
          await sendAdminPendingApprovals(botToken, chatId, env, publicOrigin);
        } else {
          await sendTelegramMessage(botToken, chatId, t.adminOnly);
        }
      } else if (cmd === '/summary') {
        if (isAdminChat || isVerifiedAdminLink(ctx.link)) {
          await sendAdminSummary(botToken, chatId, env, publicOrigin);
        } else {
          await sendTelegramMessage(botToken, chatId, t.adminOnly);
        }
      } else {
        await sendTelegramMessage(
          botToken,
          chatId,
          `${t.schoolTitle}\n${t.welcomeIntro}`,
          buildMainMenuKeyboard(ctx.lang, publicOrigin, ctx.link, isAdminChat),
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
        },
        botToken,
        chatId,
        ctx.lang,
        ctx.state.reg,
        env,
        wizardDeps,
        persistDraft,
      );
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
        msg?.message_id,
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
        [[{text: t.btnCancel, callback_data: 'action:cancel'}]],
        ctx.state,
        undefined,
        msg?.message_id,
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
          [[{text: t.btnCancel, callback_data: 'action:cancel'}]],
          ctx.state,
          undefined,
          msg?.message_id,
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
          [[{text: t.btnCancel, callback_data: 'action:cancel'}]],
          ctx.state,
          undefined,
          msg?.message_id,
        );
      }
    } else if (ctx.state.step === 'findid_phone') {
      await cleanTrackedMessages(botToken, chatId, deleteTelegramMessage, [msg?.message_id]);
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
        [[{text: t.btnCancel, callback_data: 'action:cancel'}]],
        ctx.state,
        undefined,
        msg?.message_id,
      );
    } else if (ctx.state.step === 'link_password') {
      await cleanTrackedMessages(botToken, chatId, deleteTelegramMessage, [msg?.message_id]);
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
        msg?.message_id,
      );
    } else {
      await sendTelegramMessage(
        botToken,
        chatId,
        `${t.schoolTitle}\n${t.welcomeIntro}`,
        buildMainMenuKeyboard(ctx.lang, publicOrigin, ctx.link, isAdminChat),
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
    `• Code: <code>${escapeHtml(params.applicationCode)}</code>`,
    `• Category: ${escapeHtml(category)}`,
    `• Requested Grade: Grade ${params.grade}`,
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
    `• Ref: <code>${escapeHtml(params.txRef)}</code>`,
    `• Amount: <b>${params.amountEtb.toFixed(2)} ETB</b>`,
  ];
  if (params.matchedApplicationCode) {
    lines.push(`• Matched App: <code>${escapeHtml(params.matchedApplicationCode)}</code>`);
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
      `• ${escapeHtml(params.title)} [${escapeHtml(params.category.replace('_', ' '))}]`,
      `• Teacher: ${escapeHtml(params.authorName)}`,
    ];
    if (params.dueDateEc) {
      lines.push(`• Due (E.C.): <code>${escapeHtml(params.dueDateEc)}</code>`);
    }
    await sendTelegramMessage(botToken, row.chat_id, lines.join('\n'));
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

    const targetSet = new Set(params.targetTeacherIds);
    for (const r of staffLinks.results || []) {
      if (targetSet.size === 0 || targetSet.has(r.linked_record_id)) {
        recipients.set(r.chat_id, normalizeTelegramLang(r.preferred_lang));
      }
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

    const secSet = new Set(params.targetSectionIds);
    const stuSet = new Set(params.targetStudentIds);
    for (const r of stuLinks.results || []) {
      const matchByStudent = stuSet.size > 0 && stuSet.has(r.linked_record_id);
      const matchBySection = secSet.size > 0 && r.section_id && secSet.has(r.section_id);
      const matchAll = stuSet.size === 0 && secSet.size === 0;
      if (matchByStudent || matchBySection || matchAll || params.studentScope === 'ALL') {
        recipients.set(r.chat_id, normalizeTelegramLang(r.preferred_lang));
      }
    }
  }

  let sentCount = 0;
  const urgency = params.priority === 'URGENT' ? '🚨 [URGENT] ' : '📢 ';
  const msgText = `${urgency}<b>${escapeHtml(params.title)}</b>\n\n${escapeHtml(
    params.bodyText.slice(0, 1200),
  )}\n\n— Biftu Bari Secondary School`;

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

  let body: {action?: unknown} = {};
  if (request.method === 'POST') {
    body = (await request.json().catch(() => ({}))) as {action?: unknown};
  }
  const action =
    request.method === 'GET'
      ? 'status'
      : body.action === 'status' || body.action === 'test_alert'
        ? body.action
        : 'setup';

  const botToken = env.TELEGRAM_BOT_TOKEN?.trim() || '';
  const webhookSecret = env.TELEGRAM_WEBHOOK_SECRET?.trim() || '';
  const adminChatConfigured = Boolean(env.TELEGRAM_ADMIN_CHAT_ID?.trim());

  const linkCountsRes = await env.DB.prepare(
    `SELECT role, COUNT(*) AS cnt
     FROM telegram_links
     WHERE linked_record_id != 'DRAFT' AND linked_record_id NOT LIKE 'APP-%'
     GROUP BY role`,
  ).all<{role: string; cnt: number}>();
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
      pendingUpdateCount: Number(infoRes.result?.pending_update_count || 0),
      lastErrorMessage: infoRes.result?.last_error_message || null,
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
