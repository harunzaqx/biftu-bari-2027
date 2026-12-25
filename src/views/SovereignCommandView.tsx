import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  Activity,
  Archive,
  ChevronDown,
  ChevronUp,
  Crown,
  Database,
  Download,
  Eye,
  EyeOff,
  HardDrive,
  Headphones,
  History,
  Lock,
  LogOut,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  UserPlus,
  Users,
  Wrench,
} from 'lucide-react';
import {useSchool} from '../context/SchoolContext';
import {
  cleanupMasterOrphans,
  exportEncryptedSovereignBackup,
  fetchMasterAuditLedger,
  fetchMasterHealth,
  fetchMasterLockdown,
  fetchMasterSessions,
  fetchMasterStandardAdmins,
  fetchMasterStorage,
  forceLogoutMasterSession,
  importEncryptedSovereignBackup,
  repairMasterRecord,
  rollbackAuditEntry,
  runMasterAdminAction,
  saveMasterLockdown,
  searchMasterRecords,
  type MasterSearchRecord,
  type StandardAdminSummary,
} from '../services/sovereignService';
import type {
  AuditLedgerEntry,
  DeviceSessionRecord,
  SovereignHealthSnapshot,
  SovereignLockdownState,
  SovereignStoragePrefixStats,
} from '../types/school';
import {OPEN_ASSISTANT_EVENT} from '../utils/assistantContext';
import {formatShortTime} from '../utils/ethiopianDate';
import {MasterLockoutOverrideCard} from '../components/MasterLockoutOverrideCard';
import {RelaxLoungePanel} from '../components/RelaxLoungePanel';
import {clearRelaxDeepLinkParams, readRelaxDeepLink} from '../services/relaxService';

type SovereignTab =
  | 'ledger'
  | 'admins'
  | 'sessions'
  | 'storage'
  | 'lockdown'
  | 'backup'
  | 'health'
  | 'relax';

type LedgerFilterChip = 'ALL' | 'CREATED' | 'UPDATED' | 'STORED' | 'DELETED';

const FILTER_CHIPS: Array<{id: LedgerFilterChip; label: string}> = [
  {id: 'ALL', label: 'All'},
  {id: 'CREATED', label: 'Created'},
  {id: 'UPDATED', label: 'Updated'},
  {id: 'STORED', label: 'Stored'},
  {id: 'DELETED', label: 'Deleted'},
];

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function prettyJson(raw: string | null | undefined): string {
  if (!raw) return '';
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

const AUDIT_KEY_LABELS: Record<string, string> = {
  accountId: 'Account',
  account_id: 'Account',
  username: 'Username',
  displayName: 'Display Name',
  display_name: 'Display Name',
  role: 'Role',
  sessionEpoch: 'Session Version',
  session_epoch: 'Session Version',
  savedCount: 'Updated Records',
  deletedCount: 'Removed Records',
  restoredCount: 'Restored Records',
  status: 'Status',
  registrationStatus: 'Status',
  actionType: 'Action',
  action_type: 'Action',
  collection: 'Data Area',
  recordId: 'Record ID',
  record_id: 'Record ID',
  deviceId: 'Device ID',
  device_id: 'Device ID',
  deviceLabel: 'Device Name',
  disabled: 'Account Status',
  canEnrollStudents: 'Can Enroll Students',
  recoveryPhone: 'Recovery Phone',
  recovery_phone: 'Recovery Phone',
  phone: 'Phone Number',
  emergencyPhone: 'Emergency Phone',
  fullName: 'Full Name',
  studentId: 'Student ID',
  teacherId: 'Teacher ID',
  grade: 'Grade',
  section: 'Section',
  stream: 'Stream',
  gender: 'Gender',
  total: 'Total Score',
  semester: 'Semester',
  academicYear: 'Academic Year',
  title: 'Title',
  summary: 'Summary',
  priority: 'Priority',
  category: 'Category',
  updatedAt: 'Updated At',
  createdAt: 'Created At',
  deletedAt: 'Deleted At',
  passwordUpdatedAt: 'Password Updated',
  cardStatus: 'ID Card Status',
  idCardPdfR2Key: 'ID Card PDF',
  receiptR2Key: 'Payment Receipt',
  photoR2Key: 'Photo File',
  portraitR2Key: 'Portrait File',
  transcriptR2Key: 'Transcript File',
  ministryCardR2Key: 'Ministry Card File',
  passwordHash: 'Password Security',
  password_hash: 'Password Security',
  passwordSalt: 'Password Salt',
  password_salt: 'Password Salt',
  recoveryPinHash: 'Recovery PIN',
  recovery_pin_hash: 'Recovery PIN',
  ipAddress: 'IP Address',
  reason: 'Reason',
  notes: 'Notes',
};

const AUDIT_COLLECTION_LABELS: Record<string, string> = {
  students: 'Students',
  teachers: 'Teachers',
  subjects: 'Subjects',
  marks: 'Marks & Grades',
  attendance: 'Attendance',
  credentials: 'Accounts & Logins',
  school_credentials: 'Accounts & Logins',
  settings: 'School Settings',
  online_enrollments: 'Online Enrollments',
  announcements: 'Announcements',
  section_materials: 'Study Materials',
  timetable: 'Timetable',
  calendar_events: 'Calendar Events',
  director_logs: 'Director Logs',
};

const AUDIT_ROLE_LABELS: Record<string, string> = {
  MASTER_ADMIN: 'Sovereign Master Admin',
  ADMIN: 'School Admin',
  Admin: 'School Admin',
  TEACHER: 'Teacher',
  Teacher: 'Teacher',
  STUDENT: 'Student',
  Student: 'Student',
};

function humanizeKey(key: string): string {
  if (AUDIT_KEY_LABELS[key]) return AUDIT_KEY_LABELS[key];
  return key
    .replace(/_/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/\b\w/g, (m) => m.toUpperCase());
}

function titleCaseEnum(val: string): string {
  return val
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (m) => m.toUpperCase());
}

