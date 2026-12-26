import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  buildDefaultClassFolders,
  buildDefaultSettings,
  buildDefaultSubjects,
  buildDemoSeedData,
} from '../data/defaults';
import {
  clearAllOfflineAuthLockouts,
  clearOfflineAuthLockout,
  getAllOfflineAuthLockouts,
  getOfflineAuthLockoutStatus,
  loadDecryptedCredentialsVault,
  loadSnapshotFromStorageWithStatus,
  purgeCredentialFromEncryptedVault,
  purgeLegacyCredentialLocalStorage,
  readSnapshotMirrorSync,
  recordOfflineAuthFailure,
  saveEncryptedCredentialsVault,
  saveSnapshotToStorage,
  wipeAllLocalDeviceData,
  type LockedSignInAccountEntry,
} from '../services/indexedDb';
import {
  purgeRemoteRecycleBinItem,
  restoreRemoteRecycleBinItem,
} from '../services/adminToolsService';
import {fetchAdminEnrollmentSummary} from '../services/onlineEnrollmentService';
import {
  authenticateMasterAdmin,
  changeMasterAdminPassword,
} from '../services/sovereignService';
import {
  buildLocalStudentTrackData,
  checkPublicAdminBootstrapStatus,
  fetchConnectedDevices,
  fetchStudentTrackData,
  getDefaultDeviceLabel,
  getDevicePlatformSummary,
  isCloudSyncConfigured,
  manageConnectedDevice,
  mergeCredentials,
  normalizeEndpoint,
  pullInitialCloudDataForNewDevice,
  pullRemoteCredentials,
  purgeCloudDemoData,
  pushAndPullCloudSync,
  pushRemoteCredentials,
  pushSingleOutboxItem,
  pushSanitizedSettingsRecord,
  runFullInitialCloudSync,
  sendDeviceHeartbeat,
  stripInlineMediaFromSettings,
  type SyncProgressInfo,
} from '../services/syncEngine';
import type {
  AcademicArchive,
  AcademicCalendarEvent,
  ArchiveSectionSnapshot,
  AttendanceRecord,
  AuditLogEntry,
  CalendarDisplayMode,
  ClassFolder,
  CloudSyncConfig,
  CurriculumGroup,
  DeviceManageAction,
  DeviceSessionRecord,
  DirectorLog,
  DrawerRestoreTarget,
  ExamScheduleSlot,
  ExternalTranscriptEntry,
  HistoryEntry,
  IdCardTarget,
  MarkRecord,
  NavigationIntent,
  OnlineEnrollmentSummary,
  PreviousTranscript,
  RolloverDecision,
  RouteId,
  SchoolCredential,
  SchoolDatabaseSnapshot,
  SchoolSettings,
  SchoolYearHistoryItem,
  SessionState,
  SortMode,
  StreamType,
  StudentConductCategory,
  StudentConductEntry,
  StudentRecord,
  StudentTrackData,
  StudentYearSummary,
  Subject,
  SyncCollectionName,
  SyncOutboxItem,
  TeacherAttendanceLog,
  TeacherRecord,
  ThemeMode,
  TimetableConfig,
  TimetableSlot,
  UndoEntry,
} from '../types/school';
import {
  curriculumGroupsToScopes,
  deriveGradesAndStreamFromGroups,
  getPresetSubjectsForGroup,
} from '../data/subjectPresets';
import {
  createCredentialRecord,
  getOrCreateDeviceId,
  hashRecoveryPin,
  PBKDF2_ITERATIONS,
  signWithDeviceHmac,
  updateCredentialPassword,
  validateStrongRecoveryPin,
  verifyCredentialPassword,
  verifyCredentialPasswordWithMatch,
  verifyRecoveryPin,
  verifyWithDeviceHmac,
} from '../utils/crypto';
import {
  DEFAULT_CLOUDFLARE_SYNC_URL,
  resolveCloudflareSyncUrl,
  resolveEffectiveCloudSyncConfig,
  resolveEnvSchoolSyncKey,
  saveCloudSyncMirror,
  stripTrailingSlash,
} from '../utils/cloudSyncConfig';
import {formatShortTime, gcToEc} from '../utils/ethiopianDate';
import {clearCachedMediaThumbnails} from '../utils/offlineStorage';
import {
  collectAllPersonIds,
  deduplicatingUpsertStudent,
  deduplicatingUpsertTeacher,
  findDuplicateOebStuCode,
  isValidGrade8AdmissionCode,
  isValidOebStuCode,
  isValidEthiopianPhone,
  normalizeFan,
  normalizeFin,
  normalizePhone,
  relinkPersonReferences,
  resolvePersonId,
} from '../utils/identity';
import {
  canonicalizeSubjectName,
  deduplicateAndMigrateSubjects,
  inferCanonicalSubjectMeta,
  inferCurriculumGroups,
  stripSubjectCodeSuffix,
} from '../utils/subjectDeduplication';
import {
  applyFaviconFromLogo,
  getEffectiveSchoolLogo,
  getPublicSchoolLogoUrl,
  readCachedSchoolLogo,
  refreshPublicLogoFromWorker,
  writeCachedSchoolLogo,
} from '../utils/schoolLogo';
import {
  clampScrimOpacity,
  readCachedCampusPhoto,
  readCampusPhotoMirror,
  refreshPublicCampusPhotoFromWorker,
  writeCachedCampusPhoto,
  writeCampusPhotoMirror,
} from '../utils/campusPhoto';
import {
  solveTimetable,
  type TimetableSolveOutput,
} from '../utils/timetableSolver';

const SESSION_LS_KEY = 'biftu_bari_session_v1';
const DEVICE_BAN_LS_KEY = 'biftu_bari_device_ban_v1';
const SESSION_EPOCH_LS_KEY = 'biftu_bari_session_epoch_v1';
const SW_RELOAD_GUARD_KEY = 'bb_sw_reloaded_at';
const MAX_UNDO_STEPS = 15;
const AUTOSAVE_DEBOUNCE_MS = 300;
const AUTO_UPLOAD_DEBOUNCE_MS = 2000;
const BACKGROUND_SYNC_INTERVAL_MS = 60_000;
const SYNC_BACKOFF_STEPS_MS = [60_000, 120_000, 300_000] as const;
const MAX_OUTBOX_AUTO_ATTEMPTS = 4;
const UNDO_TOAST_MS = 6000;
const SW_UPDATE_TIMEOUT_MS = 5000;

let inMemorySyncLockHeld = false;

/**
 * Cross-tab single-flight lock using Web Locks API (navigator.locks) with clean
 * in-memory fallback so two open tabs never race or push duplicate syncOutbox batches.
 */
async function runWithCrossTabSyncLock(work: () => Promise<void>): Promise<void> {
  const navLocks =
    typeof navigator !== 'undefined' &&
    'locks' in navigator &&
    navigator.locks &&
    typeof navigator.locks.request === 'function'
      ? navigator.locks
      : null;

  if (navLocks) {
    let executed = false;
    await navLocks.request('biftu_bari_bg_sync_lock', {ifAvailable: true}, async (lock) => {
      if (!lock) return;
      executed = true;
      await work();
    });
    if (!executed) return;
    return;
  }

  if (inMemorySyncLockHeld) return;
  inMemorySyncLockHeld = true;
  try {
    await work();
  } finally {
    inMemorySyncLockHeld = false;
  }
}

function recordOutboxRetryFailure(
  items: SyncOutboxItem[],
  attemptedKeys: Set<string>,
  errorMessage: string,
): SyncOutboxItem[] {
  const nowIso = new Date().toISOString();
  const safeErr = (errorMessage || 'Network error during cloud upload.').slice(0, 220);
  return items.map((item) => {
    const k = `${item.collection}:${item.recordId}`;
    if (!attemptedKeys.has(k)) return item;
    const nextAttempts = (item.attemptCount || 0) + 1;
    const shouldPause = nextAttempts >= MAX_OUTBOX_AUTO_ATTEMPTS;
    return {
      ...item,
      attemptCount: nextAttempts,
      lastAttemptAt: nowIso,
      lastError: safeErr,
      ...(shouldPause ? {autoSyncPaused: true, needsRetry: true} : {}),
    };
  });
}

function isSessionExpiredError(message?: string): boolean {
  if (!message) return false;
  return /\b401\b|unauthorized|session[_\s-]*epoch|session[_\s-]*expired|invalid[_\s-]*session/i.test(
    message,
  );
}

function isPublicSandboxUrl(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const params = new URLSearchParams(window.location.search);
    return params.get('verify') === '1' || params.get('enroll') === '1';
  } catch {
    return false;
  }
}

function dedupeSyncOutbox(items: SyncOutboxItem[]): SyncOutboxItem[] {
  const map = new Map<string, SyncOutboxItem>();
  for (const item of items || []) {
    if (!item?.collection || !item?.recordId) continue;
    const key = `${item.collection}:${item.recordId}`;
    const prev = map.get(key);
    if (!prev || Date.parse(item.updatedAt || '0') >= Date.parse(prev.updatedAt || '0')) {
      map.set(key, item);
    }
  }
  return Array.from(map.values());
}

function isMasterAdminOutboxItem(item: SyncOutboxItem): boolean {
  if (item.collection !== 'credentials') return false;
  if (item.recordId.startsWith('MASTER-')) return true;
  const payload =
    item.payload && typeof item.payload === 'object'
      ? (item.payload as {role?: string; username?: string})
      : null;
  if (payload?.role === 'MASTER_ADMIN') return true;
  if (payload?.username?.trim().toLowerCase() === 'harun_zaqx') return true;
  return false;
}

function stableComparableRecord(
  collection: SyncCollectionName,
  record: unknown,
): string {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    return JSON.stringify(record ?? null);
  }
  const copy: Record<string, unknown> = {...(record as Record<string, unknown>)};
  delete copy.updatedAt;
  delete copy.lastSyncedAt;
  delete copy.lastCloudSyncAt;
  delete copy.lastSavedAt;
  delete copy.lastSyncedEndpoint;
  delete copy.lastCredentialPullAt;
  if (collection === 'students' || collection === 'teachers') {
    if (typeof copy.identityPhotoRaw === 'string' && copy.identityPhotoRaw.startsWith('data:')) {
      delete copy.identityPhotoRaw;
    }
    if (
      typeof copy.identityPhotoStamped === 'string' &&
      copy.identityPhotoStamped.startsWith('data:')
    ) {
      delete copy.identityPhotoStamped;
    }
  }
  if (collection === 'settings') {
    delete copy.cloudSync;
    delete copy.deviceId;
    delete copy.media;
  }
  const sortedKeys = Object.keys(copy).sort();
  const normalized: Record<string, unknown> = {};
  for (const k of sortedKeys) {
    normalized[k] = copy[k];
  }
  return JSON.stringify(normalized);
}

function removeFlushedOutboxItems(
  currentOutbox: SyncOutboxItem[],
  flushedVersions: Map<string, string>,
): SyncOutboxItem[] {
  return (currentOutbox || []).filter((item) => {
    if (!item?.collection || !item?.recordId || isMasterAdminOutboxItem(item)) {
      return false;
    }
    if (flushedVersions.size === 0) return true;
    const key = `${item.collection}:${item.recordId}`;
    const pushedAt = flushedVersions.get(key);
    if (!pushedAt) return true;
    if (item.autoSyncPaused) return true;
    const itemMs = Date.parse(item.updatedAt || '');
    const pushedMs = Date.parse(pushedAt || '');
    if (!Number.isNaN(itemMs) && !Number.isNaN(pushedMs)) {
      return itemMs > pushedMs;
    }
    return item.updatedAt !== pushedAt;
  });
}

function reconcileAndPruneOutboxWithRemote(
  currentOutbox: SyncOutboxItem[],
  flushedVersions: Map<string, string>,
  remoteSnapshot?: Partial<SchoolDatabaseSnapshot>,
): SyncOutboxItem[] {
  const afterFlush = removeFlushedOutboxItems(currentOutbox, flushedVersions);
  if (!remoteSnapshot || afterFlush.length === 0) return afterFlush;

  const remoteByKey = new Map<string, {record: unknown; updatedAt?: string; deletedAt?: string}>();
  const indexArray = (
    collection: SyncCollectionName,
    list: unknown,
    fallbackTimeKey?: string,
  ) => {
    if (!Array.isArray(list)) return;
    for (const row of list) {
      if (!row || typeof row !== 'object') continue;
      const obj = row as Record<string, unknown>;
      const id =
        collection === 'credentials'
          ? String(obj.accountId || '').trim()
          : String(obj.id || '').trim();
      if (!id) continue;
      const ts =
        (typeof obj.updatedAt === 'string' && obj.updatedAt) ||
        (fallbackTimeKey && typeof obj[fallbackTimeKey] === 'string'
          ? (obj[fallbackTimeKey] as string)
          : undefined);
      remoteByKey.set(`${collection}:${id}`, {
        record: obj,
        updatedAt: ts,
        deletedAt: typeof obj.deletedAt === 'string' ? obj.deletedAt : undefined,
      });
    }
  };

  indexArray('students', remoteSnapshot.students);
  indexArray('teachers', remoteSnapshot.teachers);
  indexArray('classFolders', remoteSnapshot.classFolders);
  indexArray('subjects', remoteSnapshot.subjects);
  indexArray('marks', remoteSnapshot.marks);
  indexArray('attendance', remoteSnapshot.attendance);
  indexArray('timetable', remoteSnapshot.timetable);
  indexArray('examSchedules', remoteSnapshot.examSchedules);
  indexArray('academicArchives', remoteSnapshot.academicArchives, 'closedAt');
  indexArray('schoolYearHistory', remoteSnapshot.schoolYearHistory, 'date');
  indexArray('previousTranscripts', remoteSnapshot.previousTranscripts);
  indexArray('directorLogs', remoteSnapshot.directorLogs);
  indexArray('credentials', remoteSnapshot.credentials);
  const remoteWithLegacyDirector = remoteSnapshot as Partial<SchoolDatabaseSnapshot> & {
    directorOffice?: unknown;
  };
  if (remoteWithLegacyDirector.directorOffice) {
    indexArray('directorLogs', remoteWithLegacyDirector.directorOffice);
  }
  if (remoteSnapshot.settings) {
    const rawSettings = Array.isArray(remoteSnapshot.settings)
      ? remoteSnapshot.settings[0]
      : remoteSnapshot.settings;
    if (rawSettings && typeof rawSettings === 'object') {
      const settingsObj = rawSettings as Record<string, unknown>;
      remoteByKey.set('settings:school-settings', {
        record: settingsObj,
        updatedAt:
          typeof settingsObj.updatedAt === 'string' ? settingsObj.updatedAt : undefined,
      });
    }
  }

  return afterFlush.filter((item) => {
    if (item.autoSyncPaused) return true;
    const key = `${item.collection}:${item.recordId}`;
    const remoteEntry = remoteByKey.get(key);
    if (!remoteEntry) return true;

    if (item.op === 'delete') {
      if (!remoteEntry.deletedAt) return true;
      const itemMs = Date.parse(item.deletedAt || item.updatedAt || '');
      const remoteDelMs = Date.parse(remoteEntry.deletedAt);
      if (!Number.isNaN(itemMs) && !Number.isNaN(remoteDelMs) && itemMs <= remoteDelMs) {
        return false;
      }
      return true;
    }

    const itemMs = Date.parse(item.updatedAt || '');
    const remoteMs = Date.parse(remoteEntry.updatedAt || '');
    if (!Number.isNaN(itemMs) && !Number.isNaN(remoteMs) && itemMs <= remoteMs) {
      return false;
    }
    if (item.payload !== undefined) {
      try {
        if (
          stableComparableRecord(item.collection, item.payload) ===
          stableComparableRecord(item.collection, remoteEntry.record)
        ) {
          return false;
        }
      } catch {
        // keep row if comparison fails
      }
    }
    return true;
  });
}

