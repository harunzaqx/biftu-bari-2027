import React, {useEffect, useRef, useState} from 'react';
import {CheckCircle2, RefreshCw, WifiOff} from 'lucide-react';
import {useSchool} from '../context/SchoolContext';

type BannerLang = 'en' | 'om' | 'am';

const BANNER_COPY: Record<
  BannerLang,
  {offline: string; backOnline: string; syncNow: string}
> = {
  en: {
    offline:
      'Offline Mode — Working from local IndexedDB storage. Changes will sync automatically when internet returns.',
    backOnline: 'Back Online — Syncing local updates...',
    syncNow: 'Sync',
  },
  om: {
    offline:
      'Haala Offline — Kuusaa IndexedDB keessatti hojjechaa jirtu. Yeroo interneetiin deebi’u ofumaan walqabsiisa.',
    backOnline: 'Interneetiin Deebi’eera — Jijjiiramoota walqabsiisaa jira...',
    syncNow: 'Walqabsiisi',
  },
  am: {
    offline:
      'ከመስመር ውጭ — ከአካባቢያዊ IndexedDB ማከማቻ እየሰሩ ነው። ኢንተርኔት ሲመለስ ለውጦች በራስ-ሰር ይመሳሰላሉ።',
    backOnline: 'ወደ መስመር ተመልሰዋል — አካባቢያዊ ለውጦችን በማመሳሰል ላይ...',
    syncNow: 'አመሳስል',
  },
};

export interface OfflineStatusBannerProps {
  compact?: boolean;
  className?: string;
}

/**
 * Lightweight, non-blocking real-time internet & sync status banner.
 * Uses SchoolContext online/sync state combined with live browser online/offline events.
 */
export const OfflineStatusBanner: React.FC<OfflineStatusBannerProps> = ({
  compact = false,
  className = '',
}) => {
  const {isOnline: contextOnline, settings, isSyncing, checkForUpdateAndSync} = useSchool();
  const [browserOnline, setBrowserOnline] = useState<boolean>(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine !== false,
  );
  const [showBackOnline, setShowBackOnline] = useState(false);

  const effectiveOnline = contextOnline && browserOnline;
  const prevOnlineRef = useRef<boolean>(effectiveOnline);
  const hideTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleOnline = () => setBrowserOnline(true);
    const handleOffline = () => setBrowserOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  useEffect(() => {
    const wasOnline = prevOnlineRef.current;
    prevOnlineRef.current = effectiveOnline;

    if (!wasOnline && effectiveOnline) {
      setShowBackOnline(true);
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
      }
      hideTimerRef.current = window.setTimeout(() => {
        setShowBackOnline(false);
        hideTimerRef.current = null;
      }, 3000);

      // Non-blocking background sync once connectivity returns
      void checkForUpdateAndSync();
    } else if (!effectiveOnline) {
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
      setShowBackOnline(false);
    }
  }, [effectiveOnline, checkForUpdateAndSync]);

  useEffect(() => {
    return () => {
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
      }
    };
  }, []);

  if (effectiveOnline && !showBackOnline) {
    return null;
  }

  const lang: BannerLang =
    settings?.uiLanguage === 'om'
      ? 'om'
      : settings?.uiLanguage === 'am'
        ? 'am'
        : 'en';
  const copy = BANNER_COPY[lang];
  const lastSyncIso =
    settings?.cloudSync?.lastCloudSyncAt || settings?.cloudSync?.lastSyncedAt;

  if (!effectiveOnline) {
    return (
      <div
        role="status"
        aria-live="polite"
        className={`no-print w-full border-b ${compact ? 'px-3 py-1.5' : 'px-4 sm:px-6 lg:px-8 py-2'} ${className}`}
        style={{
          backgroundColor: 'var(--status-warning-bg)',
          borderColor: 'var(--status-warning-border)',
          color: 'var(--status-warning-text)',
        }}
      >
        <div className="flex flex-wrap items-center justify-center sm:justify-between gap-2 text-xs font-semibold leading-snug">
          <div className="flex items-center gap-2 min-w-0">
            <WifiOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{copy.offline}</span>
          </div>
          {lastSyncIso && (
            <span className="text-[11px] font-medium opacity-85 tabular-data shrink-0">
              Last sync: {new Date(lastSyncIso).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'})}
            </span>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className={`no-print w-full flex justify-center ${compact ? 'px-3 pt-2' : 'px-4 sm:px-6 lg:px-8 pt-2'} ${className}`}
    >
      <div
        className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full border text-xs font-semibold shadow-sm"
        style={{
          backgroundColor: 'var(--status-success-bg)',
          borderColor: 'var(--status-success-border)',
          color: 'var(--status-success-text)',
        }}
      >
        {isSyncing ? (
          <RefreshCw className="w-3.5 h-3.5 shrink-0 animate-spin" aria-hidden="true" />
        ) : (
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        )}
        <span>{copy.backOnline}</span>
      </div>
    </div>
  );
};
