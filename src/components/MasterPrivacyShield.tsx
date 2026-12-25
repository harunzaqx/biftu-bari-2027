import React, {createContext, useCallback, useContext, useEffect, useMemo, useRef, useState} from 'react';
import {Eye, EyeOff, Lock, ShieldAlert, Unlock, X} from 'lucide-react';
import {useSchool} from '../context/SchoolContext';
import {getOrCreateDeviceId} from '../utils/crypto';
import {getEffectiveSchoolLogo} from '../utils/schoolLogo';

const CAPTURE_UNLOCK_DURATION_MS = 60_000;
const BLOCKED_CAPTURE_TOAST =
  'Screenshots & screen recording are locked for Master Admin. Unlock 1-min capture permission with your password.';

interface MasterPrivacyContextValue {
  enabled: boolean;
  isCaptureAllowed: boolean;
  captureRemainingSec: number;
  unlockModalOpen: boolean;
  openUnlockModal: () => void;
  closeUnlockModal: () => void;
  revokeCaptureImmediately: () => void;
}

const DEFAULT_CONTEXT: MasterPrivacyContextValue = {
  enabled: false,
  isCaptureAllowed: true,
  captureRemainingSec: 0,
  unlockModalOpen: false,
  openUnlockModal: () => {},
  closeUnlockModal: () => {},
  revokeCaptureImmediately: () => {},
};

const MasterPrivacyContext = createContext<MasterPrivacyContextValue>(DEFAULT_CONTEXT);

export function useMasterPrivacy(): MasterPrivacyContextValue {
  return useContext(MasterPrivacyContext);
}

interface MasterPrivacyProviderProps {
  enabled: boolean;
  children: React.ReactNode;
}

