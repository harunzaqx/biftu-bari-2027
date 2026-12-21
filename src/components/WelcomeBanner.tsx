import React, {useCallback, useEffect, useRef} from 'react';

export type WelcomeLang = 'en' | 'om' | 'am';

const WELCOME_DURATION_MS = 900;

const WELCOME_COPY: Record<WelcomeLang, {greeting: string; skip: string}> = {
  en: {greeting: 'Welcome', skip: 'Skip'},
  om: {greeting: 'Baga Nagaan Dhuftan', skip: 'Darbi'},
  am: {greeting: 'እንኳን ደህና መጡ', skip: 'ዝለል'},
};

interface WelcomeBannerProps {
  logoSrc: string;
  uiLang: WelcomeLang;
  displayName: string;
  roleLine: string;
  onFinish: () => void;
}

/**
 * Lightweight, strictly post-authentication welcome interstitial.
 * - Reuses only in-memory authenticated session fields (zero network / IndexedDB calls).
 * - GPU-only opacity & transform CSS keyframes; honors prefers-reduced-motion immediately.
 * - Tap anywhere or press Skip / Escape / Enter / Space to enter immediately.
 * - Unmounts completely on completion so zero timers or listeners remain active.
 */
export const WelcomeBanner: React.FC<WelcomeBannerProps> = ({
  logoSrc,
  uiLang,
  displayName,
  roleLine,
  onFinish,
}) => {
  const finishedRef = useRef(false);
  const copy = WELCOME_COPY[uiLang] || WELCOME_COPY.en;
  const ethiopicFont =
    uiLang === 'am' ? "'Noto Sans Ethiopic', 'Inter', system-ui, sans-serif" : undefined;

  const finish = useCallback(() => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    onFinish();
  }, [onFinish]);

  useEffect(() => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReduced) {
      finish();
      return;
    }

    const timer = window.setTimeout(finish, WELCOME_DURATION_MS);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        finish();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [finish]);

  return (
    <div
      role="status"
      aria-live="polite"
      onClick={finish}
      className="bb-welcome-stage fixed inset-0 z-[90] flex flex-col items-center justify-center px-5 cursor-pointer select-none"
      style={{backgroundColor: 'var(--app-canvas)'}}
    >
      <div
        className="bb-welcome-card w-full max-w-sm rounded-2xl border p-6 sm:p-7 text-center shadow-lg"
        style={{
          backgroundColor: 'var(--surface-card)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className="bb-welcome-crest mx-auto w-20 h-20 rounded-full p-[3px] bg-[#0B2545] border-2 border-[#D99B26] shadow-md">
          <img
            src={logoSrc}
            alt="Biftu Bari Secondary School crest"
            className="w-full h-full rounded-full bg-white object-cover"
            decoding="async"
          />
        </div>

        <p
          className="mt-4 text-xs font-bold uppercase tracking-wider"
          style={{color: '#D99B26', fontFamily: ethiopicFont}}
        >
          {copy.greeting}
        </p>

        <h1
          className="mt-1.5 text-xl sm:text-2xl font-bold leading-tight truncate"
          style={{color: 'var(--text-primary)'}}
        >
          {displayName}
        </h1>

        <p
          className="mt-1.5 text-xs sm:text-sm font-medium leading-snug truncate"
          style={{color: 'var(--text-secondary)'}}
        >
          {roleLine}
        </p>

        <div
          className="mt-5 h-1 w-full rounded-full overflow-hidden"
          style={{backgroundColor: 'var(--border-subtle)'}}
          aria-hidden="true"
        >
          <div className="bb-welcome-bar h-full w-full rounded-full bg-[#D99B26]" />
        </div>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            finish();
          }}
          className="mt-3 min-h-[44px] px-5 rounded-xl text-xs font-semibold transition-colors hover:bg-[var(--brand-soft)]"
          style={{color: 'var(--text-muted)', fontFamily: ethiopicFont}}
        >
          {copy.skip}
        </button>
      </div>
    </div>
  );
};
