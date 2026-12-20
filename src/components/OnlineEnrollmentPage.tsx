import React, {useEffect, useRef, useState} from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Eye,
  EyeOff,
  FileImage,
  Loader2,
  RefreshCw,
  Search,
  ShieldCheck,
  Upload,
  UserCheck,
  XCircle,
} from 'lucide-react';
import {SCHOOL_CREST_URL} from '../data/defaults';
import {
  DEFAULT_ENROLLMENT_WORKER_URL,
  fetchPublicEnrollmentConfig,
  fetchPublicEnrollmentStatus,
  submitPublicEnrollment,
} from '../services/onlineEnrollmentService';
import type {
  PublicEnrollmentConfig,
  PublicEnrollmentStatus,
  StreamType,
  StudentAdmissionType,
} from '../types/school';
import {compressImageForUpload} from '../utils/imageCompression';
import {derivePbkdf2Hash, generateSaltBase64} from '../utils/crypto';
import {
  applyFaviconFromLogo,
  readCachedSchoolLogo,
  refreshPublicLogoFromWorker,
} from '../utils/schoolLogo';

type PortalTab = 'apply' | 'track';

const STUDENT_TYPES: Array<{
  type: StudentAdmissionType;
  label: string;
  hint: string;
}> = [
  {type: 'New', label: 'New Student', hint: 'First-time admission or transfer'},
  {type: 'Promoted', label: 'Promoted', hint: 'Continuing to next grade level'},
  {type: 'Repeated', label: 'Repeated', hint: 'Re-enrolling in the same grade'},
];

const SECTIONS = ['A', 'B', 'C', 'D', 'E', 'F'];

function formatEtb(amount: number): string {
  const safe = Number.isFinite(amount) && amount >= 0 ? amount : 0;
  return `${safe.toLocaleString(undefined, {
    minimumFractionDigits: safe % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })} ETB`;
}

