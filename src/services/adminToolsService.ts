import type {
  AssistantMemoryCategory,
  AssistantMemoryItem,
  AssistantProposedAction,
  CloudSyncConfig,
} from '../types/school';
import {
  fetchAdminCbeSmsLog,
  resolveEnrollmentWorkerBaseUrl,
  type ForwardedCbeSmsAlertItem,
} from './onlineEnrollmentService';

function adminHeaders(
  cloudSync: CloudSyncConfig,
  deviceId: string,
  role: 'Admin' | 'MASTER_ADMIN' = 'Admin',
): Record<string, string> {
  const headers: Record<string, string> = {
    'X-School-Device-Id': deviceId,
    'X-School-Role': role,
  };
  if (cloudSync.publicKey?.trim()) {
    headers['X-School-Sync-Key'] = cloudSync.publicKey.trim();
  }
  return headers;
}

function formatAdminEndpointError(
  status: number,
  data: {error?: string; code?: string} | null,
  isAiRoute = true,
): string {
  const code = typeof data?.code === 'string' ? data.code : '';
  if (status === 404) {
    if (code === 'model_not_found') {
      return 'Configured AI model was not found. Check GEMINI_MODEL on the Worker.';
    }
    if (code === 'receipt_not_found') {
      return data?.error || 'Receipt image not found in storage.';
    }
    if (code === 'route_not_deployed' || isAiRoute) {
      return 'This endpoint is not deployed on the Worker yet. Please redeploy cloudflare-worker.';
    }
  }
  if (data?.error && typeof data.error === 'string') {
    return data.error;
  }
  return `HTTP ${status}`;
}

export type CbeCheckStatus =
  | 'CBE SMS MATCHED'
  | 'AMOUNT MISMATCH'
  | 'ALREADY USED'
  | 'NOT FOUND IN SMS YET';

export interface CbeCheckResult {
  ok: boolean;
  status?: CbeCheckStatus;
  txRef?: string;
  amountEtb?: number;
  expectedAmount?: number;
  paidAt?: string | null;
  matchedApplicationCode?: string | null;
  error?: string;
}

export async function checkCbePaymentSms(
  cloudSync: CloudSyncConfig,
  deviceId: string,
  params: {ref: string; expected: number; appCode: string},
): Promise<CbeCheckResult> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {ok: false, error: 'Offline. Connect to verify CBE SMS.'};
  }
  const baseUrl = resolveEnrollmentWorkerBaseUrl(cloudSync);
  if (!baseUrl || !cloudSync.publicKey?.trim()) {
    return {ok: false, error: 'Cloud sync is not configured.'};
  }
  try {
    const qs = new URLSearchParams({
      ref: params.ref.trim().toUpperCase(),
      expected: String(params.expected || 0),
      appCode: params.appCode.trim().toUpperCase(),
    });
    const res = await fetch(`${baseUrl}/admin/payments/check?${qs.toString()}`, {
      method: 'GET',
      headers: adminHeaders(cloudSync, deviceId),
      cache: 'no-store',
    });
    const data = (await res.json()) as CbeCheckResult;
    if (!res.ok || !data.ok) {
      return {ok: false, error: data.error || `HTTP ${res.status}`};
    }
    return data;
  } catch {
    return {ok: false, error: 'Could not reach payment check endpoint.'};
  }
}

export type ForwardedCbeSmsItem = ForwardedCbeSmsAlertItem;

export async function fetchForwardedCbeSmsAlerts(
  cloudSync: CloudSyncConfig,
  deviceId: string,
  sessionEpoch?: number,
): Promise<{ok: boolean; items: ForwardedCbeSmsItem[]; error?: string}> {
  return fetchAdminCbeSmsLog(cloudSync, deviceId, {
    timeoutMs: 15_000,
    sessionEpoch,
  });
}

export interface BulkAutoMatchCbeSmsResponse {
  ok: boolean;
  results: Record<string, CbeCheckResult>;
  matchedCount: number;
  mismatchCount: number;
  notFoundCount: number;
  error?: string;
}

