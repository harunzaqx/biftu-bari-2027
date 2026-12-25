import {createRoot} from 'react-dom/client';
import './index.css';

const PRELOAD_RELOAD_GUARD_KEY = 'bb_preload_error_reloaded_v1';
const MIRROR_LS_KEY = 'biftu_bari_mirror_v1';

// Apply saved theme synchronously before React mounts so frame 1 matches user preference
try {
  const rawMirror = localStorage.getItem(MIRROR_LS_KEY);
  if (rawMirror) {
    const parsed = JSON.parse(rawMirror) as {settings?: {theme?: string}};
    const savedTheme = parsed?.settings?.theme;
    if (savedTheme === 'dark' || savedTheme === 'light' || savedTheme === 'blue-white') {
      document.documentElement.setAttribute('data-theme', savedTheme);
      const metaTheme = document.querySelector('meta[name="theme-color"]');
      if (metaTheme) {
        metaTheme.setAttribute(
          'content',
          savedTheme === 'dark' ? '#0D1628' : savedTheme === 'light' ? '#FFFFFF' : '#0B2545',
        );
      }
    }
  }
} catch {
  // ignore corrupted local mirror
}

/**
 * Self-heal stale chunk mismatches after a new deployment:
 * unregister stale Service Workers, clear ONLY Cache Storage (never indexedDB
 * or localStorage), and reload once guarded by sessionStorage.
 */
async function recoverFromStaleChunk(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return false;
  }
  try {
    if (sessionStorage.getItem(PRELOAD_RELOAD_GUARD_KEY) === '1') {
      return false;
    }
    sessionStorage.setItem(PRELOAD_RELOAD_GUARD_KEY, '1');
  } catch {
    return false;
  }

  try {
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.allSettled(regs.map((r) => r.unregister()));
    }
  } catch {
    // ignore SW unregister errors
  }

  try {
    if (typeof caches !== 'undefined') {
      const keys = await caches.keys();
      await Promise.allSettled(keys.map((k) => caches.delete(k)));
    }
  } catch {
    // ignore cache clear errors
  }

  window.location.reload();
  return true;
}

window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();
  void recoverFromStaleChunk();
});

// Explicit production Service Worker registration guard (runs immediately on module startup).
// Never unregisters or clears Cache Storage while offline.
let offlineToastShown = false;
function showOfflineReadyToast(): void {
  if (offlineToastShown || typeof document === 'undefined') return;
  offlineToastShown = true;
  try {
    const existing = document.getElementById('bb-offline-ready-toast');
    if (existing) existing.remove();
    const toast = document.createElement('div');
    toast.id = 'bb-offline-ready-toast';
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');
    toast.textContent = 'Offline mode ready';
    toast.style.cssText =
      'position:fixed;bottom:18px;left:50%;transform:translateX(-50%);z-index:9998;background:#0B2545;color:#FFFFFF;border:1px solid #D99B26;padding:8px 16px;border-radius:9999px;font-size:12px;font-weight:600;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;box-shadow:0 8px 24px rgba(0,0,0,0.28);pointer-events:none;transition:opacity 250ms ease;';
    document.body?.appendChild(toast);
    window.setTimeout(() => {
      toast.style.opacity = '0';
      window.setTimeout(() => toast.remove(), 300);
    }, 3500);
  } catch {
    // Ignore DOM toast errors
  }
}

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  const hadInitialController = Boolean(navigator.serviceWorker.controller);

  const watchInstallingWorker = (worker: ServiceWorker | null) => {
    if (!worker) return;
    worker.addEventListener('statechange', () => {
      if (worker.state === 'installed' && navigator.serviceWorker.controller) {
        worker.postMessage({type: 'SKIP_WAITING'});
      } else if (worker.state === 'activated') {
        showOfflineReadyToast();
      }
    });
  };

  navigator.serviceWorker
    .register('/sw.js', {scope: '/'})
    .then((registration) => {
      watchInstallingWorker(registration.installing);
      registration.addEventListener('updatefound', () => {
        watchInstallingWorker(registration.installing);
      });
    })
    .catch(() => {
      // Keep silent if offline or blocked; never unregister existing SW.
    });

  let swRefreshing = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadInitialController || swRefreshing) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    swRefreshing = true;
    window.location.reload();
  });
}

