import React, {useEffect, useMemo, useRef, useState} from 'react';
import jsQR from 'jsqr';
import QRCode from 'qrcode';
import * as XLSX from 'xlsx';
import {
  Camera,
  CheckCircle2,
  Copy,
  Download,
  Plus,
  QrCode,
  Upload,
  X,
} from 'lucide-react';
import {EnrollmentModal} from '../components/EnrollmentWorkspace';
import {StudentProfileDrawer} from '../components/PersonProfileDrawer';
import {SearchBox} from '../components/SearchBox';
import {TreeDisclosure} from '../components/TreeDisclosure';
import {useSchool} from '../context/SchoolContext';
import type {
  RegistrationStatus,
  SortMode,
  StreamType,
  StudentRecord,
} from '../types/school';
import {computeAgeFromDob} from '../utils/ethiopianDate';
import {exportStudentsSectionExcel, pickColumn} from '../utils/excel';
import {
  getMissingProfileFields,
  parsePastedAddress,
} from '../utils/identity';
import {
  buildStudentVerificationUrl,
  computeVerificationBadge,
  extractTokenFromScannedText,
  parseVerificationToken,
} from '../utils/qrVerify';

const SORT_LABELS: Record<SortMode, string> = {
  newest: 'Newest First',
  oldest: 'Oldest First',
  az: 'A → Z',
  za: 'Z → A',
};

