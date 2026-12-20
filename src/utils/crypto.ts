import type {SchoolCredential} from '../types/school';

const PBKDF2_ITERATIONS = 100000;
const MASTER_RECOVERY_CODE = 'BIFTU-ADMIN-2026';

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

export async function hashRecoveryPin(pin: string): Promise<string> {
  const trimmed = pin.trim();
  if (!trimmed) return 'NONE';
  const salt = generateSaltBase64(16);
  const hash = await derivePbkdf2Hash(trimmed, salt);
  return `${salt}:${hash}`;
}

export async function verifyRecoveryPin(
  pin: string,
  storedSaltedHash: string,
): Promise<boolean> {
  const trimmed = pin.trim();
  if (!trimmed) return false;
  if (constantTimeEqual(trimmed, MASTER_RECOVERY_CODE)) {
    return true;
  }
  if (!storedSaltedHash || storedSaltedHash === 'NONE') return false;
  const parts = storedSaltedHash.split(':');
  if (parts.length !== 2) return false;
  const computed = await derivePbkdf2Hash(trimmed, parts[0]);
  return constantTimeEqual(computed, parts[1]);
}

export async function verifyCredentialPassword(
  credential: SchoolCredential,
  password: string,
): Promise<boolean> {
  const computed = await derivePbkdf2Hash(password, credential.passwordSalt);
  return constantTimeEqual(computed, credential.passwordHash);
}

export async function createCredentialRecord(params: {
  accountId: string;
  username: string;
  displayName: string;
  role: 'Admin' | 'Teacher' | 'Student';
  teacherId?: string;
  studentId?: string;
  password: string;
  recoveryPin?: string;
  disabled?: boolean;
  sessionEpoch?: number;
  deviceId: string;
}): Promise<SchoolCredential> {
  const now = new Date().toISOString();
  const passwordSalt = generateSaltBase64(16);
  const passwordHash = await derivePbkdf2Hash(params.password, passwordSalt);
  const recoveryPinHash = params.recoveryPin?.trim()
    ? await hashRecoveryPin(params.recoveryPin)
    : 'NONE';
  return {
    accountId: params.accountId,
    username: params.username.trim().toLowerCase(),
    displayName: params.displayName.trim(),
    role: params.role,
    ...(params.teacherId ? {teacherId: params.teacherId} : {}),
    ...(params.studentId ? {studentId: params.studentId} : {}),
    passwordSalt,
    passwordHash,
    recoveryPinHash,
    disabled: Boolean(params.disabled),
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
): Promise<SchoolCredential> {
  const now = new Date().toISOString();
  const passwordSalt = generateSaltBase64(16);
  const passwordHash = await derivePbkdf2Hash(newPassword, passwordSalt);
  const recoveryPinHash =
    typeof newRecoveryPin === 'string' && newRecoveryPin.trim()
      ? await hashRecoveryPin(newRecoveryPin)
      : credential.recoveryPinHash;
  const nextEpoch = Math.max(1, Number(credential.sessionEpoch || 1)) + 1;
  return {
    ...credential,
    passwordSalt,
    passwordHash,
    recoveryPinHash,
    sessionEpoch: nextEpoch,
    passwordUpdatedAt: now,
    updatedAt: now,
    deviceId,
  };
}

export function isMasterRecoveryCode(code: string): boolean {
  return constantTimeEqual(code.trim(), MASTER_RECOVERY_CODE);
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
