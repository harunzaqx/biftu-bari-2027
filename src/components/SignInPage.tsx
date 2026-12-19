import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {
  ArrowLeft,
  Calendar,
  Eye,
  EyeOff,
  FileBadge2,
  GraduationCap,
  KeyRound,
  Loader2,
  Lock,
  RefreshCw,
  ShieldCheck,
  User,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {useSchool} from '../context/SchoolContext';
import {
  formatDualDateWithWeekday,
  msUntilNextLocalMidnight,
} from '../utils/ethiopianDate';

/**
 * Institutional Sign-In portal for Biftu Bari Secondary School.
 * Preserves 100% of existing PBKDF2 auth, recovery, credential refresh,
 * RBAC, auto-lock restoration, and ?verify=1 pre-mount isolation.
 * Zero external image/CDN requests — uses inline SVG guilloche geometry only.
 */
export const SignInPage: React.FC = () => {
  const {
    settings,
    isOnline,
    signIn,
    recoverPassword,
    pullCredentialsNow,
    lastSyncMessage,
    isSyncing,
  } = useSchool();

  const [mode, setMode] = useState<'signin' | 'forgot'>('signin');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Forgot password state
  const [recoveryCode, setRecoveryCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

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

  // Strictly reset password visibility on blur, tab hide, and unmount
  useEffect(() => {
    const resetVisibility = () => {
      setShowPassword(false);
      setShowNewPassword(false);
    };
    window.addEventListener('blur', resetVisibility);
    document.addEventListener('visibilitychange', resetVisibility);
    return () => {
      window.removeEventListener('blur', resetVisibility);
      document.removeEventListener('visibilitychange', resetVisibility);
      setShowPassword(false);
      setShowNewPassword(false);
    };
  }, []);

  const liveDate = useMemo(() => formatDualDateWithWeekday(now), [now]);

  const handleSignInSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setShowPassword(false);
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

  const handleRecoverSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setShowNewPassword(false);
    setError('');
    setSuccess('');
    setBusy(true);
    try {
      const result = await recoverPassword(username, recoveryCode, newPassword);
      if (!result.ok) {
        setError(result.message);
      } else {
        setSuccess(result.message);
        setRecoveryCode('');
        setNewPassword('');
        setPassword('');
        setMode('signin');
      }
    } finally {
      setBusy(false);
    }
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
              src={settings.media.schoolLogo}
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
                  src={settings.media.schoolLogo}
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
              <div className="mb-6">
                <h2
                  className="text-xl sm:text-[22px] font-bold tracking-tight"
                  style={{color: 'var(--text-primary)'}}
                >
                  {mode === 'signin' ? 'Staff & Admin Sign In' : 'Reset Account Password'}
                </h2>
                <p className="text-sm mt-1" style={{color: 'var(--text-secondary)'}}>
                  {mode === 'signin'
                    ? 'Enter your existing school portal credentials to continue.'
                    : 'Verify with your Recovery PIN or Master Recovery Code.'}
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
                        id="signin-username"
                        name="username"
                        type="text"
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        className="flex-1 min-w-0 w-full bg-transparent border-0 outline-none p-0 text-[16px] leading-normal text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                        placeholder="Enter username"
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
                        className="flex-1 min-w-0 w-full bg-transparent border-0 outline-none p-0 text-[16px] leading-normal text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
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
                        setShowPassword(false);
                        setMode('forgot');
                      }}
                      className="min-h-[44px] px-1 font-medium hover:underline rounded-md"
                      style={{color: 'var(--brand-accent)'}}
                    >
                      Forgot password?
                    </button>

                    <button
                      type="button"
                      onClick={() => pullCredentialsNow()}
                      disabled={isSyncing}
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

                  {lastSyncMessage && (
                    <p
                      role="status"
                      className="text-xs text-center pt-0.5"
                      style={{color: 'var(--text-muted)'}}
                    >
                      {lastSyncMessage}
                    </p>
                  )}
                </form>
              ) : (
                <form onSubmit={handleRecoverSubmit} className="space-y-4" autoComplete="off">
                  <div>
                    <label
                      htmlFor="recover-username"
                      className="block text-sm font-medium mb-1.5"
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
                        className="flex-1 min-w-0 w-full bg-transparent border-0 outline-none p-0 text-[16px] leading-normal text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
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
                      className="block text-sm font-medium mb-1.5"
                      style={{color: 'var(--text-primary)'}}
                    >
                      Recovery PIN or Master Recovery Code
                    </label>
                    <div
                      className="flex items-center gap-2.5 min-h-[48px] w-full rounded-lg border px-3 transition-colors focus-within:ring-2 focus-within:ring-[var(--ring-focus)] focus-within:border-[var(--brand-accent)]"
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
                        type="password"
                        value={recoveryCode}
                        onChange={(e) => setRecoveryCode(e.target.value)}
                        className="flex-1 min-w-0 w-full bg-transparent border-0 outline-none p-0 text-[16px] leading-normal text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                        placeholder="Enter Recovery PIN or Code"
                        required
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="recover-new-password"
                      className="block text-sm font-medium mb-1.5"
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
                        className="flex-1 min-w-0 w-full bg-transparent border-0 outline-none p-0 text-[16px] leading-normal text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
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

                  <button
                    type="button"
                    onClick={() => {
                      setError('');
                      setSuccess('');
                      setShowNewPassword(false);
                      setMode('signin');
                    }}
                    className="bb-btn-secondary w-full min-h-[48px] flex items-center justify-center gap-2"
                  >
                    <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                    <span>Back to Sign In</span>
                  </button>
                </form>
              )}

              {/* Card footer strip */}
              <div
                className="mt-6 pt-4 border-t flex flex-col items-center gap-2 text-center"
                style={{borderColor: 'var(--border-subtle)'}}
              >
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
