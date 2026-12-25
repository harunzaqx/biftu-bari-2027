import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {Clock, Crown, LockOpen, RefreshCw, ShieldAlert, Trash2, Unlock} from 'lucide-react';
import {useSchool} from '../context/SchoolContext';
import type {LockedSignInAccountEntry} from '../services/indexedDb';
import {clearCloudAuthLockout} from '../services/sovereignService';

const COOLDOWN_PRESETS: Array<{minutes: number; label: string; desc: string}> = [
  {minutes: 0, label: '0 min', desc: 'Allow Resend Immediately'},
  {minutes: 1, label: '1 min', desc: '1-min wait'},
  {minutes: 2, label: '2 min', desc: '2-min wait'},
  {minutes: 5, label: '5 min', desc: 'Default'},
];

function formatRemaining(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return m > 0 ? `${m}m ${String(rem).padStart(2, '0')}s` : `${rem}s`;
}

export const MasterLockoutOverrideCard: React.FC = () => {
  const {
    snapshot,
    settings,
    isMasterAdmin,
    session,
    isOnline,
    getLockedSignInAccounts,
    clearSignInLockout,
    showToast,
  } = useSchool();

  const [selectedUsername, setSelectedUsername] = useState<string>('');
  const [cooldownMinutes, setCooldownMinutes] = useState<number>(0);
  const [lockouts, setLockouts] = useState<LockedSignInAccountEntry[]>([]);
  const [busyAction, setBusyAction] = useState<'unlock' | 'clear-all' | 'cooldown' | null>(null);
  const [feedback, setFeedback] = useState<{ok: boolean; message: string} | null>(null);

  const isMaster =
    (isMasterAdmin ||
      session.role === 'MASTER_ADMIN' ||
      session.username?.trim().toLowerCase() === 'harun_zaqx') &&
    !session.impersonatingRole;

  const refreshLockouts = useCallback(async () => {
    try {
      const list = await getLockedSignInAccounts();
      setLockouts(list);
    } catch {
      // ignore read errors
    }
  }, [getLockedSignInAccounts]);

  useEffect(() => {
    if (!isMaster) return;
    void refreshLockouts();
    const id = window.setInterval(() => {
      void refreshLockouts();
    }, 1000);
    return () => window.clearInterval(id);
  }, [isMaster, refreshLockouts]);

  const accountOptions = useMemo(() => {
    const creds = snapshot.credentials
      .filter((c) => !c.deletedAt && c.role !== 'MASTER_ADMIN')
      .map((c) => ({
        username: c.username,
        label: `${c.displayName} (${c.username} • ${c.role})`,
      }));
    const seen = new Set(creds.map((c) => c.username.trim().toLowerCase()));
    snapshot.students
      .filter((s) => !s.deletedAt && s.registrationStatus === 'Active')
      .slice(0, 60)
      .forEach((s) => {
        const key = s.id.trim().toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          creds.push({
            username: s.id,
            label: `${s.fullName} (${s.id} • Student)`,
          });
        }
      });
    return creds;
  }, [snapshot.credentials, snapshot.students]);

  if (!isMaster) return null;

  const cleanTarget = selectedUsername.trim();
  const activeTargetLock = cleanTarget
    ? lockouts.find(
        (l) => l.username.trim().toLowerCase() === cleanTarget.toLowerCase(),
      ) || null
    : null;
  const activeLockedList = lockouts.filter((l) => l.remainingSeconds > 0);

  const handleUnlockSingle = async () => {
    setFeedback(null);
    if (!cleanTarget) {
      setFeedback({ok: false, message: 'Pick or enter a username or Student ID first.'});
      return;
    }
    setBusyAction('unlock');
    try {
      const localRes = await clearSignInLockout(cleanTarget);
      let cloudMsg = '';
      if (isOnline && settings.cloudSync.endpointUrl?.trim()) {
        const cloudRes = await clearCloudAuthLockout(settings.cloudSync, settings.deviceId, {
          username: cleanTarget,
          clearSignInLockout: true,
        });
        cloudMsg = cloudRes.ok
          ? ' Cloud sign-in rate limit cleared & logged.'
          : ` (Cloud note: ${cloudRes.error || 'offline'})`;
      }
      await refreshLockouts();
      setFeedback({
        ok: true,
        message: `${localRes.message}${cloudMsg}`,
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleClearAll = async () => {
    setFeedback(null);
    setBusyAction('clear-all');
    try {
      const localRes = await clearSignInLockout(undefined);
      let cloudMsg = '';
      if (isOnline && settings.cloudSync.endpointUrl?.trim()) {
        const cloudRes = await clearCloudAuthLockout(settings.cloudSync, settings.deviceId, {
          clearSignInLockout: true,
        });
        cloudMsg = cloudRes.ok
          ? ' All cloud sign-in lockouts cleared.'
          : ` (Cloud note: ${cloudRes.error || 'offline'})`;
      }
      await refreshLockouts();
      setFeedback({
        ok: true,
        message: `${localRes.message}${cloudMsg}`,
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleApplyCooldown = async () => {
    setFeedback(null);
    if (!cleanTarget) {
      setFeedback({ok: false, message: 'Enter or select a username or Student ID first.'});
      return;
    }
    if (!isOnline) {
      setFeedback({
        ok: false,
        message: 'Connect online to update the password-reset resend cooldown on Cloudflare D1.',
      });
      return;
    }
    setBusyAction('cooldown');
    try {
      const res = await clearCloudAuthLockout(settings.cloudSync, settings.deviceId, {
        username: cleanTarget,
        clearResetCooldown: true,
        customCooldownMinutes: cooldownMinutes,
      });
      if (!res.ok) {
        setFeedback({ok: false, message: res.error || 'Could not update resend cooldown.'});
        return;
      }
      const msg =
        cooldownMinutes === 0
          ? `Resend cooldown cleared for ${cleanTarget} — immediate resend allowed.`
          : `Resend cooldown set to ${cooldownMinutes} min for ${cleanTarget} and recorded in Audit Ledger.`;
      showToast(msg);
      setFeedback({ok: true, message: msg});
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <section
      className="rounded-2xl border p-4 space-y-4"
      style={{
        borderColor: 'var(--brand-accent, #D99B26)',
        backgroundColor: 'var(--surface-card)',
      }}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-0.5 min-w-0">
          <h4 className="text-sm font-bold flex items-center gap-2">
            <Crown className="w-4 h-4 shrink-0" style={{color: 'var(--brand-accent, #D99B26)'}} />
            <span>Master Override: Sign-In Lockout &amp; Reset Cooldown</span>
          </h4>
          <p className="text-xs" style={{color: 'var(--text-secondary)'}}>
            Immediately lift 5m / 15m brute-force sign-in lockouts and clear or adjust the password-reset resend timer for any account.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void refreshLockouts()}
          className="min-h-[36px] px-2.5 rounded-xl border text-[11px] font-semibold inline-flex items-center gap-1 shrink-0"
          style={{
            borderColor: 'var(--border-subtle)',
            backgroundColor: 'var(--surface-elevated)',
            color: 'var(--text-secondary)',
          }}
        >
          <RefreshCw className="w-3.5 h-3.5 shrink-0" />
          <span>Refresh</span>
        </button>
      </div>

      {/* Currently Locked Local Accounts Quick Chips */}
      {activeLockedList.length > 0 && (
        <div
          className="rounded-xl border p-2.5 space-y-1.5"
          style={{
            backgroundColor: 'var(--status-warning-bg, rgba(245,158,11,0.1))',
            borderColor: 'var(--status-warning-border, rgba(245,158,11,0.45))',
          }}
        >
          <div className="text-[11px] font-bold flex items-center gap-1.5" style={{color: 'var(--status-warning-text, #FDE68A)'}}>
            <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
            <span>Active Local Lockouts ({activeLockedList.length})</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {activeLockedList.map((entry) => (
              <button
                key={entry.username}
                type="button"
                onClick={() => setSelectedUsername(entry.username)}
                className="px-2.5 py-1 rounded-lg border text-[11px] font-semibold tabular-data"
                style={{
                  backgroundColor: 'var(--surface-card)',
                  borderColor: 'var(--status-warning-border, rgba(245,158,11,0.5))',
                  color: 'var(--text-primary)',
                }}
              >
                {entry.username} • {formatRemaining(entry.remainingSeconds)}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 1. Target Account Selector + Free-Text Username/Student ID */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className="min-w-0 space-y-1">
          <label
            htmlFor="override-account-select"
            className="block text-xs font-semibold"
            style={{color: 'var(--text-secondary)'}}
          >
            Select Account (Admin / Teacher / Student)
          </label>
          <select
            id="override-account-select"
            value={
              accountOptions.some((o) => o.username.toLowerCase() === cleanTarget.toLowerCase())
                ? accountOptions.find((o) => o.username.toLowerCase() === cleanTarget.toLowerCase())?.username || ''
                : ''
            }
            onChange={(e) => {
              if (e.target.value) setSelectedUsername(e.target.value);
            }}
            className="bb-input text-[16px]"
          >
            <option value="">— Choose account or type below —</option>
            {accountOptions.map((opt) => (
              <option key={opt.username} value={opt.username}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        <div className="min-w-0 space-y-1">
          <label
            htmlFor="override-username-input"
            className="block text-xs font-semibold"
            style={{color: 'var(--text-secondary)'}}
          >
            Username or Student ID
          </label>
          <input
            id="override-username-input"
            type="text"
            value={selectedUsername}
            onChange={(e) => setSelectedUsername(e.target.value)}
            placeholder="e.g., Biftu2019 or ENR-2019-0001"
            className="bb-input text-[16px] font-mono"
          />
          {activeTargetLock && activeTargetLock.remainingSeconds > 0 && (
            <div
              className="inline-flex items-center gap-1.5 mt-1 px-2.5 py-0.5 rounded-md border text-[11px] font-bold tabular-data"
              style={{
                backgroundColor: 'var(--status-danger-bg)',
                color: 'var(--status-danger-text)',
                borderColor: 'var(--status-danger-border)',
              }}
            >
              <LockOpen className="w-3 h-3 shrink-0" />
              <span>Locked: {formatRemaining(activeTargetLock.remainingSeconds)} remaining</span>
            </div>
          )}
        </div>
      </div>

      {/* 2. Resend Cooldown Duration Selector */}
      <div className="space-y-1.5">
        <span className="block text-xs font-semibold" style={{color: 'var(--text-secondary)'}}>
          Password-Reset Resend Cooldown Timer
        </span>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {COOLDOWN_PRESETS.map((preset) => {
            const active = cooldownMinutes === preset.minutes;
            return (
              <button
                key={preset.minutes}
                type="button"
                onClick={() => setCooldownMinutes(preset.minutes)}
                className="min-h-[44px] px-2.5 py-1.5 rounded-xl border text-left transition-colors"
                style={
                  active
                    ? {
                        backgroundColor: 'var(--brand-primary)',
                        borderColor: 'var(--brand-accent, #D99B26)',
                        color: 'var(--text-on-brand, #FFFFFF)',
                      }
                    : {
                        backgroundColor: 'var(--surface-elevated)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-primary)',
                      }
                }
              >
                <div className="text-xs font-bold tabular-data">{preset.label}</div>
                <div className="text-[10px] opacity-80 leading-tight">{preset.desc}</div>
              </button>
            );
          })}
        </div>
      </div>

      {/* 3. Action Buttons */}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busyAction !== null || !cleanTarget}
          onClick={() => void handleUnlockSingle()}
          className="bb-btn-primary min-h-[44px] px-4 text-xs inline-flex items-center gap-1.5 disabled:opacity-60"
        >
          <Unlock className="w-4 h-4 shrink-0" />
          <span>{busyAction === 'unlock' ? 'Unlocking...' : 'Unlock Sign-In Now'}</span>
        </button>

        <button
          type="button"
          disabled={busyAction !== null || !cleanTarget}
          onClick={() => void handleApplyCooldown()}
          className="bb-btn-secondary min-h-[44px] px-4 text-xs inline-flex items-center gap-1.5 disabled:opacity-60"
        >
          <Clock className="w-4 h-4 shrink-0" />
          <span>
            {busyAction === 'cooldown'
              ? 'Applying...'
              : 'Apply Reset Resend Timer'}
          </span>
        </button>

        <button
          type="button"
          disabled={busyAction !== null}
          onClick={() => void handleClearAll()}
          className="bb-btn-secondary min-h-[44px] px-3.5 text-xs inline-flex items-center gap-1.5 disabled:opacity-60"
        >
          <Trash2 className="w-4 h-4 shrink-0" />
          <span>{busyAction === 'clear-all' ? 'Clearing...' : 'Clear All Lockouts'}</span>
        </button>
      </div>

      {feedback && (
        <div
          role="status"
          className="px-3 py-2 rounded-xl border text-xs font-medium"
          style={
            feedback.ok
              ? {
                  backgroundColor: 'var(--status-success-bg)',
                  color: 'var(--status-success-text)',
                  borderColor: 'var(--status-success-border)',
                }
              : {
                  backgroundColor: 'var(--status-danger-bg)',
                  color: 'var(--status-danger-text)',
                  borderColor: 'var(--status-danger-border)',
                }
          }
        >
          {feedback.message}
        </div>
      )}
    </section>
  );
};