export async function bulkAutoMatchAllCbeSms(
  cloudSync: CloudSyncConfig,
  deviceId: string,
  pendingApplications: Array<{
    applicationCode: string;
    expectedFeeEtb: number;
    paymentTxRef?: string | null;
    applicantPaymentTxRef?: string;
  }>,
  sessionEpoch?: number,
): Promise<BulkAutoMatchCbeSmsResponse> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      ok: false,
      results: {},
      matchedCount: 0,
      mismatchCount: 0,
      notFoundCount: 0,
      error: 'Offline. Connect to internet to auto-match CBE SMS alerts.',
    };
  }
  const baseUrl = resolveEnrollmentWorkerBaseUrl(cloudSync);
  if (!baseUrl || !cloudSync.publicKey?.trim()) {
    return {
      ok: false,
      results: {},
      matchedCount: 0,
      mismatchCount: 0,
      notFoundCount: 0,
      error: 'Cloud sync is not configured.',
    };
  }

  // Primary: single-pass server endpoint POST /admin/payments/auto-match-all
  try {
    const res = await fetch(`${baseUrl}/admin/payments/auto-match-all`, {
      method: 'POST',
      headers: {
        ...adminHeaders(cloudSync, deviceId),
        ...(typeof sessionEpoch === 'number' && sessionEpoch > 0
          ? {'X-Session-Epoch': String(sessionEpoch)}
          : {}),
      },
      cache: 'no-store',
    });
    if (res.status !== 404) {
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        results?: Record<string, CbeCheckResult>;
        matchedCount?: number;
        mismatchCount?: number;
        notFoundCount?: number;
        error?: string;
      } | null;
      if (res.ok && data?.ok && data.results) {
        return {
          ok: true,
          results: data.results,
          matchedCount: Number(data.matchedCount || 0),
          mismatchCount: Number(data.mismatchCount || 0),
          notFoundCount: Number(data.notFoundCount || 0),
        };
      }
      return {
        ok: false,
        results: {},
        matchedCount: 0,
        mismatchCount: 0,
        notFoundCount: 0,
        error: data?.error || `HTTP ${res.status}`,
      };
    }
  } catch {
    // Fall through to client-side matching against GET /admin/payments/cbe-sms
  }

  // Fallback when Worker route is not redeployed yet: match against latest 50 CBE SMS logs + per-ref fallback
  const smsLog = await fetchAdminCbeSmsLog(cloudSync, deviceId, {sessionEpoch});
  if (!smsLog.ok) {
    return {
      ok: false,
      results: {},
      matchedCount: 0,
      mismatchCount: 0,
      notFoundCount: 0,
      error: smsLog.error || 'Could not load forwarded CBE SMS alerts.',
    };
  }

  const smsByRef = new Map<string, ForwardedCbeSmsItem>();
  for (const item of smsLog.items) {
    const key = (item.txRef || '').trim().toUpperCase();
    if (key) smsByRef.set(key, item);
  }

  const results: Record<string, CbeCheckResult> = {};
  let matchedCount = 0;
  let mismatchCount = 0;
  let notFoundCount = 0;

  for (const app of pendingApplications) {
    const appCode = app.applicationCode.trim().toUpperCase();
    const txRef = (app.paymentTxRef || app.applicantPaymentTxRef || '').trim().toUpperCase();
    if (!txRef) {
      results[appCode] = {ok: true, status: 'NOT FOUND IN SMS YET', txRef: ''};
      notFoundCount += 1;
      continue;
    }
    const sms = smsByRef.get(txRef);
    if (!sms) {
      // Check individual record in case it sits outside top 50
      const single = await checkCbePaymentSms(cloudSync, deviceId, {
        ref: txRef,
        expected: app.expectedFeeEtb,
        appCode,
      });
      results[appCode] = single;
      if (single.status === 'CBE SMS MATCHED') matchedCount += 1;
      else if (single.status === 'AMOUNT MISMATCH' || single.status === 'ALREADY USED') mismatchCount += 1;
      else notFoundCount += 1;
      continue;
    }
    if (sms.matchedApplicationCode && sms.matchedApplicationCode !== appCode) {
      results[appCode] = {
        ok: true,
        status: 'ALREADY USED',
        txRef: sms.txRef,
        amountEtb: sms.amountEtb,
        expectedAmount: app.expectedFeeEtb,
        paidAt: sms.paidAt,
        matchedApplicationCode: sms.matchedApplicationCode,
      };
      mismatchCount += 1;
      continue;
    }
    if (app.expectedFeeEtb > 0 && Math.abs(sms.amountEtb - app.expectedFeeEtb) > 0.01) {
      results[appCode] = {
        ok: true,
        status: 'AMOUNT MISMATCH',
        txRef: sms.txRef,
        amountEtb: sms.amountEtb,
        expectedAmount: app.expectedFeeEtb,
        paidAt: sms.paidAt,
      };
      mismatchCount += 1;
      continue;
    }
    results[appCode] = {
      ok: true,
      status: 'CBE SMS MATCHED',
      txRef: sms.txRef,
      amountEtb: sms.amountEtb,
      expectedAmount: app.expectedFeeEtb,
      paidAt: sms.paidAt,
      matchedApplicationCode: sms.matchedApplicationCode,
    };
    matchedCount += 1;
  }

  return {ok: true, results, matchedCount, mismatchCount, notFoundCount};
}

