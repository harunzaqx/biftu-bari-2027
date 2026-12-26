import type {SchoolCredential} from '../types/school';

export const PBKDF2_ITERATIONS = 310000;
export const LEGACY_PBKDF2_ITERATIONS = 100000;

const KEYSTORE_DB_NAME = 'biftu_bari_keystore';
const KEYSTORE_DB_VERSION = 1;
const KEYSTORE_STORE_NAME = 'keys';
const DEVICE_AES_KEY_ID = 'device_aes_gcm_256_v1';
const DEVICE_HMAC_KEY_ID = 'device_hmac_sha256_v1';

export interface EncryptedVaultEnvelope {
  v: 1;
  alg: 'AES-GCM-256';
  iv: string; // base64 96-bit (12-byte) IV
  ciphertext: string; // base64 AES-GCM ciphertext
}

let cachedAesKey: CryptoKey | null = null;
let cachedHmacKey: CryptoKey | null = null;
let keystorePromise: Promise<{aesKey: CryptoKey; hmacKey: CryptoKey}> | null = null;

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function generateSaltBase64(length = 16): string {
  const salt = new Uint8Array(length);
  crypto.getRandomValues(salt);
  return bytesToBase64(salt);
}

function toArrayBuffer(view: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(view.byteLength);
  copy.set(view);
  return copy.buffer;
}

function openKeystoreDb(timeoutMs = 2500): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer =
      typeof window !== 'undefined'
        ? window.setTimeout(() => {
            if (!settled) {
              settled = true;
              reject(new Error('KEYSTORE_OPEN_TIMEOUT'));
            }
          }, timeoutMs)
        : null;

    const clearTimer = () => {
      if (timer !== null && typeof window !== 'undefined') {
        window.clearTimeout(timer);
      }
    };

    const req = indexedDB.open(KEYSTORE_DB_NAME, KEYSTORE_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(KEYSTORE_STORE_NAME)) {
        db.createObjectStore(KEYSTORE_STORE_NAME);
      }
    };
    req.onblocked = () => {
      if (!settled) {
        settled = true;
        clearTimer();
        reject(new Error('KEYSTORE_OPEN_BLOCKED'));
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        try {
          db.close();
        } catch {
          // ignore
        }
      };
      if (settled) {
        try {
          db.close();
        } catch {
          // ignore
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
        reject(req.error || new Error('KEYSTORE_OPEN_ERROR'));
      }
    };
  });
}

async function readKeyFromStore(db: IDBDatabase, keyId: string): Promise<CryptoKey | null> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(KEYSTORE_STORE_NAME, 'readonly');
    const req = tx.objectStore(KEYSTORE_STORE_NAME).get(keyId);
    req.onsuccess = () => {
      const val = req.result;
      if (val && typeof val === 'object' && 'type' in val && 'extractable' in val) {
        resolve(val as CryptoKey);
      } else {
        resolve(null);
      }
    };
    req.onerror = () => reject(req.error);
  });
}