function formatAuditFieldValue(key: string, val: unknown): string {
  if (val === null || val === undefined || val === '') return 'None';
  if (/passwordHash|password_hash|passwordSalt|password_salt|recoveryPinHash|recovery_pin_hash/i.test(key)) {
    return val === 'NONE' ? 'Not set' : 'Encrypted (hidden)';
  }
  if (key === 'disabled') {
    return val === true ? 'Disabled' : 'Active';
  }
  if (typeof val === 'boolean') return val ? 'Yes' : 'No';
  if (typeof val === 'number') return String(val);
  if (typeof val === 'string') {
    if (key === 'accountId' || key === 'account_id') {
      if (/harun/i.test(val)) return 'Harun_ZaqX';
      if (val === 'admin-default') return 'Default Admin';
      return val;
    }
    if (key === 'role' && AUDIT_ROLE_LABELS[val]) {
      return AUDIT_ROLE_LABELS[val];
    }
    if (key === 'collection' && AUDIT_COLLECTION_LABELS[val]) {
      return AUDIT_COLLECTION_LABELS[val];
    }
    if (key === 'status' || key === 'registrationStatus' || key === 'cardStatus' || key === 'priority') {
      return /^[A-Z_]+$/.test(val) || /^[a-z_]+$/.test(val) ? titleCaseEnum(val) : val;
    }
    if (/At$|_at$/i.test(key) && /^\d{4}-\d{2}-\d{2}T/.test(val)) {
      return formatShortTime(val);
    }
    if (/R2Key$/i.test(key)) {
      return 'Stored in cloud';
    }
    return val;
  }
  if (Array.isArray(val)) {
    if (val.length === 0) return 'None';
    if (val.every((item) => typeof item === 'string' || typeof item === 'number')) {
      return val.slice(0, 6).join(', ') + (val.length > 6 ? ` (+${val.length - 6} more)` : '');
    }
    return `${val.length} item${val.length === 1 ? '' : 's'}`;
  }
  if (typeof val === 'object') {
    const entries = Object.entries(val as Record<string, unknown>);
    if (entries.length === 0) return 'None';
    return `${entries.length} detail${entries.length === 1 ? '' : 's'}`;
  }
  return String(val);
}

function formatAuditStatePlainEnglish(
  rawState: string | null | undefined,
): Array<{label: string; value: string}> {
  if (!rawState || !rawState.trim()) return [];
  try {
    const parsed = JSON.parse(rawState) as unknown;
    if (parsed === null || parsed === undefined) return [];
    if (typeof parsed !== 'object' || Array.isArray(parsed)) {
      return [{label: 'Details', value: formatAuditFieldValue('details', parsed)}];
    }
    const entries = Object.entries(parsed as Record<string, unknown>);
    if (entries.length === 0) return [];
    return entries
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => ({
        label: humanizeKey(k),
        value: formatAuditFieldValue(k, v),
      }));
  } catch {
    return [{label: 'Details', value: rawState.trim()}];
  }
}

function actionBadgeStyle(actionType: string): {bg: string; text: string; border: string} {
  if (actionType.includes('DELETE') || actionType.includes('PURGE') || actionType === 'REJECTED') {
    return {bg: 'rgba(185, 28, 28, 0.22)', text: '#FECACA', border: 'rgba(220, 38, 38, 0.45)'};
  }
  if (actionType === 'CREATED' || actionType === 'APPROVED' || actionType === 'RESTORED') {
    return {bg: 'rgba(5, 150, 105, 0.24)', text: '#A7F3D0', border: 'rgba(16, 185, 129, 0.45)'};
  }
  if (actionType.includes('STORED')) {
    return {bg: 'rgba(217, 155, 38, 0.2)', text: '#FDE68A', border: 'rgba(217, 155, 38, 0.48)'};
  }
  return {bg: 'rgba(139, 30, 36, 0.25)', text: '#FDE8EA', border: 'rgba(217, 155, 38, 0.35)'};
}

