import type {
  AuditLedgerEntry,
  CloudSyncConfig,
  DeviceSessionRecord,
  SovereignHealthSnapshot,
  SovereignLockdownState,
  SovereignStoragePrefixStats,
} from '../types/school';
import {resolveEnrollmentWorkerBaseUrl} from './onlineEnrollmentService';
import {generateSaltBase64} from '../utils/crypto';

function masterHeaders(cloudSync: CloudSyncConfig, deviceId: string, json = false): Record<string, string> {
  const headers: Record<string, string> = {
    'X-School-Device-Id': deviceId,
    'X-School-Role': 'MASTER_ADMIN',
    'X-Master-Admin': '1',
  };
  if (cloudSync.publicKey?.trim()) {
    headers['X-School-Sync-Key'] = cloudSync.publicKey.trim();
  }
  if (json) headers['Content-Type'] = 'application/json';
  return headers;
}

function getBase(cloudSync: CloudSyncConfig): string {
  return resolveEnrollmentWorkerBaseUrl(cloudSync);
}

export async function fetchMasterAuditLedger(
  cloudSync: CloudSyncConfig,
  deviceId: string,
  params?: {actionType?: string; q?: string; limit?: number},
): Promise<{ok: boolean; entries: AuditLedgerEntry[]; error?: string}> {
  const base = getBase(cloudSync);
  if (!base || !cloudSync.publicKey?.trim()) {
    return {ok: false, entries: [], error: 'Cloud sync is not configured.'};
  }
  const qs = new URLSearchParams();
  if (params?.actionType && params.actionType !== 'ALL') qs.set('actionType', params.actionType);
  if (params?.q) qs.set('q', params.q);
  if (params?.limit) qs.set('limit', String(params.limit));
  try {
    const res = await fetch(`${base}/master/audit-ledger?${qs.toString()}`, {
      method: 'GET',
      headers: masterHeaders(cloudSync, deviceId),
      cache: 'no-store',
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      entries?: AuditLedgerEntry[];
      error?: string;
    } | null;
    if (!res.ok || !data?.ok) {
      return {ok: false, entries: [], error: data?.error || `HTTP ${res.status}`};
    }
    return {ok: true, entries: Array.isArray(data.entries) ? data.entries : []};
  } catch {
    return {ok: false, entries: [], error: 'Could not reach audit ledger.'};
  }
}

export async function rollbackAuditEntry(
  cloudSync: CloudSyncConfig,
  deviceId: string,
  auditId: string,
): Promise<{
  ok: boolean;
  collection?: string;
  recordId?: string;
  restoredRecord?: Record<string, unknown>;
  error?: string;
}> {
  const base = getBase(cloudSync);
  if (!base) return {ok: false, error: 'Cloud sync is not configured.'};
  try {
    const res = await fetch(`${base}/master/rollback`, {
      method: 'POST',
      headers: masterHeaders(cloudSync, deviceId, true),
      body: JSON.stringify({auditId}),
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      collection?: string;
      recordId?: string;
      restoredRecord?: Record<string, unknown>;
      error?: string;
    } | null;
    if (!res.ok || !data?.ok) {
      return {ok: false, error: data?.error || `HTTP ${res.status}`};
    }
    return {
      ok: true,
      collection: data.collection,
      recordId: data.recordId,
      restoredRecord: data.restoredRecord,
    };
  } catch {
    return {ok: false, error: 'Network error during rollback.'};
  }
}

export interface StandardAdminSummary {
  adminNumber: number;
  accountId: string;
  username: string;
  displayName: string;
  role: string;
  disabled: boolean;
  sessionEpoch: number;
  passwordUpdatedAt: string;
  deviceId: string;
  updatedAt: string;
  deletedAt?: string;
}

export async function fetchMasterStandardAdmins(
  cloudSync: CloudSyncConfig,
  deviceId: string,
): Promise<{ok: boolean; admins: StandardAdminSummary[]; error?: string}> {
  const base = getBase(cloudSync);
  if (!base) return {ok: false, admins: [], error: 'Cloud sync is not configured.'};
  try {
    const res = await fetch(`${base}/master/admins`, {
      method: 'GET',
      headers: masterHeaders(cloudSync, deviceId),
      cache: 'no-store',
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      admins?: StandardAdminSummary[];
      error?: string;
    } | null;
    if (!res.ok || !data?.ok) {
      return {ok: false, admins: [], error: data?.error || `HTTP ${res.status}`};
    }
    return {ok: true, admins: Array.isArray(data.admins) ? data.admins : []};
  } catch {
    return {ok: false, admins: [], error: 'Could not load standard Admin registry.'};
  }
}

export async function runMasterAdminAction(
  cloudSync: CloudSyncConfig,
  deviceId: string,
  accountId: string,
  action: 'pause' | 'resume' | 'revoke',
): Promise<{ok: boolean; error?: string}> {
  const base = getBase(cloudSync);
  if (!base) return {ok: false, error: 'Cloud sync is not configured.'};
  try {
    const res = await fetch(`${base}/master/admins/action`, {
      method: 'POST',
      headers: masterHeaders(cloudSync, deviceId, true),
      body: JSON.stringify({accountId, action}),
    });
    const data = (await res.json().catch(() => null)) as {ok?: boolean; error?: string} | null;
    return res.ok && data?.ok ? {ok: true} : {ok: false, error: data?.error || `HTTP ${res.status}`};
  } catch {
    return {ok: false, error: 'Network error updating Admin account.'};
  }
}

export async function fetchMasterSessions(
  cloudSync: CloudSyncConfig,
  deviceId: string,
): Promise<{ok: boolean; devices: DeviceSessionRecord[]; error?: string}> {
  const base = getBase(cloudSync);
  if (!base) return {ok: false, devices: [], error: 'Cloud sync is not configured.'};
  try {
    const res = await fetch(`${base}/master/sessions`, {
      method: 'GET',
      headers: masterHeaders(cloudSync, deviceId),
      cache: 'no-store',
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      devices?: DeviceSessionRecord[];
      error?: string;
    } | null;
    if (!res.ok || !data?.ok) {
      return {ok: false, devices: [], error: data?.error || `HTTP ${res.status}`};
    }
    return {ok: true, devices: Array.isArray(data.devices) ? data.devices : []};
  } catch {
    return {ok: false, devices: [], error: 'Could not load active sessions.'};
  }
}

export async function forceLogoutMasterSession(
  cloudSync: CloudSyncConfig,
  deviceId: string,
  targetDeviceId: string,
): Promise<{ok: boolean; error?: string}> {
  const base = getBase(cloudSync);
  if (!base) return {ok: false, error: 'Cloud sync is not configured.'};
  try {
    const res = await fetch(`${base}/master/sessions/force-logout`, {
      method: 'POST',
      headers: masterHeaders(cloudSync, deviceId, true),
      body: JSON.stringify({action: 'logout', targetDeviceId, deviceId: targetDeviceId}),
    });
    const data = (await res.json().catch(() => null)) as {ok?: boolean; error?: string} | null;
    return res.ok && data?.ok ? {ok: true} : {ok: false, error: data?.error || `HTTP ${res.status}`};
  } catch {
    return {ok: false, error: 'Network error revoking session.'};
  }
}

export async function fetchMasterStorage(
  cloudSync: CloudSyncConfig,
  deviceId: string,
): Promise<{
  ok: boolean;
  totalObjects: number;
  totalBytes: number;
  breakdown: SovereignStoragePrefixStats[];
  error?: string;
}> {
  const base = getBase(cloudSync);
  if (!base) return {ok: false, totalObjects: 0, totalBytes: 0, breakdown: [], error: 'Not configured.'};
  try {
    const res = await fetch(`${base}/master/storage`, {
      method: 'GET',
      headers: masterHeaders(cloudSync, deviceId),
      cache: 'no-store',
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      totalObjects?: number;
      totalBytes?: number;
      breakdown?: SovereignStoragePrefixStats[];
      error?: string;
    } | null;
    if (!res.ok || !data?.ok) {
      return {ok: false, totalObjects: 0, totalBytes: 0, breakdown: [], error: data?.error || `HTTP ${res.status}`};
    }
    return {
      ok: true,
      totalObjects: Number(data.totalObjects || 0),
      totalBytes: Number(data.totalBytes || 0),
      breakdown: Array.isArray(data.breakdown) ? data.breakdown : [],
    };
  } catch {
    return {ok: false, totalObjects: 0, totalBytes: 0, breakdown: [], error: 'Could not inspect R2 storage.'};
  }
}

export async function cleanupMasterOrphans(
  cloudSync: CloudSyncConfig,
  deviceId: string,
): Promise<{ok: boolean; deletedCount: number; error?: string}> {
  const base = getBase(cloudSync);
  if (!base) return {ok: false, deletedCount: 0, error: 'Not configured.'};
  try {
    const res = await fetch(`${base}/master/storage/cleanup-orphans`, {
      method: 'POST',
      headers: masterHeaders(cloudSync, deviceId, true),
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      deletedCount?: number;
      error?: string;
    } | null;
    if (!res.ok || !data?.ok) {
      return {ok: false, deletedCount: 0, error: data?.error || `HTTP ${res.status}`};
    }
    return {ok: true, deletedCount: Number(data.deletedCount || 0)};
  } catch {
    return {ok: false, deletedCount: 0, error: 'Orphan cleanup failed.'};
  }
}

export async function fetchMasterLockdown(
  cloudSync: CloudSyncConfig,
  deviceId: string,
): Promise<{ok: boolean; lockdown?: SovereignLockdownState; error?: string}> {
  const base = getBase(cloudSync);
  if (!base) return {ok: false, error: 'Not configured.'};
  try {
    const res = await fetch(`${base}/master/lockdown`, {
      method: 'GET',
      headers: masterHeaders(cloudSync, deviceId),
      cache: 'no-store',
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      lockdown?: SovereignLockdownState;
      error?: string;
    } | null;
    if (!res.ok || !data?.ok) {
      return {ok: false, error: data?.error || `HTTP ${res.status}`};
    }
    return {ok: true, lockdown: data.lockdown};
  } catch {
    return {ok: false, error: 'Could not load emergency lockdown state.'};
  }
}

export async function saveMasterLockdown(
  cloudSync: CloudSyncConfig,
  deviceId: string,
  state: SovereignLockdownState,
): Promise<{ok: boolean; lockdown?: SovereignLockdownState; error?: string}> {
  const base = getBase(cloudSync);
  if (!base) return {ok: false, error: 'Not configured.'};
  try {
    const res = await fetch(`${base}/master/lockdown`, {
      method: 'POST',
      headers: masterHeaders(cloudSync, deviceId, true),
      body: JSON.stringify(state),
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      lockdown?: SovereignLockdownState;
      error?: string;
    } | null;
    if (!res.ok || !data?.ok) {
      return {ok: false, error: data?.error || `HTTP ${res.status}`};
    }
    return {ok: true, lockdown: data.lockdown};
  } catch {
    return {ok: false, error: 'Could not update emergency lockdown.'};
  }
}

export async function fetchMasterHealth(
  cloudSync: CloudSyncConfig,
  deviceId: string,
): Promise<{ok: boolean; health?: SovereignHealthSnapshot; error?: string}> {
  const base = getBase(cloudSync);
  if (!base) return {ok: false, error: 'Not configured.'};
  try {
    const res = await fetch(`${base}/master/health`, {
      method: 'GET',
      headers: masterHeaders(cloudSync, deviceId),
      cache: 'no-store',
    });
    const data = (await res.json().catch(() => null)) as SovereignHealthSnapshot & {error?: string};
    if (!res.ok || !data?.ok) {
      return {ok: false, error: data?.error || `HTTP ${res.status}`};
    }
    return {ok: true, health: data};
  } catch {
    return {ok: false, error: 'Health check failed.'};
  }
}

export interface MasterSearchRecord {
  collection: string;
  recordId: string;
  payloadJson: string;
  updatedAt: string;
  deletedAt: string | null;
  deviceId: string;
}

export async function searchMasterRecords(
  cloudSync: CloudSyncConfig,
  deviceId: string,
  q: string,
): Promise<{ok: boolean; records: MasterSearchRecord[]; error?: string}> {
  const base = getBase(cloudSync);
  if (!base) return {ok: false, records: [], error: 'Not configured.'};
  try {
    const res = await fetch(
      `${base}/master/records/search?q=${encodeURIComponent(q.trim())}`,
      {
        method: 'GET',
        headers: masterHeaders(cloudSync, deviceId),
        cache: 'no-store',
      },
    );
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      records?: MasterSearchRecord[];
      error?: string;
    } | null;
    if (!res.ok || !data?.ok) {
      return {ok: false, records: [], error: data?.error || `HTTP ${res.status}`};
    }
    return {ok: true, records: Array.isArray(data.records) ? data.records : []};
  } catch {
    return {ok: false, records: [], error: 'Record search failed.'};
  }
}

export async function repairMasterRecord(
  cloudSync: CloudSyncConfig,
  deviceId: string,
  payload: {collection: string; recordId: string; payloadJson: string; clearDeleted?: boolean},
): Promise<{ok: boolean; error?: string}> {
  const base = getBase(cloudSync);
  if (!base) return {ok: false, error: 'Not configured.'};
  try {
    const res = await fetch(`${base}/master/records/repair`, {
      method: 'POST',
      headers: masterHeaders(cloudSync, deviceId, true),
      body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => null)) as {ok?: boolean; error?: string} | null;
    return res.ok && data?.ok ? {ok: true} : {ok: false, error: data?.error || `HTTP ${res.status}`};
  } catch {
    return {ok: false, error: 'Repair failed.'};
  }
}

// ---------------- Encrypted Sovereign Backup (PBKDF2 + AES-GCM) ----------------

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function toArrayBuffer(view: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(view.byteLength);
  copy.set(view);
  return copy.buffer;
}

async function deriveBackupAesKey(passphrase: string, saltBase64: string): Promise<CryptoKey> {
  const baseKey = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(base64ToBytes(saltBase64)),
      iterations: 100000,
      hash: 'SHA-256',
    },
    baseKey,
    {name: 'AES-GCM', length: 256},
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function exportEncryptedSovereignBackup(
  cloudSync: CloudSyncConfig,
  deviceId: string,
  passphrase: string,
): Promise<{ok: boolean; filename?: string; error?: string}> {
  if (!passphrase || passphrase.length < 8) {
    return {ok: false, error: 'Enter a backup passphrase (at least 8 characters).'};
  }
  const base = getBase(cloudSync);
  if (!base) return {ok: false, error: 'Cloud sync is not configured.'};
  try {
    const res = await fetch(`${base}/master/backup`, {
      method: 'GET',
      headers: masterHeaders(cloudSync, deviceId),
      cache: 'no-store',
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      backup?: Record<string, unknown>;
      error?: string;
    } | null;
    if (!res.ok || !data?.ok || !data.backup) {
      return {ok: false, error: data?.error || `HTTP ${res.status}`};
    }
    const salt = generateSaltBase64(16);
    const iv = new Uint8Array(12);
    crypto.getRandomValues(iv);
    const key = await deriveBackupAesKey(passphrase, salt);
    const cipher = await crypto.subtle.encrypt(
      {name: 'AES-GCM', iv: toArrayBuffer(iv)},
      key,
      new TextEncoder().encode(JSON.stringify(data.backup)),
    );
    const envelope = {
      format: 'biftu-bari-encrypted-sovereign-v1',
      exportedAt: new Date().toISOString(),
      salt,
      iv: bytesToBase64(iv),
      ciphertext: bytesToBase64(new Uint8Array(cipher)),
    };
    const blob = new Blob([JSON.stringify(envelope, null, 2)], {type: 'application/json'});
    const url = URL.createObjectURL(blob);
    const filename = `biftu-bari-sovereign-backup-${new Date().toISOString().slice(0, 10)}.enc.json`;
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
    return {ok: true, filename};
  } catch {
    return {ok: false, error: 'Failed to export encrypted sovereign backup.'};
  }
}

export async function importEncryptedSovereignBackup(
  cloudSync: CloudSyncConfig,
  deviceId: string,
  fileText: string,
  passphrase: string,
): Promise<{ok: boolean; restoredSyncCount?: number; error?: string}> {
  if (!passphrase || passphrase.length < 8) {
    return {ok: false, error: 'Enter the backup passphrase (at least 8 characters).'};
  }
  const base = getBase(cloudSync);
  if (!base) return {ok: false, error: 'Cloud sync is not configured.'};
  try {
    const envObj = JSON.parse(fileText) as {
      format?: string;
      salt?: string;
      iv?: string;
      ciphertext?: string;
    };
    if (
      envObj.format !== 'biftu-bari-encrypted-sovereign-v1' ||
      !envObj.salt ||
      !envObj.iv ||
      !envObj.ciphertext
    ) {
      return {ok: false, error: 'Invalid encrypted sovereign backup file.'};
    }
    const key = await deriveBackupAesKey(passphrase, envObj.salt);
    const plain = await crypto.subtle.decrypt(
      {name: 'AES-GCM', iv: toArrayBuffer(base64ToBytes(envObj.iv))},
      key,
      toArrayBuffer(base64ToBytes(envObj.ciphertext)),
    );
    const backup = JSON.parse(new TextDecoder().decode(plain)) as Record<string, unknown>;
    const res = await fetch(`${base}/master/restore`, {
      method: 'POST',
      headers: masterHeaders(cloudSync, deviceId, true),
      body: JSON.stringify({backup}),
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      restoredSyncCount?: number;
      error?: string;
    } | null;
    if (!res.ok || !data?.ok) {
      return {ok: false, error: data?.error || `HTTP ${res.status}`};
    }
    return {ok: true, restoredSyncCount: Number(data.restoredSyncCount || 0)};
  } catch {
    return {ok: false, error: 'Decryption failed — check passphrase and file integrity.'};
  }
}

export async function provisionMasterBootstrapVerifier(
  cloudSync: CloudSyncConfig,
  deviceId: string,
  payload: {passwordSalt: string; passwordHash: string; recoveryPinHash?: string},
): Promise<{ok: boolean; error?: string}> {
  const base = getBase(cloudSync);
  if (!base) return {ok: false, error: 'Cloud sync is not configured.'};
  try {
    const res = await fetch(`${base}/master/bootstrap`, {
      method: 'POST',
      headers: masterHeaders(cloudSync, deviceId, true),
      body: JSON.stringify({...payload, deviceId}),
    });
    const data = (await res.json().catch(() => null)) as {ok?: boolean; error?: string} | null;
    return res.ok && data?.ok ? {ok: true} : {ok: false, error: data?.error || `HTTP ${res.status}`};
  } catch {
    return {ok: false, error: 'Could not provision Master Admin verifier.'};
  }
}

export interface MasterLoginSessionPayload {
  accountId: string;
  username: string;
  displayName: string;
  role: 'MASTER_ADMIN';
  sessionEpoch: number;
  isAnonymousMaster: boolean;
}

export async function authenticateMasterAdmin(
  endpointUrl: string,
  payload: {
    username: string;
    password: string;
    deviceId: string;
    deviceLabel?: string;
    platformSummary?: string;
    turnstileToken?: string;
  },
  publicKey?: string,
): Promise<{
  ok: boolean;
  session?: MasterLoginSessionPayload;
  banned?: boolean;
  banReason?: string | null;
  rateLimited?: boolean;
  error?: string;
}> {
  const cleanBase = (endpointUrl || '').trim().replace(/\/+$/, '');
  if (!cleanBase) {
    return {ok: false, error: 'Invalid credentials.'};
  }
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-School-Device-Id': payload.deviceId,
  };
  if (publicKey?.trim()) {
    headers['X-School-Sync-Key'] = publicKey.trim();
  }
  try {
    const res = await fetch(`${cleanBase}/auth/master-login`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      session?: MasterLoginSessionPayload;
      banned?: boolean;
      banReason?: string | null;
      error?: string;
    } | null;
    if (res.status === 429) {
      return {
        ok: false,
        rateLimited: true,
        error: data?.error || 'Too many login attempts. Please wait a minute and try again.',
      };
    }
    if (res.status === 403 && data?.banned) {
      return {
        ok: false,
        banned: true,
        banReason: data.banReason ?? null,
        error: data.error || 'This device has been banned by the school Admin.',
      };
    }
    if (!res.ok || !data?.ok || !data.session) {
      return {ok: false, error: data?.error || 'Invalid credentials.'};
    }
    return {ok: true, session: data.session};
  } catch {
    return {ok: false, error: 'Invalid credentials.'};
  }
}

export async function changeMasterAdminPassword(
  cloudSync: CloudSyncConfig,
  deviceId: string,
  payload: {
    currentPassword: string;
    newPassword: string;
    newRecoveryPin?: string;
    recoveryPhone?: string;
    recoveryEmail?: string;
    signOutOtherDevices?: boolean;
  },
): Promise<{
  ok: boolean;
  sessionEpoch?: number;
  recoveryPhone?: string;
  recoveryEmail?: string;
  error?: string;
}> {
  const base = getBase(cloudSync);
  if (!base) return {ok: false, error: 'Cloud sync is not configured.'};
  try {
    const res = await fetch(`${base}/master/change-password`, {
      method: 'POST',
      headers: masterHeaders(cloudSync, deviceId, true),
      body: JSON.stringify({...payload, deviceId}),
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      sessionEpoch?: number;
      recoveryPhone?: string;
      recoveryEmail?: string;
      error?: string;
    } | null;
    if (!res.ok || !data?.ok) {
      return {ok: false, error: data?.error || `HTTP ${res.status}`};
    }
    return {
      ok: true,
      sessionEpoch: typeof data.sessionEpoch === 'number' ? data.sessionEpoch : undefined,
      recoveryPhone: typeof data.recoveryPhone === 'string' ? data.recoveryPhone : undefined,
      recoveryEmail: typeof data.recoveryEmail === 'string' ? data.recoveryEmail : undefined,
    };
  } catch {
    return {ok: false, error: 'Could not reach server to update password.'};
  }
}

export async function clearCloudAuthLockout(
  cloudSync: CloudSyncConfig,
  deviceId: string,
  payload: {
    username?: string;
    clearSignInLockout?: boolean;
    clearResetCooldown?: boolean;
    customCooldownMinutes?: number;
  },
): Promise<{
  ok: boolean;
  message?: string;
  updatedTokenRows?: number;
  cooldownMinutes?: number | null;
  error?: string;
}> {
  const base = getBase(cloudSync);
  if (!base) return {ok: false, error: 'Cloud sync is not configured.'};
  try {
    const res = await fetch(`${base}/admin/auth/clear-lockout`, {
      method: 'POST',
      headers: masterHeaders(cloudSync, deviceId, true),
      body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      message?: string;
      updatedTokenRows?: number;
      cooldownMinutes?: number | null;
      error?: string;
    } | null;
    if (!res.ok || !data?.ok) {
      return {ok: false, error: data?.error || `HTTP ${res.status}`};
    }
    return {
      ok: true,
      message: data.message,
      updatedTokenRows: data.updatedTokenRows,
      cooldownMinutes: data.cooldownMinutes,
    };
  } catch {
    return {ok: false, error: 'Could not reach cloud server to clear lockout.'};
  }
}
