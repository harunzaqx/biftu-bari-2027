import React, {useState} from 'react';
import {Download, X} from 'lucide-react';
import {usePWAInstall} from '../hooks/usePWAInstall';

const DISMISS_KEY = 'biftu_bari_pwa_banner_dismissed_v1';
const UPGRADE_TIP_DISMISS_KEY = 'biftu_bari_pwa_crest_tip_dismissed_v1';

/**
 * Dismissible one-tap "Install App on Home Screen" banner for Android Chrome
 * when running in a browser tab (automatically suppressed in standalone PWA mode).
 */
export const PWAInstallBanner: React.FC = () => {
  const {isInstallable, isInstalled, install} = usePWAInstall();
  const [dismissed, setDismissed] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem(DISMISS_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [tipDismissed, setTipDismissed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(UPGRADE_TIP_DISMISS_KEY) === '1';
    } catch {
      return false;
    }
  });

  if (isInstalled || !isInstallable || dismissed) return null;

  const handleDismiss = () => {
    setDismissed(true);
    try {
      sessionStorage.setItem(DISMISS_KEY, '1');
    } catch {
      // ignore storage errors
    }
  };

  const handleDismissTip = () => {
    setTipDismissed(true);
    try {
      localStorage.setItem(UPGRADE_TIP_DISMISS_KEY, '1');
    } catch {
      // ignore storage errors
    }
  };

  return (
    <div
      className="no-print mx-4 sm:mx-6 lg:mx-8 mt-3 rounded-2xl border px-3.5 py-2.5 space-y-2"
      style={{
        backgroundColor: '#0B2545',
        borderColor: '#D99B26',
        color: '#FFFFFF',
      }}
      role="region"
      aria-label="Install App on Home Screen"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs sm:text-sm font-bold leading-tight">
            Install App on Home Screen
          </p>
          <p className="text-[11px] text-white/80 leading-snug truncate">
            Faster offline access on Android Chrome
          </p>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => void install()}
            className="min-h-[44px] px-3.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-opacity hover:opacity-90"
            style={{backgroundColor: '#D99B26', color: '#0B2545'}}
          >
            <Download className="w-4 h-4 shrink-0" />
            <span>Install</span>
          </button>
          <button
            type="button"
            onClick={handleDismiss}
            aria-label="Dismiss install banner"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-white/80 hover:bg-white/10"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {!tipDismissed && (
        <div className="pt-1.5 border-t border-white/15 flex items-center justify-between gap-2 text-[11px] text-[#FDE68A]">
          <p className="leading-snug">
            Upgraded from an older version? Remove the old home-screen icon first, then tap Install to apply the new Biftu Bari gold crest.
          </p>
          <button
            type="button"
            onClick={handleDismissTip}
            aria-label="Dismiss upgrade tip"
            className="shrink-0 min-h-[28px] min-w-[28px] flex items-center justify-center rounded-lg text-white/75 hover:bg-white/10"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
};
