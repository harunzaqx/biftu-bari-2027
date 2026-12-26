import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import jsQR from 'jsqr';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Camera,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Crop,
  Eye,
  EyeOff,
  FileImage,
  FileText,
  GraduationCap,
  HelpCircle,
  Loader2,
  MapPin,
  QrCode,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Upload,
  UserCheck,
  UserPlus,
  X,
  XCircle,
} from 'lucide-react';
import {SCHOOL_CREST_URL} from '../data/defaults';
import {TurnstileWidget} from './TurnstileWidget';
import {
  OFFICIAL_TELEGRAM_BOT_HANDLE,
  OFFICIAL_TELEGRAM_BOT_URL,
} from '../utils/telegramLink';
import {
  useTelegramBackButton,
  useTelegramMainButton,
  useTelegramWebApp,
} from '../utils/telegramWebApp';
import {
  DEFAULT_ENROLLMENT_WORKER_URL,
  checkEnrollmentFieldExists,
  extractEnrollmentIdFromQrText,
  fetchPublicEnrollmentConfig,
  fetchPublicEnrollmentStatus,
  findReturningEnrollmentId,
  isDuplicateCheckReady,
  normalizeFieldForDuplicateCheck,
  submitPublicEnrollment,
  verifyExistingStudentById,
  type DuplicateCheckField,
} from '../services/onlineEnrollmentService';
import type {
  AddressInfo,
  NewAdmissionSubtype,
  PublicEnrollmentConfig,
  PublicEnrollmentStatus,
  PublicVerifyMatch,
  StreamType,
  StudentAdmissionType,
} from '../types/school';
import {derivePbkdf2Hash, generateSaltBase64} from '../utils/crypto';
import {
  ETHIOPIAN_MONTHS,
  computeAgeFromDob,
  ecToGc,
  gcToEc,
} from '../utils/ethiopianDate';
import {
  ENROLLMENT_FIREWALL_BLOCK_MESSAGE,
  detectEnrollmentInputAnomaly,
  formatAddressParts,
  formatFanGrouped,
  formatFinGrouped,
  inspectAndValidateUploadFile,
  isValidGrade8AdmissionCode,
  isValidOebStuCode,
  normalizeFan,
  normalizeFin,
  normalizeGrade8AdmissionCode,
  normalizeOebStuCode,
  normalizePhone,
  parsePastedAddress,
  validateSafeEnrollmentInput,
  type EnrollmentAnomalyFieldKey,
  type EnrollmentFirewallFieldKind,
  type EnrollmentInputAnomaly,
} from '../utils/identity';
import {
  compressImageForUpload,
  prepareTranscriptPdfForUpload,
} from '../utils/imageCompression';
import {
  INVALID_PORTRAIT_MESSAGE,
  processUploadedPortrait,
  type PortraitBoundingBox,
} from '../utils/portraitProcessor';
import {
  applyFaviconFromLogo,
  readCachedSchoolLogo,
  refreshPublicLogoFromWorker,
} from '../utils/schoolLogo';
import {PortraitAdjusterSheet} from './PortraitAdjusterSheet';
import {
  PublicLanguageGate,
  readExplicitUrlLang,
  replaceUrlLang,
  type PublicPortalLang,
} from './PublicLanguageGate';

type PortalLang = PublicPortalLang;

const RETURNING_BANNER_COPY: Record<PortalLang, {title: string; body: string; guideLabel: string}> = {
  om: {
    title: 'Barataa/ttuu Mana Barumsaa Biftuu Barii turtee?',
    body: 'Barataa/ttuu Mana Barumsaa Sad. 2ffaa Biftuu Bariitti barachaa jirtu yoo taate, "Promoted" ykn "Repeated" filadhuatii lakkoofsa ENR-... kee galchi — gonkumaa "New" hin filatin.',
    guideLabel: 'Qajeelfama dubbisi',
  },
  am: {
    title: 'ቀደም ሲል የቢፍቱ ባሪ ሁለተኛ ደረጃ ት/ቤት ተማሪ ነዎት?',
    body: 'ቀደም ብለው በቢፍቱ ባሪ ሁለተኛ ደረጃ ት/ቤት የሚማሩ ከሆነ "Promoted" ወይም "Repeated" ይምረጡ እና የENR-... መለያዎን ያስገቡ — በጭራሽ "New" አይምረጡ።',
    guideLabel: 'መመሪያውን ያንብቡ',
  },
  en: {
    title: 'Returning Student?',
    body: 'Already studying at Biftu Bari Secondary School? Choose Promoted or Repeated and enter your ENR-... ID—never choose New.',
    guideLabel: 'Read guide',
  },
};

type PortalTab = 'apply' | 'track';

const STUDENT_TYPES: Array<{
  type: StudentAdmissionType;
  label: string;
  hint: string;
}> = [
  {type: 'New', label: 'New Student', hint: 'First-time admission or transfer'},
  {type: 'Promoted', label: 'Promoted', hint: 'Continuing with existing ID card'},
  {type: 'Repeated', label: 'Repeated', hint: 'Re-enrolling with existing ID card'},
];

const NEW_STUDENT_STEPS = [
  {id: 0, short: 'Identity'},
  {id: 1, short: 'Placement'},
  {id: 2, short: 'Address'},
  {id: 3, short: 'Payment'},
] as const;

const SECTIONS = ['A', 'B', 'C', 'D', 'E', 'F'];
const EMPTY_ADDR: AddressInfo = {region: '', zone: '', woreda: '', town: '', kebele: ''};
const LOCAL_PRESET = 'Oromia, West Arsi Zone, Kore Woreda, Kore Town, 01 Kebele';

const GC_MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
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

function toIsoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function isoToDdMmYyyy(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  if (!m) return '';
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function ecToDdMmYyyy(ec: {year: number; month: number; day: number}): string {
  return `${String(ec.day).padStart(2, '0')}/${String(ec.month).padStart(2, '0')}/${ec.year}`;
}

function formatEtb(amount: number): string {
  const safe = Number.isFinite(amount) && amount >= 0 ? amount : 0;
  return `${safe.toLocaleString(undefined, {
    minimumFractionDigits: safe % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })} ETB`;
}

/**
 * Dual Ethiopian / Gregorian Date of Birth input matching internal Admin enrollment.
 */
const DualDobPicker: React.FC<{
  dob: string;
  onChange: (iso: string) => void;
}> = ({dob, onChange}) => {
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
  const lastRef = useRef(safeIso);

  useEffect(() => {
    if (lastRef.current !== safeIso) {
      lastRef.current = safeIso;
      setGcText(isoToDdMmYyyy(safeIso));
      setEcText(ecToDdMmYyyy(gcToEc(safeIso)));
      setEcError('');
      setGcError('');
    }
  }, [safeIso]);

  const ecYears = useMemo(() => {
    const currYear = gcToEc(new Date()).year;
    return Array.from({length: 40}, (_, i) => currYear - 5 - i);
  }, []);

  const gcYears = useMemo(() => {
    const currYear = new Date().getFullYear();
    return Array.from({length: 40}, (_, i) => currYear - 5 - i);
  }, []);

  const commitIso = (nextIso: string) => {
    lastRef.current = nextIso;
    onChange(nextIso);
    setGcText(isoToDdMmYyyy(nextIso));
    setEcText(ecToDdMmYyyy(gcToEc(nextIso)));
    setEcError('');
    setGcError('');
  };

  const handleEcText = (raw: string) => {
    const formatted = formatMaskedDateInput(raw);
    setEcText(formatted);
    if (!formatted) {
      setEcError('');
      return;
    }
    if (formatted.length < 10) {
      setEcError('Use DD/MM/YYYY (E.C.)');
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
    const currEcYear = gcToEc(new Date()).year;
    if (year < 1900 || year > currEcYear) {
      setEcError(`Year must be 1900–${currEcYear}.`);
      return;
    }
    if (month < 1 || month > 13) {
      setEcError('Month must be 01–13.');
      return;
    }
    const maxDay = getEcMonthMaxDays(year, month);
    if (day < 1 || day > maxDay) {
      setEcError(`Day must be 01–${maxDay}.`);
      return;
    }
    const gcDate = ecToGc(year, month, day);
    if (Number.isNaN(gcDate.getTime())) {
      setEcError('Invalid Ethiopian date.');
      return;
    }
    const nextIso = toIsoDate(gcDate);
    lastRef.current = nextIso;
    onChange(nextIso);
    setGcText(isoToDdMmYyyy(nextIso));
    setEcError('');
    setGcError('');
  };

  const handleGcText = (raw: string) => {
    const formatted = formatMaskedDateInput(raw);
    setGcText(formatted);
    if (!formatted) {
      setGcError('');
      return;
    }
    if (formatted.length < 10) {
      setGcError('Use DD/MM/YYYY (G.C.)');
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
      setGcError(`Year must be 1900–${currGcYear}.`);
      return;
    }
    if (month < 1 || month > 12) {
      setGcError('Month must be 01–12.');
      return;
    }
    const maxDay = getGcMonthMaxDays(year, month);
    if (day < 1 || day > maxDay) {
      setGcError(`Day must be 01–${maxDay}.`);
      return;
    }
    const nextIso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    lastRef.current = nextIso;
    onChange(nextIso);
    setEcText(ecToDdMmYyyy(gcToEc(nextIso)));
    setEcError('');
    setGcError('');
  };

  return (
    <div
      className="sm:col-span-2 rounded-xl border p-3.5 space-y-3"
      style={{
        backgroundColor: 'var(--surface-elevated)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold">
          Date of Birth (E.C. / G.C.) <span className="text-red-600">*</span>
        </span>
        <span className="text-[11px] font-bold tabular-data" style={{color: 'var(--brand-primary)'}}>
          Age: {age}
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {/* Ethiopian Calendar */}
        <div className="space-y-1.5">
          <label className="block text-[11px] font-semibold" style={{color: 'var(--text-secondary)'}}>
            Ethiopian Calendar (DD/MM/YYYY)
          </label>
          <input
            type="text"
            inputMode="numeric"
            value={ecText}
            onChange={(e) => handleEcText(e.target.value)}
            placeholder="e.g., 22/04/2002"
            className="bb-input w-full text-[16px] tabular-data placeholder:italic placeholder:text-[var(--text-muted)]"
          />
          <div className="grid grid-cols-3 gap-1.5">
            <select
              aria-label="Ethiopian day"
              value={ec.day}
              onChange={(e) => commitIso(toIsoDate(ecToGc(ec.year, ec.month, Number(e.target.value))))}
              className="bb-input text-xs px-2"
            >
              {Array.from({length: getEcMonthMaxDays(ec.year, ec.month)}, (_, i) => i + 1).map((d) => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>
            <select
              aria-label="Ethiopian month"
              value={ec.month}
              onChange={(e) => {
                const m = Number(e.target.value);
                const maxD = getEcMonthMaxDays(ec.year, m);
                commitIso(toIsoDate(ecToGc(ec.year, m, Math.min(ec.day, maxD))));
              }}
              className="bb-input text-xs px-1"
            >
              {ETHIOPIAN_MONTHS.map((name, i) => (
                <option key={name} value={i + 1}>{name}</option>
              ))}
            </select>
            <select
              aria-label="Ethiopian year"
              value={ec.year}
              onChange={(e) => {
                const y = Number(e.target.value);
                const maxD = getEcMonthMaxDays(y, ec.month);
                commitIso(toIsoDate(ecToGc(y, ec.month, Math.min(ec.day, maxD))));
              }}
              className="bb-input text-xs px-1.5 tabular-data"
            >
              {!ecYears.includes(ec.year) && <option value={ec.year}>{ec.year}</option>}
              {ecYears.map((y) => (
                <option key={y} value={y}>{y}</option>
              ))}
            </select>
          </div>
          {ecError && <p className="text-[11px] font-medium text-red-600">{ecError}</p>}
        </div>

        {/* Gregorian Calendar */}
        <div className="space-y-1.5">
          <label className="block text-[11px] font-semibold" style={{color: 'var(--text-secondary)'}}>
            Gregorian Calendar (DD/MM/YYYY)
          </label>
          <input
            type="text"
            inputMode="numeric"
            value={gcText}
            onChange={(e) => handleGcText(e.target.value)}
            placeholder="e.g., 01/01/2010"
            className="bb-input w-full text-[16px] tabular-data placeholder:italic placeholder:text-[var(--text-muted)]"
          />
          <div className="grid grid-cols-3 gap-1.5">
            <select
              aria-label="Gregorian day"
              value={gcParts.day}
              onChange={(e) =>
                commitIso(
                  `${gcParts.year}-${String(gcParts.month).padStart(2, '0')}-${String(Number(e.target.value)).padStart(2, '0')}`,
                )
              }
              className="bb-input text-xs px-2"
            >
              {Array.from({length: getGcMonthMaxDays(gcParts.year, gcParts.month)}, (_, i) => i + 1).map((d) => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>
            <select
              aria-label="Gregorian month"
              value={gcParts.month}
              onChange={(e) => {
                const m = Number(e.target.value);
                const maxD = getGcMonthMaxDays(gcParts.year, m);
                commitIso(
                  `${gcParts.year}-${String(m).padStart(2, '0')}-${String(Math.min(gcParts.day, maxD)).padStart(2, '0')}`,
                );
              }}
              className="bb-input text-xs px-1"
            >
              {GC_MONTHS.map((name, i) => (
                <option key={name} value={i + 1}>{name.slice(0, 3)}</option>
              ))}
            </select>
            <select
              aria-label="Gregorian year"
              value={gcParts.year}
              onChange={(e) => {
                const y = Number(e.target.value);
                const maxD = getGcMonthMaxDays(y, gcParts.month);
                commitIso(
                  `${y}-${String(gcParts.month).padStart(2, '0')}-${String(Math.min(gcParts.day, maxD)).padStart(2, '0')}`,
                );
              }}
              className="bb-input text-xs px-1.5 tabular-data"
            >
              {!gcYears.includes(gcParts.year) && <option value={gcParts.year}>{gcParts.year}</option>}
              {gcYears.map((y) => (
                <option key={y} value={y}>{y}</option>
              ))}
            </select>
          </div>
          {gcError && <p className="text-[11px] font-medium text-red-600">{gcError}</p>}
        </div>
      </div>
    </div>
  );
};

/**
 * Standalone Public Online Student Self-Enrollment Portal (?enroll=1).
 * Strictly branched by student type:
 * - New: full canonical student enrollment structure + auto-compressed payment receipt
 * - Promoted / Repeated: ENR lookup (type / camera QR scan / QR image upload) -> public verify -> receipt only
 */
export const OnlineEnrollmentPage: React.FC = () => {
  const [activeTab, setActiveTab] = useState<PortalTab>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('tab') === 'track' ? 'track' : 'apply';
  });
  const [schoolLogo, setSchoolLogo] = useState<string>(SCHOOL_CREST_URL);
  const [config, setConfig] = useState<PublicEnrollmentConfig | null>(null);
  const [configLoading, setConfigLoading] = useState(true);
  const [configError, setConfigError] = useState('');

  // Portal language gate & active language (shows chooser first if ?lang= is missing)
  const [langConfirmed, setLangConfirmed] = useState<boolean>(
    () => readExplicitUrlLang() !== null,
  );
  const [portalLang, setPortalLang] = useState<PortalLang>(
    () => readExplicitUrlLang() ?? 'om',
  );
  const selectPortalLang = useCallback((next: PortalLang) => {
    setPortalLang(next);
    replaceUrlLang(next);
    setLangConfirmed(true);
  }, []);

  // Shared type & payment fields
  const [studentType, setStudentType] = useState<StudentAdmissionType>('New');
  const [newAdmissionSubtype, setNewAdmissionSubtype] = useState<NewAdmissionSubtype>('GRADE_9');
  const [paymentReference, setPaymentReference] = useState('');
  const [receiptDataUrl, setReceiptDataUrl] = useState('');
  const [receiptBlob, setReceiptBlob] = useState<Blob | null>(null);
  const [receiptFileName, setReceiptFileName] = useState('');
  const [receiptSizeNote, setReceiptSizeNote] = useState('');
  const [receiptBusy, setReceiptBusy] = useState(false);

  // Returning student (Promoted / Repeated) verification state
  const [enrInput, setEnrInput] = useState('');
  const [returningOebStuCode, setReturningOebStuCode] = useState('');
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [verifyError, setVerifyError] = useState('');
  const [verifiedMatch, setVerifiedMatch] = useState<PublicVerifyMatch | null>(null);

  // Live duplicate/existing-record auto-check state
  type FieldCheckKey =
    | 'fullName'
    | 'motherName'
    | 'phone'
    | 'fin'
    | 'fan'
    | 'oebStuCode'
    | 'returningOebStuCode'
    | 'grade8AdmissionCode'
    | 'transferCertNo'
    | 'emergencyContactNumber'
    | 'paymentReference';
  type FieldCheckEntry = {
    status: 'idle' | 'checking' | 'ok' | 'warn' | 'block';
    source: 'STUDENT_ROSTER' | 'PENDING_APPLICATION' | null;
    checkedValue: string;
  };
  const [fieldChecks, setFieldChecks] = useState<Partial<Record<FieldCheckKey, FieldCheckEntry>>>({});
  const fieldCheckTimersRef = useRef<Partial<Record<FieldCheckKey, number>>>({});
  const fieldCheckSeqRef = useRef<Partial<Record<FieldCheckKey, number>>>({});

  const clearFieldCheck = useCallback((key: FieldCheckKey) => {
    const prevTimer = fieldCheckTimersRef.current[key];
    if (prevTimer) {
      window.clearTimeout(prevTimer);
      delete fieldCheckTimersRef.current[key];
    }
    fieldCheckSeqRef.current[key] = (fieldCheckSeqRef.current[key] || 0) + 1;
    setFieldChecks((prev) => {
      if (!prev[key]) return prev;
      const next = {...prev};
      delete next[key];
      return next;
    });
  }, []);

  const executeFieldCheck = useCallback(
    async (
      key: FieldCheckKey,
      field: DuplicateCheckField,
      rawValue: string,
      excludeEnrollmentId?: string,
    ) => {
      if (!isDuplicateCheckReady(field, rawValue)) {
        clearFieldCheck(key);
        return;
      }
      const norm = normalizeFieldForDuplicateCheck(field, rawValue);
      const seq = (fieldCheckSeqRef.current[key] || 0) + 1;
      fieldCheckSeqRef.current[key] = seq;
      setFieldChecks((prev) => ({
        ...prev,
        [key]: {status: 'checking', source: null, checkedValue: norm},
      }));
      const res = await checkEnrollmentFieldExists(field, rawValue, {
        excludeEnrollmentId,
      });
      if (fieldCheckSeqRef.current[key] !== seq) return;
      if (!res.ok) {
        setFieldChecks((prev) => ({
          ...prev,
          [key]: {status: 'idle', source: null, checkedValue: norm},
        }));
        return;
      }
      if (res.exists) {
        setFieldChecks((prev) => ({
          ...prev,
          [key]: {
            status: res.severity === 'BLOCK' ? 'block' : 'warn',
            source: res.source,
            checkedValue: norm,
          },
        }));
      } else {
        setFieldChecks((prev) => ({
          ...prev,
          [key]: {status: 'ok', source: null, checkedValue: norm},
        }));
      }
    },
    [clearFieldCheck],
  );

  const scheduleFieldCheck = useCallback(
    (
      key: FieldCheckKey,
      field: DuplicateCheckField,
      rawValue: string,
      excludeEnrollmentId?: string,
    ) => {
      const prevTimer = fieldCheckTimersRef.current[key];
      if (prevTimer) {
        window.clearTimeout(prevTimer);
      }
      if (!isDuplicateCheckReady(field, rawValue)) {
        clearFieldCheck(key);
        return;
      }
      const norm = normalizeFieldForDuplicateCheck(field, rawValue);
      setFieldChecks((prev) => ({
        ...prev,
        [key]: {status: 'checking', source: null, checkedValue: norm},
      }));
      fieldCheckTimersRef.current[key] = window.setTimeout(() => {
        delete fieldCheckTimersRef.current[key];
        void executeFieldCheck(key, field, rawValue, excludeEnrollmentId);
      }, 450);
    },
    [clearFieldCheck, executeFieldCheck],
  );

  const triggerFieldCheckNow = useCallback(
    (
      key: FieldCheckKey,
      field: DuplicateCheckField,
      rawValue: string,
      excludeEnrollmentId?: string,
    ) => {
      const prevTimer = fieldCheckTimersRef.current[key];
      if (prevTimer) {
        window.clearTimeout(prevTimer);
        delete fieldCheckTimersRef.current[key];
      }
      void executeFieldCheck(key, field, rawValue, excludeEnrollmentId);
    },
    [executeFieldCheck],
  );

  useEffect(() => {
    const timers = fieldCheckTimersRef.current;
    return () => {
      Object.values(timers).forEach((t) => {
        if (t) window.clearTimeout(t);
      });
    };
  }, []);

  const hasBlockConflictForStep = useCallback(
    (stepIdx: number): string | null => {
      if (stepIdx === 0) {
        if (fieldChecks.oebStuCode?.status === 'block') {
          return 'This OEB Student ID (STU Number) already exists in school records. Please change it or switch to Returning Student.';
        }
        if (fieldChecks.fin?.status === 'block') {
          return 'This 12-digit FIN already exists in school records. Please enter a different valid FIN or leave it blank.';
        }
        if (fieldChecks.fan?.status === 'block') {
          return 'This 16-digit FAN already exists in school records. Please enter a different valid FAN or leave it blank.';
        }
      }
      if (stepIdx === 1) {
        if (fieldChecks.grade8AdmissionCode?.status === 'block') {
          return 'This Grade 8 Ministry admission code already exists in school records. Please enter a different valid code.';
        }
        if (fieldChecks.transferCertNo?.status === 'block') {
          return 'This Transfer Certificate number already exists in school records. Please enter a different number or leave it blank.';
        }
      }
      if (stepIdx === 3) {
        if (fieldChecks.paymentReference?.status === 'block') {
          return 'This payment transaction reference has already been used. Please enter a different valid receipt reference.';
        }
      }
      return null;
    },
    [fieldChecks],
  );

  const hasReturningBlockConflict = useMemo(() => {
    return (
      fieldChecks.returningOebStuCode?.status === 'block' ||
      fieldChecks.paymentReference?.status === 'block'
    );
  }, [fieldChecks.returningOebStuCode?.status, fieldChecks.paymentReference?.status]);

  const anyNewFormBlock = useMemo(() => {
    return Boolean(
      hasBlockConflictForStep(0) ||
        hasBlockConflictForStep(1) ||
        hasBlockConflictForStep(3),
    );
  }, [hasBlockConflictForStep]);

  const renderFieldCheckStatus = (
    key: FieldCheckKey,
    options?: {
      blockText?: string;
      warnText?: string;
      allowSwitchToReturning?: boolean;
    },
  ) => {
    const entry = fieldChecks[key];
    if (!entry || entry.status === 'idle' || entry.status === 'ok') return null;
    if (entry.status === 'checking') {
      return (
        <p className="mt-1 text-[11px] font-medium inline-flex items-center gap-1.5" style={{color: 'var(--text-muted)'}}>
          <Loader2 className="w-3 h-3 animate-spin" />
          <span>Checking availability...</span>
        </p>
      );
    }
    const sourceLabel =
      entry.source === 'STUDENT_ROSTER'
        ? 'the active student roster'
        : 'an existing enrollment application';
    if (entry.status === 'block') {
      return (
        <div
          role="alert"
          className="mt-1.5 p-2.5 rounded-lg border text-[11px] sm:text-xs font-medium flex items-start gap-2"
          style={{
            backgroundColor: 'var(--status-danger-bg)',
            borderColor: 'var(--status-danger-border)',
            color: 'var(--status-danger-text)',
          }}
        >
          <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            {options?.blockText ||
              `Already exists in ${sourceLabel}. Please change this value before proceeding.`}
          </span>
        </div>
      );
    }
    return (
      <div
        role="status"
        className="mt-1.5 p-2.5 rounded-lg border text-[11px] sm:text-xs font-medium space-y-2"
        style={{
          backgroundColor: 'rgba(245, 158, 11, 0.12)',
          borderColor: 'rgba(217, 119, 6, 0.45)',
          color: '#92400e',
        }}
      >
        <div className="flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            {options?.warnText ||
              `This value already exists in ${sourceLabel} at Biftu Bari Secondary School. If this is a sibling or shared family number, you can continue.`}
          </span>
        </div>
        {options?.allowSwitchToReturning && (
          <button
            type="button"
            onClick={() => {
              stopCamera();
              setStudentType('Promoted');
              setNewStep(0);
              setSubmitError('');
              setVerifyError('');
            }}
            className="min-h-[36px] px-3 rounded-lg text-[11px] font-bold text-white inline-flex items-center gap-1.5"
            style={{backgroundColor: '#0B2545'}}
          >
            <UserCheck className="w-3.5 h-3.5" />
            <span>Switch to Returning Student (Promoted / Repeated)</span>
          </button>
        )}
      </div>
    );
  };
  const [qrDecodeBusy, setQrDecodeBusy] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);

  // Forgot ENR ID bottom sheet state
  const [findIdOpen, setFindIdOpen] = useState(false);
  const [findFullName, setFindFullName] = useState('');
  const [findDobEc, setFindDobEc] = useState('');
  const [findEmergencyPhone, setFindEmergencyPhone] = useState('');
  const [findBusy, setFindBusy] = useState(false);
  const [findError, setFindError] = useState('');
  const [findSuccess, setFindSuccess] = useState('');

  // New Student canonical 4-step state
  const [newStep, setNewStep] = useState(0);
  const currentStepHasBlock = useMemo(() => {
    return Boolean(hasBlockConflictForStep(newStep));
  }, [hasBlockConflictForStep, newStep]);
  const [fullName, setFullName] = useState('');
  const [motherName, setMotherName] = useState('');
  const [gender, setGender] = useState<'Male' | 'Female'>('Male');
  const [dateOfBirth, setDateOfBirth] = useState('2010-01-01');
  const [phone, setPhone] = useState('');
  const [fin, setFin] = useState('');
  const [fan, setFan] = useState('');
  const [oebStuCode, setOebStuCode] = useState('');
  const [grade8AdmissionCode, setGrade8AdmissionCode] = useState('');
  const [grade, setGrade] = useState<number>(9);
  const [section, setSection] = useState('A');
  const [stream, setStream] = useState<StreamType>('General');
  const [previousSchool, setPreviousSchool] = useState('');
  const [transferCertNo, setTransferCertNo] = useState('');
  const [lastGradeCompleted, setLastGradeCompleted] = useState('Grade 8');
  const [addressParts, setAddressParts] = useState<AddressInfo>(EMPTY_ADDR);
  const [addressAutoSplitNote, setAddressAutoSplitNote] = useState('');
  const [emergencyContactName, setEmergencyContactName] = useState('');
  const [emergencyContactNumber, setEmergencyContactNumber] = useState('');

  type FirewallFieldKey =
    | EnrollmentAnomalyFieldKey
    | 'enrInput'
    | 'trackCode'
    | 'findFullName'
    | 'findEmergencyPhone';

  const [firewallErrors, setFirewallErrors] = useState<
    Partial<Record<FirewallFieldKey, string>>
  >({});
  const [inputAnomalies, setInputAnomalies] = useState<
    Partial<Record<FirewallFieldKey, EnrollmentInputAnomaly>>
  >({});

  const setFirewallError = useCallback(
    (key: FirewallFieldKey, message?: string) => {
      setFirewallErrors((prev) => {
        if (!message) {
          if (!prev[key]) return prev;
          const next = {...prev};
          delete next[key];
          return next;
        }
        if (prev[key] === message) return prev;
        return {...prev, [key]: message};
      });
    },
    [],
  );

  const setInputAnomaly = useCallback(
    (key: FirewallFieldKey, anomaly: EnrollmentInputAnomaly | null) => {
      setInputAnomalies((prev) => {
        if (!anomaly) {
          if (!prev[key]) return prev;
          const next = {...prev};
          delete next[key];
          return next;
        }
        return {...prev, [key]: anomaly};
      });
    },
    [],
  );

  const hasStepFirewallError = useCallback(
    (stepIdx: number): boolean => {
      const keysByStep: FirewallFieldKey[][] = [
        [
          'fullName',
          'motherName',
          'phone',
          'fin',
          'fan',
          ...(newAdmissionSubtype === 'TRANSFERRED'
            ? (['oebStuCode'] as FirewallFieldKey[])
            : []),
        ],
        newAdmissionSubtype === 'GRADE_9'
          ? ['grade8AdmissionCode']
          : ['previousSchool', 'transferCertNo'],
        [
          'region',
          'zone',
          'woreda',
          'town',
          'kebele',
          'emergencyContactName',
          'emergencyContactNumber',
        ],
        ['paymentReference'],
      ];
      return (keysByStep[stepIdx] || []).some((k) => Boolean(firewallErrors[k]));
    },
    [firewallErrors, newAdmissionSubtype],
  );

  const currentStepHasFirewallError = useMemo(
    () => hasStepFirewallError(newStep),
    [hasStepFirewallError, newStep],
  );

  const anyNewFirewallError = useMemo(
    () =>
      [0, 1, 2, 3].some((idx) => hasStepFirewallError(idx)),
    [hasStepFirewallError],
  );

  const hasReturningFirewallError = useMemo(
    () =>
      Boolean(
        firewallErrors.enrInput ||
          firewallErrors.returningOebStuCode ||
          firewallErrors.paymentReference,
      ),
    [
      firewallErrors.enrInput,
      firewallErrors.paymentReference,
      firewallErrors.returningOebStuCode,
    ],
  );

  // Required Previous Transcript upload (Transferred students: image <= 350 KB or PDF <= 2 MB)
  const [transcriptDataUrl, setTranscriptDataUrl] = useState('');
  const [transcriptBlob, setTranscriptBlob] = useState<Blob | null>(null);
  const [transcriptMimeType, setTranscriptMimeType] = useState('');
  const [transcriptFileName, setTranscriptFileName] = useState('');
  const [transcriptSizeNote, setTranscriptSizeNote] = useState('');
  const [transcriptBusy, setTranscriptBusy] = useState(false);

  // Required Grade 8 Ministry Card upload (Grade 9 New students: image <= 350 KB or PDF <= 2 MB)
  const [ministryCardDataUrl, setMinistryCardDataUrl] = useState('');
  const [ministryCardBlob, setMinistryCardBlob] = useState<Blob | null>(null);
  const [ministryCardMimeType, setMinistryCardMimeType] = useState('');
  const [ministryCardFileName, setMinistryCardFileName] = useState('');
  const [ministryCardSizeNote, setMinistryCardSizeNote] = useState('');
  const [ministryCardBusy, setMinistryCardBusy] = useState(false);

  // Optional portal password (client-side fresh 16-byte salt + PBKDF2-SHA256)
  const [portalPassword, setPortalPassword] = useState('');
  const [showPortalPassword, setShowPortalPassword] = useState(false);

  // Mandatory Portrait upload + smart adjuster (New students)
  const [portraitDataUrl, setPortraitDataUrl] = useState('');
  const [portraitBlob, setPortraitBlob] = useState<Blob | null>(null);
  const [portraitFileName, setPortraitFileName] = useState('');
  const [portraitSizeNote, setPortraitSizeNote] = useState('');
  const [portraitBusy, setPortraitBusy] = useState(false);
  const [portraitError, setPortraitError] = useState('');
  const [portraitAdjuster, setPortraitAdjuster] = useState<{
    sourceDataUrl: string;
    suggestedBox?: PortraitBoundingBox;
    autoTone?: {brightness: number; contrast: number};
    fileName: string;
  } | null>(null);
  const portraitInputRef = useRef<HTMLInputElement | null>(null);

  const [submitError, setSubmitError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState('');
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);
  const [copiedKey, setCopiedKey] = useState<'account' | 'code' | 'enr' | null>(null);
  const [receiptResult, setReceiptResult] = useState<{
    applicationCode: string;
    enrollmentNumber?: string;
    studentType: StudentAdmissionType;
    expectedFeeEtb: number;
    submittedAt: string;
  } | null>(null);

  // Track Status tab (supports both APP-... and ENR-...)
  const [trackCode, setTrackCode] = useState(() => {
    try {
      const code = new URLSearchParams(window.location.search).get('code');
      return code ? code.trim().toUpperCase().slice(0, 40) : '';
    } catch {
      return '';
    }
  });
  const [trackBusy, setTrackBusy] = useState(false);
  const [trackError, setTrackError] = useState('');
  const [trackStatus, setTrackStatus] = useState<PublicEnrollmentStatus | null>(null);

  const isMountedRef = useRef(true);
  const enrollmentFormRef = useRef<HTMLFormElement | null>(null);
  const {isTelegramMiniApp, triggerHaptic} = useTelegramWebApp();

  const stopCamera = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    if (isMountedRef.current) {
      setCameraOpen(false);
    }
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    const hidePwd = () => setShowPortalPassword(false);
    window.addEventListener('blur', hidePwd);
    document.addEventListener('visibilitychange', hidePwd);
    return () => {
      isMountedRef.current = false;
      window.removeEventListener('blur', hidePwd);
      document.removeEventListener('visibilitychange', hidePwd);
      stopCamera();
      setShowPortalPassword(false);
      setPortalPassword('');
    };
  }, [stopCamera]);

  useEffect(() => {
    const cached = readCachedSchoolLogo();
    if (cached?.logo) {
      setSchoolLogo(cached.logo);
      applyFaviconFromLogo(cached.logo);
    }
    void refreshPublicLogoFromWorker(
      DEFAULT_ENROLLMENT_WORKER_URL,
      cached?.updatedAt,
    ).then((fresh) => {
      if (isMountedRef.current && fresh.updated && fresh.logo) {
        setSchoolLogo(fresh.logo);
        applyFaviconFromLogo(fresh.logo);
      }
    });
  }, []);

  const loadConfig = async () => {
    setConfigLoading(true);
    setConfigError('');
    const res = await fetchPublicEnrollmentConfig();
    if (!isMountedRef.current) return;
    setConfigLoading(false);
    if (res.ok && res.config) {
      setConfig(res.config);
    } else {
      setConfigError(res.error || 'Could not load registration fee details.');
    }
  };

  useEffect(() => {
    void loadConfig();
  }, []);

  useEffect(() => {
    if (newAdmissionSubtype === 'GRADE_9') {
      if (lastGradeCompleted !== 'Grade 8') setLastGradeCompleted('Grade 8');
      if (grade !== 9) setGrade(9);
      if (stream !== 'General') setStream('General');
      return;
    }

    // TRANSFERRED strict academic progression rules
    if (lastGradeCompleted === 'Grade 8') {
      if (grade !== 9) setGrade(9);
      if (stream !== 'General') setStream('General');
    } else if (lastGradeCompleted === 'Grade 9') {
      if (grade !== 10) setGrade(10);
      if (stream !== 'General') setStream('General');
    } else if (lastGradeCompleted === 'Grade 10') {
      if (grade !== 11 && grade !== 12) setGrade(11);
      if (stream === 'General') setStream('Natural Science');
    } else if (lastGradeCompleted === 'Grade 11') {
      if (grade !== 12) setGrade(12);
      if (stream === 'General') setStream('Natural Science');
    } else {
      setLastGradeCompleted('Grade 8');
    }
  }, [newAdmissionSubtype, lastGradeCompleted, grade, stream]);

  const copyText = async (value: string, key: 'account' | 'code' | 'enr') => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => {
        if (isMountedRef.current) {
          setCopiedKey((prev) => (prev === key ? null : prev));
        }
      }, 2000);
    } catch {
      // ignore restricted clipboard contexts
    }
  };

  const handleVerifyEnr = useCallback(async (rawId: string) => {
    const clean = rawId.trim().toUpperCase();
    setVerifyError('');
    setSubmitError('');
    setVerifiedMatch(null);
    if (!clean) {
      setVerifyError('Enter or scan your Enrollment Number (e.g., ENR-2026-0001).');
      return;
    }
    const fw = validateSafeEnrollmentInput('referenceId', clean);
    if (!fw.ok) {
      setFirewallError('enrInput', fw.error || ENROLLMENT_FIREWALL_BLOCK_MESSAGE);
      setVerifyError(fw.error || ENROLLMENT_FIREWALL_BLOCK_MESSAGE);
      return;
    }
    setFirewallError('enrInput');
    setEnrInput(clean);
    setVerifyBusy(true);
    const res = await verifyExistingStudentById(clean);
    if (!isMountedRef.current) return;
    setVerifyBusy(false);
    if (!res.ok || !res.match) {
      setVerifyError(res.error || 'Could not verify that Enrollment Number.');
      return;
    }
    setVerifiedMatch(res.match);
    if (res.match.hasOebStuCode) {
      setReturningOebStuCode('');
      clearFieldCheck('returningOebStuCode');
      setFirewallError('returningOebStuCode');
      setInputAnomaly('returningOebStuCode', null);
    }
  }, [clearFieldCheck, setFirewallError, setInputAnomaly]);

  const switchToReturningStudent = useCallback(
    (detectedEnrId?: string) => {
      stopCamera();
      setStudentType('Promoted');
      setNewStep(0);
      setSubmitError('');
      setVerifyError('');
      setFirewallErrors({});
      setInputAnomalies({});
      if (detectedEnrId) {
        setEnrInput(detectedEnrId);
        void handleVerifyEnr(detectedEnrId);
      }
    },
    [handleVerifyEnr, stopCamera],
  );

  const handleGuardedTextChange = useCallback(
    (
      key: FirewallFieldKey,
      fieldKind: EnrollmentFirewallFieldKind,
      rawValue: string,
      setter: (val: string) => void,
      options?: {uppercase?: boolean; detectAnomaly?: boolean},
    ): string | null => {
      const candidate = options?.uppercase ? rawValue.toUpperCase() : rawValue;
      const fw = validateSafeEnrollmentInput(fieldKind, candidate);
      if (!fw.ok) {
        setFirewallError(key, fw.error || ENROLLMENT_FIREWALL_BLOCK_MESSAGE);
        setInputAnomaly(key, null);
        return null;
      }
      setFirewallError(key);
      if (options?.detectAnomaly !== false) {
        const anomaly = detectEnrollmentInputAnomaly(
          key as EnrollmentAnomalyFieldKey,
          candidate,
        );
        setInputAnomaly(key, anomaly);
      } else {
        setInputAnomaly(key, null);
      }
      setter(candidate);
      return candidate;
    },
    [setFirewallError, setInputAnomaly],
  );

  const handleGuardedNumericChange = useCallback(
    (
      key: EnrollmentAnomalyFieldKey,
      normalizer: (val: string) => string,
      rawValue: string,
      setter: (val: string) => void,
    ): string | null => {
      const fwCheck = validateSafeEnrollmentInput('numericCode', rawValue);
      if (fwCheck.ok) {
        setFirewallError(key);
        setInputAnomaly(key, null);
        const clean = normalizer(rawValue);
        setter(clean);
        return clean;
      }

      const anomaly = detectEnrollmentInputAnomaly(key, rawValue);
      if (anomaly?.kind === 'returning_enr_id') {
        setFirewallError(key);
        setInputAnomaly(key, anomaly);
        return null;
      }
      if (
        (anomaly?.kind === 'cleaned_stu_prefix' || anomaly?.kind === 'cleaned_digits') &&
        typeof anomaly.cleanedValue === 'string' &&
        validateSafeEnrollmentInput('numericCode', anomaly.cleanedValue).ok
      ) {
        setFirewallError(key);
        setInputAnomaly(key, anomaly);
        setter(anomaly.cleanedValue);
        return anomaly.cleanedValue;
      }

      setFirewallError(key, fwCheck.error || ENROLLMENT_FIREWALL_BLOCK_MESSAGE);
      setInputAnomaly(key, null);
      return null;
    },
    [setFirewallError, setInputAnomaly],
  );

  const renderInputGuards = (key: FirewallFieldKey) => {
    const fwErr = firewallErrors[key];
    const anomaly = inputAnomalies[key];
    return (
      <>
        {fwErr && (
          <div
            role="alert"
            className="mt-1.5 p-2.5 rounded-lg border text-[11px] sm:text-xs font-semibold flex items-center justify-between gap-2"
            style={{
              backgroundColor: 'var(--status-danger-bg)',
              borderColor: 'var(--status-danger-border)',
              color: 'var(--status-danger-text)',
            }}
          >
            <span className="inline-flex items-center gap-1.5">
              <XCircle className="w-4 h-4 shrink-0" />
              <span>{fwErr}</span>
            </span>
            <button
              type="button"
              onClick={() => setFirewallError(key)}
              className="text-[11px] font-bold underline shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}
        {!fwErr && anomaly && (
          <div
            role="status"
            className="mt-1.5 p-2.5 rounded-lg border text-[11px] sm:text-xs font-medium space-y-2"
            style={
              anomaly.tone === 'green'
                ? {
                    backgroundColor: 'var(--status-success-bg)',
                    borderColor: 'var(--status-success-border)',
                    color: 'var(--status-success-text)',
                  }
                : {
                    backgroundColor: 'rgba(245, 158, 11, 0.12)',
                    borderColor: 'rgba(217, 119, 6, 0.45)',
                    color: '#92400e',
                  }
            }
          >
            <div className="flex items-start gap-2">
              {anomaly.tone === 'green' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <span>{anomaly.message}</span>
            </div>
            {anomaly.kind === 'returning_enr_id' && (
              <button
                type="button"
                onClick={() => switchToReturningStudent(anomaly.detectedEnrId)}
                className="min-h-[36px] px-3 rounded-lg text-[11px] font-bold text-white inline-flex items-center gap-1.5"
                style={{backgroundColor: '#0B2545'}}
              >
                <UserCheck className="w-3.5 h-3.5" />
                <span>Switch to Returning Student (Promoted / Repeated)</span>
              </button>
            )}
          </div>
        )}
      </>
    );
  };

  const handleDecodedQr = useCallback(
    (rawText: string) => {
      const extracted = extractEnrollmentIdFromQrText(rawText);
      stopCamera();
      if (!extracted) {
        setVerifyError('QR code scanned, but no valid ENR-... Enrollment Number was found.');
        return;
      }
      setEnrInput(extracted);
      void handleVerifyEnr(extracted);
    },
    [handleVerifyEnr, stopCamera],
  );

  const startCameraScan = async () => {
    setVerifyError('');
    setCameraError('');
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('Camera access is not available in this browser. Upload a QR photo instead.');
      return;
    }
    try {
      setCameraOpen(true);
      const mediaStream = await navigator.mediaDevices.getUserMedia({
        video: {facingMode: 'environment'},
        audio: false,
      });
      if (!isMountedRef.current) {
        mediaStream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = mediaStream;
      if (videoRef.current) {
        videoRef.current.srcObject = mediaStream;
        await videoRef.current.play();
      }

      const scanFrame = async () => {
        const video = videoRef.current;
        const canvas = canvasRef.current;
        if (!isMountedRef.current || !streamRef.current) return;
        if (!video || !canvas || video.readyState < 2) {
          rafRef.current = requestAnimationFrame(scanFrame);
          return;
        }

        const BarcodeDetectorCtor = (window as unknown as {
          BarcodeDetector?: new (opts?: {formats: string[]}) => {
            detect: (src: HTMLVideoElement) => Promise<Array<{rawValue?: string}>>;
          };
        }).BarcodeDetector;

        if (BarcodeDetectorCtor) {
          try {
            const detector = new BarcodeDetectorCtor({formats: ['qr_code']});
            const found = await detector.detect(video);
            if (found[0]?.rawValue) {
              handleDecodedQr(found[0].rawValue);
              return;
            }
          } catch {
            // fall through to jsQR
          }
        }

        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const decoded = jsQR(imgData.data, imgData.width, imgData.height);
          if (decoded?.data) {
            handleDecodedQr(decoded.data);
            return;
          }
        }
        rafRef.current = requestAnimationFrame(scanFrame);
      };

      rafRef.current = requestAnimationFrame(scanFrame);
    } catch {
      stopCamera();
      setCameraError('Could not open camera. Check permission or upload a QR photo instead.');
    }
  };

  const handleQrPhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setVerifyError('');
    setQrDecodeBusy(true);
    const fw = await inspectAndValidateUploadFile(file, {
      allowPdf: false,
      label: 'QR photo',
    });
    if (!isMountedRef.current) return;
    if (!fw.ok) {
      setQrDecodeBusy(false);
      setVerifyError(fw.error || 'Unsafe file blocked.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          const maxSide = 1400;
          const scale = Math.min(1, maxSide / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
          canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
          canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            setVerifyError('Could not read the selected QR image.');
            return;
          }
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const code = jsQR(imgData.data, imgData.width, imgData.height);
          if (code?.data) {
            handleDecodedQr(code.data);
          } else {
            setVerifyError('No QR code detected inside that photo. Try a clearer image or type your ENR ID.');
          }
        } finally {
          if (isMountedRef.current) setQrDecodeBusy(false);
        }
      };
      img.onerror = () => {
        if (isMountedRef.current) {
          setQrDecodeBusy(false);
          setVerifyError('Could not decode the selected image file.');
        }
      };
      img.src = String(reader.result || '');
    };
    reader.onerror = () => {
      if (isMountedRef.current) {
        setQrDecodeBusy(false);
        setVerifyError('Failed to read the selected QR photo.');
      }
    };
    reader.readAsDataURL(file);
  };

  const handleImageSelect = async (
    e: React.ChangeEvent<HTMLInputElement>,
    kind: 'receipt' | 'portrait',
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setSubmitError('');
    if (kind === 'receipt') {
      setReceiptBusy(true);
      try {
        const fw = await inspectAndValidateUploadFile(file, {
          allowPdf: false,
          label: 'payment receipt',
        });
        if (!isMountedRef.current) return;
        if (!fw.ok) {
          setSubmitError(fw.error || 'Unsafe file blocked.');
          return;
        }
        const result = await compressImageForUpload(file, {
          kind: 'receipt',
          preserveAlpha: false,
        });
        if (!isMountedRef.current) return;
        setReceiptBlob(result.blob);
        setReceiptDataUrl(result.dataUrl);
        setReceiptFileName(result.fileName);
        setReceiptSizeNote(result.sizeDeltaLabel);
      } catch (err) {
        if (isMountedRef.current) {
          setSubmitError(err instanceof Error ? err.message : 'Could not process selected receipt image.');
        }
      } finally {
        if (isMountedRef.current) setReceiptBusy(false);
      }
      return;
    }

    setPortraitError('');
    setPortraitBusy(true);
    try {
      const fw = await inspectAndValidateUploadFile(file, {
        allowPdf: false,
        label: 'student portrait',
      });
      if (!isMountedRef.current) return;
      if (!fw.ok) {
        setPortraitError(fw.error || 'Unsafe file blocked.');
        return;
      }
      const analysis = await processUploadedPortrait(file, '3:4');
      if (!isMountedRef.current) return;
      if (!analysis.ok || !analysis.sourceDataUrl) {
        setPortraitError(analysis.error || INVALID_PORTRAIT_MESSAGE);
        return;
      }
      setPortraitAdjuster({
        sourceDataUrl: analysis.sourceDataUrl,
        suggestedBox: analysis.suggestedBox,
        autoTone: analysis.autoTone,
        fileName: `${file.name.replace(/\.[^.]+$/, '') || 'portrait'}.webp`,
      });
    } catch {
      if (isMountedRef.current) {
        setPortraitError(INVALID_PORTRAIT_MESSAGE);
      }
    } finally {
      if (isMountedRef.current) setPortraitBusy(false);
    }
  };

  const handleTranscriptSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setSubmitError('');
    setTranscriptBusy(true);
    try {
      const fw = await inspectAndValidateUploadFile(file, {
        allowPdf: true,
        label: 'previous school transcript',
      });
      if (!isMountedRef.current) return;
      if (!fw.ok) {
        setSubmitError(fw.error || 'Unsafe transcript file blocked.');
        return;
      }
      if (fw.detectedType === 'application/pdf') {
        const prepared = prepareTranscriptPdfForUpload(file);
        if (!isMountedRef.current) return;
        setTranscriptBlob(prepared.blob);
        setTranscriptDataUrl('');
        setTranscriptMimeType(prepared.mimeType);
        setTranscriptFileName(prepared.fileName);
        setTranscriptSizeNote(prepared.sizeDeltaLabel);
      } else {
        const result = await compressImageForUpload(file, {
          kind: 'transcript',
          preserveAlpha: false,
        });
        if (!isMountedRef.current) return;
        setTranscriptBlob(result.blob);
        setTranscriptDataUrl(result.dataUrl);
        setTranscriptMimeType(result.mimeType);
        setTranscriptFileName(result.fileName);
        setTranscriptSizeNote(result.sizeDeltaLabel);
      }
    } catch (err) {
      if (isMountedRef.current) {
        setSubmitError(err instanceof Error ? err.message : 'Could not process transcript file.');
      }
    } finally {
      if (isMountedRef.current) setTranscriptBusy(false);
    }
  };

  const handleMinistryCardSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setSubmitError('');
    setMinistryCardBusy(true);
    try {
      const fw = await inspectAndValidateUploadFile(file, {
        allowPdf: true,
        label: 'Grade 8 Ministry Card',
      });
      if (!isMountedRef.current) return;
      if (!fw.ok) {
        setSubmitError(fw.error || 'Unsafe Ministry Card file blocked.');
        return;
      }
      if (fw.detectedType === 'application/pdf') {
        const prepared = prepareTranscriptPdfForUpload(file);
        if (!isMountedRef.current) return;
        setMinistryCardBlob(prepared.blob);
        setMinistryCardDataUrl('');
        setMinistryCardMimeType(prepared.mimeType);
        setMinistryCardFileName(prepared.fileName);
        setMinistryCardSizeNote(prepared.sizeDeltaLabel);
      } else {
        const result = await compressImageForUpload(file, {
          kind: 'transcript',
          preserveAlpha: false,
        });
        if (!isMountedRef.current) return;
        setMinistryCardBlob(result.blob);
        setMinistryCardDataUrl(result.dataUrl);
        setMinistryCardMimeType(result.mimeType);
        setMinistryCardFileName(result.fileName);
        setMinistryCardSizeNote(result.sizeDeltaLabel);
      }
    } catch (err) {
      if (isMountedRef.current) {
        setSubmitError(err instanceof Error ? err.message : 'Could not process Grade 8 Ministry Card file.');
      }
    } finally {
      if (isMountedRef.current) setMinistryCardBusy(false);
    }
  };

  const handleFindEnrollmentId = async (e: React.FormEvent) => {
    e.preventDefault();
    setFindError('');
    setFindSuccess('');
    const cleanName = findFullName.trim();
    const cleanPhone = findEmergencyPhone.trim();
    const dobMatch = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(findDobEc.trim());
    if (
      firewallErrors.findFullName ||
      firewallErrors.findEmergencyPhone ||
      !validateSafeEnrollmentInput('personName', cleanName).ok ||
      !validateSafeEnrollmentInput('phone', cleanPhone).ok
    ) {
      setFindError(ENROLLMENT_FIREWALL_BLOCK_MESSAGE);
      return;
    }
    if (cleanName.length < 3) {
      setFindError('Enter your exact full name as shown on your school record.');
      return;
    }
    if (!dobMatch) {
      setFindError('Enter your Ethiopian date of birth as DD/MM/YYYY (e.g., 14/05/2003).');
      return;
    }
    const ecDay = Number(dobMatch[1]);
    const ecMonth = Number(dobMatch[2]);
    const ecYear = Number(dobMatch[3]);
    if (ecYear < 1980 || ecYear > 2020 || ecMonth < 1 || ecMonth > 13 || ecDay < 1 || ecDay > getEcMonthMaxDays(ecYear, ecMonth)) {
      setFindError('Enter a valid Ethiopian calendar date (DD/MM/YYYY E.C.).');
      return;
    }
    if (cleanPhone.replace(/\D/g, '').length < 9) {
      setFindError('Enter a valid emergency contact phone number.');
      return;
    }
    const gcDate = ecToGc(ecYear, ecMonth, ecDay);
    const isoDob = toIsoDate(gcDate);

    setFindBusy(true);
    const res = await findReturningEnrollmentId({
      fullName: cleanName,
      dateOfBirth: isoDob,
      emergencyContactNumber: cleanPhone,
    });
    if (!isMountedRef.current) return;
    setFindBusy(false);
    if (!res.ok || !res.enrollmentId) {
      setFindError(res.error || 'No matching active student record found. Check spelling, Ethiopian DOB, and emergency phone.');
      return;
    }
    setFindSuccess(`Found ${res.enrollmentId}! Auto-filling and verifying...`);
    setEnrInput(res.enrollmentId);
    window.setTimeout(() => {
      if (!isMountedRef.current) return;
      setFindIdOpen(false);
      setFindSuccess('');
      void handleVerifyEnr(res.enrollmentId!);
    }, 650);
  };

  const validateNewStudentStep = (stepIdx: number): boolean => {
    setSubmitError('');
    if (hasStepFirewallError(stepIdx)) {
      setSubmitError(ENROLLMENT_FIREWALL_BLOCK_MESSAGE);
      return false;
    }
    if (stepIdx === 0) {
      if (!portraitBlob && !portraitDataUrl) {
        setSubmitError('Please upload a clear front-facing Student Portrait photo before continuing.');
        setPortraitError(INVALID_PORTRAIT_MESSAGE);
        return false;
      }
      if (
        !validateSafeEnrollmentInput('personName', fullName).ok ||
        !validateSafeEnrollmentInput('personName', motherName).ok ||
        !validateSafeEnrollmentInput('phone', phone).ok ||
        !validateSafeEnrollmentInput('numericCode', fin).ok ||
        !validateSafeEnrollmentInput('numericCode', fan).ok ||
        (newAdmissionSubtype === 'TRANSFERRED' &&
          !validateSafeEnrollmentInput('numericCode', oebStuCode).ok)
      ) {
        setSubmitError(ENROLLMENT_FIREWALL_BLOCK_MESSAGE);
        return false;
      }
      if (fullName.trim().length < 2) {
        setSubmitError('Please enter the student full name.');
        return false;
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth)) {
        setSubmitError('Please select a valid date of birth.');
        return false;
      }
      if (newAdmissionSubtype === 'TRANSFERRED') {
        const cleanStu = normalizeOebStuCode(oebStuCode);
        if (!isValidOebStuCode(cleanStu)) {
          setSubmitError('OEB Student ID (STU Number) is required for Transferred students (4–20 digits only, no letters).');
          return false;
        }
      }
      if (fin && fin.length !== 12) {
        setSubmitError('FIN must be exactly 12 digits (or leave blank).');
        return false;
      }
      if (fan && fan.length !== 16) {
        setSubmitError('FAN must be exactly 16 digits (or leave blank).');
        return false;
      }
      const block0 = hasBlockConflictForStep(0);
      if (block0) {
        setSubmitError(block0);
        return false;
      }
    }
    if (stepIdx === 1) {
      if (newAdmissionSubtype === 'GRADE_9') {
        if (!validateSafeEnrollmentInput('numericCode', grade8AdmissionCode).ok) {
          setSubmitError(ENROLLMENT_FIREWALL_BLOCK_MESSAGE);
          return false;
        }
        const cleanG8 = normalizeGrade8AdmissionCode(grade8AdmissionCode);
        if (!isValidGrade8AdmissionCode(cleanG8)) {
          setSubmitError('Please enter your exact 7-digit Grade 8 Ministry admission code (including leading zeros).');
          return false;
        }
        if (!ministryCardBlob && !ministryCardDataUrl) {
          setSubmitError('Please upload your Grade 8 Ministry Card (PNG, JPEG, WebP ≤ 350 KB, or PDF up to 2 MB).');
          return false;
        }
      } else {
        if (
          !validateSafeEnrollmentInput('schoolName', previousSchool).ok ||
          !validateSafeEnrollmentInput('referenceId', transferCertNo).ok
        ) {
          setSubmitError(ENROLLMENT_FIREWALL_BLOCK_MESSAGE);
          return false;
        }
        if (!previousSchool.trim()) {
          setSubmitError('Please enter your Previous School Name.');
          return false;
        }
        if (
          !['Grade 8', 'Grade 9', 'Grade 10', 'Grade 11'].includes(lastGradeCompleted)
        ) {
          setSubmitError('Please choose Last Grade Completed (Grade 8, 9, 10, or 11).');
          return false;
        }
        if (
          (lastGradeCompleted === 'Grade 8' && (grade !== 9 || stream !== 'General')) ||
          (lastGradeCompleted === 'Grade 9' && (grade !== 10 || stream !== 'General')) ||
          (lastGradeCompleted === 'Grade 10' &&
            ((grade !== 11 && grade !== 12) || stream === 'General')) ||
          (lastGradeCompleted === 'Grade 11' && (grade !== 12 || stream === 'General'))
        ) {
          setSubmitError('Target grade and stream must follow the official Ethiopian secondary progression rules.');
          return false;
        }
        if (!transcriptBlob && !transcriptDataUrl) {
          setSubmitError('Please upload your Previous School Transcript (PNG, JPEG, WebP ≤ 350 KB, or PDF up to 2 MB).');
          return false;
        }
      }
      const block1 = hasBlockConflictForStep(1);
      if (block1) {
        setSubmitError(block1);
        return false;
      }
    }
    if (stepIdx === 2) {
      if (
        !validateSafeEnrollmentInput('addressField', addressParts.region).ok ||
        !validateSafeEnrollmentInput('addressField', addressParts.zone).ok ||
        !validateSafeEnrollmentInput('addressField', addressParts.woreda).ok ||
        !validateSafeEnrollmentInput('addressField', addressParts.town).ok ||
        !validateSafeEnrollmentInput('addressField', addressParts.kebele).ok ||
        !validateSafeEnrollmentInput('personName', emergencyContactName).ok ||
        !validateSafeEnrollmentInput('phone', emergencyContactNumber).ok
      ) {
        setSubmitError(ENROLLMENT_FIREWALL_BLOCK_MESSAGE);
        return false;
      }
      if (!addressParts.region.trim() || !addressParts.zone.trim() || !addressParts.woreda.trim() || !addressParts.kebele.trim()) {
        setSubmitError('Please fill in Region, Zone, Woreda, and Kebele.');
        return false;
      }
      if (emergencyContactName.trim().length < 2) {
        setSubmitError('Please enter an Emergency Contact Name.');
        return false;
      }
      if (emergencyContactNumber.replace(/\D/g, '').length < 9) {
        setSubmitError('Please enter a valid Emergency Contact Phone Number.');
        return false;
      }
    }
    if (stepIdx === 3) {
      if (!validateSafeEnrollmentInput('referenceId', paymentReference).ok) {
        setSubmitError(ENROLLMENT_FIREWALL_BLOCK_MESSAGE);
        return false;
      }
      const block3 = hasBlockConflictForStep(3);
      if (block3) {
        setSubmitError(block3);
        return false;
      }
    }
    return true;
  };

  const handleSubmitApplication = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError('');
    setShowPortalPassword(false);

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setSubmitError('Could not reach school server. Please check connection and tap Submit again.');
      return;
    }

    const cleanTxRef = paymentReference.trim().toUpperCase();
    if (!validateSafeEnrollmentInput('referenceId', cleanTxRef).ok) {
      setSubmitError(ENROLLMENT_FIREWALL_BLOCK_MESSAGE);
      return;
    }

    if (studentType === 'Promoted' || studentType === 'Repeated') {
      if (hasReturningFirewallError) {
        setSubmitError(ENROLLMENT_FIREWALL_BLOCK_MESSAGE);
        return;
      }
      if (!verifiedMatch?.id) {
        setSubmitError('Please verify your existing Enrollment Number first.');
        return;
      }
      const cleanReturningStu = verifiedMatch.hasOebStuCode
        ? ''
        : normalizeOebStuCode(returningOebStuCode);
      if (
        !verifiedMatch.hasOebStuCode &&
        returningOebStuCode &&
        (!validateSafeEnrollmentInput('numericCode', returningOebStuCode).ok ||
          !isValidOebStuCode(cleanReturningStu))
      ) {
        setSubmitError('OEB Student ID (STU Number) must be 4–20 digits only, with no letters.');
        return;
      }
      if (fieldChecks.returningOebStuCode?.status === 'block') {
        setSubmitError('This OEB Student ID already belongs to another student record.');
        return;
      }
      if (fieldChecks.paymentReference?.status === 'block') {
        setSubmitError('This payment transaction reference has already been used. Please enter a different valid receipt reference.');
        return;
      }
      if (!receiptBlob && !receiptDataUrl) {
        setSubmitError('Please upload a payment screenshot or bank receipt image.');
        return;
      }
      setSubmitting(true);
      try {
        const res = await submitPublicEnrollment({
          studentType,
          enrollmentNumber: verifiedMatch.id,
          ...(cleanReturningStu ? {oebStuCode: cleanReturningStu} : {}),
          paymentReference: cleanTxRef,
          paymentTxRef: cleanTxRef,
          receiptBlob: receiptBlob || undefined,
          receiptFileName: receiptFileName || undefined,
          ...(receiptBlob ? {} : {receiptDataUrl}),
          ...(turnstileToken ? {turnstileToken} : {}),
        });
        if (!isMountedRef.current) return;
        if (!res.ok || !res.applicationCode) {
          setSubmitError(
            res.error ||
              'Could not reach school server. Please check connection and tap Submit again.',
          );
          return;
        }
        const expectedReturningFee =
          studentType === 'Promoted'
            ? Number(res.expectedFeeEtb ?? config?.promotedFeeEtb ?? config?.fees.Promoted ?? 0)
            : Number(res.expectedFeeEtb ?? config?.repeatedFeeEtb ?? config?.fees.Repeated ?? 0);
        setReceiptResult({
          applicationCode: res.applicationCode,
          enrollmentNumber: res.enrollmentNumber || verifiedMatch.id,
          studentType: res.studentType || studentType,
          expectedFeeEtb: expectedReturningFee,
          submittedAt: res.submittedAt || new Date().toISOString(),
        });
        setTrackCode(verifiedMatch.id);
        window.scrollTo({top: 0, behavior: 'smooth'});
      } finally {
        if (isMountedRef.current) {
          setTurnstileResetKey((k) => k + 1);
          setSubmitting(false);
        }
      }
      return;
    }

    // New student submission — validate firewall + all steps
    if (anyNewFirewallError) {
      setSubmitError(ENROLLMENT_FIREWALL_BLOCK_MESSAGE);
      return;
    }
    if (!validateNewStudentStep(0)) {
      setNewStep(0);
      return;
    }
    if (!validateNewStudentStep(1)) {
      setNewStep(1);
      return;
    }
    if (!validateNewStudentStep(2)) {
      setNewStep(2);
      return;
    }
    if (!validateNewStudentStep(3)) {
      return;
    }
    if (!receiptBlob && !receiptDataUrl) {
      setSubmitError('Please upload a payment screenshot or bank receipt image.');
      return;
    }
    const cleanPassword = portalPassword.trim();
    if (cleanPassword && cleanPassword.length < 6) {
      setSubmitError('Optional portal password must be at least 6 characters.');
      return;
    }

    setSubmitting(true);
    try {
      let portalCredential: {passwordSalt: string; passwordHash: string} | undefined;
      if (cleanPassword) {
        const salt = generateSaltBase64(16);
        const hash = await derivePbkdf2Hash(cleanPassword, salt);
        portalCredential = {passwordSalt: salt, passwordHash: hash};
      }

      const formattedAddr = formatAddressParts(addressParts);
      const cleanStu =
        newAdmissionSubtype === 'TRANSFERRED'
          ? normalizeOebStuCode(oebStuCode)
          : '';
      const cleanG8 = normalizeGrade8AdmissionCode(grade8AdmissionCode);
      const resolvedGrade = newAdmissionSubtype === 'GRADE_9' ? 9 : grade;
      const resolvedStream: StreamType =
        newAdmissionSubtype === 'GRADE_9' || resolvedGrade <= 10
          ? 'General'
          : stream;
      const resolvedLastGrade =
        newAdmissionSubtype === 'GRADE_9'
          ? 'Grade 8'
          : lastGradeCompleted.trim();

      const res = await submitPublicEnrollment({
        studentType: 'New',
        newAdmissionSubtype,
        fullName: fullName.trim(),
        gender,
        dateOfBirth,
        grade: resolvedGrade,
        section,
        stream: resolvedStream,
        motherName: motherName.trim(),
        phone: normalizePhone(phone),
        emergencyContactName: emergencyContactName.trim(),
        emergencyContactNumber: normalizePhone(emergencyContactNumber),
        fin: normalizeFin(fin),
        fan: normalizeFan(fan),
        ...(cleanStu ? {oebStuCode: cleanStu} : {}),
        ...(newAdmissionSubtype === 'GRADE_9' && cleanG8 ? {grade8AdmissionCode: cleanG8} : {}),
        previousSchool:
          newAdmissionSubtype === 'TRANSFERRED' ? previousSchool.trim() : '',
        transferCertNo:
          newAdmissionSubtype === 'TRANSFERRED' ? transferCertNo.trim() : '',
        lastGradeCompleted: resolvedLastGrade,
        previousStream:
          newAdmissionSubtype === 'TRANSFERRED' ? resolvedStream : '',
        address: formattedAddr,
        addressParts,
        paymentReference: cleanTxRef,
        paymentTxRef: cleanTxRef,
        receiptBlob: receiptBlob || undefined,
        receiptFileName: receiptFileName || undefined,
        ...(receiptBlob ? {} : {receiptDataUrl}),
        ...(newAdmissionSubtype === 'TRANSFERRED'
          ? {
              transcriptBlob: transcriptBlob || undefined,
              transcriptFileName: transcriptFileName || undefined,
              ...(transcriptBlob ? {} : {transcriptDataUrl}),
            }
          : {
              ministryCardBlob: ministryCardBlob || undefined,
              ministryCardFileName: ministryCardFileName || undefined,
              ...(ministryCardBlob ? {} : {ministryCardDataUrl}),
            }),
        ...(portraitBlob
          ? {portraitBlob, portraitFileName: portraitFileName || undefined}
          : portraitDataUrl
            ? {portraitDataUrl}
            : {}),
        ...(portalCredential ? {portalCredential} : {}),
        ...(turnstileToken ? {turnstileToken} : {}),
      });

      if (!isMountedRef.current) return;
      if (!res.ok || !res.applicationCode) {
        setSubmitError(
          res.error ||
            'Could not reach school server. Please check connection and tap Submit again.',
        );
        return;
      }
      setPortalPassword('');
      const expectedNewFee =
        newAdmissionSubtype === 'GRADE_9'
          ? Number(res.expectedFeeEtb ?? config?.newGrade9FeeEtb ?? config?.fees.New ?? 0)
          : Number(res.expectedFeeEtb ?? config?.newTransferredFeeEtb ?? config?.fees.New ?? 0);
      setReceiptResult({
        applicationCode: res.applicationCode,
        studentType: 'New',
        expectedFeeEtb: expectedNewFee,
        submittedAt: res.submittedAt || new Date().toISOString(),
      });
      setTrackCode(res.applicationCode);
      window.scrollTo({top: 0, behavior: 'smooth'});
    } catch {
      if (isMountedRef.current) {
        setSubmitError('Could not reach school server. Please check connection and tap Submit again.');
      }
    } finally {
      if (isMountedRef.current) {
        setTurnstileResetKey((k) => k + 1);
        setSubmitting(false);
      }
    }
  };

  const handleTrackStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    setTrackError('');
    setTrackStatus(null);
    if (!trackCode.trim()) {
      setTrackError('Enter your Enrollment Number (e.g., ENR-2026-0001) or Application Code (e.g., APP-2026-0001).');
      return;
    }
    if (!validateSafeEnrollmentInput('referenceId', trackCode).ok) {
      setFirewallError('trackCode', ENROLLMENT_FIREWALL_BLOCK_MESSAGE);
      setTrackError(ENROLLMENT_FIREWALL_BLOCK_MESSAGE);
      return;
    }
    setTrackBusy(true);
    const res = await fetchPublicEnrollmentStatus(trackCode);
    if (!isMountedRef.current) return;
    setTrackBusy(false);
    if (!res.ok || !res.status) {
      setTrackError(res.error || 'Could not check status right now.');
      return;
    }
    setTrackStatus(res.status);
  };

  useTelegramBackButton(isTelegramMiniApp, () => {
    if (findIdOpen) {
      setFindIdOpen(false);
    } else if (activeTab === 'apply' && studentType === 'New' && newStep > 0 && !receiptResult) {
      setSubmitError('');
      setNewStep((prev) => Math.max(0, prev - 1));
    } else if (activeTab === 'track') {
      setActiveTab('apply');
    } else {
      window.location.href = '/';
    }
  });

  useTelegramMainButton({
    visible: isTelegramMiniApp && activeTab === 'apply' && studentType === 'New' && !receiptResult,
    text:
      newStep < 3
        ? `Continue — Step ${newStep + 1}/4`
        : submitting
          ? 'Submitting...'
          : 'Submit Application',
    loading: submitting,
    disabled:
      submitting ||
      (newStep < 3
        ? currentStepHasBlock || currentStepHasFirewallError
        : anyNewFormBlock || anyNewFirewallError),
    color: '#D99B26',
    textColor: '#0B2545',
    onClick: () => {
      if (newStep < 3) {
        if (validateNewStudentStep(newStep)) {
          triggerHaptic('success');
          setNewStep((prev) => Math.min(3, prev + 1));
        } else {
          triggerHaptic('error');
        }
      } else {
        enrollmentFormRef.current?.requestSubmit();
      }
    },
  });

  const grade9Fee = config?.newGrade9FeeEtb ?? config?.fees.New ?? 0;
  const transferredFee = config?.newTransferredFeeEtb ?? config?.fees.New ?? 0;
  const promotedFee = config?.promotedFeeEtb ?? config?.fees.Promoted ?? 0;
  const repeatedFee = config?.repeatedFeeEtb ?? config?.fees.Repeated ?? 0;
  const activeFee =
    studentType === 'New'
      ? newAdmissionSubtype === 'GRADE_9'
        ? grade9Fee
        : transferredFee
      : studentType === 'Promoted'
        ? promotedFee
        : repeatedFee;
  const isReturningType = studentType === 'Promoted' || studentType === 'Repeated';

  const paymentAccountCard = (
    <div
      className="rounded-xl p-4 border space-y-2.5"
      style={{
        backgroundColor: 'rgba(217, 155, 38, 0.08)',
        borderColor: 'rgba(217, 155, 38, 0.45)',
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-bold uppercase tracking-wide" style={{color: '#0B2545'}}>
          School Payment Account
        </span>
        <span className="text-sm font-extrabold tabular-data" style={{color: '#0B2545'}}>
          Amount Due: {configLoading ? 'Loading...' : formatEtb(activeFee)}
        </span>
      </div>

      {config?.configured ? (
        <div className="space-y-2 text-sm">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div>
              <div className="text-[11px]" style={{color: 'var(--text-muted)'}}>
                Bank / Mobile Money
              </div>
              <div className="font-semibold">{config.bankName}</div>
            </div>
            <div>
              <div className="text-[11px]" style={{color: 'var(--text-muted)'}}>
                Account Holder Name
              </div>
              <div className="font-semibold">{config.accountHolderName || '—'}</div>
            </div>
          </div>
          <div
            className="flex items-center justify-between gap-2 p-2.5 rounded-xl border"
            style={{
              backgroundColor: 'var(--surface-card)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <div className="min-w-0">
              <div className="text-[11px]" style={{color: 'var(--text-muted)'}}>
                Account Number
              </div>
              <div className="font-mono font-bold text-base break-all" style={{color: '#0B2545'}}>
                {config.accountNumber}
              </div>
            </div>
            <button
              type="button"
              onClick={() => void copyText(config.accountNumber, 'account')}
              className="min-h-[44px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
              style={{
                backgroundColor: 'var(--brand-soft)',
                borderColor: 'var(--border-strong)',
                color: 'var(--brand-primary)',
              }}
            >
              {copiedKey === 'account' ? (
                <>
                  <Check className="w-4 h-4 text-emerald-700" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-4 h-4" />
                  <span>Copy</span>
                </>
              )}
            </button>
          </div>
          {config.paymentInstruction && (
            <p className="text-xs" style={{color: 'var(--text-secondary)'}}>
              {config.paymentInstruction}
            </p>
          )}
        </div>
      ) : (
        <p className="text-xs sm:text-sm" style={{color: 'var(--text-secondary)'}}>
          {configLoading
            ? 'Fetching school payment account details...'
            : 'Payment account details have not been published yet. Please contact the school office or upload your official receipt below.'}
        </p>
      )}
    </div>
  );

  const receiptUploadBlock = (
    <div className="space-y-3">
      <div>
        <label className="block text-xs font-semibold mb-1">
          Transaction / Reference Number (optional)
        </label>
        <input
          type="text"
          value={paymentReference}
          onChange={(e) => {
            const clean = handleGuardedTextChange(
              'paymentReference',
              'referenceId',
              e.target.value,
              setPaymentReference,
              {uppercase: true},
            );
            if (clean !== null) {
              scheduleFieldCheck(
                'paymentReference',
                'paymentTxRef',
                clean,
                studentType !== 'New' ? verifiedMatch?.id : undefined,
              );
            }
          }}
          onBlur={() =>
            triggerFieldCheckNow(
              'paymentReference',
              'paymentTxRef',
              paymentReference,
              studentType !== 'New' ? verifiedMatch?.id : undefined,
            )
          }
          placeholder="e.g., FT26354ABCD"
          autoCapitalize="characters"
          spellCheck={false}
          className="bb-input w-full text-[16px] font-mono placeholder:italic placeholder:font-sans placeholder:text-[var(--text-muted)]"
        />
        {renderInputGuards('paymentReference')}
        {renderFieldCheckStatus('paymentReference', {
          blockText:
            'This transaction reference has already been submitted in school records. Please enter a different valid receipt reference.',
        })}
      </div>

      <div
        className="rounded-xl p-3.5 border space-y-2.5"
        style={{
          backgroundColor: 'var(--surface-elevated)',
          borderColor: receiptBlob || receiptDataUrl ? 'var(--status-success-border)' : 'var(--border-strong)',
        }}
      >
        <div className="flex items-center gap-2">
          <FileImage className="w-4 h-4 shrink-0" style={{color: 'var(--brand-primary)'}} />
          <span className="text-xs font-bold">
            Payment Screenshot / Receipt <span className="text-red-600">*</span>
          </span>
        </div>
        {receiptDataUrl ? (
          <div className="space-y-2">
            <img
              src={receiptDataUrl}
              alt="Payment receipt preview"
              className="w-full h-40 object-contain rounded-lg bg-black/5 border"
              style={{borderColor: 'var(--border-subtle)'}}
            />
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <div className="min-w-0">
                <span className="block font-medium truncate" style={{color: 'var(--text-primary)'}}>
                  {receiptFileName || 'receipt.webp'}
                </span>
                {receiptSizeNote && (
                  <span className="block font-semibold text-emerald-700">
                    {receiptSizeNote}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setReceiptBlob(null);
                  setReceiptDataUrl('');
                  setReceiptFileName('');
                  setReceiptSizeNote('');
                }}
                className="font-semibold text-red-600 shrink-0 min-h-[36px] px-2"
              >
                Remove
              </button>
            </div>
          </div>
        ) : (
          <label
            className="min-h-[96px] rounded-xl border-2 border-dashed flex flex-col items-center justify-center gap-1 p-3 cursor-pointer text-center hover:bg-black/5 transition-colors"
            style={{borderColor: 'var(--border-strong)'}}
          >
            {receiptBusy ? (
              <Loader2 className="w-5 h-5 animate-spin" />
            ) : (
              <Upload className="w-5 h-5" style={{color: 'var(--brand-accent)'}} />
            )}
            <span className="text-xs font-semibold">
              {receiptBusy ? 'Compressing to WebP...' : 'Tap to upload payment receipt'}
            </span>
            <span className="text-[11px]" style={{color: 'var(--text-muted)'}}>
              PNG, JPEG, or WebP (auto-compressed to WebP ≤ 350 KB, private review only)
            </span>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(e) => void handleImageSelect(e, 'receipt')}
              className="hidden"
            />
          </label>
        )}
      </div>
    </div>
  );

  if (!langConfirmed) {
    return (
      <PublicLanguageGate
        destination="enroll"
        schoolLogo={schoolLogo}
        onSelect={selectPortalLang}
      />
    );
  }

  return (
    <div
      className="min-h-[100dvh] flex flex-col"
      style={{background: 'var(--app-canvas)', color: 'var(--text-primary)'}}
    >
      {/* Top Banner */}
      <header
        className="w-full border-b px-4 py-3 sm:px-6"
        style={{backgroundColor: '#0B2545', borderColor: 'rgba(217,155,38,0.35)'}}
      >
        <div className="max-w-3xl mx-auto flex items-center justify-between gap-2 sm:gap-3">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <img
              src={schoolLogo || SCHOOL_CREST_URL}
              alt="Biftu Bari Secondary School Crest"
              className="w-10 h-10 rounded-full object-cover bg-white p-0.5 shrink-0"
            />
            <div className="min-w-0">
              <h1 className="text-sm sm:text-base font-bold text-white truncate">
                {config?.schoolName || 'Biftu Bari Secondary School'}
              </h1>
              <p className="text-[11px] sm:text-xs font-medium truncate" style={{color: '#F6D383'}}>
                Online Student Self-Enrollment Portal
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <div
              className="inline-flex items-center p-0.5 rounded-lg bg-white/10 border border-white/15 shrink-0"
              role="group"
              aria-label="Language switcher"
            >
              {(['om', 'am', 'en'] as const).map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => selectPortalLang(code)}
                  className="min-h-[34px] px-2 rounded-md text-[11px] font-bold transition-colors"
                  style={
                    portalLang === code
                      ? {backgroundColor: '#D99B26', color: '#0B2545'}
                      : {color: 'rgba(255,255,255,0.85)'}
                  }
                >
                  {code.toUpperCase()}
                </button>
              ))}
            </div>
            <a
              href={`/?guide=1&lang=${portalLang.toUpperCase()}`}
              target="_blank"
              rel="noreferrer"
              className="min-h-[44px] px-2.5 sm:px-3 rounded-xl inline-flex items-center gap-1.5 text-xs font-semibold text-white/95 border border-[#D99B26]/55 bg-[#D99B26]/15 hover:bg-[#D99B26]/25 transition-colors"
            >
              <BookOpen className="w-4 h-4 shrink-0" style={{color: '#F6D383'}} aria-hidden="true" />
              <span className="hidden sm:inline">Guide</span>
            </a>
            <a
              href="/"
              className="min-h-[44px] px-2.5 sm:px-3 rounded-xl inline-flex items-center gap-1.5 text-xs font-semibold text-white/95 border border-white/25 hover:bg-white/10 transition-colors"
            >
              <ArrowLeft className="w-4 h-4" aria-hidden="true" />
              <span className="hidden sm:inline">Sign In</span>
            </a>
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-3xl mx-auto px-3 sm:px-6 py-5 sm:py-7 space-y-5">
        {/* Compact @BiftuBariSchoolBot Top Helper Bar */}
        <a
          href={OFFICIAL_TELEGRAM_BOT_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border flex items-center justify-between gap-2.5 text-xs transition-colors hover:bg-slate-50"
          style={{
            backgroundColor: 'var(--surface-card)',
            borderColor: 'var(--border-subtle)',
            color: '#0B2545',
          }}
        >
          <span className="flex items-center gap-2 min-w-0 font-semibold">
            <Send className="w-3.5 h-3.5 shrink-0 text-[#D99B26]" aria-hidden="true" />
            <span className="leading-snug">
              {portalLang === 'om'
                ? `Telegram filattaa? ${OFFICIAL_TELEGRAM_BOT_HANDLE} irratti galmaa'i ykn APP-... hordofi`
                : portalLang === 'am'
                  ? `ቴሌግራም ይመርጣሉ? በ ${OFFICIAL_TELEGRAM_BOT_HANDLE} ይመዝገቡ ወይም APP-... ይከታተሉ`
                  : `Prefer Telegram? Register or track via ${OFFICIAL_TELEGRAM_BOT_HANDLE}`}
            </span>
          </span>
          <span className="text-[11px] font-bold text-[#0B2545] underline underline-offset-2 shrink-0 whitespace-nowrap">
            {portalLang === 'om' ? 'Bani' : portalLang === 'am' ? 'ክፈት' : 'Open Bot'}
          </span>
        </a>

        {/* Tabs */}
        <div
          className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl border"
          style={{
            backgroundColor: 'var(--surface-card)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <button
            type="button"
            onClick={() => setActiveTab('apply')}
            className="min-h-[44px] rounded-xl text-sm font-semibold transition-colors inline-flex items-center justify-center gap-2"
            style={
              activeTab === 'apply'
                ? {backgroundColor: '#0B2545', color: '#FFFFFF'}
                : {color: 'var(--text-secondary)'}
            }
          >
            <UserCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Apply Online</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('track')}
            className="min-h-[44px] rounded-xl text-sm font-semibold transition-colors inline-flex items-center justify-center gap-2"
            style={
              activeTab === 'track'
                ? {backgroundColor: '#0B2545', color: '#FFFFFF'}
                : {color: 'var(--text-secondary)'}
            }
          >
            <Search className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Track Status</span>
          </button>
        </div>

        {/* Trilingual returning-student warning banner (OM default, AM, EN) */}
        {activeTab === 'apply' && !receiptResult && (
          <div
            role="note"
            className="rounded-2xl p-4 border space-y-2.5"
            style={{
              backgroundColor: 'rgba(217, 155, 38, 0.12)',
              borderColor: 'rgba(217, 155, 38, 0.55)',
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs sm:text-sm font-bold" style={{color: '#0B2545'}}>
                <AlertTriangle className="w-4 h-4 shrink-0" style={{color: '#B45309'}} aria-hidden="true" />
                <span>{RETURNING_BANNER_COPY[portalLang].title}</span>
              </div>
              <div className="inline-flex rounded-lg border overflow-hidden" style={{borderColor: 'rgba(11, 37, 69, 0.2)'}}>
                {(['om', 'am', 'en'] as const).map((code) => (
                  <button
                    key={code}
                    type="button"
                    onClick={() => selectPortalLang(code)}
                    className="min-h-[34px] px-2.5 text-[11px] font-bold uppercase transition-colors"
                    style={
                      portalLang === code
                        ? {backgroundColor: '#0B2545', color: '#FFFFFF'}
                        : {backgroundColor: '#FFFFFF', color: '#0B2545'}
                    }
                  >
                    {code === 'om' ? 'OM' : code === 'am' ? 'AM' : 'EN'}
                  </button>
                ))}
              </div>
            </div>
            <p className="text-xs sm:text-sm leading-relaxed" style={{color: '#0B2545'}}>
              {RETURNING_BANNER_COPY[portalLang].body}
            </p>
            <a
              href="/?guide=1"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 text-xs font-bold underline underline-offset-2"
              style={{color: '#0B2545'}}
            >
              <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{RETURNING_BANNER_COPY[portalLang].guideLabel}</span>
            </a>
          </div>
        )}

        {activeTab === 'apply' ? (
          receiptResult ? (
            <section
              className="bb-card rounded-2xl p-6 sm:p-8 text-center space-y-5 border"
              style={{borderColor: 'var(--status-success-border)'}}
            >
              <div
                className="w-14 h-14 mx-auto rounded-2xl flex items-center justify-center"
                style={{backgroundColor: 'var(--status-success-bg)', color: 'var(--status-success-text)'}}
              >
                <CheckCircle2 className="w-8 h-8" aria-hidden="true" />
              </div>

              <div className="space-y-1.5">
                <h2 className="text-xl font-bold" style={{color: 'var(--brand-primary)'}}>
                  Application Submitted
                </h2>
                <p className="text-sm" style={{color: 'var(--text-secondary)'}}>
                  {receiptResult.enrollmentNumber
                    ? `Your ${receiptResult.studentType} registration for ${receiptResult.enrollmentNumber} is awaiting Admin payment verification. Track status anytime using your Enrollment Number or Application Code.`
                    : 'Your online registration is awaiting Admin verification of your payment receipt. Save your application code below to track approval status.'}
                </p>
              </div>

              <div
                className="max-w-sm mx-auto rounded-2xl p-4 border space-y-2.5"
                style={{
                  backgroundColor: 'var(--surface-elevated)',
                  borderColor: 'var(--border-strong)',
                }}
              >
                {receiptResult.enrollmentNumber && (
                  <div className="pb-2 border-b" style={{borderColor: 'var(--border-subtle)'}}>
                    <p className="text-[11px] font-semibold uppercase tracking-wide" style={{color: 'var(--text-muted)'}}>
                      Linked Enrollment Number
                    </p>
                    <div className="flex items-center justify-center gap-2 mt-0.5">
                      <span className="text-lg font-extrabold font-mono" style={{color: '#0B2545'}}>
                        {receiptResult.enrollmentNumber}
                      </span>
                      <button
                        type="button"
                        onClick={() => void copyText(receiptResult.enrollmentNumber!, 'enr')}
                        aria-label="Copy enrollment number"
                        className="min-h-[36px] min-w-[36px] rounded-lg border inline-flex items-center justify-center"
                        style={{backgroundColor: 'var(--surface-card)', borderColor: 'var(--border-subtle)'}}
                      >
                        {copiedKey === 'enr' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>
                )}

                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wide" style={{color: 'var(--text-muted)'}}>
                    Application Reference Code
                  </p>
                  <div className="flex items-center justify-center gap-2 mt-0.5">
                    <span className="text-2xl font-extrabold tracking-wider tabular-data" style={{color: '#0B2545'}}>
                      {receiptResult.applicationCode}
                    </span>
                    <button
                      type="button"
                      onClick={() => void copyText(receiptResult.applicationCode, 'code')}
                      aria-label="Copy application code"
                      className="min-h-[44px] min-w-[44px] rounded-xl border inline-flex items-center justify-center"
                      style={{
                        backgroundColor: 'var(--surface-card)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--brand-primary)',
                      }}
                    >
                      {copiedKey === 'code' ? (
                        <Check className="w-4 h-4 text-emerald-600" />
                      ) : (
                        <Copy className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>
                <p className="text-xs" style={{color: 'var(--text-muted)'}}>
                  Type: <strong>{receiptResult.studentType}</strong> · Expected Fee:{' '}
                  <strong>{formatEtb(receiptResult.expectedFeeEtb)}</strong>
                </p>
              </div>

              <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('track');
                    setTrackStatus(null);
                    setTrackError('');
                  }}
                  className="w-full sm:w-auto min-h-[44px] px-5 rounded-xl text-sm font-semibold text-white inline-flex items-center justify-center gap-2"
                  style={{backgroundColor: '#0B2545'}}
                >
                  <Search className="w-4 h-4" aria-hidden="true" />
                  <span>Track Application Status</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setReceiptResult(null);
                    setPaymentReference('');
                    setReceiptBlob(null);
                    setReceiptDataUrl('');
                    setReceiptFileName('');
                    setReceiptSizeNote('');
                    setTranscriptBlob(null);
                    setTranscriptDataUrl('');
                    setTranscriptMimeType('');
                    setTranscriptFileName('');
                    setTranscriptSizeNote('');
                    setMinistryCardBlob(null);
                    setMinistryCardDataUrl('');
                    setMinistryCardMimeType('');
                    setMinistryCardFileName('');
                    setMinistryCardSizeNote('');
                    setPortraitBlob(null);
                    setPortraitDataUrl('');
                    setPortraitFileName('');
                    setPortraitSizeNote('');
                    setPortraitError('');
                    setOebStuCode('');
                    setGrade8AdmissionCode('');
                    setReturningOebStuCode('');
                    setVerifiedMatch(null);
                    setEnrInput('');
                    setNewStep(0);
                    setSubmitError('');
                    setFieldChecks({});
                    setFirewallErrors({});
                    setInputAnomalies({});
                    setAddressAutoSplitNote('');
                  }}
                  className="w-full sm:w-auto bb-btn-secondary min-h-[44px] px-5 text-sm font-semibold"
                >
                  Submit Another Application
                </button>
              </div>
            </section>
          ) : (
            <form ref={enrollmentFormRef} onSubmit={handleSubmitApplication} className="space-y-5">
              {/* Step 1: Student Type & Payment Account */}
              <section
                className="bb-card rounded-2xl p-4 sm:p-6 space-y-4 border"
                style={{borderColor: 'var(--border-subtle)'}}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h2 className="text-base font-bold" style={{color: 'var(--brand-primary)'}}>
                      1. Registration Type &amp; Fee
                    </h2>
                    <p className="text-xs sm:text-sm" style={{color: 'var(--text-secondary)'}}>
                      Choose your enrollment category. Continuing students only need their existing ID number or QR code.
                    </p>
                  </div>
                  {configLoading && <Loader2 className="w-4 h-4 animate-spin shrink-0 mt-1" />}
                </div>

                {configError && (
                  <div
                    className="p-3 rounded-xl border flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm"
                    style={{
                      backgroundColor: 'var(--status-danger-bg)',
                      borderColor: 'var(--status-danger-border)',
                      color: 'var(--status-danger-text)',
                    }}
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      {configError}
                    </span>
                    <button
                      type="button"
                      onClick={() => void loadConfig()}
                      className="min-h-[36px] px-3 rounded-lg border font-semibold inline-flex items-center gap-1.5 bg-white/80"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Retry
                    </button>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {STUDENT_TYPES.map((opt) => {
                    const selected = studentType === opt.type;
                    const feeLabel =
                      opt.type === 'New'
                        ? configLoading
                          ? '—'
                          : grade9Fee === transferredFee
                            ? formatEtb(grade9Fee)
                            : `From ${formatEtb(Math.min(grade9Fee, transferredFee))}`
                        : configLoading
                          ? '—'
                          : formatEtb(opt.type === 'Promoted' ? promotedFee : repeatedFee);
                    return (
                      <button
                        key={opt.type}
                        type="button"
                        onClick={() => {
                          stopCamera();
                          setStudentType(opt.type);
                          setSubmitError('');
                          setVerifyError('');
                        }}
                        className="min-h-[76px] p-3 rounded-xl border text-left transition-all flex flex-col justify-between gap-1"
                        style={
                          selected
                            ? {
                                backgroundColor: 'rgba(11, 37, 69, 0.06)',
                                borderColor: '#0B2545',
                                boxShadow: '0 0 0 1px #0B2545',
                              }
                            : {
                                backgroundColor: 'var(--surface-elevated)',
                                borderColor: 'var(--border-subtle)',
                              }
                        }
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-bold" style={{color: 'var(--brand-primary)'}}>
                            {opt.label}
                          </span>
                          <span
                            className="text-xs font-extrabold px-2 py-0.5 rounded-md tabular-data shrink-0"
                            style={{
                              backgroundColor: selected ? '#D99B26' : 'var(--brand-soft)',
                              color: selected ? '#0B2545' : 'var(--brand-primary)',
                            }}
                          >
                            {feeLabel}
                          </span>
                        </div>
                        <span className="text-[11px]" style={{color: 'var(--text-muted)'}}>
                          {opt.hint}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Hierarchical Sub-Cards when New Student is selected */}
                {studentType === 'New' && (
                  <div className="space-y-2 pt-1">
                    <p className="text-xs font-bold uppercase tracking-wide" style={{color: 'var(--brand-primary)'}}>
                      Choose New Admission Track <span className="text-red-600">*</span>
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          setNewAdmissionSubtype('GRADE_9');
                          setLastGradeCompleted('Grade 8');
                          setGrade(9);
                          setStream('General');
                          setOebStuCode('');
                          setPreviousSchool('');
                          clearFieldCheck('oebStuCode');
                          setFirewallError('oebStuCode');
                          setFirewallError('previousSchool');
                          setInputAnomaly('oebStuCode', null);
                          setInputAnomaly('previousSchool', null);
                          setSubmitError('');
                        }}
                        className="min-h-[82px] p-3.5 rounded-xl border text-left transition-all flex flex-col justify-between gap-1.5"
                        style={
                          newAdmissionSubtype === 'GRADE_9'
                            ? {
                                backgroundColor: 'rgba(11, 37, 69, 0.08)',
                                borderColor: '#0B2545',
                                boxShadow: '0 0 0 1px #0B2545',
                              }
                            : {
                                backgroundColor: 'var(--surface-elevated)',
                                borderColor: 'var(--border-subtle)',
                              }
                        }
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-sm font-bold" style={{color: '#0B2545'}}>
                            <GraduationCap className="w-4 h-4 shrink-0" />
                            <span>Grade 9 Admission</span>
                          </span>
                          <span
                            className="text-xs font-extrabold px-2 py-0.5 rounded-md tabular-data shrink-0"
                            style={{
                              backgroundColor: newAdmissionSubtype === 'GRADE_9' ? '#D99B26' : 'var(--brand-soft)',
                              color: '#0B2545',
                            }}
                          >
                            {configLoading ? '—' : formatEtb(grade9Fee)}
                          </span>
                        </div>
                        <span className="text-[11px]" style={{color: 'var(--text-secondary)'}}>
                          Requires 7-digit Grade 8 Ministry admission code &amp; Ministry Card upload.
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setNewAdmissionSubtype('TRANSFERRED');
                          if (!['Grade 8', 'Grade 9', 'Grade 10', 'Grade 11'].includes(lastGradeCompleted)) {
                            setLastGradeCompleted('Grade 8');
                            setGrade(9);
                            setStream('General');
                          }
                          setSubmitError('');
                        }}
                        className="min-h-[82px] p-3.5 rounded-xl border text-left transition-all flex flex-col justify-between gap-1.5"
                        style={
                          newAdmissionSubtype === 'TRANSFERRED'
                            ? {
                                backgroundColor: 'rgba(11, 37, 69, 0.08)',
                                borderColor: '#0B2545',
                                boxShadow: '0 0 0 1px #0B2545',
                              }
                            : {
                                backgroundColor: 'var(--surface-elevated)',
                                borderColor: 'var(--border-subtle)',
                              }
                        }
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-sm font-bold" style={{color: '#0B2545'}}>
                            <UserPlus className="w-4 h-4 shrink-0" />
                            <span>Transferred Student</span>
                          </span>
                          <span
                            className="text-xs font-extrabold px-2 py-0.5 rounded-md tabular-data shrink-0"
                            style={{
                              backgroundColor: newAdmissionSubtype === 'TRANSFERRED' ? '#D99B26' : 'var(--brand-soft)',
                              color: '#0B2545',
                            }}
                          >
                            {configLoading ? '—' : formatEtb(transferredFee)}
                          </span>
                        </div>
                        <span className="text-[11px]" style={{color: 'var(--text-secondary)'}}>
                          Transferring from another secondary school. Requires numeric OEB STU ID &amp; transcript.
                        </span>
                      </button>
                    </div>
                  </div>
                )}

                {paymentAccountCard}
              </section>

              {/* ================= BRANCH A: PROMOTED / REPEATED ================= */}
              {isReturningType ? (
                <>
                  <section
                    className="bb-card rounded-2xl p-4 sm:p-6 space-y-4 border"
                    style={{borderColor: 'var(--border-subtle)'}}
                  >
                    <div>
                      <h2 className="text-base font-bold" style={{color: 'var(--brand-primary)'}}>
                        2. Verify Existing Student ID
                      </h2>
                      <p className="text-xs sm:text-sm" style={{color: 'var(--text-secondary)'}}>
                        Identify yourself using your Enrollment Number, camera QR scan, or a photo of your existing ID card QR code.
                      </p>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="text"
                          value={enrInput}
                          onChange={(e) => {
                            const clean = handleGuardedTextChange(
                              'enrInput',
                              'referenceId',
                              e.target.value,
                              setEnrInput,
                              {uppercase: true, detectAnomaly: false},
                            );
                            if (clean !== null) {
                              setVerifiedMatch(null);
                              setVerifyError('');
                            }
                          }}
                          placeholder="e.g., ENR-2026-0001"
                          className="bb-input flex-1 text-[16px] font-mono placeholder:italic placeholder:font-sans placeholder:text-[var(--text-muted)]"
                          autoCapitalize="characters"
                          autoCorrect="off"
                          spellCheck={false}
                        />
                        <button
                          type="button"
                          onClick={() => void handleVerifyEnr(enrInput)}
                          disabled={verifyBusy || Boolean(firewallErrors.enrInput)}
                          className="min-h-[46px] px-5 rounded-xl text-sm font-bold text-white inline-flex items-center justify-center gap-2 shrink-0 disabled:opacity-60"
                          style={{backgroundColor: '#0B2545'}}
                        >
                          {verifyBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                          <span>Verify ID</span>
                        </button>
                      </div>
                      {renderInputGuards('enrInput')}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        onClick={() => (cameraOpen ? stopCamera() : void startCameraScan())}
                        className="bb-btn-secondary min-h-[46px] px-4 text-xs font-semibold inline-flex items-center justify-center gap-2"
                      >
                        <Camera className="w-4 h-4" />
                        <span>{cameraOpen ? 'Stop Camera Scan' : 'Scan ID Card QR (Camera)'}</span>
                      </button>

                      <label className="bb-btn-secondary min-h-[46px] px-4 text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer">
                        {qrDecodeBusy ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <QrCode className="w-4 h-4" />
                        )}
                        <span>{qrDecodeBusy ? 'Reading QR...' : 'Upload QR Photo / Screenshot'}</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          onChange={handleQrPhotoUpload}
                          className="hidden"
                        />
                      </label>
                    </div>

                    {cameraOpen && (
                      <div className="relative rounded-xl overflow-hidden border bg-black aspect-[4/3] max-w-md mx-auto">
                        <video ref={videoRef} playsInline muted className="w-full h-full object-cover" />
                        <canvas ref={canvasRef} className="hidden" />
                        <button
                          type="button"
                          onClick={stopCamera}
                          aria-label="Close camera scanner"
                          className="absolute top-2 right-2 min-h-[40px] min-w-[40px] rounded-full bg-black/70 text-white inline-flex items-center justify-center"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    )}

                    {cameraError && (
                      <p className="text-xs font-medium text-red-600">{cameraError}</p>
                    )}

                    {verifyError && (
                      <div
                        role="alert"
                        className="p-3 rounded-xl border text-xs font-medium flex items-center gap-2"
                        style={{
                          backgroundColor: 'var(--status-danger-bg)',
                          borderColor: 'var(--status-danger-border)',
                          color: 'var(--status-danger-text)',
                        }}
                      >
                        <AlertCircle className="w-4 h-4 shrink-0" />
                        <span>{verifyError}</span>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setFindError('');
                          setFindSuccess('');
                          setFindIdOpen(true);
                        }}
                        className="min-h-[44px] px-3 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 border transition-colors hover:bg-black/5"
                        style={{borderColor: 'rgba(217, 155, 38, 0.6)', color: '#0B2545', backgroundColor: 'rgba(217, 155, 38, 0.1)'}}
                      >
                        <HelpCircle className="w-4 h-4 shrink-0" style={{color: '#B45309'}} />
                        <span>Forgot your ENR ID?</span>
                      </button>
                    </div>

                    {verifiedMatch && (
                      <div
                        className="p-4 rounded-xl border space-y-2"
                        style={{
                          backgroundColor: 'var(--status-success-bg)',
                          borderColor: 'var(--status-success-border)',
                          color: 'var(--status-success-text)',
                        }}
                      >
                        <div className="flex items-center gap-2 font-bold text-sm">
                          <CheckCircle2 className="w-4 h-4 shrink-0" />
                          <span>Student Record Matched</span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                          <div>
                            <span className="block opacity-75">Student Name</span>
                            <span className="font-bold">{verifiedMatch.fullName}</span>
                          </div>
                          <div>
                            <span className="block opacity-75">Current Grade / Section</span>
                            <span className="font-bold">{verifiedMatch.gradeOrTitle || verifiedMatch.section || '—'}</span>
                          </div>
                          <div>
                            <span className="block opacity-75">ID Card Status</span>
                            <span className="font-bold">{verifiedMatch.cardStatus || verifiedMatch.status || 'Active'}</span>
                          </div>
                        </div>
                        <p className="text-[11px] opacity-85 font-mono">
                          Linked ID: {verifiedMatch.id}
                        </p>
                      </div>
                    )}

                    {verifiedMatch && !verifiedMatch.hasOebStuCode && (
                      <div className="pt-2 border-t space-y-1.5" style={{borderColor: 'var(--border-subtle)'}}>
                        <label htmlFor="returning-oeb-stu" className="block text-xs font-semibold">
                          OEB Student ID (STU Number) (optional)
                        </label>
                        <input
                          id="returning-oeb-stu"
                          type="text"
                          inputMode="numeric"
                          maxLength={32}
                          value={returningOebStuCode}
                          onChange={(e) => {
                            const nextVal = handleGuardedNumericChange(
                              'returningOebStuCode',
                              normalizeOebStuCode,
                              e.target.value,
                              setReturningOebStuCode,
                            );
                            if (nextVal !== null) {
                              scheduleFieldCheck(
                                'returningOebStuCode',
                                'oebStuCode',
                                nextVal,
                                verifiedMatch?.id,
                              );
                            }
                          }}
                          onBlur={() =>
                            triggerFieldCheckNow(
                              'returningOebStuCode',
                              'oebStuCode',
                              returningOebStuCode,
                              verifiedMatch?.id,
                            )
                          }
                          placeholder="e.g., 104829537"
                          className="bb-input w-full sm:max-w-xs text-[16px] tabular-data placeholder:italic placeholder:text-[var(--text-muted)]"
                        />
                        {renderInputGuards('returningOebStuCode')}
                        {renderFieldCheckStatus('returningOebStuCode', {
                          blockText:
                            'This OEB Student ID (STU Number) is already registered to another student record. Please verify your STU number or leave it blank.',
                        })}
                        <p className="text-[11px]" style={{color: 'var(--text-muted)'}}>
                          Digits only (no letters or STU- prefix). Enter if you have your permanent Oromia Education Bureau STU ID.
                        </p>
                      </div>
                    )}
                    {verifiedMatch && verifiedMatch.hasOebStuCode && (
                      <p className="text-xs font-semibold text-emerald-700 pt-1">
                        Permanent OEB Student ID (STU Number) is already on file for this record.
                      </p>
                    )}
                  </section>

                  <section
                    className="bb-card rounded-2xl p-4 sm:p-6 space-y-4 border"
                    style={{borderColor: 'var(--border-subtle)'}}
                  >
                    <h2 className="text-base font-bold" style={{color: 'var(--brand-primary)'}}>
                      3. Payment Receipt ({studentType})
                    </h2>
                    {receiptUploadBlock}
                  </section>

                  {submitError && (
                    <div
                      role="alert"
                      className="p-3.5 rounded-xl border text-xs sm:text-sm font-medium flex items-center gap-2"
                      style={{
                        backgroundColor: 'var(--status-danger-bg)',
                        borderColor: 'var(--status-danger-border)',
                        color: 'var(--status-danger-text)',
                      }}
                    >
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span>{submitError}</span>
                    </div>
                  )}

                  <TurnstileWidget
                    isOnline={isOnline}
                    resetKey={turnstileResetKey}
                    onToken={setTurnstileToken}
                    theme="light"
                  />

                  <button
                    type="submit"
                    disabled={submitting || !verifiedMatch || hasReturningBlockConflict || hasReturningFirewallError}
                    className="w-full min-h-[50px] px-5 rounded-xl text-sm font-bold text-white inline-flex items-center justify-center gap-2 disabled:opacity-60"
                    style={{backgroundColor: '#0B2545'}}
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Submitting {studentType} Application...</span>
                      </>
                    ) : (
                      <>
                        <ShieldCheck className="w-4 h-4" />
                        <span>Submit {studentType} Enrollment</span>
                      </>
                    )}
                  </button>
                </>
              ) : (
                /* ================= BRANCH B: NEW STUDENT (Canonical 4-Step Flow) ================= */
                <section
                  className="bb-card rounded-2xl p-4 sm:p-6 space-y-5 border"
                  style={{borderColor: 'var(--border-subtle)'}}
                >
                  {/* Stepper */}
                  <div className="grid grid-cols-4 gap-1.5">
                    {NEW_STUDENT_STEPS.map((s) => {
                      const active = newStep === s.id;
                      const done = s.id < newStep;
                      return (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => {
                            if (s.id <= newStep || validateNewStudentStep(newStep)) {
                              setNewStep(s.id);
                            }
                          }}
                          className="min-h-[42px] px-1.5 rounded-xl border text-[11px] sm:text-xs font-semibold flex items-center justify-center gap-1 transition-colors"
                          style={
                            active
                              ? {backgroundColor: '#0B3B8C', borderColor: '#0B3B8C', color: '#FFFFFF'}
                              : done
                                ? {backgroundColor: 'var(--brand-soft)', borderColor: 'var(--border-subtle)', color: 'var(--brand-primary)'}
                                : {backgroundColor: 'var(--surface-elevated)', borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)'}
                          }
                        >
                          <span className="font-bold tabular-data">{done ? '✓' : s.id + 1}.</span>
                          <span className="truncate">{s.short}</span>
                        </button>
                      );
                    })}
                  </div>

                  {/* Step 0: Identity & Portrait */}
                  {newStep === 0 && (
                    <div className="space-y-4">
                      <h2 className="text-base font-bold" style={{color: 'var(--brand-primary)'}}>
                        2. Identity &amp; Portrait
                      </h2>

                      <div
                        className="rounded-xl p-3.5 border space-y-2.5"
                        style={{
                          backgroundColor: 'var(--surface-elevated)',
                          borderColor: portraitDataUrl
                            ? 'var(--status-success-border)'
                            : portraitError
                              ? 'var(--status-danger-border)'
                              : 'var(--border-strong)',
                        }}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold">
                            Student Portrait <span className="text-red-600">*</span>
                          </span>
                          <span className="text-[11px]" style={{color: 'var(--text-muted)'}}>
                            Front-facing ID photo required
                          </span>
                        </div>
                        {portraitDataUrl ? (
                          <div className="space-y-2">
                            <div className="flex items-center gap-3">
                              <img
                                src={portraitDataUrl}
                                alt="Student portrait preview"
                                loading="lazy"
                                decoding="async"
                                className="w-16 h-20 object-cover rounded-lg border bg-white shrink-0"
                                style={{borderColor: 'var(--border-subtle)'}}
                              />
                              <div className="min-w-0 flex-1 text-xs space-y-1">
                                <div className="truncate font-medium" style={{color: 'var(--text-primary)'}}>
                                  {portraitFileName || 'portrait.webp'}
                                </div>
                                {portraitSizeNote && (
                                  <div className="text-[11px] font-semibold text-emerald-700">
                                    {portraitSizeNote}
                                  </div>
                                )}
                                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setPortraitAdjuster({
                                        sourceDataUrl: portraitDataUrl,
                                        fileName: portraitFileName || 'portrait.webp',
                                      })
                                    }
                                    className="min-h-[36px] px-2.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1"
                                    style={{borderColor: 'var(--border-strong)', color: 'var(--brand-primary)'}}
                                  >
                                    <Crop className="w-3.5 h-3.5" />
                                    <span>Adjust</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setPortraitBlob(null);
                                      setPortraitDataUrl('');
                                      setPortraitFileName('');
                                      setPortraitSizeNote('');
                                      setPortraitError('');
                                    }}
                                    className="min-h-[36px] px-2 text-xs text-red-600 font-semibold"
                                  >
                                    Remove photo
                                  </button>
                                </div>
                              </div>
                            </div>
                          </div>
                        ) : (
                          <label className="min-h-[76px] rounded-xl border-2 border-dashed flex flex-col items-center justify-center gap-1 p-3 cursor-pointer text-xs font-semibold hover:bg-black/5" style={{borderColor: portraitError ? 'var(--status-danger-border)' : 'var(--border-strong)'}}>
                            <div className="flex items-center gap-2">
                              {portraitBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" style={{color: 'var(--brand-accent)'}} />}
                              <span>{portraitBusy ? 'Checking & auto-cropping portrait...' : 'Upload Student Portrait (PNG/JPEG/WebP)'}</span>
                            </div>
                            <span className="text-[11px] font-normal text-center" style={{color: 'var(--text-muted)'}}>
                              Auto-cropped &amp; compressed to compact WebP (≤ 640px, target ≤ 70 KB)
                            </span>
                            <input
                              ref={portraitInputRef}
                              type="file"
                              accept="image/png,image/jpeg,image/webp"
                              onChange={(e) => void handleImageSelect(e, 'portrait')}
                              className="hidden"
                            />
                          </label>
                        )}
                        {portraitError && (
                          <div
                            role="alert"
                            className="p-2.5 rounded-lg border text-xs font-medium flex items-start gap-2"
                            style={{
                              backgroundColor: 'var(--status-danger-bg)',
                              borderColor: 'var(--status-danger-border)',
                              color: 'var(--status-danger-text)',
                            }}
                          >
                            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                            <span>{portraitError}</span>
                          </div>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                        <div className="sm:col-span-2">
                          <label className="block text-xs font-semibold mb-1">
                            Full Name <span className="text-red-600">*</span>
                          </label>
                          <input
                            type="text"
                            required
                            value={fullName}
                            onChange={(e) => {
                              const nextVal = handleGuardedTextChange(
                                'fullName',
                                'personName',
                                e.target.value,
                                setFullName,
                              );
                              if (nextVal !== null) {
                                scheduleFieldCheck('fullName', 'fullName', nextVal);
                              }
                            }}
                            onBlur={() => triggerFieldCheckNow('fullName', 'fullName', fullName)}
                            placeholder="e.g., Chaltu Gemechu Tadesse"
                            className="bb-input w-full text-[16px] placeholder:italic placeholder:text-[var(--text-muted)]"
                          />
                          {renderInputGuards('fullName')}
                          {renderFieldCheckStatus('fullName', {
                            warnText:
                              'This exact name already exists in Biftu Bari Secondary School records. If you are already a student here, please switch to Returning Student (Promoted / Repeated).',
                            allowSwitchToReturning: true,
                          })}
                        </div>

                        <div className="sm:col-span-2">
                          <label className="block text-xs font-semibold mb-1">Mother&apos;s Full Name</label>
                          <input
                            type="text"
                            value={motherName}
                            onChange={(e) => {
                              const nextVal = handleGuardedTextChange(
                                'motherName',
                                'personName',
                                e.target.value,
                                setMotherName,
                              );
                              if (nextVal !== null) {
                                scheduleFieldCheck('motherName', 'motherName', nextVal);
                              }
                            }}
                            onBlur={() =>
                              triggerFieldCheckNow('motherName', 'motherName', motherName)
                            }
                            placeholder="e.g., Aster Bekele"
                            className="bb-input w-full text-[16px] placeholder:italic placeholder:text-[var(--text-muted)]"
                          />
                          {renderInputGuards('motherName')}
                          {renderFieldCheckStatus('motherName', {
                            warnText:
                              'This mother’s name already appears in Biftu Bari Secondary School records (for example, a sibling). You may continue if registering a different student.',
                          })}
                        </div>

                        <div>
                          <label className="block text-xs font-semibold mb-1">Gender</label>
                          <select
                            value={gender}
                            onChange={(e) => setGender(e.target.value as 'Male' | 'Female')}
                            className="bb-input w-full text-[16px]"
                          >
                            <option value="Male">Male</option>
                            <option value="Female">Female</option>
                          </select>
                        </div>

                        <div>
                          <label className="block text-xs font-semibold mb-1">Phone (09…/07… or +251…)</label>
                          <input
                            type="tel"
                            value={phone}
                            onChange={(e) => {
                              const nextVal = handleGuardedTextChange(
                                'phone',
                                'phone',
                                e.target.value,
                                setPhone,
                              );
                              if (nextVal !== null) {
                                scheduleFieldCheck('phone', 'phone', nextVal);
                              }
                            }}
                            onBlur={() => triggerFieldCheckNow('phone', 'phone', phone)}
                            placeholder="e.g., 0911223344"
                            className="bb-input w-full text-[16px] tabular-data placeholder:italic placeholder:text-[var(--text-muted)]"
                          />
                          {renderInputGuards('phone')}
                          {renderFieldCheckStatus('phone', {
                            warnText:
                              'This phone number already exists in Biftu Bari Secondary School records (e.g., a shared family phone). You may edit it or continue.',
                          })}
                        </div>

                        <DualDobPicker dob={dateOfBirth} onChange={setDateOfBirth} />

                        <div>
                          <div className="flex items-center justify-between mb-1">
                            <label className="text-xs font-semibold">FIN (digits only)</label>
                            <span className="text-[11px] font-bold tabular-data" style={{color: fin.length === 12 ? 'var(--status-success-text)' : 'var(--text-muted)'}}>
                              {fin.length}/12
                            </span>
                          </div>
                          <input
                            type="text"
                            inputMode="numeric"
                            maxLength={28}
                            value={fin}
                            onChange={(e) => {
                              const nextVal = handleGuardedNumericChange(
                                'fin',
                                normalizeFin,
                                e.target.value,
                                setFin,
                              );
                              if (nextVal !== null) {
                                scheduleFieldCheck('fin', 'fin', nextVal);
                              }
                            }}
                            onBlur={() => triggerFieldCheckNow('fin', 'fin', fin)}
                            placeholder="e.g., 12 digits"
                            className="bb-input w-full text-[16px] tabular-data placeholder:italic placeholder:text-[var(--text-muted)]"
                          />
                          <div className="mt-1 px-2.5 py-1 rounded-lg border text-[11px] font-semibold tabular-data" style={{backgroundColor: 'var(--surface-elevated)', borderColor: 'var(--border-subtle)', color: fin ? 'var(--brand-primary)' : 'var(--text-muted)'}}>
                            {fin ? formatFinGrouped(fin) : 'XXXX XXXX XXXX'}
                          </div>
                          {renderInputGuards('fin')}
                          {renderFieldCheckStatus('fin', {
                            blockText:
                              'This 12-digit FIN is already registered in school records. Please enter a different valid FIN or leave it blank.',
                          })}
                        </div>

                        <div>
                          <div className="flex items-center justify-between mb-1">
                            <label className="text-xs font-semibold">FAN (digits only)</label>
                            <span className="text-[11px] font-bold tabular-data" style={{color: fan.length === 16 ? 'var(--status-success-text)' : 'var(--text-muted)'}}>
                              {fan.length}/16
                            </span>
                          </div>
                          <input
                            type="text"
                            inputMode="numeric"
                            maxLength={32}
                            value={fan}
                            onChange={(e) => {
                              const nextVal = handleGuardedNumericChange(
                                'fan',
                                normalizeFan,
                                e.target.value,
                                setFan,
                              );
                              if (nextVal !== null) {
                                scheduleFieldCheck('fan', 'fan', nextVal);
                              }
                            }}
                            onBlur={() => triggerFieldCheckNow('fan', 'fan', fan)}
                            placeholder="e.g., 16 digits"
                            className="bb-input w-full text-[16px] tabular-data placeholder:italic placeholder:text-[var(--text-muted)]"
                          />
                          <div className="mt-1 px-2.5 py-1 rounded-lg border text-[11px] font-semibold tabular-data" style={{backgroundColor: 'var(--surface-elevated)', borderColor: 'var(--border-subtle)', color: fan ? 'var(--brand-primary)' : 'var(--text-muted)'}}>
                            {fan ? formatFanGrouped(fan) : 'XXXX XXXX XXXX XXXX'}
                          </div>
                          {renderInputGuards('fan')}
                          {renderFieldCheckStatus('fan', {
                            blockText:
                              'This 16-digit FAN is already registered in school records. Please enter a different valid FAN or leave it blank.',
                          })}
                        </div>

                        {newAdmissionSubtype === 'TRANSFERRED' && (
                          <div className="sm:col-span-2">
                            <label className="block text-xs font-semibold mb-1">
                              OEB Student ID (STU Number) <span className="text-red-600">*</span>
                            </label>
                            <input
                              type="text"
                              inputMode="numeric"
                              maxLength={32}
                              required
                              value={oebStuCode}
                              onChange={(e) => {
                                const nextVal = handleGuardedNumericChange(
                                  'oebStuCode',
                                  normalizeOebStuCode,
                                  e.target.value,
                                  setOebStuCode,
                                );
                                if (nextVal !== null) {
                                  scheduleFieldCheck('oebStuCode', 'oebStuCode', nextVal);
                                }
                              }}
                              onBlur={() =>
                                triggerFieldCheckNow('oebStuCode', 'oebStuCode', oebStuCode)
                              }
                              placeholder="e.g., 104829537"
                              className="bb-input w-full text-[16px] tabular-data placeholder:italic placeholder:text-[var(--text-muted)]"
                            />
                            {renderInputGuards('oebStuCode')}
                            {renderFieldCheckStatus('oebStuCode', {
                              blockText:
                                'This OEB Student ID (STU Number) is already registered in school records. Please change it or switch to Returning Student.',
                              allowSwitchToReturning: true,
                            })}
                            <p className="mt-1 text-[11px]" style={{color: 'var(--text-muted)'}}>
                              Enter your permanent Oromia Education Bureau numeric STU ID (digits only, no letters or STU- prefix).
                            </p>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Step 1: Academic Placement & Required Documents */}
                  {newStep === 1 && (
                    <div className="space-y-4">
                      <h2 className="text-base font-bold" style={{color: 'var(--brand-primary)'}}>
                        3. {newAdmissionSubtype === 'GRADE_9' ? 'Grade 9 Placement & Ministry Card' : 'Transfer Placement & Transcript'}
                      </h2>

                      {newAdmissionSubtype === 'GRADE_9' ? (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                          <div
                            className="sm:col-span-2 rounded-xl border px-3.5 py-2.5 flex items-center gap-2 text-xs sm:text-sm font-bold"
                            style={{
                              backgroundColor: 'var(--brand-soft)',
                              borderColor: 'rgba(11, 37, 69, 0.25)',
                              color: '#0B2545',
                            }}
                          >
                            <GraduationCap className="w-4 h-4 shrink-0" />
                            <span>Target Placement: Grade 9 • General Stream (From Grade 8)</span>
                          </div>

                          <div className="sm:col-span-2">
                            <label className="block text-xs font-semibold mb-1">Preferred Section</label>
                            <select
                              value={section}
                              onChange={(e) => setSection(e.target.value)}
                              className="bb-input w-full text-[16px]"
                            >
                              {SECTIONS.map((s) => (
                                <option key={s} value={s}>Section {s}</option>
                              ))}
                            </select>
                          </div>

                          <div className="sm:col-span-2">
                            <div className="flex items-center justify-between mb-1">
                              <label className="text-xs font-semibold">
                                Grade 8 Ministry Admission Code <span className="text-red-600">*</span>
                              </label>
                              <span
                                className="text-[11px] font-bold tabular-data"
                                style={{color: grade8AdmissionCode.length === 7 ? 'var(--status-success-text)' : 'var(--text-muted)'}}
                              >
                                {grade8AdmissionCode.length}/7
                              </span>
                            </div>
                            <input
                              type="text"
                              inputMode="numeric"
                              maxLength={24}
                              required
                              value={grade8AdmissionCode}
                              onChange={(e) => {
                                const nextVal = handleGuardedNumericChange(
                                  'grade8AdmissionCode',
                                  normalizeGrade8AdmissionCode,
                                  e.target.value,
                                  setGrade8AdmissionCode,
                                );
                                if (nextVal !== null) {
                                  scheduleFieldCheck(
                                    'grade8AdmissionCode',
                                    'grade8AdmissionCode',
                                    nextVal,
                                  );
                                }
                              }}
                              onBlur={() =>
                                triggerFieldCheckNow(
                                  'grade8AdmissionCode',
                                  'grade8AdmissionCode',
                                  grade8AdmissionCode,
                                )
                              }
                              placeholder="e.g., 0054391"
                              className="bb-input w-full text-[16px] tabular-data font-mono placeholder:italic placeholder:font-sans placeholder:text-[var(--text-muted)]"
                            />
                            {renderInputGuards('grade8AdmissionCode')}
                            {renderFieldCheckStatus('grade8AdmissionCode', {
                              blockText:
                                'This Grade 8 Ministry admission code is already registered in school records. Please verify your code or switch to Returning Student.',
                              allowSwitchToReturning: true,
                            })}
                            <p className="mt-1 text-[11px]" style={{color: 'var(--text-muted)'}}>
                              Enter your 7-digit Grade 8 Ministry admission number including leading zeros.
                            </p>
                          </div>

                            <div
                              className="sm:col-span-2 rounded-xl p-3.5 border space-y-2.5"
                              style={{
                                backgroundColor: 'var(--surface-elevated)',
                                borderColor: ministryCardBlob || ministryCardDataUrl
                                  ? 'var(--status-success-border)'
                                  : 'var(--border-strong)',
                              }}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-bold">
                                  Grade 8 Ministry Card <span className="text-red-600">*</span>
                                </span>
                              </div>
                              {ministryCardBlob || ministryCardDataUrl ? (
                                <div className="space-y-2">
                                  {ministryCardDataUrl && ministryCardMimeType !== 'application/pdf' ? (
                                    <img
                                      src={ministryCardDataUrl}
                                      alt="Grade 8 Ministry Card preview"
                                      loading="lazy"
                                      decoding="async"
                                      className="w-full h-36 object-contain rounded-lg bg-black/5 border"
                                      style={{borderColor: 'var(--border-subtle)'}}
                                    />
                                  ) : (
                                    <div
                                      className="rounded-lg border p-3 flex items-center gap-2.5 bg-white/70"
                                      style={{borderColor: 'var(--border-subtle)'}}
                                    >
                                      <FileText className="w-5 h-5 shrink-0" style={{color: 'var(--brand-primary)'}} />
                                      <span className="text-xs font-semibold">PDF Document Ready for Upload</span>
                                    </div>
                                  )}
                                  <div className="flex items-center justify-between gap-3 text-[11px]">
                                    <div className="min-w-0">
                                      <span className="block font-medium truncate" style={{color: 'var(--text-primary)'}}>
                                        {ministryCardFileName || 'ministry-card.webp'}
                                      </span>
                                      {ministryCardSizeNote && (
                                        <span className="block font-semibold text-emerald-700">
                                          {ministryCardSizeNote}
                                        </span>
                                      )}
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setMinistryCardBlob(null);
                                        setMinistryCardDataUrl('');
                                        setMinistryCardMimeType('');
                                        setMinistryCardFileName('');
                                        setMinistryCardSizeNote('');
                                      }}
                                      className="min-h-[36px] px-2 font-semibold text-red-600 shrink-0"
                                    >
                                      Remove
                                    </button>
                                  </div>
                                </div>
                              ) : (
                                <label
                                  className="min-h-[82px] rounded-xl border-2 border-dashed flex flex-col items-center justify-center gap-1 p-3 cursor-pointer text-center hover:bg-black/5 transition-colors"
                                  style={{borderColor: 'var(--border-strong)'}}
                                >
                                  {ministryCardBusy ? (
                                    <Loader2 className="w-5 h-5 animate-spin" />
                                  ) : (
                                    <Upload className="w-5 h-5" style={{color: 'var(--brand-accent)'}} />
                                  )}
                                  <span className="text-xs font-semibold">
                                    {ministryCardBusy
                                      ? 'Processing Ministry Card...'
                                      : 'Upload Grade 8 Ministry Card (Required)'}
                                  </span>
                                  <span className="text-[11px]" style={{color: 'var(--text-muted)'}}>
                                    PNG, JPEG, WebP (auto-compressed ≤ 350 KB) or PDF (up to 2 MB)
                                  </span>
                                  <input
                                    type="file"
                                    accept="image/png,image/jpeg,image/webp,application/pdf"
                                    onChange={(e) => void handleMinistryCardSelect(e)}
                                    className="hidden"
                                  />
                                </label>
                              )}
                            </div>
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                          <div>
                            <label className="block text-xs font-semibold mb-1">
                              Last Grade Completed <span className="text-red-600">*</span>
                            </label>
                            <select
                              value={lastGradeCompleted}
                              onChange={(e) => {
                                const val = e.target.value;
                                setLastGradeCompleted(val);
                                if (val === 'Grade 8') {
                                  setGrade(9);
                                  setStream('General');
                                } else if (val === 'Grade 9') {
                                  setGrade(10);
                                  setStream('General');
                                } else if (val === 'Grade 10') {
                                  setGrade(11);
                                  setStream(stream === 'Social Science' ? 'Social Science' : 'Natural Science');
                                } else if (val === 'Grade 11') {
                                  setGrade(12);
                                  setStream(stream === 'Social Science' ? 'Social Science' : 'Natural Science');
                                }
                              }}
                              className="bb-input w-full text-[16px]"
                            >
                              <option value="Grade 8">Grade 8</option>
                              <option value="Grade 9">Grade 9</option>
                              <option value="Grade 10">Grade 10</option>
                              <option value="Grade 11">Grade 11</option>
                            </select>
                          </div>

                          <div>
                            <label className="block text-xs font-semibold mb-1">Target Grade Level</label>
                            {lastGradeCompleted === 'Grade 10' ? (
                              <select
                                value={grade === 12 ? 12 : 11}
                                onChange={(e) => setGrade(Number(e.target.value))}
                                className="bb-input w-full text-[16px]"
                              >
                                <option value={11}>Grade 11</option>
                                <option value={12}>Grade 12</option>
                              </select>
                            ) : (
                              <div
                                className="bb-input w-full text-[15px] font-bold flex items-center justify-between opacity-90"
                                aria-readonly="true"
                              >
                                <span>
                                  Grade{' '}
                                  {lastGradeCompleted === 'Grade 8'
                                    ? 9
                                    : lastGradeCompleted === 'Grade 9'
                                      ? 10
                                      : 12}
                                </span>
                                <span className="text-[11px] font-semibold" style={{color: 'var(--text-muted)'}}>
                                  Locked
                                </span>
                              </div>
                            )}
                          </div>

                          <div>
                            <label className="block text-xs font-semibold mb-1">Academic Stream</label>
                            {lastGradeCompleted === 'Grade 10' || lastGradeCompleted === 'Grade 11' ? (
                              <select
                                value={stream === 'Social Science' ? 'Social Science' : 'Natural Science'}
                                onChange={(e) => setStream(e.target.value as StreamType)}
                                className="bb-input w-full text-[16px]"
                              >
                                <option value="Natural Science">Natural Science</option>
                                <option value="Social Science">Social Science</option>
                              </select>
                            ) : (
                              <div
                                className="bb-input w-full text-[15px] font-bold flex items-center justify-between opacity-90"
                                aria-readonly="true"
                              >
                                <span>General</span>
                                <span className="text-[11px] font-semibold" style={{color: 'var(--text-muted)'}}>
                                  Locked
                                </span>
                              </div>
                            )}
                          </div>

                          <div>
                            <label className="block text-xs font-semibold mb-1">Preferred Section</label>
                            <select
                              value={section}
                              onChange={(e) => setSection(e.target.value)}
                              className="bb-input w-full text-[16px]"
                            >
                              {SECTIONS.map((s) => (
                                <option key={s} value={s}>Section {s}</option>
                              ))}
                            </select>
                          </div>

                          <div className="sm:col-span-2">
                            <label className="block text-xs font-semibold mb-1">
                              Previous School Name <span className="text-red-600">*</span>
                            </label>
                            <input
                              type="text"
                              required
                              value={previousSchool}
                              onChange={(e) =>
                                handleGuardedTextChange(
                                  'previousSchool',
                                  'schoolName',
                                  e.target.value,
                                  setPreviousSchool,
                                )
                              }
                              placeholder="e.g., Kore Secondary School"
                              className="bb-input w-full text-[16px] placeholder:italic placeholder:text-[var(--text-muted)]"
                            />
                            {renderInputGuards('previousSchool')}
                          </div>

                          <div className="sm:col-span-2">
                            <label className="block text-xs font-semibold mb-1">Transfer Cert No (optional)</label>
                            <input
                              type="text"
                              value={transferCertNo}
                              onChange={(e) => {
                                const nextVal = handleGuardedTextChange(
                                  'transferCertNo',
                                  'referenceId',
                                  e.target.value,
                                  setTransferCertNo,
                                  {uppercase: true},
                                );
                                if (nextVal !== null) {
                                  scheduleFieldCheck('transferCertNo', 'transferCertNo', nextVal);
                                }
                              }}
                              onBlur={() =>
                                triggerFieldCheckNow(
                                  'transferCertNo',
                                  'transferCertNo',
                                  transferCertNo,
                                )
                              }
                              placeholder="e.g., TR-2018-042"
                              className="bb-input w-full text-[16px] tabular-data placeholder:italic placeholder:text-[var(--text-muted)]"
                            />
                            {renderInputGuards('transferCertNo')}
                            {renderFieldCheckStatus('transferCertNo', {
                              blockText:
                                'This Transfer Certificate number already exists in school records. Please enter a different number or leave it blank.',
                            })}
                          </div>

                          <div
                            className="sm:col-span-2 rounded-xl p-3.5 border space-y-2.5"
                            style={{
                              backgroundColor: 'var(--surface-elevated)',
                              borderColor: transcriptBlob || transcriptDataUrl
                                ? 'var(--status-success-border)'
                                : 'var(--border-strong)',
                            }}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-bold">
                                Previous School Transcript <span className="text-red-600">*</span>
                              </span>
                            </div>
                            {transcriptBlob || transcriptDataUrl ? (
                              <div className="space-y-2">
                                {transcriptDataUrl && transcriptMimeType !== 'application/pdf' ? (
                                  <img
                                    src={transcriptDataUrl}
                                    alt="Previous transcript preview"
                                    loading="lazy"
                                    decoding="async"
                                    className="w-full h-36 object-contain rounded-lg bg-black/5 border"
                                    style={{borderColor: 'var(--border-subtle)'}}
                                  />
                                ) : (
                                  <div
                                    className="rounded-lg border p-3 flex items-center gap-2.5 bg-white/70"
                                    style={{borderColor: 'var(--border-subtle)'}}
                                  >
                                    <FileText className="w-5 h-5 shrink-0" style={{color: 'var(--brand-primary)'}} />
                                    <span className="text-xs font-semibold">PDF Document Ready for Upload</span>
                                  </div>
                                )}
                                <div className="flex items-center justify-between gap-3 text-[11px]">
                                  <div className="min-w-0">
                                    <span className="block font-medium truncate" style={{color: 'var(--text-primary)'}}>
                                      {transcriptFileName || 'transcript.webp'}
                                    </span>
                                    {transcriptSizeNote && (
                                      <span className="block font-semibold text-emerald-700">
                                        {transcriptSizeNote}
                                      </span>
                                    )}
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setTranscriptBlob(null);
                                      setTranscriptDataUrl('');
                                      setTranscriptMimeType('');
                                      setTranscriptFileName('');
                                      setTranscriptSizeNote('');
                                    }}
                                    className="min-h-[36px] px-2 font-semibold text-red-600 shrink-0"
                                  >
                                    Remove
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <label
                                className="min-h-[82px] rounded-xl border-2 border-dashed flex flex-col items-center justify-center gap-1 p-3 cursor-pointer text-center hover:bg-black/5 transition-colors"
                                style={{borderColor: 'var(--border-strong)'}}
                              >
                                {transcriptBusy ? (
                                  <Loader2 className="w-5 h-5 animate-spin" />
                                ) : (
                                  <Upload className="w-5 h-5" style={{color: 'var(--brand-accent)'}} />
                                )}
                                <span className="text-xs font-semibold">
                                  {transcriptBusy
                                    ? 'Processing transcript...'
                                    : 'Upload Previous Transcript (Required for Transferred Students)'}
                                </span>
                                <span className="text-[11px]" style={{color: 'var(--text-muted)'}}>
                                  PNG, JPEG, WebP (auto-compressed under 350 KB) or PDF (up to 2 MB)
                                </span>
                                <input
                                  type="file"
                                  accept="image/png,image/jpeg,image/webp,application/pdf"
                                  onChange={(e) => void handleTranscriptSelect(e)}
                                  className="hidden"
                                />
                              </label>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Step 2: Residential & Emergency Address */}
                  {newStep === 2 && (
                    <div className="space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h2 className="text-base font-bold flex items-center gap-1.5" style={{color: 'var(--brand-primary)'}}>
                          <MapPin className="w-4 h-4" />
                          <span>4. Residential &amp; Emergency Address</span>
                        </h2>
                        <button
                          type="button"
                          onClick={() => {
                            setAddressParts(parsePastedAddress(LOCAL_PRESET));
                            setFirewallError('region');
                            setFirewallError('zone');
                            setFirewallError('woreda');
                            setFirewallError('town');
                            setFirewallError('kebele');
                            setAddressAutoSplitNote('Preset filled: Region, Zone, Woreda, Town & Kebele.');
                          }}
                          className="min-h-[36px] px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1 border"
                          style={{borderColor: 'var(--border-subtle)', color: 'var(--brand-accent)'}}
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                          <span>Preset: Kore, West Arsi</span>
                        </button>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                        <div>
                          <label className="block text-xs font-semibold mb-1">
                            REGION <span className="text-red-600">*</span>
                          </label>
                          <input
                            type="text"
                            required
                            value={addressParts.region}
                            onPaste={(e) => {
                              const pasted = e.clipboardData?.getData('text') || '';
                              if (!pasted) return;
                              const fw = validateSafeEnrollmentInput('addressField', pasted);
                              if (!fw.ok) {
                                e.preventDefault();
                                setFirewallError('region', fw.error || ENROLLMENT_FIREWALL_BLOCK_MESSAGE);
                                return;
                              }
                              const anomaly = detectEnrollmentInputAnomaly('region', pasted);
                              setInputAnomaly('region', anomaly);
                              if (/[,/]/.test(pasted) && pasted.split(/[,/]+/).filter(Boolean).length >= 2) {
                                e.preventDefault();
                                const parsed = parsePastedAddress(pasted);
                                setAddressParts(parsed);
                                setFirewallError('region');
                                setFirewallError('zone');
                                setFirewallError('woreda');
                                setFirewallError('town');
                                setFirewallError('kebele');
                                setAddressAutoSplitNote(
                                  'Auto-split pasted address into Region, Zone, Woreda, Town & Kebele.',
                                );
                              }
                            }}
                            onChange={(e) => {
                              const val = e.target.value;
                              const fw = validateSafeEnrollmentInput('addressField', val);
                              if (!fw.ok) {
                                setFirewallError('region', fw.error || ENROLLMENT_FIREWALL_BLOCK_MESSAGE);
                                return;
                              }
                              setFirewallError('region');
                              setInputAnomaly('region', detectEnrollmentInputAnomaly('region', val));
                              if (/[,/]/.test(val) && val.split(/[,/]+/).filter((s) => s.trim()).length >= 3) {
                                setAddressParts(parsePastedAddress(val));
                                setFirewallError('zone');
                                setFirewallError('woreda');
                                setFirewallError('town');
                                setFirewallError('kebele');
                                setAddressAutoSplitNote(
                                  'Auto-split address into Region, Zone, Woreda, Town & Kebele.',
                                );
                              } else {
                                setAddressAutoSplitNote('');
                                setAddressParts({...addressParts, region: val});
                              }
                            }}
                            placeholder="e.g., Oromia (or paste full address)"
                            className="bb-input w-full text-[16px] placeholder:italic placeholder:text-[var(--text-muted)]"
                          />
                          {renderInputGuards('region')}
                          {addressAutoSplitNote && (
                            <p className="mt-1 text-[11px] font-semibold text-emerald-700">
                              {addressAutoSplitNote}
                            </p>
                          )}
                        </div>
                        <div>
                          <label className="block text-xs font-semibold mb-1">
                            ZONE <span className="text-red-600">*</span>
                          </label>
                          <input
                            type="text"
                            required
                            value={addressParts.zone}
                            onChange={(e) =>
                              handleGuardedTextChange('zone', 'addressField', e.target.value, (val) =>
                                setAddressParts({...addressParts, zone: val}),
                              )
                            }
                            placeholder="e.g., West Arsi Zone"
                            className="bb-input w-full text-[16px] placeholder:italic placeholder:text-[var(--text-muted)]"
                          />
                          {renderInputGuards('zone')}
                        </div>
                        <div>
                          <label className="block text-xs font-semibold mb-1">
                            WOREDA <span className="text-red-600">*</span>
                          </label>
                          <input
                            type="text"
                            required
                            value={addressParts.woreda}
                            onChange={(e) =>
                              handleGuardedTextChange('woreda', 'addressField', e.target.value, (val) =>
                                setAddressParts({...addressParts, woreda: val}),
                              )
                            }
                            placeholder="e.g., Kore Woreda"
                            className="bb-input w-full text-[16px] placeholder:italic placeholder:text-[var(--text-muted)]"
                          />
                          {renderInputGuards('woreda')}
                        </div>
                        <div>
                          <label className="block text-xs font-semibold mb-1">TOWN</label>
                          <input
                            type="text"
                            value={addressParts.town}
                            onChange={(e) =>
                              handleGuardedTextChange('town', 'addressField', e.target.value, (val) =>
                                setAddressParts({...addressParts, town: val}),
                              )
                            }
                            placeholder="e.g., Kore Town"
                            className="bb-input w-full text-[16px] placeholder:italic placeholder:text-[var(--text-muted)]"
                          />
                          {renderInputGuards('town')}
                        </div>
                        <div className="sm:col-span-2">
                          <label className="block text-xs font-semibold mb-1">
                            KEBELE <span className="text-red-600">*</span>
                          </label>
                          <input
                            type="text"
                            required
                            value={addressParts.kebele}
                            onChange={(e) =>
                              handleGuardedTextChange('kebele', 'addressField', e.target.value, (val) =>
                                setAddressParts({...addressParts, kebele: val}),
                              )
                            }
                            placeholder="e.g., Kore 01 Kebele"
                            className="bb-input w-full text-[16px] placeholder:italic placeholder:text-[var(--text-muted)]"
                          />
                          {renderInputGuards('kebele')}
                        </div>
                      </div>

                      <div className="pt-3 border-t space-y-3" style={{borderColor: 'var(--border-subtle)'}}>
                        <span className="block text-xs font-bold uppercase tracking-wide" style={{color: 'var(--brand-primary)'}}>
                          Emergency Contact
                        </span>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                          <div>
                            <label className="block text-xs font-semibold mb-1">
                              Emergency Contact Name <span className="text-red-600">*</span>
                            </label>
                            <input
                              type="text"
                              required
                              value={emergencyContactName}
                              onChange={(e) =>
                                handleGuardedTextChange(
                                  'emergencyContactName',
                                  'personName',
                                  e.target.value,
                                  setEmergencyContactName,
                                )
                              }
                              placeholder="e.g., Abebe Tadesse"
                              className="bb-input w-full text-[16px] placeholder:italic placeholder:text-[var(--text-muted)]"
                            />
                            {renderInputGuards('emergencyContactName')}
                          </div>
                          <div>
                            <label className="block text-xs font-semibold mb-1">
                              Emergency Contact Number <span className="text-red-600">*</span>
                            </label>
                            <input
                              type="text"
                              inputMode="tel"
                              required
                              value={emergencyContactNumber}
                              onChange={(e) => {
                                const nextVal = handleGuardedTextChange(
                                  'emergencyContactNumber',
                                  'phone',
                                  e.target.value,
                                  setEmergencyContactNumber,
                                );
                                if (nextVal !== null) {
                                  scheduleFieldCheck(
                                    'emergencyContactNumber',
                                    'emergencyContactNumber',
                                    nextVal,
                                  );
                                }
                              }}
                              onBlur={() =>
                                triggerFieldCheckNow(
                                  'emergencyContactNumber',
                                  'emergencyContactNumber',
                                  emergencyContactNumber,
                                )
                              }
                              placeholder="e.g., 0911223344"
                              className="bb-input w-full text-[16px] tabular-data placeholder:italic placeholder:text-[var(--text-muted)]"
                            />
                            {renderInputGuards('emergencyContactNumber')}
                            {renderFieldCheckStatus('emergencyContactNumber', {
                              warnText:
                                'This emergency contact number already exists in Biftu Bari Secondary School records (e.g., a parent or sibling). You may change it or continue.',
                            })}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Step 3: Payment Receipt & Optional Portal Password */}
                  {newStep === 3 && (
                    <div className="space-y-4">
                      <h2 className="text-base font-bold" style={{color: 'var(--brand-primary)'}}>
                        5. Payment Receipt &amp; Optional Portal Password
                      </h2>

                      {receiptUploadBlock}

                      <div className="pt-3 border-t space-y-2" style={{borderColor: 'var(--border-subtle)'}}>
                        <label htmlFor="enroll-portal-password" className="block text-xs font-semibold">
                          Student Portal Password (optional)
                        </label>
                        <p className="text-[11px]" style={{color: 'var(--text-secondary)'}}>
                          Set a password now to sign in and track grades after Admin approves your application. Hashed securely in your browser with a random 16-byte salt.
                        </p>
                        <div className="relative max-w-md">
                          <input
                            id="enroll-portal-password"
                            type={showPortalPassword ? 'text' : 'password'}
                            value={portalPassword}
                            onChange={(e) => setPortalPassword(e.target.value)}
                            onBlur={() => setShowPortalPassword(false)}
                            placeholder="e.g., Min 6 characters"
                            autoComplete="new-password"
                            className="bb-input w-full text-[16px] pr-12 placeholder:italic placeholder:text-[var(--text-muted)]"
                          />
                          <button
                            type="button"
                            onClick={() => setShowPortalPassword((prev) => !prev)}
                            aria-label={showPortalPassword ? 'Hide password' : 'Show password'}
                            className="absolute right-0.5 top-1/2 -translate-y-1/2 h-[44px] w-[44px] inline-flex items-center justify-center rounded-lg"
                            style={{color: 'var(--text-secondary)'}}
                          >
                            {showPortalPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {submitError && (
                    <div
                      role="alert"
                      className="p-3 rounded-xl border text-xs sm:text-sm font-medium flex items-center gap-2"
                      style={{
                        backgroundColor: 'var(--status-danger-bg)',
                        borderColor: 'var(--status-danger-border)',
                        color: 'var(--status-danger-text)',
                      }}
                    >
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span>{submitError}</span>
                    </div>
                  )}

                  {/* Stepper Navigation */}
                  <div className="flex items-center justify-between gap-3 pt-2 border-t" style={{borderColor: 'var(--border-subtle)'}}>
                    <button
                      type="button"
                      disabled={newStep === 0}
                      onClick={() => {
                        setSubmitError('');
                        setNewStep((prev) => Math.max(0, prev - 1));
                      }}
                      className="bb-btn-secondary min-h-[46px] px-4 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 disabled:opacity-45"
                    >
                      <ArrowLeft className="w-4 h-4" />
                      <span>Back</span>
                    </button>

                    {newStep < 3 ? (
                      <button
                        type="button"
                        disabled={currentStepHasBlock || currentStepHasFirewallError}
                        onClick={() => {
                          if (validateNewStudentStep(newStep)) {
                            setNewStep((prev) => Math.min(3, prev + 1));
                          }
                        }}
                        className="min-h-[46px] px-5 rounded-xl text-xs sm:text-sm font-bold text-white inline-flex items-center gap-1.5 disabled:opacity-55"
                        style={{backgroundColor: '#0B2545'}}
                      >
                        <span>Continue</span>
                        <ArrowRight className="w-4 h-4" />
                      </button>
                    ) : (
                      <div className="flex flex-col items-end gap-2">
                        <TurnstileWidget
                          isOnline={isOnline}
                          resetKey={turnstileResetKey}
                          onToken={setTurnstileToken}
                          theme="light"
                        />
                        <button
                          type="submit"
                          disabled={submitting || anyNewFormBlock || anyNewFirewallError}
                          className="min-h-[48px] px-5 rounded-xl text-xs sm:text-sm font-bold text-white inline-flex items-center gap-2 disabled:opacity-60"
                          style={{backgroundColor: '#0B2545'}}
                        >
                          {submitting ? (
                            <>
                              <Loader2 className="w-4 h-4 animate-spin" />
                              <span>Submitting...</span>
                            </>
                          ) : (
                            <>
                              <ShieldCheck className="w-4 h-4" />
                              <span>Submit Application</span>
                            </>
                          )}
                        </button>
                      </div>
                    )}
                  </div>
                </section>
              )}
            </form>
          )
        ) : (
          /* ================= TRACK STATUS TAB (Supports ENR-... & APP-...) ================= */
          <section
            className="bb-card rounded-2xl p-5 sm:p-7 space-y-5 border"
            style={{borderColor: 'var(--border-subtle)'}}
          >
            <div className="space-y-1">
              <h2 className="text-lg font-bold" style={{color: 'var(--brand-primary)'}}>
                Track Enrollment Status
              </h2>
              <p className="text-xs sm:text-sm" style={{color: 'var(--text-secondary)'}}>
                Check your approval decision and Admin feedback using your <strong>Enrollment Number</strong> (for Promoted/Repeated students) or <strong>Application Code</strong> (for New applicants).
              </p>
            </div>

            <form onSubmit={handleTrackStatus} className="space-y-2">
              <div className="flex flex-col sm:flex-row gap-2.5">
                <input
                  type="text"
                  value={trackCode}
                  onChange={(e) =>
                    handleGuardedTextChange(
                      'trackCode',
                      'referenceId',
                      e.target.value,
                      setTrackCode,
                      {uppercase: true, detectAnomaly: false},
                    )
                  }
                  placeholder="e.g., ENR-2026-0001 or APP-2026-0001"
                  className="bb-input flex-1 text-[16px] font-mono placeholder:italic placeholder:font-sans placeholder:text-[var(--text-muted)]"
                  autoCapitalize="characters"
                  spellCheck={false}
                />
                <button
                  type="submit"
                  disabled={trackBusy || Boolean(firewallErrors.trackCode)}
                  className="min-h-[48px] px-5 rounded-xl text-sm font-bold text-white inline-flex items-center justify-center gap-2 shrink-0 disabled:opacity-60"
                  style={{backgroundColor: '#0B2545'}}
                >
                  {trackBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                  <span>Check Status</span>
                </button>
              </div>
              {renderInputGuards('trackCode')}
            </form>

            {trackError && (
              <div
                role="alert"
                className="p-3.5 rounded-xl border text-xs sm:text-sm font-medium flex items-center gap-2"
                style={{
                  backgroundColor: 'var(--status-danger-bg)',
                  borderColor: 'var(--status-danger-border)',
                  color: 'var(--status-danger-text)',
                }}
              >
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{trackError}</span>
              </div>
            )}

            {trackStatus && (
              <div
                className="rounded-2xl p-5 border space-y-3"
                style={{
                  backgroundColor: 'var(--surface-elevated)',
                  borderColor:
                    !trackStatus.found
                      ? 'var(--border-subtle)'
                      : trackStatus.decisionStatus === 'APPROVED'
                        ? 'var(--status-success-border)'
                        : trackStatus.decisionStatus === 'REJECTED'
                          ? 'var(--status-danger-border)'
                          : 'rgba(217, 155, 38, 0.5)',
                }}
              >
                {!trackStatus.found ? (
                  <p className="text-sm font-medium" style={{color: 'var(--text-secondary)'}}>
                    {trackStatus.message || 'No matching application found.'}
                  </p>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        {trackStatus.decisionStatus === 'APPROVED' ? (
                          <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                        ) : trackStatus.decisionStatus === 'REJECTED' ? (
                          <XCircle className="w-5 h-5 text-red-600" />
                        ) : (
                          <Clock className="w-5 h-5 text-amber-600" />
                        )}
                        <span className="text-base font-bold" style={{color: 'var(--brand-primary)'}}>
                          {trackStatus.decisionStatus === 'APPROVED'
                            ? 'Approved & Enrolled'
                            : trackStatus.decisionStatus === 'REJECTED'
                              ? 'Application Rejected'
                              : 'Pending Admin Verification'}
                        </span>
                      </div>
                      <span className="text-xs font-mono font-semibold" style={{color: 'var(--text-muted)'}}>
                        {trackStatus.applicationCode}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs sm:text-sm">
                      <div>
                        <span className="block text-[11px]" style={{color: 'var(--text-muted)'}}>
                          Student Type
                        </span>
                        <span className="font-semibold">{trackStatus.studentType || '—'}</span>
                      </div>
                      {trackStatus.enrollmentNumber && (
                        <div>
                          <span className="block text-[11px]" style={{color: 'var(--text-muted)'}}>
                            Enrollment Number
                          </span>
                          <span className="font-mono font-bold">{trackStatus.enrollmentNumber}</span>
                        </div>
                      )}
                      {trackStatus.assignedEnrollmentId && (
                        <div>
                          <span className="block text-[11px]" style={{color: 'var(--text-muted)'}}>
                            Assigned Official ID
                          </span>
                          <span className="font-mono font-bold" style={{color: '#0B2545'}}>
                            {trackStatus.assignedEnrollmentId}
                          </span>
                        </div>
                      )}
                      {trackStatus.assignedGrade && (
                        <div>
                          <span className="block text-[11px]" style={{color: 'var(--text-muted)'}}>
                            Assigned Class
                          </span>
                          <span className="font-semibold">
                            Grade {trackStatus.assignedGrade}
                            {trackStatus.assignedSection ? ` - Section ${trackStatus.assignedSection}` : ''}
                          </span>
                        </div>
                      )}
                      {trackStatus.decidedAt && (
                        <div>
                          <span className="block text-[11px]" style={{color: 'var(--text-muted)'}}>
                            Decision Date
                          </span>
                          <span className="font-semibold">
                            {new Date(trackStatus.decidedAt).toLocaleString()}
                          </span>
                        </div>
                      )}
                    </div>

                    {trackStatus.adminFeedback && (
                      <div
                        className="p-3 rounded-xl border text-xs sm:text-sm"
                        style={{
                          backgroundColor: 'var(--surface-card)',
                          borderColor: 'var(--border-subtle)',
                        }}
                      >
                        <span className="block text-[11px] font-semibold mb-0.5" style={{color: 'var(--text-muted)'}}>
                          Admin Feedback
                        </span>
                        <p>{trackStatus.adminFeedback}</p>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </section>
        )}
      </main>

      {/* Forgot your ENR ID? Bottom Sheet */}
      {findIdOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/55 flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Find Returning Student Enrollment ID"
          onClick={() => !findBusy && setFindIdOpen(false)}
        >
          <div
            className="bb-card w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl p-5 sm:p-6 space-y-4 border max-h-[90dvh] overflow-y-auto"
            style={{borderColor: 'var(--border-subtle)'}}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-bold" style={{color: '#0B2545'}}>
                  Find Your ENR ID
                </h3>
                <p className="text-xs mt-0.5" style={{color: 'var(--text-secondary)'}}>
                  Enter your exact name, Ethiopian date of birth, and emergency contact phone number.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setFindIdOpen(false)}
                aria-label="Close"
                className="min-h-[44px] min-w-[44px] rounded-xl border inline-flex items-center justify-center shrink-0"
                style={{borderColor: 'var(--border-subtle)'}}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleFindEnrollmentId(e)} className="space-y-3.5">
              <div>
                <label htmlFor="find-full-name" className="block text-xs font-semibold mb-1">
                  Exact Full Name <span className="text-red-600">*</span>
                </label>
                <input
                  id="find-full-name"
                  type="text"
                  required
                  value={findFullName}
                  onChange={(e) =>
                    handleGuardedTextChange(
                      'findFullName',
                      'personName',
                      e.target.value,
                      setFindFullName,
                      {detectAnomaly: false},
                    )
                  }
                  placeholder="e.g., Chaltu Gemechu Tadesse"
                  className="bb-input w-full text-[16px] placeholder:italic placeholder:text-[var(--text-muted)]"
                />
                {renderInputGuards('findFullName')}
              </div>

              <div>
                <label htmlFor="find-dob-ec" className="block text-xs font-semibold mb-1">
                  Ethiopian Date of Birth (DD/MM/YYYY E.C.) <span className="text-red-600">*</span>
                </label>
                <input
                  id="find-dob-ec"
                  type="text"
                  inputMode="numeric"
                  required
                  maxLength={10}
                  value={findDobEc}
                  onChange={(e) => setFindDobEc(formatMaskedDateInput(e.target.value))}
                  placeholder="e.g., 14/05/2003"
                  className="bb-input w-full text-[16px] tabular-data placeholder:italic placeholder:text-[var(--text-muted)]"
                />
              </div>

              <div>
                <label htmlFor="find-emergency-phone" className="block text-xs font-semibold mb-1">
                  Emergency Contact Number <span className="text-red-600">*</span>
                </label>
                <input
                  id="find-emergency-phone"
                  type="text"
                  inputMode="tel"
                  required
                  value={findEmergencyPhone}
                  onChange={(e) =>
                    handleGuardedTextChange(
                      'findEmergencyPhone',
                      'phone',
                      e.target.value,
                      setFindEmergencyPhone,
                      {detectAnomaly: false},
                    )
                  }
                  placeholder="e.g., 0911223344"
                  className="bb-input w-full text-[16px] tabular-data placeholder:italic placeholder:text-[var(--text-muted)]"
                />
                {renderInputGuards('findEmergencyPhone')}
              </div>

              {findError && (
                <div
                  role="alert"
                  className="p-3 rounded-xl border text-xs font-medium flex items-start gap-2"
                  style={{
                    backgroundColor: 'var(--status-danger-bg)',
                    borderColor: 'var(--status-danger-border)',
                    color: 'var(--status-danger-text)',
                  }}
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{findError}</span>
                </div>
              )}

              {findSuccess && (
                <div
                  className="p-3 rounded-xl border text-xs font-semibold flex items-center gap-2"
                  style={{
                    backgroundColor: 'var(--status-success-bg)',
                    borderColor: 'var(--status-success-border)',
                    color: 'var(--status-success-text)',
                  }}
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{findSuccess}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={
                  findBusy ||
                  Boolean(firewallErrors.findFullName) ||
                  Boolean(firewallErrors.findEmergencyPhone)
                }
                className="w-full min-h-[48px] px-5 rounded-xl text-sm font-bold text-white inline-flex items-center justify-center gap-2 disabled:opacity-60"
                style={{backgroundColor: '#0B2545'}}
              >
                {findBusy ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Searching...</span>
                  </>
                ) : (
                  <>
                    <Search className="w-4 h-4" />
                    <span>Find My ENR ID</span>
                  </>
                )}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Smart Portrait Crop/Rotate Adjuster Sheet */}
      {portraitAdjuster && (
        <PortraitAdjusterSheet
          sourceDataUrl={portraitAdjuster.sourceDataUrl}
          initialAspect="3:4"
          suggestedBox={portraitAdjuster.suggestedBox}
          autoTone={portraitAdjuster.autoTone}
          title="Adjust Student Portrait"
          onCancel={() => setPortraitAdjuster(null)}
          onReplace={() => {
            setPortraitAdjuster(null);
            window.setTimeout(() => portraitInputRef.current?.click(), 50);
          }}
          onConfirm={(result) => {
            setPortraitBlob(result.blob);
            setPortraitDataUrl(result.dataUrl);
            setPortraitFileName(portraitAdjuster.fileName);
            setPortraitSizeNote(result.summary);
            setPortraitError('');
            setPortraitAdjuster(null);
          }}
        />
      )}
    </div>
  );
};