export interface ReceiptAiHint {
  txRef: string | null;
  amountEtb: number | null;
  paidAt: string | null;
  destinationDigits: string | null;
  matchesSchoolAccount: boolean;
  flag: 'NON_SCHOOL_ACCOUNT' | null;
}

export async function readReceiptWithAi(
  cloudSync: CloudSyncConfig,
  deviceId: string,
  applicationCode: string,
): Promise<{ok: boolean; hint?: ReceiptAiHint; error?: string}> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {ok: false, error: 'Offline. Connect to read receipt.'};
  }
  const baseUrl = resolveEnrollmentWorkerBaseUrl(cloudSync);
  if (!baseUrl || !cloudSync.publicKey?.trim()) {
    return {ok: false, error: 'Cloud sync is not configured.'};
  }
  try {
    const res = await fetch(`${baseUrl}/admin/payments/read-receipt`, {
      method: 'POST',
      headers: {
        ...adminHeaders(cloudSync, deviceId),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({applicationCode: applicationCode.trim().toUpperCase()}),
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      hint?: ReceiptAiHint;
      error?: string;
      code?: string;
    } | null;
    if (!res.ok || !data?.ok || !data.hint) {
      return {ok: false, error: formatAdminEndpointError(res.status, data, true)};
    }
    return {ok: true, hint: data.hint};
  } catch {
    return {ok: false, error: 'Could not read receipt right now.'};
  }
}

export interface RemoteRecycleBinItem {
  collection: string;
  recordId: string;
  displayName: string;
  deletedAt: string;
  purgeAt: string;
  daysLeft: number;
  updatedAt: string;
}

export async function fetchRemoteRecycleBin(
  cloudSync: CloudSyncConfig,
  deviceId: string,
): Promise<{ok: boolean; items?: RemoteRecycleBinItem[]; error?: string}> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {ok: false, error: 'Offline'};
  }
  const baseUrl = resolveEnrollmentWorkerBaseUrl(cloudSync);
  if (!baseUrl || !cloudSync.publicKey?.trim()) {
    return {ok: false, error: 'Cloud sync is not configured.'};
  }
  try {
    const res = await fetch(`${baseUrl}/admin/recycle-bin`, {
      method: 'GET',
      headers: adminHeaders(cloudSync, deviceId),
      cache: 'no-store',
    });
    const data = (await res.json()) as {ok?: boolean; items?: RemoteRecycleBinItem[]; error?: string};
    if (!res.ok || !data.ok) {
      return {ok: false, error: data.error || `HTTP ${res.status}`};
    }
    return {ok: true, items: Array.isArray(data.items) ? data.items : []};
  } catch {
    return {ok: false, error: 'Could not load cloud recycle bin.'};
  }
}

export async function restoreRemoteRecycleBinItem(
  cloudSync: CloudSyncConfig,
  deviceId: string,
  collection: string,
  recordId: string,
): Promise<{ok: boolean; error?: string}> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {ok: false, error: 'Offline'};
  }
  const baseUrl = resolveEnrollmentWorkerBaseUrl(cloudSync);
  if (!baseUrl || !cloudSync.publicKey?.trim()) {
    return {ok: false, error: 'Cloud sync is not configured.'};
  }
  try {
    const res = await fetch(`${baseUrl}/admin/recycle-bin/restore`, {
      method: 'POST',
      headers: {
        ...adminHeaders(cloudSync, deviceId),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({collection, recordId}),
    });
    const data = (await res.json()) as {ok?: boolean; error?: string};
    return res.ok && data.ok ? {ok: true} : {ok: false, error: data.error || `HTTP ${res.status}`};
  } catch {
    return {ok: false, error: 'Network error restoring record.'};
  }
}

export async function purgeRemoteRecycleBinItem(
  cloudSync: CloudSyncConfig,
  deviceId: string,
  collection: string,
  recordId: string,
): Promise<{ok: boolean; error?: string}> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {ok: false, error: 'Offline'};
  }
  const baseUrl = resolveEnrollmentWorkerBaseUrl(cloudSync);
  if (!baseUrl || !cloudSync.publicKey?.trim()) {
    return {ok: false, error: 'Cloud sync is not configured.'};
  }
  try {
    const res = await fetch(`${baseUrl}/admin/recycle-bin/purge`, {
      method: 'POST',
      headers: {
        ...adminHeaders(cloudSync, deviceId),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({collection, recordId}),
    });
    const data = (await res.json()) as {ok?: boolean; error?: string};
    return res.ok && data.ok ? {ok: true} : {ok: false, error: data.error || `HTTP ${res.status}`};
  } catch {
    return {ok: false, error: 'Network error deleting record.'};
  }
}

export type AdminAiLanguage = 'om' | 'am' | 'en';

