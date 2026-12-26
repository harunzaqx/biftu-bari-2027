import type {
  SchoolCredential,
  SchoolDatabaseSnapshot,
  StudentRecord,
  SyncOutboxItem,
  TeacherRecord,
} from '../types/school';
import {
  decryptWithDeviceKey,
  encryptWithDeviceKey,
  isEncryptedVaultEnvelope,
  type EncryptedVaultEnvelope,
} from '../utils/crypto';

const DB_NAME = 'biftu_bari_school_db';
const DB_VERSION = 1;
const STORE_NAME = 'app_state';
const SNAPSHOT_KEY = 'snapshot_v1';
const CREDENTIALS_VAULT_KEY = 'credentials_vault_v1';
const OFFLINE_AUTH_LOCKOUT_KEY = 'offline_auth_lockout_v1';
export const MIRROR_LS_KEY = 'biftu_bari_mirror_v1';

const LEGACY_CREDENTIAL_LS_KEYS = [
  'biftu_bari_credentials_v1',
  'biftu_bari_creds_v1',
  'biftu_bari_creds',
  'biftu_bari_credential_cache',
  'biftu_bari_offline_credentials',
  'school_credentials',
  'credentials',
];

type StoredSyncOutboxItem = SyncOutboxItem & {
  encryptedPayload?: EncryptedVaultEnvelope;
};

type StoredSnapshotRecord = Omit<SchoolDatabaseSnapshot, 'syncOutbox'> & {
  syncOutbox: StoredSyncOutboxItem[];
  encryptedCredentials?: EncryptedVaultEnvelope;
  encryptedStudents?: EncryptedVaultEnvelope;
  encryptedMarks?: EncryptedVaultEnvelope;
  encryptedAttendance?: EncryptedVaultEnvelope;
  encryptedDirectorLogs?: EncryptedVaultEnvelope;
};

export interface OfflineAuthLockoutEntry {
  attempts: number;
  lockedUntil: number;
  lastFailedAt: number;
}

export interface OfflineAuthLockoutStatus {
  attempts: number;
  lockedUntil: number;
  remainingSeconds: number;
}

export type SnapshotLoadStatus = 'loaded' | 'empty' | 'timeout' | 'error';

export interface SnapshotLoadResult {
  status: SnapshotLoadStatus;
  snapshot: SchoolDatabaseSnapshot | null;
}

export interface SaveSnapshotOptions {
  /**
   * When true, leaves the existing encrypted credentials vault (and encrypted
   * credential outbox items) untouched even if `snapshot.credentials` is empty
   * in memory (e.g. after locking or signing out).
   */
  preserveCredentialsVault?: boolean;
}

function attachVersionChangeGuard(db: IDBDatabase): void {
  db.onversionchange = () => {
    try {
      db.close();
    } catch {
      // ignore close errors
    }
  };
}

function openDB(timeoutMs = 1500): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer =
      typeof window !== 'undefined'
        ? window.setTimeout(() => {
            if (!settled) {
              settled = true;
              reject(new Error('IDB_OPEN_TIMEOUT'));
            }
          }, timeoutMs)
        : null;

    const clearTimer = () => {
      if (timer !== null && typeof window !== 'undefined') {
        window.clearTimeout(timer);
      }
    };

    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onblocked = () => {
      if (!settled) {
        settled = true;
        clearTimer();
        reject(new Error('IDB_OPEN_BLOCKED'));
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      attachVersionChangeGuard(db);
      if (settled) {
        try {
          db.close();
        } catch {
          // ignore close errors
        }
        return;
      }
      settled = true;
      clearTimer();
      resolve(db);
    };
    req.onerror = () => {
      if (!settled) {
        settled = true;
        clearTimer();
        reject(req.error || new Error('IDB_OPEN_ERROR'));
      }
    };
  });
}

function stripSensitiveFieldsForMirror(
  snapshot: SchoolDatabaseSnapshot,
): SchoolDatabaseSnapshot {
  const safeOutbox = Array.isArray(snapshot.syncOutbox)
    ? snapshot.syncOutbox.filter((item) => item && item.collection !== 'credentials')
    : [];
  return {
    ...snapshot,
    credentials: [],
    directorLogs: [],
    auditLogs: [],
    syncOutbox: safeOutbox,
    idCardPdfs: {},
  };
}

/**
 * Strips any legacy credential keys from localStorage and scrubs credentials,
 * credential outbox items, directorLogs, and auditLogs from the local mirror.
 */
