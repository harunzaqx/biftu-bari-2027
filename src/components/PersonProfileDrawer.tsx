import React, {useEffect, useMemo, useState} from 'react';
import {
  Award,
  Check,
  Copy,
  Edit3,
  FileDown,
  IdCard,
  MessageSquare,
  Phone,
  Plus,
  QrCode,
  Shield,
  Trash2,
  X,
} from 'lucide-react';
import {useSchool} from '../context/SchoolContext';
import type {
  StudentConductCategory,
  StudentRecord,
  TeacherRecord,
} from '../types/school';
import {computeAgeFromDob, formatDateByMode} from '../utils/ethiopianDate';
import {formatAddressParts, getMissingProfileFields} from '../utils/identity';
import {exportOfficialTranscriptPdf} from '../utils/transcriptPdf';

interface StudentDrawerProps {
  student: StudentRecord;
  onClose: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
  onShowQr: () => void;
}

export const StudentProfileDrawer: React.FC<StudentDrawerProps> = ({
  student,
  onClose,
  onEdit,
  onDelete,
  onShowQr,
}) => {
  const {
    isAdmin,
    canEnrollStudents,
    isHomeroomForFolder,
    settings,
    setFolderMonitor,
    addStudentConductLog,
    deleteStudentConductLog,
    snapshot,
    navigateAndScrollTo,
    showToast,
  } = useSchool();
  const [copiedKey, setCopiedKey] = useState<'enr' | 'oeb' | 'g8' | null>(null);
  const [conductCategory, setConductCategory] =
    useState<StudentConductCategory>('Commendation');
  const [conductNote, setConductNote] = useState('');
  const [selectedHistoryYear, setSelectedHistoryYear] = useState<string>('');
  const [confirmDeleteStudent, setConfirmDeleteStudent] = useState(false);
  const copyIdValue = async (key: 'enr' | 'oeb' | 'g8', val: string, label: string) => {
    try {
      await navigator.clipboard.writeText(val);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
      showToast(`${label} copied`);
    } catch {
      showToast(val);
    }
  };
  const missing = getMissingProfileFields(student, 'Student');
  const age = computeAgeFromDob(student.dateOfBirth);
  const fullAddr = student.address || formatAddressParts(student.addressParts);
  const historyEntries = useMemo(
    () =>
      Object.values(student.schoolYearHistory || {}).sort(
        (a, b) => Number(b.yearEc) - Number(a.yearEc),
      ),
    [student.schoolYearHistory],
  );
  const activeHistoryEntry = useMemo(
    () =>
      historyEntries.find((h) => h.yearEc === selectedHistoryYear) ||
      historyEntries[0] ||
      null,
    [historyEntries, selectedHistoryYear],
  );
  const canEditConduct = isAdmin || isHomeroomForFolder(student.folderId);
  const activeConductLogs = useMemo(
    () => (student.conductLogs || []).filter((c) => !c.deletedAt),
    [student.conductLogs],
  );
  const extGeneral = student.previousTranscripts?.general || [];
  const extNat = student.previousTranscripts?.naturalScience || [];
  const extSoc = student.previousTranscripts?.socialScience || [];
  const folderLabel =
    snapshot.classFolders.find((f) => f.id === student.folderId)?.label ||
    student.folderId;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose]);

  const handleShowId = () => {
    onClose();
    navigateAndScrollTo({
      route: 'print',
      tab: 'show-id',
      disclosureIds: ['nav-id'],
      targetId: 'print-show-id',
      personId: student.id,
      personKind: 'Student',
      returnDrawer: {kind: 'Student', id: student.id},
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-stretch sm:justify-end"
      role="dialog"
      aria-modal="true"
      aria-label={`Profile for ${student.fullName}`}
      onClick={onClose}
    >
      <div
        className="bb-card w-full sm:w-[460px] sm:max-w-[92vw] max-h-[90dvh] sm:max-h-[100dvh] rounded-t-3xl sm:rounded-none sm:rounded-l-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sm:hidden w-10 h-1.5 rounded-full mx-auto mt-2.5 bg-slate-300 dark:bg-slate-600" />
        <div
          className="px-5 py-4 border-b flex items-start justify-between gap-3 shrink-0"
          style={{borderColor: 'var(--border-subtle)', backgroundColor: 'var(--surface-elevated)'}}
        >
          <div className="flex items-center gap-3 min-w-0">
            <div
              className="w-12 h-12 rounded-full flex items-center justify-center font-bold text-sm shrink-0 overflow-hidden border"
              style={{
                backgroundColor: 'var(--brand-soft)',
                color: 'var(--brand-primary)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              {student.identityPhotoRaw ? (
                <img
                  src={student.identityPhotoRaw}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  className="w-full h-full object-cover"
                />
              ) : (
                student.fullName.slice(0, 2).toUpperCase()
              )}
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold truncate">{student.fullName}</h2>
              <p className="text-xs tabular-data" style={{color: 'var(--text-muted)'}}>
                {student.id}
                {student.rollNumber ? ` · Roll #${student.rollNumber}` : ''} · {folderLabel}
              </p>
              <div className="flex flex-wrap gap-2 mt-1 text-[11px] font-semibold">
                <span
                  style={{
                    color:
                      student.registrationStatus === 'Active'
                        ? 'var(--status-success-text)'
                        : student.registrationStatus === 'Graduated'
                          ? 'var(--brand-primary)'
                          : 'var(--status-warning-text)',
                  }}
                >
                  {student.registrationStatus}
                </span>
                {student.isMonitor && <span style={{color: 'var(--brand-accent)'}}>· Class Monitor</span>}
                {student.repeating && <span style={{color: 'var(--status-warning-text)'}}>· Repeating</span>}
                {missing.length > 0 && (
                  <span style={{color: 'var(--status-danger-text)'}}>· Incomplete Profile</span>
                )}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close drawer"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl hover:bg-[var(--brand-soft)]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5 flex-1 text-sm">
          {/* 1-tap call / SMS (Admin only) */}
          {isAdmin && student.phone && (
            <div className="grid grid-cols-2 gap-2.5">
              <a
                href={`tel:${student.phone}`}
                className="bb-btn-secondary inline-flex items-center justify-center gap-2 text-xs"
              >
                <Phone className="w-4 h-4" />
                <span>Call {student.phone}</span>
              </a>
              <a
                href={`sms:${student.phone}`}
                className="bb-btn-secondary inline-flex items-center justify-center gap-2 text-xs"
              >
                <MessageSquare className="w-4 h-4" />
                <span>SMS Emergency Contact</span>
              </a>
            </div>
          )}

          {/* Admin-only Student Identification Codes (one-tap copy) */}
          {isAdmin && (student.oebStuCode || student.grade8AdmissionCode || student.id) && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() => void copyIdValue('enr', student.id, 'Enrollment ID')}
                className="min-h-[36px] px-2.5 rounded-lg border inline-flex items-center gap-1.5 font-mono font-semibold hover:bg-[var(--brand-soft)] transition-colors"
                style={{borderColor: 'var(--border-subtle)', color: 'var(--brand-primary)'}}
                title="Copy ENR ID"
              >
                <span>{student.id}</span>
                {copiedKey === 'enr' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5 opacity-60" />
                )}
              </button>
              {student.oebStuCode && (
                <button
                  type="button"
                  onClick={() => void copyIdValue('oeb', student.oebStuCode!, 'OEB STU ID')}
                  className="min-h-[36px] px-2.5 rounded-lg border inline-flex items-center gap-1.5 font-mono font-semibold hover:bg-[var(--brand-soft)] transition-colors"
                  style={{
                    borderColor: 'rgba(217, 155, 38, 0.55)',
                    backgroundColor: 'rgba(217, 155, 38, 0.1)',
                    color: '#0B2545',
                  }}
                  title="Copy OEB STU ID"
                >
                  <span className="font-sans text-[11px] font-bold opacity-80">OEB STU ID</span>
                  <span>{student.oebStuCode}</span>
                  {copiedKey === 'oeb' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5 opacity-70" />
                  )}
                </button>
              )}
              {student.grade8AdmissionCode && (
                <button
                  type="button"
                  onClick={() =>
                    void copyIdValue('g8', student.grade8AdmissionCode!, 'Grade 8 Code')
                  }
                  className="min-h-[36px] px-2.5 rounded-lg border inline-flex items-center gap-1.5 font-mono font-semibold hover:bg-[var(--brand-soft)] transition-colors"
                  style={{borderColor: 'var(--border-subtle)', color: 'var(--text-primary)'}}
                  title="Copy Grade 8 Admission Code"
                >
                  <span className="font-sans text-[11px] font-bold opacity-70">G8 Code</span>
                  <span>{student.grade8AdmissionCode}</span>
                  {copiedKey === 'g8' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5 opacity-60" />
                  )}
                </button>
              )}
            </div>
          )}

          {/* Core Identity */}
          <dl className="divide-y text-xs" style={{borderColor: 'var(--border-subtle)'}}>
            <DrawerRow label="Gender / Age" value={`${student.gender}${age !== null ? ` · ${age} yrs` : ''}`} />
            <DrawerRow label="DOB" value={formatDateByMode(student.dateOfBirth, settings.calendarDisplayMode)} />
            {isAdmin && (
              <>
                <DrawerRow label="Mother's Name" value={student.motherName || '—'} />
                <DrawerRow
                  label="Emergency Contact Name"
                  value={student.emergencyContactName || student.guardianName || '—'}
                />
                <DrawerRow
                  label="Emergency Contact Number"
                  value={student.emergencyContactNumber || student.emergencyPhone || '—'}
                  mono
                />
                <DrawerRow label="FIN" value={student.fin || '—'} mono />
                <DrawerRow label="FAN" value={student.fan || '—'} mono />
                <DrawerRow label="Address" value={fullAddr || '—'} />
              </>
            )}
          </dl>

          {/* Origin / Transfer History */}
          {student.origin && (
            <section className="space-y-2 pt-3 border-t" style={{borderColor: 'var(--border-subtle)'}}>
              <h3 className="text-xs font-bold" style={{color: 'var(--brand-primary)'}}>
                Origin & Previous School
              </h3>
              <dl className="divide-y text-xs" style={{borderColor: 'var(--border-subtle)'}}>
                <DrawerRow label="Previous School" value={student.origin.previousSchoolName || '—'} />
                <DrawerRow label="Last Grade / Stream" value={`Grade ${student.origin.lastGradeCompleted || '—'} · ${student.origin.previousStream || '—'}`} />
                <DrawerRow label="Transfer Cert No" value={student.origin.transferCertNo || '—'} mono />
                <DrawerRow label="Origin Address" value={formatAddressParts(student.origin) || '—'} />
              </dl>
            </section>
          )}

          {/* Conduct & Commendation Log (Admin & Section Homeroom Teacher only) */}
          {canEditConduct && (
            <section className="space-y-2.5 pt-3 border-t" style={{borderColor: 'var(--border-subtle)'}}>
              <h3 className="text-xs font-bold flex items-center gap-1.5" style={{color: 'var(--brand-primary)'}}>
                <Award className="w-3.5 h-3.5" />
                <span>Conduct &amp; Commendation Log</span>
              </h3>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const res = addStudentConductLog(student.id, {
                    category: conductCategory,
                    note: conductNote,
                  });
                  if (res.ok) setConductNote('');
                }}
                className="space-y-2 p-2.5 rounded-xl border"
                style={{borderColor: 'var(--border-subtle)', backgroundColor: 'var(--surface-elevated)'}}
              >
                <div className="flex flex-wrap gap-2">
                  <select
                    value={conductCategory}
                    onChange={(e) => setConductCategory(e.target.value as StudentConductCategory)}
                    aria-label="Conduct Category"
                    className="bb-input flex-1 text-xs"
                  >
                    <option value="Commendation">Commendation</option>
                    <option value="Guidance Note">Guidance Note</option>
                    <option value="Conduct Warning">Conduct Warning</option>
                  </select>
                  <button
                    type="submit"
                    disabled={!conductNote.trim()}
                    className="bb-btn-primary inline-flex items-center gap-1 text-xs px-3"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Note</span>
                  </button>
                </div>
                <textarea
                  value={conductNote}
                  onChange={(e) => setConductNote(e.target.value)}
                  rows={2}
                  placeholder="Record positive commendation, guidance remark, or conduct note..."
                  className="bb-input w-full text-xs py-2"
                />
              </form>

              {activeConductLogs.length === 0 ? (
                <p className="text-xs" style={{color: 'var(--text-muted)'}}>
                  No conduct remarks recorded yet.
                </p>
              ) : (
                <div className="space-y-2">
                  {activeConductLogs.map((entry) => {
                    const tone =
                      entry.category === 'Commendation'
                        ? {bg: 'var(--status-success-bg)', fg: 'var(--status-success-text)', border: 'var(--status-success-border)'}
                        : entry.category === 'Conduct Warning'
                          ? {bg: 'var(--status-danger-bg)', fg: 'var(--status-danger-text)', border: 'var(--status-danger-border)'}
                          : {bg: 'var(--status-warning-bg)', fg: 'var(--status-warning-text)', border: 'var(--status-warning-border)'};
                    return (
                      <div
                        key={entry.id}
                        className="p-2.5 rounded-xl border text-xs space-y-1"
                        style={{borderColor: 'var(--border-subtle)', backgroundColor: 'var(--surface-elevated)'}}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className="px-2 py-0.5 rounded border text-[10px] font-bold"
                            style={{backgroundColor: tone.bg, color: tone.fg, borderColor: tone.border}}
                          >
                            {entry.category}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <span className="text-[10px] tabular-data" style={{color: 'var(--text-muted)'}}>
                              {entry.dateEc} · {entry.dateIso}
                            </span>
                            <button
                              type="button"
                              onClick={() => deleteStudentConductLog(student.id, entry.id)}
                              aria-label="Delete conduct note"
                              className="p-1 rounded hover:bg-[var(--status-danger-bg)]"
                              style={{color: 'var(--status-danger-text)'}}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                        <p className="leading-snug" style={{color: 'var(--text-primary)'}}>{entry.note}</p>
                        <div className="text-[10px]" style={{color: 'var(--text-muted)'}}>
                          By {entry.authorName} ({entry.authorRole})
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* Internal Biftu Bari Multi-Year Academic History Viewer */}
          <section className="space-y-2 pt-3 border-t" style={{borderColor: 'var(--border-subtle)'}}>
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-bold" style={{color: 'var(--brand-primary)'}}>
                Biftu Bari Academic History
              </h3>
              {historyEntries.length > 0 && (
                <select
                  value={activeHistoryEntry?.yearEc || ''}
                  onChange={(e) => setSelectedHistoryYear(e.target.value)}
                  aria-label="Inspect Historical Academic Year"
                  className="bb-input text-xs py-1 px-2 min-h-[36px] tabular-data"
                >
                  {historyEntries.map((h) => (
                    <option key={h.yearEc} value={h.yearEc}>
                      {h.yearEc} E.C. · Grade {h.grade}
                    </option>
                  ))}
                </select>
              )}
            </div>
            {!activeHistoryEntry ? (
              <p className="text-xs" style={{color: 'var(--text-muted)'}}>
                No closed Biftu Bari academic years yet.
              </p>
            ) : (
              <div
                className="p-3 rounded-xl border text-xs space-y-2"
                style={{borderColor: 'var(--border-subtle)', backgroundColor: 'var(--surface-elevated)'}}
              >
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="font-bold">
                      {activeHistoryEntry.yearEc} E.C. · Grade {activeHistoryEntry.grade}
                      {activeHistoryEntry.section} ({activeHistoryEntry.stream})
                    </div>
                    <div style={{color: 'var(--text-muted)'}}>
                      {activeHistoryEntry.decision}
                      {activeHistoryEntry.rank > 0 ? ` · Rank #${activeHistoryEntry.rank}` : ''}
                    </div>
                  </div>
                  <div className="text-right tabular-data">
                    <div className="text-sm font-extrabold" style={{color: 'var(--brand-primary)'}}>
                      {activeHistoryEntry.yearlyAverage.toFixed(1)}%
                    </div>
                    <div className="text-[10px]" style={{color: 'var(--text-muted)'}}>
                      S1 {activeHistoryEntry.s1Average.toFixed(1)} · S2 {activeHistoryEntry.s2Average.toFixed(1)}
                    </div>
                  </div>
                </div>
                {Object.keys(activeHistoryEntry.subjectTotals || {}).length > 0 && (
                  <div className="pt-2 border-t grid grid-cols-2 gap-1.5" style={{borderColor: 'var(--border-subtle)'}}>
                    {Object.entries(activeHistoryEntry.subjectTotals).map(([subKey, score]) => {
                      const subObj = snapshot.subjects.find(
                        (s) => s.id === subKey || s.name.toLowerCase() === subKey.toLowerCase(),
                      );
                      return (
                        <div key={subKey} className="flex justify-between gap-1 px-2 py-1 rounded bg-white/50 dark:bg-black/20">
                          <span className="truncate">{subObj?.name || subKey}</span>
                          <span className="font-bold tabular-data shrink-0">{Number(score).toFixed(1)}</span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Outside-school Previous Transcripts separated by stream */}
          <section className="space-y-2 pt-3 border-t" style={{borderColor: 'var(--border-subtle)'}}>
            <h3 className="text-xs font-bold" style={{color: 'var(--brand-primary)'}}>
              Outside-School Transcripts (By Stream)
            </h3>
            {extGeneral.length + extNat.length + extSoc.length === 0 ? (
              <p className="text-xs" style={{color: 'var(--text-muted)'}}>
                No outside-school transcripts attached.
              </p>
            ) : (
              <div className="space-y-1.5 text-xs">
                {[
                  {label: 'General (G9–10)', list: extGeneral},
                  {label: 'Natural Science', list: extNat},
                  {label: 'Social Science', list: extSoc},
                ].map((group) =>
                  group.list.map((e) => (
                    <div
                      key={e.id}
                      className="p-2.5 rounded-lg border flex justify-between gap-2"
                      style={{borderColor: 'var(--border-subtle)'}}
                    >
                      <div>
                        <span className="font-semibold">{group.label} · G{e.grade} ({e.academicYearEc} E.C.)</span>
                        <div style={{color: 'var(--text-muted)'}}>{e.schoolName}</div>
                      </div>
                      <span className="tabular-data font-bold">{e.average.toFixed(1)}</span>
                    </div>
                  )),
                )}
              </div>
            )}
          </section>
        </div>

        <div
          className="px-5 py-3.5 border-t flex flex-wrap gap-2 shrink-0 pb-safe"
          style={{borderColor: 'var(--border-subtle)', backgroundColor: 'var(--surface-elevated)'}}
        >
          <button
            type="button"
            onClick={onShowQr}
            className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs min-h-[44px] whitespace-nowrap"
          >
            <QrCode className="w-4 h-4 shrink-0" />
            <span>QR ID</span>
          </button>
          <button
            type="button"
            onClick={handleShowId}
            className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs min-h-[44px] whitespace-nowrap"
          >
            <IdCard className="w-4 h-4 shrink-0" />
            <span>Show ID</span>
          </button>
          <button
            type="button"
            onClick={() => exportOfficialTranscriptPdf(student, snapshot)}
            className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs min-h-[44px] whitespace-nowrap"
          >
            <FileDown className="w-4 h-4 shrink-0" />
            <span>Official Transcript PDF</span>
          </button>
          {(isAdmin || canEnrollStudents) && onEdit && (
            <button type="button" onClick={onEdit} className="bb-btn-primary inline-flex items-center gap-1.5 text-xs">
              <Edit3 className="w-4 h-4" />
              <span>Edit</span>
            </button>
          )}
          {isAdmin && (
            <>
              <button
                type="button"
                onClick={() =>
                  setFolderMonitor(
                    student.folderId,
                    student.isMonitor ? undefined : student.id,
                  )
                }
                className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs"
              >
                <Shield className="w-4 h-4" />
                <span>{student.isMonitor ? 'Unset Monitor' : 'Set Monitor'}</span>
              </button>
              {onDelete && (
                confirmDeleteStudent ? (
                  <div className="inline-flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmDeleteStudent(false);
                        onDelete();
                      }}
                      className="min-h-[40px] px-3 rounded-xl text-xs font-bold border"
                      style={{
                        backgroundColor: 'var(--status-danger-text)',
                        color: '#FFFFFF',
                        borderColor: 'var(--status-danger-text)',
                      }}
                    >
                      Confirm Delete
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteStudent(false)}
                      className="bb-btn-secondary min-h-[40px] px-3 text-xs"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteStudent(true)}
                    className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs"
                    style={{color: 'var(--status-danger-text)', borderColor: 'var(--status-danger-border)'}}
                  >
                    <Trash2 className="w-4 h-4" />
                    <span>Delete</span>
                  </button>
                )
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};

interface TeacherDrawerProps {
  teacher: TeacherRecord;
  onClose: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
  onShowQr: () => void;
}

export const TeacherProfileDrawer: React.FC<TeacherDrawerProps> = ({
  teacher,
  onClose,
  onEdit,
  onDelete,
  onShowQr,
}) => {
  const {isAdmin, snapshot, navigateAndScrollTo} = useSchool();
  const [confirmDeleteTeacher, setConfirmDeleteTeacher] = useState(false);
  const missing = getMissingProfileFields(teacher, 'Teacher');
  const subjectName = (id: string) =>
    snapshot.subjects.find((s) => s.id === id)?.name || id;
  const folderLabel = (id: string) =>
    snapshot.classFolders.find((f) => f.id === id)?.label || id;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose]);

  const handleShowId = () => {
    onClose();
    navigateAndScrollTo({
      route: 'print',
      tab: 'show-id',
      disclosureIds: ['nav-id'],
      targetId: 'print-show-id',
      personId: teacher.id,
      personKind: 'Teacher',
      returnDrawer: {kind: 'Teacher', id: teacher.id},
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-stretch sm:justify-end"
      role="dialog"
      aria-modal="true"
      aria-label={`Profile for ${teacher.fullName}`}
      onClick={onClose}
    >
      <div
        className="bb-card w-full sm:w-[440px] sm:max-w-[92vw] max-h-[88dvh] sm:max-h-[100dvh] rounded-t-3xl sm:rounded-none sm:rounded-l-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sm:hidden w-10 h-1.5 rounded-full mx-auto mt-2.5 bg-slate-300 dark:bg-slate-600" />
        <div
          className="px-5 py-4 border-b flex items-start justify-between gap-3 shrink-0"
          style={{borderColor: 'var(--border-subtle)', backgroundColor: 'var(--surface-elevated)'}}
        >
          <div className="flex items-center gap-3 min-w-0">
            <div
              className="w-12 h-12 rounded-full flex items-center justify-center font-bold text-sm shrink-0 overflow-hidden border"
              style={{
                backgroundColor: 'var(--brand-soft)',
                color: 'var(--brand-primary)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              {teacher.identityPhotoRaw ? (
                <img src={teacher.identityPhotoRaw} alt="" className="w-full h-full object-cover" />
              ) : (
                teacher.fullName.slice(0, 2).toUpperCase()
              )}
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold truncate">{teacher.fullName}</h2>
              <p className="text-xs tabular-data" style={{color: 'var(--text-muted)'}}>
                {teacher.id} · {teacher.assignedRole || 'Faculty'}
              </p>
              <div className="flex flex-wrap gap-2 mt-1 text-[11px] font-semibold">
                <span style={{color: teacher.registrationStatus === 'Active' ? 'var(--status-success-text)' : 'var(--status-warning-text)'}}>
                  {teacher.registrationStatus}
                </span>
                {teacher.homeroomFolderId && <span style={{color: 'var(--brand-accent)'}}>· Homeroom</span>}
                {missing.length > 0 && <span style={{color: 'var(--status-danger-text)'}}>· Incomplete Profile</span>}
              </div>
            </div>
          </div>
          <button type="button" onClick={onClose} className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl hover:bg-[var(--brand-soft)]">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 flex-1 text-xs">
          {teacher.phone && (
            <div className="grid grid-cols-2 gap-2.5">
              <a href={`tel:${teacher.phone}`} className="bb-btn-secondary inline-flex items-center justify-center gap-2 text-xs">
                <Phone className="w-4 h-4" />
                <span>Call {teacher.phone}</span>
              </a>
              <a href={`sms:${teacher.phone}`} className="bb-btn-secondary inline-flex items-center justify-center gap-2 text-xs">
                <MessageSquare className="w-4 h-4" />
                <span>SMS</span>
              </a>
            </div>
          )}

          <dl className="divide-y" style={{borderColor: 'var(--border-subtle)'}}>
            <DrawerRow label="Qualification" value={teacher.qualification || '—'} />
            <DrawerRow label="Gender" value={teacher.gender} />
            <DrawerRow label="Weekly Periods" value={String(teacher.weeklyPeriods ?? 0)} mono />
            <DrawerRow label="Card Status" value={teacher.cardStatus} />
            <DrawerRow label="Homeroom Section" value={teacher.homeroomFolderId ? folderLabel(teacher.homeroomFolderId) : 'None'} />
            <DrawerRow label="Subjects" value={teacher.subjects.map(subjectName).join(', ') || 'None'} />
            <DrawerRow label="Assigned Sections" value={teacher.assignedFolderIds.map(folderLabel).join(', ') || 'None'} />
          </dl>
        </div>

        <div
          className="px-5 py-3.5 border-t flex flex-wrap gap-2 shrink-0 pb-safe"
          style={{borderColor: 'var(--border-subtle)', backgroundColor: 'var(--surface-elevated)'}}
        >
          <button
            type="button"
            onClick={onShowQr}
            className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs min-h-[44px] whitespace-nowrap"
          >
            <QrCode className="w-4 h-4 shrink-0" />
            <span>QR ID</span>
          </button>
          <button
            type="button"
            onClick={handleShowId}
            className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs min-h-[44px] whitespace-nowrap"
          >
            <IdCard className="w-4 h-4 shrink-0" />
            <span>Show ID</span>
          </button>
          {isAdmin && onEdit && (
            <button type="button" onClick={onEdit} className="bb-btn-primary inline-flex items-center gap-1.5 text-xs">
              <Edit3 className="w-4 h-4" />
              <span>Edit</span>
            </button>
          )}
          {isAdmin && onDelete && (
            confirmDeleteTeacher ? (
              <div className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setConfirmDeleteTeacher(false);
                    onDelete();
                  }}
                  className="min-h-[40px] px-3 rounded-xl text-xs font-bold border"
                  style={{
                    backgroundColor: 'var(--status-danger-text)',
                    color: '#FFFFFF',
                    borderColor: 'var(--status-danger-text)',
                  }}
                >
                  Confirm Delete
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteTeacher(false)}
                  className="bb-btn-secondary min-h-[40px] px-3 text-xs"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDeleteTeacher(true)}
                className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs"
                style={{color: 'var(--status-danger-text)', borderColor: 'var(--status-danger-border)'}}
              >
                <Trash2 className="w-4 h-4" />
                <span>Delete</span>
              </button>
            )
          )}
        </div>
      </div>
    </div>
  );
};

const DrawerRow: React.FC<{label: string; value: string; mono?: boolean}> = ({
  label,
  value,
  mono,
}) => (
  <div className="py-2 flex flex-col sm:flex-row sm:justify-between gap-0.5">
    <dt style={{color: 'var(--text-muted)'}}>{label}</dt>
    <dd className={`font-medium sm:text-right break-words ${mono ? 'tabular-data' : ''}`}>
      {value}
    </dd>
  </div>
);
