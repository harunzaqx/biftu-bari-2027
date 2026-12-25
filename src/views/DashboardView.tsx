import React, {useEffect, useMemo, useState} from 'react';
import {
  AlertCircle,
  ArrowRight,
  Award,
  BarChart3,
  Bell,
  BookOpen,
  BookOpenCheck,
  CalendarClock,
  CalendarDays,
  ChevronRight,
  ClipboardCheck,
  CloudUpload,
  FolderOpen,
  GraduationCap,
  Layers,
  Loader2,
  Megaphone,
  Plus,
  Printer,
  RefreshCw,
  Sparkles,
  Users,
} from 'lucide-react';
import {AnnouncementsHubModal} from '../components/AnnouncementsHubModal';
import {DashboardHeroCarousel} from '../components/DashboardHeroCarousel';
import {LearningHubPanel} from '../components/LearningHubPanel';
import {MasterDashboardWidgets} from '../components/MasterDashboardWidgets';
import {useSchool} from '../context/SchoolContext';
import {subjectAppliesToFolder} from '../data/subjectPresets';
import {
  fetchStaffAnnouncements,
  markNoticeRead,
  readAcknowledgedNoticeIds,
} from '../services/learningHubService';
import type {AdminAnnouncementItem, ClassFolder} from '../types/school';
import {OPEN_ASSISTANT_EVENT} from '../utils/assistantContext';
import {formatDateByMode, formatShortTime, todayISO} from '../utils/ethiopianDate';
import {buildClassFolderHierarchy} from '../utils/folderHierarchy';
import {formatOrdinalRank} from '../utils/transcriptPdf';

