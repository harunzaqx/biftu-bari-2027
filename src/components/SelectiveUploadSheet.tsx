import React, {useEffect, useMemo, useState} from 'react';
import {
  ChevronDown,
  ChevronRight,
  CloudUpload,
  Loader2,
  Trash2,
  X,
} from 'lucide-react';
import type {SyncCollectionName, SyncOutboxItem} from '../types/school';

interface SelectiveUploadSheetProps {
  open: boolean;
  outbox: SyncOutboxItem[];
  isUploading: boolean;
  onClose: () => void;
  onUploadSelected: (selectedKeys: string[]) => Promise<void>;
  onDiscardExcluded: (excludedKeys: string[]) => Promise<void>;
}

const COLLECTION_LABELS: Record<SyncCollectionName, string> = {
  students: 'Students',
  teachers: 'Teachers',
  classFolders: 'Class Folders',
  subjects: 'Subjects',
  marks: 'Marks & Grades',
  attendance: 'Attendance',
  timetable: 'Timetable',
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
}) => {
  const deduped = useMemo(() => deduplicateOutboxItems(outbox), [outbox]);
  const allKeys = useMemo(
    () => deduped.map((i) => `${i.collection}:${i.recordId}`),
    [deduped],
  );

  const [selectedSet, setSelectedSet] = useState<Set<string>>(() => new Set(allKeys));
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  // Reset selections & collapse all groups whenever sheet opens or closes
  useEffect(() => {
    if (open) {
      setSelectedSet(new Set(allKeys));
      setExpandedGroups({});
      setConfirmDiscardOpen(false);
    } else {
      setExpandedGroups({});
      setConfirmDiscardOpen(false);
    }
  }, [open, allKeys]);

  const grouped = useMemo(() => {
    const map = new Map<SyncCollectionName, SyncOutboxItem[]>();
    for (const item of deduped) {
      const list = map.get(item.collection) || [];
      list.push(item);
      map.set(item.collection, list);
    }
    return Array.from(map.entries()).sort((a, b) =>
      (COLLECTION_LABELS[a[0]] || a[0]).localeCompare(COLLECTION_LABELS[b[0]] || b[0]),
    );
  }, [deduped]);

  if (!open) return null;

  const selectedCount = allKeys.filter((k) => selectedSet.has(k)).length;
  const excludedKeys = allKeys.filter((k) => !selectedSet.has(k));

  const toggleItem = (key: string) => {
    setSelectedSet((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleGroup = (items: SyncOutboxItem[]) => {
    const keys = items.map((i) => `${i.collection}:${i.recordId}`);
    const allChecked = keys.every((k) => selectedSet.has(k));
    setSelectedSet((prev) => {
      const next = new Set(prev);
      for (const k of keys) {
        if (allChecked) next.delete(k);
        else next.add(k);
      }
      return next;
    });
  };

  return (
    <div
      className="fixed inset-0 z-[80] bg-black/55 backdrop-blur-[1px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Selective Cloud Upload Preview"
      onClick={onClose}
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
              {deduped.length} deduplicated pending change(s) ready to review
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close upload preview"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl hover:bg-white/10 text-white shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {deduped.length > 0 && (
          <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSelectedSet(new Set(allKeys))}
                className="min-h-[36px] px-3 rounded-lg text-xs font-semibold border border-slate-300 bg-white hover:bg-slate-100"
              >
                Select All
              </button>
              <button
                type="button"
                onClick={() => setSelectedSet(new Set())}
                className="min-h-[36px] px-3 rounded-lg text-xs font-semibold border border-slate-300 bg-white hover:bg-slate-100"
              >
                Deselect All
              </button>
            </div>
            <span className="text-xs font-bold tabular-data" style={{color: '#0B2545'}}>
              {selectedCount} of {deduped.length} selected
            </span>
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-3 space-y-2">
          {deduped.length === 0 ? (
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
              const checkedCount = keys.filter((k) => selectedSet.has(k)).length;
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
                      className="flex-1 min-h-[40px] flex items-center gap-2 text-left text-xs font-bold text-slate-800"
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
                        {checkedCount}/{items.length}
                      </span>
                    </button>
                    <input
                      type="checkbox"
                      checked={checkedCount === items.length}
                      onChange={() => toggleGroup(items)}
                      aria-label={`Select all in ${COLLECTION_LABELS[collection] || collection}`}
                      className="w-5 h-5 accent-[#0B2545] cursor-pointer"
                    />
                  </div>
                  {isOpen && (
                    <div className="divide-y divide-slate-100">
                      {items.map((item) => {
                        const key = `${item.collection}:${item.recordId}`;
                        const checked = selectedSet.has(key);
                        return (
                          <label
                            key={key}
                            className="flex items-center gap-3 px-3 py-2.5 min-h-[44px] hover:bg-slate-50 cursor-pointer"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleItem(key)}
                              className="w-4 h-4 accent-[#0B2545] shrink-0"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-semibold text-slate-800 truncate">
                                {buildSafeItemLabel(item)}
                              </div>
                              <div className="text-[10px] text-slate-500 uppercase tracking-wide tabular-data">
                                {item.op === 'delete' ? 'Soft Delete' : 'Update / Create'}
                              </div>
                            </div>
                          </label>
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
          {excludedKeys.length > 0 ? (
            <button
              type="button"
              disabled={isUploading}
              onClick={() => setConfirmDiscardOpen(true)}
              className="min-h-[44px] px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 border border-red-200 text-red-700 bg-white hover:bg-red-50 disabled:opacity-50"
            >
              <Trash2 className="w-4 h-4" />
              <span>Discard Excluded ({excludedKeys.length})</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] px-3 rounded-xl text-xs font-semibold text-slate-600"
            >
              Close
            </button>
          )}
          <button
            type="button"
            disabled={isUploading || (deduped.length > 0 && selectedCount === 0)}
            onClick={async () => {
              await onUploadSelected(allKeys.filter((k) => selectedSet.has(k)));
              onClose();
            }}
            className="min-h-[44px] px-4 rounded-xl text-xs font-bold inline-flex items-center gap-2 text-white disabled:opacity-50"
            style={{backgroundColor: '#0B2545'}}
          >
            {isUploading ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <CloudUpload className="w-4 h-4" style={{color: '#D99B26'}} />
            )}
            <span>
              {isUploading
                ? 'Uploading...'
                : deduped.length === 0
                  ? 'Upload All Local Data'
                  : `Upload Selected (${selectedCount} of ${deduped.length})`}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
