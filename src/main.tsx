import {createRoot} from 'react-dom/client';
import {PublicVerificationPage} from './components/PublicVerificationPage';
import './index.css';

// Check for Public QR Verification Sandbox BEFORE importing or mounting auth,
// sidebar, header, or IndexedDB write hooks.
const isPublicVerifySandbox =
  new URLSearchParams(window.location.search).get('verify') === '1';

const rootEl = document.getElementById('root')!;

const root = createRoot(rootEl);

async function loadAppWithRetry(attempts = 3): Promise<void> {
  let lastError: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      const {default: App} = await import('./App');
      root.render(<App />);
      return;
    } catch (err) {
      lastError = err;
      if (i < attempts - 1) {
        await new Promise((resolve) => setTimeout(resolve, 400 * (i + 1)));
      }
    }
  }

  console.error('Failed to load application module:', lastError);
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
          Reload Page
        </button>
      </div>
    </div>,
  );
}

if (isPublicVerifySandbox) {
  root.render(<PublicVerificationPage />);
} else {
  void loadAppWithRetry();
}