export function purgeLegacyCredentialLocalStorage(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    for (const key of LEGACY_CREDENTIAL_LS_KEYS) {
      localStorage.removeItem(key);
    }
    const raw = localStorage.getItem(MIRROR_LS_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Partial<SchoolDatabaseSnapshot>;
    if (!parsed || typeof parsed !== 'object') return;
    const hasCreds = Array.isArray(parsed.credentials) && parsed.credentials.length > 0;
    const hasDirectorLogs = Array.isArray(parsed.directorLogs) && parsed.directorLogs.length > 0;
    const hasAuditLogs = Array.isArray(parsed.auditLogs) && parsed.auditLogs.length > 0;
    const hasCredOutbox =
      Array.isArray(parsed.syncOutbox) &&
      parsed.syncOutbox.some((item) => item && item.collection === 'credentials');
    if (hasCreds || hasDirectorLogs || hasAuditLogs || hasCredOutbox) {
      const scrubbed = stripSensitiveFieldsForMirror(parsed as SchoolDatabaseSnapshot);
      localStorage.setItem(MIRROR_LS_KEY, JSON.stringify(scrubbed));
    }
  } catch {
    // ignore storage errors
  }
}

export function readSnapshotMirrorSync(): SchoolDatabaseSnapshot | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(MIRROR_LS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SchoolDatabaseSnapshot;
    if (parsed && parsed.settings) {
      return stripSensitiveFieldsForMirror(parsed);
    }
  } catch {
    // ignore corrupted mirror
  }
  return null;
}

async function encryptSyncOutboxItems(
  outbox: SyncOutboxItem[],
): Promise<StoredSyncOutboxItem[]> {
  const result: StoredSyncOutboxItem[] = [];
  for (const item of outbox) {
    if (!item) continue;
    if (item.collection === 'credentials') {
      const existingEnc = (item as StoredSyncOutboxItem).encryptedPayload;
      if (item.payload && typeof item.payload === 'object') {
        const encryptedPayload = await encryptWithDeviceKey(item.payload);
        result.push({
          ...item,
          payload: null,
          encryptedPayload,
        });
      } else if (isEncryptedVaultEnvelope(existingEnc)) {
        result.push({
          ...item,
          payload: null,
          encryptedPayload: existingEnc,
        });
      } else {
        result.push({
          ...item,
          payload: null,
        });
      }
    } else {
      result.push(item);
    }
  }
  return result;
}

async function decryptSyncOutboxItems(
  outbox: StoredSyncOutboxItem[] | undefined,
): Promise<SyncOutboxItem[]> {
  if (!Array.isArray(outbox)) return [];
  const result: SyncOutboxItem[] = [];
  for (const item of outbox) {
    if (!item) continue;
    if (item.collection === 'credentials' && isEncryptedVaultEnvelope(item.encryptedPayload)) {
      try {
        const decryptedPayload = await decryptWithDeviceKey<unknown>(item.encryptedPayload);
        const {encryptedPayload: _omit, ...rest} = item;
        void _omit;
        result.push({
          ...rest,
          payload: decryptedPayload,
        });
      } catch {
        // Skip unreadable encrypted outbox item rather than crashing startup
      }
    } else {
      const {encryptedPayload: _omit, ...rest} = item;
      void _omit;
      result.push(rest);
    }
  }
  return result;
}

export async function loadDecryptedCredentialsVault(): Promise<SchoolCredential[]> {
  if (typeof indexedDB === 'undefined') return [];
  let db: IDBDatabase | null = null;
  try {
    db = await openDB(2500);
    const {vaultEntry, snapRecord} = await new Promise<{
      vaultEntry: unknown;
      snapRecord: StoredSnapshotRecord | undefined;
    }>((resolve, reject) => {
      const tx = db!.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const vaultReq = store.get(CREDENTIALS_VAULT_KEY);
      const snapReq = store.get(SNAPSHOT_KEY);
      let vaultRes: unknown = undefined;
      let snapRes: StoredSnapshotRecord | undefined = undefined;
      tx.oncomplete = () => resolve({vaultEntry: vaultRes, snapRecord: snapRes});
      tx.onerror = () => reject(tx.error);
      vaultReq.onsuccess = () => {
        vaultRes = vaultReq.result;
      };
      snapReq.onsuccess = () => {
        snapRes = snapReq.result as StoredSnapshotRecord | undefined;
      };
    });

    if (isEncryptedVaultEnvelope(vaultEntry)) {
      const decrypted = await decryptWithDeviceKey<SchoolCredential[]>(vaultEntry);
      return Array.isArray(decrypted) ? decrypted : [];
    }
    if (snapRecord && isEncryptedVaultEnvelope(snapRecord.encryptedCredentials)) {
      const decrypted = await decryptWithDeviceKey<SchoolCredential[]>(
        snapRecord.encryptedCredentials,
      );
      return Array.isArray(decrypted) ? decrypted : [];
    }
    // Seamless migration fallback if legacy unencrypted credentials exist in IDB
    if (snapRecord && Array.isArray(snapRecord.credentials) && snapRecord.credentials.length > 0) {
      return snapRecord.credentials;
    }
    return [];
  } catch {
    return [];
  } finally {
    if (db) {
      try {
        db.close();
      } catch {
        // ignore close errors
      }
    }
  }
}

