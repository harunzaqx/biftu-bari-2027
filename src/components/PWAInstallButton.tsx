import React, {useState} from 'react';
import {Download, Smartphone} from 'lucide-react';
import {usePWAInstall} from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC<{compact?: boolean}> = ({compact = false}) => {
  const {isInstallable, isInstalled, isIOS, install} = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className={`bb-btn-secondary inline-flex items-center gap-2 text-xs whitespace-nowrap shrink-0 ${
          compact ? 'px-2.5 py-2' : 'w-full justify-center'
        }`}
      >
        <Download className="w-4 h-4 shrink-0" />
        <span>Install App</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className={`bb-btn-secondary inline-flex items-center gap-2 text-xs whitespace-nowrap shrink-0 ${
            compact ? 'px-2.5 py-2' : 'w-full justify-center'
          }`}
        >
          <Smartphone className="w-4 h-4 shrink-0" />
          <span>Install on iOS</span>
        </button>

        {showIOSGuide && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Install on iPhone or iPad"
          >
            <div className="bb-card w-full max-w-sm rounded-2xl p-6 space-y-4">
              <h3 className="text-base font-bold">Install on iPhone / iPad</h3>
              <ol className="text-sm space-y-2 list-decimal pl-5" style={{color: 'var(--text-secondary)'}}>
                <li>Tap the <strong>Share</strong> button in Safari.</li>
                <li>Select <strong>Add to Home Screen</strong>.</li>
                <li>Tap <strong>Add</strong> for offline launcher access.</li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="bb-btn-primary w-full"
              >
                Close
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
