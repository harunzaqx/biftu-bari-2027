import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  Award,
  Ban,
  CalendarDays,
  CheckCircle2,
  ClipboardList,
  Cloud,
  CloudOff,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  FolderOutput,
  IdCard,
  Pencil,
  Printer,
  RefreshCw,
  ScanLine,
  ScrollText,
  Share2,
  Ticket,
} from 'lucide-react';
import {EnrollmentModal} from '../components/EnrollmentWorkspace';
import {ExamHallTicketsStudio} from '../components/ExamHallTicketsStudio';
import {OfficialTranscriptCertStudio} from '../components/OfficialTranscriptCertStudio';
import {QrScannerModal} from '../components/QrScannerModal';
import {HighlightText, SearchBox} from '../components/SearchBox';
import {TermReadinessBanner} from '../components/TermReadinessBanner';
import {useSchool} from '../context/SchoolContext';
import {
  flushPendingIdCardPdfQueue,
  getPendingIdCardPdfIds,
  queuePendingIdCardPdfUpload,
  uploadStudentIdPdfToR2,
} from '../services/syncEngine';
import type {StudentRecord, TeacherRecord} from '../types/school';
import {
  buildMonthlyAttendanceRegister,
  buildMonthlyAttendanceRegisterPdfBlob,
  exportMonthlyAttendanceRegisterXlsx,
} from '../utils/attendanceRegisterPdf';
import QRCode from 'qrcode';
import {
  compareStudentsByRollThenName,
  formatDualDate,
} from '../utils/ethiopianDate';
import {
  buildIsoIdCardPdfBlob,
  buildSectionBatchIdCardsPdfBlob,
  exportDossierPdf,
  exportFailingStudentsPdf,
  renderIdCardFaces,
  savePdfCrossPlatform,
  type IdCardPersonInput,
} from '../utils/idCardPdf';
import {resolveDirectorSignatory} from '../utils/identity';
import {
  buildStudentVerificationUrl,
  buildTeacherVerificationUrl,
} from '../utils/qrVerify';
import {
  buildReportCardsPdfBlob,
  computeSectionReportCards,
  type ComputedReportCard,
  type ReportCardSemester,
} from '../utils/reportCardPdf';
import {getEffectiveSchoolLogo} from '../utils/schoolLogo';
import {formatOrdinalRank} from '../utils/transcriptPdf';

type PrintWorkspaceTab =
  | 'id-cards'
  | 'report-cards'
  | 'official-transcript'
  | 'exam-tickets'
  | 'attendance-register';

