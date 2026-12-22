import type {
  SchoolDatabaseSnapshot,
  StudentRecord,
  TeacherRecord,
} from '../types/school';

const DB_NAME = 'biftu_bari_school_db';
const DB_VERSION = 1;
const STORE_NAME = 'app_state';
const SNAPSHOT_KEY = 'snapshot_v1';
export const MIRROR_LS_KEY = 'biftu_bari_mirror_v1';

export type SnapshotLoadStatus = 'loaded' | 'empty' | 'timeout' | 'error';

export interface SnapshotLoadResult {
  status: SnapshotLoadStatus;
  snapshot: SchoolDatabaseSnapshot | null;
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

export function readSnapshotMirrorSync(): SchoolDatabaseSnapshot | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(MIRROR_LS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SchoolDatabaseSnapshot;
    if (parsed && parsed.settings) return parsed;
  } catch {
    // ignore corrupted mirror
  }
  return null;
}

export async function loadSnapshotFromStorageWithStatus(
  timeoutMs = 400,
): Promise<SnapshotLoadResult> {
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
        const record = await new Promise<SchoolDatabaseSnapshot | undefined>(
          (resolve, reject) => {
            const tx = db!.transaction(STORE_NAME, 'readonly');
            const store = tx.objectStore(STORE_NAME);
            const req = store.get(SNAPSHOT_KEY);
            req.onsuccess = () =>
              resolve(req.result as SchoolDatabaseSnapshot | undefined);
            req.onerror = () => reject(req.error);
          },
        );
        if (record && record.settings) {
          return {status: 'loaded', snapshot: record};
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
    db = await openDB(3000);
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(payload, SNAPSHOT_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Keep LocalStorage mirror below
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
    // Mirror compact copy (omit heavy base64 PDFs if quota constrained)
    const compact: SchoolDatabaseSnapshot = {
      ...payload,
      idCardPdfs: {},
    };
    localStorage.setItem(MIRROR_LS_KEY, JSON.stringify(compact));
  } catch {
    // ignore quota errors
  }

  return savedAt;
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
          return {hasLocalDb: true, snapshot: idbSnap};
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