// Check for standalone public sandboxes BEFORE importing or mounting auth,
// sidebar, header, or IndexedDB write hooks.
const initialParams = new URLSearchParams(window.location.search);
const isPublicVerifySandbox = initialParams.get('verify') === '1';
const isPublicEnrollSandbox = initialParams.get('enroll') === '1';
const isPublicGuideSandbox = initialParams.get('guide') === '1';
const isPublicAboutSandbox = initialParams.get('about') === '1';

const isStandalonePwa =
  typeof window !== 'undefined' &&
  (Boolean(window.matchMedia?.('(display-mode: standalone)')?.matches) ||
    (window.navigator as {standalone?: boolean}).standalone === true);

const rootEl = document.getElementById('root')!;
if (isStandalonePwa) {
  document.documentElement.classList.add('bb-standalone');
  const preMountSplash = document.getElementById('bb-boot-splash');
  if (preMountSplash) {
    preMountSplash.remove();
  }
}
const root = createRoot(rootEl);

function detectFallbackLang(): 'en' | 'om' | 'am' {
  try {
    const paramLang = new URLSearchParams(window.location.search).get('lang')?.toLowerCase();
    if (paramLang === 'om' || paramLang === 'am' || paramLang === 'en') return paramLang;
    const rawMirror = localStorage.getItem(MIRROR_LS_KEY);
    if (rawMirror) {
      const parsed = JSON.parse(rawMirror) as {settings?: {uiLanguage?: string}};
      const saved = parsed?.settings?.uiLanguage?.toLowerCase();
      if (saved === 'om' || saved === 'am' || saved === 'en') return saved;
    }
  } catch {
    // ignore storage parse errors
  }
  return 'en';
}

const OFFLINE_FALLBACK_COPY = {
  en: {
    title: 'Connect Once for Offline Use',
    body: 'Connect to the internet once to download Biftu Bari Portal for offline use',
    retry: 'Retry',
  },
  om: {
    title: 'Haala Offline Fayyadamuuf Walqabsiisaa',
    body: 'Biftu Bari Portal haala offline itti fayyadamuuf si’a tokko interneetiitti walqabsiisaa',
    retry: 'Irra Deebi’ii Yaali',
  },
  am: {
    title: 'ከመስመር ውጭ ለመጠቀም ይገናኙ',
    body: 'ቢፍቱ ባሪ ፖርታልን ከመስመር ውጭ ለመጠቀም አንድ ጊዜ ከኢንተርኔት ጋር ይገናኙ',
    retry: 'እንደገና ሞክር',
  },
} as const;

const IMPORT_TIMEOUT_MS = 3500;

class ImportTimeoutError extends Error {
  constructor() {
    super('Module import timed out');
    this.name = 'ImportTimeoutError';
  }
}

async function importWithTimeout<T>(
  loader: () => Promise<T>,
  timeoutMs = IMPORT_TIMEOUT_MS,
): Promise<T> {
  let timerId: number | undefined;
  try {
    return await Promise.race<T>([
      loader(),
      new Promise<T>((_, reject) => {
        timerId = window.setTimeout(() => reject(new ImportTimeoutError()), timeoutMs);
      }),
    ]);
  } finally {
    if (timerId !== undefined) {
      window.clearTimeout(timerId);
    }
  }
}