export async function requestAdminAiAssist(
  cloudSync: CloudSyncConfig,
  deviceId: string,
  payload: {
    mode: 'official_letter' | 'analytics_insight';
    language: AdminAiLanguage;
    letterType?: string;
    topic?: string;
    metrics?: Record<string, unknown>;
  },
): Promise<{ok: boolean; text?: string; error?: string}> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {ok: false, error: 'Offline. Connect to use AI Assistant.'};
  }
  const baseUrl = resolveEnrollmentWorkerBaseUrl(cloudSync);
  if (!baseUrl || !cloudSync.publicKey?.trim()) {
    return {ok: false, error: 'Cloud sync is not configured.'};
  }
  try {
    const res = await fetch(`${baseUrl}/admin/ai-assist`, {
      method: 'POST',
      headers: {
        ...adminHeaders(cloudSync, deviceId),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      text?: string;
      error?: string;
      code?: string;
    } | null;
    if (!res.ok || !data?.ok) {
      return {ok: false, error: formatAdminEndpointError(res.status, data, true)};
    }
    return {ok: true, text: data.text || ''};
  } catch {
    return {ok: false, error: 'Could not reach AI Assistant.'};
  }
}

export async function streamAdminAiChat(
  cloudSync: CloudSyncConfig,
  deviceId: string,
  payload: {
    language: AdminAiLanguage;
    messages: Array<{role: 'user' | 'model'; text: string}>;
    snapshot?: Record<string, unknown>;
    liveContext?: Record<string, unknown>;
    memoryRules?: Array<{category: AssistantMemoryCategory; content: string}>;
  },
  onChunk: (delta: string) => void,
  signal?: AbortSignal,
  onActions?: (actions: AssistantProposedAction[]) => void,
  role: 'Admin' | 'MASTER_ADMIN' = 'Admin',
): Promise<{ok: boolean; aborted?: boolean; error?: string}> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {ok: false, error: 'Offline. Connect to chat with Assistant.'};
  }
  const baseUrl = resolveEnrollmentWorkerBaseUrl(cloudSync);
  if (!baseUrl || !cloudSync.publicKey?.trim()) {
    return {ok: false, error: 'Cloud sync is not configured.'};
  }
  try {
    const res = await fetch(`${baseUrl}/admin/ai-chat`, {
      method: 'POST',
      headers: {
        ...adminHeaders(cloudSync, deviceId, role),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal,
    });
    if (!res.ok) {
      const errData = (await res.json().catch(() => null)) as {
        error?: string;
        code?: string;
      } | null;
      return {ok: false, error: formatAdminEndpointError(res.status, errData, true)};
    }
    if (!res.body) {
      return {ok: false, error: 'Streaming response unavailable.'};
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, {stream: true});
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const raw = trimmed.slice(5).trim();
        if (!raw || raw === '[DONE]') continue;
        try {
          const parsed = JSON.parse(raw) as {
            candidates?: Array<{content?: {parts?: Array<{text?: string}>}}>;
            assistantActions?: AssistantProposedAction[];
          };
          if (Array.isArray(parsed.assistantActions) && parsed.assistantActions.length > 0) {
            onActions?.(parsed.assistantActions);
          }
          const text = parsed.candidates?.[0]?.content?.parts?.[0]?.text;
          if (text) onChunk(text);
        } catch {
          // ignore partial SSE JSON
        }
      }
    }
    return {ok: true};
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return {ok: false, aborted: true};
    }
    return {ok: false, error: 'Could not reach Assistant right now.'};
  }
}

export async function fetchAssistantMemory(
  cloudSync: CloudSyncConfig,
  deviceId: string,
): Promise<{ok: boolean; items: AssistantMemoryItem[]; error?: string}> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {ok: false, items: [], error: 'Offline'};
  }
  const baseUrl = resolveEnrollmentWorkerBaseUrl(cloudSync);
  if (!baseUrl || !cloudSync.publicKey?.trim()) {
    return {ok: false, items: [], error: 'Cloud sync is not configured.'};
  }
  try {
    const res = await fetch(`${baseUrl}/admin/assistant-memory`, {
      method: 'GET',
      headers: adminHeaders(cloudSync, deviceId),
      cache: 'no-store',
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      items?: AssistantMemoryItem[];
      error?: string;
    } | null;
    if (!res.ok || !data?.ok) {
      return {ok: false, items: [], error: data?.error || `HTTP ${res.status}`};
    }
    return {ok: true, items: Array.isArray(data.items) ? data.items : []};
  } catch {
    return {ok: false, items: [], error: 'Could not load Assistant memory.'};
  }
}

