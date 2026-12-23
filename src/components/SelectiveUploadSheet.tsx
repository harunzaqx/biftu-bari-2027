import React, {useEffect, useMemo, useState} from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CloudUpload,
  Loader2,
  Trash2,
  X,
} from 'lucide-react';
import type {SyncCollectionName, SyncOutboxItem} from '../types/school';

export type RowUploadState = 'idle' | 'uploading' | 'uploaded' | 'failed';

export interface SelectiveUploadBatchOutcome {
  ok: boolean;
  message: string;
  succeededCount: number;
  failedCount: number;
  results: Record<string, {key: string; ok: boolean; reason?: string}>;
}

interface SelectiveUploadSheetProps {
  open: boolean;
  outbox: SyncOutboxItem[];
  isUploading: boolean;
  onClose: () => void;
  onUploadSelected: (
    selectedKeys: string[],
    onItemProgress?: (key: string, state: 'uploading' | 'uploaded' | 'failed', reason?: string) => void,
  ) => Promise<SelectiveUploadBatchOutcome>;
  onDiscardExcluded: (excludedKeys: string[]) => Promise<void>;
  onClearQueue?: () => Promise<void>;
  onSetAutoSyncPaused?: (keys: string[], paused: boolean) => void | Promise<void>;
}

const COLLECTION_LABELS: Record<SyncCollectionName, string> = {
  students: 'Students',
  teachers: 'Teachers',
  classFolders: 'Class Folders',
  subjects: 'Subjects',
  marks: 'Marks & Grades',
  attendance: 'Attendance',
  timetable: 'Timetable',
  examSchedules: 'Exam Schedules',
  academicArchives: 'Academic Archives',
  schoolYearHistory: 'Year History',
  previousTranscripts: 'Previous Transcripts',
  directorLogs: 'Director Logs & Letters',
  directorOffice: 'Director Office',
  settings: 'School Settings',
  media: 'Media Assets',
  credentials: 'Account Credentials',
};

export function deduplicateOutboxItems(items: SyncOutboxItem[]): SyncOutboxItem[] {
  const map = new Map<string, SyncOutboxItem>();
  for (const item of items) {
    const key = `${item.collection}:${item.recordId}`;
    const prev = map.get(key);
    if (!prev || Date.parse(item.updatedAt || '') >= Date.parse(prev.updatedAt || '')) {
      map.set(key, item);
    }
  }
  return Array.from(map.values());
}

/**
 * Returns a strictly zero-PII summary label for Selective Cloud Upload Preview.
 * Never exposes secrets, salts, hashes, FIN, FAN, phone numbers, or addresses.
 */
function buildSafeItemLabel(item: SyncOutboxItem): string {
  const payload =
    item.payload && typeof item.payload === 'object'
      ? (item.payload as Record<string, unknown>)
      : null;

  if (item.collection === 'media') {
    if (item.recordId === 'schoolLogo') return 'School Crest Logo';
    if (item.recordId === 'schoolStamp') return 'Official School Seal / Stamp';
    if (item.recordId === 'directorStamp') return 'Director Approval Stamp';
    if (item.recordId === 'directorSignature') return 'Director Signature';
    if (item.recordId === 'campusPhoto') return 'Campus Photo (Sign-In Background)';
    return `Media Asset (${item.recordId})`;
  }
  if (item.collection === 'settings') {
    if (item.recordId === 'campusPhoto') return 'Campus Photo (Sign-In Background)';
    if (item.recordId === 'schoolLogo') return 'School Crest Logo';
    return `School Settings (${item.recordId})`;
  }
  if (item.collection === 'credentials') {
    const role = typeof payload?.role === 'string' ? payload.role : 'Account';
    return `${role} Credential (${item.recordId})`;
  }
  if (item.collection === 'students' || item.collection === 'teachers') {
    const name = typeof payload?.fullName === 'string' ? payload.fullName.trim() : '';
    return name ? `${name} (${item.recordId})` : item.recordId;
  }
  if (item.collection === 'subjects') {
    const name = typeof payload?.name === 'string' ? payload.name.trim() : '';
    return name ? `${name} (${item.recordId})` : item.recordId;
  }
  if (item.collection === 'classFolders') {
    const label = typeof payload?.label === 'string' ? payload.label.trim() : '';
    return label || item.recordId;
  }
  if (item.collection === 'directorLogs') {
    const title = typeof payload?.title === 'string' ? payload.title.trim() : '';
    return title || item.recordId;
  }
  return item.recordId;
}