export async function saveEncryptedCredentialsVault(
  credentials: SchoolCredential[],
): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  const encrypted = await encryptWithDeviceKey(credentials);
  let db: IDBDatabase | null = null;
  try {
    db = await openDB(3000);
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(encrypted, CREDENTIALS_VAULT_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore storage errors
  } finally {
    if (db) {
      try {
        db.close();
      } catch {
        // ignore close errors
      }
    }
  }
}

export async function purgeCredentialFromEncryptedVault(accountId: string): Promise<void> {
  if (!accountId) return;
  const current = await loadDecryptedCredentialsVault();
  if (current.length === 0) return;
  const filtered = current.filter((c) => c.accountId !== accountId);
  if (filtered.length !== current.length) {
    await saveEncryptedCredentialsVault(filtered);
  }
}

export async function loadDecryptedCredentialOutboxItems(): Promise<SyncOutboxItem[]> {
  if (typeof indexedDB === 'undefined') return [];
  let db: IDBDatabase | null = null;
  try {
    db = await openDB(2500);
    const snapRecord = await new Promise<StoredSnapshotRecord | undefined>((resolve, reject) => {
      const tx = db!.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(SNAPSHOT_KEY);
      req.onsuccess = () => resolve(req.result as StoredSnapshotRecord | undefined);
      req.onerror = () => reject(req.error);
    });
    if (!snapRecord || !Array.isArray(snapRecord.syncOutbox)) return [];
    const credItems = snapRecord.syncOutbox.filter((item) => item && item.collection === 'credentials');
    return await decryptSyncOutboxItems(credItems);
  } catch {
    return [];
  } finally {
    if (db) {
      try {
        db.close();
      } catch {
        // ignore
      }
    }
  }
}

