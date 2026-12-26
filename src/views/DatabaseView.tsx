import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  Archive,
  Download,
  History,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-react';
import {HistoricalImportWizard} from '../components/HistoricalImportWizard';
import {NumericInput} from '../components/NumericInput';
import {SearchBox} from '../components/SearchBox';
import {useSchool} from '../context/SchoolContext';
import type {MarkRecord, SchoolDatabaseSnapshot, StreamType} from '../types/school';
import {exportStudentsSectionExcel, exportTeachersFullExcel} from '../utils/excel';

type DbTab =
  | 'students'
  | 'teachers'
  | 'sections'
  | 'marks'
  | 'attendance'
  | 'subjects';

export const DatabaseView: React.FC = () => {
  const {
    snapshot,
    settings,
    session,
    isAdmin,
    addClassFolder,
    deleteClassFolder,
    saveMarksBatch,
    replaceImportedData,
    syncArchivesNow,
    showToast,
  } = useSchool();

  const [tab, setTab] = useState<DbTab>('sections');
  const [search, setSearch] = useState('');
  const [yearFilter, setYearFilter] = useState(settings.academicYear);
  const [gradeFilter, setGradeFilter] = useState('ALL');
  const [streamFilter, setStreamFilter] = useState('ALL');
  const [sectionFilter, setSectionFilter] = useState('ALL');

  const [newGrade, setNewGrade] = useState(9);
  const [newSection, setNewSection] = useState('B');
  const [newStream, setNewStream] = useState<StreamType>('General');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [archivesSyncing, setArchivesSyncing] = useState(false);
  const didAutoSyncArchivesRef = useRef(false);

  const handleSyncArchives = async () => {
    setArchivesSyncing(true);
    try {
      await syncArchivesNow();
    } finally {
      setArchivesSyncing(false);
    }
  };

  useEffect(() => {
    if (isAdmin && tab === 'sections' && !didAutoSyncArchivesRef.current) {
      didAutoSyncArchivesRef.current = true;
      if (navigator.onLine) {
        void handleSyncArchives();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdmin, tab]);

  const years = useMemo(() => {
    const set = new Set<string>([settings.academicYear]);
    snapshot.classFolders.forEach((f) => set.add(f.academicYearEc || f.academicYear));
    snapshot.marks.forEach((m) => set.add(m.academicYear));
    snapshot.academicArchives.forEach((a) => set.add(a.academicYear));
    return Array.from(set).sort().reverse();
  }, [settings.academicYear, snapshot.classFolders, snapshot.marks, snapshot.academicArchives]);

  const filteredStudents = useMemo(() => {
    const q = search.trim().toLowerCase();
    return snapshot.students.filter((s) => {
      if (s.deletedAt) return false;
      if (gradeFilter !== 'ALL' && String(s.grade) !== gradeFilter) return false;
      if (streamFilter !== 'ALL' && s.stream !== streamFilter) return false;
      if (sectionFilter !== 'ALL' && s.folderId !== sectionFilter) return false;
      if (
        q &&
        !s.fullName.toLowerCase().includes(q) &&
        !s.id.toLowerCase().includes(q) &&
        !(s.fin || '').includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [snapshot.students, search, gradeFilter, streamFilter, sectionFilter]);

  const filteredTeachers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return snapshot.teachers.filter((t) => {
      if (t.deletedAt) return false;
      if (
        q &&
        !t.fullName.toLowerCase().includes(q) &&
        !t.id.toLowerCase().includes(q) &&
        !t.assignedRole.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [snapshot.teachers, search]);

  const filteredMarks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return snapshot.marks.filter((m) => {
      if (m.deletedAt) return false;
      if (yearFilter !== 'ALL' && m.academicYear !== yearFilter) return false;
      if (sectionFilter !== 'ALL' && m.folderId !== sectionFilter) return false;
      const st = snapshot.students.find((s) => s.id === m.studentId);
      if (gradeFilter !== 'ALL' && String(st?.grade || '') !== gradeFilter) return false;
      if (streamFilter !== 'ALL' && st?.stream !== streamFilter) return false;
      if (
        q &&
        !(st?.fullName || '').toLowerCase().includes(q) &&
        !m.studentId.toLowerCase().includes(q) &&
        !m.subjectId.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [snapshot.marks, snapshot.students, yearFilter, sectionFilter, gradeFilter, streamFilter, search]);

  const filteredAttendance = useMemo(() => {
    const q = search.trim().toLowerCase();
    return snapshot.attendance
      .filter((a) => {
        if (sectionFilter !== 'ALL' && a.folderId !== sectionFilter) return false;
        const st = snapshot.students.find((s) => s.id === a.studentId);
        if (q && !(st?.fullName || '').toLowerCase().includes(q) && !a.studentId.toLowerCase().includes(q)) {
          return false;
        }
        return true;
      })
      .slice(-150)
      .reverse();
  }, [snapshot.attendance, snapshot.students, sectionFilter, search]);

  const filteredSubjects = useMemo(() => {
    const q = search.trim().toLowerCase();
    return snapshot.subjects.filter(
      (s) =>
        !q ||
        s.name.toLowerCase().includes(q) ||
        s.code.toLowerCase().includes(q) ||
        s.id.toLowerCase().includes(q),
    );
  }, [snapshot.subjects, search]);

  if (!isAdmin) {
    return (
      <div className="bb-card rounded-2xl p-8 text-center max-w-lg mx-auto">
        <p className="font-semibold">Admin Access Required</p>
      </div>
    );
  }

  const handleInlineMarkUpdate = (
    m: MarkRecord,
    field: 'continuous' | 'midterm' | 'finalExam',
    val: number,
  ) => {
    const sub = snapshot.subjects.find((s) => s.id === m.subjectId);
    const maxMap = sub?.assessmentWeights || {continuous: 40, midterm: 20, finalExam: 40};
    const nextVal = Math.max(0, Math.min(maxMap[field], val));
    const updated: MarkRecord = {
      ...m,
      [field]: nextVal,
      absentSkip: false,
      updatedBy: session.username || 'Admin',
      updatedAt: new Date().toISOString(),
      deviceId: settings.deviceId,
    };
    updated.total = Math.min(
      100,
      Number((updated.continuous + updated.midterm + updated.finalExam).toFixed(2)),
    );
    saveMarksBatch([updated]);
  };

  const handleAddSection = (e: React.FormEvent) => {
    e.preventDefault();
    addClassFolder({
      grade: newGrade,
      section: newSection,
      stream: newGrade >= 11 ? newStream : 'General',
    });
  };

  const handleDeleteSection = (folderId: string) => {
    const res = deleteClassFolder(folderId);
    if (!res.ok) showToast(res.message);
  };

  const exportFullJson = () => {
    const blob = new Blob([JSON.stringify(snapshot, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `BiftuBari_FullSnapshot_${settings.academicYear}EC.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Downloaded full JSON snapshot including media assets');
  };

  const importFullJson = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as Partial<SchoolDatabaseSnapshot>;
        if (!parsed || (!parsed.students && !parsed.teachers && !parsed.classFolders)) {
          showToast('Invalid school snapshot file.');
          return;
        }
        await replaceImportedData(parsed);
      } catch {
        showToast('Could not parse JSON backup.');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const tabs: Array<{id: DbTab; label: string; count: number}> = [
    {id: 'sections', label: 'Sections & Years', count: snapshot.classFolders.length},
    {id: 'students', label: 'Students', count: filteredStudents.length},
    {id: 'teachers', label: 'Teachers', count: filteredTeachers.length},
    {id: 'marks', label: 'Subject Marks', count: filteredMarks.length},
    {id: 'attendance', label: 'Attendance', count: filteredAttendance.length},
    {id: 'subjects', label: 'Subjects', count: filteredSubjects.length},
  ];

  return (
    <div className="space-y-6 max-w-[1440px] mx-auto">
      {/* Explorer Tabs */}
      <div className="flex flex-wrap gap-2">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className="min-h-[44px] px-4 rounded-xl text-xs font-bold border transition-colors"
            style={
              tab === t.id
                ? {backgroundColor: 'var(--brand-primary)', color: '#FFFFFF', borderColor: 'transparent'}
                : {backgroundColor: 'var(--surface-card)', borderColor: 'var(--border-subtle)'}
            }
          >
            {t.label} ({t.count})
          </button>
        ))}
      </div>

      {/* Shared Filter Bar */}
      {tab !== 'sections' && (
        <section className="bb-card rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          <div className="lg:col-span-2 min-w-0">
            <SearchBox
              stableKey="database-search-input"
              value={search}
              onChange={setSearch}
              placeholder="Search name, ID, FIN, or code..."
              ariaLabel="Search database records"
            />
          </div>
          <select value={yearFilter} onChange={(e) => setYearFilter(e.target.value)} className="bb-input">
            <option value="ALL">All Years</option>
            {years.map((y) => (
              <option key={y} value={y}>{y} E.C.</option>
            ))}
          </select>
          <select value={gradeFilter} onChange={(e) => setGradeFilter(e.target.value)} className="bb-input">
            <option value="ALL">All Grades</option>
            <option value="9">Grade 9</option>
            <option value="10">Grade 10</option>
            <option value="11">Grade 11</option>
            <option value="12">Grade 12</option>
          </select>
          <select value={sectionFilter} onChange={(e) => setSectionFilter(e.target.value)} className="bb-input">
            <option value="ALL">All Sections</option>
            {snapshot.classFolders.map((f) => (
              <option key={f.id} value={f.id}>{f.label}</option>
            ))}
          </select>
          <select
            value={streamFilter}
            onChange={(e) => setStreamFilter(e.target.value)}
            className="bb-input sm:col-span-2 lg:col-span-1"
          >
            <option value="ALL">All Streams</option>
            <option value="General">General</option>
            <option value="Natural Science">Natural Science</option>
            <option value="Social Science">Social Science</option>
          </select>
        </section>
      )}

      {/* Tab: Sections & Years (School Setup) */}
      {tab === 'sections' && (
        <>
          <section className="bb-card rounded-2xl p-6 space-y-4">
            <div>
              <h2 className="text-base font-bold">School Setup — Shared Class Sections</h2>
              <p className="text-xs mt-0.5" style={{color: 'var(--text-muted)'}}>
                Every added or removed section syncs live across Sidebar Quick Folders, Students, Teachers, Subjects, Create Timetable, and Excel imports.
              </p>
            </div>
            <form onSubmit={handleAddSection} className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
              <select value={newGrade} onChange={(e) => setNewGrade(Number(e.target.value))} className="bb-input">
                <option value={9}>Grade 9</option>
                <option value={10}>Grade 10</option>
                <option value={11}>Grade 11</option>
                <option value={12}>Grade 12</option>
              </select>
              <select
                value={newGrade >= 11 ? newStream : 'General'}
                disabled={newGrade < 11}
                onChange={(e) => setNewStream(e.target.value as StreamType)}
                className="bb-input"
              >
                {newGrade < 11 ? (
                  <option value="General">General</option>
                ) : (
                  <>
                    <option value="Natural Science">Natural Science</option>
                    <option value="Social Science">Social Science</option>
                  </>
                )}
              </select>
              <input
                value={newSection}
                onChange={(e) => setNewSection(e.target.value.toUpperCase().slice(0, 2))}
                placeholder="e.g., A, B, or C"
                className="bb-input"
              />
              <button type="submit" className="bb-btn-primary inline-flex items-center justify-center gap-1.5 text-sm">
                <Plus className="w-4 h-4" />
                <span>Add Section</span>
              </button>
            </form>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {snapshot.classFolders.map((f) => {
                const count = snapshot.students.filter((s) => !s.deletedAt && s.folderId === f.id).length;
                return (
                  <div
                    key={f.id}
                    className="p-3.5 rounded-xl border flex items-center justify-between gap-2"
                    style={{backgroundColor: 'var(--surface-elevated)', borderColor: 'var(--border-subtle)'}}
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-semibold truncate">{f.label}</div>
                      <div className="text-xs tabular-data" style={{color: 'var(--text-muted)'}}>
                        {count} student(s) · {f.academicYearEc || f.academicYear} E.C.
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDeleteSection(f.id)}
                      aria-label={`Delete ${f.label}`}
                      className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg hover:bg-[var(--status-danger-bg)]"
                      style={{color: 'var(--status-danger-text)'}}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                );
              })}
            </div>
          </section>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <section className="bb-card rounded-2xl p-6 space-y-4">
              <h2 className="text-base font-bold">Excel (.xlsx) & Full Snapshot Backup</h2>
              <p className="text-xs" style={{color: 'var(--text-secondary)'}}>
                All Excel exports force text formatting so phone numbers, FIN, and FAN never lose leading zeros or convert to scientific notation.
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const f = exportStudentsSectionExcel(
                      snapshot.students.filter((s) => !s.deletedAt),
                      'All_Grades',
                      'All_Streams',
                      'All_Sections',
                    );
                    showToast(`Exported ${f}`);
                  }}
                  className="bb-btn-primary inline-flex items-center gap-1.5 text-xs"
                >
                  <Download className="w-4 h-4" />
                  <span>Export Students (.xlsx)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const f = exportTeachersFullExcel(
                      snapshot.teachers.filter((t) => !t.deletedAt),
                      (id) => snapshot.subjects.find((s) => s.id === id)?.name || id,
                      (id) => snapshot.classFolders.find((x) => x.id === id)?.label || id,
                    );
                    showToast(`Exported ${f}`);
                  }}
                  className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs"
                >
                  <Download className="w-4 h-4" />
                  <span>Export Teachers (.xlsx)</span>
                </button>
                <button type="button" onClick={exportFullJson} className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs">
                  <Download className="w-4 h-4" />
                  <span>Backup JSON + Media</span>
                </button>
                <label className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs cursor-pointer">
                  <Upload className="w-4 h-4" />
                  <span>Restore JSON</span>
                  <input type="file" accept=".json" onChange={importFullJson} className="hidden" />
                </label>
              </div>
            </section>

            <section className="bb-card rounded-2xl p-6 space-y-4">
              <h2 className="text-base font-bold flex items-center gap-2">
                <History className="w-4 h-4" style={{color: 'var(--brand-accent)'}} />
                Historical Years & Legacy Transcripts
              </h2>
              <p className="text-xs" style={{color: 'var(--text-secondary)'}}>
                Import prior years&apos; wide or long .xlsx/.csv ledgers without triggering Missing Info warnings (<code>isLegacyArchive: true</code>).
              </p>
              <button
                type="button"
                onClick={() => setHistoryOpen(true)}
                className="bb-btn-primary inline-flex items-center gap-2 text-xs"
              >
                <Upload className="w-4 h-4" />
                <span>Bulk Import Historical Years & Transcripts</span>
              </button>
            </section>
          </div>

          <section className="bb-card rounded-2xl p-6 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-base font-bold flex items-center gap-2">
                <Archive className="w-4 h-4" style={{color: 'var(--brand-primary)'}} />
                Read-Only Academic Archives ({snapshot.academicArchives.length})
              </h3>
              <button
                type="button"
                disabled={archivesSyncing}
                onClick={() => void handleSyncArchives()}
                className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs min-h-[36px] px-3"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${archivesSyncing ? 'animate-spin' : ''}`} />
                <span>{archivesSyncing ? 'Syncing Archives...' : 'Sync Archives'}</span>
              </button>
            </div>
            {snapshot.academicArchives.length === 0 ? (
              <p className="text-sm" style={{color: 'var(--text-muted)'}}>
                No archived academic years yet. Closing an academic year via the Rollover Wizard stores full section snapshots here.
              </p>
            ) : (
              <div className="divide-y" style={{borderColor: 'var(--border-subtle)'}}>
                {snapshot.academicArchives.map((a) => (
                  <div key={a.id} className="py-3.5 space-y-1">
                    <div className="flex flex-wrap justify-between gap-2 text-sm">
                      <span className="font-bold">
                        {a.academicYear} E.C. {a.isLegacyArchive ? '(Legacy Import)' : ''}
                      </span>
                      <span className="text-xs tabular-data" style={{color: 'var(--text-secondary)'}}>
                        {a.studentCount} students · Avg {a.averageScore} · Pass {a.passRate}%
                      </span>
                    </div>
                    <p className="text-xs" style={{color: 'var(--text-muted)'}}>{a.notes}</p>
                    {a.sections && a.sections.length > 0 && (
                      <p className="text-[11px]" style={{color: 'var(--text-secondary)'}}>
                        Archived sections: {a.sections.map((s) => `${s.label} (${s.studentIds.length})`).join(' · ')}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}

      {/* Tab: Students */}
      {tab === 'students' && (
        <div className="bb-card rounded-2xl overflow-x-auto">
          <table className="w-full text-left text-xs min-w-[780px]">
            <thead>
              <tr className="border-b" style={{borderColor: 'var(--border-subtle)', color: 'var(--text-muted)'}}>
                <th className="py-3 px-4">ID</th>
                <th className="py-3 px-3">Full Name</th>
                <th className="py-3 px-3">Grade / Section</th>
                <th className="py-3 px-3">Stream</th>
                <th className="py-3 px-3">FIN / FAN</th>
                <th className="py-3 px-4">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y" style={{borderColor: 'var(--border-subtle)'}}>
              {filteredStudents.map((s) => (
                <tr key={s.id}>
                  <td className="py-2.5 px-4 tabular-data font-semibold">{s.id}</td>
                  <td className="py-2.5 px-3 font-medium">{s.fullName}</td>
                  <td className="py-2.5 px-3">G{s.grade}{s.section}</td>
                  <td className="py-2.5 px-3">{s.stream}</td>
                  <td className="py-2.5 px-3 tabular-data">{s.fin || '—'} / {s.fan || '—'}</td>
                  <td className="py-2.5 px-4">{s.registrationStatus}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Tab: Teachers */}
      {tab === 'teachers' && (
        <div className="bb-card rounded-2xl overflow-x-auto">
          <table className="w-full text-left text-xs min-w-[720px]">
            <thead>
              <tr className="border-b" style={{borderColor: 'var(--border-subtle)', color: 'var(--text-muted)'}}>
                <th className="py-3 px-4">ID</th>
                <th className="py-3 px-3">Full Name</th>
                <th className="py-3 px-3">Role</th>
                <th className="py-3 px-3">Subjects</th>
                <th className="py-3 px-4">Phone</th>
              </tr>
            </thead>
            <tbody className="divide-y" style={{borderColor: 'var(--border-subtle)'}}>
              {filteredTeachers.map((t) => (
                <tr key={t.id}>
                  <td className="py-2.5 px-4 tabular-data font-semibold">{t.id}</td>
                  <td className="py-2.5 px-3 font-medium">{t.fullName}</td>
                  <td className="py-2.5 px-3">{t.assignedRole}</td>
                  <td className="py-2.5 px-3">
                    {t.subjects.map((id) => snapshot.subjects.find((s) => s.id === id)?.code || id).join(', ') || '—'}
                  </td>
                  <td className="py-2.5 px-4 tabular-data">{t.phone || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Tab: Subject Marks (Inline Linked Editing) */}
      {tab === 'marks' && (
        <div className="bb-card rounded-2xl overflow-x-auto">
          <div className="px-4 py-2.5 border-b text-xs" style={{borderColor: 'var(--border-subtle)', color: 'var(--text-muted)'}}>
            Inline edits immediately recalculate totals, averages, ranks, and queue updates to sync outbox.
          </div>
          <table className="w-full text-left text-xs min-w-[820px]">
            <thead>
              <tr className="border-b" style={{borderColor: 'var(--border-subtle)', color: 'var(--text-muted)'}}>
                <th className="py-3 px-4">Student</th>
                <th className="py-3 px-3">Year / Term</th>
                <th className="py-3 px-3">Subject</th>
                <th className="py-3 px-2">CA</th>
                <th className="py-3 px-2">Mid</th>
                <th className="py-3 px-2">Final</th>
                <th className="py-3 px-4 text-right">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y" style={{borderColor: 'var(--border-subtle)'}}>
              {filteredMarks.map((m) => {
                const st = snapshot.students.find((s) => s.id === m.studentId);
                const sub = snapshot.subjects.find((s) => s.id === m.subjectId);
                const maxMap = sub?.assessmentWeights || {continuous: 40, midterm: 20, finalExam: 40};
                return (
                  <tr key={m.id}>
                    <td className="py-2 px-4">
                      <div className="font-semibold">{st?.fullName || m.studentId}</div>
                      <div className="text-[11px] tabular-data" style={{color: 'var(--text-muted)'}}>{m.studentId}</div>
                    </td>
                    <td className="py-2 px-3 tabular-data">{m.academicYear} · {m.semester}</td>
                    <td className="py-2 px-3">{sub?.name || m.subjectId}</td>
                    <td className="py-2 px-2">
                      <NumericInput
                        inputMode="decimal"
                        min={0}
                        max={maxMap.continuous}
                        defaultValue={0}
                        fieldLabel="Continuous"
                        value={m.continuous}
                        onCommitNumber={(val) => handleInlineMarkUpdate(m, 'continuous', val)}
                        className="bb-input w-20 py-1 px-2 tabular-data"
                      />
                    </td>
                    <td className="py-2 px-2">
                      <NumericInput
                        inputMode="decimal"
                        min={0}
                        max={maxMap.midterm}
                        defaultValue={0}
                        fieldLabel="Midterm"
                        value={m.midterm}
                        onCommitNumber={(val) => handleInlineMarkUpdate(m, 'midterm', val)}
                        className="bb-input w-20 py-1 px-2 tabular-data"
                      />
                    </td>
                    <td className="py-2 px-2">
                      <NumericInput
                        inputMode="decimal"
                        min={0}
                        max={maxMap.finalExam}
                        defaultValue={0}
                        fieldLabel="Final Exam"
                        value={m.finalExam}
                        onCommitNumber={(val) => handleInlineMarkUpdate(m, 'finalExam', val)}
                        className="bb-input w-20 py-1 px-2 tabular-data"
                      />
                    </td>
                    <td className="py-2 px-4 text-right font-bold tabular-data" style={{color: 'var(--brand-primary)'}}>
                      {m.absentSkip ? 'Pending' : m.total.toFixed(1)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Tab: Attendance */}
      {tab === 'attendance' && (
        <div className="bb-card rounded-2xl overflow-x-auto">
          <table className="w-full text-left text-xs min-w-[680px]">
            <thead>
              <tr className="border-b" style={{borderColor: 'var(--border-subtle)', color: 'var(--text-muted)'}}>
                <th className="py-3 px-4">Date</th>
                <th className="py-3 px-3">Student</th>
                <th className="py-3 px-3">Section</th>
                <th className="py-3 px-3">Subject</th>
                <th className="py-3 px-4">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y" style={{borderColor: 'var(--border-subtle)'}}>
              {filteredAttendance.map((a) => {
                const st = snapshot.students.find((s) => s.id === a.studentId);
                return (
                  <tr key={a.id}>
                    <td className="py-2.5 px-4 tabular-data">{a.date}</td>
                    <td className="py-2.5 px-3 font-medium">{st?.fullName || a.studentId}</td>
                    <td className="py-2.5 px-3">{a.folderId}</td>
                    <td className="py-2.5 px-3">{a.subjectId || 'Homeroom'}</td>
                    <td className="py-2.5 px-4 font-semibold">{a.status}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Tab: Subjects */}
      {tab === 'subjects' && (
        <div className="bb-card rounded-2xl overflow-x-auto">
          <table className="w-full text-left text-xs min-w-[700px]">
            <thead>
              <tr className="border-b" style={{borderColor: 'var(--border-subtle)', color: 'var(--text-muted)'}}>
                <th className="py-3 px-4">Subject ID</th>
                <th className="py-3 px-3">Name</th>
                <th className="py-3 px-3">Code</th>
                <th className="py-3 px-3">Scope</th>
                <th className="py-3 px-3">Periods/wk</th>
                <th className="py-3 px-4">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y" style={{borderColor: 'var(--border-subtle)'}}>
              {filteredSubjects.map((s) => (
                <tr key={s.id}>
                  <td className="py-2.5 px-4 tabular-data">{s.subjectId || s.id}</td>
                  <td className="py-2.5 px-3 font-semibold">{s.name}</td>
                  <td className="py-2.5 px-3 tabular-data">{s.code}</td>
                  <td className="py-2.5 px-3">{s.targetScope || s.stream}</td>
                  <td className="py-2.5 px-3 tabular-data">{s.weeklyPeriods || 4}</td>
                  <td className="py-2.5 px-4">{s.status || 'active'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {historyOpen && <HistoricalImportWizard onClose={() => setHistoryOpen(false)} />}
    </div>
  );
};

export default DatabaseView;