export const SelectiveUploadSheet: React.FC<SelectiveUploadSheetProps> = ({
  open,
  outbox,
  isUploading,
  onClose,
  onUploadSelected,
  onDiscardExcluded,
  onClearQueue,
  onSetAutoSyncPaused,
}) => {
  const liveDeduped = useMemo(() => deduplicateOutboxItems(outbox), [outbox]);

  // Snapshot display items during an active/completed run so succeeded rows remain visible with "Uploaded" badge
  const [sessionItems, setSessionItems] = useState<SyncOutboxItem[] | null>(null);
  const [selectedSet, setSelectedSet] = useState<Set<string>>(() => new Set());
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const [localBusy, setLocalBusy] = useState(false);
  const [rowStatus, setRowStatus] = useState<
    Record<string, {state: RowUploadState; reason?: string}>
  >({});
  const [batchSummary, setBatchSummary] = useState<{
    ok: boolean;
    message: string;
    succeededCount: number;
    failedCount: number;
  } | null>(null);

  const displayItems = useMemo(() => {
    if (!sessionItems) return liveDeduped;
    const merged = new Map<string, SyncOutboxItem>();
    for (const item of sessionItems) {
      merged.set(`${item.collection}:${item.recordId}`, item);
    }
    for (const item of liveDeduped) {
      const k = `${item.collection}:${item.recordId}`;
      if (!merged.has(k)) merged.set(k, item);
    }
    return Array.from(merged.values());
  }, [sessionItems, liveDeduped]);

  const allKeys = useMemo(
    () => displayItems.map((i) => `${i.collection}:${i.recordId}`),
    [displayItems],
  );
  const pendingKeySet = useMemo(
    () => new Set(liveDeduped.map((i) => `${i.collection}:${i.recordId}`)),
    [liveDeduped],
  );

  // Reset UI cleanly whenever the sheet opens or closes
  useEffect(() => {
    if (open) {
      const freshActiveKeys = deduplicateOutboxItems(outbox)
        .filter((i) => !i.autoSyncPaused)
        .map((i) => `${i.collection}:${i.recordId}`);
      setSessionItems(null);
      setSelectedSet(new Set(freshActiveKeys));
      setExpandedGroups({});
      setConfirmDiscardOpen(false);
      setRowStatus({});
      setBatchSummary(null);
      setLocalBusy(false);
    } else {
      setSessionItems(null);
      setExpandedGroups({});
      setConfirmDiscardOpen(false);
      setRowStatus({});
      setBatchSummary(null);
      setLocalBusy(false);
    }
    // Intentionally reset only on open toggle so immediate outbox removals don't wipe status badges
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const grouped = useMemo(() => {
    const map = new Map<SyncCollectionName, SyncOutboxItem[]>();
    for (const item of displayItems) {
      const list = map.get(item.collection) || [];
      list.push(item);
      map.set(item.collection, list);
    }
    return Array.from(map.entries()).sort((a, b) =>
      (COLLECTION_LABELS[a[0]] || a[0]).localeCompare(COLLECTION_LABELS[b[0]] || b[0]),
    );
  }, [displayItems]);

  if (!open) return null;

  const busy = isUploading || localBusy;
  const selectablePendingKeys = allKeys.filter((k) => pendingKeySet.has(k));
  const selectedCount = selectablePendingKeys.filter((k) => selectedSet.has(k)).length;
  const excludedKeys = selectablePendingKeys.filter((k) => !selectedSet.has(k));
  const failedKeys = selectablePendingKeys.filter(
    (k) => rowStatus[k]?.state === 'failed',
  );

  const toggleItem = (key: string) => {
    if (busy || !pendingKeySet.has(key)) return;
    const willSelect = !selectedSet.has(key);
    setSelectedSet((prev) => {
      const next = new Set(prev);
      if (willSelect) next.add(key);
      else next.delete(key);
      return next;
    });
    void onSetAutoSyncPaused?.([key], !willSelect);
  };

  const toggleGroup = (items: SyncOutboxItem[]) => {
    if (busy) return;
    const keys = items
      .map((i) => `${i.collection}:${i.recordId}`)
      .filter((k) => pendingKeySet.has(k));
    if (keys.length === 0) return;
    const allChecked = keys.every((k) => selectedSet.has(k));
    setSelectedSet((prev) => {
      const next = new Set(prev);
      for (const k of keys) {
        if (allChecked) next.delete(k);
        else next.add(k);
      }
      return next;
    });
    void onSetAutoSyncPaused?.(keys, allChecked);
  };

  const runUploadKeys = async (keysToUpload: string[]) => {
    if (busy) return;
    if (displayItems.length > 0 && keysToUpload.length === 0) return;

    // Keep current items visible during & after the run so Uploaded badges stay legible
    setSessionItems((prev) => prev || displayItems);
    setBatchSummary(null);
    setConfirmDiscardOpen(false);
    setLocalBusy(true);

    try {
      const outcome = await onUploadSelected(keysToUpload, (key, state, reason) => {
        setRowStatus((prev) => ({
          ...prev,
          [key]: {state, reason},
        }));
        if (state === 'failed') {
          const collection = key.split(':')[0];
          if (collection) {
            setExpandedGroups((prev) => ({...prev, [collection]: true}));
          }
        }
        if (state === 'uploaded') {
          setSelectedSet((prev) => {
            const next = new Set(prev);
            next.delete(key);
            return next;
          });
        }
      });

      setBatchSummary({
        ok: outcome.ok,
        message: outcome.message,
        succeededCount: outcome.succeededCount,
        failedCount: outcome.failedCount,
      });

      // Ensure failed groups are expanded so reasons are immediately visible
      const expandPatch: Record<string, boolean> = {};
      for (const [key, res] of Object.entries(outcome.results || {})) {
        if (!res.ok) {
          const col = key.split(':')[0];
          if (col) expandPatch[col] = true;
        }
      }
      if (Object.keys(expandPatch).length > 0) {
        setExpandedGroups((prev) => ({...prev, ...expandPatch}));
      }
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'Upload stalled — please retry failed items.';
      setBatchSummary({
        ok: false,
        message: msg,
        succeededCount: 0,
        failedCount: keysToUpload.length,
      });
    } finally {
      setLocalBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[80] bg-black/55 backdrop-blur-[1px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Selective Cloud Upload Preview"
      onClick={busy ? undefined : onClose}
    >
      <div
        className="w-full sm:max-w-xl rounded-t-3xl sm:rounded-2xl overflow-hidden shadow-2xl flex flex-col max-h-[85dvh] bg-white text-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="px-4 py-3.5 text-white flex items-center justify-between gap-3 shrink-0"
          style={{backgroundColor: '#0B2545'}}
        >
          <div className="min-w-0">
            <h2 className="text-base font-bold flex items-center gap-2">
              <CloudUpload className="w-4 h-4 shrink-0" style={{color: '#D99B26'}} />
              <span className="truncate">Selective Cloud Upload</span>
            </h2>
            <p className="text-[11px] text-slate-200 tabular-data">
              {liveDeduped.length} pending change(s) remaining in outbox
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Close upload preview"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl hover:bg-white/10 text-white shrink-0 disabled:opacity-40"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {batchSummary && (
          <div
            role="status"
            className="px-4 py-2.5 border-b text-xs font-semibold flex items-center gap-2 shrink-0"
            style={
              batchSummary.ok
                ? {backgroundColor: '#ECFDF5', color: '#065F46', borderColor: '#A7F3D0'}
                : {backgroundColor: '#FEF2F2', color: '#991B1B', borderColor: '#FECACA'}
            }
          >
            {batchSummary.ok ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span className="min-w-0 break-words">{batchSummary.message}</span>
          </div>
        )}

        {selectablePendingKeys.length > 0 && (
          <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setSelectedSet(new Set(selectablePendingKeys));
                  void onSetAutoSyncPaused?.(selectablePendingKeys, false);
                }}
                className="min-h-[36px] px-3 rounded-lg text-xs font-semibold border border-slate-300 bg-white hover:bg-slate-100 disabled:opacity-50"
              >
                Select All
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setSelectedSet(new Set());
                  void onSetAutoSyncPaused?.(selectablePendingKeys, true);
                }}
                className="min-h-[36px] px-3 rounded-lg text-xs font-semibold border border-slate-300 bg-white hover:bg-slate-100 disabled:opacity-50"
              >
                Deselect All
              </button>
            </div>
            <span className="text-xs font-bold tabular-data" style={{color: '#0B2545'}}>
              {selectedCount} of {selectablePendingKeys.length} selected
            </span>
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-3 space-y-2">
          {displayItems.length === 0 ? (
            <div className="p-8 text-center space-y-2">
              <p className="text-sm font-semibold text-slate-700">No pending local changes</p>
              <p className="text-xs text-slate-500">
                All local edits have already been synced, or you can run a full cloud sync directly.
              </p>
            </div>
          ) : (
            grouped.map(([collection, items]) => {
              const isOpen = Boolean(expandedGroups[collection]);
              const keys = items.map((i) => `${i.collection}:${i.recordId}`);
              const pendingKeysInGroup = keys.filter((k) => pendingKeySet.has(k));
              const checkedCount = pendingKeysInGroup.filter((k) => selectedSet.has(k)).length;
              const uploadedCount = keys.filter((k) => rowStatus[k]?.state === 'uploaded').length;
              const failedCount = keys.filter((k) => rowStatus[k]?.state === 'failed').length;
              return (
                <div
                  key={collection}
                  className="rounded-xl border border-slate-200 overflow-hidden bg-white"
                >
                  <div className="flex items-center justify-between gap-2 px-3 py-2 bg-slate-50">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedGroups((prev) => ({
                          ...prev,
                          [collection]: !prev[collection],
                        }))
                      }
                      className="flex-1 min-h-[40px] flex items-center gap-2 text-left text-xs font-bold text-slate-800 min-w-0"
                    >
                      {isOpen ? (
                        <ChevronDown className="w-4 h-4 shrink-0" style={{color: '#0B2545'}} />
                      ) : (
                        <ChevronRight className="w-4 h-4 shrink-0" style={{color: '#0B2545'}} />
                      )}
                      <span className="truncate">{COLLECTION_LABELS[collection] || collection}</span>
                      <span
                        className="px-1.5 py-0.5 rounded-full text-[10px] font-bold tabular-data shrink-0"
                        style={{backgroundColor: '#FEF3C7', color: '#92400E'}}
                      >
                        {checkedCount}/{pendingKeysInGroup.length}
                      </span>
                      {uploadedCount > 0 && (
                        <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold tabular-data bg-emerald-100 text-emerald-800 shrink-0">
                          {uploadedCount} ok
                        </span>
                      )}
                      {failedCount > 0 && (
                        <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold tabular-data bg-red-100 text-red-800 shrink-0">
                          {failedCount} failed
                        </span>
                      )}
                    </button>
                    {pendingKeysInGroup.length > 0 && (
                      <input
                        type="checkbox"
                        disabled={busy}
                        checked={checkedCount === pendingKeysInGroup.length}
                        onChange={() => toggleGroup(items)}
                        aria-label={`Select all in ${COLLECTION_LABELS[collection] || collection}`}
                        className="w-5 h-5 accent-[#0B2545] cursor-pointer disabled:opacity-50"
                      />
                    )}
                  </div>
                  {isOpen && (
                    <div className="divide-y divide-slate-100">
                      {items.map((item) => {
                        const key = `${item.collection}:${item.recordId}`;
                        const status = rowStatus[key];
                        const isPending = pendingKeySet.has(key);
                        const checked = isPending && selectedSet.has(key);
                        return (
                          <div
                            key={key}
                            className="px-3 py-2.5 min-h-[44px] hover:bg-slate-50 space-y-1"
                          >
                            <label className="flex items-center gap-3 cursor-pointer">
                              <input
                                type="checkbox"
                                disabled={busy || !isPending}
                                checked={checked}
                                onChange={() => toggleItem(key)}
                                className="w-4 h-4 accent-[#0B2545] shrink-0 disabled:opacity-40"
                              />
                              <div className="min-w-0 flex-1">
                                <div className="text-xs font-semibold text-slate-800 truncate">
                                  {buildSafeItemLabel(item)}
                                </div>
                                <div className="text-[10px] text-slate-500 uppercase tracking-wide tabular-data">
                                  {item.op === 'delete' ? 'Soft Delete' : 'Update / Create'}
                                  {isPending && item.needsRetry && !status?.state && (
                                    <span className="ml-1.5 font-semibold text-amber-800 normal-case">
                                      · Needs Retry ({item.attemptCount || 0}/4)
                                    </span>
                                  )}
                                  {isPending && !item.needsRetry && (item.autoSyncPaused || !checked) && !status?.state && (
                                    <span className="ml-1.5 font-semibold text-amber-700 normal-case">
                                      · Auto-sync paused
                                    </span>
                                  )}
                                </div>
                              </div>
                              {isPending && item.needsRetry && !status?.state && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-900 shrink-0">
                                  <AlertCircle className="w-3 h-3" />
                                  <span>Needs Retry</span>
                                </span>
                              )}
                              {status?.state === 'uploading' && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-[#0B2545] shrink-0">
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                  <span>Uploading...</span>
                                </span>
                              )}
                              {status?.state === 'uploaded' && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 shrink-0">
                                  <CheckCircle2 className="w-3 h-3" />
                                  <span>Uploaded</span>
                                </span>
                              )}
                              {status?.state === 'failed' && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-red-100 text-red-800 shrink-0">
                                  <AlertCircle className="w-3 h-3" />
                                  <span>Failed</span>
                                </span>
                              )}
                            </label>
                            {((status?.state === 'failed' && status.reason) || (!status?.state && item.needsRetry && item.lastError)) && (
                              <p className="pl-7 text-[11px] font-medium text-red-700 leading-snug break-words">
                                {status?.reason || item.lastError}
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {confirmDiscardOpen && excludedKeys.length > 0 && (
          <div className="px-4 py-3 border-t border-red-200 bg-red-50 space-y-2 shrink-0">
            <p className="text-xs font-semibold text-red-800">
              Discard {excludedKeys.length} excluded change(s) from the upload queue? They will not be pushed to Cloud D1.
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDiscardOpen(false)}
                className="min-h-[36px] px-3 rounded-lg text-xs font-semibold border border-slate-300 bg-white text-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  await onDiscardExcluded(excludedKeys);
                  setConfirmDiscardOpen(false);
                }}
                className="min-h-[36px] px-3 rounded-lg text-xs font-bold text-white bg-red-700 hover:bg-red-800"
              >
                Confirm Discard ({excludedKeys.length})
              </button>
            </div>
          </div>
        )}

        <div className="p-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            {excludedKeys.length > 0 ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmDiscardOpen(true)}
                className="min-h-[44px] px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 border border-red-200 text-red-700 bg-white hover:bg-red-50 disabled:opacity-50"
              >
                <Trash2 className="w-4 h-4" />
                <span>Discard Excluded ({excludedKeys.length})</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={onClose}
                className="min-h-[44px] px-3 rounded-xl text-xs font-semibold text-slate-700 disabled:opacity-50"
              >
                {batchSummary ? 'Done' : 'Close'}
              </button>
            )}
            {onClearQueue && (liveDeduped.length > 0 || displayItems.length > 0) && (
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  if (busy) return;
                  setLocalBusy(true);
                  try {
                    await onClearQueue();
                    setSessionItems(null);
                    setRowStatus({});
                    setSelectedSet(new Set());
                    setConfirmDiscardOpen(false);
                    setBatchSummary({
                      ok: true,
                      message: 'Cleared stuck outbox queue.',
                      succeededCount: 0,
                      failedCount: 0,
                    });
                  } finally {
                    setLocalBusy(false);
                  }
                }}
                className="min-h-[44px] px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 border border-amber-300 text-amber-900 bg-amber-50 hover:bg-amber-100 disabled:opacity-50"
              >
                <Trash2 className="w-4 h-4 shrink-0" />
                <span>Clear Stuck Queue</span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {failedKeys.length > 0 && !busy && (
              <button
                type="button"
                onClick={() => void runUploadKeys(failedKeys)}
                className="min-h-[44px] px-3 rounded-xl text-xs font-bold border border-red-300 text-red-800 bg-red-50 hover:bg-red-100"
              >
                Retry Failed ({failedKeys.length})
              </button>
            )}
            <button
              type="button"
              disabled={busy || (displayItems.length > 0 && selectedCount === 0)}
              onClick={() =>
                void runUploadKeys(
                  displayItems.length === 0
                    ? []
                    : selectablePendingKeys.filter((k) => selectedSet.has(k)),
                )
              }
              className="min-h-[44px] px-4 rounded-xl text-xs font-bold inline-flex items-center gap-2 text-white disabled:opacity-50"
              style={{backgroundColor: '#0B2545'}}
            >
              {busy ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <CloudUpload className="w-4 h-4" style={{color: '#D99B26'}} />
              )}
              <span>
                {busy
                  ? 'Uploading...'
                  : displayItems.length === 0
                    ? 'Upload All Local Data'
                    : selectablePendingKeys.length === 0 && batchSummary?.ok
                      ? 'All Uploaded'
                      : `Upload Selected (${selectedCount} of ${selectablePendingKeys.length})`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