export async function loadSnapshotFromStorageWithStatus(
  timeoutMs = 400,
): Promise<SnapshotLoadResult> {
  purgeLegacyCredentialLocalStorage();
  if (typeof indexedDB !== 'undefined') {
    let timerId: number | null = null;
    let timedOut = false;

    const idbTask = (async (): Promise<SnapshotLoadResult> => {
      let db: IDBDatabase | null = null;
      try {
        db = await openDB(Math.max(timeoutMs, 2500));
        if (timedOut) {
          return {status: 'timeout', snapshot: null};
        }
        const {record, vaultEntry} = await new Promise<{
          record: StoredSnapshotRecord | undefined;
          vaultEntry: unknown;
        }>((resolve, reject) => {
          const tx = db!.transaction(STORE_NAME, 'readonly');
          const store = tx.objectStore(STORE_NAME);
          const snapReq = store.get(SNAPSHOT_KEY);
          const vaultReq = store.get(CREDENTIALS_VAULT_KEY);
          let snapRes: StoredSnapshotRecord | undefined = undefined;
          let vaultRes: unknown = undefined;
          tx.oncomplete = () => resolve({record: snapRes, vaultEntry: vaultRes});
          tx.onerror = () => reject(tx.error);
          snapReq.onsuccess = () => {
            snapRes = snapReq.result as StoredSnapshotRecord | undefined;
          };
          vaultReq.onsuccess = () => {
            vaultRes = vaultReq.result;
          };
        });
        if (record && record.settings) {
          let decryptedCreds: SchoolCredential[] = [];
          let needsMigrationEncrypt = false;
          if (isEncryptedVaultEnvelope(vaultEntry)) {
            try {
              const parsed = await decryptWithDeviceKey<SchoolCredential[]>(vaultEntry);
              decryptedCreds = Array.isArray(parsed) ? parsed : [];
            } catch {
              decryptedCreds = [];
            }
          } else if (isEncryptedVaultEnvelope(record.encryptedCredentials)) {
            try {
              const parsed = await decryptWithDeviceKey<SchoolCredential[]>(
                record.encryptedCredentials,
              );
              decryptedCreds = Array.isArray(parsed) ? parsed : [];
              needsMigrationEncrypt = true;
            } catch {
              decryptedCreds = [];
            }
          } else if (Array.isArray(record.credentials) && record.credentials.length > 0) {
            decryptedCreds = record.credentials;
            needsMigrationEncrypt = true;
          }

          const decryptArrayField = async <T,>(
            envelope: unknown,
            legacyPlaintext: unknown,
          ): Promise<{items: T[]; migrated: boolean}> => {
            if (isEncryptedVaultEnvelope(envelope)) {
              try {
                const parsed = await decryptWithDeviceKey<T[]>(envelope);
                return {items: Array.isArray(parsed) ? parsed : [], migrated: false};
              } catch {
                return {items: [], migrated: false};
              }
            }
            if (Array.isArray(legacyPlaintext)) {
              return {items: legacyPlaintext as T[], migrated: legacyPlaintext.length > 0};
            }
            return {items: [], migrated: false};
          };

          const [studentsRes, marksRes, attendanceRes, directorLogsRes] = await Promise.all([
            decryptArrayField<SchoolDatabaseSnapshot['students'][number]>(
              record.encryptedStudents,
              record.students,
            ),
            decryptArrayField<SchoolDatabaseSnapshot['marks'][number]>(
              record.encryptedMarks,
              record.marks,
            ),
            decryptArrayField<SchoolDatabaseSnapshot['attendance'][number]>(
              record.encryptedAttendance,
              record.attendance,
            ),
            decryptArrayField<SchoolDatabaseSnapshot['directorLogs'][number]>(
              record.encryptedDirectorLogs,
              record.directorLogs,
            ),
          ]);

          if (
            studentsRes.migrated ||
            marksRes.migrated ||
            attendanceRes.migrated ||
            directorLogsRes.migrated
          ) {
            needsMigrationEncrypt = true;
          }

          const decryptedOutbox = await decryptSyncOutboxItems(record.syncOutbox);
          const {
            encryptedCredentials: _omitEnc,
            encryptedStudents: _omitStu,
            encryptedMarks: _omitMarks,
            encryptedAttendance: _omitAtt,
            encryptedDirectorLogs: _omitDir,
            ...cleanBase
          } = record;
          void _omitEnc;
          void _omitStu;
          void _omitMarks;
          void _omitAtt;
          void _omitDir;
          const hydrated: SchoolDatabaseSnapshot = {
            ...cleanBase,
            credentials: decryptedCreds,
            students: studentsRes.items,
            marks: marksRes.items,
            attendance: attendanceRes.items,
            directorLogs: directorLogsRes.items,
            syncOutbox: decryptedOutbox,
          };
          if (needsMigrationEncrypt) {
            void saveSnapshotToStorage(hydrated, {
              preserveCredentialsVault:
                decryptedCreds.length === 0 && isEncryptedVaultEnvelope(vaultEntry),
            });
          }
          return {status: 'loaded', snapshot: hydrated};
        }
        const mirror = readSnapshotMirrorSync();
        if (mirror) {
          return {status: 'loaded', snapshot: mirror};
        }
        return {status: 'empty', snapshot: null};
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        const mirror = readSnapshotMirrorSync();
        if (mirror) {
          return {status: 'loaded', snapshot: mirror};
        }
        if (msg === 'IDB_OPEN_TIMEOUT' || msg === 'IDB_OPEN_BLOCKED') {
          return {status: 'timeout', snapshot: null};
        }
        return {status: 'error', snapshot: null};
      } finally {
        if (db) {
          try {
            db.close();
          } catch {
            // ignore close errors
          }
        }
      }
    })();

    const timeoutTask = new Promise<SnapshotLoadResult>((resolve) => {
      timerId = window.setTimeout(() => {
        timedOut = true;
        resolve({status: 'timeout', snapshot: null});
      }, timeoutMs);
    });

    try {
      const winner = await Promise.race([idbTask, timeoutTask]);
      if (winner.status === 'timeout') {
        const mirror = readSnapshotMirrorSync();
        if (mirror) {
          return {status: 'timeout', snapshot: mirror};
        }
      }
      return winner;
    } finally {
      if (timerId !== null) window.clearTimeout(timerId);
    }
  }

  const mirror = readSnapshotMirrorSync();
  return mirror ? {status: 'loaded', snapshot: mirror} : {status: 'empty', snapshot: null};
}

