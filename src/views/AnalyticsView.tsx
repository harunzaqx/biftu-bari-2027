import React, {useEffect, useMemo, useState} from 'react';
import {AlertTriangle, CheckCircle2, Download, FileSpreadsheet, GraduationCap, Loader2, Sparkles, WifiOff} from 'lucide-react';
import * as XLSX from 'xlsx';
import {AdminAiStrategyChat} from '../components/AdminAiStrategyChat';
import {TermReadinessBanner} from '../components/TermReadinessBanner';
import {useSchool} from '../context/SchoolContext';
import {subjectAppliesToFolder} from '../data/subjectPresets';
import type {
  AttendanceRecord,
  ClassFolder,
  MarkRecord,
  SchoolSettings,
  StudentRecord,
  Subject,
  TeacherRecord,
} from '../types/school';
import {
  requestAdminAiAssist,
  type AdminAiLanguage,
} from '../services/adminToolsService';
import {compareStudentsByRollThenName} from '../utils/ethiopianDate';

function sanitizeSpreadsheetFormulaCell(raw: string): string {
  const s = String(raw ?? '');
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
}

function escapeCsvCell(raw: string): string {
  const safe = sanitizeSpreadsheetFormulaCell(raw);
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function ensureArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

export interface AnalyticsViewProps {
  students?: StudentRecord[];
  teachers?: TeacherRecord[];
  subjects?: Subject[];
  classFolders?: ClassFolder[];
  marks?: MarkRecord[];
  attendance?: AttendanceRecord[];
  settings?: SchoolSettings;
  role?: string;
}

export const AnalyticsView: React.FC<AnalyticsViewProps> = ({
  students: propStudents,
  teachers: propTeachers,
  subjects: propSubjects,
  classFolders: propFolders,
  marks: propMarks,
  attendance: propAttendance,
  settings: propSettings,
  role: propRole,
}) => {
  const school = useSchool();
  const snapshot = school?.snapshot ?? ({} as Record<string, unknown>);
  const visibleStudents = Array.isArray(propStudents)
    ? propStudents
    : ensureArray<StudentRecord>(school?.visibleStudents);
  const subjects = Array.isArray(propSubjects)
    ? propSubjects
    : ensureArray<Subject>(snapshot?.subjects);
  const marks = Array.isArray(propMarks)
    ? propMarks
    : ensureArray<MarkRecord>(snapshot?.marks);
  const settings = propSettings ?? school?.settings ?? ({} as SchoolSettings);
  const isAdmin = propRole ? propRole === 'Admin' || propRole === 'MASTER_ADMIN' : school?.isAdmin ?? true;
  const showToast = school?.showToast ?? (() => {});
  const [browserOnline, setBrowserOnline] = useState<boolean>(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine !== false,
  );
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onOnline = () => setBrowserOnline(true);
    const onOffline = () => setBrowserOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);
  const isOnline = (school?.isOnline ?? true) && browserOnline;

  const [insightLang, setInsightLang] = useState<AdminAiLanguage>('om');
  const [insightText, setInsightText] = useState('');
  const [insightSource, setInsightSource] = useState<'cloud' | 'local' | null>(null);
  const [insightLoading, setInsightLoading] = useState(false);
  const [insightError, setInsightError] = useState('');
  const [esslceFilter, setEsslceFilter] = useState<'flagged' | 'all'>('flagged');
  const [esslceStreamFilter, setEsslceStreamFilter] = useState<'all' | 'Natural Science' | 'Social Science'>('all');

  const data = useMemo(() => {
    const students = ensureArray<StudentRecord>(visibleStudents);
    const active = students.filter((s) => s && s.registrationStatus === 'Active');
    const byGrade = [9, 10, 11, 12].map((g) => {
      const list = active.filter((s) => Number(s?.grade) === g);
      return {
        grade: `Grade ${g}`,
        male: list.filter((s) => s?.gender === 'Male').length,
        female: list.filter((s) => s?.gender === 'Female').length,
        total: list.length,
      };
    });

    const activeMarks = ensureArray<MarkRecord>(marks).filter(
      (m) =>
        m &&
        m.academicYear === settings?.academicYear &&
        m.semester === settings?.activeSemester &&
        !m.deletedAt,
    );
    const activeSubjects = ensureArray<Subject>(subjects);
    const subjectStats = activeSubjects
      .filter((sub) => sub && sub.status !== 'archived')
      .map((sub) => {
        const subMarks = activeMarks.filter((m) => m && m.subjectId === sub.id);
        if (subMarks.length === 0) return null;
        const validTotals = subMarks.map((m) => Number(m?.total ?? 0)).filter(Number.isFinite);
        if (validTotals.length === 0) return null;
        const avg = validTotals.reduce((acc, t) => acc + t, 0) / validTotals.length;
        const pass = (validTotals.filter((t) => t >= 50).length / validTotals.length) * 100;
        return {
          id: sub.id,
          name: sub.name || sub.code,
          code: sub.code,
          avg: Number.isFinite(avg) ? Number(avg.toFixed(1)) : 0.0,
          passRate: Number.isFinite(pass) ? Math.round(pass) : 0,
          count: subMarks.length,
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));

    const maxGradeTotal = Math.max(1, ...byGrade.map((b) => b.total), 1);
    const totalMarksValues = activeMarks.map((m) => Number(m?.total ?? 0)).filter(Number.isFinite);
    const totalMarksAvg =
      totalMarksValues.length > 0
        ? (totalMarksValues.reduce((a, b) => a + b, 0) / totalMarksValues.length).toFixed(1)
        : '0.0';
    const overallPassRate =
      totalMarksValues.length > 0
        ? Math.round((totalMarksValues.filter((t) => t >= 50).length / totalMarksValues.length) * 100)
        : 0;

    return {
      totalActive: active.length,
      femalePct: active.length
        ? Math.round((active.filter((s) => s?.gender === 'Female').length / active.length) * 100)
        : 0,
      byGrade,
      maxGradeTotal,
      subjectStats,
      totalMarksAvg,
      overallPassRate,
    };
  }, [visibleStudents, marks, subjects, settings?.academicYear, settings?.activeSemester]);

  // Grade 12 National Exam (ESSLCE) Readiness computation (Admin only)
  const esslceReadiness = useMemo(() => {
    if (!isAdmin) {
      return {
        rows: [] as Array<{
          id: string;
          fullName: string;
          section: string;
          stream: string;
          oebStuCode: string;
          missingOeb: boolean;
          missingPortrait: boolean;
          weakSubjects: Array<{code: string; name: string; avg: number}>;
          overallAvg: number | null;
          ready: boolean;
        }>,
        totalG12: 0,
        readyCount: 0,
        flaggedCount: 0,
        missingOebCount: 0,
        missingPortraitCount: 0,
        weakSubjectStudentCount: 0,
      };
    }

    const students = ensureArray<StudentRecord>(visibleStudents);
    const g12Students = students
      .filter((s) => s && s.registrationStatus === 'Active' && Number(s.grade) === 12)
      .sort(compareStudentsByRollThenName);

    const activeSubjects = ensureArray<Subject>(subjects).filter((sub) => sub && sub.status !== 'archived');
    const yearMarks = ensureArray<MarkRecord>(marks).filter(
      (m) => m && m.academicYear === settings?.academicYear && !m.deletedAt,
    );

    const rows = g12Students.map((s) => {
      const missingOeb = !(s.oebStuCode || '').trim();
      const missingPortrait = !(s.identityPhotoRaw || s.portraitR2Key);
      const applicableSubs = activeSubjects.filter((sub) =>
        subjectAppliesToFolder(sub, 12, s.stream, s.folderId),
      );
      const studentMarks = yearMarks.filter((m) => m && m.studentId === s.id);
      const weakSubjects: Array<{code: string; name: string; avg: number}> = [];
      const subAverages: number[] = [];

      for (const sub of applicableSubs) {
        const subMarks = studentMarks.filter((m) => m && m.subjectId === sub.id);
        if (subMarks.length === 0) continue;
        const validTotals = subMarks.map((m) => Number(m?.total ?? 0)).filter(Number.isFinite);
        if (validTotals.length === 0) continue;
        const avg = validTotals.reduce((acc, t) => acc + t, 0) / validTotals.length;
        const rounded = Number.isFinite(avg) ? Math.round(avg * 10) / 10 : 0;
        subAverages.push(rounded);
        if (rounded < 50) {
          weakSubjects.push({code: sub.code, name: sub.name || sub.code, avg: rounded});
        }
      }

      const overallAvg =
        subAverages.length > 0
          ? Math.round((subAverages.reduce((a, b) => a + b, 0) / subAverages.length) * 10) / 10
          : null;

      const ready = !missingOeb && !missingPortrait && weakSubjects.length === 0;
      return {
        id: s.id,
        fullName: s.fullName || s.id,
        section: `Grade ${s.grade}-${s.section || 'A'}`,
        stream: s.stream || 'Natural Science',
        oebStuCode: (s.oebStuCode || '').trim(),
        missingOeb,
        missingPortrait,
        weakSubjects,
        overallAvg,
        ready,
      };
    });

    return {
      rows,
      totalG12: rows.length,
      readyCount: rows.filter((r) => r.ready).length,
      flaggedCount: rows.filter((r) => !r.ready).length,
      missingOebCount: rows.filter((r) => r.missingOeb).length,
      missingPortraitCount: rows.filter((r) => r.missingPortrait).length,
      weakSubjectStudentCount: rows.filter((r) => r.weakSubjects.length > 0).length,
    };
  }, [isAdmin, visibleStudents, subjects, marks, settings?.academicYear]);

  const filteredEsslceRows = useMemo(() => {
    return (esslceReadiness?.rows ?? []).filter((r) => {
      if (!r) return false;
      if (esslceFilter === 'flagged' && r.ready) return false;
      if (esslceStreamFilter !== 'all' && r.stream !== esslceStreamFilter) return false;
      return true;
    });
  }, [esslceReadiness?.rows, esslceFilter, esslceStreamFilter]);

  if (!isAdmin) {
    return (
      <div className="bb-card rounded-2xl p-8 text-center max-w-lg mx-auto">
        <p className="font-semibold">Admin Access Required</p>
        <p className="text-sm mt-1" style={{color: 'var(--text-muted)'}}>
          Whole-school analytics and AI strategy tools are restricted to Administrator accounts.
        </p>
      </div>
    );
  }

  const handleGenerateOfflineSummary = () => {
    setInsightError('');
    const stats = Array.isArray(data?.subjectStats) ? data.subjectStats : [];
    const sortedByAvg = [...stats].sort((a, b) => b.avg - a.avg);
    const topSubjects = sortedByAvg.slice(0, 3);
    const lowSubjects = [...stats].sort((a, b) => a.avg - b.avg).slice(0, 3);
    const termLabel = `${settings?.academicYear || ''} ${settings?.activeSemester || ''}`.trim() || 'Current Term';
    const topLine = topSubjects.length
      ? topSubjects.map((s) => `${s.code} (${s.avg}%, pass ${s.passRate}%)`).join(', ')
      : '—';
    const lowLine = lowSubjects.length
      ? lowSubjects.map((s) => `${s.code} (${s.avg}%, pass ${s.passRate}%)`).join(', ')
      : '—';
    const g12Total = esslceReadiness?.totalG12 ?? 0;
    const g12Ready = esslceReadiness?.readyCount ?? 0;
    const g12MissingOeb = esslceReadiness?.missingOebCount ?? 0;
    const g12MissingPhoto = esslceReadiness?.missingPortraitCount ?? 0;
    const g12Weak = esslceReadiness?.weakSubjectStudentCount ?? 0;

    if (insightLang === 'om') {
      setInsightText(
        [
          `Guduunfaa Xiinxala Of-Danda'aa (Offline) — ${termLabel}`,
          `• Barattoota sochii irra jiran: ${data.totalActive} (Dubartoota: ${data.femalePct}%)`,
          `• Giddugaleessa qabxii waliigalaa: ${data.totalMarksAvg}% | Reetii darbiinsaa: ${data.overallPassRate}%`,
          `• Gosoota barnootaa ol'aanoo: ${topLine}`,
          `• Gosoota deeggarsa barbaadan: ${lowLine}`,
          `• Qophii Qormaata Biyyaalessaa Kutaa 12 (ESSLCE): ${g12Ready}/${g12Total} qophaa'oo dha.`,
          `  - OEB STU ID kan hin qabne: ${g12MissingOeb} | Suuraa kan hin qabne: ${g12MissingPhoto} | Gosa barnootaa <50%: ${g12Weak}`,
          `• Tarkaanfii: Barattoota OEB/suuraa hir'atan guutaa, gosoota gadi-aanaa irratti gargaarsa dabalataa (tutorial) qopheessaa.`,
        ].join('\n'),
      );
    } else if (insightLang === 'am') {
      setInsightText(
        [
          `የአካባቢያዊ (Offline) ትንታኔ ማጠቃለያ — ${termLabel}`,
          `• ንቁ ተማሪዎች: ${data.totalActive} (ሴቶች: ${data.femalePct}%)`,
          `• አጠቃላይ አማካይ ውጤት: ${data.totalMarksAvg}% | የማለፊያ መጠን: ${data.overallPassRate}%`,
          `• ከፍተኛ አፈጻጸም ያላቸው ትምህርቶች: ${topLine}`,
          `• ተጨማሪ ድጋፍ የሚፈልጉ ትምህርቶች: ${lowLine}`,
          `• የ12ኛ ክፍል ESSLCE ዝግጁነት: ${g12Ready}/${g12Total} ዝግጁ ናቸው።`,
          `  - OEB STU ID የጎደላቸው: ${g12MissingOeb} | ፎቶ የጎደላቸው: ${g12MissingPhoto} | <50% ትምህርት ያላቸው: ${g12Weak}`,
          `• እርምጃዎች: የጎደሉ OEB መለያዎችን እና ፎቶዎችን ያሟሉ፣ እንዲሁም ዝቅተኛ ውጤት ባላቸው ትምህርቶች ተጨማሪ ማጠናከሪያ ትምህርት ያዘጋጁ።`,
        ].join('\n'),
      );
    } else {
      setInsightText(
        [
          `Offline Local Analytics Summary — ${termLabel}`,
          `• Active Students: ${data.totalActive} (Female Share: ${data.femalePct}%)`,
          `• Overall Mean Score: ${data.totalMarksAvg}% | Overall Pass Rate: ${data.overallPassRate}%`,
          `• Top-Performing Subjects: ${topLine}`,
          `• Lowest-Performing Subjects (Priority Support): ${lowLine}`,
          `• Grade 12 ESSLCE Readiness: ${g12Ready} of ${g12Total} students ready.`,
          `  - Missing OEB STU ID: ${g12MissingOeb} | Missing Portrait: ${g12MissingPhoto} | Sub-50% Core Subjects: ${g12Weak}`,
          `• Recommended Actions: Complete missing OEB IDs and portraits first, then schedule targeted tutorials for the lowest-performing subjects above.`,
        ].join('\n'),
      );
    }
    setInsightSource('local');
  };

  const handleGenerateInsight = async () => {
    if (!isOnline || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
      setInsightError('Offline — Cloud AI paused. Use "Generate Offline Local Summary" below.');
      return;
    }
    setInsightLoading(true);
    setInsightError('');
    const res = await requestAdminAiAssist(settings.cloudSync ?? {provider: 'none', endpointUrl: '', publicKey: ''}, settings.deviceId ?? 'device', {
      mode: 'analytics_insight',
      language: insightLang,
      metrics: {
        academicYear: settings?.academicYear,
        semester: settings?.activeSemester,
        activeStudents: data.totalActive,
        femaleSharePct: data.femalePct,
        meanScore: data.totalMarksAvg,
        passRatePct: data.overallPassRate,
        byGrade: data.byGrade,
        subjects: (data?.subjectStats ?? []).map((s) => ({
          code: s.code,
          avg: s.avg,
          passRatePct: s.passRate,
          gradedCount: s.count,
        })),
      },
    });
    setInsightLoading(false);
    if (!res.ok || !res.text) {
      setInsightError(res.error || 'Could not generate analytics insights.');
      return;
    }
    setInsightText(res.text);
    setInsightSource('cloud');
  };

  const handleExportEsslceCsv = () => {
    const headers = [
      'Student ID',
      'Full Name',
      'Class',
      'Stream',
      'OEB STU ID',
      'Portrait Ready',
      'Overall Avg (%)',
      'Sub-50% Core Subjects',
      'ESSLCE Readiness',
    ];
    const lines = [
      headers.map(escapeCsvCell).join(','),
      ...filteredEsslceRows.map((r) =>
        [
          r.id,
          r.fullName,
          r.section,
          r.stream,
          r.oebStuCode,
          r.missingPortrait ? 'Missing' : 'Present',
          r.overallAvg !== null ? r.overallAvg.toFixed(1) : 'N/A',
          (r.weakSubjects ?? []).map((w) => `${w.code} (${w.avg}%)`).join('; ') || 'None',
          r.ready ? 'Ready' : 'Action Needed',
        ]
          .map(escapeCsvCell)
          .join(','),
      ),
    ];
    const blob = new Blob([`\uFEFF${lines.join('\r\n')}`], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `BiftuBari_Grade12_ESSLCE_Readiness_${settings?.academicYear ?? '2026'}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(`Exported ${filteredEsslceRows.length} Grade 12 record(s) to CSV`);
  };

  const handleExportEsslceXlsx = () => {
    const headers = [
      'Student ID',
      'Full Name',
      'Class',
      'Stream',
      'OEB STU ID',
      'Portrait Ready',
      'Overall Avg (%)',
      'Sub-50% Core Subjects',
      'ESSLCE Readiness',
    ];
    const aoa: string[][] = [
      headers,
      ...filteredEsslceRows.map((r) => [
        sanitizeSpreadsheetFormulaCell(r.id),
        sanitizeSpreadsheetFormulaCell(r.fullName),
        sanitizeSpreadsheetFormulaCell(r.section),
        sanitizeSpreadsheetFormulaCell(r.stream),
        sanitizeSpreadsheetFormulaCell(r.oebStuCode),
        r.missingPortrait ? 'Missing' : 'Present',
        r.overallAvg !== null ? r.overallAvg.toFixed(1) : 'N/A',
        sanitizeSpreadsheetFormulaCell(
          (r.weakSubjects ?? []).map((w) => `${w.code} (${w.avg}%)`).join('; ') || 'None',
        ),
        r.ready ? 'Ready' : 'Action Needed',
      ]),
    ];
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    const range = XLSX.utils.decode_range(ws['!ref'] || 'A1');
    for (let R = range.s.r; R <= range.e.r; R++) {
      for (let C = range.s.c; C <= range.e.c; C++) {
        const addr = XLSX.utils.encode_cell({r: R, c: C});
        const cell = ws[addr];
        if (cell) {
          cell.t = 's';
          cell.v = String(cell.v ?? '');
          cell.z = '@';
        }
      }
    }
    ws['!cols'] = headers.map((h) => ({wch: Math.max(15, h.length + 4)}));
    XLSX.utils.book_append_sheet(wb, ws, 'G12 ESSLCE Readiness');
    XLSX.writeFile(wb, `BiftuBari_Grade12_ESSLCE_Readiness_${settings?.academicYear ?? '2026'}.xlsx`);
    showToast(`Exported ${filteredEsslceRows.length} Grade 12 record(s) to XLSX`);
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      <TermReadinessBanner />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatTile label="Active Enrollment" value={String(data?.totalActive ?? 0)} />
        <StatTile label="Female Share" value={`${data?.femalePct ?? 0}%`} />
        <StatTile label="Mean Score" value={String(data?.totalMarksAvg ?? '0.0')} />
        <StatTile label="Pass Rate (>=50)" value={`${data?.overallPassRate ?? 0}%`} />
      </div>

      {/* Grade 12 National Exam (ESSLCE) Readiness Tracker (Admin only) */}
      <section className="bb-card rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold inline-flex items-center gap-2" style={{color: 'var(--brand-primary)'}}>
              <GraduationCap className="w-5 h-5" />
              <span>Grade 12 National Exam (ESSLCE) Readiness</span>
            </h2>
            <p className="text-xs mt-0.5" style={{color: 'var(--text-muted)'}}>
              Tracks missing OEB Student IDs (STU), missing portraits, and Grade 12 core subjects averaging below 50% across {settings?.academicYear ?? '2026'} E.C.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={esslceStreamFilter}
              onChange={(e) =>
                setEsslceStreamFilter(e.target.value as 'all' | 'Natural Science' | 'Social Science')
              }
              aria-label="Filter Grade 12 stream"
              className="bb-input text-xs min-h-[44px] w-auto"
            >
              <option value="all">All Streams</option>
              <option value="Natural Science">Natural Science</option>
              <option value="Social Science">Social Science</option>
            </select>
            <select
              value={esslceFilter}
              onChange={(e) => setEsslceFilter(e.target.value as 'flagged' | 'all')}
              aria-label="Filter readiness status"
              className="bb-input text-xs min-h-[44px] w-auto"
            >
              <option value="flagged">Action Needed ({esslceReadiness?.flaggedCount ?? 0})</option>
              <option value="all">All Grade 12 ({esslceReadiness?.totalG12 ?? 0})</option>
            </select>
            <button
              type="button"
              disabled={filteredEsslceRows.length === 0}
              onClick={handleExportEsslceCsv}
              className="bb-btn-secondary min-h-[44px] px-3 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <Download className="w-4 h-4" />
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              disabled={filteredEsslceRows.length === 0}
              onClick={handleExportEsslceXlsx}
              className="bb-btn-primary min-h-[44px] px-3 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>Export XLSX</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
          <div className="p-3 rounded-xl border" style={{borderColor: 'var(--border-subtle)', backgroundColor: 'var(--surface-elevated)'}}>
            <div style={{color: 'var(--text-muted)'}}>Grade 12 Active</div>
            <div className="text-lg font-extrabold tabular-data mt-0.5">{esslceReadiness?.totalG12 ?? 0}</div>
          </div>
          <div className="p-3 rounded-xl border" style={{borderColor: 'var(--status-success-border)', backgroundColor: 'var(--status-success-bg)', color: 'var(--status-success-text)'}}>
            <div>Fully Ready</div>
            <div className="text-lg font-extrabold tabular-data mt-0.5">{esslceReadiness?.readyCount ?? 0}</div>
          </div>
          <div className="p-3 rounded-xl border" style={{borderColor: (esslceReadiness?.flaggedCount ?? 0) > 0 ? 'var(--status-warning-border)' : 'var(--border-subtle)', backgroundColor: (esslceReadiness?.flaggedCount ?? 0) > 0 ? 'var(--status-warning-bg)' : 'var(--surface-elevated)', color: (esslceReadiness?.flaggedCount ?? 0) > 0 ? 'var(--status-warning-text)' : 'var(--text-primary)'}}>
            <div>Action Needed</div>
            <div className="text-lg font-extrabold tabular-data mt-0.5">{esslceReadiness?.flaggedCount ?? 0}</div>
          </div>
          <div className="p-3 rounded-xl border" style={{borderColor: 'var(--border-subtle)', backgroundColor: 'var(--surface-elevated)'}}>
            <div style={{color: 'var(--text-muted)'}}>Missing OEB ID</div>
            <div className="text-lg font-extrabold tabular-data mt-0.5">{esslceReadiness?.missingOebCount ?? 0}</div>
          </div>
          <div className="p-3 rounded-xl border" style={{borderColor: 'var(--border-subtle)', backgroundColor: 'var(--surface-elevated)'}}>
            <div style={{color: 'var(--text-muted)'}}>Missing Portrait</div>
            <div className="text-lg font-extrabold tabular-data mt-0.5">{esslceReadiness?.missingPortraitCount ?? 0}</div>
          </div>
          <div className="p-3 rounded-xl border" style={{borderColor: 'var(--border-subtle)', backgroundColor: 'var(--surface-elevated)'}}>
            <div style={{color: 'var(--text-muted)'}}>Sub-50% Subject</div>
            <div className="text-lg font-extrabold tabular-data mt-0.5">{esslceReadiness?.weakSubjectStudentCount ?? 0}</div>
          </div>
        </div>

        {(esslceReadiness?.totalG12 ?? 0) === 0 ? (
          <p className="text-xs py-2" style={{color: 'var(--text-muted)'}}>
            No active Grade 12 students enrolled in {settings?.academicYear ?? '2026'} E.C.
          </p>
        ) : filteredEsslceRows.length === 0 ? (
          <div
            className="rounded-xl p-4 border text-xs font-semibold flex items-center gap-2"
            style={{
              backgroundColor: 'var(--status-success-bg)',
              borderColor: 'var(--status-success-border)',
              color: 'var(--status-success-text)',
            }}
          >
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>All active Grade 12 candidates in this filter have OEB IDs, portraits, and passing core subject averages.</span>
          </div>
        ) : (
          <div className="overflow-x-auto border rounded-xl" style={{borderColor: 'var(--border-subtle)'}}>
            <table className="w-full text-xs sm:text-sm min-w-[740px]">
              <thead>
                <tr className="border-b text-xs" style={{borderColor: 'var(--border-subtle)', color: 'var(--text-muted)', backgroundColor: 'var(--surface-elevated)'}}>
                  <th className="py-2.5 px-3 text-left font-semibold">Student</th>
                  <th className="py-2.5 px-3 text-left font-semibold">Class &amp; Stream</th>
                  <th className="py-2.5 px-3 text-left font-semibold">OEB STU ID</th>
                  <th className="py-2.5 px-3 text-right font-semibold">Core Avg</th>
                  <th className="py-2.5 px-3 text-left font-semibold">Readiness Gaps</th>
                </tr>
              </thead>
              <tbody className="divide-y" style={{borderColor: 'var(--border-subtle)'}}>
                {filteredEsslceRows.map((row) => (
                  <tr key={row.id}>
                    <td className="py-2.5 px-3">
                      <div className="font-semibold">{row.fullName}</div>
                      <div className="text-[11px] font-mono tabular-data" style={{color: 'var(--text-muted)'}}>
                        {row.id}
                      </div>
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="font-medium">{row.section}</div>
                      <div className="text-[11px]" style={{color: 'var(--text-muted)'}}>{row.stream}</div>
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-data">
                      {row.oebStuCode ? (
                        <span className="font-semibold">{row.oebStuCode}</span>
                      ) : (
                        <span className="font-semibold" style={{color: 'var(--status-danger-text)'}}>
                          Missing
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-data font-semibold">
                      {row.overallAvg !== null ? `${row.overallAvg.toFixed(1)}%` : '—'}
                    </td>
                    <td className="py-2.5 px-3">
                      {row.ready ? (
                        <span
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold"
                          style={{backgroundColor: 'var(--status-success-bg)', color: 'var(--status-success-text)'}}
                        >
                          <CheckCircle2 className="w-3 h-3" />
                          Ready
                        </span>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {row.missingOeb && (
                            <span
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold"
                              style={{backgroundColor: 'var(--status-danger-bg)', color: 'var(--status-danger-text)'}}
                            >
                              <AlertTriangle className="w-3 h-3" />
                              No OEB STU ID
                            </span>
                          )}
                          {row.missingPortrait && (
                            <span
                              className="px-2 py-0.5 rounded-md text-[11px] font-bold"
                              style={{backgroundColor: 'var(--status-warning-bg)', color: 'var(--status-warning-text)'}}
                            >
                              No Portrait
                            </span>
                          )}
                          {(row.weakSubjects ?? []).map((w) => (
                            <span
                              key={w.code}
                              className="px-2 py-0.5 rounded-md text-[11px] font-bold tabular-data"
                              style={{backgroundColor: 'var(--status-warning-bg)', color: 'var(--status-warning-text)'}}
                            >
                              {w.code} {w.avg}%
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="bb-card rounded-2xl p-5 sm:p-6 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold inline-flex flex-wrap items-center gap-2">
              <Sparkles className="w-4 h-4" style={{color: 'var(--brand-primary)'}} />
              <span>Analytics Insights (Aggregate Only)</span>
              {!isOnline && (
                <span
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] font-semibold"
                  style={{
                    backgroundColor: 'var(--status-warning-bg)',
                    borderColor: 'var(--status-warning-border)',
                    color: 'var(--status-warning-text)',
                  }}
                >
                  <WifiOff className="w-3 h-3" aria-hidden="true" />
                  <span>Offline — Cloud AI paused</span>
                </span>
              )}
            </h2>
            <p className="text-xs mt-0.5" style={{color: 'var(--text-muted)'}}>
              {isOnline
                ? 'Only anonymous grade/subject totals and pass rates are sent to the server AI endpoint. Local summary works anytime offline.'
                : 'Cloud AI is paused while offline. Generate an instant on-device summary directly from local IndexedDB data.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={insightLang}
              onChange={(e) => setInsightLang(e.target.value as AdminAiLanguage)}
              aria-label="Insight language"
              className="bb-input text-xs py-1.5 min-h-[40px] w-auto"
            >
              <option value="om">Afaan Oromo</option>
              <option value="am">Amharic</option>
              <option value="en">English</option>
            </select>
            <button
              type="button"
              onClick={handleGenerateOfflineSummary}
              className={`${!isOnline ? 'bb-btn-primary' : 'bb-btn-secondary'} inline-flex items-center gap-1.5 text-xs min-h-[40px] whitespace-nowrap`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Generate Offline Local Summary</span>
            </button>
            <button
              type="button"
              onClick={() => void handleGenerateInsight()}
              disabled={insightLoading || !isOnline}
              title={!isOnline ? 'Offline — Cloud AI paused' : 'Generate cloud AI insight'}
              className={`${isOnline ? 'bb-btn-primary' : 'bb-btn-secondary'} inline-flex items-center gap-1.5 text-xs min-h-[40px] whitespace-nowrap disabled:opacity-60`}
            >
              {insightLoading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : !isOnline ? (
                <WifiOff className="w-3.5 h-3.5" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              <span>
                {insightLoading
                  ? 'Analyzing...'
                  : !isOnline
                    ? 'Offline — Cloud AI paused'
                    : 'Generate Insights'}
              </span>
            </button>
          </div>
        </div>
        {insightError && (
          <p className="text-xs font-medium" style={{color: 'var(--status-danger-text)'}}>
            {insightError}
          </p>
        )}
        {insightText && (
          <div
            className="rounded-xl border p-4 space-y-2"
            style={{
              backgroundColor: 'var(--surface-elevated)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            {insightSource === 'local' && (
              <div
                className="text-[11px] font-semibold inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border"
                style={{
                  backgroundColor: 'var(--status-warning-bg)',
                  borderColor: 'var(--status-warning-border)',
                  color: 'var(--status-warning-text)',
                }}
              >
                <span>On-Device Local Summary</span>
              </div>
            )}
            <div className="text-sm whitespace-pre-wrap leading-relaxed">{insightText}</div>
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Enrollment bar chart (pure local SVG/CSS, zero CDN) */}
        <section className="bb-card rounded-2xl p-6 space-y-4">
          <h2 className="text-base font-bold">Enrollment by Grade & Gender</h2>
          <div className="space-y-4">
            {(data?.byGrade ?? []).map((row) => (
              <div key={row.grade} className="space-y-1.5">
                <div className="flex justify-between text-xs font-medium">
                  <span>{row.grade}</span>
                  <span className="tabular-data" style={{color: 'var(--text-muted)'}}>
                    {row.total} total ({row.male}M / {row.female}F)
                  </span>
                </div>
                <div
                  className="h-4 w-full rounded-lg overflow-hidden flex"
                  style={{backgroundColor: 'var(--brand-soft)'}}
                >
                  <div
                    className="h-full transition-all duration-300"
                    style={{
                      width: `${(row.male / (data?.maxGradeTotal || 1)) * 100}%`,
                      backgroundColor: 'var(--brand-primary)',
                    }}
                  />
                  <div
                    className="h-full transition-all duration-300"
                    style={{
                      width: `${(row.female / (data?.maxGradeTotal || 1)) * 100}%`,
                      backgroundColor: '#3B82F6',
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
          <div className="flex gap-4 text-xs pt-2" style={{color: 'var(--text-muted)'}}>
            <span>Male (Dark Blue)</span>
            <span>Female (Cobalt Blue)</span>
          </div>
        </section>

        {/* Subject performance table */}
        <section className="bb-card rounded-2xl p-6 space-y-4">
          <h2 className="text-base font-bold">Subject Performance ({settings?.activeSemester ?? 'Semester 1'})</h2>
          {(data?.subjectStats ?? []).length === 0 ? (
            <p className="text-sm" style={{color: 'var(--text-muted)'}}>
              Enter marks to see subject averages and pass rates.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr
                    className="border-b text-xs"
                    style={{borderColor: 'var(--border-subtle)', color: 'var(--text-muted)'}}
                  >
                    <th className="py-2 text-left font-medium">Subject</th>
                    <th className="py-2 text-right font-medium">Average</th>
                    <th className="py-2 text-right font-medium">Pass Rate</th>
                  </tr>
                </thead>
                <tbody className="divide-y" style={{borderColor: 'var(--border-subtle)'}}>
                  {(data?.subjectStats ?? []).map((s) => (
                    <tr key={s.id}>
                      <td className="py-2.5 font-medium">{s.name}</td>
                      <td className="py-2.5 text-right tabular-data font-semibold">
                        {s.avg}
                      </td>
                      <td
                        className="py-2.5 text-right tabular-data font-semibold"
                        style={{
                          color:
                            s.passRate >= 70
                              ? 'var(--status-success-text)'
                              : 'var(--status-warning-text)',
                        }}
                      >
                        {s.passRate}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      <AdminAiStrategyChat />
    </div>
  );
};

const StatTile: React.FC<{label: string; value: string}> = ({label, value}) => (
  <div className="bb-card rounded-2xl p-5">
    <div className="text-xs font-medium" style={{color: 'var(--text-muted)'}}>{label}</div>
    <div className="text-2xl sm:text-3xl font-bold mt-1 tabular-data" style={{color: 'var(--brand-primary)'}}>
      {value}
    </div>
  </div>
);

export default AnalyticsView;
