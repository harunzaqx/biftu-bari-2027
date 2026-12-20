import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Calendar,
  Cloud,
  CloudDownload,
  Eye,
  EyeOff,
  FileBadge2,
  GraduationCap,
  KeyRound,
  Loader2,
  Lock,
  RefreshCw,
  ShieldCheck,
  Upload,
  User,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {useSchool} from '../context/SchoolContext';
import {
  checkPublicAdminBootstrapStatus,
  normalizeEndpoint,
} from '../services/syncEngine';
import type {CloudSyncConfig} from '../types/school';
import {
  DEFAULT_CLOUDFLARE_SYNC_URL,
  hasBuildTimeSyncKey,
  resolveCloudflareSyncUrl,
  saveCloudSyncMirror,
  stripTrailingSlash,
} from '../utils/cloudSyncConfig';
import {
  decryptCredentialBundle,
  type EncryptedCredentialBundle,
} from '../utils/crypto';
import {
  formatDualDateWithWeekday,
  msUntilNextLocalMidnight,
} from '../utils/ethiopianDate';
import {getEffectiveSchoolLogo} from '../utils/schoolLogo';

/**
 * Institutional Sign-In portal for Biftu Bari Secondary School.
 * Preserves 100% of existing PBKDF2 auth, recovery, credential refresh,
 * RBAC, auto-lock restoration, and ?verify=1 pre-mount isolation.
 * Zero external image/CDN requests — uses inline SVG guilloche geometry only.
 */