async function writeKeyToStore(db: IDBDatabase, keyId: string, key: CryptoKey): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(KEYSTORE_STORE_NAME, 'readwrite');
    tx.objectStore(KEYSTORE_STORE_NAME).put(key, keyId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * Generates or retrieves non-extractable device-bound CryptoKey handles
 * (AES-GCM 256-bit and HMAC SHA-256) persisted inside IndexedDB `biftu_bari_keystore`.
 * Raw key bytes can never be exported by scripts or DevTools inspection.
 */
export async function getOrCreateDeviceKeys(): Promise<{
  aesKey: CryptoKey;
  hmacKey: CryptoKey;
}> {
  if (cachedAesKey && cachedHmacKey) {
    return {aesKey: cachedAesKey, hmacKey: cachedHmacKey};
  }
  if (keystorePromise) {
    return keystorePromise;
  }

  keystorePromise = (async () => {
    const generateFreshAes = () =>
      crypto.subtle.generateKey(
        {name: 'AES-GCM', length: 256},
        false, // strictly non-extractable
        ['encrypt', 'decrypt'],
      );
    const generateFreshHmac = () =>
      crypto.subtle.generateKey(
        {name: 'HMAC', hash: 'SHA-256', length: 256},
        false, // strictly non-extractable
        ['sign', 'verify'],
      );

    if (typeof indexedDB === 'undefined') {
      const [aesKey, hmacKey] = await Promise.all([generateFreshAes(), generateFreshHmac()]);
      cachedAesKey = aesKey;
      cachedHmacKey = hmacKey;
      return {aesKey, hmacKey};
    }

    let db: IDBDatabase | null = null;
    try {
      db = await openKeystoreDb();
      let aesKey = await readKeyFromStore(db, DEVICE_AES_KEY_ID);
      let hmacKey = await readKeyFromStore(db, DEVICE_HMAC_KEY_ID);

      if (!aesKey || aesKey.extractable) {
        aesKey = await generateFreshAes();
        await writeKeyToStore(db, DEVICE_AES_KEY_ID, aesKey);
      }
      if (!hmacKey || hmacKey.extractable) {
        hmacKey = await generateFreshHmac();
        await writeKeyToStore(db, DEVICE_HMAC_KEY_ID, hmacKey);
      }

      cachedAesKey = aesKey;
      cachedHmacKey = hmacKey;
      return {aesKey, hmacKey};
    } catch {
      // Ephemeral fallback if IndexedDB keystore is temporarily unavailable
      const [aesKey, hmacKey] = await Promise.all([generateFreshAes(), generateFreshHmac()]);
      cachedAesKey = aesKey;
      cachedHmacKey = hmacKey;
      return {aesKey, hmacKey};
    } finally {
      if (db) {
        try {
          db.close();
        } catch {
          // ignore
        }
      }
      keystorePromise = null;
    }
  })();

  return keystorePromise;
}

export function isEncryptedVaultEnvelope(value: unknown): value is EncryptedVaultEnvelope {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return (
    v.v === 1 &&
    v.alg === 'AES-GCM-256' &&
    typeof v.iv === 'string' &&
    v.iv.length > 0 &&
    typeof v.ciphertext === 'string' &&
    v.ciphertext.length > 0
  );
}

export async function encryptWithDeviceKey(plaintextObj: unknown): Promise<EncryptedVaultEnvelope> {
  const {aesKey} = await getOrCreateDeviceKeys();
  const ivBytes = new Uint8Array(12); // fresh 96-bit random IV per encryption
  crypto.getRandomValues(ivBytes);
  const encoded = new TextEncoder().encode(JSON.stringify(plaintextObj));
  const cipherBuf = await crypto.subtle.encrypt(
    {name: 'AES-GCM', iv: toArrayBuffer(ivBytes)},
    aesKey,
    encoded,
  );
  return {
    v: 1,
    alg: 'AES-GCM-256',
    iv: bytesToBase64(ivBytes),
    ciphertext: bytesToBase64(new Uint8Array(cipherBuf)),
  };
}

export async function decryptWithDeviceKey<T>(envelope: EncryptedVaultEnvelope): Promise<T> {
  if (!isEncryptedVaultEnvelope(envelope)) {
    throw new Error('INVALID_VAULT_ENVELOPE');
  }
  const {aesKey} = await getOrCreateDeviceKeys();
  const ivBytes = base64ToBytes(envelope.iv);
  const cipherBytes = base64ToBytes(envelope.ciphertext);
  const plainBuf = await crypto.subtle.decrypt(
    {name: 'AES-GCM', iv: toArrayBuffer(ivBytes)},
    aesKey,
    toArrayBuffer(cipherBytes),
  );
  return JSON.parse(new TextDecoder().decode(plainBuf)) as T;
}

export async function signWithDeviceHmac(canonicalData: string): Promise<string> {
  const {hmacKey} = await getOrCreateDeviceKeys();
  const encoded = new TextEncoder().encode(canonicalData);
  const sigBuf = await crypto.subtle.sign('HMAC', hmacKey, encoded);
  return bytesToBase64(new Uint8Array(sigBuf));
}

export async function verifyWithDeviceHmac(
  canonicalData: string,
  signatureBase64: string,
): Promise<boolean> {
  if (!signatureBase64 || typeof signatureBase64 !== 'string') return false;
  try {
    const {hmacKey} = await getOrCreateDeviceKeys();
    const encoded = new TextEncoder().encode(canonicalData);
    const sigBytes = base64ToBytes(signatureBase64);
    return await crypto.subtle.verify('HMAC', hmacKey, toArrayBuffer(sigBytes), encoded);
  } catch {
    return false;
  }
}

export async function derivePbkdf2Hash(
  secret: string,
  saltBase64: string,
  iterations = PBKDF2_ITERATIONS,
): Promise<string> {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const saltBytes = base64ToBytes(saltBase64);
  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(saltBytes),
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    256,
  );
  return bytesToBase64(new Uint8Array(derivedBits));
}