export async function saveAssistantMemory(
  cloudSync: CloudSyncConfig,
  deviceId: string,
  payload: {
    memoryId?: string;
    category: AssistantMemoryCategory;
    content: string;
    isActive?: boolean;
  },
): Promise<{ok: boolean; item?: AssistantMemoryItem; error?: string}> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {ok: false, error: 'Offline — saved locally only until reconnected.'};
  }
  const baseUrl = resolveEnrollmentWorkerBaseUrl(cloudSync);
  if (!baseUrl || !cloudSync.publicKey?.trim()) {
    return {ok: false, error: 'Cloud sync is not configured.'};
  }
  try {
    const res = await fetch(`${baseUrl}/admin/assistant-memory`, {
      method: 'POST',
      headers: {
        ...adminHeaders(cloudSync, deviceId),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      item?: AssistantMemoryItem;
      error?: string;
    } | null;
    if (!res.ok || !data?.ok || !data.item) {
      return {ok: false, error: data?.error || `HTTP ${res.status}`};
    }
    return {ok: true, item: data.item};
  } catch {
    return {ok: false, error: 'Could not save memory rule to cloud.'};
  }
}

export async function updateAssistantMemory(
  cloudSync: CloudSyncConfig,
  deviceId: string,
  memoryId: string,
  patch: {category?: AssistantMemoryCategory; content?: string; isActive?: boolean},
): Promise<{ok: boolean; item?: AssistantMemoryItem; error?: string}> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {ok: false, error: 'Offline'};
  }
  const baseUrl = resolveEnrollmentWorkerBaseUrl(cloudSync);
  if (!baseUrl || !cloudSync.publicKey?.trim()) {
    return {ok: false, error: 'Cloud sync is not configured.'};
  }
  try {
    const res = await fetch(
      `${baseUrl}/admin/assistant-memory/${encodeURIComponent(memoryId)}`,
      {
        method: 'PATCH',
        headers: {
          ...adminHeaders(cloudSync, deviceId),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(patch),
      },
    );
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      item?: AssistantMemoryItem;
      error?: string;
    } | null;
    if (!res.ok || !data?.ok || !data.item) {
      return {ok: false, error: data?.error || `HTTP ${res.status}`};
    }
    return {ok: true, item: data.item};
  } catch {
    return {ok: false, error: 'Could not update memory rule.'};
  }
}

export async function deleteAssistantMemory(
  cloudSync: CloudSyncConfig,
  deviceId: string,
  memoryId: string,
): Promise<{ok: boolean; error?: string}> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {ok: false, error: 'Offline'};
  }
  const baseUrl = resolveEnrollmentWorkerBaseUrl(cloudSync);
  if (!baseUrl || !cloudSync.publicKey?.trim()) {
    return {ok: false, error: 'Cloud sync is not configured.'};
  }
  try {
    const res = await fetch(
      `${baseUrl}/admin/assistant-memory/${encodeURIComponent(memoryId)}`,
      {
        method: 'DELETE',
        headers: adminHeaders(cloudSync, deviceId),
      },
    );
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      error?: string;
    } | null;
    if (!res.ok || !data?.ok) {
      return {ok: false, error: data?.error || `HTTP ${res.status}`};
    }
    return {ok: true};
  } catch {
    return {ok: false, error: 'Could not delete memory rule.'};
  }
}

export interface TelegramBotRichMediaConfig {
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

export interface TelegramSectionCardEntry {
  source: 'auto' | 'custom';
  mediaType: 'photo' | 'animation';
  fileId?: string;
  r2Key?: string;
  contentType?: string;
  size?: number;
  updatedAt?: string;
}

export interface TelegramBotStatusResult {
  ok: boolean;
  configured: boolean;
  botTokenConfigured: boolean;
  webhookSecretConfigured: boolean;
  adminChatConfigured: boolean;
  botUsername?: string | null;
  botFirstName?: string | null;
  webhookUrl?: string;
  expectedWebhookUrl?: string;
  webhookSynced?: boolean;
  pendingUpdateCount?: number;
  lastErrorMessage?: string | null;
  linkedCounts?: {
    students: number;
    teachers: number;
    admins: number;
  };
  testAlertSent?: boolean;
  mediaSaved?: boolean;
  mediaConfig?: TelegramBotRichMediaConfig;
  sectionMedia?: Record<string, TelegramSectionCardEntry>;
  message?: string;
  error?: string;
}

export async function callAdminTelegramSetup(
  cloudSync: CloudSyncConfig,
  deviceId: string,
  action: 'status' | 'setup' | 'test_alert' | 'save_media',
  role: 'Admin' | 'MASTER_ADMIN' = 'Admin',
  mediaPayload?: TelegramBotRichMediaConfig & {
    clearGuideMedia?: boolean;
    clearLogoAnimation?: boolean;
    clearCelebrationSticker?: boolean;
  },
): Promise<TelegramBotStatusResult> {
  const emptyFail = (error: string): TelegramBotStatusResult => ({
    ok: false,
    configured: false,
    botTokenConfigured: false,
    webhookSecretConfigured: false,
    adminChatConfigured: false,
    error,
  });

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return emptyFail('Offline. Connect to internet to manage Telegram Companion Bot.');
  }
  const baseUrl = resolveEnrollmentWorkerBaseUrl(cloudSync);
  if (!baseUrl || !cloudSync.publicKey?.trim()) {
    return emptyFail('Configure Cloudflare Worker URL and Sync Key first.');
  }

