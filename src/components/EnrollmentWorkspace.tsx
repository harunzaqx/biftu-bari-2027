import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Calendar,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileText,
  GraduationCap,
  IdCard,
  Loader2,
  MapPin,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {IdentityPhotoCapture} from './IdentityPhotoCapture';
import {NumericInput} from './NumericInput';
import {TreeDisclosure} from './TreeDisclosure';
import {useSchool} from '../context/SchoolContext';
import {
  getSubjectPeriodsForFolder,
  subjectAppliesToFolder,
} from '../data/subjectPresets';
import type {
  AddressInfo,
  CardStatus,
  ExternalTranscriptEntry,
  PreviousTranscriptGroups,
  RegistrationStatus,
  StreamType,
  StudentRecord,
  TeacherRecord,
} from '../types/school';
import {
  ETHIOPIAN_MONTHS,
  computeAgeFromDob,
  ecToGc,
  formatDualDate,
  formatShortTime,
  gcToEc,
  todayISO,
} from '../utils/ethiopianDate';
import {queuePendingIdCardPdfUpload, uploadStudentIdPdfToR2} from '../services/syncEngine';
import {buildIsoIdCardPdfBlob, savePdfCrossPlatform} from '../utils/idCardPdf';
import {
  collectAllPersonIds,
  findMatchingStudent,
  findMatchingTeacher,
  formatAddressParts,
  formatFanGrouped,
  formatFinGrouped,
  isValidEthiopianPhone,
  normalizeFan,
  normalizeFin,
  normalizeGrade8AdmissionCode,
  normalizeOebStuCode,
  normalizePhone,
  parsePastedAddress,
  resolvePersonId,
} from '../utils/identity';

const EMPTY_ADDR: AddressInfo = {region: '', zone: '', woreda: '', town: '', kebele: ''};
const LOCAL_PRESET = 'Oromia, West Arsi Zone, Kore Woreda, Kore Town, 01 Kebele';

const STUDENT_STEPS = [
  {id: 0, short: 'Identity', title: 'Identity & Portrait'},
  {id: 1, short: 'Placement', title: 'Academic Placement & Origin'},
  {id: 2, short: 'Address', title: 'Residential & Emergency Address'},
  {id: 3, short: 'Confirm', title: 'Deduplication Check & Confirm'},
] as const;

const TEACHER_STEPS = [
  {id: 0, short: 'Identity', title: 'Staff Identity & Portrait'},
  {id: 1, short: 'Workload', title: 'Subjects, Sections & Homeroom Load'},
  {id: 2, short: 'Confirm', title: 'Deduplication Check & Confirm'},
] as const;

type EnrollmentMode = 'student' | 'teacher';
type EmploymentStatus = 'Active' | 'On Leave' | 'Transferred Out';

interface EnrollmentModalProps {
  initialMode: EnrollmentMode;
  initialStudent?: StudentRecord | null;
  initialTeacher?: TeacherRecord | null;
  defaultFolderId?: string;
  onClose: () => void;
  onSavedStudent?: (record: StudentRecord) => void;
  onSavedTeacher?: (record: TeacherRecord) => void;
  onOpenStudentProfile?: (record: StudentRecord) => void;
  onOpenTeacherProfile?: (record: TeacherRecord) => void;
}

const DRAFT_PREFIX = 'bb_enrollment_draft_v1_';

function toIsoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function advanceFocusOnEnter(e: React.KeyboardEvent<HTMLInputElement>, next?: HTMLElement | null) {
  if (e.key === 'Enter' && next) {
    e.preventDefault();
    next.focus();
  }
}

const KNOWN_PLACEHOLDER_STRINGS = new Set([
  'parent / guardian',
  'parent or legal guardian',
  'dd/mm/yyyy',
  '12 digits',
  '16 digits',
  '0911223344',
  'year e.c.',
  'avg %',
  'region',
  'zone',
  'woreda',
  'town',
  'kebele',
  'emergency contact name',
  'emergency phone',
]);

function cleanEnteredValue(val: string | undefined): string {
  const trimmed = (val || '').trim();
  if (!trimmed) return '';
  if (/^e\.g\.,?\s+/i.test(trimmed)) return '';
  if (KNOWN_PLACEHOLDER_STRINGS.has(trimmed.toLowerCase())) return '';
  return trimmed;
}

const AutoGrowTextarea: React.FC<{
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  rows?: number;
  onKeyDown?: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void;
  className?: string;
}> = ({value, onChange, placeholder, ariaLabel, rows = 2, onKeyDown, className = ''}) => {
  const ref = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.max(el.scrollHeight, rows * 24 + 28)}px`;
  }, [value, rows]);

  return (
    <textarea
      ref={ref}
      rows={rows}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={onKeyDown}
      placeholder={placeholder}
      aria-label={ariaLabel}
      className={`enroll-field enroll-textarea whitespace-pre-wrap break-words ${className}`.trim()}
    />
  );
};

const GC_MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

function isEthiopianLeapYear(ecYear: number): boolean {
  return ((ecYear % 4) + 4) % 4 === 3;
}

function getEcMonthMaxDays(ecYear: number, ecMonth: number): number {
  if (ecMonth === 13) return isEthiopianLeapYear(ecYear) ? 6 : 5;
  return 30;
}

function getGcMonthMaxDays(gcYear: number, gcMonth: number): number {
  return new Date(gcYear, gcMonth, 0).getDate();
}

function formatMaskedDateInput(raw: string): string {
  const digits = raw.replace(/\D/g, '').slice(0, 8);
  if (digits.length <= 2) return digits;
  if (digits.length <= 4) return `${digits.slice(0, 2)}/${digits.slice(2)}`;
  return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`;
}