function renderOfflineOrLoadError(preferOfflineCopy = false): void {
  try {
    document.getElementById('bb-boot-splash')?.remove();
  } catch {
    // ignore splash removal error
  }

  const isOffline =
    preferOfflineCopy || (typeof navigator !== 'undefined' && navigator.onLine === false);
  if (isOffline) {
    const lang = detectFallbackLang();
    const primary = OFFLINE_FALLBACK_COPY[lang];
    const others = (['en', 'om', 'am'] as const).filter((k) => k !== lang);
    root.render(
      <div
        className="min-h-[100dvh] flex items-center justify-center p-6"
        style={{background: 'var(--app-canvas)'}}
      >
        <div
          className="bb-card max-w-md w-full rounded-2xl p-6 text-center space-y-4 border"
          style={{borderColor: 'var(--border-subtle)'}}
        >
          <h1 className="text-lg font-bold" style={{color: 'var(--brand-primary)'}}>
            {primary.title}
          </h1>
          <p className="text-sm font-medium" style={{color: 'var(--text-primary)'}}>
            {primary.body}
          </p>
          <div className="space-y-1.5 pt-1 text-xs" style={{color: 'var(--text-secondary)'}}>
            {others.map((k) => (
              <p key={k}>{OFFLINE_FALLBACK_COPY[k].body}</p>
            ))}
          </div>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="bb-btn-primary min-h-[44px] px-5 text-sm font-semibold"
          >
            {primary.retry}
          </button>
        </div>
      </div>,
    );
    return;
  }

  root.render(
    <div
      className="min-h-[100dvh] flex items-center justify-center p-6"
      style={{background: 'var(--app-canvas)'}}
    >
      <div
        className="bb-card max-w-md w-full rounded-2xl p-6 text-center space-y-4 border"
        style={{borderColor: 'var(--border-subtle)'}}
      >
        <h1 className="text-lg font-bold" style={{color: 'var(--brand-primary)'}}>
          Unable to Load Biftu Bari Portal
        </h1>
        <p className="text-sm" style={{color: 'var(--text-secondary)'}}>
          A required application file could not be loaded. Please reload the page to retry.
        </p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="bb-btn-primary min-h-[44px] px-5 text-sm font-semibold"
        >
          Retry
        </button>
      </div>
    </div>,
  );
}

async function renderLazyPublicPage(loader: () => Promise<{default: React.FC}>): Promise<void> {
  try {
    const mod = await importWithTimeout(loader, IMPORT_TIMEOUT_MS);
    const Comp = mod.default;
    root.render(<Comp />);
  } catch (err) {
    const timedOut = err instanceof ImportTimeoutError;
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    if (offline || timedOut) {
      renderOfflineOrLoadError(true);
      return;
    }
    const reloaded = await recoverFromStaleChunk();
    if (reloaded) return;
    renderOfflineOrLoadError(false);
  }
}

async function loadAppWithRetry(attempts = 2): Promise<void> {
  const isOfflineStart = typeof navigator !== 'undefined' && navigator.onLine === false;
  const maxAttempts = isOfflineStart ? 1 : attempts;
  let lastError: unknown = null;

  for (let i = 0; i < maxAttempts; i++) {
    try {
      const {default: App} = await importWithTimeout(() => import('./App'), IMPORT_TIMEOUT_MS);
      root.render(<App />);
      try {
        sessionStorage.removeItem(PRELOAD_RELOAD_GUARD_KEY);
      } catch {
        // ignore storage errors
      }
      return;
    } catch (err) {
      lastError = err;
      if (err instanceof ImportTimeoutError || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
        break;
      }
      if (i < maxAttempts - 1) {
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    }
  }

  const timedOut = lastError instanceof ImportTimeoutError;
  const isOfflineNow = typeof navigator !== 'undefined' && navigator.onLine === false;
  if (isOfflineNow || timedOut) {
    renderOfflineOrLoadError(true);
    return;
  }

  const triggeredReload = await recoverFromStaleChunk();
  if (triggeredReload) return;

  renderOfflineOrLoadError(false);
}

if (isPublicVerifySandbox) {
  void renderLazyPublicPage(() =>
    import('./components/PublicVerificationPage').then((m) => ({
      default: m.PublicVerificationPage,
    })),
  );
} else if (isPublicEnrollSandbox) {
  void renderLazyPublicPage(() =>
    import('./components/OnlineEnrollmentPage').then((m) => ({
      default: m.OnlineEnrollmentPage,
    })),
  );
} else if (isPublicGuideSandbox) {
  void renderLazyPublicPage(() =>
    import('./components/PublicGuidePage').then((m) => ({
      default: m.PublicGuidePage,
    })),
  );
} else if (isPublicAboutSandbox) {
  void renderLazyPublicPage(() =>
    import('./components/PublicAboutPage').then((m) => ({
      default: m.PublicAboutPage,
    })),
  );
} else {
  void loadAppWithRetry();
}