  try {
    const res = await fetch(`${baseUrl}/admin/telegram/setup`, {
      method: action === 'status' ? 'GET' : 'POST',
      headers: {
        ...adminHeaders(cloudSync, deviceId, role),
        ...(action === 'status' ? {} : {'Content-Type': 'application/json'}),
        'Cache-Control': 'no-store',
      },
      ...(action === 'status'
        ? {}
        : {body: JSON.stringify({action, ...(mediaPayload || {})})}),
      cache: 'no-store',
    });
    const data = (await res.json().catch(() => null)) as TelegramBotStatusResult | null;
    if (!res.ok || !data) {
      return {
        ...emptyFail(
          data?.error ||
            data?.message ||
            (res.status === 404
              ? 'Telegram setup route not deployed on Worker yet. Redeploy cloudflare-worker.'
              : `HTTP ${res.status}`),
        ),
        botTokenConfigured: Boolean(data?.botTokenConfigured),
        webhookSecretConfigured: Boolean(data?.webhookSecretConfigured),
        adminChatConfigured: Boolean(data?.adminChatConfigured),
        configured: Boolean(data?.configured),
        botUsername: data?.botUsername ?? null,
        mediaConfig: data?.mediaConfig,
        linkedCounts: data?.linkedCounts,
      };
    }
    return data;
  } catch {
    return emptyFail('Could not reach Worker /admin/telegram/setup endpoint.');
  }
}

export async function uploadTelegramGuideMedia(
  cloudSync: CloudSyncConfig,
  deviceId: string,
  file: File,
  role: 'Admin' | 'MASTER_ADMIN' = 'Admin',
): Promise<{ok: boolean; contentType?: string; size?: number; error?: string}> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {ok: false, error: 'Offline. Connect to internet before uploading guide media.'};
  }
  const baseUrl = resolveEnrollmentWorkerBaseUrl(cloudSync);
  if (!baseUrl || !cloudSync.publicKey?.trim()) {
    return {ok: false, error: 'Configure Cloudflare Worker URL and Sync Key first.'};
  }
  const form = new FormData();
  form.set('file', file);
  try {
    const res = await fetch(`${baseUrl}/media/branding/telegramGuideMedia`, {
      method: 'PUT',
      headers: {
        ...adminHeaders(cloudSync, deviceId, role),
        'Cache-Control': 'no-store',
      },
      body: form,
      cache: 'no-store',
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      contentType?: string;
      size?: number;
      error?: string;
    } | null;
    if (!res.ok || !data?.ok) {
      return {ok: false, error: data?.error || `Upload failed (HTTP ${res.status}).`};
    }
    return {ok: true, contentType: data.contentType, size: data.size};
  } catch {
    return {ok: false, error: 'Could not upload guide clip to Worker R2 bucket.'};
  }
}

export async function deleteTelegramGuideMedia(
  cloudSync: CloudSyncConfig,
  deviceId: string,
  role: 'Admin' | 'MASTER_ADMIN' = 'Admin',
): Promise<{ok: boolean; error?: string}> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {ok: false, error: 'Offline. Connect to internet first.'};
  }
  const baseUrl = resolveEnrollmentWorkerBaseUrl(cloudSync);
  if (!baseUrl || !cloudSync.publicKey?.trim()) {
    return {ok: false, error: 'Configure Cloudflare Worker URL and Sync Key first.'};
  }
  try {
    const res = await fetch(`${baseUrl}/media/branding/telegramGuideMedia`, {
      method: 'DELETE',
      headers: {
        ...adminHeaders(cloudSync, deviceId, role),
        'Cache-Control': 'no-store',
      },
      cache: 'no-store',
    });
    const data = (await res.json().catch(() => null)) as {ok?: boolean; error?: string} | null;
    if (!res.ok || !data?.ok) {
      return {ok: false, error: data?.error || `Delete failed (HTTP ${res.status}).`};
    }
    return {ok: true};
  } catch {
    return {ok: false, error: 'Could not remove guide clip from Worker R2 bucket.'};
  }
}