export const StudentsView: React.FC = () => {
  const {
    visibleStudents,
    visibleFolders,
    snapshot,
    activeFolderId,
    activeTab,
    navigate,
    isAdmin,
    settings,
    setStudentSortMode,
    bulkUpsertStudents,
    deleteStudent,
    openDisclosures,
    toggleDisclosure,
    pendingDrawerRestore,
    clearPendingDrawerRestore,
    showToast,
  } = useSchool();

  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'All' | RegistrationStatus>('All');
  const [editing, setEditing] = useState<StudentRecord | 'new' | null>(null);
  const [profileStudent, setProfileStudent] = useState<StudentRecord | null>(null);
  const [qrStudent, setQrStudent] = useState<StudentRecord | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [scannerOpen, setScannerOpen] = useState(false);
  const [missingReport, setMissingReport] = useState<Array<{id: string; name: string; missing: string[]}>>([]);

  useEffect(() => {
    if (activeTab === 'enroll') {
      setEditing('new');
    }
  }, [activeTab]);

  useEffect(() => {
    if (pendingDrawerRestore?.kind === 'Student') {
      const target = snapshot.students.find(
        (s) => s.id === pendingDrawerRestore.id && !s.deletedAt,
      );
      if (target) {
        setProfileStudent(target);
      }
      clearPendingDrawerRestore();
    }
  }, [pendingDrawerRestore, snapshot.students, clearPendingDrawerRestore]);

  // Compute current semester averages & official section ranks BEFORE display sorting
  const studentAcademicMeta = useMemo(() => {
    const avgMap = new Map<string, number>();
    const rankMap = new Map<string, number>();
    const marksByStudent = new Map<string, number[]>();

    snapshot.marks
      .filter(
        (m) =>
          m.academicYear === settings.academicYear &&
          m.semester === settings.activeSemester,
      )
      .forEach((m) => {
        const list = marksByStudent.get(m.studentId) || [];
        list.push(m.total);
        marksByStudent.set(m.studentId, list);
      });

    visibleStudents.forEach((s) => {
      const list = marksByStudent.get(s.id);
      if (list && list.length > 0) {
        avgMap.set(
          s.id,
          Number((list.reduce((a, b) => a + b, 0) / list.length).toFixed(1)),
        );
      }
    });

    // Rank inside each folder independently before sorting
    visibleFolders.forEach((f) => {
      const members = visibleStudents
        .filter((s) => s.folderId === f.id && s.registrationStatus === 'Active' && avgMap.has(s.id))
        .map((s) => ({id: s.id, avg: avgMap.get(s.id)!}))
        .sort((a, b) => b.avg - a.avg);
      members.forEach((m, i) => {
        const prev = i > 0 ? members[i - 1] : null;
        rankMap.set(m.id, prev && prev.avg === m.avg ? rankMap.get(prev.id)! : i + 1);
      });
    });

    return {avgMap, rankMap};
  }, [visibleStudents, visibleFolders, snapshot.marks, settings.academicYear, settings.activeSemester]);

  const sortMode = settings.studentSortMode || 'newest';

  const filteredAndSorted = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = visibleStudents.filter((s) => {
      if (activeFolderId && s.folderId !== activeFolderId) return false;
      if (statusFilter !== 'All' && s.registrationStatus !== statusFilter) return false;
      if (!q) return true;
      return (
        s.fullName.toLowerCase().includes(q) ||
        s.id.toLowerCase().includes(q) ||
        (s.fin || '').includes(q) ||
        (s.phone || '').includes(q)
      );
    });

    return [...filtered].sort((a, b) => {
      if (sortMode === 'az') return a.fullName.localeCompare(b.fullName);
      if (sortMode === 'za') return b.fullName.localeCompare(a.fullName);
      const ta = Date.parse(a.createdAt || a.enrolledAt || '0');
      const tb = Date.parse(b.createdAt || b.enrolledAt || '0');
      return sortMode === 'oldest' ? ta - tb : tb - ta;
    });
  }, [visibleStudents, activeFolderId, statusFilter, query, sortMode]);

  const groupedByFolder = useMemo(() => {
    const groups = new Map<string, StudentRecord[]>();
    filteredAndSorted.forEach((s) => {
      const list = groups.get(s.folderId) || [];
      list.push(s);
      groups.set(s.folderId, list);
    });
    return groups;
  }, [filteredAndSorted]);

  useEffect(() => {
    if (!qrStudent) {
      setQrDataUrl('');
      return;
    }
    QRCode.toDataURL(buildStudentVerificationUrl(qrStudent), {
      width: 260,
      margin: 2,
      color: {dark: '#0B3B8C', light: '#FFFFFF'},
    })
      .then(setQrDataUrl)
      .catch(() => setQrDataUrl(''));
  }, [qrStudent]);

  const handleExcelImport = (
    e: React.ChangeEvent<HTMLInputElement>,
    targetFolderId: string,
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const wb = XLSX.read(new Uint8Array(ev.target?.result as ArrayBuffer), {type: 'array'});
        const ws = wb.Sheets[wb.SheetNames[0]];
        const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, {defval: ''});
        const folder = visibleFolders.find((f) => f.id === targetFolderId) || visibleFolders[0];
        const mapped = rows
          .map((row) => {
            const fullName = pickColumn(row, ['fullName', 'full name', 'student name', 'name']);
            if (!fullName) return null;
            const rawGender = pickColumn(row, ['gender', 'sex']);
            const rawStream = pickColumn(row, ['stream']);
            const stream: StreamType = /natural/i.test(rawStream)
              ? 'Natural Science'
              : /social/i.test(rawStream)
                ? 'Social Science'
                : folder?.stream || 'General';
            const addrStr = pickColumn(row, ['address']);
            return {
              id: pickColumn(row, ['student id', 'enr', 'id']) || undefined,
              fullName,
              gender: (/^f/i.test(rawGender) ? 'Female' : 'Male') as 'Male' | 'Female',
              dateOfBirth: pickColumn(row, ['dob', 'birth', 'date of birth']) || '2010-01-01',
              grade: parseInt(pickColumn(row, ['grade', 'class']) || String(folder?.grade || 9), 10) || (folder?.grade || 9),
              section: pickColumn(row, ['section']) || folder?.section || 'A',
              stream,
              folderId: targetFolderId,
              motherName: pickColumn(row, ['mother', 'mother name']),
              guardianName: pickColumn(row, ['guardian', 'parent']) || 'Parent / Guardian',
              phone: pickColumn(row, ['phone', 'tel', 'mobile']),
              emergencyPhone: pickColumn(row, ['emergency phone', 'emergency']),
              fin: pickColumn(row, ['fin']),
              fan: pickColumn(row, ['fan']),
              address: addrStr,
              addressParts: addrStr ? parsePastedAddress(addrStr) : undefined,
            };
          })
          .filter((x): x is NonNullable<typeof x> => Boolean(x));

        const res = bulkUpsertStudents(mapped, targetFolderId);
        // Post-import Missing Info summary
        const check = mapped
          .map((m, idx) => {
            const id = res.affectedIds[idx] || m.id || 'NEW';
            const fake = {...m, id, academicYear: settings.academicYear, registrationStatus: 'Active' as const, cardStatus: 'Active' as const, enrolledAt: '', updatedAt: '', deviceId: ''} as StudentRecord;
            const missing = getMissingProfileFields(fake, 'Student');
            return missing.length > 0 ? {id, name: m.fullName, missing} : null;
          })
          .filter((x): x is NonNullable<typeof x> => Boolean(x));
        setMissingReport(check.slice(0, 8));
      } catch {
        showToast('Could not read Excel/CSV file.');
      }
    };
    reader.readAsArrayBuffer(file);
    e.target.value = '';
  };

  return (
    <div id="students-list-section" className="scroll-target space-y-5 max-w-7xl mx-auto">
      {/* Executive Filter & Unified Action Panel */}
      <div className="bb-card rounded-2xl p-3.5 sm:p-4 space-y-2.5">
        <SearchBox
          stableKey="students-search-input"
          value={query}
          onChange={setQuery}
          placeholder="Search name, ENR ID, FIN, or phone..."
          ariaLabel="Search students"
        />

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <select
            value={activeFolderId || ''}
            onChange={(e) => navigate('students', {folderId: e.target.value || null})}
            aria-label="Filter by class folder"
            className="bb-input min-w-0 w-full text-sm"
          >
            <option value="">All Class Sections</option>
            {visibleFolders.map((f) => (
              <option key={f.id} value={f.id}>{f.label}</option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'All' | RegistrationStatus)}
            aria-label="Filter by status"
            className="bb-input min-w-0 w-full text-sm"
          >
            <option value="All">All Statuses</option>
            <option value="Active">Active</option>
            <option value="Graduated">Graduated / Alumni</option>
            <option value="Transferred">Transferred</option>
            <option value="Withdrawn">Withdrawn</option>
          </select>

          <select
            value={sortMode}
            onChange={(e) => setStudentSortMode(e.target.value as SortMode)}
            aria-label="Sort students"
            className="bb-input min-w-0 w-full text-sm"
          >
            {(Object.keys(SORT_LABELS) as SortMode[]).map((m) => (
              <option key={m} value={m}>Sort: {SORT_LABELS[m]}</option>
            ))}
          </select>
        </div>

        <div
          className="pt-2.5 border-t flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
          style={{borderColor: 'var(--border-subtle)'}}
        >
          <div className="text-xs font-medium" style={{color: 'var(--text-muted)'}}>
            {filteredAndSorted.length} student record(s) · Ranks computed before sorting
          </div>
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2">
            {isAdmin && (
              <button
                type="button"
                onClick={() => setEditing('new')}
                className="bb-btn-primary col-span-2 sm:col-span-1 inline-flex items-center justify-center gap-1.5 text-xs whitespace-nowrap"
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span>Enroll Student</span>
              </button>
            )}
            {isAdmin && (
              <label className="bb-btn-secondary inline-flex items-center justify-center gap-1.5 text-xs cursor-pointer whitespace-nowrap">
                <Upload className="w-4 h-4 shrink-0" />
                <span>Import Excel/CSV</span>
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  onChange={(e) =>
                    handleExcelImport(e, activeFolderId || visibleFolders[0]?.id || 'G9-A')
                  }
                  className="hidden"
                />
              </label>
            )}
            <button
              type="button"
              onClick={() => setScannerOpen(true)}
              className="bb-btn-secondary inline-flex items-center justify-center gap-1.5 text-xs whitespace-nowrap"
            >
              <Camera className="w-4 h-4 shrink-0" />
              <span>Scan QR</span>
            </button>
          </div>
        </div>
      </div>

      {/* Post-import Missing Info Wizard Banner */}
      {missingReport.length > 0 && (
        <div
          className="p-4 rounded-2xl border space-y-2"
          style={{
            backgroundColor: 'var(--status-warning-bg)',
            borderColor: 'var(--status-warning-border)',
            color: 'var(--status-warning-text)',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold">
              Post-Import Missing Profile Info ({missingReport.length} shown)
            </h3>
            <button
              type="button"
              onClick={() => setMissingReport([])}
              className="text-xs font-semibold underline"
            >
              Dismiss
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs">
            {missingReport.map((m) => (
              <div key={m.id}>
                <strong>{m.name}</strong>: missing {m.missing.join(', ')}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Adaptive Grouped Tables */}
      {filteredAndSorted.length === 0 ? (
        <div className="bb-card rounded-2xl p-8 text-center space-y-3">
          <p className="text-base font-semibold">No students found</p>
          <p className="text-sm" style={{color: 'var(--text-muted)'}}>
            Adjust your filter, import Excel rosters, or enroll a new student.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {Array.from(groupedByFolder.entries()).map(([folderId, students]) => {
            const folder = visibleFolders.find((f) => f.id === folderId);
            const discId = `students-folder-${folderId}`;
            const isOpen = openDisclosures[discId] !== false;
            return (
              <TreeDisclosure
                key={folderId}
                id={discId}
                title={
                  <span className="font-bold" style={{color: 'var(--brand-primary)'}}>
                    {folder?.label || folderId}
                  </span>
                }
                subtitle={`${students.length} student(s)`}
                isOpen={isOpen}
                onToggle={() => toggleDisclosure(discId)}
                className="bb-card overflow-hidden"
                headerClassName="border-b rounded-none rounded-t-xl"
                actions={
                  <div className="flex items-center gap-1">
                    {isAdmin && (
                      <label
                        title="Import Excel into this section"
                        className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg hover:bg-[var(--brand-soft)] cursor-pointer"
                      >
                        <Upload className="w-4 h-4" />
                        <input
                          type="file"
                          accept=".xlsx,.xls,.csv"
                          onChange={(e) => handleExcelImport(e, folderId)}
                          className="hidden"
                        />
                      </label>
                    )}
                    <button
                      type="button"
                      title="Export section Excel (.xlsx)"
                      aria-label={`Export ${folder?.label || folderId} Excel`}
                      onClick={() => {
                        const file = exportStudentsSectionExcel(
                          students,
                          `Grade_${folder?.grade || 9}`,
                          folder?.stream || 'General',
                          `Section_${folder?.section || 'A'}`,
                        );
                        showToast(`Exported ${file}`);
                      }}
                      className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg hover:bg-[var(--brand-soft)]"
                    >
                      <Download className="w-4 h-4" />
                    </button>
                  </div>
                }
              >
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr
                        className="border-b text-[11px] uppercase tracking-wider"
                        style={{
                          borderColor: 'var(--border-subtle)',
                          backgroundColor: 'var(--surface-elevated)',
                          color: 'var(--text-muted)',
                        }}
                      >
                        <th className="py-2.5 px-3 font-semibold w-10">#</th>
                        <th className="py-2.5 px-3 font-semibold">Name</th>
                        <th className="py-2.5 px-3 font-semibold hidden sm:table-cell">ID</th>
                        <th className="py-2.5 px-3 font-semibold hidden md:table-cell">Gender / Age</th>
                        <th className="py-2.5 px-3 font-semibold hidden md:table-cell">Phone</th>
                        <th className="py-2.5 px-3 font-semibold hidden xl:table-cell text-right">Average</th>
                        <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">Status / Rank</th>
                        <th className="py-2.5 px-2.5 font-semibold w-12 text-right">QR</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y" style={{borderColor: 'var(--border-subtle)'}}>
                      {students.map((s, idx) => {
                        const missing = getMissingProfileFields(s, 'Student');
                        const avg = studentAcademicMeta.avgMap.get(s.id);
                        const rank = studentAcademicMeta.rankMap.get(s.id);
                        const age = computeAgeFromDob(s.dateOfBirth);
                        return (
                          <tr
                            key={s.id}
                            className="hover:bg-[var(--surface-elevated)] transition-colors"
                          >
                            <td className="py-2.5 px-3 tabular-data text-xs font-medium" style={{color: 'var(--text-muted)'}}>
                              {idx + 1}
                            </td>
                            <td className="py-2.5 px-3 min-w-0">
                              <button
                                type="button"
                                onClick={() => setProfileStudent(s)}
                                className="flex items-center gap-2.5 text-left w-full min-h-[44px] group min-w-0"
                              >
                                <span
                                  className="w-9 h-9 rounded-full flex items-center justify-center text-xs font-bold shrink-0 overflow-hidden border shadow-xs"
                                  style={{
                                    backgroundColor: 'var(--brand-soft)',
                                    color: 'var(--brand-primary)',
                                    borderColor: 'var(--border-strong)',
                                  }}
                                >
                                  {s.identityPhotoRaw ? (
                                    <img src={s.identityPhotoRaw} alt="" className="w-full h-full object-cover" />
                                  ) : (
                                    s.fullName.slice(0, 2).toUpperCase()
                                  )}
                                </span>
                                <span className="min-w-0">
                                  <span className="block font-semibold text-sm group-hover:underline truncate">
                                    {s.fullName}
                                  </span>
                                  <span className="flex flex-wrap items-center gap-x-1.5 text-[11px] font-medium">
                                    {s.isMonitor && (
                                      <span style={{color: 'var(--brand-accent)'}}>Monitor</span>
                                    )}
                                    {s.repeating && (
                                      <span style={{color: 'var(--status-warning-text)'}}>Repeating</span>
                                    )}
                                    {missing.length > 0 && (
                                      <span style={{color: 'var(--status-danger-text)'}}>Incomplete</span>
                                    )}
                                  </span>
                                </span>
                              </button>
                            </td>
                            <td className="py-2.5 px-3 tabular-data text-xs hidden sm:table-cell whitespace-nowrap">
                              {s.id}
                            </td>
                            <td className="py-2.5 px-3 text-xs hidden md:table-cell whitespace-nowrap" style={{color: 'var(--text-secondary)'}}>
                              {s.gender}{age !== null ? ` / ${age}` : ''}
                            </td>
                            <td className="py-2.5 px-3 text-xs tabular-data hidden md:table-cell whitespace-nowrap">
                              {s.phone ? (
                                <a href={`tel:${s.phone}`} className="hover:underline" style={{color: 'var(--brand-accent)'}}>
                                  {s.phone}
                                </a>
                              ) : (
                                <span style={{color: 'var(--text-muted)'}}>—</span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-xs tabular-data text-right hidden xl:table-cell font-semibold">
                              {avg !== undefined ? avg.toFixed(1) : '—'}
                            </td>
                            <td className="py-2.5 px-3 text-right whitespace-nowrap">
                              <span
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold"
                                style={{
                                  backgroundColor:
                                    s.registrationStatus === 'Active'
                                      ? 'var(--status-success-bg)'
                                      : s.registrationStatus === 'Graduated'
                                        ? 'var(--brand-soft)'
                                        : 'var(--status-warning-bg)',
                                  color:
                                    s.registrationStatus === 'Active'
                                      ? 'var(--status-success-text)'
                                      : s.registrationStatus === 'Graduated'
                                        ? 'var(--brand-primary)'
                                        : 'var(--status-warning-text)',
                                }}
                              >
                                {rank !== undefined ? `#${rank}` : s.registrationStatus}
                              </span>
                            </td>
                            <td className="py-2 px-2 text-right">
                              <button
                                type="button"
                                onClick={() => setQrStudent(s)}
                                aria-label={`View QR ID for ${s.fullName}`}
                                className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg hover:bg-[var(--brand-soft)]"
                                style={{color: 'var(--brand-primary)'}}
                              >
                                <QrCode className="w-4 h-4" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </TreeDisclosure>
            );
          })}
        </div>
      )}

      {/* Profile Drawer */}
      {profileStudent && (
        <StudentProfileDrawer
          student={
            snapshot.students.find((x) => x.id === profileStudent.id) || profileStudent
          }
          onClose={() => setProfileStudent(null)}
          onShowQr={() => {
            setQrStudent(profileStudent);
            setProfileStudent(null);
          }}
          onEdit={() => {
            setEditing(profileStudent);
            setProfileStudent(null);
          }}
          onDelete={() => {
            deleteStudent(profileStudent.id);
            setProfileStudent(null);
          }}
        />
      )}

      {/* Executive Multi-Step Student / Teacher Enrollment Modal */}
      {editing && (
        <EnrollmentModal
          initialMode="student"
          initialStudent={editing === 'new' ? null : editing}
          defaultFolderId={activeFolderId || visibleFolders[0]?.id || 'G9-A'}
          onClose={() => {
            setEditing(null);
            if (activeTab === 'enroll') {
              navigate('students', {folderId: activeFolderId, tab: null});
            }
          }}
          onOpenStudentProfile={(st) => setProfileStudent(st)}
        />
      )}

      {/* QR Verification Modal */}
      {qrStudent && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bb-card w-full max-w-sm rounded-2xl p-6 space-y-4 text-center">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">Student QR ID</h3>
              <button
                type="button"
                onClick={() => setQrStudent(null)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl hover:bg-[var(--brand-soft)]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="bg-white rounded-xl p-3 inline-block border" style={{borderColor: 'var(--border-subtle)'}}>
              {qrDataUrl && <img src={qrDataUrl} alt={`QR ${qrStudent.id}`} className="w-52 h-52 mx-auto" />}
            </div>
            <div>
              <div className="font-bold">{qrStudent.fullName}</div>
              <div className="text-xs tabular-data" style={{color: 'var(--text-muted)'}}>
                {qrStudent.id} · Grade {qrStudent.grade}{qrStudent.section} · {qrStudent.stream}
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(buildStudentVerificationUrl(qrStudent));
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
                href={buildStudentVerificationUrl(qrStudent)}
                target="_blank"
                rel="noreferrer"
                className="bb-btn-secondary flex-1 inline-flex items-center justify-center text-xs"
              >
                Sandbox Preview
              </a>
              <button type="button" onClick={() => setQrStudent(null)} className="bb-btn-primary w-full text-xs">
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {scannerOpen && <OfflineQrScannerModal onClose={() => setScannerOpen(false)} />}
    </div>
  );
};


const OfflineQrScannerModal: React.FC<{onClose: () => void}> = ({onClose}) => {
  const {snapshot} = useSchool();
  const [scanResult, setScanResult] = useState<string | null>(null);
  const [scanError, setScanError] = useState<string>('');
  const [cameraActive, setCameraActive] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  };

  useEffect(() => () => stopCamera(), []);

  const handleDecoded = (text: string) => {
    stopCamera();
    const token = extractTokenFromScannedText(text);
    const parsed = parseVerificationToken(token);
    if (!parsed) {
      setScanError('QR code is not a valid Biftu Bari verification card.');
      return;
    }
    const localStudent = snapshot.students.find((s) => s.id === parsed.id && !s.deletedAt);
    const localTeacher = snapshot.teachers.find((t) => t.id === parsed.id && !t.deletedAt);
    const reg = localStudent?.registrationStatus || localTeacher?.registrationStatus || parsed.reg;
    const card = localStudent?.cardStatus || localTeacher?.cardStatus || parsed.card;
    const badge = computeVerificationBadge(reg, card);
    setScanError('');
    setScanResult(`${parsed.name} (${parsed.id}) — ${badge.label}`);
  };

  const startCamera = async () => {
    setScanError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({video: {facingMode: 'environment'}});
      streamRef.current = stream;
      setCameraActive(true);
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      const tick = () => {
        if (!streamRef.current || !videoRef.current || !ctx) return;
        if (videoRef.current.readyState === videoRef.current.HAVE_ENOUGH_DATA) {
          canvas.width = videoRef.current.videoWidth;
          canvas.height = videoRef.current.videoHeight;
          ctx.drawImage(videoRef.current, 0, 0);
          const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const code = jsQR(imageData.data, imageData.width, imageData.height);
          if (code?.data) {
            handleDecoded(code.data);
            return;
          }
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    } catch {
      setScanError('Camera access unavailable. Upload a QR screenshot instead.');
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(img, 0, 0);
        const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const code = jsQR(data.data, data.width, data.height);
        if (code?.data) handleDecoded(code.data);
        else setScanError('Could not detect a QR code in this image.');
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
      <div className="bb-card w-full max-w-md rounded-2xl p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-bold">Offline QR Card Scanner</h3>
          <button type="button" onClick={() => { stopCamera(); onClose(); }} className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl hover:bg-[var(--brand-soft)]">
            <X className="w-5 h-5" />
          </button>
        </div>
        {cameraActive && <video ref={videoRef} muted playsInline className="w-full rounded-xl bg-black aspect-video object-cover" />}
        {scanResult && (
          <div className="p-3.5 rounded-xl border flex items-center gap-2 text-sm font-semibold" style={{backgroundColor: 'var(--status-success-bg)', color: 'var(--status-success-text)', borderColor: 'var(--status-success-border)'}}>
            <CheckCircle2 className="w-5 h-5 shrink-0" />
            <span>{scanResult}</span>
          </div>
        )}
        {scanError && (
          <div className="p-3 rounded-xl border text-xs font-medium" style={{backgroundColor: 'var(--status-danger-bg)', color: 'var(--status-danger-text)', borderColor: 'var(--status-danger-border)'}}>
            {scanError}
          </div>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button type="button" onClick={startCamera} className="bb-btn-primary inline-flex items-center justify-center gap-2 text-sm">
            <Camera className="w-4 h-4" />
            <span>Start Camera</span>
          </button>
          <label className="bb-btn-secondary inline-flex items-center justify-center gap-2 text-sm cursor-pointer">
            <Upload className="w-4 h-4" />
            <span>Upload Image</span>
            <input type="file" accept="image/*" onChange={handleFileUpload} className="hidden" />
          </label>
        </div>
      </div>
    </div>
  );
};