export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function validateStrongRecoveryPin(pin: string): {ok: boolean; message: string} {
  const clean = pin.trim();
  if (!clean) {
    return {ok: false, message: 'Enter a Strong Recovery PIN.'};
  }
  if (/\s/.test(clean)) {
    return {ok: false, message: 'Recovery PIN cannot contain spaces or whitespace.'};
  }
  if (clean.length < 8) {
    return {
      ok: false,
      message:
        'Strong Recovery PIN must be at least 8 characters and include uppercase, lowercase, number, and symbol.',
    };
  }
  if (!/[A-Z]/.test(clean)) {
    return {ok: false, message: 'Recovery PIN must include at least 1 uppercase letter (A-Z).'};
  }
  if (!/[a-z]/.test(clean)) {
    return {ok: false, message: 'Recovery PIN must include at least 1 lowercase letter (a-z).'};
  }
  if (!/[0-9]/.test(clean)) {
    return {ok: false, message: 'Recovery PIN must include at least 1 number (0-9).'};
  }
  if (!/[^A-Za-z0-9\s]/.test(clean)) {
    return {
      ok: false,
      message: 'Recovery PIN must include at least 1 special character (e.g., @, #, $, !).',
    };
  }
  return {ok: true, message: 'Strong Recovery PIN accepted.'};
}

export async function hashRecoveryPin(pin: string): Promise<string> {
  const trimmed = pin.trim();
  if (!trimmed) return 'NONE';
  const salt = generateSaltBase64(16);
  const hash = await derivePbkdf2Hash(trimmed, salt, PBKDF2_ITERATIONS);
  return `${salt}:${hash}:${PBKDF2_ITERATIONS}`;
}

export async function verifyRecoveryPin(
  pin: string,
  storedSaltedHash: string,
  fallbackSalt?: string,
  fallbackIterations?: number,
): Promise<boolean> {
  const trimmed = pin.trim();
  const stored = (storedSaltedHash || '').trim();
  if (!trimmed || !stored || stored.toUpperCase() === 'NONE') return false;

  const parts = stored.split(':').map((p) => p.trim());
  let salt = '';
  let expectedHash = '';
  let primaryIter =
    typeof fallbackIterations === 'number' &&
    Number.isFinite(fallbackIterations) &&
    fallbackIterations >= 10000
      ? Math.floor(fallbackIterations)
      : PBKDF2_ITERATIONS;

  if (parts.length === 3) {
    const p0 = Number(parts[0]);
    const p2 = Number(parts[2]);
    if (Number.isFinite(p2) && p2 >= 10000 && /^\d+$/.test(parts[2])) {
      salt = parts[0];
      expectedHash = parts[1];
      primaryIter = Math.floor(p2);
    } else if (Number.isFinite(p0) && p0 >= 10000 && /^\d+$/.test(parts[0])) {
      primaryIter = Math.floor(p0);
      salt = parts[1];
      expectedHash = parts[2];
    } else {
      return false;
    }
  } else if (parts.length === 2) {
    salt = parts[0];
    expectedHash = parts[1];
  } else if (parts.length === 1 && fallbackSalt) {
    salt = fallbackSalt.trim();
    expectedHash = parts[0];
  } else {
    return false;
  }

  if (!salt || !expectedHash) return false;
  const candidateIterations = [primaryIter];
  for (const fallback of [PBKDF2_ITERATIONS, LEGACY_PBKDF2_ITERATIONS]) {
    if (!candidateIterations.includes(fallback)) {
      candidateIterations.push(fallback);
    }
  }

  for (const iterations of candidateIterations) {
    try {
      const computed = await derivePbkdf2Hash(trimmed, salt, iterations);
      if (constantTimeEqual(computed, expectedHash)) {
        return true;
      }
    } catch {
      // try alternate iteration count
    }
  }
  return false;
}

