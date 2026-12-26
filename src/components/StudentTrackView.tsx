import React, {useEffect, useMemo, useState} from 'react';
import {
  Bell,
  BookOpen,
  CalendarDays,
  CheckCircle2,
  ClipboardList,
  Copy,
  Download,
  ExternalLink,
  FileText,
  IdCard,
  Link2,
  Loader2,
  LogOut,
  XCircle,
} from 'lucide-react';
import {SCHOOL_CREST_URL} from '../data/defaults';
import {formatDualDateWithWeekday} from '../utils/ethiopianDate';
import {
  downloadStudentMaterialAttachment,
  markNoticeRead,
  readAcknowledgedNoticeIds,
  readCompletedTaskIds,
  toggleCompletedTaskId,
} from '../services/learningHubService';
import type {
  SectionMaterialCategory,
  SemesterId,
  StudentTrackData,
  StudentTrackSubjectMark,
} from '../types/school';
import {
  buildSanitizedStudentIsoIdPdfBlob,
  renderSanitizedStudentIsoIdFaces,
  savePdfCrossPlatform,
} from '../utils/idCardPdf';
import {
  DEFAULT_CLOUDFLARE_SYNC_URL,
  resolveCloudflareSyncUrl,
  stripTrailingSlash,
} from '../utils/cloudSyncConfig';
import {
  OFFICIAL_TELEGRAM_BOT_HANDLE,
  OFFICIAL_TELEGRAM_BOT_URL,
} from '../utils/telegramLink';
import {OfflineStatusBanner} from './OfflineStatusBanner';

interface StudentTrackViewProps {
  data: StudentTrackData;
  endpointUrl?: string;
  /** Ephemeral in-memory password held only during an open StudentTrackModal session for attachment downloads. Never stored in localStorage. */
  studentPassword?: string;
  /** Optional server-signed session token held strictly in memory. */
  sessionToken?: string;
  onExit: () => void;
  exitLabel?: string;
  isModal?: boolean;
}

const CATEGORY_LABELS: Record<SectionMaterialCategory, string> = {
  SHORT_NOTE: 'Note',
  WORKSHEET: 'Worksheet',
  ASSIGNMENT: 'Assignment',
  ANNOUNCEMENT: 'Notice',
};

/**
 * Locked, read-only Student Self-Tracking view.
 * Strictly exposes ONLY three tabs: "My Marks & Status", "My ID", and "Notes & Tasks".
 * Zero sidebar, search, edits, classmates, rankings, teacher private info,
 * private IDs/contacts, device sessions, or sync controls.
 */