export async function uploadTelegramLogoAnimation(
  cloudSync: CloudSyncConfig,
  deviceId: string,
  file: File,
  role: 'Admin' | 'MASTER_ADMIN' = 'Admin',
): Promise<{
  ok: boolean;
  contentType?: string;
  size?: number;
  fileId?: string | null;
  primedOnTelegram?: boolean;
  adminChatConfigured?: boolean;
  error?: string;
}> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {ok: false, error: 'Offline. Connect to internet before uploading animated logo.'};
  }
  const baseUrl = resolveEnrollmentWorkerBaseUrl(cloudSync);
  if (!baseUrl || !cloudSync.publicKey?.trim()) {
    return {ok: false, error: 'Configure Cloudflare Worker URL and Sync Key first.'};
  }
  const form = new FormData();
  form.set('file', file);
  try {
    const res = await fetch(`${baseUrl}/media/branding/biftu-bari-logo.mp4`, {
      method: 'PUT',
      headers: {
        ...adminHeaders(cloudSync, deviceId, role),
        'Cache-Control': 'no-store',
      },
      body: form,
      cache: 'no-store',
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      contentType?: string;
      size?: number;
      fileId?: string | null;
      primedOnTelegram?: boolean;
      adminChatConfigured?: boolean;
      error?: string;
    } | null;
    if (!res.ok || !data?.ok) {
      return {ok: false, error: data?.error || `Upload failed (HTTP ${res.status}).`};
    }
    return {
      ok: true,
      contentType: data.contentType,
      size: data.size,
      fileId: data.fileId ?? null,
      primedOnTelegram: Boolean(data.primedOnTelegram),
      adminChatConfigured: Boolean(data.adminChatConfigured),
    };
  } catch {
    return {ok: false, error: 'Could not upload animated logo to Worker R2 bucket.'};
  }
}

export async function deleteTelegramLogoAnimation(
  cloudSync: CloudSyncConfig,
  deviceId: string,
  role: 'Admin' | 'MASTER_ADMIN' = 'Admin',
): Promise<{ok: boolean; error?: string}> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {ok: false, error: 'Offline. Connect to internet first.'};
  }
  const baseUrl = resolveEnrollmentWorkerBaseUrl(cloudSync);
  if (!baseUrl || !cloudSync.publicKey?.trim()) {
    return {ok: false, error: 'Configure Cloudflare Worker URL and Sync Key first.'};
  }
  try {
    const res = await fetch(`${baseUrl}/media/branding/biftu-bari-logo.mp4`, {
      method: 'DELETE',
      headers: {
        ...adminHeaders(cloudSync, deviceId, role),
        'Cache-Control': 'no-store',
      },
      cache: 'no-store',
    });
    const data = (await res.json().catch(() => null)) as {ok?: boolean; error?: string} | null;
    if (!res.ok || !data?.ok) {
      return {ok: false, error: data?.error || `Delete failed (HTTP ${res.status}).`};
    }
    return {ok: true};
  } catch {
    return {ok: false, error: 'Could not remove animated logo from Worker R2 bucket.'};
  }
}

export async function uploadTelegramCelebrationSticker(
  cloudSync: CloudSyncConfig,
  deviceId: string,
  file: File,
  role: 'Admin' | 'MASTER_ADMIN' = 'Admin',
): Promise<{
  ok: boolean;
  contentType?: string;
  size?: number;
  fileId?: string | null;
  primedOnTelegram?: boolean;
  adminChatConfigured?: boolean;
  error?: string;
}> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {ok: false, error: 'Offline. Connect to internet before uploading sticker.'};
  }
  const baseUrl = resolveEnrollmentWorkerBaseUrl(cloudSync);
  if (!baseUrl || !cloudSync.publicKey?.trim()) {
    return {ok: false, error: 'Configure Cloudflare Worker URL and Sync Key first.'};
  }
  const form = new FormData();
  form.set('file', file);
  try {
    const res = await fetch(`${baseUrl}/media/branding/celebration-sticker`, {
      method: 'PUT',
      headers: {
        ...adminHeaders(cloudSync, deviceId, role),
        'Cache-Control': 'no-store',
      },
      body: form,
      cache: 'no-store',
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      contentType?: string;
      size?: number;
      fileId?: string | null;
      primedOnTelegram?: boolean;
      adminChatConfigured?: boolean;
      error?: string;
    } | null;
    if (!res.ok || !data?.ok) {
      return {ok: false, error: data?.error || `Upload failed (HTTP ${res.status}).`};
    }
    return {
      ok: true,
      contentType: data.contentType,
      size: data.size,
      fileId: data.fileId ?? null,
      primedOnTelegram: Boolean(data.primedOnTelegram),
      adminChatConfigured: Boolean(data.adminChatConfigured),
    };
  } catch {
    return {ok: false, error: 'Could not upload celebration sticker to Worker R2 bucket.'};
  }
}

