import React, {useEffect, useMemo, useState} from 'react';
import QRCode from 'qrcode';
import * as XLSX from 'xlsx';
import {Copy, Download, Plus, QrCode, Trash2, Upload, X} from 'lucide-react';
import {EnrollmentModal} from '../components/EnrollmentWorkspace';
import {TeacherProfileDrawer} from '../components/PersonProfileDrawer';
import {SearchBox} from '../components/SearchBox';
import {useSchool} from '../context/SchoolContext';
import type {SortMode, TeacherRecord} from '../types/school';
import {exportTeachersFullExcel, pickColumn} from '../utils/excel';
import {getMissingProfileFields} from '../utils/identity';
import {buildTeacherVerificationUrl} from '../utils/qrVerify';

const SORT_LABELS: Record<SortMode, string> = {
  newest: 'Newest First',
  oldest: 'Oldest First',
  az: 'A → Z',
  za: 'Z → A',
};

export const TeachersView: React.FC = () => {
  const {
    snapshot,
    isAdmin,
    settings,
    setTeacherSortMode,
    bulkUpsertTeachers,
    deleteTeacher,
    activeTab,
    navigate,
    pendingDrawerRestore,
    clearPendingDrawerRestore,
    showToast,
  } = useSchool();

  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<TeacherRecord | 'new' | null>(null);
  const [profileTeacher, setProfileTeacher] = useState<TeacherRecord | null>(null);
  const [qrTeacher, setQrTeacher] = useState<TeacherRecord | null>(null);
  const [qrUrl, setQrUrl] = useState('');
  const [deleteConfirmTeacher, setDeleteConfirmTeacher] = useState<TeacherRecord | null>(null);

  useEffect(() => {
    if (activeTab === 'enroll' && isAdmin) {
      setEditing('new');
    }
  }, [activeTab, isAdmin]);

  useEffect(() => {
    if (pendingDrawerRestore?.kind === 'Teacher') {
      const target = snapshot.teachers.find(
        (t) => t.id === pendingDrawerRestore.id && !t.deletedAt,
      );
      if (target) {
        setProfileTeacher(target);
      }
      clearPendingDrawerRestore();
    }
  }, [pendingDrawerRestore, snapshot.teachers, clearPendingDrawerRestore]);

  const sortMode = settings.teacherSortMode || 'az';

  const teachers = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = snapshot.teachers.filter((t) => {
      if (t.deletedAt) return false;
      if (!q) return true;
      return (
        t.fullName.toLowerCase().includes(q) ||
        t.id.toLowerCase().includes(q) ||
        t.assignedRole.toLowerCase().includes(q) ||
        (t.phone || '').includes(q)
      );
    });
    return [...list].sort((a, b) => {
      if (sortMode === 'az') return a.fullName.localeCompare(b.fullName);
      if (sortMode === 'za') return b.fullName.localeCompare(a.fullName);
      const ta = Date.parse(a.createdAt || a.updatedAt || '0');
      const tb = Date.parse(b.createdAt || b.updatedAt || '0');
      return sortMode === 'oldest' ? ta - tb : tb - ta;
    });
  }, [snapshot.teachers, query, sortMode]);

  useEffect(() => {
    if (!qrTeacher) {
      setQrUrl('');
      return;
    }
    QRCode.toDataURL(buildTeacherVerificationUrl(qrTeacher), {
      width: 240,
      margin: 2,
      color: {dark: '#0B3B8C', light: '#FFFFFF'},
    })
      .then(setQrUrl)
      .catch(() => setQrUrl(''));
  }, [qrTeacher]);

  const subjectName = (id: string) =>
    snapshot.subjects.find((s) => s.id === id)?.name || id;
  const folderLabel = (id: string) =>
    snapshot.classFolders.find((f) => f.id === id)?.label || id;

  const handleImportTeachers = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const wb = XLSX.read(new Uint8Array(ev.target?.result as ArrayBuffer), {type: 'array'});
        const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[wb.SheetNames[0]], {defval: ''});
        const mapped = rows
          .map((row) => {
            const fullName = pickColumn(row, ['fullName', 'full name', 'teacher name', 'name']);
            if (!fullName) return null;
            return {
              id: pickColumn(row, ['teacher id', 'tch', 'id']) || undefined,
              fullName,
              gender: (/^f/i.test(pickColumn(row, ['gender', 'sex'])) ? 'Female' : 'Male') as 'Male' | 'Female',
              assignedRole: pickColumn(row, ['role', 'assigned role']) || '',
              qualification: pickColumn(row, ['qualification', 'degree']) || '',
              phone: pickColumn(row, ['phone', 'mobile', 'tel']),
              weeklyPeriods: Number(pickColumn(row, ['weekly periods', 'periods'])) || 0,
            };
          })
          .filter((x): x is NonNullable<typeof x> => Boolean(x));
        bulkUpsertTeachers(mapped);
      } catch {
        showToast('Could not parse teacher Excel/CSV file.');
      }
    };
    reader.readAsArrayBuffer(file);
    e.target.value = '';
  };

  return (
    <div className="space-y-5 max-w-7xl mx-auto">
      <div className="bb-card rounded-2xl p-4 flex flex-col gap-3">
        <SearchBox
          stableKey="teachers-search-input"
          value={query}
          onChange={setQuery}
          placeholder="Search teacher name, TCH ID, phone, or role..."
          ariaLabel="Search teachers"
          actions={
            <select
              value={sortMode}
              onChange={(e) => setTeacherSortMode(e.target.value as SortMode)}
              aria-label="Sort teachers"
              className="bb-input w-full sm:w-48 shrink-0"
            >
              {(Object.keys(SORT_LABELS) as SortMode[]).map((m) => (
                <option key={m} value={m}>Sort: {SORT_LABELS[m]}</option>
              ))}
            </select>
          }
        />

        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs" style={{color: 'var(--text-muted)'}}>
            {teachers.length} teacher record(s)
          </span>
          <div className="flex flex-wrap gap-2">
            {isAdmin && (
              <label className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs cursor-pointer">
                <Upload className="w-4 h-4" />
                <span>Import Excel/CSV</span>
                <input type="file" accept=".xlsx,.xls,.csv" onChange={handleImportTeachers} className="hidden" />
              </label>
            )}
            <button
              type="button"
              onClick={() => {
                const file = exportTeachersFullExcel(teachers, subjectName, folderLabel);
                showToast(`Exported ${file}`);
              }}
              className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs"
            >
              <Download className="w-4 h-4" />
              <span>Export Excel</span>
            </button>
            {isAdmin && (
              <>
                <button
                  type="button"
                  onClick={() => navigate('recycle-bin')}
                  className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>Recycle Bin</span>
                </button>
                <button type="button" onClick={() => setEditing('new')} className="bb-btn-primary inline-flex items-center gap-1.5 text-xs">
                  <Plus className="w-4 h-4" />
                  <span>Add Teacher</span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Adaptive Table */}
      <div className="bb-card rounded-2xl overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b text-xs" style={{borderColor: 'var(--border-subtle)', color: 'var(--text-muted)'}}>
              <th className="py-3 px-3 font-medium w-10">#</th>
              <th className="py-3 px-3 font-medium">Name</th>
              <th className="py-3 px-3 font-medium hidden sm:table-cell">ID</th>
              <th className="py-3 px-3 font-medium hidden md:table-cell">Phone</th>
              <th className="py-3 px-3 font-medium hidden xl:table-cell">Assigned Sections</th>
              <th className="py-3 px-3 font-medium hidden xl:table-cell text-right">Weekly Periods</th>
              <th className="py-3 px-3 font-medium text-right">Status</th>
              <th className="py-3 px-2 font-medium text-right whitespace-nowrap">
                {isAdmin ? 'Actions' : 'QR'}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y" style={{borderColor: 'var(--border-subtle)'}}>
            {teachers.map((t, idx) => {
              const missing = getMissingProfileFields(t, 'Teacher');
              return (
                <tr key={t.id} className="hover:bg-[var(--surface-elevated)]">
                  <td className="py-2.5 px-3 text-xs tabular-data" style={{color: 'var(--text-muted)'}}>{idx + 1}</td>
                  <td className="py-2.5 px-3">
                    <button
                      type="button"
                      onClick={() => setProfileTeacher(t)}
                      className="flex items-center gap-2.5 text-left w-full min-h-[40px] group"
                    >
                      <span
                        className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold shrink-0 border"
                        style={{backgroundColor: 'var(--brand-soft)', color: 'var(--brand-primary)', borderColor: 'var(--border-subtle)'}}
                      >
                        {t.fullName.slice(0, 2).toUpperCase()}
                      </span>
                      <span className="min-w-0">
                        <span className="block font-semibold text-sm group-hover:underline truncate">{t.fullName}</span>
                        <span className="flex flex-wrap items-center gap-x-1.5 text-[11px] font-medium">
                          {t.homeroomFolderId && <span style={{color: 'var(--brand-accent)'}}>Homeroom</span>}
                          {missing.length > 0 && <span style={{color: 'var(--status-danger-text)'}}>Incomplete</span>}
                        </span>
                      </span>
                    </button>
                  </td>
                  <td className="py-2.5 px-3 text-xs tabular-data hidden sm:table-cell whitespace-nowrap">{t.id}</td>
                  <td className="py-2.5 px-3 text-xs tabular-data hidden md:table-cell whitespace-nowrap">
                    {t.phone ? (
                      <a href={`tel:${t.phone}`} className="hover:underline" style={{color: 'var(--brand-accent)'}}>{t.phone}</a>
                    ) : '—'}
                  </td>
                  <td className="py-2.5 px-3 text-xs hidden xl:table-cell max-w-[260px] truncate">
                    {t.assignedFolderIds.map(folderLabel).join(', ') || '—'}
                  </td>
                  <td className="py-2.5 px-3 text-xs tabular-data text-right hidden xl:table-cell font-semibold">
                    {t.weeklyPeriods ?? 0}
                  </td>
                  <td className="py-2.5 px-3 text-right whitespace-nowrap">
                    <span
                      className="inline-flex px-2 py-0.5 rounded-full text-[11px] font-semibold"
                      style={{
                        backgroundColor: t.registrationStatus === 'Active' ? 'var(--status-success-bg)' : 'var(--status-warning-bg)',
                        color: t.registrationStatus === 'Active' ? 'var(--status-success-text)' : 'var(--status-warning-text)',
                      }}
                    >
                      {t.registrationStatus}
                    </span>
                  </td>
                  <td className="py-2 px-2 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => setQrTeacher(t)}
                        aria-label={`View QR ID for ${t.fullName}`}
                        className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg hover:bg-[var(--brand-soft)]"
                        style={{color: 'var(--brand-primary)'}}
                      >
                        <QrCode className="w-4 h-4" />
                      </button>
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => setDeleteConfirmTeacher(t)}
                          aria-label={`Delete ${t.fullName}`}
                          title="Move to 7-day Recycle Bin"
                          className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg hover:bg-[var(--status-danger-bg)]"
                          style={{color: 'var(--status-danger-text)'}}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {profileTeacher && (
        <TeacherProfileDrawer
          teacher={snapshot.teachers.find((t) => t.id === profileTeacher.id) || profileTeacher}
          onClose={() => setProfileTeacher(null)}
          onShowQr={() => {
            setQrTeacher(profileTeacher);
            setProfileTeacher(null);
          }}
          onEdit={() => {
            setEditing(profileTeacher);
            setProfileTeacher(null);
          }}
          onDelete={() => {
            deleteTeacher(profileTeacher.id);
            setProfileTeacher(null);
          }}
        />
      )}

      {editing && (
        <EnrollmentModal
          initialMode="teacher"
          initialTeacher={editing === 'new' ? null : editing}
          onClose={() => {
            setEditing(null);
            if (activeTab === 'enroll') {
              navigate('teachers', {tab: null});
            }
          }}
          onOpenTeacherProfile={(tc) => setProfileTeacher(tc)}
        />
      )}

      {isAdmin && deleteConfirmTeacher && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          role="alertdialog"
          aria-modal="true"
          aria-label="Confirm move teacher to Recycle Bin"
          onClick={() => setDeleteConfirmTeacher(null)}
        >
          <div
            className="bb-card w-full max-w-sm rounded-2xl p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-bold">Move Teacher to Recycle Bin</h3>
              <button
                type="button"
                onClick={() => setDeleteConfirmTeacher(null)}
                aria-label="Close"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl hover:bg-[var(--brand-soft)]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs leading-relaxed" style={{color: 'var(--text-secondary)'}}>
              Move <strong>{deleteConfirmTeacher.fullName}</strong> ({deleteConfirmTeacher.id}) to the 7-day Recycle Bin? You can restore this teacher or permanently purge them and their linked login from Recycle Bin.
            </p>
            <div className="flex gap-2 justify-end">
              <button
                type="button"
                onClick={() => setDeleteConfirmTeacher(null)}
                className="bb-btn-secondary min-h-[44px] px-4 text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  deleteTeacher(deleteConfirmTeacher.id);
                  setDeleteConfirmTeacher(null);
                }}
                className="min-h-[44px] px-4 rounded-xl text-xs font-bold border"
                style={{
                  backgroundColor: 'var(--status-danger-text)',
                  color: '#FFFFFF',
                  borderColor: 'var(--status-danger-text)',
                }}
              >
                Move to Recycle Bin
              </button>
            </div>
          </div>
        </div>
      )}

      {qrTeacher && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="bb-card w-full max-w-sm rounded-2xl p-6 text-center space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-bold">Teacher QR ID</h3>
              <button type="button" onClick={() => setQrTeacher(null)} className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl hover:bg-[var(--brand-soft)]">
                <X className="w-5 h-5" />
              </button>
            </div>
            {qrUrl && (
              <div className="bg-white rounded-xl p-3 inline-block border" style={{borderColor: 'var(--border-subtle)'}}>
                <img src={qrUrl} alt={qrTeacher.id} className="w-48 h-48 mx-auto" />
              </div>
            )}
            <div>
              <div className="font-bold">{qrTeacher.fullName}</div>
              <div className="text-xs tabular-data" style={{color: 'var(--text-muted)'}}>
                {qrTeacher.id} · {qrTeacher.assignedRole || 'Faculty'}
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(buildTeacherVerificationUrl(qrTeacher));
                    showToast('Verification link copied');
                  } catch {
                    showToast('Could not copy link');
                  }
                }}
                className="bb-btn-secondary flex-1 inline-flex items-center justify-center gap-1.5 text-xs"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Copy Link</span>
              </button>
              <a
                href={buildTeacherVerificationUrl(qrTeacher)}
                target="_blank"
                rel="noreferrer"
                className="bb-btn-secondary flex-1 inline-flex items-center justify-center text-xs"
              >
                Sandbox Preview
              </a>
              <button type="button" onClick={() => setQrTeacher(null)} className="bb-btn-primary w-full">
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