export const SignInPage: React.FC = () => {
  const {
    isHydrated,
    hasLocalAdmin,
    settings,
    isOnline,
    signIn,
    recoverPassword,
    pullCredentialsNow,
    createOneTimeBootstrapAdmin,
    updateSettings,
    importCredentialsList,
    remoteAuthNotice,
    clearRemoteAuthNotice,
    isDeviceBanned,
    deviceBanReason,
    lastSyncMessage,
    isSyncing,
  } = useSchool();

  const [mode, setMode] = useState<'signin' | 'forgot'>('signin');
  const [recoveryPath, setRecoveryPath] = useState<'pin' | 'cloud' | 'bundle'>('pin');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Forgot / Restore password state
  const [recoveryCode, setRecoveryCode] = useState('');
  const [showRecoveryCode, setShowRecoveryCode] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [showConfirmNewPassword, setShowConfirmNewPassword] = useState(false);
  const [signOutOthersOnRecover, setSignOutOthersOnRecover] = useState(true);
  const [bundlePassphrase, setBundlePassphrase] = useState('');
  const [showBundlePassphrase, setShowBundlePassphrase] = useState(false);

  // Calm inline cloud connect setup on unconfigured fresh browsers
  const hasSyncKey =
    Boolean(settings.cloudSync.publicKey?.trim()) || hasBuildTimeSyncKey();
  const isCloudReady = Boolean(
    settings.cloudSync.enabled &&
      settings.cloudSync.provider === 'cloudflare-worker' &&
      normalizeEndpoint(settings.cloudSync.endpointUrl) &&
      hasSyncKey,
  );
  const [showCloudConnect, setShowCloudConnect] = useState(false);
  const [cloudUrlInput, setCloudUrlInput] = useState(() =>
    stripTrailingSlash(
      settings.cloudSync.endpointUrl ||
        resolveCloudflareSyncUrl() ||
        DEFAULT_CLOUDFLARE_SYNC_URL,
    ),
  );
  const [cloudKeyInput, setCloudKeyInput] = useState('');
  const [showCloudKeyInput, setShowCloudKeyInput] = useState(false);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // Strict one-time Admin bootstrap state (fail-closed: null/false until BOTH local & D1 confirm zero Admins)
  const [remoteNeedsBootstrap, setRemoteNeedsBootstrap] = useState<boolean | null>(null);
  const [bootstrapEmail, setBootstrapEmail] = useState('');
  const [bootstrapPassword, setBootstrapPassword] = useState('');
  const [showBootstrapPassword, setShowBootstrapPassword] = useState(false);
  const [bootstrapConfirm, setBootstrapConfirm] = useState('');
  const [showBootstrapConfirm, setShowBootstrapConfirm] = useState(false);
  const [bootstrapSyncKey, setBootstrapSyncKey] = useState('');
  const [showBootstrapSyncKey, setShowBootstrapSyncKey] = useState(false);

  const showBootstrapAdminCard = Boolean(
    isHydrated && !hasLocalAdmin && isOnline && remoteNeedsBootstrap === true,
  );

  useEffect(() => {
    if (!isHydrated || hasLocalAdmin || !isOnline || !navigator.onLine) {
      setRemoteNeedsBootstrap(false);
      return;
    }
    const endpoint = normalizeEndpoint(
      settings.cloudSync.endpointUrl ||
        resolveCloudflareSyncUrl() ||
        DEFAULT_CLOUDFLARE_SYNC_URL,
    );
    if (!endpoint) {
      setRemoteNeedsBootstrap(false);
      return;
    }
    let cancelled = false;
    setRemoteNeedsBootstrap(null);
    void checkPublicAdminBootstrapStatus(endpoint, 4000).then((res) => {
      if (cancelled) return;
      setRemoteNeedsBootstrap(res.ok && res.needsAdminBootstrap === true);
    });
    return () => {
      cancelled = true;
    };
  }, [isHydrated, hasLocalAdmin, isOnline, settings.cloudSync.endpointUrl]);

  // Auto-advancing live date synchronized at local midnight + wake/focus events
  const [now, setNow] = useState<Date>(() => new Date());

  const syncClock = useCallback(() => {
    setNow(new Date());
  }, []);

  useEffect(() => {
    let timerId: number | undefined;

    const scheduleNextMidnight = () => {
      const delay = msUntilNextLocalMidnight(new Date());
      timerId = window.setTimeout(() => {
        syncClock();
        scheduleNextMidnight();
      }, delay);
    };

    scheduleNextMidnight();

    const handleWake = () => {
      if (document.visibilityState !== 'hidden') {
        syncClock();
        if (timerId !== undefined) window.clearTimeout(timerId);
        scheduleNextMidnight();
      }
    };

    window.addEventListener('focus', handleWake);
    window.addEventListener('pageshow', handleWake);
    document.addEventListener('visibilitychange', handleWake);

    return () => {
      if (timerId !== undefined) window.clearTimeout(timerId);
      window.removeEventListener('focus', handleWake);
      window.removeEventListener('pageshow', handleWake);
      document.removeEventListener('visibilitychange', handleWake);
    };
  }, [syncClock]);

  const hideAllSensitive = useCallback(() => {
    setShowPassword(false);
    setShowRecoveryCode(false);
    setShowNewPassword(false);
    setShowConfirmNewPassword(false);
    setShowBundlePassphrase(false);
    setShowCloudKeyInput(false);
    setShowBootstrapPassword(false);
    setShowBootstrapConfirm(false);
    setShowBootstrapSyncKey(false);
  }, []);

  // Strictly reset password visibility on blur, tab hide, and unmount
  useEffect(() => {
    window.addEventListener('blur', hideAllSensitive);
    document.addEventListener('visibilitychange', hideAllSensitive);
    return () => {
      window.removeEventListener('blur', hideAllSensitive);
      document.removeEventListener('visibilitychange', hideAllSensitive);
      hideAllSensitive();
    };
  }, [hideAllSensitive]);

  const liveDate = useMemo(() => formatDualDateWithWeekday(now), [now]);

  const handleSignInSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    hideAllSensitive();
    clearRemoteAuthNotice();
    setError('');
    setSuccess('');
    setBusy(true);
    try {
      const result = await signIn(username, password);
      if (!result.ok) {
        setError(result.message);
      } else {
        setPassword('');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleBootstrapAdminSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    hideAllSensitive();
    setError('');
    setSuccess('');

    const submittedEmail = bootstrapEmail.trim().toLowerCase();
    const submittedPassword = bootstrapPassword;
    const submittedConfirm = bootstrapConfirm;
    const submittedSyncKey = bootstrapSyncKey.trim();

    // Immediately clear secret fields from React state
    setBootstrapPassword('');
    setBootstrapConfirm('');
    setBootstrapSyncKey('');

    if (submittedPassword !== submittedConfirm) {
      setError('New password and confirmation do not match.');
      return;
    }

    setBusy(true);
    try {
      const result = await createOneTimeBootstrapAdmin({
        username: submittedEmail,
        password: submittedPassword,
        cloudKeyOverride: submittedSyncKey || undefined,
      });
      if (!result.ok) {
        setError(result.message);
        if (result.alreadyExists) {
          setRemoteNeedsBootstrap(false);
        }
      } else {
        setRemoteNeedsBootstrap(false);
        setUsername(submittedEmail);
        setBootstrapEmail('');
        setMode('signin');
        setSuccess(result.message);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRecoverSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    hideAllSensitive();
    setError('');
    setSuccess('');
    if (newPassword !== confirmNewPassword) {
      setError('New password and confirmation do not match.');
      return;
    }
    setBusy(true);
    try {
      const result = await recoverPassword(
        username,
        recoveryCode,
        newPassword,
        signOutOthersOnRecover,
      );
      if (!result.ok) {
        setError(result.message);
      } else {
        setSuccess(result.message);
        setRecoveryCode('');
        setNewPassword('');
        setConfirmNewPassword('');
        setPassword('');
        setMode('signin');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleCloudCredentialRestore = async () => {
    hideAllSensitive();
    setError('');
    setSuccess('');
    if (!isCloudReady) {
      setShowCloudConnect(true);
      return;
    }
    setBusy(true);
    try {
      const res = await pullCredentialsNow();
      if (!res.ok) {
        if (res.message.toLowerCase().includes('not configured')) {
          setShowCloudConnect(true);
        } else {
          setError('Unable to refresh credentials right now.');
        }
      } else if (res.count === 0) {
        setError('No credential verifiers were found in the cloud database.');
      } else {
        setSuccess(`Restored ${res.count} account credential verifier(s) from Cloud. Sign in now.`);
        setMode('signin');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleInlineCloudConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    hideAllSensitive();
    setError('');
    setSuccess('');
    const cleanUrl = normalizeEndpoint(cloudUrlInput || DEFAULT_CLOUDFLARE_SYNC_URL);
    const cleanKey = cloudKeyInput.trim();
    if (!cleanUrl || !cleanKey) {
      setError('Enter both the Cloudflare Worker URL and school sync key to connect.');
      return;
    }
    const nextCfg: CloudSyncConfig = {
      ...settings.cloudSync,
      provider: 'cloudflare-worker',
      endpointUrl: cleanUrl,
      publicKey: cleanKey,
      enabled: true,
      configuredByUser: true,
    };
    setBusy(true);
    try {
      saveCloudSyncMirror(nextCfg);
      updateSettings({cloudSync: nextCfg});
      const res = await pullCredentialsNow(nextCfg);
      if (!res.ok) {
        setError(res.message);
      } else {
        setCloudKeyInput('');
        setShowCloudConnect(false);
        setSuccess(
          res.count > 0
            ? `Cloud connected & restored ${res.count} account verifier(s). Sign in now.`
            : 'Cloud sync connected. Sign in to load school records.',
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const visibleSyncNotice = useMemo(() => {
    if (!lastSyncMessage) return '';
    const lower = lastSyncMessage.toLowerCase();
    if (
      lower.includes('x-school-sync-key') ||
      lower.includes('not configured') ||
      lower.includes('enter x-school-sync-key')
    ) {
      return '';
    }
    return lastSyncMessage;
  }, [lastSyncMessage]);

  const handleBundleFileRestore = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    hideAllSensitive();
    setError('');
    setSuccess('');
    if (bundlePassphrase.length < 6) {
      setError('Enter the bundle encryption passphrase (6+ chars) before choosing a file.');
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      setBusy(true);
      try {
        const parsed = JSON.parse(String(reader.result)) as EncryptedCredentialBundle;
        const creds = await decryptCredentialBundle(parsed, bundlePassphrase);
        await importCredentialsList(creds);
        setBundlePassphrase('');
        setSuccess(`Restored ${creds.length} encrypted account credential(s). Sign in now.`);
        setMode('signin');
      } catch {
        setError('Failed to decrypt credential bundle. Check file and passphrase.');
      } finally {
        setBusy(false);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const capabilityChips = [
    {icon: GraduationCap, label: 'Grades 9–12 Academic Portal'},
    {icon: ShieldCheck, label: 'Offline-First IndexedDB'},
    {icon: FileBadge2, label: 'Verified ID & Transcripts'},
  ];

  return (
    <main
      className="min-h-[100dvh] w-full flex items-center justify-center overflow-x-clip"
      style={{
        background: 'var(--app-canvas)',
        paddingTop: 'max(1rem, env(safe-area-inset-top))',
        paddingBottom: 'max(1rem, env(safe-area-inset-bottom))',
        paddingLeft: 'max(1rem, env(safe-area-inset-left))',
        paddingRight: 'max(1rem, env(safe-area-inset-right))',
      }}
    >
      <div className="w-full max-w-[1160px] grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-8 items-stretch">
        {/* Compact Mobile / Tablet Emblem Header (< 1024px) directly above Sign-In card */}
        <header className="lg:hidden order-1 flex flex-col items-center text-center px-2 pt-1 pb-1">
          <div className="w-[72px] h-[72px] rounded-full p-[3px] bg-[#D99B26] shadow-md mb-3">
            <img
              src={getEffectiveSchoolLogo(settings)}
              alt="Biftu Bari Secondary School Crest"
              className="w-full h-full rounded-full object-cover bg-white"
            />
          </div>
          <p
            className="text-[11px] font-semibold uppercase tracking-[0.14em]"
            style={{color: 'var(--text-secondary)'}}
          >
            Oromia Education Bureau • West Arsi Zone
          </p>
          <h1
            className="mt-1 font-bold tracking-tight"
            style={{
              color: 'var(--brand-primary)',
              fontSize: 'clamp(1.35rem, 4.8vw, 1.85rem)',
              lineHeight: 1.2,
            }}
          >
            Biftu Bari Secondary School
          </h1>
          <p className="text-xs mt-0.5 font-medium" style={{color: 'var(--text-secondary)'}}>
            M.B. Sad. 2ffaa Biiftuu Barii • Kore Woreda
          </p>
          <div
            className="mt-3 inline-flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5 px-3 py-1.5 rounded-lg border text-xs font-medium tabular-data max-w-full"
            style={{
              backgroundColor: 'var(--surface-card)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--brand-primary)',
            }}
            aria-live="polite"
          >
            <Calendar className="w-3.5 h-3.5 shrink-0 text-[#D99B26]" aria-hidden="true" />
            <span>{liveDate.weekday}</span>
            <span className="opacity-45" aria-hidden="true">•</span>
            <span>{liveDate.ecDate}</span>
            <span className="opacity-45 hidden sm:inline" aria-hidden="true">/</span>
            <span className="hidden sm:inline">{liveDate.gcDate}</span>
          </div>
        </header>

        {/* Left Institutional Showcase — Desktop (>= 1024px) */}
        <section
          className="order-3 lg:order-1 lg:col-span-7 relative rounded-2xl overflow-hidden text-white flex flex-col justify-between p-6 sm:p-8 lg:p-10 shadow-xl"
          style={{
            background:
              'linear-gradient(145deg, #0B2545 0%, #0B3B8C 54%, #1D4ED8 100%)',
          }}
          aria-label="Biftu Bari Secondary School Institutional Overview"
        >
          {/* Subtle inline SVG guilloche grid texture (zero external images/CDNs) */}
          <svg
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 w-full h-full opacity-[0.07]"
            xmlns="http://www.w3.org/2000/svg"
            preserveAspectRatio="none"
          >
            <defs>
              <pattern
                id="bb-guilloche"
                width="64"
                height="64"
                patternUnits="userSpaceOnUse"
              >
                <path
                  d="M0 32 C16 8, 48 56, 64 32 M0 0 C16 24, 48 40, 64 64 M0 64 C16 40, 48 24, 64 0"
                  fill="none"
                  stroke="#FFFFFF"
                  strokeWidth="1"
                />
                <circle
                  cx="32"
                  cy="32"
                  r="14"
                  fill="none"
                  stroke="#D99B26"
                  strokeWidth="0.75"
                />
              </pattern>
            </defs>
            <rect width="100%" height="100%" fill="url(#bb-guilloche)" />
          </svg>

          {/* Subtle top gold institutional hairline */}
          <div
            aria-hidden="true"
            className="absolute top-0 left-0 right-0 h-[3px]"
            style={{
              background:
                'linear-gradient(90deg, #D99B26 0%, #F2C96B 50%, #D99B26 100%)',
            }}
          />

          <div className="relative z-10 space-y-6">
            {/* Desktop emblem + bureau overline */}
            <div className="flex flex-col sm:flex-row sm:items-center gap-4 lg:gap-5">
              <div className="w-[76px] h-[76px] lg:w-[88px] lg:h-[88px] rounded-full p-[3px] bg-[#D99B26] shadow-lg shrink-0">
                <img
                  src={getEffectiveSchoolLogo(settings)}
                  alt="Biftu Bari Secondary School Crest"
                  className="w-full h-full rounded-full object-cover bg-white"
                />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#F2C96B]">
                  Oromia Education Bureau • West Arsi Zone
                </p>
                <h1
                  className="mt-1.5 font-bold tracking-tight text-white"
                  style={{
                    fontSize: 'clamp(1.75rem, 2.8vw, 2.5rem)',
                    lineHeight: 1.14,
                    textWrap: 'balance',
                  }}
                >
                  Biftu Bari Secondary School
                </h1>
                <p className="mt-1.5 text-sm sm:text-[15px] text-blue-100/95 font-medium">
                  M.B. Sad. 2ffaa Biiftuu Barii • Kore Woreda
                </p>
              </div>
            </div>

            {/* Live auto-advancing weekday + dual E.C. / G.C. pill */}
            <div
              className="inline-flex flex-wrap items-center gap-x-2.5 gap-y-1 px-4 py-2.5 rounded-xl border border-white/20 bg-white/10 backdrop-blur-[2px] text-xs sm:text-sm font-medium text-white tabular-data max-w-full"
              aria-live="polite"
            >
              <Calendar className="w-4 h-4 shrink-0 text-[#F2C96B]" aria-hidden="true" />
              <span className="font-semibold text-[#FDE68A]">{liveDate.weekday}</span>
              <span className="text-white/40" aria-hidden="true">•</span>
              <span>{liveDate.dualDate}</span>
            </div>

            <p className="text-sm sm:text-[15px] leading-relaxed text-blue-100/90 max-w-xl">
              Authoritative academic records portal uniting student enrollment, gradebooks,
              subject attendance, timetables, official transcripts, and QR-verified identity
              cards for Grades 9–12.
            </p>
          </div>

          {/* 3 non-sensitive capability chips */}
          <div className="relative z-10 mt-8 pt-6 border-t border-white/15">
            <div className="flex flex-wrap gap-2.5">
              {capabilityChips.map(({icon: Icon, label}) => (
                <div
                  key={label}
                  className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-white/20 bg-[#0B2545]/50 text-xs font-semibold text-blue-50"
                >
                  <Icon className="w-3.5 h-3.5 shrink-0 text-[#F2C96B]" aria-hidden="true" />
                  <span>{label}</span>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Right Sign-In Panel — First after mobile header (< 1024px) */}
        <section
          className="order-2 lg:col-span-5 flex items-center justify-center"
          aria-label="Sign in to Biftu Bari Secondary School"
        >
          <div
            className="w-full max-w-[460px] rounded-2xl overflow-hidden border"
            style={{
              backgroundColor: 'var(--surface-card)',
              borderColor: 'var(--border-subtle)',
              boxShadow: 'var(--shadow-elevated)',
            }}
          >
            {/* Crisp 2px #0B3B8C top accent rule with thin #D99B26 gold hairline */}
            <div className="h-[2px] w-full bg-[#0B3B8C]" aria-hidden="true" />
            <div className="h-[1px] w-full bg-[#D99B26]/85" aria-hidden="true" />

            <div className="p-6 sm:p-8">
              {showBootstrapAdminCard ? (
                <div>
                  <div className="mb-5">
                    <h2
                      className="text-xl sm:text-[22px] font-bold tracking-tight"
                      style={{color: 'var(--text-primary)'}}
                    >
                      Set Admin Email &amp; Password
                    </h2>
                    <p className="text-sm mt-1" style={{color: 'var(--text-secondary)'}}>
                      One-time setup because no Admin account exists locally or in the cloud yet.
                      This card disappears permanently once saved.
                    </p>
                  </div>

                  {error && (
                    <div
                      role="alert"
                      className="bb-view-enter mb-4 px-3.5 py-2.5 rounded-xl border text-sm font-medium"
                      style={{
                        backgroundColor: 'var(--status-danger-bg)',
                        color: 'var(--status-danger-text)',
                        borderColor: 'var(--status-danger-border)',
                        animationDuration: '200ms',
                      }}
                    >
                      {error}
                    </div>
                  )}

                  <form
                    onSubmit={handleBootstrapAdminSubmit}
                    className="space-y-4"
                    autoComplete="off"
                  >
                    <div>
                      <label
                        htmlFor="bootstrap-admin-email"
                        className="block text-sm font-medium mb-1.5"
                        style={{color: 'var(--text-primary)'}}
                      >
                        Admin Email or Username
                      </label>
                      <div
                        className="flex items-center gap-2.5 min-h-[48px] w-full rounded-lg border px-3 transition-colors focus-within:ring-2 focus-within:ring-[var(--ring-focus)] focus-within:border-[var(--brand-accent)]"
                        style={{
                          backgroundColor: 'var(--surface-elevated)',
                          borderColor: 'var(--border-strong)',
                        }}
                      >
                        <User
                          className="w-4 h-4 shrink-0 pointer-events-none"
                          style={{color: 'var(--text-secondary)'}}
                          aria-hidden="true"
                        />
                        <input
                          id="bootstrap-admin-email"
                          name="bootstrapAdminEmail"
                          type="text"
                          value={bootstrapEmail}
                          onChange={(e) => setBootstrapEmail(e.target.value)}
                          onBlur={hideAllSensitive}
                          className="flex-1 min-w-0 w-full bg-transparent border-0 outline-none p-0 text-[16px] font-medium not-italic leading-normal text-[var(--text-primary)] placeholder:italic placeholder:font-normal"
                          placeholder="e.g., admin@biftubari.edu.et"
                          autoComplete="username"
                          autoCapitalize="none"
                          autoCorrect="off"
                          spellCheck={false}
                          required
                        />
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="bootstrap-admin-password"
                        className="block text-sm font-medium mb-1.5"
                        style={{color: 'var(--text-primary)'}}
                      >
                        New Admin Password
                      </label>
                      <div
                        className="relative flex items-center min-h-[48px] w-full rounded-lg border transition-colors focus-within:ring-2 focus-within:ring-[var(--ring-focus)] focus-within:border-[var(--brand-accent)]"
                        style={{
                          backgroundColor: 'var(--surface-elevated)',
                          borderColor: 'var(--border-strong)',
                        }}
                      >
                        <Lock
                          className="w-4 h-4 shrink-0 pointer-events-none absolute left-3"
                          style={{color: 'var(--text-secondary)'}}
                          aria-hidden="true"
                        />
                        <input
                          id="bootstrap-admin-password"
                          name="bootstrapAdminPassword"
                          type={showBootstrapPassword ? 'text' : 'password'}
                          value={bootstrapPassword}
                          onChange={(e) => setBootstrapPassword(e.target.value)}
                          onBlur={hideAllSensitive}
                          className="w-full min-h-[46px] bg-transparent border-0 outline-none pl-9 pr-12 text-[16px] font-medium not-italic leading-normal text-[var(--text-primary)]"
                          placeholder="At least 8 characters"
                          autoComplete="new-password"
                          minLength={8}
                          required
                        />
                        <button
                          type="button"
                          onClick={() => setShowBootstrapPassword((prev) => !prev)}
                          aria-label={
                            showBootstrapPassword ? 'Hide password' : 'Show password'
                          }
                          aria-pressed={showBootstrapPassword}
                          className="absolute right-0.5 top-1/2 -translate-y-1/2 h-[44px] w-[44px] inline-flex items-center justify-center rounded-md hover:bg-[var(--brand-soft)] transition-colors"
                          style={{color: 'var(--text-secondary)'}}
                        >
                          {showBootstrapPassword ? (
                            <EyeOff className="w-[18px] h-[18px]" aria-hidden="true" />
                          ) : (
                            <Eye className="w-[18px] h-[18px]" aria-hidden="true" />
                          )}
                        </button>
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="bootstrap-admin-confirm"
                        className="block text-sm font-medium mb-1.5"
                        style={{color: 'var(--text-primary)'}}
                      >
                        Confirm Admin Password
                      </label>
                      <div
                        className="relative flex items-center min-h-[48px] w-full rounded-lg border transition-colors focus-within:ring-2 focus-within:ring-[var(--ring-focus)] focus-within:border-[var(--brand-accent)]"
                        style={{
                          backgroundColor: 'var(--surface-elevated)',
                          borderColor: 'var(--border-strong)',
                        }}
                      >
                        <KeyRound
                          className="w-4 h-4 shrink-0 pointer-events-none absolute left-3"
                          style={{color: 'var(--text-secondary)'}}
                          aria-hidden="true"
                        />
                        <input
                          id="bootstrap-admin-confirm"
                          name="bootstrapAdminConfirm"
                          type={showBootstrapConfirm ? 'text' : 'password'}
                          value={bootstrapConfirm}
                          onChange={(e) => setBootstrapConfirm(e.target.value)}
                          onBlur={hideAllSensitive}
                          className="w-full min-h-[46px] bg-transparent border-0 outline-none pl-9 pr-12 text-[16px] font-medium not-italic leading-normal text-[var(--text-primary)]"
                          placeholder="Re-enter password"
                          autoComplete="new-password"
                          minLength={8}
                          required
                        />
                        <button
                          type="button"
                          onClick={() => setShowBootstrapConfirm((prev) => !prev)}
                          aria-label={
                            showBootstrapConfirm
                              ? 'Hide confirm password'
                              : 'Show confirm password'
                          }
                          aria-pressed={showBootstrapConfirm}
                          className="absolute right-0.5 top-1/2 -translate-y-1/2 h-[44px] w-[44px] inline-flex items-center justify-center rounded-md hover:bg-[var(--brand-soft)] transition-colors"
                          style={{color: 'var(--text-secondary)'}}
                        >
                          {showBootstrapConfirm ? (
                            <EyeOff className="w-[18px] h-[18px]" aria-hidden="true" />
                          ) : (
                            <Eye className="w-[18px] h-[18px]" aria-hidden="true" />
                          )}
                        </button>
                      </div>
                    </div>

                    {!hasSyncKey && (
                      <div>
                        <label
                          htmlFor="bootstrap-sync-key"
                          className="block text-sm font-medium mb-1.5"
                          style={{color: 'var(--text-primary)'}}
                        >
                          School Sync Key
                        </label>
                        <div
                          className="relative flex items-center min-h-[48px] w-full rounded-lg border transition-colors focus-within:ring-2 focus-within:ring-[var(--ring-focus)] focus-within:border-[var(--brand-accent)]"
                          style={{
                            backgroundColor: 'var(--surface-elevated)',
                            borderColor: 'var(--border-strong)',
                          }}
                        >
                          <ShieldCheck
                            className="w-4 h-4 shrink-0 pointer-events-none absolute left-3"
                            style={{color: 'var(--text-secondary)'}}
                            aria-hidden="true"
                          />
                          <input
                            id="bootstrap-sync-key"
                            name="bootstrapSyncKey"
                            type={showBootstrapSyncKey ? 'text' : 'password'}
                            value={bootstrapSyncKey}
                            onChange={(e) => setBootstrapSyncKey(e.target.value)}
                            onBlur={hideAllSensitive}
                            className="w-full min-h-[46px] bg-transparent border-0 outline-none pl-9 pr-12 text-[16px] font-medium not-italic leading-normal text-[var(--text-primary)]"
                            placeholder="Required to save to cloud"
                            autoComplete="off"
                            required
                          />
                          <button
                            type="button"
                            onClick={() => setShowBootstrapSyncKey((prev) => !prev)}
                            aria-label={
                              showBootstrapSyncKey ? 'Hide sync key' : 'Show sync key'
                            }
                            aria-pressed={showBootstrapSyncKey}
                            className="absolute right-0.5 top-1/2 -translate-y-1/2 h-[44px] w-[44px] inline-flex items-center justify-center rounded-md hover:bg-[var(--brand-soft)] transition-colors"
                            style={{color: 'var(--text-secondary)'}}
                          >
                            {showBootstrapSyncKey ? (
                              <EyeOff className="w-[18px] h-[18px]" aria-hidden="true" />
                            ) : (
                              <Eye className="w-[18px] h-[18px]" aria-hidden="true" />
                            )}
                          </button>
                        </div>
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={busy || !isOnline}
                      className="w-full min-h-[48px] px-4 rounded-lg font-semibold text-white bg-[#0B3B8C] hover:bg-[#0B2545] active:scale-[0.99] disabled:opacity-60 disabled:cursor-not-allowed transition-[background-color,transform,opacity] duration-200 inline-flex items-center justify-center gap-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring-focus)]"
                    >
                      {busy ? (
                        <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                      ) : (
                        <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                      )}
                      <span>Create Admin Account</span>
                    </button>
                  </form>
                </div>
              ) : (
              <>
              <div className="mb-5">
                <h2
                  className="text-xl sm:text-[22px] font-bold tracking-tight"
                  style={{color: 'var(--text-primary)'}}
                >
                  {mode === 'signin' ? 'Portal Sign In' : 'Restore or Reset Password'}
                </h2>
                <p className="text-sm mt-1" style={{color: 'var(--text-secondary)'}}>
                  {mode === 'signin'
                    ? 'Enter your school username or student ID and password to continue.'
                    : 'Reset with your recovery PIN, restore from cloud, or import an encrypted bundle.'}
                </p>
              </div>

              {(remoteAuthNotice || isDeviceBanned) && !error && (
                <div
                  role="alert"
                  className="bb-view-enter mb-4 px-3.5 py-2.5 rounded-xl border text-sm font-medium flex items-start gap-2.5"
                  style={{
                    backgroundColor: 'var(--status-danger-bg)',
                    color: 'var(--status-danger-text)',
                    borderColor: 'var(--status-danger-border)',
                    animationDuration: '200ms',
                  }}
                >
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="space-y-0.5">
                    <div>
                      {remoteAuthNotice || 'This device has been banned by the school Admin.'}
                    </div>
                    {isDeviceBanned && deviceBanReason && (
                      <div className="text-xs opacity-90">Reason: {deviceBanReason}</div>
                    )}
                  </div>
                </div>
              )}

              {error && (
                <div
                  role="alert"
                  className="bb-view-enter mb-4 px-3.5 py-2.5 rounded-xl border text-sm font-medium"
                  style={{
                    backgroundColor: 'var(--status-danger-bg)',
                    color: 'var(--status-danger-text)',
                    borderColor: 'var(--status-danger-border)',
                    animationDuration: '200ms',
                  }}
                >
                  {error}
                </div>
              )}

              {success && (
                <div
                  role="status"
                  className="bb-view-enter mb-4 px-3.5 py-2.5 rounded-xl border text-sm font-medium"
                  style={{
                    backgroundColor: 'var(--status-success-bg)',
                    color: 'var(--status-success-text)',
                    borderColor: 'var(--status-success-border)',
                    animationDuration: '200ms',
                  }}
                >
                  {success}
                </div>
              )}

              {mode === 'signin' ? (
                <form onSubmit={handleSignInSubmit} className="space-y-4" autoComplete="on">
                  <div>
                    <label
                      htmlFor="signin-username"
                      className="block text-sm font-medium mb-1.5"
                      style={{color: 'var(--text-primary)'}}
                    >
                      Username or Student ID
                    </label>
                    <div
                      className="flex items-center gap-2.5 min-h-[48px] w-full rounded-lg border px-3 transition-colors focus-within:ring-2 focus-within:ring-[var(--ring-focus)] focus-within:border-[var(--brand-accent)]"
                      style={{
                        backgroundColor: 'var(--surface-elevated)',
                        borderColor: 'var(--border-strong)',
                      }}
                    >
                      <User
                        className="w-4 h-4 shrink-0 pointer-events-none"
                        style={{color: 'var(--text-secondary)'}}
                        aria-hidden="true"
                      />
                      <input
                        id="signin-username"
                        name="username"
                        type="text"
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        onBlur={hideAllSensitive}
                        className="flex-1 min-w-0 w-full bg-transparent border-0 outline-none p-0 text-[16px] font-medium not-italic leading-normal text-[var(--text-primary)]"
                        placeholder="e.g., username or ENR-2019-0001"
                        autoComplete="username"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        required
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="signin-password"
                      className="block text-sm font-medium mb-1.5"
                      style={{color: 'var(--text-primary)'}}
                    >
                      Password
                    </label>
                    <div
                      className="flex items-center gap-2 min-h-[48px] w-full rounded-lg border pl-3 pr-1 transition-colors focus-within:ring-2 focus-within:ring-[var(--ring-focus)] focus-within:border-[var(--brand-accent)]"
                      style={{
                        backgroundColor: 'var(--surface-elevated)',
                        borderColor: 'var(--border-strong)',
                      }}
                    >
                      <Lock
                        className="w-4 h-4 shrink-0 pointer-events-none"
                        style={{color: 'var(--text-secondary)'}}
                        aria-hidden="true"
                      />
                      <input
                        id="signin-password"
                        name="password"
                        type={showPassword ? 'text' : 'password'}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        onBlur={hideAllSensitive}
                        className="flex-1 min-w-0 w-full bg-transparent border-0 outline-none p-0 text-[16px] font-medium not-italic leading-normal text-[var(--text-primary)]"
                        placeholder="Enter password"
                        autoComplete="current-password"
                        required
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        aria-pressed={showPassword}
                        className="shrink-0 h-[44px] w-[44px] inline-flex items-center justify-center rounded-md hover:bg-[var(--brand-soft)] transition-colors"
                        style={{color: 'var(--text-secondary)'}}
                      >
                        {showPassword ? (
                          <EyeOff className="w-[18px] h-[18px]" aria-hidden="true" />
                        ) : (
                          <Eye className="w-[18px] h-[18px]" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full min-h-[48px] px-4 rounded-lg font-semibold text-white bg-[#0B3B8C] hover:bg-[#0B2545] active:scale-[0.99] disabled:opacity-60 disabled:cursor-not-allowed transition-[background-color,transform,opacity] duration-200 inline-flex items-center justify-center gap-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring-focus)]"
                  >
                    {busy ? (
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Lock className="w-4 h-4" aria-hidden="true" />
                    )}
                    <span>{busy ? 'Verifying Credentials...' : 'Sign In to Portal'}</span>
                  </button>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-sm">
                    <button
                      type="button"
                      onClick={() => {
                        setError('');
                        setSuccess('');
                        hideAllSensitive();
                        setRecoveryPath('pin');
                        setMode('forgot');
                      }}
                      className="min-h-[44px] px-1 font-medium hover:underline rounded-md"
                      style={{color: 'var(--brand-accent)'}}
                    >
                      Forgot password?
                    </button>

                    <button
                      type="button"
                      onClick={() => handleCloudCredentialRestore()}
                      disabled={isSyncing || busy}
                      className="min-h-[44px] px-1.5 inline-flex items-center gap-1.5 text-xs font-medium hover:underline rounded-md disabled:opacity-60"
                      style={{color: 'var(--text-secondary)'}}
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 shrink-0 ${isSyncing ? 'animate-spin' : ''}`}
                        aria-hidden="true"
                      />
                      <span>Refresh Login Credentials</span>
                    </button>
                  </div>

                  {visibleSyncNotice && (
                    <p
                      role="status"
                      className="text-xs text-center pt-0.5"
                      style={{color: 'var(--text-muted)'}}
                    >
                      {visibleSyncNotice}
                    </p>
                  )}
                </form>
              ) : (
                <div className="space-y-4">
                  {/* Recovery Path Switcher */}
                  <div
                    role="tablist"
                    aria-label="Password recovery options"
                    className="grid grid-cols-3 gap-1.5 p-1 rounded-xl border"
                    style={{
                      backgroundColor: 'var(--surface-elevated)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={recoveryPath === 'pin'}
                      onClick={() => {
                        setError('');
                        setSuccess('');
                        hideAllSensitive();
                        setRecoveryPath('pin');
                      }}
                      className="min-h-[44px] px-2 rounded-lg text-xs font-semibold transition-colors"
                      style={
                        recoveryPath === 'pin'
                          ? {backgroundColor: 'var(--brand-primary)', color: '#FFFFFF'}
                          : {color: 'var(--text-secondary)'}
                      }
                    >
                      PIN / Code
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={recoveryPath === 'cloud'}
                      onClick={() => {
                        setError('');
                        setSuccess('');
                        hideAllSensitive();
                        setRecoveryPath('cloud');
                      }}
                      className="min-h-[44px] px-2 rounded-lg text-xs font-semibold transition-colors"
                      style={
                        recoveryPath === 'cloud'
                          ? {backgroundColor: 'var(--brand-primary)', color: '#FFFFFF'}
                          : {color: 'var(--text-secondary)'}
                      }
                    >
                      Cloud Restore
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={recoveryPath === 'bundle'}
                      onClick={() => {
                        setError('');
                        setSuccess('');
                        hideAllSensitive();
                        setRecoveryPath('bundle');
                      }}
                      className="min-h-[44px] px-2 rounded-lg text-xs font-semibold transition-colors"
                      style={
                        recoveryPath === 'bundle'
                          ? {backgroundColor: 'var(--brand-primary)', color: '#FFFFFF'}
                          : {color: 'var(--text-secondary)'}
                      }
                    >
                      Encrypted File
                    </button>
                  </div>

                  {recoveryPath === 'pin' && (
                    <form onSubmit={handleRecoverSubmit} className="space-y-3.5" autoComplete="off">
                      <div>
                        <label
                          htmlFor="recover-username"
                          className="block text-sm font-medium mb-1"
                          style={{color: 'var(--text-primary)'}}
                        >
                          Username
                        </label>
                        <div
                          className="flex items-center gap-2.5 min-h-[48px] w-full rounded-lg border px-3 transition-colors focus-within:ring-2 focus-within:ring-[var(--ring-focus)] focus-within:border-[var(--brand-accent)]"
                          style={{
                            backgroundColor: 'var(--surface-elevated)',
                            borderColor: 'var(--border-strong)',
                          }}
                        >
                          <User
                            className="w-4 h-4 shrink-0 pointer-events-none"
                            style={{color: 'var(--text-secondary)'}}
                            aria-hidden="true"
                          />
                          <input
                            id="recover-username"
                            type="text"
                            value={username}
                            onChange={(e) => setUsername(e.target.value)}
                            className="flex-1 min-w-0 w-full bg-transparent border-0 outline-none p-0 text-[16px] font-medium not-italic leading-normal text-[var(--text-primary)]"
                            placeholder="Account username"
                            autoCapitalize="none"
                            spellCheck={false}
                            required
                          />
                        </div>
                      </div>

                      <div>
                        <label
                          htmlFor="recover-code"
                          className="block text-sm font-medium mb-1"
                          style={{color: 'var(--text-primary)'}}
                        >
                          Recovery PIN
                        </label>
                        <div
                          className="flex items-center gap-2 min-h-[48px] w-full rounded-lg border pl-3 pr-1 transition-colors focus-within:ring-2 focus-within:ring-[var(--ring-focus)] focus-within:border-[var(--brand-accent)]"
                          style={{
                            backgroundColor: 'var(--surface-elevated)',
                            borderColor: 'var(--border-strong)',
                          }}
                        >
                          <KeyRound
                            className="w-4 h-4 shrink-0 pointer-events-none"
                            style={{color: 'var(--text-secondary)'}}
                            aria-hidden="true"
                          />
                          <input
                            id="recover-code"
                            type={showRecoveryCode ? 'text' : 'password'}
                            value={recoveryCode}
                            onChange={(e) => setRecoveryCode(e.target.value)}
                            onBlur={hideAllSensitive}
                            className="flex-1 min-w-0 w-full bg-transparent border-0 outline-none p-0 text-[16px] font-medium not-italic leading-normal text-[var(--text-primary)]"
                            placeholder="Enter Recovery PIN or Code"
                            required
                          />
                          <button
                            type="button"
                            onClick={() => setShowRecoveryCode((prev) => !prev)}
                            aria-label={showRecoveryCode ? 'Hide recovery code' : 'Show recovery code'}
                            aria-pressed={showRecoveryCode}
                            className="shrink-0 h-[44px] w-[44px] inline-flex items-center justify-center rounded-md hover:bg-[var(--brand-soft)] transition-colors"
                            style={{color: 'var(--text-secondary)'}}
                          >
                            {showRecoveryCode ? (
                              <EyeOff className="w-[18px] h-[18px]" aria-hidden="true" />
                            ) : (
                              <Eye className="w-[18px] h-[18px]" aria-hidden="true" />
                            )}
                          </button>
                        </div>
                      </div>

                      <div>
                        <label
                          htmlFor="recover-new-password"
                          className="block text-sm font-medium mb-1"
                          style={{color: 'var(--text-primary)'}}
                        >
                          New Password (min 8 chars)
                        </label>
                        <div
                          className="flex items-center gap-2 min-h-[48px] w-full rounded-lg border pl-3 pr-1 transition-colors focus-within:ring-2 focus-within:ring-[var(--ring-focus)] focus-within:border-[var(--brand-accent)]"
                          style={{
                            backgroundColor: 'var(--surface-elevated)',
                            borderColor: 'var(--border-strong)',
                          }}
                        >
                          <Lock
                            className="w-4 h-4 shrink-0 pointer-events-none"
                            style={{color: 'var(--text-secondary)'}}
                            aria-hidden="true"
                          />
                          <input
                            id="recover-new-password"
                            type={showNewPassword ? 'text' : 'password'}
                            value={newPassword}
                            onChange={(e) => setNewPassword(e.target.value)}
                            onBlur={hideAllSensitive}
                            className="flex-1 min-w-0 w-full bg-transparent border-0 outline-none p-0 text-[16px] font-medium not-italic leading-normal text-[var(--text-primary)]"
                            placeholder="Choose new password"
                            minLength={8}
                            required
                          />
                          <button
                            type="button"
                            onClick={() => setShowNewPassword((prev) => !prev)}
                            aria-label={showNewPassword ? 'Hide new password' : 'Show new password'}
                            aria-pressed={showNewPassword}
                            className="shrink-0 h-[44px] w-[44px] inline-flex items-center justify-center rounded-md hover:bg-[var(--brand-soft)] transition-colors"
                            style={{color: 'var(--text-secondary)'}}
                          >
                            {showNewPassword ? (
                              <EyeOff className="w-[18px] h-[18px]" aria-hidden="true" />
                            ) : (
                              <Eye className="w-[18px] h-[18px]" aria-hidden="true" />
                            )}
                          </button>
                        </div>
                      </div>

                      <div>
                        <label
                          htmlFor="recover-confirm-password"
                          className="block text-sm font-medium mb-1"
                          style={{color: 'var(--text-primary)'}}
                        >
                          Confirm New Password
                        </label>
                        <div
                          className="flex items-center gap-2 min-h-[48px] w-full rounded-lg border pl-3 pr-1 transition-colors focus-within:ring-2 focus-within:ring-[var(--ring-focus)] focus-within:border-[var(--brand-accent)]"
                          style={{
                            backgroundColor: 'var(--surface-elevated)',
                            borderColor: 'var(--border-strong)',
                          }}
                        >
                          <Lock
                            className="w-4 h-4 shrink-0 pointer-events-none"
                            style={{color: 'var(--text-secondary)'}}
                            aria-hidden="true"
                          />
                          <input
                            id="recover-confirm-password"
                            type={showConfirmNewPassword ? 'text' : 'password'}
                            value={confirmNewPassword}
                            onChange={(e) => setConfirmNewPassword(e.target.value)}
                            onBlur={hideAllSensitive}
                            className="flex-1 min-w-0 w-full bg-transparent border-0 outline-none p-0 text-[16px] font-medium not-italic leading-normal text-[var(--text-primary)]"
                            placeholder="Re-enter new password"
                            minLength={8}
                            required
                          />
                          <button
                            type="button"
                            onClick={() => setShowConfirmNewPassword((prev) => !prev)}
                            aria-label={
                              showConfirmNewPassword
                                ? 'Hide confirm password'
                                : 'Show confirm password'
                            }
                            aria-pressed={showConfirmNewPassword}
                            className="shrink-0 h-[44px] w-[44px] inline-flex items-center justify-center rounded-md hover:bg-[var(--brand-soft)] transition-colors"
                            style={{color: 'var(--text-secondary)'}}
                          >
                            {showConfirmNewPassword ? (
                              <EyeOff className="w-[18px] h-[18px]" aria-hidden="true" />
                            ) : (
                              <Eye className="w-[18px] h-[18px]" aria-hidden="true" />
                            )}
                          </button>
                        </div>
                      </div>

                      {settings.cloudSync.enabled &&
                        settings.cloudSync.provider === 'cloudflare-worker' && (
                          <label className="flex items-center gap-2.5 text-xs min-h-[44px] cursor-pointer select-none">
                            <input
                              type="checkbox"
                              checked={signOutOthersOnRecover}
                              onChange={(e) => setSignOutOthersOnRecover(e.target.checked)}
                              className="w-4 h-4 rounded accent-[#0B3B8C]"
                            />
                            <span style={{color: 'var(--text-secondary)'}}>
                              Sign out all other active devices after reset
                            </span>
                          </label>
                        )}

                      <button
                        type="submit"
                        disabled={busy}
                        className="w-full min-h-[48px] px-4 rounded-lg font-semibold text-white bg-[#0B3B8C] hover:bg-[#0B2545] active:scale-[0.99] disabled:opacity-60 disabled:cursor-not-allowed transition-[background-color,transform,opacity] duration-200 inline-flex items-center justify-center gap-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring-focus)]"
                      >
                        {busy ? (
                          <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                        ) : (
                          <KeyRound className="w-4 h-4" aria-hidden="true" />
                        )}
                        <span>{busy ? 'Resetting...' : 'Reset Account Password'}</span>
                      </button>
                    </form>
                  )}

                  {recoveryPath === 'cloud' && (
                    <div className="space-y-3.5">
                      <div
                        className="p-3.5 rounded-xl border text-xs space-y-1.5"
                        style={{
                          backgroundColor: 'var(--surface-elevated)',
                          borderColor: 'var(--border-subtle)',
                          color: 'var(--text-secondary)',
                        }}
                      >
                        <div className="font-semibold text-sm" style={{color: 'var(--text-primary)'}}>
                          Restore Salted Verifiers from Cloud
                        </div>
                        <p>
                          Pulls the latest PBKDF2-SHA256 credential records from the school
                          cloud database without affecting local school records.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={handleCloudCredentialRestore}
                        disabled={busy || isSyncing || !isOnline}
                        className="w-full min-h-[48px] px-4 rounded-lg font-semibold text-white bg-[#0B3B8C] hover:bg-[#0B2545] disabled:opacity-60 disabled:cursor-not-allowed inline-flex items-center justify-center gap-2"
                      >
                        {busy || isSyncing ? (
                          <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                        ) : (
                          <CloudDownload className="w-4 h-4" aria-hidden="true" />
                        )}
                        <span>
                          {isOnline
                            ? 'Pull Latest Credentials from Cloud'
                            : 'Connect to Internet to Restore'}
                        </span>
                      </button>
                    </div>
                  )}

                  {recoveryPath === 'bundle' && (
                    <div className="space-y-3.5">
                      <div
                        className="p-3.5 rounded-xl border text-xs space-y-1"
                        style={{
                          backgroundColor: 'var(--surface-elevated)',
                          borderColor: 'var(--border-subtle)',
                          color: 'var(--text-secondary)',
                        }}
                      >
                        <div className="font-semibold text-sm" style={{color: 'var(--text-primary)'}}>
                          Restore from Encrypted Credential Bundle (.json)
                        </div>
                        <p>
                          Enter the passphrase used when exporting the school credential bundle,
                          then select the <code>.json</code> file to restore salted verifiers offline.
                        </p>
                      </div>
                      <div>
                        <label
                          htmlFor="recover-bundle-passphrase"
                          className="block text-sm font-medium mb-1"
                          style={{color: 'var(--text-primary)'}}
                        >
                          Bundle Passphrase (min 6 chars)
                        </label>
                        <div
                          className="flex items-center gap-2 min-h-[48px] w-full rounded-lg border pl-3 pr-1 transition-colors focus-within:ring-2 focus-within:ring-[var(--ring-focus)] focus-within:border-[var(--brand-accent)]"
                          style={{
                            backgroundColor: 'var(--surface-elevated)',
                            borderColor: 'var(--border-strong)',
                          }}
                        >
                          <Lock
                            className="w-4 h-4 shrink-0 pointer-events-none"
                            style={{color: 'var(--text-secondary)'}}
                            aria-hidden="true"
                          />
                          <input
                            id="recover-bundle-passphrase"
                            type={showBundlePassphrase ? 'text' : 'password'}
                            value={bundlePassphrase}
                            onChange={(e) => setBundlePassphrase(e.target.value)}
                            onBlur={hideAllSensitive}
                            className="flex-1 min-w-0 w-full bg-transparent border-0 outline-none p-0 text-[16px] font-medium not-italic leading-normal text-[var(--text-primary)]"
                            placeholder="Enter bundle passphrase"
                          />
                          <button
                            type="button"
                            onClick={() => setShowBundlePassphrase((prev) => !prev)}
                            aria-label={
                              showBundlePassphrase
                                ? 'Hide bundle passphrase'
                                : 'Show bundle passphrase'
                            }
                            aria-pressed={showBundlePassphrase}
                            className="shrink-0 h-[44px] w-[44px] inline-flex items-center justify-center rounded-md hover:bg-[var(--brand-soft)] transition-colors"
                            style={{color: 'var(--text-secondary)'}}
                          >
                            {showBundlePassphrase ? (
                              <EyeOff className="w-[18px] h-[18px]" aria-hidden="true" />
                            ) : (
                              <Eye className="w-[18px] h-[18px]" aria-hidden="true" />
                            )}
                          </button>
                        </div>
                      </div>

                      <label className="w-full min-h-[48px] px-4 rounded-lg font-semibold text-white bg-[#0B3B8C] hover:bg-[#0B2545] cursor-pointer inline-flex items-center justify-center gap-2">
                        <Upload className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span>Select Encrypted .json Bundle</span>
                        <input
                          type="file"
                          accept=".json,application/json"
                          onChange={handleBundleFileRestore}
                          className="hidden"
                        />
                      </label>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setError('');
                      setSuccess('');
                      hideAllSensitive();
                      setMode('signin');
                    }}
                    className="bb-btn-secondary w-full min-h-[48px] flex items-center justify-center gap-2"
                  >
                    <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                    <span>Back to Sign In</span>
                  </button>
                </div>
              )}

              {/* Optional inline Cloud Sync setup on fresh unconfigured browsers */}
              {mode === 'signin' && !isCloudReady && showCloudConnect && (
                <form
                  onSubmit={handleInlineCloudConnect}
                  className="mt-4 p-3.5 rounded-xl border space-y-2.5 text-left"
                  style={{
                    backgroundColor: 'var(--surface-elevated)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="text-xs font-semibold flex items-center gap-1.5"
                      style={{color: 'var(--text-primary)'}}
                    >
                      <Cloud className="w-3.5 h-3.5 text-[#0B3B8C]" aria-hidden="true" />
                      Connect School Cloud Sync
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setShowCloudConnect(false);
                        setShowCloudKeyInput(false);
                      }}
                      className="text-xs font-medium hover:underline"
                      style={{color: 'var(--text-muted)'}}
                    >
                      Close
                    </button>
                  </div>
                  <input
                    type="url"
                    value={cloudUrlInput}
                    onChange={(e) => setCloudUrlInput(e.target.value)}
                    placeholder={`e.g., ${DEFAULT_CLOUDFLARE_SYNC_URL}`}
                    aria-label="Cloudflare Worker sync URL"
                    className="w-full min-h-[44px] rounded-lg border px-2.5 text-[16px] font-medium not-italic bg-transparent text-[var(--text-primary)]"
                    style={{borderColor: 'var(--border-strong)'}}
                    required
                  />
                  <div
                    className="flex items-center gap-1.5 min-h-[44px] w-full rounded-lg border pl-2.5 pr-1"
                    style={{borderColor: 'var(--border-strong)'}}
                  >
                    <input
                      type={showCloudKeyInput ? 'text' : 'password'}
                      value={cloudKeyInput}
                      onChange={(e) => setCloudKeyInput(e.target.value)}
                      onBlur={hideAllSensitive}
                      placeholder="Enter School Sync Key"
                      aria-label="School Sync Key"
                      className="flex-1 min-w-0 bg-transparent border-0 outline-none text-[16px] font-medium not-italic text-[var(--text-primary)]"
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowCloudKeyInput((prev) => !prev)}
                      aria-label={showCloudKeyInput ? 'Hide sync key' : 'Show sync key'}
                      className="h-[34px] w-[34px] inline-flex items-center justify-center rounded-md"
                      style={{color: 'var(--text-secondary)'}}
                    >
                      {showCloudKeyInput ? (
                        <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                      ) : (
                        <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                  <button
                    type="submit"
                    disabled={busy || isSyncing || !isOnline}
                    className="w-full min-h-[44px] px-3 rounded-lg text-xs font-semibold text-white bg-[#0B3B8C] hover:bg-[#0B2545] disabled:opacity-60 inline-flex items-center justify-center gap-1.5"
                  >
                    {busy || isSyncing ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <CloudDownload className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    <span>Connect &amp; Pull Accounts</span>
                  </button>
                </form>
              )}
              </>
              )}

              {/* Card footer strip */}
              <div
                className="mt-6 pt-4 border-t flex flex-col items-center gap-2 text-center"
                style={{borderColor: 'var(--border-subtle)'}}
              >
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <div
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-medium"
                    style={
                      isOnline
                        ? {
                            backgroundColor: 'var(--status-success-bg)',
                            color: 'var(--status-success-text)',
                            borderColor: 'var(--status-success-border)',
                          }
                        : {
                            backgroundColor: 'var(--surface-elevated)',
                            color: 'var(--text-secondary)',
                            borderColor: 'var(--border-subtle)',
                          }
                    }
                  >
                    {isOnline ? (
                      <Wifi className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    ) : (
                      <WifiOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    )}
                    <span>
                      {isOnline ? 'Online • Sync Available' : 'Offline Ready • Local Vault'}
                    </span>
                  </div>
                  {mode === 'signin' && !isCloudReady && (
                    <button
                      type="button"
                      onClick={() => {
                        setError('');
                        setShowCloudConnect((prev) => !prev);
                      }}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold hover:underline px-2 py-1"
                      style={{color: 'var(--brand-accent)'}}
                    >
                      <Cloud className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>Connect Cloud Sync</span>
                    </button>
                  )}
                  <a
                    href="/?enroll=1"
                    className="inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-lg border text-xs font-semibold transition-colors hover:opacity-90"
                    style={{
                      backgroundColor: 'var(--brand-soft)',
                      borderColor: 'var(--border-strong)',
                      color: 'var(--brand-primary)',
                    }}
                  >
                    <span>Online Enrollment</span>
                  </a>
                </div>
                <p className="text-[11px]" style={{color: 'var(--text-muted)'}}>
                  © Biftu Bari Secondary School • Kore Woreda
                </p>
              </div>
            </div>
          </div>
        </section>
      </div>
    </main>
  );
};
