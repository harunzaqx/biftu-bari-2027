import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {
  Activity,
  AlertTriangle,
  Award,
  BarChart3,
  BookOpen,
  BookOpenCheck,
  Bot,
  CalendarClock,
  CalendarDays,
  CheckCircle2,
  Cloud,
  CloudUpload,
  Crown,
  Database,
  FileText,
  GraduationCap,
  History,
  KeyRound,
  Landmark,
  Lock,
  Megaphone,
  Monitor,
  QrCode,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Unlock,
  UserPlus,
  Users,
} from 'lucide-react';
import {useSchool} from '../context/SchoolContext';
import {useMasterPrivacy} from './MasterPrivacyShield';
import {subjectAppliesToFolder} from '../data/subjectPresets';
import {fetchSectionMaterials} from '../services/learningHubService';
import {
  fetchAdminCbeSmsLog,
  type ForwardedCbeSmsAlertItem,
} from '../services/onlineEnrollmentService';
import {
  fetchMasterAuditLedger,
  fetchMasterLockdown,
} from '../services/sovereignService';
import type {
  AuditLedgerEntry,
  SectionMaterialItem,
  SovereignLockdownState,
} from '../types/school';
import {OPEN_ASSISTANT_EVENT} from '../utils/assistantContext';
import {
  formatShortTime,
  gcToEc,
  getEthiopianHolidaysForEcYear,
  todayISO,
} from '../utils/ethiopianDate';
import {formatOrdinalRank} from '../utils/transcriptPdf';

export interface MasterDashboardWidgetsProps {
  onOpenAnnouncements: () => void;
  onOpenLearningHub: () => void;
}

type WidgetCategory =
  | 'all'
  | 'security'
  | 'academics'
  | 'comms'
  | 'cloud';

const CATEGORY_TABS: Array<{id: WidgetCategory; label: string; cyberLabel: string}> = [
  {id: 'all', label: 'All (20)', cyberLabel: 'ALL_NODES (20)'},
  {id: 'security', label: 'Command & Security', cyberLabel: 'SEC_OPS (5)'},
  {id: 'academics', label: 'Academics & Roster', cyberLabel: 'DATA_NODES (10)'},
  {id: 'comms', label: 'Bot & Comms', cyberLabel: 'COMMS_DAEMONS (3)'},
  {id: 'cloud', label: 'Cloud & Tools', cyberLabel: 'SYNC_SYS (2)'},
];

function humanizeActionWord(actionType: string): string {
  const upper = (actionType || '').toUpperCase();
  if (upper === 'CREATED') return 'Created record';
  if (upper === 'UPDATED') return 'Updated record';
  if (upper === 'SOFT_DELETED') return 'Moved to Recycle Bin';
  if (upper === 'PERMANENT_PURGED') return 'Permanently purged';
  if (upper === 'RESTORED') return 'Restored record';
  if (upper === 'APPROVED') return 'Approved enrollment';
  if (upper === 'REJECTED') return 'Rejected enrollment';
  if (upper === 'STORED_MEDIA') return 'Stored cloud file';
  return upper.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (m) => m.toUpperCase()) || 'Event';
}

