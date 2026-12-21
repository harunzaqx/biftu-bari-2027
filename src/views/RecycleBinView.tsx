import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {AlertCircle, Loader2, RefreshCw, RotateCcw, Trash2} from 'lucide-react';
import {useSchool} from '../context/SchoolContext';
import {
  fetchRemoteRecycleBin,
  type RemoteRecycleBinItem,
} from '../services/adminToolsService';
import {formatDualDate} from '../utils/ethiopianDate';

interface MergedBinRow {
  collection: 'students' | 'teachers';
  recordId: string;
  displayName: string;
  deletedAt: string;
  purgeAt: string;
  daysLeft: number;
  source: 'Both' | 'Local' | 'Cloud';
}

function calcDaysLeft(purgeAtIso: string): number {
  const diffMs = Date.parse(purgeAtIso) - Date.now();
  return Math.max(0, Math.ceil(diffMs / (24 * 60 * 60 * 1000)));
}

export const RecycleBinView: React.FC = () => {
  const {
    snapshot,
    settings,
    isAdmin,
    restoreFromRecycleBin,
    permanentlyDeleteFromRecycleBin,
  } = useSchool();

  const [remoteItems, setRemoteItems] = useState<RemoteRecycleBinItem[]>([]);
  const [loadingRemote, setLoadingRemote] = useState(false);
  const [error, setError] = useState('');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [confirmPurge, setConfirmPurge] = useState<MergedBinRow | null>(null);

  const loadRemote = useCallback(async () => {
    if (!isAdmin) return;
    setLoadingRemote(true);
    setError('');
    const res = await fetchRemoteRecycleBin(settings.cloudSync, settings.deviceId);
    setLoadingRemote(false);
    if (res.ok && res.items) {
      setRemoteItems(res.items);
    } else if (res.error && res.error !== 'Offline') {
      setError(res.error);
    }
  }, [isAdmin, settings.cloudSync, settings.deviceId]);

  useEffect(() => {
    void loadRemote();
  }, [loadRemote]);

  const rows = useMemo<MergedBinRow[]>(() => {
    const map = new Map<string, MergedBinRow>();
    const addLocal = (
      collection: 'students' | 'teachers',
      id: string,
      name: string,
      deletedAt?: string,
      purgeAt?: string,
    ) => {
      if (!deletedAt) return;
      const computedPurge =
        purgeAt || new Date(Date.parse(deletedAt) + 7 * 24 * 60 * 60 * 1000).toISOString();
      map.set(`${collection}:${id}`, {
        collection,
        recordId: id,
        displayName: name,
        deletedAt,
        purgeAt: computedPurge,
        daysLeft: calcDaysLeft(computedPurge),
        source: 'Local',
      });
    };

    for (const s of snapshot.students) {
      addLocal('students', s.id, s.fullName, s.deletedAt, s.purgeAt);
    }
    for (const t of snapshot.teachers) {
      addLocal('teachers', t.id, t.fullName, t.deletedAt, t.purgeAt);
    }

    for (const r of remoteItems) {
      if (r.collection !== 'students' && r.collection !== 'teachers') continue;
      const key = `${r.collection}:${r.recordId}`;
      const existing = map.get(key);
      if (existing) {
        map.set(key, {
          ...existing,
          source: 'Both',
          purgeAt: r.purgeAt || existing.purgeAt,
          daysLeft: typeof r.daysLeft === 'number' ? r.daysLeft : existing.daysLeft,
        });
      } else {
        map.set(key, {
          collection: r.collection,
          recordId: r.recordId,
          displayName: r.displayName || r.recordId,
          deletedAt: r.deletedAt,
          purgeAt: r.purgeAt,
          daysLeft: typeof r.daysLeft === 'number' ? r.daysLeft : calcDaysLeft(r.purgeAt),
          source: 'Cloud',
        });
      }
    }

    return Array.from(map.values()).sort(
      (a, b) => Date.parse(b.deletedAt || '0') - Date.parse(a.deletedAt || '0'),
    );
  }, [snapshot.students, snapshot.teachers, remoteItems]);

  if (!isAdmin) {
    return (
      <div className="bb-card rounded-2xl p-8 text-center text-sm" style={{color: 'var(--text-secondary)'}}>
        Recycle Bin is restricted to school Administrators.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="bb-card rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold" style={{color: 'var(--brand-primary)'}}>
            Recycle Bin (7-Day Retention)
          </h1>
          <p className="text-xs" style={{color: 'var(--text-secondary)'}}>
            Deleted students and teachers stay recoverable for 7 days before permanent automatic purge.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadRemote()}
          disabled={loadingRemote}
          className="bb-btn-secondary min-h-[44px] px-4 text-xs font-semibold inline-flex items-center justify-center gap-1.5 shrink-0"
        >
          <RefreshCw className={`w-4 h-4 ${loadingRemote ? 'animate-spin' : ''}`} />
          <span>Refresh Cloud Bin</span>
        </button>
      </div>

      {error && (
        <div
          className="p-3.5 rounded-2xl border text-xs flex items-center gap-2"
          style={{
            backgroundColor: 'var(--status-danger-bg)',
            borderColor: 'var(--status-danger-border)',
            color: 'var(--status-danger-text)',
          }}
        >
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {rows.length === 0 ? (
        <div className="bb-card rounded-2xl p-10 text-center space-y-2">
          <Trash2 className="w-8 h-8 mx-auto opacity-40" />
          <p className="text-sm font-bold">Recycle Bin is empty</p>
          <p className="text-xs" style={{color: 'var(--text-muted)'}}>
            No deleted student or teacher records are waiting for recovery.
          </p>
        </div>
      ) : (
        <div className="bb-card rounded-2xl divide-y overflow-hidden" style={{borderColor: 'var(--border-subtle)'}}>
          {rows.map((row) => {
            const key = `${row.collection}:${row.recordId}`;
            const busy = busyKey === key;
            return (
              <div
                key={key}
                className="p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-sm" style={{color: 'var(--brand-primary)'}}>
                      {row.displayName}
                    </span>
                    <span
                      className="px-2 py-0.5 rounded-md text-[11px] font-bold"
                      style={{backgroundColor: 'var(--brand-soft)', color: 'var(--brand-primary)'}}
                    >
                      {row.collection === 'students' ? 'Student' : 'Teacher'}
                    </span>
                    <span
                      className="px-2 py-0.5 rounded-md text-[11px] font-semibold"
                      style={{
                        backgroundColor:
                          row.daysLeft <= 1
                            ? 'var(--status-danger-bg)'
                            : 'var(--status-warning-bg)',
                        color:
                          row.daysLeft <= 1
                            ? 'var(--status-danger-text)'
                            : 'var(--status-warning-text)',
                      }}
                    >
                      {row.daysLeft} day{row.daysLeft === 1 ? '' : 's'} left
                    </span>
                  </div>
                  <div className="text-xs" style={{color: 'var(--text-muted)'}}>
                    <span className="font-mono">{row.recordId}</span> · Deleted{' '}
                    {formatDualDate(row.deletedAt)} · {row.source}
                  </div>
                </div>

                <div className="flex flex-wrap gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      setBusyKey(key);
                      try {
                        await restoreFromRecycleBin(row.collection, row.recordId);
                        await loadRemote();
                      } finally {
                        setBusyKey(null);
                      }
                    }}
                    className="bb-btn-secondary min-h-[44px] px-3.5 text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    {busy ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <RotateCcw className="w-4 h-4" />
                    )}
                    <span>Restore</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setConfirmPurge(row)}
                    className="min-h-[44px] px-3.5 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5"
                    style={{
                      backgroundColor: 'var(--status-danger-bg)',
                      borderColor: 'var(--status-danger-border)',
                      color: 'var(--status-danger-text)',
                    }}
                  >
                    <Trash2 className="w-4 h-4" />
                    <span>Delete Permanently</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {confirmPurge && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
          onClick={() => setConfirmPurge(null)}
        >
          <div
            className="bb-card max-w-md w-full rounded-2xl p-5 space-y-4 border"
            style={{borderColor: 'var(--status-danger-border)'}}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-1">
              <h2 className="text-base font-bold" style={{color: 'var(--status-danger-text)'}}>
                Delete Permanently?
              </h2>
              <p className="text-xs leading-relaxed" style={{color: 'var(--text-secondary)'}}>
                This permanently removes <strong>{confirmPurge.displayName}</strong> ({confirmPurge.recordId})
                from IndexedDB, Cloud D1, linked login credentials, and stored R2 media files. This cannot be undone.
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmPurge(null)}
                className="bb-btn-secondary min-h-[44px] px-4 text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyKey === `${confirmPurge.collection}:${confirmPurge.recordId}`}
                onClick={async () => {
                  const target = confirmPurge;
                  const key = `${target.collection}:${target.recordId}`;
                  setBusyKey(key);
                  try {
                    const res = await permanentlyDeleteFromRecycleBin(
                      target.collection,
                      target.recordId,
                    );
                    if (res.ok) {
                      setConfirmPurge(null);
                      await loadRemote();
                    } else {
                      setError(res.message);
                    }
                  } finally {
                    setBusyKey(null);
                  }
                }}
                className="min-h-[44px] px-4 rounded-xl text-xs font-bold text-white bg-[#B91C1C]"
              >
                Confirm Permanent Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default RecycleBinView;

