import React, {useMemo} from 'react';
import {
  ArrowRight,
  Award,
  BarChart3,
  BookOpen,
  BookOpenCheck,
  CalendarClock,
  CalendarDays,
  ClipboardCheck,
  GraduationCap,
  Plus,
  Printer,
  RefreshCw,
  Users,
} from 'lucide-react';
import {useSchool} from '../context/SchoolContext';
import {subjectAppliesToFolder} from '../data/subjectPresets';
import {formatDateByMode, todayISO} from '../utils/ethiopianDate';
import {formatOrdinalRank} from '../utils/transcriptPdf';

export const DashboardView: React.FC = () => {
  const {
    settings,
    snapshot,
    visibleStudents,
    visibleFolders,
    isAdmin,
    navigateAndScrollTo,
    checkForUpdateAndSync,
    isSyncing,
    updateCheck,
  } = useSchool();

  const stats = useMemo(() => {
    const activeStudents = visibleStudents.filter(
      (s) => s.registrationStatus === 'Active',
    );
    const activeTeachers = snapshot.teachers.filter(
      (t) => !t.deletedAt && t.registrationStatus === 'Active',
    );
    const today = todayISO();
    const todayAttendance = snapshot.attendance.filter((a) => a.date === today);
    const presentCount = todayAttendance.filter(
      (a) => a.status === 'Present' || a.status === 'Late',
    ).length;
    const attendanceRate =
      todayAttendance.length > 0
        ? Math.round((presentCount / todayAttendance.length) * 100)
        : null;

    const currentMarks = snapshot.marks.filter(
      (m) =>
        m.academicYear === settings.academicYear &&
        m.semester === settings.activeSemester,
    );
    const avgScore =
      currentMarks.length > 0
        ? (
            currentMarks.reduce((acc, m) => acc + m.total, 0) /
            currentMarks.length
          ).toFixed(1)
        : '—';

    return {
      activeStudentsCount: activeStudents.length,
      femaleCount: activeStudents.filter((s) => s.gender === 'Female').length,
      activeTeachersCount: activeTeachers.length,
      attendanceRate,
      avgScore,
      pendingOutbox: snapshot.syncOutbox.length,
      conflictsCount: snapshot.conflicts.length,
    };
  }, [
    visibleStudents,
    snapshot.teachers,
    snapshot.attendance,
    snapshot.marks,
    snapshot.syncOutbox.length,
    snapshot.conflicts.length,
    settings.academicYear,
    settings.activeSemester,
  ]);

  const folderCounts = useMemo(() => {
    const map = new Map<string, number>();
    visibleStudents.forEach((s) => {
      map.set(s.folderId, (map.get(s.folderId) || 0) + 1);
    });
    return map;
  }, [visibleStudents]);

  const subjectSummary = useMemo(() => {
    const activeSubjects = snapshot.subjects.filter((s) => s.status !== 'archived');
    let unstaffedCount = 0;
    visibleFolders.forEach((folder) => {
      activeSubjects.forEach((sub) => {
        if (!subjectAppliesToFolder(sub, folder.grade, folder.stream, folder.id)) return;
        const assigned = snapshot.teachers.some(
          (t) =>
            !t.deletedAt &&
            t.registrationStatus === 'Active' &&
            t.subjects.includes(sub.id) &&
            (t.assignedFolderIds.length === 0 || t.assignedFolderIds.includes(folder.id)),
        );
        if (!assigned) unstaffedCount += 1;
      });
    });
    return {activeCount: activeSubjects.length, unstaffedCount};
  }, [snapshot.subjects, snapshot.teachers, visibleFolders]);

  const honorRoll = useMemo(() => {
    const activeStudents = visibleStudents.filter((s) => s.registrationStatus === 'Active');
    const byStudent = new Map<string, {sum: number; count: number}>();
    snapshot.marks.forEach((m) => {
      if (m.deletedAt || m.absentSkip || m.academicYear !== settings.academicYear) return;
      if (m.semester !== settings.activeSemester) return;
      const prev = byStudent.get(m.studentId) || {sum: 0, count: 0};
      byStudent.set(m.studentId, {sum: prev.sum + m.total, count: prev.count + 1});
    });
    const ranked = activeStudents
      .map((s) => {
        const entry = byStudent.get(s.id);
        if (!entry || entry.count === 0) return null;
        return {
          student: s,
          average: Number((entry.sum / entry.count).toFixed(2)),
        };
      })
      .filter((x): x is {student: typeof activeStudents[number]; average: number} => x !== null)
      .sort((a, b) => b.average - a.average);

    let lastAvg: number | null = null;
    let lastRank = 0;
    return ranked.slice(0, 5).map((item, idx) => {
      const rank = lastAvg !== null && item.average === lastAvg ? lastRank : idx + 1;
      lastAvg = item.average;
      lastRank = rank;
      return {...item, rank};
    });
  }, [visibleStudents, snapshot.marks, settings.academicYear, settings.activeSemester]);

  const upcomingEvents = useMemo(() => {
    const today = todayISO();
    const todayMs = new Date(`${today}T00:00:00`).getTime();
    return (snapshot.calendarEvents || [])
      .filter((ev) => ev.date >= today)
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(0, 4)
      .map((ev) => {
        const diffDays = Math.max(
          0,
          Math.round((new Date(`${ev.date}T00:00:00`).getTime() - todayMs) / 86400000),
        );
        return {...ev, diffDays};
      });
  }, [snapshot.calendarEvents]);

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* Institutional banner — wraps naturally on small phones */}
      <section
        className="bb-card rounded-2xl p-5 sm:p-7 flex flex-col md:flex-row md:items-center justify-between gap-5"
        style={{
          background:
            settings.theme === 'blue-white'
              ? 'linear-gradient(125deg, #0B3B8C 0%, #1D4ED8 100%)'
              : 'var(--surface-card)',
          color: settings.theme === 'blue-white' ? '#FFFFFF' : 'var(--text-primary)',
          borderColor:
            settings.theme === 'blue-white'
              ? '#0B3B8C'
              : 'var(--border-subtle)',
        }}
      >
        <div className="flex items-start sm:items-center gap-4 min-w-0">
          <img
            src={settings.media.schoolLogo}
            alt="Biftu Bari Secondary School Crest"
            referrerPolicy="no-referrer"
            className="w-14 h-14 sm:w-16 sm:h-16 rounded-full object-cover bg-white border-2 border-white/80 shrink-0"
          />
          <div className="min-w-0">
            <h2 className="fluid-hero font-bold tracking-tight break-words">
              {settings.schoolName}
            </h2>
            <p
              className="text-sm mt-1"
              style={{
                color:
                  settings.theme === 'blue-white'
                    ? 'rgba(219, 234, 254, 0.96)'
                    : 'var(--text-secondary)',
              }}
            >
              {settings.locationLine} · Academic Year {settings.academicYear} ({settings.activeSemester})
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => checkForUpdateAndSync()}
            disabled={isSyncing}
            className="min-h-[44px] px-4 py-2 rounded-xl text-sm font-semibold inline-flex items-center gap-2 transition-transform active:scale-[0.98]"
            style={
              settings.theme === 'blue-white'
                ? {backgroundColor: '#FFFFFF', color: '#0B3B8C'}
                : {backgroundColor: 'var(--brand-primary)', color: 'var(--text-on-brand)'}
            }
          >
            <RefreshCw className={`w-4 h-4 ${isSyncing ? 'animate-spin' : ''}`} />
            <span>{isSyncing ? 'Syncing...' : 'Sync & Update'}</span>
          </button>
        </div>
      </section>

      {updateCheck.message && (
        <div
          className="px-4 py-2.5 rounded-xl border text-xs sm:text-sm flex items-center justify-between gap-2"
          style={{
            backgroundColor: 'var(--surface-elevated)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-secondary)',
          }}
          role="status"
        >
          <span>{updateCheck.message}</span>
        </div>
      )}

      {/* Key metrics strip */}
      <section className="grid grid-cols-2 lg:grid-cols-5 gap-3 sm:gap-4" aria-label="School summary">
        <MetricCard
          label="Active Students"
          value={String(stats.activeStudentsCount)}
          detail={`${stats.femaleCount} female enrolled`}
          onClick={() => navigateAndScrollTo({route: 'students'})}
        />
        <MetricCard
          label="Faculty Staff"
          value={String(stats.activeTeachersCount)}
          detail={`${visibleFolders.length} class sections`}
          onClick={() => navigateAndScrollTo({route: 'teachers'})}
        />
        <div className="bb-card rounded-2xl p-4 sm:p-5 flex flex-col justify-between gap-2">
          <button
            type="button"
            onClick={() => navigateAndScrollTo({route: 'subjects'})}
            className="text-left"
          >
            <div className="text-xs font-medium flex items-center gap-1.5" style={{color: 'var(--text-muted)'}}>
              <BookOpen className="w-3.5 h-3.5" />
              <span>Subjects</span>
            </div>
            <div
              className="text-2xl sm:text-3xl font-bold mt-1 tabular-data"
              style={{color: 'var(--brand-primary)'}}
            >
              {subjectSummary.activeCount}
            </div>
            <div
              className="text-xs mt-1 truncate"
              style={{
                color:
                  subjectSummary.unstaffedCount > 0
                    ? 'var(--status-warning-text)'
                    : 'var(--text-secondary)',
              }}
            >
              {subjectSummary.unstaffedCount} unstaffed slots
            </div>
          </button>
          {isAdmin && (
            <button
              type="button"
              onClick={() => navigateAndScrollTo({route: 'subjects', tab: 'new'})}
              className="min-h-[36px] px-2.5 rounded-lg text-[11px] font-semibold inline-flex items-center justify-center gap-1 hover:bg-[var(--brand-soft)] border"
              style={{borderColor: 'var(--border-subtle)', color: 'var(--brand-primary)'}}
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Subject</span>
            </button>
          )}
        </div>
        <MetricCard
          label="Today Attendance"
          value={stats.attendanceRate !== null ? `${stats.attendanceRate}%` : '—'}
          detail="Homeroom check-in"
          onClick={() => navigateAndScrollTo({route: 'attendance'})}
        />
        <MetricCard
          label="Term Average"
          value={stats.avgScore}
          detail={`Semester ${settings.activeSemester}`}
          onClick={() => navigateAndScrollTo({route: 'marks'})}
        />
      </section>

      {stats.conflictsCount > 0 && isAdmin && (
        <section
          className="p-4 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          style={{
            backgroundColor: 'var(--status-warning-bg)',
            borderColor: 'var(--status-warning-border)',
            color: 'var(--status-warning-text)',
          }}
        >
          <p className="text-sm font-medium">
            {stats.conflictsCount} sync conflict(s) require side-by-side resolution.
          </p>
          <button
            type="button"
            onClick={() =>
              navigateAndScrollTo({
                route: 'settings',
                tab: 'sync',
                targetId: 'conflict-resolver-section',
              })
            }
            className="bb-btn-secondary text-xs whitespace-nowrap"
          >
            Resolve Conflicts
          </button>
        </section>
      )}

      {/* Two-column workspace shortcuts + class folders */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <section className="lg:col-span-7 bb-card rounded-2xl p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-base font-bold">Class Folders</h3>
            <button
              type="button"
              onClick={() => navigateAndScrollTo({route: 'students'})}
              className="min-h-[44px] px-2 text-xs font-semibold inline-flex items-center gap-1 hover:underline"
              style={{color: 'var(--brand-accent)'}}
            >
              <span>All Students</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {visibleFolders.map((folder) => {
              const count = folderCounts.get(folder.id) || 0;
              return (
                <button
                  key={folder.id}
                  type="button"
                  onClick={() =>
                    navigateAndScrollTo({
                      route: 'students',
                      folderId: folder.id,
                      disclosureIds: ['nav-folders'],
                      targetId: 'students-list-section',
                    })
                  }
                  className="text-left p-4 rounded-xl border transition-colors hover:bg-[var(--brand-soft)] flex items-center justify-between gap-3"
                  style={{
                    backgroundColor: 'var(--surface-elevated)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <div className="min-w-0">
                    <div className="text-sm font-semibold truncate">{folder.label}</div>
                    <div className="text-xs mt-0.5" style={{color: 'var(--text-muted)'}}>
                      Capacity {folder.capacity}
                    </div>
                  </div>
                  <span
                    className="text-base font-bold tabular-data shrink-0"
                    style={{color: 'var(--brand-primary)'}}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        <section className="lg:col-span-5 bb-card rounded-2xl p-5 sm:p-6 space-y-4">
          <h3 className="text-base font-bold">Quick Actions</h3>
          <div className="divide-y" style={{borderColor: 'var(--border-subtle)'}}>
            {[
              {label: 'Record Attendance', desc: 'Homeroom & subject roll call', route: 'attendance' as const, icon: <ClipboardCheck className="w-4 h-4" />},
              {label: 'Enter Marks & Ranks', desc: 'Continuous, midterm & final', route: 'marks' as const, icon: <BookOpenCheck className="w-4 h-4" />},
              {label: 'Manage Students & IDs', desc: 'Enroll, transfer & QR scan', route: 'students' as const, icon: <GraduationCap className="w-4 h-4" />},
              {label: 'Faculty Directory', desc: 'Roles & subject assignments', route: 'teachers' as const, icon: <Users className="w-4 h-4" />},
              {label: 'Create Timetable', desc: 'Weekly periods & rooms', route: 'timetable' as const, icon: <CalendarClock className="w-4 h-4" />},
              {label: 'Print Center & PDFs', desc: 'QR ID cards & report sheets', route: 'print' as const, icon: <Printer className="w-4 h-4" />},
              {label: 'Academic Analytics', desc: 'Pass rates & distributions', route: 'analytics' as const, icon: <BarChart3 className="w-4 h-4" />},
            ].map((item) => (
              <button
                key={item.route}
                type="button"
                onClick={() => navigateAndScrollTo({route: item.route})}
                className="w-full min-h-[52px] py-2.5 px-2 -mx-2 rounded-xl flex items-center justify-between gap-3 text-left transition-colors hover:bg-[var(--brand-soft)]"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span
                    className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0"
                    style={{
                      backgroundColor: 'var(--brand-soft)',
                      color: 'var(--brand-primary)',
                    }}
                  >
                    {item.icon}
                  </span>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold truncate">{item.label}</div>
                    <div className="text-xs truncate" style={{color: 'var(--text-muted)'}}>
                      {item.desc}
                    </div>
                  </div>
                </div>
                <ArrowRight className="w-4 h-4 shrink-0" style={{color: 'var(--text-muted)'}} />
              </button>
            ))}
          </div>
        </section>
      </div>

      {/* Honor Roll & Academic Calendar / Exam Countdown */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <section className="lg:col-span-6 bb-card rounded-2xl p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-base font-bold inline-flex items-center gap-2">
              <Award className="w-4 h-4" style={{color: 'var(--brand-accent)'}} />
              <span>Honor Roll — Top Performers</span>
            </h3>
            <button
              type="button"
              onClick={() => navigateAndScrollTo({route: 'marks'})}
              className="min-h-[36px] text-xs font-semibold hover:underline"
              style={{color: 'var(--brand-accent)'}}
            >
              Gradebook
            </button>
          </div>
          {honorRoll.length === 0 ? (
            <p className="text-xs py-4" style={{color: 'var(--text-muted)'}}>
              No graded active marks recorded for {settings.academicYear} ({settings.activeSemester}) yet.
            </p>
          ) : (
            <div className="divide-y" style={{borderColor: 'var(--border-subtle)'}}>
              {honorRoll.map((row) => (
                <button
                  key={row.student.id}
                  type="button"
                  onClick={() =>
                    navigateAndScrollTo({
                      route: 'students',
                      folderId: row.student.folderId,
                    })
                  }
                  className="w-full py-2.5 flex items-center justify-between gap-3 text-left hover:bg-[var(--brand-soft)] rounded-lg px-2 -mx-2 transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span
                      className="w-10 h-8 rounded-lg flex items-center justify-center text-xs font-bold tabular-data shrink-0"
                      style={{
                        backgroundColor: 'var(--brand-soft)',
                        color: 'var(--brand-primary)',
                      }}
                    >
                      {formatOrdinalRank(row.rank)}
                    </span>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold truncate">{row.student.fullName}</div>
                      <div className="text-xs truncate" style={{color: 'var(--text-muted)'}}>
                        Grade {row.student.grade}{row.student.section} · {row.student.stream}
                      </div>
                    </div>
                  </div>
                  <span
                    className="text-sm font-bold tabular-data shrink-0"
                    style={{color: 'var(--brand-primary)'}}
                  >
                    {row.average.toFixed(2)}%
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>

        <section className="lg:col-span-6 bb-card rounded-2xl p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-base font-bold inline-flex items-center gap-2">
              <CalendarDays className="w-4 h-4" style={{color: 'var(--brand-accent)'}} />
              <span>Academic Calendar & Exam Countdown</span>
            </h3>
            {isAdmin && (
              <button
                type="button"
                onClick={() => navigateAndScrollTo({route: 'director'})}
                className="min-h-[36px] text-xs font-semibold hover:underline"
                style={{color: 'var(--brand-accent)'}}
              >
                Manage
              </button>
            )}
          </div>
          {upcomingEvents.length === 0 ? (
            <p className="text-xs py-4" style={{color: 'var(--text-muted)'}}>
              No upcoming exams or calendar events scheduled.
            </p>
          ) : (
            <div className="divide-y" style={{borderColor: 'var(--border-subtle)'}}>
              {upcomingEvents.map((ev) => (
                <div key={ev.id} className="py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold truncate">{ev.title}</div>
                    <div className="text-xs truncate tabular-data" style={{color: 'var(--text-muted)'}}>
                      {formatDateByMode(ev.date, settings.calendarDisplayMode)} · {ev.category}
                    </div>
                  </div>
                  <span
                    className="px-2.5 py-1 rounded-lg text-xs font-bold tabular-data shrink-0"
                    style={{
                      backgroundColor:
                        ev.category === 'Exam'
                          ? 'var(--status-warning-bg)'
                          : 'var(--brand-soft)',
                      color:
                        ev.category === 'Exam'
                          ? 'var(--status-warning-text)'
                          : 'var(--brand-primary)',
                    }}
                  >
                    {ev.diffDays === 0 ? 'Today' : `${ev.diffDays}d left`}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};

const MetricCard: React.FC<{
  label: string;
  value: string;
  detail: string;
  onClick: () => void;
}> = ({label, value, detail, onClick}) => (
  <button
    type="button"
    onClick={onClick}
    className="bb-card rounded-2xl p-4 sm:p-5 text-left transition-transform active:scale-[0.985] hover:bg-[var(--surface-elevated)]"
  >
    <div className="text-xs font-medium" style={{color: 'var(--text-muted)'}}>
      {label}
    </div>
    <div
      className="text-2xl sm:text-3xl font-bold mt-1 tabular-data"
      style={{color: 'var(--brand-primary)'}}
    >
      {value}
    </div>
    <div className="text-xs mt-1 truncate" style={{color: 'var(--text-secondary)'}}>
      {detail}
    </div>
  </button>
);