export const MasterDashboardWidgets: React.FC<MasterDashboardWidgetsProps> = ({
  onOpenAnnouncements,
  onOpenLearningHub,
}) => {
  const {
    settings,
    snapshot,
    visibleStudents,
    visibleFolders,
    deviceCounts,
    pendingEnrollmentCount,
    pendingSyncCount,
    isOnline,
    isSyncing,
    isUploading,
    navigate,
    navigateAndScrollTo,
    triggerSync,
    uploadAllLocalDataToCloud,
  } = useSchool();
  const masterPrivacy = useMasterPrivacy();

  const isCyber = settings.theme === 'sovereign-cyber-matrix';
  const [category, setCategory] = useState<WidgetCategory>('all');

  // Remote live telemetry (gracefully hydrated when online)
  const [lockdown, setLockdown] = useState<SovereignLockdownState | null>(null);
  const [auditEntries, setAuditEntries] = useState<AuditLedgerEntry[]>([]);
  const [auditLoaded, setAuditLoaded] = useState(false);
  const [cbeItems, setCbeItems] = useState<ForwardedCbeSmsAlertItem[]>([]);
  const [cbeLoaded, setCbeLoaded] = useState(false);
  const [materials, setMaterials] = useState<SectionMaterialItem[]>([]);
  const [materialsLoaded, setMaterialsLoaded] = useState(false);
  const [refreshingLive, setRefreshingLive] = useState(false);

  const loadLiveFeeds = useCallback(async () => {
    if (!isOnline || !settings.cloudSync.endpointUrl?.trim()) return;
    setRefreshingLive(true);
    try {
      const [lockRes, auditRes, cbeRes, matRes] = await Promise.all([
        fetchMasterLockdown(settings.cloudSync, settings.deviceId).catch(() => ({
          ok: false,
          lockdown: undefined,
        })),
        fetchMasterAuditLedger(settings.cloudSync, settings.deviceId, {limit: 25}).catch(() => ({
          ok: false,
          entries: [] as AuditLedgerEntry[],
        })),
        fetchAdminCbeSmsLog(settings.cloudSync, settings.deviceId).catch(() => ({
          ok: false,
          items: [] as ForwardedCbeSmsAlertItem[],
        })),
        fetchSectionMaterials(settings.cloudSync, settings.deviceId).catch(() => ({
          ok: false,
          materials: [] as SectionMaterialItem[],
        })),
      ]);
      if (lockRes.ok && lockRes.lockdown) setLockdown(lockRes.lockdown);
      if (auditRes.ok) {
        setAuditEntries(auditRes.entries);
        setAuditLoaded(true);
      }
      if (cbeRes.ok) {
        setCbeItems(cbeRes.items);
        setCbeLoaded(true);
      }
      if (matRes.ok) {
        setMaterials(matRes.materials);
        setMaterialsLoaded(true);
      }
    } finally {
      setRefreshingLive(false);
    }
  }, [isOnline, settings.cloudSync, settings.deviceId]);

  useEffect(() => {
    void loadLiveFeeds();
  }, [loadLiveFeeds]);

  // Derived real local metrics
  const computed = useMemo(() => {
    const activeStudents = visibleStudents.filter((s) => s.registrationStatus === 'Active');
    const maleCount = activeStudents.filter((s) => s.gender === 'Male').length;
    const femaleCount = activeStudents.filter((s) => s.gender === 'Female').length;
    const gradeCounts: Record<number, number> = {9: 0, 10: 0, 11: 0, 12: 0};
    activeStudents.forEach((s) => {
      if (gradeCounts[s.grade] !== undefined) gradeCounts[s.grade] += 1;
    });

    const activeTeachers = snapshot.teachers.filter(
      (t) => !t.deletedAt && t.registrationStatus === 'Active',
    );
    const homeroomCount = activeTeachers.filter((t) => Boolean(t.homeroomFolderId)).length;
    const activeAdmins = snapshot.credentials.filter(
      (c) => !c.deletedAt && c.role === 'Admin' && !c.disabled,
    ).length;

    const staffCreds = snapshot.credentials.filter(
      (c) => !c.deletedAt && (c.role === 'Admin' || c.role === 'Teacher'),
    );
    const staffMissingPin = staffCreds.filter(
      (c) => !c.recoveryPinHash || c.recoveryPinHash === 'NONE',
    ).length;
    const staffMissingPhone = staffCreds.filter((c) => !c.recoveryPhone?.trim()).length;

    const today = todayISO();
    const todayAtt = snapshot.attendance.filter((a) => !a.deletedAt && a.date === today);
    const presentToday = todayAtt.filter((a) => a.status === 'Present').length;
    const lateToday = todayAtt.filter((a) => a.status === 'Late').length;
    const absentToday = todayAtt.filter((a) => a.status === 'Absent').length;
    const attendancePct =
      todayAtt.length > 0
        ? Math.round(((presentToday + lateToday) / todayAtt.length) * 100)
        : null;

    const currentMarks = snapshot.marks.filter(
      (m) =>
        !m.deletedAt &&
        !m.absentSkip &&
        m.academicYear === settings.academicYear &&
        m.semester === settings.activeSemester,
    );
    const markAvg =
      currentMarks.length > 0
        ? currentMarks.reduce((sum, m) => sum + m.total, 0) / currentMarks.length
        : null;
    const passRate =
      currentMarks.length > 0
        ? Math.round(
            (currentMarks.filter((m) => m.total >= 50).length / currentMarks.length) * 100,
          )
        : null;

    // Top 5 Honor Roll
    const byStudent = new Map<string, {sum: number; count: number}>();
    currentMarks.forEach((m) => {
      const prev = byStudent.get(m.studentId) || {sum: 0, count: 0};
      byStudent.set(m.studentId, {sum: prev.sum + m.total, count: prev.count + 1});
    });
    const ranked = activeStudents
      .map((s) => {
        const entry = byStudent.get(s.id);
        if (!entry || entry.count === 0) return null;
        return {student: s, average: Number((entry.sum / entry.count).toFixed(1))};
      })
      .filter((x): x is {student: (typeof activeStudents)[number]; average: number} => x !== null)
      .sort((a, b) => b.average - a.average)
      .slice(0, 5)
      .map((row, idx) => ({...row, rank: idx + 1}));

    // Unstaffed subjects
    const activeSubjects = snapshot.subjects.filter((s) => s.status !== 'archived');
    let unstaffedSlots = 0;
    visibleFolders.forEach((folder) => {
      activeSubjects.forEach((sub) => {
        if (!subjectAppliesToFolder(sub, folder.grade, folder.stream, folder.id)) return;
        const staffed = activeTeachers.some(
          (t) =>
            t.subjects.includes(sub.id) &&
            (t.assignedFolderIds.length === 0 || t.assignedFolderIds.includes(folder.id)),
        );
        if (!staffed) unstaffedSlots += 1;
      });
    });

    // Timetable coverage & clash check
    const activeSlots = snapshot.timetable.filter((t) => !t.deletedAt);
    const slotKeys = new Set<string>();
    let clashes = 0;
    activeSlots.forEach((slot) => {
      if (!slot.teacherId) return;
      const key = `${slot.day}-${slot.period}-${slot.teacherId}`;
      if (slotKeys.has(key)) clashes += 1;
      else slotKeys.add(key);
    });

    // Active ID Cards
    const activeStudentIds = activeStudents.filter(
      (s) => s.cardStatus !== 'Revoked' && s.cardStatus !== 'Expired',
    ).length;
    const activeTeacherIds = activeTeachers.filter(
      (t) => t.cardStatus !== 'Revoked' && t.cardStatus !== 'Expired',
    ).length;

    // Recycle Bin count
    const deletedStudents = snapshot.students.filter((s) => Boolean(s.deletedAt)).length;
    const deletedTeachers = snapshot.teachers.filter((t) => Boolean(t.deletedAt)).length;
    const deletedMarks = snapshot.marks.filter((m) => Boolean(m.deletedAt)).length;
    const deletedTimetable = snapshot.timetable.filter((t) => Boolean(t.deletedAt)).length;
    const recycleCount = deletedStudents + deletedTeachers + deletedMarks + deletedTimetable;

    // Upcoming Ethiopian holiday
    const todayEcYear = gcToEc(new Date()).year;
    const holidays = [
      ...getEthiopianHolidaysForEcYear(todayEcYear, snapshot.calendarEvents),
      ...getEthiopianHolidaysForEcYear(todayEcYear + 1, snapshot.calendarEvents),
    ].sort((a, b) => a.isoDate.localeCompare(b.isoDate));
    const nextHoliday = holidays.find((h) => h.isoDate >= today) || null;
    const nextHolidayDays = nextHoliday
      ? Math.max(
          0,
          Math.round(
            (new Date(`${nextHoliday.isoDate}T00:00:00`).getTime() -
              new Date(`${today}T00:00:00`).getTime()) /
              86400000,
          ),
        )
      : null;

    // CBE SMS stats
    const cbeMatched = cbeItems.filter((i) => Boolean(i.matchedApplicationCode));
    const cbeUnmatched = cbeItems.length - cbeMatched.length;
    const cbeRevenueEtb = cbeMatched.reduce((sum, i) => sum + (Number(i.amountEtb) || 0), 0);

    // Learning Hub counts
    const notesCount = materials.filter((m) => m.category === 'SHORT_NOTE').length;
    const worksheetCount = materials.filter((m) => m.category === 'WORKSHEET').length;
    const assignmentCount = materials.filter((m) => m.category === 'ASSIGNMENT').length;

    // Telegram section cards count
    const configuredCardsCount = Object.keys(settings.telegramSectionMedia || {}).length;

    return {
      activeStudentsCount: activeStudents.length,
      maleCount,
      femaleCount,
      malePct:
        activeStudents.length > 0
          ? Math.round((maleCount / activeStudents.length) * 100)
          : 50,
      gradeCounts,
      activeTeachersCount: activeTeachers.length,
      homeroomCount,
      activeAdmins,
      staffCount: staffCreds.length,
      staffMissingPin,
      staffMissingPhone,
      todayAttTotal: todayAtt.length,
      presentToday,
      lateToday,
      absentToday,
      attendancePct,
      markCount: currentMarks.length,
      markAvg,
      passRate,
      topFive: ranked,
      activeSubjectsCount: activeSubjects.length,
      unstaffedSlots,
      timetablePeriods: activeSlots.length,
      timetableClashes: clashes,
      activeIdsTotal: activeStudentIds + activeTeacherIds,
      activeStudentIds,
      activeTeacherIds,
      recycleCount,
      nextHoliday,
      nextHolidayDays,
      cbeMatchedCount: cbeMatched.length,
      cbeUnmatchedCount: cbeUnmatched,
      cbeRevenueEtb,
      notesCount,
      worksheetCount,
      assignmentCount,
      configuredCardsCount,
    };
  }, [
    visibleStudents,
    visibleFolders,
    snapshot.teachers,
    snapshot.credentials,
    snapshot.attendance,
    snapshot.marks,
    snapshot.subjects,
    snapshot.timetable,
    snapshot.students,
    snapshot.calendarEvents,
    settings.academicYear,
    settings.activeSemester,
    settings.telegramSectionMedia,
    cbeItems,
    materials,
  ]);

  const isLockdownActive = Boolean(
    lockdown?.pauseEnrollments || lockdown?.freezeNonMasterEdits,
  );
  const latestAudit = auditEntries[0] || null;
  const lastSyncIso = settings.cloudSync.lastCloudSyncAt || settings.cloudSync.lastSyncedAt;
  const lastSyncLabel = lastSyncIso ? formatShortTime(lastSyncIso) : 'Never synced';

  const cardStyle: React.CSSProperties = isCyber
    ? {
        backgroundColor: '#03080D',
        borderColor: 'rgba(0, 255, 136, 0.34)',
        color: '#E2E8F0',
        fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
        boxShadow: 'inset 0 0 18px rgba(0, 255, 136, 0.04)',
      }
    : {
        backgroundColor: '#0E1629',
        borderColor: 'rgba(245, 158, 11, 0.34)',
        color: '#F8FAFC',
        boxShadow: '0 12px 28px -18px rgba(0, 0, 0, 0.78)',
      };

  const titleClass = isCyber
    ? 'text-xs font-bold tracking-wide text-[#00FF88] uppercase leading-snug'
    : 'text-xs sm:text-[13px] font-bold tracking-tight text-white leading-snug';

  const valueClass = isCyber
    ? 'text-xl font-bold text-[#22D3EE] tabular-data leading-tight'
    : 'text-xl sm:text-2xl font-extrabold text-white tabular-data leading-tight';

  const subClass = isCyber
    ? 'text-[11px] text-slate-300/90 leading-snug'
    : 'text-[11px] text-slate-300 leading-snug';

  const actionBtnStyle: React.CSSProperties = isCyber
    ? {
        backgroundColor: 'rgba(0, 255, 136, 0.1)',
        borderColor: 'rgba(0, 255, 136, 0.5)',
        color: '#00FF88',
      }
    : {
        backgroundColor: 'rgba(245, 158, 11, 0.14)',
        borderColor: 'rgba(245, 158, 11, 0.5)',
        color: '#FDE68A',
      };

  const showSection = (sec: Exclude<WidgetCategory, 'all'>) =>
    category === 'all' || category === sec;

  const badgeIconColor = isCyber ? 'text-[#22D3EE]' : 'text-[#F59E0B]';

  return (
    <section
      aria-label={
        isCyber
          ? 'Master Terminal Telemetry Matrix'
          : 'Sovereign 20-Widget Interactive Command Grid'
      }
      className="space-y-4"
    >
      {/* Category Filter Bar + Live Refresh */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {CATEGORY_TABS.map((tab) => {
            const active = category === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCategory(tab.id)}
                className={`min-h-[38px] px-3 rounded-xl text-[11px] font-bold border transition-colors ${
                  isCyber ? 'font-mono' : ''
                }`}
                style={
                  active
                    ? isCyber
                      ? {
                          backgroundColor: '#00FF88',
                          borderColor: '#00FF88',
                          color: '#020408',
                        }
                      : {
                          backgroundColor: '#F59E0B',
                          borderColor: '#F59E0B',
                          color: '#060A14',
                        }
                    : isCyber
                      ? {
                          backgroundColor: '#03080D',
                          borderColor: 'rgba(0, 255, 136, 0.3)',
                          color: '#22D3EE',
                        }
                      : {
                          backgroundColor: '#0E1629',
                          borderColor: 'rgba(245, 158, 11, 0.28)',
                          color: '#E2E8F0',
                        }
                }
              >
                {isCyber ? tab.cyberLabel : tab.label}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => void loadLiveFeeds()}
          disabled={refreshingLive || !isOnline}
          className={`min-h-[38px] px-3 rounded-xl text-[11px] font-bold border inline-flex items-center gap-1.5 self-start sm:self-center shrink-0 disabled:opacity-50 ${
            isCyber ? 'font-mono' : ''
          }`}
          style={actionBtnStyle}
        >
          <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${refreshingLive ? 'animate-spin' : ''}`} />
          <span>{isCyber ? '[POLL_TELEMETRY]' : 'Refresh Live Feeds'}</span>
        </button>
      </div>

      {/* Responsive 4-Column Command Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        {/* SECTION 1: COMMAND & SECURITY (Widgets 1-5) */}
        {showSection('security') && (
          <>
            {/* Widget 1: Sovereign Authority & Lockdown Control */}
            <article className="rounded-2xl border p-4 flex flex-col justify-between gap-3" style={cardStyle}>
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <h3 className={titleClass}>
                    {isCyber ? '[NODE_01: LOCKDOWN_CTRL]' : 'Crown Authority & Lockdown'}
                  </h3>
                  <Crown className={`w-4 h-4 shrink-0 ${isLockdownActive ? 'text-rose-400' : badgeIconColor}`} />
                </div>
                <div
                  className={valueClass}
                  style={{color: isLockdownActive ? '#FCA5A5' : isCyber ? '#00FF88' : '#A7F3D0'}}
                >
                  {lockdown === null
                    ? isOnline
                      ? isCyber
                        ? 'STANDBY'
                        : 'Normal Operation'
                      : 'Offline Check'
                    : isLockdownActive
                      ? isCyber
                        ? 'LOCKDOWN_ON'
                        : 'Emergency Lockdown'
                      : isCyber
                        ? 'SYS_NOMINAL'
                        : 'Normal Operation'}
                </div>
                <p className={subClass}>
                  {lockdown?.pauseEnrollments && lockdown?.freezeNonMasterEdits
                    ? 'Enrollments paused & non-Master edits frozen.'
                    : lockdown?.pauseEnrollments
                      ? 'Public online enrollments paused.'
                      : lockdown?.freezeNonMasterEdits
                        ? 'Non-Master cloud writes frozen (read-only).'
                        : 'All school portals and writes active.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigate('sovereign')}
                className="min-h-[38px] w-full rounded-xl border text-[11px] font-bold inline-flex items-center justify-center gap-1.5"
                style={actionBtnStyle}
              >
                <Lock className="w-3.5 h-3.5" />
                <span>{isCyber ? '[TOGGLE_LOCKDOWN]' : 'Manage Lockdown'}</span>
              </button>
            </article>

            {/* Widget 2: Privacy & Capture Shield Status */}
            <article className="rounded-2xl border p-4 flex flex-col justify-between gap-3" style={cardStyle}>
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <h3 className={titleClass}>
                    {isCyber ? '[NODE_02: PRIVACY_SHIELD]' : 'Privacy & Capture Shield'}
                  </h3>
                  {masterPrivacy.isCaptureAllowed ? (
                    <Unlock className="w-4 h-4 shrink-0 text-emerald-400" />
                  ) : (
                    <Shield className={`w-4 h-4 shrink-0 ${badgeIconColor}`} />
                  )}
                </div>
                <div
                  className={valueClass}
                  style={{color: masterPrivacy.isCaptureAllowed ? '#FDE68A' : isCyber ? '#00FF88' : '#FFFFFF'}}
                >
                  {masterPrivacy.isCaptureAllowed
                    ? `1-Min Unlock (${masterPrivacy.captureRemainingSec}s)`
                    : isCyber
                      ? 'CAPTURE_LOCKED'
                      : 'Shield Active'}
                </div>
                <p className={subClass}>
                  Blackout curtain + screenshot lock • Auto-logout watchdog:{' '}
                  <strong className="text-white">{settings.autoLockMinutes || 3}m</strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  masterPrivacy.isCaptureAllowed
                    ? masterPrivacy.revokeCaptureImmediately()
                    : masterPrivacy.openUnlockModal()
                }
                className="min-h-[38px] w-full rounded-xl border text-[11px] font-bold inline-flex items-center justify-center gap-1.5"
                style={actionBtnStyle}
              >
                {masterPrivacy.isCaptureAllowed ? (
                  <>
                    <Lock className="w-3.5 h-3.5" />
                    <span>{isCyber ? '[RELOCK_SHIELD]' : 'Re-lock Shield Now'}</span>
                  </>
                ) : (
                  <>
                    <Unlock className="w-3.5 h-3.5" />
                    <span>{isCyber ? '[UNLOCK_60S]' : 'Unlock 1-Min Capture'}</span>
                  </>
                )}
              </button>
            </article>

            {/* Widget 3: Connected Devices & Sessions Radar */}
            <article className="rounded-2xl border p-4 flex flex-col justify-between gap-3" style={cardStyle}>
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <h3 className={titleClass}>
                    {isCyber ? '[NODE_03: SESSION_RADAR]' : 'Connected Devices Radar'}
                  </h3>
                  <Monitor className={`w-4 h-4 shrink-0 ${badgeIconColor}`} />
                </div>
                <div className="grid grid-cols-3 gap-1.5 tabular-data text-center">
                  <div className="rounded-lg border py-1.5 px-1" style={{borderColor: 'rgba(16,185,129,0.35)'}}>
                    <div className="text-base font-extrabold text-emerald-300">{deviceCounts.active}</div>
                    <div className="text-[9px] uppercase text-slate-300">Active</div>
                  </div>
                  <div className="rounded-lg border py-1.5 px-1" style={{borderColor: 'rgba(148,163,184,0.3)'}}>
                    <div className="text-base font-extrabold text-slate-200">{deviceCounts.loggedOut}</div>
                    <div className="text-[9px] uppercase text-slate-300">Out</div>
                  </div>
                  <div className="rounded-lg border py-1.5 px-1" style={{borderColor: 'rgba(244,63,94,0.35)'}}>
                    <div className="text-base font-extrabold text-rose-300">{deviceCounts.banned}</div>
                    <div className="text-[9px] uppercase text-slate-300">Banned</div>
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() =>
                  navigateAndScrollTo({
                    route: 'settings',
                    disclosureIds: ['settings-credentials'],
                    targetId: 'connected-devices-section',
                  })
                }
                className="min-h-[38px] w-full rounded-xl border text-[11px] font-bold inline-flex items-center justify-center gap-1.5"
                style={actionBtnStyle}
              >
                <Monitor className="w-3.5 h-3.5" />
                <span>{isCyber ? '[OPEN_DEVICE_MGR]' : 'Device Manager'}</span>
              </button>
            </article>

            {/* Widget 4: Cryptographic Vault & Password Health */}
            <article className="rounded-2xl border p-4 flex flex-col justify-between gap-3" style={cardStyle}>
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <h3 className={titleClass}>
                    {isCyber ? '[NODE_04: CRYPTO_VAULT]' : 'Cryptographic Vault Health'}
                  </h3>
                  <KeyRound className={`w-4 h-4 shrink-0 ${badgeIconColor}`} />
                </div>
                <div className={valueClass}>
                  {isCyber ? 'AES-256 // 310K' : 'AES-GCM-256'}
                </div>
                <p className={subClass}>
                  PBKDF2 310,000 iter •{' '}
                  <strong className={computed.staffMissingPin > 0 ? 'text-amber-300' : 'text-emerald-300'}>
                    {computed.staffMissingPin}
                  </strong>{' '}
                  staff need PIN •{' '}
                  <strong className={computed.staffMissingPhone > 0 ? 'text-amber-300' : 'text-emerald-300'}>
                    {computed.staffMissingPhone}
                  </strong>{' '}
                  need phone
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  navigateAndScrollTo({
                    route: 'settings',
                    disclosureIds: ['settings-credentials'],
                    targetId: 'settings-credentials',
                  })
                }
                className="min-h-[38px] w-full rounded-xl border text-[11px] font-bold inline-flex items-center justify-center gap-1.5"
                style={actionBtnStyle}
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>{isCyber ? '[AUDIT_KEYSTORE]' : 'Security & Credentials'}</span>
              </button>
            </article>

            {/* Widget 5: Live Audit Ledger Pulse */}
            <article className="rounded-2xl border p-4 flex flex-col justify-between gap-3" style={cardStyle}>
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <h3 className={titleClass}>
                    {isCyber ? '[NODE_05: AUDIT_STREAM]' : 'Sovereign Audit Pulse'}
                  </h3>
                  <History className={`w-4 h-4 shrink-0 ${badgeIconColor}`} />
                </div>
                <div className={valueClass}>
                  {auditLoaded ? `${auditEntries.length} Events` : isOnline ? 'Standby' : 'Offline'}
                </div>
                <p className={`${subClass} line-clamp-2`}>
                  {latestAudit
                    ? `${latestAudit.actorName}: ${humanizeActionWord(latestAudit.actionType)} (${latestAudit.collection})`
                    : 'Immutable log of changes across D1 & R2.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigate('sovereign')}
                className="min-h-[38px] w-full rounded-xl border text-[11px] font-bold inline-flex items-center justify-center gap-1.5"
                style={actionBtnStyle}
              >
                <History className="w-3.5 h-3.5" />
                <span>{isCyber ? '[TAIL_AUDIT_LOG]' : 'Open Audit Ledger'}</span>
              </button>
            </article>
          </>
        )}

        {/* SECTION 2: ACADEMICS & ROSTER (Widgets 6-15) */}
        {showSection('academics') && (
          <>
            {/* Widget 6: Active Student Population & Gender Ratio */}
            <article className="rounded-2xl border p-4 flex flex-col justify-between gap-3" style={cardStyle}>
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <h3 className={titleClass}>
                    {isCyber ? '[NODE_06: STUDENT_DB]' : 'Imperial Roster'}
                  </h3>
                  <GraduationCap className={`w-4 h-4 shrink-0 ${badgeIconColor}`} />
                </div>
                <div className={valueClass}>
                  {computed.activeStudentsCount}{' '}
                  <span className="text-xs font-semibold text-slate-300">Active</span>
                </div>
                <div className="space-y-1">
                  <div className="w-full h-2 rounded-full overflow-hidden flex bg-slate-800">
                    <div
                      className="h-full"
                      style={{
                        width: `${computed.malePct}%`,
                        backgroundColor: isCyber ? '#22D3EE' : '#3B82F6',
                      }}
                    />
                    <div
                      className="h-full"
                      style={{
                        width: `${100 - computed.malePct}%`,
                        backgroundColor: isCyber ? '#00FF88' : '#F59E0B',
                      }}
                    />
                  </div>
                  <div className="flex justify-between text-[10px] text-slate-300 tabular-data">
                    <span>M: {computed.maleCount}</span>
                    <span>F: {computed.femaleCount}</span>
                  </div>
                  <div className="grid grid-cols-4 gap-1 text-[10px] text-center tabular-data pt-0.5">
                    {([9, 10, 11, 12] as const).map((g) => (
                      <div key={g} className="rounded bg-white/5 py-0.5 text-slate-200">
                        G{g}: {computed.gradeCounts[g]}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => navigate('students')}
                className="min-h-[38px] w-full rounded-xl border text-[11px] font-bold inline-flex items-center justify-center gap-1.5"
                style={actionBtnStyle}
              >
                <GraduationCap className="w-3.5 h-3.5" />
                <span>{isCyber ? '[QUERY_ROSTER]' : 'Open Student Registry'}</span>
              </button>
            </article>

            {/* Widget 7: Online Self-Enrollment & Approval Queue */}
            <article className="rounded-2xl border p-4 flex flex-col justify-between gap-3" style={cardStyle}>
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <h3 className={titleClass}>
                    {isCyber ? '[NODE_07: ENROLL_QUEUE]' : 'Online Approval Queue'}
                  </h3>
                  <ShieldAlert
                    className={`w-4 h-4 shrink-0 ${
                      pendingEnrollmentCount > 0 ? 'text-amber-300' : badgeIconColor
                    }`}
                  />
                </div>
                <div
                  className={valueClass}
                  style={{color: pendingEnrollmentCount > 0 ? '#FDE68A' : undefined}}
                >
                  {pendingEnrollmentCount}{' '}
                  <span className="text-xs font-semibold text-slate-300">Pending</span>
                </div>
                <p className={subClass}>
                  Self-enrollment applications waiting for Registrar verification and approval.
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  navigateAndScrollTo({
                    route: 'students',
                    tab: 'pending-approvals',
                    disclosureIds: ['nav-enroll'],
                  })
                }
                className="min-h-[38px] w-full rounded-xl border text-[11px] font-bold inline-flex items-center justify-center gap-1.5"
                style={actionBtnStyle}
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>{isCyber ? '[REVIEW_PENDING]' : 'Pending Approvals'}</span>
              </button>
            </article>

            {/* Widget 8: CBE Bank SMS Payment Matcher */}
            <article className="rounded-2xl border p-4 flex flex-col justify-between gap-3" style={cardStyle}>
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <h3 className={titleClass}>
                    {isCyber ? '[FIN_STREAM: CBE_TX_VERIFIER]' : 'Treasury & CBE Ledger'}
                  </h3>
                  <Landmark className={`w-4 h-4 shrink-0 ${badgeIconColor}`} />
                </div>
                <div className={valueClass}>
                  {cbeLoaded
                    ? `${computed.cbeRevenueEtb.toLocaleString()} ETB`
                    : isOnline
                      ? 'Syncing...'
                      : 'Offline'}
                </div>
                <p className={subClass}>
                  Matched: <strong className="text-emerald-300">{computed.cbeMatchedCount}</strong> •
                  Unmatched: <strong className="text-amber-300">{computed.cbeUnmatchedCount}</strong>{' '}
                  SMS receipt(s)
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  navigateAndScrollTo({
                    route: 'students',
                    tab: 'pending-approvals',
                    disclosureIds: ['nav-enroll'],
                  })
                }
                className="min-h-[38px] w-full rounded-xl border text-[11px] font-bold inline-flex items-center justify-center gap-1.5"
                style={actionBtnStyle}
              >
                <Landmark className="w-3.5 h-3.5" />
                <span>{isCyber ? '[INSPECT_CBE_LOG]' : 'Inspect Receipts'}</span>
              </button>
            </article>

            {/* Widget 9: Faculty & Administrator Directory */}
            <article className="rounded-2xl border p-4 flex flex-col justify-between gap-3" style={cardStyle}>
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <h3 className={titleClass}>
                    {isCyber ? '[NODE_09: FACULTY_AUTH]' : 'Faculty & Admin Council'}
                  </h3>
                  <Users className={`w-4 h-4 shrink-0 ${badgeIconColor}`} />
                </div>
                <div className={valueClass}>
                  {computed.activeTeachersCount}{' '}
                  <span className="text-xs font-semibold text-amber-300">
                    / {computed.activeAdmins} Admins
                  </span>
                </div>
                <p className={subClass}>
                  {computed.homeroomCount} Homeroom Teacher(s) • Active governance accounts
                </p>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => navigate('teachers')}
                  className="min-h-[38px] px-2 rounded-xl border text-[11px] font-bold"
                  style={actionBtnStyle}
                >
                  {isCyber ? '[FACULTY]' : 'Directory'}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    navigateAndScrollTo({
                      route: 'settings',
                      disclosureIds: ['settings-credentials'],
                      targetId: 'settings-credentials',
                    })
                  }
                  className="min-h-[38px] px-2 rounded-xl border text-[11px] font-bold inline-flex items-center justify-center gap-1"
                  style={actionBtnStyle}
                >
                  <UserPlus className="w-3.5 h-3.5 shrink-0" />
                  <span>{isCyber ? '+ADMIN' : 'Create Admin'}</span>
                </button>
              </div>
            </article>

            {/* Widget 10: Today's Campus Attendance Monitor */}
            <article className="rounded-2xl border p-4 flex flex-col justify-between gap-3" style={cardStyle}>
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <h3 className={titleClass}>
                    {isCyber ? '[NODE_10: ATTEND_LIVE]' : "Today's Campus Attendance"}
                  </h3>
                  <Activity className={`w-4 h-4 shrink-0 ${badgeIconColor}`} />
                </div>
                <div className={valueClass}>
                  {computed.attendancePct !== null ? `${computed.attendancePct}%` : '—'}
                </div>
                <p className={subClass}>
                  Present: <strong className="text-emerald-300">{computed.presentToday}</strong> •
                  Late: <strong className="text-amber-300">{computed.lateToday}</strong> •
                  Absent: <strong className="text-rose-300">{computed.absentToday}</strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigate('attendance')}
                className="min-h-[38px] w-full rounded-xl border text-[11px] font-bold inline-flex items-center justify-center gap-1.5"
                style={actionBtnStyle}
              >
                <Activity className="w-3.5 h-3.5" />
                <span>{isCyber ? '[OPEN_ATTEND_LOG]' : 'Open Attendance'}</span>
              </button>
            </article>

            {/* Widget 11: Semester Marks & Academic Average */}
            <article className="rounded-2xl border p-4 flex flex-col justify-between gap-3" style={cardStyle}>
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <h3 className={titleClass}>
                    {isCyber ? '[NODE_11: MARKS_ENGINE]' : 'Semester Marks & Average'}
                  </h3>
                  <BarChart3 className={`w-4 h-4 shrink-0 ${badgeIconColor}`} />
                </div>
                <div className={valueClass}>
                  {computed.markAvg !== null ? `${computed.markAvg.toFixed(1)}%` : '—'}
                </div>
                <p className={subClass}>
                  {settings.activeSemester} • Pass rate:{' '}
                  <strong className="text-emerald-300">
                    {computed.passRate !== null ? `${computed.passRate}%` : '—'}
                  </strong>{' '}
                  • {computed.markCount} scores
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigate('marks')}
                className="min-h-[38px] w-full rounded-xl border text-[11px] font-bold inline-flex items-center justify-center gap-1.5"
                style={actionBtnStyle}
              >
                <BookOpenCheck className="w-3.5 h-3.5" />
                <span>{isCyber ? '[OPEN_MARKS_DB]' : 'Marks & Grades'}</span>
              </button>
            </article>

            {/* Widget 12: Top 5 Honor Roll Leaderboard */}
            <article className="rounded-2xl border p-4 flex flex-col justify-between gap-2.5 sm:col-span-2" style={cardStyle}>
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <h3 className={titleClass}>
                    {isCyber ? '[NODE_12: TOP_5_RANKINGS]' : 'Top 5 Imperial Honor Roll'}
                  </h3>
                  <Award className={`w-4 h-4 shrink-0 ${badgeIconColor}`} />
                </div>
                {computed.topFive.length === 0 ? (
                  <p className={subClass}>
                    No {settings.activeSemester} marks recorded yet for {settings.academicYear} E.C.
                  </p>
                ) : (
                  <div className="divide-y divide-white/10">
                    {computed.topFive.map((row) => (
                      <button
                        key={row.student.id}
                        type="button"
                        onClick={() =>
                          navigateAndScrollTo({
                            route: 'students',
                            folderId: row.student.folderId,
                          })
                        }
                        className="w-full py-1.5 flex items-center justify-between gap-2 text-left hover:bg-white/5 rounded px-1 -mx-1"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="px-1.5 py-0.5 rounded text-[10px] font-bold tabular-data shrink-0"
                            style={actionBtnStyle}
                          >
                            {formatOrdinalRank(row.rank)}
                          </span>
                          <span className="text-xs font-semibold text-white truncate">
                            {row.student.fullName}
                          </span>
                          <span className="text-[10px] text-slate-400 shrink-0">
                            G{row.student.grade}
                            {row.student.section}
                          </span>
                        </div>
                        <span className="text-xs font-bold tabular-data text-emerald-300 shrink-0">
                          {row.average.toFixed(1)}%
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </article>

            {/* Widget 13: Curriculum & Unstaffed Subject Alerts */}
            <article className="rounded-2xl border p-4 flex flex-col justify-between gap-3" style={cardStyle}>
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <h3 className={titleClass}>
                    {isCyber ? '[NODE_13: SUBJECT_SLOTS]' : 'Curriculum & Subject Alerts'}
                  </h3>
                  <BookOpen className={`w-4 h-4 shrink-0 ${computed.unstaffedSlots > 0 ? 'text-amber-300' : badgeIconColor}`} />
                </div>
                <div className={valueClass}>
                  {computed.activeSubjectsCount}{' '}
                  <span className="text-xs font-semibold text-slate-300">Subjects</span>
                </div>
                <p className={subClass}>
                  Unstaffed slots:{' '}
                  <strong className={computed.unstaffedSlots > 0 ? 'text-amber-300' : 'text-emerald-300'}>
                    {computed.unstaffedSlots}
                  </strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigate('subjects')}
                className="min-h-[38px] w-full rounded-xl border text-[11px] font-bold inline-flex items-center justify-center gap-1.5"
                style={actionBtnStyle}
              >
                <BookOpen className="w-3.5 h-3.5" />
                <span>{isCyber ? '[OPEN_CURRICULUM]' : 'Manage Subjects'}</span>
              </button>
            </article>

            {/* Widget 14: Master Timetable & Period Coverage */}
            <article className="rounded-2xl border p-4 flex flex-col justify-between gap-3" style={cardStyle}>
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <h3 className={titleClass}>
                    {isCyber ? '[NODE_14: SCHEDULE_GRID]' : 'Master Timetable Coverage'}
                  </h3>
                  <CalendarClock className={`w-4 h-4 shrink-0 ${badgeIconColor}`} />
                </div>
                <div className={valueClass}>
                  {computed.timetablePeriods}{' '}
                  <span className="text-xs font-semibold text-slate-300">Periods</span>
                </div>
                <p className={subClass}>
                  Mon–Fri •{' '}
                  <strong className={computed.timetableClashes === 0 ? 'text-emerald-300' : 'text-rose-300'}>
                    {computed.timetableClashes === 0
                      ? 'Conflict-Free ✓'
                      : `${computed.timetableClashes} clash(es)`}
                  </strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigate('timetable')}
                className="min-h-[38px] w-full rounded-xl border text-[11px] font-bold inline-flex items-center justify-center gap-1.5"
                style={actionBtnStyle}
              >
                <CalendarClock className="w-3.5 h-3.5" />
                <span>{isCyber ? '[OPEN_SCHEDULER]' : 'Open Timetable'}</span>
              </button>
            </article>

            {/* Widget 15: Official Two-Sided ID Card & QR Registry */}
            <article className="rounded-2xl border p-4 flex flex-col justify-between gap-3 sm:col-span-2 lg:col-span-1" style={cardStyle}>
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <h3 className={titleClass}>
                    {isCyber ? '[CRYPTO_ID: QR_TOKEN_POOL]' : 'Sovereign Seal Registry'}
                  </h3>
                  <QrCode className={`w-4 h-4 shrink-0 ${badgeIconColor}`} />
                </div>
                <div className={valueClass}>
                  {computed.activeIdsTotal}{' '}
                  <span className="text-xs font-semibold text-slate-300">QR IDs</span>
                </div>
                <p className={subClass}>
                  {computed.activeStudentIds} Student • {computed.activeTeacherIds} Staff • R2 PDF ready
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigate('print')}
                className="min-h-[38px] w-full rounded-xl border text-[11px] font-bold inline-flex items-center justify-center gap-1.5"
                style={actionBtnStyle}
              >
                <QrCode className="w-3.5 h-3.5" />
                <span>{isCyber ? '[ISSUE_QR_CARDS]' : 'Print & Manage IDs'}</span>
              </button>
            </article>
          </>
        )}

        {/* SECTION 3: BOT & COMMS (Widgets 16-18) */}
        {showSection('comms') && (
          <>
            {/* Widget 16: @BiftuBariSchoolBot Telegram Command Status */}
            <article className="rounded-2xl border p-4 flex flex-col justify-between gap-3" style={cardStyle}>
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <h3 className={titleClass}>
                    {isCyber ? '[BOT_DAEMON: @BiftuBariSchoolBot]' : 'Telegram Command Bot'}
                  </h3>
                  <Bot className={`w-4 h-4 shrink-0 ${badgeIconColor}`} />
                </div>
                <div className={valueClass} style={{color: isCyber ? '#00FF88' : '#FFFFFF'}}>
                  {settings.telegramGuideVideoFileId ? 'Video Live' : 'Online Bot'}
                </div>
                <p className={subClass}>
                  /guide tutorial:{' '}
                  <strong className={settings.telegramGuideVideoFileId ? 'text-emerald-300' : 'text-amber-300'}>
                    {settings.telegramGuideVideoFileId ? 'Configured' : 'Not uploaded'}
                  </strong>{' '}
                  • {computed.configuredCardsCount} card banner(s)
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  navigateAndScrollTo({
                    route: 'settings',
                    disclosureIds: ['settings-online-enrollment'],
                    targetId: 'settings-online-enrollment',
                  })
                }
                className="min-h-[38px] w-full rounded-xl border text-[11px] font-bold inline-flex items-center justify-center gap-1.5"
                style={actionBtnStyle}
              >
                <Bot className="w-3.5 h-3.5" />
                <span>{isCyber ? '[BOT_CONTROL]' : 'Bot Control Card'}</span>
              </button>
            </article>

            {/* Widget 17: Announcements & Multi-Channel Broadcast Hub */}
            <article className="rounded-2xl border p-4 flex flex-col justify-between gap-3" style={cardStyle}>
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <h3 className={titleClass}>
                    {isCyber ? '[BROADCAST: MULTI_CH]' : 'Royal Decree Broadcast'}
                  </h3>
                  <Megaphone className={`w-4 h-4 shrink-0 ${badgeIconColor}`} />
                </div>
                <div className={valueClass}>{isCyber ? '4 CHANNELS' : '4-Channel Hub'}</div>
                <p className={subClass}>
                  Reach Telegram Bot inboxes, In-App Portal, WhatsApp, and SMS simultaneously.
                </p>
              </div>
              <button
                type="button"
                onClick={onOpenAnnouncements}
                className="min-h-[38px] w-full rounded-xl border text-[11px] font-bold inline-flex items-center justify-center gap-1.5"
                style={actionBtnStyle}
              >
                <Megaphone className="w-3.5 h-3.5" />
                <span>{isCyber ? '[EXEC_BROADCAST]' : 'Launch Broadcast'}</span>
              </button>
            </article>

            {/* Widget 18: Digital Learning Hub Activity */}
            <article className="rounded-2xl border p-4 flex flex-col justify-between gap-3" style={cardStyle}>
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <h3 className={titleClass}>
                    {isCyber ? '[NODE_18: STUDY_PAYLOADS]' : 'Digital Learning Hub'}
                  </h3>
                  <FileText className={`w-4 h-4 shrink-0 ${badgeIconColor}`} />
                </div>
                <div className={valueClass}>
                  {materialsLoaded ? `${materials.length} Items` : isOnline ? 'Standby' : 'Offline'}
                </div>
                <p className={subClass}>
                  Notes: <strong className="text-white">{computed.notesCount}</strong> • Worksheets:{' '}
                  <strong className="text-white">{computed.worksheetCount}</strong> • Tasks:{' '}
                  <strong className="text-white">{computed.assignmentCount}</strong>
                </p>
              </div>
              <button
                type="button"
                onClick={onOpenLearningHub}
                className="min-h-[38px] w-full rounded-xl border text-[11px] font-bold inline-flex items-center justify-center gap-1.5"
                style={actionBtnStyle}
              >
                <FileText className="w-3.5 h-3.5" />
                <span>{isCyber ? '[OPEN_LEARNING_HUB]' : 'Open Learning Hub'}</span>
              </button>
            </article>
          </>
        )}

        {/* SECTION 4: CLOUD & TOOLS (Widgets 19-20) */}
        {showSection('cloud') && (
          <>
            {/* Widget 19: Cloudflare D1 & IndexedDB Sync Engine */}
            <article className="rounded-2xl border p-4 flex flex-col justify-between gap-3 sm:col-span-2" style={cardStyle}>
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <h3 className={titleClass}>
                    {isCyber ? '[SYNC_ENGINE: D1_IDB_BRIDGE]' : 'Cloudflare D1 & Local Vault Sync'}
                  </h3>
                  <Cloud className={`w-4 h-4 shrink-0 ${isOnline ? 'text-emerald-400' : 'text-amber-300'}`} />
                </div>
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <span className={valueClass}>
                    {!isOnline
                      ? 'Offline Local'
                      : isSyncing || isUploading
                        ? 'Syncing...'
                        : pendingSyncCount > 0
                          ? `${pendingSyncCount} Outbox`
                          : 'Synced ✓'}
                  </span>
                  <span className={subClass}>Last synced: {lastSyncLabel}</span>
                </div>
                <p className={subClass}>
                  Pending outbox records: <strong className="text-white">{pendingSyncCount}</strong>{' '}
                  • Encrypted local IndexedDB mirror active.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={isSyncing || !isOnline}
                  onClick={() => void triggerSync()}
                  className="min-h-[38px] flex-1 px-3 rounded-xl border text-[11px] font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                  style={actionBtnStyle}
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                  <span>{isCyber ? '[SYNC_NOW]' : 'Sync Now'}</span>
                </button>
                <button
                  type="button"
                  disabled={isUploading || !isOnline}
                  onClick={() => void uploadAllLocalDataToCloud()}
                  className="min-h-[38px] flex-1 px-3 rounded-xl border text-[11px] font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                  style={actionBtnStyle}
                >
                  <CloudUpload className="w-3.5 h-3.5" />
                  <span>{isCyber ? '[PUSH_ALL_D1]' : 'Upload All to Cloud'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => navigate('database')}
                  className="min-h-[38px] px-3 rounded-xl border text-[11px] font-bold inline-flex items-center justify-center gap-1.5"
                  style={actionBtnStyle}
                >
                  <Database className="w-3.5 h-3.5" />
                  <span>{isCyber ? '[DB]' : 'Archives'}</span>
                </button>
              </div>
            </article>

            {/* Widget 20: Dual Ethiopian Calendar, Holidays & Recycle Bin Guard */}
            <article className="rounded-2xl border p-4 flex flex-col justify-between gap-3 sm:col-span-2" style={cardStyle}>
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <h3 className={titleClass}>
                    {isCyber ? '[SYS_GUARD: CAL_RECYCLE_COPILOT]' : 'Calendar, Recycle Bin & Co-Pilot'}
                  </h3>
                  <CalendarDays className={`w-4 h-4 shrink-0 ${badgeIconColor}`} />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  <div className="rounded-xl border p-2.5" style={{borderColor: 'rgba(148,163,184,0.22)'}}>
                    <div className="text-[10px] uppercase text-slate-400">Next Holiday</div>
                    <div className="font-bold text-white truncate">
                      {computed.nextHoliday?.title || 'None scheduled'}
                    </div>
                    {computed.nextHoliday && (
                      <div className="text-[11px] text-amber-300 tabular-data">
                        {computed.nextHoliday.ecLabel} •{' '}
                        {computed.nextHolidayDays === 0
                          ? 'Today'
                          : `${computed.nextHolidayDays}d away`}
                      </div>
                    )}
                  </div>
                  <div className="rounded-xl border p-2.5" style={{borderColor: 'rgba(148,163,184,0.22)'}}>
                    <div className="text-[10px] uppercase text-slate-400">7-Day Recycle Bin</div>
                    <div className="font-bold text-white tabular-data flex items-center gap-1.5">
                      <Trash2 className="w-3.5 h-3.5 text-rose-300 shrink-0" />
                      <span>{computed.recycleCount} item(s)</span>
                    </div>
                    <div className="text-[11px] text-slate-300">Auto-purges after 7 days</div>
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => navigate('recycle-bin')}
                  className="min-h-[38px] flex-1 px-3 rounded-xl border text-[11px] font-bold inline-flex items-center justify-center gap-1.5"
                  style={actionBtnStyle}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{isCyber ? '[RECYCLE_BIN]' : 'Recycle Bin'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => window.dispatchEvent(new CustomEvent(OPEN_ASSISTANT_EVENT))}
                  className="min-h-[38px] flex-1 px-3 rounded-xl border text-[11px] font-bold inline-flex items-center justify-center gap-1.5"
                  style={
                    isCyber
                      ? {
                          backgroundColor: '#00FF88',
                          borderColor: '#00FF88',
                          color: '#020408',
                        }
                      : {
                          backgroundColor: '#F59E0B',
                          borderColor: '#F59E0B',
                          color: '#060A14',
                        }
                  }
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{isCyber ? '[AI_COPILOT]' : 'Strategy Co-Pilot'}</span>
                </button>
              </div>
            </article>
          </>
        )}
      </div>

      {/* Tiny legend footer */}
      <div className={`flex items-center gap-2 text-[11px] opacity-75 ${isCyber ? 'font-mono text-[#22D3EE]' : 'text-slate-400'}`}>
        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
        <span>
          {isCyber
            ? 'LIVE_TELEMETRY: 20_NODES_ACTIVE // MASTER_ADMIN_EXCLUSIVE'
            : 'All 20 command widgets reflect live school records and cloud telemetry exclusively for Master Admin.'}
        </span>
      </div>
    </section>
  );
};