function buildFlushedVersionMap(
  flushedItems:
    | Array<{collection: SyncOutboxItem['collection']; recordId: string; updatedAt: string}>
    | undefined,
  fallbackMap: Map<string, string>,
  isFullSuccess: boolean,
): Map<string, string> {
  if (Array.isArray(flushedItems) && flushedItems.length > 0) {
    const next = new Map<string, string>();
    for (const item of flushedItems) {
      next.set(`${item.collection}:${item.recordId}`, item.updatedAt);
    }
    return next;
  }
  return isFullSuccess ? fallbackMap : new Map<string, string>();
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T | null> {
  let timerId: number | null = null;
  try {
    return await Promise.race<T | null>([
      promise,
      new Promise<null>((resolve) => {
        timerId = window.setTimeout(() => resolve(null), timeoutMs);
      }),
    ]);
  } catch {
    return null;
  } finally {
    if (timerId !== null) window.clearTimeout(timerId);
  }
}

function readLocalDeviceBan(): {banned: boolean; reason?: string} {
  try {
    const raw = localStorage.getItem(DEVICE_BAN_LS_KEY);
    if (!raw) return {banned: false};
    const parsed = JSON.parse(raw) as {banned?: boolean; reason?: string};
    return {
      banned: Boolean(parsed?.banned),
      reason: typeof parsed?.reason === 'string' ? parsed.reason : undefined,
    };
  } catch {
    return {banned: false};
  }
}

function writeLocalDeviceBan(banned: boolean, reason?: string | null): void {
  try {
    if (!banned) {
      localStorage.removeItem(DEVICE_BAN_LS_KEY);
    } else {
      localStorage.setItem(
        DEVICE_BAN_LS_KEY,
        JSON.stringify({
          banned: true,
          reason: reason || '',
          updatedAt: new Date().toISOString(),
        }),
      );
    }
  } catch {
    // ignore storage errors
  }
}

interface SessionEpochStore {
  device: number;
  accounts: Record<string, number>;
}

function readSessionEpochStore(): SessionEpochStore {
  try {
    const raw = localStorage.getItem(SESSION_EPOCH_LS_KEY);
    if (!raw) return {device: 0, accounts: {}};
    const asNum = Number(raw);
    if (Number.isFinite(asNum) && asNum > 0) {
      return {device: Math.floor(asNum), accounts: {}};
    }
    const parsed = JSON.parse(raw) as Partial<SessionEpochStore>;
    const device =
      typeof parsed?.device === 'number' && Number.isFinite(parsed.device) && parsed.device > 0
        ? Math.floor(parsed.device)
        : 0;
    const accounts: Record<string, number> = {};
    if (parsed?.accounts && typeof parsed.accounts === 'object' && !Array.isArray(parsed.accounts)) {
      for (const [k, v] of Object.entries(parsed.accounts)) {
        const num = Number(v);
        if (k && Number.isFinite(num) && num > 0) {
          accounts[k] = Math.floor(num);
        }
      }
    }
    return {device, accounts};
  } catch {
    return {device: 0, accounts: {}};
  }
}

function readLocalSessionEpoch(accountId?: string | null): number {
  const store = readSessionEpochStore();
  if (accountId && store.accounts[accountId]) {
    return store.accounts[accountId];
  }
  return store.device;
}

function writeLocalSessionEpoch(epoch: number, accountId?: string | null): void {
  try {
    if (!Number.isFinite(epoch) || epoch <= 0) return;
    const nextEpoch = Math.floor(epoch);
    const store = readSessionEpochStore();
    if (accountId) {
      store.accounts[accountId] = Math.max(store.accounts[accountId] || 0, nextEpoch);
    }
    store.device = Math.max(store.device || 0, nextEpoch);
    localStorage.setItem(SESSION_EPOCH_LS_KEY, JSON.stringify(store));
  } catch {
    // ignore storage errors
  }
}

interface SignedSessionEnvelope {
  v: 1;
  payload: SessionState;
  signed: {
    accountId: string;
    role: string;
    sessionEpoch: number;
    lastActiveAt: number;
  };
  sig: string;
}

function canonicalizeSessionSignedFields(s: SessionState): {
  accountId: string;
  role: string;
  sessionEpoch: number;
  lastActiveAt: number;
} {
  return {
    accountId: s.accountId || '',
    role: s.role || '',
    sessionEpoch: Number(s.sessionEpoch || 0),
    lastActiveAt: Number(s.lastActiveAt || 0),
  };
}

function formatLockoutCountdown(remainingSeconds: number): string {
  const secs = Math.max(1, Math.ceil(remainingSeconds));
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  if (mins > 0) {
    return `${mins}m ${String(rem).padStart(2, '0')}s (${secs}s remaining)`;
  }
  return `${secs}s remaining`;
}

async function verifyAndParseStoredSession(raw: string): Promise<SessionState | null> {
  try {
    const parsed = JSON.parse(raw) as Partial<SignedSessionEnvelope>;
    if (
      !parsed ||
      parsed.v !== 1 ||
      !parsed.payload ||
      !parsed.signed ||
      typeof parsed.sig !== 'string' ||
      !parsed.sig
    ) {
      return null;
    }
    const expected = canonicalizeSessionSignedFields(parsed.payload);
    if (
      expected.accountId !== parsed.signed.accountId ||
      expected.role !== parsed.signed.role ||
      expected.sessionEpoch !== parsed.signed.sessionEpoch ||
      expected.lastActiveAt !== parsed.signed.lastActiveAt
    ) {
      return null;
    }
    const canonical = JSON.stringify(expected);
    const valid = await verifyWithDeviceHmac(canonical, parsed.sig);
    if (!valid) return null;
    return parsed.payload;
  } catch {
    return null;
  }
}

interface UpdateCheckState {
  status: 'idle' | 'checking' | 'up-to-date' | 'update-ready' | 'offline' | 'error';
  message: string;
  checkedAt?: string;
}

interface RolloverInput {
  nextYearEc: string;
  grade9SectionCount: number; // e.g. 1 -> A, 2 -> A, B, 3 -> A, B, C
  decisions: RolloverDecision[];
}

interface SchoolContextValue {
  isHydrated: boolean;
  hasLocalAdmin: boolean;
  isOnline: boolean;
  snapshot: SchoolDatabaseSnapshot;
  settings: SchoolSettings;
  session: SessionState;
  activeRoute: RouteId;
  activeFolderId: string | null;
  activeTab: string | null;
  historyStack: HistoryEntry[];
  idCardTarget: IdCardTarget | null;
  clearIdCardTarget: () => void;
  pendingDrawerRestore: DrawerRestoreTarget | null;
  clearPendingDrawerRestore: () => void;
  openDisclosures: Record<string, boolean>;
  setDisclosureOpen: (id: string, open: boolean) => void;
  toggleDisclosure: (id: string) => void;
  toggleDisclosureExclusive: (id: string, groupIds: string[]) => void;
  navigate: (
    route: RouteId,
    opts?: {
      folderId?: string | null;
      tab?: string | null;
      returnDrawer?: DrawerRestoreTarget | null;
    },
  ) => void;
  navigateAndScrollTo: (intent: NavigationIntent) => void;
  goBack: () => void;
  // Save & Undo
  autoSaveStatus: string;
  flushSaveNow: () => Promise<void>;
  undoStack: UndoEntry[];
  undoToast: {id: string; label: string} | null;
  dismissUndoToast: () => void;
  performUndo: () => void;
  // Auth & RBAC
  signIn: (
    username: string,
    password: string,
    endpointOverride?: string,
    turnstileToken?: string,
  ) => Promise<{ok: boolean; message: string}>;
  lockSession: () => Promise<void>;
  signOut: () => Promise<void>;
  signOutAndWipeDevice: () => Promise<void>;
  recoverPassword: (
    username: string,
    codeOrPin: string,
    newPassword: string,
    signOutOtherDevices?: boolean,
  ) => Promise<{ok: boolean; message: string}>;
  remoteAuthNotice: string | null;
  clearRemoteAuthNotice: () => void;
  isDeviceBanned: boolean;
  deviceBanReason: string;
  isAdmin: boolean;
  isMasterAdmin: boolean;
  isStudent: boolean;
  canEnrollStudents: boolean;
  isHomeroomTeacher: boolean;
  isSubjectOnlyTeacher: boolean;
  toggleMasterStealth: () => void;
  setImpersonatingRole: (role: 'Admin' | 'Teacher' | 'Student' | null) => void;
  deepLinkStudentId: string | null;
  clearDeepLinkStudentId: () => void;
  studentTrackData: StudentTrackData | null;
  currentTeacher: TeacherRecord | null;
  hasTeacherAssignments: boolean;
  visibleFolders: ClassFolder[];
  visibleStudents: StudentRecord[];
  visibleSubjects: Subject[];
  getAllowedSubjectsForFolder: (folderId: string) => Subject[];
  isHomeroomForFolder: (folderId: string) => boolean;
  // Settings & preferences
  setTheme: (theme: ThemeMode) => void;
  setCalendarDisplayMode: (mode: CalendarDisplayMode) => void;
  setStudentSortMode: (mode: SortMode) => void;
  setTeacherSortMode: (mode: SortMode) => void;
  updateSettings: (patch: Partial<SchoolSettings>) => void;
  consumeOfficialDocSerial: (kind: 'transcript' | 'leaving' | 'both') => {
    transcriptSeq: number;
    leavingSeq: number;
  };
  // Class Folder CRUD (synced live everywhere)
  addClassFolder: (params: {grade: number; section: string; stream: StreamType; capacity?: number}) => ClassFolder;
  renameClassFolder: (folderId: string, label: string, capacity?: number) => void;
  deleteClassFolder: (folderId: string) => {ok: boolean; message: string};
  setFolderMonitor: (folderId: string, studentId: string | undefined) => void;
  setFolderHomeroom: (folderId: string, teacherId: string | undefined) => void;
  // People CRUD & deduplicating batch import
  upsertStudent: (
    student: Omit<StudentRecord, 'id' | 'updatedAt' | 'deviceId'> & {id?: string},
  ) => StudentRecord;
  bulkUpsertStudents: (
    rows: Array<Partial<StudentRecord> & {fullName: string}>,
    defaultFolderId: string,
  ) => {added: number; updated: number; affectedIds: string[]};
  deleteStudent: (studentId: string) => void;
  upsertTeacher: (
    teacher: Omit<TeacherRecord, 'id' | 'updatedAt' | 'deviceId'> & {id?: string},
  ) => TeacherRecord;
  bulkUpsertTeachers: (
    rows: Array<Partial<TeacherRecord> & {fullName: string}>,
  ) => {added: number; updated: number};
  deleteTeacher: (teacherId: string) => void;
  applyApprovedStudentFromCloud: (student: StudentRecord) => void;
  mergeStudentProfiles: (
    primaryId: string,
    duplicateId: string,
  ) => {ok: boolean; message: string; merged?: StudentRecord};
  restoreFromRecycleBin: (
    collection: 'students' | 'teachers',
    recordId: string,
  ) => Promise<{ok: boolean; message: string}>;
  permanentlyDeleteFromRecycleBin: (
    collection: 'students' | 'teachers',
    recordId: string,
  ) => Promise<{ok: boolean; message: string}>;
  // Academics
  upsertSubject: (sub: Omit<Subject, 'updatedAt'> & {id?: string}) => Subject;
  archiveSubject: (subjectId: string, archived: boolean) => void;
  deleteSubject: (subjectId: string) => {ok: boolean; hasMarks?: boolean; message: string};
  applySubjectPreset: (key: CurriculumGroup) => {added: number};
  toggleSubjectSectionScope: (
    subjectId: string,
    opts: {
      mode: 'remove-group' | 'exclude-section' | 'include-section' | 'restore-group';
      group?: CurriculumGroup;
      folderId?: string;
    },
  ) => void;
  assignTeacherToSubjectSection: (subjectId: string, folderId: string, teacherId: string) => void;
  bulkUpsertSubjects: (rows: Subject[]) => {added: number; updated: number};
  saveMarksBatch: (records: MarkRecord[]) => void;
  toggleSemesterLock: (semesterKey: string, locked: boolean) => void;
  toggleSemesterLockWithPassword: (
    semesterKey: string,
    locked: boolean,
    adminPassword: string,
  ) => Promise<{ok: boolean; message: string}>;
  saveAttendanceBatch: (records: AttendanceRecord[]) => void;
  saveTimetableConfig: (cfg: TimetableConfig) => void;
  saveTimetableSlot: (slot: TimetableSlot) => void;
  deleteTimetableSlot: (slotId: string) => void;
  autoGenerateTimetableSection: (folderId: string) => TimetableSolveOutput;
  autoGenerateWholeYearTimetable: () => TimetableSolveOutput;
  saveExamScheduleSlot: (
    slot: Omit<ExamScheduleSlot, 'id' | 'updatedAt' | 'deviceId'> & {id?: string},
  ) => {ok: boolean; message: string; slot?: ExamScheduleSlot};
  deleteExamScheduleSlot: (slotId: string) => void;
  addStudentConductLog: (
    studentId: string,
    input: {category: StudentConductCategory; note: string; dateIso?: string},
  ) => {ok: boolean; message: string; entry?: StudentConductEntry};
  deleteStudentConductLog: (studentId: string, logId: string) => void;
  sortSectionRollNumbers: (
    folderId: string,
  ) => {ok: boolean; count: number; message: string};
  compactCachedThumbnails: () => Promise<{
    cacheEntriesRemoved: number;
    idCardCacheCleared: number;
  }>;
  saveTeacherAttendance: (log: TeacherAttendanceLog) => void;
  addCalendarEvent: (ev: Omit<AcademicCalendarEvent, 'id'>) => void;
  deleteCalendarEvent: (id: string) => void;
  addDirectorLog: (log: Omit<DirectorLog, 'id' | 'updatedAt' | 'deviceId' | 'createdBy'>) => void;
  updateDirectorLogStatus: (logId: string, status: DirectorLog['status']) => void;
  deleteDirectorLog: (logId: string) => void;
  // Historical archive import & academic year rollover
  importHistoricalRecords: (params: {
    entries: Array<{
      studentId?: string;
      fullName: string;
      academicYearEc: string;
      grade: number;
      stream: StreamType;
      schoolName: string;
      average: number;
      remarks?: string;
      subjects?: Record<string, number>;
      isOutsideSchool: boolean;
    }>;
  }) => Promise<{imported: number}>;
  executeAcademicRollover: (input: RolloverInput) => Promise<{ok: boolean; message: string}>;
  // Credentials & Sync
  upsertCredential: (params: {
    accountId?: string;
    username: string;
    displayName: string;
    role: 'Admin' | 'Teacher' | 'Student';
    teacherId?: string;
    studentId?: string;
    password: string;
    recoveryPin?: string;
    recoveryPhone?: string;
    recoveryEmail?: string;
    canEnrollStudents?: boolean;
  }) => Promise<{ok: boolean; message: string; synced?: boolean}>;
  upsertStudentPortalCredential: (
    studentId: string,
    password: string,
    displayNameOverride?: string,
  ) => Promise<{ok: boolean; message: string; synced?: boolean}>;
  toggleAccountDisabled: (
    accountId: string,
    disabled: boolean,
  ) => Promise<{ok: boolean; message: string}>;
  deleteCredentialAccount: (
    accountId: string,
  ) => Promise<{ok: boolean; message: string}>;
  updateAccountRecoveryPhone: (
    accountId: string,
    recoveryPhone: string,
  ) => Promise<{ok: boolean; message: string}>;
  updateAccountRecoveryEmail: (
    accountId: string,
    recoveryEmail: string,
  ) => Promise<{ok: boolean; message: string}>;
  toggleTeacherCanEnrollStudents: (
    accountId: string,
    allow: boolean,
  ) => Promise<{ok: boolean; message: string}>;
  importCredentialsList: (creds: SchoolCredential[]) => Promise<void>;
  changeCurrentPassword: (
    currentPassword: string,
    newPassword: string,
    newRecoveryPin?: string,
    signOutOtherDevices?: boolean,
    recoveryPhone?: string,
    recoveryEmail?: string,
  ) => Promise<{ok: boolean; message: string}>;
  adminResetAccountPassword: (params: {
    accountId: string;
    newPassword: string;
    newRecoveryPin?: string;
    recoveryPhone?: string;
    recoveryEmail?: string;
    signOutOtherDevices?: boolean;
  }) => Promise<{ok: boolean; message: string}>;
  verifyActiveMasterPassword: (password: string) => Promise<{ok: boolean; message: string}>;
  getLockedSignInAccounts: () => Promise<LockedSignInAccountEntry[]>;
  clearSignInLockout: (
    targetUsername?: string,
  ) => Promise<{ok: boolean; clearedCount: number; message: string}>;
  // Connected Devices (Admin)
  connectedDevices: DeviceSessionRecord[];
  deviceCounts: {active: number; loggedOut: number; banned: number};
  isLoadingDevices: boolean;
  devicesError: string;
  refreshConnectedDevices: () => Promise<void>;
  manageDeviceSession: (
    action: DeviceManageAction,
    opts?: {
      deviceId?: string;
      banReason?: string;
      deviceLabel?: string;
      excludeDeviceId?: string;
    },
  ) => Promise<{ok: boolean; message: string}>;
  replaceImportedData: (patch: Partial<SchoolDatabaseSnapshot>) => Promise<void>;
  performYearRollover: (nextAcademicYear: string) => Promise<void>;
  clearDemoDataAndStartFresh: (adminPassword: string) => Promise<{ok: boolean; message: string}>;
  isSyncing: boolean;
  isUploading: boolean;
  isAutoSyncRunning: boolean;
  autoSyncEnabled: boolean;
  setAutoSyncEnabled: (enabled: boolean) => void;
  syncProgress: SyncProgressInfo | null;
  lastSyncMessage: string;
  updateCheck: UpdateCheckState;
  pullCredentialsNow: (
    configOverride?: CloudSyncConfig,
  ) => Promise<{ok: boolean; count: number; message: string}>;
  pushCredentialsNow: (
    configOverride?: CloudSyncConfig,
  ) => Promise<{ok: boolean; pushedCount: number; message: string}>;
  reconcileRemoteAdminBootstrap: (
    endpointOverride?: string,
  ) => Promise<{
    ok: boolean;
    needsAdminBootstrap: boolean;
    purgedStaleLocalAdmins: boolean;
  }>;
  createOneTimeBootstrapAdmin: (params: {
    username: string;
    password: string;
    cloudKeyOverride?: string;
    cloudUrlOverride?: string;
  }) => Promise<{ok: boolean; alreadyExists?: boolean; message: string}>;
  uploadAllLocalDataToCloud: (configOverride?: CloudSyncConfig) => Promise<void>;
  uploadSelectedOutboxItems: (
    selectedKeys: string[],
    onItemProgress?: (
      key: string,
      state: 'uploading' | 'uploaded' | 'failed',
      reason?: string,
    ) => void,
  ) => Promise<{
    ok: boolean;
    message: string;
    succeededCount: number;
    failedCount: number;
    results: Record<string, {key: string; ok: boolean; reason?: string}>;
  }>;
  discardOutboxItems: (excludedKeys: string[]) => Promise<void>;
  clearSyncOutbox: () => Promise<void>;
  setOutboxItemsAutoSyncPaused: (keys: string[], paused: boolean) => Promise<void>;
  cloudSyncStatusLine: string;
  pendingSyncCount: number;
  triggerSync: () => Promise<void>;
  syncArchivesNow: () => Promise<void>;
  checkForUpdateAndSync: () => Promise<void>;
  applyPendingUpdate: () => Promise<void>;
  resolveConflict: (conflictId: string, winner: 'local' | 'remote') => void;
  pendingEnrollmentCount: number;
  latestPendingEnrollmentCode: string | null;
  latestPendingEnrollmentAt: string | null;
  enrollmentAlert: {
    addedCount: number;
    pendingCount: number;
    latestCode: string | null;
  } | null;
  dismissEnrollmentAlert: () => void;
  applyEnrollmentSummary: (summary: OnlineEnrollmentSummary) => void;
  refreshPendingEnrollmentSummary: () => Promise<void>;
  toastMessage: string | null;
  showToast: (msg: string) => void;
  autoLogoutWarningSeconds: number | null;
  staySignedIn: () => void;
}

const SchoolContext = createContext<SchoolContextValue | null>(null);

function createEmptySession(): SessionState {
  return {
    isUnlocked: false,
    accountId: null,
    username: null,
    displayName: null,
    role: null,
    lastActiveAt: Date.now(),
    backgroundedAt: null,
    lastRouteBeforeLock: 'dashboard',
  };
}

function buildInitialEmptySnapshot(deviceId: string): SchoolDatabaseSnapshot {
  return {
    students: [],
    teachers: [],
    classFolders: buildDefaultClassFolders('2019'),
    subjects: buildDefaultSubjects(),
    marks: [],
    attendance: [],
    timetable: [],
    examSchedules: [],
    teacherAttendance: [],
    calendarEvents: [
      {
        id: 'CAL-MID-S1',
        title: 'Semester 1 Mid-Exam Week',
        date: '2026-12-28',
        category: 'Exam',
        description: 'All Grades 9–12 midterm examinations.',
      },
      {
        id: 'CAL-FIN-S1',
        title: 'Semester 1 Final Exams',
        date: '2027-01-25',
        category: 'Exam',
        description: 'Final assessment & report card processing.',
      },
    ],
    auditLogs: [],
    directorLogs: [],
    academicArchives: [],
    schoolYearHistory: [],
    previousTranscripts: [],
    idCardSnaps: {},
    idCardPdfs: {},
    credentials: [],
    syncOutbox: [],
    conflicts: [],
    settings: buildDefaultSettings(deviceId),
  };
}

export const formatFolderLabel = (grade: number, section: string, stream: StreamType): string => {
  if (grade >= 11 && stream && stream !== 'General') {
    const shortStream = stream === 'Natural Science' ? 'Natural' : stream === 'Social Science' ? 'Social' : stream;
    return `Grade ${grade} • ${shortStream} • ${section}`;
  }
  return `Grade ${grade} • Section ${section}`;
};

export const SchoolProvider: React.FC<{children: React.ReactNode}> = ({
  children,
}) => {
  const deviceIdRef = useRef<string>(getOrCreateDeviceId());
  const [isHydrated, setIsHydrated] = useState(false);
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );

  const initialMirrorRef = useRef<SchoolDatabaseSnapshot | null | undefined>(undefined);
  if (initialMirrorRef.current === undefined) {
    initialMirrorRef.current = readSnapshotMirrorSync();
  }

  const [snapshot, setSnapshot] = useState<SchoolDatabaseSnapshot>(() => {
    const deviceId = deviceIdRef.current;
    const base = buildInitialEmptySnapshot(deviceId);
    const defaults = buildDefaultSettings(deviceId);
    const mirror = initialMirrorRef.current;
    const cachedLogo = readCachedSchoolLogo();
    const cachedCampus = readCachedCampusPhoto();
    const campusMirror = readCampusPhotoMirror();
    const resolvedCloudSync = resolveEffectiveCloudSyncConfig(mirror?.settings?.cloudSync || null);
    const logoMedia =
      mirror?.settings?.media?.schoolLogo ||
      (cachedLogo?.logo && cachedLogo.logo.startsWith('data:image/')
        ? cachedLogo.logo
        : defaults.media.schoolLogo);
    const campusMedia =
      mirror?.settings?.media?.campusPhoto ||
      (cachedCampus?.dataUrl && cachedCampus.dataUrl.startsWith('data:image/')
        ? cachedCampus.dataUrl
        : defaults.media.campusPhoto);

    if (mirror && mirror.settings) {
      return {
        ...base,
        ...mirror,
        settings: {
          ...defaults,
          ...mirror.settings,
          calendarDisplayMode: mirror.settings?.calendarDisplayMode || 'dual',
          passMark: mirror.settings?.passMark ?? 50,
          studentSortMode: mirror.settings?.studentSortMode || 'newest',
          teacherSortMode: mirror.settings?.teacherSortMode || 'az',
          theme: mirror.settings?.theme || 'blue-white',
          logoUpdatedAt: mirror.settings?.logoUpdatedAt || cachedLogo?.updatedAt,
          campusPhotoUpdatedAt:
            mirror.settings?.campusPhotoUpdatedAt ||
            campusMirror.campusPhotoUpdatedAt ||
            cachedCampus?.updatedAt,
          campusPhotoOnMobile:
            mirror.settings?.campusPhotoOnMobile ?? campusMirror.campusPhotoOnMobile,
          campusPhotoScrimOpacity: clampScrimOpacity(
            mirror.settings?.campusPhotoScrimOpacity ?? campusMirror.campusPhotoScrimOpacity,
          ),
          media: {
            ...defaults.media,
            ...(mirror.settings?.media || {}),
            schoolLogo: logoMedia,
            campusPhoto: campusMedia,
          },
          cloudSync: resolvedCloudSync,
        },
      };
    }

    return {
      ...base,
      settings: {
        ...defaults,
        logoUpdatedAt: cachedLogo?.updatedAt,
        campusPhotoUpdatedAt: campusMirror.campusPhotoUpdatedAt || cachedCampus?.updatedAt,
        campusPhotoOnMobile: campusMirror.campusPhotoOnMobile,
        campusPhotoScrimOpacity: campusMirror.campusPhotoScrimOpacity,
        media: {
          ...defaults.media,
          schoolLogo: logoMedia,
          campusPhoto: campusMedia,
        },
        cloudSync: resolvedCloudSync,
      },
    };
  });
  const snapshotRef = useRef<SchoolDatabaseSnapshot>(snapshot);
  snapshotRef.current = snapshot;

  // Never trust an unverified localStorage session synchronously;
  // hydrate() verifies the non-extractable HMAC-SHA256 signature before unlocking.
  const initialSessionInfo = useMemo(() => {
    purgeLegacyCredentialLocalStorage();
    return {session: createEmptySession(), route: 'dashboard' as RouteId};
  }, []);

  const [session, setSession] = useState<SessionState>(initialSessionInfo.session);
  const sessionRef = useRef<SessionState>(session);
  sessionRef.current = session;

  const [activeRoute, setActiveRoute] = useState<RouteId>(initialSessionInfo.route);
  const [activeFolderId, setActiveFolderId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<string | null>(null);
  const [historyStack, setHistoryStack] = useState<HistoryEntry[]>([]);
  const historyStackRef = useRef<HistoryEntry[]>(historyStack);
  historyStackRef.current = historyStack;
  const [idCardTarget, setIdCardTarget] = useState<IdCardTarget | null>(null);
  const [pendingDrawerRestore, setPendingDrawerRestore] = useState<DrawerRestoreTarget | null>(null);
  const [openDisclosures, setOpenDisclosures] = useState<Record<string, boolean>>({});

  const [autoSaveStatus, setAutoSaveStatus] = useState('Offline-Ready • Local');
  const saveTimerRef = useRef<number | null>(null);

  const [undoStack, setUndoStack] = useState<UndoEntry[]>([]);
  const [undoToast, setUndoToast] = useState<{id: string; label: string} | null>(null);
  const undoToastTimerRef = useRef<number | null>(null);

  const [isSyncing, setIsSyncing] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [isAutoSyncRunning, setIsAutoSyncRunning] = useState(false);
  const isAutoSyncRunningRef = useRef(false);
  const [syncProgress, setSyncProgress] = useState<SyncProgressInfo | null>(null);
  const [lastSyncMessage, setLastSyncMessage] = useState('');
  const [updateCheck, setUpdateCheck] = useState<UpdateCheckState>({
    status: 'idle',
    message: '',
  });
  const syncFlightRef = useRef<{
    kind: 'sync' | 'upload' | 'creds';
    promise: Promise<unknown>;
  } | null>(null);
  const waitingWorkerRef = useRef<ServiceWorker | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const [autoLogoutWarningSeconds, setAutoLogoutWarningSeconds] = useState<number | null>(null);
  const credentialsVaultLockedRef = useRef<boolean>(false);
  const sessionWriteSeqRef = useRef<number>(0);

  const [isDeviceBanned, setIsDeviceBanned] = useState<boolean>(
    () => readLocalDeviceBan().banned,
  );
  const [deviceBanReason, setDeviceBanReason] = useState<string>(
    () => readLocalDeviceBan().reason || '',
  );
  const [remoteAuthNotice, setRemoteAuthNotice] = useState<string | null>(() =>
    readLocalDeviceBan().banned
      ? 'This device has been banned by the school Admin.'
      : null,
  );
  const [connectedDevices, setConnectedDevices] = useState<DeviceSessionRecord[]>([]);
  const [deviceCounts, setDeviceCounts] = useState<{
    active: number;
    loggedOut: number;
    banned: number;
  }>({active: 0, loggedOut: 0, banned: 0});
  const [isLoadingDevices, setIsLoadingDevices] = useState(false);
  const [devicesError, setDevicesError] = useState('');
  const [pendingEnrollmentCount, setPendingEnrollmentCount] = useState(0);
  const [latestPendingEnrollmentCode, setLatestPendingEnrollmentCode] = useState<string | null>(null);
  const [latestPendingEnrollmentAt, setLatestPendingEnrollmentAt] = useState<string | null>(null);
  const [deepLinkStudentId, setDeepLinkStudentId] = useState<string | null>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const raw = params.get('student')?.trim() || '';
      return raw ? raw.toUpperCase() : null;
    } catch {
      return null;
    }
  });
  const clearDeepLinkStudentId = useCallback(() => {
    setDeepLinkStudentId(null);
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has('student')) {
        url.searchParams.delete('student');
        window.history.replaceState({}, '', url.toString());
      }
    } catch {
      // ignore URL cleanup failures
    }
  }, []);
  const [enrollmentAlert, setEnrollmentAlert] = useState<{
    addedCount: number;
    pendingCount: number;
    latestCode: string | null;
  } | null>(null);
  const prevPendingEnrollmentCountRef = useRef<number | null>(null);
  const lastEnrollmentPollAtRef = useRef<number>(0);
  const lastHeartbeatAtRef = useRef<number>(0);
  const initialCloudPullEndpointRef = useRef<string | null>(null);
  const postUnlockSyncDoneRef = useRef<boolean>(false);
  const activeAccountEpochRef = useRef<number>(0);
  const forceRemoteLogoutRef = useRef<((notice: string) => Promise<void>) | null>(null);
  const syncFailureCountRef = useRef<number>(0);
  const nextRetryAllowedAtRef = useRef<number>(0);
  const lastBackgroundPullAtRef = useRef<number>(0);
  const autoUploadTimerRef = useRef<number | null>(null);
  const backoffRetryTimerRef = useRef<number | null>(null);
  const [studentTrackData, setStudentTrackData] = useState<StudentTrackData | null>(null);

  const clearRemoteAuthNotice = useCallback(() => setRemoteAuthNotice(null), []);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMessage(null), 4000);
  }, []);

  const persistSessionMeta = useCallback((next: SessionState) => {
    const seq = ++sessionWriteSeqRef.current;
    void (async () => {
      try {
        if (!next.isUnlocked && !next.accountId) {
          if (seq === sessionWriteSeqRef.current) {
            localStorage.removeItem(SESSION_LS_KEY);
          }
          return;
        }
        const signed = canonicalizeSessionSignedFields(next);
        const sig = await signWithDeviceHmac(JSON.stringify(signed));
        if (seq !== sessionWriteSeqRef.current) return;
        const envelope: SignedSessionEnvelope = {
          v: 1,
          payload: next,
          signed,
          sig,
        };
        localStorage.setItem(SESSION_LS_KEY, JSON.stringify(envelope));
      } catch {
        // ignore storage errors
      }
    })();
  }, []);

  const wipeDecryptedCredentialsFromMemory = useCallback(() => {
    credentialsVaultLockedRef.current = true;
    const strippedOutbox = snapshotRef.current.syncOutbox.map((item) =>
      item.collection === 'credentials' ? {...item, payload: null} : item,
    );
    snapshotRef.current = {
      ...snapshotRef.current,
      credentials: [],
      syncOutbox: strippedOutbox,
    };
    setSnapshot((curr) => ({
      ...curr,
      credentials: [],
      syncOutbox: curr.syncOutbox.map((item) =>
        item.collection === 'credentials' ? {...item, payload: null} : item,
      ),
    }));
  }, []);

  const flushSaveNow = useCallback(async () => {
    if (!isHydrated) return;
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const savedAt = await saveSnapshotToStorage(snapshotRef.current, {
      preserveCredentialsVault: credentialsVaultLockedRef.current,
    });
    setAutoSaveStatus(`Auto-Saved Offline • ${formatShortTime(savedAt)}`);
  }, [isHydrated]);

  const scheduleAutoSave = useCallback(() => {
    if (!isHydrated) return;
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      saveSnapshotToStorage(snapshotRef.current, {
        preserveCredentialsVault: credentialsVaultLockedRef.current,
      }).then((savedAt) => {
        setAutoSaveStatus(`Auto-Saved Offline • ${formatShortTime(savedAt)}`);
      });
    }, AUTOSAVE_DEBOUNCE_MS);
  }, [isHydrated]);

  useEffect(() => {
    const rawTheme = snapshot.settings.theme || 'blue-white';
    const isSovereignTheme =
      rawTheme === 'sovereign-obsidian-gold' || rawTheme === 'sovereign-cyber-matrix';
    const theme: ThemeMode =
      isSovereignTheme &&
      !(session.isUnlocked && session.role === 'MASTER_ADMIN' && !session.impersonatingRole)
        ? 'blue-white'
        : rawTheme;
    document.documentElement.setAttribute('data-theme', theme);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute(
        'content',
        theme === 'sovereign-obsidian-gold'
          ? '#050811'
          : theme === 'sovereign-cyber-matrix'
            ? '#020408'
            : theme === 'dark'
              ? '#0D1628'
              : theme === 'light'
                ? '#FFFFFF'
                : '#0B3B8C',
      );
    }
  }, [snapshot.settings.theme, session.isUnlocked, session.role, session.impersonatingRole]);

  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      syncFailureCountRef.current = 0;
      nextRetryAllowedAtRef.current = 0;
      if (backoffRetryTimerRef.current !== null) {
        window.clearTimeout(backoffRetryTimerRef.current);
        backoffRetryTimerRef.current = null;
      }
    };
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    if (!('serviceWorker' in navigator) || import.meta.env.DEV) return;
    let active = true;
    let registrationRef: ServiceWorkerRegistration | null = null;
    let hadController = Boolean(navigator.serviceWorker.controller);
    let lastCheckAt = 0;

    const triggerUpdateCheck = () => {
      if (!active || !registrationRef || !navigator.onLine) return;
      const now = Date.now();
      if (now - lastCheckAt < 15000) return;
      lastCheckAt = now;
      void withTimeout(registrationRef.update(), SW_UPDATE_TIMEOUT_MS);
    };

    const onControllerChange = () => {
      if (!active) return;
      if (!hadController) {
        hadController = true;
        return;
      }
      try {
        const prev = Number(sessionStorage.getItem(SW_RELOAD_GUARD_KEY) || '0');
        if (prev && Date.now() - prev < 15000) {
          return;
        }
        sessionStorage.setItem(SW_RELOAD_GUARD_KEY, String(Date.now()));
      } catch {
        // ignore storage errors
      }
      void saveSnapshotToStorage(snapshotRef.current, {
        preserveCredentialsVault: credentialsVaultLockedRef.current,
      }).finally(() => {
        window.location.reload();
      });
    };

    navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);

    navigator.serviceWorker
      .register('/sw.js', {updateViaCache: 'none'})
      .then((reg) => {
        if (!active) return;
        registrationRef = reg;

        if (reg.waiting) {
          waitingWorkerRef.current = reg.waiting;
          reg.waiting.postMessage({type: 'SKIP_WAITING'});
        }

        reg.addEventListener('updatefound', () => {
          const newWorker = reg.installing;
          if (!newWorker) return;
          newWorker.addEventListener('statechange', () => {
            if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
              waitingWorkerRef.current = newWorker;
              newWorker.postMessage({type: 'SKIP_WAITING'});
            }
          });
        });

        triggerUpdateCheck();
      })
      .catch(() => undefined);

    const onVisibilityOrOnline = () => {
      if (!document.hidden && navigator.onLine) {
        triggerUpdateCheck();
      }
    };

    window.addEventListener('online', onVisibilityOrOnline);
    document.addEventListener('visibilitychange', onVisibilityOrOnline);

    return () => {
      active = false;
      navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
      window.removeEventListener('online', onVisibilityOrOnline);
      document.removeEventListener('visibilitychange', onVisibilityOrOnline);
    };
  }, []);

  // Hydrate IndexedDB asynchronously right after frame-1 render with 400ms timeout fallback.
  // Never blocks UI, never overwrites real IndexedDB data on timeout, and retries cleanly.
  useEffect(() => {
    let cancelled = false;
    let retryTimer: number | null = null;
    const MAX_RETRIES = 4;

    const triggerBackgroundCredentialPull = (
      cloudSync: SchoolDatabaseSnapshot['settings']['cloudSync'],
      deviceId: string,
    ) => {
      if (
        cancelled ||
        !navigator.onLine ||
        !cloudSync.enabled ||
        !cloudSync.endpointUrl
      ) {
        return;
      }
      window.setTimeout(() => {
        if (cancelled || !navigator.onLine) return;
        void (async () => {
          try {
            const pull = await pullRemoteCredentials(cloudSync, deviceId, 2500);
            if (!cancelled && pull && pull.ok && pull.credentials.length > 0) {
              const activeSession = sessionRef.current;
              let revokedCurrentSession = false;
              const vaultCreds =
                credentialsVaultLockedRef.current && snapshotRef.current.credentials.length === 0
                  ? await loadDecryptedCredentialsVault()
                  : snapshotRef.current.credentials;

              // Enforce active session_epoch revocation while still caching updated verifiers & disabled status
              const filteredRemote = pull.credentials.filter((remoteCred) => {
                if (!remoteCred?.accountId) return false;
                const remoteEpoch = Math.max(1, Number(remoteCred.sessionEpoch || 1));
                const localHigh = readLocalSessionEpoch(remoteCred.accountId);
                if (remoteEpoch > localHigh) {
                  writeLocalSessionEpoch(remoteEpoch, remoteCred.accountId);
                  if (activeSession.isUnlocked && activeSession.accountId === remoteCred.accountId) {
                    revokedCurrentSession = true;
                  }
                }
                return true;
              });

              const mergedCreds = mergeCredentials(vaultCreds || [], filteredRemote);
              await saveEncryptedCredentialsVault(mergedCreds);

              if (!credentialsVaultLockedRef.current) {
                setSnapshot((curr) => {
                  const nextSnap = {
                    ...curr,
                    credentials: mergedCreds,
                    settings: {
                      ...curr.settings,
                      cloudSync: {
                        ...curr.settings.cloudSync,
                        lastCredentialPullAt: new Date().toISOString(),
                      },
                    },
                  };
                  snapshotRef.current = nextSnap;
                  void saveSnapshotToStorage(nextSnap);
                  return nextSnap;
                });
              }

              if (revokedCurrentSession) {
                void forceRemoteLogoutRef.current?.(
                  'Your session has ended due to a newer security epoch. Please sign in again.',
                );
              }
            }
          } catch {
            // silent failure on slow/failing background network calls
          }
        })();
      }, 60);
    };

    const hydrate = async (attempt: number) => {
      const deviceId = deviceIdRef.current;
      const result = await loadSnapshotFromStorageWithStatus(400);
      if (cancelled) return;

      // On timeout/error, keep the app interactive immediately using local mirror
      // and retry cleanly in the background — NEVER overwrite real IDB with demo data.
      if (result.status === 'timeout' || result.status === 'error') {
        if (result.snapshot) {
          const defaults = buildDefaultSettings(deviceId);
          const resolvedCloudSync = resolveEffectiveCloudSyncConfig(
            result.snapshot.settings?.cloudSync,
          );
          const mirrorSnap: SchoolDatabaseSnapshot = {
            ...buildInitialEmptySnapshot(deviceId),
            ...result.snapshot,
            settings: {
              ...defaults,
              ...result.snapshot.settings,
              cloudSync: resolvedCloudSync,
              media: {...defaults.media, ...(result.snapshot.settings?.media || {})},
            },
          };
          setSnapshot(mirrorSnap);
          snapshotRef.current = mirrorSnap;
          setAutoSaveStatus('Offline-Ready • Retrying storage...');
        } else {
          setAutoSaveStatus('Offline-Ready • Local');
        }
        if (attempt < MAX_RETRIES) {
          retryTimer = window.setTimeout(() => {
            if (!cancelled) void hydrate(attempt + 1);
          }, 1500);
        } else {
          setIsHydrated(true);
        }
        return;
      }

      let working: SchoolDatabaseSnapshot;
      const loaded = result.status === 'loaded' ? result.snapshot : null;

      if (loaded) {
        const defaults = buildDefaultSettings(deviceId);
        const resolvedCloudSync = resolveEffectiveCloudSyncConfig(loaded.settings?.cloudSync);
        if (resolvedCloudSync.publicKey || resolvedCloudSync.configuredByUser) {
          saveCloudSyncMirror(resolvedCloudSync);
        }
        working = {
          ...buildInitialEmptySnapshot(deviceId),
          ...loaded,
          settings: {
            ...defaults,
            ...loaded.settings,
            calendarDisplayMode: loaded.settings?.calendarDisplayMode || 'dual',
            passMark: loaded.settings?.passMark ?? 50,
            studentSortMode: loaded.settings?.studentSortMode || 'newest',
            teacherSortMode: loaded.settings?.teacherSortMode || 'az',
            theme: loaded.settings?.theme || 'blue-white',
            media: {...defaults.media, ...(loaded.settings?.media || {})},
            cloudSync: resolvedCloudSync,
          },
        };
        // Idempotently ensure canonical 6 sections exist if none exist at all
        if (!working.classFolders || working.classFolders.length === 0) {
          working.classFolders = buildDefaultClassFolders(working.settings.academicYear || '2019');
        }
        const dedupRes = deduplicateAndMigrateSubjects({
          subjects: working.subjects,
          marks: working.marks,
          attendance: working.attendance,
          timetable: working.timetable,
          teachers: working.teachers,
        });
        if (dedupRes.changed) {
          working.subjects = dedupRes.subjects;
          working.marks = dedupRes.marks;
          working.attendance = dedupRes.attendance;
          working.timetable = dedupRes.timetable;
          working.teachers = dedupRes.teachers;
        }
        working.syncOutbox = dedupeSyncOutbox(
          (working.syncOutbox || []).filter((item) => !isMasterAdminOutboxItem(item)),
        );
      } else {
        working = buildInitialEmptySnapshot(deviceId);
        const resolvedCloudSync = resolveEffectiveCloudSyncConfig(null);
        if (resolvedCloudSync.publicKey || resolvedCloudSync.configuredByUser) {
          saveCloudSyncMirror(resolvedCloudSync);
        }
        const seed = buildDemoSeedData(deviceId);
        working = {
          ...working,
          students: seed.students,
          teachers: seed.teachers,
          marks: seed.marks,
          attendance: seed.attendance,
          timetable: seed.timetable,
          directorLogs: seed.directorLogs,
          schoolYearHistory: seed.schoolYearHistory,
          previousTranscripts: seed.previousTranscripts,
          settings: {
            ...working.settings,
            nextStudentSeq: seed.nextStudentSeq,
            nextTeacherSeq: seed.nextTeacherSeq,
            isPureDemoSeed: true,
            cloudSync: resolvedCloudSync,
          },
        };
        // Link seeded homeroom teachers & monitors onto classFolders
        working.classFolders = working.classFolders.map((f) => {
          const homeroom = seed.teachers.find((t) => t.homeroomFolderId === f.id);
          const monitor = seed.students.find((s) => s.folderId === f.id && s.isMonitor);
          return {
            ...f,
            homeroomTeacherId: homeroom?.id,
            monitorStudentId: monitor?.id,
          };
        });
      }

      if (!working.credentials) {
        working.credentials = [];
      }

      if (cancelled) return;

      const savedAt = await saveSnapshotToStorage(working);
      working.settings.lastSavedAt = savedAt;
      setSnapshot(working);
      snapshotRef.current = working;
      setAutoSaveStatus(`Auto-Saved Offline • ${formatShortTime(savedAt)}`);

      let restoredUnlocked = false;
      const localBan = readLocalDeviceBan();
      if (localBan.banned) {
        setIsDeviceBanned(true);
        setDeviceBanReason(localBan.reason || '');
        setRemoteAuthNotice('This device has been banned by the school Admin.');
        const empty = createEmptySession();
        setSession(empty);
        persistSessionMeta(empty);
      } else {
        try {
          const rawSession = localStorage.getItem(SESSION_LS_KEY);
          if (rawSession) {
            const parsed = await verifyAndParseStoredSession(rawSession);
            if (!parsed) {
              // Missing, legacy unsigned, or tampered HMAC signature — discard immediately!
              try {
                localStorage.removeItem(SESSION_LS_KEY);
              } catch {
                // ignore
              }
              setSession(createEmptySession());
            } else {
              const timeoutMs = (working.settings.autoLockMinutes || 3) * 60 * 1000;
              const lastActive = Number(parsed.lastActiveAt || 0);
              const matchedCred = working.credentials.find(
                (c) => c.accountId === parsed.accountId && !c.deletedAt && !c.disabled,
              );
              const storedEpoch = readLocalSessionEpoch(parsed.accountId);
              const credEpoch = matchedCred ? Math.max(1, Number(matchedCred.sessionEpoch || 1)) : 0;
              const sessionEpoch = Number(parsed.sessionEpoch || 0);
              const epochValid =
                storedEpoch === 0 ||
                (sessionEpoch >= storedEpoch && (credEpoch === 0 || credEpoch <= sessionEpoch));
              const isRemoteMaster = parsed.role === 'MASTER_ADMIN';
              const stillValid = Boolean(matchedCred) || isRemoteMaster;

              if (
                parsed.isUnlocked &&
                parsed.role !== 'Student' &&
                stillValid &&
                epochValid &&
                lastActive > 0 &&
                Date.now() - lastActive < timeoutMs
              ) {
                const renewed: SessionState = {
                  ...parsed,
                  lastActiveAt: Date.now(),
                  backgroundedAt: null,
                };
                activeAccountEpochRef.current = Math.max(1, sessionEpoch || credEpoch || 1);
                credentialsVaultLockedRef.current = false;
                restoredUnlocked = true;
                setSession(renewed);
                persistSessionMeta(renewed);
                if (parsed.lastRouteBeforeLock) setActiveRoute(parsed.lastRouteBeforeLock);
              } else {
                const locked: SessionState = {
                  ...createEmptySession(),
                  lastRouteBeforeLock: parsed.lastRouteBeforeLock || 'dashboard',
                };
                setSession(locked);
                persistSessionMeta(locked);
              }
            }
          }
        } catch {
          try {
            localStorage.removeItem(SESSION_LS_KEY);
          } catch {
            // ignore
          }
          setSession(createEmptySession());
        }
      }

      // If no unlocked session was restored, immediately wipe decrypted credentials from memory
      if (!restoredUnlocked) {
        credentialsVaultLockedRef.current = true;
        working.credentials = [];
        working.syncOutbox = working.syncOutbox.map((item) =>
          item.collection === 'credentials' ? {...item, payload: null} : item,
        );
        snapshotRef.current = working;
        setSnapshot(working);
      }

      const effLogo = getEffectiveSchoolLogo(working.settings);
      if (effLogo && effLogo.startsWith('data:image/')) {
        writeCachedSchoolLogo(effLogo, working.settings.logoUpdatedAt);
        if (working.settings.media.schoolLogo !== effLogo) {
          working.settings = {
            ...working.settings,
            media: {...working.settings.media, schoolLogo: effLogo},
          };
        }
      }
      applyFaviconFromLogo(effLogo, working.settings.logoUpdatedAt);

      setIsHydrated(true);
      triggerBackgroundCredentialPull(working.settings.cloudSync, deviceId);
    };

    void hydrate(0);

    return () => {
      cancelled = true;
      if (retryTimer !== null) window.clearTimeout(retryTimer);
    };
  }, [persistSessionMeta]);

  // Pre-sign-in public Cloudflare R2 school logo & campus photo sync (skips offline)
  const publicLogoCheckedRef = useRef(false);
  useEffect(() => {
    if (!isOnline || !navigator.onLine || publicLogoCheckedRef.current) return;
    const endpoint = normalizeEndpoint(snapshotRef.current.settings.cloudSync.endpointUrl);
    if (!endpoint) return;
    publicLogoCheckedRef.current = true;
    void refreshPublicLogoFromWorker(endpoint, snapshotRef.current.settings.logoUpdatedAt).then(
      (res) => {
        if (res.updated && res.logo) {
          setSnapshot((curr) => ({
            ...curr,
            settings: {
              ...curr.settings,
              logoUpdatedAt: res.logoUpdatedAt || curr.settings.logoUpdatedAt,
              media: {
                ...curr.settings.media,
                schoolLogo: res.logo!,
              },
            },
          }));
        }
      },
    );
    void refreshPublicCampusPhotoFromWorker(
      endpoint,
      snapshotRef.current.settings.campusPhotoUpdatedAt,
    ).then((res) => {
      if (
        res.updated ||
        res.campusPhotoOnMobile !== undefined ||
        res.campusPhotoScrimOpacity !== undefined
      ) {
        setSnapshot((curr) => ({
          ...curr,
          settings: {
            ...curr.settings,
            campusPhotoUpdatedAt: res.campusPhotoUpdatedAt ?? curr.settings.campusPhotoUpdatedAt,
            campusPhotoOnMobile: res.campusPhotoOnMobile ?? curr.settings.campusPhotoOnMobile,
            campusPhotoScrimOpacity:
              res.campusPhotoScrimOpacity ?? curr.settings.campusPhotoScrimOpacity,
            media: res.updated && res.dataUrl
              ? {...curr.settings.media, campusPhoto: res.dataUrl}
              : curr.settings.media,
          },
        }));
      }
    });
  }, [isOnline]);

  const initialMountRef = useRef(true);
  useEffect(() => {
    if (!isHydrated) return;
    if (initialMountRef.current) {
      initialMountRef.current = false;
      return;
    }
    scheduleAutoSave();
  }, [snapshot, isHydrated, scheduleAutoSave]);

  const lockSession = useCallback(async () => {
    await flushSaveNow();
    setAutoLogoutWarningSeconds(null);
    setOpenDisclosures({});
    setStudentTrackData(null);
    activeAccountEpochRef.current = 0;
    // Clear cached media thumbnails and wipe decrypted credentials from memory immediately
    void clearCachedMediaThumbnails().catch(() => {});
    wipeDecryptedCredentialsFromMemory();
    // Revert exclusive Sovereign themes immediately when locking workspace
    if (
      snapshotRef.current.settings.theme === 'sovereign-obsidian-gold' ||
      snapshotRef.current.settings.theme === 'sovereign-cyber-matrix'
    ) {
      setSnapshot((curr) => ({
        ...curr,
        settings: {...curr.settings, theme: 'blue-white'},
      }));
    }
    setSession((prev) => {
      const next: SessionState = {
        ...prev,
        isUnlocked: false,
        impersonatingRole: null,
        backgroundedAt: null,
        lastRouteBeforeLock: activeRoute,
      };
      sessionRef.current = next;
      persistSessionMeta(next);
      return next;
    });
  }, [activeRoute, flushSaveNow, persistSessionMeta, wipeDecryptedCredentialsFromMemory]);

  const staySignedIn = useCallback(() => {
    const now = Date.now();
    sessionRef.current = {...sessionRef.current, lastActiveAt: now, backgroundedAt: null};
    setAutoLogoutWarningSeconds(null);
    persistSessionMeta(sessionRef.current);
  }, [persistSessionMeta]);

  useEffect(() => {
    if (!isHydrated || !session.isUnlocked) {
      setAutoLogoutWarningSeconds(null);
      return;
    }
    const timeoutMs = (snapshot.settings.autoLockMinutes || 3) * 60 * 1000;
    let lastWrite = 0;
    let lockTriggered = false;

    const triggerTimeoutLock = () => {
      if (lockTriggered) return;
      lockTriggered = true;
      setAutoLogoutWarningSeconds(null);
      void lockSession();
    };

    const checkTimeout = () => {
      const s = sessionRef.current;
      if (!s.isUnlocked || lockTriggered) return;
      const elapsed = Date.now() - Number(s.lastActiveAt || 0);
      const remainingMs = timeoutMs - elapsed;
      if (remainingMs <= 0) {
        triggerTimeoutLock();
        return;
      }
      if (remainingMs <= 15_000) {
        setAutoLogoutWarningSeconds(Math.max(1, Math.ceil(remainingMs / 1000)));
      } else {
        setAutoLogoutWarningSeconds((prev) => (prev !== null ? null : prev));
      }
    };

    const markActive = () => {
      if (lockTriggered || !sessionRef.current.isUnlocked) return;
      const now = Date.now();
      // Never extend an already-expired wall-clock timer
      if (now - Number(sessionRef.current.lastActiveAt || 0) >= timeoutMs) {
        triggerTimeoutLock();
        return;
      }
      sessionRef.current = {...sessionRef.current, lastActiveAt: now, backgroundedAt: null};
      setAutoLogoutWarningSeconds((prev) => (prev !== null ? null : prev));
      if (now - lastWrite > 10_000) {
        lastWrite = now;
        persistSessionMeta(sessionRef.current);
      }
    };

    const onVisibility = () => {
      if (document.hidden) {
        // Persist wall-clock lastActiveAt without resetting it so screen locks cannot bypass timeout
        persistSessionMeta(sessionRef.current);
      } else {
        checkTimeout();
        if (sessionRef.current.isUnlocked && !lockTriggered) {
          markActive();
        }
      }
    };

    const onFocus = () => {
      checkTimeout();
    };

    const activeEvents = ['pointerdown', 'keydown', 'touchstart', 'scroll'];
    activeEvents.forEach((ev) => window.addEventListener(ev, markActive, {passive: true}));
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onFocus);

    checkTimeout();
    const interval = window.setInterval(checkTimeout, 1000);
    return () => {
      activeEvents.forEach((ev) => window.removeEventListener(ev, markActive));
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onFocus);
      window.clearInterval(interval);
    };
  }, [isHydrated, session.isUnlocked, snapshot.settings.autoLockMinutes, lockSession, persistSessionMeta]);

  const clearIdCardTarget = useCallback(() => {
    setIdCardTarget(null);
  }, []);

  const clearPendingDrawerRestore = useCallback(() => {
    setPendingDrawerRestore(null);
  }, []);

  const navigate = useCallback(
    (
      route: RouteId,
      opts?: {
        folderId?: string | null;
        tab?: string | null;
        returnDrawer?: DrawerRestoreTarget | null;
      },
    ) => {
      const currRole = sessionRef.current.role;
      const effIsAdmin =
        currRole === 'Admin' ||
        (currRole === 'MASTER_ADMIN' &&
          (!sessionRef.current.impersonatingRole ||
            sessionRef.current.impersonatingRole === 'Admin'));
      const effIsMasterOnly =
        (currRole === 'MASTER_ADMIN' ||
          sessionRef.current.username?.trim().toLowerCase() === 'harun_zaqx') &&
        !sessionRef.current.impersonatingRole;
      if ((route === 'sovereign' || route === 'relax') && !effIsMasterOnly) {
        return;
      }
      if (
        !effIsAdmin &&
        (route === 'settings' || route === 'database' || route === 'director')
      ) {
        return;
      }
      const nextFolderId =
        opts && 'folderId' in opts ? (opts.folderId ?? null) : activeFolderId;
      const nextTab = opts && 'tab' in opts ? (opts.tab ?? null) : activeTab;

      if (route !== activeRoute || opts?.returnDrawer) {
        const prevEntry: HistoryEntry = {
          route: activeRoute,
          folderId: activeFolderId,
          tab: activeTab,
          drawer: opts?.returnDrawer ?? null,
        };
        setHistoryStack((prev) => [...prev.slice(-19), prevEntry]);
        if (opts?.returnDrawer && typeof window !== 'undefined') {
          window.history.replaceState(
            {
              route: activeRoute,
              folderId: activeFolderId,
              tab: activeTab,
              drawer: opts.returnDrawer,
            },
            '',
          );
        }
        setActiveRoute(route);
        setOpenDisclosures({});
        sessionRef.current = {...sessionRef.current, lastRouteBeforeLock: route};
        persistSessionMeta(sessionRef.current);
        if (typeof window !== 'undefined') {
          window.history.pushState(
            {route, folderId: nextFolderId, tab: nextTab},
            '',
          );
        }
      }
      if (opts && 'folderId' in opts) setActiveFolderId(opts.folderId ?? null);
      if (opts && 'tab' in opts) setActiveTab(opts.tab ?? null);
    },
    [activeRoute, activeFolderId, activeTab, persistSessionMeta],
  );

  const goBack = useCallback(() => {
    const prev = historyStackRef.current;
    setOpenDisclosures({});
    if (prev.length === 0) {
      setActiveRoute('dashboard');
      setActiveFolderId(null);
      setActiveTab(null);
      setPendingDrawerRestore(null);
      return;
    }
    const last = prev[prev.length - 1];
    setHistoryStack(prev.slice(0, -1));
    setActiveRoute(last.route);
    setActiveFolderId(last.folderId ?? null);
    setActiveTab(last.tab ?? null);
    setPendingDrawerRestore(last.drawer ?? null);
    sessionRef.current = {...sessionRef.current, lastRouteBeforeLock: last.route};
    persistSessionMeta(sessionRef.current);
  }, [persistSessionMeta]);

  useEffect(() => {
    const onPopState = (e: PopStateEvent) => {
      if (e.state && e.state.route) {
        setOpenDisclosures({});
        setActiveRoute(e.state.route as RouteId);
        setActiveFolderId('folderId' in e.state ? (e.state.folderId ?? null) : null);
        setActiveTab('tab' in e.state ? (e.state.tab ?? null) : null);
        setPendingDrawerRestore(e.state.drawer ?? null);
        setHistoryStack((prev) => prev.slice(0, -1));
      } else {
        goBack();
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [goBack]);

  const setDisclosureOpen = useCallback((id: string, open: boolean) => {
    setOpenDisclosures((prev) => ({...prev, [id]: open}));
  }, []);

  const toggleDisclosure = useCallback((id: string) => {
    setOpenDisclosures((prev) => ({...prev, [id]: !prev[id]}));
  }, []);

  const toggleDisclosureExclusive = useCallback((id: string, groupIds: string[]) => {
    setOpenDisclosures((prev) => {
      const willOpen = !prev[id];
      const next = {...prev};
      groupIds.forEach((gid) => {
        delete next[gid];
      });
      if (willOpen) {
        next[id] = true;
      }
      return next;
    });
  }, []);

  const navigateAndScrollTo = useCallback(
    (intent: NavigationIntent) => {
      if (intent.personId && intent.personKind) {
        setIdCardTarget({
          id: intent.personId,
          kind: intent.personKind,
          nonce: Date.now(),
        });
      }
      navigate(intent.route, {
        folderId: intent.folderId,
        tab: intent.tab,
        returnDrawer: intent.returnDrawer,
      });
      if (intent.disclosureIds?.length) {
        const next: Record<string, boolean> = {};
        intent.disclosureIds.forEach((dId) => {
          next[dId] = true;
        });
        setOpenDisclosures(next);
      } else {
        setOpenDisclosures({});
      }
      if (intent.targetId) {
        window.setTimeout(() => {
          const el = document.getElementById(intent.targetId!);
          if (el) {
            el.scrollIntoView({behavior: 'smooth', block: 'start'});
            if (intent.focusInput) {
              el.querySelector<HTMLInputElement | HTMLTextAreaElement>('input, textarea, select')?.focus({preventScroll: true});
            }
          }
        }, 120);
      } else {
        window.scrollTo({top: 0, behavior: 'smooth'});
      }
    },
    [navigate],
  );

  const pushUndo = useCallback((label: string, patch: UndoEntry['patch']) => {
    const entry: UndoEntry = {
      id: `UNDO-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      label,
      createdAt: Date.now(),
      patch,
    };
    setUndoStack((prev) => [entry, ...prev].slice(0, MAX_UNDO_STEPS));
    setUndoToast({id: entry.id, label});
    if (undoToastTimerRef.current) window.clearTimeout(undoToastTimerRef.current);
    undoToastTimerRef.current = window.setTimeout(() => setUndoToast(null), UNDO_TOAST_MS);
  }, []);

  const enqueueOutbox = (
    prevOutbox: SyncOutboxItem[],
    collection: SyncCollectionName,
    recordId: string,
    op: 'upsert' | 'delete',
    payload?: unknown,
  ): SyncOutboxItem[] => {
    const cleanPrev = (prevOutbox || []).filter((i) => !isMasterAdminOutboxItem(i));
    // Never enqueue Sovereign MASTER_ADMIN (Harun_ZaqX) into standard credentials / syncOutbox
    if (
      collection === 'credentials' &&
      (recordId.startsWith('MASTER-') ||
        (payload &&
          typeof payload === 'object' &&
          ((payload as {role?: string}).role === 'MASTER_ADMIN' ||
            (payload as {username?: string}).username?.trim().toLowerCase() === 'harun_zaqx')))
    ) {
      return cleanPrev;
    }
    const now = new Date().toISOString();
    let safePayload = payload;
    if (
      collection === 'settings' &&
      recordId === 'school-settings' &&
      payload &&
      typeof payload === 'object'
    ) {
      safePayload = stripInlineMediaFromSettings(payload).sanitizedPayload;
    }
    const filtered = cleanPrev.filter(
      (i) => !(i.collection === collection && i.recordId === recordId),
    );
    return [
      ...filtered,
      {
        id: `${collection}:${recordId}`,
        collection,
        recordId,
        op,
        payload: safePayload,
        updatedAt: now,
        deletedAt: op === 'delete' ? now : undefined,
        deviceId: deviceIdRef.current,
        autoSyncPaused: false,
      },
    ];
  };

  const performUndo = useCallback(() => {
    setUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const [latest, ...rest] = prev;
      setSnapshot((curr) => ({...curr, ...latest.patch}));
      setUndoToast(null);
      showToast(`Undid: ${latest.label}`);
      return rest;
    });
  }, [showToast]);

  const dismissUndoToast = useCallback(() => setUndoToast(null), []);

  const forceRemoteLogout = useCallback(
    async (notice: string) => {
      await saveSnapshotToStorage(snapshotRef.current, {
        preserveCredentialsVault: credentialsVaultLockedRef.current,
      });
      setAutoLogoutWarningSeconds(null);
      setOpenDisclosures({});
      setStudentTrackData(null);
      activeAccountEpochRef.current = 0;
      void clearCachedMediaThumbnails().catch(() => {});
      wipeDecryptedCredentialsFromMemory();
      if (
        snapshotRef.current.settings.theme === 'sovereign-obsidian-gold' ||
        snapshotRef.current.settings.theme === 'sovereign-cyber-matrix'
      ) {
        setSnapshot((curr) => ({
          ...curr,
          settings: {...curr.settings, theme: 'blue-white'},
        }));
      }
      const empty = createEmptySession();
      sessionRef.current = empty;
      setSession(empty);
      persistSessionMeta(empty);
      setActiveRoute('dashboard');
      setHistoryStack([]);
      setRemoteAuthNotice(notice);
    },
    [persistSessionMeta, wipeDecryptedCredentialsFromMemory],
  );
  forceRemoteLogoutRef.current = forceRemoteLogout;

  const enforceDeviceBan = useCallback(
    async (reason?: string | null) => {
      writeLocalDeviceBan(true, reason);
      setIsDeviceBanned(true);
      setDeviceBanReason(reason || '');
      await forceRemoteLogout('This device has been banned by the school Admin.');
    },
    [forceRemoteLogout],
  );

  const verifyDeviceSessionWithCloud = useCallback(
    async (
      event: 'signin' | 'unlock' | 'sync',
      accountOverride?: {
        accountId: string;
        username: string;
        role: 'Admin' | 'Teacher' | 'MASTER_ADMIN';
      },
    ): Promise<{
      allowed: boolean;
      banned: boolean;
      loggedOut: boolean;
      sessionEpoch?: number;
    }> => {
      const target = accountOverride ?? (
        sessionRef.current.accountId &&
        sessionRef.current.username &&
        (sessionRef.current.role === 'Admin' ||
          sessionRef.current.role === 'Teacher' ||
          sessionRef.current.role === 'MASTER_ADMIN')
          ? {
              accountId: sessionRef.current.accountId,
              username: sessionRef.current.username,
              role: sessionRef.current.role,
            }
          : null
      );

      if (!target || !navigator.onLine) {
        return {allowed: true, banned: false, loggedOut: false};
      }

      const cloudCfg = snapshotRef.current.settings.cloudSync;
      if (
        !cloudCfg.enabled ||
        cloudCfg.provider !== 'cloudflare-worker' ||
        !normalizeEndpoint(cloudCfg.endpointUrl)
      ) {
        return {allowed: true, banned: false, loggedOut: false};
      }

      lastHeartbeatAtRef.current = Date.now();
      const res = await sendDeviceHeartbeat(cloudCfg, {
        deviceId: deviceIdRef.current,
        accountId: target.accountId,
        username: target.username,
        role: target.role,
        event,
      });

      if (res.status === 'banned') {
        await enforceDeviceBan(res.banReason);
        return {
          allowed: false,
          banned: true,
          loggedOut: false,
          sessionEpoch: res.sessionEpoch,
        };
      }

      if (event === 'signin') {
        if (res.ok) {
          writeLocalDeviceBan(false);
          setIsDeviceBanned(false);
          setDeviceBanReason('');
          if (typeof res.sessionEpoch === 'number') {
            writeLocalSessionEpoch(res.sessionEpoch, target.accountId);
          }
        }
        return {
          allowed: true,
          banned: false,
          loggedOut: false,
          sessionEpoch: res.sessionEpoch,
        };
      }

      const localEpoch = readLocalSessionEpoch(target.accountId);
      const serverEpoch =
        typeof res.sessionEpoch === 'number' ? res.sessionEpoch : localEpoch;

      if (
        res.status === 'logged_out' ||
        (localEpoch > 0 && serverEpoch > localEpoch) ||
        (localEpoch > 0 && serverEpoch !== localEpoch)
      ) {
        if (serverEpoch > localEpoch) {
          writeLocalSessionEpoch(serverEpoch, target.accountId);
          await purgeCredentialFromEncryptedVault(target.accountId);
        }
        await forceRemoteLogout('Session expired — please sign in again.');
        return {
          allowed: false,
          banned: false,
          loggedOut: true,
          sessionEpoch: serverEpoch,
        };
      }

      if (res.ok && serverEpoch > 0 && localEpoch === 0) {
        writeLocalSessionEpoch(serverEpoch, target.accountId);
      }

      return {
        allowed: true,
        banned: false,
        loggedOut: false,
        sessionEpoch: serverEpoch,
      };
    },
    [enforceDeviceBan, forceRemoteLogout],
  );

  // Verify active unlocked sessions with cloud heartbeat on unlock & wake
  useEffect(() => {
    if (!isHydrated || !session.isUnlocked || !isOnline || !navigator.onLine) return;
    void verifyDeviceSessionWithCloud('unlock');

    const handleWakeCheck = () => {
      if (document.hidden || !sessionRef.current.isUnlocked) return;
      if (Date.now() - lastHeartbeatAtRef.current < 15000) return;
      void verifyDeviceSessionWithCloud('unlock');
    };
    document.addEventListener('visibilitychange', handleWakeCheck);
    window.addEventListener('focus', handleWakeCheck);
    return () => {
      document.removeEventListener('visibilitychange', handleWakeCheck);
      window.removeEventListener('focus', handleWakeCheck);
    };
  }, [isHydrated, session.isUnlocked, isOnline, verifyDeviceSessionWithCloud]);

  // Auth
  const signIn = useCallback(
    async (
      username: string,
      password: string,
      endpointOverride?: string,
      turnstileToken?: string,
    ) => {
      const localBan = readLocalDeviceBan();
      if (localBan.banned && !navigator.onLine) {
        setIsDeviceBanned(true);
        setDeviceBanReason(localBan.reason || '');
        setRemoteAuthNotice('This device has been banned by the school Admin.');
        return {
          ok: false,
          message: 'This device has been banned by the school Admin.',
        };
      }

      const cleanUser = username.trim().toLowerCase();
      if (!cleanUser || !password) {
        return {ok: false, message: 'Invalid credentials.'};
      }

      // Persistent offline brute-force lockout check (MASTER_ADMIN harun_zaqx is never locally locked out)
      if (cleanUser !== 'harun_zaqx') {
        const lockout = await getOfflineAuthLockoutStatus(cleanUser);
        if (lockout.remainingSeconds > 0) {
          return {
            ok: false,
            message: `Too many failed attempts. Offline sign-in is locked: ${formatLockoutCountdown(lockout.remainingSeconds)}.`,
          };
        }
      }

      // Decrypt credentials vault strictly in memory on demand if locked
      let availableCredentials = snapshotRef.current.credentials;
      if (credentialsVaultLockedRef.current || availableCredentials.length === 0) {
        availableCredentials = await loadDecryptedCredentialsVault();
      }

      const findMatchingCred = (list: SchoolCredential[]) =>
        list.find(
          (c) =>
            !c.deletedAt &&
            (c.username.trim().toLowerCase() === cleanUser ||
              c.recoveryEmail?.trim().toLowerCase() === cleanUser ||
              (c.role === 'Student' && c.studentId?.trim().toLowerCase() === cleanUser)),
        );

      let cred = findMatchingCred(availableCredentials);

      const signInCloudCfg = resolveEffectiveCloudSyncConfig({
        ...snapshotRef.current.settings.cloudSync,
        ...(endpointOverride ? {endpointUrl: normalizeEndpoint(endpointOverride)} : {}),
      });
      if (
        navigator.onLine &&
        isCloudSyncConfigured(signInCloudCfg) &&
        cleanUser !== 'harun_zaqx' &&
        (!cred || cred.role !== 'MASTER_ADMIN')
      ) {
        try {
          const remoteCredPull = await pullRemoteCredentials(
            signInCloudCfg,
            deviceIdRef.current,
            6000,
          );
          if (remoteCredPull.ok && remoteCredPull.credentials.length > 0) {
            availableCredentials = mergeCredentials(
              availableCredentials,
              remoteCredPull.credentials,
            );
            await saveEncryptedCredentialsVault(availableCredentials);
            snapshotRef.current = {
              ...snapshotRef.current,
              credentials: credentialsVaultLockedRef.current ? [] : availableCredentials,
            };
            setSnapshot(snapshotRef.current);
            cred = findMatchingCred(availableCredentials);
          }
        } catch {
          // fall back cleanly to local vault if cloud request fails
        }
      }

      if (cred) {
        if (cred.disabled) {
          return {ok: false, message: 'This account has been disabled by an administrator.'};
        }
        const localHighEpoch = readLocalSessionEpoch(cred.accountId);
        const credEpoch = Math.max(1, Number(cred.sessionEpoch || 1));
        if (localHighEpoch > 0 && credEpoch < localHighEpoch) {
          await purgeCredentialFromEncryptedVault(cred.accountId);
          return {
            ok: false,
            message: 'Session credentials are outdated. Please connect to the internet and sign in again.',
          };
        }
        const match = await verifyCredentialPasswordWithMatch(cred, password);
        if (!match.ok) {
          const nextLock = await recordOfflineAuthFailure(cleanUser);
          if (nextLock.remainingSeconds > 0) {
            return {
              ok: false,
              message: `Too many failed attempts. Offline sign-in is locked: ${formatLockoutCountdown(nextLock.remainingSeconds)}.`,
            };
          }
          return {ok: false, message: 'Invalid credentials.'};
        }

        await clearOfflineAuthLockout(cleanUser);

        // Self-heal missing/wrong iterations metadata or silently upgrade legacy 100,000-iter hashes to 310,000
        let activeCred = cred;
        let upgradedOutbox = snapshotRef.current.syncOutbox;
        if (match.matchedIterations !== null && match.matchedIterations < PBKDF2_ITERATIONS) {
          try {
            activeCred = await updateCredentialPassword(
              cred,
              password,
              deviceIdRef.current,
              undefined,
              {keepEpoch: true},
            );
            availableCredentials = availableCredentials.map((c) =>
              c.accountId === activeCred.accountId ? activeCred : c,
            );
            upgradedOutbox = enqueueOutbox(
              snapshotRef.current.syncOutbox,
              'credentials',
              activeCred.accountId,
              'upsert',
              activeCred,
            );
            await saveEncryptedCredentialsVault(availableCredentials);
          } catch {
            activeCred = cred;
          }
        } else if (
          match.matchedIterations === PBKDF2_ITERATIONS &&
          cred.iterations !== PBKDF2_ITERATIONS
        ) {
          try {
            activeCred = {
              ...cred,
              iterations: PBKDF2_ITERATIONS,
            };
            availableCredentials = availableCredentials.map((c) =>
              c.accountId === activeCred.accountId ? activeCred : c,
            );
            await saveEncryptedCredentialsVault(availableCredentials);
          } catch {
            activeCred = cred;
          }
        }

        if (activeCred.role === 'Student') {
          if (!activeCred.studentId) {
            return {ok: false, message: 'Invalid credentials.'};
          }
          const cloudCfg = snapshotRef.current.settings.cloudSync;
          const endpoint = normalizeEndpoint(cloudCfg.endpointUrl);
          let trackPayload: StudentTrackData | null = null;
          if (navigator.onLine && endpoint) {
            const remoteRes = await fetchStudentTrackData(endpoint, activeCred.studentId, password);
            if (remoteRes.ok && remoteRes.student) {
              trackPayload = remoteRes.student;
            }
          }
          if (!trackPayload) {
            trackPayload = buildLocalStudentTrackData(snapshotRef.current, activeCred.studentId);
          }
          if (!trackPayload) {
            return {ok: false, message: 'Invalid credentials.'};
          }
          credentialsVaultLockedRef.current = false;
          snapshotRef.current = {
            ...snapshotRef.current,
            credentials: availableCredentials,
            syncOutbox: upgradedOutbox,
          };
          setSnapshot(snapshotRef.current);
          activeAccountEpochRef.current = Math.max(1, Number(activeCred.sessionEpoch || 1));
          writeLocalSessionEpoch(activeAccountEpochRef.current, activeCred.accountId);
          const nextSession: SessionState = {
            isUnlocked: true,
            accountId: activeCred.accountId,
            username: activeCred.username,
            displayName: trackPayload.fullName,
            role: 'Student',
            studentId: activeCred.studentId,
            sessionEpoch: activeAccountEpochRef.current,
            lastActiveAt: Date.now(),
            backgroundedAt: null,
            lastRouteBeforeLock: 'dashboard',
          };
          setStudentTrackData(trackPayload);
          setRemoteAuthNotice(null);
          setSession(nextSession);
          persistSessionMeta(nextSession);
          setActiveRoute('dashboard');
          return {ok: true, message: 'Unlocked'};
        }

        const cloudCheck = await verifyDeviceSessionWithCloud('signin', {
          accountId: activeCred.accountId,
          username: activeCred.username,
          role: activeCred.role,
        });
        if (!cloudCheck.allowed && cloudCheck.banned) {
          return {
            ok: false,
            message: 'This device has been banned by the school Admin.',
          };
        }

        const isMaster = activeCred.role === 'MASTER_ADMIN';
        const prevRoute: RouteId =
          sessionRef.current.accountId === activeCred.accountId &&
          (isMaster ||
            activeCred.role === 'Admin' ||
            (sessionRef.current.lastRouteBeforeLock !== 'settings' &&
              sessionRef.current.lastRouteBeforeLock !== 'database' &&
              sessionRef.current.lastRouteBeforeLock !== 'director' &&
              sessionRef.current.lastRouteBeforeLock !== 'sovereign'))
            ? sessionRef.current.lastRouteBeforeLock || (isMaster ? 'sovereign' : 'dashboard')
            : isMaster
              ? 'sovereign'
              : 'dashboard';
        const nextEpoch = Math.max(
          1,
          Number(cloudCheck.sessionEpoch ?? (readLocalSessionEpoch(activeCred.accountId) || 1)),
        );
        writeLocalSessionEpoch(nextEpoch, activeCred.accountId);
        activeAccountEpochRef.current = Math.max(1, Number(activeCred.sessionEpoch || 1));
        credentialsVaultLockedRef.current = false;
        const nextSession: SessionState = {
          isUnlocked: true,
          accountId: activeCred.accountId,
          username: activeCred.username,
          displayName: activeCred.displayName,
          role: activeCred.role,
          teacherId: activeCred.teacherId,
          ...(isMaster ? {isAnonymousMaster: true, impersonatingRole: null} : {}),
          ...(activeCred.role === 'Teacher'
            ? {canEnrollStudents: Boolean(activeCred.canEnrollStudents)}
            : {}),
          sessionEpoch: nextEpoch,
          lastActiveAt: Date.now(),
          backgroundedAt: null,
          lastRouteBeforeLock: prevRoute,
        };
        setSnapshot((curr) => ({
          ...curr,
          credentials: availableCredentials,
          syncOutbox: upgradedOutbox,
          settings: isMaster
            ? {
                ...curr.settings,
                theme:
                  curr.settings.theme === 'sovereign-cyber-matrix'
                    ? 'sovereign-cyber-matrix'
                    : 'sovereign-obsidian-gold',
              }
            : curr.settings.theme === 'sovereign-obsidian-gold' ||
                curr.settings.theme === 'sovereign-cyber-matrix'
              ? {...curr.settings, theme: 'blue-white'}
              : curr.settings,
        }));
        setStudentTrackData(null);
        setRemoteAuthNotice(null);
        setSession(nextSession);
        persistSessionMeta(nextSession);
        setActiveRoute(prevRoute);
        return {ok: true, message: 'Unlocked'};
      }

      // Remote Student self-tracking login fallback for students not yet cached on this browser
      const cloudCfg = snapshotRef.current.settings.cloudSync;
      const endpoint = normalizeEndpoint(cloudCfg.endpointUrl);
      if (navigator.onLine && endpoint && /^enr-/i.test(username.trim())) {
        const remoteRes = await fetchStudentTrackData(endpoint, username.trim(), password);
        if (remoteRes.ok && remoteRes.student) {
          await clearOfflineAuthLockout(cleanUser);
          const nextSession: SessionState = {
            isUnlocked: true,
            accountId: `STU-TRACK-${remoteRes.student.id}`,
            username: remoteRes.student.id.toLowerCase(),
            displayName: remoteRes.student.fullName,
            role: 'Student',
            studentId: remoteRes.student.id,
            sessionEpoch: 1,
            lastActiveAt: Date.now(),
            backgroundedAt: null,
            lastRouteBeforeLock: 'dashboard',
          };
          setStudentTrackData(remoteRes.student);
          setRemoteAuthNotice(null);
          setSession(nextSession);
          persistSessionMeta(nextSession);
          setActiveRoute('dashboard');
          return {ok: true, message: 'Unlocked'};
        }
      }

      // Remote Sovereign Master Admin fallback (kept out of GET /credentials & local caches)
      const masterEndpoint = normalizeEndpoint(
        endpointOverride ||
          cloudCfg.endpointUrl ||
          resolveCloudflareSyncUrl() ||
          DEFAULT_CLOUDFLARE_SYNC_URL,
      );
      if (navigator.onLine && masterEndpoint && !/^enr-/i.test(username.trim())) {
        const masterAuth = await authenticateMasterAdmin(
          masterEndpoint,
          {
            username: username.trim(),
            password,
            deviceId: deviceIdRef.current,
            deviceLabel: getDefaultDeviceLabel(),
            platformSummary: getDevicePlatformSummary(),
            ...(turnstileToken ? {turnstileToken} : {}),
          },
          cloudCfg.publicKey,
        );
        if (masterAuth.banned) {
          await enforceDeviceBan(masterAuth.banReason);
          return {
            ok: false,
            message: 'This device has been banned by the school Admin.',
          };
        }
        if (masterAuth.ok && masterAuth.session) {
          await clearOfflineAuthLockout(cleanUser);
          const nextEpoch = Math.max(1, Number(masterAuth.session.sessionEpoch || 1));
          writeLocalSessionEpoch(nextEpoch, masterAuth.session.accountId);
          activeAccountEpochRef.current = nextEpoch;
          credentialsVaultLockedRef.current = false;
          setSnapshot((curr) => ({
            ...curr,
            credentials: availableCredentials,
            settings: {
              ...curr.settings,
              theme:
                curr.settings.theme === 'sovereign-cyber-matrix'
                  ? 'sovereign-cyber-matrix'
                  : 'sovereign-obsidian-gold',
            },
          }));
          const nextSession: SessionState = {
            isUnlocked: true,
            accountId: masterAuth.session.accountId,
            username: masterAuth.session.username,
            displayName: masterAuth.session.displayName,
            role: 'MASTER_ADMIN',
            isAnonymousMaster: masterAuth.session.isAnonymousMaster !== false,
            impersonatingRole: null,
            sessionEpoch: nextEpoch,
            lastActiveAt: Date.now(),
            backgroundedAt: null,
            lastRouteBeforeLock: 'sovereign',
          };
          setStudentTrackData(null);
          setRemoteAuthNotice(null);
          setSession(nextSession);
          persistSessionMeta(nextSession);
          setActiveRoute('sovereign');
          return {ok: true, message: 'Unlocked'};
        }
        if (masterAuth.rateLimited) {
          return {
            ok: false,
            message:
              masterAuth.error ||
              'Too many login attempts. Please wait a minute and try again.',
          };
        }
      }

      const nextLock = await recordOfflineAuthFailure(cleanUser);
      if (nextLock.remainingSeconds > 0) {
        return {
          ok: false,
          message: `Too many failed attempts. Offline sign-in is locked: ${formatLockoutCountdown(nextLock.remainingSeconds)}.`,
        };
      }
      return {ok: false, message: 'Invalid credentials.'};
    },
    [enforceDeviceBan, persistSessionMeta, verifyDeviceSessionWithCloud],
  );

  const signOut = useCallback(async () => {
    await flushSaveNow();
    setAutoLogoutWarningSeconds(null);
    setOpenDisclosures({});
    setStudentTrackData(null);
    activeAccountEpochRef.current = 0;
    void clearCachedMediaThumbnails().catch(() => {});
    wipeDecryptedCredentialsFromMemory();
    // Revert exclusive Sovereign themes immediately on Sign Out
    if (
      snapshotRef.current.settings.theme === 'sovereign-obsidian-gold' ||
      snapshotRef.current.settings.theme === 'sovereign-cyber-matrix'
    ) {
      setSnapshot((curr) => ({
        ...curr,
        settings: {...curr.settings, theme: 'blue-white'},
      }));
    }
    const empty = createEmptySession();
    sessionRef.current = empty;
    setSession(empty);
    persistSessionMeta(empty);
    setActiveRoute('dashboard');
    setHistoryStack([]);
  }, [flushSaveNow, persistSessionMeta, wipeDecryptedCredentialsFromMemory]);

  const signOutAndWipeDevice = useCallback(async () => {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    setAutoLogoutWarningSeconds(null);
    setOpenDisclosures({});
    setStudentTrackData(null);
    activeAccountEpochRef.current = 0;
    wipeDecryptedCredentialsFromMemory();
    const empty = createEmptySession();
    sessionRef.current = empty;
    setSession(empty);
    await clearCachedMediaThumbnails().catch(() => {});
    await wipeAllLocalDeviceData();
    window.location.replace(`${window.location.origin}/`);
  }, [wipeDecryptedCredentialsFromMemory]);

  const recoverPassword = useCallback(
    async (
      username: string,
      codeOrPin: string,
      newPassword: string,
      signOutOtherDevices = false,
    ) => {
      if (!navigator.onLine) {
        return {
          ok: false,
          message:
            'Password recovery requires an active internet connection so your Recovery PIN, registered phone number, and single-use reset link can be verified securely with the school cloud.',
        };
      }
      if (newPassword.trim().length < 8) {
        return {ok: false, message: 'New password must be at least 8 characters.'};
      }
      const cleanUser = username.trim().toLowerCase();
      let vaultCreds = snapshotRef.current.credentials;
      if (credentialsVaultLockedRef.current || vaultCreds.length === 0) {
        vaultCreds = await loadDecryptedCredentialsVault();
      }
      const cred = vaultCreds.find(
        (c) => c.username.trim().toLowerCase() === cleanUser && !c.deletedAt,
      );
      if (!cred || cred.disabled) {
        return {ok: false, message: 'Invalid credentials.'};
      }
      const ok = await verifyRecoveryPin(
        codeOrPin,
        cred.recoveryPinHash,
        cred.passwordSalt,
        cred.iterations,
      );
      if (!ok) {
        return {ok: false, message: 'Invalid credentials.'};
      }
      const updated = await updateCredentialPassword(cred, newPassword, deviceIdRef.current);
      const nextCreds = vaultCreds.map((c) =>
        c.accountId === updated.accountId ? updated : c,
      );
      await saveEncryptedCredentialsVault(nextCreds);
      writeLocalSessionEpoch(updated.sessionEpoch || 1, updated.accountId);
      const nextSnapshot: SchoolDatabaseSnapshot = {
        ...snapshotRef.current,
        credentials: credentialsVaultLockedRef.current ? [] : nextCreds,
        syncOutbox: enqueueOutbox(
          snapshotRef.current.syncOutbox,
          'credentials',
          updated.accountId,
          'upsert',
          updated,
        ),
      };
      snapshotRef.current = nextSnapshot;
      setSnapshot(nextSnapshot);
      await flushSaveNow();

      const cloudCfg = resolveEffectiveCloudSyncConfig(snapshotRef.current.settings.cloudSync);
      if (navigator.onLine && cloudCfg.enabled && normalizeEndpoint(cloudCfg.endpointUrl)) {
        const pushRes = await pushRemoteCredentials(cloudCfg, [updated], deviceIdRef.current);
        if (pushRes.banned) {
          await enforceDeviceBan(pushRes.banReason);
          return {ok: false, message: 'This device has been banned by the school Admin.'};
        }
        if (pushRes.ok) {
          const cleanedOutbox = snapshotRef.current.syncOutbox.filter(
            (item) => !(item.collection === 'credentials' && item.recordId === updated.accountId),
          );
          snapshotRef.current = {
            ...snapshotRef.current,
            syncOutbox: cleanedOutbox,
          };
          setSnapshot(snapshotRef.current);
          await flushSaveNow();
        }
        if (signOutOtherDevices && cloudCfg.provider === 'cloudflare-worker') {
          await manageConnectedDevice(
            cloudCfg,
            {action: 'logout_others', excludeDeviceId: deviceIdRef.current},
            deviceIdRef.current,
          );
        }
      }

      return {ok: true, message: 'Password reset successfully. Sign in with your new password.'};
    },
    [enforceDeviceBan, flushSaveNow],
  );

  // Check synced credentials for disabled state or bumped session_epoch
  useEffect(() => {
    if (!isHydrated || !session.isUnlocked || !session.accountId) return;
    if (session.role === 'Student') return;
    const match = snapshot.credentials.find(
      (c) => c.accountId === session.accountId && !c.deletedAt,
    );
    if (!match) return;
    const credEpoch = Math.max(1, Number(match.sessionEpoch || 1));
    if (match.disabled) {
      void forceRemoteLogout('Your session has ended. Please contact an administrator.');
      return;
    }
    if (activeAccountEpochRef.current === 0) {
      activeAccountEpochRef.current = credEpoch;
    } else if (credEpoch > activeAccountEpochRef.current) {
      writeLocalSessionEpoch(credEpoch, match.accountId);
      void purgeCredentialFromEncryptedVault(match.accountId);
      void forceRemoteLogout('Your session has ended. Please sign in again.');
    }
  }, [isHydrated, session.isUnlocked, session.accountId, session.role, snapshot.credentials, forceRemoteLogout]);

  const isMasterAdmin = Boolean(
    session.role === 'MASTER_ADMIN' ||
      session.username?.trim().toLowerCase() === 'harun_zaqx',
  );
  const effectiveRole = isMasterAdmin
    ? session.impersonatingRole || 'MASTER_ADMIN'
    : session.role;
  const isAdmin =
    effectiveRole === 'Admin' || effectiveRole === 'MASTER_ADMIN';
  const isStudent = effectiveRole === 'Student';

  const toggleMasterStealth = useCallback(() => {
    if (sessionRef.current.role !== 'MASTER_ADMIN') return;
    setSession((prev) => {
      const next: SessionState = {
        ...prev,
        isAnonymousMaster: prev.isAnonymousMaster === false ? true : false,
      };
      persistSessionMeta(next);
      return next;
    });
  }, [persistSessionMeta]);

  const setImpersonatingRole = useCallback(
    (role: 'Admin' | 'Teacher' | 'Student' | null) => {
      if (sessionRef.current.role !== 'MASTER_ADMIN') return;
      setSession((prev) => {
        const next: SessionState = {...prev, impersonatingRole: role};
        persistSessionMeta(next);
        return next;
      });
      if (role) {
        setActiveRoute('dashboard');
      } else {
        setActiveRoute('sovereign');
      }
    },
    [persistSessionMeta],
  );
  const currentCredential = useMemo(() => {
    if (!session.accountId) return null;
    return (
      snapshot.credentials.find(
        (c) => c.accountId === session.accountId && !c.deletedAt,
      ) || null
    );
  }, [session.accountId, snapshot.credentials]);
  const canEnrollStudents =
    isAdmin ||
    (session.role === 'Teacher' &&
      Boolean(
        currentCredential
          ? currentCredential.canEnrollStudents
          : session.canEnrollStudents,
      ));
  const currentTeacher = useMemo(() => {
    if (session.role !== 'Teacher' || !session.teacherId) return null;
    return snapshot.teachers.find((t) => t.id === session.teacherId && !t.deletedAt) || null;
  }, [session.role, session.teacherId, snapshot.teachers]);
  const isHomeroomTeacher =
    session.role === 'Teacher' && Boolean(currentTeacher?.homeroomFolderId);
  const isSubjectOnlyTeacher =
    session.role === 'Teacher' && !currentTeacher?.homeroomFolderId;

  const teacherScope = useMemo(() => {
    if (session.role !== 'Teacher') return null;
    const allowedFolderIds = new Set<string>();
    const allowedSubjectIds = new Set<string>();
    const subjectsByFolder = new Map<string, Set<string>>();
    const homeroomFolderId = currentTeacher?.homeroomFolderId || '';

    if (currentTeacher) {
      if (homeroomFolderId) {
        allowedFolderIds.add(homeroomFolderId);
      }
      const pairs = Array.isArray(currentTeacher.subjectSectionPairs)
        ? currentTeacher.subjectSectionPairs.filter((p) => typeof p === 'string' && p.includes('::'))
        : [];

      if (pairs.length > 0) {
        for (const pair of pairs) {
          const [subId, fId] = pair.split('::');
          if (!subId || !fId) continue;
          allowedFolderIds.add(fId);
          allowedSubjectIds.add(subId);
          if (!subjectsByFolder.has(fId)) subjectsByFolder.set(fId, new Set<string>());
          subjectsByFolder.get(fId)!.add(subId);
        }
      } else {
        for (const fId of currentTeacher.assignedFolderIds || []) {
          if (!fId) continue;
          allowedFolderIds.add(fId);
          if (!subjectsByFolder.has(fId)) subjectsByFolder.set(fId, new Set<string>());
          for (const subId of currentTeacher.subjects || []) {
            if (!subId) continue;
            allowedSubjectIds.add(subId);
            subjectsByFolder.get(fId)!.add(subId);
          }
        }
      }
    }

    return {allowedFolderIds, allowedSubjectIds, subjectsByFolder, homeroomFolderId};
  }, [session.role, currentTeacher]);

  const visibleFolders = useMemo(() => {
    const folders = Array.isArray(snapshot?.classFolders) ? snapshot.classFolders : [];
    if (isAdmin) return folders;
    if (isStudent || !teacherScope) return [];
    return folders.filter((f) => f && teacherScope.allowedFolderIds.has(f.id));
  }, [isAdmin, isStudent, teacherScope, snapshot?.classFolders]);

  const visibleStudents = useMemo(() => {
    const students = Array.isArray(snapshot?.students) ? snapshot.students : [];
    const active = students.filter((s) => s && !s.deletedAt);
    if (isAdmin) return active;
    if (isStudent || !teacherScope) return [];
    return active.filter((s) => teacherScope.allowedFolderIds.has(s.folderId));
  }, [isAdmin, isStudent, teacherScope, snapshot?.students]);

  const visibleSubjects = useMemo(() => {
    const subjects = Array.isArray(snapshot?.subjects) ? snapshot.subjects : [];
    if (isAdmin) return subjects;
    if (isStudent || !teacherScope) return [];
    return subjects.filter((sub) => sub && teacherScope.allowedSubjectIds.has(sub.id));
  }, [isAdmin, isStudent, teacherScope, snapshot?.subjects]);

  const getAllowedSubjectsForFolder = useCallback(
    (folderId: string): Subject[] => {
      const subjects = Array.isArray(snapshot?.subjects) ? snapshot.subjects : [];
      if (isAdmin) return subjects.filter((s) => s && s.status !== 'archived');
      if (isStudent || !teacherScope || !folderId) return [];
      const set = teacherScope.subjectsByFolder.get(folderId);
      if (!set || set.size === 0) return [];
      return subjects.filter((s) => s && s.status !== 'archived' && set.has(s.id));
    },
    [isAdmin, isStudent, teacherScope, snapshot?.subjects],
  );

  const isHomeroomForFolder = useCallback(
    (folderId: string): boolean => {
      if (isAdmin) return true;
      if (isStudent || !teacherScope || !folderId) return false;
      return teacherScope.homeroomFolderId === folderId;
    },
    [isAdmin, isStudent, teacherScope],
  );

  const hasTeacherAssignments = isAdmin || (Boolean(currentTeacher) && visibleFolders.length > 0);

  // Preferences
  const setTheme = useCallback((theme: ThemeMode) => {
    const isSovereignTheme =
      theme === 'sovereign-obsidian-gold' || theme === 'sovereign-cyber-matrix';
    if (isSovereignTheme && sessionRef.current.role !== 'MASTER_ADMIN') {
      return;
    }
    setSnapshot((curr) => ({...curr, settings: {...curr.settings, theme}}));
  }, []);
  const setCalendarDisplayMode = useCallback((mode: CalendarDisplayMode) => {
    setSnapshot((curr) => ({...curr, settings: {...curr.settings, calendarDisplayMode: mode}}));
  }, []);
  const setStudentSortMode = useCallback((mode: SortMode) => {
    setSnapshot((curr) => ({...curr, settings: {...curr.settings, studentSortMode: mode}}));
  }, []);
  const setTeacherSortMode = useCallback((mode: SortMode) => {
    setSnapshot((curr) => ({...curr, settings: {...curr.settings, teacherSortMode: mode}}));
  }, []);

  const updateSettings = useCallback((patch: Partial<SchoolSettings>) => {
    const currRole = sessionRef.current.role;
    const allowed =
      currRole === 'Admin' ||
      (currRole === 'MASTER_ADMIN' &&
        (!sessionRef.current.impersonatingRole ||
          sessionRef.current.impersonatingRole === 'Admin'));
    if (sessionRef.current.isUnlocked && !allowed) {
      showToast('Only Admin accounts can modify school settings.');
      return;
    }
    const prevSettings = snapshotRef.current.settings;
    const nowIso = new Date().toISOString();
    let nextLogoUpdatedAt = patch.logoUpdatedAt ?? prevSettings.logoUpdatedAt;
    let nextCampusUpdatedAt = patch.campusPhotoUpdatedAt ?? prevSettings.campusPhotoUpdatedAt;

    if (patch.media?.schoolLogo && patch.media.schoolLogo !== prevSettings.media.schoolLogo) {
      nextLogoUpdatedAt = nowIso;
      writeCachedSchoolLogo(patch.media.schoolLogo, nextLogoUpdatedAt);
      applyFaviconFromLogo(patch.media.schoolLogo, nextLogoUpdatedAt);
    }

    if (patch.media && 'campusPhoto' in patch.media) {
      const nextCampusVal = (patch.media.campusPhoto || '').trim();
      const prevCampusVal = (prevSettings.media.campusPhoto || '').trim();
      if (nextCampusVal !== prevCampusVal) {
        nextCampusUpdatedAt = nextCampusVal ? nowIso : undefined;
        writeCachedCampusPhoto(nextCampusVal || null, nextCampusUpdatedAt);
        writeCampusPhotoMirror({campusPhotoUpdatedAt: nextCampusUpdatedAt || null});
      }
    }

    const nextScrim =
      patch.campusPhotoScrimOpacity !== undefined
        ? clampScrimOpacity(patch.campusPhotoScrimOpacity)
        : undefined;
    if (
      patch.campusPhotoOnMobile !== undefined ||
      patch.campusPhotoScrimOpacity !== undefined
    ) {
      writeCampusPhotoMirror({
        ...(patch.campusPhotoOnMobile !== undefined
          ? {campusPhotoOnMobile: Boolean(patch.campusPhotoOnMobile)}
          : {}),
        ...(nextScrim !== undefined ? {campusPhotoScrimOpacity: nextScrim} : {}),
      });
    }

    const patchKeys = Object.keys(patch) as Array<keyof SchoolSettings>;
    const hasSyncedChange = patchKeys.some(
      (k) => k !== 'theme' && k !== 'cloudSync',
    );
    const mediaKeysChanged = (
      ['schoolLogo', 'schoolStamp', 'directorStamp', 'directorSignature', 'campusPhoto'] as const
    ).filter(
      (key) =>
        Boolean(patch.media) &&
        key in (patch.media || {}) &&
        (patch.media?.[key] || '').trim() !== (prevSettings.media[key] || '').trim() &&
        typeof patch.media?.[key] === 'string' &&
        (patch.media?.[key] as string).trim().startsWith('data:image/'),
    );

    setSnapshot((curr) => {
      let nextCloudSync = curr.settings.cloudSync;
      if (patch.cloudSync) {
        const merged = {...curr.settings.cloudSync, ...patch.cloudSync};
        nextCloudSync = {
          ...merged,
          endpointUrl: stripTrailingSlash(merged.endpointUrl || ''),
          publicKey: (merged.publicKey || '').trim(),
        };
        saveCloudSyncMirror(nextCloudSync);
        if (
          normalizeEndpoint(nextCloudSync.endpointUrl) !==
            normalizeEndpoint(curr.settings.cloudSync.endpointUrl) ||
          nextCloudSync.publicKey !== curr.settings.cloudSync.publicKey ||
          nextCloudSync.enabled !== curr.settings.cloudSync.enabled
        ) {
          initialCloudPullEndpointRef.current = null;
          postUnlockSyncDoneRef.current = false;
        }
      }
      const nextSettings: SchoolSettings = {
        ...curr.settings,
        ...patch,
        ...(nextScrim !== undefined ? {campusPhotoScrimOpacity: nextScrim} : {}),
        logoUpdatedAt: nextLogoUpdatedAt,
        campusPhotoUpdatedAt: nextCampusUpdatedAt,
        cloudSync: nextCloudSync,
        media: patch.media ? {...curr.settings.media, ...patch.media} : curr.settings.media,
        isPureDemoSeed: hasSyncedChange ? false : curr.settings.isPureDemoSeed,
      };
      let nextOutbox = curr.syncOutbox || [];
      if (hasSyncedChange) {
        const {sanitizedPayload} = stripInlineMediaFromSettings(nextSettings);
        nextOutbox = enqueueOutbox(
          nextOutbox,
          'settings',
          'school-settings',
          'upsert',
          sanitizedPayload,
        );
      }
      for (const mKey of mediaKeysChanged) {
        nextOutbox = enqueueOutbox(
          nextOutbox.filter(
            (item) => !(item.collection === 'settings' && item.recordId === mKey),
          ),
          'media',
          mKey,
          'upsert',
          {assetKey: mKey, updatedAt: nowIso},
        );
      }
      return {
        ...curr,
        settings: nextSettings,
        syncOutbox: nextOutbox,
      };
    });
  }, [showToast]);

  const consumeOfficialDocSerial = useCallback(
    (kind: 'transcript' | 'leaving' | 'both') => {
      const currSettings = snapshotRef.current.settings;
      const transcriptSeq = Math.max(6055, Number(currSettings.nextTranscriptSeq || 6055));
      const leavingSeq = Math.max(1, Number(currSettings.nextLeavingCertSeq || 1));
      const patch: Partial<SchoolSettings> = {};
      if (kind === 'transcript' || kind === 'both') {
        patch.nextTranscriptSeq = transcriptSeq + 1;
      }
      if (kind === 'leaving' || kind === 'both') {
        patch.nextLeavingCertSeq = leavingSeq + 1;
      }
      updateSettings(patch);
      return {transcriptSeq, leavingSeq};
    },
    [updateSettings],
  );

  // Shared classFolders live CRUD
  const addClassFolder = useCallback(
    (params: {grade: number; section: string; stream: StreamType; capacity?: number}): ClassFolder => {
      const sec = params.section.trim().toUpperCase() || 'A';
      const stream: StreamType = params.grade >= 11 ? params.stream : 'General';
      const streamCode =
        stream === 'Natural Science' ? 'NAT' : stream === 'Social Science' ? 'SOC' : '';
      const baseId = streamCode ? `G${params.grade}-${streamCode}-${sec}` : `G${params.grade}-${sec}`;
      const existing = snapshotRef.current.classFolders;
      const id = existing.some((f) => f.id === baseId)
        ? `${baseId}-${Date.now().toString().slice(-3)}`
        : baseId;
      const now = new Date().toISOString();
      const folder: ClassFolder = {
        id,
        grade: params.grade,
        section: sec,
        stream,
        label: formatFolderLabel(params.grade, sec, stream),
        academicYear: snapshotRef.current.settings.academicYear,
        academicYearEc: snapshotRef.current.settings.academicYear,
        capacity: params.capacity || 45,
        updatedAt: now,
      };
      pushUndo(`Add section ${folder.label}`, {classFolders: existing});
      setSnapshot((curr) => ({
        ...curr,
        classFolders: [...curr.classFolders, folder],
        syncOutbox: enqueueOutbox(curr.syncOutbox, 'classFolders', folder.id, 'upsert', folder),
      }));
      showToast(`Added ${folder.label}`);
      return folder;
    },
    [pushUndo, showToast],
  );

  const renameClassFolder = useCallback(
    (folderId: string, label: string, capacity?: number) => {
      const clean = label.trim();
      if (!clean) return;
      const prev = snapshotRef.current.classFolders;
      pushUndo(`Rename section`, {classFolders: prev});
      const now = new Date().toISOString();
      setSnapshot((curr) => {
        let updatedFolder: ClassFolder | undefined;
        const nextFolders = curr.classFolders.map((f) => {
          if (f.id !== folderId) return f;
          updatedFolder = {...f, label: clean, capacity: capacity ?? f.capacity, updatedAt: now};
          return updatedFolder;
        });
        return {
          ...curr,
          classFolders: nextFolders,
          syncOutbox: enqueueOutbox(
            curr.syncOutbox,
            'classFolders',
            folderId,
            'upsert',
            updatedFolder,
          ),
        };
      });
      showToast('Section updated live across all views');
    },
    [pushUndo, showToast],
  );

  const deleteClassFolder = useCallback(
    (folderId: string) => {
      const hasActiveStudents = snapshotRef.current.students.some(
        (s) => !s.deletedAt && s.folderId === folderId && s.registrationStatus === 'Active',
      );
      if (hasActiveStudents) {
        return {
          ok: false,
          message: 'Move or transfer active students out of this section before deleting it.',
        };
      }
      const prev = snapshotRef.current.classFolders;
      pushUndo('Delete section', {classFolders: prev});
      setSnapshot((curr) => ({
        ...curr,
        classFolders: curr.classFolders.filter((f) => f.id !== folderId),
        syncOutbox: enqueueOutbox(curr.syncOutbox, 'classFolders', folderId, 'delete'),
      }));
      showToast('Section removed');
      return {ok: true, message: 'Removed'};
    },
    [pushUndo, showToast],
  );

  const setFolderMonitor = useCallback(
    (folderId: string, studentId: string | undefined) => {
      const now = new Date().toISOString();
      setSnapshot((curr) => {
        let outbox = curr.syncOutbox || [];
        const nextFolders = curr.classFolders.map((f) => {
          if (f.id !== folderId) return f;
          const updated = {...f, monitorStudentId: studentId, updatedAt: now};
          outbox = enqueueOutbox(outbox, 'classFolders', f.id, 'upsert', updated);
          return updated;
        });
        const nextStudents = curr.students.map((s) => {
          if (s.folderId !== folderId) return s;
          const shouldMonitor = s.id === studentId;
          if (Boolean(s.isMonitor) === shouldMonitor) return s;
          const updated = {...s, isMonitor: shouldMonitor, updatedAt: now};
          outbox = enqueueOutbox(outbox, 'students', s.id, 'upsert', updated);
          return updated;
        });
        return {
          ...curr,
          classFolders: nextFolders,
          students: nextStudents,
          syncOutbox: outbox,
        };
      });
      showToast(studentId ? 'Class monitor assigned' : 'Class monitor cleared');
    },
    [showToast],
  );

  const setFolderHomeroom = useCallback(
    (folderId: string, teacherId: string | undefined) => {
      const now = new Date().toISOString();
      setSnapshot((curr) => {
        let outbox = curr.syncOutbox || [];
        const nextFolders = curr.classFolders.map((f) => {
          if (f.id !== folderId) return f;
          const updated = {...f, homeroomTeacherId: teacherId, updatedAt: now};
          outbox = enqueueOutbox(outbox, 'classFolders', f.id, 'upsert', updated);
          return updated;
        });
        const nextTeachers = curr.teachers.map((t) => {
          if (t.id === teacherId) {
            const updated = {...t, homeroomFolderId: folderId, updatedAt: now};
            outbox = enqueueOutbox(outbox, 'teachers', t.id, 'upsert', updated);
            return updated;
          }
          if (t.homeroomFolderId === folderId) {
            const updated = {...t, homeroomFolderId: undefined, updatedAt: now};
            outbox = enqueueOutbox(outbox, 'teachers', t.id, 'upsert', updated);
            return updated;
          }
          return t;
        });
        return {
          ...curr,
          classFolders: nextFolders,
          teachers: nextTeachers,
          syncOutbox: outbox,
        };
      });
      showToast(teacherId ? 'Homeroom teacher assigned' : 'Homeroom teacher cleared');
    },
    [showToast],
  );

  // People CRUD with canonical ID Resolver + Normalization + Reference Relinking
  const upsertStudent = useCallback(
    (
      input: Omit<StudentRecord, 'id' | 'updatedAt' | 'deviceId'> & {id?: string},
    ): StudentRecord => {
      if (!isAdmin && !canEnrollStudents) {
        const msg =
          'Permission required: ask an Administrator to enable student enrollment on your account.';
        showToast(msg);
        throw new Error(msg);
      }
      const currSnap = snapshotRef.current;
      const now = new Date().toISOString();
      const prevStudents = currSnap.students;
      const allIds = collectAllPersonIds(currSnap, 'Student');
      const finalId = input.id
        ? input.id
        : resolvePersonId('Student', currSnap.settings.academicYear, allIds);
      const existingStudent = prevStudents.find((s) => s.id === finalId);
      const shouldRevoke =
        input.registrationStatus === 'Transferred' ||
        input.registrationStatus === 'Withdrawn';
      const nextCardStatus = shouldRevoke ? 'Revoked' : input.cardStatus;
      const prevVersion = Math.max(1, existingStudent?.cardVersion ?? 1);
      const reissueBumped =
        Boolean(existingStudent) &&
        Boolean(input.cardIssuedAt && input.cardIssuedAt !== existingStudent?.cardIssuedAt);
      const nextCardVersion = Math.max(
        1,
        input.cardVersion ?? (reissueBumped ? prevVersion + 1 : prevVersion),
      );

      const cleanOebStuCode = (input.oebStuCode || '').trim();
      if (cleanOebStuCode) {
        if (!isValidOebStuCode(cleanOebStuCode)) {
          const msg =
            'OEB Student ID (STU Number) must contain strictly 4 to 20 digits with no letters or STU- prefix.';
          showToast(msg);
          throw new Error(msg);
        }
        const dup = findDuplicateOebStuCode(prevStudents, cleanOebStuCode, finalId);
        if (dup) {
          const msg = `OEB Student ID ${cleanOebStuCode} is already assigned to ${dup.fullName} (${dup.id}).`;
          showToast(msg);
          throw new Error(msg);
        }
      }

      const cleanGrade8Code = (input.grade8AdmissionCode || '').trim();
      if (cleanGrade8Code && !isValidGrade8AdmissionCode(cleanGrade8Code)) {
        const msg = 'Grade 8 Admission Code must be exactly 7 digits.';
        showToast(msg);
        throw new Error(msg);
      }

      const cleanEmergencyName = (
        input.emergencyContactName ||
        input.guardianName ||
        ''
      ).trim();
      const cleanEmergencyNumber = normalizePhone(
        input.emergencyContactNumber || input.emergencyPhone || '',
      );

      const saved: StudentRecord = {
        ...input,
        id: finalId,
        oebStuCode: cleanOebStuCode || undefined,
        grade8AdmissionCode: cleanGrade8Code || undefined,
        cardStatus: nextCardStatus,
        cardVersion: nextCardVersion,
        phone: normalizePhone(input.phone),
        emergencyContactName: cleanEmergencyName,
        emergencyContactNumber: cleanEmergencyNumber,
        emergencyPhone: cleanEmergencyNumber,
        fin: normalizeFin(input.fin),
        fan: normalizeFan(input.fan),
        createdAt: input.createdAt || now,
        updatedAt: now,
        deviceId: deviceIdRef.current,
      };
      delete (saved as {guardianName?: string}).guardianName;

      pushUndo(
        input.id ? `Update student ${saved.fullName}` : `Enroll student ${saved.fullName}`,
        {students: prevStudents},
      );

      setSnapshot((curr) => {
        const exists = curr.students.some((s) => s.id === saved.id);
        const students = exists
          ? curr.students.map((s) => (s.id === saved.id ? saved : s))
          : [...curr.students, saved];
        const maxNum = Math.max(
          curr.settings.nextStudentSeq,
          (parseInt(saved.id.split('-').pop() || '0', 10) || 0) + 1,
        );
        return {
          ...curr,
          students,
          syncOutbox: enqueueOutbox(curr.syncOutbox, 'students', saved.id, 'upsert', saved),
          settings: {...curr.settings, nextStudentSeq: maxNum, isPureDemoSeed: false},
        };
      });
      return saved;
    },
    [canEnrollStudents, isAdmin, pushUndo, showToast],
  );

  const bulkUpsertStudents = useCallback(
    (rows: Array<Partial<StudentRecord> & {fullName: string}>, defaultFolderId: string) => {
      if (!isAdmin && !canEnrollStudents) {
        showToast(
          'Permission required: ask an Administrator to enable student enrollment on your account.',
        );
        return {added: 0, updated: 0, affectedIds: []};
      }
      const prevStudents = snapshotRef.current.students;
      let workingSnap = snapshotRef.current;
      let workingList = [...workingSnap.students];
      let added = 0;
      let updated = 0;
      let skipped = 0;
      const warnings: string[] = [];
      const affectedIds: string[] = [];

      rows.forEach((row) => {
        if (!row.fullName?.trim()) return;
        const cleanOeb = (row.oebStuCode || '').trim();
        if (cleanOeb) {
          if (!isValidOebStuCode(cleanOeb)) {
            skipped++;
            warnings.push(
              `${row.fullName}: invalid OEB Student ID "${cleanOeb}" (digits only, 4–20 digits)`,
            );
            return;
          }
          const dup = findDuplicateOebStuCode(workingList, cleanOeb, row.id);
          if (dup) {
            const isSameRecordByName =
              !row.id &&
              dup.fullName.trim().toLowerCase() === row.fullName.trim().toLowerCase();
            if (!isSameRecordByName) {
              skipped++;
              warnings.push(
                `${row.fullName}: OEB Student ID ${cleanOeb} already belongs to ${dup.fullName} (${dup.id})`,
              );
              return;
            }
          }
        }
        const cleanG8 = (row.grade8AdmissionCode || '').trim();
        if (cleanG8 && !isValidGrade8AdmissionCode(cleanG8)) {
          skipped++;
          warnings.push(
            `${row.fullName}: invalid Grade 8 Admission Code "${cleanG8}" (exact 7 digits required)`,
          );
          return;
        }
        const res = deduplicatingUpsertStudent(
          workingList,
          {
            ...row,
            oebStuCode: cleanOeb || undefined,
            grade8AdmissionCode: cleanG8 || undefined,
          },
          workingSnap.settings.academicYear,
          deviceIdRef.current,
          defaultFolderId,
        );
        workingList = res.list;
        affectedIds.push(res.record.id);
        if (res.matched) {
          updated++;
          if (res.oldId) {
            workingSnap = relinkPersonReferences(
              {...workingSnap, students: workingList},
              res.oldId,
              res.record.id,
              'Student',
            );
            workingList = workingSnap.students;
          }
        } else {
          added++;
        }
      });

      if (added + updated > 0) {
        pushUndo(`Import ${added + updated} student(s)`, {students: prevStudents});
        const affectedIdSet = new Set(affectedIds);
        setSnapshot((curr) => {
          const merged = {...curr, ...workingSnap, students: workingList};
          let nextOutbox = curr.syncOutbox || [];
          workingList.forEach((st) => {
            if (affectedIdSet.has(st.id)) {
              nextOutbox = enqueueOutbox(nextOutbox, 'students', st.id, 'upsert', st);
            }
          });
          const maxNum = workingList.reduce((m, s) => {
            const n = parseInt(s.id.split('-').pop() || '0', 10) || 0;
            return Math.max(m, n);
          }, curr.settings.nextStudentSeq - 1);
          return {
            ...merged,
            syncOutbox: nextOutbox,
            settings: {...merged.settings, nextStudentSeq: maxNum + 1, isPureDemoSeed: false},
          };
        });
      }
      if (skipped > 0) {
        showToast(
          `Imported: ${added} added, ${updated} updated, ${skipped} blocked (${warnings[0]})`,
        );
      } else {
        showToast(`Imported: ${added} added, ${updated} merged/updated`);
      }
      return {added, updated, affectedIds};
    },
    [canEnrollStudents, isAdmin, pushUndo, showToast],
  );

  const deleteStudent = useCallback(
    (studentId: string) => {
      if (!isAdmin) {
        showToast('Only Admin accounts can delete student records.');
        return;
      }
      const prevStudents = snapshotRef.current.students;
      const target = prevStudents.find((s) => s.id === studentId);
      if (!target) return;
      pushUndo(`Delete ${target.fullName}`, {students: prevStudents});
      const nowMs = Date.now();
      const now = new Date(nowMs).toISOString();
      const purgeAt = new Date(nowMs + 7 * 24 * 60 * 60 * 1000).toISOString();
      const deletedRecord: StudentRecord = {
        ...target,
        deletedAt: now,
        purgeAt,
        updatedAt: now,
        deviceId: deviceIdRef.current,
      };
      setSnapshot((curr) => ({
        ...curr,
        students: curr.students.map((s) => (s.id === studentId ? deletedRecord : s)),
        syncOutbox: enqueueOutbox(curr.syncOutbox, 'students', studentId, 'delete', deletedRecord),
      }));
      showToast(`Moved ${target.fullName} to Recycle Bin (7 days)`);
    },
    [isAdmin, pushUndo, showToast],
  );

  const upsertTeacher = useCallback(
    (
      input: Omit<TeacherRecord, 'id' | 'updatedAt' | 'deviceId'> & {id?: string},
    ): TeacherRecord => {
      const currSnap = snapshotRef.current;
      const now = new Date().toISOString();
      const prevTeachers = currSnap.teachers;
      const allIds = collectAllPersonIds(currSnap, 'Teacher');
      const finalId = input.id
        ? input.id
        : resolvePersonId('Teacher', currSnap.settings.academicYear, allIds);
      const existingTeacher = prevTeachers.find((t) => t.id === finalId);
      const shouldRevoke =
        input.registrationStatus === 'Transferred' || input.registrationStatus === 'Withdrawn';
      const nextCardStatus = shouldRevoke ? 'Revoked' : input.cardStatus;
      const prevVersion = Math.max(1, existingTeacher?.cardVersion ?? 1);
      const reissueBumped =
        Boolean(existingTeacher) &&
        Boolean(input.cardIssuedAt && input.cardIssuedAt !== existingTeacher?.cardIssuedAt);
      const nextCardVersion = Math.max(
        1,
        input.cardVersion ?? (reissueBumped ? prevVersion + 1 : prevVersion),
      );

      const saved: TeacherRecord = {
        ...input,
        id: finalId,
        cardStatus: nextCardStatus,
        cardVersion: nextCardVersion,
        phone: normalizePhone(input.phone),
        emergencyPhone: normalizePhone(input.emergencyPhone),
        createdAt: input.createdAt || now,
        updatedAt: now,
        deviceId: deviceIdRef.current,
      };
      pushUndo(
        input.id ? `Update teacher ${saved.fullName}` : `Add teacher ${saved.fullName}`,
        {teachers: prevTeachers},
      );
      setSnapshot((curr) => {
        const exists = curr.teachers.some((t) => t.id === saved.id);
        const teachers = exists
          ? curr.teachers.map((t) => (t.id === saved.id ? saved : t))
          : [...curr.teachers, saved];
        const maxNum = Math.max(
          curr.settings.nextTeacherSeq,
          (parseInt(saved.id.split('-').pop() || '0', 10) || 0) + 1,
        );
        return {
          ...curr,
          teachers,
          syncOutbox: enqueueOutbox(curr.syncOutbox, 'teachers', saved.id, 'upsert', saved),
          settings: {...curr.settings, nextTeacherSeq: maxNum, isPureDemoSeed: false},
        };
      });
      return saved;
    },
    [pushUndo],
  );

  const bulkUpsertTeachers = useCallback(
    (rows: Array<Partial<TeacherRecord> & {fullName: string}>) => {
      const prevTeachers = snapshotRef.current.teachers;
      let workingList = [...prevTeachers];
      let added = 0;
      let updated = 0;
      const affectedTeacherIds = new Set<string>();
      rows.forEach((row) => {
        if (!row.fullName?.trim()) return;
        const res = deduplicatingUpsertTeacher(
          workingList,
          row,
          snapshotRef.current.settings.academicYear,
          deviceIdRef.current,
        );
        workingList = res.list;
        affectedTeacherIds.add(res.record.id);
        if (res.matched) updated++;
        else added++;
      });
      pushUndo(`Import ${added + updated} teacher(s)`, {teachers: prevTeachers});
      setSnapshot((curr) => {
        let nextOutbox = curr.syncOutbox || [];
        workingList.forEach((tc) => {
          if (affectedTeacherIds.has(tc.id)) {
            nextOutbox = enqueueOutbox(nextOutbox, 'teachers', tc.id, 'upsert', tc);
          }
        });
        const maxNum = workingList.reduce((m, t) => {
          const n = parseInt(t.id.split('-').pop() || '0', 10) || 0;
          return Math.max(m, n);
        }, curr.settings.nextTeacherSeq - 1);
        return {
          ...curr,
          teachers: workingList,
          syncOutbox: nextOutbox,
          settings: {...curr.settings, nextTeacherSeq: maxNum + 1, isPureDemoSeed: false},
        };
      });
      showToast(`Teachers imported: ${added} added, ${updated} merged`);
      return {added, updated};
    },
    [pushUndo, showToast],
  );

  const deleteTeacher = useCallback(
    (teacherId: string) => {
      if (!isAdmin) return;
      const prev = snapshotRef.current.teachers;
      const target = prev.find((t) => t.id === teacherId);
      if (!target) return;
      pushUndo(`Remove teacher ${target.fullName}`, {teachers: prev});
      const nowMs = Date.now();
      const now = new Date(nowMs).toISOString();
      const purgeAt = new Date(nowMs + 7 * 24 * 60 * 60 * 1000).toISOString();
      const deletedRecord: TeacherRecord = {
        ...target,
        deletedAt: now,
        purgeAt,
        updatedAt: now,
        deviceId: deviceIdRef.current,
      };
      setSnapshot((curr) => ({
        ...curr,
        teachers: curr.teachers.map((t) => (t.id === teacherId ? deletedRecord : t)),
        syncOutbox: enqueueOutbox(curr.syncOutbox, 'teachers', teacherId, 'delete', deletedRecord),
      }));
      showToast(`Moved ${target.fullName} to Recycle Bin (7 days)`);
    },
    [isAdmin, pushUndo, showToast],
  );

  const applyApprovedStudentFromCloud = useCallback((student: StudentRecord) => {
    if (!student?.id) return;
    setSnapshot((curr) => {
      const exists = curr.students.some((s) => s.id === student.id);
      const students = exists
        ? curr.students.map((s) =>
            s.id === student.id
              ? {
                  ...s,
                  ...student,
                  oebStuCode: student.oebStuCode || s.oebStuCode,
                  grade8AdmissionCode: student.grade8AdmissionCode || s.grade8AdmissionCode,
                  ministryCardR2Key: student.ministryCardR2Key || s.ministryCardR2Key,
                  portraitR2Key: student.portraitR2Key || s.portraitR2Key,
                  transcriptR2Key: student.transcriptR2Key || s.transcriptR2Key,
                  receiptR2Key: student.receiptR2Key || s.receiptR2Key,
                  previousSchool: student.previousSchool || s.previousSchool,
                  lastGrade: student.lastGrade || s.lastGrade,
                  originAddress: student.originAddress || s.originAddress,
                  deletedAt: undefined,
                  purgeAt: undefined,
                }
              : s,
          )
        : [...curr.students, {...student, deletedAt: undefined, purgeAt: undefined}];
      const maxNum = Math.max(
        curr.settings.nextStudentSeq,
        (parseInt(student.id.split('-').pop() || '0', 10) || 0) + 1,
      );
      return {
        ...curr,
        students,
        syncOutbox: curr.syncOutbox.filter(
          (i) => !(i.collection === 'students' && i.recordId === student.id),
        ),
        settings: {...curr.settings, nextStudentSeq: maxNum, isPureDemoSeed: false},
      };
    });
  }, []);

  const mergeStudentProfiles = useCallback(
    (
      primaryId: string,
      duplicateId: string,
    ): {ok: boolean; message: string; merged?: StudentRecord} => {
      if (!isAdmin) {
        const msg = 'Only Admin accounts can merge student profiles.';
        showToast(msg);
        return {ok: false, message: msg};
      }
      if (!primaryId || !duplicateId || primaryId === duplicateId) {
        const msg = 'Select two different student profiles to merge.';
        showToast(msg);
        return {ok: false, message: msg};
      }
      const currSnap = snapshotRef.current;
      const primary = currSnap.students.find((s) => s.id === primaryId && !s.deletedAt);
      const duplicate = currSnap.students.find((s) => s.id === duplicateId && !s.deletedAt);
      if (!primary || !duplicate) {
        const msg = 'Both student profiles must be active to merge.';
        showToast(msg);
        return {ok: false, message: msg};
      }

      const nowMs = Date.now();
      const now = new Date(nowMs).toISOString();
      const purgeAt = new Date(nowMs + 7 * 24 * 60 * 60 * 1000).toISOString();
      const mergedYearHistory =
        duplicate.schoolYearHistory || primary.schoolYearHistory
          ? {
              ...(duplicate.schoolYearHistory || {}),
              ...(primary.schoolYearHistory || {}),
            }
          : undefined;
      const mergedEnrollmentHistory = [
        ...(primary.onlineEnrollmentHistory || []),
        ...(duplicate.onlineEnrollmentHistory || []).filter(
          (dh) =>
            !(primary.onlineEnrollmentHistory || []).some(
              (ph) => ph.applicationCode === dh.applicationCode,
            ),
        ),
      ];
      const mergedRecord: StudentRecord = {
        ...primary,
        oebStuCode: primary.oebStuCode || duplicate.oebStuCode,
        grade8AdmissionCode: primary.grade8AdmissionCode || duplicate.grade8AdmissionCode,
        fin: primary.fin || duplicate.fin,
        fan: primary.fan || duplicate.fan,
        motherName: primary.motherName || duplicate.motherName,
        phone: primary.phone || duplicate.phone,
        emergencyContactName: primary.emergencyContactName || duplicate.emergencyContactName,
        emergencyContactNumber:
          primary.emergencyContactNumber || duplicate.emergencyContactNumber,
        emergencyPhone: primary.emergencyPhone || duplicate.emergencyPhone,
        address: primary.address || duplicate.address,
        addressParts: primary.addressParts || duplicate.addressParts,
        emergencyAddress: primary.emergencyAddress || duplicate.emergencyAddress,
        identityPhotoRaw: primary.identityPhotoRaw || duplicate.identityPhotoRaw,
        identityPhotoStamped: primary.identityPhotoStamped || duplicate.identityPhotoStamped,
        portraitR2Key: primary.portraitR2Key || duplicate.portraitR2Key,
        transcriptR2Key: primary.transcriptR2Key || duplicate.transcriptR2Key,
        ministryCardR2Key: primary.ministryCardR2Key || duplicate.ministryCardR2Key,
        receiptR2Key: primary.receiptR2Key || duplicate.receiptR2Key,
        previousSchool: primary.previousSchool || duplicate.previousSchool,
        lastGrade: primary.lastGrade || duplicate.lastGrade,
        originAddress: primary.originAddress || duplicate.originAddress,
        origin: primary.origin || duplicate.origin,
        schoolYearHistory: mergedYearHistory,
        onlineEnrollmentHistory:
          mergedEnrollmentHistory.length > 0
            ? mergedEnrollmentHistory
            : primary.onlineEnrollmentHistory,
        updatedAt: now,
        deviceId: deviceIdRef.current,
      };
      const archivedDuplicate: StudentRecord = {
        ...duplicate,
        deletedAt: now,
        purgeAt,
        updatedAt: now,
        deviceId: deviceIdRef.current,
      };

      pushUndo(`Merge ${duplicate.id} into ${primary.id}`, {students: currSnap.students});
      setSnapshot((curr) => {
        const relinked = relinkPersonReferences(
          {
            ...curr,
            students: curr.students.map((s) => {
              if (s.id === primary.id) return mergedRecord;
              if (s.id === duplicate.id) return archivedDuplicate;
              return s;
            }),
          },
          duplicate.id,
          primary.id,
          'Student',
        );
        let nextOutbox = enqueueOutbox(
          relinked.syncOutbox,
          'students',
          mergedRecord.id,
          'upsert',
          mergedRecord,
        );
        nextOutbox = enqueueOutbox(
          nextOutbox,
          'students',
          archivedDuplicate.id,
          'delete',
          archivedDuplicate,
        );
        return {
          ...relinked,
          syncOutbox: nextOutbox,
        };
      });
      const msg = `Merged ${duplicate.fullName} (${duplicate.id}) into ${primary.fullName} (${primary.id}).`;
      showToast(msg);
      return {ok: true, message: msg, merged: mergedRecord};
    },
    [isAdmin, pushUndo, showToast],
  );

  const restoreFromRecycleBin = useCallback(
    async (
      collection: 'students' | 'teachers',
      recordId: string,
    ): Promise<{ok: boolean; message: string}> => {
      if (!isAdmin) {
        return {ok: false, message: 'Only Admin accounts can restore Recycle Bin items.'};
      }
      const now = new Date().toISOString();
      let remoteSynced = false;
      const cloudCfg = snapshotRef.current.settings.cloudSync;
      if (navigator.onLine && cloudCfg.enabled && normalizeEndpoint(cloudCfg.endpointUrl)) {
        const remote = await restoreRemoteRecycleBinItem(
          cloudCfg,
          deviceIdRef.current,
          collection,
          recordId,
        );
        if (remote.ok) {
          remoteSynced = true;
        }
      }

      setSnapshot((curr) => {
        if (collection === 'students') {
          const target = curr.students.find((s) => s.id === recordId);
          const restored = target
            ? {...target, deletedAt: undefined, purgeAt: undefined, updatedAt: now, deviceId: deviceIdRef.current}
            : null;
          return {
            ...curr,
            students: restored
              ? curr.students.map((s) => (s.id === recordId ? restored : s))
              : curr.students,
            syncOutbox:
              !remoteSynced && restored
                ? enqueueOutbox(curr.syncOutbox, 'students', recordId, 'upsert', restored)
                : curr.syncOutbox.filter(
                    (i) => !(i.collection === 'students' && i.recordId === recordId),
                  ),
          };
        }
        const target = curr.teachers.find((t) => t.id === recordId);
        const restored = target
          ? {...target, deletedAt: undefined, purgeAt: undefined, updatedAt: now, deviceId: deviceIdRef.current}
          : null;
        return {
          ...curr,
          teachers: restored
            ? curr.teachers.map((t) => (t.id === recordId ? restored : t))
            : curr.teachers,
          syncOutbox:
            !remoteSynced && restored
              ? enqueueOutbox(curr.syncOutbox, 'teachers', recordId, 'upsert', restored)
              : curr.syncOutbox.filter(
                  (i) => !(i.collection === 'teachers' && i.recordId === recordId),
                ),
        };
      });
      await flushSaveNow();
      const msg = remoteSynced
        ? 'Restored locally and in cloud.'
        : 'Restored locally (queued for sync).';
      showToast(msg);
      return {ok: true, message: msg};
    },
    [flushSaveNow, isAdmin, showToast],
  );

  const permanentlyDeleteFromRecycleBin = useCallback(
    async (
      collection: 'students' | 'teachers',
      recordId: string,
    ): Promise<{ok: boolean; message: string}> => {
      if (!isAdmin) {
        return {ok: false, message: 'Only Admin accounts can permanently delete records.'};
      }
      const cloudCfg = snapshotRef.current.settings.cloudSync;
      if (navigator.onLine && cloudCfg.enabled && normalizeEndpoint(cloudCfg.endpointUrl)) {
        const res = await purgeRemoteRecycleBinItem(
          cloudCfg,
          deviceIdRef.current,
          collection,
          recordId,
        );
        if (!res.ok) {
          return {ok: false, message: res.error || 'Cloud permanent delete failed.'};
        }
      }
      setSnapshot((curr) => ({
        ...curr,
        students:
          collection === 'students'
            ? curr.students.filter((s) => s.id !== recordId)
            : curr.students,
        teachers:
          collection === 'teachers'
            ? curr.teachers.filter((t) => t.id !== recordId)
            : curr.teachers,
        credentials: curr.credentials.filter((c) =>
          collection === 'students'
            ? c.studentId !== recordId
            : c.teacherId !== recordId,
        ),
        syncOutbox: curr.syncOutbox.filter(
          (i) => !(i.collection === collection && i.recordId === recordId),
        ),
      }));
      await flushSaveNow();
      showToast('Permanently deleted record and linked credentials.');
      return {ok: true, message: 'Permanently deleted record.'};
    },
    [flushSaveNow, isAdmin, showToast],
  );

  const logAudit = useCallback((action: string, detail: string) => {
    const entry: AuditLogEntry = {
      id: `AUD-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      timestamp: new Date().toISOString(),
      actor: sessionRef.current.displayName || sessionRef.current.username || 'System',
      action,
      detail,
    };
    setSnapshot((curr) => ({
      ...curr,
      auditLogs: [entry, ...(curr.auditLogs || [])].slice(0, 120),
    }));
  }, []);

  // Subject CRUD, Presets & Assignment Matrix
  const upsertSubject = useCallback(
    (input: Omit<Subject, 'updatedAt'> & {id?: string}): Subject => {
      const now = new Date().toISOString();
      const cleanCode = stripSubjectCodeSuffix(input.code || '') || input.code.trim().toUpperCase();
      const rawId = (input.id || cleanCode || `SUB-${Date.now()}`).toUpperCase().replace(/[^A-Z0-9-]/g, '');
      const id = stripSubjectCodeSuffix(rawId) || rawId;
      const saved: Subject = {
        ...input,
        id,
        subjectId: id,
        code: cleanCode,
        status: input.status || 'active',
        createdAt: input.createdAt || now,
        updatedAt: now,
      };
      setSnapshot((curr) => {
        const exists = curr.subjects.some((s) => s.id === id);
        const subjects = exists
          ? curr.subjects.map((s) => (s.id === id ? saved : s))
          : [...curr.subjects, saved];
        return {
          ...curr,
          subjects,
          syncOutbox: enqueueOutbox(curr.syncOutbox, 'subjects', id, 'upsert', saved),
        };
      });
      logAudit('Subject Saved', `${saved.name} (${saved.id})`);
      showToast(`Saved subject: ${saved.name}`);
      return saved;
    },
    [logAudit, showToast],
  );

  const archiveSubject = useCallback(
    (subjectId: string, archived: boolean) => {
      const now = new Date().toISOString();
      setSnapshot((curr) => ({
        ...curr,
        subjects: curr.subjects.map((s) =>
          s.id === subjectId ? {...s, status: archived ? 'archived' : 'active', updatedAt: now} : s,
        ),
        syncOutbox: enqueueOutbox(curr.syncOutbox, 'subjects', subjectId, 'upsert'),
      }));
      logAudit(archived ? 'Subject Archived' : 'Subject Restored', subjectId);
      showToast(archived ? 'Subject archived (marks/transcripts preserved)' : 'Subject restored');
    },
    [logAudit, showToast],
  );

  const deleteSubject = useCallback(
    (subjectId: string): {ok: boolean; hasMarks?: boolean; message: string} => {
      if (!isAdmin) {
        const msg = 'Only Admin accounts can delete subjects.';
        showToast(msg);
        return {ok: false, message: msg};
      }
      const target = snapshotRef.current.subjects.find((s) => s.id === subjectId);
      if (!target) {
        return {ok: false, message: 'Subject not found.'};
      }
      const hasMarks = snapshotRef.current.marks.some(
        (m) => m.subjectId === subjectId && !m.deletedAt,
      );
      if (hasMarks) {
        const msg = `${target.name} has recorded marks and cannot be deleted. Archive it instead to preserve student transcripts.`;
        showToast(msg);
        return {ok: false, hasMarks: true, message: msg};
      }
      const now = new Date().toISOString();
      pushUndo(`Delete subject ${target.name}`, {
        subjects: snapshotRef.current.subjects,
      });
      setSnapshot((curr) => ({
        ...curr,
        subjects: curr.subjects.filter((s) => s.id !== subjectId),
        syncOutbox: enqueueOutbox(curr.syncOutbox, 'subjects', subjectId, 'delete', {
          ...target,
          deletedAt: now,
          updatedAt: now,
        }),
      }));
      logAudit('Subject Deleted', `${target.name} (${target.id})`);
      const msg = `Deleted subject: ${target.name}`;
      showToast(msg);
      return {ok: true, message: msg};
    },
    [isAdmin, logAudit, pushUndo, showToast],
  );

  const applySubjectPreset = useCallback(
    (key: CurriculumGroup) => {
      const now = new Date().toISOString();
      const presetSubjects = getPresetSubjectsForGroup(key, now);
      let updatedCount = 0;

      setSnapshot((curr) => {
        let subjects = [...curr.subjects];
        let outbox = curr.syncOutbox || [];

        presetSubjects.forEach((ps) => {
          const canonName = canonicalizeSubjectName(ps.name);
          const existing = subjects.find(
            (s) =>
              s.id === ps.id ||
              canonicalizeSubjectName(s.name) === canonName ||
              inferCanonicalSubjectMeta(s).canonicalId === ps.id,
          );

          if (existing) {
            const prevGroups = inferCurriculumGroups(existing);
            const unionGroups = Array.from(new Set([...prevGroups, key]));
            const unionScopes = curriculumGroupsToScopes(unionGroups);
            const {grades, stream} = deriveGradesAndStreamFromGroups(unionGroups);
            const nextSub: Subject = {
              ...existing,
              curriculumGroups: unionGroups,
              applicableScopes: unionScopes,
              grades,
              stream,
              periodsPerWeekByGroup: {
                ...(existing.periodsPerWeekByGroup || {}),
                [key]:
                  existing.periodsPerWeekByGroup?.[key] ??
                  ps.periodsPerWeekByGroup?.[key] ??
                  ps.weeklyPeriods,
              },
              status: 'active',
              updatedAt: now,
            };
            subjects = subjects.map((s) => (s.id === existing.id ? nextSub : s));
            outbox = enqueueOutbox(outbox, 'subjects', nextSub.id, 'upsert', nextSub);
            updatedCount++;
          } else {
            const created: Subject = {
              ...ps,
              subjectId: ps.id,
              includedSectionIds: [],
              excludedSectionIds: [],
              createdAt: now,
              updatedAt: now,
            };
            subjects.push(created);
            outbox = enqueueOutbox(outbox, 'subjects', created.id, 'upsert', created);
            updatedCount++;
          }
        });

        return {
          ...curr,
          subjects,
          syncOutbox: outbox,
        };
      });

      logAudit('Preset Applied', `${key} (idempotent shared group sync)`);
      showToast(`Synced ${key} canonical preset (${updatedCount} subject(s))`);
      return {added: updatedCount};
    },
    [logAudit, showToast],
  );

  const toggleSubjectSectionScope = useCallback(
    (
      subjectId: string,
      opts: {
        mode: 'remove-group' | 'exclude-section' | 'include-section' | 'restore-group';
        group?: CurriculumGroup;
        folderId?: string;
      },
    ) => {
      const now = new Date().toISOString();
      setSnapshot((curr) => {
        const target = curr.subjects.find((s) => s.id === subjectId);
        if (!target) return curr;

        let groups = [...(target.curriculumGroups || inferCurriculumGroups(target))];
        let included = [...(target.includedSectionIds || [])];
        let excluded = [...(target.excludedSectionIds || [])];

        if (opts.mode === 'remove-group' && opts.group) {
          groups = groups.filter((g) => g !== opts.group);
          const groupFolderIds = new Set(
            curr.classFolders
              .filter((f) => {
                if (opts.group === 'G9_10') return f.grade <= 10;
                if (opts.group === 'G11_12_SOCIAL') return f.grade >= 11 && f.stream === 'Social Science';
                return f.grade >= 11 && f.stream !== 'Social Science';
              })
              .map((f) => f.id),
          );
          included = included.filter((fid) => !groupFolderIds.has(fid));
        } else if (opts.mode === 'restore-group' && opts.group) {
          if (!groups.includes(opts.group)) groups.push(opts.group);
        } else if (opts.mode === 'exclude-section' && opts.folderId) {
          if (!excluded.includes(opts.folderId)) excluded.push(opts.folderId);
          included = included.filter((fid) => fid !== opts.folderId);
        } else if (opts.mode === 'include-section' && opts.folderId) {
          if (!included.includes(opts.folderId)) included.push(opts.folderId);
          excluded = excluded.filter((fid) => fid !== opts.folderId);
        }

        const scopes = curriculumGroupsToScopes(groups);
        const {grades, stream} = deriveGradesAndStreamFromGroups(groups);
        const nextSub: Subject = {
          ...target,
          curriculumGroups: groups,
          applicableScopes: scopes,
          grades,
          stream,
          includedSectionIds: Array.from(new Set(included)),
          excludedSectionIds: Array.from(new Set(excluded)),
          updatedAt: now,
        };

        return {
          ...curr,
          subjects: curr.subjects.map((s) => (s.id === subjectId ? nextSub : s)),
          syncOutbox: enqueueOutbox(curr.syncOutbox, 'subjects', subjectId, 'upsert', nextSub),
        };
      });
      logAudit('Subject Scope Updated', `${subjectId}: ${opts.mode}`);
      showToast('Updated curriculum scope');
    },
    [logAudit, showToast],
  );

  const assignTeacherToSubjectSection = useCallback(
    (subjectId: string, folderId: string, teacherId: string) => {
      const now = new Date().toISOString();
      const pairKey = `${subjectId}::${folderId}`;
      setSnapshot((curr) => {
        let outbox = curr.syncOutbox || [];
        const nextTeachers = curr.teachers.map((t) => {
          const prevPairs = Array.isArray(t.subjectSectionPairs) ? t.subjectSectionPairs : [];
          const hasPair = prevPairs.includes(pairKey);

          if (teacherId && t.id === teacherId) {
            const nextPairs = Array.from(new Set([...prevPairs, pairKey]));
            const nextTeacher: TeacherRecord = {
              ...t,
              subjects: Array.from(new Set([...t.subjects, subjectId])),
              assignedFolderIds: Array.from(new Set([...t.assignedFolderIds, folderId])),
              subjectSectionPairs: nextPairs,
              updatedAt: now,
            };
            outbox = enqueueOutbox(outbox, 'teachers', t.id, 'upsert', nextTeacher);
            return nextTeacher;
          }

          if (hasPair) {
            const nextPairs = prevPairs.filter((p) => p !== pairKey);
            const stillTeachesSubject = nextPairs.some((p) => p.startsWith(`${subjectId}::`));
            const stillInFolder = nextPairs.some((p) => p.endsWith(`::${folderId}`));
            const nextTeacher: TeacherRecord = {
              ...t,
              subjectSectionPairs: nextPairs,
              subjects: stillTeachesSubject ? t.subjects : t.subjects.filter((s) => s !== subjectId),
              assignedFolderIds: stillInFolder
                ? t.assignedFolderIds
                : t.assignedFolderIds.filter((f) => f !== folderId),
              updatedAt: now,
            };
            outbox = enqueueOutbox(outbox, 'teachers', t.id, 'upsert', nextTeacher);
            return nextTeacher;
          }

          return t;
        });

        return {
          ...curr,
          teachers: nextTeachers,
          syncOutbox: outbox,
        };
      });
      logAudit('Teacher Assigned', `${subjectId} @ ${folderId} -> ${teacherId || 'Unassigned'}`);
      showToast(teacherId ? 'Updated subject-section assignment' : 'Cleared section teacher assignment');
    },
    [logAudit, showToast],
  );

  const bulkUpsertSubjects = useCallback(
    (rows: Subject[]) => {
      let added = 0;
      let updated = 0;
      setSnapshot((curr) => {
        const map = new Map<string, Subject>();
        curr.subjects.forEach((s) => map.set(s.id, s));
        let outbox = curr.syncOutbox || [];
        rows.forEach((r) => {
          if (map.has(r.id)) updated++;
          else added++;
          map.set(r.id, r);
          outbox = enqueueOutbox(outbox, 'subjects', r.id, 'upsert', r);
        });
        return {...curr, subjects: Array.from(map.values()), syncOutbox: outbox};
      });
      showToast(`Subjects imported: ${added} added, ${updated} updated`);
      return {added, updated};
    },
    [showToast],
  );

  // Marks, Attendance, Timetable, Director Logs
  const saveMarksBatch = useCallback(
    (records: MarkRecord[]) => {
      if (records.length === 0) return;
      pushUndo(`Save ${records.length} mark record(s)`, {marks: snapshotRef.current.marks});
      setSnapshot((curr) => {
        const map = new Map<string, MarkRecord>();
        curr.marks.forEach((m) => map.set(m.id, m));
        let outbox = curr.syncOutbox;
        records.forEach((r) => {
          map.set(r.id, r);
          outbox = enqueueOutbox(outbox, 'marks', r.id, 'upsert', r);
        });
        return {
          ...curr,
          marks: Array.from(map.values()),
          syncOutbox: outbox,
          settings: {...curr.settings, isPureDemoSeed: false},
        };
      });
    },
    [pushUndo],
  );

  const toggleSemesterLock = useCallback(
    (semesterKey: string, locked: boolean) => {
      if (!isAdmin) return;
      setSnapshot((curr) => {
        const nextSettings: SchoolSettings = {
          ...curr.settings,
          lockedSemesters: {...curr.settings.lockedSemesters, [semesterKey]: locked},
        };
        const {sanitizedPayload} = stripInlineMediaFromSettings(nextSettings);
        return {
          ...curr,
          settings: nextSettings,
          syncOutbox: enqueueOutbox(
            curr.syncOutbox,
            'settings',
            'school-settings',
            'upsert',
            sanitizedPayload,
          ),
        };
      });
      logAudit(locked ? 'Semester Locked' : 'Semester Unlocked', semesterKey);
      showToast(locked ? `Locked ${semesterKey}` : `Unlocked ${semesterKey}`);
    },
    [isAdmin, logAudit, showToast],
  );

  const toggleSemesterLockWithPassword = useCallback(
    async (semesterKey: string, locked: boolean, adminPassword: string) => {
      if (!isAdmin) return {ok: false, message: 'Admin access required.'};
      const cred = snapshotRef.current.credentials.find(
        (c) => c.accountId === sessionRef.current.accountId,
      );
      if (!cred || !(await verifyCredentialPassword(cred, adminPassword))) {
        return {ok: false, message: 'Incorrect Admin password.'};
      }
      toggleSemesterLock(semesterKey, locked);
      return {ok: true, message: locked ? `Locked ${semesterKey}` : `Unlocked ${semesterKey}`};
    },
    [isAdmin, toggleSemesterLock],
  );

  const saveAttendanceBatch = useCallback(
    (records: AttendanceRecord[]) => {
      if (records.length === 0) return;
      pushUndo(`Save ${records.length} attendance entries`, {
        attendance: snapshotRef.current.attendance,
      });
      setSnapshot((curr) => {
        const map = new Map<string, AttendanceRecord>();
        curr.attendance.forEach((a) => map.set(a.id, a));
        let outbox = curr.syncOutbox;
        records.forEach((r) => {
          map.set(r.id, r);
          outbox = enqueueOutbox(outbox, 'attendance', r.id, 'upsert', r);
        });
        return {
          ...curr,
          attendance: Array.from(map.values()),
          syncOutbox: outbox,
          settings: {...curr.settings, isPureDemoSeed: false},
        };
      });
    },
    [pushUndo],
  );

  const saveTimetableConfig = useCallback((cfg: TimetableConfig) => {
    setSnapshot((curr) => {
      const nextSettings: SchoolSettings = {
        ...curr.settings,
        timetableConfig: cfg,
      };
      const {sanitizedPayload} = stripInlineMediaFromSettings(nextSettings);
      return {
        ...curr,
        settings: nextSettings,
        syncOutbox: enqueueOutbox(
          curr.syncOutbox,
          'settings',
          'school-settings',
          'upsert',
          sanitizedPayload,
        ),
      };
    });
  }, []);

  const saveTimetableSlot = useCallback(
    (slot: TimetableSlot) => {
      const curr = snapshotRef.current;
      if (slot.teacherId) {
        const clash = curr.timetable.find(
          (t) =>
            !t.deletedAt &&
            t.day === slot.day &&
            t.period === slot.period &&
            t.teacherId === slot.teacherId &&
            t.folderId !== slot.folderId,
        );
        if (clash) {
          const clashFolder = curr.classFolders.find((f) => f.id === clash.folderId);
          const folderLabel = clashFolder ? clashFolder.label : clash.folderId;
          showToast(`Teacher conflict: Already teaching ${folderLabel} on ${slot.day} Period ${slot.period}`);
          return;
        }
      }

      pushUndo(`Update timetable ${slot.day} P${slot.period}`, {
        timetable: curr.timetable,
      });
      setSnapshot((curr) => {
        const exists = curr.timetable.some((s) => s.id === slot.id);
        const timetable = exists
          ? curr.timetable.map((s) => (s.id === slot.id ? slot : s))
          : [...curr.timetable, slot];
        return {
          ...curr,
          timetable,
          syncOutbox: enqueueOutbox(curr.syncOutbox, 'timetable', slot.id, 'upsert', slot),
        };
      });
      showToast(`Saved ${slot.day} Period ${slot.period}`);
    },
    [pushUndo, showToast],
  );

  const deleteTimetableSlot = useCallback(
    (slotId: string) => {
      pushUndo('Remove timetable period', {timetable: snapshotRef.current.timetable});
      setSnapshot((curr) => ({
        ...curr,
        timetable: curr.timetable.filter((s) => s.id !== slotId),
        syncOutbox: enqueueOutbox(curr.syncOutbox, 'timetable', slotId, 'delete'),
      }));
    },
    [pushUndo],
  );

  const autoGenerateTimetableSection = useCallback(
    (folderId: string): TimetableSolveOutput => {
      const curr = snapshotRef.current;
      const folder = curr.classFolders.find((f) => f.id === folderId);
      const res = solveTimetable({
        folders: curr.classFolders,
        subjects: curr.subjects,
        teachers: curr.teachers,
        existingSlots: curr.timetable,
        timetableConfig: curr.settings.timetableConfig,
        calendarEvents: curr.calendarEvents,
        targetFolderIds: [folderId],
        deviceId: deviceIdRef.current,
      });

      pushUndo(`Auto-generate ${folder?.label || folderId} timetable`, {
        timetable: curr.timetable,
      });
      setSnapshot((prev) => {
        let outbox = prev.syncOutbox || [];
        res.changedSlotIds.forEach((sid) => {
          const slot = res.nextTimetable.find((s) => s.id === sid);
          if (slot) outbox = enqueueOutbox(outbox, 'timetable', sid, 'upsert', slot);
        });
        res.deletedSlotIds.forEach((sid) => {
          outbox = enqueueOutbox(outbox, 'timetable', sid, 'delete');
        });
        return {
          ...prev,
          timetable: res.nextTimetable,
          syncOutbox: outbox,
        };
      });
      logAudit(
        'Timetable Generated',
        `${folder?.label || folderId}: ${res.totalPeriodsPlaced} periods placed`,
      );
      showToast(
        res.unplacedSlots.length === 0
          ? `Conflict-free schedule ready (${res.totalPeriodsPlaced} periods)`
          : `Scheduled ${res.totalPeriodsPlaced} periods (${res.unplacedSlots.length} notice(s))`,
      );
      return res;
    },
    [pushUndo, logAudit, showToast],
  );

  const autoGenerateWholeYearTimetable = useCallback((): TimetableSolveOutput => {
    const curr = snapshotRef.current;
    const res = solveTimetable({
      folders: curr.classFolders,
      subjects: curr.subjects,
      teachers: curr.teachers,
      existingSlots: curr.timetable,
      timetableConfig: curr.settings.timetableConfig,
      calendarEvents: curr.calendarEvents,
      deviceId: deviceIdRef.current,
    });

    pushUndo(`Generate All Classes (${res.sectionsScheduled} sections)`, {
      timetable: curr.timetable,
    });
    setSnapshot((prev) => {
      let outbox = prev.syncOutbox || [];
      res.changedSlotIds.forEach((sid) => {
        const slot = res.nextTimetable.find((s) => s.id === sid);
        if (slot) outbox = enqueueOutbox(outbox, 'timetable', sid, 'upsert', slot);
      });
      res.deletedSlotIds.forEach((sid) => {
        outbox = enqueueOutbox(outbox, 'timetable', sid, 'delete');
      });
      return {
        ...prev,
        timetable: res.nextTimetable,
        syncOutbox: outbox,
      };
    });
    logAudit(
      'Full-Year Timetable Generated',
      `${res.sectionsScheduled} sections, ${res.totalPeriodsPlaced} total periods`,
    );
    showToast(
      `Generated ${res.sectionsScheduled} conflict-free sections (${res.totalPeriodsPlaced} periods)`,
    );
    return res;
  }, [pushUndo, logAudit, showToast]);

  const saveExamScheduleSlot = useCallback(
    (
      input: Omit<ExamScheduleSlot, 'id' | 'updatedAt' | 'deviceId'> & {id?: string},
    ): {ok: boolean; message: string; slot?: ExamScheduleSlot} => {
      if (!isAdmin) {
        const msg = 'Only Admin accounts can manage exam & invigilator schedules.';
        showToast(msg);
        return {ok: false, message: msg};
      }
      const curr = snapshotRef.current;
      const existingList = curr.examSchedules || [];
      const finalId = input.id || `EXM-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
      const invigilatorId = (input.invigilatorTeacherId || '').trim();
      if (invigilatorId) {
        const conflict = existingList.find(
          (e) =>
            !e.deletedAt &&
            e.id !== finalId &&
            e.academicYear === input.academicYear &&
            e.dateIso === input.dateIso &&
            e.session === input.session &&
            e.invigilatorTeacherId === invigilatorId,
        );
        if (conflict) {
          const teacherName =
            curr.teachers.find((t) => t.id === invigilatorId)?.fullName || invigilatorId;
          const roomLabel = conflict.room || conflict.folderId;
          const msg = `Invigilator conflict: ${teacherName} is already assigned to ${roomLabel} during ${conflict.session} on ${conflict.dateIso}.`;
          showToast(msg);
          return {ok: false, message: msg};
        }
      }
      const now = new Date().toISOString();
      const saved: ExamScheduleSlot = {
        ...input,
        id: finalId,
        invigilatorTeacherId: invigilatorId,
        updatedAt: now,
        deviceId: deviceIdRef.current,
      };
      const subjectLabel =
        curr.subjects.find((s) => s.id === saved.subjectId)?.name || saved.subjectId;
      pushUndo(`Save exam slot ${subjectLabel}`, {
        examSchedules: existingList,
      });
      setSnapshot((prev) => {
        const list = prev.examSchedules || [];
        const exists = list.some((e) => e.id === saved.id);
        const nextList = exists
          ? list.map((e) => (e.id === saved.id ? saved : e))
          : [...list, saved];
        return {
          ...prev,
          examSchedules: nextList,
          syncOutbox: enqueueOutbox(prev.syncOutbox, 'examSchedules', saved.id, 'upsert', saved),
        };
      });
      logAudit('Exam Schedule Saved', `${saved.examType} • ${saved.dateIso} (${saved.session})`);
      showToast('Exam & invigilator slot saved');
      return {ok: true, message: 'Exam & invigilator slot saved', slot: saved};
    },
    [isAdmin, logAudit, pushUndo, showToast],
  );

  const deleteExamScheduleSlot = useCallback(
    (slotId: string) => {
      if (!isAdmin) return;
      const existingList = snapshotRef.current.examSchedules || [];
      const target = existingList.find((e) => e.id === slotId);
      if (!target) return;
      const now = new Date().toISOString();
      const tombstoned: ExamScheduleSlot = {
        ...target,
        deletedAt: now,
        updatedAt: now,
        deviceId: deviceIdRef.current,
      };
      pushUndo('Remove exam slot', {examSchedules: existingList});
      setSnapshot((prev) => ({
        ...prev,
        examSchedules: (prev.examSchedules || []).map((e) =>
          e.id === slotId ? tombstoned : e,
        ),
        syncOutbox: enqueueOutbox(
          prev.syncOutbox,
          'examSchedules',
          slotId,
          'delete',
          tombstoned,
        ),
      }));
      showToast('Removed exam schedule slot');
    },
    [isAdmin, pushUndo, showToast],
  );

  const addStudentConductLog = useCallback(
    (
      studentId: string,
      input: {category: StudentConductCategory; note: string; dateIso?: string},
    ): {ok: boolean; message: string; entry?: StudentConductEntry} => {
      const curr = snapshotRef.current;
      const student = curr.students.find((s) => s.id === studentId && !s.deletedAt);
      if (!student) {
        return {ok: false, message: 'Student record not found.'};
      }
      if (!isAdmin && !isHomeroomForFolder(student.folderId)) {
        const msg = 'Only Admin or this section Homeroom Teacher can record conduct notes.';
        showToast(msg);
        return {ok: false, message: msg};
      }
      const cleanNote = input.note.trim();
      if (!cleanNote) {
        return {ok: false, message: 'Enter a conduct remark before saving.'};
      }
      const now = new Date().toISOString();
      const dateIso = (input.dateIso || now.slice(0, 10)).slice(0, 10);
      const entry: StudentConductEntry = {
        id: `CND-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
        dateIso,
        dateEc: gcToEc(dateIso).formatted,
        category: input.category,
        note: cleanNote,
        authorId: sessionRef.current.accountId || 'system',
        authorName: sessionRef.current.displayName || 'Staff',
        authorRole:
          sessionRef.current.role === 'MASTER_ADMIN'
            ? 'Admin'
            : sessionRef.current.role === 'Admin'
              ? 'Admin'
              : 'Homeroom Teacher',
        createdAt: now,
        updatedAt: now,
      };
      const updatedStudent: StudentRecord = {
        ...student,
        conductLogs: [entry, ...(student.conductLogs || [])],
        updatedAt: now,
        deviceId: deviceIdRef.current,
      };
      setSnapshot((prev) => ({
        ...prev,
        students: prev.students.map((s) => (s.id === studentId ? updatedStudent : s)),
        syncOutbox: enqueueOutbox(
          prev.syncOutbox,
          'students',
          studentId,
          'upsert',
          updatedStudent,
        ),
      }));
      logAudit(
        'Conduct Note Added',
        `${student.fullName} (${student.id}): ${input.category}`,
      );
      showToast(`${input.category} saved`);
      return {ok: true, message: `${input.category} saved`, entry};
    },
    [isAdmin, isHomeroomForFolder, logAudit, showToast],
  );

  const deleteStudentConductLog = useCallback(
    (studentId: string, logId: string) => {
      const curr = snapshotRef.current;
      const student = curr.students.find((s) => s.id === studentId && !s.deletedAt);
      if (!student) return;
      if (!isAdmin && !isHomeroomForFolder(student.folderId)) {
        showToast('Only Admin or this section Homeroom Teacher can edit conduct notes.');
        return;
      }
      const now = new Date().toISOString();
      const updatedStudent: StudentRecord = {
        ...student,
        conductLogs: (student.conductLogs || []).map((entry) =>
          entry.id === logId ? {...entry, deletedAt: now, updatedAt: now} : entry,
        ),
        updatedAt: now,
        deviceId: deviceIdRef.current,
      };
      setSnapshot((prev) => ({
        ...prev,
        students: prev.students.map((s) => (s.id === studentId ? updatedStudent : s)),
        syncOutbox: enqueueOutbox(
          prev.syncOutbox,
          'students',
          studentId,
          'upsert',
          updatedStudent,
        ),
      }));
      showToast('Conduct note removed');
    },
    [isAdmin, isHomeroomForFolder, showToast],
  );

  const sortSectionRollNumbers = useCallback(
    (folderId: string): {ok: boolean; count: number; message: string} => {
      if (!folderId) {
        return {ok: false, count: 0, message: 'Select a specific section first.'};
      }
      if (!isAdmin && !isHomeroomForFolder(folderId)) {
        const msg = 'Only Admin or the section Homeroom Teacher can assign roll numbers.';
        showToast(msg);
        return {ok: false, count: 0, message: msg};
      }
      const curr = snapshotRef.current;
      const activeInSection = curr.students
        .filter(
          (s) =>
            !s.deletedAt &&
            s.folderId === folderId &&
            (s.registrationStatus === 'Active' || !s.registrationStatus),
        )
        .sort((a, b) =>
          a.fullName.trim().localeCompare(b.fullName.trim(), undefined, {sensitivity: 'base'}),
        );
      if (activeInSection.length === 0) {
        const msg = 'No active students found in this section.';
        showToast(msg);
        return {ok: false, count: 0, message: msg};
      }
      const now = new Date().toISOString();
      const rollById = new Map<string, number>();
      activeInSection.forEach((st, idx) => {
        rollById.set(st.id, idx + 1);
      });
      pushUndo(`Sort roll numbers (${activeInSection.length} students)`, {
        students: curr.students,
      });
      setSnapshot((prev) => {
        let nextOutbox = prev.syncOutbox || [];
        const nextStudents = prev.students.map((st) => {
          const nextRoll = rollById.get(st.id);
          if (nextRoll === undefined) return st;
          const updated: StudentRecord = {
            ...st,
            rollNumber: nextRoll,
            updatedAt: now,
            deviceId: deviceIdRef.current,
          };
          nextOutbox = enqueueOutbox(nextOutbox, 'students', updated.id, 'upsert', updated);
          return updated;
        });
        return {
          ...prev,
          students: nextStudents,
          syncOutbox: nextOutbox,
        };
      });
      const folderLabel =
        curr.classFolders.find((f) => f.id === folderId)?.label || folderId;
      logAudit('Roll Numbers Sorted', `${folderLabel}: assigned 1–${activeInSection.length}`);
      const msg = `Assigned alphabetical roll numbers #1–#${activeInSection.length} for ${folderLabel}`;
      showToast(msg);
      return {ok: true, count: activeInSection.length, message: msg};
    },
    [isAdmin, isHomeroomForFolder, logAudit, pushUndo, showToast],
  );

  const compactCachedThumbnails = useCallback(async (): Promise<{
    cacheEntriesRemoved: number;
    idCardCacheCleared: number;
  }> => {
    const cleaned = await clearCachedMediaThumbnails();
    const cacheEntriesRemoved = cleaned.clearedCacheEntries + cleaned.clearedSnapshotBlobs;
    const curr = snapshotRef.current;
    const idCardCacheCleared =
      Object.keys(curr.idCardSnaps || {}).length + Object.keys(curr.idCardPdfs || {}).length;
    if (idCardCacheCleared > 0) {
      setSnapshot((prev) => ({
        ...prev,
        idCardSnaps: {},
        idCardPdfs: {},
      }));
    }
    await flushSaveNow();
    showToast(
      `Cleared ${cacheEntriesRemoved} cached thumbnail(s) & ${idCardCacheCleared} rendered card cache item(s). Database & sync queue preserved.`,
    );
    return {cacheEntriesRemoved, idCardCacheCleared};
  }, [flushSaveNow, showToast]);

  const saveTeacherAttendance = useCallback((log: TeacherAttendanceLog) => {
    setSnapshot((curr) => {
      const existing = curr.teacherAttendance || [];
      const next = existing.some((x) => x.id === log.id)
        ? existing.map((x) => (x.id === log.id ? log : x))
        : [log, ...existing];
      return {...curr, teacherAttendance: next};
    });
    showToast('Saved teacher attendance entry');
  }, [showToast]);

  const addCalendarEvent = useCallback((ev: Omit<AcademicCalendarEvent, 'id'>) => {
    const entry: AcademicCalendarEvent = {...ev, id: `CAL-${Date.now()}`};
    setSnapshot((curr) => ({
      ...curr,
      calendarEvents: [...(curr.calendarEvents || []), entry].sort((a, b) => a.date.localeCompare(b.date)),
    }));
    showToast('Added calendar event');
  }, [showToast]);

  const deleteCalendarEvent = useCallback((id: string) => {
    setSnapshot((curr) => ({
      ...curr,
      calendarEvents: (curr.calendarEvents || []).filter((e) => e.id !== id),
    }));
  }, []);

  const addDirectorLog = useCallback(
    (log: Omit<DirectorLog, 'id' | 'updatedAt' | 'deviceId' | 'createdBy'>) => {
      const now = new Date().toISOString();
      const entry: DirectorLog = {
        ...log,
        id: `LOG-${Date.now().toString().slice(-6)}`,
        createdBy: sessionRef.current.displayName || 'Admin',
        updatedAt: now,
        deviceId: deviceIdRef.current,
      };
      setSnapshot((curr) => ({
        ...curr,
        directorLogs: [entry, ...curr.directorLogs],
        syncOutbox: enqueueOutbox(curr.syncOutbox, 'directorLogs', entry.id, 'upsert', entry),
      }));
      showToast('Director Office log added');
    },
    [showToast],
  );

  const updateDirectorLogStatus = useCallback(
    (logId: string, status: DirectorLog['status']) => {
      const now = new Date().toISOString();
      setSnapshot((curr) => {
        let updatedEntry: DirectorLog | undefined;
        const nextLogs = curr.directorLogs.map((l) => {
          if (l.id !== logId) return l;
          updatedEntry = {...l, status, updatedAt: now};
          return updatedEntry;
        });
        return {
          ...curr,
          directorLogs: nextLogs,
          syncOutbox: updatedEntry
            ? enqueueOutbox(curr.syncOutbox, 'directorLogs', logId, 'upsert', updatedEntry)
            : curr.syncOutbox,
        };
      });
    },
    [],
  );

  const deleteDirectorLog = useCallback(
    (logId: string) => {
      const now = new Date().toISOString();
      const purgeAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
      let deletedEntry: DirectorLog | undefined;
      setSnapshot((curr) => {
        const nextLogs = curr.directorLogs.map((l) => {
          if (l.id !== logId) return l;
          const updated: DirectorLog = {
            ...l,
            deletedAt: now,
            purgeAt,
            updatedAt: now,
          };
          deletedEntry = updated;
          return updated;
        });
        return {
          ...curr,
          directorLogs: nextLogs,
          syncOutbox: deletedEntry
            ? enqueueOutbox(curr.syncOutbox, 'directorLogs', logId, 'delete', deletedEntry)
            : curr.syncOutbox,
        };
      });
      showToast('Moved to Recycle Bin (kept 7 days)');
    },
    [showToast],
  );

  // Bulk Historical Years & Transcripts Import (isLegacyArchive: true)
  const importHistoricalRecords = useCallback(
    async ({entries}: {entries: Array<{
      studentId?: string;
      fullName: string;
      academicYearEc: string;
      grade: number;
      stream: StreamType;
      schoolName: string;
      average: number;
      remarks?: string;
      subjects?: Record<string, number>;
      isOutsideSchool: boolean;
    }>}) => {
      let imported = 0;
      const now = new Date().toISOString();
      setSnapshot((curr) => {
        let nextStudents = [...curr.students];
        const nextTranscripts: PreviousTranscript[] = [...curr.previousTranscripts];
        const yearsSeen = new Set<string>();

        entries.forEach((e, idx) => {
          if (!e.fullName.trim()) return;
          const upRes = deduplicatingUpsertStudent(
            nextStudents,
            {
              id: e.studentId,
              fullName: e.fullName,
              grade: e.grade,
              stream: e.stream,
              academicYear: e.academicYearEc,
              isLegacyArchive: true,
            },
            e.academicYearEc,
            deviceIdRef.current,
            curr.classFolders[0]?.id || 'G9-A',
          );
          nextStudents = upRes.list;
          const stIdx = nextStudents.findIndex((s) => s.id === upRes.record.id);
          const st = nextStudents[stIdx];

          if (e.isOutsideSchool) {
            const bucket =
              e.stream === 'Natural Science'
                ? 'naturalScience'
                : e.stream === 'Social Science'
                  ? 'socialScience'
                  : 'general';
            const prevGroups = st.previousTranscripts || {
              general: [],
              naturalScience: [],
              socialScience: [],
            };
            const entryObj: ExternalTranscriptEntry = {
              id: `EXT-${e.academicYearEc}-${idx}-${Date.now()}`,
              academicYearEc: e.academicYearEc,
              grade: e.grade,
              schoolName: e.schoolName || 'Previous School',
              average: e.average,
              subjects: e.subjects,
              remarks: e.remarks,
              isLegacyArchive: true,
            };
            nextStudents[stIdx] = {
              ...st,
              previousTranscripts: {
                ...prevGroups,
                [bucket]: [...prevGroups[bucket], entryObj],
              },
            };
          } else {
            const hist = {...(st.schoolYearHistory || {})};
            hist[e.academicYearEc] = {
              yearEc: e.academicYearEc,
              folderId: st.folderId,
              grade: e.grade,
              section: st.section,
              stream: e.stream,
              s1Average: e.average,
              s2Average: e.average,
              yearlyAverage: e.average,
              rank: 0,
              decision: e.average >= curr.settings.passMark ? 'Promoted' : 'Repeating',
              subjectTotals: e.subjects || {},
              attendancePresent: 0,
              attendanceTotal: 0,
              isLegacyArchive: true,
            };
            nextStudents[stIdx] = {...st, schoolYearHistory: hist};
            yearsSeen.add(e.academicYearEc);
          }

          nextTranscripts.push({
            id: `TR-IMP-${e.academicYearEc}-${st.id}-${idx}`,
            studentId: st.id,
            academicYear: e.academicYearEc,
            grade: e.grade,
            stream: e.stream,
            schoolName: e.schoolName,
            semesterAverage: e.average,
            rank: 0,
            decision: e.average >= curr.settings.passMark ? 'Promoted' : 'Repeating',
            isLegacyArchive: true,
          });
          imported++;
        });

        const nextArchives = [...curr.academicArchives];
        yearsSeen.forEach((yr) => {
          if (!nextArchives.some((a) => a.academicYear === yr)) {
            const yrEntries = entries.filter((x) => x.academicYearEc === yr && !x.isOutsideSchool);
            const avg =
              yrEntries.length > 0
                ? Number((yrEntries.reduce((s, r) => s + r.average, 0) / yrEntries.length).toFixed(1))
                : 0;
            nextArchives.push({
              id: `ARC-LEGACY-${yr}-${Date.now()}`,
              academicYear: yr,
              closedAt: now,
              closedBy: sessionRef.current.displayName || 'Admin',
              studentCount: yrEntries.length,
              teacherCount: 0,
              averageScore: avg,
              passRate: yrEntries.length
                ? Number(((yrEntries.filter((x) => x.average >= curr.settings.passMark).length / yrEntries.length) * 100).toFixed(1))
                : 0,
              notes: `Bulk imported legacy archive (${yr} E.C.)`,
              isLegacyArchive: true,
            });
          }
        });

        return {
          ...curr,
          students: nextStudents,
          previousTranscripts: nextTranscripts,
          academicArchives: nextArchives,
        };
      });
      await new Promise((r) => setTimeout(r, 40));
      await flushSaveNow();
      showToast(`Imported ${imported} historical record(s) safely`);
      return {imported};
    },
    [flushSaveNow, showToast],
  );

  // Full Admin-Only "Start New Academic Year (E.C.) & Rollover" Engine
  const executeAcademicRollover = useCallback(
    async ({nextYearEc, grade9SectionCount, decisions}: RolloverInput) => {
      if (!isAdmin) return {ok: false, message: 'Admin access required.'};
      const curr = snapshotRef.current;
      const closingYear = curr.settings.academicYear;
      const cleanNext = nextYearEc.replace(/\D/g, '').slice(0, 4);
      if (!cleanNext || cleanNext === closingYear) {
        return {ok: false, message: 'Enter a valid new Ethiopian academic year different from the current year.'};
      }

      const now = new Date().toISOString();

      // 1. Build closing-year read-only section snapshots & student summaries
      const sectionSnapshots: ArchiveSectionSnapshot[] = curr.classFolders.map((f) => {
        const folderStudents = curr.students.filter(
          (s) => !s.deletedAt && s.folderId === f.id,
        );
        const teacherSet = new Set<string>();
        const subjectAssignments: Record<string, string> = {};
        curr.timetable
          .filter((slot) => slot.folderId === f.id)
          .forEach((slot) => {
            if (slot.teacherId) {
              teacherSet.add(slot.teacherId);
              subjectAssignments[slot.subjectId] = slot.teacherId;
            }
          });
        if (f.homeroomTeacherId) teacherSet.add(f.homeroomTeacherId);
        return {
          folderId: f.id,
          label: f.label,
          grade: f.grade,
          section: f.section,
          stream: f.stream,
          homeroomTeacherId: f.homeroomTeacherId,
          monitorStudentId: f.monitorStudentId,
          teacherIds: Array.from(teacherSet),
          subjectAssignments,
          studentIds: folderStudents.map((s) => s.id),
        };
      });

      const decisionMap = new Map<string, RolloverDecision>();
      decisions.forEach((d) => decisionMap.set(d.studentId, d));

      const studentSummaries: StudentYearSummary[] = [];
      const nextStudents = curr.students.map((st) => {
        if (st.deletedAt || st.registrationStatus !== 'Active') return st;
        const dec = decisionMap.get(st.id);
        const stMarks = curr.marks.filter(
          (m) => m.studentId === st.id && m.academicYear === closingYear,
        );
        const subjectTotals: Record<string, number> = {};
        stMarks.forEach((m) => {
          subjectTotals[m.subjectId] = m.total;
        });
        const att = curr.attendance.filter((a) => a.studentId === st.id);
        const present = att.filter((a) => a.status === 'Present' || a.status === 'Late').length;

        const summary: StudentYearSummary = {
          yearEc: closingYear,
          folderId: st.folderId,
          grade: st.grade,
          section: st.section,
          stream: st.stream,
          s1Average: dec?.s1Average ?? 0,
          s2Average: dec?.s2Average ?? 0,
          yearlyAverage: dec?.yearlyAverage ?? 0,
          rank: dec?.rank ?? 0,
          decision:
            dec?.action === 'Graduate'
              ? 'Graduated'
              : dec?.action === 'Repeat'
                ? 'Repeating'
                : 'Promoted',
          subjectTotals,
          attendancePresent: present,
          attendanceTotal: att.length,
        };
        studentSummaries.push(summary);

        const updatedHistory = {
          ...(st.schoolYearHistory || {}),
          [closingYear]: summary,
        };

        // Route student for new academic year while keeping permanent ENR-... ID & photo
        if (dec?.action === 'Graduate' || (st.grade === 12 && dec?.action === 'Promote')) {
          return {
            ...st,
            registrationStatus: 'Graduated' as const,
            cardStatus: 'Expired' as const,
            repeating: false,
            isMonitor: false,
            schoolYearHistory: updatedHistory,
            updatedAt: now,
          };
        }

        if (dec?.action === 'Repeat') {
          return {
            ...st,
            academicYear: cleanNext,
            repeating: true,
            isMonitor: false,
            schoolYearHistory: updatedHistory,
            updatedAt: now,
          };
        }

        // Promote
        const nextGrade = Math.min(12, st.grade + 1);
        const nextStream: StreamType =
          nextGrade === 11
            ? dec?.targetStream || 'Natural Science'
            : nextGrade === 12
              ? st.stream === 'General'
                ? 'Natural Science'
                : st.stream
              : 'General';

        return {
          ...st,
          grade: nextGrade,
          stream: nextStream,
          section: 'A',
          folderId: '', // assigned after folders created below
          academicYear: cleanNext,
          repeating: false,
          isMonitor: false,
          schoolYearHistory: updatedHistory,
          updatedAt: now,
        };
      });

      // 2. Ensure fresh Grade 9 intake section(s) + core Grades 10–12 folders for new year
      const letters = 'ABCDEFGHIJ'.split('').slice(0, Math.max(1, Math.min(grade9SectionCount, 10)));
      const newFolders: ClassFolder[] = [...curr.classFolders];

      const ensureFolder = (grade: number, section: string, stream: StreamType): string => {
        const streamCode =
          stream === 'Natural Science' ? 'NAT' : stream === 'Social Science' ? 'SOC' : '';
        const existing = newFolders.find(
          (f) => f.grade === grade && f.section === section && f.stream === stream && f.academicYearEc === cleanNext,
        );
        if (existing) return existing.id;
        // Also reuse base canonical folder ID for G10-G12 if matching
        const baseId = streamCode ? `G${grade}-${streamCode}-${section}` : `G${grade}-${section}`;
        const reuse =
          grade >= 10 ? newFolders.find((f) => f.id === baseId) : undefined;
        if (reuse) {
          reuse.academicYear = cleanNext;
          reuse.academicYearEc = cleanNext;
          reuse.updatedAt = now;
          return reuse.id;
        }
        const id = newFolders.some((f) => f.id === baseId)
          ? `${baseId}-${cleanNext}`
          : baseId;
        newFolders.push({
          id,
          grade,
          section,
          stream,
          label:
            grade === 9
              ? `Grade 9 — Section ${section} (${cleanNext} E.C.)`
              : formatFolderLabel(grade, section, stream),
          academicYear: cleanNext,
          academicYearEc: cleanNext,
          capacity: grade <= 10 ? 45 : 40,
          updatedAt: now,
        });
        return id;
      };

      // Create fresh Grade 9 intake sections for newly admitted students
      letters.forEach((sec) => ensureFolder(9, sec, 'General'));
      const g10Id = ensureFolder(10, 'A', 'General');
      const g11NatId = ensureFolder(11, 'A', 'Natural Science');
      const g11SocId = ensureFolder(11, 'A', 'Social Science');
      const g12NatId = ensureFolder(12, 'A', 'Natural Science');
      const g12SocId = ensureFolder(12, 'A', 'Social Science');

      // Assign promoted students to target folders (leaving prior G9 repeaters intact in their G9 folder)
      const finalStudents = nextStudents.map((st) => {
        if (st.folderId) return st;
        if (st.grade === 10) return {...st, folderId: g10Id};
        if (st.grade === 11) {
          return {...st, folderId: st.stream === 'Social Science' ? g11SocId : g11NatId};
        }
        if (st.grade === 12) {
          return {...st, folderId: st.stream === 'Social Science' ? g12SocId : g12NatId};
        }
        return st;
      });

      const marks = curr.marks.filter((m) => m.academicYear === closingYear);
      const avgScore =
        marks.length > 0
          ? Number((marks.reduce((s, m) => s + m.total, 0) / marks.length).toFixed(1))
          : 0;
      const passRate =
        marks.length > 0
          ? Number(
              ((marks.filter((m) => m.total >= curr.settings.passMark).length / marks.length) * 100).toFixed(1),
            )
          : 0;

      const archive: AcademicArchive = {
        id: `ARC-${closingYear}-${Date.now()}`,
        academicYear: closingYear,
        closedAt: now,
        closedBy: sessionRef.current.displayName || 'Admin',
        studentCount: studentSummaries.length,
        teacherCount: curr.teachers.filter((t) => !t.deletedAt).length,
        averageScore: avgScore,
        passRate,
        notes: `Closed ${closingYear} E.C., created ${letters.length} fresh Grade 9 intake section(s) for ${cleanNext} E.C.`,
        sections: sectionSnapshots,
        studentSummaries,
      };

      const historyEntry: SchoolYearHistoryItem = {
        id: `YH-${Date.now()}`,
        academicYear: cleanNext,
        event: `Opened ${cleanNext} E.C. with ${letters.length} new Grade 9 intake section(s). Archived ${closingYear} E.C.`,
        date: now.slice(0, 10),
        actor: sessionRef.current.displayName || 'Admin',
      };
      const nextSettingsObj: SchoolSettings = {
        ...curr.settings,
        academicYear: cleanNext,
        activeSemester: 'S1',
        lockedSemesters: {},
        isPureDemoSeed: false,
      };
      let nextOutbox = curr.syncOutbox || [];
      nextOutbox = enqueueOutbox(
        nextOutbox,
        'settings',
        'school-settings',
        'upsert',
        stripInlineMediaFromSettings(nextSettingsObj).sanitizedPayload,
      );
      nextOutbox = enqueueOutbox(nextOutbox, 'academicArchives', archive.id, 'upsert', archive);
      nextOutbox = enqueueOutbox(nextOutbox, 'schoolYearHistory', historyEntry.id, 'upsert', historyEntry);
      for (const f of newFolders) {
        nextOutbox = enqueueOutbox(nextOutbox, 'classFolders', f.id, 'upsert', f);
      }
      for (const st of finalStudents) {
        if (!st.deletedAt) {
          nextOutbox = enqueueOutbox(nextOutbox, 'students', st.id, 'upsert', st);
        }
      }

      const nextState: SchoolDatabaseSnapshot = {
        ...curr,
        students: finalStudents,
        classFolders: newFolders,
        // Fresh empty gradebooks and per-subject attendance for the new academic year
        marks: [],
        attendance: [],
        academicArchives: [archive, ...curr.academicArchives],
        schoolYearHistory: [historyEntry, ...curr.schoolYearHistory],
        syncOutbox: nextOutbox,
        settings: nextSettingsObj,
      };

      snapshotRef.current = nextState;
      setSnapshot(nextState);
      await saveSnapshotToStorage(nextState);
      setAutoSaveStatus(`Auto-Saved Offline • ${formatShortTime(now)}`);
      showToast(`Academic Year ${cleanNext} E.C. started successfully!`);
      return {
        ok: true,
        message: `Archived ${closingYear} E.C. and opened ${cleanNext} E.C. with fresh Grade 9 intake sections (${letters.join(', ')}).`,
      };
    },
    [isAdmin, showToast],
  );

  // Admin-only lightweight pending online enrollment summary polling
  const dismissEnrollmentAlert = useCallback(() => {
    setEnrollmentAlert(null);
  }, []);

  const applyEnrollmentSummary = useCallback((summary: OnlineEnrollmentSummary) => {
    const nextCount = Math.max(0, Number(summary.pendingCount || 0));
    const latestCode = summary.latestApplicationCode || null;
    const latestAt = summary.latestPendingAt || null;
    prevPendingEnrollmentCountRef.current = nextCount;
    setPendingEnrollmentCount(nextCount);
    setLatestPendingEnrollmentCode(latestCode);
    setLatestPendingEnrollmentAt(latestAt);
    if (nextCount === 0) {
      setEnrollmentAlert(null);
    }
  }, []);

  const refreshPendingEnrollmentSummary = useCallback(async () => {
    const roleNow = sessionRef.current.role;
    if (
      !sessionRef.current.isUnlocked ||
      (roleNow !== 'Admin' && roleNow !== 'MASTER_ADMIN')
    ) {
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return;
    }
    const currSettings = snapshotRef.current.settings;
    if (
      currSettings.cloudSync.provider !== 'cloudflare-worker' ||
      !currSettings.cloudSync.publicKey?.trim()
    ) {
      return;
    }
    lastEnrollmentPollAtRef.current = Date.now();
    const res = await fetchAdminEnrollmentSummary(
      currSettings.cloudSync,
      deviceIdRef.current,
      15_000,
    );
    if (!res.ok || !res.summary) return;
    if (
      !sessionRef.current.isUnlocked ||
      (sessionRef.current.role !== 'Admin' &&
        sessionRef.current.role !== 'MASTER_ADMIN')
    )
      return;

    const nextCount = Math.max(0, Number(res.summary.pendingCount || 0));
    const latestCode = res.summary.latestApplicationCode || null;
    const latestAt = res.summary.latestPendingAt || null;
    const prevCount = prevPendingEnrollmentCountRef.current;

    setPendingEnrollmentCount(nextCount);
    setLatestPendingEnrollmentCode(latestCode);
    setLatestPendingEnrollmentAt(latestAt);
    prevPendingEnrollmentCountRef.current = nextCount;

    if (prevCount !== null && nextCount > prevCount) {
      const addedCount = nextCount - prevCount;
      setEnrollmentAlert({addedCount, pendingCount: nextCount, latestCode});

      if (
        currSettings.onlineEnrollment?.browserAlertsEnabled &&
        typeof Notification !== 'undefined' &&
        Notification.permission === 'granted'
      ) {
        const bodyText =
          addedCount === 1
            ? `1 new online application awaiting review${latestCode ? ` (${latestCode})` : ''}.`
            : `${addedCount} new online applications awaiting review.`;
        try {
          if ('serviceWorker' in navigator) {
            const reg = await navigator.serviceWorker.ready;
            await reg.showNotification('Biftu Bari — New Online Enrollment', {
              body: bodyText,
              tag: 'bb-online-enrollment',
            });
          } else {
            new Notification('Biftu Bari — New Online Enrollment', {body: bodyText});
          }
        } catch {
          // ignore browser notification failures
        }
      }
    } else if (nextCount === 0) {
      setEnrollmentAlert(null);
    }
  }, []);

  useEffect(() => {
    if (
      !session.isUnlocked ||
      (session.role !== 'Admin' && session.role !== 'MASTER_ADMIN')
    ) {
      prevPendingEnrollmentCountRef.current = null;
      setPendingEnrollmentCount(0);
      setLatestPendingEnrollmentCode(null);
      setLatestPendingEnrollmentAt(null);
      setEnrollmentAlert(null);
      return;
    }
    if (!isHydrated || !isOnline || !navigator.onLine) return;

    void refreshPendingEnrollmentSummary();

    const handleEnrollmentFocus = () => {
      if (document.hidden) return;
      if (
        !sessionRef.current.isUnlocked ||
        (sessionRef.current.role !== 'Admin' &&
          sessionRef.current.role !== 'MASTER_ADMIN')
      )
        return;
      if (Date.now() - lastEnrollmentPollAtRef.current < 15000) return;
      void refreshPendingEnrollmentSummary();
    };
    document.addEventListener('visibilitychange', handleEnrollmentFocus);
    window.addEventListener('focus', handleEnrollmentFocus);
    return () => {
      document.removeEventListener('visibilitychange', handleEnrollmentFocus);
      window.removeEventListener('focus', handleEnrollmentFocus);
    };
  }, [isHydrated, session.isUnlocked, session.role, isOnline, refreshPendingEnrollmentSummary]);

  // Credentials & Sync
  const refreshConnectedDevices = useCallback(async () => {
    const cloudCfg = snapshotRef.current.settings.cloudSync;
    if (
      !cloudCfg.enabled ||
      cloudCfg.provider !== 'cloudflare-worker' ||
      !normalizeEndpoint(cloudCfg.endpointUrl)
    ) {
      setConnectedDevices([]);
      setDeviceCounts({active: 0, loggedOut: 0, banned: 0});
      setDevicesError('Configure Cloudflare Worker sync above to track connected devices.');
      return;
    }
    setIsLoadingDevices(true);
    setDevicesError('');
    try {
      const res = await fetchConnectedDevices(cloudCfg, deviceIdRef.current);
      if (res.ok) {
        setConnectedDevices(res.devices);
        setDeviceCounts({
          active: res.activeCount,
          loggedOut: res.loggedOutCount,
          banned: res.bannedCount,
        });
      } else {
        setDevicesError(res.message || 'Unable to load connected devices.');
      }
    } finally {
      setIsLoadingDevices(false);
    }
  }, []);

  const manageDeviceSession = useCallback(
    async (
      action: DeviceManageAction,
      opts?: {
        deviceId?: string;
        banReason?: string;
        deviceLabel?: string;
        excludeDeviceId?: string;
      },
    ): Promise<{ok: boolean; message: string}> => {
      if (!isAdmin) {
        return {ok: false, message: 'Only Admin accounts can manage devices.'};
      }
      const cloudCfg = snapshotRef.current.settings.cloudSync;
      const res = await manageConnectedDevice(
        cloudCfg,
        {
          action,
          deviceId: opts?.deviceId,
          banReason: opts?.banReason,
          deviceLabel: opts?.deviceLabel,
          excludeDeviceId: opts?.excludeDeviceId ?? deviceIdRef.current,
        },
        deviceIdRef.current,
      );
      if (!res.ok) {
        showToast(res.message);
        return {ok: false, message: res.message};
      }
      if (res.overview) {
        setConnectedDevices(res.overview.devices);
        setDeviceCounts({
          active: res.overview.activeCount,
          loggedOut: res.overview.loggedOutCount,
          banned: res.overview.bannedCount,
        });
      }
      if (opts?.deviceId === deviceIdRef.current) {
        if (action === 'ban') {
          await enforceDeviceBan(opts.banReason);
        } else if (action === 'logout') {
          await forceRemoteLogout('Signed out remotely by Admin. Sign in again to continue.');
        }
      }
      const labelByAction: Record<DeviceManageAction, string> = {
        logout: 'Device signed out remotely.',
        logout_others: 'All other active devices signed out.',
        ban: 'Device banned.',
        unban: 'Device unbanned.',
        rename: 'Device label updated.',
        remove: 'Device removed from log.',
      };
      const msg = labelByAction[action] || res.message;
      showToast(msg);
      return {ok: true, message: msg};
    },
    [enforceDeviceBan, forceRemoteLogout, isAdmin, showToast],
  );

  const flushPendingCredentialOutbox = useCallback(
    async (
      configOverride?: CloudSyncConfig,
      extraCredentials: SchoolCredential[] = [],
    ): Promise<{
      attempted: boolean;
      ok: boolean;
      banned?: boolean;
      banReason?: string | null;
      pushedCount: number;
      cloudCfg: CloudSyncConfig;
    }> => {
      const cloudCfg = resolveEffectiveCloudSyncConfig(
        configOverride ?? snapshotRef.current.settings.cloudSync,
      );
      if (!navigator.onLine || !cloudCfg.enabled || !normalizeEndpoint(cloudCfg.endpointUrl)) {
        return {attempted: false, ok: false, pushedCount: 0, cloudCfg};
      }
      const credMap = new Map<string, SchoolCredential>();
      for (const item of snapshotRef.current.syncOutbox) {
        if (item.collection !== 'credentials') continue;
        const fromState = snapshotRef.current.credentials.find(
          (c) => c.accountId === item.recordId,
        );
        const candidate =
          fromState ||
          (item.payload && typeof item.payload === 'object'
            ? (item.payload as SchoolCredential)
            : undefined);
        if (candidate?.accountId) {
          credMap.set(candidate.accountId, candidate);
        }
      }
      for (const c of extraCredentials) {
        if (c?.accountId) {
          credMap.set(c.accountId, c);
        }
      }
      const credsToPush = Array.from(credMap.values());
      if (credsToPush.length === 0) {
        return {attempted: false, ok: true, pushedCount: 0, cloudCfg};
      }
      const pushRes = await pushRemoteCredentials(cloudCfg, credsToPush, deviceIdRef.current, {
        actorRole:
          sessionRef.current.isUnlocked && sessionRef.current.role
            ? sessionRef.current.role
            : undefined,
        isMasterAdmin:
          sessionRef.current.isUnlocked && sessionRef.current.role === 'MASTER_ADMIN',
      });
      if (pushRes.banned) {
        await enforceDeviceBan(pushRes.banReason);
        return {
          attempted: true,
          ok: false,
          banned: true,
          banReason: pushRes.banReason,
          pushedCount: 0,
          cloudCfg,
        };
      }
      if (pushRes.ok) {
        const pushedIds = new Set(credsToPush.map((c) => c.accountId));
        const cleanedOutbox = snapshotRef.current.syncOutbox.filter(
          (item) => !(item.collection === 'credentials' && pushedIds.has(item.recordId)),
        );
        if (cleanedOutbox.length !== snapshotRef.current.syncOutbox.length) {
          snapshotRef.current = {
            ...snapshotRef.current,
            syncOutbox: cleanedOutbox,
          };
          setSnapshot(snapshotRef.current);
          await flushSaveNow();
        }
      }
      return {
        attempted: true,
        ok: pushRes.ok,
        pushedCount: pushRes.pushedCount,
        cloudCfg,
      };
    },
    [enforceDeviceBan, flushSaveNow],
  );

  const upsertCredential = useCallback(
    async (params: {
      accountId?: string;
      username: string;
      displayName: string;
      role: 'Admin' | 'Teacher' | 'Student';
      teacherId?: string;
      studentId?: string;
      password: string;
      recoveryPin?: string;
      recoveryPhone?: string;
      recoveryEmail?: string;
      canEnrollStudents?: boolean;
    }): Promise<{ok: boolean; message: string; synced?: boolean}> => {
      if (!isAdmin) {
        return {ok: false, message: 'Only Admin accounts can manage user accounts.'};
      }
      if (params.role === 'Admin' && sessionRef.current.role !== 'MASTER_ADMIN') {
        return {ok: false, message: 'Only Master Admin can create or edit Admin accounts.'};
      }
      const cleanUsername = params.username.trim().toLowerCase();
      if (!cleanUsername) {
        return {ok: false, message: 'Enter a valid username.'};
      }
      const cleanEmail = params.recoveryEmail?.trim().toLowerCase() || '';
      if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
        return {ok: false, message: 'Enter a valid Gmail / email address.'};
      }
      if (!params.displayName.trim()) {
        return {ok: false, message: 'Enter a display name.'};
      }
      if (params.password.length < 8) {
        return {ok: false, message: 'Password must be at least 8 characters.'};
      }
      if (params.recoveryPin?.trim()) {
        const pinCheck = validateStrongRecoveryPin(params.recoveryPin);
        if (!pinCheck.ok) {
          return {ok: false, message: pinCheck.message};
        }
      }
      const duplicate = snapshotRef.current.credentials.find(
        (c) =>
          !c.deletedAt &&
          c.username.trim().toLowerCase() === cleanUsername &&
          (!params.accountId || c.accountId !== params.accountId),
      );
      if (duplicate) {
        return {ok: false, message: 'That username is already in use. Choose another username.'};
      }
      if (
        cleanEmail &&
        snapshotRef.current.credentials.some(
          (c) =>
            !c.deletedAt &&
            c.recoveryEmail?.trim().toLowerCase() === cleanEmail &&
            (!params.accountId || c.accountId !== params.accountId),
        )
      ) {
        return {ok: false, message: 'That recovery Gmail address is already linked to another account.'};
      }
      const existingById = params.accountId
        ? snapshotRef.current.credentials.find((c) => c.accountId === params.accountId)
        : undefined;
      const cred = await createCredentialRecord({
        accountId: params.accountId || `ACC-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
        username: cleanUsername,
        displayName: params.displayName.trim(),
        role: params.role,
        teacherId: params.teacherId,
        studentId: params.studentId,
        password: params.password,
        recoveryPin: params.recoveryPin?.trim() || undefined,
        recoveryPhone: params.recoveryPhone?.trim() || existingById?.recoveryPhone || undefined,
        recoveryEmail: cleanEmail || existingById?.recoveryEmail || undefined,
        disabled: existingById?.disabled ?? false,
        canEnrollStudents:
          params.role === 'Teacher'
            ? (params.canEnrollStudents ?? existingById?.canEnrollStudents ?? false)
            : false,
        sessionEpoch: existingById ? Math.max(1, Number(existingById.sessionEpoch || 1)) + 1 : 1,
        deviceId: deviceIdRef.current,
      });
      const exists = snapshotRef.current.credentials.some(
        (c) => c.accountId === cred.accountId,
      );
      const nextCredentials = exists
        ? snapshotRef.current.credentials.map((c) =>
            c.accountId === cred.accountId ? cred : c,
          )
        : [...snapshotRef.current.credentials, cred];
      const nextOutbox = enqueueOutbox(
        snapshotRef.current.syncOutbox,
        'credentials',
        cred.accountId,
        'upsert',
        cred,
      );
      snapshotRef.current = {
        ...snapshotRef.current,
        credentials: nextCredentials,
        syncOutbox: nextOutbox,
      };
      setSnapshot(snapshotRef.current);
      await flushSaveNow();

      const flushRes = await flushPendingCredentialOutbox(undefined, [cred]);
      if (flushRes.banned) {
        return {ok: false, message: 'This device has been banned by the school Admin.'};
      }
      if (flushRes.attempted && flushRes.ok) {
        showToast('Saved & synced to cloud');
        return {ok: true, synced: true, message: 'Saved & synced to cloud'};
      }
      showToast('Saved offline • queued for sync');
      return {ok: true, synced: false, message: 'Saved offline • queued for sync'};
    },
    [flushPendingCredentialOutbox, flushSaveNow, isAdmin, showToast],
  );

  const upsertStudentPortalCredential = useCallback(
    async (
      studentId: string,
      password: string,
      displayNameOverride?: string,
    ): Promise<{ok: boolean; message: string; synced?: boolean}> => {
      if (!isAdmin) {
        return {ok: false, message: 'Only Admin accounts can set student portal passwords.'};
      }
      const cleanId = studentId.trim();
      if (!cleanId) {
        return {ok: false, message: 'Select a valid student ID.'};
      }
      if (password.length < 8) {
        return {ok: false, message: 'Student portal password must be at least 8 characters.'};
      }
      const student = snapshotRef.current.students.find(
        (s) => !s.deletedAt && s.id.trim().toUpperCase() === cleanId.toUpperCase(),
      );
      const displayName = displayNameOverride?.trim() || student?.fullName || cleanId;
      const existing = snapshotRef.current.credentials.find(
        (c) =>
          !c.deletedAt &&
          c.role === 'Student' &&
          c.studentId?.trim().toUpperCase() === cleanId.toUpperCase(),
      );
      return upsertCredential({
        accountId: existing?.accountId,
        username: cleanId.toLowerCase(),
        displayName,
        role: 'Student',
        studentId: cleanId,
        password,
      });
    },
    [isAdmin, upsertCredential],
  );

  const toggleAccountDisabled = useCallback(
    async (
      accountId: string,
      disabled: boolean,
    ): Promise<{ok: boolean; message: string}> => {
      if (!isAdmin) {
        return {ok: false, message: 'Only Admin accounts can manage account status.'};
      }
      const target = snapshotRef.current.credentials.find(
        (c) => c.accountId === accountId && !c.deletedAt,
      );
      if (!target) {
        return {ok: false, message: 'Account not found.'};
      }
      if (target.accountId === sessionRef.current.accountId && disabled) {
        return {ok: false, message: 'You cannot disable the active Admin account.'};
      }
      if (!isMasterAdmin && (target.role === 'Admin' || target.role === 'MASTER_ADMIN')) {
        return {ok: false, message: 'Only Master Admin can disable or enable Admin accounts.'};
      }
      const now = new Date().toISOString();
      const updated: SchoolCredential = {
        ...target,
        disabled,
        sessionEpoch: Math.max(1, Number(target.sessionEpoch || 1)) + 1,
        updatedAt: now,
        deviceId: deviceIdRef.current,
      };
      snapshotRef.current = {
        ...snapshotRef.current,
        credentials: snapshotRef.current.credentials.map((c) =>
          c.accountId === updated.accountId ? updated : c,
        ),
        syncOutbox: enqueueOutbox(
          snapshotRef.current.syncOutbox,
          'credentials',
          updated.accountId,
          'upsert',
          updated,
        ),
      };
      setSnapshot(snapshotRef.current);
      await flushSaveNow();

      const flushRes = await flushPendingCredentialOutbox(undefined, [updated]);
      if (flushRes.banned) {
        return {ok: false, message: 'This device has been banned by the school Admin.'};
      }
      if (flushRes.attempted && flushRes.ok) {
        const msg = disabled
          ? 'Account disabled • Saved & synced to cloud'
          : 'Account enabled • Saved & synced to cloud';
        showToast(msg);
        return {ok: true, message: msg};
      }
      const msg = disabled
        ? 'Account disabled • Saved offline'
        : 'Account enabled • Saved offline';
      showToast(msg);
      return {ok: true, message: msg};
    },
    [flushPendingCredentialOutbox, flushSaveNow, isAdmin, isMasterAdmin, showToast],
  );

  const deleteCredentialAccount = useCallback(
    async (accountId: string): Promise<{ok: boolean; message: string}> => {
      if (!isAdmin) {
        return {ok: false, message: 'Only Admin accounts can delete portal accounts.'};
      }
      const target = snapshotRef.current.credentials.find(
        (c) => c.accountId === accountId && !c.deletedAt,
      );
      if (!target) {
        return {ok: false, message: 'Account not found.'};
      }
      if (
        target.role === 'MASTER_ADMIN' ||
        target.username.trim().toLowerCase() === 'harun_zaqx'
      ) {
        return {ok: false, message: 'The MASTER_ADMIN account cannot be deleted.'};
      }
      if (target.accountId === sessionRef.current.accountId) {
        return {ok: false, message: 'You cannot delete the currently signed-in account.'};
      }
      if (!isMasterAdmin && target.role === 'Admin') {
        return {ok: false, message: 'Only Master Admin can delete Admin accounts.'};
      }
      const now = new Date().toISOString();
      const deletedRecord: SchoolCredential = {
        ...target,
        disabled: true,
        deletedAt: now,
        canEnrollStudents: false,
        sessionEpoch: Math.max(1, Number(target.sessionEpoch || 1)) + 1,
        updatedAt: now,
        deviceId: deviceIdRef.current,
      };
      const nextCredentials = snapshotRef.current.credentials.map((c) =>
        c.accountId === deletedRecord.accountId ? deletedRecord : c,
      );
      snapshotRef.current = {
        ...snapshotRef.current,
        credentials: nextCredentials,
        syncOutbox: enqueueOutbox(
          snapshotRef.current.syncOutbox,
          'credentials',
          deletedRecord.accountId,
          'delete',
          deletedRecord,
        ),
      };
      setSnapshot(snapshotRef.current);
      await saveEncryptedCredentialsVault(nextCredentials);
      await flushSaveNow();

      const flushRes = await flushPendingCredentialOutbox(undefined, [deletedRecord]);
      logAudit('Account Deleted', `${target.displayName} (@${target.username}, ${target.role})`);
      if (flushRes.banned) {
        return {ok: false, message: 'This device has been banned by the school Admin.'};
      }
      if (flushRes.attempted && flushRes.ok) {
        const msg = `Deleted account @${target.username} • Synced to cloud`;
        showToast(msg);
        return {ok: true, message: msg};
      }
      const msg = `Deleted account @${target.username} • Saved offline (queued for sync)`;
      showToast(msg);
      return {ok: true, message: msg};
    },
    [flushPendingCredentialOutbox, flushSaveNow, isAdmin, isMasterAdmin, logAudit, showToast],
  );

  const updateAccountRecoveryPhone = useCallback(
    async (
      accountId: string,
      recoveryPhone: string,
    ): Promise<{ok: boolean; message: string}> => {
      if (!isAdmin) {
        return {ok: false, message: 'Only Admin accounts can update recovery phone numbers.'};
      }
      const target = snapshotRef.current.credentials.find(
        (c) => c.accountId === accountId && !c.deletedAt,
      );
      if (!target) {
        return {ok: false, message: 'Account not found.'};
      }
      if (!isMasterAdmin && (target.role === 'Admin' || target.role === 'MASTER_ADMIN')) {
        return {
          ok: false,
          message: 'Only Master Admin can update recovery phone numbers for Admin accounts.',
        };
      }
      const cleanPhone = recoveryPhone.trim() ? normalizePhone(recoveryPhone) : '';
      if (cleanPhone && !isValidEthiopianPhone(cleanPhone)) {
        return {
          ok: false,
          message: 'Enter a valid Ethiopian phone number (e.g., 0912345678 or +251912345678).',
        };
      }
      const now = new Date().toISOString();
      const updated: SchoolCredential = {
        ...target,
        recoveryPhone: cleanPhone || undefined,
        updatedAt: now,
        deviceId: deviceIdRef.current,
      };
      snapshotRef.current = {
        ...snapshotRef.current,
        credentials: snapshotRef.current.credentials.map((c) =>
          c.accountId === updated.accountId ? updated : c,
        ),
        syncOutbox: enqueueOutbox(
          snapshotRef.current.syncOutbox,
          'credentials',
          updated.accountId,
          'upsert',
          updated,
        ),
      };
      setSnapshot(snapshotRef.current);
      await flushSaveNow();

      const flushRes = await flushPendingCredentialOutbox(undefined, [updated]);
      if (flushRes.banned) {
        return {ok: false, message: 'This device has been banned by the school Admin.'};
      }
      if (flushRes.attempted && flushRes.ok) {
        const msg = cleanPhone
          ? 'Recovery phone updated • Synced to cloud'
          : 'Recovery phone cleared • Synced to cloud';
        showToast(msg);
        return {ok: true, message: msg};
      }
      const msg = cleanPhone
        ? 'Recovery phone updated • Saved offline'
        : 'Recovery phone cleared • Saved offline';
      showToast(msg);
      return {ok: true, message: msg};
    },
    [flushPendingCredentialOutbox, flushSaveNow, isAdmin, isMasterAdmin, showToast],
  );

  const updateAccountRecoveryEmail = useCallback(
    async (
      accountId: string,
      recoveryEmail: string,
    ): Promise<{ok: boolean; message: string}> => {
      if (!isAdmin) {
        return {ok: false, message: 'Only Admin accounts can update recovery Gmail addresses.'};
      }
      const target = snapshotRef.current.credentials.find(
        (c) => c.accountId === accountId && !c.deletedAt,
      );
      if (!target) {
        return {ok: false, message: 'Account not found.'};
      }
      if (!isMasterAdmin && (target.role === 'Admin' || target.role === 'MASTER_ADMIN')) {
        return {
          ok: false,
          message: 'Only Master Admin can update recovery Gmail addresses for Admin accounts.',
        };
      }
      const cleanEmail = recoveryEmail.trim().toLowerCase();
      if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
        return {
          ok: false,
          message: 'Enter a valid Gmail / email address (e.g., name@gmail.com).',
        };
      }
      if (
        cleanEmail &&
        snapshotRef.current.credentials.some(
          (c) =>
            !c.deletedAt &&
            c.accountId !== accountId &&
            c.recoveryEmail?.trim().toLowerCase() === cleanEmail,
        )
      ) {
        return {
          ok: false,
          message: 'That recovery Gmail address is already linked to another account.',
        };
      }
      const now = new Date().toISOString();
      const updated: SchoolCredential = {
        ...target,
        recoveryEmail: cleanEmail || undefined,
        updatedAt: now,
        deviceId: deviceIdRef.current,
      };
      snapshotRef.current = {
        ...snapshotRef.current,
        credentials: snapshotRef.current.credentials.map((c) =>
          c.accountId === updated.accountId ? updated : c,
        ),
        syncOutbox: enqueueOutbox(
          snapshotRef.current.syncOutbox,
          'credentials',
          updated.accountId,
          'upsert',
          updated,
        ),
      };
      setSnapshot(snapshotRef.current);
      await flushSaveNow();

      const flushRes = await flushPendingCredentialOutbox(undefined, [updated]);
      if (flushRes.banned) {
        return {ok: false, message: 'This device has been banned by the school Admin.'};
      }
      if (flushRes.attempted && flushRes.ok) {
        const msg = cleanEmail
          ? 'Recovery Gmail updated • Synced to cloud'
          : 'Recovery Gmail cleared • Synced to cloud';
        showToast(msg);
        return {ok: true, message: msg};
      }
      const msg = cleanEmail
        ? 'Recovery Gmail updated • Saved offline'
        : 'Recovery Gmail cleared • Saved offline';
      showToast(msg);
      return {ok: true, message: msg};
    },
    [flushPendingCredentialOutbox, flushSaveNow, isAdmin, isMasterAdmin, showToast],
  );

  const verifyActiveMasterPassword = useCallback(
    async (password: string): Promise<{ok: boolean; message: string}> => {
      if (
        sessionRef.current.role !== 'MASTER_ADMIN' &&
        sessionRef.current.username?.trim().toLowerCase() !== 'harun_zaqx'
      ) {
        return {ok: false, message: 'Master Admin access required.'};
      }
      if (!password) {
        return {ok: false, message: 'Enter your Master Admin password.'};
      }
      const cloudCfg = snapshotRef.current.settings.cloudSync;
      const masterEndpoint = normalizeEndpoint(
        cloudCfg.endpointUrl ||
          resolveCloudflareSyncUrl() ||
          DEFAULT_CLOUDFLARE_SYNC_URL,
      );
      if (navigator.onLine && masterEndpoint) {
        const res = await authenticateMasterAdmin(
          masterEndpoint,
          {
            username: sessionRef.current.username || 'Harun_ZaqX',
            password,
            deviceId: deviceIdRef.current,
            deviceLabel: getDefaultDeviceLabel(),
            platformSummary: getDevicePlatformSummary(),
          },
          cloudCfg.publicKey,
        );
        if (res.banned) {
          await enforceDeviceBan(res.banReason);
          return {ok: false, message: 'This device has been banned by the school Admin.'};
        }
        if (res.ok) {
          return {ok: true, message: 'Capture unlocked for 60 seconds.'};
        }
        if (res.rateLimited) {
          return {ok: false, message: res.error || 'Too many attempts. Wait a minute.'};
        }
        // Only fall through to local check if network error is suspected; invalid credentials reject immediately
        if (res.error && !/network|fetch|reach|timeout/i.test(res.error)) {
          return {ok: false, message: res.error || 'Incorrect Master Admin password.'};
        }
      }
      const localMaster = snapshotRef.current.credentials.find(
        (c) =>
          !c.deletedAt &&
          (c.role === 'MASTER_ADMIN' ||
            c.username.trim().toLowerCase() === 'harun_zaqx'),
      );
      if (localMaster && (await verifyCredentialPassword(localMaster, password))) {
        return {ok: true, message: 'Capture unlocked for 60 seconds.'};
      }
      return {
        ok: false,
        message: navigator.onLine
          ? 'Incorrect Master Admin password.'
          : 'Connect online to verify Master Admin capture unlock.',
      };
    },
    [enforceDeviceBan],
  );

  const getLockedSignInAccounts = useCallback(async (): Promise<LockedSignInAccountEntry[]> => {
    return await getAllOfflineAuthLockouts();
  }, []);

  const clearSignInLockout = useCallback(
    async (
      targetUsername?: string,
    ): Promise<{ok: boolean; clearedCount: number; message: string}> => {
      const clean = (targetUsername || '').trim();
      if (clean) {
        await clearOfflineAuthLockout(clean);
        const msg = `Cleared local sign-in lockout for ${clean}.`;
        showToast(msg);
        return {ok: true, clearedCount: 1, message: msg};
      }
      const clearedCount = await clearAllOfflineAuthLockouts();
      const msg =
        clearedCount > 0
          ? `Cleared ${clearedCount} local sign-in lockout(s).`
          : 'No active local sign-in lockouts found.';
      showToast(msg);
      return {ok: true, clearedCount, message: msg};
    },
    [showToast],
  );

  const toggleTeacherCanEnrollStudents = useCallback(
    async (
      accountId: string,
      allow: boolean,
    ): Promise<{ok: boolean; message: string}> => {
      if (!isAdmin) {
        return {ok: false, message: 'Only Admin accounts can change teacher permissions.'};
      }
      const target = snapshotRef.current.credentials.find(
        (c) => c.accountId === accountId && c.role === 'Teacher' && !c.deletedAt,
      );
      if (!target) {
        return {ok: false, message: 'Teacher account not found.'};
      }
      const now = new Date().toISOString();
      const updated: SchoolCredential = {
        ...target,
        canEnrollStudents: Boolean(allow),
        sessionEpoch: !allow
          ? Math.max(1, Number(target.sessionEpoch || 1)) + 1
          : Math.max(1, Number(target.sessionEpoch || 1)),
        updatedAt: now,
        deviceId: deviceIdRef.current,
      };
      snapshotRef.current = {
        ...snapshotRef.current,
        credentials: snapshotRef.current.credentials.map((c) =>
          c.accountId === updated.accountId ? updated : c,
        ),
        syncOutbox: enqueueOutbox(
          snapshotRef.current.syncOutbox,
          'credentials',
          updated.accountId,
          'upsert',
          updated,
        ),
      };
      setSnapshot(snapshotRef.current);
      await flushSaveNow();

      const flushRes = await flushPendingCredentialOutbox(undefined, [updated]);
      if (flushRes.banned) {
        return {ok: false, message: 'This device has been banned by the school Admin.'};
      }
      if (flushRes.attempted && flushRes.ok) {
        const msg = allow
          ? 'Student enrollment enabled for teacher.'
          : 'Student enrollment revoked; teacher session refreshed.';
        showToast(msg);
        return {ok: true, message: msg};
      }
      const msg = allow
        ? 'Student enrollment enabled offline.'
        : 'Student enrollment revoked offline.';
      showToast(msg);
      return {ok: true, message: msg};
    },
    [flushPendingCredentialOutbox, flushSaveNow, isAdmin, showToast],
  );

  const importCredentialsList = useCallback(
    async (creds: SchoolCredential[]) => {
      const baseCreds =
        snapshotRef.current.credentials.length > 0
          ? snapshotRef.current.credentials
          : await loadDecryptedCredentialsVault();
      const merged = mergeCredentials(baseCreds, creds);
      await saveEncryptedCredentialsVault(merged);
      snapshotRef.current = {
        ...snapshotRef.current,
        credentials: credentialsVaultLockedRef.current ? [] : merged,
      };
      setSnapshot(snapshotRef.current);
      await flushSaveNow();
      showToast(`Merged ${creds.length} credential record(s)`);
    },
    [flushSaveNow, showToast],
  );

  const changeCurrentPassword = useCallback(
    async (
      currentPassword: string,
      newPassword: string,
      newRecoveryPin?: string,
      signOutOtherDevices = false,
      recoveryPhone?: string,
      recoveryEmail?: string,
    ) => {
      const hasNewPassword = newPassword.trim().length > 0;
      const hasNewPin = Boolean(newRecoveryPin?.trim());
      const hasRecoveryPhone = typeof recoveryPhone === 'string';
      const hasRecoveryEmail = typeof recoveryEmail === 'string';
      const cleanEmail = hasRecoveryEmail ? recoveryEmail!.trim().toLowerCase() : '';

      if (hasNewPassword && newPassword.trim().length < 8) {
        return {ok: false, message: 'New password must be at least 8 characters.'};
      }
      if (hasNewPin) {
        const pinCheck = validateStrongRecoveryPin(newRecoveryPin!);
        if (!pinCheck.ok) {
          return {ok: false, message: pinCheck.message};
        }
      }
      if (hasRecoveryEmail && cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
        return {ok: false, message: 'Enter a valid Gmail / email address (e.g., name@gmail.com).'};
      }
      if (!hasNewPassword && !hasNewPin && !hasRecoveryPhone && !hasRecoveryEmail) {
        return {
          ok: false,
          message: 'Enter a new password (min 8 chars) or update your Recovery PIN / Phone / Gmail.',
        };
      }

      if (sessionRef.current.role === 'MASTER_ADMIN') {
        if (!navigator.onLine) {
          return {
            ok: false,
            message: 'Connect to the internet to update this account security settings.',
          };
        }
        const effectiveCfg = resolveEffectiveCloudSyncConfig(snapshotRef.current.settings.cloudSync);
        if (!normalizeEndpoint(effectiveCfg.endpointUrl)) {
          return {ok: false, message: 'Cloud Worker URL is not configured.'};
        }
        const res = await changeMasterAdminPassword(effectiveCfg, deviceIdRef.current, {
          currentPassword,
          newPassword: hasNewPassword ? newPassword : '',
          newRecoveryPin: newRecoveryPin?.trim() ? newRecoveryPin.trim() : undefined,
          recoveryPhone: hasRecoveryPhone ? recoveryPhone.trim() : undefined,
          recoveryEmail: hasRecoveryEmail ? cleanEmail : undefined,
          signOutOtherDevices,
        });
        if (!res.ok) {
          return {ok: false, message: res.error || 'Invalid credentials.'};
        }
        const nextEpoch = Math.max(
          1,
          Number(res.sessionEpoch || activeAccountEpochRef.current || 1),
        );
        activeAccountEpochRef.current = nextEpoch;
        writeLocalSessionEpoch(nextEpoch);
        setSession((prev) => {
          const updated = {...prev, sessionEpoch: nextEpoch};
          persistSessionMeta(updated);
          return updated;
        });
        const label = hasNewPassword ? 'Password & recovery settings' : 'Recovery settings';
        return {
          ok: true,
          message: signOutOtherDevices && hasNewPassword
            ? `${label} updated securely on cloud • Other devices signed out.`
            : `${label} updated securely on cloud.`,
        };
      }

      const cred = snapshotRef.current.credentials.find(
        (c) => c.accountId === sessionRef.current.accountId,
      );
      if (!cred) return {ok: false, message: 'Invalid credentials.'};
      if (!(await verifyCredentialPassword(cred, currentPassword))) {
        return {ok: false, message: 'Invalid credentials.'};
      }

      let updated: SchoolCredential;
      if (hasNewPassword) {
        updated = await updateCredentialPassword(
          cred,
          newPassword,
          deviceIdRef.current,
          newRecoveryPin?.trim() ? newRecoveryPin.trim() : undefined,
          {
            recoveryPhone: hasRecoveryPhone ? recoveryPhone : undefined,
            recoveryEmail: hasRecoveryEmail ? cleanEmail : undefined,
          },
        );
      } else {
        const now = new Date().toISOString();
        const nextRecoveryPinHash = hasNewPin
          ? await hashRecoveryPin(newRecoveryPin!.trim())
          : cred.recoveryPinHash;
        const nextRecoveryPhone = hasRecoveryPhone
          ? recoveryPhone!.trim() || undefined
          : cred.recoveryPhone;
        const nextRecoveryEmail = hasRecoveryEmail
          ? cleanEmail || undefined
          : cred.recoveryEmail;
        const nextEpoch = signOutOtherDevices
          ? Math.max(1, Number(cred.sessionEpoch || 1)) + 1
          : Math.max(1, Number(cred.sessionEpoch || 1));
        updated = {
          ...cred,
          recoveryPinHash: nextRecoveryPinHash,
          ...(nextRecoveryPhone ? {recoveryPhone: nextRecoveryPhone} : {recoveryPhone: undefined}),
          ...(nextRecoveryEmail ? {recoveryEmail: nextRecoveryEmail} : {recoveryEmail: undefined}),
          sessionEpoch: nextEpoch,
          updatedAt: now,
          deviceId: deviceIdRef.current,
        };
      }

      activeAccountEpochRef.current = Math.max(1, Number(updated.sessionEpoch || 1));
      snapshotRef.current = {
        ...snapshotRef.current,
        credentials: snapshotRef.current.credentials.map((c) =>
          c.accountId === updated.accountId ? updated : c,
        ),
        syncOutbox: enqueueOutbox(
          snapshotRef.current.syncOutbox,
          'credentials',
          updated.accountId,
          'upsert',
          updated,
        ),
      };
      setSnapshot(snapshotRef.current);
      await flushSaveNow();

      const flushRes = await flushPendingCredentialOutbox(undefined, [updated]);
      if (flushRes.banned) {
        return {ok: false, message: 'This device has been banned by the school Admin.'};
      }
      let cloudSuffix = '';
      if (flushRes.attempted && flushRes.ok) {
        cloudSuffix = ' • Synced to cloud';
        if (signOutOtherDevices && flushRes.cloudCfg.provider === 'cloudflare-worker') {
          await manageConnectedDevice(
            flushRes.cloudCfg,
            {action: 'logout_others', excludeDeviceId: deviceIdRef.current},
            deviceIdRef.current,
          );
          if (isAdmin) void refreshConnectedDevices();
          cloudSuffix += ' • Other devices signed out';
        }
      } else {
        cloudSuffix = ' • Saved offline (queued for sync)';
      }
      const actionLabel = hasNewPassword ? 'Password updated' : 'Recovery settings updated';
      return {ok: true, message: `${actionLabel} securely${cloudSuffix}.`};
    },
    [flushPendingCredentialOutbox, flushSaveNow, isAdmin, persistSessionMeta, refreshConnectedDevices],
  );

  const adminResetAccountPassword = useCallback(
    async (params: {
      accountId: string;
      newPassword: string;
      newRecoveryPin?: string;
      recoveryPhone?: string;
      recoveryEmail?: string;
      signOutOtherDevices?: boolean;
    }) => {
      if (!isAdmin) {
        return {ok: false, message: 'Only Admin accounts can reset account passwords.'};
      }
      if (params.newPassword.trim().length < 8) {
        return {ok: false, message: 'New password must be at least 8 characters.'};
      }
      if (params.newRecoveryPin?.trim()) {
        const pinCheck = validateStrongRecoveryPin(params.newRecoveryPin);
        if (!pinCheck.ok) {
          return {ok: false, message: pinCheck.message};
        }
      }
      const target = snapshotRef.current.credentials.find(
        (c) => c.accountId === params.accountId && !c.deletedAt,
      );
      if (!target) return {ok: false, message: 'Selected account not found.'};

      const updated = await updateCredentialPassword(
        target,
        params.newPassword,
        deviceIdRef.current,
        params.newRecoveryPin?.trim() ? params.newRecoveryPin.trim() : undefined,
        {
          recoveryPhone: typeof params.recoveryPhone === 'string' ? params.recoveryPhone : undefined,
          recoveryEmail: typeof params.recoveryEmail === 'string' ? params.recoveryEmail : undefined,
        },
      );
      if (target.accountId === sessionRef.current.accountId) {
        activeAccountEpochRef.current = Math.max(1, Number(updated.sessionEpoch || 1));
      }
      snapshotRef.current = {
        ...snapshotRef.current,
        credentials: snapshotRef.current.credentials.map((c) =>
          c.accountId === updated.accountId ? updated : c,
        ),
        syncOutbox: enqueueOutbox(
          snapshotRef.current.syncOutbox,
          'credentials',
          updated.accountId,
          'upsert',
          updated,
        ),
      };
      setSnapshot(snapshotRef.current);
      await flushSaveNow();

      const flushRes = await flushPendingCredentialOutbox(undefined, [updated]);
      if (flushRes.banned) {
        return {ok: false, message: 'This device has been banned by the school Admin.'};
      }
      let cloudSuffix = ' • Saved offline (queued for sync)';
      if (flushRes.attempted && flushRes.ok) {
        cloudSuffix = ' • Saved & synced to cloud';
        if (
          params.signOutOtherDevices &&
          flushRes.cloudCfg.provider === 'cloudflare-worker'
        ) {
          await manageConnectedDevice(
            flushRes.cloudCfg,
            {action: 'logout_others', excludeDeviceId: deviceIdRef.current},
            deviceIdRef.current,
          );
          void refreshConnectedDevices();
          cloudSuffix += ' • Other active devices signed out';
        }
      }
      showToast(`Password reset${cloudSuffix}`);
      return {
        ok: true,
        message: `Password reset${cloudSuffix}.`,
      };
    },
    [flushPendingCredentialOutbox, flushSaveNow, isAdmin, refreshConnectedDevices, showToast],
  );

  const replaceImportedData = useCallback(
    async (patch: Partial<SchoolDatabaseSnapshot>) => {
      if (!isAdmin) {
        showToast('Only Admin accounts can restore backups.');
        return;
      }
      setSnapshot((curr) => ({
        ...curr,
        ...patch,
        settings: {
          ...curr.settings,
          ...(patch.settings || {}),
          isPureDemoSeed: false,
        },
      }));
      await new Promise((r) => setTimeout(r, 30));
      await flushSaveNow();
      showToast('Imported records saved offline');
    },
    [flushSaveNow, isAdmin, showToast],
  );

  const performYearRollover = useCallback(
    async (nextAcademicYear: string) => {
      await executeAcademicRollover({
        nextYearEc: nextAcademicYear,
        grade9SectionCount: 1,
        decisions: [],
      });
    },
    [executeAcademicRollover],
  );

  const clearDemoDataAndStartFresh = useCallback(
    async (adminPassword: string) => {
      if (!isAdmin) return {ok: false, message: 'Only Admin accounts can clear demo data.'};
      if (snapshotRef.current.settings.demoDataPurgedAt) {
        return {ok: false, message: 'Demo data purge was already completed permanently.'};
      }
      const adminCred = snapshotRef.current.credentials.find(
        (c) => c.accountId === sessionRef.current.accountId,
      );
      if (!adminCred || !(await verifyCredentialPassword(adminCred, adminPassword))) {
        return {ok: false, message: 'Incorrect Admin password.'};
      }

      const cloudCfg = snapshotRef.current.settings.cloudSync;
      const endpoint = normalizeEndpoint(cloudCfg.endpointUrl);
      const hasCloudflareSync =
        cloudCfg.enabled && cloudCfg.provider === 'cloudflare-worker' && Boolean(endpoint);

      if (hasCloudflareSync && !navigator.onLine) {
        return {
          ok: false,
          message:
            'Device is offline. Connect to the internet to clear local IndexedDB and Cloudflare D1/R2 together.',
        };
      }

      let purgedAt = new Date().toISOString();
      let cloudPurged = false;

      if (hasCloudflareSync && navigator.onLine) {
        const cloudRes = await purgeCloudDemoData(cloudCfg, deviceIdRef.current);
        if (cloudRes.banned) {
          await enforceDeviceBan(cloudRes.banReason);
          return {
            ok: false,
            message: 'This device has been banned by the school Admin.',
          };
        }
        if (!cloudRes.ok) {
          return {ok: false, message: cloudRes.message};
        }
        purgedAt = cloudRes.purgedAt || purgedAt;
        cloudPurged = true;
      }

      const wiped: SchoolDatabaseSnapshot = {
        ...snapshotRef.current,
        students: [],
        teachers: [],
        marks: [],
        attendance: [],
        timetable: [],
        academicArchives: [],
        schoolYearHistory: [],
        previousTranscripts: [],
        directorLogs: [],
        idCardPdfs: {},
        idCardSnaps: {},
        syncOutbox: [],
        conflicts: [],
        settings: {
          ...snapshotRef.current.settings,
          nextStudentSeq: 1,
          nextTeacherSeq: 1,
          demoDataPurgedAt: purgedAt,
          isPureDemoSeed: false,
          cloudSync: cloudPurged
            ? {
                ...snapshotRef.current.settings.cloudSync,
                lastSyncedAt: purgedAt,
                lastCloudSyncAt: purgedAt,
                lastSyncedEndpoint: endpoint,
              }
            : snapshotRef.current.settings.cloudSync,
        },
      };

      snapshotRef.current = wiped;
      setSnapshot(wiped);
      setUndoStack([]);
      setUndoToast(null);
      await saveSnapshotToStorage(wiped);
      setAutoSaveStatus(`Auto-Saved Offline • ${formatShortTime(purgedAt)}`);

      if (cloudPurged) {
        await pushSanitizedSettingsRecord(wiped);
        const msg = 'Cleared local & cloud test data • Ready for real enrollment';
        setLastSyncMessage(msg);
        setUpdateCheck({status: 'up-to-date', message: msg, checkedAt: purgedAt});
        showToast(msg);
        return {ok: true, message: msg};
      }

      const localMsg = 'Cleared local test data offline • Sequences reset to ENR-0001 / TCH-0001.';
      showToast(localMsg);
      return {ok: true, message: localMsg};
    },
    [enforceDeviceBan, isAdmin, showToast],
  );

  const runSyncWithSingleFlight = useCallback(
    async <T,>(
      kind: 'sync' | 'upload' | 'creds',
      runner: () => Promise<T>,
    ): Promise<T | undefined> => {
      while (syncFlightRef.current) {
        const current = syncFlightRef.current;
        if (kind === 'sync' && (current.kind === 'sync' || current.kind === 'upload')) {
          await current.promise.catch(() => undefined);
          return undefined;
        }
        if (kind === 'upload' && current.kind === 'upload') {
          await current.promise.catch(() => undefined);
          return undefined;
        }
        if (kind === 'creds' && current.kind === 'creds') {
          return (await current.promise) as T;
        }
        await current.promise.catch(() => undefined);
      }

      let flightPromise: Promise<T> | null = null;
      flightPromise = (async () => {
        setIsSyncing(true);
        if (kind === 'upload') {
          setIsUploading(true);
        }
        try {
          return await runner();
        } finally {
          setIsSyncing(false);
          if (kind === 'upload') {
            setIsUploading(false);
          }
          setSyncProgress(null);
          if (syncFlightRef.current?.promise === flightPromise) {
            syncFlightRef.current = null;
          }
        }
      })();

      syncFlightRef.current = {kind, promise: flightPromise};
      return await flightPromise;
    },
    [],
  );

  const pullCredentialsNow = useCallback(
    async (configOverride?: CloudSyncConfig) => {
      const res = await runSyncWithSingleFlight('creds', async () => {
        const effectiveCfg = resolveEffectiveCloudSyncConfig(
          configOverride ?? snapshotRef.current.settings.cloudSync,
        );
        if (configOverride) {
          saveCloudSyncMirror(effectiveCfg);
        }
        // Always push any pending local credential edits/resets before pulling remote records
        const flushRes = await flushPendingCredentialOutbox(effectiveCfg);
        if (flushRes.banned) {
          return {
            ok: false,
            count: 0,
            message: 'This device has been banned by the school Admin.',
          };
        }
        const pull = await pullRemoteCredentials(effectiveCfg, deviceIdRef.current);
        const friendlyPullMessage = pull.ok
          ? pull.credentials.length > 0
            ? 'Account records updated. Ready to sign in.'
            : 'No active portal accounts found yet. Contact the School Administrator.'
          : pull.message;
        setLastSyncMessage(friendlyPullMessage);
        if (pull.ok) {
          const baseCreds =
            snapshotRef.current.credentials.length > 0
              ? snapshotRef.current.credentials
              : await loadDecryptedCredentialsVault();
          const merged =
            pull.credentials.length > 0
              ? mergeCredentials(baseCreds, pull.credentials)
              : baseCreds;
          await saveEncryptedCredentialsVault(merged);
          const nextCloudSync: CloudSyncConfig = {
            ...effectiveCfg,
            lastCredentialPullAt: new Date().toISOString(),
          };
          saveCloudSyncMirror(nextCloudSync);
          snapshotRef.current = {
            ...snapshotRef.current,
            credentials: credentialsVaultLockedRef.current ? [] : merged,
            settings: {
              ...snapshotRef.current.settings,
              cloudSync: nextCloudSync,
            },
          };
          setSnapshot(snapshotRef.current);
          await flushSaveNow();
          if (pull.credentials.length > 0) {
            showToast('Account records updated. Ready to sign in.');
          }
        }
        return {
          ok: pull.ok,
          count: pull.credentials.length,
          message: friendlyPullMessage,
        };
      });
      return (
        res ?? {
          ok: false,
          count: 0,
          message: 'Another sync request is already running.',
        }
      );
    },
    [flushPendingCredentialOutbox, flushSaveNow, runSyncWithSingleFlight, showToast],
  );

  const pushCredentialsNow = useCallback(
    async (configOverride?: CloudSyncConfig) => {
      const res = await runSyncWithSingleFlight('creds', async () => {
        const effectiveCfg = resolveEffectiveCloudSyncConfig(
          configOverride ?? snapshotRef.current.settings.cloudSync,
        );
        const flushRes = await flushPendingCredentialOutbox(effectiveCfg);
        if (flushRes.banned) {
          return {
            ok: false,
            pushedCount: 0,
            message: 'This device has been banned by the school Admin.',
          };
        }
        if (!flushRes.attempted) {
          return {
            ok: true,
            pushedCount: 0,
            message: 'Credentials are up to date with Cloud D1.',
          };
        }
        return {
          ok: flushRes.ok,
          pushedCount: flushRes.pushedCount,
          message: flushRes.ok
            ? `Pushed ${flushRes.pushedCount} credential update(s) to Cloud D1.`
            : 'Could not push pending credentials to Cloud D1.',
        };
      });
      return (
        res ?? {
          ok: false,
          pushedCount: 0,
          message: 'Another sync request is already running.',
        }
      );
    },
    [flushPendingCredentialOutbox, runSyncWithSingleFlight],
  );

  const hasLocalAdmin = useMemo(
    () =>
      snapshot.credentials.some(
        (c) => c.role === 'Admin' && !c.deletedAt && !c.disabled,
      ),
    [snapshot.credentials],
  );

  const reconcileRemoteAdminBootstrap = useCallback(
    async (endpointOverride?: string) => {
      if (!navigator.onLine) {
        return {
          ok: false,
          needsAdminBootstrap: false,
          purgedStaleLocalAdmins: false,
        };
      }
      const endpoint = normalizeEndpoint(
        endpointOverride ||
          snapshotRef.current.settings.cloudSync.endpointUrl ||
          resolveCloudflareSyncUrl() ||
          DEFAULT_CLOUDFLARE_SYNC_URL,
      );
      if (!endpoint) {
        return {
          ok: false,
          needsAdminBootstrap: false,
          purgedStaleLocalAdmins: false,
        };
      }
      const remote = await checkPublicAdminBootstrapStatus(endpoint, 4000);
      if (!remote.ok) {
        return {
          ok: false,
          needsAdminBootstrap: false,
          purgedStaleLocalAdmins: false,
        };
      }
      if (!remote.needsAdminBootstrap) {
        return {
          ok: true,
          needsAdminBootstrap: false,
          purgedStaleLocalAdmins: false,
        };
      }

      // D1 confirmed zero active Admin rows: drop any stale cached local Admin rows
      const currentCreds = snapshotRef.current.credentials;
      const hadLocalAdmins = currentCreds.some((c) => c.role === 'Admin');
      if (hadLocalAdmins) {
        const cleanedCreds = currentCreds.filter((c) => c.role !== 'Admin');
        const nextSnapshot: SchoolDatabaseSnapshot = {
          ...snapshotRef.current,
          credentials: cleanedCreds,
        };
        snapshotRef.current = nextSnapshot;
        setSnapshot(nextSnapshot);
        await saveSnapshotToStorage(nextSnapshot);
      }

      return {
        ok: true,
        needsAdminBootstrap: true,
        purgedStaleLocalAdmins: hadLocalAdmins,
      };
    },
    [],
  );

  const createOneTimeBootstrapAdmin = useCallback(
    async (params: {
      username: string;
      password: string;
      cloudKeyOverride?: string;
      cloudUrlOverride?: string;
    }): Promise<{ok: boolean; alreadyExists?: boolean; message: string}> => {
      const alreadyLocal = snapshotRef.current.credentials.some(
        (c) => c.role === 'Admin' && !c.deletedAt && !c.disabled,
      );
      if (alreadyLocal) {
        return {
          ok: false,
          alreadyExists: true,
          message: 'An Admin account already exists. One-time setup is permanently disabled.',
        };
      }
      if (!navigator.onLine) {
        return {
          ok: false,
          message: 'Connect to the internet to verify zero Admin accounts before setup.',
        };
      }

      const cleanUsername = params.username.trim().toLowerCase();
      if (cleanUsername.length < 3 || !/^[a-z0-9._@+-]{3,120}$/.test(cleanUsername)) {
        return {
          ok: false,
          message: 'Enter a valid Admin email or username (at least 3 characters).',
        };
      }
      if (params.password.length < 8) {
        return {
          ok: false,
          message: 'Password must be at least 8 characters long.',
        };
      }

      const baseCfg = snapshotRef.current.settings.cloudSync;
      const endpoint = normalizeEndpoint(
        params.cloudUrlOverride ||
          baseCfg.endpointUrl ||
          resolveCloudflareSyncUrl() ||
          DEFAULT_CLOUDFLARE_SYNC_URL,
      );
      if (!endpoint) {
        return {
          ok: false,
          message: 'Cloud service URL is not configured.',
        };
      }

      const remoteStatus = await checkPublicAdminBootstrapStatus(endpoint, 4000);
      if (!remoteStatus.ok) {
        return {
          ok: false,
          message: 'Unable to verify cloud Admin status right now. Try again online.',
        };
      }
      if (!remoteStatus.needsAdminBootstrap) {
        return {
          ok: false,
          alreadyExists: true,
          message: 'An Admin account already exists in the cloud. One-time setup is permanently disabled.',
        };
      }

      const syncKey = (
        params.cloudKeyOverride?.trim() ||
        baseCfg.publicKey ||
        resolveEnvSchoolSyncKey() ||
        ''
      ).trim();
      if (!syncKey) {
        return {
          ok: false,
          message: 'Enter the School Sync Key to complete one-time Admin setup.',
        };
      }

      const effectiveCfg: CloudSyncConfig = {
        ...baseCfg,
        provider: 'cloudflare-worker',
        endpointUrl: endpoint,
        publicKey: syncKey,
        enabled: true,
        configuredByUser: true,
      };

      const deviceId = deviceIdRef.current || getOrCreateDeviceId();
      const record = await createCredentialRecord({
        accountId: 'ACC-ADMIN-BOOTSTRAP',
        username: cleanUsername,
        displayName: 'School Administrator',
        role: 'Admin',
        password: params.password,
        deviceId,
      });

      const pushRes = await pushRemoteCredentials(effectiveCfg, [record], deviceId, {
        bootstrap: true,
      });
      if (!pushRes.ok) {
        if (pushRes.status === 409) {
          void pullCredentialsNow(effectiveCfg);
          return {
            ok: false,
            alreadyExists: true,
            message: 'An Admin account already exists. One-time setup is permanently disabled.',
          };
        }
        return {
          ok: false,
          message:
            pushRes.status === 401 || pushRes.status === 403
              ? 'Sync key rejected by the server. Check your School Sync Key.'
              : pushRes.message || 'Unable to save the Admin account to the cloud.',
        };
      }

      saveCloudSyncMirror(effectiveCfg);
      const nextSnapshot: SchoolDatabaseSnapshot = {
        ...snapshotRef.current,
        credentials: mergeCredentials(snapshotRef.current.credentials, [record]),
        settings: {
          ...snapshotRef.current.settings,
          cloudSync: effectiveCfg,
        },
      };
      snapshotRef.current = nextSnapshot;
      setSnapshot(nextSnapshot);
      const savedAt = await saveSnapshotToStorage(nextSnapshot);
      setAutoSaveStatus(`Auto-Saved Offline • ${formatShortTime(savedAt)}`);
      return {
        ok: true,
        message: 'Admin account created and synced. Sign in with your new credentials.',
      };
    },
    [pullCredentialsNow],
  );

  const uploadAllLocalDataToCloud = useCallback(
    async (configOverride?: CloudSyncConfig) => {
      await runSyncWithSingleFlight('upload', async () => {
        setSyncProgress({
          phase: 'seeding',
          completed: 0,
          total: 1,
          detail: 'Preparing local IndexedDB records & media...',
        });
        setUpdateCheck({
          status: 'checking',
          message: 'Uploading all local records, credentials & media to cloud...',
        });

        try {
          await flushSaveNow();
          const effectiveConfig = configOverride ?? snapshotRef.current.settings.cloudSync;
          const normalizedEndpoint = normalizeEndpoint(effectiveConfig.endpointUrl);

          if (configOverride) {
            saveCloudSyncMirror(effectiveConfig);
            setSnapshot((curr) => ({
              ...curr,
              settings: {
                ...curr.settings,
                cloudSync: effectiveConfig,
              },
            }));
          }

          if (!navigator.onLine) {
            const offlineMsg = 'Offline • Saved locally';
            setUpdateCheck({
              status: 'offline',
              message: offlineMsg,
              checkedAt: new Date().toISOString(),
            });
            setLastSyncMessage(offlineMsg);
            showToast(offlineMsg);
            return;
          }

          const effectiveSnapshot = {
            ...snapshotRef.current,
            settings: {
              ...snapshotRef.current.settings,
              cloudSync: effectiveConfig,
            },
          };

          const result = await runFullInitialCloudSync(effectiveSnapshot, {
            configOverride: effectiveConfig,
            onProgress: (p) => setSyncProgress(p),
          });

          if (result.banned) {
            setUpdateCheck({
              status: 'error',
              message: 'Device access restricted by Admin.',
              checkedAt: new Date().toISOString(),
            });
            await enforceDeviceBan(result.banReason);
            return;
          }
          if (result.ok && result.status === 'synced') {
            const syncedAt = result.syncedAt || new Date().toISOString();
            setSnapshot((curr) => {
              const patchedSettings = result.mergedSnapshotPatch?.settings;
              const nextSettingsBase = patchedSettings
                ? {...curr.settings, ...patchedSettings}
                : curr.settings;
              return {
                ...curr,
                ...(result.mergedSnapshotPatch || {}),
                syncOutbox: [],
                conflicts: [...curr.conflicts, ...result.newConflicts],
                settings: {
                  ...nextSettingsBase,
                  isPureDemoSeed: false,
                  cloudSync: {
                    ...effectiveConfig,
                    lastSyncedAt: syncedAt,
                    lastCloudSyncAt: syncedAt,
                    lastSyncedEndpoint: normalizedEndpoint,
                  },
                },
              };
            });
            await flushSaveNow();
            await verifyDeviceSessionWithCloud('sync');
            setUpdateCheck({
              status: 'up-to-date',
              message: result.message,
              checkedAt: syncedAt,
            });
            setLastSyncMessage(result.message);
            showToast(result.message);
          } else {
            const status = result.status === 'offline' ? 'offline' : 'error';
            const msg = status === 'offline' ? 'Offline • Saved locally' : result.message;
            setUpdateCheck({
              status,
              message: msg,
              checkedAt: new Date().toISOString(),
            });
            setLastSyncMessage(msg);
            showToast(msg);
          }
        } catch (err) {
          const msg =
            err instanceof Error && err.message
              ? err.message
              : 'Cloud upload failed — tap Retry to try again.';
          setUpdateCheck({
            status: 'error',
            message: msg,
            checkedAt: new Date().toISOString(),
          });
          setLastSyncMessage(msg);
          showToast(msg);
        }
      });
    },
    [
      enforceDeviceBan,
      flushSaveNow,
      runSyncWithSingleFlight,
      showToast,
      verifyDeviceSessionWithCloud,
    ],
  );

  const uploadSelectedOutboxItems = useCallback(
    async (
      selectedKeys: string[],
      onItemProgress?: (
        key: string,
        state: 'uploading' | 'uploaded' | 'failed',
        reason?: string,
      ) => void,
    ): Promise<{
      ok: boolean;
      message: string;
      succeededCount: number;
      failedCount: number;
      results: Record<string, {key: string; ok: boolean; reason?: string}>;
    }> => {
      if (!navigator.onLine) {
        const msg = 'Offline — saved locally until connection returns.';
        showToast(msg);
        return {ok: false, message: msg, succeededCount: 0, failedCount: selectedKeys.length, results: {}};
      }
      const keySet = new Set(selectedKeys);
      const currOutbox = snapshotRef.current.syncOutbox || [];
      const dedupedMap = new Map<string, SyncOutboxItem>();
      for (const item of currOutbox) {
        const key = `${item.collection}:${item.recordId}`;
        const prev = dedupedMap.get(key);
        if (!prev || Date.parse(item.updatedAt || '0') >= Date.parse(prev.updatedAt || '0')) {
          dedupedMap.set(key, item);
        }
      }
      if (dedupedMap.size === 0 && keySet.size === 0) {
        await uploadAllLocalDataToCloud();
        return {
          ok: true,
          message: 'Full cloud upload finished.',
          succeededCount: 0,
          failedCount: 0,
          results: {},
        };
      }
      const selectedItems = Array.from(dedupedMap.entries())
        .filter(([k]) => keySet.has(k))
        .map(([, item]) => item);
      if (selectedItems.length === 0) {
        return {
          ok: false,
          message: 'Select at least one change to upload.',
          succeededCount: 0,
          failedCount: 0,
          results: {},
        };
      }

      const results: Record<string, {key: string; ok: boolean; reason?: string}> = {};
      let succeededCount = 0;
      let failedCount = 0;
      let latestSyncedAt: string | undefined;
      let outcome: {
        ok: boolean;
        message: string;
        succeededCount: number;
        failedCount: number;
        results: Record<string, {key: string; ok: boolean; reason?: string}>;
      } = {
        ok: false,
        message: 'Upload cancelled.',
        succeededCount: 0,
        failedCount: 0,
        results,
      };

      await runSyncWithSingleFlight('upload', async () => {
        try {
          await flushSaveNow();
          const snap = snapshotRef.current;
          const cfg = snap.settings.cloudSync;

          for (const item of selectedItems) {
            const itemKey = `${item.collection}:${item.recordId}`;
            onItemProgress?.(itemKey, 'uploading');

            let itemRes: {
              ok: boolean;
              banned?: boolean;
              banReason?: string | null;
              reason?: string;
              syncedAt?: string;
            };
            try {
              itemRes = await pushSingleOutboxItem(
                cfg,
                snapshotRef.current,
                item,
                deviceIdRef.current,
                15_000,
              );
            } catch (err) {
              itemRes = {
                ok: false,
                reason:
                  err instanceof Error && err.message
                    ? err.message
                    : 'Upload failed — please retry.',
              };
            }

            if (itemRes.banned) {
              await enforceDeviceBan(itemRes.banReason);
              const reason = 'Device access restricted by Admin.';
              results[itemKey] = {key: itemKey, ok: false, reason};
              failedCount += 1;
              onItemProgress?.(itemKey, 'failed', reason);
              break;
            }

            if (itemRes.ok) {
              succeededCount += 1;
              latestSyncedAt = itemRes.syncedAt || new Date().toISOString();
              results[itemKey] = {key: itemKey, ok: true};
              onItemProgress?.(itemKey, 'uploaded');

              // Immediately remove this exact succeeded item from syncOutbox even if others fail
              setSnapshot((curr) => ({
                ...curr,
                syncOutbox: (curr.syncOutbox || []).filter(
                  (entry) => !(entry.collection === item.collection && entry.recordId === item.recordId),
                ),
                settings: {
                  ...curr.settings,
                  cloudSync: {
                    ...curr.settings.cloudSync,
                    lastSyncedAt: latestSyncedAt,
                    lastCloudSyncAt: latestSyncedAt,
                  },
                },
              }));
            } else {
              const reason = itemRes.reason || 'Upload failed — please retry.';
              failedCount += 1;
              results[itemKey] = {key: itemKey, ok: false, reason};
              onItemProgress?.(itemKey, 'failed', reason);
            }
          }

          await flushSaveNow();

          const msg =
            failedCount === 0
              ? `Uploaded ${succeededCount} selected change(s) to cloud.`
              : succeededCount > 0
                ? `Uploaded ${succeededCount} change(s); ${failedCount} failed (kept in queue).`
                : `${failedCount} selected change(s) failed to upload.`;
          setLastSyncMessage(msg);
          setUpdateCheck({
            status: failedCount === 0 ? 'up-to-date' : 'error',
            message: msg,
            checkedAt: new Date().toISOString(),
          });
          showToast(msg);
          outcome = {
            ok: failedCount === 0,
            message: msg,
            succeededCount,
            failedCount,
            results,
          };
        } catch (err) {
          const msg =
            err instanceof Error && err.message
              ? err.message
              : 'Selected upload failed — please retry.';
          showToast(msg);
          outcome = {
            ok: false,
            message: msg,
            succeededCount,
            failedCount: Math.max(failedCount, selectedItems.length - succeededCount),
            results,
          };
        }
      });

      return outcome;
    },
    [enforceDeviceBan, flushSaveNow, runSyncWithSingleFlight, showToast, uploadAllLocalDataToCloud],
  );

  const discardOutboxItems = useCallback(
    async (excludedKeys: string[]) => {
      if (excludedKeys.length === 0) return;
      const dropSet = new Set(excludedKeys);
      setSnapshot((curr) => ({
        ...curr,
        syncOutbox: (curr.syncOutbox || []).filter(
          (item) => !dropSet.has(`${item.collection}:${item.recordId}`),
        ),
      }));
      await flushSaveNow();
      showToast(`Discarded ${excludedKeys.length} excluded pending change(s).`);
    },
    [flushSaveNow, showToast],
  );

  const clearSyncOutbox = useCallback(async () => {
    const nextSnap: SchoolDatabaseSnapshot = {
      ...snapshotRef.current,
      syncOutbox: [],
    };
    snapshotRef.current = nextSnap;
    setSnapshot(nextSnap);
    syncFailureCountRef.current = 0;
    nextRetryAllowedAtRef.current = 0;
    if (backoffRetryTimerRef.current !== null) {
      window.clearTimeout(backoffRetryTimerRef.current);
      backoffRetryTimerRef.current = null;
    }
    await saveSnapshotToStorage(nextSnap);
    showToast('Cleared stuck outbox queue.');
  }, [showToast]);

  const setOutboxItemsAutoSyncPaused = useCallback(
    async (keys: string[], paused: boolean) => {
      if (keys.length === 0) return;
      const keySet = new Set(keys);
      setSnapshot((curr) => ({
        ...curr,
        syncOutbox: (curr.syncOutbox || []).map((item) =>
          keySet.has(`${item.collection}:${item.recordId}`)
            ? {...item, autoSyncPaused: paused}
            : item,
        ),
      }));
      await flushSaveNow();
    },
    [flushSaveNow],
  );

  const resetSyncBackoff = useCallback(() => {
    syncFailureCountRef.current = 0;
    nextRetryAllowedAtRef.current = 0;
    if (backoffRetryTimerRef.current !== null) {
      window.clearTimeout(backoffRetryTimerRef.current);
      backoffRetryTimerRef.current = null;
    }
  }, []);

  const checkServiceWorkerUpdateSafe = useCallback(async (): Promise<boolean> => {
    let foundUpdate = Boolean(waitingWorkerRef.current);
    if (
      typeof navigator === 'undefined' ||
      !('serviceWorker' in navigator) ||
      !navigator.onLine ||
      import.meta.env.DEV
    ) {
      return foundUpdate;
    }
    try {
      const reg = await withTimeout(
        navigator.serviceWorker.getRegistration(),
        SW_UPDATE_TIMEOUT_MS,
      );
      if (reg) {
        await withTimeout(reg.update(), SW_UPDATE_TIMEOUT_MS);
        if (reg.waiting) {
          waitingWorkerRef.current = reg.waiting;
          foundUpdate = true;
        }
      }
    } catch {
      // silent SW check guard
    }
    return foundUpdate;
  }, []);

  const autoSyncEnabled = snapshot.settings.cloudSync.autoSyncEnabled !== false;
  const autoSyncEnabledRef = useRef<boolean>(autoSyncEnabled);
  autoSyncEnabledRef.current = autoSyncEnabled;

  const setAutoSyncEnabled = useCallback(
    (enabled: boolean) => {
      updateSettings({
        cloudSync: {
          ...snapshotRef.current.settings.cloudSync,
          autoSyncEnabled: enabled,
          autoSyncUserEdited: true,
        },
      });
    },
    [updateSettings],
  );

  const checkForUpdateAndSync = useCallback(async () => {
    resetSyncBackoff();
    await runSyncWithSingleFlight('sync', async () => {
      setUpdateCheck({status: 'checking', message: 'Checking & uploading...'});
      try {
        await flushSaveNow();
        const foundUpdate = await checkServiceWorkerUpdateSafe();
        if (!navigator.onLine) {
          const msg = 'Offline • queued locally';
          setUpdateCheck({status: 'offline', message: msg, checkedAt: new Date().toISOString()});
          setLastSyncMessage(msg);
          showToast(msg);
          return;
        }

        const heartbeatCheck = await verifyDeviceSessionWithCloud('sync');
        if (!heartbeatCheck.allowed) {
          const msg = heartbeatCheck.banned
            ? 'Device access restricted by Admin.'
            : 'Session signed out — sign in again to sync.';
          setUpdateCheck({status: 'error', message: msg, checkedAt: new Date().toISOString()});
          setLastSyncMessage(msg);
          return;
        }

        const cloudCfg = snapshotRef.current.settings.cloudSync;
        const currentEndpoint = normalizeEndpoint(cloudCfg.endpointUrl);
        const isCloudConfigured =
          cloudCfg.enabled && cloudCfg.provider !== 'none' && Boolean(currentEndpoint);
        const isAdminRole =
          sessionRef.current.role === 'Admin' ||
          sessionRef.current.role === 'MASTER_ADMIN';
        const needsInitialFullSync =
          isAdminRole &&
          isCloudConfigured &&
          (!cloudCfg.lastCloudSyncAt || cloudCfg.lastSyncedEndpoint !== currentEndpoint);

        // Strict RBAC: non-Admin roles never push full Admin outbox collections
        const activeOutbox = isAdminRole
          ? dedupeSyncOutbox(snapshotRef.current.syncOutbox || []).filter(
              (item) => !item.autoSyncPaused,
            )
          : [];
        const pushedVersions = new Map<string, string>();
        for (const item of activeOutbox) {
          pushedVersions.set(`${item.collection}:${item.recordId}`, item.updatedAt);
        }

        const result = needsInitialFullSync
          ? await runFullInitialCloudSync(snapshotRef.current, {
              onProgress: (p) => setSyncProgress(p),
            })
          : await pushAndPullCloudSync(
              snapshotRef.current,
              activeOutbox,
              true,
              {includeArchives: false},
            );

        if (result.banned) {
          setUpdateCheck({
            status: 'error',
            message: 'Device access restricted by Admin.',
            checkedAt: new Date().toISOString(),
          });
          await enforceDeviceBan(result.banReason);
          return;
        }

        const confirmedFlushed = buildFlushedVersionMap(
          result.flushedItems,
          pushedVersions,
          result.ok && result.status === 'synced',
        );

        if (result.ok) {
          resetSyncBackoff();
          const syncedAt = result.syncedAt || cloudCfg.lastSyncedAt;
          setSnapshot((curr) => {
            const patchedSettings = result.mergedSnapshotPatch?.settings;
            const nextSettingsBase = patchedSettings
              ? {...curr.settings, ...patchedSettings}
              : curr.settings;
            return {
              ...curr,
              ...(result.mergedSnapshotPatch || {}),
              syncOutbox:
                result.status === 'synced'
                  ? needsInitialFullSync
                    ? (curr.syncOutbox || []).filter(
                        (item) => item.autoSyncPaused && !isMasterAdminOutboxItem(item),
                      )
                    : reconcileAndPruneOutboxWithRemote(
                        curr.syncOutbox || [],
                        confirmedFlushed,
                        result.remoteRecordsSnapshot,
                      )
                  : curr.syncOutbox,
              conflicts: [...curr.conflicts, ...result.newConflicts],
              settings: {
                ...nextSettingsBase,
                isPureDemoSeed: false,
                cloudSync: {
                  ...curr.settings.cloudSync,
                  lastSyncedAt: syncedAt,
                  lastCloudSyncAt:
                    result.status === 'synced'
                      ? syncedAt
                      : curr.settings.cloudSync.lastCloudSyncAt,
                  lastSyncedEndpoint:
                    result.status === 'synced'
                      ? currentEndpoint
                      : curr.settings.cloudSync.lastSyncedEndpoint,
                },
              },
            };
          });
          await flushSaveNow();
          if (isAdmin) {
            void refreshConnectedDevices();
            await refreshPendingEnrollmentSummary();
          }
        } else if (confirmedFlushed.size > 0 || result.remoteRecordsSnapshot) {
          setSnapshot((curr) => ({
            ...curr,
            syncOutbox: reconcileAndPruneOutboxWithRemote(
              curr.syncOutbox || [],
              confirmedFlushed,
              result.remoteRecordsSnapshot,
            ),
          }));
          await flushSaveNow();
        }

        if (!result.ok) {
          const status = result.status === 'offline' ? 'offline' : 'error';
          const msg = status === 'offline' ? 'Offline • queued locally' : result.message;
          setUpdateCheck({
            status,
            message: msg,
            checkedAt: new Date().toISOString(),
          });
          setLastSyncMessage(msg);
          showToast(msg);
        } else if (foundUpdate) {
          const msg = 'New app version ready — Reload safely';
          setUpdateCheck({status: 'update-ready', message: msg, checkedAt: new Date().toISOString()});
          setLastSyncMessage(msg);
          showToast(msg);
        } else {
          const timeStr = new Date().toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'});
          const msg =
            result.status === 'synced'
              ? needsInitialFullSync
                ? result.message
                : `Synced • ${timeStr}`
              : `Up to date • Saved locally ${timeStr}`;
          setUpdateCheck({status: 'up-to-date', message: msg, checkedAt: new Date().toISOString()});
          setLastSyncMessage(msg);
          showToast(msg);
        }
      } catch (err) {
        const msg =
          err instanceof Error && err.message
            ? err.message
            : 'Update & sync check failed — tap Retry to try again.';
        setUpdateCheck({status: 'error', message: msg, checkedAt: new Date().toISOString()});
        setLastSyncMessage(msg);
        showToast(msg);
      }
    });
  }, [
    checkServiceWorkerUpdateSafe,
    enforceDeviceBan,
    flushSaveNow,
    isAdmin,
    refreshConnectedDevices,
    refreshPendingEnrollmentSummary,
    resetSyncBackoff,
    runSyncWithSingleFlight,
    showToast,
    verifyDeviceSessionWithCloud,
  ]);

  const executeAutoBackgroundSync = useCallback(
    async (trigger: 'signin' | 'debounce' | 'online' | 'visible' | 'interval') => {
      if (isPublicSandboxUrl() || !isHydrated) return;
      if (!autoSyncEnabledRef.current) return;
      const sess = sessionRef.current;
      if (!sess.isUnlocked || sess.role === 'Student') return;

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setUpdateCheck({
          status: 'offline',
          message: 'Offline • queued locally',
          checkedAt: new Date().toISOString(),
        });
        return;
      }

      // Single-flight lock: overlapping 1-minute ticks or rapid focus events never stack duplicate requests
      if (
        isAutoSyncRunningRef.current ||
        syncFlightRef.current?.kind === 'sync' ||
        syncFlightRef.current?.kind === 'upload'
      ) {
        return;
      }

      const nowMs = Date.now();
      if (trigger === 'debounce' && nowMs < nextRetryAllowedAtRef.current) {
        return;
      }
      if (trigger === 'visible' && nowMs - lastBackgroundPullAtRef.current < 3000) {
        return;
      }

      const isAdminSession =
        sess.role === 'Admin' || sess.role === 'MASTER_ADMIN';
      const cloudReadyPre = isCloudSyncConfigured(snapshotRef.current.settings.cloudSync);
      const preOutbox = isAdminSession
        ? dedupeSyncOutbox(snapshotRef.current.syncOutbox || []).filter((i) => !i.autoSyncPaused)
        : [];
      if (trigger === 'debounce' && (!isAdminSession || !cloudReadyPre || preOutbox.length === 0)) {
        return;
      }

      const scheduleDebounceBackoffRetry = () => {
        const idx = Math.min(syncFailureCountRef.current, SYNC_BACKOFF_STEPS_MS.length - 1);
        const delayMs = SYNC_BACKOFF_STEPS_MS[idx];
        syncFailureCountRef.current += 1;
        nextRetryAllowedAtRef.current = Date.now() + delayMs;
        if (backoffRetryTimerRef.current !== null) {
          window.clearTimeout(backoffRetryTimerRef.current);
          backoffRetryTimerRef.current = null;
        }
        const currSess = sessionRef.current;
        const hasActiveAdminWork =
          currSess.isUnlocked &&
          (currSess.role === 'Admin' || currSess.role === 'MASTER_ADMIN') &&
          autoSyncEnabledRef.current &&
          dedupeSyncOutbox(snapshotRef.current.syncOutbox || []).some((i) => !i.autoSyncPaused);
        if (hasActiveAdminWork && typeof navigator !== 'undefined' && navigator.onLine !== false) {
          backoffRetryTimerRef.current = window.setTimeout(() => {
            backoffRetryTimerRef.current = null;
            void executeAutoBackgroundSync('debounce');
          }, delayMs);
        }
      };

      isAutoSyncRunningRef.current = true;
      setIsAutoSyncRunning(true);
      try {
        await runWithCrossTabSyncLock(async () => {
        await runSyncWithSingleFlight('sync', async () => {
          const liveSess = sessionRef.current;
          if (!liveSess.isUnlocked || liveSess.role === 'Student') return;
          const liveIsAdmin =
            liveSess.role === 'Admin' || liveSess.role === 'MASTER_ADMIN';
          if (trigger === 'debounce' && !liveIsAdmin) return;

          try {
            await flushSaveNow();

            if (typeof navigator !== 'undefined' && navigator.onLine === false) {
              setUpdateCheck({
                status: 'offline',
                message: 'Offline • queued locally',
                checkedAt: new Date().toISOString(),
              });
              return;
            }

            const foundSwUpdate =
              trigger === 'debounce'
                ? Boolean(waitingWorkerRef.current)
                : await checkServiceWorkerUpdateSafe();

            const currSnap = snapshotRef.current;
            const currCfg = currSnap.settings.cloudSync;
            if (!isCloudSyncConfigured(currCfg)) {
              if (foundSwUpdate) {
                const msg = 'New app version ready — Reload safely';
                setUpdateCheck({status: 'update-ready', message: msg, checkedAt: new Date().toISOString()});
                setLastSyncMessage(msg);
              }
              return;
            }

            const heartbeatCheck = await verifyDeviceSessionWithCloud('sync');
            if (!heartbeatCheck.allowed) {
              return;
            }

            const currentEndpoint = normalizeEndpoint(currCfg.endpointUrl);
            // Strict RBAC: Teacher, Student, and public URLs never push Admin outbox collections
            const flightOutbox = liveIsAdmin
              ? dedupeSyncOutbox(currSnap.syncOutbox || []).filter((item) => !item.autoSyncPaused)
              : [];
            if (trigger === 'debounce' && flightOutbox.length === 0) return;

            lastBackgroundPullAtRef.current = Date.now();
            const pushedVersions = new Map<string, string>();
            for (const item of flightOutbox) {
              pushedVersions.set(`${item.collection}:${item.recordId}`, item.updatedAt);
            }

            const useInitialPull =
              trigger !== 'debounce' &&
              flightOutbox.length === 0 &&
              Boolean(currSnap.settings.isPureDemoSeed);

            const result = useInitialPull
              ? await pullInitialCloudDataForNewDevice(currSnap)
              : await pushAndPullCloudSync(
                  currSnap,
                  flightOutbox,
                  trigger !== 'debounce',
                  {includeArchives: false},
                );

            if (result.banned) {
              setUpdateCheck({
                status: 'error',
                message: 'Device access restricted by Admin.',
                checkedAt: new Date().toISOString(),
              });
              await enforceDeviceBan(result.banReason);
              return;
            }

            const confirmedFlushed = buildFlushedVersionMap(
              result.flushedItems,
              pushedVersions,
              result.ok && result.status === 'synced',
            );

            if (result.ok) {
              resetSyncBackoff();
              const syncedAt = result.syncedAt || new Date().toISOString();
              const latestSnap = snapshotRef.current;
              const patchedSettings = result.mergedSnapshotPatch?.settings;
              const baseSettings = patchedSettings
                ? {...latestSnap.settings, ...patchedSettings}
                : latestSnap.settings;
              const nextSnap: SchoolDatabaseSnapshot = {
                ...latestSnap,
                ...(result.mergedSnapshotPatch || {}),
                syncOutbox:
                  result.status === 'synced'
                    ? reconcileAndPruneOutboxWithRemote(
                        latestSnap.syncOutbox || [],
                        confirmedFlushed,
                        result.remoteRecordsSnapshot,
                      )
                    : latestSnap.syncOutbox,
                conflicts: [...(latestSnap.conflicts || []), ...result.newConflicts],
                settings: {
                  ...baseSettings,
                  isPureDemoSeed: useInitialPull
                    ? result.pulledCount > 0
                      ? false
                      : baseSettings.isPureDemoSeed
                    : false,
                  cloudSync: {
                    ...latestSnap.settings.cloudSync,
                    lastSyncedAt: syncedAt,
                    lastCloudSyncAt:
                      result.status === 'synced'
                        ? syncedAt
                        : latestSnap.settings.cloudSync.lastCloudSyncAt,
                    lastSyncedEndpoint:
                      result.status === 'synced'
                        ? currentEndpoint
                        : latestSnap.settings.cloudSync.lastSyncedEndpoint,
                  },
                },
              };
              snapshotRef.current = nextSnap;
              setSnapshot(nextSnap);
              const savedAt = await saveSnapshotToStorage(nextSnap);
              setAutoSaveStatus(`Auto-Saved Offline • ${formatShortTime(savedAt)}`);

              if (trigger !== 'debounce' && liveIsAdmin) {
                await refreshPendingEnrollmentSummary();
              }

              if (foundSwUpdate) {
                const msg = 'New app version ready — Reload safely';
                setUpdateCheck({status: 'update-ready', message: msg, checkedAt: syncedAt});
                setLastSyncMessage(msg);
              } else if (result.status === 'synced') {
                const msg = `Synced • ${formatShortTime(syncedAt)}`;
                setUpdateCheck({status: 'up-to-date', message: msg, checkedAt: syncedAt});
                setLastSyncMessage(msg);
              }
            } else if (result.status === 'offline') {
              setUpdateCheck({
                status: 'offline',
                message: 'Offline • queued locally',
                checkedAt: new Date().toISOString(),
              });
            } else {
              if (isSessionExpiredError(result.message)) {
                await forceRemoteLogout('Session expired — please sign in again.');
                return;
              }
              const failedKeys = new Set<string>();
              for (const item of flightOutbox) {
                const key = `${item.collection}:${item.recordId}`;
                if (!confirmedFlushed.has(key)) {
                  failedKeys.add(key);
                }
              }
              if (confirmedFlushed.size > 0 || failedKeys.size > 0 || result.remoteRecordsSnapshot) {
                setSnapshot((curr) => {
                  const pruned = reconcileAndPruneOutboxWithRemote(
                    curr.syncOutbox || [],
                    confirmedFlushed,
                    result.remoteRecordsSnapshot,
                  );
                  const updated =
                    failedKeys.size > 0
                      ? recordOutboxRetryFailure(pruned, failedKeys, result.message)
                      : pruned;
                  return {...curr, syncOutbox: updated};
                });
                await flushSaveNow();
              }
              scheduleDebounceBackoffRetry();
              setUpdateCheck({
                status: 'error',
                message: result.message,
                checkedAt: new Date().toISOString(),
              });
              setLastSyncMessage(result.message);
            }
          } catch (err) {
            const msg =
              err instanceof Error && err.message
                ? err.message
                : 'Auto-sync paused briefly after network error.';
            if (isSessionExpiredError(msg)) {
              await forceRemoteLogout('Session expired — please sign in again.');
              return;
            }
            scheduleDebounceBackoffRetry();
            setUpdateCheck({
              status: 'error',
              message: msg,
              checkedAt: new Date().toISOString(),
            });
            setLastSyncMessage(msg);
          }
        });
        });
      } finally {
        isAutoSyncRunningRef.current = false;
        setIsAutoSyncRunning(false);
      }
    },
    [
      checkServiceWorkerUpdateSafe,
      enforceDeviceBan,
      flushSaveNow,
      forceRemoteLogout,
      isHydrated,
      refreshPendingEnrollmentSummary,
      resetSyncBackoff,
      runSyncWithSingleFlight,
      verifyDeviceSessionWithCloud,
    ],
  );

  // Automatic 2-second debounced upload flush whenever Admin modifies synced records or media
  const activeAdminOutboxSignature = useMemo(() => {
    if (
      !session.isUnlocked ||
      (session.role !== 'Admin' && session.role !== 'MASTER_ADMIN') ||
      !autoSyncEnabled
    )
      return '';
    const active = dedupeSyncOutbox(snapshot.syncOutbox || []).filter(
      (item) => !item.autoSyncPaused,
    );
    if (active.length === 0) return '';
    return active
      .map((item) => `${item.collection}:${item.recordId}:${item.updatedAt}`)
      .sort()
      .join('|');
  }, [autoSyncEnabled, session.isUnlocked, session.role, snapshot.syncOutbox]);

  useEffect(() => {
    if (autoUploadTimerRef.current !== null) {
      window.clearTimeout(autoUploadTimerRef.current);
      autoUploadTimerRef.current = null;
    }
    if (isPublicSandboxUrl() || !isHydrated || !autoSyncEnabled) return;
    if (
      !session.isUnlocked ||
      (session.role !== 'Admin' && session.role !== 'MASTER_ADMIN')
    )
      return;
    if (!isOnline || (typeof navigator !== 'undefined' && navigator.onLine === false)) return;
    if (!activeAdminOutboxSignature) return;
    if (!isCloudSyncConfigured(snapshot.settings.cloudSync)) return;

    const backoffRemaining = Math.max(0, nextRetryAllowedAtRef.current - Date.now());
    const delayMs = Math.max(AUTO_UPLOAD_DEBOUNCE_MS, backoffRemaining);

    autoUploadTimerRef.current = window.setTimeout(() => {
      autoUploadTimerRef.current = null;
      void executeAutoBackgroundSync('debounce');
    }, delayMs);

    return () => {
      if (autoUploadTimerRef.current !== null) {
        window.clearTimeout(autoUploadTimerRef.current);
        autoUploadTimerRef.current = null;
      }
    };
  }, [
    activeAdminOutboxSignature,
    autoSyncEnabled,
    executeAutoBackgroundSync,
    isHydrated,
    isOnline,
    session.isUnlocked,
    session.role,
    snapshot.settings.cloudSync,
  ]);

  // Fixed 1-minute (60,000 ms) check-and-upload loop + reconnect / focus triggers while signed in & online
  useEffect(() => {
    if (
      isPublicSandboxUrl() ||
      !isHydrated ||
      !session.isUnlocked ||
      session.role === 'Student' ||
      !autoSyncEnabled
    ) {
      return;
    }

    const onOnlineReconnect = () => {
      resetSyncBackoff();
      void executeAutoBackgroundSync('online');
    };
    const onOfflinePause = () => {
      setUpdateCheck({
        status: 'offline',
        message: 'Offline • queued locally',
        checkedAt: new Date().toISOString(),
      });
    };
    const onVisibilityReturn = () => {
      if (!document.hidden && navigator.onLine !== false) {
        void executeAutoBackgroundSync('visible');
      }
    };
    const onWindowFocus = () => {
      if (!document.hidden && navigator.onLine !== false) {
        void executeAutoBackgroundSync('visible');
      }
    };
    const intervalId = window.setInterval(() => {
      if (typeof navigator === 'undefined' || navigator.onLine !== false) {
        void executeAutoBackgroundSync('interval');
      }
    }, BACKGROUND_SYNC_INTERVAL_MS);

    window.addEventListener('online', onOnlineReconnect);
    window.addEventListener('offline', onOfflinePause);
    window.addEventListener('focus', onWindowFocus);
    document.addEventListener('visibilitychange', onVisibilityReturn);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('online', onOnlineReconnect);
      window.removeEventListener('offline', onOfflinePause);
      window.removeEventListener('focus', onWindowFocus);
      document.removeEventListener('visibilitychange', onVisibilityReturn);
      if (backoffRetryTimerRef.current !== null) {
        window.clearTimeout(backoffRetryTimerRef.current);
        backoffRetryTimerRef.current = null;
      }
    };
  }, [
    autoSyncEnabled,
    executeAutoBackgroundSync,
    isHydrated,
    resetSyncBackoff,
    session.isUnlocked,
    session.role,
  ]);

  const cloudSyncStatusLine = useMemo(() => {
    if (!isOnline) {
      return 'Offline • queued locally';
    }
    if (isAutoSyncRunning || isSyncing || isUploading) {
      return 'Checking & uploading...';
    }
    const lastSynced =
      snapshot.settings.cloudSync.lastCloudSyncAt ||
      snapshot.settings.cloudSync.lastSyncedAt;
    if (lastSynced) {
      return `Synced • ${formatShortTime(lastSynced)}`;
    }
    if ((snapshot.syncOutbox || []).some((i) => !i.autoSyncPaused)) {
      return 'Offline • queued locally';
    }
    return isCloudSyncConfigured(snapshot.settings.cloudSync)
      ? 'Connected • ready'
      : 'Local-only mode';
  }, [
    isAutoSyncRunning,
    isOnline,
    isSyncing,
    isUploading,
    snapshot.settings.cloudSync,
    snapshot.syncOutbox,
  ]);

  const pendingSyncCount = useMemo(
    () => dedupeSyncOutbox(snapshot.syncOutbox || []).length,
    [snapshot.syncOutbox],
  );

  const triggerSync = useCallback(async () => {
    await checkForUpdateAndSync();
  }, [checkForUpdateAndSync]);

  const syncArchivesNow = useCallback(async () => {
    if (!navigator.onLine) {
      showToast('Offline — showing locally stored academic archives.');
      return;
    }
    await runSyncWithSingleFlight('sync', async () => {
      const currSnap = snapshotRef.current;
      const result = await pushAndPullCloudSync(currSnap, [], false, {
        includeArchives: true,
      });
      if (!result.ok) {
        showToast(result.message || 'Could not sync academic archives.');
        return;
      }
      if (result.mergedSnapshotPatch) {
        setSnapshot((curr) => ({
          ...curr,
          ...result.mergedSnapshotPatch,
        }));
      }
      const archiveCount = result.mergedSnapshotPatch?.academicArchives?.length;
      showToast(
        typeof archiveCount === 'number'
          ? `Academic archives synced (${archiveCount} record${archiveCount === 1 ? '' : 's'}).`
          : 'Academic archives are up to date.',
      );
    });
  }, [runSyncWithSingleFlight, showToast]);

  // Immediate check-and-upload pass on sign-in / startup unlock (with fresh-device hydration when empty/new)
  useEffect(() => {
    if (!session.isUnlocked) {
      initialCloudPullEndpointRef.current = null;
      postUnlockSyncDoneRef.current = false;
    }
  }, [session.isUnlocked]);

  useEffect(() => {
    if (
      isPublicSandboxUrl() ||
      !isHydrated ||
      !session.isUnlocked ||
      session.role === 'Student' ||
      !autoSyncEnabled ||
      !isOnline ||
      !navigator.onLine
    ) {
      return;
    }
    const snap = snapshotRef.current;
    const cloudCfg = snap.settings.cloudSync;
    const currentEndpoint = normalizeEndpoint(cloudCfg.endpointUrl);
    if (
      !cloudCfg.enabled ||
      cloudCfg.provider !== 'cloudflare-worker' ||
      !currentEndpoint
    ) {
      return;
    }

    const needsFullHydration =
      !cloudCfg.lastCloudSyncAt ||
      cloudCfg.lastSyncedEndpoint !== currentEndpoint ||
      Boolean(snap.settings.isPureDemoSeed) ||
      (!snap.settings.demoDataPurgedAt &&
        snap.students.length === 0 &&
        snap.teachers.length === 0);

    if (needsFullHydration && initialCloudPullEndpointRef.current !== currentEndpoint) {
      initialCloudPullEndpointRef.current = currentEndpoint;
      postUnlockSyncDoneRef.current = true;
      let cancelled = false;

      isAutoSyncRunningRef.current = true;
      setIsAutoSyncRunning(true);
      void runSyncWithSingleFlight('sync', async () => {
        try {
          const foundSwUpdate = await checkServiceWorkerUpdateSafe();
          const result = await pullInitialCloudDataForNewDevice(
            snapshotRef.current,
            (p) => {
              if (!cancelled) setSyncProgress(p);
            },
          );
          if (cancelled) return;

          if (result.banned) {
            await enforceDeviceBan(result.banReason);
            return;
          }

          if (result.ok) {
            resetSyncBackoff();
            lastBackgroundPullAtRef.current = Date.now();
            const syncedAt = result.syncedAt || new Date().toISOString();
            const currSnap = snapshotRef.current;
            const patchedSettings = result.mergedSnapshotPatch?.settings;
            const baseSettings = patchedSettings
              ? {...currSnap.settings, ...patchedSettings}
              : currSnap.settings;

            const nextSnap: SchoolDatabaseSnapshot = {
              ...currSnap,
              ...(result.mergedSnapshotPatch || {}),
              syncOutbox: reconcileAndPruneOutboxWithRemote(
                currSnap.syncOutbox || [],
                new Map(),
                result.remoteRecordsSnapshot,
              ),
              conflicts: [...currSnap.conflicts, ...result.newConflicts],
              settings: {
                ...baseSettings,
                isPureDemoSeed:
                  result.pulledCount > 0 ? false : baseSettings.isPureDemoSeed,
                cloudSync: {
                  ...currSnap.settings.cloudSync,
                  lastSyncedAt: syncedAt,
                  lastCloudSyncAt: syncedAt,
                  lastSyncedEndpoint: currentEndpoint,
                },
              },
            };

            snapshotRef.current = nextSnap;
            setSnapshot(nextSnap);
            const savedAt = await saveSnapshotToStorage(nextSnap);
            setAutoSaveStatus(`Auto-Saved Offline • ${formatShortTime(savedAt)}`);

            if (foundSwUpdate) {
              const msg = 'New app version ready — Reload safely';
              setLastSyncMessage(msg);
              setUpdateCheck({status: 'update-ready', message: msg, checkedAt: syncedAt});
            } else {
              const msg = `Synced • ${formatShortTime(syncedAt)}`;
              setLastSyncMessage(msg);
              setUpdateCheck({
                status: 'up-to-date',
                message: msg,
                checkedAt: syncedAt,
              });
              if (result.pulledCount > 0) {
                showToast(result.message);
              }
            }
            if (isAdmin) {
              void refreshConnectedDevices();
              await refreshPendingEnrollmentSummary();
            }
          } else {
            const status = result.status === 'offline' ? 'offline' : 'error';
            const msg = status === 'offline' ? 'Offline • queued locally' : result.message;
            setLastSyncMessage(msg);
            setUpdateCheck({
              status,
              message: msg,
              checkedAt: new Date().toISOString(),
            });
          }
        } finally {
          isAutoSyncRunningRef.current = false;
          setIsAutoSyncRunning(false);
        }
      });

      return () => {
        cancelled = true;
      };
    }

    if (postUnlockSyncDoneRef.current) return;
    postUnlockSyncDoneRef.current = true;
    void executeAutoBackgroundSync('signin');
    if (isAdmin) {
      void refreshConnectedDevices();
    }
  }, [
    autoSyncEnabled,
    checkServiceWorkerUpdateSafe,
    enforceDeviceBan,
    executeAutoBackgroundSync,
    isAdmin,
    isHydrated,
    isOnline,
    refreshConnectedDevices,
    refreshPendingEnrollmentSummary,
    resetSyncBackoff,
    runSyncWithSingleFlight,
    session.isUnlocked,
    session.role,
    showToast,
    snapshot.settings.cloudSync.enabled,
    snapshot.settings.cloudSync.endpointUrl,
    snapshot.settings.cloudSync.provider,
    snapshot.settings.cloudSync.publicKey,
  ]);

  const applyPendingUpdate = useCallback(async () => {
    await flushSaveNow();
    if (waitingWorkerRef.current) {
      waitingWorkerRef.current.postMessage({type: 'SKIP_WAITING'});
    }
    window.location.reload();
  }, [flushSaveNow]);

  const resolveConflict = useCallback(
    (conflictId: string, winner: 'local' | 'remote') => {
      setSnapshot((curr) => {
        const conflict = curr.conflicts.find((c) => c.id === conflictId);
        if (!conflict) return curr;
        const chosen = winner === 'local' ? conflict.localRecord : conflict.remoteRecord;
        const students =
          conflict.collection === 'students'
            ? curr.students.map((s) =>
                s.id === chosen.id ? (chosen as StudentRecord) : s,
              )
            : curr.students;
        const teachers =
          conflict.collection === 'teachers'
            ? curr.teachers.map((t) =>
                t.id === chosen.id ? (chosen as TeacherRecord) : t,
              )
            : curr.teachers;
        return {
          ...curr,
          students,
          teachers,
          conflicts: curr.conflicts.filter((c) => c.id !== conflictId),
        };
      });
      showToast(`Conflict resolved (kept ${winner} version)`);
    },
    [showToast],
  );

  const value: SchoolContextValue = {
    isHydrated,
    hasLocalAdmin,
    isOnline,
    snapshot,
    settings: snapshot.settings,
    session,
    activeRoute,
    activeFolderId,
    activeTab,
    historyStack,
    idCardTarget,
    clearIdCardTarget,
    pendingDrawerRestore,
    clearPendingDrawerRestore,
    openDisclosures,
    setDisclosureOpen,
    toggleDisclosure,
    toggleDisclosureExclusive,
    navigate,
    navigateAndScrollTo,
    goBack,
    autoSaveStatus,
    flushSaveNow,
    undoStack,
    undoToast,
    dismissUndoToast,
    performUndo,
    signIn,
    lockSession,
    signOut,
    signOutAndWipeDevice,
    recoverPassword,
    remoteAuthNotice,
    clearRemoteAuthNotice,
    isDeviceBanned,
    deviceBanReason,
    isAdmin,
    isMasterAdmin,
    isStudent,
    canEnrollStudents,
    isHomeroomTeacher,
    isSubjectOnlyTeacher,
    toggleMasterStealth,
    setImpersonatingRole,
    deepLinkStudentId,
    clearDeepLinkStudentId,
    studentTrackData,
    currentTeacher,
    hasTeacherAssignments,
    visibleFolders,
    visibleStudents,
    visibleSubjects,
    getAllowedSubjectsForFolder,
    isHomeroomForFolder,
    setTheme,
    setCalendarDisplayMode,
    setStudentSortMode,
    setTeacherSortMode,
    updateSettings,
    consumeOfficialDocSerial,
    addClassFolder,
    renameClassFolder,
    deleteClassFolder,
    setFolderMonitor,
    setFolderHomeroom,
    upsertStudent,
    bulkUpsertStudents,
    deleteStudent,
    upsertTeacher,
    bulkUpsertTeachers,
    deleteTeacher,
    applyApprovedStudentFromCloud,
    mergeStudentProfiles,
    restoreFromRecycleBin,
    permanentlyDeleteFromRecycleBin,
    upsertSubject,
    archiveSubject,
    deleteSubject,
    applySubjectPreset,
    toggleSubjectSectionScope,
    assignTeacherToSubjectSection,
    bulkUpsertSubjects,
    saveMarksBatch,
    toggleSemesterLock,
    toggleSemesterLockWithPassword,
    saveAttendanceBatch,
    saveTimetableConfig,
    saveTimetableSlot,
    deleteTimetableSlot,
    autoGenerateTimetableSection,
    autoGenerateWholeYearTimetable,
    saveExamScheduleSlot,
    deleteExamScheduleSlot,
    addStudentConductLog,
    deleteStudentConductLog,
    sortSectionRollNumbers,
    compactCachedThumbnails,
    saveTeacherAttendance,
    addCalendarEvent,
    deleteCalendarEvent,
    addDirectorLog,
    updateDirectorLogStatus,
    deleteDirectorLog,
    importHistoricalRecords,
    executeAcademicRollover,
    upsertCredential,
    upsertStudentPortalCredential,
    toggleAccountDisabled,
    deleteCredentialAccount,
    updateAccountRecoveryPhone,
    updateAccountRecoveryEmail,
    toggleTeacherCanEnrollStudents,
    importCredentialsList,
    changeCurrentPassword,
    adminResetAccountPassword,
    verifyActiveMasterPassword,
    getLockedSignInAccounts,
    clearSignInLockout,
    connectedDevices,
    deviceCounts,
    isLoadingDevices,
    devicesError,
    refreshConnectedDevices,
    manageDeviceSession,
    replaceImportedData,
    performYearRollover,
    clearDemoDataAndStartFresh,
    isSyncing,
    isUploading,
    isAutoSyncRunning,
    autoSyncEnabled,
    setAutoSyncEnabled,
    syncProgress,
    lastSyncMessage,
    updateCheck,
    pullCredentialsNow,
    pushCredentialsNow,
    reconcileRemoteAdminBootstrap,
    createOneTimeBootstrapAdmin,
    uploadAllLocalDataToCloud,
    uploadSelectedOutboxItems,
    discardOutboxItems,
    clearSyncOutbox,
    setOutboxItemsAutoSyncPaused,
    cloudSyncStatusLine,
    pendingSyncCount,
    triggerSync,
    syncArchivesNow,
    checkForUpdateAndSync,
    applyPendingUpdate,
    resolveConflict,
    pendingEnrollmentCount,
    latestPendingEnrollmentCode,
    latestPendingEnrollmentAt,
    enrollmentAlert,
    dismissEnrollmentAlert,
    applyEnrollmentSummary,
    refreshPendingEnrollmentSummary,
    toastMessage,
    showToast,
    autoLogoutWarningSeconds,
    staySignedIn,
  };

  return <SchoolContext.Provider value={value}>{children}</SchoolContext.Provider>;
};

export function useSchool(): SchoolContextValue {
  const ctx = useContext(SchoolContext);
  if (!ctx) throw new Error('useSchool must be used inside SchoolProvider');
  return ctx;
}