/**
 * Standalone Public Online Student Self-Enrollment Portal (?enroll=1).
 * Zero sidebar, zero Admin state/notifications, zero IndexedDB writes,
 * and zero secret sync keys.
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

  // Form fields
  const [studentType, setStudentType] = useState<StudentAdmissionType>('New');
  const [fullName, setFullName] = useState('');
  const [gender, setGender] = useState<'Male' | 'Female'>('Male');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [grade, setGrade] = useState<number>(9);
  const [section, setSection] = useState('A');
  const [stream, setStream] = useState<StreamType>('General');
  const [motherName, setMotherName] = useState('');
  const [guardianName, setGuardianName] = useState('');
  const [phone, setPhone] = useState('');
  const [emergencyPhone, setEmergencyPhone] = useState('');
  const [previousSchool, setPreviousSchool] = useState('');
  const [fin, setFin] = useState('');
  const [fan, setFan] = useState('');
  const [address, setAddress] = useState('');
  const [paymentReference, setPaymentReference] = useState('');

  // Optional portal password (hashed client-side with fresh salt + PBKDF2-SHA256)
  const [portalPassword, setPortalPassword] = useState('');
  const [showPortalPassword, setShowPortalPassword] = useState(false);

  // Images
  const [receiptDataUrl, setReceiptDataUrl] = useState('');
  const [receiptFileName, setReceiptFileName] = useState('');
  const [receiptSizeNote, setReceiptSizeNote] = useState('');
  const [receiptBusy, setReceiptBusy] = useState(false);
  const [portraitDataUrl, setPortraitDataUrl] = useState('');
  const [portraitFileName, setPortraitFileName] = useState('');
  const [portraitSizeNote, setPortraitSizeNote] = useState('');
  const [portraitBusy, setPortraitBusy] = useState(false);

  const [submitError, setSubmitError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [copiedKey, setCopiedKey] = useState<'account' | 'code' | null>(null);
  const [receiptResult, setReceiptResult] = useState<{
    applicationCode: string;
    studentType: StudentAdmissionType;
    expectedFeeEtb: number;
    submittedAt: string;
  } | null>(null);

  // Track Status tab
  const [trackCode, setTrackCode] = useState('');
  const [trackBusy, setTrackBusy] = useState(false);
  const [trackError, setTrackError] = useState('');
  const [trackStatus, setTrackStatus] = useState<PublicEnrollmentStatus | null>(null);

  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      setShowPortalPassword(false);
    };
  }, []);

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
    if (grade <= 10) {
      setStream('General');
    } else if (stream === 'General') {
      setStream('Natural Science');
    }
  }, [grade, stream]);

  const copyText = async (value: string, key: 'account' | 'code') => {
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
      // ignore clipboard errors on restricted contexts
    }
  };

  const handleImageSelect = async (
    e: React.ChangeEvent<HTMLInputElement>,
    kind: 'receipt' | 'portrait',
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setSubmitError('');
    if (kind === 'receipt') setReceiptBusy(true);
    else setPortraitBusy(true);
    try {
      const result = await compressImageForUpload(file, {
        kind: kind === 'receipt' ? 'receipt' : 'portrait',
        preserveAlpha: false,
      });
      if (!isMountedRef.current) return;
      if (kind === 'receipt') {
        setReceiptDataUrl(result.dataUrl);
        setReceiptFileName(file.name);
        setReceiptSizeNote(result.summary);
      } else {
        setPortraitDataUrl(result.dataUrl);
        setPortraitFileName(file.name);
        setPortraitSizeNote(result.summary);
      }
    } catch (err) {
      if (isMountedRef.current) {
        setSubmitError(err instanceof Error ? err.message : 'Could not process selected image.');
      }
    } finally {
      if (isMountedRef.current) {
        if (kind === 'receipt') setReceiptBusy(false);
        else setPortraitBusy(false);
      }
    }
  };

  const handleSubmitApplication = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError('');
    setShowPortalPassword(false);

    if (fullName.trim().length < 2) {
      setSubmitError('Please enter the student full name.');
      return;
    }
    if (!dateOfBirth) {
      setSubmitError('Please enter the student date of birth.');
      return;
    }
    if (!receiptDataUrl) {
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

      const res = await submitPublicEnrollment({
        studentType,
        fullName: fullName.trim(),
        gender,
        dateOfBirth,
        grade,
        section,
        stream: grade <= 10 ? 'General' : stream,
        motherName: motherName.trim(),
        guardianName: guardianName.trim(),
        phone: phone.trim(),
        emergencyPhone: emergencyPhone.trim(),
        previousSchool: previousSchool.trim(),
        fin: fin.trim(),
        fan: fan.trim(),
        address: address.trim(),
        paymentReference: paymentReference.trim(),
        receiptDataUrl,
        ...(portraitDataUrl ? {portraitDataUrl} : {}),
        ...(portalCredential ? {portalCredential} : {}),
      });

      if (!isMountedRef.current) return;
      if (!res.ok || !res.applicationCode) {
        setSubmitError(res.error || 'Could not submit application.');
        return;
      }

      setPortalPassword('');
      setReceiptResult({
        applicationCode: res.applicationCode,
        studentType: res.studentType || studentType,
        expectedFeeEtb: Number(res.expectedFeeEtb ?? config?.fees[studentType] ?? 0),
        submittedAt: res.submittedAt || new Date().toISOString(),
      });
      setTrackCode(res.applicationCode);
      window.scrollTo({top: 0, behavior: 'smooth'});
    } catch {
      if (isMountedRef.current) {
        setSubmitError('Something went wrong while preparing your application. Please try again.');
      }
    } finally {
      if (isMountedRef.current) setSubmitting(false);
    }
  };

  const handleTrackStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    setTrackError('');
    setTrackStatus(null);
    if (!trackCode.trim()) {
      setTrackError('Please enter your application code (e.g., APP-2026-0001).');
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

  const activeFee = config?.fees[studentType] ?? 0;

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
        <div className="max-w-3xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src={schoolLogo || SCHOOL_CREST_URL}
              alt="Biftu Bari Secondary School Crest"
              className="w-10 h-10 rounded-xl object-contain bg-white/95 p-1 shrink-0"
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

          <a
            href="/"
            className="min-h-[44px] px-3 rounded-xl inline-flex items-center gap-1.5 text-xs font-semibold text-white/95 border border-white/25 hover:bg-white/10 transition-colors shrink-0"
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            <span className="hidden sm:inline">Sign In</span>
          </a>
        </div>
      </header>

      <main className="flex-1 w-full max-w-3xl mx-auto px-3 sm:px-6 py-5 sm:py-7 space-y-5">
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
                  Your online registration is awaiting Admin verification of your payment receipt. Save your application code below to track approval status.
                </p>
              </div>

              <div
                className="max-w-sm mx-auto rounded-2xl p-4 border space-y-2"
                style={{
                  backgroundColor: 'var(--surface-elevated)',
                  borderColor: 'var(--border-strong)',
                }}
              >
                <p className="text-xs font-semibold uppercase tracking-wide" style={{color: 'var(--text-muted)'}}>
                  Application Reference Code
                </p>
                <div className="flex items-center justify-center gap-2">
                  <span
                    className="text-2xl font-extrabold tracking-wider tabular-data"
                    style={{color: '#0B2545'}}
                  >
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
                    setFullName('');
                    setDateOfBirth('');
                    setMotherName('');
                    setGuardianName('');
                    setPhone('');
                    setEmergencyPhone('');
                    setPreviousSchool('');
                    setFin('');
                    setFan('');
                    setAddress('');
                    setPaymentReference('');
                    setReceiptDataUrl('');
                    setReceiptFileName('');
                    setPortraitDataUrl('');
                    setPortraitFileName('');
                    setPortalPassword('');
                    setSubmitError('');
                  }}
                  className="w-full sm:w-auto bb-btn-secondary min-h-[44px] px-5 text-sm font-semibold"
                >
                  Submit Another Application
                </button>
              </div>
            </section>
          ) : (
            <form onSubmit={handleSubmitApplication} className="space-y-5">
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
                      Select your enrollment category to view the required fee and school payment account.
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
                    const fee = config?.fees[opt.type] ?? 0;
                    return (
                      <button
                        key={opt.type}
                        type="button"
                        onClick={() => setStudentType(opt.type)}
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
                            className="text-xs font-extrabold px-2 py-0.5 rounded-md tabular-data"
                            style={{
                              backgroundColor: selected ? '#D99B26' : 'var(--brand-soft)',
                              color: selected ? '#0B2545' : 'var(--brand-primary)',
                            }}
                          >
                            {configLoading ? '—' : formatEtb(fee)}
                          </span>
                        </div>
                        <span className="text-[11px]" style={{color: 'var(--text-muted)'}}>
                          {opt.hint}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* School payment account card */}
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
              </section>

              {/* Step 2: Student Details */}
              <section
                className="bb-card rounded-2xl p-4 sm:p-6 space-y-4 border"
                style={{borderColor: 'var(--border-subtle)'}}
              >
                <h2 className="text-base font-bold" style={{color: 'var(--brand-primary)'}}>
                  2. Student Information
                </h2>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold mb-1">
                      Full Name <span className="text-red-600">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="e.g., Abdi Chala Gemechu"
                      className="bb-input w-full text-[16px] placeholder:italic placeholder:text-[var(--text-muted)]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold mb-1">
                      Gender <span className="text-red-600">*</span>
                    </label>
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
                    <label className="block text-xs font-semibold mb-1">
                      Date of Birth <span className="text-red-600">*</span>
                    </label>
                    <input
                      type="date"
                      required
                      value={dateOfBirth}
                      onChange={(e) => setDateOfBirth(e.target.value)}
                      className="bb-input w-full text-[16px]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold mb-1">Applying Grade</label>
                    <select
                      value={grade}
                      onChange={(e) => setGrade(Number(e.target.value))}
                      className="bb-input w-full text-[16px]"
                    >
                      <option value={9}>Grade 9</option>
                      <option value={10}>Grade 10</option>
                      <option value={11}>Grade 11</option>
                      <option value={12}>Grade 12</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold mb-1">Preferred Section</label>
                    <select
                      value={section}
                      onChange={(e) => setSection(e.target.value)}
                      className="bb-input w-full text-[16px]"
                    >
                      {SECTIONS.map((s) => (
                        <option key={s} value={s}>
                          Section {s}
                        </option>
                      ))}
                    </select>
                  </div>

                  {grade >= 11 && (
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-semibold mb-1">Academic Stream</label>
                      <select
                        value={stream}
                        onChange={(e) => setStream(e.target.value as StreamType)}
                        className="bb-input w-full text-[16px]"
                      >
                        <option value="Natural Science">Natural Science</option>
                        <option value="Social Science">Social Science</option>
                      </select>
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-semibold mb-1">Mother&apos;s Full Name</label>
                    <input
                      type="text"
                      value={motherName}
                      onChange={(e) => setMotherName(e.target.value)}
                      placeholder="e.g., Bontu Tolosa"
                      className="bb-input w-full text-[16px] placeholder:italic placeholder:text-[var(--text-muted)]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold mb-1">Parent / Guardian Name</label>
                    <input
                      type="text"
                      value={guardianName}
                      onChange={(e) => setGuardianName(e.target.value)}
                      placeholder="e.g., Chala Gemechu"
                      className="bb-input w-full text-[16px] placeholder:italic placeholder:text-[var(--text-muted)]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold mb-1">Student / Parent Phone</label>
                    <input
                      type="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="e.g., 0911223344"
                      className="bb-input w-full text-[16px] placeholder:italic placeholder:text-[var(--text-muted)]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold mb-1">Emergency Phone</label>
                    <input
                      type="tel"
                      value={emergencyPhone}
                      onChange={(e) => setEmergencyPhone(e.target.value)}
                      placeholder="e.g., 0922334455"
                      className="bb-input w-full text-[16px] placeholder:italic placeholder:text-[var(--text-muted)]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold mb-1">FIN (National ID, optional)</label>
                    <input
                      type="text"
                      value={fin}
                      onChange={(e) => setFin(e.target.value)}
                      placeholder="e.g., 123456789012"
                      className="bb-input w-full text-[16px] placeholder:italic placeholder:text-[var(--text-muted)]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold mb-1">FAN (Fayda Alias, optional)</label>
                    <input
                      type="text"
                      value={fan}
                      onChange={(e) => setFan(e.target.value)}
                      placeholder="e.g., 9876543210123456"
                      className="bb-input w-full text-[16px] placeholder:italic placeholder:text-[var(--text-muted)]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold mb-1">Previous School (optional)</label>
                    <input
                      type="text"
                      value={previousSchool}
                      onChange={(e) => setPreviousSchool(e.target.value)}
                      placeholder="e.g., Kore Primary School"
                      className="bb-input w-full text-[16px] placeholder:italic placeholder:text-[var(--text-muted)]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold mb-1">Address / Kebele</label>
                    <input
                      type="text"
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      placeholder="e.g., Kore Woreda, Kebele 01"
                      className="bb-input w-full text-[16px] placeholder:italic placeholder:text-[var(--text-muted)]"
                    />
                  </div>
                </div>
              </section>

              {/* Step 3: Payment Receipt & Optional Photo + Portal Password */}
              <section
                className="bb-card rounded-2xl p-4 sm:p-6 space-y-4 border"
                style={{borderColor: 'var(--border-subtle)'}}
              >
                <h2 className="text-base font-bold" style={{color: 'var(--brand-primary)'}}>
                  3. Payment Receipt &amp; Optional Portal Password
                </h2>

                <div>
                  <label className="block text-xs font-semibold mb-1">
                    Transaction / Reference Number (optional)
                  </label>
                  <input
                    type="text"
                    value={paymentReference}
                    onChange={(e) => setPaymentReference(e.target.value)}
                    placeholder="e.g., FT26354ABCD"
                    className="bb-input w-full text-[16px] placeholder:italic placeholder:text-[var(--text-muted)]"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  {/* Required Receipt Upload */}
                  <div
                    className="rounded-xl p-3.5 border space-y-2.5"
                    style={{
                      backgroundColor: 'var(--surface-elevated)',
                      borderColor: receiptDataUrl ? 'var(--status-success-border)' : 'var(--border-strong)',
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
                          className="w-full h-36 object-contain rounded-lg bg-black/5 border"
                          style={{borderColor: 'var(--border-subtle)'}}
                        />
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <div className="min-w-0">
                            <span className="block truncate" style={{color: 'var(--text-muted)'}}>
                              {receiptFileName || 'Receipt uploaded'}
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
                              setReceiptDataUrl('');
                              setReceiptFileName('');
                              setReceiptSizeNote('');
                            }}
                            className="font-semibold text-red-600 shrink-0"
                          >
                            Remove
                          </button>
                        </div>
                      </div>
                    ) : (
                      <label className="min-h-[84px] rounded-xl border-2 border-dashed flex flex-col items-center justify-center gap-1 p-3 cursor-pointer text-center hover:bg-black/5 transition-colors"
                        style={{borderColor: 'var(--border-strong)'}}
                      >
                        {receiptBusy ? (
                          <Loader2 className="w-5 h-5 animate-spin" />
                        ) : (
                          <Upload className="w-5 h-5" style={{color: 'var(--brand-accent)'}} />
                        )}
                        <span className="text-xs font-semibold">
                          {receiptBusy ? 'Processing...' : 'Tap to upload receipt'}
                        </span>
                        <span className="text-[11px]" style={{color: 'var(--text-muted)'}}>
                          PNG, JPEG, or WebP (private review only)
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

                  {/* Optional Portrait Photo */}
                  <div
                    className="rounded-xl p-3.5 border space-y-2.5"
                    style={{
                      backgroundColor: 'var(--surface-elevated)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    <div className="flex items-center gap-2">
                      <Upload className="w-4 h-4 shrink-0" style={{color: 'var(--brand-accent)'}} />
                      <span className="text-xs font-bold">Student Photo (optional)</span>
                    </div>
                    {portraitDataUrl ? (
                      <div className="space-y-2">
                        <img
                          src={portraitDataUrl}
                          alt="Student portrait preview"
                          className="w-full h-36 object-contain rounded-lg bg-black/5 border"
                          style={{borderColor: 'var(--border-subtle)'}}
                        />
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <div className="min-w-0">
                            <span className="block truncate" style={{color: 'var(--text-muted)'}}>
                              {portraitFileName || 'Portrait uploaded'}
                            </span>
                            {portraitSizeNote && (
                              <span className="block font-semibold text-emerald-700">
                                {portraitSizeNote}
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setPortraitDataUrl('');
                              setPortraitFileName('');
                              setPortraitSizeNote('');
                            }}
                            className="font-semibold text-red-600 shrink-0"
                          >
                            Remove
                          </button>
                        </div>
                      </div>
                    ) : (
                      <label className="min-h-[84px] rounded-xl border-2 border-dashed flex flex-col items-center justify-center gap-1 p-3 cursor-pointer text-center hover:bg-black/5 transition-colors"
                        style={{borderColor: 'var(--border-subtle)'}}
                      >
                        {portraitBusy ? (
                          <Loader2 className="w-5 h-5 animate-spin" />
                        ) : (
                          <Upload className="w-5 h-5" style={{color: 'var(--text-muted)'}} />
                        )}
                        <span className="text-xs font-semibold">
                          {portraitBusy ? 'Processing...' : 'Tap to add portrait'}
                        </span>
                        <span className="text-[11px]" style={{color: 'var(--text-muted)'}}>
                          Used for ID card if approved
                        </span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          onChange={(e) => void handleImageSelect(e, 'portrait')}
                          className="hidden"
                        />
                      </label>
                    )}
                  </div>
                </div>

                {/* Optional Portal Password */}
                <div className="pt-1 space-y-1.5">
                  <label className="block text-xs font-semibold">
                    Student Portal Password (optional)
                  </label>
                  <div className="relative">
                    <input
                      type={showPortalPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={portalPassword}
                      onChange={(e) => setPortalPassword(e.target.value)}
                      onBlur={() => setShowPortalPassword(false)}
                      placeholder="e.g., min 6 characters (optional)"
                      className="bb-input w-full pr-12 text-[16px] placeholder:italic placeholder:text-[var(--text-muted)]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPortalPassword((prev) => !prev)}
                      aria-label={showPortalPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-0 top-0 h-full min-w-[44px] inline-flex items-center justify-center"
                      style={{color: 'var(--text-secondary)'}}
                    >
                      {showPortalPassword ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                  <p className="text-[11px] flex items-center gap-1.5" style={{color: 'var(--text-muted)'}}>
                    <ShieldCheck className="w-3.5 h-3.5 shrink-0 text-emerald-600" />
                    Secured on your device before sending. Activated only after Admin approval.
                  </p>
                </div>

                {submitError && (
                  <div
                    className="p-3 rounded-xl border text-xs sm:text-sm flex items-start gap-2"
                    style={{
                      backgroundColor: 'var(--status-danger-bg)',
                      borderColor: 'var(--status-danger-border)',
                      color: 'var(--status-danger-text)',
                    }}
                  >
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{submitError}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting || receiptBusy || portraitBusy}
                  className="w-full min-h-[48px] rounded-xl text-sm font-bold text-white inline-flex items-center justify-center gap-2 disabled:opacity-60 transition-opacity"
                  style={{backgroundColor: '#0B2545'}}
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Submitting Application...</span>
                    </>
                  ) : (
                    <span>Submit Enrollment Application</span>
                  )}
                </button>
              </section>
            </form>
          )
        ) : (
          <section
            className="bb-card rounded-2xl p-5 sm:p-6 space-y-5 border"
            style={{borderColor: 'var(--border-subtle)'}}
          >
            <div className="space-y-1">
              <h2 className="text-base font-bold" style={{color: 'var(--brand-primary)'}}>
                Track Application Status
              </h2>
              <p className="text-xs sm:text-sm" style={{color: 'var(--text-secondary)'}}>
                Enter the application code given when you submitted your registration form.
              </p>
            </div>

            <form onSubmit={handleTrackStatus} className="flex flex-col sm:flex-row gap-2.5">
              <input
                type="text"
                value={trackCode}
                onChange={(e) => setTrackCode(e.target.value.toUpperCase())}
                placeholder="e.g., APP-2026-0001"
                className="bb-input flex-1 text-[16px] font-mono uppercase placeholder:normal-case placeholder:font-sans placeholder:italic placeholder:text-[var(--text-muted)]"
              />
              <button
                type="submit"
                disabled={trackBusy}
                className="min-h-[44px] px-5 rounded-xl text-sm font-semibold text-white inline-flex items-center justify-center gap-2 shrink-0 disabled:opacity-60"
                style={{backgroundColor: '#0B2545'}}
              >
                {trackBusy ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Search className="w-4 h-4" />
                )}
                <span>Check Status</span>
              </button>
            </form>

            {trackError && (
              <div
                className="p-3 rounded-xl border text-xs sm:text-sm flex items-center gap-2"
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

            {trackStatus && !trackStatus.found && (
              <div
                className="p-5 rounded-2xl border text-center space-y-1.5"
                style={{
                  backgroundColor: 'var(--surface-elevated)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <p className="text-sm font-semibold">No matching application found.</p>
                <p className="text-xs" style={{color: 'var(--text-muted)'}}>
                  Double-check the application code format (e.g., APP-2026-0001).
                </p>
              </div>
            )}

            {trackStatus && trackStatus.found && trackStatus.decisionStatus === 'PENDING_APPROVAL' && (
              <div
                className="p-5 rounded-2xl border space-y-2"
                style={{
                  backgroundColor: 'var(--status-warning-bg)',
                  borderColor: 'var(--status-warning-border)',
                  color: 'var(--status-warning-text)',
                }}
              >
                <div className="flex items-center gap-2 font-bold text-sm sm:text-base">
                  <Clock className="w-5 h-5 shrink-0" />
                  <span>Pending Admin Review</span>
                </div>
                <p className="text-xs sm:text-sm">
                  Application <strong>{trackStatus.applicationCode}</strong> ({trackStatus.studentType}) has been received and is awaiting payment receipt verification.
                </p>
              </div>
            )}

            {trackStatus && trackStatus.found && trackStatus.decisionStatus === 'APPROVED' && (
              <div
                className="p-5 rounded-2xl border space-y-3"
                style={{
                  backgroundColor: 'var(--status-success-bg)',
                  borderColor: 'var(--status-success-border)',
                  color: 'var(--status-success-text)',
                }}
              >
                <div className="flex items-center gap-2 font-bold text-sm sm:text-base">
                  <CheckCircle2 className="w-5 h-5 shrink-0" />
                  <span>Approved &amp; Enrolled</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-sm">
                  <div>
                    <span className="text-xs opacity-80 block">Official Enrollment ID</span>
                    <strong className="font-mono text-base">
                      {trackStatus.assignedEnrollmentId || '—'}
                    </strong>
                  </div>
                  <div>
                    <span className="text-xs opacity-80 block">Assigned Class</span>
                    <strong>
                      {trackStatus.assignedGrade
                        ? `Grade ${trackStatus.assignedGrade}${trackStatus.assignedSection ? `-${trackStatus.assignedSection}` : ''}`
                        : '—'}
                    </strong>
                  </div>
                </div>
                {trackStatus.decidedAt && (
                  <p className="text-xs opacity-80">
                    Approved on {new Date(trackStatus.decidedAt).toLocaleString()}
                  </p>
                )}
                {trackStatus.adminFeedback && (
                  <div className="p-3 rounded-xl bg-white/70 border border-emerald-300/60 text-xs sm:text-sm text-emerald-950">
                    <span className="font-semibold block mb-0.5">School Note</span>
                    {trackStatus.adminFeedback}
                  </div>
                )}
              </div>
            )}

            {trackStatus && trackStatus.found && trackStatus.decisionStatus === 'REJECTED' && (
              <div
                className="p-5 rounded-2xl border space-y-3"
                style={{
                  backgroundColor: 'var(--status-danger-bg)',
                  borderColor: 'var(--status-danger-border)',
                  color: 'var(--status-danger-text)',
                }}
              >
                <div className="flex items-center gap-2 font-bold text-sm sm:text-base">
                  <XCircle className="w-5 h-5 shrink-0" />
                  <span>Application Not Approved</span>
                </div>
                <p className="text-xs sm:text-sm">
                  Application <strong>{trackStatus.applicationCode}</strong> ({trackStatus.studentType}) was not approved.
                </p>
                {trackStatus.decidedAt && (
                  <p className="text-xs opacity-80">
                    Reviewed on {new Date(trackStatus.decidedAt).toLocaleString()}
                  </p>
                )}
                {trackStatus.adminFeedback && (
                  <div className="p-3 rounded-xl bg-white/75 border border-red-300/60 text-xs sm:text-sm text-red-950">
                    <span className="font-semibold block mb-0.5">Reason / Note from School</span>
                    {trackStatus.adminFeedback}
                  </div>
                )}
              </div>
            )}
          </section>
        )}
      </main>

      <footer className="py-4 px-4 text-center text-[11px]" style={{color: 'var(--text-muted)'}}>
        © Biftu Bari Secondary School • Kore Woreda
      </footer>
    </div>
  );
};
