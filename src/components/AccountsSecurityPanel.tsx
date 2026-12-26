import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  Ban,
  Check,
  CloudDownload,
  Crown,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  Laptop,
  LogOut,
  Mail,
  Pencil,
  Phone,
  RefreshCw,
  RotateCcw,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Tablet,
  Trash2,
  Upload,
  UserPlus,
  X,
} from 'lucide-react';
import {useSchool} from '../context/SchoolContext';
import {MasterLockoutOverrideCard} from './MasterLockoutOverrideCard';
import {
  decryptCredentialBundle,
  encryptCredentialBundle,
  validateStrongRecoveryPin,
  type EncryptedCredentialBundle,
} from '../utils/crypto';
import {formatDualDate, formatShortTime} from '../utils/ethiopianDate';
import {isValidEthiopianPhone, normalizePhone} from '../utils/identity';

function maskPhone(raw?: string): string {
  const clean = (raw || '').trim();
  if (!clean) return 'Not set';
  const digits = clean.replace(/\D/g, '');
  if (digits.length < 4) return '••••';
  const last2 = digits.slice(-2);
  if (digits.startsWith('251') && digits.length >= 12) {
    return `+251 ${digits[3]}•• ••• ${last2}`;
  }
  if (digits.startsWith('0') && digits.length >= 10) {
    return `+251 ${digits[1]}•• ••• ${last2}`;
  }
  return `•••• ••• ${last2}`;
}

function maskEmail(raw?: string): string {
  const clean = (raw || '').trim().toLowerCase();
  if (!clean) return 'Not set';
  const at = clean.indexOf('@');
  if (at <= 0 || at === clean.length - 1) return '••••';
  const local = clean.slice(0, at);
  const domain = clean.slice(at + 1);
  if (local.length <= 2) return `${local[0]}•@${domain}`;
  return `${local[0]}${'•'.repeat(Math.min(4, local.length - 2))}${local[local.length - 1]}@${domain}`;
}

function isValidRecoveryEmail(raw: string): boolean {
  const clean = raw.trim().toLowerCase();
  if (!clean) return true;
  if (clean.length > 254) return false;
  return /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(clean);
}

interface PasswordInputRowProps {
  id: string;
  label?: string;
  value: string;
  onChange: (val: string) => void;
  show: boolean;
  onToggleShow: () => void;
  onBlurReset: () => void;
  placeholder: string;
  minLength?: number;
  required?: boolean;
  autoComplete?: string;
  helper?: React.ReactNode;
}

const RecoveryPinChecklist: React.FC<{pin: string}> = ({pin}) => {
  const clean = pin.trim();
  if (!clean) return null;
  const rules = [
    {label: 'A-Z Uppercase', met: /[A-Z]/.test(clean)},
    {label: 'a-z Lowercase', met: /[a-z]/.test(clean)},
    {label: '0-9 Number', met: /[0-9]/.test(clean)},
    {
      label: '!@# Symbol (8+ chars)',
      met: /[^A-Za-z0-9\s]/.test(clean) && clean.length >= 8 && !/\s/.test(clean),
    },
  ];
  return (
    <div className="mt-1.5 flex flex-wrap gap-1.5" aria-live="polite">
      {rules.map((rule) => (
        <span
          key={rule.label}
          className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-semibold transition-colors"
          style={
            rule.met
              ? {
                  backgroundColor: 'var(--status-success-bg)',
                  color: 'var(--status-success-text)',
                  borderColor: 'var(--status-success-border)',
                }
              : {
                  backgroundColor: 'var(--surface-elevated)',
                  color: 'var(--text-muted)',
                  borderColor: 'var(--border-subtle)',
                }
          }
        >
          <span>{rule.met ? '✓' : '○'}</span>
          <span>{rule.label}</span>
        </span>
      ))}
    </div>
  );
};

const PasswordInputRow: React.FC<PasswordInputRowProps> = ({
  id,
  label,
  value,
  onChange,
  show,
  onToggleShow,
  onBlurReset,
  placeholder,
  minLength,
  required,
  autoComplete = 'new-password',
  helper,
}) => (
  <div className="min-w-0">
    {label && (
      <label
        htmlFor={id}
        className="block text-xs font-semibold mb-1"
        style={{color: 'var(--text-secondary)'}}
      >
        {label}
      </label>
    )}
    <div
      className="relative flex items-center min-h-[44px] w-full rounded-xl border transition-colors focus-within:ring-2 focus-within:ring-[var(--ring-focus)] focus-within:border-[var(--brand-accent)]"
      style={{
        backgroundColor: 'var(--surface-elevated)',
        borderColor: 'var(--border-strong)',
      }}
    >
      <input
        id={id}
        type={show ? 'text' : 'password'}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlurReset}
        placeholder={placeholder}
        minLength={minLength}
        required={required}
        autoComplete={autoComplete}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        className="w-full min-h-[44px] bg-transparent border-0 outline-none pl-3 pr-12 py-2 text-[16px] font-medium not-italic leading-normal text-[var(--text-primary)]"
      />
      <button
        type="button"
        onClick={onToggleShow}
        aria-label={show ? 'Hide secret' : 'Show secret'}
        aria-pressed={show}
        className="absolute right-0 top-0 h-[44px] w-[44px] inline-flex items-center justify-center rounded-lg hover:bg-[var(--brand-soft)] transition-colors"
        style={{color: 'var(--text-secondary)'}}
      >
        {show ? (
          <EyeOff className="w-4 h-4" aria-hidden="true" />
        ) : (
          <Eye className="w-4 h-4" aria-hidden="true" />
        )}
      </button>
    </div>
    {helper}
  </div>
);

function renderDeviceIcon(platformSummary: string) {
  const lower = platformSummary.toLowerCase();
  if (lower.includes('iphone') || lower.includes('android')) {
    return <Smartphone className="w-4 h-4 shrink-0" aria-hidden="true" />;
  }
  if (lower.includes('ipad')) {
    return <Tablet className="w-4 h-4 shrink-0" aria-hidden="true" />;
  }
  return <Laptop className="w-4 h-4 shrink-0" aria-hidden="true" />;
}