export async function loadSnapshotFromStorage(): Promise<SchoolDatabaseSnapshot | null> {
  const res = await loadSnapshotFromStorageWithStatus(2500);
  return res.snapshot;
}

export async function saveSnapshotToStorage(
  snapshot: SchoolDatabaseSnapshot,
  options?: SaveSnapshotOptions,
): Promise<string> {
  const savedAt = new Date().toISOString();
  const payload: SchoolDatabaseSnapshot = {
    ...snapshot,
    settings: {
      ...snapshot.settings,
      lastSavedAt: savedAt,
    },
  };

  let db: IDBDatabase | null = null;
  try {
    const [
      encryptedCredentials,
      encryptedStudents,
      encryptedMarks,
      encryptedAttendance,
      encryptedDirectorLogs,
      encryptedOutbox,
    ] = await Promise.all([
      options?.preserveCredentialsVault
        ? Promise.resolve(null)
        : encryptWithDeviceKey(Array.isArray(payload.credentials) ? payload.credentials : []),
      encryptWithDeviceKey(Array.isArray(payload.students) ? payload.students : []),
      encryptWithDeviceKey(Array.isArray(payload.marks) ? payload.marks : []),
      encryptWithDeviceKey(Array.isArray(payload.attendance) ? payload.attendance : []),
      encryptWithDeviceKey(Array.isArray(payload.directorLogs) ? payload.directorLogs : []),
      encryptSyncOutboxItems(Array.isArray(payload.syncOutbox) ? payload.syncOutbox : []),
    ]);

    db = await openDB(3000);
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);

      const writeSnapshotRecord = (finalOutbox: StoredSyncOutboxItem[]) => {
        const storedPayload: StoredSnapshotRecord = {
          ...payload,
          credentials: [], // NEVER persist plaintext credentials in snapshot_v1
          students: [], // Encrypted at rest via encryptedStudents
          marks: [], // Encrypted at rest via encryptedMarks
          attendance: [], // Encrypted at rest via encryptedAttendance
          directorLogs: [], // Encrypted at rest via encryptedDirectorLogs
          encryptedStudents,
          encryptedMarks,
          encryptedAttendance,
          encryptedDirectorLogs,
          syncOutbox: finalOutbox,
        };
        store.put(storedPayload, SNAPSHOT_KEY);
        if (!options?.preserveCredentialsVault && encryptedCredentials) {
          store.put(encryptedCredentials, CREDENTIALS_VAULT_KEY);
        }
      };

      if (options?.preserveCredentialsVault) {
        const existingReq = store.get(SNAPSHOT_KEY);
        existingReq.onsuccess = () => {
          const existingSnap = existingReq.result as StoredSnapshotRecord | undefined;
          const existingCredOutbox = Array.isArray(existingSnap?.syncOutbox)
            ? existingSnap!.syncOutbox.filter((item) => item && item.collection === 'credentials')
            : [];
          const incomingNonCredOutbox = encryptedOutbox.filter(
            (item) => item && item.collection !== 'credentials',
          );
          const incomingCredOutbox = encryptedOutbox.filter(
            (item) => item && item.collection === 'credentials' && isEncryptedVaultEnvelope(item.encryptedPayload),
          );
          const mergedCredOutbox =
            incomingCredOutbox.length > 0 ? incomingCredOutbox : existingCredOutbox;
          writeSnapshotRecord([...incomingNonCredOutbox, ...mergedCredOutbox]);
        };
        existingReq.onerror = () => {
          writeSnapshotRecord(encryptedOutbox);
        };
      } else {
        writeSnapshotRecord(encryptedOutbox);
      }

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Keep LocalStorage mirror below (stripped of all credentials & logs)
  } finally {
    if (db) {
      try {
        db.close();
      } catch {
        // ignore close errors
      }
    }
  }

  try {
    // Never write credentials, credential outbox items, directorLogs, or auditLogs to localStorage
    const mirror = stripSensitiveFieldsForMirror(payload);
    localStorage.setItem(MIRROR_LS_KEY, JSON.stringify(mirror));
  } catch {
    // ignore quota errors
  }

  return savedAt;
}

