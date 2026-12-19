import type {
  SchoolDatabaseSnapshot,
  StudentRecord,
  TeacherRecord,
} from '../types/school';

const DB_NAME = 'biftu_bari_school_db';
const DB_VERSION = 1;
const STORE_NAME = 'app_state';
const SNAPSHOT_KEY = 'snapshot_v1';
const MIRROR_LS_KEY = 'biftu_bari_mirror_v1';

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function loadSnapshotFromStorage(): Promise<SchoolDatabaseSnapshot | null> {
  try {
    const db = await openDB();
    const record = await new Promise<SchoolDatabaseSnapshot | undefined>(
      (resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(SNAPSHOT_KEY);
        req.onsuccess = () =>
          resolve(req.result as SchoolDatabaseSnapshot | undefined);
        req.onerror = () => reject(req.error);
      },
    );
    db.close();
    if (record && record.settings) return record;
  } catch {
    // Fall through to LocalStorage mirror
  }
  try {
    const raw = localStorage.getItem(MIRROR_LS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as SchoolDatabaseSnapshot;
      if (parsed && parsed.settings) return parsed;
    }
  } catch {
    // ignore corrupted mirror
  }
  return null;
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

  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(payload, SNAPSHOT_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Keep LocalStorage mirror below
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

/**
 * Strictly READ-ONLY lookup used by PublicVerificationPage (?verify=1).
 * Never creates the DB or writes anything if it doesn't already exist.
 */
export async function lookupPersonReadOnlyById(
  personId: string,
): Promise<{record: StudentRecord | TeacherRecord; role: 'Student' | 'Teacher'; logo?: string} | null> {
  if (typeof indexedDB === 'undefined') return null;

  try {
    // Check if database exists when supported to guarantee zero writes
    if (typeof indexedDB.databases === 'function') {
      const list = await indexedDB.databases();
      if (!list.some((d) => d.name === DB_NAME)) {
        return null;
      }
    }
    const snapshot = await new Promise<SchoolDatabaseSnapshot | null>((resolve) => {
      const req = indexedDB.open(DB_NAME);
      let aborted = false;
      req.onupgradeneeded = () => {
        aborted = true;
        req.transaction?.abort();
        resolve(null);
      };
      req.onsuccess = () => {
        if (aborted) return;
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.close();
          resolve(null);
          return;
        }
        const tx = db.transaction(STORE_NAME, 'readonly');
        const g = tx.objectStore(STORE_NAME).get(SNAPSHOT_KEY);
        g.onsuccess = () => {
          db.close();
          resolve((g.result as SchoolDatabaseSnapshot) || null);
        };
        g.onerror = () => {
          db.close();
          resolve(null);
        };
      };
      req.onerror = () => resolve(null);
    });

    if (!snapshot) return null;
    const student = snapshot.students?.find(
      (s) => s.id === personId && !s.deletedAt,
    );
    if (student) {
      return {
        record: student,
        role: 'Student',
        logo: snapshot.settings?.media?.schoolLogo,
      };
    }
    const teacher = snapshot.teachers?.find(
      (t) => t.id === personId && !t.deletedAt,
    );
    if (teacher) {
      return {
        record: teacher,
        role: 'Teacher',
        logo: snapshot.settings?.media?.schoolLogo,
      };
    }
  } catch {
    return null;
  }
  return null;
}
