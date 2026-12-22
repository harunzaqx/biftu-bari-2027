import React, {useState} from 'react';
import {Eye, EyeOff, KeyRound, Loader2, X} from 'lucide-react';
import {useSchool} from '../context/SchoolContext';

interface ChangePasswordModalProps {
  onClose: () => void;
}

function validateStrongPassword(pwd: string): string | null {
  if (pwd.length < 8) return 'Password must be at least 8 characters long.';
  const hasLetter = /[A-Za-z]/.test(pwd);
  const hasNumberOrSymbol = /[\d\W_]/.test(pwd);
  if (!hasLetter || !hasNumberOrSymbol) {
    return 'Use a mix of letters and numbers or symbols for stronger security.';
  }
  return null;
}

export const ChangePasswordModal: React.FC<ChangePasswordModalProps> = ({onClose}) => {
  const {session, changeCurrentPassword, showToast} = useSchool();
  const [currentPwd, setCurrentPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [confirmPwd, setConfirmPwd] = useState('');
  const [signOutOthers, setSignOutOthers] = useState(true);
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (!currentPwd) {
      setErrorMsg('Enter your current password.');
      return;
    }
    const strengthErr = validateStrongPassword(newPwd);
    if (strengthErr) {
      setErrorMsg(strengthErr);
      return;
    }
    if (newPwd !== confirmPwd) {
      setErrorMsg('New passwords do not match.');
      return;
    }
    if (newPwd === currentPwd) {
      setErrorMsg('Choose a different password from your current one.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await changeCurrentPassword(currentPwd, newPwd, undefined, signOutOthers);
      if (!res.ok) {
        setErrorMsg(res.message || 'Could not update password.');
        return;
      }
      showToast(res.message);
      setCurrentPwd('');
      setNewPwd('');
      setConfirmPwd('');
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Change Password"
      onClick={onClose}
    >
      <div
        className="bb-card w-full max-w-md rounded-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="px-5 py-3.5 border-b flex items-center justify-between gap-2"
          style={{borderColor: 'var(--border-subtle)'}}
        >
          <div className="flex items-center gap-2 min-w-0">
            <KeyRound className="w-4 h-4 shrink-0" style={{color: 'var(--brand-primary)'}} />
            <h2 className="text-sm sm:text-base font-bold truncate">
              Change Password ({session.username || 'Account'})
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="min-h-[44px] min-w-[44px] -mr-2 flex items-center justify-center rounded-xl hover:bg-[var(--brand-soft)]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div className="space-y-1">
            <label htmlFor="cp-current" className="block text-xs font-semibold">
              Current Password
            </label>
            <div className="relative">
              <input
                id="cp-current"
                type={showCurrent ? 'text' : 'password'}
                value={currentPwd}
                onChange={(e) => setCurrentPwd(e.target.value)}
                autoComplete="current-password"
                placeholder="Enter current password"
                className="bb-input w-full text-[16px] pr-12"
                required
              />
              <button
                type="button"
                onClick={() => setShowCurrent((v) => !v)}
                aria-label={showCurrent ? 'Hide current password' : 'Show current password'}
                className="absolute right-0 top-0 h-[44px] w-[44px] flex items-center justify-center rounded-xl"
                style={{color: 'var(--text-secondary)'}}
              >
                {showCurrent ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div className="space-y-1">
            <label htmlFor="cp-new" className="block text-xs font-semibold">
              New Password (min 8 mixed characters)
            </label>
            <div className="relative">
              <input
                id="cp-new"
                type={showNew ? 'text' : 'password'}
                value={newPwd}
                onChange={(e) => setNewPwd(e.target.value)}
                autoComplete="new-password"
                placeholder="Letters + numbers or symbols"
                className="bb-input w-full text-[16px] pr-12"
                required
              />
              <button
                type="button"
                onClick={() => setShowNew((v) => !v)}
                aria-label={showNew ? 'Hide new password' : 'Show new password'}
                className="absolute right-0 top-0 h-[44px] w-[44px] flex items-center justify-center rounded-xl"
                style={{color: 'var(--text-secondary)'}}
              >
                {showNew ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div className="space-y-1">
            <label htmlFor="cp-confirm" className="block text-xs font-semibold">
              Confirm New Password
            </label>
            <input
              id="cp-confirm"
              type={showNew ? 'text' : 'password'}
              value={confirmPwd}
              onChange={(e) => setConfirmPwd(e.target.value)}
              autoComplete="new-password"
              placeholder="Re-enter new password"
              className="bb-input w-full text-[16px]"
              required
            />
          </div>

          <label className="flex items-center gap-2 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={signOutOthers}
              onChange={(e) => setSignOutOthers(e.target.checked)}
              className="w-4 h-4 rounded"
            />
            <span>Sign out my other devices after changing password</span>
          </label>

          {errorMsg && (
            <p className="text-xs font-medium" role="alert" style={{color: 'var(--status-danger-text)'}}>
              {errorMsg}
            </p>
          )}

          <div className="flex gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="bb-btn-secondary flex-1 min-h-[44px] text-xs font-semibold"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="bb-btn-primary flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 text-xs font-bold"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Updating...</span>
                </>
              ) : (
                <span>Update Password</span>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