export async function deleteTelegramCelebrationSticker(
  cloudSync: CloudSyncConfig,
  deviceId: string,
  role: 'Admin' | 'MASTER_ADMIN' = 'Admin',
): Promise<{ok: boolean; error?: string}> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {ok: false, error: 'Offline. Connect to internet first.'};
  }
  const baseUrl = resolveEnrollmentWorkerBaseUrl(cloudSync);
  if (!baseUrl || !cloudSync.publicKey?.trim()) {
    return {ok: false, error: 'Configure Cloudflare Worker URL and Sync Key first.'};
  }
  try {
    const res = await fetch(`${baseUrl}/media/branding/celebration-sticker`, {
      method: 'DELETE',
      headers: {
        ...adminHeaders(cloudSync, deviceId, role),
        'Cache-Control': 'no-store',
      },
      cache: 'no-store',
    });
    const data = (await res.json().catch(() => null)) as {ok?: boolean; error?: string} | null;
    if (!res.ok || !data?.ok) {
      return {ok: false, error: data?.error || `Delete failed (HTTP ${res.status}).`};
    }
    return {ok: true};
  } catch {
    return {ok: false, error: 'Could not remove celebration sticker from Worker R2 bucket.'};
  }
}

export async function uploadTelegramSectionCard(
  cloudSync: CloudSyncConfig,
  deviceId: string,
  slot: string,
  file: File,
  role: 'Admin' | 'MASTER_ADMIN' = 'Admin',
): Promise<{
  ok: boolean;
  slot?: string;
  mediaType?: 'photo' | 'animation';
  size?: number;
  fileId?: string | null;
  primedOnTelegram?: boolean;
  sectionMedia?: Record<string, TelegramSectionCardEntry>;
  error?: string;
}> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {ok: false, error: 'Offline. Connect to internet before uploading card banner.'};
  }
  const baseUrl = resolveEnrollmentWorkerBaseUrl(cloudSync);
  if (!baseUrl || !cloudSync.publicKey?.trim()) {
    return {ok: false, error: 'Configure Cloudflare Worker URL and Sync Key first.'};
  }
  const form = new FormData();
  form.set('file', file);
  try {
    const res = await fetch(
      `${baseUrl}/media/branding/telegram-cards/${encodeURIComponent(slot.trim())}`,
      {
        method: 'PUT',
        headers: {
          ...adminHeaders(cloudSync, deviceId, role),
          'Cache-Control': 'no-store',
        },
        body: form,
        cache: 'no-store',
      },
    );
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      slot?: string;
      mediaType?: 'photo' | 'animation';
      size?: number;
      fileId?: string | null;
      primedOnTelegram?: boolean;
      sectionMedia?: Record<string, TelegramSectionCardEntry>;
      error?: string;
    } | null;
    if (!res.ok || !data?.ok) {
      return {ok: false, error: data?.error || `Upload failed (HTTP ${res.status}).`};
    }
    return {
      ok: true,
      slot: data.slot,
      mediaType: data.mediaType,
      size: data.size,
      fileId: data.fileId ?? null,
      primedOnTelegram: Boolean(data.primedOnTelegram),
      sectionMedia: data.sectionMedia,
    };
  } catch {
    return {ok: false, error: 'Could not upload card banner to Worker R2 bucket.'};
  }
}

export async function resetTelegramSectionCard(
  cloudSync: CloudSyncConfig,
  deviceId: string,
  slot: string,
  role: 'Admin' | 'MASTER_ADMIN' = 'Admin',
): Promise<{
  ok: boolean;
  sectionMedia?: Record<string, TelegramSectionCardEntry>;
  error?: string;
}> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {ok: false, error: 'Offline. Connect to internet first.'};
  }
  const baseUrl = resolveEnrollmentWorkerBaseUrl(cloudSync);
  if (!baseUrl || !cloudSync.publicKey?.trim()) {
    return {ok: false, error: 'Configure Cloudflare Worker URL and Sync Key first.'};
  }
  try {
    const res = await fetch(
      `${baseUrl}/media/branding/telegram-cards/${encodeURIComponent(slot.trim())}`,
      {
        method: 'DELETE',
        headers: {
          ...adminHeaders(cloudSync, deviceId, role),
          'Cache-Control': 'no-store',
        },
        cache: 'no-store',
      },
    );
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      sectionMedia?: Record<string, TelegramSectionCardEntry>;
      error?: string;
    } | null;
    if (!res.ok || !data?.ok) {
      return {ok: false, error: data?.error || `Reset failed (HTTP ${res.status}).`};
    }
    return {ok: true, sectionMedia: data.sectionMedia};
  } catch {
    return {ok: false, error: 'Could not reset card banner to automatic mode.'};
  }
}