export const DashboardView: React.FC = () => {
  const {
    settings,
    snapshot,
    session,
    visibleStudents,
    visibleFolders,
    isAdmin,
    isMasterAdmin,
    isSubjectOnlyTeacher,
    isOnline,
    isSyncing,
    isUploading,
    isAutoSyncRunning,
    autoSyncEnabled,
    syncProgress,
    lastSyncMessage,
    activeRoute,
    navigateAndScrollTo,
    updateCheck,
    pendingEnrollmentCount,
    uploadAllLocalDataToCloud,
    checkForUpdateAndSync,
  } = useSchool();

  // Shared non-persisted exclusive accordion state (starts collapsed & resets on leave)
  const [expandedGrade, setExpandedGrade] = useState<number | null>(null);
  const [expandedStream, setExpandedStream] = useState<string | null>(null);
  const [learningHubOpen, setLearningHubOpen] = useState(false);
  const [announcementsOpen, setAnnouncementsOpen] = useState(false);
  const [staffNotices, setStaffNotices] = useState<AdminAnnouncementItem[]>([]);
  const noticeScopeKey = session.teacherId || session.accountId || 'STAFF';
  const [readNoticeIds, setReadNoticeIds] = useState<Set<string>>(() =>
    readAcknowledgedNoticeIds(noticeScopeKey),
  );

  useEffect(() => {
    setReadNoticeIds(readAcknowledgedNoticeIds(noticeScopeKey));
  }, [noticeScopeKey]);

  useEffect(() => {
    if (isAdmin || !session.teacherId || !isOnline) return;
    let cancelled = false;
    void fetchStaffAnnouncements(settings.cloudSync, settings.deviceId, session.teacherId).then(
      (res) => {
        if (!cancelled && res.ok) setStaffNotices(res.announcements);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [isAdmin, session.teacherId, isOnline, settings.cloudSync, settings.deviceId]);

  const unreadStaffNotices = useMemo(
    () => staffNotices.filter((n) => !readNoticeIds.has(n.announcementId)),
    [staffNotices, readNoticeIds],
  );

  // Strictly scoped Teacher "My Pending Tasks" (zero whole-school counts)
  const myPendingTasks = useMemo(() => {
    if (isAdmin || !session.teacherId) return [];
    const teacher = snapshot.teachers.find((t) => t.id === session.teacherId && !t.deletedAt);
    if (!teacher) return [];
    const tasks: Array<{id: string; label: string; folderId: string; route: 'marks' | 'attendance'}> = [];
    const assignedFolders = snapshot.classFolders.filter(
      (f) =>
        teacher.assignedFolderIds.includes(f.id) ||
        teacher.homeroomFolderId === f.id,
    );
    const activeStudents = snapshot.students.filter(
      (s) => !s.deletedAt && s.registrationStatus === 'Active',
    );
    const today = todayISO();

    assignedFolders.forEach((folder) => {
      const stList = activeStudents.filter((s) => s.folderId === folder.id);
      if (stList.length === 0) return;

      if (teacher.homeroomFolderId === folder.id) {
        const tookToday = snapshot.attendance.some(
          (a) => !a.deletedAt && a.date === today && a.folderId === folder.id && a.subjectId === 'homeroom',
        );
        if (!tookToday) {
          tasks.push({
            id: `att-${folder.id}`,
            label: `${folder.label}: Homeroom roll call not recorded today`,
            folderId: folder.id,
            route: 'attendance',
          });
        }
      }

      const mySubjects = snapshot.subjects.filter(
        (sub) =>
          sub.status !== 'archived' &&
          teacher.subjects.includes(sub.id) &&
          subjectAppliesToFolder(sub, folder.grade, folder.stream, folder.id),
      );
      mySubjects.forEach((sub) => {
        const recorded = snapshot.marks.filter(
          (m) =>
            !m.deletedAt &&
            m.folderId === folder.id &&
            m.subjectId === sub.id &&
            m.academicYear === settings.academicYear &&
            m.semester === settings.activeSemester,
        ).length;
        const missing = Math.max(0, stList.length - recorded);
        if (missing > 0) {
          tasks.push({
            id: `mk-${folder.id}-${sub.id}`,
            label: `${folder.label} · ${sub.name}: ${missing} missing mark(s)`,
            folderId: folder.id,
            route: 'marks',
          });
        }
      });
    });

    return tasks.slice(0, 6);
  }, [
    isAdmin,
    session.teacherId,
    snapshot.teachers,
    snapshot.classFolders,
    snapshot.students,
    snapshot.attendance,
    snapshot.subjects,
    snapshot.marks,
    settings.academicYear,
    settings.activeSemester,
  ]);

  useEffect(() => {
    if (activeRoute !== 'dashboard') {
      setExpandedGrade(null);
      setExpandedStream(null);
    }
    return () => {
      setExpandedGrade(null);
      setExpandedStream(null);
    };
  }, [activeRoute]);

  const toggleGrade = (grade: number) => {
    setExpandedGrade((prev) => (prev === grade ? null : grade));
    setExpandedStream(null);
  };

  const toggleStream = (streamKey: string) => {
    setExpandedStream((prev) => (prev === streamKey ? null : streamKey));
  };

  const stats = useMemo(() => {
    if (!isAdmin) {
      return {
        activeStudentsCount: 0,
        femaleCount: 0,
        activeTeachersCount: 0,
        attendanceRate: null as number | null,
        avgScore: '—',
        pendingOutbox: 0,
        conflictsCount: 0,
      };
    }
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
      pendingOutbox: new Set(
        (snapshot.syncOutbox || [])
          .filter((i) => !i.autoSyncPaused)
          .map((i) => `${i.collection}:${i.recordId}`),
      ).size,
      conflictsCount: snapshot.conflicts.length,
    };
  }, [
    isAdmin,
    visibleStudents,
    snapshot.teachers,
    snapshot.attendance,
    snapshot.marks,
    snapshot.syncOutbox,
    snapshot.conflicts.length,
    settings.academicYear,
    settings.activeSemester,
  ]);

  const folderHierarchy = useMemo(
    () => buildClassFolderHierarchy(visibleFolders),
    [visibleFolders],
  );

  const folderCounts = useMemo(() => {
    const map = new Map<string, number>();
    visibleStudents.forEach((s) => {
      if (s.registrationStatus !== 'Active') return;
      map.set(s.folderId, (map.get(s.folderId) || 0) + 1);
    });
    return map;
  }, [visibleStudents]);

  const renderSectionTiles = (folders: ClassFolder[]) => (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5 sm:gap-3">
      {folders.map((folder) => {
        const count = folderCounts.get(folder.id) || 0;
        const hasStudents = count > 0;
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
            aria-label={`${folder.label}, ${count} active ${count === 1 ? 'student' : 'students'}, capacity ${folder.capacity}`}
            className="rounded-2xl p-3 sm:p-4 border text-left flex flex-col justify-between gap-2 min-h-[76px] transition-all active:scale-[0.985] hover:bg-[var(--brand-soft)] hover:border-[#0B2545]/40"
            style={{
              backgroundColor: 'var(--surface-elevated)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <div className="flex items-start justify-between gap-1.5 min-w-0">
              <span
                className="text-xs sm:text-sm font-bold leading-snug truncate min-w-0"
                style={{color: 'var(--text-primary)'}}
              >
                Section {folder.section}
              </span>
              <span
                className="px-2 py-0.5 rounded-full text-[11px] font-bold tabular-data shrink-0"
                style={
                  hasStudents
                    ? {backgroundColor: '#D99B26', color: '#0B2545'}
                    : {backgroundColor: 'var(--brand-soft)', color: 'var(--text-muted)'}
                }
              >
                {count}
              </span>
            </div>
            <div
              className="text-[11px] leading-snug tabular-data truncate"
              style={{color: 'var(--text-muted)'}}
            >
              Capacity {folder.capacity}
            </div>
          </button>
        );
      })}
    </div>
  );

  const subjectSummary = useMemo(() => {
    if (!isAdmin) return {activeCount: 0, unstaffedCount: 0};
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
  }, [isAdmin, snapshot.subjects, snapshot.teachers, visibleFolders]);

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
  const cloudSyncBusy = isAutoSyncRunning || isSyncing || isUploading;
  const syncStatusText =
    updateCheck.status === 'error'
      ? updateCheck.message || lastSyncMessage || 'Cloud sync needs attention'
      : !isOnline || updateCheck.status === 'offline'
        ? 'Offline • queued locally'
        : cloudSyncBusy
          ? 'Checking & uploading...'
          : lastCloudSyncIso
            ? `${autoSyncEnabled ? 'Up to date • Auto-Sync Active' : 'Up to date • Auto-Sync Paused'} • Last synced: ${lastCloudSyncLabel}`
            : updateCheck.message || lastSyncMessage || 'Ready to sync with Cloud';

  const isMasterAccount =
    (isMasterAdmin ||
      session.role === 'MASTER_ADMIN' ||
      session.username?.trim().toLowerCase() === 'harun_zaqx') &&
    !session.impersonatingRole;

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      <DashboardHeroCarousel onOpenAnnouncements={() => setAnnouncementsOpen(true)} />

      {isMasterAccount && (
        <MasterDashboardWidgets
          onOpenAnnouncements={() => setAnnouncementsOpen(true)}
          onOpenLearningHub={() => setLearningHubOpen(true)}
        />
      )}

      {/* Scoped Admin Notices banner for Teacher / Homeroom accounts */}
      {!isAdmin && unreadStaffNotices.length > 0 && (
        <section className="space-y-2" aria-label="Admin Notices">
          {unreadStaffNotices.slice(0, 3).map((notice) => (
            <div
              key={notice.announcementId}
              className="rounded-2xl border p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              style={{
                backgroundColor:
                  notice.priority === 'URGENT' ? 'var(--status-danger-bg)' : 'var(--brand-soft)',
                borderColor:
                  notice.priority === 'URGENT'
                    ? 'var(--status-danger-border)'
                    : 'var(--brand-primary)',
              }}
            >
              <div className="min-w-0 space-y-0.5">
                <div className="flex items-center gap-1.5 text-xs sm:text-sm font-bold">
                  <Bell
                    className="w-4 h-4 shrink-0"
                    style={{
                      color:
                        notice.priority === 'URGENT'
                          ? 'var(--status-danger-text)'
                          : 'var(--brand-primary)',
                    }}
                  />
                  <span className="break-words">{notice.title}</span>
                </div>
                <p className="text-xs leading-snug" style={{color: 'var(--text-secondary)'}}>
                  {notice.bodyText}
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  setReadNoticeIds(markNoticeRead(noticeScopeKey, notice.announcementId))
                }
                className="bb-btn-secondary min-h-[40px] px-3 text-xs font-semibold shrink-0 self-start sm:self-center"
              >
                Mark Read
              </button>
            </div>
          ))}
        </section>
      )}

      {/* Strictly scoped My Pending Tasks card for Teacher / Homeroom accounts */}
      {!isAdmin && myPendingTasks.length > 0 && (
        <section
          className="bb-card rounded-2xl p-4 sm:p-5 space-y-3"
          aria-label="My Pending Tasks"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" style={{color: 'var(--brand-accent)'}} />
            <h3 className="text-sm font-bold">My Pending Tasks</h3>
          </div>
          <div className="divide-y" style={{borderColor: 'var(--border-subtle)'}}>
            {myPendingTasks.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => navigateAndScrollTo({route: t.route, folderId: t.folderId})}
                className="w-full py-2.5 flex items-center justify-between gap-2 text-left text-xs hover:bg-[var(--brand-soft)] rounded-lg px-2 -mx-2"
              >
                <span className="min-w-0 truncate">{t.label}</span>
                <ArrowRight className="w-3.5 h-3.5 shrink-0" style={{color: 'var(--brand-primary)'}} />
              </button>
            ))}
          </div>
        </section>
      )}

      {isAdmin && (
      <section
        className="bb-card px-4 py-3 rounded-2xl border space-y-2.5"
        aria-label="Cloud Sync and Backup"
        role="status"
      >
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <span
                className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold border shrink-0"
                style={
                  autoSyncEnabled && isOnline
                    ? {
                        backgroundColor: 'var(--status-success-bg)',
                        borderColor: 'var(--status-success-border)',
                        color: 'var(--status-success-text)',
                      }
                    : {
                        backgroundColor: 'var(--status-warning-bg)',
                        borderColor: 'var(--status-warning-border)',
                        color: 'var(--status-warning-text)',
                      }
                }
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    cloudSyncBusy
                      ? 'bg-emerald-500 animate-ping'
                      : autoSyncEnabled && isOnline
                        ? 'bg-emerald-600'
                        : 'bg-amber-600'
                  }`}
                />
                {autoSyncEnabled
                  ? isOnline
                    ? 'Auto-Sync Active (1m)'
                    : 'Auto-Sync Active (Offline)'
                  : 'Auto-Sync Paused'}
              </span>
              <span
                className="text-xs sm:text-sm font-medium break-words min-w-0"
                style={{
                  color:
                    updateCheck.status === 'error'
                      ? 'var(--status-danger-text)'
                      : !isOnline || updateCheck.status === 'offline'
                        ? 'var(--status-warning-text)'
                        : updateCheck.status === 'up-to-date' || lastCloudSyncIso
                          ? 'var(--status-success-text)'
                          : 'var(--text-primary)',
                }}
              >
                {syncStatusText}
              </span>
            </div>
            <div className="text-[11px] tabular-data" style={{color: 'var(--text-muted)'}}>
              {stats.pendingOutbox} pending outbox · Last synced: {lastCloudSyncLabel}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void checkForUpdateAndSync()}
              disabled={cloudSyncBusy}
              className="bb-btn-secondary inline-flex items-center justify-center gap-1.5 text-xs min-h-[44px] font-semibold whitespace-nowrap disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${cloudSyncBusy && !isUploading ? 'animate-spin' : ''}`} />
              <span>{cloudSyncBusy && !isUploading ? 'Syncing...' : 'Sync Now'}</span>
            </button>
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
        <section className="lg:col-span-12 bb-card rounded-2xl p-4 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-base font-bold inline-flex items-center gap-2">
              <FolderOpen className="w-4 h-4 shrink-0" style={{color: '#D99B26'}} />
              <span>Class Folders</span>
            </h3>
            <button
              type="button"
              onClick={() => navigateAndScrollTo({route: 'students'})}
              className="min-h-[44px] px-2 text-xs font-semibold inline-flex items-center gap-1 hover:underline shrink-0"
              style={{color: 'var(--brand-accent)'}}
            >
              <span>All Students</span>
              <ArrowRight className="w-3.5 h-3.5 shrink-0" />
            </button>
          </div>

          {folderHierarchy.length === 0 ? (
            <p className="text-xs py-2" style={{color: 'var(--text-muted)'}}>
              No class sections are assigned to this account yet.
            </p>
          ) : (
            <div className="space-y-2.5">
              {folderHierarchy.map((gradeNode) => {
                const gradeOpen = expandedGrade === gradeNode.grade;
                const gradeActiveCount = gradeNode.folders.reduce(
                  (sum, f) => sum + (folderCounts.get(f.id) || 0),
                  0,
                );
                const hasStreams = Boolean(gradeNode.streams && gradeNode.streams.length > 0);
                const gradeMeta = hasStreams
                  ? `${gradeNode.streams!.length} ${gradeNode.streams!.length === 1 ? 'stream' : 'streams'}`
                  : `${gradeNode.folders.length} ${gradeNode.folders.length === 1 ? 'section' : 'sections'}`;

                return (
                  <div
                    key={gradeNode.key}
                    className="rounded-2xl border overflow-hidden transition-colors"
                    style={{
                      backgroundColor: 'var(--surface-elevated)',
                      borderColor: gradeOpen ? '#0B2545' : 'var(--border-subtle)',
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => toggleGrade(gradeNode.grade)}
                      aria-expanded={gradeOpen}
                      className={`w-full min-h-[52px] px-3.5 sm:px-4 py-2.5 flex items-center justify-between gap-2.5 text-left transition-colors ${
                        gradeOpen
                          ? 'bg-[#0B2545] text-white hover:bg-[#0F315B]'
                          : 'hover:bg-[var(--brand-soft)]'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <ChevronRight
                          className={`w-4 h-4 shrink-0 transition-transform duration-200 motion-reduce:transition-none ${
                            gradeOpen ? 'rotate-90 text-[#F6C453]' : ''
                          }`}
                          style={gradeOpen ? undefined : {color: 'var(--text-muted)'}}
                          aria-hidden="true"
                        />
                        <span
                          className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0"
                          style={
                            gradeOpen
                              ? {backgroundColor: 'rgba(217, 155, 38, 0.2)', color: '#F6C453'}
                              : {backgroundColor: 'var(--brand-soft)', color: 'var(--brand-primary)'}
                          }
                        >
                          <GraduationCap className="w-4 h-4" />
                        </span>
                        <span className="min-w-0">
                          <span className="block text-sm font-bold leading-tight truncate">
                            {gradeNode.label}
                          </span>
                          <span
                            className="block text-[11px] leading-tight mt-0.5 tabular-data truncate"
                            style={{color: gradeOpen ? 'rgba(255,255,255,0.75)' : 'var(--text-muted)'}}
                          >
                            {gradeMeta}
                          </span>
                        </span>
                      </span>

                      {isAdmin && (
                        <span
                          className="px-2.5 py-0.5 rounded-full text-xs font-bold tabular-data shrink-0"
                          style={
                            gradeActiveCount > 0
                              ? {backgroundColor: '#D99B26', color: '#0B2545'}
                              : gradeOpen
                                ? {backgroundColor: 'rgba(255,255,255,0.16)', color: 'rgba(255,255,255,0.85)'}
                                : {backgroundColor: 'var(--brand-soft)', color: 'var(--text-muted)'}
                          }
                          aria-label={`${gradeActiveCount} active students in ${gradeNode.label}`}
                        >
                          {gradeActiveCount}
                        </span>
                      )}
                    </button>

                    {gradeOpen && (
                      <div
                        className="p-3 sm:p-4 border-t"
                        style={{borderColor: 'var(--border-subtle)'}}
                      >
                        {hasStreams ? (
                          <div className="space-y-2">
                            {gradeNode.streams!.map((streamNode) => {
                              const sKey = `${gradeNode.grade}:${streamNode.stream}`;
                              const streamOpen = expandedStream === sKey;
                              const streamActiveCount = streamNode.folders.reduce(
                                (sum, f) => sum + (folderCounts.get(f.id) || 0),
                                0,
                              );
                              return (
                                <div
                                  key={streamNode.key}
                                  className="rounded-xl border overflow-hidden transition-colors"
                                  style={{
                                    borderColor: streamOpen ? '#0F315B' : 'var(--border-subtle)',
                                    backgroundColor: 'var(--surface-card)',
                                  }}
                                >
                                  <button
                                    type="button"
                                    onClick={() => toggleStream(sKey)}
                                    aria-expanded={streamOpen}
                                    className={`w-full min-h-[44px] px-3 sm:px-3.5 py-2 flex items-center justify-between gap-2 text-left transition-colors ${
                                      streamOpen
                                        ? 'bg-[#0F315B] text-white hover:bg-[#0B2545]'
                                        : 'hover:bg-[var(--brand-soft)]'
                                    }`}
                                  >
                                    <span className="flex items-center gap-2 min-w-0">
                                      <ChevronRight
                                        className={`w-4 h-4 shrink-0 transition-transform duration-200 motion-reduce:transition-none ${
                                          streamOpen ? 'rotate-90 text-[#F6C453]' : ''
                                        }`}
                                        style={streamOpen ? undefined : {color: 'var(--text-muted)'}}
                                        aria-hidden="true"
                                      />
                                      <Layers
                                        className="w-3.5 h-3.5 shrink-0"
                                        style={{color: streamOpen ? '#F6C453' : '#D99B26'}}
                                        aria-hidden="true"
                                      />
                                      <span className="min-w-0">
                                        <span className="block text-xs sm:text-sm font-semibold leading-tight truncate">
                                          {streamNode.label}
                                        </span>
                                        <span
                                          className="block text-[11px] leading-tight mt-0.5 tabular-data truncate"
                                          style={{color: streamOpen ? 'rgba(255,255,255,0.75)' : 'var(--text-muted)'}}
                                        >
                                          {streamNode.folders.length} {streamNode.folders.length === 1 ? 'section' : 'sections'}
                                        </span>
                                      </span>
                                    </span>

                                    {isAdmin && (
                                      <span
                                        className="px-2 py-0.5 rounded-full text-[11px] font-bold tabular-data shrink-0"
                                        style={
                                          streamActiveCount > 0
                                            ? {backgroundColor: '#D99B26', color: '#0B2545'}
                                            : streamOpen
                                              ? {backgroundColor: 'rgba(255,255,255,0.16)', color: 'rgba(255,255,255,0.85)'}
                                              : {backgroundColor: 'var(--brand-soft)', color: 'var(--text-muted)'}
                                        }
                                        aria-label={`${streamActiveCount} active students in ${gradeNode.label} ${streamNode.label}`}
                                      >
                                        {streamActiveCount}
                                      </span>
                                    )}
                                  </button>

                                  {streamOpen && (
                                    <div
                                      className="p-2.5 sm:p-3 border-t"
                                      style={{borderColor: 'var(--border-subtle)'}}
                                    >
                                      {renderSectionTiles(streamNode.folders)}
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        ) : (
                          renderSectionTiles(gradeNode.folders)
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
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
          <div className="flex flex-wrap gap-2 pt-2 border-t" style={{borderColor: 'var(--border-subtle)'}}>
            <button
              type="button"
              onClick={() => setLearningHubOpen(true)}
              className="bb-btn-secondary min-h-[42px] px-4 inline-flex items-center gap-2 text-xs font-semibold"
            >
              <BookOpen className="w-4 h-4" />
              <span>Section Learning Hub</span>
            </button>
            {isAdmin && (
              <>
                <button
                  type="button"
                  onClick={() => setAnnouncementsOpen(true)}
                  className="bb-btn-secondary min-h-[44px] px-4 inline-flex items-center gap-2 text-xs font-semibold"
                >
                  <Megaphone className="w-4 h-4" />
                  <span>Announcements &amp; Broadcasts</span>
                </button>
                <button
                  type="button"
                  onClick={() => window.dispatchEvent(new CustomEvent(OPEN_ASSISTANT_EVENT))}
                  className="min-h-[44px] px-4 rounded-xl text-white inline-flex items-center gap-2 text-xs font-bold shadow-sm hover:bg-[#0F315B] transition-colors"
                  style={{
                    backgroundColor: '#0B2545',
                    borderBottom: '2px solid #D99B26',
                  }}
                >
                  <Sparkles className="w-4 h-4" style={{color: '#F6C453'}} />
                  <span>Assistant</span>
                  <span className="text-[10px] font-medium text-white/75 hidden sm:inline">
                    Admin Work Partner
                  </span>
                </button>
              </>
            )}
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

      {learningHubOpen && (
        <LearningHubPanel onClose={() => setLearningHubOpen(false)} />
      )}
      {isAdmin && announcementsOpen && (
        <AnnouncementsHubModal onClose={() => setAnnouncementsOpen(false)} />
      )}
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
