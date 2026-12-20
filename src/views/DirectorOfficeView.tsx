import React, {useMemo, useState} from 'react';
import {
  CalendarDays,
  CheckCircle2,
  ClipboardCheck,
  FileText,
  GraduationCap,
  Lock,
  Plus,
  Printer,
  ShieldCheck,
  Trash2,
  Unlock,
  Upload,
} from 'lucide-react';
import {RolloverWizardModal} from '../components/RolloverWizardModal';
import {useSchool} from '../context/SchoolContext';
import {subjectAppliesToFolder} from '../data/subjectPresets';
import type {AcademicCalendarEvent, DirectorLog, TeacherAttendanceLog} from '../types/school';
import {formatDateByMode, todayISO} from '../utils/ethiopianDate';
import {getEffectiveSchoolLogo} from '../utils/schoolLogo';
import {compressImageForUpload} from '../utils/imageCompression';

type OfficeTab =
  | 'overview'
  | 'readiness'
  | 'locks'
  | 'letters'
  | 'staff'
  | 'g12'
  | 'calendar'
  | 'audit';

export const DirectorOfficeView: React.FC = () => {
  const {
    snapshot,
    settings,
    isAdmin,
    updateSettings,
    addDirectorLog,
    updateDirectorLogStatus,
    toggleSemesterLockWithPassword,
    saveTeacherAttendance,
    addCalendarEvent,
    deleteCalendarEvent,
    showToast,
  } = useSchool();

  const [tab, setTab] = useState<OfficeTab>('overview');
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<DirectorLog['category']>('Notice');
  const [details, setDetails] = useState('');
  const [rolloverOpen, setRolloverOpen] = useState(false);

  // Semester lock state
  const [lockTerm, setLockTerm] = useState(`${settings.academicYear}_${settings.activeSemester}`);
  const [lockPassword, setLockPassword] = useState('');
  const [lockMsg, setLockMsg] = useState('');

  // Official Letter Template state
  const [letterType, setLetterType] = useState<'official' | 'summons' | 'transfer'>('official');
  const [letterRecipient, setLetterRecipient] = useState('');
  const [letterBody, setLetterBody] = useState('');

  // Teacher attendance date
  const [staffDate, setStaffDate] = useState(todayISO());

  // Calendar form
  const [evTitle, setEvTitle] = useState('');
  const [evDate, setEvDate] = useState(todayISO());
  const [evCat, setEvCat] = useState<AcademicCalendarEvent['category']>('Exam');

  const readinessMatrix = useMemo(() => {
    const activeSubjects = snapshot.subjects.filter((s) => s.status !== 'archived');
    return snapshot.classFolders.map((folder) => {
      const studentsInFolder = snapshot.students.filter(
        (s) => !s.deletedAt && s.folderId === folder.id && s.registrationStatus === 'Active',
      );
      const cols = activeSubjects.map((sub) => {
        if (!subjectAppliesToFolder(sub, folder.grade, folder.stream, folder.id)) {
          return {subjectId: sub.id, code: sub.code, na: true, pct: 0, graded: 0, total: 0};
        }
        const graded = snapshot.marks.filter(
          (m) =>
            !m.deletedAt &&
            !m.absentSkip &&
            m.academicYear === settings.academicYear &&
            m.semester === settings.activeSemester &&
            m.folderId === folder.id &&
            m.subjectId === sub.id,
        ).length;
        const total = studentsInFolder.length;
        const pct = total > 0 ? Math.min(100, Math.round((graded / total) * 100)) : 0;
        return {subjectId: sub.id, code: sub.code, na: false, pct, graded, total};
      });
      return {folder, cols};
    });
  }, [snapshot.classFolders, snapshot.subjects, snapshot.students, snapshot.marks, settings.academicYear, settings.activeSemester]);

  const g12Candidates = useMemo(() => {
    return snapshot.students
      .filter((s) => !s.deletedAt && s.grade === 12 && s.registrationStatus === 'Active')
      .map((s) => {
        const hasFin = (s.fin || '').length === 12;
        const hasFan = (s.fan || '').length === 16;
        const hasPhoto = Boolean(s.identityPhotoRaw);
        const hasG9G10 =
          (s.previousTranscripts?.general?.length || 0) >= 2 ||
          Object.values(s.schoolYearHistory || {}).some((h) => h.grade === 9 || h.grade === 10);
        const ready = hasFin && hasFan && hasPhoto && hasG9G10;
        return {student: s, hasFin, hasFan, hasPhoto, hasG9G10, ready};
      });
  }, [snapshot.students]);

  if (!isAdmin) {
    return (
      <div className="bb-card rounded-2xl p-8 text-center max-w-lg mx-auto">
        <p className="font-semibold">Admin Access Required</p>
        <p className="text-sm mt-1" style={{color: 'var(--text-muted)'}}>
          Director Office logs, rollover wizard, and official seals are restricted to Admin accounts.
        </p>
      </div>
    );
  }

  const handleAssetUpload = async (
    key: 'schoolLogo' | 'schoolStamp' | 'directorStamp' | 'directorSignature',
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const result = await compressImageForUpload(file, {
        kind: 'media',
        preserveAlpha: true,
      });
      updateSettings({
        media: {...settings.media, [key]: result.dataUrl},
      });
      showToast(`Updated ${key} (${result.summary})`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : `Could not process ${key} image.`;
      showToast(msg);
    }
  };

  const submitLog = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    addDirectorLog({
      date: todayISO(),
      category,
      title: title.trim(),
      details: details.trim(),
      status: 'Open',
    });
    setTitle('');
    setDetails('');
  };

  const handleLockToggle = async (targetLock: boolean) => {
    setLockMsg('');
    const res = await toggleSemesterLockWithPassword(lockTerm, targetLock, lockPassword);
    setLockMsg(res.message);
    if (res.ok) setLockPassword('');
  };

  const activeTeachers = snapshot.teachers.filter((t) => !t.deletedAt && t.registrationStatus === 'Active');

  const getTeacherLog = (teacherId: string): TeacherAttendanceLog | undefined =>
    (snapshot.teacherAttendance || []).find(
      (l) => l.teacherId === teacherId && l.date === staffDate,
    );

  const navTabs: Array<{id: OfficeTab; label: string}> = [
    {id: 'overview', label: 'Briefing & Logs'},
    {id: 'readiness', label: 'Mark Readiness'},
    {id: 'locks', label: 'Semester Locks'},
    {id: 'letters', label: 'Official Letters'},
    {id: 'staff', label: 'Staff Attendance'},
    {id: 'g12', label: 'Grade 12 Checklist'},
    {id: 'calendar', label: 'Calendar'},
    {id: 'audit', label: 'Audit Log'},
  ];

  const activeStudentCount = snapshot.students.filter(
    (s) => !s.deletedAt && s.registrationStatus === 'Active',
  ).length;
  const todayAtt = snapshot.attendance.filter((a) => a.date === todayISO());
  const todayRate =
    todayAtt.length > 0
      ? Math.round(
          (todayAtt.filter((a) => a.status === 'Present' || a.status === 'Late').length /
            todayAtt.length) *
            100,
        )
      : null;

  return (
    <div className="space-y-6 max-w-[1440px] mx-auto">
      {/* Rollover Banner */}
      <section className="no-print bb-card rounded-2xl p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-bold">
            Active Academic Year: {settings.academicYear} E.C. ({settings.activeSemester})
          </h2>
          <p className="text-xs mt-0.5" style={{color: 'var(--text-secondary)'}}>
            Archive the closing year, open fresh Grade 9 intake sections, promote passing Grades 9–11 (stream routing for Grade 10), keep non-passing Repeating, and graduate Grade 12 to Alumni.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 shrink-0">
          <button
            type="button"
            onClick={() => window.print()}
            className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs"
          >
            <Printer className="w-4 h-4" />
            <span>Print Briefing</span>
          </button>
          <button
            type="button"
            onClick={() => setRolloverOpen(true)}
            className="bb-btn-primary inline-flex items-center justify-center gap-2 text-xs whitespace-nowrap"
          >
            <GraduationCap className="w-4 h-4" />
            <span>Start New Academic Year (E.C.) & Rollover</span>
          </button>
        </div>
      </section>

      {/* Sub-navigation */}
      <div className="no-print flex flex-wrap gap-2">
        {navTabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className="min-h-[42px] px-3.5 rounded-xl text-xs font-bold border transition-colors"
            style={
              tab === t.id
                ? {backgroundColor: 'var(--brand-primary)', color: '#FFFFFF', borderColor: 'transparent'}
                : {backgroundColor: 'var(--surface-card)', borderColor: 'var(--border-subtle)'}
            }
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Overview: Executive Briefing + Seals + Director Logs */}
      {tab === 'overview' && (
        <div className="space-y-6">
          <section className="bb-card rounded-2xl p-6 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-bold">Executive Briefing — {settings.schoolName}</h3>
              <span className="text-xs tabular-data" style={{color: 'var(--text-muted)'}}>
                {formatDateByMode(new Date(), settings.calendarDisplayMode)}
              </span>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
              <div className="p-3.5 rounded-xl border" style={{borderColor: 'var(--border-subtle)'}}>
                <div className="text-xs" style={{color: 'var(--text-muted)'}}>Active Students</div>
                <div className="text-2xl font-bold tabular-data">{activeStudentCount}</div>
              </div>
              <div className="p-3.5 rounded-xl border" style={{borderColor: 'var(--border-subtle)'}}>
                <div className="text-xs" style={{color: 'var(--text-muted)'}}>Active Teachers</div>
                <div className="text-2xl font-bold tabular-data">{activeTeachers.length}</div>
              </div>
              <div className="p-3.5 rounded-xl border" style={{borderColor: 'var(--border-subtle)'}}>
                <div className="text-xs" style={{color: 'var(--text-muted)'}}>Today Attendance</div>
                <div className="text-2xl font-bold tabular-data">
                  {todayRate !== null ? `${todayRate}%` : '—'}
                </div>
              </div>
              <div className="p-3.5 rounded-xl border" style={{borderColor: 'var(--border-subtle)'}}>
                <div className="text-xs" style={{color: 'var(--text-muted)'}}>G12 Exam Ready</div>
                <div className="text-2xl font-bold tabular-data">
                  {g12Candidates.filter((c) => c.ready).length}/{g12Candidates.length}
                </div>
              </div>
            </div>
          </section>

          <section className="no-print bb-card rounded-2xl p-6 space-y-4">
            <div>
              <h2 className="text-base font-bold">Official School Seals & Signatures</h2>
              <p className="text-xs mt-0.5" style={{color: 'var(--text-muted)'}}>
                Stored offline in IndexedDB and synced to /media when cloud sync is enabled.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {(
                [
                  {key: 'schoolLogo', label: 'School Crest Logo'},
                  {key: 'schoolStamp', label: 'Official School Stamp'},
                  {key: 'directorStamp', label: 'Director Stamp'},
                  {key: 'directorSignature', label: 'Director Signature'},
                ] as const
              ).map((item) => (
                <div
                  key={item.key}
                  className="p-4 rounded-xl border flex flex-col items-center gap-3 text-center"
                  style={{backgroundColor: 'var(--surface-elevated)', borderColor: 'var(--border-subtle)'}}
                >
                  <div className="w-20 h-20 rounded-xl bg-white border flex items-center justify-center overflow-hidden p-1" style={{borderColor: 'var(--border-subtle)'}}>
                    {settings.media[item.key] ? (
                      <img src={settings.media[item.key]} alt={item.label} className="max-w-full max-h-full object-contain" />
                    ) : (
                      <span className="text-[11px] text-slate-400">Not uploaded</span>
                    )}
                  </div>
                  <div className="text-xs font-semibold">{item.label}</div>
                  <label className="bb-btn-secondary w-full inline-flex items-center justify-center gap-1.5 text-xs cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    <span>Upload</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={(e) => void handleAssetUpload(item.key, e)}
                      className="hidden"
                    />
                  </label>
                </div>
              ))}
            </div>
          </section>

          <div className="no-print grid grid-cols-1 lg:grid-cols-12 gap-6">
            <form onSubmit={submitLog} className="lg:col-span-5 bb-card rounded-2xl p-6 space-y-4">
              <h3 className="text-base font-bold">Record Director Office Log</h3>
              <div>
                <label className="block text-xs font-medium mb-1">Category</label>
                <select value={category} onChange={(e) => setCategory(e.target.value as DirectorLog['category'])} className="bb-input w-full">
                  <option value="Notice">Notice</option>
                  <option value="Approval">Approval</option>
                  <option value="Transfer">Transfer</option>
                  <option value="Discipline">Discipline</option>
                  <option value="Audit">Audit</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Title</label>
                <input
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g., Grade 11 Science Exam Notice"
                  className="bb-input w-full"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Details</label>
                <textarea
                  rows={3}
                  value={details}
                  onChange={(e) => setDetails(e.target.value)}
                  placeholder="e.g., Official summary or compliance details..."
                  className="bb-input w-full"
                />
              </div>
              <button type="submit" className="bb-btn-primary w-full inline-flex items-center justify-center gap-2">
                <Plus className="w-4 h-4" />
                <span>Add Log Entry</span>
              </button>
            </form>

            <section className="lg:col-span-7 bb-card rounded-2xl p-6 space-y-4">
              <h3 className="text-base font-bold">Recent Decisions & Logs</h3>
              {snapshot.directorLogs.length === 0 ? (
                <p className="text-sm" style={{color: 'var(--text-muted)'}}>No entries recorded yet.</p>
              ) : (
                <div className="divide-y" style={{borderColor: 'var(--border-subtle)'}}>
                  {snapshot.directorLogs.map((log) => (
                    <div key={log.id} className="py-3.5 space-y-1.5">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="font-semibold text-sm">{log.title}</div>
                          <div className="text-xs tabular-data" style={{color: 'var(--text-muted)'}}>
                            {log.date} · {log.category} · {log.createdBy}
                          </div>
                        </div>
                        {log.status !== 'Approved' && (
                          <button
                            type="button"
                            onClick={() => updateDirectorLogStatus(log.id, 'Approved')}
                            className="bb-btn-secondary inline-flex items-center gap-1 text-xs min-h-[36px] px-2.5"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Approve</span>
                          </button>
                        )}
                      </div>
                      <p className="text-xs" style={{color: 'var(--text-secondary)'}}>{log.details}</p>
                      <div className="text-xs font-semibold" style={{color: log.status === 'Approved' ? 'var(--status-success-text)' : 'var(--brand-accent)'}}>
                        Status: {log.status}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      {/* Mark-Submission Readiness Matrix */}
      {tab === 'readiness' && (
        <section className="bb-card rounded-2xl overflow-x-auto">
          <div className="p-4 border-b" style={{borderColor: 'var(--border-subtle)'}}>
            <h3 className="text-base font-bold">
              Class/Section × Subject Mark-Submission Readiness ({settings.academicYear} · {settings.activeSemester})
            </h3>
          </div>
          <table className="w-full text-xs min-w-[780px]">
            <thead>
              <tr className="border-b" style={{borderColor: 'var(--border-subtle)', color: 'var(--text-muted)'}}>
                <th className="py-3 px-4 text-left font-medium">Section</th>
                {snapshot.subjects
                  .filter((s) => s.status !== 'archived')
                  .map((s) => (
                    <th key={s.id} className="py-3 px-2 text-center font-medium">{s.code}</th>
                  ))}
              </tr>
            </thead>
            <tbody className="divide-y" style={{borderColor: 'var(--border-subtle)'}}>
              {readinessMatrix.map((row) => (
                <tr key={row.folder.id}>
                  <td className="py-2.5 px-4 font-semibold whitespace-nowrap">{row.folder.label}</td>
                  {row.cols.map((c) => (
                    <td key={c.subjectId} className="py-2 px-2 text-center tabular-data">
                      {c.na ? (
                        <span style={{color: 'var(--text-muted)'}}>—</span>
                      ) : (
                        <span
                          className="inline-block px-2 py-0.5 rounded font-bold"
                          style={{
                            backgroundColor:
                              c.pct === 100
                                ? 'var(--status-success-bg)'
                                : c.pct > 0
                                  ? 'var(--status-warning-bg)'
                                  : 'var(--status-danger-bg)',
                            color:
                              c.pct === 100
                                ? 'var(--status-success-text)'
                                : c.pct > 0
                                  ? 'var(--status-warning-text)'
                                  : 'var(--status-danger-text)',
                          }}
                        >
                          {c.pct}%
                        </span>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {/* Password-Gated Semester & Archive Locks */}
      {tab === 'locks' && (
        <section className="bb-card rounded-2xl p-6 max-w-xl space-y-4">
          <h3 className="text-base font-bold flex items-center gap-2">
            <ShieldCheck className="w-4 h-4" style={{color: 'var(--brand-primary)'}} />
            Password-Gated Semester & Archive Locks
          </h3>
          <div className="space-y-3">
            <label className="block text-xs font-medium space-y-1">
              <span>Target Term / Year Key</span>
              <select value={lockTerm} onChange={(e) => setLockTerm(e.target.value)} className="bb-input w-full">
                <option value={`${settings.academicYear}_S1`}>{settings.academicYear} E.C. · Semester 1</option>
                <option value={`${settings.academicYear}_S2`}>{settings.academicYear} E.C. · Semester 2</option>
              </select>
            </label>
            <label className="block text-xs font-medium space-y-1">
              <span>Admin Password Confirmation</span>
              <input
                type="password"
                value={lockPassword}
                onChange={(e) => setLockPassword(e.target.value)}
                placeholder="Enter Admin password"
                className="bb-input w-full"
              />
            </label>
            <div className="text-xs">
              Current state:{' '}
              <strong>{settings.lockedSemesters[lockTerm] ? 'LOCKED (Read-Only)' : 'UNLOCKED (Editable)'}</strong>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => handleLockToggle(true)}
                className="bb-btn-primary inline-flex items-center gap-1.5 text-xs"
              >
                <Lock className="w-4 h-4" />
                <span>Lock Term</span>
              </button>
              <button
                type="button"
                onClick={() => handleLockToggle(false)}
                className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs"
              >
                <Unlock className="w-4 h-4" />
                <span>Unlock Term</span>
              </button>
            </div>
            {lockMsg && <p className="text-xs font-medium" style={{color: 'var(--brand-primary)'}}>{lockMsg}</p>}
          </div>
        </section>
      )}

      {/* A4 Official Letters, Parent Summons & Transfer Clearance */}
      {tab === 'letters' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <section className="no-print lg:col-span-5 bb-card rounded-2xl p-6 space-y-4">
            <h3 className="text-base font-bold flex items-center gap-2">
              <FileText className="w-4 h-4" style={{color: 'var(--brand-primary)'}} />
              A4 Official Document Builder
            </h3>
            <label className="block text-xs font-medium space-y-1">
              <span>Template</span>
              <select
                value={letterType}
                onChange={(e) => setLetterType(e.target.value as 'official' | 'summons' | 'transfer')}
                className="bb-input w-full"
              >
                <option value="official">Official School Letter</option>
                <option value="summons">Parent / Guardian Summons</option>
                <option value="transfer">Transfer Clearance Certificate</option>
              </select>
            </label>
            <label className="block text-xs font-medium space-y-1">
              <span>Recipient / Student Name</span>
              <input
                value={letterRecipient}
                onChange={(e) => setLetterRecipient(e.target.value)}
                placeholder="e.g., Parent of Chaltu Bekele (ENR-2019-0001)"
                className="bb-input w-full"
              />
            </label>
            <label className="block text-xs font-medium space-y-1">
              <span>Message / Reason</span>
              <textarea
                rows={5}
                value={letterBody}
                onChange={(e) => setLetterBody(e.target.value)}
                placeholder="e.g., Requesting parent/guardian meeting regarding semester progress..."
                className="bb-input w-full"
              />
            </label>
            <button
              type="button"
              onClick={() => window.print()}
              className="bb-btn-primary w-full inline-flex items-center justify-center gap-2 text-xs"
            >
              <Printer className="w-4 h-4" />
              <span>Print A4 Document</span>
            </button>
          </section>

          <article className="lg:col-span-7 bb-card rounded-2xl p-8 bg-white text-slate-900 space-y-6">
            <div className="border-b-2 border-blue-900 pb-4 flex items-center justify-between gap-4">
              <div>
                <h2 className="text-lg font-bold text-blue-900">{settings.schoolName}</h2>
                <p className="text-xs text-slate-600">
                  {settings.locationLine} · {settings.regionLine}
                </p>
              </div>
              <img src={getEffectiveSchoolLogo(settings)} alt="" className="w-12 h-12 rounded-full object-cover" />
            </div>
            <div className="text-right text-xs text-slate-600 tabular-data">
              Date: {formatDateByMode(new Date(), settings.calendarDisplayMode)}
            </div>
            <h3 className="text-base font-bold uppercase tracking-wide text-center underline">
              {letterType === 'official'
                ? 'Official School Letter'
                : letterType === 'summons'
                  ? 'Parent / Guardian Summons Notice'
                  : 'Student Transfer Clearance Certificate'}
            </h3>
            <p className="text-sm font-semibold">
              To: {letterRecipient || '____________________________'}
            </p>
            <p className="text-sm leading-relaxed whitespace-pre-line min-h-[140px]">
              {letterBody ||
                (letterType === 'summons'
                  ? 'You are respectfully requested to visit the Director Office of Biftu Bari Secondary School to discuss student attendance and academic progress.'
                  : letterType === 'transfer'
                    ? 'This certifies that the student named above has returned all school textbooks, library materials, and property, and is cleared for official transfer.'
                    : 'Please accept this official correspondence issued by the Office of the Director, Biftu Bari Secondary School.')}
            </p>
            <div className="pt-10 flex justify-between text-xs text-slate-700">
              <div>
                <div className="w-40 border-b border-slate-500 mb-1" />
                <span>School Stamp / Seal</span>
              </div>
              <div className="text-right">
                <div className="w-40 border-b border-slate-500 mb-1 ml-auto" />
                <span>Director: {settings.directorName}</span>
              </div>
            </div>
          </article>
        </div>
      )}

      {/* Teacher Attendance & Substitute Cover Log */}
      {tab === 'staff' && (
        <section className="bb-card rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-bold">Teacher Attendance & Substitute Cover Log</h3>
            <input
              type="date"
              value={staffDate}
              onChange={(e) => setStaffDate(e.target.value)}
              className="bb-input text-xs"
            />
          </div>
          <div className="divide-y" style={{borderColor: 'var(--border-subtle)'}}>
            {activeTeachers.map((t) => {
              const log = getTeacherLog(t.id);
              const curStatus = log?.status || 'Present';
              return (
                <div key={t.id} className="py-3 flex flex-col md:flex-row md:items-center justify-between gap-3">
                  <div>
                    <div className="font-semibold text-sm">{t.fullName}</div>
                    <div className="text-xs tabular-data" style={{color: 'var(--text-muted)'}}>
                      {t.id} · {t.assignedRole}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {(['Present', 'Absent', 'Late', 'Leave'] as const).map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() =>
                          saveTeacherAttendance({
                            id: `${staffDate}_${t.id}`,
                            teacherId: t.id,
                            date: staffDate,
                            status: st,
                            substituteTeacherId: log?.substituteTeacherId,
                            note: log?.note,
                            updatedAt: new Date().toISOString(),
                          })
                        }
                        className="min-h-[38px] px-3 rounded-lg text-xs font-semibold border"
                        style={
                          curStatus === st
                            ? {backgroundColor: 'var(--brand-primary)', color: '#FFFFFF', borderColor: 'transparent'}
                            : {borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)'}
                        }
                      >
                        {st}
                      </button>
                    ))}
                    {(curStatus === 'Absent' || curStatus === 'Leave') && (
                      <select
                        value={log?.substituteTeacherId || ''}
                        onChange={(e) =>
                          saveTeacherAttendance({
                            id: `${staffDate}_${t.id}`,
                            teacherId: t.id,
                            date: staffDate,
                            status: curStatus,
                            substituteTeacherId: e.target.value || undefined,
                            updatedAt: new Date().toISOString(),
                          })
                        }
                        className="bb-input text-xs py-1.5"
                      >
                        <option value="">Assign Substitute</option>
                        {activeTeachers
                          .filter((x) => x.id !== t.id)
                          .map((x) => (
                            <option key={x.id} value={x.id}>{x.fullName}</option>
                          ))}
                      </select>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Grade 12 Exam Candidate Readiness Checklist */}
      {tab === 'g12' && (
        <section className="bb-card rounded-2xl overflow-x-auto">
          <div className="p-4 border-b" style={{borderColor: 'var(--border-subtle)'}}>
            <h3 className="text-base font-bold flex items-center gap-2">
              <ClipboardCheck className="w-4 h-4" style={{color: 'var(--brand-primary)'}} />
              Grade 12 Exam Candidate Readiness Checklist
            </h3>
            <p className="text-xs mt-0.5" style={{color: 'var(--text-muted)'}}>
              Verifies 12-digit FIN, 16-digit FAN, identity photo, and Grades 9–10 general transcripts.
            </p>
          </div>
          <table className="w-full text-xs min-w-[700px]">
            <thead>
              <tr className="border-b" style={{borderColor: 'var(--border-subtle)', color: 'var(--text-muted)'}}>
                <th className="py-3 px-4 text-left">Candidate</th>
                <th className="py-3 px-3 text-center">FIN (12)</th>
                <th className="py-3 px-3 text-center">FAN (16)</th>
                <th className="py-3 px-3 text-center">Photo</th>
                <th className="py-3 px-3 text-center">G9–10 Transcripts</th>
                <th className="py-3 px-4 text-right">Readiness</th>
              </tr>
            </thead>
            <tbody className="divide-y" style={{borderColor: 'var(--border-subtle)'}}>
              {g12Candidates.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center" style={{color: 'var(--text-muted)'}}>
                    No active Grade 12 candidates found.
                  </td>
                </tr>
              ) : (
                g12Candidates.map((c) => (
                  <tr key={c.student.id}>
                    <td className="py-2.5 px-4">
                      <div className="font-semibold">{c.student.fullName}</div>
                      <div className="text-[11px] tabular-data" style={{color: 'var(--text-muted)'}}>
                        {c.student.id} · {c.student.stream}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-center">{c.hasFin ? 'OK' : 'Missing'}</td>
                    <td className="py-2.5 px-3 text-center">{c.hasFan ? 'OK' : 'Missing'}</td>
                    <td className="py-2.5 px-3 text-center">{c.hasPhoto ? 'OK' : 'Missing'}</td>
                    <td className="py-2.5 px-3 text-center">{c.hasG9G10 ? 'OK' : 'Missing'}</td>
                    <td
                      className="py-2.5 px-4 text-right font-bold"
                      style={{color: c.ready ? 'var(--status-success-text)' : 'var(--status-warning-text)'}}
                    >
                      {c.ready ? 'Ready' : 'Incomplete'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </section>
      )}

      {/* Academic Calendar CRUD */}
      {tab === 'calendar' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!evTitle.trim()) return;
              addCalendarEvent({title: evTitle.trim(), date: evDate, category: evCat});
              setEvTitle('');
            }}
            className="lg:col-span-5 bb-card rounded-2xl p-6 space-y-4"
          >
            <h3 className="text-base font-bold flex items-center gap-2">
              <CalendarDays className="w-4 h-4" style={{color: 'var(--brand-primary)'}} />
              Add Calendar Event / Exam
            </h3>
            <input
              required
              value={evTitle}
              onChange={(e) => setEvTitle(e.target.value)}
              placeholder="e.g., Semester 1 Final Exams"
              className="bb-input w-full"
            />
            <input
              type="date"
              required
              value={evDate}
              onChange={(e) => setEvDate(e.target.value)}
              className="bb-input w-full"
            />
            <select
              value={evCat}
              onChange={(e) => setEvCat(e.target.value as AcademicCalendarEvent['category'])}
              className="bb-input w-full"
            >
              <option value="Exam">Exam</option>
              <option value="Holiday">Holiday</option>
              <option value="Event">Event</option>
              <option value="Deadline">Deadline</option>
            </select>
            <button type="submit" className="bb-btn-primary w-full">Add Event</button>
          </form>

          <section className="lg:col-span-7 bb-card rounded-2xl p-6 space-y-3">
            <h3 className="text-base font-bold">Scheduled Events</h3>
            <div className="divide-y" style={{borderColor: 'var(--border-subtle)'}}>
              {(snapshot.calendarEvents || []).map((ev) => (
                <div key={ev.id} className="py-3 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-sm">{ev.title}</div>
                    <div className="text-xs tabular-data" style={{color: 'var(--text-muted)'}}>
                      {formatDateByMode(ev.date, settings.calendarDisplayMode)} · {ev.category}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => deleteCalendarEvent(ev.id)}
                    aria-label="Delete event"
                    className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg hover:bg-[var(--status-danger-bg)]"
                    style={{color: 'var(--status-danger-text)'}}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* Audit Log */}
      {tab === 'audit' && (
        <section className="bb-card rounded-2xl overflow-x-auto">
          <div className="p-4 border-b" style={{borderColor: 'var(--border-subtle)'}}>
            <h3 className="text-base font-bold">Governance & Change Audit Log</h3>
          </div>
          <table className="w-full text-xs min-w-[680px]">
            <thead>
              <tr className="border-b" style={{borderColor: 'var(--border-subtle)', color: 'var(--text-muted)'}}>
                <th className="py-3 px-4 text-left">Timestamp</th>
                <th className="py-3 px-3 text-left">Actor</th>
                <th className="py-3 px-3 text-left">Action</th>
                <th className="py-3 px-4 text-left">Detail</th>
              </tr>
            </thead>
            <tbody className="divide-y" style={{borderColor: 'var(--border-subtle)'}}>
              {(snapshot.auditLogs || []).length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-8 text-center" style={{color: 'var(--text-muted)'}}>
                    No governance actions logged yet.
                  </td>
                </tr>
              ) : (
                (snapshot.auditLogs || []).map((l) => (
                  <tr key={l.id}>
                    <td className="py-2.5 px-4 tabular-data">{new Date(l.timestamp).toLocaleString()}</td>
                    <td className="py-2.5 px-3 font-semibold">{l.actor}</td>
                    <td className="py-2.5 px-3">{l.action}</td>
                    <td className="py-2.5 px-4">{l.detail}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </section>
      )}

      {rolloverOpen && <RolloverWizardModal onClose={() => setRolloverOpen(false)} />}
    </div>
  );
};

export default DirectorOfficeView;