// Persistent Offline Brute-Force Lockout (IndexedDB)
async function readLockoutMap(): Promise<Record<string, OfflineAuthLockoutEntry>> {
  if (typeof indexedDB === 'undefined') return {};
  let db: IDBDatabase | null = null;
  try {
    db = await openDB(1500);
    const data = await new Promise<unknown>((resolve, reject) => {
      const tx = db!.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(OFFLINE_AUTH_LOCKOUT_KEY);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      return data as Record<string, OfflineAuthLockoutEntry>;
    }
    return {};
  } catch {
    return {};
  } finally {
    if (db) {
      try {
        db.close();
      } catch {
        // ignore
      }
    }
  }
}

async function writeLockoutMap(map: Record<string, OfflineAuthLockoutEntry>): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  let db: IDBDatabase | null = null;
  try {
    db = await openDB(2000);
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(map, OFFLINE_AUTH_LOCKOUT_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore storage errors
  } finally {
    if (db) {
      try {
        db.close();
      } catch {
        // ignore
      }
    }
  }
}

export async function getOfflineAuthLockoutStatus(
  username: string,
): Promise<OfflineAuthLockoutStatus> {
  const key = username.trim().toLowerCase();
  if (!key) return {attempts: 0, lockedUntil: 0, remainingSeconds: 0};
  const map = await readLockoutMap();
  const entry = map[key];
  if (!entry) return {attempts: 0, lockedUntil: 0, remainingSeconds: 0};
  const now = Date.now();
  const remainingMs = entry.lockedUntil > now ? entry.lockedUntil - now : 0;
  return {
    attempts: Number(entry.attempts || 0),
    lockedUntil: Number(entry.lockedUntil || 0),
    remainingSeconds: remainingMs > 0 ? Math.ceil(remainingMs / 1000) : 0,
  };
}

export async function recordOfflineAuthFailure(
  username: string,
): Promise<OfflineAuthLockoutStatus> {
  const key = username.trim().toLowerCase();
  if (!key) return {attempts: 0, lockedUntil: 0, remainingSeconds: 0};
  const map = await readLockoutMap();
  const now = Date.now();
  const prev = map[key];
  const prevAttempts = prev && now - (prev.lastFailedAt || 0) < 60 * 60_000 ? Number(prev.attempts || 0) : 0;
  const attempts = prevAttempts + 1;
  let lockedUntil = prev?.lockedUntil && prev.lockedUntil > now ? prev.lockedUntil : 0;
  if (attempts >= 8) {
    lockedUntil = now + 15 * 60_000; // 15 minutes (900s)
  } else if (attempts >= 5) {
    lockedUntil = now + 5 * 60_000; // 5 minutes (300s)
  }
  map[key] = {
    attempts,
    lockedUntil,
    lastFailedAt: now,
  };
  await writeLockoutMap(map);
  const remainingMs = lockedUntil > now ? lockedUntil - now : 0;
  return {
    attempts,
    lockedUntil,
    remainingSeconds: remainingMs > 0 ? Math.ceil(remainingMs / 1000) : 0,
  };
}

export async function clearOfflineAuthLockout(username: string): Promise<void> {
  const key = username.trim().toLowerCase();
  if (!key) return;
  const map = await readLockoutMap();
  if (!(key in map)) return;
  delete map[key];
  await writeLockoutMap(map);
}

export interface LockedSignInAccountEntry {
  username: string;
  attempts: number;
  lockedUntil: number;
  remainingSeconds: number;
}

export async function getAllOfflineAuthLockouts(): Promise<LockedSignInAccountEntry[]> {
  const map = await readLockoutMap();
  const now = Date.now();
  return Object.entries(map)
    .map(([username, entry]) => {
      const lockedUntil = Number(entry?.lockedUntil || 0);
      const remainingMs = lockedUntil > now ? lockedUntil - now : 0;
      return {
        username,
        attempts: Number(entry?.attempts || 0),
        lockedUntil,
        remainingSeconds: remainingMs > 0 ? Math.ceil(remainingMs / 1000) : 0,
      };
    })
    .filter((item) => item.remainingSeconds > 0 || item.attempts > 0)
    .sort((a, b) => b.remainingSeconds - a.remainingSeconds || b.attempts - a.attempts);
}

export async function clearAllOfflineAuthLockouts(): Promise<number> {
  const map = await readLockoutMap();
  const count = Object.keys(map).length;
  if (count === 0) return 0;
  await writeLockoutMap({});
  return count;
}

export interface ReadOnlyRegistryLookup {
  hasLocalDb: boolean;
  exists: boolean;
  role?: 'Student' | 'Teacher';
  record?: StudentRecord | TeacherRecord;
  archivedDecision?: string;
  demoDataPurgedAt?: string;
  logo?: string;
}

async function readSnapshotStrictlyReadOnly(): Promise<{
  hasLocalDb: boolean;
  snapshot: SchoolDatabaseSnapshot | null;
}> {
  if (typeof indexedDB !== 'undefined') {
    try {
      let dbExists = true;
      if (typeof indexedDB.databases === 'function') {
        const list = await Promise.race([
          indexedDB.databases(),
          new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 400)),
        ]);
        if (Array.isArray(list)) {
          dbExists = list.some((d) => d.name === DB_NAME);
        }
      }
      if (dbExists) {
        const idbSnap = await new Promise<SchoolDatabaseSnapshot | null>((resolve) => {
          let settled = false;
          const finish = (val: SchoolDatabaseSnapshot | null) => {
            if (!settled) {
              settled = true;
              window.clearTimeout(timer);
              resolve(val);
            }
          };
          const timer = window.setTimeout(() => finish(null), 400);
          const req = indexedDB.open(DB_NAME);
          let aborted = false;
          req.onupgradeneeded = () => {
            aborted = true;
            req.transaction?.abort();
            finish(null);
          };
          req.onblocked = () => finish(null);
          req.onsuccess = () => {
            const db = req.result;
            attachVersionChangeGuard(db);
            if (aborted || settled) {
              try {
                db.close();
              } catch {
                // ignore close errors
              }
              return;
            }
            if (!db.objectStoreNames.contains(STORE_NAME)) {
              db.close();
              finish(null);
              return;
            }
            const tx = db.transaction(STORE_NAME, 'readonly');
            const g = tx.objectStore(STORE_NAME).get(SNAPSHOT_KEY);
            g.onsuccess = () => {
              db.close();
              finish((g.result as SchoolDatabaseSnapshot) || null);
            };
            g.onerror = () => {
              db.close();
              finish(null);
            };
          };
          req.onerror = () => finish(null);
        });
        if (idbSnap && idbSnap.settings) {
          const stored = idbSnap as StoredSnapshotRecord;
          let students = Array.isArray(stored.students) ? stored.students : [];
          if (isEncryptedVaultEnvelope(stored.encryptedStudents)) {
            try {
              const dec = await decryptWithDeviceKey<SchoolDatabaseSnapshot['students']>(
                stored.encryptedStudents,
              );
              students = Array.isArray(dec) ? dec : [];
            } catch {
              students = [];
            }
          }
          return {
            hasLocalDb: true,
            snapshot: {
              ...idbSnap,
              students,
            },
          };
        }
      }
    } catch {
      // Fall through to read-only LocalStorage mirror
    }
  }

  const mirror = readSnapshotMirrorSync();
  if (mirror) {
    return {hasLocalDb: true, snapshot: mirror};
  }

  return {hasLocalDb: false, snapshot: null};
}