export async function verifyCredentialPasswordWithMatch(
  credential: SchoolCredential,
  password: string,
): Promise<{ok: boolean; matchedIterations: number | null}> {
  if (!credential?.passwordSalt || !credential?.passwordHash) {
    return {ok: false, matchedIterations: null};
  }
  const primaryIterations =
    typeof credential.iterations === 'number' &&
    Number.isFinite(credential.iterations) &&
    credential.iterations >= 10000
      ? Math.floor(credential.iterations)
      : LEGACY_PBKDF2_ITERATIONS;

  const candidateIterations = [primaryIterations];
  for (const fallback of [PBKDF2_ITERATIONS, LEGACY_PBKDF2_ITERATIONS]) {
    if (!candidateIterations.includes(fallback)) {
      candidateIterations.push(fallback);
    }
  }

  for (const iterations of candidateIterations) {
    try {
      const computed = await derivePbkdf2Hash(password, credential.passwordSalt, iterations);
      if (constantTimeEqual(computed, credential.passwordHash)) {
        return {ok: true, matchedIterations: iterations};
      }
    } catch {
      // try next iteration candidate
    }
  }
  return {ok: false, matchedIterations: null};
}

export async function verifyCredentialPassword(
  credential: SchoolCredential,
  password: string,
): Promise<boolean> {
  const res = await verifyCredentialPasswordWithMatch(credential, password);
  return res.ok;
}

export async function createCredentialRecord(params: {
  accountId: string;
  username: string;
  displayName: string;
  role: 'MASTER_ADMIN' | 'Admin' | 'Teacher' | 'Student';
  teacherId?: string;
  studentId?: string;
  password: string;
  recoveryPin?: string;
  recoveryPhone?: string;
  recoveryEmail?: string;
  disabled?: boolean;
  canEnrollStudents?: boolean;
  sessionEpoch?: number;
  deviceId: string;
}): Promise<SchoolCredential> {
  const now = new Date().toISOString();
  const passwordSalt = generateSaltBase64(16);
  const passwordHash = await derivePbkdf2Hash(params.password, passwordSalt, PBKDF2_ITERATIONS);
  const recoveryPinHash = params.recoveryPin?.trim()
    ? await hashRecoveryPin(params.recoveryPin)
    : 'NONE';
  const recoveryPhone = params.recoveryPhone?.trim() || undefined;
  const recoveryEmail = params.recoveryEmail?.trim().toLowerCase() || undefined;
  return {
    accountId: params.accountId,
    username: params.username.trim().toLowerCase(),
    displayName: params.displayName.trim(),
    role: params.role,
    ...(params.teacherId ? {teacherId: params.teacherId} : {}),
    ...(params.studentId ? {studentId: params.studentId} : {}),
    passwordSalt,
    passwordHash,
    iterations: PBKDF2_ITERATIONS,
    recoveryPinHash,
    ...(recoveryPhone ? {recoveryPhone} : {}),
    ...(recoveryEmail ? {recoveryEmail} : {}),
    disabled: Boolean(params.disabled),
    ...(params.role === 'Teacher'
      ? {canEnrollStudents: Boolean(params.canEnrollStudents)}
      : {}),
    sessionEpoch: params.sessionEpoch && params.sessionEpoch >= 1 ? Math.floor(params.sessionEpoch) : 1,
    passwordUpdatedAt: now,
    deviceId: params.deviceId,
    updatedAt: now,
  };
}

