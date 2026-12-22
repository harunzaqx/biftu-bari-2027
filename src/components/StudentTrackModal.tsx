import React, {useEffect, useState} from 'react';
import {Eye, EyeOff, Loader2, Lock, X} from 'lucide-react';
import {StudentTrackView} from './StudentTrackView';
import {buildLocalStudentTrackData, fetchStudentTrackData} from '../services/syncEngine';
import type {SchoolDatabaseSnapshot, StudentTrackData} from '../types/school';
import {verifyCredentialPassword} from '../utils/crypto';

interface StudentTrackModalProps {
  initialEnrollmentCode: string;
  endpointUrl: string;
  /**
   * Optional snapshot for offline same-device verification inside the internal
   * QrScannerModal ONLY. Never pass this from standalone ?verify=1 pages.
   */
  offlineSnapshot?: SchoolDatabaseSnapshot;
  onAuthenticatedChange?: (authenticated: boolean) => void;
  onClose: () => void;
}

/**
 * Compact Student Self-Tracking password gate opened from the "Track" button
 * on QR verification result cards.
 */
export const StudentTrackModal: React.FC<StudentTrackModalProps> = ({
  initialEnrollmentCode,
  endpointUrl,
  offlineSnapshot,
  onAuthenticatedChange,
  onClose,
}) => {
  const [enrollmentCode, setEnrollmentCode] = useState(initialEnrollmentCode);
  const [password, setPassword] = useState('');
  const [verifiedPassword, setVerifiedPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [studentData, setStudentData] = useState<StudentTrackData | null>(null);

  useEffect(() => {
    onAuthenticatedChange?.(Boolean(studentData));
  }, [studentData, onAuthenticatedChange]);

  useEffect(() => {
    const hide = () => setShowPassword(false);
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') hide();
    };
    window.addEventListener('blur', hide);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('blur', hide);
      document.removeEventListener('visibilitychange', onVisibility);
      setShowPassword(false);
      setPassword('');
      setVerifiedPassword('');
      onAuthenticatedChange?.(false);
    };
  }, [onAuthenticatedChange]);

  const handleClose = () => {
    setPassword('');
    setVerifiedPassword('');
    setStudentData(null);
    onAuthenticatedChange?.(false);
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCode = enrollmentCode.trim();
    const submittedPwd = password;
    setShowPassword(false);
    setErrorMsg('');

    if (!cleanCode || !submittedPwd) {
      setErrorMsg('Invalid credentials.');
      return;
    }

    setSubmitting(true);
    try {
      const remote = await fetchStudentTrackData(endpointUrl, cleanCode, submittedPwd);
      if (remote.ok && remote.student) {
        setPassword('');
        setVerifiedPassword(submittedPwd);
        setStudentData(remote.student);
        return;
      }

      if (remote.networkError && offlineSnapshot) {
        const target = cleanCode.toUpperCase();
        const cred = offlineSnapshot.credentials.find(
          (c) =>
            !c.deletedAt &&
            !c.disabled &&
            c.role === 'Student' &&
            (c.studentId?.trim().toUpperCase() === target ||
              c.username.trim().toUpperCase() === target),
        );
        if (cred && (await verifyCredentialPassword(cred, submittedPwd))) {
          const localData = buildLocalStudentTrackData(
            offlineSnapshot,
            cred.studentId || cleanCode,
          );
          if (localData) {
            setPassword('');
            setVerifiedPassword('');
            setStudentData(localData);
            return;
          }
        }
        setPassword('');
        setErrorMsg('Invalid credentials.');
        return;
      }

      setPassword('');
      setErrorMsg(remote.networkError ? 'Unable to verify right now. Please try again online.' : 'Invalid credentials.');
    } catch {
      setPassword('');
      setErrorMsg('Invalid credentials.');
    } finally {
      setSubmitting(false);
    }
  };

  if (studentData) {
    return (
      <div
        className="fixed inset-0 z-50 overflow-y-auto p-3 sm:p-6"
        style={{backgroundColor: 'var(--app-canvas)'}}
        role="dialog"
        aria-modal="true"
        aria-label="Student Self-Tracking"
      >
        <div className="max-w-4xl mx-auto">
          <StudentTrackView
            data={studentData}
            endpointUrl={endpointUrl}
            studentPassword={verifiedPassword}
            onExit={handleClose}
            exitLabel="Back to Verification"
            isModal
          />
        </div>
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Track Student Status"
      onClick={onClose}
    >
      <div
        className="bb-card w-full max-w-sm rounded-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="px-5 py-3.5 border-b flex items-center justify-between gap-2"
          style={{borderColor: 'var(--border-subtle)'}}
        >
          <div className="flex items-center gap-2 min-w-0">
            <Lock className="w-4 h-4 shrink-0" style={{color: 'var(--brand-primary)'}} />
            <h3 className="font-bold text-sm sm:text-base truncate">Student Self-Tracking</h3>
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
          <p className="text-xs" style={{color: 'var(--text-secondary)'}}>
            Enter the student&apos;s enrollment ID and portal password to view read-only marks and ID status.
          </p>

          <div className="space-y-1.5">
            <label
              htmlFor="track-enrollment-code"
              className="block text-xs font-semibold"
            >
              Student ID
            </label>
            <input
              id="track-enrollment-code"
              type="text"
              value={enrollmentCode}
              onChange={(e) => setEnrollmentCode(e.target.value)}
              placeholder="e.g., ENR-2019-0001"
              autoComplete="username"
              className="bb-input w-full text-[16px] tabular-data"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="track-password" className="block text-xs font-semibold">
              Portal Password
            </label>
            <div className="relative">
              <input
                id="track-password"
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                onBlur={() => setShowPassword(false)}
                placeholder="e.g., Enter portal password"
                autoComplete="current-password"
                className="bb-input w-full text-[16px] pl-3 pr-12"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-0 top-0 h-[44px] w-[44px] flex items-center justify-center rounded-xl"
                style={{color: 'var(--text-secondary)'}}
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {errorMsg && (
            <p
              className="text-xs font-medium"
              role="alert"
              style={{color: 'var(--status-danger-text)'}}
            >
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
              className="bb-btn-primary flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 text-xs font-semibold"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Checking...</span>
                </>
              ) : (
                <span>Track</span>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
