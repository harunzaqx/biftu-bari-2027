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
  CloudUpload,
  GraduationCap,
  Loader2,
  Plus,
  Printer,
  RefreshCw,
  Users,
} from 'lucide-react';
import {DashboardHeroCarousel} from '../components/DashboardHeroCarousel';
import {useSchool} from '../context/SchoolContext';
import {subjectAppliesToFolder} from '../data/subjectPresets';
import {formatDateByMode, formatShortTime, todayISO} from '../utils/ethiopianDate';
import {formatOrdinalRank} from '../utils/transcriptPdf';

export const DashboardView: React.FC = () => {
  const {
    settings,
    snapshot,
    visibleStudents,
    visibleFolders,
    isAdmin,
    isSubjectOnlyTeacher,
    isOnline,
    isSyncing,
    isUploading,
    syncProgress,
    lastSyncMessage,
    navigateAndScrollTo,
    updateCheck,
    pendingEnrollmentCount,
    uploadAllLocalDataToCloud,
    checkForUpdateAndSync,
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

  const lastCloudSyncIso = settings.cloudSync.lastCloudSyncAt || settings.cloudSync.lastSyncedAt;
  const lastCloudSyncLabel = lastCloudSyncIso ? formatShortTime(lastCloudSyncIso) : 'Never synced';
  const syncStatusText =
    updateCheck.message ||
    lastSyncMessage ||
    (!isOnline
      ? 'Offline • Saved locally'
      : lastCloudSyncIso
        ? `Up to date • Synced ${lastCloudSyncLabel}`
        : 'Ready to sync with Cloud');

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      <DashboardHeroCarousel />

      {isAdmin && (
      <section
        className="bb-card px-4 py-3 rounded-2xl border space-y-2.5"
        aria-label="Cloud Sync and Backup"
        role="status"
      >
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="min-w-0 space-y-0.5">
            <div
              className="text-xs sm:text-sm font-medium truncate"
              style={{
                color:
                  updateCheck.status === 'error'
                    ? 'var(--status-danger-text)'
                    : updateCheck.status === 'offline'
                      ? 'var(--status-warning-text)'
                      : updateCheck.status === 'up-to-date'
                        ? 'var(--status-success-text)'
                        : 'var(--text-primary)',
              }}
            >
              {syncStatusText}
            </div>
            <div className="text-[11px] tabular-data" style={{color: 'var(--text-muted)'}}>
              {stats.pendingOutbox} pending outbox · Last synced: {lastCloudSyncLabel}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {(updateCheck.status === 'error' || updateCheck.status === 'offline') && (
              <button
                type="button"
                onClick={() => void checkForUpdateAndSync()}
                disabled={isSyncing}
                className="bb-btn-secondary inline-flex items-center justify-center gap-1.5 text-xs min-h-[44px] whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${isSyncing && !isUploading ? 'animate-spin' : ''}`} />
                <span>Retry</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void uploadAllLocalDataToCloud()}
              disabled={isUploading}
              className="bb-btn-secondary inline-flex items-center justify-center gap-2 text-xs min-h-[44px] font-semibold whitespace-nowrap"
            >
              {isUploading ? (
                <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
              ) : (
                <CloudUpload className="w-4 h-4 shrink-0" />
              )}
              <span>{isUploading ? 'Uploading to Cloud...' : 'Upload All Local Data to Cloud'}</span>
            </button>
          </div>
        </div>

        {syncProgress && (
          <div className="space-y-1.5 pt-1 border-t" style={{borderColor: 'var(--border-subtle)'}}>
            <div className="flex items-center justify-between gap-2 text-xs font-medium tabular-data">
              <span className="truncate">{syncProgress.detail}</span>
              <span className="shrink-0">
                {syncProgress.total > 0
                  ? `${Math.min(syncProgress.completed, syncProgress.total)} / ${syncProgress.total}`
                  : ''}
              </span>
            </div>
            <div className="w-full h-1.5 rounded-full overflow-hidden" style={{backgroundColor: 'var(--border-subtle)'}}>
              <div
                className="h-full transition-all"
                style={{
                  backgroundColor: 'var(--brand-primary)',
                  width: `${
                    syncProgress.total > 0
                      ? Math.min(100, Math.round((syncProgress.completed / syncProgress.total) * 100))
                      : 35
                  }%`,
                }}
              />
            </div>
          </div>
        )}
      </section>
      )}

      {/* Key metrics strip — Admin only (never expose whole-school KPIs to non-Admins) */}
      {isAdmin && (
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
          <button
            type="button"
            onClick={() => navigateAndScrollTo({route: 'subjects', tab: 'new'})}
            className="min-h-[36px] px-2.5 rounded-lg text-[11px] font-semibold inline-flex items-center justify-center gap-1 hover:bg-[var(--brand-soft)] border"
            style={{borderColor: 'var(--border-subtle)', color: 'var(--brand-primary)'}}
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Subject</span>
          </button>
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
      )}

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
        {!isSubjectOnlyTeacher && (
        <section className="lg:col-span-12 bb-card rounded-2xl p-5 sm:p-6 space-y-4">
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
        )}

        <section className={`${isSubjectOnlyTeacher ? 'lg:col-span-12' : 'lg:col-span-12'} bb-card rounded-2xl p-5 sm:p-6 space-y-4`}>
          <h3 className="text-base font-bold">Quick Actions</h3>
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
            {[
              {
                label: 'Record Attendance',
                desc: isSubjectOnlyTeacher ? 'Subject roll call' : 'Homeroom & subject roll call',
                route: 'attendance' as const,
                icon: <ClipboardCheck className="w-5 h-5" />,
                primary: true,
              },
              {
                label: 'Enter Marks & Ranks',
                desc: 'Continuous, midterm & final',
                route: 'marks' as const,
                icon: <BookOpenCheck className="w-5 h-5" />,
              },
              {
                label: isSubjectOnlyTeacher ? 'My Timetable' : 'Create Timetable',
                desc: isSubjectOnlyTeacher ? 'Read-only personal schedule' : 'Weekly periods & teachers',
                route: 'timetable' as const,
                icon: <CalendarClock className="w-5 h-5" />,
              },
              ...(!isSubjectOnlyTeacher
                ? [
                    {
                      label: 'Manage Students & IDs',
                      desc: 'Assigned class roster & QR scan',
                      route: 'students' as const,
                      icon: <GraduationCap className="w-5 h-5" />,
                      badgeCount: isAdmin && pendingEnrollmentCount > 0 ? pendingEnrollmentCount : 0,
                    },
                  ]
                : []),
              ...(isAdmin
                ? [
                    {
                      label: 'Faculty Directory',
                      desc: 'Roles & subject assignments',
                      route: 'teachers' as const,
                      icon: <Users className="w-5 h-5" />,
                    },
                    {
                      label: 'Print Center & PDFs',
                      desc: 'QR ID cards & report sheets',
                      route: 'print' as const,
                      icon: <Printer className="w-5 h-5" />,
                    },
                    {
                      label: 'Academic Analytics',
                      desc: 'Pass rates & distributions',
                      route: 'analytics' as const,
                      icon: <BarChart3 className="w-5 h-5" />,
                    },
                  ]
                : []),
            ].map((item) => {
              const isPrimary = Boolean(item.primary);
              return (
                <button
                  key={item.route}
                  type="button"
                  onClick={() => navigateAndScrollTo({route: item.route})}
                  className={`relative rounded-2xl p-4 border text-left flex flex-col justify-between gap-3 min-h-[112px] transition-transform active:scale-[0.985] ${
                    isPrimary
                      ? 'bg-[#0B2545] text-white border-[#0B2545] shadow-md hover:bg-[#0F315B]'
                      : 'hover:bg-[var(--brand-soft)]'
                  }`}
                  style={
                    isPrimary
                      ? undefined
                      : {
                          backgroundColor: 'var(--surface-elevated)',
                          borderColor: 'var(--border-subtle)',
                        }
                  }
                >
                  <div className="flex items-start justify-between gap-2">
                    <span
                      className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
                      style={
                        isPrimary
                          ? {backgroundColor: 'rgba(217, 155, 38, 0.2)', color: '#F6C453'}
                          : {backgroundColor: 'var(--brand-soft)', color: 'var(--brand-primary)'}
                      }
                    >
                      {item.icon}
                    </span>
                    {typeof item.badgeCount === 'number' && item.badgeCount > 0 && (
                      <span
                        className="px-2 py-0.5 rounded-full text-[11px] font-bold tabular-data shrink-0"
                        style={{backgroundColor: '#D99B26', color: '#0B2545'}}
                        aria-label={`${item.badgeCount} pending online enrollments`}
                      >
                        {item.badgeCount}
                      </span>
                    )}
                  </div>
                  <div className="space-y-0.5 min-w-0">
                    <div className="text-xs sm:text-sm font-bold leading-snug">{item.label}</div>
                    <div
                      className="text-[11px] leading-snug"
                      style={{color: isPrimary ? 'rgba(255,255,255,0.78)' : 'var(--text-muted)'}}
                    >
                      {item.desc}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      </div>

      {/* Honor Roll & Academic Calendar / Exam Countdown */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {!isSubjectOnlyTeacher && (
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
        )}

        <section className={`${isSubjectOnlyTeacher ? 'lg:col-span-12' : 'lg:col-span-6'} bb-card rounded-2xl p-5 sm:p-6 space-y-4`}>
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