export async function updateCredentialPassword(
  credential: SchoolCredential,
  newPassword: string,
  deviceId: string,
  newRecoveryPin?: string,
  options?: {keepEpoch?: boolean; recoveryPhone?: string; recoveryEmail?: string},
): Promise<SchoolCredential> {
  const now = new Date().toISOString();
  const passwordSalt = generateSaltBase64(16);
  const passwordHash = await derivePbkdf2Hash(newPassword, passwordSalt, PBKDF2_ITERATIONS);
  const recoveryPinHash =
    typeof newRecoveryPin === 'string' && newRecoveryPin.trim()
      ? await hashRecoveryPin(newRecoveryPin)
      : credential.recoveryPinHash;
  const recoveryPhone =
    typeof options?.recoveryPhone === 'string'
      ? options.recoveryPhone.trim() || undefined
      : credential.recoveryPhone;
  const recoveryEmail =
    typeof options?.recoveryEmail === 'string'
      ? options.recoveryEmail.trim().toLowerCase() || undefined
      : credential.recoveryEmail;
  const currentEpoch = Math.max(1, Number(credential.sessionEpoch || 1));
  const nextEpoch = options?.keepEpoch ? currentEpoch : currentEpoch + 1;
  return {
    ...credential,
    passwordSalt,
    passwordHash,
    iterations: PBKDF2_ITERATIONS,
    recoveryPinHash,
    ...(recoveryPhone ? {recoveryPhone} : {recoveryPhone: undefined}),
    ...(recoveryEmail ? {recoveryEmail} : {recoveryEmail: undefined}),
    sessionEpoch: nextEpoch,
    passwordUpdatedAt: now,
    updatedAt: now,
    deviceId,
  };
}

// Passphrase-encrypted JSON Credential Sync Bundle (PBKDF2 + AES-GCM)
export interface EncryptedCredentialBundle {
  format: 'biftu-bari-credentials-v1';
  exportedAt: string;
  salt: string;
  iv: string;
  ciphertext: string;
}

async function deriveAesKey(
  passphrase: string,
  saltBase64: string,
): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  const saltBytes = base64ToBytes(saltBase64);
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(saltBytes),
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    baseKey,
    {name: 'AES-GCM', length: 256},
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function encryptCredentialBundle(
  credentials: SchoolCredential[],
  passphrase: string,
): Promise<EncryptedCredentialBundle> {
  const salt = generateSaltBase64(16);
  const ivBytes = new Uint8Array(12);
  crypto.getRandomValues(ivBytes);
  const key = await deriveAesKey(passphrase, salt);
  const plaintext = new TextEncoder().encode(JSON.stringify({credentials}));
  const cipherBuffer = await crypto.subtle.encrypt(
    {name: 'AES-GCM', iv: toArrayBuffer(ivBytes)},
    key,
    plaintext,
  );
  return {
    format: 'biftu-bari-credentials-v1',
    exportedAt: new Date().toISOString(),
    salt,
    iv: bytesToBase64(ivBytes),
    ciphertext: bytesToBase64(new Uint8Array(cipherBuffer)),
  };
}

export async function decryptCredentialBundle(
  bundle: EncryptedCredentialBundle,
  passphrase: string,
): Promise<SchoolCredential[]> {
  if (bundle.format !== 'biftu-bari-credentials-v1') {
    throw new Error('Unrecognized credential bundle format.');
  }
  const key = await deriveAesKey(passphrase, bundle.salt);
  const ivBytes = base64ToBytes(bundle.iv);
  const cipherBytes = base64ToBytes(bundle.ciphertext);
  const plainBuffer = await crypto.subtle.decrypt(
    {name: 'AES-GCM', iv: toArrayBuffer(ivBytes)},
    key,
    toArrayBuffer(cipherBytes),
  );
  const parsed = JSON.parse(new TextDecoder().decode(plainBuffer)) as {
    credentials: SchoolCredential[];
  };
  if (!Array.isArray(parsed.credentials)) {
    throw new Error('Invalid credential payload inside bundle.');
  }
  return parsed.credentials;
}

export function getOrCreateDeviceId(): string {
  const key = 'biftu_bari_device_id';
  try {
    const existing = localStorage.getItem(key);
    if (existing) return existing;
    const created = `BB-DEV-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    localStorage.setItem(key, created);
    return created;
  } catch {
    return `BB-DEV-${Math.random().toString(36).slice(2, 10).toUpperCase()}`;
  }
}