/**
 * Strictly READ-ONLY lookup used by PublicVerificationPage (?verify=1).
 * Never creates the DB or writes anything if it doesn't already exist.
 */
export async function lookupRegistryReadOnlyById(
  personId: string,
): Promise<ReadOnlyRegistryLookup> {
  const {hasLocalDb, snapshot} = await readSnapshotStrictlyReadOnly();
  if (!hasLocalDb || !snapshot) {
    return {hasLocalDb: false, exists: false};
  }

  const demoDataPurgedAt = snapshot.settings?.demoDataPurgedAt;
  const logo = snapshot.settings?.media?.schoolLogo;

  const student = snapshot.students?.find((s) => s.id === personId);
  if (student) {
    if (student.deletedAt) {
      return {hasLocalDb: true, exists: false, demoDataPurgedAt, logo};
    }
    return {
      hasLocalDb: true,
      exists: true,
      role: 'Student',
      record: student,
      demoDataPurgedAt,
      logo,
    };
  }

  const teacher = snapshot.teachers?.find((t) => t.id === personId);
  if (teacher) {
    if (teacher.deletedAt) {
      return {hasLocalDb: true, exists: false, demoDataPurgedAt, logo};
    }
    return {
      hasLocalDb: true,
      exists: true,
      role: 'Teacher',
      record: teacher,
      demoDataPurgedAt,
      logo,
    };
  }

  const archived = snapshot.previousTranscripts?.find(
    (pt) => pt.studentId === personId,
  );
  if (archived) {
    return {
      hasLocalDb: true,
      exists: true,
      role: 'Student',
      archivedDecision: archived.decision,
      demoDataPurgedAt,
      logo,
    };
  }

  return {hasLocalDb: true, exists: false, demoDataPurgedAt, logo};
}