function isoToDdMmYyyy(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  if (!m) return '';
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function ecToDdMmYyyy(ec: {year: number; month: number; day: number}): string {
  return `${String(ec.day).padStart(2, '0')}/${String(ec.month).padStart(2, '0')}/${ec.year}`;
}

const DualDobField: React.FC<{
  dob: string;
  onChange: (nextIso: string) => void;
  label?: string;
}> = ({dob, onChange, label = 'Date of Birth (E.C. / G.C.)'}) => {
  const safeIso = /^\d{4}-\d{2}-\d{2}$/.test(dob) ? dob : '2010-01-01';
  const ec = useMemo(() => gcToEc(safeIso), [safeIso]);
  const age = useMemo(() => computeAgeFromDob(safeIso), [safeIso]);

  const gcParts = useMemo(() => {
    const [y, m, d] = safeIso.split('-').map(Number);
    return {year: y || 2010, month: m || 1, day: d || 1};
  }, [safeIso]);

  const [ecText, setEcText] = useState(() => ecToDdMmYyyy(ec));
  const [gcText, setGcText] = useState(() => isoToDdMmYyyy(safeIso));
  const [ecError, setEcError] = useState('');
  const [gcError, setGcError] = useState('');
  const lastInternalIso = useRef(safeIso);

  // Sync text inputs when dob changes externally (e.g., draft restore, dropdown, or opposite calendar)
  useEffect(() => {
    if (lastInternalIso.current !== safeIso) {
      lastInternalIso.current = safeIso;
      setGcText(isoToDdMmYyyy(safeIso));
      setEcText(ecToDdMmYyyy(gcToEc(safeIso)));
      setEcError('');
      setGcError('');
    }
  }, [safeIso]);

  const ecYears = useMemo(() => {
    const currYear = gcToEc(new Date()).year;
    const list: number[] = [];
    for (let y = currYear - 5; y >= currYear - 80; y--) list.push(y);
    return list;
  }, []);

  const gcYears = useMemo(() => {
    const currYear = new Date().getFullYear();
    const list: number[] = [];
    for (let y = currYear - 5; y >= currYear - 80; y--) list.push(y);
    return list;
  }, []);

  const commitIso = (nextIso: string, syncBoth = true) => {
    lastInternalIso.current = nextIso;
    onChange(nextIso);
    if (syncBoth) {
      setGcText(isoToDdMmYyyy(nextIso));
      setEcText(ecToDdMmYyyy(gcToEc(nextIso)));
    }
    setEcError('');
    setGcError('');
  };

  const handleEcTextChange = (raw: string) => {
    const formatted = formatMaskedDateInput(raw);
    setEcText(formatted);
    if (!formatted) {
      setEcError('');
      return;
    }
    if (formatted.length < 10) {
      setEcError('Enter DD/MM/YYYY (Ethiopian Calendar).');
      return;
    }
    const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(formatted);
    if (!match) {
      setEcError('Use DD/MM/YYYY format.');
      return;
    }
    const day = Number(match[1]);
    const month = Number(match[2]);
    const year = Number(match[3]);
    if (year < 1900 || year > gcToEc(new Date()).year) {
      setEcError(`Enter a valid Ethiopian year (1900–${gcToEc(new Date()).year}).`);
      return;
    }
    if (month < 1 || month > 13) {
      setEcError('Ethiopian month must be between 01 and 13 (Pagume).');
      return;
    }
    const maxDay = getEcMonthMaxDays(year, month);
    if (day < 1 || day > maxDay) {
      setEcError(
        month === 13
          ? `Pagume in ${year} E.C. only has ${maxDay} days.`
          : `${ETHIOPIAN_MONTHS[month - 1]} only has 30 days.`,
      );
      return;
    }
    const gcDate = ecToGc(year, month, day);
    if (Number.isNaN(gcDate.getTime())) {
      setEcError('Invalid Ethiopian date.');
      return;
    }
    const nextIso = toIsoDate(gcDate);
    lastInternalIso.current = nextIso;
    onChange(nextIso);
    setGcText(isoToDdMmYyyy(nextIso));
    setEcError('');
    setGcError('');
  };

  const handleGcTextChange = (raw: string) => {
    const formatted = formatMaskedDateInput(raw);
    setGcText(formatted);
    if (!formatted) {
      setGcError('');
      return;
    }
    if (formatted.length < 10) {
      setGcError('Enter DD/MM/YYYY (Gregorian Calendar).');
      return;
    }
    const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(formatted);
    if (!match) {
      setGcError('Use DD/MM/YYYY format.');
      return;
    }
    const day = Number(match[1]);
    const month = Number(match[2]);
    const year = Number(match[3]);
    const currGcYear = new Date().getFullYear();
    if (year < 1900 || year > currGcYear) {
      setGcError(`Enter a valid Gregorian year (1900–${currGcYear}).`);
      return;
    }
    if (month < 1 || month > 12) {
      setGcError('Gregorian month must be between 01 and 12.');
      return;
    }
    const maxDay = getGcMonthMaxDays(year, month);
    if (day < 1 || day > maxDay) {
      setGcError(`${GC_MONTHS[month - 1]} ${year} only has ${maxDay} days.`);
      return;
    }
    const check = new Date(year, month - 1, day);
    if (
      Number.isNaN(check.getTime()) ||
      check.getFullYear() !== year ||
      check.getMonth() !== month - 1 ||
      check.getDate() !== day
    ) {
      setGcError('Invalid Gregorian date.');
      return;
    }
    const nextIso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    lastInternalIso.current = nextIso;
    onChange(nextIso);
    setEcText(ecToDdMmYyyy(gcToEc(nextIso)));
    setGcError('');
    setEcError('');
  };

  const updateFromEc = (year: number, month: number, day: number) => {
    const maxDay = getEcMonthMaxDays(year, month);
    const clampedDay = Math.min(Math.max(day, 1), maxDay);
    const gcDate = ecToGc(year, month, clampedDay);
    if (!Number.isNaN(gcDate.getTime())) {
      commitIso(toIsoDate(gcDate));
    }
  };

  const updateFromGc = (year: number, month: number, day: number) => {
    const maxDay = getGcMonthMaxDays(year, month);
    const clampedDay = Math.min(Math.max(day, 1), maxDay);
    const nextIso = `${year}-${String(month).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
    commitIso(nextIso);
  };

  const ecMaxDays = getEcMonthMaxDays(ec.year, ec.month);
  const gcMaxDays = getGcMonthMaxDays(gcParts.year, gcParts.month);

  return (
    <div className="space-y-2 col-span-full min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="text-xs font-semibold" style={{color: 'var(--text-primary)'}}>
          {label}
        </label>
        <span className="text-[11px] font-semibold tabular-data" style={{color: 'var(--brand-accent)'}}>
          {ec.formatted} {age !== null ? `• Age ${age}` : ''}
        </span>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
        {/* Ethiopian Calendar (E.C.) */}
        <div
          className="rounded-xl border p-3 space-y-2 min-w-0"
          style={{
            backgroundColor: 'var(--surface-elevated)',
            borderColor: ecError ? 'var(--status-danger-border)' : 'var(--border-subtle)',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wide" style={{color: 'var(--brand-primary)'}}>
              Ethiopian Calendar (E.C.)
            </span>
            <span className="text-[10px] font-medium tabular-data" style={{color: 'var(--text-muted)'}}>
              {isEthiopianLeapYear(ec.year) ? 'Leap · Pagume 6' : 'Pagume 5'}
            </span>
          </div>
          <NumericInput
            inputMode="numeric"
            allowEmpty
            autoComplete="off"
            placeholder="e.g., DD/MM/YYYY"
            aria-label="Date of birth Ethiopian Calendar DD/MM/YYYY"
            value={ecText}
            sanitize={formatMaskedDateInput}
            onRawChange={handleEcTextChange}
            onCommitString={handleEcTextChange}
            maxLength={10}
            className="enroll-field tabular-data"
          />
          {ecError && (
            <p className="text-[11px] font-medium" role="alert" style={{color: 'var(--status-danger-text)'}}>
              {ecError}
            </p>
          )}
          <div className="grid grid-cols-3 gap-1.5 min-w-0">
            <select
              aria-label="Ethiopian birth month"
              value={ec.month}
              onChange={(e) => updateFromEc(ec.year, Number(e.target.value), ec.day)}
              className="min-h-[42px] rounded-lg border px-2 text-xs min-w-0 w-full"
              style={{
                backgroundColor: 'var(--surface-card)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            >
              {ETHIOPIAN_MONTHS.map((m, idx) => (
                <option key={m} value={idx + 1}>
                  {m}
                </option>
              ))}
            </select>
            <select
              aria-label="Ethiopian birth day"
              value={Math.min(ec.day, ecMaxDays)}
              onChange={(e) => updateFromEc(ec.year, ec.month, Number(e.target.value))}
              className="min-h-[42px] rounded-lg border px-2 text-xs tabular-data min-w-0 w-full"
              style={{
                backgroundColor: 'var(--surface-card)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            >
              {Array.from({length: ecMaxDays}, (_, i) => i + 1).map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
            <select
              aria-label="Ethiopian birth year"
              value={ec.year}
              onChange={(e) => updateFromEc(Number(e.target.value), ec.month, ec.day)}
              className="min-h-[42px] rounded-lg border px-2 text-xs tabular-data min-w-0 w-full"
              style={{
                backgroundColor: 'var(--surface-card)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            >
              {!ecYears.includes(ec.year) && <option value={ec.year}>{ec.year}</option>}
              {ecYears.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Gregorian Calendar (G.C.) */}
        <div
          className="rounded-xl border p-3 space-y-2 min-w-0"
          style={{
            backgroundColor: 'var(--surface-elevated)',
            borderColor: gcError ? 'var(--status-danger-border)' : 'var(--border-subtle)',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wide" style={{color: 'var(--text-secondary)'}}>
              Gregorian Calendar (G.C.)
            </span>
            <span className="text-[10px] font-medium tabular-data" style={{color: 'var(--text-muted)'}}>
              DD/MM/YYYY
            </span>
          </div>
          <NumericInput
            inputMode="numeric"
            allowEmpty
            autoComplete="off"
            placeholder="e.g., DD/MM/YYYY"
            aria-label="Date of birth Gregorian Calendar DD/MM/YYYY"
            value={gcText}
            sanitize={formatMaskedDateInput}
            onRawChange={handleGcTextChange}
            onCommitString={handleGcTextChange}
            maxLength={10}
            className="enroll-field tabular-data"
          />
          {gcError && (
            <p className="text-[11px] font-medium" role="alert" style={{color: 'var(--status-danger-text)'}}>
              {gcError}
            </p>
          )}
          <div className="grid grid-cols-3 gap-1.5 min-w-0">
            <select
              aria-label="Gregorian birth month"
              value={gcParts.month}
              onChange={(e) => updateFromGc(gcParts.year, Number(e.target.value), gcParts.day)}
              className="min-h-[42px] rounded-lg border px-2 text-xs min-w-0 w-full"
              style={{
                backgroundColor: 'var(--surface-card)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            >
              {GC_MONTHS.map((m, idx) => (
                <option key={m} value={idx + 1}>
                  {m.slice(0, 3)}
                </option>
              ))}
            </select>
            <select
              aria-label="Gregorian birth day"
              value={Math.min(gcParts.day, gcMaxDays)}
              onChange={(e) => updateFromGc(gcParts.year, gcParts.month, Number(e.target.value))}
              className="min-h-[42px] rounded-lg border px-2 text-xs tabular-data min-w-0 w-full"
              style={{
                backgroundColor: 'var(--surface-card)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            >
              {Array.from({length: gcMaxDays}, (_, i) => i + 1).map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
            <select
              aria-label="Gregorian birth year"
              value={gcParts.year}
              onChange={(e) => updateFromGc(Number(e.target.value), gcParts.month, gcParts.day)}
              className="min-h-[42px] rounded-lg border px-2 text-xs tabular-data min-w-0 w-full"
              style={{
                backgroundColor: 'var(--surface-card)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            >
              {!gcYears.includes(gcParts.year) && <option value={gcParts.year}>{gcParts.year}</option>}
              {gcYears.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>
    </div>
  );
};

export const EnrollmentModal: React.FC<EnrollmentModalProps> = ({
  initialMode,
  initialStudent = null,
  initialTeacher = null,
  defaultFolderId,
  onClose,
  onSavedStudent,
  onSavedTeacher,
  onOpenStudentProfile,
  onOpenTeacherProfile,
}) => {
  const {
    snapshot,
    settings,
    visibleFolders,
    isAdmin,
    canEnrollStudents,
    upsertStudent,
    upsertTeacher,
    upsertStudentPortalCredential,
    setFolderMonitor,
    setFolderHomeroom,
    showToast,
  } = useSchool();

  const isEditingExisting = Boolean(initialStudent || initialTeacher);
  const [mode, setMode] = useState<EnrollmentMode>(
    isAdmin ? initialMode : 'student',
  );
  const [step, setStep] = useState(0);
  const [stepError, setStepError] = useState('');
  const [stepErrorStage, setStepErrorStage] = useState<number | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const stepErrorRef = useRef<HTMLDivElement | null>(null);
  const [mobileSummaryOpen, setMobileSummaryOpen] = useState(false);
  const [savingPdf, setSavingPdf] = useState(false);
  const [draftRestored, setDraftRestored] = useState(false);
  const [savedPersonId, setSavedPersonId] = useState<string | null>(null);
  const [stageSavedAt, setStageSavedAt] = useState<string | null>(null);
  const [keyboardCompact, setKeyboardCompact] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);

  const reportValidationError = (msg: string, targetStage?: number) => {
    setStepError(msg);
    setStepErrorStage(targetStage ?? null);
    window.setTimeout(() => {
      stepErrorRef.current?.scrollIntoView({behavior: 'smooth', block: 'center'});
    }, 30);
  };

  // Auto-collapse enrollment chrome when mobile soft keyboard reduces viewport height
  useEffect(() => {
    const vv = window.visualViewport;
    let baselineHeight = window.innerHeight;
    let inputFocused = false;

    const evaluate = () => {
      const isNarrow = window.innerWidth < 768;
      if (!isNarrow) {
        setKeyboardCompact(false);
        return;
      }
      const currentHeight = vv ? vv.height : window.innerHeight;
      if (currentHeight > baselineHeight) baselineHeight = currentHeight;
      const shrunk = currentHeight < baselineHeight * 0.78;
      setKeyboardCompact(shrunk || (inputFocused && currentHeight < window.innerHeight * 0.88));
    };

    const onFocusIn = (e: FocusEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) {
        inputFocused = true;
        evaluate();
      }
    };
    const onFocusOut = () => {
      inputFocused = false;
      window.setTimeout(evaluate, 120);
    };

    const root = dialogRef.current;
    vv?.addEventListener('resize', evaluate);
    window.addEventListener('resize', evaluate);
    root?.addEventListener('focusin', onFocusIn);
    root?.addEventListener('focusout', onFocusOut);
    evaluate();

    return () => {
      vv?.removeEventListener('resize', evaluate);
      window.removeEventListener('resize', evaluate);
      root?.removeEventListener('focusin', onFocusIn);
      root?.removeEventListener('focusout', onFocusOut);
    };
  }, []);

  // Post-save official receipt state
  const [receipt, setReceipt] = useState<{
    kind: EnrollmentMode;
    student?: StudentRecord;
    teacher?: TeacherRecord;
    savedAtIso: string;
    wasMerge: boolean;
  } | null>(null);

  const folders = isAdmin ? snapshot.classFolders : visibleFolders;
  const fallbackFolderId =
    defaultFolderId && folders.some((f) => f.id === defaultFolderId)
      ? defaultFolderId
      : folders[0]?.id || 'G9-A';

  // ==================== STUDENT STATE ====================
  const [stFullName, setStFullName] = useState(initialStudent?.fullName || '');
  const [stMotherName, setStMotherName] = useState(initialStudent?.motherName || '');
  const [stGender, setStGender] = useState<'Male' | 'Female'>(initialStudent?.gender || 'Male');
  const [stDob, setStDob] = useState(initialStudent?.dateOfBirth || '2010-01-01');
  const [stPhone, setStPhone] = useState(initialStudent?.phone || '');
  const [stFin, setStFin] = useState(initialStudent?.fin || '');
  const [stFan, setStFan] = useState(initialStudent?.fan || '');
  const [stOebStuCode, setStOebStuCode] = useState(initialStudent?.oebStuCode || '');
  const [stGrade8Code, setStGrade8Code] = useState(initialStudent?.grade8AdmissionCode || '');
  const [stPhotoRaw, setStPhotoRaw] = useState(initialStudent?.identityPhotoRaw || '');
  const [stPhotoStamped, setStPhotoStamped] = useState(initialStudent?.identityPhotoStamped || '');

  // Placement & Origin
  const initFolder = folders.find((f) => f.id === (initialStudent?.folderId || fallbackFolderId)) || folders[0];
  const [stGradeFilter, setStGradeFilter] = useState<number>(initFolder?.grade || 9);
  const [stStreamFilter, setStStreamFilter] = useState<StreamType>(initFolder?.stream || 'General');
  const [stFolderId, setStFolderId] = useState<string>(initFolder?.id || fallbackFolderId);
  const [stIsMonitor, setStIsMonitor] = useState<boolean>(Boolean(initialStudent?.isMonitor));
  const [stEnrollStatus, setStEnrollStatus] = useState<
    'Active' | 'Transferred In' | 'Transferred' | 'Withdrawn' | 'Graduated'
  >(
    initialStudent?.enrollmentType === 'Transferred In'
      ? 'Transferred In'
      : initialStudent?.registrationStatus || 'Active',
  );
  const [stCardStatus, setStCardStatus] = useState<CardStatus>(initialStudent?.cardStatus || 'Active');
  const [stOriginSchool, setStOriginSchool] = useState(initialStudent?.origin?.previousSchoolName || '');
  const [stOriginGrade, setStOriginGrade] = useState(initialStudent?.origin?.lastGradeCompleted || '');
  const [stOriginStream, setStOriginStream] = useState(initialStudent?.origin?.previousStream || 'General');
  const [stTransferCertNo, setStTransferCertNo] = useState(initialStudent?.origin?.transferCertNo || '');
  const [stPrevTranscripts, setStPrevTranscripts] = useState<PreviousTranscriptGroups>(
    initialStudent?.previousTranscripts || {
      general: [],
      naturalScience: [],
      socialScience: [],
    },
  );
  const [prevOpen, setPrevOpen] = useState(false);
  const [ptBucket, setPtBucket] = useState<'general' | 'naturalScience' | 'socialScience'>('general');
  const [ptYearEc, setPtYearEc] = useState(settings.academicYear);
  const [ptGrade, setPtGrade] = useState<number>(8);
  const [ptSchool, setPtSchool] = useState('');
  const [ptAvg, setPtAvg] = useState('');
  const [ptRemarks, setPtRemarks] = useState('');

  // Address & Emergency
  const [stPasteBox, setStPasteBox] = useState('');
  const [stAddr, setStAddr] = useState<AddressInfo>(
    initialStudent?.addressParts ||
      (initialStudent?.address ? parsePastedAddress(initialStudent.address) : EMPTY_ADDR),
  );
  const [stEmContactName, setStEmContactName] = useState(
    initialStudent?.emergencyContactName ||
      (initialStudent?.guardianName === 'Parent / Guardian' ? '' : initialStudent?.guardianName || ''),
  );
  const [stEmPhone, setStEmPhone] = useState(
    initialStudent?.emergencyContactNumber || initialStudent?.emergencyPhone || '',
  );

  // Admin-only optional Student Self-Tracking portal password (never saved to drafts or local state after hashing)
  const [stPortalPwd, setStPortalPwd] = useState('');
  const [showStPortalPwd, setShowStPortalPwd] = useState(false);
  const [stPortalPwdError, setStPortalPwdError] = useState('');
  const [stPortalPwdStatus, setStPortalPwdStatus] = useState('');

  useEffect(() => {
    const hidePwd = () => setShowStPortalPwd(false);
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') hidePwd();
    };
    window.addEventListener('blur', hidePwd);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('blur', hidePwd);
      document.removeEventListener('visibilitychange', onVisibility);
      setShowStPortalPwd(false);
      setStPortalPwd('');
    };
  }, []);

  // ==================== TEACHER STATE ====================
  const [tcFullName, setTcFullName] = useState(initialTeacher?.fullName || '');
  const [tcGender, setTcGender] = useState<'Male' | 'Female'>(initialTeacher?.gender || 'Male');
  const [tcDob, setTcDob] = useState(initialTeacher?.dateOfBirth || '1992-01-01');
  const [tcRole, setTcRole] = useState(initialTeacher?.assignedRole || '');
  const [tcQual, setTcQual] = useState(initialTeacher?.qualification || '');
  const [tcPhone, setTcPhone] = useState(initialTeacher?.phone || '');
  const [tcFin, setTcFin] = useState(initialTeacher?.fin || '');
  const [tcFan, setTcFan] = useState(initialTeacher?.fan || '');
  const [tcEmpStatus, setTcEmpStatus] = useState<EmploymentStatus>(
    initialTeacher?.employmentStatus ||
      (initialTeacher?.registrationStatus === 'Withdrawn'
        ? 'On Leave'
        : initialTeacher?.registrationStatus === 'Transferred'
          ? 'Transferred Out'
          : 'Active'),
  );
  const [tcCardStatus, setTcCardStatus] = useState<CardStatus>(initialTeacher?.cardStatus || 'Active');
  const [tcPhotoRaw, setTcPhotoRaw] = useState(initialTeacher?.identityPhotoRaw || '');
  const [tcPhotoStamped, setTcPhotoStamped] = useState(initialTeacher?.identityPhotoStamped || '');
  const [tcPasteBox, setTcPasteBox] = useState('');
  const [tcAddr, setTcAddr] = useState<AddressInfo>(
    initialTeacher?.addressParts ||
      (initialTeacher?.address ? parsePastedAddress(initialTeacher.address) : EMPTY_ADDR),
  );
  const [tcEmName, setTcEmName] = useState(initialTeacher?.emergencyContactName || '');
  const [tcEmPhone, setTcEmPhone] = useState(initialTeacher?.emergencyPhone || '');
  const [tcEmAddr, setTcEmAddr] = useState<AddressInfo>(initialTeacher?.emergencyAddress || EMPTY_ADDR);

  // Matrix Subject x Section pairs (`${subjectId}::${folderId}`)
  const initialPairs = useMemo(() => {
    if (initialTeacher?.subjectSectionPairs?.length) {
      return initialTeacher.subjectSectionPairs;
    }
    if (initialTeacher?.subjects?.length && initialTeacher?.assignedFolderIds?.length) {
      const pairs: string[] = [];
      initialTeacher.subjects.forEach((subId) => {
        initialTeacher.assignedFolderIds.forEach((fldId) => {
          const fld = snapshot.classFolders.find((f) => f.id === fldId);
          const sub = snapshot.subjects.find((s) => s.id === subId);
          if (fld && sub && subjectAppliesToFolder(sub, fld.grade, fld.stream, fld.id)) {
            pairs.push(`${subId}::${fldId}`);
          }
        });
      });
      return pairs;
    }
    return [];
  }, [initialTeacher, snapshot.classFolders, snapshot.subjects]);

  const [tcPairs, setTcPairs] = useState<string[]>(initialPairs);
  const [tcHomeroomId, setTcHomeroomId] = useState<string>(initialTeacher?.homeroomFolderId || '');

  // Focus refs for Enter-key auto-advance
  const stMotherRef = useRef<HTMLInputElement>(null);
  const stPhoneRef = useRef<HTMLInputElement>(null);
  const stFinRef = useRef<HTMLInputElement>(null);
  const stFanRef = useRef<HTMLInputElement>(null);
  const stZoneRef = useRef<HTMLInputElement>(null);
  const stWoredaRef = useRef<HTMLInputElement>(null);
  const stTownRef = useRef<HTMLInputElement>(null);
  const stKebeleRef = useRef<HTMLInputElement>(null);
  const stEmNameRef = useRef<HTMLInputElement>(null);
  const stEmPhoneRef = useRef<HTMLInputElement>(null);
  const tcZoneRef = useRef<HTMLInputElement>(null);
  const tcWoredaRef = useRef<HTMLInputElement>(null);
  const tcTownRef = useRef<HTMLInputElement>(null);
  const tcKebeleRef = useRef<HTMLInputElement>(null);
  const tcPhoneRef = useRef<HTMLInputElement>(null);
  const tcFinRef = useRef<HTMLInputElement>(null);
  const tcFanRef = useRef<HTMLInputElement>(null);

  const draftKey = `${DRAFT_PREFIX}${mode}_${mode === 'student' ? initialStudent?.id || 'new' : initialTeacher?.id || 'new'}`;

  // Restore saved draft for NEW enrollments so accidental closes never lose typed fields
  useEffect(() => {
    if (isEditingExisting) return;
    try {
      const raw = sessionStorage.getItem(draftKey);
      if (!raw) return;
      const d = JSON.parse(raw);
      if (mode === 'student' && d.stFullName !== undefined) {
        setStFullName(d.stFullName || '');
        setStMotherName(d.stMotherName || '');
        setStGender(d.stGender === 'Female' ? 'Female' : 'Male');
        setStDob(d.stDob || '2010-01-01');
        setStPhone(d.stPhone || '');
        setStFin(d.stFin || '');
        setStFan(d.stFan || '');
        if (d.stFolderId && folders.some((f) => f.id === d.stFolderId)) {
          setStFolderId(d.stFolderId);
        }
        setStAddr(d.stAddr || EMPTY_ADDR);
        setStEmContactName(d.stEmContactName || d.stGuardianName || '');
        setStEmPhone(d.stEmPhone || '');
        setStOriginSchool(d.stOriginSchool || '');
        setStOriginGrade(d.stOriginGrade || '');
        setStOriginStream(d.stOriginStream || 'General');
        setStTransferCertNo(d.stTransferCertNo || '');
        setDraftRestored(Boolean(d.stFullName || d.stFin || d.stPhone));
      } else if (mode === 'teacher' && d.tcFullName !== undefined) {
        setTcFullName(d.tcFullName || '');
        setTcGender(d.tcGender === 'Female' ? 'Female' : 'Male');
        setTcDob(d.tcDob || '1992-01-01');
        setTcRole(d.tcRole || '');
        setTcQual(d.tcQual || '');
        setTcPhone(d.tcPhone || '');
        setTcFin(d.tcFin || '');
        setTcFan(d.tcFan || '');
        setTcAddr(d.tcAddr || EMPTY_ADDR);
        setTcEmName(d.tcEmName || '');
        setTcEmPhone(d.tcEmPhone || '');
        setTcEmAddr(d.tcEmAddr || EMPTY_ADDR);
        setTcPairs(Array.isArray(d.tcPairs) ? d.tcPairs : []);
        setTcHomeroomId(d.tcHomeroomId || '');
        setDraftRestored(Boolean(d.tcFullName || d.tcPhone || d.tcFin));
      }
    } catch {
      /* ignore corrupt draft */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey]);

  // Persist typed text fields automatically to sessionStorage (excluding large photos)
  useEffect(() => {
    if (isEditingExisting || receipt) return;
    try {
      if (mode === 'student') {
        const hasAny = stFullName || stMotherName || stPhone || stFin || stFan || stOriginSchool;
        if (hasAny) {
          sessionStorage.setItem(
            draftKey,
            JSON.stringify({
              stFullName,
              stMotherName,
              stGender,
              stDob,
              stPhone,
              stFin,
              stFan,
              stFolderId,
              stAddr,
              stEmContactName,
              stEmPhone,
              stOriginSchool,
              stOriginGrade,
              stOriginStream,
              stTransferCertNo,
            }),
          );
        }
      } else {
        const hasAny = tcFullName || tcPhone || tcFin || tcFan || tcPairs.length > 0;
        if (hasAny) {
          sessionStorage.setItem(
            draftKey,
            JSON.stringify({
              tcFullName,
              tcGender,
              tcDob,
              tcRole,
              tcQual,
              tcPhone,
              tcFin,
              tcFan,
              tcAddr,
              tcEmName,
              tcEmPhone,
              tcEmAddr,
              tcPairs,
              tcHomeroomId,
            }),
          );
        }
      }
    } catch {
      /* storage quota */
    }
  }, [
    isEditingExisting,
    receipt,
    draftKey,
    mode,
    stFullName,
    stMotherName,
    stGender,
    stDob,
    stPhone,
    stFin,
    stFan,
    stFolderId,
    stAddr,
    stEmContactName,
    stEmPhone,
    stOriginSchool,
    stOriginGrade,
    stOriginStream,
    stTransferCertNo,
    tcFullName,
    tcGender,
    tcDob,
    tcRole,
    tcQual,
    tcPhone,
    tcFin,
    tcFan,
    tcAddr,
    tcEmName,
    tcEmPhone,
    tcEmAddr,
    tcPairs,
    tcHomeroomId,
  ]);

  const discardDraft = () => {
    sessionStorage.removeItem(draftKey);
    setDraftRestored(false);
    if (mode === 'student') {
      setStFullName('');
      setStMotherName('');
      setStPhone('');
      setStFin('');
      setStFan('');
      setStPhotoRaw('');
      setStPhotoStamped('');
      setStAddr(EMPTY_ADDR);
      setStEmContactName('');
      setStEmPhone('');
      setStOriginSchool('');
      setStOriginGrade('');
      setStTransferCertNo('');
    } else {
      setTcFullName('');
      setTcRole('');
      setTcQual('');
      setTcPhone('');
      setTcFin('');
      setTcFan('');
      setTcPhotoRaw('');
      setTcPhotoStamped('');
      setTcAddr(EMPTY_ADDR);
      setTcEmName('');
      setTcEmPhone('');
      setTcEmAddr(EMPTY_ADDR);
      setTcPairs([]);
      setTcHomeroomId('');
    }
    setStep(0);
    setStepError('');
    setSavedPersonId(null);
    setStageSavedAt(null);
  };

  // Canonical ID preview (read-only; NEVER consumes sequence number until save or Save Stage)
  const previewId = useMemo(() => {
    if (savedPersonId) return savedPersonId;
    if (mode === 'student') {
      if (initialStudent?.id) return initialStudent.id;
      const allIds = collectAllPersonIds(snapshot, 'Student');
      return resolvePersonId('Student', settings.academicYear, allIds);
    }
    if (initialTeacher?.id) return initialTeacher.id;
    const allIds = collectAllPersonIds(snapshot, 'Teacher');
    return resolvePersonId('Teacher', settings.academicYear, allIds);
  }, [savedPersonId, mode, initialStudent, initialTeacher, snapshot, settings.academicYear]);

  const selectedFolder = useMemo(
    () => folders.find((f) => f.id === stFolderId) || folders[0],
    [folders, stFolderId],
  );

  // Available grades/sections for Grade -> Stream -> Section cascade
  const filteredFoldersByGradeStream = useMemo(() => {
    const byGrade = folders.filter((f) => f.grade === stGradeFilter);
    if (stGradeFilter >= 11) {
      const byStream = byGrade.filter((f) => f.stream === stStreamFilter);
      return byStream.length > 0 ? byStream : byGrade;
    }
    return byGrade.length > 0 ? byGrade : folders;
  }, [folders, stGradeFilter, stStreamFilter]);

  const existingMonitor = useMemo(() => {
    if (!selectedFolder?.monitorStudentId) return null;
    if (initialStudent && selectedFolder.monitorStudentId === initialStudent.id) return null;
    return snapshot.students.find((s) => s.id === selectedFolder.monitorStudentId && !s.deletedAt) || null;
  }, [selectedFolder, snapshot.students, initialStudent]);

  // Active subjects & derived teacher workload
  const activeSubjects = useMemo(
    () => snapshot.subjects.filter((s) => s.status !== 'archived'),
    [snapshot.subjects],
  );

  const teacherLoadSummary = useMemo(() => {
    const subjectIds = new Set<string>();
    const folderIds = new Set<string>();
    let totalPeriods = 0;
    tcPairs.forEach((pair) => {
      const [subId, fldId] = pair.split('::');
      if (!subId || !fldId) return;
      subjectIds.add(subId);
      folderIds.add(fldId);
      const sub = activeSubjects.find((s) => s.id === subId);
      const fld = snapshot.classFolders.find((f) => f.id === fldId);
      if (sub) {
        totalPeriods += fld ? getSubjectPeriodsForFolder(sub, fld) : sub.weeklyPeriods || 0;
      }
    });
    return {
      subjectIds: Array.from(subjectIds),
      folderIds: Array.from(folderIds),
      totalPeriods,
    };
  }, [tcPairs, activeSubjects, snapshot.classFolders]);

  const existingHomeroomTeacher = useMemo(() => {
    if (!tcHomeroomId) return null;
    const fld = snapshot.classFolders.find((f) => f.id === tcHomeroomId);
    if (!fld?.homeroomTeacherId) return null;
    if (initialTeacher && fld.homeroomTeacherId === initialTeacher.id) return null;
    return snapshot.teachers.find((t) => t.id === fld.homeroomTeacherId && !t.deletedAt) || null;
  }, [tcHomeroomId, snapshot.classFolders, snapshot.teachers, initialTeacher]);

  const linkedPortalAccount = useMemo(() => {
    if (!isAdmin || !initialTeacher?.id) return null;
    const cred = snapshot.credentials.find(
      (c) => !c.deletedAt && c.teacherId === initialTeacher.id,
    );
    if (!cred) return null;
    // Strictly return non-secret fields ONLY
    return {username: cred.username, role: cred.role, displayName: cred.displayName};
  }, [isAdmin, initialTeacher, snapshot.credentials]);

  // Live deduplication preview matchers
  const studentDuplicate = useMemo(() => {
    if (mode !== 'student') return null;
    return findMatchingStudent(
      snapshot.students,
      {
        id: initialStudent?.id,
        fin: stFin,
        fan: stFan,
        fullName: stFullName,
        motherName: stMotherName,
        grade: selectedFolder?.grade,
        stream: selectedFolder?.stream,
        phone: stPhone,
      },
      initialStudent?.id,
    );
  }, [
    mode,
    snapshot.students,
    initialStudent?.id,
    stFin,
    stFan,
    stFullName,
    stMotherName,
    selectedFolder,
    stPhone,
  ]);

  const teacherDuplicate = useMemo(() => {
    if (mode !== 'teacher') return null;
    return findMatchingTeacher(
      snapshot.teachers,
      {
        id: initialTeacher?.id,
        phone: tcPhone,
        fullName: tcFullName,
      },
      initialTeacher?.id,
    );
  }, [mode, snapshot.teachers, initialTeacher?.id, tcPhone, tcFullName]);

  // Profile completeness calculation (excludes empty or example placeholder strings)
  const completeness = useMemo(() => {
    if (mode === 'student') {
      const addrOk = Boolean(
        cleanEnteredValue(stAddr.region) ||
          cleanEnteredValue(stAddr.zone) ||
          cleanEnteredValue(stAddr.woreda) ||
          cleanEnteredValue(stAddr.town) ||
          cleanEnteredValue(stAddr.kebele),
      );
      const checks = [
        {label: 'Full Name', ok: cleanEnteredValue(stFullName).length >= 2},
        {label: 'Mother Name', ok: cleanEnteredValue(stMotherName).length >= 2},
        {label: 'Phone', ok: Boolean(normalizePhone(stPhone)) && isValidEthiopianPhone(stPhone)},
        {label: 'FIN (12 digits)', ok: normalizeFin(stFin).length === 12},
        {label: 'FAN (16 digits)', ok: normalizeFan(stFan).length === 16},
        {label: 'Portrait Photo', ok: Boolean(stPhotoRaw)},
        {label: 'Address', ok: addrOk},
      ];
      const passed = checks.filter((c) => c.ok).length;
      const missing = checks.filter((c) => !c.ok).map((c) => c.label);
      return {pct: Math.round((passed / checks.length) * 100), missing};
    }
    const checks = [
      {label: 'Full Name', ok: cleanEnteredValue(tcFullName).length >= 2},
      {label: 'Qualification', ok: cleanEnteredValue(tcQual).length >= 2},
      {label: 'Phone', ok: Boolean(normalizePhone(tcPhone)) && isValidEthiopianPhone(tcPhone)},
      {label: 'Portrait Photo', ok: Boolean(tcPhotoRaw)},
      {label: 'Subject × Section', ok: tcPairs.length > 0},
    ];
    const passed = checks.filter((c) => c.ok).length;
    const missing = checks.filter((c) => !c.ok).map((c) => c.label);
    return {pct: Math.round((passed / checks.length) * 100), missing};
  }, [
    mode,
    stFullName,
    stMotherName,
    stPhone,
    stFin,
    stFan,
    stPhotoRaw,
    stAddr,
    tcFullName,
    tcQual,
    tcPhone,
    tcPhotoRaw,
    tcPairs.length,
  ]);

  const steps = mode === 'student' ? STUDENT_STEPS : TEACHER_STEPS;

  const validateCurrentStep = (targetStep = step): boolean => {
    setStepError('');
    setStepErrorStage(null);
    if (mode === 'student') {
      if (targetStep === 0) {
        if (stFullName.trim().length < 2) {
          reportValidationError('Stage 1 (Identity): Enter the student’s full name to continue.', 0);
          return false;
        }
        if (stPhone.trim() && !isValidEthiopianPhone(stPhone)) {
          reportValidationError('Stage 1 (Identity): Phone must be 10 digits (09… / 07…) or 13 chars (+251…).', 0);
          return false;
        }
        if (stFin && normalizeFin(stFin).length !== 12) {
          reportValidationError('Stage 1 (Identity): FIN must be exactly 12 digits or left blank until issued.', 0);
          return false;
        }
        if (stFan && normalizeFan(stFan).length !== 16) {
          reportValidationError('Stage 1 (Identity): FAN must be exactly 16 digits or left blank until issued.', 0);
          return false;
        }
      }
      if (targetStep === 1 && !selectedFolder) {
        reportValidationError('Stage 2 (Placement): Select a class section for placement.', 1);
        return false;
      }
      if (targetStep === 2 && stEmPhone.trim() && !isValidEthiopianPhone(stEmPhone)) {
        reportValidationError('Stage 3 (Address): Emergency phone must be 10 digits (09… / 07…) or +251….', 2);
        return false;
      }
    } else {
      if (targetStep === 0) {
        if (tcFullName.trim().length < 2) {
          reportValidationError('Stage 1 (Identity): Enter the teacher’s full name to continue.', 0);
          return false;
        }
        if (tcPhone.trim() && !isValidEthiopianPhone(tcPhone)) {
          reportValidationError('Stage 1 (Identity): Phone must be 10 digits (09… / 07…) or 13 chars (+251…).', 0);
          return false;
        }
        if (tcFin && normalizeFin(tcFin).length !== 12) {
          reportValidationError('Stage 1 (Identity): FIN must be exactly 12 digits or left blank.', 0);
          return false;
        }
        if (tcFan && normalizeFan(tcFan).length !== 16) {
          reportValidationError('Stage 1 (Identity): FAN must be exactly 16 digits or left blank.', 0);
          return false;
        }
        if (tcEmPhone.trim() && !isValidEthiopianPhone(tcEmPhone)) {
          reportValidationError('Stage 1 (Identity): Emergency phone must be valid or left blank.', 0);
          return false;
        }
      }
    }
    return true;
  };

  const goNext = () => {
    if (!validateCurrentStep(step)) return;
    setStep((s) => Math.min(s + 1, steps.length - 1));
  };

  const goBack = () => {
    setStepError('');
    setStep((s) => Math.max(s - 1, 0));
  };

  const handleJumpStep = (target: number) => {
    if (target <= step || validateCurrentStep(step)) {
      setStepError('');
      setStep(target);
    }
  };

  const addPreviousTranscript = () => {
    const avgNum = Number(ptAvg);
    if (!ptSchool.trim() || Number.isNaN(avgNum) || avgNum < 0 || avgNum > 100) {
      showToast('Enter previous school name and valid average (0–100).');
      return;
    }
    const entry: ExternalTranscriptEntry = {
      id: `ext_${Date.now()}`,
      academicYearEc: ptYearEc.trim() || settings.academicYear,
      grade: ptGrade,
      schoolName: ptSchool.trim(),
      average: Number(avgNum.toFixed(2)),
      remarks: ptRemarks.trim() || undefined,
    };
    setStPrevTranscripts((prev) => ({
      ...prev,
      [ptBucket]: [...prev[ptBucket], entry],
    }));
    setPtSchool('');
    setPtAvg('');
    setPtRemarks('');
  };

  const removePreviousTranscript = (
    bucket: keyof PreviousTranscriptGroups,
    id: string,
  ) => {
    setStPrevTranscripts((prev) => ({
      ...prev,
      [bucket]: prev[bucket].filter((e) => e.id !== id),
    }));
  };

  const buildStudentPayload = (mergeTarget?: StudentRecord) => {
    const folder = selectedFolder || folders[0];
    const mappedReg: RegistrationStatus =
      stEnrollStatus === 'Transferred In' ? 'Active' : stEnrollStatus;
    return {
      id: mergeTarget?.id || initialStudent?.id || savedPersonId || undefined,
      fullName: stFullName.trim(),
      gender: stGender,
      dateOfBirth: stDob,
      grade: folder?.grade || 9,
      section: folder?.section || 'A',
      stream: folder?.stream || 'General',
      folderId: folder?.id || fallbackFolderId,
      academicYear: mergeTarget?.academicYear || initialStudent?.academicYear || settings.academicYear,
      registrationStatus: mappedReg,
      enrollmentType: (stEnrollStatus === 'Transferred In' ? 'Transferred In' : 'Active') as 'Transferred In' | 'Active',
      cardStatus: (mappedReg !== 'Active' && stCardStatus === 'Active' ? 'Revoked' : stCardStatus) as CardStatus,
      motherName: cleanEnteredValue(stMotherName),
      emergencyContactName: cleanEnteredValue(stEmContactName) || undefined,
      phone: normalizePhone(stPhone),
      emergencyContactNumber: normalizePhone(stEmPhone),
      emergencyPhone: normalizePhone(stEmPhone),
      fin: normalizeFin(stFin),
      fan: normalizeFan(stFan),
      oebStuCode: normalizeOebStuCode(stOebStuCode) || undefined,
      grade8AdmissionCode: normalizeGrade8AdmissionCode(stGrade8Code) || undefined,
      identityPhotoRaw: stPhotoRaw || mergeTarget?.identityPhotoRaw || undefined,
      identityPhotoStamped: stPhotoStamped || mergeTarget?.identityPhotoStamped || undefined,
      address: formatAddressParts(stAddr),
      addressParts: stAddr,
      origin: {
        ...stAddr,
        previousSchoolName: cleanEnteredValue(stOriginSchool),
        lastGradeCompleted: cleanEnteredValue(stOriginGrade),
        previousStream: cleanEnteredValue(stOriginStream),
        transferCertNo: cleanEnteredValue(stTransferCertNo) || undefined,
      },
      previousTranscripts: stPrevTranscripts,
      schoolYearHistory: mergeTarget?.schoolYearHistory || initialStudent?.schoolYearHistory || {},
      isMonitor: stIsMonitor,
      repeating: mergeTarget?.repeating ?? initialStudent?.repeating,
      enrolledAt: mergeTarget?.enrolledAt || initialStudent?.enrolledAt || todayISO(),
      createdAt: mergeTarget?.createdAt || initialStudent?.createdAt,
    };
  };

  const buildTeacherPayload = (mergeTarget?: TeacherRecord) => {
    const mappedReg: RegistrationStatus =
      tcEmpStatus === 'On Leave'
        ? 'Withdrawn'
        : tcEmpStatus === 'Transferred Out'
          ? 'Transferred'
          : 'Active';
    return {
      id: mergeTarget?.id || initialTeacher?.id || savedPersonId || undefined,
      fullName: cleanEnteredValue(tcFullName),
      gender: tcGender,
      dateOfBirth: tcDob,
      assignedRole: cleanEnteredValue(tcRole),
      qualification: cleanEnteredValue(tcQual),
      phone: normalizePhone(tcPhone),
      fin: normalizeFin(tcFin),
      fan: normalizeFan(tcFan),
      address: formatAddressParts(tcAddr),
      addressParts: tcAddr,
      emergencyContactName: cleanEnteredValue(tcEmName) || undefined,
      emergencyPhone: normalizePhone(tcEmPhone),
      emergencyAddress: tcEmAddr,
      subjects: teacherLoadSummary.subjectIds,
      assignedFolderIds: teacherLoadSummary.folderIds,
      subjectSectionPairs: tcPairs,
      homeroomFolderId: tcHomeroomId || undefined,
      weeklyPeriods: teacherLoadSummary.totalPeriods,
      academicYear: mergeTarget?.academicYear || initialTeacher?.academicYear || settings.academicYear,
      registrationStatus: mappedReg,
      employmentStatus: tcEmpStatus,
      cardStatus: (mappedReg !== 'Active' && tcCardStatus === 'Active' ? 'Revoked' : tcCardStatus) as CardStatus,
      identityPhotoRaw: tcPhotoRaw || mergeTarget?.identityPhotoRaw || undefined,
      identityPhotoStamped: tcPhotoStamped || mergeTarget?.identityPhotoStamped || undefined,
      createdAt: mergeTarget?.createdAt || initialTeacher?.createdAt,
    };
  };

  const handleSaveStage = () => {
    if (!validateCurrentStep(step)) return;
    if (mode === 'student') {
      if (!isAdmin && !canEnrollStudents) {
        const msg =
          'Permission required: ask an Administrator to enable student enrollment on your account.';
        setStepError(msg);
        showToast(msg);
        return;
      }
      if (stFullName.trim().length < 2) {
        setStepError('Enter the student’s full name before saving this stage.');
        return;
      }
      if (isAdmin && stPortalPwd.trim() && stPortalPwd.length < 8) {
        setStPortalPwdError('Portal password must be at least 8 characters.');
        setStepError('Portal password must be at least 8 characters.');
        return;
      }
      setStPortalPwdError('');
      const folder = selectedFolder || folders[0];
      const saved = upsertStudent(buildStudentPayload());
      if (stIsMonitor && folder) {
        setFolderMonitor(folder.id, saved.id);
      } else if (!stIsMonitor && folder?.monitorStudentId === saved.id) {
        setFolderMonitor(folder.id, undefined);
      }
      const pendingPortalPwd = isAdmin ? stPortalPwd : '';
      if (pendingPortalPwd.trim()) {
        setStPortalPwd('');
        setShowStPortalPwd(false);
        setStPortalPwdStatus('Saving portal password...');
        void upsertStudentPortalCredential(saved.id, pendingPortalPwd, saved.fullName).then((res) => {
          setStPortalPwdStatus(res.message);
          if (res.ok) showToast(res.message);
        });
      }
      const nowIso = new Date().toISOString();
      setSavedPersonId(saved.id);
      setStageSavedAt(nowIso);
      onSavedStudent?.(saved);
      showToast(`Stage saved • Auto-Saved Offline (${formatShortTime(nowIso)})`);
      return;
    }

    if (!isAdmin) {
      const msg = 'Only Admin accounts can add or edit teacher records.';
      setStepError(msg);
      showToast(msg);
      return;
    }
    if (tcFullName.trim().length < 2) {
      setStepError('Enter the teacher’s full name before saving this stage.');
      return;
    }
    const saved = upsertTeacher(buildTeacherPayload());
    if (tcHomeroomId) {
      setFolderHomeroom(tcHomeroomId, saved.id);
    } else if (initialTeacher?.homeroomFolderId) {
      const prevFld = snapshot.classFolders.find((f) => f.id === initialTeacher.homeroomFolderId);
      if (prevFld?.homeroomTeacherId === saved.id) {
        setFolderHomeroom(prevFld.id, undefined);
      }
    }
    const nowIso = new Date().toISOString();
    setSavedPersonId(saved.id);
    setStageSavedAt(nowIso);
    onSavedTeacher?.(saved);
    showToast(`Stage saved • Auto-Saved Offline (${formatShortTime(nowIso)})`);
  };

  const finalizeStudentSave = async (mergeTarget?: StudentRecord) => {
    if (isSaving) return;
    setStepError('');
    setStepErrorStage(null);
    if (!isAdmin && !canEnrollStudents) {
      const msg =
        'Permission required: ask an Administrator to enable student enrollment on your account.';
      reportValidationError(msg);
      showToast(msg);
      return;
    }
    if (!validateCurrentStep(0) || !validateCurrentStep(1) || !validateCurrentStep(2)) {
      return;
    }
    if (isAdmin && stPortalPwd.trim() && stPortalPwd.length < 8) {
      setStPortalPwdError('Portal password must be at least 8 characters.');
      reportValidationError('Stage 3 (Address): Portal password must be at least 8 characters.', 2);
      return;
    }
    setStPortalPwdError('');
    setIsSaving(true);
    try {
      const folder = selectedFolder || folders[0];
      const saved = upsertStudent(buildStudentPayload(mergeTarget));

      if (stIsMonitor && folder) {
        setFolderMonitor(folder.id, saved.id);
      } else if (!stIsMonitor && folder?.monitorStudentId === saved.id) {
        setFolderMonitor(folder.id, undefined);
      }

      const pendingPortalPwd = isAdmin ? stPortalPwd : '';
      if (pendingPortalPwd.trim()) {
        setStPortalPwd('');
        setShowStPortalPwd(false);
        setStPortalPwdStatus('Saving portal password...');
        const pwdRes = await upsertStudentPortalCredential(
          saved.id,
          pendingPortalPwd,
          saved.fullName,
        );
        setStPortalPwdStatus(pwdRes.message);
        if (pwdRes.ok) showToast(pwdRes.message);
      }

      sessionStorage.removeItem(draftKey);
      onSavedStudent?.(saved);
      setReceipt({
        kind: 'student',
        student: saved,
        savedAtIso: new Date().toISOString(),
        wasMerge: Boolean(mergeTarget),
      });
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? `Could not save student record: ${err.message}`
          : 'Could not save student record. Please review the form and try again.';
      reportValidationError(msg);
      showToast(msg);
    } finally {
      setIsSaving(false);
    }
  };

  const finalizeTeacherSave = async (mergeTarget?: TeacherRecord) => {
    if (isSaving) return;
    setStepError('');
    setStepErrorStage(null);
    if (!validateCurrentStep(0)) return;
    setIsSaving(true);
    try {
      const saved = upsertTeacher(buildTeacherPayload(mergeTarget));

      if (tcHomeroomId) {
        setFolderHomeroom(tcHomeroomId, saved.id);
      } else if (initialTeacher?.homeroomFolderId) {
        const prevFld = snapshot.classFolders.find((f) => f.id === initialTeacher.homeroomFolderId);
        if (prevFld?.homeroomTeacherId === saved.id) {
          setFolderHomeroom(prevFld.id, undefined);
        }
      }

      sessionStorage.removeItem(draftKey);
      onSavedTeacher?.(saved);
      setReceipt({
        kind: 'teacher',
        teacher: saved,
        savedAtIso: new Date().toISOString(),
        wasMerge: Boolean(mergeTarget),
      });
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? `Could not save teacher record: ${err.message}`
          : 'Could not save teacher record. Please review the form and try again.';
      reportValidationError(msg);
      showToast(msg);
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveIdCardPdf = async () => {
    if (!receipt) return;
    setSavingPdf(true);
    try {
      const person =
        receipt.kind === 'student' && receipt.student
          ? ({kind: 'Student' as const, student: receipt.student})
          : receipt.teacher
            ? ({kind: 'Teacher' as const, teacher: receipt.teacher})
            : null;
      if (!person) return;
      const {blob, filenameBase} = await buildIsoIdCardPdfBlob(person, snapshot);
      if (person.kind === 'Student' && person.student) {
        const stu = person.student;
        if (
          settings.cloudSync?.enabled &&
          settings.cloudSync.provider === 'cloudflare-worker' &&
          (typeof navigator === 'undefined' || navigator.onLine)
        ) {
          void uploadStudentIdPdfToR2(settings.cloudSync, settings.deviceId, stu.id, blob)
            .then((res) => {
              if (res.ok && res.uploaded && res.r2Key) {
                upsertStudent({
                  ...stu,
                  idCardPdfR2Key: res.r2Key,
                  idCardPdfUpdatedAt: res.updatedAt || new Date().toISOString(),
                });
              } else {
                void queuePendingIdCardPdfUpload(stu.id, blob);
              }
            })
            .catch(() => {
              void queuePendingIdCardPdfUpload(stu.id, blob);
            });
        } else {
          void queuePendingIdCardPdfUpload(stu.id, blob);
        }
      }
      await savePdfCrossPlatform(blob, `${filenameBase}.pdf`);
      showToast(`Saved ${filenameBase}.pdf`);
    } catch {
      showToast('Could not generate ID Card PDF.');
    } finally {
      setSavingPdf(false);
    }
  };

  const handleEnrollAnother = () => {
    setReceipt(null);
    discardDraft();
  };

  const toggleTeacherPair = (subId: string, fldId: string) => {
    const key = `${subId}::${fldId}`;
    setTcPairs((prev) =>
      prev.includes(key) ? prev.filter((x) => x !== key) : [...prev, key],
    );
  };

  // ==================== SHARED LIVE PREVIEW CARD ====================
  const livePreviewCard = (
    <div
      className="rounded-2xl border overflow-hidden"
      style={{
        backgroundColor: 'var(--surface-elevated)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      <div className="h-[2px] w-full bg-[#0B3B8C]" aria-hidden="true" />
      <div className="h-[1px] w-full bg-[#D99B26]/85" aria-hidden="true" />
      <div className="p-4 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wider" style={{color: 'var(--brand-primary)'}}>
            Official ID &amp; Dossier Preview
          </span>
          <span
            className="text-[10px] font-semibold px-2 py-0.5 rounded-md tabular-data border"
            style={{
              backgroundColor: 'var(--brand-soft)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--brand-primary)',
            }}
          >
            {previewId}
          </span>
        </div>

        {/* Portrait + Identity Header */}
        <div className="flex items-center gap-3.5">
          <div
            className="relative w-[84px] aspect-[19/23] rounded-xl overflow-hidden border bg-white shrink-0 flex items-center justify-center"
            style={{borderColor: 'var(--border-strong)'}}
          >
            {(mode === 'student' ? stPhotoStamped || stPhotoRaw : tcPhotoStamped || tcPhotoRaw) ? (
              <>
                <img
                  src={mode === 'student' ? stPhotoStamped || stPhotoRaw : tcPhotoStamped || tcPhotoRaw}
                  alt="Candidate portrait"
                  className="w-full h-full object-cover"
                />
                {/* Show subtle schoolStamp preview when raw photo exists without pre-baked stamp */}
                {!(mode === 'student' ? stPhotoStamped : tcPhotoStamped) &&
                  settings.media.schoolStamp && (
                    <img
                      src={settings.media.schoolStamp}
                      alt=""
                      aria-hidden="true"
                      className="w-9 h-9 object-contain absolute -bottom-1 -right-1 pointer-events-none opacity-80 -rotate-12 mix-blend-multiply"
                    />
                  )}
              </>
            ) : (
              <div className="text-center px-1.5 text-[10px] font-medium text-slate-400">
                304×368
                <br />
                19:23
              </div>
            )}
          </div>
          <div className="min-w-0 flex-1 space-y-1">
            <div className="font-bold text-sm break-words leading-snug" style={{color: 'var(--text-primary)'}}>
              {(mode === 'student' ? stFullName : tcFullName).trim() ||
                (mode === 'student' ? 'Candidate Full Name' : 'Staff Full Name')}
            </div>
            <div className="text-xs break-words leading-snug" style={{color: 'var(--text-secondary)'}}>
              {mode === 'student'
                ? selectedFolder?.label || 'No section selected'
                : `${tcRole || 'Subject Teacher'} · ${tcQual || 'B.Ed.'}`}
            </div>
            <div className="text-[11px] font-medium break-words" style={{color: 'var(--text-muted)'}}>
              {mode === 'student'
                ? stEnrollStatus
                : `${tcEmpStatus} · ${teacherLoadSummary.totalPeriods} periods/wk`}
            </div>
          </div>
        </div>

        {/* Full wrapped live "What You're Typing" dossier readout */}
        <div
          className="pt-3 border-t space-y-2 text-xs"
          style={{borderColor: 'var(--border-subtle)'}}
        >
          <div className="flex flex-col gap-0.5">
            <span className="text-[10px] font-bold uppercase tracking-wide" style={{color: 'var(--text-muted)'}}>FIN</span>
            <span className="font-semibold tabular-data break-all" style={{color: 'var(--text-primary)'}}>
              {(mode === 'student' ? stFin : tcFin)
                ? formatFinGrouped(mode === 'student' ? stFin : tcFin)
                : 'Not entered'}
            </span>
          </div>
          <div className="flex flex-col gap-0.5">
            <span className="text-[10px] font-bold uppercase tracking-wide" style={{color: 'var(--text-muted)'}}>FAN</span>
            <span className="font-semibold tabular-data break-all" style={{color: 'var(--text-primary)'}}>
              {(mode === 'student' ? stFan : tcFan)
                ? formatFanGrouped(mode === 'student' ? stFan : tcFan)
                : 'Not entered'}
            </span>
          </div>
          {mode === 'student' ? (
            <>
              <div className="flex flex-col gap-0.5">
                <span className="text-[10px] font-bold uppercase tracking-wide" style={{color: 'var(--text-muted)'}}>Mother&apos;s Name</span>
                <span className="font-medium break-words">{stMotherName.trim() || '—'}</span>
              </div>
              <div className="flex flex-col gap-0.5">
                <span className="text-[10px] font-bold uppercase tracking-wide" style={{color: 'var(--text-muted)'}}>Origin School</span>
                <span className="font-medium break-words">{stOriginSchool.trim() || '—'}</span>
              </div>
              <div className="flex flex-col gap-0.5">
                <span className="text-[10px] font-bold uppercase tracking-wide" style={{color: 'var(--text-muted)'}}>Residential Address</span>
                <span className="font-medium break-words">{formatAddressParts(stAddr) || '—'}</span>
              </div>
              <div className="flex flex-col gap-0.5">
                <span className="text-[10px] font-bold uppercase tracking-wide" style={{color: 'var(--text-muted)'}}>Emergency Contact</span>
                <span className="font-medium break-words">
                  {stEmContactName.trim() || '—'}
                  {stEmPhone ? ` • ${normalizePhone(stEmPhone)}` : ''}
                </span>
              </div>
            </>
          ) : (
            <>
              <div className="flex flex-col gap-0.5">
                <span className="text-[10px] font-bold uppercase tracking-wide" style={{color: 'var(--text-muted)'}}>Residential Address</span>
                <span className="font-medium break-words">{formatAddressParts(tcAddr) || '—'}</span>
              </div>
              <div className="flex flex-col gap-0.5">
                <span className="text-[10px] font-bold uppercase tracking-wide" style={{color: 'var(--text-muted)'}}>Assigned Subjects &amp; Sections</span>
                <span className="font-medium break-words leading-relaxed">
                  {tcPairs.length > 0
                    ? tcPairs
                        .map((pair) => {
                          const [subId, fldId] = pair.split('::');
                          const sub = activeSubjects.find((s) => s.id === subId);
                          const fld = snapshot.classFolders.find((f) => f.id === fldId);
                          return `${sub?.name || subId} (${fld ? `G${fld.grade}${fld.section}` : fldId})`;
                        })
                        .join(', ')
                    : 'None assigned yet'}
                </span>
              </div>
              <div className="flex flex-col gap-0.5">
                <span className="text-[10px] font-bold uppercase tracking-wide" style={{color: 'var(--text-muted)'}}>Emergency Contact</span>
                <span className="font-medium break-words">
                  {tcEmName.trim() || '—'}
                  {tcEmPhone ? ` • ${normalizePhone(tcEmPhone)}` : ''}
                </span>
              </div>
            </>
          )}
        </div>

        {/* Profile Completeness Meter */}
        <div className="pt-3 border-t space-y-2" style={{borderColor: 'var(--border-subtle)'}}>
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold">
              {completeness.pct === 100 ? 'Ready for ID Print' : 'Profile Completeness'}
            </span>
            <span
              className="font-bold tabular-data"
              style={{
                color:
                  completeness.pct === 100
                    ? 'var(--status-success-text)'
                    : 'var(--brand-accent)',
              }}
            >
              {completeness.pct}%
            </span>
          </div>
          <div
            className="h-2 w-full rounded-full overflow-hidden"
            style={{backgroundColor: 'var(--border-subtle)'}}
          >
            <div
              className="h-full transition-[width,background-color] duration-200"
              style={{
                width: `${completeness.pct}%`,
                backgroundColor:
                  completeness.pct === 100 ? '#059669' : '#0B3B8C',
              }}
            />
          </div>
          {completeness.missing.length > 0 ? (
            <p className="text-[11px]" style={{color: 'var(--text-muted)'}}>
              Missing: {completeness.missing.join(', ')}
            </p>
          ) : (
            <p
              className="text-[11px] font-semibold inline-flex items-center gap-1"
              style={{color: 'var(--status-success-text)'}}
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>All required ID &amp; dossier fields complete</span>
            </p>
          )}
        </div>
      </div>
    </div>
  );

  // ==================== POST-SAVE RECEIPT CARD ====================
  if (receipt) {
    const recPerson = receipt.kind === 'student' ? receipt.student : receipt.teacher;
    const recId = recPerson?.id || previewId;
    const recName = recPerson?.fullName || '';
    const recPhoto = recPerson?.identityPhotoStamped || recPerson?.identityPhotoRaw;
    return (
      <div
        className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
        role="dialog"
        aria-modal="true"
        aria-label="Enrollment Receipt"
      >
        <div
          className="bb-card bb-view-enter w-full max-w-xl rounded-2xl overflow-hidden my-auto"
          style={{boxShadow: 'var(--shadow-elevated)'}}
        >
          <div className="h-[3px] w-full bg-[#0B3B8C]" aria-hidden="true" />
          <div className="h-[1px] w-full bg-[#D99B26]" aria-hidden="true" />

          <div className="p-6 sm:p-8 space-y-6">
            <div className="flex flex-col items-center text-center space-y-2.5">
              <div className="bb-seal-pop relative w-16 h-16 flex items-center justify-center" aria-hidden="true">
                <svg viewBox="0 0 64 64" className="w-16 h-16" fill="none">
                  <circle
                    cx="32"
                    cy="32"
                    r="28"
                    stroke="#0B3B8C"
                    strokeWidth="2.5"
                    strokeDasharray="176"
                    className="bb-ring-draw"
                  />
                  <circle
                    cx="32"
                    cy="32"
                    r="23"
                    stroke="#D99B26"
                    strokeWidth="1.5"
                    fill="var(--status-success-bg)"
                  />
                  <path
                    d="M21 33.5L28.5 41L44 24.5"
                    stroke="var(--status-success-text)"
                    strokeWidth="3.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeDasharray="40"
                    className="bb-check-draw"
                  />
                </svg>
              </div>
              <h3 className="text-xl font-bold tracking-tight tabular-data">
                {receipt.kind === 'student' && receipt.student
                  ? `Saved ${recId} to ${snapshot.classFolders.find((f) => f.id === receipt.student!.folderId)?.label || receipt.student.folderId}`
                  : receipt.wasMerge
                    ? `Updated ${recId}`
                    : `Saved ${recId}`}
              </h3>
              <p className="text-xs font-medium tabular-data" style={{color: 'var(--status-success-text)'}}>
                Auto-Saved Offline • {formatShortTime(receipt.savedAtIso)}
              </p>
            </div>

            <div
              className="rounded-xl border p-4 flex items-center gap-4"
              style={{
                backgroundColor: 'var(--surface-elevated)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <div
                className="w-[68px] aspect-[19/23] rounded-lg overflow-hidden border bg-white shrink-0 flex items-center justify-center"
                style={{borderColor: 'var(--border-subtle)'}}
              >
                {recPhoto ? (
                  <img src={recPhoto} alt={recName} className="w-full h-full object-cover" />
                ) : (
                  <IdCard className="w-6 h-6 text-slate-400" />
                )}
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <div className="text-base font-bold break-words">{recName}</div>
                <div
                  className="inline-flex px-2 py-0.5 rounded-md text-xs font-bold tabular-data border"
                  style={{
                    backgroundColor: 'var(--brand-soft)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--brand-primary)',
                  }}
                >
                  {recId}
                </div>
                <div className="text-xs" style={{color: 'var(--text-secondary)'}}>
                  {receipt.kind === 'student' && receipt.student
                    ? `${snapshot.classFolders.find((f) => f.id === receipt.student!.folderId)?.label || receipt.student.folderId} · ${receipt.student.enrollmentType || receipt.student.registrationStatus}`
                    : receipt.teacher
                      ? `${receipt.teacher.assignedRole} · ${receipt.teacher.weeklyPeriods ?? 0} periods/wk · ${receipt.teacher.assignedFolderIds.length} section(s)`
                      : ''}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={handleEnrollAnother}
                className="bb-btn-secondary min-h-[44px] inline-flex items-center justify-center gap-2 text-sm"
              >
                <UserPlus className="w-4 h-4" />
                <span>Enroll Another</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  if (receipt.kind === 'student' && receipt.student && onOpenStudentProfile) {
                    onOpenStudentProfile(receipt.student);
                  } else if (receipt.kind === 'teacher' && receipt.teacher && onOpenTeacherProfile) {
                    onOpenTeacherProfile(receipt.teacher);
                  }
                  onClose();
                }}
                className="bb-btn-secondary min-h-[44px] inline-flex items-center justify-center gap-2 text-sm"
              >
                <FileText className="w-4 h-4" />
                <span>View Profile</span>
              </button>

              <button
                type="button"
                disabled={savingPdf}
                onClick={handleSaveIdCardPdf}
                className="bb-btn-secondary min-h-[44px] inline-flex items-center justify-center gap-2 text-sm"
              >
                {savingPdf ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Download className="w-4 h-4" />
                )}
                <span>{savingPdf ? 'Generating PDF…' : 'Print / Save ID Card PDF'}</span>
              </button>

              <button
                type="button"
                onClick={onClose}
                className="bb-btn-primary min-h-[44px] inline-flex items-center justify-center gap-2 text-sm"
              >
                <Check className="w-4 h-4" />
                <span>Close</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ==================== MAIN INSTITUTIONAL ENROLLMENT SHELL ====================
  return (
    <div
      ref={dialogRef}
      className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center overflow-y-auto overflow-x-clip"
      style={{
        paddingTop: keyboardCompact ? 'max(0.25rem, env(safe-area-inset-top))' : 'max(0.75rem, env(safe-area-inset-top))',
        paddingBottom: keyboardCompact ? 'max(0.25rem, env(safe-area-inset-bottom))' : 'max(0.75rem, env(safe-area-inset-bottom))',
        paddingLeft: 'max(0.5rem, env(safe-area-inset-left))',
        paddingRight: 'max(0.5rem, env(safe-area-inset-right))',
      }}
      role="dialog"
      aria-modal="true"
      aria-label={mode === 'student' ? 'Student Enrollment' : 'Teacher Enrollment'}
    >
      <div
        className="bb-card w-full max-w-[1160px] rounded-2xl overflow-hidden flex flex-col my-auto max-h-[95dvh]"
        style={{boxShadow: 'var(--shadow-elevated)', backgroundColor: 'var(--surface-card)'}}
      >
        {/* Crisp #0B3B8C accent bar + #D99B26 gold hairline */}
        <div className="h-[3px] w-full bg-[#0B3B8C] shrink-0" aria-hidden="true" />
        <div className="h-[1px] w-full bg-[#D99B26] shrink-0" aria-hidden="true" />

        {/* Solid Opaque Header Band — auto-collapses when mobile soft keyboard is active */}
        {keyboardCompact ? (
          <header
            className="px-3 py-1.5 border-b shrink-0 flex items-center justify-between gap-2"
            style={{
              backgroundColor: 'var(--surface-card)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <div className="min-w-0 flex items-center gap-2">
              <span
                className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-bold tabular-data border shrink-0"
                style={{
                  backgroundColor: 'var(--brand-soft)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--brand-primary)',
                }}
              >
                {previewId}
              </span>
              <span className="text-xs font-bold truncate" style={{color: 'var(--text-primary)'}}>
                Step {step + 1}/{steps.length} · {steps[step]?.short}
              </span>
              {stageSavedAt && (
                <span
                  className="hidden min-[380px]:inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold border shrink-0"
                  style={{
                    backgroundColor: 'var(--status-success-bg)',
                    borderColor: 'var(--status-success-border)',
                    color: 'var(--status-success-text)',
                  }}
                >
                  <Check className="w-2.5 h-2.5" /> Saved
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close enrollment modal"
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg hover:bg-[var(--brand-soft)] shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </header>
        ) : (
          <header
            className="px-4 sm:px-6 py-3.5 border-b shrink-0 flex flex-wrap items-center justify-between gap-3"
            style={{
              backgroundColor: 'var(--surface-card)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <div className="min-w-0 flex flex-wrap items-center gap-2">
              <h3 className="text-base sm:text-lg font-bold tracking-tight">
                {isEditingExisting || savedPersonId
                  ? `Edit ${previewId}`
                  : mode === 'student'
                    ? 'Student Enrollment'
                    : 'Teacher Enrollment'}
              </h3>
              <span
                className="inline-flex items-center px-2.5 py-1 rounded-md text-xs font-bold tabular-data border"
                style={{
                  backgroundColor: 'var(--brand-soft)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--brand-primary)',
                }}
                title="Preview ID — sequence number is reserved only on final save or Save Stage"
              >
                {previewId}
              </span>
              {stageSavedAt && (
                <span
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold tabular-data border"
                  style={{
                    backgroundColor: 'var(--status-success-bg)',
                    borderColor: 'var(--status-success-border)',
                    color: 'var(--status-success-text)',
                  }}
                >
                  <CheckCircle2 className="w-3 h-3" />
                  <span>Stage Saved • {formatShortTime(stageSavedAt)}</span>
                </span>
              )}
              <span
                className="hidden md:inline-flex items-center gap-1.5 text-[11px] font-medium tabular-data"
                style={{color: 'var(--text-muted)'}}
              >
                <Calendar className="w-3.5 h-3.5 text-[#D99B26]" />
                {formatDualDate(new Date())}
              </span>
            </div>

            <div className="flex items-center gap-2">
              {/* Admin-only mode switcher for new enrollments */}
              {isAdmin && !isEditingExisting && !savedPersonId && (
                <div
                  className="inline-flex rounded-lg p-0.5 border"
                  style={{
                    backgroundColor: 'var(--surface-elevated)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setMode('student');
                      setStep(0);
                      setStepError('');
                    }}
                    className="min-h-[38px] px-2.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
                    style={
                      mode === 'student'
                        ? {backgroundColor: '#0B3B8C', color: '#FFFFFF'}
                        : {color: 'var(--text-secondary)'}
                    }
                  >
                    <GraduationCap className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Enroll Student</span>
                    <span className="sm:hidden">Student</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('teacher');
                      setStep(0);
                      setStepError('');
                    }}
                    className="min-h-[38px] px-2.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
                    style={
                      mode === 'teacher'
                        ? {backgroundColor: '#0B3B8C', color: '#FFFFFF'}
                        : {color: 'var(--text-secondary)'}
                    }
                  >
                    <Users className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Enroll Teacher</span>
                    <span className="sm:hidden">Teacher</span>
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={onClose}
                aria-label="Close enrollment modal"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl hover:bg-[var(--brand-soft)]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </header>
        )}

        {/* Solid Opaque Stepper Bar (hidden while mobile soft keyboard compacts chrome) */}
        {!keyboardCompact && (
          <nav
            aria-label="Enrollment steps"
            className="shrink-0 border-b px-4 sm:px-6 py-2"
            style={{
              backgroundColor: 'var(--surface-card)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <div className="flex gap-1.5 overflow-x-auto scrollbar-none">
              {steps.map((s) => {
                const active = step === s.id;
                const completed = s.id < step;
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => handleJumpStep(s.id)}
                    className="min-h-[42px] px-3 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 transition-colors"
                    style={
                      active
                        ? {
                            backgroundColor: '#0B3B8C',
                            borderColor: '#0B3B8C',
                            color: '#FFFFFF',
                          }
                        : completed
                          ? {
                              backgroundColor: 'var(--brand-soft)',
                              borderColor: 'var(--border-subtle)',
                              color: 'var(--brand-primary)',
                            }
                          : {
                              backgroundColor: 'var(--surface-elevated)',
                              borderColor: 'var(--border-subtle)',
                              color: 'var(--text-secondary)',
                            }
                    }
                  >
                    <span
                      className="w-5 h-5 rounded-full text-[10px] font-bold inline-flex items-center justify-center tabular-data"
                      style={{
                        backgroundColor: active
                          ? 'rgba(255,255,255,0.22)'
                          : completed
                            ? 'var(--brand-primary)'
                            : 'var(--border-subtle)',
                        color: active || completed ? '#FFFFFF' : 'var(--text-primary)',
                      }}
                    >
                      {completed ? <Check className="w-3 h-3" /> : s.id + 1}
                    </span>
                    <span>{s.short}</span>
                  </button>
                );
              })}
            </div>
          </nav>
        )}

        {/* Scrollable Two-Column Workspace with soft-keyboard scroll padding */}
        <div
          className="flex-1 overflow-y-auto overflow-x-clip p-4 sm:p-6 pb-8 scroll-pb-36"
          style={{backgroundColor: 'var(--surface-card)'}}
        >
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Left: Multi-step Registrar Form */}
            <div className="lg:col-span-8 space-y-4 min-w-0">
              {/* Draft restored banner */}
              {draftRestored && !isEditingExisting && (
                <div
                  className="rounded-xl border px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                  style={{
                    backgroundColor: 'var(--brand-soft)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--brand-primary)',
                  }}
                >
                  <span className="font-medium">
                    Unfinished draft restored automatically so no typed fields were lost.
                  </span>
                  <button
                    type="button"
                    onClick={discardDraft}
                    className="min-h-[36px] px-2.5 rounded-lg font-semibold inline-flex items-center gap-1 hover:bg-white/60"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Discard Draft</span>
                  </button>
                </div>
              )}

              {/* Inline per-step validation alert */}
              {stepError && (
                <div
                  ref={stepErrorRef}
                  role="alert"
                  className="bb-view-enter rounded-xl border px-3.5 py-2.5 text-sm font-medium flex flex-wrap items-center justify-between gap-2"
                  style={{
                    backgroundColor: 'var(--status-danger-bg)',
                    color: 'var(--status-danger-text)',
                    borderColor: 'var(--status-danger-border)',
                  }}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>{stepError}</span>
                  </div>
                  {stepErrorStage !== null && stepErrorStage !== step && (
                    <button
                      type="button"
                      onClick={() => setStep(stepErrorStage)}
                      className="min-h-[36px] px-3 rounded-lg text-xs font-bold border bg-white/90 shrink-0"
                      style={{borderColor: 'var(--status-danger-border)', color: 'var(--status-danger-text)'}}
                    >
                      Go to Stage {stepErrorStage + 1}
                    </button>
                  )}
                </div>
              )}

              {/* Step Content Card */}
              <div
                key={`${mode}-${step}`}
                className="bb-view-enter rounded-2xl border p-4 sm:p-5 space-y-4"
                style={{
                  backgroundColor: 'var(--surface-elevated)',
                  borderColor: 'var(--border-subtle)',
                  animationDuration: '190ms',
                }}
              >
                <div className="pb-2 border-b" style={{borderColor: 'var(--border-subtle)'}}>
                  <h4 className="text-sm sm:text-base font-bold" style={{color: 'var(--text-primary)'}}>
                    Step {step + 1}: {steps[step].title}
                  </h4>
                </div>

                {/* ==================== STUDENT STEP 1 ==================== */}
                {mode === 'student' && step === 0 && (
                  <div className="space-y-4">
                    <IdentityPhotoCapture
                      label="Student Portrait (304×368px · 19:23)"
                      valueRaw={stPhotoRaw}
                      valueStamped={stPhotoStamped}
                      onChange={(raw, stamped) => {
                        setStPhotoRaw(raw);
                        setStPhotoStamped(stamped);
                      }}
                    />

                    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-2 gap-4">
                      <div className="col-span-full min-w-0">
                        <label className="block text-xs font-semibold mb-1.5">Full Name *</label>
                        <input
                          required
                          className="enroll-field"
                          value={stFullName}
                          onChange={(e) => setStFullName(e.target.value)}
                          onKeyDown={(e) => advanceFocusOnEnter(e, stMotherRef.current)}
                          placeholder="e.g., Chaltu Gemechu Tadesse"
                        />
                      </div>

                      <div className="col-span-full min-w-0">
                        <label className="block text-xs font-semibold mb-1.5">Mother&apos;s Full Name</label>
                        <input
                          ref={stMotherRef}
                          className="enroll-field"
                          value={stMotherName}
                          onChange={(e) => setStMotherName(e.target.value)}
                          onKeyDown={(e) => advanceFocusOnEnter(e, stPhoneRef.current)}
                          placeholder="e.g., Aster Bekele"
                        />
                      </div>

                      <div className="min-w-0">
                        <label className="block text-xs font-semibold mb-1.5">Gender</label>
                        <select
                          value={stGender}
                          onChange={(e) => setStGender(e.target.value as 'Male' | 'Female')}
                          className="enroll-field"
                        >
                          <option value="Male">Male</option>
                          <option value="Female">Female</option>
                        </select>
                      </div>

                      <div className="min-w-0">
                        <label className="block text-xs font-semibold mb-1.5">
                          Phone (09…/07… or +251…)
                        </label>
                        <NumericInput
                          ref={stPhoneRef}
                          inputMode="tel"
                          allowEmpty
                          sanitize={normalizePhone}
                          className="enroll-field tabular-data"
                          value={stPhone}
                          onRawChange={setStPhone}
                          onCommitString={setStPhone}
                          onKeyDown={(e) => advanceFocusOnEnter(e, stFinRef.current)}
                          placeholder="e.g., 0911223344"
                        />
                      </div>

                      <DualDobField dob={stDob} onChange={setStDob} />

                      <div className="min-w-0">
                        <div className="flex items-center justify-between gap-2 mb-1.5">
                          <label className="text-xs font-semibold">FIN (digits only)</label>
                          <span
                            className="text-[11px] font-bold tabular-data"
                            style={{color: stFin.length === 12 ? 'var(--status-success-text)' : 'var(--text-muted)'}}
                          >
                            {stFin.length}/12
                          </span>
                        </div>
                        <NumericInput
                          ref={stFinRef}
                          inputMode="numeric"
                          allowEmpty
                          sanitize={normalizeFin}
                          maxLength={12}
                          className="enroll-field tabular-data"
                          value={stFin}
                          onRawChange={setStFin}
                          onCommitString={setStFin}
                          onKeyDown={(e) => advanceFocusOnEnter(e, stFanRef.current)}
                          placeholder="e.g., 12 digits"
                        />
                        <div
                          className="mt-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold tabular-data break-all"
                          style={{
                            backgroundColor: 'var(--surface-card)',
                            borderColor: 'var(--border-subtle)',
                            color: stFin ? 'var(--brand-primary)' : 'var(--text-muted)',
                          }}
                        >
                          {stFin ? formatFinGrouped(stFin) : 'XXXX XXXX XXXX'}
                        </div>
                      </div>

                      <div className="min-w-0">
                        <div className="flex items-center justify-between gap-2 mb-1.5">
                          <label className="text-xs font-semibold">FAN (digits only)</label>
                          <span
                            className="text-[11px] font-bold tabular-data"
                            style={{color: stFan.length === 16 ? 'var(--status-success-text)' : 'var(--text-muted)'}}
                          >
                            {stFan.length}/16
                          </span>
                        </div>
                        <NumericInput
                          ref={stFanRef}
                          inputMode="numeric"
                          allowEmpty
                          sanitize={normalizeFan}
                          maxLength={16}
                          className="enroll-field tabular-data"
                          value={stFan}
                          onRawChange={setStFan}
                          onCommitString={setStFan}
                          placeholder="e.g., 16 digits"
                        />
                        <div
                          className="mt-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold tabular-data break-all"
                          style={{
                            backgroundColor: 'var(--surface-card)',
                            borderColor: 'var(--border-subtle)',
                            color: stFan ? 'var(--brand-primary)' : 'var(--text-muted)',
                          }}
                        >
                          {stFan ? formatFanGrouped(stFan) : 'XXXX XXXX XXXX XXXX'}
                        </div>
                      </div>

                      <div className="min-w-0">
                        <div className="flex items-center justify-between gap-2 mb-1.5">
                          <label htmlFor="enroll-oeb-stu" className="text-xs font-semibold">
                            OEB Student ID (STU Number)
                          </label>
                          <span className="text-[11px] font-medium" style={{color: 'var(--text-muted)'}}>
                            Digits only
                          </span>
                        </div>
                        <input
                          id="enroll-oeb-stu"
                          type="text"
                          inputMode="numeric"
                          maxLength={20}
                          value={stOebStuCode}
                          onChange={(e) => setStOebStuCode(normalizeOebStuCode(e.target.value))}
                          placeholder="e.g., 104829537"
                          className="enroll-field w-full text-[16px] tabular-data font-mono placeholder:italic placeholder:font-sans placeholder:text-[var(--text-muted)]"
                        />
                        <p className="mt-1 text-[11px]" style={{color: 'var(--text-muted)'}}>
                          Leading zeros are preserved. No letters or STU- prefix.
                        </p>
                      </div>

                      <div className="min-w-0">
                        <div className="flex items-center justify-between gap-2 mb-1.5">
                          <label htmlFor="enroll-g8-code" className="text-xs font-semibold">
                            Grade 8 Admission Code
                          </label>
                          <span
                            className="text-[11px] font-bold tabular-data"
                            style={{
                              color:
                                stGrade8Code.length === 7
                                  ? 'var(--status-success-text)'
                                  : 'var(--text-muted)',
                            }}
                          >
                            {stGrade8Code.length}/7
                          </span>
                        </div>
                        <input
                          id="enroll-g8-code"
                          type="text"
                          inputMode="numeric"
                          maxLength={7}
                          value={stGrade8Code}
                          onChange={(e) => setStGrade8Code(normalizeGrade8AdmissionCode(e.target.value))}
                          placeholder="e.g., 0054391"
                          className="enroll-field w-full text-[16px] tabular-data font-mono placeholder:italic placeholder:font-sans placeholder:text-[var(--text-muted)]"
                        />
                        <p className="mt-1 text-[11px]" style={{color: 'var(--text-muted)'}}>
                          Exact 7-digit Ministry code including leading zeros.
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                {/* ==================== STUDENT STEP 2 ==================== */}
                {mode === 'student' && step === 1 && (
                  <div className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="min-w-0">
                        <label className="block text-xs font-semibold mb-1.5">Grade Level</label>
                        <select
                          value={stGradeFilter}
                          onChange={(e) => {
                            const nextG = Number(e.target.value);
                            setStGradeFilter(nextG);
                            const nextStream: StreamType =
                              nextG < 11
                                ? 'General'
                                : stStreamFilter === 'General'
                                  ? 'Natural Science'
                                  : stStreamFilter;
                            setStStreamFilter(nextStream);
                            const match = folders.find(
                              (f) => f.grade === nextG && (nextG < 11 || f.stream === nextStream),
                            );
                            if (match) setStFolderId(match.id);
                          }}
                          className="bb-input enroll-field"
                        >
                          {[9, 10, 11, 12].map((g) => (
                            <option key={g} value={g}>
                              Grade {g}
                            </option>
                          ))}
                        </select>
                      </div>

                      {stGradeFilter >= 11 && (
                        <div className="min-w-0">
                          <label className="block text-xs font-semibold mb-1.5">Stream</label>
                          <select
                            value={stStreamFilter}
                            onChange={(e) => {
                              const s = e.target.value as StreamType;
                              setStStreamFilter(s);
                              const match = folders.find(
                                (f) => f.grade === stGradeFilter && f.stream === s,
                              );
                              if (match) setStFolderId(match.id);
                            }}
                            className="bb-input enroll-field"
                          >
                            <option value="Natural Science">Natural Science</option>
                            <option value="Social Science">Social Science</option>
                          </select>
                        </div>
                      )}

                      <div className={stGradeFilter >= 11 ? 'col-span-full min-w-0' : 'min-w-0'}>
                        <label className="block text-xs font-semibold mb-1.5">Class Section</label>
                        <select
                          value={stFolderId}
                          onChange={(e) => {
                            const f = folders.find((x) => x.id === e.target.value);
                            setStFolderId(e.target.value);
                            if (f) {
                              setStGradeFilter(f.grade);
                              setStStreamFilter(f.stream);
                            }
                          }}
                          className="bb-input enroll-field"
                        >
                          {filteredFoldersByGradeStream.map((f) => (
                            <option key={f.id} value={f.id}>
                              {f.label}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="min-w-0">
                        <label className="block text-xs font-semibold mb-1.5">Registration Status</label>
                        <select
                          value={stEnrollStatus}
                          onChange={(e) =>
                            setStEnrollStatus(
                              e.target.value as
                                | 'Active'
                                | 'Transferred In'
                                | 'Transferred'
                                | 'Withdrawn'
                                | 'Graduated',
                            )
                          }
                          className="bb-input enroll-field"
                        >
                          <option value="Active">Active</option>
                          <option value="Transferred In">Transferred In</option>
                          <option value="Transferred">Transferred Out</option>
                          <option value="Withdrawn">Withdrawn</option>
                          <option value="Graduated">Graduated</option>
                        </select>
                      </div>

                      <div className="min-w-0">
                        <label className="block text-xs font-semibold mb-1.5">ID Card Status</label>
                        <select
                          value={stCardStatus}
                          onChange={(e) => setStCardStatus(e.target.value as CardStatus)}
                          className="bb-input enroll-field"
                        >
                          <option value="Active">Active</option>
                          <option value="Revoked">Revoked</option>
                          <option value="Expired">Expired</option>
                        </select>
                      </div>
                    </div>

                    {/* Class Monitor Toggle + Conflict Warning */}
                    <label
                      className="flex items-start gap-3 p-3 rounded-xl border cursor-pointer"
                      style={{
                        backgroundColor: 'var(--surface-card)',
                        borderColor: 'var(--border-subtle)',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={stIsMonitor}
                        onChange={(e) => setStIsMonitor(e.target.checked)}
                        className="mt-1 w-4 h-4 accent-[#0B3B8C]"
                      />
                      <div className="text-xs space-y-0.5">
                        <div className="font-semibold">Assign as Class Monitor</div>
                        <p style={{color: 'var(--text-muted)'}}>
                          Designates this student as representative for {selectedFolder?.label}.
                        </p>
                        {stIsMonitor && existingMonitor && (
                          <p
                            className="font-semibold flex items-center gap-1 pt-1"
                            style={{color: 'var(--status-warning-text)'}}
                          >
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                            <span>
                              Will replace current monitor: {existingMonitor.fullName} ({existingMonitor.id})
                            </span>
                          </p>
                        )}
                      </div>
                    </label>

                    {/* Origin Details */}
                    <div className="pt-3 border-t space-y-3" style={{borderColor: 'var(--border-subtle)'}}>
                      <h5 className="text-xs font-bold uppercase tracking-wide" style={{color: 'var(--brand-primary)'}}>
                        Origin &amp; Prior School
                      </h5>
                      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-2 gap-4">
                        <div className="col-span-full min-w-0">
                          <label className="block text-xs font-semibold mb-1.5">Previous School Name</label>
                          <AutoGrowTextarea
                            value={stOriginSchool}
                            onChange={setStOriginSchool}
                            placeholder="e.g., Kore Secondary School"
                            ariaLabel="Previous school name"
                          />
                        </div>
                        <div className="min-w-0">
                          <label className="block text-xs font-semibold mb-1.5">Transfer Cert No (optional)</label>
                          <input
                            className="enroll-field tabular-data"
                            value={stTransferCertNo}
                            onChange={(e) => setStTransferCertNo(e.target.value)}
                            placeholder="e.g., TR-2018-042"
                          />
                        </div>
                        <div className="min-w-0">
                          <label className="block text-xs font-semibold mb-1.5">Last Grade Completed</label>
                          <NumericInput
                            inputMode="numeric"
                            allowEmpty
                            min={1}
                            max={12}
                            fieldLabel="Last Grade Completed"
                            className="enroll-field tabular-data"
                            value={stOriginGrade}
                            onRawChange={setStOriginGrade}
                            onCommitString={setStOriginGrade}
                            placeholder="e.g., 8"
                          />
                        </div>
                        <div className="col-span-full min-w-0">
                          <label className="block text-xs font-semibold mb-1.5">Previous Stream</label>
                          <input
                            className="enroll-field"
                            value={stOriginStream}
                            onChange={(e) => setStOriginStream(e.target.value)}
                            placeholder="e.g., General"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Admin-only optional Student Portal Password */}
                    {isAdmin && (
                      <div className="pt-3 border-t space-y-2" style={{borderColor: 'var(--border-subtle)'}}>
                        <h5 className="text-xs font-bold uppercase tracking-wide" style={{color: 'var(--brand-primary)'}}>
                          Student Self-Tracking Password (Optional)
                        </h5>
                        <p className="text-xs" style={{color: 'var(--text-secondary)'}}>
                          Leave blank to keep the existing password (or leave portal access off). Saved securely using salted PBKDF2 hashing for read-only self-tracking.
                        </p>
                        <div className="relative max-w-md">
                          <input
                            type={showStPortalPwd ? 'text' : 'password'}
                            value={stPortalPwd}
                            onChange={(e) => {
                              setStPortalPwd(e.target.value);
                              if (stPortalPwdError) setStPortalPwdError('');
                            }}
                            onBlur={() => setShowStPortalPwd(false)}
                            autoComplete="new-password"
                            placeholder="e.g., Set portal password"
                            aria-label="Student portal password"
                            className="enroll-field w-full text-[16px] pl-3 pr-12"
                          />
                          <button
                            type="button"
                            onClick={() => setShowStPortalPwd((v) => !v)}
                            aria-label={showStPortalPwd ? 'Hide password' : 'Show password'}
                            className="absolute right-0 top-0 h-[44px] w-[44px] flex items-center justify-center rounded-xl transition-colors"
                            style={{color: 'var(--text-secondary)'}}
                          >
                            {showStPortalPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                          </button>
                        </div>
                        {stPortalPwdError && (
                          <p className="text-xs font-medium" style={{color: 'var(--status-danger-text)'}}>
                            {stPortalPwdError}
                          </p>
                        )}
                        {!stPortalPwdError && stPortalPwdStatus && (
                          <p className="text-xs font-medium" style={{color: 'var(--status-success-text)'}}>
                            {stPortalPwdStatus}
                          </p>
                        )}
                      </div>
                    )}

                    {/* Optional Prior Outside-School Transcripts */}
                    <TreeDisclosure
                      id="student-prev-transcripts"
                      title="Prior Outside-School Marks (Optional)"
                      subtitle="Stored strictly in previousTranscripts — never mixed into active class ranks"
                      isOpen={prevOpen}
                      onToggle={() => setPrevOpen((v) => !v)}
                      className="bb-card"
                    >
                      <div className="p-4 space-y-3">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <select
                            value={ptBucket}
                            onChange={(e) =>
                              setPtBucket(
                                e.target.value as 'general' | 'naturalScience' | 'socialScience',
                              )
                            }
                            className="enroll-field"
                          >
                            <option value="general">General (G9–10)</option>
                            <option value="naturalScience">Natural Sci</option>
                            <option value="socialScience">Social Sci</option>
                          </select>
                          <NumericInput
                            inputMode="numeric"
                            allowEmpty
                            maxLength={4}
                            min={1950}
                            max={2099}
                            fieldLabel="Prior Academic Year"
                            className="enroll-field tabular-data"
                            placeholder="e.g., 2018"
                            value={ptYearEc}
                            onRawChange={setPtYearEc}
                            onCommitString={setPtYearEc}
                          />
                          <select
                            value={ptGrade}
                            onChange={(e) => setPtGrade(Number(e.target.value))}
                            className="enroll-field"
                          >
                            {[8, 9, 10, 11, 12].map((g) => (
                              <option key={g} value={g}>G{g}</option>
                            ))}
                          </select>
                          <NumericInput
                            inputMode="decimal"
                            allowEmpty
                            min={0}
                            max={100}
                            fieldLabel="Prior Average"
                            className="enroll-field tabular-data"
                            placeholder="e.g., 84.5"
                            value={ptAvg}
                            onRawChange={setPtAvg}
                            onCommitString={setPtAvg}
                          />
                          <div className="col-span-full min-w-0">
                            <label className="block text-xs font-semibold mb-1.5">School Name</label>
                            <AutoGrowTextarea
                              value={ptSchool}
                              onChange={setPtSchool}
                              placeholder="e.g., Kore Secondary School"
                              ariaLabel="Prior transcript school name"
                            />
                          </div>
                          <div className="col-span-full min-w-0">
                            <label className="block text-xs font-semibold mb-1.5">Transcript Notes / Remarks (Optional)</label>
                            <AutoGrowTextarea
                              value={ptRemarks}
                              onChange={setPtRemarks}
                              placeholder="e.g., Verified official signed transcript"
                              ariaLabel="Prior transcript notes"
                            />
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={addPreviousTranscript}
                          className="bb-btn-secondary min-h-[44px] text-xs inline-flex items-center gap-1.5"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Add Prior Transcript Entry</span>
                        </button>

                        {(['general', 'naturalScience', 'socialScience'] as const).map((bucket) =>
                          stPrevTranscripts[bucket].map((entry) => (
                            <div
                              key={entry.id}
                              className="flex items-start justify-between gap-2 px-3 py-2.5 rounded-lg border text-xs"
                              style={{
                                backgroundColor: 'var(--surface-elevated)',
                                borderColor: 'var(--border-subtle)',
                              }}
                            >
                              <div className="min-w-0 break-words">
                                <strong>{entry.academicYearEc} E.C.</strong> · G{entry.grade} · {entry.schoolName} ·{' '}
                                <span className="tabular-data font-bold">{entry.average}%</span>
                                {entry.remarks && (
                                  <div className="mt-0.5 text-[11px]" style={{color: 'var(--text-muted)'}}>
                                    {entry.remarks}
                                  </div>
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={() => removePreviousTranscript(bucket, entry.id)}
                                aria-label="Remove entry"
                                className="min-h-[36px] min-w-[36px] shrink-0 flex items-center justify-center rounded hover:bg-[var(--status-danger-bg)]"
                                style={{color: 'var(--status-danger-text)'}}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )),
                        )}
                      </div>
                    </TreeDisclosure>
                  </div>
                )}

                {/* ==================== STUDENT STEP 3 ==================== */}
                {mode === 'student' && step === 2 && (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold flex items-center gap-1.5" style={{color: 'var(--brand-primary)'}}>
                        <MapPin className="w-4 h-4" />
                        Paste Full Address
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setStPasteBox(LOCAL_PRESET);
                          setStAddr(parsePastedAddress(LOCAL_PRESET));
                        }}
                        className="min-h-[36px] px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1 border hover:bg-[var(--brand-soft)]"
                        style={{borderColor: 'var(--border-subtle)', color: 'var(--brand-accent)'}}
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>Preset: Kore, West Arsi</span>
                      </button>
                    </div>

                    <div className="space-y-2 col-span-full min-w-0">
                      <label className="block text-xs font-semibold">Full Address Paste Box</label>
                      <AutoGrowTextarea
                        value={stPasteBox}
                        onChange={setStPasteBox}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            if (stPasteBox.trim()) setStAddr(parsePastedAddress(stPasteBox));
                          }
                        }}
                        placeholder={`e.g., ${LOCAL_PRESET}`}
                        ariaLabel="Paste full address"
                      />
                      <button
                        type="button"
                        onClick={() => stPasteBox.trim() && setStAddr(parsePastedAddress(stPasteBox))}
                        className="bb-btn-secondary min-h-[44px] px-5 text-xs font-semibold"
                      >
                        Fill Address Fields
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-2 gap-4">
                      <div className="min-w-0">
                        <label className="block text-xs font-semibold mb-1.5">Region</label>
                        <input
                          className="enroll-field"
                          placeholder="e.g., Oromia"
                          value={stAddr.region}
                          onChange={(e) => setStAddr({...stAddr, region: e.target.value})}
                          onKeyDown={(e) => advanceFocusOnEnter(e, stZoneRef.current)}
                        />
                      </div>
                      <div className="min-w-0">
                        <label className="block text-xs font-semibold mb-1.5">Zone</label>
                        <input
                          ref={stZoneRef}
                          className="enroll-field"
                          placeholder="e.g., West Arsi Zone"
                          value={stAddr.zone}
                          onChange={(e) => setStAddr({...stAddr, zone: e.target.value})}
                          onKeyDown={(e) => advanceFocusOnEnter(e, stWoredaRef.current)}
                        />
                      </div>
                      <div className="min-w-0">
                        <label className="block text-xs font-semibold mb-1.5">Woreda</label>
                        <input
                          ref={stWoredaRef}
                          className="enroll-field"
                          placeholder="e.g., Kore Woreda"
                          value={stAddr.woreda}
                          onChange={(e) => setStAddr({...stAddr, woreda: e.target.value})}
                          onKeyDown={(e) => advanceFocusOnEnter(e, stTownRef.current)}
                        />
                      </div>
                      <div className="min-w-0">
                        <label className="block text-xs font-semibold mb-1.5">Town</label>
                        <input
                          ref={stTownRef}
                          className="enroll-field"
                          placeholder="e.g., Kore Town"
                          value={stAddr.town}
                          onChange={(e) => setStAddr({...stAddr, town: e.target.value})}
                          onKeyDown={(e) => advanceFocusOnEnter(e, stKebeleRef.current)}
                        />
                      </div>
                      <div className="min-w-0 col-span-full">
                        <label className="block text-xs font-semibold mb-1.5">Kebele</label>
                        <input
                          ref={stKebeleRef}
                          className="enroll-field"
                          placeholder="e.g., Kore 01 Kebele"
                          value={stAddr.kebele}
                          onChange={(e) => setStAddr({...stAddr, kebele: e.target.value})}
                          onKeyDown={(e) => advanceFocusOnEnter(e, stEmNameRef.current)}
                        />
                      </div>
                      <div className="col-span-full rounded-xl border px-4 py-3 text-xs break-words" style={{backgroundColor: 'var(--surface-card)', borderColor: 'var(--border-subtle)'}}>
                        <span className="font-semibold" style={{color: 'var(--text-muted)'}}>Residential Address Summary: </span>
                        <span className="font-medium" style={{color: 'var(--text-primary)'}}>
                          {formatAddressParts(stAddr) || 'No address entered yet'}
                        </span>
                      </div>
                    </div>

                    <div className="pt-3 border-t space-y-3" style={{borderColor: 'var(--border-subtle)'}}>
                      <h5 className="text-xs font-bold uppercase tracking-wide" style={{color: 'var(--brand-primary)'}}>
                        Emergency Contact
                      </h5>

                      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-2 gap-4">
                        <div className="min-w-0">
                          <label className="block text-xs font-semibold mb-1.5">Emergency Contact Name</label>
                          <input
                            ref={stEmNameRef}
                            className="enroll-field text-[16px] placeholder:italic placeholder:text-[var(--text-muted)]"
                            placeholder="e.g., Abebe Tadesse"
                            value={stEmContactName}
                            onChange={(e) => setStEmContactName(e.target.value)}
                            onKeyDown={(e) => advanceFocusOnEnter(e, stEmPhoneRef.current)}
                          />
                        </div>
                        <div className="min-w-0">
                          <label className="block text-xs font-semibold mb-1.5">Emergency Contact Number</label>
                          <NumericInput
                            ref={stEmPhoneRef}
                            inputMode="tel"
                            allowEmpty
                            sanitize={normalizePhone}
                            className="enroll-field text-[16px] tabular-data placeholder:italic placeholder:text-[var(--text-muted)]"
                            value={stEmPhone}
                            onRawChange={setStEmPhone}
                            onCommitString={setStEmPhone}
                            placeholder="e.g., 0911223344"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* ==================== STUDENT STEP 4 ==================== */}
                {mode === 'student' && step === 3 && (
                  <div className="space-y-4">
                    {studentDuplicate && (
                      <div
                        role="alert"
                        className="bb-view-enter rounded-xl border p-4 space-y-3"
                        style={{
                          backgroundColor: 'var(--status-warning-bg)',
                          borderColor: 'var(--status-warning-border)',
                          color: 'var(--status-warning-text)',
                        }}
                      >
                        <div className="flex items-start gap-2">
                          <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
                          <div>
                            <div className="font-bold text-sm">
                              Potential Duplicate Student Found ({studentDuplicate.reason})
                            </div>
                            <p className="text-xs mt-0.5 opacity-90">
                              Prevent creating a duplicate by updating the existing canonical ID record.
                            </p>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                          <div
                            className="rounded-lg p-3 border min-w-0 break-words space-y-0.5"
                            style={{
                              backgroundColor: 'var(--surface-card)',
                              borderColor: 'var(--border-subtle)',
                              color: 'var(--text-primary)',
                            }}
                          >
                            <div className="font-bold uppercase tracking-wide text-[10px] mb-1" style={{color: 'var(--text-muted)'}}>
                              Existing Record
                            </div>
                            <div className="font-bold break-words">{studentDuplicate.record.fullName}</div>
                            <div className="tabular-data break-all">{studentDuplicate.record.id}</div>
                            <div className="break-words">Grade {studentDuplicate.record.grade}{studentDuplicate.record.section} · {studentDuplicate.record.stream}</div>
                            <div className="tabular-data break-words">{studentDuplicate.record.phone || 'No phone'}</div>
                          </div>
                          <div
                            className="rounded-lg p-3 border min-w-0 break-words space-y-0.5"
                            style={{
                              backgroundColor: 'var(--surface-card)',
                              borderColor: 'var(--border-subtle)',
                              color: 'var(--text-primary)',
                            }}
                          >
                            <div className="font-bold uppercase tracking-wide text-[10px] mb-1" style={{color: 'var(--brand-accent)'}}>
                              Incoming Form
                            </div>
                            <div className="font-bold break-words">{stFullName || '—'}</div>
                            <div className="tabular-data break-all">Keep {studentDuplicate.record.id}</div>
                            <div className="break-words">{selectedFolder?.label || '—'}</div>
                            <div className="tabular-data break-words">{normalizePhone(stPhone) || 'No phone'}</div>
                          </div>
                        </div>

                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => finalizeStudentSave(studentDuplicate.record)}
                            className="bb-btn-primary min-h-[44px] text-xs inline-flex items-center gap-1.5"
                          >
                            <UserCheck className="w-4 h-4" />
                            <span>Update Existing Record (Keep {studentDuplicate.record.id})</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setStep(0)}
                            className="bb-btn-secondary min-h-[44px] text-xs"
                          >
                            Review Fields
                          </button>
                        </div>
                      </div>
                    )}

                    <div
                      className="rounded-2xl border overflow-hidden"
                      style={{backgroundColor: 'var(--surface-card)', borderColor: 'var(--border-subtle)'}}
                    >
                      <div className="h-[3px] w-full bg-[#0B3B8C]" aria-hidden="true" />
                      <div className="h-[1px] w-full bg-[#D99B26]" aria-hidden="true" />
                      <div className="p-4 sm:p-5 space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b" style={{borderColor: 'var(--border-subtle)'}}>
                          <div>
                            <div className="text-[11px] font-bold uppercase tracking-wider" style={{color: 'var(--brand-primary)'}}>
                              Official Student Enrollment Dossier
                            </div>
                            <div className="text-sm font-bold tabular-data mt-0.5">{previewId} · {stEnrollStatus}</div>
                          </div>
                          <span
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold border"
                            style={{
                              backgroundColor: studentDuplicate ? 'var(--status-warning-bg)' : 'var(--status-success-bg)',
                              borderColor: studentDuplicate ? 'var(--status-warning-border)' : 'var(--status-success-border)',
                              color: studentDuplicate ? 'var(--status-warning-text)' : 'var(--status-success-text)',
                            }}
                          >
                            {studentDuplicate ? <AlertTriangle className="w-3.5 h-3.5" /> : <ShieldCheck className="w-3.5 h-3.5" />}
                            <span>{studentDuplicate ? 'Duplicate Match' : 'Unique ID Verified'}</span>
                          </span>
                        </div>

                        {/* Section 1: Identity & Portrait */}
                        <section className="rounded-xl border p-3.5 space-y-2.5" style={{backgroundColor: 'var(--surface-elevated)', borderColor: 'var(--border-subtle)'}}>
                          <div className="flex items-center justify-between gap-2">
                            <h4 className="text-xs font-bold uppercase tracking-wide" style={{color: 'var(--text-secondary)'}}>
                              Identity &amp; Portrait
                            </h4>
                            <button
                              type="button"
                              onClick={() => setStep(0)}
                              className="min-h-[36px] px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1 hover:bg-[var(--brand-soft)]"
                              style={{color: 'var(--brand-primary)'}}
                            >
                              <Pencil className="w-3 h-3" /> Edit
                            </button>
                          </div>
                          <div className="flex items-start gap-3.5">
                            <div
                              className="w-[54px] aspect-[19/23] rounded-lg overflow-hidden border bg-white shrink-0 flex items-center justify-center"
                              style={{borderColor: 'var(--border-subtle)'}}
                            >
                              {stPhotoStamped || stPhotoRaw ? (
                                <img src={stPhotoStamped || stPhotoRaw} alt={stFullName} className="w-full h-full object-cover" />
                              ) : (
                                <IdCard className="w-5 h-5 text-slate-400" />
                              )}
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5 text-xs flex-1 min-w-0 leading-relaxed">
                              <div className="sm:col-span-2 min-w-0 break-words"><span className="text-[var(--text-muted)]">Full Name:</span> <strong>{stFullName || '—'}</strong></div>
                              <div className="min-w-0 break-words"><span className="text-[var(--text-muted)]">Mother:</span> <strong>{stMotherName || '—'}</strong></div>
                              <div className="min-w-0 break-words"><span className="text-[var(--text-muted)]">Gender / DOB:</span> <strong>{stGender} · {gcToEc(stDob).formatted}</strong></div>
                              <div className="min-w-0 break-words"><span className="text-[var(--text-muted)]">Phone:</span> <strong className="tabular-data break-words">{normalizePhone(stPhone) || '—'}</strong></div>
                              <div className="min-w-0 break-words"><span className="text-[var(--text-muted)]">FIN / FAN:</span> <strong className="tabular-data break-all">{stFin ? formatFinGrouped(stFin) : '—'} / {stFan ? formatFanGrouped(stFan) : '—'}</strong></div>
                            </div>
                          </div>
                        </section>

                        {/* Section 2: Academic Placement */}
                        <section className="rounded-xl border p-3.5 space-y-2" style={{backgroundColor: 'var(--surface-elevated)', borderColor: 'var(--border-subtle)'}}>
                          <div className="flex items-center justify-between gap-2">
                            <h4 className="text-xs font-bold uppercase tracking-wide" style={{color: 'var(--text-secondary)'}}>
                              Academic Placement
                            </h4>
                            <button
                              type="button"
                              onClick={() => setStep(1)}
                              className="min-h-[36px] px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1 hover:bg-[var(--brand-soft)]"
                              style={{color: 'var(--brand-primary)'}}
                            >
                              <Pencil className="w-3 h-3" /> Edit
                            </button>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5 text-xs leading-relaxed">
                            <div className="min-w-0 break-words"><span className="text-[var(--text-muted)]">Assigned Section:</span> <strong>{selectedFolder?.label || '—'}</strong></div>
                            <div className="min-w-0 break-words"><span className="text-[var(--text-muted)]">Card / Role:</span> <strong>{stCardStatus}{stIsMonitor ? ' · Class Monitor' : ''}</strong></div>
                            {stOriginSchool.trim() && (
                              <div className="sm:col-span-2 min-w-0 break-words"><span className="text-[var(--text-muted)]">Previous School:</span> <strong>{stOriginSchool.trim()}{stOriginGrade ? ` (Grade ${stOriginGrade})` : ''}</strong></div>
                            )}
                          </div>
                        </section>

                        {/* Section 3: Residential & Emergency Address */}
                        <section className="rounded-xl border p-3.5 space-y-2" style={{backgroundColor: 'var(--surface-elevated)', borderColor: 'var(--border-subtle)'}}>
                          <div className="flex items-center justify-between gap-2">
                            <h4 className="text-xs font-bold uppercase tracking-wide" style={{color: 'var(--text-secondary)'}}>
                              Residential &amp; Emergency Address
                            </h4>
                            <button
                              type="button"
                              onClick={() => setStep(2)}
                              className="min-h-[36px] px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1 hover:bg-[var(--brand-soft)]"
                              style={{color: 'var(--brand-primary)'}}
                            >
                              <Pencil className="w-3 h-3" /> Edit
                            </button>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5 text-xs leading-relaxed">
                            <div className="sm:col-span-2 min-w-0 break-words"><span className="text-[var(--text-muted)]">Address:</span> <strong>{formatAddressParts(stAddr) || '—'}</strong></div>
                            <div className="min-w-0 break-words"><span className="text-[var(--text-muted)]">Emergency Contact Name:</span> <strong>{stEmContactName.trim() || '—'}</strong></div>
                            <div className="min-w-0 break-words"><span className="text-[var(--text-muted)]">Emergency Contact Number:</span> <strong className="tabular-data break-words">{normalizePhone(stEmPhone) || '—'}</strong></div>
                          </div>
                        </section>

                        {/* Section 4: Deduplication Status */}
                        <section className="rounded-xl border p-3.5 flex flex-wrap items-center justify-between gap-3" style={{backgroundColor: 'var(--surface-elevated)', borderColor: 'var(--border-subtle)'}}>
                          <div className="text-xs min-w-0 break-words">
                            <div className="font-bold uppercase tracking-wide text-[11px]" style={{color: 'var(--text-secondary)'}}>
                              Deduplication Status
                            </div>
                            <p className="mt-0.5" style={{color: 'var(--text-primary)'}}>
                              {studentDuplicate
                                ? `Matches ${studentDuplicate.record.fullName} (${studentDuplicate.record.id}) by ${studentDuplicate.reason}.`
                                : 'No matching student record found by FIN, FAN, phone, or full name + mother name.'}
                            </p>
                          </div>
                          {studentDuplicate ? (
                            <button
                              type="button"
                              disabled={isSaving}
                              onClick={() => void finalizeStudentSave(studentDuplicate.record)}
                              className="bb-btn-primary min-h-[44px] px-4 text-xs inline-flex items-center gap-1.5 disabled:opacity-60"
                            >
                              {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserCheck className="w-4 h-4" />}
                              <span>{isSaving ? 'Saving...' : 'Update Existing Record'}</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={isSaving}
                              onClick={() => void finalizeStudentSave()}
                              className="bb-btn-primary min-h-[44px] px-4 text-xs inline-flex items-center gap-1.5 disabled:opacity-60"
                            >
                              {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                              <span>{isSaving ? 'Saving...' : isEditingExisting || savedPersonId ? 'Update Existing Record' : 'Confirm & Save New Record'}</span>
                            </button>
                          )}
                        </section>
                      </div>
                    </div>
                  </div>
                )}

                {/* ==================== TEACHER STEP 1 ==================== */}
                {mode === 'teacher' && step === 0 && (
                  <div className="space-y-4">
                    <IdentityPhotoCapture
                      label="Staff Portrait (304×368px · 19:23)"
                      valueRaw={tcPhotoRaw}
                      valueStamped={tcPhotoStamped}
                      onChange={(raw, stamped) => {
                        setTcPhotoRaw(raw);
                        setTcPhotoStamped(stamped);
                      }}
                    />

                    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-2 gap-4">
                      <div className="col-span-full min-w-0">
                        <label className="block text-xs font-semibold mb-1.5">Full Name *</label>
                        <input
                          required
                          className="enroll-field"
                          value={tcFullName}
                          onChange={(e) => setTcFullName(e.target.value)}
                          onKeyDown={(e) => advanceFocusOnEnter(e, tcPhoneRef.current)}
                          placeholder="e.g., Tolosa Kebede"
                        />
                      </div>

                      <div className="min-w-0">
                        <label className="block text-xs font-semibold mb-1.5">Gender</label>
                        <select
                          value={tcGender}
                          onChange={(e) => setTcGender(e.target.value as 'Male' | 'Female')}
                          className="enroll-field"
                        >
                          <option value="Male">Male</option>
                          <option value="Female">Female</option>
                        </select>
                      </div>

                      <div className="min-w-0">
                        <label className="block text-xs font-semibold mb-1.5">Employment Status</label>
                        <select
                          value={tcEmpStatus}
                          onChange={(e) => setTcEmpStatus(e.target.value as EmploymentStatus)}
                          className="enroll-field"
                        >
                          <option value="Active">Active</option>
                          <option value="On Leave">On Leave</option>
                          <option value="Transferred Out">Transferred Out</option>
                        </select>
                      </div>

                      <DualDobField dob={tcDob} onChange={setTcDob} />

                      <div className="min-w-0">
                        <label className="block text-xs font-semibold mb-1.5">Assigned Role</label>
                        <input
                          className="enroll-field"
                          placeholder="e.g., Subject Teacher"
                          value={tcRole}
                          onChange={(e) => setTcRole(e.target.value)}
                        />
                      </div>

                      <div className="min-w-0">
                        <label className="block text-xs font-semibold mb-1.5">Qualification</label>
                        <input
                          className="enroll-field"
                          placeholder="e.g., B.Ed. in Mathematics"
                          value={tcQual}
                          onChange={(e) => setTcQual(e.target.value)}
                        />
                      </div>

                      <div className="min-w-0">
                        <label className="block text-xs font-semibold mb-1.5">Phone</label>
                        <NumericInput
                          ref={tcPhoneRef}
                          inputMode="tel"
                          allowEmpty
                          sanitize={normalizePhone}
                          className="enroll-field tabular-data"
                          value={tcPhone}
                          onRawChange={setTcPhone}
                          onCommitString={setTcPhone}
                          onKeyDown={(e) => advanceFocusOnEnter(e, tcFinRef.current)}
                          placeholder="e.g., 0911223344"
                        />
                      </div>

                      <div className="min-w-0">
                        <label className="block text-xs font-semibold mb-1.5">ID Card Status</label>
                        <select
                          value={tcCardStatus}
                          onChange={(e) => setTcCardStatus(e.target.value as CardStatus)}
                          className="enroll-field"
                        >
                          <option value="Active">Active</option>
                          <option value="Revoked">Revoked</option>
                          <option value="Expired">Expired</option>
                        </select>
                      </div>

                      <div className="min-w-0">
                        <div className="flex items-center justify-between gap-2 mb-1.5">
                          <label className="text-xs font-semibold">FIN (digits only)</label>
                          <span
                            className="text-[11px] font-bold tabular-data"
                            style={{color: tcFin.length === 12 ? 'var(--status-success-text)' : 'var(--text-muted)'}}
                          >
                            {tcFin.length}/12
                          </span>
                        </div>
                        <NumericInput
                          ref={tcFinRef}
                          inputMode="numeric"
                          allowEmpty
                          sanitize={normalizeFin}
                          maxLength={12}
                          className="enroll-field tabular-data"
                          value={tcFin}
                          onRawChange={setTcFin}
                          onCommitString={setTcFin}
                          onKeyDown={(e) => advanceFocusOnEnter(e, tcFanRef.current)}
                          placeholder="e.g., 12 digits"
                        />
                        <div
                          className="mt-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold tabular-data break-all"
                          style={{
                            backgroundColor: 'var(--surface-card)',
                            borderColor: 'var(--border-subtle)',
                            color: tcFin ? 'var(--brand-primary)' : 'var(--text-muted)',
                          }}
                        >
                          {tcFin ? formatFinGrouped(tcFin) : 'XXXX XXXX XXXX'}
                        </div>
                      </div>

                      <div className="min-w-0">
                        <div className="flex items-center justify-between gap-2 mb-1.5">
                          <label className="text-xs font-semibold">FAN (digits only)</label>
                          <span
                            className="text-[11px] font-bold tabular-data"
                            style={{color: tcFan.length === 16 ? 'var(--status-success-text)' : 'var(--text-muted)'}}
                          >
                            {tcFan.length}/16
                          </span>
                        </div>
                        <NumericInput
                          ref={tcFanRef}
                          inputMode="numeric"
                          allowEmpty
                          sanitize={normalizeFan}
                          maxLength={16}
                          className="enroll-field tabular-data"
                          value={tcFan}
                          onRawChange={setTcFan}
                          onCommitString={setTcFan}
                          placeholder="e.g., 16 digits"
                        />
                        <div
                          className="mt-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold tabular-data break-all"
                          style={{
                            backgroundColor: 'var(--surface-card)',
                            borderColor: 'var(--border-subtle)',
                            color: tcFan ? 'var(--brand-primary)' : 'var(--text-muted)',
                          }}
                        >
                          {tcFan ? formatFanGrouped(tcFan) : 'XXXX XXXX XXXX XXXX'}
                        </div>
                      </div>
                    </div>

                    {/* Teacher Address + Emergency Contact */}
                    <div className="pt-3 border-t space-y-3" style={{borderColor: 'var(--border-subtle)'}}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-semibold flex items-center gap-1.5" style={{color: 'var(--brand-primary)'}}>
                          <MapPin className="w-4 h-4" />
                          Residential Address
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setTcPasteBox(LOCAL_PRESET);
                            setTcAddr(parsePastedAddress(LOCAL_PRESET));
                          }}
                          className="min-h-[44px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1 border hover:bg-[var(--brand-soft)]"
                          style={{borderColor: 'var(--border-subtle)', color: 'var(--brand-accent)'}}
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                          <span>Preset: Kore, West Arsi</span>
                        </button>
                      </div>
                      <div className="space-y-2 col-span-full min-w-0">
                        <label className="block text-xs font-semibold">Paste Full Address</label>
                        <AutoGrowTextarea
                          value={tcPasteBox}
                          onChange={setTcPasteBox}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              if (tcPasteBox.trim()) setTcAddr(parsePastedAddress(tcPasteBox));
                            }
                          }}
                          placeholder={`e.g., ${LOCAL_PRESET}`}
                          ariaLabel="Paste teacher full address"
                        />
                        <button
                          type="button"
                          onClick={() => tcPasteBox.trim() && setTcAddr(parsePastedAddress(tcPasteBox))}
                          className="bb-btn-secondary min-h-[44px] px-5 text-xs font-semibold"
                        >
                          Fill Address Fields
                        </button>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-2 gap-4">
                        <input
                          className="enroll-field"
                          placeholder="e.g., Oromia"
                          value={tcAddr.region}
                          onChange={(e) => setTcAddr({...tcAddr, region: e.target.value})}
                          onKeyDown={(e) => advanceFocusOnEnter(e, tcZoneRef.current)}
                        />
                        <input
                          ref={tcZoneRef}
                          className="enroll-field"
                          placeholder="e.g., West Arsi Zone"
                          value={tcAddr.zone}
                          onChange={(e) => setTcAddr({...tcAddr, zone: e.target.value})}
                          onKeyDown={(e) => advanceFocusOnEnter(e, tcWoredaRef.current)}
                        />
                        <input
                          ref={tcWoredaRef}
                          className="enroll-field"
                          placeholder="e.g., Kore Woreda"
                          value={tcAddr.woreda}
                          onChange={(e) => setTcAddr({...tcAddr, woreda: e.target.value})}
                          onKeyDown={(e) => advanceFocusOnEnter(e, tcTownRef.current)}
                        />
                        <input
                          ref={tcTownRef}
                          className="enroll-field"
                          placeholder="e.g., Kore Town"
                          value={tcAddr.town}
                          onChange={(e) => setTcAddr({...tcAddr, town: e.target.value})}
                          onKeyDown={(e) => advanceFocusOnEnter(e, tcKebeleRef.current)}
                        />
                        <div className="col-span-full min-w-0">
                          <input
                            ref={tcKebeleRef}
                            className="enroll-field"
                            placeholder="e.g., Kore 01 Kebele"
                            value={tcAddr.kebele}
                            onChange={(e) => setTcAddr({...tcAddr, kebele: e.target.value})}
                          />
                        </div>
                        <div className="col-span-full rounded-xl border px-4 py-3 text-xs break-words" style={{backgroundColor: 'var(--surface-card)', borderColor: 'var(--border-subtle)'}}>
                          <span className="font-semibold" style={{color: 'var(--text-muted)'}}>Residential Address Summary: </span>
                          <span className="font-medium">{formatAddressParts(tcAddr) || 'No address entered yet'}</span>
                        </div>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-2 gap-4 pt-1">
                        <div className="col-span-full min-w-0">
                          <label className="block text-xs font-semibold mb-1.5">Emergency Contact Name</label>
                          <input
                            className="enroll-field"
                            placeholder="e.g., Bekelech Tadesse"
                            value={tcEmName}
                            onChange={(e) => setTcEmName(e.target.value)}
                          />
                        </div>
                        <div className="col-span-full min-w-0">
                          <label className="block text-xs font-semibold mb-1.5">Emergency Phone</label>
                          <NumericInput
                            inputMode="tel"
                            allowEmpty
                            sanitize={normalizePhone}
                            className="enroll-field tabular-data"
                            placeholder="e.g., 0911223344"
                            value={tcEmPhone}
                            onRawChange={setTcEmPhone}
                            onCommitString={setTcEmPhone}
                          />
                        </div>
                        <div className="col-span-full min-w-0">
                          <label className="block text-xs font-semibold mb-1.5">Address</label>
                          <AutoGrowTextarea
                            value={formatAddressParts(tcEmAddr)}
                            onChange={(val) => setTcEmAddr(parsePastedAddress(val))}
                            placeholder="e.g., Kore Town, 01 Kebele"
                            ariaLabel="Teacher emergency address"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* ==================== TEACHER STEP 2 ==================== */}
                {mode === 'teacher' && step === 1 && (
                  <div className="space-y-4">
                    {/* Weekly Period Load Banner */}
                    <div
                      className="rounded-xl border p-3.5 flex flex-wrap items-center justify-between gap-2"
                      style={
                        teacherLoadSummary.totalPeriods > 30
                          ? {
                              backgroundColor: 'var(--status-danger-bg)',
                              borderColor: 'var(--status-danger-border)',
                              color: 'var(--status-danger-text)',
                            }
                          : teacherLoadSummary.totalPeriods > 24
                            ? {
                                backgroundColor: 'var(--status-warning-bg)',
                                borderColor: 'var(--status-warning-border)',
                                color: 'var(--status-warning-text)',
                              }
                            : {
                                backgroundColor: 'var(--brand-soft)',
                                borderColor: 'var(--border-subtle)',
                                color: 'var(--brand-primary)',
                              }
                      }
                    >
                      <div className="flex items-center gap-2 text-xs font-bold">
                        <BookOpen className="w-4 h-4 shrink-0" />
                        <span>
                          Total Teaching Load: {teacherLoadSummary.totalPeriods} periods / week
                        </span>
                      </div>
                      <span className="text-[11px] font-semibold">
                        {teacherLoadSummary.totalPeriods > 30
                          ? 'Overload warning (>30 periods)'
                          : teacherLoadSummary.totalPeriods > 24
                            ? 'High load (>24 periods)'
                            : `${tcPairs.length} Subject × Section assignment(s)`}
                      </span>
                    </div>

                    {/* Interactive Subject x Section Matrix */}
                    <div className="overflow-x-auto rounded-xl border" style={{borderColor: 'var(--border-subtle)'}}>
                      <table className="w-full text-left text-xs min-w-[560px]">
                        <thead>
                          <tr
                            className="border-b"
                            style={{
                              backgroundColor: 'var(--surface-card)',
                              borderColor: 'var(--border-subtle)',
                              color: 'var(--text-muted)',
                            }}
                          >
                            <th className="py-2.5 px-3 font-semibold">Subject (Periods)</th>
                            {snapshot.classFolders.map((fld) => (
                              <th key={fld.id} className="py-2.5 px-2 text-center font-semibold">
                                G{fld.grade}{fld.section}
                                <div className="text-[9px] font-normal">
                                  {fld.stream === 'Natural Science'
                                    ? 'NS'
                                    : fld.stream === 'Social Science'
                                      ? 'SS'
                                      : 'Gen'}
                                </div>
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y" style={{borderColor: 'var(--border-subtle)'}}>
                          {activeSubjects.map((sub) => (
                            <tr key={sub.id}>
                              <td className="py-2 px-3 font-semibold whitespace-nowrap">
                                {sub.name}{' '}
                                <span className="tabular-data font-normal" style={{color: 'var(--text-muted)'}}>
                                  ({sub.weeklyPeriods}p)
                                </span>
                              </td>
                              {snapshot.classFolders.map((fld) => {
                                const applicable = subjectAppliesToFolder(
                                  sub,
                                  fld.grade,
                                  fld.stream,
                                  fld.id,
                                );
                                if (!applicable) {
                                  return (
                                    <td key={fld.id} className="py-2 px-2 text-center text-[10px]" style={{color: 'var(--text-muted)'}}>
                                      —
                                    </td>
                                  );
                                }
                                const active = tcPairs.includes(`${sub.id}::${fld.id}`);
                                return (
                                  <td key={fld.id} className="py-1.5 px-1.5 text-center">
                                    <button
                                      type="button"
                                      onClick={() => toggleTeacherPair(sub.id, fld.id)}
                                      aria-label={`Assign ${sub.name} to ${fld.label}`}
                                      aria-pressed={active}
                                      className="min-h-[34px] min-w-[34px] rounded-md border inline-flex items-center justify-center transition-colors"
                                      style={
                                        active
                                          ? {
                                              backgroundColor: '#0B3B8C',
                                              borderColor: '#0B3B8C',
                                              color: '#FFFFFF',
                                            }
                                          : {
                                              backgroundColor: 'var(--surface-card)',
                                              borderColor: 'var(--border-subtle)',
                                              color: 'var(--text-muted)',
                                            }
                                      }
                                    >
                                      {active ? <Check className="w-3.5 h-3.5" /> : <Plus className="w-3 h-3" />}
                                    </button>
                                  </td>
                                );
                              })}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    {/* Homeroom Teacher Selector */}
                    <div className="space-y-1.5">
                      <label className="block text-xs font-semibold">Homeroom Section (Optional)</label>
                      <select
                        value={tcHomeroomId}
                        onChange={(e) => setTcHomeroomId(e.target.value)}
                        className="bb-input enroll-field"
                      >
                        <option value="">None</option>
                        {snapshot.classFolders.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.label}
                          </option>
                        ))}
                      </select>
                      {existingHomeroomTeacher && (
                        <p
                          className="text-xs font-semibold flex items-center gap-1 break-words"
                          style={{color: 'var(--status-warning-text)'}}
                        >
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            Reassigns homeroom from {existingHomeroomTeacher.fullName} ({existingHomeroomTeacher.id})
                          </span>
                        </p>
                      )}
                    </div>

                    {/* Admin-only Portal Login Linkage Status (never shows secrets) */}
                    {isAdmin && (
                      <div
                        className="rounded-xl border p-3.5 flex items-center justify-between gap-2 text-xs min-w-0"
                        style={{
                          backgroundColor: 'var(--surface-card)',
                          borderColor: 'var(--border-subtle)',
                        }}
                      >
                        <div className="flex items-start gap-2 min-w-0">
                          <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" style={{color: 'var(--brand-accent)'}} />
                          <div className="min-w-0 break-words">
                            <div className="font-semibold">Portal Login Linkage</div>
                            <div style={{color: 'var(--text-muted)'}}>
                              {linkedPortalAccount
                                ? `Linked to username “${linkedPortalAccount.username}” (${linkedPortalAccount.role})`
                                : 'No portal login account linked yet. Create one in Settings → Accounts.'}
                            </div>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* ==================== TEACHER STEP 3 ==================== */}
                {mode === 'teacher' && step === 2 && (
                  <div className="space-y-4">
                    {teacherDuplicate && (
                      <div
                        role="alert"
                        className="bb-view-enter rounded-xl border p-4 space-y-2.5"
                        style={{
                          backgroundColor: 'var(--status-warning-bg)',
                          borderColor: 'var(--status-warning-border)',
                          color: 'var(--status-warning-text)',
                        }}
                      >
                        <div className="flex items-start gap-2">
                          <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
                          <div className="text-xs min-w-0 break-words">
                            <div className="font-bold text-sm">
                              Matching Teacher Found ({teacherDuplicate.reason})
                            </div>
                            <p className="mt-0.5 break-words">
                              {teacherDuplicate.record.fullName} ({teacherDuplicate.record.id}) already exists. Update in place to preserve their permanent TCH ID.
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => finalizeTeacherSave(teacherDuplicate.record)}
                          className="bb-btn-primary min-h-[44px] text-xs inline-flex items-center gap-1.5"
                        >
                          <UserCheck className="w-4 h-4" />
                          <span>Update Existing Record (Keep {teacherDuplicate.record.id})</span>
                        </button>
                      </div>
                    )}

                    <div
                      className="rounded-2xl border overflow-hidden"
                      style={{backgroundColor: 'var(--surface-card)', borderColor: 'var(--border-subtle)'}}
                    >
                      <div className="h-[3px] w-full bg-[#0B3B8C]" aria-hidden="true" />
                      <div className="h-[1px] w-full bg-[#D99B26]" aria-hidden="true" />
                      <div className="p-4 sm:p-5 space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b" style={{borderColor: 'var(--border-subtle)'}}>
                          <div>
                            <div className="text-[11px] font-bold uppercase tracking-wider" style={{color: 'var(--brand-primary)'}}>
                              Official Teacher Enrollment Dossier
                            </div>
                            <div className="text-sm font-bold tabular-data mt-0.5">{previewId} · {tcEmpStatus}</div>
                          </div>
                          <span
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold border"
                            style={{
                              backgroundColor: teacherDuplicate ? 'var(--status-warning-bg)' : 'var(--status-success-bg)',
                              borderColor: teacherDuplicate ? 'var(--status-warning-border)' : 'var(--status-success-border)',
                              color: teacherDuplicate ? 'var(--status-warning-text)' : 'var(--status-success-text)',
                            }}
                          >
                            {teacherDuplicate ? <AlertTriangle className="w-3.5 h-3.5" /> : <ShieldCheck className="w-3.5 h-3.5" />}
                            <span>{teacherDuplicate ? 'Duplicate Match' : 'Unique ID Verified'}</span>
                          </span>
                        </div>

                        {/* Section 1: Identity & Portrait */}
                        <section className="rounded-xl border p-3.5 space-y-2.5" style={{backgroundColor: 'var(--surface-elevated)', borderColor: 'var(--border-subtle)'}}>
                          <div className="flex items-center justify-between gap-2">
                            <h4 className="text-xs font-bold uppercase tracking-wide" style={{color: 'var(--text-secondary)'}}>
                              Identity &amp; Portrait
                            </h4>
                            <button
                              type="button"
                              onClick={() => setStep(0)}
                              className="min-h-[36px] px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1 hover:bg-[var(--brand-soft)]"
                              style={{color: 'var(--brand-primary)'}}
                            >
                              <Pencil className="w-3 h-3" /> Edit
                            </button>
                          </div>
                          <div className="flex items-start gap-3.5">
                            <div
                              className="w-[54px] aspect-[19/23] rounded-lg overflow-hidden border bg-white shrink-0 flex items-center justify-center"
                              style={{borderColor: 'var(--border-subtle)'}}
                            >
                              {tcPhotoStamped || tcPhotoRaw ? (
                                <img src={tcPhotoStamped || tcPhotoRaw} alt={tcFullName} className="w-full h-full object-cover" />
                              ) : (
                                <IdCard className="w-5 h-5 text-slate-400" />
                              )}
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5 text-xs flex-1 min-w-0 leading-relaxed">
                              <div className="sm:col-span-2 min-w-0 break-words"><span className="text-[var(--text-muted)]">Full Name:</span> <strong>{tcFullName || '—'}</strong></div>
                              <div className="min-w-0 break-words"><span className="text-[var(--text-muted)]">Role / Qual:</span> <strong>{tcRole} · {tcQual}</strong></div>
                              <div className="min-w-0 break-words"><span className="text-[var(--text-muted)]">Gender / DOB:</span> <strong>{tcGender} · {gcToEc(tcDob).formatted}</strong></div>
                              <div className="min-w-0 break-words"><span className="text-[var(--text-muted)]">Phone:</span> <strong className="tabular-data break-words">{normalizePhone(tcPhone) || '—'}</strong></div>
                              <div className="min-w-0 break-words"><span className="text-[var(--text-muted)]">FIN / FAN:</span> <strong className="tabular-data break-all">{tcFin ? formatFinGrouped(tcFin) : '—'} / {tcFan ? formatFanGrouped(tcFan) : '—'}</strong></div>
                            </div>
                          </div>
                        </section>

                        {/* Section 2: Teaching Load */}
                        <section className="rounded-xl border p-3.5 space-y-2" style={{backgroundColor: 'var(--surface-elevated)', borderColor: 'var(--border-subtle)'}}>
                          <div className="flex items-center justify-between gap-2">
                            <h4 className="text-xs font-bold uppercase tracking-wide" style={{color: 'var(--text-secondary)'}}>
                              Teaching Load &amp; Homeroom
                            </h4>
                            <button
                              type="button"
                              onClick={() => setStep(1)}
                              className="min-h-[36px] px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1 hover:bg-[var(--brand-soft)]"
                              style={{color: 'var(--brand-primary)'}}
                            >
                              <Pencil className="w-3 h-3" /> Edit
                            </button>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5 text-xs leading-relaxed">
                            <div className="min-w-0 break-words"><span className="text-[var(--text-muted)]">Weekly Load:</span> <strong className="tabular-data">{teacherLoadSummary.totalPeriods} periods/wk</strong></div>
                            <div className="min-w-0 break-words">
                              <span className="text-[var(--text-muted)]">Homeroom:</span>{' '}
                              <strong>
                                {tcHomeroomId
                                  ? snapshot.classFolders.find((f) => f.id === tcHomeroomId)?.label || tcHomeroomId
                                  : 'None'}
                              </strong>
                            </div>
                            <div className="sm:col-span-2 min-w-0 break-words">
                              <span className="text-[var(--text-muted)]">Assigned Load:</span>{' '}
                              <strong>
                                {tcPairs.length > 0
                                  ? tcPairs
                                      .map((pair) => {
                                        const [subId, fldId] = pair.split('::');
                                        const sub = snapshot.subjects.find((s) => s.id === subId)?.name || subId;
                                        const sec = snapshot.classFolders.find((f) => f.id === fldId)?.label || fldId;
                                        return `${sub} (${sec})`;
                                      })
                                      .join(', ')
                                  : 'None assigned yet'}
                              </strong>
                            </div>
                          </div>
                        </section>

                        {/* Section 3: Residential & Emergency Address */}
                        <section className="rounded-xl border p-3.5 space-y-2" style={{backgroundColor: 'var(--surface-elevated)', borderColor: 'var(--border-subtle)'}}>
                          <div className="flex items-center justify-between gap-2">
                            <h4 className="text-xs font-bold uppercase tracking-wide" style={{color: 'var(--text-secondary)'}}>
                              Residential &amp; Emergency Address
                            </h4>
                            <button
                              type="button"
                              onClick={() => setStep(0)}
                              className="min-h-[36px] px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1 hover:bg-[var(--brand-soft)]"
                              style={{color: 'var(--brand-primary)'}}
                            >
                              <Pencil className="w-3 h-3" /> Edit
                            </button>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5 text-xs leading-relaxed">
                            <div className="sm:col-span-2 min-w-0 break-words"><span className="text-[var(--text-muted)]">Residential:</span> <strong>{formatAddressParts(tcAddr) || '—'}</strong></div>
                            <div className="min-w-0 break-words"><span className="text-[var(--text-muted)]">Emergency Contact:</span> <strong>{tcEmName.trim() || '—'}</strong></div>
                            <div className="min-w-0 break-words"><span className="text-[var(--text-muted)]">Emergency Phone:</span> <strong className="tabular-data break-words">{normalizePhone(tcEmPhone) || '—'}</strong></div>
                          </div>
                        </section>

                        {/* Section 4: Deduplication Status */}
                        <section className="rounded-xl border p-3.5 flex flex-wrap items-center justify-between gap-3" style={{backgroundColor: 'var(--surface-elevated)', borderColor: 'var(--border-subtle)'}}>
                          <div className="text-xs min-w-0 break-words">
                            <div className="font-bold uppercase tracking-wide text-[11px]" style={{color: 'var(--text-secondary)'}}>
                              Deduplication Status
                            </div>
                            <p className="mt-0.5" style={{color: 'var(--text-primary)'}}>
                              {teacherDuplicate
                                ? `Matches ${teacherDuplicate.record.fullName} (${teacherDuplicate.record.id}) by ${teacherDuplicate.reason}.`
                                : 'No matching staff record found by phone or full name.'}
                            </p>
                          </div>
                          {teacherDuplicate ? (
                            <button
                              type="button"
                              disabled={isSaving}
                              onClick={() => void finalizeTeacherSave(teacherDuplicate.record)}
                              className="bb-btn-primary min-h-[44px] px-4 text-xs inline-flex items-center gap-1.5 disabled:opacity-60"
                            >
                              {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserCheck className="w-4 h-4" />}
                              <span>{isSaving ? 'Saving...' : 'Update Existing Record'}</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={isSaving}
                              onClick={() => void finalizeTeacherSave()}
                              className="bb-btn-primary min-h-[44px] px-4 text-xs inline-flex items-center gap-1.5 disabled:opacity-60"
                            >
                              {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                              <span>{isSaving ? 'Saving...' : isEditingExisting || savedPersonId ? 'Update Existing Record' : 'Confirm & Save New Record'}</span>
                            </button>
                          )}
                        </section>
                      </div>
                    </div>
                  </div>
                )}
              </div>

            </div>

            {/* Right Sticky Live Official Dossier & ID Preview Sidebar (Desktop >= 1024px) */}
            <aside className="hidden lg:block lg:col-span-4 lg:sticky lg:top-0">
              {livePreviewCard}
            </aside>
          </div>
        </div>

        {/* Single Combined Mobile Live Entry & ID Preview + Sticky Bottom Safe-Area Footer */}
        <footer
          className="shrink-0 border-t px-4 sm:px-6 pt-2.5 space-y-2"
          style={{
            backgroundColor: 'var(--surface-card)',
            borderColor: 'var(--border-subtle)',
            paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))',
          }}
        >
          {!keyboardCompact && (
            <div className="lg:hidden">
              <TreeDisclosure
                id="mobile-live-entry-summary"
                title="Live ID Preview & Entry Summary"
                subtitle={`${previewId} · ${completeness.pct}% complete`}
                isOpen={mobileSummaryOpen}
                onToggle={() => setMobileSummaryOpen((v) => !v)}
                className="bb-elevated"
              >
                <div className="p-3 pt-1 max-h-[52dvh] overflow-y-auto space-y-3">
                  <div className="text-xs space-y-1 break-words pb-2 border-b" style={{borderColor: 'var(--border-subtle)'}}>
                    <div><strong>Name:</strong> {(mode === 'student' ? stFullName : tcFullName).trim() || '—'}</div>
                    <div><strong>ID:</strong> <span className="tabular-data">{previewId}</span></div>
                    {mode === 'student' ? (
                      <div><strong>Placement:</strong> {selectedFolder?.label || '—'} · {stEnrollStatus}</div>
                    ) : (
                      <div><strong>Load:</strong> {teacherLoadSummary.totalPeriods} periods/wk · {tcPairs.length} slot(s)</div>
                    )}
                    <div><strong>Address:</strong> {formatAddressParts(mode === 'student' ? stAddr : tcAddr) || '—'}</div>
                  </div>
                  {livePreviewCard}
                </div>
              </TreeDisclosure>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={step === 0 ? onClose : goBack}
              className="bb-btn-secondary min-h-[44px] px-3.5 inline-flex items-center gap-1.5 text-sm"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>{step === 0 ? 'Cancel' : 'Back'}</span>
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleSaveStage}
                className="bb-btn-secondary min-h-[44px] px-3.5 inline-flex items-center gap-1.5 text-sm"
                title="Save current valid progress offline without leaving this step"
              >
                <Save className="w-4 h-4" />
                <span className="hidden min-[380px]:inline">Save Stage</span>
                <span className="min-[380px]:hidden">Save</span>
              </button>

              {step < steps.length - 1 ? (
                <button
                  type="button"
                  onClick={goNext}
                  className="bb-btn-primary min-h-[44px] px-4 sm:px-5 inline-flex items-center gap-1.5 text-sm"
                >
                  <span>Next</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              ) : (
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() =>
                    void (mode === 'student'
                      ? finalizeStudentSave(studentDuplicate?.record)
                      : finalizeTeacherSave(teacherDuplicate?.record))
                  }
                  className="bb-btn-primary min-h-[44px] px-4 sm:px-5 inline-flex items-center gap-1.5 text-sm disabled:opacity-60"
                >
                  {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                  <span>
                    {isSaving
                      ? 'Saving...'
                      : (mode === 'student' ? studentDuplicate : teacherDuplicate)
                        ? 'Update Existing'
                        : isEditingExisting || savedPersonId
                          ? 'Save Changes'
                          : 'Confirm & Save'}
                  </span>
                </button>
              )}
            </div>
          </div>
        </footer>
      </div>
    </div>
  );
};