export const SovereignCommandView: React.FC = () => {
  const {
    settings,
    session,
    isMasterAdmin,
    toggleMasterStealth,
    setImpersonatingRole,
    upsertCredential,
    showToast,
  } = useSchool();

  const [tab, setTab] = useState<SovereignTab>(() => (readRelaxDeepLink().active ? 'relax' : 'ledger'));
  const [relaxDeepLink, setRelaxDeepLink] = useState<{mode: 'full' | 'radio' | null; query: string}>(() => {
    const dl = readRelaxDeepLink();
    return dl.active ? {mode: dl.mode, query: dl.query} : {mode: null, query: ''};
  });
  const [busy, setBusy] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);

  useEffect(() => {
    if (!isMasterAdmin) return;
    const dl = readRelaxDeepLink();
    if (dl.active) {
      setTab('relax');
      setRelaxDeepLink({mode: dl.mode, query: dl.query});
      clearRelaxDeepLinkParams();
    }
    const handleOpenRelax = () => setTab('relax');
    window.addEventListener('bb:open-relax', handleOpenRelax);
    return () => window.removeEventListener('bb:open-relax', handleOpenRelax);
  }, [isMasterAdmin]);

  // Audit Ledger
  const [ledgerFilter, setLedgerFilter] = useState<LedgerFilterChip>('ALL');
  const [ledgerQuery, setLedgerQuery] = useState('');
  const [ledgerEntries, setLedgerEntries] = useState<AuditLedgerEntry[]>([]);
  const [expandedAuditId, setExpandedAuditId] = useState<string | null>(null);
  const [rollingBackId, setRollingBackId] = useState<string | null>(null);

  // Standard Admins (#1, #2...)
  const [admins, setAdmins] = useState<StandardAdminSummary[]>([]);
  const [newAdminUser, setNewAdminUser] = useState('');
  const [newAdminName, setNewAdminName] = useState('');
  const [newAdminPwd, setNewAdminPwd] = useState('');
  const [newAdminPin, setNewAdminPin] = useState('');
  const [adminBusyId, setAdminBusyId] = useState<string | null>(null);

  // Active Sessions
  const [sessions, setSessions] = useState<DeviceSessionRecord[]>([]);
  const [revokingDeviceId, setRevokingDeviceId] = useState<string | null>(null);

  // Storage & D1
  const [storageStats, setStorageStats] = useState<{
    totalObjects: number;
    totalBytes: number;
    breakdown: SovereignStoragePrefixStats[];
  }>({totalObjects: 0, totalBytes: 0, breakdown: []});

  // Emergency Lockdown
  const [lockdown, setLockdown] = useState<SovereignLockdownState>({
    pauseEnrollments: false,
    freezeNonMasterEdits: false,
    bannerMessage: '',
  });

  // Backup & Restore
  const [backupPass, setBackupPass] = useState('');
  const [restorePass, setRestorePass] = useState('');
  const [backupStatus, setBackupStatus] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Health & Direct Repair
  const [health, setHealth] = useState<SovereignHealthSnapshot | null>(null);
  const [recordQuery, setRecordQuery] = useState('');
  const [recordResults, setRecordResults] = useState<MasterSearchRecord[]>([]);
  const [editingRecord, setEditingRecord] = useState<MasterSearchRecord | null>(null);
  const [editJsonDraft, setEditJsonDraft] = useState('');
  const [editClearDeleted, setEditClearDeleted] = useState(true);

  const cloudSync = settings.cloudSync;
  const deviceId = settings.deviceId;
  const isStealth = session.isAnonymousMaster !== false;

  const loadLedger = useCallback(async () => {
    setBusy(true);
    setBannerError(null);
    const res = await fetchMasterAuditLedger(cloudSync, deviceId, {
      actionType: ledgerFilter === 'ALL' ? undefined : ledgerFilter,
      q: ledgerQuery.trim() || undefined,
      limit: 120,
    });
    setBusy(false);
    if (!res.ok) {
      setBannerError(res.error || 'Could not load audit ledger.');
      return;
    }
    setLedgerEntries(res.entries);
  }, [cloudSync, deviceId, ledgerFilter, ledgerQuery]);

  const loadAdmins = useCallback(async () => {
    setBusy(true);
    setBannerError(null);
    const res = await fetchMasterStandardAdmins(cloudSync, deviceId);
    setBusy(false);
    if (!res.ok) {
      setBannerError(res.error || 'Could not load standard Admin registry.');
      return;
    }
    setAdmins(res.admins);
  }, [cloudSync, deviceId]);

  const loadSessions = useCallback(async () => {
    setBusy(true);
    setBannerError(null);
    const res = await fetchMasterSessions(cloudSync, deviceId);
    setBusy(false);
    if (!res.ok) {
      setBannerError(res.error || 'Could not load active sessions.');
      return;
    }
    setSessions(res.devices);
  }, [cloudSync, deviceId]);

  const loadStorage = useCallback(async () => {
    setBusy(true);
    setBannerError(null);
    const res = await fetchMasterStorage(cloudSync, deviceId);
    setBusy(false);
    if (!res.ok) {
      setBannerError(res.error || 'Could not inspect R2 storage.');
      return;
    }
    setStorageStats({
      totalObjects: res.totalObjects,
      totalBytes: res.totalBytes,
      breakdown: res.breakdown,
    });
  }, [cloudSync, deviceId]);

  const loadLockdown = useCallback(async () => {
    setBusy(true);
    setBannerError(null);
    const res = await fetchMasterLockdown(cloudSync, deviceId);
    setBusy(false);
    if (res.ok && res.lockdown) {
      setLockdown(res.lockdown);
    } else if (!res.ok) {
      setBannerError(res.error || 'Could not load lockdown state.');
    }
  }, [cloudSync, deviceId]);

  const loadHealth = useCallback(async () => {
    setBusy(true);
    setBannerError(null);
    const res = await fetchMasterHealth(cloudSync, deviceId);
    setBusy(false);
    if (res.ok && res.health) {
      setHealth(res.health);
    } else if (!res.ok) {
      setBannerError(res.error || 'Health check failed.');
    }
  }, [cloudSync, deviceId]);

  useEffect(() => {
    if (!isMasterAdmin) return;
    if (tab === 'ledger') void loadLedger();
    else if (tab === 'admins') void loadAdmins();
    else if (tab === 'sessions') void loadSessions();
    else if (tab === 'storage') void loadStorage();
    else if (tab === 'lockdown') void loadLockdown();
    else if (tab === 'health') void loadHealth();
  }, [isMasterAdmin, tab, loadLedger, loadAdmins, loadSessions, loadStorage, loadLockdown, loadHealth]);

  const filteredLedger = useMemo(() => {
    if (ledgerFilter === 'ALL') return ledgerEntries;
    return ledgerEntries.filter((entry) => {
      const a = entry.actionType.toUpperCase();
      if (ledgerFilter === 'CREATED') return a === 'CREATED' || a === 'APPROVED';
      if (ledgerFilter === 'UPDATED') return a === 'UPDATED' || a === 'RESTORED';
      if (ledgerFilter === 'STORED') return a === 'STORED_MEDIA';
      if (ledgerFilter === 'DELETED')
        return a === 'SOFT_DELETED' || a === 'PERMANENT_PURGED' || a === 'REJECTED';
      return true;
    });
  }, [ledgerEntries, ledgerFilter]);

  if (!isMasterAdmin || session.impersonatingRole) {
    return null;
  }

  const handleRollback = async (entry: AuditLedgerEntry) => {
    setRollingBackId(entry.auditId);
    const res = await rollbackAuditEntry(cloudSync, deviceId, entry.auditId);
    setRollingBackId(null);
    if (res.ok) {
      showToast(`Reverted ${entry.collection}/${entry.recordId} to previous state.`);
      void loadLedger();
    } else {
      setBannerError(res.error || 'Rollback failed.');
    }
  };

  const handleCreateAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAdminUser.trim() || newAdminPwd.length < 8) {
      setBannerError('Enter a username and an 8+ character password.');
      return;
    }
    setBusy(true);
    setBannerError(null);
    const res = await upsertCredential({
      username: newAdminUser.trim(),
      displayName: newAdminName.trim() || newAdminUser.trim(),
      role: 'Admin',
      password: newAdminPwd,
      recoveryPin: newAdminPin.trim() || undefined,
    });
    setBusy(false);
    if (res.ok) {
      showToast(`Created standard Admin: ${newAdminUser.trim()}`);
      setNewAdminUser('');
      setNewAdminName('');
      setNewAdminPwd('');
      setNewAdminPin('');
      void loadAdmins();
    } else {
      setBannerError(res.message);
    }
  };

  const handleAdminAction = async (accountId: string, action: 'pause' | 'resume' | 'revoke') => {
    setAdminBusyId(accountId);
    const res = await runMasterAdminAction(cloudSync, deviceId, accountId, action);
    setAdminBusyId(null);
    if (res.ok) {
      showToast(`Admin account ${action} completed.`);
      void loadAdmins();
    } else {
      setBannerError(res.error || 'Could not update standard Admin.');
    }
  };

  const handleForceLogout = async (targetDeviceId: string) => {
    setRevokingDeviceId(targetDeviceId);
    const res = await forceLogoutMasterSession(cloudSync, deviceId, targetDeviceId);
    setRevokingDeviceId(null);
    if (res.ok) {
      showToast('Session revoked remotely.');
      void loadSessions();
    } else {
      setBannerError(res.error || 'Force logout failed.');
    }
  };

  const handleCleanupOrphans = async () => {
    setBusy(true);
    const res = await cleanupMasterOrphans(cloudSync, deviceId);
    setBusy(false);
    if (res.ok) {
      showToast(`Cleaned ${res.deletedCount} orphaned media object(s).`);
      void loadStorage();
    } else {
      setBannerError(res.error || 'Orphan cleanup failed.');
    }
  };

  const handleSaveLockdown = async () => {
    setBusy(true);
    const res = await saveMasterLockdown(cloudSync, deviceId, lockdown);
    setBusy(false);
    if (res.ok && res.lockdown) {
      setLockdown(res.lockdown);
      showToast('Emergency lockdown policy updated.');
    } else {
      setBannerError(res.error || 'Could not save lockdown policy.');
    }
  };

  const handleExportBackup = async () => {
    setBackupStatus(null);
    setBusy(true);
    const res = await exportEncryptedSovereignBackup(cloudSync, deviceId, backupPass);
    setBusy(false);
    if (res.ok) {
      setBackupStatus(`Encrypted snapshot exported: ${res.filename}`);
      setBackupPass('');
    } else {
      setBackupStatus(res.error || 'Export failed.');
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    setBackupStatus(null);
    const text = await file.text();
    const res = await importEncryptedSovereignBackup(cloudSync, deviceId, text, restorePass);
    setBusy(false);
    if (res.ok) {
      setBackupStatus(`Restored ${res.restoredSyncCount ?? 0} records from encrypted backup.`);
      setRestorePass('');
    } else {
      setBackupStatus(res.error || 'Restore failed.');
    }
  };

  const handleRecordSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!recordQuery.trim()) return;
    setBusy(true);
    const res = await searchMasterRecords(cloudSync, deviceId, recordQuery);
    setBusy(false);
    if (res.ok) {
      setRecordResults(res.records);
      setEditingRecord(null);
    } else {
      setBannerError(res.error || 'Record search failed.');
    }
  };

  const handleRepairSubmit = async () => {
    if (!editingRecord) return;
    try {
      JSON.parse(editJsonDraft);
    } catch {
      setBannerError('Invalid JSON payload — fix syntax before saving.');
      return;
    }
    setBusy(true);
    const res = await repairMasterRecord(cloudSync, deviceId, {
      collection: editingRecord.collection,
      recordId: editingRecord.recordId,
      payloadJson: editJsonDraft,
      clearDeleted: editClearDeleted,
    });
    setBusy(false);
    if (res.ok) {
      showToast(`Repaired ${editingRecord.collection}/${editingRecord.recordId}`);
      setEditingRecord(null);
      const refreshed = await searchMasterRecords(cloudSync, deviceId, recordQuery);
      if (refreshed.ok) setRecordResults(refreshed.records);
    } else {
      setBannerError(res.error || 'Repair failed.');
    }
  };

  const tabs: Array<{id: SovereignTab; label: string; icon: React.ReactNode}> = [
    {id: 'ledger', label: 'Audit Ledger', icon: <History className="w-4 h-4 shrink-0" />},
    {id: 'admins', label: 'Admins', icon: <Users className="w-4 h-4 shrink-0" />},
    {id: 'sessions', label: 'Sessions', icon: <ShieldCheck className="w-4 h-4 shrink-0" />},
    {id: 'storage', label: 'Storage & D1', icon: <HardDrive className="w-4 h-4 shrink-0" />},
    {id: 'lockdown', label: 'Lockdown', icon: <Lock className="w-4 h-4 shrink-0" />},
    {id: 'backup', label: 'Backup', icon: <Archive className="w-4 h-4 shrink-0" />},
    {id: 'health', label: 'Health & Repair', icon: <Activity className="w-4 h-4 shrink-0" />},
    {id: 'relax', label: 'Relax Lounge', icon: <Headphones className="w-4 h-4 shrink-0" />},
  ];

  return (
    <div className="space-y-4 max-w-6xl mx-auto">
      {/* Sovereign Throne Header */}
      <section
        className="sovereign-banner sovereign-filigree rounded-2xl p-4 sm:p-5 text-white shadow-lg"
      >
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold tracking-wide uppercase border"
                style={{
                  backgroundColor: 'rgba(217, 155, 38, 0.18)',
                  borderColor: 'rgba(217, 155, 38, 0.65)',
                  color: '#FDE68A',
                }}
              >
                <Crown className="w-3.5 h-3.5" />
                Sovereign
              </span>
              <span className="text-xs font-medium text-emerald-200/90">
                Invisible Zero-Count Tier • Admin #0
              </span>
            </div>
            <h1 className="text-lg sm:text-2xl font-bold tracking-tight leading-snug">
              Sovereign Command Center
            </h1>
            <p className="text-xs sm:text-sm text-rose-100/85 max-w-2xl">
              Complete system audit trail, standard Admin governance, storage inspection, emergency lockdown, and encrypted disaster recovery.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Stealth Toggle */}
            <button
              type="button"
              onClick={toggleMasterStealth}
              className="min-h-[44px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-2 border transition-colors"
              style={
                isStealth
                  ? {
                      backgroundColor: 'rgba(6, 78, 59, 0.85)',
                      borderColor: 'rgba(16, 185, 129, 0.55)',
                      color: '#ECFDF5',
                    }
                  : {
                      backgroundColor: 'rgba(139, 30, 36, 0.65)',
                      borderColor: 'rgba(217, 155, 38, 0.55)',
                      color: '#FEF3C7',
                    }
              }
            >
              {isStealth ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              <span>Stealth: {isStealth ? 'System Registry' : 'Visible'}</span>
            </button>

            {/* Open Sovereign Assistant */}
            <button
              type="button"
              onClick={() => window.dispatchEvent(new CustomEvent(OPEN_ASSISTANT_EVENT))}
              className="min-h-[44px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-2 border transition-colors"
              style={{
                backgroundColor: 'rgba(217, 155, 38, 0.2)',
                borderColor: 'rgba(217, 155, 38, 0.6)',
                color: '#FEF3C7',
              }}
            >
              <Sparkles className="w-4 h-4" />
              <span>Sovereign Assistant</span>
            </button>
          </div>
        </div>

        {/* Role Impersonation Preview Strip */}
        <div
          className="mt-4 pt-3 border-t flex flex-wrap items-center gap-2"
          style={{borderColor: 'rgba(217, 155, 38, 0.28)'}}
        >
          <span className="text-xs font-semibold text-amber-200/90 mr-1">
            View As (Preview):
          </span>
          {(['Admin', 'Teacher', 'Student'] as const).map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => {
                setImpersonatingRole(r);
                showToast(`Previewing workspace as ${r}`);
              }}
              className="min-h-[44px] px-3 rounded-xl text-xs font-semibold border transition-colors hover:bg-white/10"
              style={{
                borderColor: 'rgba(255,255,255,0.28)',
                color: '#F8FAFC',
              }}
            >
              {r}
            </button>
          ))}
        </div>
      </section>

      {/* Navigation Tabs */}
      <nav
        aria-label="Sovereign Command sections"
        className="flex gap-1.5 overflow-x-auto pb-1 -mx-1 px-1"
      >
        {tabs.map((t) => {
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className="min-h-[44px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 border whitespace-nowrap shrink-0 transition-colors"
              style={
                active
                  ? {
                      backgroundColor: 'var(--brand-primary)',
                      borderColor: '#D99B26',
                      color: '#FFFFFF',
                    }
                  : {
                      backgroundColor: 'var(--surface-card)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-primary)',
                    }
              }
            >
              {t.icon}
              <span>{t.label}</span>
            </button>
          );
        })}
      </nav>

      {bannerError && (
        <div
          className="rounded-xl p-3 border text-xs font-medium flex items-center justify-between gap-2"
          style={{
            backgroundColor: 'rgba(139, 30, 36, 0.25)',
            borderColor: 'rgba(220, 38, 38, 0.45)',
            color: '#FECACA',
          }}
        >
          <span className="flex items-center gap-2 min-w-0">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <span className="break-words">{bannerError}</span>
          </span>
          <button
            type="button"
            onClick={() => setBannerError(null)}
            className="min-h-[44px] px-2 text-xs font-bold underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* TAB 1: AUDIT LEDGER */}
      {tab === 'ledger' && (
        <section className="bb-card rounded-2xl p-4 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center gap-2 justify-between">
            <div className="flex flex-wrap items-center gap-1.5">
              {FILTER_CHIPS.map((chip) => {
                const active = ledgerFilter === chip.id;
                return (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={() => setLedgerFilter(chip.id)}
                    className="min-h-[44px] px-3 rounded-xl text-xs font-semibold border transition-colors"
                    style={
                      active
                        ? {
                            backgroundColor: '#064E3B',
                            borderColor: '#10B981',
                            color: '#ECFDF5',
                          }
                        : {
                            backgroundColor: 'var(--surface-elevated)',
                            borderColor: 'var(--border-subtle)',
                            color: 'var(--text-secondary)',
                          }
                    }
                  >
                    {chip.label}
                  </button>
                );
              })}
            </div>
            <div className="flex items-center gap-2">
              <div className="relative flex-1 sm:w-64">
                <Search
                  className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  style={{color: 'var(--text-muted)'}}
                />
                <input
                  type="text"
                  value={ledgerQuery}
                  onChange={(e) => setLedgerQuery(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && void loadLedger()}
                  placeholder="Search ID, actor, summary..."
                  className="bb-input w-full min-h-[44px] pl-9 pr-3 text-[16px] sm:text-sm"
                />
              </div>
              <button
                type="button"
                onClick={() => void loadLedger()}
                disabled={busy}
                className="min-h-[44px] min-w-[44px] px-3 rounded-xl border inline-flex items-center justify-center"
                style={{
                  backgroundColor: 'var(--surface-elevated)',
                  borderColor: 'var(--border-subtle)',
                }}
                aria-label="Refresh audit ledger"
              >
                <RefreshCw className={`w-4 h-4 ${busy ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          {filteredLedger.length === 0 ? (
            <div className="py-10 text-center text-sm" style={{color: 'var(--text-muted)'}}>
              {busy ? 'Loading audit stream...' : 'No audit entries match the current filter.'}
            </div>
          ) : (
            <div className="space-y-2">
              {filteredLedger.map((entry) => {
                const badge = actionBadgeStyle(entry.actionType);
                const isOpen = expandedAuditId === entry.auditId;
                const canRollback =
                  Boolean(entry.beforeJson) &&
                  (entry.actionType === 'UPDATED' || entry.actionType === 'SOFT_DELETED');
                return (
                  <div
                    key={entry.auditId}
                    className="rounded-xl border overflow-hidden"
                    style={{
                      backgroundColor: 'var(--surface-elevated)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => setExpandedAuditId(isOpen ? null : entry.auditId)}
                      className="w-full min-h-[56px] p-3 text-left flex items-start sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span
                            className="px-2 py-0.5 rounded-md text-[11px] font-bold border"
                            style={{
                              backgroundColor: badge.bg,
                              color: badge.text,
                              borderColor: badge.border,
                            }}
                          >
                            {entry.actionType}
                          </span>
                          <span className="text-xs font-mono" style={{color: 'var(--text-muted)'}}>
                            {entry.collection} / {entry.recordId}
                          </span>
                        </div>
                        <p className="text-sm font-medium break-words" style={{color: 'var(--text-primary)'}}>
                          {entry.summary}
                        </p>
                        <p className="text-xs" style={{color: 'var(--text-muted)'}}>
                          Actor: {entry.actorName} ({entry.actorRole}) • {formatShortTime(entry.createdAt)}
                        </p>
                      </div>
                      {isOpen ? (
                        <ChevronUp className="w-4 h-4 shrink-0 mt-1" />
                      ) : (
                        <ChevronDown className="w-4 h-4 shrink-0 mt-1" />
                      )}
                    </button>

                    {isOpen && (
                      <div
                        className="p-3 pt-2 border-t space-y-3"
                        style={{borderColor: 'var(--border-subtle)'}}
                      >
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                          {(['before', 'after'] as const).map((side) => {
                            const items = formatAuditStatePlainEnglish(
                              side === 'before' ? entry.beforeJson : entry.afterJson,
                            );
                            const isBefore = side === 'before';
                            return (
                              <div key={side} className="space-y-1.5 min-w-0">
                                <span
                                  className={`text-[11px] font-bold uppercase tracking-wide ${
                                    isBefore ? 'text-rose-300' : 'text-emerald-300'
                                  }`}
                                >
                                  {isBefore ? 'Before State' : 'After State'}
                                </span>
                                <div
                                  className="rounded-xl p-3 max-h-64 overflow-y-auto border space-y-1.5"
                                  style={{
                                    backgroundColor: 'rgba(0,0,0,0.22)',
                                    borderColor: isBefore
                                      ? 'rgba(244, 63, 94, 0.25)'
                                      : 'rgba(16, 185, 129, 0.25)',
                                  }}
                                >
                                  {items.length === 0 ? (
                                    <p className="text-xs italic" style={{color: 'var(--text-muted)'}}>
                                      {isBefore
                                        ? 'No previous record recorded'
                                        : 'No new record recorded'}
                                    </p>
                                  ) : (
                                    <div className="flex flex-wrap gap-1.5">
                                      {items.map((item, idx) => (
                                        <div
                                          key={`${item.label}-${idx}`}
                                          className="inline-flex flex-wrap items-baseline gap-1 px-2.5 py-1 rounded-lg border text-xs leading-snug max-w-full"
                                          style={{
                                            backgroundColor: 'var(--surface-card)',
                                            borderColor: 'var(--border-subtle)',
                                          }}
                                        >
                                          <span
                                            className="font-semibold"
                                            style={{color: 'var(--text-muted)'}}
                                          >
                                            {item.label}:
                                          </span>
                                          <span
                                            className="font-bold break-words"
                                            style={{color: 'var(--text-primary)'}}
                                          >
                                            {item.value}
                                          </span>
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>

                        {canRollback && (
                          <div className="flex justify-end">
                            <button
                              type="button"
                              disabled={rollingBackId === entry.auditId}
                              onClick={() => void handleRollback(entry)}
                              className="min-h-[44px] px-4 rounded-xl text-xs font-bold inline-flex items-center gap-2 border"
                              style={{
                                backgroundColor: '#064E3B',
                                borderColor: '#10B981',
                                color: '#ECFDF5',
                              }}
                            >
                              <RotateCcw className="w-4 h-4" />
                              {rollingBackId === entry.auditId
                                ? 'Reverting...'
                                : 'Revert to Before State'}
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* TAB 2: STANDARD ADMINS (#1, #2...) */}
      {tab === 'admins' && (
        <div className="space-y-4">
          <MasterLockoutOverrideCard />
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <section className="bb-card rounded-2xl p-4 lg:col-span-2 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold">Standard Admin Registry</h2>
                <p className="text-xs" style={{color: 'var(--text-muted)'}}>
                  {admins.length} counted Admin account(s) — Sovereign Master is excluded (#0)
                </p>
              </div>
              <button
                type="button"
                onClick={() => void loadAdmins()}
                className="min-h-[44px] min-w-[44px] rounded-xl border inline-flex items-center justify-center"
                style={{borderColor: 'var(--border-subtle)'}}
                aria-label="Refresh Admin registry"
              >
                <RefreshCw className={`w-4 h-4 ${busy ? 'animate-spin' : ''}`} />
              </button>
            </div>
            <div className="space-y-2">
              {admins.map((a) => (
                <div
                  key={a.accountId}
                  className="rounded-xl p-3 border flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  style={{
                    backgroundColor: 'var(--surface-elevated)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span
                        className="px-2 py-0.5 rounded-md text-[11px] font-bold border"
                        style={{
                          backgroundColor: 'rgba(217, 155, 38, 0.16)',
                          borderColor: 'rgba(217, 155, 38, 0.45)',
                          color: '#FDE68A',
                        }}
                      >
                        Admin #{a.adminNumber}
                      </span>
                      <span className="font-semibold text-sm">{a.displayName}</span>
                      {a.disabled && (
                        <span className="text-[11px] font-bold text-rose-300">Paused</span>
                      )}
                    </div>
                    <p className="text-xs mt-0.5" style={{color: 'var(--text-muted)'}}>
                      @{a.username} • Session Epoch {a.sessionEpoch}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {a.disabled ? (
                      <button
                        type="button"
                        disabled={adminBusyId === a.accountId}
                        onClick={() => void handleAdminAction(a.accountId, 'resume')}
                        className="min-h-[44px] px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 border"
                        style={{
                          backgroundColor: '#064E3B',
                          borderColor: '#10B981',
                          color: '#ECFDF5',
                        }}
                      >
                        <PlayCircle className="w-4 h-4" /> Resume
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={adminBusyId === a.accountId}
                        onClick={() => void handleAdminAction(a.accountId, 'pause')}
                        className="min-h-[44px] px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 border"
                        style={{borderColor: 'var(--border-subtle)'}}
                      >
                        <PauseCircle className="w-4 h-4" /> Pause
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={adminBusyId === a.accountId}
                      onClick={() => void handleAdminAction(a.accountId, 'revoke')}
                      className="min-h-[44px] px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 border"
                      style={{
                        backgroundColor: 'rgba(139, 30, 36, 0.35)',
                        borderColor: 'rgba(220, 38, 38, 0.5)',
                        color: '#FECACA',
                      }}
                    >
                      <LogOut className="w-4 h-4" /> Revoke
                    </button>
                  </div>
                </div>
              ))}
              {admins.length === 0 && (
                <p className="text-sm py-6 text-center" style={{color: 'var(--text-muted)'}}>
                  No standard Admin accounts found.
                </p>
              )}
            </div>
          </section>

          <form onSubmit={(e) => void handleCreateAdmin(e)} className="bb-card rounded-2xl p-4 space-y-3">
            <h2 className="text-base font-bold flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-amber-400" />
              Create Standard Admin
            </h2>
            <input
              type="text"
              value={newAdminUser}
              onChange={(e) => setNewAdminUser(e.target.value)}
              placeholder="Username (e.g. director_office)"
              className="bb-input w-full min-h-[44px] text-[16px] sm:text-sm"
              required
            />
            <input
              type="text"
              value={newAdminName}
              onChange={(e) => setNewAdminName(e.target.value)}
              placeholder="Display Name"
              className="bb-input w-full min-h-[44px] text-[16px] sm:text-sm"
            />
            <input
              type="password"
              value={newAdminPwd}
              onChange={(e) => setNewAdminPwd(e.target.value)}
              placeholder="Password (min 8 chars)"
              minLength={8}
              className="bb-input w-full min-h-[44px] text-[16px] sm:text-sm"
              required
            />
            <input
              type="password"
              value={newAdminPin}
              onChange={(e) => setNewAdminPin(e.target.value)}
              placeholder="Optional Recovery PIN"
              className="bb-input w-full min-h-[44px] text-[16px] sm:text-sm"
            />
            <button
              type="submit"
              disabled={busy}
              className="w-full min-h-[44px] rounded-xl text-sm font-bold text-white border"
              style={{
                backgroundColor: '#064E3B',
                borderColor: '#10B981',
              }}
            >
              Provision Admin #{admins.length + 1}
            </button>
            </form>
          </div>
        </div>
      )}

      {/* TAB 3: LIVE SESSIONS & DEVICE RADAR */}
      {tab === 'sessions' && (
        <section className="bb-card rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold">Live Active Sessions &amp; Device Radar</h2>
              <p className="text-xs" style={{color: 'var(--text-muted)'}}>
                Force-logout any standard Admin, Teacher, or Student device immediately.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadSessions()}
              className="min-h-[44px] min-w-[44px] rounded-xl border inline-flex items-center justify-center"
              style={{borderColor: 'var(--border-subtle)'}}
              aria-label="Refresh active sessions"
            >
              <RefreshCw className={`w-4 h-4 ${busy ? 'animate-spin' : ''}`} />
            </button>
          </div>

          <div className="space-y-2">
            {sessions.map((dev) => (
              <div
                key={dev.deviceId}
                className="rounded-xl p-3 border flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                style={{
                  backgroundColor: 'var(--surface-elevated)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-semibold text-sm">{dev.deviceLabel || dev.deviceId}</span>
                    <span
                      className="px-2 py-0.5 rounded-md text-[11px] font-bold border"
                      style={{borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)'}}
                    >
                      {dev.role}
                    </span>
                    {dev.status === 'banned' && (
                      <span className="text-[11px] font-bold text-rose-300">Banned</span>
                    )}
                    {dev.status === 'logged_out' && (
                      <span className="text-[11px] font-bold text-amber-300">Logged Out</span>
                    )}
                  </div>
                  <p className="text-xs mt-0.5" style={{color: 'var(--text-muted)'}}>
                    {dev.username} • {dev.platformSummary} • Epoch {dev.sessionEpoch} • Last login{' '}
                    {formatShortTime(dev.lastLoginAt)}
                  </p>
                </div>
                {dev.deviceId !== deviceId && dev.role !== 'MASTER_ADMIN' && (
                  <button
                    type="button"
                    disabled={revokingDeviceId === dev.deviceId}
                    onClick={() => void handleForceLogout(dev.deviceId)}
                    className="min-h-[44px] px-3.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 border shrink-0"
                    style={{
                      backgroundColor: 'rgba(139, 30, 36, 0.35)',
                      borderColor: 'rgba(220, 38, 38, 0.5)',
                      color: '#FECACA',
                    }}
                  >
                    <LogOut className="w-4 h-4" />
                    Force Logout
                  </button>
                )}
              </div>
            ))}
            {sessions.length === 0 && (
              <p className="text-sm py-6 text-center" style={{color: 'var(--text-muted)'}}>
                No active device sessions recorded.
              </p>
            )}
          </div>
        </section>
      )}

      {/* TAB 4: R2 STORAGE & D1 INSPECTOR */}
      {tab === 'storage' && (
        <section className="bb-card rounded-2xl p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold">R2 Storage &amp; D1 Media Inspector</h2>
              <p className="text-xs" style={{color: 'var(--text-muted)'}}>
                {storageStats.totalObjects} objects • {formatBytes(storageStats.totalBytes)} total
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void loadStorage()}
                className="min-h-[44px] px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 border"
                style={{borderColor: 'var(--border-subtle)'}}
              >
                <RefreshCw className={`w-4 h-4 ${busy ? 'animate-spin' : ''}`} /> Refresh
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleCleanupOrphans()}
                className="min-h-[44px] px-3.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 border"
                style={{
                  backgroundColor: 'rgba(139, 30, 36, 0.45)',
                  borderColor: 'rgba(220, 38, 38, 0.55)',
                  color: '#FECACA',
                }}
              >
                <Trash2 className="w-4 h-4" /> Clean Orphaned Media
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {storageStats.breakdown.map((b) => (
              <div
                key={b.prefix}
                className="rounded-xl p-3.5 border space-y-1"
                style={{
                  backgroundColor: 'var(--surface-elevated)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <p className="text-xs font-mono text-amber-300 truncate">{b.prefix}</p>
                <p className="text-lg font-bold tabular-data">{b.count} files</p>
                <p className="text-xs" style={{color: 'var(--text-muted)'}}>
                  {formatBytes(b.totalBytes)}
                </p>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* TAB 5: EMERGENCY LOCKDOWN */}
      {tab === 'lockdown' && (
        <section className="bb-card rounded-2xl p-4 space-y-4 max-w-2xl">
          <div>
            <h2 className="text-base font-bold flex items-center gap-2">
              <Lock className="w-4 h-4 text-rose-400" />
              Master Emergency Lockdown Switch
            </h2>
            <p className="text-xs mt-1" style={{color: 'var(--text-muted)'}}>
              Pause public ?enroll=1 submissions or freeze non-Master edits across the entire school immediately.
            </p>
          </div>

          <label
            className="flex items-center justify-between gap-3 rounded-xl p-3.5 border cursor-pointer min-h-[56px]"
            style={{
              backgroundColor: 'var(--surface-elevated)',
              borderColor: lockdown.pauseEnrollments ? '#DC2626' : 'var(--border-subtle)',
            }}
          >
            <div>
              <p className="text-sm font-semibold">Pause Public Online Enrollments (?enroll=1)</p>
              <p className="text-xs" style={{color: 'var(--text-muted)'}}>
                Returns HTTP 503 with your banner message to new applicants.
              </p>
            </div>
            <input
              type="checkbox"
              checked={lockdown.pauseEnrollments}
              onChange={(e) => setLockdown((p) => ({...p, pauseEnrollments: e.target.checked}))}
              className="w-5 h-5 accent-red-700"
            />
          </label>

          <label
            className="flex items-center justify-between gap-3 rounded-xl p-3.5 border cursor-pointer min-h-[56px]"
            style={{
              backgroundColor: 'var(--surface-elevated)',
              borderColor: lockdown.freezeNonMasterEdits ? '#DC2626' : 'var(--border-subtle)',
            }}
          >
            <div>
              <p className="text-sm font-semibold">Freeze Non-Master Edits (Read-Only Mode)</p>
              <p className="text-xs" style={{color: 'var(--text-muted)'}}>
                Blocks cloud writes from standard Admins and Teachers while keeping Master Admin active.
              </p>
            </div>
            <input
              type="checkbox"
              checked={lockdown.freezeNonMasterEdits}
              onChange={(e) => setLockdown((p) => ({...p, freezeNonMasterEdits: e.target.checked}))}
              className="w-5 h-5 accent-red-700"
            />
          </label>

          <div className="space-y-1.5">
            <label htmlFor="sovereign-lockdown-banner" className="text-xs font-semibold block">
              Custom Lockdown Banner Message
            </label>
            <textarea
              id="sovereign-lockdown-banner"
              rows={2}
              value={lockdown.bannerMessage}
              onChange={(e) => setLockdown((p) => ({...p, bannerMessage: e.target.value}))}
              placeholder="e.g., System maintenance in progress. Please try again shortly."
              className="bb-input w-full text-[16px] sm:text-sm p-3"
            />
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={() => void handleSaveLockdown()}
            className="min-h-[44px] px-5 rounded-xl text-sm font-bold text-white border"
            style={{
              backgroundColor: '#8B1E24',
              borderColor: '#D99B26',
            }}
          >
            Save Lockdown Policy
          </button>
        </section>
      )}

      {/* TAB 6: ENCRYPTED SOVEREIGN BACKUP */}
      {tab === 'backup' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <section className="bb-card rounded-2xl p-4 space-y-3">
            <h2 className="text-base font-bold flex items-center gap-2">
              <Download className="w-4 h-4 text-emerald-400" />
              Export Encrypted Snapshot
            </h2>
            <p className="text-xs" style={{color: 'var(--text-muted)'}}>
              Exports a PBKDF2 + AES-GCM encrypted JSON snapshot containing D1 school records, enrollments, and audit history.
            </p>
            <input
              type="password"
              value={backupPass}
              onChange={(e) => setBackupPass(e.target.value)}
              placeholder="Encryption passphrase (min 8 chars)"
              className="bb-input w-full min-h-[44px] text-[16px] sm:text-sm"
            />
            <button
              type="button"
              disabled={busy || backupPass.length < 8}
              onClick={() => void handleExportBackup()}
              className="min-h-[44px] px-4 rounded-xl text-xs font-bold text-white border disabled:opacity-50"
              style={{backgroundColor: '#064E3B', borderColor: '#10B981'}}
            >
              Download Encrypted Backup
            </button>
          </section>

          <section className="bb-card rounded-2xl p-4 space-y-3">
            <h2 className="text-base font-bold flex items-center gap-2">
              <Upload className="w-4 h-4 text-amber-400" />
              Restore Encrypted Snapshot
            </h2>
            <p className="text-xs" style={{color: 'var(--text-muted)'}}>
              Enter the exact passphrase used during export, then select the encrypted .enc.json file.
            </p>
            <input
              type="password"
              value={restorePass}
              onChange={(e) => setRestorePass(e.target.value)}
              placeholder="Decryption passphrase (min 8 chars)"
              className="bb-input w-full min-h-[44px] text-[16px] sm:text-sm"
            />
            <input
              ref={fileInputRef}
              type="file"
              accept=".json"
              className="hidden"
              onChange={(e) => void handleImportFile(e)}
            />
            <button
              type="button"
              disabled={busy || restorePass.length < 8}
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[44px] px-4 rounded-xl text-xs font-bold text-white border disabled:opacity-50"
              style={{backgroundColor: '#8B1E24', borderColor: '#D99B26'}}
            >
              Choose Backup File &amp; Restore
            </button>
          </section>

          {backupStatus && (
            <div className="md:col-span-2 bb-card rounded-xl p-3 text-xs font-medium text-amber-200">
              {backupStatus}
            </div>
          )}
        </div>
      )}

      {/* TAB 7: HEALTH TELEMETRY & DIRECT RECORD REPAIR */}
      {tab === 'health' && (
        <div className="space-y-4">
          <section className="bb-card rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-bold flex items-center gap-2">
                <Database className="w-4 h-4 text-emerald-400" />
                System &amp; Worker Health Telemetry
              </h2>
              <button
                type="button"
                onClick={() => void loadHealth()}
                className="min-h-[44px] min-w-[44px] rounded-xl border inline-flex items-center justify-center"
                style={{borderColor: 'var(--border-subtle)'}}
                aria-label="Refresh health telemetry"
              >
                <RefreshCw className={`w-4 h-4 ${busy ? 'animate-spin' : ''}`} />
              </button>
            </div>
            {health ? (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="rounded-xl p-3 border" style={{borderColor: 'var(--border-subtle)', backgroundColor: 'var(--surface-elevated)'}}>
                  <p className="text-[11px]" style={{color: 'var(--text-muted)'}}>D1 Latency</p>
                  <p className="text-lg font-bold tabular-data">{health.d1LatencyMs} ms</p>
                </div>
                <div className="rounded-xl p-3 border" style={{borderColor: 'var(--border-subtle)', backgroundColor: 'var(--surface-elevated)'}}>
                  <p className="text-[11px]" style={{color: 'var(--text-muted)'}}>R2 Latency</p>
                  <p className="text-lg font-bold tabular-data">{health.r2LatencyMs} ms</p>
                </div>
                <div className="rounded-xl p-3 border" style={{borderColor: 'var(--border-subtle)', backgroundColor: 'var(--surface-elevated)'}}>
                  <p className="text-[11px]" style={{color: 'var(--text-muted)'}}>Gemini Ready</p>
                  <p className="text-sm font-bold text-emerald-300">
                    {health.geminiConfigured ? `Configured (${health.geminiModel || 'auto'})` : 'Not Set'}
                  </p>
                </div>
                <div className="rounded-xl p-3 border" style={{borderColor: 'var(--border-subtle)', backgroundColor: 'var(--surface-elevated)'}}>
                  <p className="text-[11px]" style={{color: 'var(--text-muted)'}}>CBE SMS Events</p>
                  <p className="text-sm font-bold text-amber-300 tabular-data">
                    {health.cbeSmsCount} recorded
                  </p>
                </div>
                <div className="rounded-xl p-3 border" style={{borderColor: 'var(--border-subtle)', backgroundColor: 'var(--surface-elevated)'}}>
                  <p className="text-[11px]" style={{color: 'var(--text-muted)'}}>Telegram Bot</p>
                  <p className="text-sm font-bold">
                    {health.telegramConfigured ? 'Ready' : 'Not Set'}
                  </p>
                </div>
                <div className="rounded-xl p-3 border" style={{borderColor: 'var(--border-subtle)', backgroundColor: 'var(--surface-elevated)'}}>
                  <p className="text-[11px]" style={{color: 'var(--text-muted)'}}>SMS Gateway</p>
                  <p className="text-sm font-bold">
                    {health.smsGatewayConfigured ? 'Ready' : 'Not Set'}
                  </p>
                </div>
                {Object.entries(health.d1RowCounts || {}).map(([k, v]) => (
                  <div
                    key={k}
                    className="rounded-xl p-3 border"
                    style={{borderColor: 'var(--border-subtle)', backgroundColor: 'var(--surface-elevated)'}}
                  >
                    <p className="text-[11px]" style={{color: 'var(--text-muted)'}}>{k}</p>
                    <p className="text-lg font-bold tabular-data">{v}</p>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs" style={{color: 'var(--text-muted)'}}>
                {busy ? 'Checking Worker telemetry...' : 'No telemetry snapshot loaded yet.'}
              </p>
            )}
          </section>

          <section className="bb-card rounded-2xl p-4 space-y-3">
            <h2 className="text-base font-bold flex items-center gap-2">
              <Wrench className="w-4 h-4 text-amber-400" />
              Bulk Record Inspector &amp; Direct Repair
            </h2>
            <form onSubmit={(e) => void handleRecordSearch(e)} className="flex gap-2">
              <input
                type="text"
                value={recordQuery}
                onChange={(e) => setRecordQuery(e.target.value)}
                placeholder="Search any record ID (includes soft-deleted)..."
                className="bb-input flex-1 min-h-[44px] text-[16px] sm:text-sm"
              />
              <button
                type="submit"
                disabled={busy}
                className="min-h-[44px] px-4 rounded-xl text-xs font-bold text-white border"
                style={{backgroundColor: '#064E3B', borderColor: '#10B981'}}
              >
                Search
              </button>
            </form>

            {recordResults.length > 0 && (
              <div className="space-y-2">
                {recordResults.map((rec) => (
                  <div
                    key={`${rec.collection}:${rec.recordId}`}
                    className="rounded-xl p-3 border flex items-center justify-between gap-2"
                    style={{borderColor: 'var(--border-subtle)', backgroundColor: 'var(--surface-elevated)'}}
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-mono text-amber-300 truncate">
                        {rec.collection} / {rec.recordId}
                      </p>
                      <p className="text-[11px]" style={{color: 'var(--text-muted)'}}>
                        Updated {formatShortTime(rec.updatedAt)}
                        {rec.deletedAt ? ' • Soft-Deleted' : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingRecord(rec);
                        setEditJsonDraft(prettyJson(rec.payloadJson));
                        setEditClearDeleted(Boolean(rec.deletedAt));
                      }}
                      className="min-h-[44px] px-3 rounded-xl text-xs font-semibold border shrink-0"
                      style={{borderColor: '#D99B26'}}
                    >
                      Inspect / Repair
                    </button>
                  </div>
                ))}
              </div>
            )}

            {editingRecord && (
              <div className="rounded-xl p-3 border space-y-3" style={{borderColor: '#D99B26', backgroundColor: 'rgba(0,0,0,0.2)'}}>
                <p className="text-xs font-bold font-mono">
                  Repairing: {editingRecord.collection} / {editingRecord.recordId}
                </p>
                <textarea
                  rows={10}
                  value={editJsonDraft}
                  onChange={(e) => setEditJsonDraft(e.target.value)}
                  className="bb-input w-full font-mono text-xs p-3"
                />
                <label className="flex items-center gap-2 text-xs font-medium min-h-[44px]">
                  <input
                    type="checkbox"
                    checked={editClearDeleted}
                    onChange={(e) => setEditClearDeleted(e.target.checked)}
                    className="w-4 h-4 accent-emerald-600"
                  />
                  Clear soft-deleted flag on save
                </label>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleRepairSubmit()}
                    className="min-h-[44px] px-4 rounded-xl text-xs font-bold text-white border"
                    style={{backgroundColor: '#064E3B', borderColor: '#10B981'}}
                  >
                    Save Repaired Record
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingRecord(null)}
                    className="min-h-[44px] px-4 rounded-xl text-xs font-semibold border"
                    style={{borderColor: 'var(--border-subtle)'}}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      {tab === 'relax' && isMasterAdmin && (
        <RelaxLoungePanel
          initialMode={relaxDeepLink.mode}
          initialQuery={relaxDeepLink.query}
        />
      )}
    </div>
  );
};

export default SovereignCommandView;