/**
 * Strictly READ-ONLY lookup used by PublicVerificationPage (?verify=1).
 * Never creates the DB or writes anything if it doesn't already exist.
 */
export async function lookupPersonReadOnlyById(
  personId: string,
): Promise<{record: StudentRecord | TeacherRecord; role: 'Student' | 'Teacher'; logo?: string} | null> {
  const res = await lookupRegistryReadOnlyById(personId);
  if (!res.exists || !res.record || !res.role) return null;
  return {record: res.record, role: res.role, logo: res.logo};
}

const ASSISTANT_MEMORY_KEY = 'assistant_memory_v1';
const ASSISTANT_MEMORY_LS_KEY = 'biftu_bari_assistant_memory_v1';

export async function loadAssistantMemoryFromCache(): Promise<
  Array<{
    memoryId: string;
    category: 'RULE' | 'GOAL' | 'PREFERENCE' | 'NOTE';
    content: string;
    isActive: boolean;
    createdAt: string;
    updatedAt: string;
  }>
> {
  if (typeof indexedDB !== 'undefined') {
    let db: IDBDatabase | null = null;
    try {
      db = await openDB(1500);
      const cached = await new Promise<unknown>((resolve, reject) => {
        const tx = db!.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(ASSISTANT_MEMORY_KEY);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      if (Array.isArray(cached)) {
        return cached as Array<{
          memoryId: string;
          category: 'RULE' | 'GOAL' | 'PREFERENCE' | 'NOTE';
          content: string;
          isActive: boolean;
          createdAt: string;
          updatedAt: string;
        }>;
      }
    } catch {
      // fall back to LocalStorage mirror
    } finally {
      if (db) {
        try {
          db.close();
        } catch {
          // ignore
        }
      }
    }
  }
  try {
    const raw = localStorage.getItem(ASSISTANT_MEMORY_LS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function saveAssistantMemoryToCache(
  items: Array<{
    memoryId: string;
    category: 'RULE' | 'GOAL' | 'PREFERENCE' | 'NOTE';
    content: string;
    isActive: boolean;
    createdAt: string;
    updatedAt: string;
  }>,
): Promise<void> {
  if (typeof indexedDB !== 'undefined') {
    let db: IDBDatabase | null = null;
    try {
      db = await openDB(2000);
      await new Promise<void>((resolve, reject) => {
        const tx = db!.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(items, ASSISTANT_MEMORY_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      // ignore idb errors
    } finally {
      if (db) {
        try {
          db.close();
        } catch {
          // ignore
        }
      }
    }
  }
  try {
    localStorage.setItem(ASSISTANT_MEMORY_LS_KEY, JSON.stringify(items));
  } catch {
    // ignore quota errors
  }
}

function deleteIndexedDbByName(name: string, timeoutMs = 1500): Promise<void> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve();
      return;
    }
    let settled = false;
    const finish = () => {
      if (!settled) {
        settled = true;
        if (timer !== null && typeof window !== 'undefined') {
          window.clearTimeout(timer);
        }
        resolve();
      }
    };
    const timer =
      typeof window !== 'undefined' ? window.setTimeout(finish, timeoutMs) : null;
    try {
      const req = indexedDB.deleteDatabase(name);
      req.onsuccess = finish;
      req.onerror = finish;
      req.onblocked = finish;
    } catch {
      finish();
    }
  });
}

/**
 * Shared-device / computer-lab wipe: clears localStorage, sessionStorage,
 * both school IndexedDB databases (`biftu_bari_school_db` & `biftu_bari_keystore`),
 * and all Cache Storage buckets.
 */
export async function wipeAllLocalDeviceData(): Promise<void> {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.clear();
    }
  } catch {
    // ignore storage errors
  }
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.clear();
    }
  } catch {
    // ignore storage errors
  }
  await Promise.allSettled([
    deleteIndexedDbByName(DB_NAME),
    deleteIndexedDbByName('biftu_bari_keystore'),
  ]);
  try {
    if (typeof caches !== 'undefined' && typeof caches.keys === 'function') {
      const keys = await caches.keys();
      await Promise.allSettled(keys.map((key) => caches.delete(key)));
    }
  } catch {
    // ignore cache storage errors
  }
}