const ReportCardSheet: React.FC<{
  card: ComputedReportCard;
  schoolName: string;
  logoUrl: string;
  schoolStamp?: string;
  directorSignature?: string;
  directorName: string;
  directorTitle: string;
  issuedLabel: string;
}> = ({
  card,
  schoolName,
  logoUrl,
  schoolStamp,
  directorSignature,
  directorName,
  directorTitle,
  issuedLabel,
}) => {
  const folder = card.folder;
  const streamText =
    folder && folder.grade >= 11 && folder.stream !== 'General'
      ? ` · ${folder.stream}`
      : card.student.grade >= 11 && card.student.stream !== 'General'
        ? ` · ${card.student.stream}`
        : '';
  const gradeSection = `Grade ${folder?.grade || card.student.grade}${streamText} · Section ${folder?.section || card.student.section}`;
  const initials = card.student.fullName
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');

  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  useEffect(() => {
    let active = true;
    QRCode.toDataURL(card.verifyUrl, {
      width: 180,
      margin: 2,
      errorCorrectionLevel: 'L',
      color: {dark: '#0B2545', light: '#FFFFFF'},
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [card.verifyUrl]);

  const termLabel =
    card.semester === 'S1'
      ? 'Semester 1'
      : card.semester === 'S2'
        ? 'Semester 2'
        : 'Annual';

  return (
    <article
      className="print-sheet rounded-2xl border bg-white text-slate-900 overflow-hidden shadow-sm"
      style={{
        borderColor: '#CBD5E1',
        WebkitPrintColorAdjust: 'exact',
        printColorAdjust: 'exact',
      }}
    >
      {/* Official Header (#0B2545 Navy + #D99B26 Gold Trim) */}
      <div
        className="print-header-navy px-5 py-4 flex items-center gap-4"
        style={{
          backgroundColor: '#0B2545',
          color: '#FFFFFF',
          borderBottom: '3px solid #D99B26',
          WebkitPrintColorAdjust: 'exact',
          printColorAdjust: 'exact',
        }}
      >
        <div
          className="w-14 h-14 rounded-full p-[2px] bg-white shrink-0 overflow-hidden"
          style={{border: '2px solid #D99B26'}}
        >
          <img
            src={logoUrl}
            alt="School Emblem"
            className="w-full h-full rounded-full object-cover bg-white"
          />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-[11px] font-semibold tracking-wider uppercase text-amber-300">
            Official {termLabel} Report Card
          </div>
          <h3 className="text-base sm:text-lg font-extrabold tracking-tight text-white truncate">
            {schoolName}
          </h3>
          <div className="text-xs text-slate-200 tabular-data">
            {card.academicYear} E.C. • {gradeSection} • Issued: {issuedLabel}
          </div>
        </div>
        <div
          className="print-accent-gold hidden sm:flex flex-col items-end px-3 py-1.5 rounded-lg text-xs font-extrabold tabular-data shrink-0"
          style={{
            backgroundColor: '#D99B26',
            color: '#0B2545',
            WebkitPrintColorAdjust: 'exact',
            printColorAdjust: 'exact',
          }}
        >
          <span>{termLabel.toUpperCase()} RANK</span>
          <span className="text-sm">
            {card.activeRank ? `${formatOrdinalRank(card.activeRank)} / ${card.sectionCount}` : `— / ${card.sectionCount}`}
          </span>
        </div>
      </div>

      {/* Student Metadata Block */}
      <div className="p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap sm:flex-nowrap items-center gap-4 p-3.5 rounded-xl border bg-slate-50" style={{borderColor: '#CBD5E1'}}>
          <div className="w-16 h-20 rounded-lg border bg-white overflow-hidden shrink-0 flex items-center justify-center" style={{borderColor: '#CBD5E1'}}>
            {card.student.identityPhotoRaw ? (
              <img
                src={card.student.identityPhotoRaw}
                alt={card.student.fullName}
                className="w-full h-full object-cover"
              />
            ) : (
              <span className="text-base font-extrabold text-[#0B2545]">{initials || 'ST'}</span>
            )}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-2 flex-1 min-w-0 text-xs">
            <div className="col-span-2">
              <div className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
                Student Full Name
              </div>
              <div className="text-sm font-extrabold text-[#0B2545] truncate">
                {card.student.fullName}
              </div>
            </div>
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
                ENR ID
              </div>
              <div className="font-bold tabular-data text-slate-900">{card.student.id}</div>
            </div>
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
                OEB STU ID
              </div>
              <div className="font-bold tabular-data text-slate-900">
                {card.student.oebStuCode || '—'}
              </div>
            </div>
            <div className="col-span-2">
              <div className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
                Grade / Stream / Section
              </div>
              <div className="font-semibold text-slate-800">{gradeSection}</div>
            </div>
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
                Roll # / Gender
              </div>
              <div className="font-bold tabular-data text-slate-900">
                #{card.rollNumber} · {card.student.gender}
              </div>
            </div>
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
                Conduct Grade
              </div>
              <div className="font-bold text-[#0B2545]">{card.conductGrade}</div>
            </div>
          </div>
        </div>

        {/* Subject Scores Table */}
        <div className="overflow-x-auto rounded-xl border" style={{borderColor: '#CBD5E1'}}>
          <table className="w-full text-xs text-left border-collapse">
            <thead>
              <tr style={{backgroundColor: '#0B2545', color: '#FFFFFF'}}>
                <th className="py-2.5 px-3 font-bold">Subject</th>
                {card.semester === 'Annual' ? (
                  <>
                    <th className="py-2.5 px-2.5 font-bold text-center tabular-data">Sem 1 (100)</th>
                    <th className="py-2.5 px-2.5 font-bold text-center tabular-data">Sem 2 (100)</th>
                    <th className="py-2.5 px-2.5 font-bold text-center tabular-data">Total / 100</th>
                    <th className="py-2.5 px-2.5 font-bold text-center">Grade</th>
                    <th className="py-2.5 px-3 font-bold text-right">Status</th>
                  </>
                ) : (
                  <>
                    <th className="py-2.5 px-2.5 font-bold text-center tabular-data">Assessment</th>
                    <th className="py-2.5 px-2.5 font-bold text-center tabular-data">Mid</th>
                    <th className="py-2.5 px-2.5 font-bold text-center tabular-data">Final</th>
                    <th className="py-2.5 px-2.5 font-bold text-center tabular-data">Total / 100</th>
                    <th className="py-2.5 px-3 font-bold text-center">Grade</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {card.subjects.map((row, idx) => (
                <tr
                  key={row.subjectId}
                  style={{backgroundColor: idx % 2 === 1 ? '#F8FAFC' : '#FFFFFF'}}
                  className="border-t"
                >
                  <td className="py-2 px-3 font-semibold text-slate-900">
                    {row.subjectName}
                    {row.subjectCode ? (
                      <span className="ml-1.5 text-[10px] font-normal text-slate-500 tabular-data">
                        ({row.subjectCode})
                      </span>
                    ) : null}
                  </td>
                  {card.semester === 'Annual' ? (
                    <>
                      <td className="py-2 px-2.5 text-center tabular-data font-medium text-slate-800">
                        {row.s1Total !== null ? row.s1Total.toFixed(1) : '—'}
                      </td>
                      <td className="py-2 px-2.5 text-center tabular-data font-medium text-slate-800">
                        {row.s2Total !== null ? row.s2Total.toFixed(1) : '—'}
                      </td>
                      <td className="py-2 px-2.5 text-center tabular-data font-bold text-[#0B2545]">
                        {row.yearlyAverage !== null ? row.yearlyAverage.toFixed(1) : '—'}
                      </td>
                      <td className="py-2 px-2.5 text-center font-bold text-[#0B2545]">
                        {row.gradeLetter}
                      </td>
                      <td className="py-2 px-3 text-right">
                        {row.yearlyAverage === null ? (
                          <span className="text-slate-400">—</span>
                        ) : row.passed ? (
                          <span className="font-bold text-emerald-700">Pass</span>
                        ) : (
                          <span className="font-bold text-rose-700">Fail</span>
                        )}
                      </td>
                    </>
                  ) : (
                    <>
                      <td className="py-2 px-2.5 text-center tabular-data font-medium text-slate-800">
                        {row.activeContinuous !== null ? row.activeContinuous.toFixed(1) : '—'}
                      </td>
                      <td className="py-2 px-2.5 text-center tabular-data font-medium text-slate-800">
                        {row.activeMidterm !== null ? row.activeMidterm.toFixed(1) : '—'}
                      </td>
                      <td className="py-2 px-2.5 text-center tabular-data font-medium text-slate-800">
                        {row.activeFinalExam !== null ? row.activeFinalExam.toFixed(1) : '—'}
                      </td>
                      <td
                        className="py-2 px-2.5 text-center tabular-data font-bold"
                        style={{
                          color:
                            row.activeTotal === null
                              ? '#64748B'
                              : row.passed
                                ? '#0B2545'
                                : '#B91C1C',
                        }}
                      >
                        {row.activeTotal !== null ? row.activeTotal.toFixed(1) : '—'}
                      </td>
                      <td className="py-2 px-3 text-center font-bold text-[#0B2545]">
                        {row.gradeLetter}
                      </td>
                    </>
                  )}
                </tr>
              ))}
              {card.subjects.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-5 text-center text-slate-500">
                    No active subjects recorded for this section.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Summary, Attendance & Latest Conduct Note */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="p-3 rounded-xl border bg-slate-50 space-y-1" style={{borderColor: '#CBD5E1'}}>
            <div className="text-[10px] font-bold uppercase tracking-wide text-[#0B2545]">
              {termLabel} Totals &amp; Rank
            </div>
            <div className="flex justify-between tabular-data">
              <span>{termLabel} Total:</span>
              <strong>{card.semesterTotal !== null ? card.semesterTotal.toFixed(1) : '—'}</strong>
            </div>
            <div className="flex justify-between tabular-data">
              <span>Average %:</span>
              <strong>{card.activeAverage !== null ? `${card.activeAverage.toFixed(2)}%` : '—'}</strong>
            </div>
            <div className="flex justify-between tabular-data pt-1 border-t" style={{borderColor: '#E2E8F0'}}>
              <span className="font-bold text-[#0B2545]">Section Rank:</span>
              <strong className="text-[#0B2545]">
                {card.activeRank ? `${formatOrdinalRank(card.activeRank)} of ${card.sectionCount}` : `— of ${card.sectionCount}`}
              </strong>
            </div>
          </div>

          <div className="p-3 rounded-xl border bg-slate-50 space-y-1" style={{borderColor: '#CBD5E1'}}>
            <div className="text-[10px] font-bold uppercase tracking-wide text-[#0B2545]">
              Attendance &amp; Latest Conduct Note
            </div>
            <div className="tabular-data text-slate-800">
              P {card.activeAttendance.present} · A {card.activeAttendance.absent} · L {card.activeAttendance.late} · E {card.activeAttendance.excused}
            </div>
            <div className="pt-1 border-t text-[11px] text-slate-600 line-clamp-2" style={{borderColor: '#E2E8F0'}}>
              {card.latestConductNote}
            </div>
          </div>

          <div className="p-3 rounded-xl border bg-slate-50 flex flex-col justify-between space-y-2" style={{borderColor: '#CBD5E1'}}>
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wide text-[#0B2545]">
                Promotion Decision
              </div>
              <div className="mt-1 flex items-center justify-between">
                <span className="text-slate-600">Yearly Avg:</span>
                <span className="font-extrabold tabular-data text-[#0B2545]">
                  {card.yearlyAverage !== null ? `${card.yearlyAverage.toFixed(1)}%` : '—'}
                </span>
              </div>
            </div>
            <div className="flex items-center justify-between pt-1.5 border-t" style={{borderColor: '#E2E8F0'}}>
              <span className="font-semibold text-slate-700">Status:</span>
              <span
                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md border text-[11px] font-extrabold uppercase tracking-wide"
                style={
                  card.promotionStatus === 'Promoted'
                    ? {backgroundColor: '#ECFDF5', color: '#065F46', borderColor: '#A7F3D0'}
                    : card.promotionStatus === 'Detained'
                      ? {backgroundColor: '#FEF2F2', color: '#991B1B', borderColor: '#FECACA'}
                      : {backgroundColor: '#FFFBEB', color: '#92400E', borderColor: '#FDE68A'}
                }
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>{card.promotionStatus}</span>
              </span>
            </div>
          </div>
        </div>

        {/* Official Seal, Director Signature, Homeroom Teacher Line & QR Verification */}
        <div
          className="pt-4 mt-2 border-t-2 grid grid-cols-2 sm:grid-cols-4 gap-4 items-end text-center text-xs"
          style={{borderColor: '#D99B26'}}
        >
          <div className="space-y-1">
            <div className="h-12 flex items-end justify-center">
              <div className="w-36 border-b border-slate-400" />
            </div>
            <div className="font-bold text-[#0B2545]">Homeroom Teacher</div>
            <div className="text-[10px] text-slate-500">{issuedLabel}</div>
          </div>

          <div className="flex flex-col items-center justify-end space-y-1">
            {schoolStamp ? (
              <img
                src={schoolStamp}
                alt="School Stamp"
                className="w-16 h-16 object-contain"
              />
            ) : (
              <div className="w-14 h-14 rounded-full border border-dashed border-slate-300 flex items-center justify-center text-[10px] text-slate-400">
                SEAL
              </div>
            )}
            <div className="text-[10px] font-bold tracking-wider uppercase text-slate-500">
              Official School Seal
            </div>
          </div>

          <div className="space-y-1">
            <div className="h-12 flex items-end justify-center">
              {directorSignature ? (
                <img
                  src={directorSignature}
                  alt="Director Signature"
                  className="max-h-12 max-w-[150px] object-contain"
                  style={{filter: 'contrast(1.15)'}}
                />
              ) : (
                <div className="w-36 border-b border-slate-400" />
              )}
            </div>
            <div className="font-bold text-[#0B2545]">{directorName}</div>
            <div className="text-[10px] text-slate-500">{directorTitle}</div>
          </div>

          <div className="flex flex-col items-center justify-end space-y-1">
            {qrDataUrl ? (
              <img
                src={qrDataUrl}
                alt={`Verify ${card.student.id}`}
                className="w-16 h-16 rounded border border-slate-200 bg-white p-0.5"
              />
            ) : (
              <div className="w-16 h-16 rounded border border-dashed border-slate-300 flex items-center justify-center text-[10px] text-slate-400">
                QR
              </div>
            )}
            <div className="text-[10px] font-bold text-[#0B2545]">Scan to Verify</div>
            <div className="text-[9px] font-mono text-slate-500">?verify=1&amp;id={card.student.id}</div>
          </div>
        </div>
      </div>
    </article>
  );
};

export const PrintCenterView: React.FC = () => {
  const {
    visibleStudents,
    visibleFolders,
    snapshot,
    settings,
    isAdmin,
    isHomeroomForFolder,
    activeTab,
    idCardTarget,
    clearIdCardTarget,
    upsertStudent,
    upsertTeacher,
    showToast,
  } = useSchool();

  const scopedAcademicFolders = useMemo(
    () =>
      isAdmin
        ? visibleFolders
        : visibleFolders.filter((f) => isHomeroomForFolder(f.id)),
    [isAdmin, visibleFolders, isHomeroomForFolder],
  );

  const [workspaceTab, setWorkspaceTab] = useState<PrintWorkspaceTab>(() => {
    if (!isAdmin) return 'report-cards';
    if (activeTab === 'report-cards') return 'report-cards';
    if (activeTab === 'official-transcript') return 'official-transcript';
    if (activeTab === 'exam-tickets') return 'exam-tickets';
    if (activeTab === 'attendance-register') return 'attendance-register';
    return 'id-cards';
  });

  useEffect(() => {
    if (!isAdmin && workspaceTab === 'id-cards') {
      setWorkspaceTab('report-cards');
    } else if (activeTab === 'report-cards') {
      setWorkspaceTab('report-cards');
    } else if (activeTab === 'official-transcript') {
      setWorkspaceTab('official-transcript');
    } else if (activeTab === 'exam-tickets') {
      setWorkspaceTab('exam-tickets');
    } else if (activeTab === 'attendance-register') {
      setWorkspaceTab('attendance-register');
    }
  }, [isAdmin, activeTab, workspaceTab]);

  // ID Cards state (Admin only)
  const [mode, setMode] = useState<'students' | 'teachers'>('students');
  const [folderId, setFolderId] = useState(
    scopedAcademicFolders[0]?.id || visibleFolders[0]?.id || 'G9-A',
  );
  const [selectedId, setSelectedId] = useState<string>('');
  const [filenameDraft, setFilenameDraft] = useState('');
  const [previewFaces, setPreviewFaces] = useState<{front: string; back: string} | null>(null);
  const [batchProgress, setBatchProgress] = useState<{done: number; total: number} | null>(null);
  const [cloudSyncProgress, setCloudSyncProgress] = useState<{done: number; total: number} | null>(null);
  const [cloudSyncFailures, setCloudSyncFailures] = useState<Array<{student: StudentRecord; reason: string}>>([]);
  const [retryingStudentId, setRetryingStudentId] = useState<string | null>(null);
  const [queuedPdfIds, setQueuedPdfIds] = useState<string[]>([]);
  const autoSyncedKeysRef = useRef<Set<string>>(new Set());
  const [scannerOpen, setScannerOpen] = useState(false);
  const [printQuery, setPrintQuery] = useState('');
  const [editingHolder, setEditingHolder] = useState(false);

  // Report Cards state (Admin & Homeroom)
  const [rcFolderId, setRcFolderId] = useState(
    scopedAcademicFolders[0]?.id || visibleFolders[0]?.id || 'G9-A',
  );
  const [rcYear, setRcYear] = useState(settings.academicYear);
  const [rcSemester, setRcSemester] = useState<ReportCardSemester>('Annual');
  const [rcStudentId, setRcStudentId] = useState<string>('ALL');
  const [rcBusy, setRcBusy] = useState<{done: number; total: number} | null>(null);

  // Monthly Attendance Register state (Admin & Homeroom)
  const [regFolderId, setRegFolderId] = useState(
    scopedAcademicFolders[0]?.id || visibleFolders[0]?.id || 'G9-A',
  );
  const [regMonthIso, setRegMonthIso] = useState(() => new Date().toISOString().slice(0, 7));

  useEffect(() => {
    if (
      scopedAcademicFolders.length > 0 &&
      !scopedAcademicFolders.some((f) => f.id === rcFolderId)
    ) {
      setRcFolderId(scopedAcademicFolders[0].id);
    }
    if (
      scopedAcademicFolders.length > 0 &&
      !scopedAcademicFolders.some((f) => f.id === regFolderId)
    ) {
      setRegFolderId(scopedAcademicFolders[0].id);
    }
  }, [scopedAcademicFolders, rcFolderId, regFolderId]);

  const availableAcademicYears = useMemo(() => {
    const years = new Set<string>([settings.academicYear]);
    snapshot.marks.forEach((m) => {
      if (!m.deletedAt && m.academicYear) years.add(m.academicYear);
    });
    snapshot.academicArchives.forEach((a) => {
      if (a.academicYear) years.add(a.academicYear);
    });
    return Array.from(years).sort((a, b) => b.localeCompare(a));
  }, [settings.academicYear, snapshot.marks, snapshot.academicArchives]);

  const students = useMemo(
    () =>
      visibleStudents
        .filter((s) => s.folderId === folderId)
        .sort(compareStudentsByRollThenName),
    [visibleStudents, folderId],
  );
  const teachers = useMemo(
    () => snapshot.teachers.filter((t) => !t.deletedAt),
    [snapshot.teachers],
  );

  useEffect(() => {
    if (!idCardTarget || !isAdmin) return;
    setWorkspaceTab('id-cards');
    if (idCardTarget.kind === 'Student') {
      const target = visibleStudents.find((s) => s.id === idCardTarget.id);
      if (target) {
        setMode('students');
        setFolderId(target.folderId);
        setPrintQuery('');
        setSelectedId(target.id);
      }
    } else {
      const target = teachers.find((t) => t.id === idCardTarget.id);
      if (target) {
        setMode('teachers');
        setPrintQuery('');
        setSelectedId(target.id);
      }
    }
    clearIdCardTarget();
    window.requestAnimationFrame(() => {
      document.getElementById('print-show-id')?.scrollIntoView({
        behavior: 'smooth',
        block: 'start',
      });
    });
  }, [idCardTarget, isAdmin, visibleStudents, teachers, clearIdCardTarget]);

  const list = mode === 'students' ? students : teachers;
  const filteredList = useMemo(() => {
    const q = printQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (p) =>
        p.fullName.toLowerCase().includes(q) ||
        p.id.toLowerCase().includes(q) ||
        (p.cardStatus || '').toLowerCase().includes(q),
    );
  }, [list, printQuery]);
  const activePerson = useMemo(() => {
    if (mode === 'students') {
      const st = students.find((s) => s.id === selectedId) || students[0];
      return st ? ({kind: 'Student' as const, student: st} as IdCardPersonInput) : null;
    }
    const tc = teachers.find((t) => t.id === selectedId) || teachers[0];
    return tc ? ({kind: 'Teacher' as const, teacher: tc} as IdCardPersonInput) : null;
  }, [mode, students, teachers, selectedId]);

  const activeName =
    activePerson?.kind === 'Student'
      ? activePerson.student?.fullName || ''
      : activePerson?.teacher?.fullName || '';

  const refreshQueuedPdfIds = useCallback(() => {
    void getPendingIdCardPdfIds().then((ids) => setQueuedPdfIds(ids));
  }, []);

  const syncStudentIdPdfToR2 = useCallback(
    async (student: StudentRecord, blob: Blob, forceShowResult = false): Promise<'uploaded' | 'queued' | 'skipped'> => {
      if (!isAdmin && !isHomeroomForFolder(student.folderId)) return 'skipped';
      const canCloudUpload =
        Boolean(settings.cloudSync?.enabled) &&
        settings.cloudSync.provider === 'cloudflare-worker' &&
        (typeof navigator === 'undefined' || navigator.onLine);
      if (!canCloudUpload) {
        await queuePendingIdCardPdfUpload(student.id, blob);
        refreshQueuedPdfIds();
        return 'queued';
      }
      try {
        const res = await uploadStudentIdPdfToR2(settings.cloudSync, settings.deviceId, student.id, blob);
        if (res.ok && res.uploaded && res.r2Key) {
          upsertStudent({
            ...student,
            idCardPdfR2Key: res.r2Key,
            idCardPdfUpdatedAt: res.updatedAt || new Date().toISOString(),
          });
          setQueuedPdfIds((prev) => prev.filter((id) => id !== student.id));
          return 'uploaded';
        }
        await queuePendingIdCardPdfUpload(student.id, blob);
        refreshQueuedPdfIds();
        if (forceShowResult && res.error) {
          showToast(res.error);
        }
        return 'queued';
      } catch {
        await queuePendingIdCardPdfUpload(student.id, blob);
        refreshQueuedPdfIds();
        return 'queued';
      }
    },
    [isAdmin, isHomeroomForFolder, settings.cloudSync, settings.deviceId, upsertStudent, refreshQueuedPdfIds, showToast],
  );

  // Flush offline queued ID PDFs on mount and whenever connectivity returns
  useEffect(() => {
    refreshQueuedPdfIds();
    const runFlush = () => {
      if (!settings.cloudSync?.enabled || settings.cloudSync.provider !== 'cloudflare-worker') return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      void flushPendingIdCardPdfQueue(
        settings.cloudSync,
        settings.deviceId,
        (enrollmentId, r2Key, updatedAt) => {
          const target = visibleStudents.find((s) => s.id === enrollmentId);
          if (target) {
            upsertStudent({
              ...target,
              idCardPdfR2Key: r2Key,
              idCardPdfUpdatedAt: updatedAt,
            });
          }
        },
      ).then((summary) => {
        refreshQueuedPdfIds();
        if (summary.uploaded > 0) {
          showToast(`Synced ${summary.uploaded} queued ID PDF(s) to Cloud for @BiftuBariSchoolBot`);
        }
      });
    };
    runFlush();
    window.addEventListener('online', runFlush);
    return () => window.removeEventListener('online', runFlush);
  }, [settings.cloudSync, settings.deviceId, visibleStudents, upsertStudent, refreshQueuedPdfIds, showToast]);

  useEffect(() => {
    if (!activePerson || workspaceTab !== 'id-cards') {
      setPreviewFaces(null);
      return;
    }
    let cancelled = false;
    renderIdCardFaces(activePerson, snapshot)
      .then((res) => {
        if (!cancelled) {
          setPreviewFaces({front: res.front, back: res.back});
          setFilenameDraft(res.filenameBase);
        }
      })
      .catch(() => {});

    // Automatically export & sync previewed student's full two-sided ID PDF to R2 (or queue offline)
    if (activePerson.kind === 'Student' && activePerson.student) {
      const stu = activePerson.student;
      const stuExt = stu as StudentRecord & {photoR2Key?: string; photoDataUrl?: string};
      const hasPortraitSignal = Boolean(
        stu.identityPhotoRaw || stuExt.photoDataUrl || stu.portraitR2Key || stuExt.photoR2Key,
      );
      const syncVersionKey = `${stu.id}::v2::${stu.cardVersion || 1}::${stu.updatedAt || ''}::${hasPortraitSignal ? 'p1' : 'p0'}::${stu.portraitR2Key || stuExt.photoR2Key || ''}`;
      const stalePdf =
        !stu.idCardPdfR2Key ||
        stu.idCardPdfR2Key !== `id-cards/${stu.id}.pdf` ||
        !autoSyncedKeysRef.current.has(syncVersionKey);
      if (stalePdf && !autoSyncedKeysRef.current.has(syncVersionKey)) {
        autoSyncedKeysRef.current.add(syncVersionKey);
        void buildIsoIdCardPdfBlob(activePerson, snapshot)
          .then(({blob}) => {
            if (!cancelled) {
              return syncStudentIdPdfToR2(stu, blob);
            }
            return undefined;
          })
          .catch(() => {
            autoSyncedKeysRef.current.delete(syncVersionKey);
          });
      }
    }

    return () => {
      cancelled = true;
    };
  }, [activePerson, snapshot, workspaceTab, syncStudentIdPdfToR2]);

  const toggleCardLifecycle = (
    item: StudentRecord | TeacherRecord,
    kind: 'Student' | 'Teacher',
    action: 'revoke' | 'reissue',
  ) => {
    const nowIso = new Date().toISOString().slice(0, 10);
    const nextPatch =
      action === 'revoke'
        ? {cardStatus: 'Revoked' as const}
        : {
            cardStatus: 'Active' as const,
            cardIssuedAt: nowIso,
            cardIssuedEpoch: Date.now(),
            cardVersion: (item.cardVersion || 1) + 1,
          };
    if (kind === 'Student') {
      upsertStudent({...(item as StudentRecord), ...nextPatch});
    } else {
      upsertTeacher({...(item as TeacherRecord), ...nextPatch});
    }
    showToast(action === 'revoke' ? 'Card revoked permanently' : 'New card reissued');
  };

  const duplicateNameSet = useMemo(() => {
    const counts = new Map<string, number>();
    list.forEach((p) => {
      const k = p.fullName.trim().toLowerCase();
      counts.set(k, (counts.get(k) || 0) + 1);
    });
    return counts;
  }, [list]);

  const resolveUniqueFilename = (fullName: string, id: string) => {
    const clean = fullName.replace(/[^A-Za-z0-9\s_-]+/g, '').trim() || id;
    const isDup = (duplicateNameSet.get(fullName.trim().toLowerCase()) || 0) > 1;
    return isDup ? `${clean} (${id}).pdf` : `${clean}.pdf`;
  };

  const handleSinglePdf = async (preferShare = false) => {
    if (!activePerson) return;
    const {blob} = await buildIsoIdCardPdfBlob(activePerson, snapshot);
    if (activePerson.kind === 'Student' && activePerson.student) {
      void syncStudentIdPdfToR2(activePerson.student, blob);
    }
    const name =
      filenameDraft.trim() ||
      resolveUniqueFilename(
        activeName,
        activePerson.student?.id || activePerson.teacher?.id || 'ID',
      );
    const method = await savePdfCrossPlatform(blob, name, null, preferShare);
    showToast(method === 'share' ? `Shared ${name}` : `Saved ${name}`);
  };

  const handleBatchDownload = async (useFolderPicker: boolean) => {
    if (list.length === 0) return;
    let dirHandle: {
      getFileHandle: (name: string, opts: {create: boolean}) => Promise<{
        createWritable: () => Promise<{write: (b: Blob) => Promise<void>; close: () => Promise<void>}>;
      }>;
    } | null = null;

    if (useFolderPicker && 'showDirectoryPicker' in window) {
      try {
        dirHandle = await (window as unknown as {
          showDirectoryPicker: () => Promise<typeof dirHandle>;
        }).showDirectoryPicker();
      } catch {
        return;
      }
    }

    setBatchProgress({done: 0, total: list.length});
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      const input: IdCardPersonInput =
        mode === 'students'
          ? {kind: 'Student', student: p as StudentRecord}
          : {kind: 'Teacher', teacher: p as TeacherRecord};
      const {blob} = await buildIsoIdCardPdfBlob(input, snapshot);
      if (input.kind === 'Student' && input.student) {
        void syncStudentIdPdfToR2(input.student, blob);
      }
      const fname = resolveUniqueFilename(p.fullName, p.id);
      await savePdfCrossPlatform(blob, fname, dirHandle);
      setBatchProgress({done: i + 1, total: list.length});
      if (i < list.length - 1) {
        await new Promise((r) => setTimeout(r, 400));
      }
    }
    setBatchProgress(null);
    showToast(`Exported ${list.length} ISO ID-1 PDF card(s)`);
  };

  const handleBatchSinglePdf = async () => {
    if (!isAdmin || list.length === 0) return;
    setBatchProgress({done: 0, total: list.length});
    try {
      const people: IdCardPersonInput[] = list.map((p) =>
        mode === 'students'
          ? {kind: 'Student', student: p as StudentRecord}
          : {kind: 'Teacher', teacher: p as TeacherRecord},
      );
      const secLabel =
        mode === 'students'
          ? visibleFolders.find((f) => f.id === folderId)?.label || folderId
          : 'Teachers';
      const {blob, filename} = await buildSectionBatchIdCardsPdfBlob(
        people,
        snapshot,
        secLabel,
        (done, total) => setBatchProgress({done, total}),
      );
      await savePdfCrossPlatform(blob, filename);
      showToast(`Saved ${filename} (${list.length} page${list.length === 1 ? '' : 's'})`);
      // Also export & sync each individual student's full two-sided PDF to R2 for @BiftuBariSchoolBot
      if (mode === 'students') {
        void handleSyncAllIssuedIdsToCloud(students);
      }
    } catch {
      showToast('Could not generate combined batch PDF.');
    } finally {
      setBatchProgress(null);
    }
  };

  const handleSyncAllIssuedIdsToCloud = async (targetStudents?: StudentRecord[]) => {
    const scope = (targetStudents ?? students).filter(
      (s) => !s.deletedAt && (isAdmin || isHomeroomForFolder(s.folderId)),
    );
    if (scope.length === 0 || cloudSyncProgress) return;
    const BATCH_SIZE = 3;
    setCloudSyncFailures([]);
    setCloudSyncProgress({done: 0, total: scope.length});
    let completed = 0;
    let uploaded = 0;
    let queued = 0;
    const failed: Array<{student: StudentRecord; reason: string}> = [];

    try {
      for (let start = 0; start < scope.length; start += BATCH_SIZE) {
        const chunk = scope.slice(start, start + BATCH_SIZE);
        await Promise.all(
          chunk.map(async (stu) => {
            try {
              const {blob} = await buildIsoIdCardPdfBlob({kind: 'Student', student: stu}, snapshot);
              const result = await syncStudentIdPdfToR2(stu, blob);
              if (result === 'uploaded') {
                uploaded++;
              } else if (result === 'queued') {
                queued++;
                if (typeof navigator !== 'undefined' && navigator.onLine) {
                  failed.push({student: stu, reason: 'Upload failed — queued for retry'});
                }
              }
            } catch (err) {
              failed.push({
                student: stu,
                reason: err instanceof Error && err.message ? err.message : 'PDF render/upload error',
              });
            } finally {
              completed++;
              setCloudSyncProgress({done: completed, total: scope.length});
            }
          }),
        );
      }

      setCloudSyncFailures(failed);
      if (failed.length > 0) {
        showToast(
          `Synced ${uploaded} ID(s); ${failed.length} failed — use Retry below to finish.`,
        );
      } else if (uploaded > 0 && queued === 0) {
        showToast(`Synced ${uploaded} official ID PDF(s) to Cloud for @BiftuBariSchoolBot`);
      } else if (queued > 0) {
        showToast(`Uploaded ${uploaded}, queued ${queued} ID PDF(s) offline for sync`);
      }
    } finally {
      setCloudSyncProgress(null);
    }
  };

  const handleRetrySingleStudentSync = async (student: StudentRecord) => {
    if (retryingStudentId || cloudSyncProgress) return;
    setRetryingStudentId(student.id);
    try {
      const {blob} = await buildIsoIdCardPdfBlob({kind: 'Student', student}, snapshot);
      const result = await syncStudentIdPdfToR2(student, blob, true);
      if (result === 'uploaded') {
        setCloudSyncFailures((prev) => prev.filter((item) => item.student.id !== student.id));
        showToast(`Synced ${student.fullName} (${student.id}) to Cloud`);
      } else {
        showToast(`Could not upload ${student.fullName} yet — still queued for retry.`);
      }
    } catch {
      showToast(`Retry failed for ${student.fullName}.`);
    } finally {
      setRetryingStudentId(null);
    }
  };

  const cloudReadyCount = useMemo(
    () =>
      students.filter((s) => Boolean(s.idCardPdfR2Key && s.idCardPdfR2Key === `id-cards/${s.id}.pdf`))
        .length,
    [students],
  );
  const queuedInSectionCount = useMemo(
    () => students.filter((s) => queuedPdfIds.includes(s.id)).length,
    [students, queuedPdfIds],
  );

  // Report card data
  const sectionReportCards = useMemo(() => {
    if (!rcFolderId) return [];
    if (!isAdmin && !isHomeroomForFolder(rcFolderId)) return [];
    return computeSectionReportCards(snapshot, rcFolderId, rcYear, rcSemester);
  }, [snapshot, rcFolderId, rcYear, rcSemester, isAdmin, isHomeroomForFolder]);

  const selectedReportCards = useMemo(() => {
    if (rcStudentId === 'ALL') return sectionReportCards;
    const match = sectionReportCards.find((c) => c.student.id === rcStudentId);
    return match ? [match] : sectionReportCards.slice(0, 1);
  }, [sectionReportCards, rcStudentId]);

  const previewReportCard = selectedReportCards[0] || null;
  const directorSignatory = useMemo(() => resolveDirectorSignatory(snapshot), [snapshot]);
  const effectiveLogo = getEffectiveSchoolLogo(settings);
  const issuedDateLabel = formatDualDate(new Date());

  const handleDownloadReportCardsPdf = async (preferShare = false) => {
    if (selectedReportCards.length === 0) return;
    setRcBusy({done: 0, total: selectedReportCards.length});
    try {
      const {blob, filename} = await buildReportCardsPdfBlob(
        selectedReportCards,
        snapshot,
        (done, total) => setRcBusy({done, total}),
      );
      const method = await savePdfCrossPlatform(blob, filename, null, preferShare);
      showToast(
        method === 'share'
          ? `Shared ${filename}`
          : `Saved ${filename} (${selectedReportCards.length} card${selectedReportCards.length === 1 ? '' : 's'})`,
      );
    } catch {
      showToast('Could not generate Official Report Card PDF.');
    } finally {
      setRcBusy(null);
    }
  };

  // Monthly attendance register data
  const registerData = useMemo(() => {
    if (!regFolderId) return null;
    if (!isAdmin && !isHomeroomForFolder(regFolderId)) return null;
    return buildMonthlyAttendanceRegister(snapshot, regFolderId, regMonthIso);
  }, [snapshot, regFolderId, regMonthIso, isAdmin, isHomeroomForFolder]);

  const handleExportRegisterPdf = async (preferShare = false) => {
    if (!registerData) return;
    const {blob, filename} = buildMonthlyAttendanceRegisterPdfBlob(registerData, snapshot);
    const method = await savePdfCrossPlatform(blob, filename, null, preferShare);
    showToast(method === 'share' ? `Shared ${filename}` : `Saved ${filename}`);
  };

  const handleExportRegisterXlsx = () => {
    if (!registerData) return;
    const filename = exportMonthlyAttendanceRegisterXlsx(registerData);
    showToast(`Exported ${filename}`);
  };

  const canShareFiles =
    typeof navigator !== 'undefined' && typeof navigator.canShare === 'function';
  const hasDirPicker = typeof window !== 'undefined' && 'showDirectoryPicker' in window;

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      <TermReadinessBanner compact />

      {/* Workspace Mode Switcher */}
      <div className="no-print bb-card rounded-2xl p-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          {isAdmin && (
            <button
              type="button"
              onClick={() => setWorkspaceTab('id-cards')}
              className="min-h-[44px] px-4 rounded-xl text-xs font-bold border inline-flex items-center gap-2 transition-colors"
              style={
                workspaceTab === 'id-cards'
                  ? {
                      backgroundColor: 'var(--brand-primary)',
                      color: '#FFFFFF',
                      borderColor: 'transparent',
                    }
                  : {borderColor: 'var(--border-subtle)', color: 'var(--text-primary)'}
              }
            >
              <IdCard className="w-4 h-4" />
              <span>ID Cards &amp; Studio</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setWorkspaceTab('report-cards')}
            className="min-h-[44px] px-4 rounded-xl text-xs font-bold border inline-flex items-center gap-2 transition-colors"
            style={
              workspaceTab === 'report-cards'
                ? {
                    backgroundColor: 'var(--brand-primary)',
                    color: '#FFFFFF',
                    borderColor: 'transparent',
                  }
                : {borderColor: 'var(--border-subtle)', color: 'var(--text-primary)'}
            }
          >
            <Award className="w-4 h-4" />
            <span>Official Report Cards</span>
          </button>
          <button
            type="button"
            onClick={() => setWorkspaceTab('official-transcript')}
            className="min-h-[44px] px-4 rounded-xl text-xs font-bold border inline-flex items-center gap-2 transition-colors"
            style={
              workspaceTab === 'official-transcript'
                ? {
                    backgroundColor: 'var(--brand-primary)',
                    color: '#FFFFFF',
                    borderColor: 'transparent',
                  }
                : {borderColor: 'var(--border-subtle)', color: 'var(--text-primary)'}
            }
          >
            <ScrollText className="w-4 h-4" />
            <span>Official Transcript &amp; Leaving Cert</span>
          </button>
          <button
            type="button"
            onClick={() => setWorkspaceTab('exam-tickets')}
            className="min-h-[44px] px-4 rounded-xl text-xs font-bold border inline-flex items-center gap-2 transition-colors"
            style={
              workspaceTab === 'exam-tickets'
                ? {
                    backgroundColor: 'var(--brand-primary)',
                    color: '#FFFFFF',
                    borderColor: 'transparent',
                  }
                : {borderColor: 'var(--border-subtle)', color: 'var(--text-primary)'}
            }
          >
            <Ticket className="w-4 h-4" />
            <span>Exam Hall Tickets &amp; Seating Roster</span>
          </button>
          <button
            type="button"
            onClick={() => setWorkspaceTab('attendance-register')}
            className="min-h-[44px] px-4 rounded-xl text-xs font-bold border inline-flex items-center gap-2 transition-colors"
            style={
              workspaceTab === 'attendance-register'
                ? {
                    backgroundColor: 'var(--brand-primary)',
                    color: '#FFFFFF',
                    borderColor: 'transparent',
                  }
                : {borderColor: 'var(--border-subtle)', color: 'var(--text-primary)'}
            }
          >
            <ClipboardList className="w-4 h-4" />
            <span>Monthly Attendance Register</span>
          </button>
        </div>
        {!isAdmin && (
          <span
            className="px-2.5 py-1 rounded-md border text-[11px] font-semibold"
            style={{
              backgroundColor: 'var(--brand-soft)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--brand-primary)',
            }}
          >
            Homeroom Section Scoped
          </span>
        )}
      </div>

      {/* TAB 1: ID CARDS & STUDIO (Admin Only) */}
      {isAdmin && workspaceTab === 'id-cards' && (
        <>
          <div className="no-print bb-card rounded-2xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setMode('students');
                    setSelectedId('');
                  }}
                  className="min-h-[44px] px-4 rounded-xl text-xs font-bold border"
                  style={
                    mode === 'students'
                      ? {
                          backgroundColor: 'var(--brand-primary)',
                          color: '#FFFFFF',
                          borderColor: 'transparent',
                        }
                      : {borderColor: 'var(--border-subtle)'}
                  }
                >
                  Student ID Cards
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('teachers');
                    setSelectedId('');
                  }}
                  className="min-h-[44px] px-4 rounded-xl text-xs font-bold border"
                  style={
                    mode === 'teachers'
                      ? {
                          backgroundColor: 'var(--brand-primary)',
                          color: '#FFFFFF',
                          borderColor: 'transparent',
                        }
                      : {borderColor: 'var(--border-subtle)'}
                  }
                >
                  Teacher Staff ID Cards
                </button>
              </div>

              <div className="flex flex-wrap gap-2">
                {mode === 'students' && (
                  <select
                    value={folderId}
                    onChange={(e) => {
                      setFolderId(e.target.value);
                      setSelectedId('');
                    }}
                    className="bb-input sm:w-56"
                  >
                    {visibleFolders.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs"
                >
                  <Printer className="w-4 h-4" />
                  <span>Print Sheet</span>
                </button>
              </div>
            </div>

            <SearchBox
              stableKey="print-search-input"
              value={printQuery}
              onChange={setPrintQuery}
              placeholder={`Search ${mode === 'students' ? 'student' : 'faculty'} name, ID, or card status...`}
              ariaLabel="Search card holders"
              actions={
                <button
                  type="button"
                  onClick={() => setScannerOpen(true)}
                  className="shrink-0 min-h-[44px] bb-btn-secondary inline-flex items-center justify-center gap-1.5 text-xs whitespace-nowrap"
                >
                  <ScanLine className="w-4 h-4" />
                  <span>Scan QR Code</span>
                </button>
              }
            />

            <div
              id="print-batch-export"
              className={`scroll-target pt-2 border-t flex flex-wrap gap-2 rounded-xl transition-shadow ${
                activeTab === 'batch-pdf' ? 'ring-2 ring-[var(--brand-accent)] p-2 -mx-2' : ''
              }`}
              style={{borderColor: 'var(--border-subtle)'}}
            >
              <button
                type="button"
                disabled={Boolean(batchProgress) || list.length === 0}
                onClick={() => void handleBatchSinglePdf()}
                className="bb-btn-primary inline-flex items-center gap-1.5 text-xs"
              >
                <Printer className="w-4 h-4" />
                <span>Batch Print Section IDs (1 PDF · {list.length})</span>
              </button>
              <button
                type="button"
                disabled={Boolean(batchProgress) || list.length === 0}
                onClick={() => handleBatchDownload(false)}
                className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs"
              >
                <Download className="w-4 h-4" />
                <span>Download Separate PDFs ({list.length})</span>
              </button>
              {hasDirPicker && (
                <button
                  type="button"
                  disabled={Boolean(batchProgress) || list.length === 0}
                  onClick={() => handleBatchDownload(true)}
                  className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs"
                >
                  <FolderOutput className="w-4 h-4" />
                  <span>Save Batch to Folder</span>
                </button>
              )}
              {mode === 'students' && (
                <button
                  type="button"
                  onClick={() => exportFailingStudentsPdf(snapshot, folderId)}
                  className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs"
                >
                  <FileText className="w-4 h-4" />
                  <span>Failing Students PDF</span>
                </button>
              )}
              {mode === 'students' && (
                <button
                  type="button"
                  disabled={Boolean(cloudSyncProgress) || Boolean(batchProgress) || students.length === 0}
                  onClick={() => void handleSyncAllIssuedIdsToCloud()}
                  className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs"
                >
                  <RefreshCw className={`w-4 h-4 ${cloudSyncProgress ? 'animate-spin' : ''}`} />
                  <span>
                    {cloudSyncProgress
                      ? `Syncing Cloud IDs ${cloudSyncProgress.done}/${cloudSyncProgress.total}...`
                      : `Sync All Issued IDs to Cloud (Telegram Bot)`}
                  </span>
                </button>
              )}
            </div>

            {mode === 'students' && students.length > 0 && (
              <div
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl border text-xs"
                style={{
                  backgroundColor:
                    cloudReadyCount === students.length
                      ? 'var(--status-success-bg)'
                      : 'var(--brand-soft)',
                  borderColor:
                    cloudReadyCount === students.length
                      ? 'var(--status-success-border)'
                      : 'var(--border-subtle)',
                  color:
                    cloudReadyCount === students.length
                      ? 'var(--status-success-text)'
                      : 'var(--text-primary)',
                }}
              >
                <span className="inline-flex items-center gap-1.5 font-semibold tabular-data">
                  {cloudReadyCount === students.length ? (
                    <Cloud className="w-4 h-4 shrink-0" />
                  ) : (
                    <CloudOff className="w-4 h-4 shrink-0" />
                  )}
                  <span>
                    {cloudReadyCount} / {students.length} Official ID PDFs stored in Cloud (R2) for @BiftuBariSchoolBot
                    {queuedInSectionCount > 0 ? ` · ${queuedInSectionCount} queued offline` : ''}
                  </span>
                </span>
                <span className="text-[11px] font-medium" style={{color: 'var(--text-muted)'}}>
                  {cloudReadyCount === students.length
                    ? 'All issued IDs ready for instant bot download'
                    : 'Students without uploaded PDFs see an awaiting-issue notice'}
                </span>
              </div>
            )}

            {(batchProgress || cloudSyncProgress) && (
              <div className="space-y-1">
                <div className="text-xs font-medium tabular-data">
                  {cloudSyncProgress
                    ? `Syncing ${cloudSyncProgress.done} / ${cloudSyncProgress.total} Official IDs to Cloud...`
                    : `Generating PDF ${batchProgress?.done} / ${batchProgress?.total}...`}
                </div>
                <div className="w-full h-2 rounded-full bg-slate-200 overflow-hidden">
                  <div
                    className="h-full bg-[#0B3B8C] transition-all"
                    style={{
                      width: `${
                        cloudSyncProgress
                          ? (cloudSyncProgress.done / Math.max(1, cloudSyncProgress.total)) * 100
                          : ((batchProgress?.done || 0) / Math.max(1, batchProgress?.total || 1)) * 100
                      }%`,
                    }}
                  />
                </div>
              </div>
            )}

            {mode === 'students' && cloudSyncFailures.length > 0 && !cloudSyncProgress && (
              <div
                className="rounded-xl border p-3 space-y-2 text-xs"
                style={{
                  backgroundColor: 'var(--status-warning-bg)',
                  borderColor: 'var(--status-warning-border)',
                  color: 'var(--status-warning-text)',
                }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold">
                    {cloudSyncFailures.length} Official ID upload(s) need retry
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      void handleSyncAllIssuedIdsToCloud(
                        cloudSyncFailures.map((item) => item.student),
                      )
                    }
                    className="bb-btn-secondary text-[11px] min-h-[32px] px-2.5 inline-flex items-center gap-1"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Retry All Failed</span>
                  </button>
                </div>
                <ul className="divide-y max-h-40 overflow-y-auto" style={{borderColor: 'var(--status-warning-border)'}}>
                  {cloudSyncFailures.map(({student: failedStu, reason}) => (
                    <li
                      key={failedStu.id}
                      className="py-1.5 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold truncate">{failedStu.fullName}</div>
                        <div className="text-[11px] opacity-80 truncate tabular-data">
                          {failedStu.id} • {reason}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={retryingStudentId === failedStu.id}
                        onClick={() => void handleRetrySingleStudentSync(failedStu)}
                        className="shrink-0 bb-btn-secondary text-[11px] min-h-[32px] px-2.5 inline-flex items-center gap-1"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${retryingStudentId === failedStu.id ? 'animate-spin' : ''}`}
                        />
                        <span>Retry</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <section
              id="print-manage-id"
              className={`scroll-target no-print lg:col-span-5 bb-card rounded-2xl p-4 space-y-2 max-h-[680px] overflow-y-auto transition-shadow ${
                activeTab === 'manage-id' ? 'ring-2 ring-[var(--brand-accent)]' : ''
              }`}
            >
              <h3 className="text-xs font-bold uppercase tracking-wide px-1" style={{color: 'var(--text-muted)'}}>
                Manage {mode === 'students' ? 'Students' : 'Faculty'} ({filteredList.length})
              </h3>
              {filteredList.map((p) => {
                const selected = (activePerson?.student?.id || activePerson?.teacher?.id) === p.id;
                const lifecycle =
                  p.cardStatus === 'Revoked'
                    ? 'REVOKED'
                    : p.registrationStatus === 'Transferred'
                      ? 'TRANSFERRED'
                      : p.registrationStatus === 'Withdrawn'
                        ? 'WITHDRAWN'
                        : p.cardStatus === 'Expired'
                          ? 'EXPIRED'
                          : 'ACTIVE';
                const tone =
                  lifecycle === 'ACTIVE'
                    ? {
                        bg: 'var(--status-success-bg)',
                        fg: 'var(--status-success-text)',
                        border: 'var(--status-success-border)',
                      }
                    : lifecycle === 'TRANSFERRED'
                      ? {
                          bg: 'var(--status-warning-bg)',
                          fg: 'var(--status-warning-text)',
                          border: 'var(--status-warning-border)',
                        }
                      : {
                          bg: 'var(--status-danger-bg)',
                          fg: 'var(--status-danger-text)',
                          border: 'var(--status-danger-border)',
                        };
                return (
                  <div
                    key={p.id}
                    onClick={() => setSelectedId(p.id)}
                    className="p-3 rounded-xl border cursor-pointer space-y-2 transition-colors"
                    style={{
                      backgroundColor: selected ? 'var(--brand-soft)' : 'var(--surface-elevated)',
                      borderColor: selected ? 'var(--brand-primary)' : 'var(--border-subtle)',
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-sm font-semibold truncate">
                          <HighlightText text={p.fullName} query={printQuery} />
                        </div>
                        <div className="text-[11px] tabular-data flex flex-wrap items-center gap-1.5" style={{color: 'var(--text-muted)'}}>
                          <span>{p.id} · Card {p.cardStatus}</span>
                          {mode === 'students' && (() => {
                            const stu = p as StudentRecord;
                            const inCloud = Boolean(stu.idCardPdfR2Key && stu.idCardPdfR2Key === `id-cards/${stu.id}.pdf`);
                            const isQueued = queuedPdfIds.includes(stu.id);
                            if (inCloud) {
                              return (
                                <span
                                  className="inline-flex items-center gap-1 font-semibold"
                                  style={{color: 'var(--status-success-text)'}}
                                >
                                  <Cloud className="w-3 h-3" /> Cloud Ready
                                </span>
                              );
                            }
                            if (isQueued) {
                              return (
                                <span
                                  className="inline-flex items-center gap-1 font-semibold"
                                  style={{color: 'var(--status-warning-text)'}}
                                >
                                  <RefreshCw className="w-3 h-3" /> Queued
                                </span>
                              );
                            }
                            return (
                              <span className="inline-flex items-center gap-1 font-medium">
                                <CloudOff className="w-3 h-3" /> Not in Cloud
                              </span>
                            );
                          })()}
                        </div>
                      </div>
                      <span
                        className="shrink-0 px-2 py-0.5 rounded-md border text-[10px] font-bold tracking-wide"
                        style={{
                          backgroundColor: tone.bg,
                          color: tone.fg,
                          borderColor: tone.border,
                        }}
                      >
                        {lifecycle}
                      </span>
                    </div>
                  </div>
                );
              })}
            </section>

            <section className="lg:col-span-7 bb-card rounded-2xl p-5 space-y-4">
              {!activePerson ? (
                <p className="text-sm text-center py-12" style={{color: 'var(--text-muted)'}}>
                  Select a student or teacher to preview their ISO/IEC 7810 ID-1 card.
                </p>
              ) : (
                <>
                  <div
                    id="print-edit-id"
                    className={`scroll-target no-print flex flex-col sm:flex-row sm:items-end gap-2 justify-between rounded-xl transition-shadow ${
                      activeTab === 'edit-id' ? 'ring-2 ring-[var(--brand-accent)] p-2 -mx-2' : ''
                    }`}
                  >
                    <div className="flex-1 min-w-0">
                      <label className="block text-[11px] font-semibold mb-1" style={{color: 'var(--text-muted)'}}>
                        PDF Filename
                      </label>
                      <input
                        value={filenameDraft}
                        onChange={(e) => setFilenameDraft(e.target.value)}
                        className="bb-input w-full"
                        placeholder="e.g., Chaltu Gemechu Tadesse"
                      />
                    </div>
                    <div className="flex flex-wrap gap-2 items-end pt-2 sm:pt-0">
                      <button
                        type="button"
                        onClick={() => setEditingHolder(true)}
                        className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs"
                      >
                        <Pencil className="w-4 h-4" />
                        <span>Edit Details &amp; Photo</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSinglePdf(false)}
                        className="bb-btn-primary inline-flex items-center gap-1.5 text-xs"
                      >
                        <Download className="w-4 h-4" />
                        <span>Save A4 PDF</span>
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          const url =
                            activePerson.kind === 'Student' && activePerson.student
                              ? buildStudentVerificationUrl(activePerson.student)
                              : activePerson.teacher
                                ? buildTeacherVerificationUrl(activePerson.teacher)
                                : '';
                          if (!url) return;
                          try {
                            await navigator.clipboard.writeText(url);
                            showToast('Verification link copied');
                          } catch {
                            showToast('Could not copy link');
                          }
                        }}
                        className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs"
                      >
                        <Copy className="w-4 h-4" />
                        <span>Copy Link</span>
                      </button>
                      {canShareFiles && (
                        <button
                          type="button"
                          onClick={() => handleSinglePdf(true)}
                          className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs"
                        >
                          <Share2 className="w-4 h-4" />
                          <span>Share</span>
                        </button>
                      )}
                      {activePerson.kind === 'Student' && activePerson.student && (
                        <button
                          type="button"
                          onClick={() => exportDossierPdf(activePerson.student!, snapshot)}
                          className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs"
                        >
                          <FileText className="w-4 h-4" />
                          <span>Dossier PDF</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {(activePerson.student || activePerson.teacher) && (
                    <div className="no-print flex flex-wrap gap-2 pt-2 border-t" style={{borderColor: 'var(--border-subtle)'}}>
                      <button
                        type="button"
                        onClick={() =>
                          toggleCardLifecycle(
                            (activePerson.student || activePerson.teacher)!,
                            activePerson.kind,
                            'revoke',
                          )
                        }
                        className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs"
                        style={{color: 'var(--status-danger-text)'}}
                      >
                        <Ban className="w-4 h-4" />
                        <span>Revoke Card</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          toggleCardLifecycle(
                            (activePerson.student || activePerson.teacher)!,
                            activePerson.kind,
                            'reissue',
                          )
                        }
                        className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs"
                      >
                        <RefreshCw className="w-4 h-4" />
                        <span>Reissue New Card</span>
                      </button>
                    </div>
                  )}

                  <div
                    id="print-show-id"
                    className={`scroll-target space-y-4 print-sheet rounded-xl transition-shadow ${
                      activeTab === 'show-id' ? 'ring-2 ring-[var(--brand-accent)] p-2 -mx-2' : ''
                    }`}
                  >
                    {!previewFaces ? (
                      <p className="text-xs py-8 text-center" style={{color: 'var(--text-muted)'}}>
                        Rendering ISO/IEC 7810 ID-1 card preview...
                      </p>
                    ) : (
                      <>
                        <div>
                          <div className="text-[11px] font-bold tracking-wider mb-1.5" style={{color: 'var(--text-muted)'}}>
                            FRONT SIDE — 85.60mm × 53.98mm
                          </div>
                          <img
                            src={previewFaces.front}
                            alt="ID Card Front"
                            className="w-full max-w-[520px] rounded-[14px] ring-1 ring-slate-900/10 shadow-[0_14px_34px_-12px_rgba(11,37,69,0.28)]"
                          />
                        </div>
                        <div>
                          <div className="text-[11px] font-bold tracking-wider mb-1.5" style={{color: 'var(--text-muted)'}}>
                            BACK SIDE — 85.60mm × 53.98mm
                          </div>
                          <img
                            src={previewFaces.back}
                            alt="ID Card Back"
                            className="w-full max-w-[520px] rounded-[14px] ring-1 ring-slate-900/10 shadow-[0_14px_34px_-12px_rgba(11,37,69,0.28)]"
                          />
                        </div>
                      </>
                    )}
                  </div>
                </>
              )}
            </section>
          </div>
        </>
      )}

      {/* TAB 2: OFFICIAL ETHIOPIAN SECONDARY-SCHOOL REPORT CARD GENERATOR (Admin & Homeroom) */}
      {workspaceTab === 'report-cards' && (
        <div className="space-y-5">
          <div className="no-print bb-card rounded-2xl p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-base sm:text-lg font-extrabold" style={{color: 'var(--text-primary)'}}>
                  Official Ethiopian Secondary-School Report Cards
                </h2>
                <p className="text-xs mt-0.5" style={{color: 'var(--text-muted)'}}>
                  A4 printable student report cards with Semester 1, Semester 2, Yearly Average, class rank, attendance, conduct, school seal &amp; director signature.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={selectedReportCards.length === 0}
                  onClick={() => window.print()}
                  className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs"
                >
                  <Printer className="w-4 h-4" />
                  <span>Print ({selectedReportCards.length})</span>
                </button>
                <button
                  type="button"
                  disabled={Boolean(rcBusy) || selectedReportCards.length === 0}
                  onClick={() => void handleDownloadReportCardsPdf(false)}
                  className="bb-btn-primary inline-flex items-center gap-1.5 text-xs"
                >
                  <Download className="w-4 h-4" />
                  <span>
                    {rcBusy
                      ? `Building ${rcBusy.done}/${rcBusy.total}...`
                      : rcStudentId === 'ALL'
                        ? `Generate Section Term Report Cards (PDF)`
                        : 'Download Report Card PDF'}
                  </span>
                </button>
                {canShareFiles && (
                  <button
                    type="button"
                    disabled={Boolean(rcBusy) || selectedReportCards.length === 0}
                    onClick={() => void handleDownloadReportCardsPdf(true)}
                    className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs"
                  >
                    <Share2 className="w-4 h-4" />
                    <span>Share PDF</span>
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-semibold mb-1" style={{color: 'var(--text-muted)'}}>
                  Grade &amp; Section
                </label>
                <select
                  value={rcFolderId}
                  onChange={(e) => {
                    setRcFolderId(e.target.value);
                    setRcStudentId('ALL');
                  }}
                  className="bb-input w-full"
                >
                  {scopedAcademicFolders.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1" style={{color: 'var(--text-muted)'}}>
                  Semester / Term
                </label>
                <select
                  value={rcSemester}
                  onChange={(e) => setRcSemester(e.target.value as ReportCardSemester)}
                  className="bb-input w-full"
                >
                  <option value="S1">Semester 1 (S1)</option>
                  <option value="S2">Semester 2 (S2)</option>
                  <option value="Annual">Annual (S1 + S2)</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1" style={{color: 'var(--text-muted)'}}>
                  Academic Year (E.C.)
                </label>
                <select
                  value={rcYear}
                  onChange={(e) => setRcYear(e.target.value)}
                  className="bb-input w-full tabular-data"
                >
                  {availableAcademicYears.map((yr) => (
                    <option key={yr} value={yr}>
                      {yr} E.C.
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1" style={{color: 'var(--text-muted)'}}>
                  Student Scope
                </label>
                <select
                  value={rcStudentId}
                  onChange={(e) => setRcStudentId(e.target.value)}
                  className="bb-input w-full"
                >
                  <option value="ALL">
                    All Students in Section ({sectionReportCards.length})
                  </option>
                  {sectionReportCards.map((c) => (
                    <option key={c.student.id} value={c.student.id}>
                      #{c.rollNumber} · {c.student.fullName} ({c.student.id})
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {sectionReportCards.length === 0 ? (
            <div className="bb-card rounded-2xl p-8 text-center text-sm" style={{color: 'var(--text-muted)'}}>
              No active students found in the selected section.
            </div>
          ) : (
            <>
              {previewReportCard && (
                <div className="no-print space-y-2">
                  <div className="flex items-center justify-between px-1 text-xs" style={{color: 'var(--text-muted)'}}>
                    <span>
                      Previewing <strong>{previewReportCard.student.fullName}</strong> (#{previewReportCard.rollNumber})
                      {rcStudentId === 'ALL' && sectionReportCards.length > 1
                        ? ` — printing/exporting will include all ${sectionReportCards.length} students`
                        : ''}
                    </span>
                    <span className="tabular-data">A4 Portrait · 210 × 297 mm</span>
                  </div>
                  <ReportCardSheet
                    card={previewReportCard}
                    schoolName={settings.schoolName}
                    logoUrl={effectiveLogo}
                    schoolStamp={settings.media.schoolStamp}
                    directorSignature={settings.media.directorSignature}
                    directorName={directorSignatory.fullName}
                    directorTitle={directorSignatory.roleTitle}
                    issuedLabel={issuedDateLabel}
                  />
                </div>
              )}

              {/* Dedicated print-only full batch render for window.print() */}
              <div className="print-only space-y-8">
                {selectedReportCards.map((card) => (
                  <div key={card.student.id} style={{pageBreakAfter: 'always'}}>
                    <ReportCardSheet
                      card={card}
                      schoolName={settings.schoolName}
                      logoUrl={effectiveLogo}
                      schoolStamp={settings.media.schoolStamp}
                      directorSignature={settings.media.directorSignature}
                      directorName={directorSignatory.fullName}
                      directorTitle={directorSignatory.roleTitle}
                      issuedLabel={issuedDateLabel}
                    />
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 2.5: OFFICIAL TRANSCRIPT & LEAVING CERTIFICATE STUDIO */}
      {workspaceTab === 'official-transcript' && (
        <OfficialTranscriptCertStudio scopedFolders={scopedAcademicFolders} />
      )}

      {/* TAB 2.75: EXAM ADMISSION CARDS & ROOM SEATING ROSTER */}
      {workspaceTab === 'exam-tickets' && (
        <ExamHallTicketsStudio scopedFolders={scopedAcademicFolders} />
      )}

      {/* TAB 3: MONTHLY CLASS ATTENDANCE REGISTER (Admin & Homeroom) */}
      {workspaceTab === 'attendance-register' && (
        <div className="space-y-5">
          <div className="no-print bb-card rounded-2xl p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-base sm:text-lg font-extrabold" style={{color: 'var(--text-primary)'}}>
                  Printable Monthly Class Attendance Register
                </h2>
                <p className="text-xs mt-0.5" style={{color: 'var(--text-muted)'}}>
                  Dual E.C. &amp; G.C. calendar matrix with roll numbers, Ethiopian &amp; school holiday markers, and monthly presence rates.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={!registerData || registerData.rows.length === 0}
                  onClick={() => window.print()}
                  className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs"
                >
                  <Printer className="w-4 h-4" />
                  <span>Print Register</span>
                </button>
                <button
                  type="button"
                  disabled={!registerData || registerData.rows.length === 0}
                  onClick={() => void handleExportRegisterPdf(false)}
                  className="bb-btn-primary inline-flex items-center gap-1.5 text-xs"
                >
                  <Download className="w-4 h-4" />
                  <span>Download Landscape PDF</span>
                </button>
                <button
                  type="button"
                  disabled={!registerData || registerData.rows.length === 0}
                  onClick={handleExportRegisterXlsx}
                  className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs"
                >
                  <FileSpreadsheet className="w-4 h-4" />
                  <span>Export XLSX</span>
                </button>
                {canShareFiles && (
                  <button
                    type="button"
                    disabled={!registerData || registerData.rows.length === 0}
                    onClick={() => void handleExportRegisterPdf(true)}
                    className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs"
                  >
                    <Share2 className="w-4 h-4" />
                    <span>Share PDF</span>
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold mb-1" style={{color: 'var(--text-muted)'}}>
                  Grade &amp; Section
                </label>
                <select
                  value={regFolderId}
                  onChange={(e) => setRegFolderId(e.target.value)}
                  className="bb-input w-full"
                >
                  {scopedAcademicFolders.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1" style={{color: 'var(--text-muted)'}}>
                  Month (G.C. / E.C.)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="month"
                    value={regMonthIso}
                    onChange={(e) => setRegMonthIso(e.target.value || new Date().toISOString().slice(0, 7))}
                    className="bb-input flex-1 tabular-data"
                  />
                  {registerData && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg border text-xs font-semibold shrink-0" style={{borderColor: 'var(--border-subtle)', backgroundColor: 'var(--surface-elevated)'}}>
                      <CalendarDays className="w-3.5 h-3.5 text-[#D99B26]" />
                      <span>{registerData.monthLabelEc}</span>
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>

          {registerData && (
            <div className="print-sheet bb-card rounded-2xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b" style={{borderColor: 'var(--border-subtle)'}}>
                <div>
                  <h3 className="text-sm font-extrabold">{registerData.folderLabel}</h3>
                  <div className="text-xs" style={{color: 'var(--text-muted)'}}>
                    {registerData.monthLabelGc} · {registerData.monthLabelEc}
                  </div>
                </div>
                <div className="text-[11px] font-semibold flex flex-wrap gap-2" style={{color: 'var(--text-muted)'}}>
                  <span>P = Present</span>
                  <span>A = Absent</span>
                  <span>L = Late</span>
                  <span>E = Excused</span>
                  <span className="text-amber-700">H = Holiday</span>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-[11px] border-collapse">
                  <thead>
                    <tr className="border-b" style={{borderColor: 'var(--border-subtle)', backgroundColor: 'var(--surface-elevated)'}}>
                      <th className="py-2 px-1.5 text-center font-bold tabular-data">#</th>
                      <th className="py-2 px-2 text-left font-bold min-w-[150px]">Student Name</th>
                      {registerData.days.map((col) => (
                        <th
                          key={col.isoDate}
                          title={`${col.isoDate} · ${col.ecShort}${col.holidayTitle ? ` (${col.holidayTitle})` : ''}`}
                          className="py-1.5 px-1 text-center font-bold tabular-data min-w-[26px]"
                          style={
                            col.holidayTitle
                              ? {backgroundColor: '#FEF3C7', color: '#92400E'}
                              : col.isWeekend
                                ? {backgroundColor: 'var(--surface-muted)', color: 'var(--text-muted)'}
                                : undefined
                          }
                        >
                          <div>{col.day}</div>
                          <div className="text-[9px] font-normal opacity-80">{col.weekdayShort}</div>
                        </th>
                      ))}
                      <th className="py-2 px-2 text-right font-bold tabular-data">Presence</th>
                    </tr>
                  </thead>
                  <tbody>
                    {registerData.rows.map((row) => (
                      <tr key={row.studentId} className="border-b" style={{borderColor: 'var(--border-subtle)'}}>
                        <td className="py-1.5 px-1.5 text-center tabular-data font-bold">
                          {row.rollNumber}
                        </td>
                        <td className="py-1.5 px-2 font-medium truncate max-w-[180px]">
                          {row.fullName}
                        </td>
                        {registerData.days.map((col) => {
                          const code = row.dailyCodes[col.isoDate] || '';
                          const color =
                            code === 'P'
                              ? '#065F46'
                              : code === 'A'
                                ? '#B91C1C'
                                : code === 'L'
                                  ? '#92400E'
                                  : code === 'H'
                                    ? '#B45309'
                                    : code === 'E'
                                      ? '#1D4ED8'
                                      : 'var(--text-muted)';
                          return (
                            <td
                              key={col.isoDate}
                              className="py-1.5 px-1 text-center tabular-data font-bold border-l"
                              style={{
                                borderColor: 'var(--border-subtle)',
                                color,
                                backgroundColor: col.holidayTitle
                                  ? 'rgba(254, 243, 199, 0.45)'
                                  : col.isWeekend
                                    ? 'var(--surface-muted)'
                                    : undefined,
                              }}
                            >
                              {code || '·'}
                            </td>
                          );
                        })}
                        <td className="py-1.5 px-2 text-right tabular-data font-bold">
                          {row.presencePercent !== null ? `${row.presencePercent.toFixed(0)}%` : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {scannerOpen && (
        <QrScannerModal
          onClose={() => setScannerOpen(false)}
          onVerified={(p) => showToast(`Verified: ${p.name} (${p.id})`)}
        />
      )}

      {editingHolder && activePerson && (
        <EnrollmentModal
          initialMode={activePerson.kind === 'Student' ? 'student' : 'teacher'}
          initialStudent={activePerson.kind === 'Student' ? activePerson.student || null : null}
          initialTeacher={activePerson.kind === 'Teacher' ? activePerson.teacher || null : null}
          defaultFolderId={folderId}
          onClose={() => setEditingHolder(false)}
        />
      )}
    </div>
  );
};

export default PrintCenterView;