export const MasterPrivacyProvider: React.FC<MasterPrivacyProviderProps> = ({
  enabled,
  children,
}) => {
  const {
    settings,
    session,
    activeRoute,
    showToast,
    verifyActiveMasterPassword,
  } = useSchool();

  const [captureAllowedUntil, setCaptureAllowedUntil] = useState<number>(0);
  const [nowTs, setNowTs] = useState<number>(() => Date.now());
  const [blackoutActive, setBlackoutActive] = useState<boolean>(false);
  const [unlockModalOpen, setUnlockModalOpen] = useState<boolean>(false);
  const [password, setPassword] = useState<string>('');
  const [showPassword, setShowPassword] = useState<boolean>(false);
  const [busy, setBusy] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>('');

  const lastWarnRef = useRef<number>(0);
  const deviceId = useMemo(() => {
    try {
      return getOrCreateDeviceId().slice(0, 12);
    } catch {
      return 'device';
    }
  }, []);

  const isCaptureAllowed = enabled ? captureAllowedUntil > nowTs : true;
  const isPrivacyLocked = enabled && !isCaptureAllowed;
  const captureRemainingSec =
    enabled && captureAllowedUntil > nowTs
      ? Math.max(0, Math.ceil((captureAllowedUntil - nowTs) / 1000))
      : 0;

  const warnBlocked = useCallback(() => {
    const t = Date.now();
    if (t - lastWarnRef.current > 1800) {
      lastWarnRef.current = t;
      showToast(BLOCKED_CAPTURE_TOAST);
    }
  }, [showToast]);

  const revokeCaptureImmediately = useCallback(() => {
    setCaptureAllowedUntil(0);
    setUnlockModalOpen(false);
    setPassword('');
    setShowPassword(false);
    setErrorMsg('');
    if (enabled) {
      showToast('Master Admin capture shield re-locked.');
    }
  }, [enabled, showToast]);

  // Auto-revoke when disabled (sign-out, lock, impersonation)
  useEffect(() => {
    if (!enabled) {
      setCaptureAllowedUntil(0);
      setBlackoutActive(false);
      setUnlockModalOpen(false);
      setPassword('');
      setShowPassword(false);
      setErrorMsg('');
    }
  }, [enabled]);

  // Live 1s countdown & auto-revoke at 00:00
  useEffect(() => {
    if (!enabled || captureAllowedUntil <= Date.now()) {
      return;
    }
    setNowTs(Date.now());
    const id = window.setInterval(() => {
      const current = Date.now();
      setNowTs(current);
      if (current >= captureAllowedUntil) {
        setCaptureAllowedUntil(0);
        showToast('1-min capture permission expired. Screen shield re-locked.');
        window.clearInterval(id);
      }
    }, 500);
    return () => window.clearInterval(id);
  }, [enabled, captureAllowedUntil, showToast]);

  // Toggle CSS selection/print deterrence class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (isPrivacyLocked) {
      root.classList.add('master-privacy-locked');
    } else {
      root.classList.remove('master-privacy-locked');
    }
    return () => {
      root.classList.remove('master-privacy-locked');
    };
  }, [isPrivacyLocked]);

  // Blackout curtain on app switch / tab blur / hide / freeze while capture is locked
  useEffect(() => {
    if (!isPrivacyLocked) {
      setBlackoutActive(false);
      return;
    }

    const triggerBlackout = () => {
      setBlackoutActive(true);
      setShowPassword(false);
    };

    const clearBlackoutIfVisible = () => {
      if (!document.hidden && document.visibilityState === 'visible') {
        setBlackoutActive(false);
      }
    };

    const onVisibility = () => {
      if (document.hidden || document.visibilityState !== 'visible') {
        triggerBlackout();
      } else {
        setBlackoutActive(false);
      }
    };

    const onBlur = () => triggerBlackout();
    const onFocus = () => clearBlackoutIfVisible();
    const onPageHide = () => triggerBlackout();
    const onFreeze = () => triggerBlackout();
    const onResume = () => clearBlackoutIfVisible();

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    window.addEventListener('pagehide', onPageHide);
    document.addEventListener('freeze', onFreeze as EventListener);
    document.addEventListener('resume', onResume as EventListener);

    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('pagehide', onPageHide);
      document.removeEventListener('freeze', onFreeze as EventListener);
      document.removeEventListener('resume', onResume as EventListener);
    };
  }, [isPrivacyLocked]);

  // Block PrintScreen / snipping shortcuts / print / contextmenu / dragstart while locked
  useEffect(() => {
    if (!isPrivacyLocked) return;

    const onKeyDown = (e: KeyboardEvent) => {
      const k = (e.key || '').toLowerCase();
      const isPrintScreen = e.key === 'PrintScreen' || e.keyCode === 44;
      const isSnipShortcut = (e.metaKey || e.ctrlKey) && e.shiftKey && (k === 's' || k === '3' || k === '4' || k === '5');
      const isPrintShortcut = (e.ctrlKey || e.metaKey) && k === 'p';

      if (isPrintScreen || isSnipShortcut || isPrintShortcut) {
        e.preventDefault();
        e.stopPropagation();
        warnBlocked();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'PrintScreen' || e.keyCode === 44) {
        warnBlocked();
      }
    };

    const onContextMenu = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
        return;
      }
      e.preventDefault();
      warnBlocked();
    };

    const onDragStart = (e: DragEvent) => {
      e.preventDefault();
      warnBlocked();
    };

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    document.addEventListener('contextmenu', onContextMenu, true);
    document.addEventListener('dragstart', onDragStart, true);

    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
      document.removeEventListener('contextmenu', onContextMenu, true);
      document.removeEventListener('dragstart', onDragStart, true);
    };
  }, [isPrivacyLocked, warnBlocked]);

  // Reject getDisplayMedia screen recording while locked
  useEffect(() => {
    if (!isPrivacyLocked) return;
    const mediaDevices = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
    if (!mediaDevices || typeof mediaDevices.getDisplayMedia !== 'function') return;

    const originalGetDisplayMedia = mediaDevices.getDisplayMedia.bind(mediaDevices);
    try {
      mediaDevices.getDisplayMedia = async () => {
        warnBlocked();
        throw new DOMException(
          'Capture locked for Master Admin.',
          'NotAllowedError',
        );
      };
    } catch {
      return;
    }

    return () => {
      try {
        mediaDevices.getDisplayMedia = originalGetDisplayMedia;
      } catch {
        // ignore read-only mediaDevices edge cases
      }
    };
  }, [isPrivacyLocked, warnBlocked]);

  const openUnlockModal = useCallback(() => {
    if (!enabled) return;
    setErrorMsg('');
    setPassword('');
    setShowPassword(false);
    setUnlockModalOpen(true);
  }, [enabled]);

  const closeUnlockModal = useCallback(() => {
    setUnlockModalOpen(false);
    setPassword('');
    setShowPassword(false);
    setErrorMsg('');
  }, []);

  const handleUnlockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (!password) {
      setErrorMsg('Enter your Master Admin password.');
      return;
    }
    setBusy(true);
    try {
      const res = await verifyActiveMasterPassword(password);
      if (!res.ok) {
        setErrorMsg(res.message || 'Incorrect password.');
        return;
      }
      const until = Date.now() + CAPTURE_UNLOCK_DURATION_MS;
      setNowTs(Date.now());
      setCaptureAllowedUntil(until);
      setUnlockModalOpen(false);
      setPassword('');
      setShowPassword(false);
      setBlackoutActive(false);
      showToast('Capture unlocked for 60 seconds. Auto-relocks at 00:00.');
    } finally {
      setBusy(false);
    }
  };

  const showForensicWatermark =
    isPrivacyLocked &&
    !blackoutActive &&
    (activeRoute === 'sovereign' ||
      activeRoute === 'settings' ||
      activeRoute === 'database');

  const watermarkText = `${session.username || 'Harun_ZaqX'} • MASTER_ADMIN • ${deviceId}`;
  const effectiveLogo = getEffectiveSchoolLogo(settings);

  const ctxValue = useMemo<MasterPrivacyContextValue>(
    () => ({
      enabled,
      isCaptureAllowed,
      captureRemainingSec,
      unlockModalOpen,
      openUnlockModal,
      closeUnlockModal,
      revokeCaptureImmediately,
    }),
    [
      enabled,
      isCaptureAllowed,
      captureRemainingSec,
      unlockModalOpen,
      openUnlockModal,
      closeUnlockModal,
      revokeCaptureImmediately,
    ],
  );

  return (
    <MasterPrivacyContext.Provider value={ctxValue}>
      {children}

      {/* Non-blocking forensic watermark on sensitive Sovereign & Security screens while locked */}
      {showForensicWatermark && (
        <div
          aria-hidden="true"
          className="fixed inset-0 z-[40] pointer-events-none overflow-hidden select-none"
        >
          <div className="absolute -inset-24 flex flex-wrap items-center justify-center gap-x-20 gap-y-20 -rotate-[24deg] opacity-[0.06]">
            {Array.from({length: 18}).map((_, idx) => (
              <span
                key={idx}
                className="font-mono text-[11px] font-bold tracking-[0.14em] uppercase whitespace-nowrap"
                style={{color: 'var(--brand-accent, #F59E0B)'}}
              >
                {watermarkText}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Solid pitch-black app-switcher / blur blackout curtain */}
      {isPrivacyLocked && blackoutActive && (
        <div
          role="dialog"
          aria-label="Sovereign Screen Protected"
          className="fixed inset-0 z-[9999] bg-black flex flex-col items-center justify-center gap-4 px-6 text-center select-none"
          style={{width: '100vw', height: '100dvh'}}
        >
          <img
            src={effectiveLogo}
            alt=""
            width={80}
            height={80}
            className="w-20 h-20 rounded-full object-cover border-2"
            style={{borderColor: '#D99B26', backgroundColor: '#050811'}}
          />
          <div className="space-y-1">
            <p className="text-base font-bold tracking-wide text-[#FDE68A]">
              Sovereign Screen Protected
            </p>
            <p className="text-xs text-[#94A3B8]">
              Biftu Bari Master Admin Privacy Shield Active
            </p>
          </div>
        </div>
      )}

      {/* 1-Minute Capture Unlock Password Modal */}
      {enabled && unlockModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="master-capture-unlock-title"
          className="fixed inset-0 z-[120] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleUnlockSubmit}
            className="w-full max-w-sm rounded-2xl border p-5 space-y-4 shadow-2xl"
            style={{
              backgroundColor: 'var(--surface-card)',
              borderColor: 'var(--brand-accent, #D99B26)',
              color: 'var(--text-primary)',
            }}
            autoComplete="off"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div
                  className="w-9 h-9 rounded-xl flex items-center justify-center border shrink-0"
                  style={{
                    backgroundColor: 'rgba(217, 155, 38, 0.14)',
                    borderColor: 'rgba(217, 155, 38, 0.5)',
                    color: 'var(--brand-accent, #F59E0B)',
                  }}
                >
                  <Lock className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 id="master-capture-unlock-title" className="text-sm font-bold leading-snug">
                    Unlock 1-Min Capture Access
                  </h3>
                  <p className="text-[11px]" style={{color: 'var(--text-muted)'}}>
                    Auto-relocks after 60 seconds
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={closeUnlockModal}
                aria-label="Close capture unlock modal"
                className="w-9 h-9 rounded-xl inline-flex items-center justify-center hover:bg-[var(--brand-soft)]"
                style={{color: 'var(--text-secondary)'}}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div
              className="rounded-xl border px-3 py-2.5 text-[11px] leading-relaxed flex items-start gap-2"
              style={{
                backgroundColor: 'var(--surface-elevated)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-secondary)',
              }}
            >
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
              <span>
                Verify your Master Admin password to temporarily disable the blackout curtain, watermark, and screenshot lock for exactly 60 seconds.
              </span>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="master-capture-pwd"
                className="block text-xs font-semibold"
                style={{color: 'var(--text-secondary)'}}
              >
                Master Admin Password
              </label>
              <div
                className="relative flex items-center min-h-[44px] w-full rounded-xl border focus-within:ring-2 focus-within:ring-[var(--ring-focus)]"
                style={{
                  backgroundColor: 'var(--surface-elevated)',
                  borderColor: 'var(--border-strong)',
                }}
              >
                <input
                  id="master-capture-pwd"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter password"
                  autoFocus
                  required
                  className="w-full min-h-[44px] bg-transparent border-0 outline-none pl-3 pr-11 text-[16px] text-[var(--text-primary)]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-0 top-0 w-[44px] h-[44px] inline-flex items-center justify-center rounded-lg"
                  style={{color: 'var(--text-secondary)'}}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {errorMsg && (
              <div
                role="alert"
                className="px-3 py-2 rounded-xl border text-xs font-medium"
                style={{
                  backgroundColor: 'var(--status-danger-bg)',
                  color: 'var(--status-danger-text)',
                  borderColor: 'var(--status-danger-border)',
                }}
              >
                {errorMsg}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={closeUnlockModal}
                className="bb-btn-secondary min-h-[44px] px-3.5 text-xs"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="bb-btn-primary min-h-[44px] px-4 text-xs inline-flex items-center gap-1.5 disabled:opacity-60"
              >
                <Unlock className="w-3.5 h-3.5 shrink-0" />
                <span>{busy ? 'Verifying...' : 'Unlock 60s'}</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </MasterPrivacyContext.Provider>
  );
};