export const AccountsSecurityPanel: React.FC = () => {
  const {
    settings,
    snapshot,
    session,
    isAdmin,
    isMasterAdmin,
    isOnline,
    isSyncing,
    connectedDevices,
    deviceCounts,
    isLoadingDevices,
    devicesError,
    refreshConnectedDevices,
    manageDeviceSession,
    changeCurrentPassword,
    adminResetAccountPassword,
    upsertCredential,
    upsertStudentPortalCredential,
    toggleAccountDisabled,
    deleteCredentialAccount,
    updateAccountRecoveryPhone,
    updateAccountRecoveryEmail,
    toggleTeacherCanEnrollStudents,
    importCredentialsList,
    pullCredentialsNow,
    pushCredentialsNow,
    showToast,
  } = useSchool();

  const isWorkerCloudEnabled =
    settings.cloudSync.enabled &&
    settings.cloudSync.provider === 'cloudflare-worker' &&
    Boolean(settings.cloudSync.endpointUrl.trim());

  // Device management inline interaction state
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [banConfirmId, setBanConfirmId] = useState<string | null>(null);
  const [banReasonDraft, setBanReasonDraft] = useState('');
  const [removeConfirmId, setRemoveConfirmId] = useState<string | null>(null);
  const [logoutOthersConfirm, setLogoutOthersConfirm] = useState(false);
  const [deviceBusyId, setDeviceBusyId] = useState<string | null>(null);

  // Change active account password
  const [currPwd, setCurrPwd] = useState('');
  const [showCurrPwd, setShowCurrPwd] = useState(false);
  const [newPwd, setNewPwd] = useState('');
  const [showNewPwd, setShowNewPwd] = useState(false);
  const [confirmPwd, setConfirmPwd] = useState('');
  const [showConfirmPwd, setShowConfirmPwd] = useState(false);
  const [newPin, setNewPin] = useState('');
  const [showNewPin, setShowNewPin] = useState(false);
  const [signOutOtherAfterChange, setSignOutOtherAfterChange] = useState(true);
  const [recoveryPhoneDraft, setRecoveryPhoneDraft] = useState('');
  const [recoveryEmailDraft, setRecoveryEmailDraft] = useState('');
  const [pwdBusy, setPwdBusy] = useState(false);
  const [pwdResult, setPwdResult] = useState<{ok: boolean; message: string} | null>(null);

  const isDarkTheme =
    settings.theme === 'dark' ||
    settings.theme === 'sovereign-obsidian-gold' ||
    settings.theme === 'sovereign-cyber-matrix';

  const selectThemeStyle: React.CSSProperties = {
    color: 'var(--text-primary)',
    backgroundColor: 'var(--surface-elevated)',
    colorScheme: isDarkTheme ? 'dark' : 'light',
  };

  const optionThemeStyle: React.CSSProperties = {
    color: 'var(--text-primary)',
    backgroundColor: 'var(--surface-elevated)',
  };

  const optgroupThemeStyle: React.CSSProperties = {
    color: 'var(--text-secondary)',
    backgroundColor: 'var(--surface-card)',
    fontWeight: 700,
  };

  // Restore / Reset password section — strictly hide MASTER_ADMIN from standard Admins
  const activeAccounts = useMemo(
    () =>
      snapshot.credentials.filter(
        (c) => !c.deletedAt && (isMasterAdmin || c.role !== 'MASTER_ADMIN'),
      ),
    [snapshot.credentials, isMasterAdmin],
  );
  const groupedAdminAccounts = useMemo(
    () =>
      activeAccounts.filter(
        (c) => c.role === 'Admin' || (isMasterAdmin && c.role === 'MASTER_ADMIN'),
      ),
    [activeAccounts, isMasterAdmin],
  );
  const adminAccounts = useMemo(
    () => activeAccounts.filter((c) => c.role === 'Admin'),
    [activeAccounts],
  );
  const teacherAccounts = useMemo(
    () => activeAccounts.filter((c) => c.role === 'Teacher'),
    [activeAccounts],
  );
  const studentAccounts = useMemo(
    () => activeAccounts.filter((c) => c.role === 'Student'),
    [activeAccounts],
  );
  const currentCredential = snapshot.credentials.find(
    (c) => c.accountId === session.accountId && !c.deletedAt,
  );
  const [recoveryPhoneTouched, setRecoveryPhoneTouched] = useState(false);
  const [recoveryEmailTouched, setRecoveryEmailTouched] = useState(false);
  const [restoreTab, setRestoreTab] = useState<'reset' | 'cloud' | 'bundle'>('reset');
  const [targetAccountId, setTargetAccountId] = useState<string>(
    () => activeAccounts[0]?.accountId || '',
  );
  const [isAutoPullingAccounts, setIsAutoPullingAccounts] = useState(false);
  const didAutoPullAccountsRef = useRef(false);
  const [resetPwd, setResetPwd] = useState('');
  const [showResetPwd, setShowResetPwd] = useState(false);
  const [resetConfirmPwd, setResetConfirmPwd] = useState('');
  const [showResetConfirmPwd, setShowResetConfirmPwd] = useState(false);
  const [resetPin, setResetPin] = useState('');
  const [showResetPin, setShowResetPin] = useState(false);
  const [signOutOthersAfterReset, setSignOutOthersAfterReset] = useState(true);
  const [resetBusy, setResetBusy] = useState(false);
  const [restoreResult, setRestoreResult] = useState<{ok: boolean; message: string} | null>(
    null,
  );

  // Encrypted credential bundle passphrase
  const [bundlePass, setBundlePass] = useState('');
  const [showBundlePass, setShowBundlePass] = useState(false);

  // Create Teacher account (RBAC)
  const [tUser, setTUser] = useState('');
  const [tName, setTName] = useState('');
  const [tTeacherId, setTTeacherId] = useState('');
  const [tPwd, setTPwd] = useState('');
  const [showTPwd, setShowTPwd] = useState(false);
  const [tPin, setTPin] = useState('');
  const [showTPin, setShowTPin] = useState(false);
  const [tEmail, setTEmail] = useState('');
  const [tCanEnroll, setTCanEnroll] = useState(false);
  const [tBusy, setTBusy] = useState(false);
  const [tFeedback, setTFeedback] = useState<{ok: boolean; message: string} | null>(null);
  const [editingTeacherEmailId, setEditingTeacherEmailId] = useState<string | null>(null);
  const [editingTeacherEmailDraft, setEditingTeacherEmailDraft] = useState('');

  // Inline Teacher/Student account lifecycle controls
  const [inlineResetId, setInlineResetId] = useState<string | null>(null);
  const [inlineResetPwd, setInlineResetPwd] = useState('');
  const [showInlineResetPwd, setShowInlineResetPwd] = useState(false);
  const [accountBusyId, setAccountBusyId] = useState<string | null>(null);
  const [lifecycleFeedback, setLifecycleFeedback] = useState<{ok: boolean; message: string} | null>(null);

  // Student Portal Password (Read-only self-tracking)
  const [sTargetId, setSTargetId] = useState('');
  const [sPwd, setSPwd] = useState('');
  const [showSPwd, setShowSPwd] = useState(false);
  const [sBusy, setSBusy] = useState(false);
  const [sFeedback, setSFeedback] = useState<{ok: boolean; message: string} | null>(null);

  // Create School Administrator (Admin) — MASTER_ADMIN only
  const [aName, setAName] = useState('');
  const [aUser, setAUser] = useState('');
  const [aPwd, setAPwd] = useState('');
  const [showAPwd, setShowAPwd] = useState(false);
  const [aPin, setAPin] = useState('');
  const [showAPin, setShowAPin] = useState(false);
  const [aPhone, setAPhone] = useState('');
  const [aEmail, setAEmail] = useState('');
  const [aBusy, setABusy] = useState(false);
  const [aFeedback, setAFeedback] = useState<{ok: boolean; message: string} | null>(null);

  // Admin Directory & Lifecycle Controls — MASTER_ADMIN only
  const [editingAdminPhoneId, setEditingAdminPhoneId] = useState<string | null>(null);
  const [editingAdminPhoneDraft, setEditingAdminPhoneDraft] = useState('');
  const [editingAdminEmailId, setEditingAdminEmailId] = useState<string | null>(null);
  const [editingAdminEmailDraft, setEditingAdminEmailDraft] = useState('');
  const [adminResetId, setAdminResetId] = useState<string | null>(null);
  const [adminResetPwd, setAdminResetPwd] = useState('');
  const [showAdminResetPwd, setShowAdminResetPwd] = useState(false);
  const [adminResetPin, setAdminResetPin] = useState('');
  const [showAdminResetPin, setShowAdminResetPin] = useState(false);
  const [adminDirBusyId, setAdminDirBusyId] = useState<string | null>(null);
  const [adminDirFeedback, setAdminDirFeedback] = useState<{ok: boolean; message: string} | null>(null);
  const [deleteAdminConfirmId, setDeleteAdminConfirmId] = useState<string | null>(null);
  const [deleteTeacherConfirmId, setDeleteTeacherConfirmId] = useState<string | null>(null);
  const [deleteStudentConfirmId, setDeleteStudentConfirmId] = useState<string | null>(null);
  const [portalSearchQuery, setPortalSearchQuery] = useState('');
  const [deletePortalConfirmId, setDeletePortalConfirmId] = useState<string | null>(null);
  const [portalDirFeedback, setPortalDirFeedback] = useState<{ok: boolean; message: string} | null>(null);

  const filteredPortalAccounts = useMemo(() => {
    const q = portalSearchQuery.trim().toLowerCase();
    const list = [...teacherAccounts, ...studentAccounts];
    if (!q) return list;
    return list.filter((acc) => {
      const hay = `${acc.displayName} ${acc.username} ${acc.studentId || ''} ${acc.teacherId || ''} ${acc.role}`.toLowerCase();
      return hay.includes(q);
    });
  }, [portalSearchQuery, studentAccounts, teacherAccounts]);

  const hideAllSensitive = useCallback(() => {
    setShowCurrPwd(false);
    setShowNewPwd(false);
    setShowConfirmPwd(false);
    setShowNewPin(false);
    setShowResetPwd(false);
    setShowResetConfirmPwd(false);
    setShowResetPin(false);
    setShowBundlePass(false);
    setShowTPwd(false);
    setShowTPin(false);
    setShowInlineResetPwd(false);
    setShowSPwd(false);
    setShowAPwd(false);
    setShowAPin(false);
    setShowAdminResetPwd(false);
    setShowAdminResetPin(false);
  }, []);

  useEffect(() => {
    window.addEventListener('blur', hideAllSensitive);
    document.addEventListener('visibilitychange', hideAllSensitive);
    return () => {
      window.removeEventListener('blur', hideAllSensitive);
      document.removeEventListener('visibilitychange', hideAllSensitive);
      hideAllSensitive();
    };
  }, [hideAllSensitive]);

  useEffect(() => {
    const isValidSelection =
      Boolean(targetAccountId) &&
      activeAccounts.some((a) => a.accountId === targetAccountId);
    if (!isValidSelection) {
      setTargetAccountId(activeAccounts[0]?.accountId || '');
    }
  }, [activeAccounts, targetAccountId]);

  useEffect(() => {
    if (
      activeAccounts.length === 0 &&
      isOnline &&
      isWorkerCloudEnabled &&
      !didAutoPullAccountsRef.current
    ) {
      didAutoPullAccountsRef.current = true;
      setIsAutoPullingAccounts(true);
      void pullCredentialsNow()
        .then((res) => {
          if (!res.ok) {
            setRestoreResult({ok: false, message: res.message});
          }
        })
        .finally(() => {
          setIsAutoPullingAccounts(false);
        });
    }
  }, [activeAccounts.length, isOnline, isWorkerCloudEnabled, pullCredentialsNow]);

  useEffect(() => {
    if (isAdmin && isOnline && isWorkerCloudEnabled) {
      void refreshConnectedDevices();
    }
  }, [isAdmin, isOnline, isWorkerCloudEnabled, refreshConnectedDevices]);

  useEffect(() => {
    if (!recoveryPhoneTouched && currentCredential?.recoveryPhone !== undefined) {
      setRecoveryPhoneDraft(currentCredential.recoveryPhone || '');
    }
  }, [currentCredential?.recoveryPhone, recoveryPhoneTouched]);

  useEffect(() => {
    if (!recoveryEmailTouched && currentCredential?.recoveryEmail !== undefined) {
      setRecoveryEmailDraft(currentCredential.recoveryEmail || '');
    }
  }, [currentCredential?.recoveryEmail, recoveryEmailTouched]);

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    hideAllSensitive();
    setPwdResult(null);
    const trimmedNewPwd = newPwd.trim();
    const trimmedConfirmPwd = confirmPwd.trim();
    const trimmedNewPin = newPin.trim();
    if ((trimmedNewPwd || trimmedConfirmPwd) && newPwd !== confirmPwd) {
      setPwdResult({ok: false, message: 'New password and confirm password do not match.'});
      return;
    }
    if ((trimmedNewPwd || trimmedConfirmPwd) && trimmedNewPwd.length < 8) {
      setPwdResult({ok: false, message: 'New password must be at least 8 characters.'});
      return;
    }
    if (trimmedNewPin) {
      const pinCheck = validateStrongRecoveryPin(trimmedNewPin);
      if (!pinCheck.ok) {
        setPwdResult({ok: false, message: pinCheck.message});
        return;
      }
    }
    const cleanPhone = recoveryPhoneDraft.trim() ? normalizePhone(recoveryPhoneDraft) : '';
    if (cleanPhone && !isValidEthiopianPhone(cleanPhone)) {
      setPwdResult({
        ok: false,
        message: 'Enter a valid Ethiopian recovery phone number (e.g., 0912345678 or +251912345678).',
      });
      return;
    }
    const cleanEmail = recoveryEmailDraft.trim().toLowerCase();
    if (cleanEmail && !isValidRecoveryEmail(cleanEmail)) {
      setPwdResult({
        ok: false,
        message: 'Enter a valid Gmail / email address (e.g., name@gmail.com).',
      });
      return;
    }
    if (!trimmedNewPwd && !trimmedNewPin && !recoveryPhoneTouched && !recoveryEmailTouched) {
      setPwdResult({
        ok: false,
        message: 'Enter a new password (min 8 chars) or update your Recovery PIN / Phone / Gmail.',
      });
      return;
    }
    setPwdBusy(true);
    try {
      const res = await changeCurrentPassword(
        currPwd,
        trimmedNewPwd ? newPwd : '',
        trimmedNewPin || undefined,
        signOutOtherAfterChange,
        recoveryPhoneTouched ? cleanPhone : undefined,
        recoveryEmailTouched ? cleanEmail : undefined,
      );
      setPwdResult(res);
      if (res.ok) {
        if (isOnline && isWorkerCloudEnabled) {
          void pushCredentialsNow();
        }
        setCurrPwd('');
        setNewPwd('');
        setConfirmPwd('');
        setNewPin('');
        setRecoveryPhoneTouched(false);
        setRecoveryEmailTouched(false);
      }
    } finally {
      setPwdBusy(false);
    }
  };

  const handleAdminResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    hideAllSensitive();
    setRestoreResult(null);
    if (!targetAccountId) {
      setRestoreResult({ok: false, message: 'Select an account to reset.'});
      return;
    }
    if (resetPwd !== resetConfirmPwd) {
      setRestoreResult({ok: false, message: 'New password and confirm password do not match.'});
      return;
    }
    const cleanResetPin = resetPin.trim();
    if (cleanResetPin) {
      const pinCheck = validateStrongRecoveryPin(cleanResetPin);
      if (!pinCheck.ok) {
        setRestoreResult({ok: false, message: pinCheck.message});
        return;
      }
    }
    setResetBusy(true);
    try {
      const res = await adminResetAccountPassword({
        accountId: targetAccountId,
        newPassword: resetPwd,
        newRecoveryPin: resetPin.trim() || undefined,
        signOutOtherDevices: signOutOthersAfterReset,
      });
      setRestoreResult(res);
      if (res.ok) {
        if (isOnline && isWorkerCloudEnabled) {
          void pushCredentialsNow();
        }
        setResetPwd('');
        setResetConfirmPwd('');
        setResetPin('');
      }
    } finally {
      setResetBusy(false);
    }
  };

  const handleRestoreFromCloud = async () => {
    hideAllSensitive();
    setRestoreResult(null);
    const res = await pullCredentialsNow();
    if (!res.ok) {
      setRestoreResult({ok: false, message: res.message});
    } else if (res.count === 0) {
      setRestoreResult({ok: false, message: 'No credential verifiers found in cloud D1.'});
    } else {
      setRestoreResult({
        ok: true,
        message: `Merged ${res.count} salted credential verifier(s) from Cloud into local IndexedDB.`,
      });
    }
  };

  const handleExportBundle = async () => {
    hideAllSensitive();
    if (bundlePass.length < 6) {
      setRestoreResult({
        ok: false,
        message: 'Enter an encryption passphrase of at least 6 characters.',
      });
      return;
    }
    const exportableCredentials = isMasterAdmin
      ? snapshot.credentials
      : snapshot.credentials.filter((c) => c.role !== 'MASTER_ADMIN');
    const encrypted = await encryptCredentialBundle(exportableCredentials, bundlePass);
    const blob = new Blob([JSON.stringify(encrypted, null, 2)], {type: 'application/json'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `BiftuBari_Credentials_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setRestoreResult({
      ok: true,
      message: 'Exported passphrase-encrypted credential bundle (.json).',
    });
    showToast('Exported passphrase-encrypted credential bundle');
  };

  const handleImportBundle = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    hideAllSensitive();
    setRestoreResult(null);
    if (bundlePass.length < 6) {
      setRestoreResult({
        ok: false,
        message: 'Enter the bundle passphrase (6+ chars) before selecting a file.',
      });
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as EncryptedCredentialBundle;
        const creds = await decryptCredentialBundle(parsed, bundlePass);
        await importCredentialsList(creds);
        setRestoreResult({
          ok: true,
          message: `Verified & merged ${creds.length} salted credential verifier(s) without altering school records.`,
        });
      } catch {
        setRestoreResult({
          ok: false,
          message: 'Failed to decrypt bundle. Check passphrase and file format.',
        });
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const suggestUsernameFromName = (fullName: string): string => {
    const cleaned = fullName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter(Boolean);
    return cleaned.slice(0, 2).join('.') || '';
  };

  if (!isAdmin) {
    return (
      <div className="p-4 text-sm" style={{color: 'var(--text-secondary)'}}>
        Account and security management is restricted to school Administrators.
      </div>
    );
  }

  return (
    <div className="p-4 pt-2 space-y-6">
      {/* 0. MASTER_ADMIN ONLY: Create School Administrator (Admin) + Admin Directory */}
      {isMasterAdmin && (
        <section
          className="rounded-2xl border p-4 space-y-4"
          style={{
            borderColor: 'var(--brand-accent, #D99B26)',
            backgroundColor: 'var(--surface-card)',
          }}
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              hideAllSensitive();
              setAFeedback(null);
              const cleanName = aName.trim();
              const cleanUser = aUser.trim().toLowerCase();
              const cleanPin = aPin.trim();
              const cleanPhone = aPhone.trim() ? normalizePhone(aPhone) : '';
              const cleanEmail = aEmail.trim().toLowerCase();
              if (!cleanName || !cleanUser) {
                setAFeedback({ok: false, message: 'Enter both Display Name and Username.'});
                return;
              }
              if (aPwd.length < 8) {
                setAFeedback({ok: false, message: 'Initial password must be at least 8 characters.'});
                return;
              }
              if (cleanPin) {
                const pinCheck = validateStrongRecoveryPin(cleanPin);
                if (!pinCheck.ok) {
                  setAFeedback({ok: false, message: pinCheck.message});
                  return;
                }
              }
              if (!cleanPhone || !isValidEthiopianPhone(cleanPhone)) {
                setAFeedback({
                  ok: false,
                  message: 'Enter a valid Ethiopian recovery phone number (e.g., 0912345678 or +251912345678).',
                });
                return;
              }
              if (cleanEmail && !isValidRecoveryEmail(cleanEmail)) {
                setAFeedback({
                  ok: false,
                  message: 'Enter a valid Gmail / email address (e.g., name@gmail.com).',
                });
                return;
              }
              if (
                activeAccounts.some(
                  (acc) => acc.username.trim().toLowerCase() === cleanUser,
                )
              ) {
                setAFeedback({
                  ok: false,
                  message: 'That username is already in use. Choose another username.',
                });
                return;
              }
              setABusy(true);
              try {
                const res = await upsertCredential({
                  username: cleanUser,
                  displayName: cleanName,
                  role: 'Admin',
                  password: aPwd,
                  recoveryPin: cleanPin || undefined,
                  recoveryPhone: cleanPhone,
                  recoveryEmail: cleanEmail || undefined,
                });
                setAFeedback({ok: res.ok, message: res.message});
                if (res.ok) {
                  if (isOnline && isWorkerCloudEnabled) {
                    void pushCredentialsNow();
                  }
                  setAName('');
                  setAUser('');
                  setAPwd('');
                  setAPin('');
                  setAPhone('');
                  setAEmail('');
                }
              } finally {
                setABusy(false);
              }
            }}
            className="space-y-3"
            autoComplete="off"
          >
            <div className="space-y-0.5">
              <h4 className="text-sm font-bold flex items-center gap-2">
                <Crown className="w-4 h-4 shrink-0" style={{color: 'var(--brand-accent, #D99B26)'}} />
                <span>Create School Administrator (Admin)</span>
              </h4>
              <p className="text-xs" style={{color: 'var(--text-secondary)'}}>
                Master Admin only. Creates a standard Admin account secured with 310k PBKDF2-SHA256, optional Recovery PIN, and verified recovery phone for Telegram/WhatsApp resets.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <div className="min-w-0">
                <label
                  htmlFor="create-admin-name"
                  className="block text-xs font-semibold mb-1"
                  style={{color: 'var(--text-secondary)'}}
                >
                  Admin Full Display Name
                </label>
                <input
                  id="create-admin-name"
                  type="text"
                  value={aName}
                  onChange={(e) => {
                    const nextName = e.target.value;
                    setAName(nextName);
                    if (!aUser.trim()) {
                      const suggested = suggestUsernameFromName(nextName);
                      if (suggested) setAUser(suggested);
                    }
                  }}
                  placeholder="e.g., Abebe Kebede"
                  className="bb-input text-[16px]"
                  required
                />
              </div>

              <div className="min-w-0">
                <label
                  htmlFor="create-admin-user"
                  className="block text-xs font-semibold mb-1"
                  style={{color: 'var(--text-secondary)'}}
                >
                  Admin Username (lowercase)
                </label>
                <input
                  id="create-admin-user"
                  type="text"
                  value={aUser}
                  onChange={(e) => setAUser(e.target.value.toLowerCase().replace(/\s+/g, ''))}
                  placeholder="e.g., abebe.admin"
                  className="bb-input text-[16px] font-mono"
                  required
                />
              </div>

              <div className="min-w-0">
                <label
                  htmlFor="create-admin-phone"
                  className="block text-xs font-semibold mb-1"
                  style={{color: 'var(--text-secondary)'}}
                >
                  Admin Recovery Phone (+251 / 09)
                </label>
                <input
                  id="create-admin-phone"
                  type="tel"
                  value={aPhone}
                  onChange={(e) => setAPhone(e.target.value)}
                  placeholder="0912345678 or +251912345678"
                  className="bb-input text-[16px] tabular-data"
                  required
                />
              </div>

              <PasswordInputRow
                id="create-admin-pwd"
                label="Initial Password (min 8 chars)"
                value={aPwd}
                onChange={setAPwd}
                show={showAPwd}
                onToggleShow={() => setShowAPwd((p) => !p)}
                onBlurReset={hideAllSensitive}
                placeholder="Enter initial password"
                minLength={8}
                required
              />

              <PasswordInputRow
                id="create-admin-pin"
                label="Strong Recovery PIN (A-Z, a-z, 0-9 & Symbol)"
                value={aPin}
                onChange={setAPin}
                show={showAPin}
                onToggleShow={() => setShowAPin((p) => !p)}
                onBlurReset={hideAllSensitive}
                placeholder="e.g., Biftu@2019"
                helper={<RecoveryPinChecklist pin={aPin} />}
              />

              <div className="min-w-0">
                <label
                  htmlFor="create-admin-email"
                  className="block text-xs font-semibold mb-1"
                  style={{color: 'var(--text-secondary)'}}
                >
                  Recovery Gmail Address (for Sign-In &amp; Password Reset)
                </label>
                <input
                  id="create-admin-email"
                  type="email"
                  value={aEmail}
                  onChange={(e) => setAEmail(e.target.value.toLowerCase().trim())}
                  placeholder="name@gmail.com (optional)"
                  className="bb-input text-[16px]"
                  autoCapitalize="none"
                  spellCheck={false}
                />
              </div>

              <div className="flex items-end">
                <button
                  type="submit"
                  disabled={aBusy}
                  className="bb-btn-primary w-full min-h-[44px] text-xs inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
                >
                  <UserPlus className="w-3.5 h-3.5 shrink-0" />
                  <span>{aBusy ? 'Creating Admin...' : 'Create Admin Account'}</span>
                </button>
              </div>
            </div>

            {aFeedback && (
              <div
                role="status"
                className="px-3 py-2 rounded-xl border text-xs font-medium"
                style={
                  aFeedback.ok
                    ? {
                        backgroundColor: 'var(--status-success-bg)',
                        color: 'var(--status-success-text)',
                        borderColor: 'var(--status-success-border)',
                      }
                    : {
                        backgroundColor: 'var(--status-danger-bg)',
                        color: 'var(--status-danger-text)',
                        borderColor: 'var(--status-danger-border)',
                      }
                }
              >
                {aFeedback.message}
              </div>
            )}
          </form>

          {/* Admin Directory & Lifecycle Controls */}
          <div className="pt-3 border-t space-y-2.5" style={{borderColor: 'var(--border-subtle)'}}>
            <div className="flex items-center justify-between gap-2">
              <h5 className="text-xs font-bold uppercase tracking-wide" style={{color: 'var(--text-secondary)'}}>
                School Administrator Directory ({adminAccounts.length})
              </h5>
              <span className="text-[11px]" style={{color: 'var(--text-muted)'}}>
                MASTER_ADMIN hidden from standard Admins
              </span>
            </div>

            {adminDirFeedback && (
              <div
                role="status"
                className="px-3 py-2 rounded-xl border text-xs font-medium"
                style={
                  adminDirFeedback.ok
                    ? {
                        backgroundColor: 'var(--status-success-bg)',
                        color: 'var(--status-success-text)',
                        borderColor: 'var(--status-success-border)',
                      }
                    : {
                        backgroundColor: 'var(--status-danger-bg)',
                        color: 'var(--status-danger-text)',
                        borderColor: 'var(--status-danger-border)',
                      }
                }
              >
                {adminDirFeedback.message}
              </div>
            )}

            {adminAccounts.length === 0 ? (
              <p className="text-xs" style={{color: 'var(--text-muted)'}}>
                No standard Admin accounts created yet.
              </p>
            ) : (
              <div className="space-y-2">
                {adminAccounts.map((acc) => {
                  const isBusy = adminDirBusyId === acc.accountId;
                  const hasPin = Boolean(acc.recoveryPinHash && acc.recoveryPinHash !== 'NONE');
                  const isEditingPhone = editingAdminPhoneId === acc.accountId;
                  const isEditingEmail = editingAdminEmailId === acc.accountId;
                  const isResetting = adminResetId === acc.accountId;
                  return (
                    <div
                      key={acc.accountId}
                      className="rounded-xl border p-3 space-y-2.5"
                      style={{
                        backgroundColor: 'var(--surface-elevated)',
                        borderColor: 'var(--border-subtle)',
                      }}
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-bold truncate" style={{color: 'var(--text-primary)'}}>
                              {acc.displayName}
                            </span>
                            <span
                              className="px-2 py-0.5 rounded-md text-[11px] font-bold border"
                              style={
                                acc.disabled
                                  ? {
                                      backgroundColor: 'var(--status-danger-bg)',
                                      color: 'var(--status-danger-text)',
                                      borderColor: 'var(--status-danger-border)',
                                    }
                                  : {
                                      backgroundColor: 'var(--status-success-bg)',
                                      color: 'var(--status-success-text)',
                                      borderColor: 'var(--status-success-border)',
                                    }
                              }
                            >
                              {acc.disabled ? 'Disabled' : 'Active'}
                            </span>
                            <span
                              className="px-2 py-0.5 rounded-md text-[11px] font-bold border"
                              style={
                                hasPin
                                  ? {
                                      backgroundColor: 'var(--brand-soft)',
                                      color: 'var(--brand-primary)',
                                      borderColor: 'var(--border-strong)',
                                    }
                                  : {
                                      backgroundColor: 'var(--surface-card)',
                                      color: 'var(--text-muted)',
                                      borderColor: 'var(--border-subtle)',
                                    }
                              }
                            >
                              {hasPin ? 'PIN Set' : 'No PIN'}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs" style={{color: 'var(--text-secondary)'}}>
                            <span className="font-mono">{acc.username}</span>
                            <span className="inline-flex items-center gap-1 tabular-data">
                              <Phone className="w-3 h-3 shrink-0" />
                              {maskPhone(acc.recoveryPhone)}
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <Mail className="w-3 h-3 shrink-0" />
                              {maskEmail(acc.recoveryEmail)}
                            </span>
                          </div>
                        </div>

                        <div className="flex flex-wrap gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setAdminDirFeedback(null);
                              setAdminResetId(null);
                              setEditingAdminEmailId(null);
                              if (isEditingPhone) {
                                setEditingAdminPhoneId(null);
                                setEditingAdminPhoneDraft('');
                              } else {
                                setEditingAdminPhoneId(acc.accountId);
                                setEditingAdminPhoneDraft(acc.recoveryPhone || '');
                              }
                            }}
                            className="bb-btn-secondary min-h-[44px] px-3 text-xs"
                          >
                            Edit Recovery Phone
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setAdminDirFeedback(null);
                              setAdminResetId(null);
                              setEditingAdminPhoneId(null);
                              if (isEditingEmail) {
                                setEditingAdminEmailId(null);
                                setEditingAdminEmailDraft('');
                              } else {
                                setEditingAdminEmailId(acc.accountId);
                                setEditingAdminEmailDraft(acc.recoveryEmail || '');
                              }
                            }}
                            className="bb-btn-secondary min-h-[44px] px-3 text-xs"
                          >
                            Edit Recovery Gmail
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              hideAllSensitive();
                              setAdminDirFeedback(null);
                              setEditingAdminPhoneId(null);
                              setAdminResetId(isResetting ? null : acc.accountId);
                              setAdminResetPwd('');
                              setAdminResetPin('');
                            }}
                            className="bb-btn-secondary min-h-[44px] px-3 text-xs"
                          >
                            Reset Password / PIN
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={async () => {
                              hideAllSensitive();
                              setAdminDirFeedback(null);
                              setAdminDirBusyId(acc.accountId);
                              try {
                                const res = await toggleAccountDisabled(acc.accountId, !acc.disabled);
                                setAdminDirFeedback(res);
                              } finally {
                                setAdminDirBusyId(null);
                              }
                            }}
                            className="bb-btn-secondary min-h-[44px] px-3 text-xs"
                          >
                            {acc.disabled ? 'Enable Admin' : 'Disable Admin'}
                          </button>
                          {isMasterAdmin && acc.role === 'Admin' && acc.accountId !== session.accountId && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => {
                                hideAllSensitive();
                                setAdminDirFeedback(null);
                                setEditingAdminPhoneId(null);
                                setEditingAdminEmailId(null);
                                setAdminResetId(null);
                                setDeleteAdminConfirmId(
                                  deleteAdminConfirmId === acc.accountId ? null : acc.accountId,
                                );
                              }}
                              className="bb-btn-secondary min-h-[44px] px-3 text-xs inline-flex items-center gap-1.5"
                              style={{
                                color: 'var(--status-danger-text)',
                                borderColor: 'var(--status-danger-border)',
                              }}
                            >
                              <Trash2 className="w-3.5 h-3.5 shrink-0" />
                              <span>Delete Admin</span>
                            </button>
                          )}
                        </div>
                      </div>

                      {isMasterAdmin && deleteAdminConfirmId === acc.accountId && (
                        <div
                          role="alertdialog"
                          aria-label={`Confirm delete Admin ${acc.username}`}
                          className="rounded-xl border p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
                          style={{
                            backgroundColor: 'var(--status-danger-bg)',
                            borderColor: 'var(--status-danger-border)',
                            color: 'var(--status-danger-text)',
                          }}
                        >
                          <p className="text-xs font-medium">
                            Permanently delete Admin account <strong>{acc.displayName}</strong> (@{acc.username})? Their active sessions will end immediately.
                          </p>
                          <div className="flex gap-2 shrink-0">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={async () => {
                                setAdminDirBusyId(acc.accountId);
                                try {
                                  const res = await deleteCredentialAccount(acc.accountId);
                                  setAdminDirFeedback(res);
                                  if (res.ok) {
                                    setDeleteAdminConfirmId(null);
                                  }
                                } finally {
                                  setAdminDirBusyId(null);
                                }
                              }}
                              className="min-h-[40px] px-3 rounded-lg text-xs font-bold border"
                              style={{
                                backgroundColor: 'var(--status-danger-text)',
                                color: '#FFFFFF',
                                borderColor: 'var(--status-danger-text)',
                              }}
                            >
                              {isBusy ? 'Deleting...' : 'Confirm Delete'}
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => setDeleteAdminConfirmId(null)}
                              className="bb-btn-secondary min-h-[40px] px-3 text-xs"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      )}

                      {isEditingPhone && (
                        <div className="flex flex-col sm:flex-row gap-2 pt-2 border-t" style={{borderColor: 'var(--border-subtle)'}}>
                          <input
                            type="tel"
                            value={editingAdminPhoneDraft}
                            onChange={(e) => setEditingAdminPhoneDraft(e.target.value)}
                            placeholder="0912345678 or +251912345678"
                            className="bb-input text-[16px] flex-1 tabular-data"
                            aria-label="New Admin Recovery Phone"
                          />
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={async () => {
                              setAdminDirBusyId(acc.accountId);
                              try {
                                const res = await updateAccountRecoveryPhone(
                                  acc.accountId,
                                  editingAdminPhoneDraft,
                                );
                                setAdminDirFeedback(res);
                                if (res.ok) {
                                  if (isOnline && isWorkerCloudEnabled) {
                                    void pushCredentialsNow();
                                  }
                                  setEditingAdminPhoneId(null);
                                  setEditingAdminPhoneDraft('');
                                }
                              } finally {
                                setAdminDirBusyId(null);
                              }
                            }}
                            className="bb-btn-primary min-h-[44px] px-4 text-xs"
                          >
                            Save Phone
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingAdminPhoneId(null);
                              setEditingAdminPhoneDraft('');
                            }}
                            className="bb-btn-secondary min-h-[44px] px-3 text-xs"
                          >
                            Cancel
                          </button>
                        </div>
                      )}

                      {isEditingEmail && (
                        <div className="flex flex-col sm:flex-row gap-2 pt-2 border-t" style={{borderColor: 'var(--border-subtle)'}}>
                          <input
                            type="email"
                            value={editingAdminEmailDraft}
                            onChange={(e) => setEditingAdminEmailDraft(e.target.value.toLowerCase())}
                            placeholder="name@gmail.com"
                            className="bb-input text-[16px] flex-1"
                            aria-label="New Admin Recovery Gmail"
                            autoCapitalize="none"
                            spellCheck={false}
                          />
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={async () => {
                              setAdminDirBusyId(acc.accountId);
                              try {
                                const res = await updateAccountRecoveryEmail(
                                  acc.accountId,
                                  editingAdminEmailDraft,
                                );
                                setAdminDirFeedback(res);
                                if (res.ok) {
                                  if (isOnline && isWorkerCloudEnabled) {
                                    void pushCredentialsNow();
                                  }
                                  setEditingAdminEmailId(null);
                                  setEditingAdminEmailDraft('');
                                }
                              } finally {
                                setAdminDirBusyId(null);
                              }
                            }}
                            className="bb-btn-primary min-h-[44px] px-4 text-xs"
                          >
                            Save Gmail
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingAdminEmailId(null);
                              setEditingAdminEmailDraft('');
                            }}
                            className="bb-btn-secondary min-h-[44px] px-3 text-xs"
                          >
                            Cancel
                          </button>
                        </div>
                      )}

                      {isResetting && (
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t" style={{borderColor: 'var(--border-subtle)'}}>
                          <PasswordInputRow
                            id={`admin-reset-pwd-${acc.accountId}`}
                            value={adminResetPwd}
                            onChange={setAdminResetPwd}
                            show={showAdminResetPwd}
                            onToggleShow={() => setShowAdminResetPwd((p) => !p)}
                            onBlurReset={hideAllSensitive}
                            placeholder="New password (min 8)"
                            minLength={8}
                          />
                          <PasswordInputRow
                            id={`admin-reset-pin-${acc.accountId}`}
                            label="Strong Recovery PIN (A-Z, a-z, 0-9 & Symbol)"
                            value={adminResetPin}
                            onChange={setAdminResetPin}
                            show={showAdminResetPin}
                            onToggleShow={() => setShowAdminResetPin((p) => !p)}
                            onBlurReset={hideAllSensitive}
                            placeholder="e.g., Biftu@2019"
                            helper={<RecoveryPinChecklist pin={adminResetPin} />}
                          />
                          <div className="flex gap-2">
                            <button
                              type="button"
                              disabled={isBusy || adminResetPwd.trim().length < 8}
                              onClick={async () => {
                                hideAllSensitive();
                                if (adminResetPin.trim()) {
                                  const pinCheck = validateStrongRecoveryPin(adminResetPin);
                                  if (!pinCheck.ok) {
                                    setAdminDirFeedback({ok: false, message: pinCheck.message});
                                    return;
                                  }
                                }
                                setAdminDirBusyId(acc.accountId);
                                try {
                                  const res = await adminResetAccountPassword({
                                    accountId: acc.accountId,
                                    newPassword: adminResetPwd,
                                    newRecoveryPin: adminResetPin.trim() || undefined,
                                    signOutOtherDevices: true,
                                  });
                                  setAdminDirFeedback(res);
                                  if (res.ok) {
                                    if (isOnline && isWorkerCloudEnabled) {
                                      void pushCredentialsNow();
                                    }
                                    setAdminResetId(null);
                                    setAdminResetPwd('');
                                    setAdminResetPin('');
                                  }
                                } finally {
                                  setAdminDirBusyId(null);
                                }
                              }}
                              className="bb-btn-primary min-h-[44px] px-4 text-xs flex-1 disabled:opacity-60"
                            >
                              Apply Reset
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setAdminResetId(null);
                                setAdminResetPwd('');
                                setAdminResetPin('');
                              }}
                              className="bb-btn-secondary min-h-[44px] px-3 text-xs"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      )}

      {/* 0.5. MASTER_ADMIN ONLY: Lockout & Reset Cooldown Override */}
      {isMasterAdmin && <MasterLockoutOverrideCard />}

      {/* 1. Admin Connected Devices & Login Activity */}
      {isAdmin && (
        <section
          id="connected-devices-section"
          className="rounded-2xl border p-4 space-y-4"
          style={{
            borderColor: 'var(--border-subtle)',
            backgroundColor: 'var(--surface-elevated)',
          }}
        >
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="min-w-0">
              <h4 className="text-sm font-bold flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 shrink-0" style={{color: 'var(--brand-accent)'}} />
                <span>Connected Devices & Login Activity</span>
              </h4>
              <p className="text-xs mt-0.5" style={{color: 'var(--text-secondary)'}}>
                Monitor devices using this school database, sign out stale sessions, or ban compromised devices.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {isWorkerCloudEnabled && deviceCounts.active > 1 && !logoutOthersConfirm && (
                <button
                  type="button"
                  onClick={() => setLogoutOthersConfirm(true)}
                  className="bb-btn-secondary min-h-[44px] text-xs inline-flex items-center gap-1.5"
                >
                  <LogOut className="w-3.5 h-3.5 shrink-0" />
                  <span>Log Out Other Devices</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => void refreshConnectedDevices()}
                disabled={isLoadingDevices || !isOnline || !isWorkerCloudEnabled}
                className="bb-btn-secondary min-h-[44px] text-xs inline-flex items-center gap-1.5 disabled:opacity-60"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 shrink-0 ${isLoadingDevices ? 'animate-spin' : ''}`}
                />
                <span>Refresh Devices</span>
              </button>
            </div>
          </div>

          {logoutOthersConfirm && (
            <div
              className="p-3 rounded-xl border flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5"
              style={{
                borderColor: 'var(--status-warning-border)',
                backgroundColor: 'var(--status-warning-bg)',
              }}
            >
              <span className="text-xs font-semibold">
                Sign out all other active devices on the next sync or unlock check?
              </span>
              <div className="flex flex-wrap gap-2 shrink-0">
                <button
                  type="button"
                  onClick={async () => {
                    setDeviceBusyId('__others__');
                    try {
                      await manageDeviceSession('logout_others', {
                        excludeDeviceId: settings.deviceId,
                      });
                      setLogoutOthersConfirm(false);
                    } finally {
                      setDeviceBusyId(null);
                    }
                  }}
                  disabled={deviceBusyId === '__others__'}
                  className="min-h-[44px] px-3 rounded-xl text-xs font-bold text-white bg-[#B91C1C]"
                >
                  Confirm Sign Out Others
                </button>
                <button
                  type="button"
                  onClick={() => setLogoutOthersConfirm(false)}
                  className="bb-btn-secondary min-h-[44px] text-xs"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {/* Summary counters */}
          <div className="grid grid-cols-3 gap-2">
            <div
              className="rounded-xl border px-3 py-2.5 text-center"
              style={{
                backgroundColor: 'var(--surface-card)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <div
                className="text-lg font-extrabold tabular-data"
                style={{color: 'var(--status-success-text)'}}
              >
                {deviceCounts.active}
              </div>
              <div className="text-[11px] font-semibold" style={{color: 'var(--text-secondary)'}}>
                Active
              </div>
            </div>
            <div
              className="rounded-xl border px-3 py-2.5 text-center"
              style={{
                backgroundColor: 'var(--surface-card)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <div className="text-lg font-extrabold tabular-data" style={{color: 'var(--text-primary)'}}>
                {deviceCounts.loggedOut}
              </div>
              <div className="text-[11px] font-semibold" style={{color: 'var(--text-secondary)'}}>
                Logged Out
              </div>
            </div>
            <div
              className="rounded-xl border px-3 py-2.5 text-center"
              style={{
                backgroundColor: 'var(--surface-card)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <div
                className="text-lg font-extrabold tabular-data"
                style={{color: 'var(--status-danger-text)'}}
              >
                {deviceCounts.banned}
              </div>
              <div className="text-[11px] font-semibold" style={{color: 'var(--text-secondary)'}}>
                Banned
              </div>
            </div>
          </div>

          {!isWorkerCloudEnabled ? (
            <p className="text-xs" style={{color: 'var(--text-muted)'}}>
              Connect your Cloudflare Worker endpoint under Cloud & Device Sync above to view connected devices across the school.
            </p>
          ) : devicesError ? (
            <p className="text-xs font-medium" style={{color: 'var(--status-danger-text)'}}>
              {devicesError}
            </p>
          ) : connectedDevices.length === 0 ? (
            <p className="text-xs" style={{color: 'var(--text-muted)'}}>
              {isLoadingDevices
                ? 'Loading connected devices...'
                : 'No device logins recorded yet. Devices register automatically on sign-in and cloud sync.'}
            </p>
          ) : (
            <div className="space-y-3">
              {connectedDevices.map((dev) => {
                const isThisDevice = dev.deviceId === settings.deviceId;
                const isRenaming = renamingId === dev.deviceId;
                const isBanPrompt = banConfirmId === dev.deviceId;
                const isRemovePrompt = removeConfirmId === dev.deviceId;
                const isBusy = deviceBusyId === dev.deviceId;

                const statusStyles =
                  dev.status === 'active'
                    ? {
                        bg: 'var(--status-success-bg)',
                        text: 'var(--status-success-text)',
                        border: 'var(--status-success-border)',
                        label: 'Active',
                      }
                    : dev.status === 'banned'
                      ? {
                          bg: 'var(--status-danger-bg)',
                          text: 'var(--status-danger-text)',
                          border: 'var(--status-danger-border)',
                          label: 'Banned',
                        }
                      : {
                          bg: 'var(--surface-elevated)',
                          text: 'var(--text-secondary)',
                          border: 'var(--border-subtle)',
                          label: 'Logged Out',
                        };

                return (
                  <div
                    key={dev.deviceId}
                    className="rounded-xl border p-3.5 space-y-3"
                    style={{
                      backgroundColor: 'var(--surface-card)',
                      borderColor: isThisDevice
                        ? 'var(--brand-accent)'
                        : 'var(--border-subtle)',
                    }}
                  >
                    {/* Header Row */}
                    <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
                      <div className="min-w-0 flex-1 space-y-1">
                        {isRenaming ? (
                          <div className="flex flex-wrap items-center gap-2">
                            <input
                              type="text"
                              value={renameDraft}
                              onChange={(e) => setRenameDraft(e.target.value)}
                              maxLength={60}
                              aria-label="New device label"
                              className="bb-input flex-1 min-w-[160px] text-[16px]"
                            />
                            <button
                              type="button"
                              disabled={isBusy || !renameDraft.trim()}
                              onClick={async () => {
                                setDeviceBusyId(dev.deviceId);
                                try {
                                  const res = await manageDeviceSession('rename', {
                                    deviceId: dev.deviceId,
                                    deviceLabel: renameDraft.trim(),
                                  });
                                  if (res.ok) setRenamingId(null);
                                } finally {
                                  setDeviceBusyId(null);
                                }
                              }}
                              className="bb-btn-primary min-h-[44px] px-3 text-xs inline-flex items-center gap-1"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>Save</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setRenamingId(null)}
                              className="bb-btn-secondary min-h-[44px] px-3 text-xs inline-flex items-center gap-1"
                            >
                              <X className="w-3.5 h-3.5" />
                              <span>Cancel</span>
                            </button>
                          </div>
                        ) : (
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className="inline-flex items-center gap-1.5 font-bold text-sm"
                              style={{color: 'var(--text-primary)'}}
                            >
                              {renderDeviceIcon(dev.platformSummary)}
                              <span className="break-words">{dev.deviceLabel}</span>
                            </span>
                            {isThisDevice && (
                              <span
                                className="px-2 py-0.5 rounded-md text-[11px] font-bold border"
                                style={{
                                  backgroundColor: 'var(--brand-soft)',
                                  color: 'var(--brand-primary)',
                                  borderColor: 'var(--border-subtle)',
                                }}
                              >
                                This Device
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setRenamingId(dev.deviceId);
                                setRenameDraft(dev.deviceLabel);
                              }}
                              aria-label={`Rename ${dev.deviceLabel}`}
                              className="min-h-[36px] px-2 rounded-lg text-xs inline-flex items-center gap-1 hover:bg-[var(--brand-soft)]"
                              style={{color: 'var(--text-secondary)'}}
                            >
                              <Pencil className="w-3 h-3" />
                              <span>Rename</span>
                            </button>
                          </div>
                        )}

                        <div
                          className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs"
                          style={{color: 'var(--text-secondary)'}}
                        >
                          <span className="font-semibold" style={{color: 'var(--text-primary)'}}>
                            {dev.username}
                          </span>
                          <span>({dev.role})</span>
                          <span aria-hidden="true">•</span>
                          <span>{dev.platformSummary}</span>
                          <span aria-hidden="true">•</span>
                          <span className="font-mono text-[11px]">{dev.deviceId}</span>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className="px-2.5 py-1 rounded-lg text-[11px] font-bold border"
                          style={{
                            backgroundColor: statusStyles.bg,
                            color: statusStyles.text,
                            borderColor: statusStyles.border,
                          }}
                        >
                          {statusStyles.label}
                        </span>
                      </div>
                    </div>

                    {/* Dual E.C. / G.C. Login & Sync Details */}
                    <div
                      className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs pt-2 border-t tabular-data"
                      style={{
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-secondary)',
                      }}
                    >
                      <div>
                        <span className="font-semibold" style={{color: 'var(--text-primary)'}}>
                          Last Login:{' '}
                        </span>
                        <span>
                          {formatDualDate(dev.lastLoginAt)} • {formatShortTime(dev.lastLoginAt)}
                        </span>
                      </div>
                      <div>
                        <span className="font-semibold" style={{color: 'var(--text-primary)'}}>
                          Last Sync:{' '}
                        </span>
                        <span>
                          {dev.lastSyncAt
                            ? `${formatDualDate(dev.lastSyncAt)} • ${formatShortTime(dev.lastSyncAt)}`
                            : 'Not synced yet'}
                        </span>
                      </div>
                    </div>

                    {dev.status === 'banned' && dev.banReason && (
                      <div
                        className="px-3 py-2 rounded-lg border text-xs font-medium"
                        style={{
                          backgroundColor: 'var(--status-danger-bg)',
                          color: 'var(--status-danger-text)',
                          borderColor: 'var(--status-danger-border)',
                        }}
                      >
                        Ban Reason: {dev.banReason}
                      </div>
                    )}

                    {/* Inline Ban Reason Prompt */}
                    {isBanPrompt && (
                      <div
                        className="p-3 rounded-xl border space-y-2"
                        style={{
                          backgroundColor: 'var(--status-danger-bg)',
                          borderColor: 'var(--status-danger-border)',
                        }}
                      >
                        <div className="text-xs font-bold" style={{color: 'var(--status-danger-text)'}}>
                          Ban this device from signing in or syncing?
                        </div>
                        <input
                          type="text"
                          value={banReasonDraft}
                          onChange={(e) => setBanReasonDraft(e.target.value)}
                          placeholder="Optional ban reason (e.g., Lost phone / unauthorized device)"
                          className="bb-input w-full text-[16px]"
                        />
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={async () => {
                              setDeviceBusyId(dev.deviceId);
                              try {
                                const res = await manageDeviceSession('ban', {
                                  deviceId: dev.deviceId,
                                  banReason: banReasonDraft.trim() || undefined,
                                });
                                if (res.ok) {
                                  setBanConfirmId(null);
                                  setBanReasonDraft('');
                                }
                              } finally {
                                setDeviceBusyId(null);
                              }
                            }}
                            className="min-h-[44px] px-3.5 rounded-xl text-xs font-bold text-white bg-[#B91C1C]"
                          >
                            Confirm Ban Device
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setBanConfirmId(null);
                              setBanReasonDraft('');
                            }}
                            className="bb-btn-secondary min-h-[44px] text-xs"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Inline Remove Prompt */}
                    {isRemovePrompt && (
                      <div
                        className="p-3 rounded-xl border flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
                        style={{
                          backgroundColor: 'var(--status-warning-bg)',
                          borderColor: 'var(--status-warning-border)',
                        }}
                      >
                        <span className="text-xs font-semibold">
                          Remove this retired device record from the device list?
                        </span>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={async () => {
                              setDeviceBusyId(dev.deviceId);
                              try {
                                const res = await manageDeviceSession('remove', {
                                  deviceId: dev.deviceId,
                                });
                                if (res.ok) setRemoveConfirmId(null);
                              } finally {
                                setDeviceBusyId(null);
                              }
                            }}
                            className="min-h-[44px] px-3 rounded-xl text-xs font-bold text-white bg-[#B91C1C]"
                          >
                            Confirm Remove
                          </button>
                          <button
                            type="button"
                            onClick={() => setRemoveConfirmId(null)}
                            className="bb-btn-secondary min-h-[44px] text-xs"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Action Row */}
                    {!isBanPrompt && !isRemovePrompt && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        {dev.status === 'active' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={async () => {
                              setDeviceBusyId(dev.deviceId);
                              try {
                                await manageDeviceSession('logout', {deviceId: dev.deviceId});
                              } finally {
                                setDeviceBusyId(null);
                              }
                            }}
                            className="bb-btn-secondary min-h-[44px] text-xs inline-flex items-center gap-1.5"
                          >
                            <LogOut className="w-3.5 h-3.5 shrink-0" />
                            <span>Log Out Device</span>
                          </button>
                        )}
                        {dev.status !== 'banned' ? (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setRemoveConfirmId(null);
                              setBanConfirmId(dev.deviceId);
                              setBanReasonDraft('');
                            }}
                            className="min-h-[44px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5"
                            style={{
                              backgroundColor: 'var(--status-danger-bg)',
                              color: 'var(--status-danger-text)',
                              borderColor: 'var(--status-danger-border)',
                            }}
                          >
                            <Ban className="w-3.5 h-3.5 shrink-0" />
                            <span>Ban Device</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={async () => {
                              setDeviceBusyId(dev.deviceId);
                              try {
                                await manageDeviceSession('unban', {deviceId: dev.deviceId});
                              } finally {
                                setDeviceBusyId(null);
                              }
                            }}
                            className="min-h-[44px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5"
                            style={{
                              backgroundColor: 'var(--status-success-bg)',
                              color: 'var(--status-success-text)',
                              borderColor: 'var(--status-success-border)',
                            }}
                          >
                            <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                            <span>Unban</span>
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            setBanConfirmId(null);
                            setRemoveConfirmId(dev.deviceId);
                          }}
                          className="bb-btn-secondary min-h-[44px] text-xs inline-flex items-center gap-1.5"
                        >
                          <Trash2 className="w-3.5 h-3.5 shrink-0" />
                          <span>Remove</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* 2. Change Active Password Card */}
      <form
        onSubmit={handlePasswordChange}
        className="rounded-2xl border p-4 space-y-4"
        style={{
          borderColor: 'var(--border-subtle)',
          backgroundColor: 'var(--surface-card)',
        }}
        autoComplete="off"
      >
        <div className="space-y-0.5">
          <h4 className="text-sm font-bold flex items-center gap-2">
            <Shield className="w-4 h-4 shrink-0" style={{color: 'var(--brand-accent)'}} />
            <span>Change Password ({session.username || 'Active Account'})</span>
          </h4>
          <p className="text-xs" style={{color: 'var(--text-secondary)'}}>
            Generates a fresh 16-byte random salt and PBKDF2-SHA256 verifier, saves locally, and updates Cloud D1 when online.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <PasswordInputRow
            id="chg-curr-pwd"
            label="Current Password"
            value={currPwd}
            onChange={setCurrPwd}
            show={showCurrPwd}
            onToggleShow={() => setShowCurrPwd((p) => !p)}
            onBlurReset={hideAllSensitive}
            placeholder="Enter current password"
            required
            autoComplete="current-password"
          />
          <PasswordInputRow
            id="chg-new-pin"
            label="Strong Recovery PIN (A-Z, a-z, 0-9 & Symbol)"
            value={newPin}
            onChange={setNewPin}
            show={showNewPin}
            onToggleShow={() => setShowNewPin((p) => !p)}
            onBlurReset={hideAllSensitive}
            placeholder="e.g., Biftu@2019 (blank keeps existing)"
            helper={<RecoveryPinChecklist pin={newPin} />}
          />
          <PasswordInputRow
            id="chg-new-pwd"
            label="New Password (min 8 chars, optional if updating PIN/Phone)"
            value={newPwd}
            onChange={setNewPwd}
            show={showNewPwd}
            onToggleShow={() => setShowNewPwd((p) => !p)}
            onBlurReset={hideAllSensitive}
            placeholder="Leave blank to update only PIN or Phone"
            minLength={newPwd.trim() ? 8 : undefined}
            required={Boolean(
              newPwd.trim() ||
                confirmPwd.trim() ||
                (!newPin.trim() && !recoveryPhoneTouched && !recoveryEmailTouched),
            )}
          />
          <PasswordInputRow
            id="chg-confirm-pwd"
            label="Confirm New Password"
            value={confirmPwd}
            onChange={setConfirmPwd}
            show={showConfirmPwd}
            onToggleShow={() => setShowConfirmPwd((p) => !p)}
            onBlurReset={hideAllSensitive}
            placeholder="Re-enter new password"
            minLength={confirmPwd.trim() ? 8 : undefined}
            required={Boolean(newPwd.trim() || confirmPwd.trim())}
          />
          <div className="min-w-0">
            <label
              htmlFor="chg-recovery-phone"
              className="block text-xs font-semibold mb-1"
              style={{color: 'var(--text-secondary)'}}
            >
              Recovery Phone Number (for Telegram / WhatsApp Password Reset)
            </label>
            <input
              id="chg-recovery-phone"
              type="tel"
              value={recoveryPhoneDraft}
              onChange={(e) => {
                setRecoveryPhoneTouched(true);
                setRecoveryPhoneDraft(e.target.value);
              }}
              placeholder="e.g., 0912345678 or +251912345678"
              className="bb-input text-[16px] tabular-data"
            />
          </div>
          <div className="min-w-0">
            <label
              htmlFor="chg-recovery-email"
              className="block text-xs font-semibold mb-1"
              style={{color: 'var(--text-secondary)'}}
            >
              Recovery Gmail Address (for Sign-In &amp; Password Reset)
            </label>
            <input
              id="chg-recovery-email"
              type="email"
              value={recoveryEmailDraft}
              onChange={(e) => {
                setRecoveryEmailTouched(true);
                setRecoveryEmailDraft(e.target.value.toLowerCase());
              }}
              placeholder="e.g., name@gmail.com"
              className="bb-input text-[16px]"
              autoCapitalize="none"
              spellCheck={false}
            />
          </div>
          <div className="min-w-0 md:col-span-2">
            <div
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-medium"
              style={{
                backgroundColor: 'var(--surface-elevated)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-secondary)',
              }}
            >
              <Phone className="w-3 h-3 shrink-0" style={{color: 'var(--brand-accent)'}} />
              <span>
                Students automatically use their registered student phone number on file
              </span>
            </div>
          </div>
        </div>

        {isWorkerCloudEnabled && (
          <label className="flex items-center gap-2.5 text-xs min-h-[44px] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={signOutOtherAfterChange}
              onChange={(e) => setSignOutOtherAfterChange(e.target.checked)}
              className="w-4 h-4 rounded accent-[#0B3B8C]"
            />
            <span style={{color: 'var(--text-secondary)'}}>
              Sign out all other active devices immediately after password change
            </span>
          </label>
        )}

        {pwdResult && (
          <div
            role="status"
            className="px-3 py-2 rounded-xl border text-xs font-medium"
            style={
              pwdResult.ok
                ? {
                    backgroundColor: 'var(--status-success-bg)',
                    color: 'var(--status-success-text)',
                    borderColor: 'var(--status-success-border)',
                  }
                : {
                    backgroundColor: 'var(--status-danger-bg)',
                    color: 'var(--status-danger-text)',
                    borderColor: 'var(--status-danger-border)',
                  }
            }
          >
            {pwdResult.message}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="submit"
            disabled={pwdBusy}
            className="bb-btn-primary min-h-[44px] text-xs inline-flex items-center gap-1.5"
          >
            <KeyRound className="w-3.5 h-3.5 shrink-0" />
            <span>
              {pwdBusy
                ? 'Updating...'
                : newPwd.trim()
                  ? 'Update Password'
                  : 'Save Recovery Settings'}
            </span>
          </button>
        </div>
      </form>

      {/* 3. Restore / Reset Password Card */}
      <section
        id="restore-reset-password-section"
        className="rounded-2xl border p-4 space-y-4"
        style={{
          borderColor: 'var(--border-subtle)',
          backgroundColor: 'var(--surface-card)',
        }}
      >
        <div className="space-y-0.5">
          <h4 className="text-sm font-bold flex items-center gap-2">
            <RotateCcw className="w-4 h-4 shrink-0" style={{color: 'var(--brand-accent)'}} />
            <span>Restore / Reset Password</span>
          </h4>
          <p className="text-xs" style={{color: 'var(--text-secondary)'}}>
            Reset any Admin or Teacher password, pull latest salted verifiers from Cloud D1, or restore from an encrypted backup bundle.
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Password restore methods"
          className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 p-1 rounded-xl border"
          style={{
            backgroundColor: 'var(--surface-elevated)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <button
            type="button"
            role="tab"
            aria-selected={restoreTab === 'reset'}
            onClick={() => {
              setRestoreResult(null);
              hideAllSensitive();
              setRestoreTab('reset');
            }}
            className="min-h-[44px] px-3 rounded-lg text-xs font-semibold transition-colors"
            style={
              restoreTab === 'reset'
                ? {backgroundColor: 'var(--brand-primary)', color: '#FFFFFF'}
                : {color: 'var(--text-secondary)'}
            }
          >
            Reset Account Password
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={restoreTab === 'cloud'}
            onClick={() => {
              setRestoreResult(null);
              hideAllSensitive();
              setRestoreTab('cloud');
            }}
            className="min-h-[44px] px-3 rounded-lg text-xs font-semibold transition-colors"
            style={
              restoreTab === 'cloud'
                ? {backgroundColor: 'var(--brand-primary)', color: '#FFFFFF'}
                : {color: 'var(--text-secondary)'}
            }
          >
            Restore from Cloud
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={restoreTab === 'bundle'}
            onClick={() => {
              setRestoreResult(null);
              hideAllSensitive();
              setRestoreTab('bundle');
            }}
            className="min-h-[44px] px-3 rounded-lg text-xs font-semibold transition-colors"
            style={
              restoreTab === 'bundle'
                ? {backgroundColor: 'var(--brand-primary)', color: '#FFFFFF'}
                : {color: 'var(--text-secondary)'}
            }
          >
            Encrypted .json Bundle
          </button>
        </div>

        {restoreResult && (
          <div
            role="status"
            className="px-3 py-2 rounded-xl border text-xs font-medium"
            style={
              restoreResult.ok
                ? {
                    backgroundColor: 'var(--status-success-bg)',
                    color: 'var(--status-success-text)',
                    borderColor: 'var(--status-success-border)',
                  }
                : {
                    backgroundColor: 'var(--status-danger-bg)',
                    color: 'var(--status-danger-text)',
                    borderColor: 'var(--status-danger-border)',
                  }
            }
          >
            {restoreResult.message}
          </div>
        )}

        {restoreTab === 'reset' && (
          <form onSubmit={handleAdminResetPassword} className="space-y-3" autoComplete="off">
            <div>
              <label
                htmlFor="reset-account-select"
                className="block text-xs font-semibold mb-1"
                style={{color: 'var(--text-secondary)'}}
              >
                Target Admin / Teacher Account
              </label>
              <select
                id="reset-account-select"
                value={targetAccountId}
                onChange={(e) => setTargetAccountId(e.target.value)}
                disabled={activeAccounts.length === 0}
                className="bb-input w-full text-[16px] disabled:opacity-60"
                style={selectThemeStyle}
              >
                {activeAccounts.length === 0 ? (
                  <option value="" style={optionThemeStyle}>
                    {isAutoPullingAccounts
                      ? 'Loading accounts from cloud...'
                      : 'No accounts loaded yet'}
                  </option>
                ) : (
                  <>
                    {groupedAdminAccounts.length > 0 && (
                      <optgroup label="School Administrators" style={optgroupThemeStyle}>
                        {groupedAdminAccounts.map((acc) => (
                          <option
                            key={acc.accountId}
                            value={acc.accountId}
                            style={optionThemeStyle}
                          >
                            {acc.displayName} (@{acc.username}) — {acc.role}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {teacherAccounts.length > 0 && (
                      <optgroup label="Teachers & Staff" style={optgroupThemeStyle}>
                        {teacherAccounts.map((acc) => (
                          <option
                            key={acc.accountId}
                            value={acc.accountId}
                            style={optionThemeStyle}
                          >
                            {acc.displayName} (@{acc.username})
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {studentAccounts.length > 0 && (
                      <optgroup label="Student Portal Accounts" style={optgroupThemeStyle}>
                        {studentAccounts.map((acc) => (
                          <option
                            key={acc.accountId}
                            value={acc.accountId}
                            style={optionThemeStyle}
                          >
                            {acc.displayName} ({acc.username})
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </>
                )}
              </select>

              {activeAccounts.length === 0 && (
                <div
                  className="mt-2 rounded-xl border px-3 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
                  style={{
                    backgroundColor: 'var(--surface-elevated)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <p className="text-xs" style={{color: 'var(--text-secondary)'}}>
                    {isAutoPullingAccounts
                      ? 'Pulling saved school accounts from Cloud D1...'
                      : isOnline && isWorkerCloudEnabled
                        ? 'No local accounts found yet. Pull accounts from Cloud D1 or create a Teacher/Admin account below.'
                        : 'No accounts loaded yet. Connect to the internet to pull cloud accounts or create a Teacher/Admin account below.'}
                  </p>
                  {isOnline && isWorkerCloudEnabled && (
                    <button
                      type="button"
                      disabled={isSyncing || isAutoPullingAccounts}
                      onClick={async () => {
                        setIsAutoPullingAccounts(true);
                        try {
                          await handleRestoreFromCloud();
                        } finally {
                          setIsAutoPullingAccounts(false);
                        }
                      }}
                      className="bb-btn-secondary min-h-[44px] px-3 text-xs inline-flex items-center justify-center gap-1.5 shrink-0 disabled:opacity-60"
                    >
                      <CloudDownload
                        className={`w-3.5 h-3.5 shrink-0 ${isAutoPullingAccounts ? 'animate-pulse' : ''}`}
                      />
                      <span>
                        {isAutoPullingAccounts ? 'Pulling...' : 'Pull Accounts from Cloud'}
                      </span>
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <PasswordInputRow
                id="reset-new-pwd"
                label="New Password (min 8 chars)"
                value={resetPwd}
                onChange={setResetPwd}
                show={showResetPwd}
                onToggleShow={() => setShowResetPwd((p) => !p)}
                onBlurReset={hideAllSensitive}
                placeholder="Choose new password"
                minLength={8}
                required
              />
              <PasswordInputRow
                id="reset-confirm-pwd"
                label="Confirm New Password"
                value={resetConfirmPwd}
                onChange={setResetConfirmPwd}
                show={showResetConfirmPwd}
                onToggleShow={() => setShowResetConfirmPwd((p) => !p)}
                onBlurReset={hideAllSensitive}
                placeholder="Re-enter new password"
                minLength={8}
                required
              />
              <PasswordInputRow
                id="reset-new-pin"
                label="Strong Recovery PIN (A-Z, a-z, 0-9 & Symbol)"
                value={resetPin}
                onChange={setResetPin}
                show={showResetPin}
                onToggleShow={() => setShowResetPin((p) => !p)}
                onBlurReset={hideAllSensitive}
                placeholder="e.g., Biftu@2019 (blank keeps existing)"
                helper={<RecoveryPinChecklist pin={resetPin} />}
              />
            </div>

            {isWorkerCloudEnabled && (
              <label className="flex items-center gap-2.5 text-xs min-h-[44px] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={signOutOthersAfterReset}
                  onChange={(e) => setSignOutOthersAfterReset(e.target.checked)}
                  className="w-4 h-4 rounded accent-[#0B3B8C]"
                />
                <span style={{color: 'var(--text-secondary)'}}>
                  Sign out all other active devices when resetting password
                </span>
              </label>
            )}

            <button
              type="submit"
              disabled={resetBusy || !isAdmin || !targetAccountId || activeAccounts.length === 0}
              className="bb-btn-primary min-h-[44px] text-xs inline-flex items-center gap-1.5"
            >
              <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
              <span>{resetBusy ? 'Resetting...' : 'Reset Account Password'}</span>
            </button>
          </form>
        )}

        {restoreTab === 'cloud' && (
          <div className="space-y-3">
            <p className="text-xs" style={{color: 'var(--text-secondary)'}}>
              Pulls the latest salted PBKDF2-SHA256 credential verifiers from Cloudflare D1 (<code>school_credentials</code>) and merges them safely into local IndexedDB. Unrelated student, teacher, marks, and attendance records stay untouched.
            </p>
            <button
              type="button"
              onClick={() => void handleRestoreFromCloud()}
              disabled={isSyncing || !isOnline || !settings.cloudSync.enabled}
              className="bb-btn-primary min-h-[44px] text-xs inline-flex items-center gap-1.5 disabled:opacity-60"
            >
              <CloudDownload className="w-4 h-4 shrink-0" />
              <span>
                {isOnline
                  ? 'Restore Credentials from Cloud (school_credentials)'
                  : 'Connect to Internet to Restore from Cloud'}
              </span>
            </button>
          </div>
        )}

        {restoreTab === 'bundle' && (
          <div className="space-y-3">
            <p className="text-xs" style={{color: 'var(--text-secondary)'}}>
              Export or restore salted PBKDF2 credential verifiers using a passphrase-encrypted AES-GCM <code>.json</code> file. Restoring merges account verifiers without overwriting student or academic data.
            </p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-end">
              <PasswordInputRow
                id="bundle-passphrase"
                label="Bundle Encryption Passphrase (min 6 chars)"
                value={bundlePass}
                onChange={setBundlePass}
                show={showBundlePass}
                onToggleShow={() => setShowBundlePass((p) => !p)}
                onBlurReset={hideAllSensitive}
                placeholder="Enter encryption passphrase"
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleExportBundle}
                  className="bb-btn-secondary min-h-[44px] text-xs inline-flex items-center gap-1.5"
                >
                  <Download className="w-4 h-4 shrink-0" />
                  <span>Export Bundle</span>
                </button>
                <label className="bb-btn-primary min-h-[44px] text-xs inline-flex items-center gap-1.5 cursor-pointer">
                  <Upload className="w-4 h-4 shrink-0" />
                  <span>Restore Encrypted .json</span>
                  <input
                    type="file"
                    accept=".json,application/json"
                    onChange={handleImportBundle}
                    className="hidden"
                  />
                </label>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* 4. Create Teacher Account (RBAC) */}
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          hideAllSensitive();
          setTFeedback(null);
          const cleanUser = tUser.trim().toLowerCase();
          const cleanName = tName.trim();
          const cleanEmail = tEmail.trim().toLowerCase();
          if (!cleanUser || !cleanName) {
            setTFeedback({ok: false, message: 'Enter both a username and display name.'});
            return;
          }
          if (tPwd.length < 8) {
            setTFeedback({ok: false, message: 'Password must be at least 8 characters.'});
            return;
          }
          if (tPin.trim()) {
            const pinCheck = validateStrongRecoveryPin(tPin);
            if (!pinCheck.ok) {
              setTFeedback({ok: false, message: pinCheck.message});
              return;
            }
          }
          if (cleanEmail && !isValidRecoveryEmail(cleanEmail)) {
            setTFeedback({
              ok: false,
              message: 'Enter a valid Gmail / email address (e.g., name@gmail.com).',
            });
            return;
          }
          if (
            activeAccounts.some(
              (acc) => acc.username.trim().toLowerCase() === cleanUser,
            )
          ) {
            setTFeedback({
              ok: false,
              message: 'That username is already in use. Choose another username.',
            });
            return;
          }
          setTBusy(true);
          try {
            const res = await upsertCredential({
              username: cleanUser,
              displayName: cleanName,
              role: 'Teacher',
              teacherId: tTeacherId || undefined,
              password: tPwd,
              recoveryPin: tPin.trim() || undefined,
              recoveryEmail: cleanEmail || undefined,
              canEnrollStudents: tCanEnroll,
            });
            setTFeedback({ok: res.ok, message: res.message});
            if (res.ok) {
              if (isOnline && isWorkerCloudEnabled) {
                void pushCredentialsNow();
              }
              setTUser('');
              setTName('');
              setTTeacherId('');
              setTPwd('');
              setTPin('');
              setTEmail('');
              setTCanEnroll(false);
            }
          } finally {
            setTBusy(false);
          }
        }}
        className="rounded-2xl border p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3"
        style={{
          borderColor: 'var(--border-subtle)',
          backgroundColor: 'var(--surface-card)',
        }}
        autoComplete="off"
      >
        <h4 className="sm:col-span-2 lg:col-span-3 text-sm font-bold flex items-center gap-2">
          <UserPlus className="w-4 h-4 shrink-0" style={{color: 'var(--brand-accent)'}} />
          <span>Create Teacher Account (RBAC)</span>
        </h4>
        <select
          value={tTeacherId}
          aria-label="Link Teacher Profile"
          onChange={(e) => {
            const nextId = e.target.value;
            setTTeacherId(nextId);
            if (!nextId) return;
            const picked = snapshot.teachers.find((t) => t.id === nextId && !t.deletedAt);
            if (!picked) return;
            if (!tName.trim()) {
              setTName(picked.fullName.trim());
            }
            if (!tUser.trim()) {
              const suggested = suggestUsernameFromName(picked.fullName);
              if (suggested) setTUser(suggested);
            }
          }}
          className="bb-input text-[16px]"
          style={selectThemeStyle}
        >
          <option value="" style={optionThemeStyle}>
            Link Teacher Profile
          </option>
          {snapshot.teachers
            .filter((t) => !t.deletedAt)
            .map((t) => (
              <option key={t.id} value={t.id} style={optionThemeStyle}>
                {t.fullName} ({t.id})
              </option>
            ))}
        </select>
        <input
          required
          aria-label="Teacher Display Name"
          placeholder="e.g., Bekele Tadesse"
          value={tName}
          onChange={(e) => setTName(e.target.value)}
          className="bb-input text-[16px]"
        />
        <input
          required
          aria-label="Teacher Username"
          placeholder="e.g., teacher.bekele"
          value={tUser}
          onChange={(e) => setTUser(e.target.value)}
          autoCapitalize="none"
          spellCheck={false}
          className="bb-input text-[16px]"
        />
        <PasswordInputRow
          id="teacher-new-pwd"
          value={tPwd}
          onChange={setTPwd}
          show={showTPwd}
          onToggleShow={() => setShowTPwd((p) => !p)}
          onBlurReset={hideAllSensitive}
          placeholder="Min 8 characters"
          minLength={8}
          required
        />
        <PasswordInputRow
          id="teacher-new-pin"
          label="Strong Recovery PIN (A-Z, a-z, 0-9 & Symbol)"
          value={tPin}
          onChange={setTPin}
          show={showTPin}
          onToggleShow={() => setShowTPin((p) => !p)}
          onBlurReset={hideAllSensitive}
          placeholder="e.g., Biftu@2019"
          helper={<RecoveryPinChecklist pin={tPin} />}
        />
        <input
          type="email"
          aria-label="Recovery Gmail Address (for Sign-In & Password Reset)"
          placeholder="Recovery Gmail (optional, name@gmail.com)"
          value={tEmail}
          onChange={(e) => setTEmail(e.target.value.toLowerCase())}
          autoCapitalize="none"
          spellCheck={false}
          className="bb-input text-[16px]"
        />
        <label
          className="sm:col-span-2 lg:col-span-3 flex items-center gap-2.5 px-3 py-2 rounded-xl border min-h-[44px] cursor-pointer select-none"
          style={{
            backgroundColor: 'var(--surface-elevated)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <input
            type="checkbox"
            checked={tCanEnroll}
            onChange={(e) => setTCanEnroll(e.target.checked)}
            className="w-4 h-4 rounded accent-[#0B3B8C]"
          />
          <span className="text-xs font-semibold" style={{color: 'var(--text-primary)'}}>
            Allow Student Enrollment
          </span>
          <span className="text-[11px]" style={{color: 'var(--text-muted)'}}>
            (OFF by default — enables registering/editing students in assigned classes only)
          </span>
        </label>
        <button
          type="submit"
          disabled={tBusy}
          className="bb-btn-primary min-h-[44px] text-xs disabled:opacity-60"
        >
          {tBusy ? 'Saving...' : 'Add Teacher Account'}
        </button>
        {tFeedback && (
          <div
            role="status"
            className="sm:col-span-2 lg:col-span-3 px-3 py-2 rounded-xl border text-xs font-medium"
            style={
              tFeedback.ok
                ? {
                    backgroundColor: 'var(--status-success-bg)',
                    color: 'var(--status-success-text)',
                    borderColor: 'var(--status-success-border)',
                  }
                : {
                    backgroundColor: 'var(--status-danger-bg)',
                    color: 'var(--status-danger-text)',
                    borderColor: 'var(--status-danger-border)',
                  }
            }
          >
            {tFeedback.message}
          </div>
        )}

        {/* Teacher Accounts List with Disable/Enable & Reset Password */}
        <div
          className="sm:col-span-2 lg:col-span-3 pt-3 mt-1 border-t space-y-2.5"
          style={{borderColor: 'var(--border-subtle)'}}
        >
          <div className="text-xs font-bold" style={{color: 'var(--text-secondary)'}}>
            Existing Teacher Accounts ({teacherAccounts.length})
          </div>
          {lifecycleFeedback && (
            <div
              role="status"
              className="px-3 py-2 rounded-xl border text-xs font-medium"
              style={
                lifecycleFeedback.ok
                  ? {
                      backgroundColor: 'var(--status-success-bg)',
                      color: 'var(--status-success-text)',
                      borderColor: 'var(--status-success-border)',
                    }
                  : {
                      backgroundColor: 'var(--status-danger-bg)',
                      color: 'var(--status-danger-text)',
                      borderColor: 'var(--status-danger-border)',
                    }
              }
            >
              {lifecycleFeedback.message}
            </div>
          )}
          {teacherAccounts.length === 0 ? (
            <p className="text-xs" style={{color: 'var(--text-muted)'}}>
              No teacher login accounts created yet.
            </p>
          ) : (
            <div className="space-y-2">
              {teacherAccounts.map((acc) => {
                const isBusy = accountBusyId === acc.accountId;
                const isResetting = inlineResetId === acc.accountId;
                const linkedTeacher = acc.teacherId
                  ? snapshot.teachers.find((t) => t.id === acc.teacherId && !t.deletedAt)
                  : undefined;
                return (
                  <div
                    key={acc.accountId}
                    className="rounded-xl border p-3 space-y-2.5"
                    style={{
                      backgroundColor: 'var(--surface-elevated)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold truncate" style={{color: 'var(--text-primary)'}}>
                            {acc.displayName}
                          </span>
                          <span
                            className="px-2 py-0.5 rounded-md text-[11px] font-bold border"
                            style={
                              acc.disabled
                                ? {
                                    backgroundColor: 'var(--status-danger-bg)',
                                    color: 'var(--status-danger-text)',
                                    borderColor: 'var(--status-danger-border)',
                                  }
                                : {
                                    backgroundColor: 'var(--status-success-bg)',
                                    color: 'var(--status-success-text)',
                                    borderColor: 'var(--status-success-border)',
                                  }
                            }
                          >
                            {acc.disabled ? 'Disabled' : 'Active'}
                          </span>
                          <span
                            className="px-2 py-0.5 rounded-md text-[11px] font-bold border"
                            style={
                              acc.canEnrollStudents
                                ? {
                                    backgroundColor: 'var(--brand-soft)',
                                    color: 'var(--brand-primary)',
                                    borderColor: 'var(--border-strong)',
                                  }
                                : {
                                    backgroundColor: 'var(--surface-card)',
                                    color: 'var(--text-muted)',
                                    borderColor: 'var(--border-subtle)',
                                  }
                            }
                          >
                            {acc.canEnrollStudents ? 'Can Enroll Students' : 'Enroll Disabled'}
                          </span>
                        </div>
                        <div className="text-xs truncate flex flex-wrap items-center gap-x-2" style={{color: 'var(--text-secondary)'}}>
                          <span>
                            {acc.username}
                            {linkedTeacher ? ` • ${linkedTeacher.id}` : ' • No linked profile'}
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <Mail className="w-3 h-3 shrink-0" />
                            {maskEmail(acc.recoveryEmail)}
                          </span>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            hideAllSensitive();
                            setLifecycleFeedback(null);
                            if (editingTeacherEmailId === acc.accountId) {
                              setEditingTeacherEmailId(null);
                              setEditingTeacherEmailDraft('');
                            } else {
                              setEditingTeacherEmailId(acc.accountId);
                              setEditingTeacherEmailDraft(acc.recoveryEmail || '');
                            }
                          }}
                          className="bb-btn-secondary min-h-[44px] px-3 text-xs"
                        >
                          Edit Recovery Gmail
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={async () => {
                            hideAllSensitive();
                            setLifecycleFeedback(null);
                            setAccountBusyId(acc.accountId);
                            try {
                              const res = await toggleTeacherCanEnrollStudents(
                                acc.accountId,
                                !acc.canEnrollStudents,
                              );
                              setLifecycleFeedback(res);
                            } finally {
                              setAccountBusyId(null);
                            }
                          }}
                          className="bb-btn-secondary min-h-[44px] px-3 text-xs"
                        >
                          {acc.canEnrollStudents ? 'Revoke Enroll' : 'Allow Enroll'}
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={async () => {
                            hideAllSensitive();
                            setLifecycleFeedback(null);
                            setAccountBusyId(acc.accountId);
                            try {
                              const res = await toggleAccountDisabled(acc.accountId, !acc.disabled);
                              setLifecycleFeedback(res);
                            } finally {
                              setAccountBusyId(null);
                            }
                          }}
                          className="bb-btn-secondary min-h-[44px] px-3 text-xs"
                        >
                          {acc.disabled ? 'Enable' : 'Disable'}
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            hideAllSensitive();
                            setLifecycleFeedback(null);
                            setInlineResetId(isResetting ? null : acc.accountId);
                            setInlineResetPwd('');
                          }}
                          className="bb-btn-secondary min-h-[44px] px-3 text-xs"
                        >
                          Reset Password
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            hideAllSensitive();
                            setLifecycleFeedback(null);
                            setDeleteTeacherConfirmId(
                              deleteTeacherConfirmId === acc.accountId ? null : acc.accountId,
                            );
                          }}
                          className="bb-btn-secondary min-h-[44px] px-3 text-xs inline-flex items-center gap-1.5"
                          style={{
                            color: 'var(--status-danger-text)',
                            borderColor: 'var(--status-danger-border)',
                          }}
                        >
                          <Trash2 className="w-3.5 h-3.5 shrink-0" />
                          <span>Delete Account</span>
                        </button>
                      </div>
                    </div>

                    {deleteTeacherConfirmId === acc.accountId && (
                      <div
                        role="alertdialog"
                        aria-label={`Confirm delete Teacher account ${acc.username}`}
                        className="rounded-xl border p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
                        style={{
                          backgroundColor: 'var(--status-danger-bg)',
                          borderColor: 'var(--status-danger-border)',
                          color: 'var(--status-danger-text)',
                        }}
                      >
                        <p className="text-xs font-medium">
                          Delete login account <strong>{acc.displayName}</strong> (@{acc.username})? Their active sessions will end immediately. Teacher profile and historical records are preserved.
                        </p>
                        <div className="flex gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={async () => {
                              setAccountBusyId(acc.accountId);
                              try {
                                const res = await deleteCredentialAccount(acc.accountId);
                                setLifecycleFeedback(res);
                                if (res.ok) setDeleteTeacherConfirmId(null);
                              } finally {
                                setAccountBusyId(null);
                              }
                            }}
                            className="min-h-[40px] px-3 rounded-lg text-xs font-bold border"
                            style={{
                              backgroundColor: 'var(--status-danger-text)',
                              color: '#FFFFFF',
                              borderColor: 'var(--status-danger-text)',
                            }}
                          >
                            {isBusy ? 'Deleting...' : 'Confirm Delete'}
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => setDeleteTeacherConfirmId(null)}
                            className="bb-btn-secondary min-h-[40px] px-3 text-xs"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}

                    {editingTeacherEmailId === acc.accountId && (
                      <div className="flex flex-col sm:flex-row gap-2 pt-2 border-t" style={{borderColor: 'var(--border-subtle)'}}>
                        <input
                          type="email"
                          value={editingTeacherEmailDraft}
                          onChange={(e) => setEditingTeacherEmailDraft(e.target.value.toLowerCase())}
                          placeholder="name@gmail.com"
                          className="bb-input text-[16px] flex-1"
                          aria-label="New Teacher Recovery Gmail"
                          autoCapitalize="none"
                          spellCheck={false}
                        />
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={async () => {
                            setAccountBusyId(acc.accountId);
                            try {
                              const res = await updateAccountRecoveryEmail(
                                acc.accountId,
                                editingTeacherEmailDraft,
                              );
                              setLifecycleFeedback(res);
                              if (res.ok) {
                                if (isOnline && isWorkerCloudEnabled) {
                                  void pushCredentialsNow();
                                }
                                setEditingTeacherEmailId(null);
                                setEditingTeacherEmailDraft('');
                              }
                            } finally {
                              setAccountBusyId(null);
                            }
                          }}
                          className="bb-btn-primary min-h-[44px] px-4 text-xs"
                        >
                          Save Gmail
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingTeacherEmailId(null);
                            setEditingTeacherEmailDraft('');
                          }}
                          className="bb-btn-secondary min-h-[44px] px-3 text-xs"
                        >
                          Cancel
                        </button>
                      </div>
                    )}

                    {isResetting && (
                      <div className="flex flex-col sm:flex-row gap-2 pt-2 border-t" style={{borderColor: 'var(--border-subtle)'}}>
                        <div className="flex-1 min-w-0">
                          <PasswordInputRow
                            id={`inline-reset-${acc.accountId}`}
                            value={inlineResetPwd}
                            onChange={setInlineResetPwd}
                            show={showInlineResetPwd}
                            onToggleShow={() => setShowInlineResetPwd((p) => !p)}
                            onBlurReset={hideAllSensitive}
                            placeholder="e.g., New password (min 8)"
                            minLength={8}
                          />
                        </div>
                        <button
                          type="button"
                          disabled={isBusy || inlineResetPwd.trim().length < 8}
                          onClick={async () => {
                            hideAllSensitive();
                            setLifecycleFeedback(null);
                            setAccountBusyId(acc.accountId);
                            try {
                              const res = await adminResetAccountPassword({
                                accountId: acc.accountId,
                                newPassword: inlineResetPwd,
                              });
                              setLifecycleFeedback(res);
                              if (res.ok) {
                                setInlineResetId(null);
                                setInlineResetPwd('');
                              }
                            } finally {
                              setAccountBusyId(null);
                            }
                          }}
                          className="bb-btn-primary min-h-[44px] px-4 text-xs disabled:opacity-60"
                        >
                          Save New Password
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </form>

      {/* 5. Student Portal Passwords (Read-Only Self-Tracking) */}
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          hideAllSensitive();
          setSFeedback(null);
          if (!sTargetId) {
            setSFeedback({ok: false, message: 'Select a student first.'});
            return;
          }
          if (sPwd.length < 8) {
            setSFeedback({ok: false, message: 'Student portal password must be at least 8 characters.'});
            return;
          }
          setSBusy(true);
          try {
            const res = await upsertStudentPortalCredential(sTargetId, sPwd);
            setSFeedback({ok: res.ok, message: res.message});
            if (res.ok) {
              setSPwd('');
              setSTargetId('');
            }
          } finally {
            setSBusy(false);
          }
        }}
        className="rounded-2xl border p-4 space-y-3"
        style={{
          borderColor: 'var(--border-subtle)',
          backgroundColor: 'var(--surface-card)',
        }}
        autoComplete="off"
      >
        <div className="space-y-0.5">
          <h4 className="text-sm font-bold flex items-center gap-2">
            <KeyRound className="w-4 h-4 shrink-0" style={{color: 'var(--brand-accent)'}} />
            <span>Student Portal Passwords (Read-Only Tracking)</span>
          </h4>
          <p className="text-xs" style={{color: 'var(--text-secondary)'}}>
            Issue or reset a salted password for a single student ID so they can check only their own marks, status, and ID card.
          </p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          <select
            value={sTargetId}
            aria-label="Select Student"
            onChange={(e) => setSTargetId(e.target.value)}
            className="bb-input text-[16px]"
            style={selectThemeStyle}
          >
            <option value="" style={optionThemeStyle}>
              Select Student (ENR-...)
            </option>
            {snapshot.students
              .filter((s) => !s.deletedAt)
              .sort((a, b) => a.fullName.localeCompare(b.fullName))
              .map((s) => (
                <option key={s.id} value={s.id} style={optionThemeStyle}>
                  {s.fullName} ({s.id})
                </option>
              ))}
          </select>
          <PasswordInputRow
            id="student-portal-new-pwd"
            value={sPwd}
            onChange={setSPwd}
            show={showSPwd}
            onToggleShow={() => setShowSPwd((p) => !p)}
            onBlurReset={hideAllSensitive}
            placeholder="e.g., Set portal password"
            minLength={8}
            required
          />
          <button
            type="submit"
            disabled={sBusy}
            className="bb-btn-primary min-h-[44px] text-xs disabled:opacity-60"
          >
            {sBusy ? 'Saving...' : 'Save Student Password'}
          </button>
        </div>
        {sFeedback && (
          <div
            role="status"
            className="px-3 py-2 rounded-xl border text-xs font-medium"
            style={
              sFeedback.ok
                ? {
                    backgroundColor: 'var(--status-success-bg)',
                    color: 'var(--status-success-text)',
                    borderColor: 'var(--status-success-border)',
                  }
                : {
                    backgroundColor: 'var(--status-danger-bg)',
                    color: 'var(--status-danger-text)',
                    borderColor: 'var(--status-danger-border)',
                  }
            }
          >
            {sFeedback.message}
          </div>
        )}
        {studentAccounts.length > 0 && (
          <div className="pt-2 border-t space-y-2" style={{borderColor: 'var(--border-subtle)'}}>
            <div className="text-xs font-bold" style={{color: 'var(--text-secondary)'}}>
              Active Student Portal Logins ({studentAccounts.length})
            </div>
            <div className="space-y-2">
              {studentAccounts.map((acc) => {
                const isBusy = accountBusyId === acc.accountId;
                return (
                  <div
                    key={acc.accountId}
                    className="rounded-xl border px-3 py-2.5 space-y-2"
                    style={{
                      backgroundColor: 'var(--surface-elevated)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-sm font-semibold truncate">{acc.displayName}</div>
                        <div className="text-xs tabular-data" style={{color: 'var(--text-secondary)'}}>
                          {acc.studentId || acc.username} • {acc.disabled ? 'Disabled' : 'Active'}
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={async () => {
                            setAccountBusyId(acc.accountId);
                            try {
                              const res = await toggleAccountDisabled(acc.accountId, !acc.disabled);
                              setSFeedback(res);
                            } finally {
                              setAccountBusyId(null);
                            }
                          }}
                          className="bb-btn-secondary min-h-[44px] px-3 text-xs"
                        >
                          {acc.disabled ? 'Enable' : 'Disable'}
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            setSFeedback(null);
                            setDeleteStudentConfirmId(
                              deleteStudentConfirmId === acc.accountId ? null : acc.accountId,
                            );
                          }}
                          className="bb-btn-secondary min-h-[44px] px-3 text-xs inline-flex items-center gap-1.5"
                          style={{
                            color: 'var(--status-danger-text)',
                            borderColor: 'var(--status-danger-border)',
                          }}
                        >
                          <Trash2 className="w-3.5 h-3.5 shrink-0" />
                          <span>Delete Account</span>
                        </button>
                      </div>
                    </div>
                    {deleteStudentConfirmId === acc.accountId && (
                      <div
                        role="alertdialog"
                        aria-label={`Confirm delete Student account ${acc.username}`}
                        className="rounded-xl border p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
                        style={{
                          backgroundColor: 'var(--status-danger-bg)',
                          borderColor: 'var(--status-danger-border)',
                          color: 'var(--status-danger-text)',
                        }}
                      >
                        <p className="text-xs font-medium">
                          Delete login for <strong>{acc.displayName}</strong> ({acc.studentId || acc.username})? Student marks and historical transcripts are safely preserved.
                        </p>
                        <div className="flex gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={async () => {
                              setAccountBusyId(acc.accountId);
                              try {
                                const res = await deleteCredentialAccount(acc.accountId);
                                setSFeedback(res);
                                if (res.ok) setDeleteStudentConfirmId(null);
                              } finally {
                                setAccountBusyId(null);
                              }
                            }}
                            className="min-h-[40px] px-3 rounded-lg text-xs font-bold border"
                            style={{
                              backgroundColor: 'var(--status-danger-text)',
                              color: '#FFFFFF',
                              borderColor: 'var(--status-danger-text)',
                            }}
                          >
                            {isBusy ? 'Deleting...' : 'Confirm Delete'}
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => setDeleteStudentConfirmId(null)}
                            className="bb-btn-secondary min-h-[40px] px-3 text-xs"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </form>

      {/* Searchable Teacher & Student Portal Accounts Directory */}
      {isAdmin && (
        <div
          className="rounded-2xl border p-4 sm:p-5 space-y-3"
          style={{
            backgroundColor: 'var(--surface-card)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <h4 className="text-sm font-bold" style={{color: 'var(--text-primary)'}}>
                Teacher &amp; Student Portal Accounts ({filteredPortalAccounts.length})
              </h4>
              <p className="text-xs" style={{color: 'var(--text-secondary)'}}>
                Search by name, username, or ENR / Teacher ID to revoke login access without erasing marks or transcripts.
              </p>
            </div>
          </div>

          <div className="relative flex items-center">
            <Search
              className="w-4 h-4 absolute left-3 pointer-events-none"
              style={{color: 'var(--text-muted)'}}
              aria-hidden="true"
            />
            <input
              type="search"
              value={portalSearchQuery}
              onChange={(e) => setPortalSearchQuery(e.target.value)}
              placeholder="Search name, username, or ENR ID..."
              aria-label="Search teacher and student portal accounts"
              className="bb-input w-full pl-9 text-sm"
            />
          </div>

          {portalDirFeedback && (
            <div
              role="status"
              className="px-3 py-2 rounded-xl border text-xs font-medium"
              style={
                portalDirFeedback.ok
                  ? {
                      backgroundColor: 'var(--status-success-bg)',
                      color: 'var(--status-success-text)',
                      borderColor: 'var(--status-success-border)',
                    }
                  : {
                      backgroundColor: 'var(--status-danger-bg)',
                      color: 'var(--status-danger-text)',
                      borderColor: 'var(--status-danger-border)',
                    }
              }
            >
              {portalDirFeedback.message}
            </div>
          )}

          {filteredPortalAccounts.length === 0 ? (
            <p className="text-xs py-2" style={{color: 'var(--text-muted)'}}>
              No matching Teacher or Student portal accounts found.
            </p>
          ) : (
            <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
              {filteredPortalAccounts.map((acc) => {
                const isBusy = accountBusyId === acc.accountId;
                return (
                  <div
                    key={`portal-${acc.accountId}`}
                    className="rounded-xl border p-3 space-y-2"
                    style={{
                      backgroundColor: 'var(--surface-elevated)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold truncate" style={{color: 'var(--text-primary)'}}>
                            {acc.displayName}
                          </span>
                          <span
                            className="px-2 py-0.5 rounded-md text-[11px] font-bold border"
                            style={{
                              backgroundColor: 'var(--brand-soft)',
                              color: 'var(--brand-primary)',
                              borderColor: 'var(--border-strong)',
                            }}
                          >
                            {acc.role}
                          </span>
                          <span
                            className="px-2 py-0.5 rounded-md text-[11px] font-bold border"
                            style={
                              acc.disabled
                                ? {
                                    backgroundColor: 'var(--status-danger-bg)',
                                    color: 'var(--status-danger-text)',
                                    borderColor: 'var(--status-danger-border)',
                                  }
                                : {
                                    backgroundColor: 'var(--status-success-bg)',
                                    color: 'var(--status-success-text)',
                                    borderColor: 'var(--status-success-border)',
                                  }
                            }
                          >
                            {acc.disabled ? 'Disabled' : 'Active'}
                          </span>
                        </div>
                        <div className="text-xs tabular-data truncate" style={{color: 'var(--text-secondary)'}}>
                          @{acc.username}
                          {acc.studentId ? ` • ${acc.studentId}` : ''}
                          {acc.teacherId ? ` • ${acc.teacherId}` : ''}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          setPortalDirFeedback(null);
                          setDeletePortalConfirmId(
                            deletePortalConfirmId === acc.accountId ? null : acc.accountId,
                          );
                        }}
                        className="bb-btn-secondary min-h-[40px] px-3 text-xs inline-flex items-center gap-1.5 shrink-0"
                        style={{
                          color: 'var(--status-danger-text)',
                          borderColor: 'var(--status-danger-border)',
                        }}
                      >
                        <Trash2 className="w-3.5 h-3.5 shrink-0" />
                        <span>Delete Account</span>
                      </button>
                    </div>
                    {deletePortalConfirmId === acc.accountId && (
                      <div
                        role="alertdialog"
                        aria-label={`Confirm delete portal account ${acc.username}`}
                        className="rounded-xl border p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
                        style={{
                          backgroundColor: 'var(--status-danger-bg)',
                          borderColor: 'var(--status-danger-border)',
                          color: 'var(--status-danger-text)',
                        }}
                      >
                        <p className="text-xs font-medium">
                          Permanently delete {acc.role} login <strong>{acc.displayName}</strong> (@{acc.username})? Active sessions end immediately, while student transcripts and marks remain intact.
                        </p>
                        <div className="flex gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={async () => {
                              setAccountBusyId(acc.accountId);
                              try {
                                const res = await deleteCredentialAccount(acc.accountId);
                                setPortalDirFeedback(res);
                                if (res.ok) setDeletePortalConfirmId(null);
                              } finally {
                                setAccountBusyId(null);
                              }
                            }}
                            className="min-h-[40px] px-3 rounded-lg text-xs font-bold border"
                            style={{
                              backgroundColor: 'var(--status-danger-text)',
                              color: '#FFFFFF',
                              borderColor: 'var(--status-danger-text)',
                            }}
                          >
                            {isBusy ? 'Deleting...' : 'Confirm Delete'}
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => setDeletePortalConfirmId(null)}
                            className="bb-btn-secondary min-h-[40px] px-3 text-xs"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