export const StudentTrackView: React.FC<StudentTrackViewProps> = ({
  data,
  endpointUrl = '',
  studentPassword = '',
  sessionToken = '',
  onExit,
  exitLabel = 'Sign Out',
  isModal = false,
}) => {
  const [activeTab, setActiveTab] = useState<'marks' | 'id' | 'hub'>('marks');
  const [selectedYearEc, setSelectedYearEc] = useState<string>(data.academicYear);
  const [semester, setSemester] = useState<SemesterId>(
    data.activeSemester === 'S2' ? 'S2' : 'S1',
  );
  const [expandedSubjectId, setExpandedSubjectId] = useState<string | null>(null);

  // Real ISO ID preview & PDF generation state
  const [idFaces, setIdFaces] = useState<{front: string; back: string} | null>(null);
  const [idPreviewLoading, setIdPreviewLoading] = useState(false);
  const [pdfDownloading, setPdfDownloading] = useState(false);
  const [pdfError, setPdfError] = useState('');

  // Learning Hub local filters & completion state
  const [hubCategory, setHubCategory] = useState<'ALL' | SectionMaterialCategory | 'TODO'>('ALL');
  const [hubSubject, setHubSubject] = useState<string>('ALL');
  const [doneIds, setDoneIds] = useState<Set<string>>(() => readCompletedTaskIds(data.id));
  const [downloadingMatId, setDownloadingMatId] = useState<string | null>(null);
  const [hubError, setHubError] = useState('');

  // Scoped Admin Notices acknowledgment state
  const [readNoticeIds, setReadNoticeIds] = useState<Set<string>>(() =>
    readAcknowledgedNoticeIds(data.id),
  );

  const showDetailedMarks = Boolean(data.showDetailedStudentMarks);
  const dualDate = useMemo(() => formatDualDateWithWeekday(new Date()), []);

  useEffect(() => {
    setDoneIds(readCompletedTaskIds(data.id));
    setReadNoticeIds(readAcknowledgedNoticeIds(data.id));
    setSelectedYearEc(data.academicYear);
  }, [data.id, data.academicYear]);

  // One-time 6-digit Telegram link code (valid 5 minutes; stored strictly in memory)
  const [tgLinkCode, setTgLinkCode] = useState('');
  const [tgLinkExpiresAtMs, setTgLinkExpiresAtMs] = useState(0);
  const [tgLinkRemainingSec, setTgLinkRemainingSec] = useState(0);
  const [tgLinkBusy, setTgLinkBusy] = useState(false);
  const [tgLinkError, setTgLinkError] = useState('');
  const [tgLinkCopied, setTgLinkCopied] = useState<'code' | 'cmd' | null>(null);
  const [tgPromptPassword, setTgPromptPassword] = useState(false);
  const [tgConfirmPwd, setTgConfirmPwd] = useState('');

  useEffect(() => {
    if (!tgLinkCode || tgLinkExpiresAtMs <= 0) {
      setTgLinkRemainingSec(0);
      return;
    }
    const tick = () => {
      const rem = Math.max(0, Math.ceil((tgLinkExpiresAtMs - Date.now()) / 1000));
      setTgLinkRemainingSec(rem);
      if (rem <= 0) {
        setTgLinkCode('');
        setTgLinkExpiresAtMs(0);
      }
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [tgLinkCode, tgLinkExpiresAtMs]);

  const handleGenerateTelegramLinkCode = async (pwdOverride?: string) => {
    setTgLinkError('');
    setTgLinkCopied(null);
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setTgLinkError('Internet connection required to generate a 1-time Telegram link code.');
      return;
    }
    const activePwd = (pwdOverride ?? studentPassword).trim();
    if (!sessionToken && !activePwd) {
      setTgPromptPassword(true);
      return;
    }
    const base = stripTrailingSlash(
      endpointUrl || resolveCloudflareSyncUrl() || DEFAULT_CLOUDFLARE_SYNC_URL,
    );
    if (!base) {
      setTgLinkError('School cloud endpoint is not configured.');
      return;
    }
    setTgLinkBusy(true);
    try {
      const headers: Record<string, string> = {'Content-Type': 'application/json'};
      if (sessionToken) {
        headers['Authorization'] = `Bearer ${sessionToken}`;
      }
      const res = await fetch(`${base}/public/student/telegram-link-code`, {
        method: 'POST',
        headers,
        body: JSON.stringify(
          sessionToken
            ? {studentId: data.id}
            : {studentId: data.id, password: activePwd},
        ),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        code?: string;
        expiresInSec?: number;
        error?: string;
      };
      if (!res.ok || !json.ok || !json.code) {
        setTgLinkError(json.error || 'Could not generate a Telegram link code. Please try again.');
        return;
      }
      const ttlSec = Math.max(60, Number(json.expiresInSec || 300));
      setTgLinkCode(json.code);
      setTgLinkExpiresAtMs(Date.now() + ttlSec * 1000);
      setTgLinkRemainingSec(ttlSec);
      setTgPromptPassword(false);
      setTgConfirmPwd('');
    } catch {
      setTgLinkError('Could not reach the school server. Check your connection and try again.');
    } finally {
      setTgLinkBusy(false);
    }
  };

  const formatCodeTimer = (sec: number) => {
    const mins = Math.floor(sec / 60);
    const rem = sec % 60;
    return `${mins}:${String(rem).padStart(2, '0')}`;
  };

  const handleCopyTgValue = async (kind: 'code' | 'cmd', value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setTgLinkCopied(kind);
      window.setTimeout(() => setTgLinkCopied(null), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const historicalYears = useMemo(
    () =>
      [...(data.yearHistory || [])].sort(
        (a, b) => Number(b.yearEc) - Number(a.yearEc),
      ),
    [data.yearHistory],
  );
  const selectedHistoricalYear = useMemo(
    () =>
      selectedYearEc !== data.academicYear
        ? historicalYears.find((y) => y.yearEc === selectedYearEc) || null
        : null,
    [selectedYearEc, data.academicYear, historicalYears],
  );

  // Render exact official ISO ID front/back when opening My ID tab
  useEffect(() => {
    if (activeTab !== 'id') return;
    let cancelled = false;
    setIdPreviewLoading(true);
    setPdfError('');
    void renderSanitizedStudentIsoIdFaces(data)
      .then((res) => {
        if (!cancelled) setIdFaces({front: res.front, back: res.back});
      })
      .catch(() => {
        if (!cancelled) setPdfError('Could not render ID preview.');
      })
      .finally(() => {
        if (!cancelled) setIdPreviewLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, data]);

  const handleDownloadIdPdf = async () => {
    setPdfDownloading(true);
    setPdfError('');
    try {
      const {blob, filename} = await buildSanitizedStudentIsoIdPdfBlob(data);
      await savePdfCrossPlatform(blob, filename);
    } catch {
      setPdfError('Could not generate ID card PDF. Please try again.');
    } finally {
      setPdfDownloading(false);
    }
  };

  const displayedSubjects = useMemo(() => {
    if (semester === 'S1') return data.s1Subjects;
    if (semester === 'S2') return data.s2Subjects;
    return data.subjects;
  }, [data.s1Subjects, data.s2Subjects, data.subjects, semester]);

  const semesterAvg = useMemo(() => {
    if (semester === 'S1') return data.s1Average;
    if (semester === 'S2') return data.s2Average;
    return data.semesterAverage;
  }, [data.s1Average, data.s2Average, data.semesterAverage, semester]);

  const materials = useMemo(() => data.sectionMaterials || [], [data.sectionMaterials]);

  const hubSubjects = useMemo(() => {
    const map = new Map<string, string>();
    materials.forEach((m) => {
      if (m.subjectId) {
        map.set(m.subjectId, m.subjectName || m.subjectId);
      }
    });
    return Array.from(map.entries());
  }, [materials]);

  const taskMaterials = useMemo(
    () => materials.filter((m) => m.category === 'ASSIGNMENT' || m.category === 'WORKSHEET'),
    [materials],
  );
  const doneTaskCount = useMemo(
    () => taskMaterials.filter((m) => doneIds.has(m.materialId)).length,
    [taskMaterials, doneIds],
  );

  const filteredMaterials = useMemo(() => {
    return materials.filter((m) => {
      if (hubCategory === 'TODO') {
        if (m.category !== 'ASSIGNMENT' && m.category !== 'WORKSHEET') return false;
        if (doneIds.has(m.materialId)) return false;
      } else if (hubCategory !== 'ALL' && m.category !== hubCategory) {
        return false;
      }
      if (hubSubject !== 'ALL' && m.subjectId !== hubSubject) return false;
      return true;
    });
  }, [materials, hubCategory, hubSubject, doneIds]);

  const adminNotices = useMemo(() => data.adminNotices || [], [data.adminNotices]);
  const unreadNotices = useMemo(
    () => adminNotices.filter((n) => !readNoticeIds.has(n.announcementId)),
    [adminNotices, readNoticeIds],
  );

  const handleToggleDone = (materialId: string) => {
    setDoneIds(toggleCompletedTaskId(data.id, materialId));
  };

  const handleMarkNoticeRead = (announcementId: string) => {
    setReadNoticeIds(markNoticeRead(data.id, announcementId));
  };

  const handleDownloadAttachment = async (materialId: string, fileName?: string) => {
    setHubError('');
    if (!endpointUrl || !studentPassword) {
      setHubError('Please reopen tracking with your password while online to download attachments.');
      return;
    }
    setDownloadingMatId(materialId);
    try {
      const res = await downloadStudentMaterialAttachment(
        endpointUrl,
        data.id,
        studentPassword,
        materialId,
        fileName || 'material-attachment',
      );
      if (!res.ok) {
        setHubError(res.error || 'Could not download attachment.');
      }
    } finally {
      setDownloadingMatId(null);
    }
  };

  const renderStatusPill = (sub: StudentTrackSubjectMark) => {
    if (sub.absentSkip) {
      return (
        <span
          className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold shrink-0"
          style={{backgroundColor: 'var(--status-warning-bg)', color: 'var(--status-warning-text)'}}
        >
          Absent
        </span>
      );
    }
    if (sub.passed) {
      return (
        <span
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold shrink-0"
          style={{backgroundColor: 'var(--status-success-bg)', color: 'var(--status-success-text)'}}
        >
          <CheckCircle2 className="w-3 h-3" />
          Passed
        </span>
      );
    }
    return (
      <span
        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold shrink-0"
        style={{backgroundColor: 'var(--status-danger-bg)', color: 'var(--status-danger-text)'}}
      >
        <XCircle className="w-3 h-3" />
        Needs Improvement
      </span>
    );
  };

  const getDetailedRows = (sub: StudentTrackSubjectMark) => {
    if (Array.isArray(sub.components) && sub.components.length > 0) {
      return sub.components;
    }
    const fallback: Array<{label: string; score: number; maxWeight: number}> = [];
    if (typeof sub.continuous === 'number') {
      fallback.push({label: 'Continuous', score: sub.continuous, maxWeight: 40});
    }
    if (typeof sub.midterm === 'number') {
      fallback.push({label: 'Midterm', score: sub.midterm, maxWeight: 20});
    }
    if (typeof sub.finalExam === 'number') {
      fallback.push({label: 'Final Exam', score: sub.finalExam, maxWeight: 40});
    }
    return fallback;
  };

  const cardStatusUpper = String(data.cardStatus || 'Active').toUpperCase();

  return (
    <div
      className={
        isModal
          ? 'w-full space-y-4 overflow-x-clip'
          : 'min-h-[100dvh] w-full flex flex-col overflow-x-clip'
      }
      style={isModal ? undefined : {background: 'var(--app-canvas)'}}
    >
      {/* Top institutional bar — crisp two-line wrapping on 320px–430px phones */}
      <header
        className={
          isModal
            ? 'rounded-2xl border px-3.5 sm:px-4 py-3 flex items-center justify-between gap-2.5'
            : 'sticky top-0 z-20 border-b px-3.5 sm:px-6 py-3 flex items-center justify-between gap-2.5'
        }
        style={{
          backgroundColor: 'var(--surface-card)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <img
            src={data.schoolLogo || SCHOOL_CREST_URL}
            alt="School Crest"
            className="w-9 h-9 sm:w-10 sm:h-10 rounded-full object-cover bg-white border shrink-0"
            style={{borderColor: 'var(--border-subtle)'}}
          />
          <div className="min-w-0 flex-1 leading-tight">
            <h1
              className="text-[13px] sm:text-base font-bold break-words leading-snug"
              style={{color: 'var(--brand-primary)'}}
            >
              {data.schoolName || 'Biftu Bari Secondary School'}
            </h1>
            <p className="text-[11px] sm:text-xs leading-snug" style={{color: 'var(--text-muted)'}}>
              Student Self-Tracking
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onExit}
          className="bb-btn-secondary min-h-[44px] px-3 inline-flex items-center gap-1.5 text-xs font-semibold shrink-0 whitespace-nowrap"
        >
          <LogOut className="w-4 h-4 shrink-0" />
          <span className="hidden xs:inline sm:inline">{exitLabel}</span>
          <span className="xs:hidden sm:hidden">Exit</span>
        </button>
      </header>

      <OfflineStatusBanner compact={isModal} />

      <main
        className={
          isModal
            ? 'w-full space-y-4 pb-6'
            : 'w-full max-w-4xl mx-auto flex-1 px-3.5 sm:px-6 py-4 sm:py-5 space-y-4 sm:space-y-5'
        }
      >
        {/* Personal Student Welcome Hero Banner */}
        <section
          aria-label="Student welcome banner"
          className="relative rounded-2xl overflow-hidden border shadow-md select-none"
          style={{
            borderColor: 'rgba(217, 155, 38, 0.55)',
            background: 'linear-gradient(135deg, #0B2545 0%, #0F315B 62%, #163F73 100%)',
            color: '#FFFFFF',
          }}
        >
          <div
            aria-hidden="true"
            className="h-[3px] w-full"
            style={{
              background: 'linear-gradient(90deg, #D99B26 0%, #FDE68A 50%, #D99B26 100%)',
            }}
          />

          <div className="px-4 sm:px-6 py-4 sm:py-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start sm:items-center gap-3.5 min-w-0">
              <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-full p-[2.5px] bg-[#D99B26] shrink-0 shadow-md">
                <img
                  src={data.schoolLogo || SCHOOL_CREST_URL}
                  alt="School Crest"
                  className="w-full h-full rounded-full object-cover bg-white"
                />
              </div>

              <div className="min-w-0 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold tracking-wide tabular-data bg-[#D99B26] text-[#0B2545]">
                    {data.id}
                  </span>
                  <span
                    className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold border"
                    style={
                      data.registrationStatus === 'Active' ||
                      data.registrationStatus === 'Promoted'
                        ? {
                            backgroundColor: 'rgba(16, 185, 129, 0.16)',
                            color: '#A7F3D0',
                            borderColor: 'rgba(16, 185, 129, 0.45)',
                          }
                        : {
                            backgroundColor: 'rgba(245, 158, 11, 0.18)',
                            color: '#FDE68A',
                            borderColor: 'rgba(245, 158, 11, 0.5)',
                          }
                    }
                  >
                    {data.registrationStatus}
                  </span>
                </div>

                <h2 className="text-lg sm:text-2xl font-bold tracking-tight text-white break-words leading-snug">
                  Welcome back, {data.fullName}
                </h2>

                <p className="text-xs sm:text-sm text-blue-100/95 font-medium break-words">
                  Grade {data.grade} • {data.stream} • Section {data.section}
                  {data.rollNumber ? ` • Roll #${data.rollNumber}` : ''}
                </p>

                <p className="inline-flex items-center gap-1.5 text-xs text-[#FDE68A]/95 tabular-data break-words">
                  <CalendarDays className="w-3.5 h-3.5 shrink-0 text-[#FDE68A]" aria-hidden="true" />
                  <span>{dualDate.dualDate}</span>
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Scoped Admin Notices Banner */}
        {unreadNotices.length > 0 && (
          <section className="space-y-2" aria-label="Admin Notices">
            {unreadNotices.slice(0, 3).map((notice) => (
              <div
                key={notice.announcementId}
                className="rounded-2xl border p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                style={{
                  backgroundColor:
                    notice.priority === 'URGENT'
                      ? 'var(--status-danger-bg)'
                      : 'var(--brand-soft)',
                  borderColor:
                    notice.priority === 'URGENT'
                      ? 'var(--status-danger-border)'
                      : 'var(--brand-primary)',
                }}
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-1.5 text-xs font-bold">
                    <Bell
                      className="w-3.5 h-3.5 shrink-0"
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
                  onClick={() => handleMarkNoticeRead(notice.announcementId)}
                  className="bb-btn-secondary min-h-[40px] px-3 text-xs font-semibold shrink-0 self-start sm:self-center"
                >
                  Mark Read
                </button>
              </div>
            ))}
          </section>
        )}

        {/* Locked 3-Tab Navigation */}
        <div
          role="tablist"
          aria-label="Student Tracking Tabs"
          className="grid grid-cols-3 gap-1.5 p-1 rounded-2xl border"
          style={{
            backgroundColor: 'var(--surface-card)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          {[
            {id: 'marks' as const, label: 'Marks', fullLabel: 'My Marks & Status', icon: BookOpen},
            {id: 'id' as const, label: 'My ID', fullLabel: 'My ID', icon: IdCard},
            {id: 'hub' as const, label: 'Notes', fullLabel: 'Notes & Tasks', icon: ClipboardList},
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className="min-h-[44px] rounded-xl px-2 sm:px-3 flex items-center justify-center gap-1.5 text-[11px] sm:text-sm font-semibold transition-colors"
                style={
                  active
                    ? {backgroundColor: 'var(--brand-primary)', color: '#FFFFFF'}
                    : {color: 'var(--text-secondary)'}
                }
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="sm:hidden truncate">{tab.label}</span>
                <span className="hidden sm:inline truncate">{tab.fullLabel}</span>
              </button>
            );
          })}
        </div>

        {/* Tab 1: My Marks & Status */}
        {activeTab === 'marks' && (
          <section className="space-y-4" role="tabpanel" aria-label="My Marks and Status">
            {historicalYears.length > 0 && (
              <div className="bb-card rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs">
                  <div className="font-bold">Academic Year Record</div>
                  <div style={{color: 'var(--text-muted)'}}>
                    Switch between active {data.academicYear} E.C. and promoted historical years
                  </div>
                </div>
                <select
                  value={selectedYearEc}
                  onChange={(e) => setSelectedYearEc(e.target.value)}
                  aria-label="Select Academic Year"
                  className="bb-input text-xs tabular-data min-w-[170px]"
                >
                  <option value={data.academicYear}>
                    {data.academicYear} E.C. · Grade {data.grade} (Active)
                  </option>
                  {historicalYears.map((yh) => (
                    <option key={yh.yearEc} value={yh.yearEc}>
                      {yh.yearEc} E.C. · Grade {yh.grade} ({yh.decision})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {selectedHistoricalYear ? (
              <div className="space-y-4">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3">
                  <div className="bb-card rounded-2xl p-3.5">
                    <span className="text-[11px] font-semibold uppercase tracking-wide" style={{color: 'var(--text-muted)'}}>
                      Grade &amp; Section
                    </span>
                    <div className="text-sm font-bold mt-1">
                      Grade {selectedHistoricalYear.grade} · {selectedHistoricalYear.section}
                    </div>
                    <div className="text-[11px]" style={{color: 'var(--text-muted)'}}>
                      {selectedHistoricalYear.stream}
                    </div>
                  </div>
                  <div className="bb-card rounded-2xl p-3.5">
                    <span className="text-[11px] font-semibold uppercase tracking-wide" style={{color: 'var(--text-muted)'}}>
                      Sem 1 / Sem 2
                    </span>
                    <div className="text-sm font-bold tabular-data mt-1" style={{color: 'var(--brand-primary)'}}>
                      {selectedHistoricalYear.s1Average.toFixed(1)}% / {selectedHistoricalYear.s2Average.toFixed(1)}%
                    </div>
                  </div>
                  <div className="bb-card rounded-2xl p-3.5">
                    <span className="text-[11px] font-semibold uppercase tracking-wide" style={{color: 'var(--text-muted)'}}>
                      Yearly Avg
                    </span>
                    <div className="text-xl font-bold tabular-data mt-1">
                      {selectedHistoricalYear.yearlyAverage.toFixed(1)}%
                    </div>
                  </div>
                  <div className="bb-card rounded-2xl p-3.5">
                    <span className="text-[11px] font-semibold uppercase tracking-wide" style={{color: 'var(--text-muted)'}}>
                      Final Decision
                    </span>
                    <div
                      className="text-sm font-bold mt-1"
                      style={{
                        color:
                          selectedHistoricalYear.decision === 'Repeating'
                            ? 'var(--status-danger-text)'
                            : 'var(--status-success-text)',
                      }}
                    >
                      {selectedHistoricalYear.decision}
                    </div>
                  </div>
                </div>

                <div className="bb-card rounded-2xl overflow-hidden">
                  <div
                    className="px-4 py-3 border-b flex items-center justify-between gap-2"
                    style={{borderColor: 'var(--border-subtle)'}}
                  >
                    <h3 className="text-sm font-bold">
                      Locked Historical Subjects ({selectedHistoricalYear.yearEc} E.C.)
                    </h3>
                    {selectedHistoricalYear.attendanceTotal !== undefined && (
                      <span className="text-xs tabular-data" style={{color: 'var(--text-muted)'}}>
                        Attendance: {selectedHistoricalYear.attendancePresent ?? 0} / {selectedHistoricalYear.attendanceTotal}
                      </span>
                    )}
                  </div>
                  {selectedHistoricalYear.subjects.length === 0 ? (
                    <div className="p-6 text-center text-xs" style={{color: 'var(--text-muted)'}}>
                      Summary average recorded ({selectedHistoricalYear.yearlyAverage.toFixed(1)}%); per-subject archive breakdown unavailable.
                    </div>
                  ) : (
                    <div className="divide-y" style={{borderColor: 'var(--border-subtle)'}}>
                      {selectedHistoricalYear.subjects.map((sub) => (
                        <div key={sub.subjectId} className="p-4 flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <div className="font-bold text-sm">{sub.subjectName}</div>
                            {(sub.s1Total !== undefined && sub.s1Total !== null) ||
                            (sub.s2Total !== undefined && sub.s2Total !== null) ? (
                              <div className="text-[11px] tabular-data" style={{color: 'var(--text-muted)'}}>
                                S1: {typeof sub.s1Total === 'number' ? sub.s1Total.toFixed(1) : '—'} · S2: {typeof sub.s2Total === 'number' ? sub.s2Total.toFixed(1) : '—'}
                              </div>
                            ) : null}
                          </div>
                          <div className="text-base font-bold tabular-data" style={{color: 'var(--brand-primary)'}}>
                            {sub.yearlyTotal.toFixed(1)}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3">
                  <div className="bb-card rounded-2xl p-3 flex flex-col justify-between gap-2 col-span-2 sm:col-span-1">
                    <span
                      className="text-[11px] font-semibold uppercase tracking-wide"
                      style={{color: 'var(--text-muted)'}}
                    >
                      Semester
                    </span>
                    <div className="grid grid-cols-2 gap-1.5">
                      {(['S1', 'S2'] as SemesterId[]).map((sem) => (
                        <button
                          key={sem}
                          type="button"
                          onClick={() => setSemester(sem)}
                          className="min-h-[40px] rounded-xl text-xs font-bold border transition-colors"
                          style={
                            semester === sem
                              ? {
                                  backgroundColor: 'var(--brand-soft)',
                                  color: 'var(--brand-primary)',
                                  borderColor: 'var(--brand-primary)',
                                }
                              : {
                                  backgroundColor: 'var(--surface-elevated)',
                                  color: 'var(--text-secondary)',
                                  borderColor: 'var(--border-subtle)',
                                }
                          }
                        >
                          {sem === 'S1' ? 'Sem 1' : 'Sem 2'}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="bb-card rounded-2xl p-3.5">
                    <span
                      className="text-[11px] font-semibold uppercase tracking-wide"
                      style={{color: 'var(--text-muted)'}}
                    >
                      {semester === 'S1' ? 'Sem 1 Avg' : 'Sem 2 Avg'}
                    </span>
                    <div
                      className="text-xl sm:text-2xl font-bold tabular-data mt-1"
                      style={{color: 'var(--brand-primary)'}}
                    >
                      {displayedSubjects.length > 0 ? `${semesterAvg.toFixed(1)}%` : '—'}
                    </div>
                  </div>

                  <div className="bb-card rounded-2xl p-3.5">
                    <span
                      className="text-[11px] font-semibold uppercase tracking-wide"
                      style={{color: 'var(--text-muted)'}}
                    >
                      Yearly Avg
                    </span>
                    <div className="text-xl sm:text-2xl font-bold tabular-data mt-1">
                      {data.s1Subjects.length > 0 || data.s2Subjects.length > 0
                        ? `${data.yearlyAverage.toFixed(1)}%`
                        : '—'}
                    </div>
                  </div>

                  <div className="bb-card rounded-2xl p-3.5 col-span-2 sm:col-span-1">
                    <span
                      className="text-[11px] font-semibold uppercase tracking-wide"
                      style={{color: 'var(--text-muted)'}}
                    >
                      Status
                    </span>
                    <div
                      className="text-sm font-bold mt-2"
                      style={{
                        color:
                          data.promotionStatus === 'Passing'
                            ? 'var(--status-success-text)'
                            : data.promotionStatus === 'Needs Improvement'
                              ? 'var(--status-danger-text)'
                              : 'var(--text-secondary)',
                      }}
                    >
                      {data.promotionStatus || 'Pending'}
                    </div>
                  </div>
                </div>

                <div className="bb-card rounded-2xl overflow-hidden">
                  <div
                    className="px-4 py-3 border-b flex items-center justify-between gap-2"
                    style={{borderColor: 'var(--border-subtle)'}}
                  >
                    <h3 className="text-sm font-bold">
                      Subject Results ({semester === 'S1' ? 'Semester 1' : 'Semester 2'})
                    </h3>
                    <span className="text-xs tabular-data" style={{color: 'var(--text-muted)'}}>
                      Pass: {data.passMark}%
                    </span>
                  </div>

                  {displayedSubjects.length === 0 ? (
                    <div className="p-8 text-center text-sm" style={{color: 'var(--text-muted)'}}>
                      No marks have been recorded for {semester === 'S1' ? 'Semester 1' : 'Semester 2'} yet.
                    </div>
                  ) : (
                    <div className="divide-y" style={{borderColor: 'var(--border-subtle)'}}>
                      {displayedSubjects.map((sub) => {
                        const details = showDetailedMarks ? getDetailedRows(sub) : [];
                        const isExpanded = showDetailedMarks && (expandedSubjectId === sub.subjectId || details.length > 0);
                        return (
                          <div key={sub.subjectId} className="p-4 space-y-2.5">
                            <div className="flex items-center justify-between gap-3">
                              <div className="min-w-0 flex-1">
                                <div className="font-bold text-sm break-words">{sub.subjectName}</div>
                                <div className="text-[11px] tabular-data" style={{color: 'var(--text-muted)'}}>
                                  {sub.subjectCode} · Pass {sub.passThreshold}%
                                </div>
                              </div>
                              <div className="flex items-center gap-2.5 shrink-0">
                                <div className="text-right">
                                  <div className="text-[10px] uppercase tracking-wide" style={{color: 'var(--text-muted)'}}>
                                    Total
                                  </div>
                                  <div
                                    className="text-base font-bold tabular-data leading-tight"
                                    style={{color: 'var(--brand-primary)'}}
                                  >
                                    {sub.absentSkip ? '—' : sub.total}
                                  </div>
                                </div>
                                {renderStatusPill(sub)}
                              </div>
                            </div>

                            {/* Strictly gated on Admin toggle: never render component scores when OFF */}
                            {showDetailedMarks && !sub.absentSkip && details.length > 0 && (
                              <div className="space-y-1.5 pt-1">
                                {isExpanded ? (
                                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                                    {details.map((comp, idx) => (
                                      <div
                                        key={`${comp.label}-${idx}`}
                                        className="rounded-xl px-3 py-2 border flex items-center justify-between gap-2 text-xs"
                                        style={{
                                          backgroundColor: 'var(--surface-elevated)',
                                          borderColor: 'var(--border-subtle)',
                                        }}
                                      >
                                        <span className="truncate" style={{color: 'var(--text-secondary)'}}>
                                          {comp.label}
                                        </span>
                                        <span className="font-bold tabular-data shrink-0">
                                          {comp.score} / {comp.maxWeight}
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setExpandedSubjectId(sub.subjectId)}
                                    className="text-xs font-semibold underline"
                                    style={{color: 'var(--brand-primary)'}}
                                  >
                                    Show assessment breakdown
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </>
            )}
          </section>
        )}

        {/* Tab 2: My ID (Real ISO/IEC 7810 ID-1 85.60mm x 53.98mm front & back + one-tap PDF) */}
        {activeTab === 'id' && (
          <section className="space-y-4" role="tabpanel" aria-label="My ID">
            <div className="bb-card rounded-2xl p-4 sm:p-6 flex flex-col items-center gap-4">
              {idPreviewLoading ? (
                <div className="py-12 flex flex-col items-center gap-2 text-xs" style={{color: 'var(--text-muted)'}}>
                  <Loader2 className="w-6 h-6 animate-spin" style={{color: 'var(--brand-primary)'}} />
                  <span>Rendering official ID card...</span>
                </div>
              ) : idFaces ? (
                <div className="w-full grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-center" style={{color: 'var(--text-muted)'}}>
                      Front Side (85.60mm × 53.98mm)
                    </div>
                    <img
                      src={idFaces.front}
                      alt={`${data.fullName} ID Card Front`}
                      className="w-full max-w-[420px] mx-auto rounded-2xl border shadow-md bg-white"
                      style={{borderColor: 'var(--border-subtle)', aspectRatio: '85.6 / 53.98'}}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-center" style={{color: 'var(--text-muted)'}}>
                      Back Side (85.60mm × 53.98mm)
                    </div>
                    <img
                      src={idFaces.back}
                      alt={`${data.fullName} ID Card Back`}
                      className="w-full max-w-[420px] mx-auto rounded-2xl border shadow-md bg-white"
                      style={{borderColor: 'var(--border-subtle)', aspectRatio: '85.6 / 53.98'}}
                    />
                  </div>
                </div>
              ) : null}

              {pdfError && (
                <p className="text-xs font-medium text-center" style={{color: 'var(--status-danger-text)'}}>
                  {pdfError}
                </p>
              )}

              <button
                type="button"
                onClick={() => void handleDownloadIdPdf()}
                disabled={pdfDownloading}
                className="w-full sm:w-auto min-h-[46px] px-6 rounded-xl text-sm font-bold text-white inline-flex items-center justify-center gap-2 transition-opacity disabled:opacity-70"
                style={{backgroundColor: '#0B2545'}}
              >
                {pdfDownloading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Generating PDF...</span>
                  </>
                ) : (
                  <>
                    <Download className="w-4 h-4" />
                    <span>Download ID Card (PDF)</span>
                  </>
                )}
              </button>

              <dl
                className="w-full max-w-md divide-y text-xs sm:text-sm"
                style={{borderColor: 'var(--border-subtle)'}}
              >
                <div className="flex items-center justify-between py-2.5 gap-3">
                  <dt style={{color: 'var(--text-muted)'}}>Student ID</dt>
                  <dd className="font-semibold tabular-data">{data.id}</dd>
                </div>
                <div className="flex items-center justify-between py-2.5 gap-3">
                  <dt style={{color: 'var(--text-muted)'}}>Class / Stream</dt>
                  <dd className="font-semibold">
                    Grade {data.grade}
                    {data.section} · {data.stream}
                  </dd>
                </div>
                <div className="flex items-center justify-between py-2.5 gap-3">
                  <dt style={{color: 'var(--text-muted)'}}>Card Status</dt>
                  <dd className="font-bold">{cardStatusUpper}</dd>
                </div>
                <div className="flex items-center justify-between py-2.5 gap-3">
                  <dt style={{color: 'var(--text-muted)'}}>Academic Year</dt>
                  <dd className="font-semibold tabular-data">{data.academicYear} E.C.</dd>
                </div>
              </dl>
            </div>

            {/* One-Time 6-Digit Telegram Companion Bot Link Code */}
            <div className="bb-card rounded-2xl p-4 sm:p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <h2
                    className="text-sm font-bold flex items-center gap-2"
                    style={{color: 'var(--brand-primary)'}}
                  >
                    <Link2 className="w-4 h-4 shrink-0" />
                    <span>Link Telegram Bot ({OFFICIAL_TELEGRAM_BOT_HANDLE})</span>
                  </h2>
                  <p className="text-xs" style={{color: 'var(--text-secondary)'}}>
                    Connect securely using a single-use 6-digit code valid for 5 minutes — no password ever typed in Telegram.
                  </p>
                </div>
                <a
                  href={OFFICIAL_TELEGRAM_BOT_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs font-semibold inline-flex items-center gap-1 hover:underline"
                  style={{color: 'var(--brand-primary)'}}
                >
                  <span>Open Bot</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>

              {tgLinkCode && tgLinkRemainingSec > 0 ? (
                <div
                  className="rounded-xl border p-3.5 space-y-3"
                  style={{
                    backgroundColor: 'var(--brand-soft)',
                    borderColor: 'var(--brand-primary)',
                  }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div
                        className="text-[11px] font-semibold uppercase tracking-wide"
                        style={{color: 'var(--text-muted)'}}
                      >
                        1-Time Code (expires in {formatCodeTimer(tgLinkRemainingSec)})
                      </div>
                      <div
                        className="text-2xl font-extrabold tracking-[0.25em] tabular-data select-all"
                        style={{color: 'var(--brand-primary)'}}
                      >
                        {tgLinkCode}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleCopyTgValue('code', tgLinkCode)}
                        className="bb-btn-secondary min-h-[40px] px-3 inline-flex items-center gap-1.5 text-xs font-semibold"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        <span>{tgLinkCopied === 'code' ? 'Copied' : 'Copy Code'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void handleCopyTgValue('cmd', `/link ${data.id} ${tgLinkCode}`)
                        }
                        className="min-h-[40px] px-3 rounded-xl text-xs font-semibold text-white inline-flex items-center gap-1.5"
                        style={{backgroundColor: '#0B2545'}}
                      >
                        <Copy className="w-3.5 h-3.5" />
                        <span>{tgLinkCopied === 'cmd' ? 'Copied!' : 'Copy /link'}</span>
                      </button>
                    </div>
                  </div>
                  <p className="text-xs leading-snug" style={{color: 'var(--text-secondary)'}}>
                    Send{' '}
                    <code className="font-mono font-bold px-1.5 py-0.5 rounded bg-white/80 text-[#0B2545]">
                      /link {data.id} {tgLinkCode}
                    </code>{' '}
                    to <strong>{OFFICIAL_TELEGRAM_BOT_HANDLE}</strong>. The code expires after one use or 5 minutes.
                  </p>
                </div>
              ) : tgPromptPassword && !sessionToken && !studentPassword ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const pwd = tgConfirmPwd;
                    setTgConfirmPwd('');
                    void handleGenerateTelegramLinkCode(pwd);
                  }}
                  className="flex flex-col sm:flex-row gap-2"
                >
                  <input
                    type="password"
                    required
                    value={tgConfirmPwd}
                    onChange={(e) => setTgConfirmPwd(e.target.value)}
                    placeholder="Confirm portal password to generate code"
                    autoComplete="current-password"
                    className="flex-1 min-h-[44px] px-3 rounded-xl border text-sm bg-white text-slate-900"
                    style={{borderColor: 'var(--border-subtle)'}}
                  />
                  <button
                    type="submit"
                    disabled={tgLinkBusy || !tgConfirmPwd.trim()}
                    className="min-h-[44px] px-4 rounded-xl text-xs sm:text-sm font-bold text-white inline-flex items-center justify-center gap-2 disabled:opacity-60"
                    style={{backgroundColor: '#0B2545'}}
                  >
                    {tgLinkBusy ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Link2 className="w-4 h-4" />
                    )}
                    <span>Generate Code</span>
                  </button>
                </form>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleGenerateTelegramLinkCode()}
                  disabled={tgLinkBusy}
                  className="w-full sm:w-auto min-h-[46px] px-5 rounded-xl text-xs sm:text-sm font-bold text-white inline-flex items-center justify-center gap-2 disabled:opacity-60"
                  style={{backgroundColor: '#0B2545'}}
                >
                  {tgLinkBusy ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Generating 1-Time Code...</span>
                    </>
                  ) : (
                    <>
                      <Link2 className="w-4 h-4" />
                      <span>Generate 1-Time Telegram Link Code</span>
                    </>
                  )}
                </button>
              )}

              {tgLinkError && (
                <p
                  role="alert"
                  className="text-xs font-medium"
                  style={{color: 'var(--status-danger-text)'}}
                >
                  {tgLinkError}
                </p>
              )}
            </div>
          </section>
        )}

        {/* Tab 3: Notes & Tasks (Section Learning Hub) */}
        {activeTab === 'hub' && (
          <section className="space-y-4" role="tabpanel" aria-label="Notes and Tasks">
            <div className="bb-card rounded-2xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold">Section Learning Hub</h3>
                {taskMaterials.length > 0 && (
                  <span
                    className="px-2.5 py-1 rounded-full text-xs font-semibold tabular-data"
                    style={{backgroundColor: 'var(--brand-soft)', color: 'var(--brand-primary)'}}
                  >
                    {doneTaskCount} of {taskMaterials.length} tasks done
                  </span>
                )}
              </div>

              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    {id: 'ALL', label: 'All'},
                    {id: 'TODO', label: 'To-Do'},
                    {id: 'SHORT_NOTE', label: 'Notes'},
                    {id: 'WORKSHEET', label: 'Worksheets'},
                    {id: 'ASSIGNMENT', label: 'Assignments'},
                    {id: 'ANNOUNCEMENT', label: 'Notices'},
                  ] as Array<{id: 'ALL' | 'TODO' | SectionMaterialCategory; label: string}>
                ).map((cat) => {
                  const active = hubCategory === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setHubCategory(cat.id)}
                      className="min-h-[38px] px-3 rounded-xl text-xs font-semibold border transition-colors"
                      style={
                        active
                          ? {
                              backgroundColor: 'var(--brand-primary)',
                              color: '#FFFFFF',
                              borderColor: 'var(--brand-primary)',
                            }
                          : {
                              backgroundColor: 'var(--surface-elevated)',
                              color: 'var(--text-secondary)',
                              borderColor: 'var(--border-subtle)',
                            }
                      }
                    >
                      {cat.label}
                    </button>
                  );
                })}
              </div>

              {hubSubjects.length > 0 && (
                <div>
                  <select
                    value={hubSubject}
                    onChange={(e) => setHubSubject(e.target.value)}
                    className="bb-input w-full sm:w-64 text-xs"
                    aria-label="Filter by subject"
                  >
                    <option value="ALL">All Subjects</option>
                    {hubSubjects.map(([subId, label]) => (
                      <option key={subId} value={subId}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {hubError && (
                <p className="text-xs font-medium" style={{color: 'var(--status-danger-text)'}}>
                  {hubError}
                </p>
              )}
            </div>

            {filteredMaterials.length === 0 ? (
              <div className="bb-card rounded-2xl p-8 text-center text-sm" style={{color: 'var(--text-muted)'}}>
                No learning notes, worksheets, or assignments match this filter yet.
              </div>
            ) : (
              <div className="space-y-3">
                {filteredMaterials.map((item) => {
                  const isTask = item.category === 'ASSIGNMENT' || item.category === 'WORKSHEET';
                  const isDone = doneIds.has(item.materialId);
                  return (
                    <article
                      key={item.materialId}
                      className="bb-card rounded-2xl p-4 space-y-2.5"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className="px-2 py-0.5 rounded-full text-[11px] font-semibold"
                              style={{backgroundColor: 'var(--brand-soft)', color: 'var(--brand-primary)'}}
                            >
                              {CATEGORY_LABELS[item.category] || item.category}
                            </span>
                            {item.subjectName && (
                              <span className="text-[11px] font-medium" style={{color: 'var(--text-muted)'}}>
                                {item.subjectName}
                              </span>
                            )}
                          </div>
                          <h4 className="text-sm font-bold break-words">{item.title}</h4>
                        </div>
                        {item.dueDateEc || item.dueDateGc ? (
                          <span className="text-[11px] tabular-data shrink-0" style={{color: 'var(--text-muted)'}}>
                            Due: {item.dueDateEc || item.dueDateGc}
                          </span>
                        ) : null}
                      </div>

                      {item.bodyText && (
                        <p
                          className="text-xs sm:text-sm whitespace-pre-wrap leading-relaxed"
                          style={{color: 'var(--text-secondary)'}}
                        >
                          {item.bodyText}
                        </p>
                      )}

                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {item.hasAttachment && (
                          <button
                            type="button"
                            disabled={downloadingMatId === item.materialId}
                            onClick={() =>
                              void handleDownloadAttachment(item.materialId, item.attachmentName)
                            }
                            className="bb-btn-secondary min-h-[40px] px-3 inline-flex items-center gap-1.5 text-xs font-semibold"
                          >
                            {downloadingMatId === item.materialId ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <FileText className="w-3.5 h-3.5" />
                            )}
                            <span>{item.attachmentName || 'Download Attachment'}</span>
                          </button>
                        )}
                        {isTask && (
                          <button
                            type="button"
                            onClick={() => handleToggleDone(item.materialId)}
                            className="min-h-[40px] px-3 rounded-xl border inline-flex items-center gap-1.5 text-xs font-semibold transition-colors"
                            style={
                              isDone
                                ? {
                                    backgroundColor: 'var(--status-success-bg)',
                                    color: 'var(--status-success-text)',
                                    borderColor: 'var(--status-success-border)',
                                  }
                                : {
                                    backgroundColor: 'var(--surface-elevated)',
                                    color: 'var(--text-primary)',
                                    borderColor: 'var(--border-subtle)',
                                  }
                            }
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>{isDone ? 'Done ✓' : 'Mark as Done'}</span>
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  );
};
