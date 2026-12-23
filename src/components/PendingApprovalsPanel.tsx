import React, {useCallback, useEffect, useRef, useState} from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Eye,
  FileImage,
  FileText,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react';
import {useSchool} from '../context/SchoolContext';
import {
  bulkAutoMatchAllCbeSms,
  checkCbePaymentSms,
  readReceiptWithAi,
  type CbeCheckResult,
  type ReceiptAiHint,
} from '../services/adminToolsService';
import {
  decideAdminEnrollment,
  fetchAdminEnrollments,
  fetchPrivateEnrollmentMediaBlob,
} from '../services/onlineEnrollmentService';
import type {OnlineEnrollmentApplication, StudentRecord} from '../types/school';
import {ForwardedCbeSmsCard} from './ForwardedCbeSmsCard';

function formatEtb(amount: number): string {
  const safe = Number.isFinite(amount) && amount >= 0 ? amount : 0;
  return `${safe.toLocaleString(undefined, {
    minimumFractionDigits: safe % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })} ETB`;
}

export const PendingApprovalsPanel: React.FC = () => {
  const {
    settings,
    session,
    visibleFolders,
    isAdmin,
    applyApprovedStudentFromCloud,
    applyEnrollmentSummary,
    refreshPendingEnrollmentSummary,
    showToast,
  } = useSchool();

  const [applications, setApplications] = useState<OnlineEnrollmentApplication[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyCode, setBusyCode] = useState<string | null>(null);
  const inFlightCodesRef = useRef<Set<string>>(new Set());
  const [targetFolderMap, setTargetFolderMap] = useState<Record<string, string>>({});
  const [feedbackMap, setFeedbackMap] = useState<Record<string, string>>({});
  const [showDecided, setShowDecided] = useState(false);

  // CBE SMS verification & Receipt AI advisory state (never auto-approves)
  const [smsCheckMap, setSmsCheckMap] = useState<Record<string, CbeCheckResult>>({});
  const [manualRefMap, setManualRefMap] = useState<Record<string, string>>({});
  const [smsBusyCode, setSmsBusyCode] = useState<string | null>(null);
  const [autoMatchAllBusy, setAutoMatchAllBusy] = useState(false);
  const autoMatchAllRef = useRef(false);
  const [aiReadMap, setAiReadMap] = useState<Record<string, {ok: boolean; hint?: ReceiptAiHint; error?: string}>>({});
  const [aiBusyCode, setAiBusyCode] = useState<string | null>(null);

  // Authenticated receipt/transcript modal preview (ephemeral blob URL revoked on close/unmount)
  const [previewModal, setPreviewModal] = useState<{
    applicationCode: string;
    label: string;
    url: string | null;
    isPdf?: boolean;
    loading: boolean;
    error: string;
  } | null>(null);
  const previewUrlRef = useRef<string | null>(null);

  const revokePreviewUrl = () => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
  };

  useEffect(() => {
    return () => revokePreviewUrl();
  }, []);

  const loadApplications = useCallback(async () => {
    if (!isAdmin) return;
    setLoading(true);
    setError('');
    const res = await fetchAdminEnrollments(settings.cloudSync, settings.deviceId);
    setLoading(false);
    if (!res.ok) {
      setError(res.error || 'Could not load online applications.');
      return;
    }
    if (res.summary) {
      applyEnrollmentSummary(res.summary);
    }
    const list = res.applications || [];
    setApplications(list);

    setTargetFolderMap((prev) => {
      const next = {...prev};
      for (const app of list) {
        if (!next[app.applicationCode] && app.decisionStatus === 'PENDING_APPROVAL') {
          const preferred = visibleFolders.find(
            (f) =>
              f.grade === app.applicant.grade &&
              f.section.toUpperCase() === (app.applicant.section || 'A').toUpperCase(),
          );
          const sameGrade = visibleFolders.find((f) => f.grade === app.applicant.grade);
          next[app.applicationCode] =
            preferred?.id || sameGrade?.id || visibleFolders[0]?.id || 'G9-A';
        }
      }
      return next;
    });
  }, [applyEnrollmentSummary, isAdmin, settings.cloudSync, settings.deviceId, visibleFolders]);

  useEffect(() => {
    void loadApplications();
  }, [loadApplications]);

  const handleOpenMedia = async (
    app: OnlineEnrollmentApplication,
    key: string,
    title: string,
  ) => {
    revokePreviewUrl();
    setPreviewModal({
      applicationCode: app.applicationCode,
      label: `${title} — ${app.applicationCode}`,
      url: null,
      loading: true,
      error: '',
    });
    const res = await fetchPrivateEnrollmentMediaBlob(
      settings.cloudSync,
      settings.deviceId,
      key,
    );
    if (!res.ok || !res.blob) {
      setPreviewModal({
        applicationCode: app.applicationCode,
        label: `${title} — ${app.applicationCode}`,
        url: null,
        loading: false,
        error: res.error || `Could not load ${title.toLowerCase()}.`,
      });
      return;
    }
    const blobUrl = URL.createObjectURL(res.blob);
    previewUrlRef.current = blobUrl;
    setPreviewModal({
      applicationCode: app.applicationCode,
      label: `${title} — ${app.applicationCode}`,
      url: blobUrl,
      isPdf: res.blob.type === 'application/pdf',
      loading: false,
      error: '',
    });
  };

  const handleOpenReceipt = (app: OnlineEnrollmentApplication) =>
    handleOpenMedia(app, app.receiptKey, 'Payment Receipt');

  const handleOpenTranscript = (app: OnlineEnrollmentApplication) => {
    if (!app.transcriptKey) return;
    void handleOpenMedia(app, app.transcriptKey, 'Previous Transcript');
  };

  const handleOpenMinistryCard = (app: OnlineEnrollmentApplication) => {
    if (!app.ministryCardKey) return;
    void handleOpenMedia(app, app.ministryCardKey, 'Grade 8 Ministry Card');
  };

  const handleOpenPortrait = (app: OnlineEnrollmentApplication) => {
    if (!app.portraitKey) return;
    void handleOpenMedia(app, app.portraitKey, 'Student Portrait');
  };

  const handleCheckCbeSms = async (app: OnlineEnrollmentApplication) => {
    const ref = (
      manualRefMap[app.applicationCode] ??
      app.paymentTxRef ??
      app.applicant.paymentReference ??
      ''
    )
      .trim()
      .toUpperCase();
    if (!ref) {
      showToast('Enter a transaction reference first to check CBE SMS.');
      return;
    }
    setSmsBusyCode(app.applicationCode);
    try {
      const res = await checkCbePaymentSms(settings.cloudSync, settings.deviceId, {
        ref,
        expected: app.expectedFeeEtb,
        appCode: app.applicationCode,
      });
      setSmsCheckMap((prev) => ({...prev, [app.applicationCode]: res}));
    } finally {
      setSmsBusyCode(null);
    }
  };

  const handleReadReceiptAi = async (app: OnlineEnrollmentApplication) => {
    setAiBusyCode(app.applicationCode);
    try {
      const res = await readReceiptWithAi(
        settings.cloudSync,
        settings.deviceId,
        app.applicationCode,
      );
      setAiReadMap((prev) => ({...prev, [app.applicationCode]: res}));
      if (res.ok && res.hint?.txRef) {
        const extractedRef = res.hint.txRef.trim().toUpperCase();
        setManualRefMap((prev) => ({...prev, [app.applicationCode]: extractedRef}));
        const smsRes = await checkCbePaymentSms(settings.cloudSync, settings.deviceId, {
          ref: extractedRef,
          expected: app.expectedFeeEtb,
          appCode: app.applicationCode,
        });
        setSmsCheckMap((prev) => ({...prev, [app.applicationCode]: smsRes}));
      }
    } finally {
      setAiBusyCode(null);
    }
  };

  const handleBulkAutoMatchCbeSms = async () => {
    if (!isAdmin || autoMatchAllRef.current) return;
    const queue = applications.filter((a) => a.decisionStatus === 'PENDING_APPROVAL');
    if (queue.length === 0) return;
    autoMatchAllRef.current = true;
    setAutoMatchAllBusy(true);
    try {
      const payload = queue.map((app) => ({
        applicationCode: app.applicationCode,
        expectedFeeEtb: app.expectedFeeEtb,
        paymentTxRef:
          manualRefMap[app.applicationCode] ??
          app.paymentTxRef ??
          app.applicant.paymentReference ??
          null,
        applicantPaymentTxRef: app.applicant.paymentReference,
      }));
      const res = await bulkAutoMatchAllCbeSms(
        settings.cloudSync,
        settings.deviceId,
        payload,
        session?.sessionEpoch,
      );
      if (!res.ok) {
        showToast(res.error || 'Could not auto-match CBE SMS alerts.');
        return;
      }
      setSmsCheckMap((prev) => ({...prev, ...res.results}));
      showToast(
        `Matched ${res.matchedCount} of ${queue.length} pending application(s)${
          res.mismatchCount > 0 ? ` • ${res.mismatchCount} conflict/mismatch` : ''
        }`,
      );
    } finally {
      autoMatchAllRef.current = false;
      setAutoMatchAllBusy(false);
    }
  };

  const handleClosePreview = () => {
    revokePreviewUrl();
    setPreviewModal(null);
  };

  const [duplicateConflict, setDuplicateConflict] = useState<{
    app: OnlineEnrollmentApplication;
    existingId: string;
    existingName: string;
    reason: string;
  } | null>(null);

  const handleApprove = async (
    app: OnlineEnrollmentApplication,
    opts?: {mergeIntoEnrollmentId?: string; allowSeparate?: boolean},
  ) => {
    if (!isAdmin) return;
    if (inFlightCodesRef.current.has(app.applicationCode)) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      showToast('Internet connection is required to approve online applications.');
      return;
    }
    const chosenFolderId = targetFolderMap[app.applicationCode] || visibleFolders[0]?.id || 'G9-A';
    const folder = visibleFolders.find((f) => f.id === chosenFolderId);
    const assignedGrade = folder?.grade ?? app.applicant.grade;
    const assignedSection = folder?.section ?? (app.applicant.section || 'A');
    const adminFeedback = (feedbackMap[app.applicationCode] || '').trim();
    const linkedEnrId = (
      app.enrollmentNumber ||
      app.applicant.enrollmentNumber ||
      ''
    )
      .trim()
      .toUpperCase();

    inFlightCodesRef.current.add(app.applicationCode);
    setBusyCode(app.applicationCode);
    try {
      const decisionRes = await decideAdminEnrollment(settings.cloudSync, settings.deviceId, {
        applicationCode: app.applicationCode,
        decision: 'APPROVED',
        adminFeedback,
        folderId: folder?.id || chosenFolderId,
        assignedGrade,
        assignedSection,
        ...(linkedEnrId ? {assignedEnrollmentId: linkedEnrId} : {}),
        ...(opts?.mergeIntoEnrollmentId ? {mergeIntoEnrollmentId: opts.mergeIntoEnrollmentId} : {}),
        ...(opts?.allowSeparate ? {allowSeparate: true} : {}),
      });

      if (!decisionRes.ok) {
        if (decisionRes.duplicateCode === 'DUPLICATE_STUDENT_FOUND' && decisionRes.existingStudent) {
          setDuplicateConflict({
            app,
            existingId: decisionRes.existingStudent.id,
            existingName: decisionRes.existingStudent.fullName,
            reason: decisionRes.error || 'Matching active student record found.',
          });
          return;
        }
        showToast(decisionRes.error || 'Approval failed on server; please retry.');
        return;
      }
      setDuplicateConflict(null);

      if (decisionRes.student) {
        applyApprovedStudentFromCloud(decisionRes.student as unknown as StudentRecord);
      }

      if (decisionRes.summary) {
        applyEnrollmentSummary(decisionRes.summary);
      } else {
        void refreshPendingEnrollmentSummary();
      }

      const assignedId =
        (typeof decisionRes.student?.id === 'string' && decisionRes.student.id) ||
        linkedEnrId;
      const nowIso = decisionRes.decidedAt || new Date().toISOString();

      setApplications((prev) =>
        prev.map((item) =>
          item.applicationCode === app.applicationCode
            ? {
                ...item,
                decisionStatus: 'APPROVED',
                adminFeedback,
                assignedEnrollmentId: assignedId,
                assignedGrade,
                assignedSection,
                decidedAt: nowIso,
              }
            : item,
        ),
      );

      showToast(
        `Approved ${app.applicant.fullName}${assignedId ? ` as ${assignedId}` : ''} (Grade ${assignedGrade}-${assignedSection})${
          decisionRes.portalCredentialProvisioned ? ' • Portal login activated' : ''
        }`,
      );
    } finally {
      inFlightCodesRef.current.delete(app.applicationCode);
      setBusyCode(null);
    }
  };

  const handleReject = async (app: OnlineEnrollmentApplication) => {
    if (!isAdmin) return;
    if (inFlightCodesRef.current.has(app.applicationCode)) return;
    const adminFeedback = (feedbackMap[app.applicationCode] || '').trim();
    inFlightCodesRef.current.add(app.applicationCode);
    setBusyCode(app.applicationCode);
    try {
      const decisionRes = await decideAdminEnrollment(settings.cloudSync, settings.deviceId, {
        applicationCode: app.applicationCode,
        decision: 'REJECTED',
        adminFeedback,
      });
      if (!decisionRes.ok) {
        showToast(decisionRes.error || 'Could not reject application.');
        return;
      }
      if (decisionRes.summary) {
        applyEnrollmentSummary(decisionRes.summary);
      } else {
        void refreshPendingEnrollmentSummary();
      }
      const nowIso = decisionRes.decidedAt || new Date().toISOString();
      setApplications((prev) =>
        prev.map((item) =>
          item.applicationCode === app.applicationCode
            ? {
                ...item,
                decisionStatus: 'REJECTED',
                adminFeedback,
                decidedAt: nowIso,
              }
            : item,
        ),
      );
      showToast(`Application ${app.applicationCode} marked as rejected.`);
    } finally {
      inFlightCodesRef.current.delete(app.applicationCode);
      setBusyCode(null);
    }
  };

  if (!isAdmin) return null;

  const pendingApps = applications.filter((a) => a.decisionStatus === 'PENDING_APPROVAL');
  const decidedApps = applications.filter((a) => a.decisionStatus !== 'PENDING_APPROVAL');

  return (
    <div className="space-y-4">
      <div className="bb-card rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
        <div>
          <h2 className="text-base font-bold" style={{color: 'var(--brand-primary)'}}>
            Pending Online Approvals ({pendingApps.length})
          </h2>
          <p className="text-xs" style={{color: 'var(--text-secondary)'}}>
            Verify payment receipts privately before promoting applicants into official student records.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {pendingApps.length > 0 && (
            <button
              type="button"
              onClick={() => void handleBulkAutoMatchCbeSms()}
              disabled={autoMatchAllBusy || loading}
              className="bb-btn-primary min-h-[44px] px-4 text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
            >
              {autoMatchAllBusy ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <ShieldCheck className="w-4 h-4" />
              )}
              <span>Auto-Match All CBE SMS</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadApplications()}
            disabled={loading}
            className="bb-btn-secondary min-h-[44px] px-4 text-xs font-semibold inline-flex items-center justify-center gap-1.5 shrink-0"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh Queue</span>
          </button>
        </div>
      </div>

      {error && (
        <div
          className="p-4 rounded-2xl border text-xs sm:text-sm flex items-center gap-2"
          style={{
            backgroundColor: 'var(--status-danger-bg)',
            borderColor: 'var(--status-danger-border)',
            color: 'var(--status-danger-text)',
          }}
        >
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div className="bb-card rounded-2xl p-8 text-center space-y-2">
          <Loader2 className="w-6 h-6 animate-spin mx-auto" style={{color: 'var(--brand-primary)'}} />
          <p className="text-sm" style={{color: 'var(--text-muted)'}}>
            Loading pending online applications...
          </p>
        </div>
      ) : pendingApps.length === 0 ? (
        <div className="bb-card rounded-2xl p-8 text-center space-y-2">
          <CheckCircle2 className="w-8 h-8 mx-auto text-emerald-600" />
          <p className="text-sm font-bold">All caught up</p>
          <p className="text-xs" style={{color: 'var(--text-muted)'}}>
            There are no online enrollment applications waiting for Admin review right now.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {pendingApps.map((app) => {
            const busy = busyCode === app.applicationCode;
            const smsMatched = smsCheckMap[app.applicationCode]?.status === 'CBE SMS MATCHED';
            return (
              <div
                key={app.applicationCode}
                className={`bb-card rounded-2xl p-4 sm:p-5 border space-y-4 ${
                  smsMatched ? 'bg-emerald-50/40 dark:bg-emerald-950/20' : ''
                }`}
                style={{
                  borderColor: smsMatched ? 'var(--status-success-border)' : 'var(--border-strong)',
                }}
              >
                {/* Header */}
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-bold" style={{color: 'var(--brand-primary)'}}>
                        {app.applicant.fullName}
                      </h3>
                      <span
                        className="px-2 py-0.5 rounded-md text-[11px] font-bold"
                        style={{
                          backgroundColor:
                            app.studentType === 'New'
                              ? 'rgba(11, 37, 69, 0.1)'
                              : app.studentType === 'Promoted'
                                ? 'var(--status-success-bg)'
                                : 'var(--status-warning-bg)',
                          color:
                            app.studentType === 'New'
                              ? '#0B2545'
                              : app.studentType === 'Promoted'
                                ? 'var(--status-success-text)'
                                : 'var(--status-warning-text)',
                        }}
                      >
                        {app.studentType === 'New'
                          ? app.newAdmissionSubtype === 'GRADE_9' ||
                            app.applicant.newAdmissionSubtype === 'GRADE_9'
                            ? 'New · Grade 9'
                            : app.newAdmissionSubtype === 'TRANSFERRED' ||
                                app.applicant.newAdmissionSubtype === 'TRANSFERRED'
                              ? 'New · Transferred'
                              : 'New'
                          : app.studentType}
                      </span>
                      {smsMatched && (
                        <span
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold"
                          style={{
                            backgroundColor: 'var(--status-success-bg)',
                            color: 'var(--status-success-text)',
                          }}
                        >
                          <CheckCircle2 className="w-3 h-3" />
                          CBE SMS MATCHED
                        </span>
                      )}
                      {app.hasPortalCredential && (
                        <span
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold"
                          style={{
                            backgroundColor: 'var(--brand-soft)',
                            color: 'var(--brand-primary)',
                          }}
                        >
                          <ShieldCheck className="w-3 h-3" />
                          Password Set
                        </span>
                      )}
                    </div>
                    <p className="text-xs font-mono" style={{color: 'var(--text-muted)'}}>
                      {app.applicationCode}
                      {(app.enrollmentNumber || app.applicant.enrollmentNumber) && (
                        <> · Existing ID: <strong>{app.enrollmentNumber || app.applicant.enrollmentNumber}</strong></>
                      )}
                      {' '}· Submitted {new Date(app.submittedAt).toLocaleString()}
                    </p>
                  </div>

                  <div className="text-right shrink-0">
                    <div className="text-[11px]" style={{color: 'var(--text-muted)'}}>
                      Expected Fee
                    </div>
                    <div className="text-sm font-extrabold tabular-data" style={{color: '#0B2545'}}>
                      {formatEtb(app.expectedFeeEtb)}
                    </div>
                  </div>
                </div>

                {/* Details Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                  <div>
                    <span className="block text-[11px]" style={{color: 'var(--text-muted)'}}>
                      Gender / DOB
                    </span>
                    <span className="font-semibold">
                      {app.applicant.gender} · {app.applicant.dateOfBirth}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[11px]" style={{color: 'var(--text-muted)'}}>
                      Requested Class
                    </span>
                    <span className="font-semibold">
                      Grade {app.applicant.grade}-{app.applicant.section}
                      {app.applicant.grade >= 11 ? ` (${app.applicant.stream})` : ''}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[11px]" style={{color: 'var(--text-muted)'}}>
                      Phone
                    </span>
                    <span className="font-semibold">{app.applicant.phone || '—'}</span>
                  </div>
                  <div>
                    <span className="block text-[11px]" style={{color: 'var(--text-muted)'}}>
                      Payment Ref
                    </span>
                    <span className="font-mono font-semibold">
                      {app.paymentTxRef || app.applicant.paymentReference || '—'}
                    </span>
                  </div>
                  {(app.applicant.emergencyContactName || app.applicant.guardianName) && (
                    <div>
                      <span className="block text-[11px]" style={{color: 'var(--text-muted)'}}>
                        Emergency Contact Name
                      </span>
                      <span className="font-semibold">
                        {app.applicant.emergencyContactName || app.applicant.guardianName}
                      </span>
                    </div>
                  )}
                  {(app.applicant.emergencyContactNumber || app.applicant.emergencyPhone) && (
                    <div>
                      <span className="block text-[11px]" style={{color: 'var(--text-muted)'}}>
                        Emergency Contact Number
                      </span>
                      <span className="font-semibold tabular-data">
                        {app.applicant.emergencyContactNumber || app.applicant.emergencyPhone}
                      </span>
                    </div>
                  )}
                  {app.applicant.motherName && (
                    <div>
                      <span className="block text-[11px]" style={{color: 'var(--text-muted)'}}>
                        Mother
                      </span>
                      <span className="font-semibold">{app.applicant.motherName}</span>
                    </div>
                  )}
                  {app.applicant.previousSchool && (
                    <div>
                      <span className="block text-[11px]" style={{color: 'var(--text-muted)'}}>
                        Previous School
                      </span>
                      <span className="font-semibold">{app.applicant.previousSchool}</span>
                    </div>
                  )}
                  {(app.applicant.grade8AdmissionCode || app.applicant.oebStuCode) && (
                    <>
                      {app.applicant.grade8AdmissionCode && (
                        <div>
                          <span className="block text-[11px]" style={{color: 'var(--text-muted)'}}>
                            Grade 8 Admission Code
                          </span>
                          <span className="font-mono font-bold tabular-data">
                            {app.applicant.grade8AdmissionCode}
                          </span>
                        </div>
                      )}
                      {app.applicant.oebStuCode && (
                        <div>
                          <span className="block text-[11px]" style={{color: 'var(--text-muted)'}}>
                            OEB Student ID (STU)
                          </span>
                          <span className="font-mono font-bold tabular-data">
                            {app.applicant.oebStuCode}
                          </span>
                        </div>
                      )}
                    </>
                  )}
                  {app.applicant.address && (
                    <div>
                      <span className="block text-[11px]" style={{color: 'var(--text-muted)'}}>
                        Address
                      </span>
                      <span className="font-semibold">{app.applicant.address}</span>
                    </div>
                  )}
                </div>

                {/* Advisory CBE SMS & Receipt AI Verification Readouts (never auto-approves) */}
                {(smsCheckMap[app.applicationCode] || aiReadMap[app.applicationCode]) && (
                  <div className="space-y-2 text-xs">
                    {smsCheckMap[app.applicationCode] && (() => {
                      const sms = smsCheckMap[app.applicationCode];
                      return (
                        <div
                          className="rounded-xl p-2.5 border flex flex-wrap items-center justify-between gap-2"
                          style={
                            sms.status === 'CBE SMS MATCHED'
                              ? {
                                  backgroundColor: 'var(--status-success-bg)',
                                  borderColor: 'var(--status-success-border)',
                                  color: 'var(--status-success-text)',
                                }
                              : sms.status === 'AMOUNT MISMATCH' ||
                                  sms.status === 'ALREADY USED'
                                ? {
                                    backgroundColor: 'var(--status-danger-bg)',
                                    borderColor: 'var(--status-danger-border)',
                                    color: 'var(--status-danger-text)',
                                  }
                                : {
                                    backgroundColor: 'var(--status-warning-bg)',
                                    borderColor: 'var(--status-warning-border)',
                                    color: 'var(--status-warning-text)',
                                  }
                          }
                        >
                          <span className="font-bold">
                            {sms.status || 'CHECK FAILED'}
                          </span>
                          <span className="opacity-90">
                            {sms.ok
                              ? sms.amountEtb != null
                                ? `Paid: ${formatEtb(sms.amountEtb)}${sms.matchedApplicationCode ? ` • Used by ${sms.matchedApplicationCode}` : ''}`
                                : `Ref: ${sms.txRef || '—'}`
                              : sms.error || 'Could not check CBE SMS.'}
                          </span>
                        </div>
                      );
                    })()}
                    {aiReadMap[app.applicationCode] && (() => {
                      const ai = aiReadMap[app.applicationCode];
                      return (
                        <div
                          className="rounded-xl p-2.5 border space-y-1"
                          style={{
                            backgroundColor: 'var(--surface-elevated)',
                            borderColor: ai.hint?.flag === 'NON_SCHOOL_ACCOUNT'
                              ? 'var(--status-danger-border)'
                              : 'var(--border-subtle)',
                          }}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 font-bold">
                            <span className="inline-flex items-center gap-1" style={{color: 'var(--brand-primary)'}}>
                              <Sparkles className="w-3.5 h-3.5" />
                              Screenshot hint — verify in CBE or SMS
                            </span>
                            {ai.hint?.flag === 'NON_SCHOOL_ACCOUNT' && (
                              <span className="px-2 py-0.5 rounded bg-red-100 text-red-700 font-extrabold text-[10px]">
                                NON_SCHOOL_ACCOUNT
                              </span>
                            )}
                          </div>
                          {ai.ok && ai.hint ? (
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                              <div>
                                <span className="block opacity-70">Ref</span>
                                <span className="font-mono font-semibold">
                                  {ai.hint.txRef || '—'}
                                </span>
                              </div>
                              <div>
                                <span className="block opacity-70">Amount</span>
                                <span className="font-semibold">
                                  {ai.hint.amountEtb != null
                                    ? formatEtb(Number(ai.hint.amountEtb))
                                    : '—'}
                                </span>
                              </div>
                              <div>
                                <span className="block opacity-70">Account Digits</span>
                                <span className="font-semibold">
                                  {ai.hint.destinationDigits || '—'}
                                  {ai.hint.matchesSchoolAccount ? ' ✓' : ''}
                                </span>
                              </div>
                              <div>
                                <span className="block opacity-70">Date</span>
                                <span className="font-semibold">
                                  {ai.hint.paidAt || '—'}
                                </span>
                              </div>
                            </div>
                          ) : (
                            <p className="text-[11px] text-red-700">
                              {ai.error || 'AI could not read this receipt.'}
                            </p>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                )}

                {/* Controls */}
                <div
                  className="pt-3 border-t grid grid-cols-1 sm:grid-cols-2 gap-3"
                  style={{borderColor: 'var(--border-subtle)'}}
                >
                  <div>
                    <label className="block text-xs font-semibold mb-1">
                      Assign Target Grade &amp; Section
                    </label>
                    <select
                      value={targetFolderMap[app.applicationCode] || visibleFolders[0]?.id || ''}
                      onChange={(e) =>
                        setTargetFolderMap((prev) => ({
                          ...prev,
                          [app.applicationCode]: e.target.value,
                        }))
                      }
                      className="bb-input w-full text-[16px]"
                    >
                      {visibleFolders.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">
                      Feedback Note for Applicant (optional)
                    </label>
                    <input
                      type="text"
                      value={feedbackMap[app.applicationCode] || ''}
                      onChange={(e) =>
                        setFeedbackMap((prev) => ({
                          ...prev,
                          [app.applicationCode]: e.target.value,
                        }))
                      }
                      placeholder="e.g., Receipt verified, report Monday 8 AM"
                      className="bb-input w-full text-[16px] placeholder:italic placeholder:text-[var(--text-muted)]"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold mb-1">
                      Transaction Reference Cross-Check (manual or from Read Receipt)
                    </label>
                    <div className="flex flex-wrap sm:flex-nowrap gap-2">
                      <input
                        type="text"
                        value={
                          manualRefMap[app.applicationCode] ??
                          app.paymentTxRef ??
                          app.applicant.paymentReference ??
                          ''
                        }
                        onChange={(e) =>
                          setManualRefMap((prev) => ({
                            ...prev,
                            [app.applicationCode]: e.target.value.toUpperCase(),
                          }))
                        }
                        placeholder="e.g., FT25312ABCDE"
                        className="bb-input flex-1 min-w-[160px] text-[16px] font-mono uppercase placeholder:normal-case placeholder:italic placeholder:text-[var(--text-muted)]"
                      />
                      <button
                        type="button"
                        disabled={smsBusyCode === app.applicationCode}
                        onClick={() => void handleCheckCbeSms(app)}
                        className="bb-btn-secondary min-h-[44px] px-4 text-xs font-semibold inline-flex items-center justify-center gap-1.5 shrink-0 disabled:opacity-60"
                      >
                        {smsBusyCode === app.applicationCode ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <ShieldCheck className="w-4 h-4" />
                        )}
                        <span>Check CBE SMS</span>
                      </button>
                    </div>
                  </div>
                </div>

                {/* Action Row */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleOpenReceipt(app)}
                      className="bb-btn-secondary min-h-[44px] px-3 text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <Eye className="w-4 h-4" />
                      <span>View Receipt</span>
                    </button>
                    {app.portraitKey && (
                      <button
                        type="button"
                        onClick={() => handleOpenPortrait(app)}
                        className="bb-btn-secondary min-h-[44px] px-3 text-xs font-semibold inline-flex items-center gap-1.5"
                      >
                        <FileImage className="w-4 h-4" />
                        <span>View Portrait</span>
                      </button>
                    )}
                    {app.ministryCardKey && (
                      <button
                        type="button"
                        onClick={() => handleOpenMinistryCard(app)}
                        className="bb-btn-secondary min-h-[44px] px-3 text-xs font-semibold inline-flex items-center gap-1.5"
                      >
                        <FileText className="w-4 h-4" />
                        <span>View Ministry Card</span>
                      </button>
                    )}
                    {app.transcriptKey && (
                      <button
                        type="button"
                        onClick={() => handleOpenTranscript(app)}
                        className="bb-btn-secondary min-h-[44px] px-3 text-xs font-semibold inline-flex items-center gap-1.5"
                      >
                        <FileText className="w-4 h-4" />
                        <span>View Transcript</span>
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={aiBusyCode === app.applicationCode}
                      onClick={() => void handleReadReceiptAi(app)}
                      className="bb-btn-secondary min-h-[44px] px-3 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-60"
                    >
                      {aiBusyCode === app.applicationCode ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Sparkles className="w-4 h-4" />
                      )}
                      <span>Read Receipt</span>
                    </button>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleReject(app)}
                      className="min-h-[44px] px-4 rounded-xl text-xs font-bold border inline-flex items-center gap-1.5 disabled:opacity-60"
                      style={{
                        backgroundColor: 'var(--status-danger-bg)',
                        borderColor: 'var(--status-danger-border)',
                        color: 'var(--status-danger-text)',
                      }}
                    >
                      {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <XCircle className="w-4 h-4" />}
                      <span>Reject</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleApprove(app)}
                      className="min-h-[44px] px-4 rounded-xl text-xs font-bold text-white inline-flex items-center gap-1.5 disabled:opacity-60"
                      style={{backgroundColor: '#0B2545'}}
                    >
                      {busy ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <CheckCircle2 className="w-4 h-4" />
                      )}
                      <span>
                        {app.studentType === 'New' ? 'Approve & Enroll' : 'Approve & Update Student'}
                      </span>
                    </button>
                  </div>
                </div>
                {duplicateConflict?.app.applicationCode === app.applicationCode && (
                  <div
                    role="alert"
                    className="rounded-xl p-3.5 border space-y-2.5 text-xs"
                    style={{
                      backgroundColor: 'var(--status-warning-bg)',
                      borderColor: 'var(--status-warning-border)',
                      color: 'var(--status-warning-text)',
                    }}
                  >
                    <p className="font-bold">
                      Possible duplicate active student: {duplicateConflict.existingName} ({duplicateConflict.existingId})
                    </p>
                    <p className="opacity-90">{duplicateConflict.reason}</p>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void handleApprove(app, {
                            mergeIntoEnrollmentId: duplicateConflict.existingId,
                          })
                        }
                        className="min-h-[40px] px-3 rounded-lg bg-[#0B2545] text-white font-semibold"
                      >
                        Merge into {duplicateConflict.existingId}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleApprove(app, {allowSeparate: true})}
                        className="min-h-[40px] px-3 rounded-lg border border-current font-semibold bg-white/70"
                      >
                        Create Separate Record
                      </button>
                      <button
                        type="button"
                        onClick={() => setDuplicateConflict(null)}
                        className="min-h-[40px] px-3 rounded-lg font-semibold"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Collapsible Recent Decisions & Forwarded CBE SMS Alerts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
        {decidedApps.length > 0 && (
          <div className="bb-card rounded-2xl overflow-hidden border" style={{borderColor: 'var(--border-subtle)'}}>
            <button
              type="button"
              onClick={() => setShowDecided((prev) => !prev)}
              className="w-full min-h-[48px] px-4 py-3 flex items-center justify-between text-left hover:bg-[var(--brand-soft)]/40 transition-colors"
            >
              <span className="text-sm font-bold flex items-center gap-2" style={{color: 'var(--brand-primary)'}}>
                <Clock className="w-4 h-4" />
                Recent Decisions ({decidedApps.length})
              </span>
              <span className="text-xs font-semibold" style={{color: 'var(--text-muted)'}}>
                {showDecided ? 'Hide' : 'Show'}
              </span>
            </button>
            {showDecided && (
              <div className="divide-y border-t" style={{borderColor: 'var(--border-subtle)'}}>
                {decidedApps.map((item) => (
                  <div key={item.applicationCode} className="p-3.5 sm:px-4 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="space-y-0.5">
                      <div className="font-bold">
                        {item.applicant.fullName}{' '}
                        <span className="font-mono font-normal" style={{color: 'var(--text-muted)'}}>
                          ({item.applicationCode})
                        </span>
                      </div>
                      {item.adminFeedback && (
                        <div style={{color: 'var(--text-secondary)'}}>Note: {item.adminFeedback}</div>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <span
                        className="px-2 py-0.5 rounded-md font-bold"
                        style={
                          item.decisionStatus === 'APPROVED'
                            ? {
                                backgroundColor: 'var(--status-success-bg)',
                                color: 'var(--status-success-text)',
                              }
                            : {
                                backgroundColor: 'var(--status-danger-bg)',
                                color: 'var(--status-danger-text)',
                              }
                        }
                      >
                        {item.decisionStatus === 'APPROVED'
                          ? `Approved${item.assignedEnrollmentId ? ` • ${item.assignedEnrollmentId}` : ''}`
                          : 'Rejected'}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleOpenReceipt(item)}
                        className="min-h-[36px] px-2.5 rounded-lg border inline-flex items-center gap-1"
                        style={{borderColor: 'var(--border-subtle)'}}
                      >
                        <FileImage className="w-3.5 h-3.5" />
                        <span>Receipt</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
        <ForwardedCbeSmsCard className={decidedApps.length === 0 ? 'lg:col-span-2' : ''} />
      </div>

      {/* Authenticated Receipt Preview Modal */}
      {previewModal && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div
            className="bb-card max-w-2xl w-full rounded-2xl overflow-hidden border"
            style={{borderColor: 'var(--border-subtle)'}}
          >
            <div
              className="px-4 py-3 border-b flex items-center justify-between gap-2"
              style={{borderColor: 'var(--border-subtle)'}}
            >
              <h3 className="text-sm font-bold truncate" style={{color: 'var(--brand-primary)'}}>
                {previewModal.label}
              </h3>
              <button
                type="button"
                onClick={handleClosePreview}
                aria-label="Close receipt preview"
                className="min-h-[44px] min-w-[44px] rounded-xl inline-flex items-center justify-center hover:bg-[var(--brand-soft)]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4 flex items-center justify-center min-h-[260px] max-h-[75vh] overflow-auto bg-black/5">
              {previewModal.loading && (
                <div className="text-center space-y-2">
                  <Loader2 className="w-6 h-6 animate-spin mx-auto" />
                  <p className="text-xs" style={{color: 'var(--text-muted)'}}>
                    Loading private payment receipt...
                  </p>
                </div>
              )}
              {!previewModal.loading && previewModal.error && (
                <div className="text-sm text-red-600 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4" />
                  <span>{previewModal.error}</span>
                </div>
              )}
              {!previewModal.loading && previewModal.url && (
                previewModal.isPdf ? (
                  <iframe
                    src={previewModal.url}
                    title={previewModal.label}
                    className="w-full h-[68vh] rounded-lg border bg-white"
                    style={{borderColor: 'var(--border-subtle)'}}
                  />
                ) : (
                  <img
                    src={previewModal.url}
                    alt={previewModal.label}
                    className="max-w-full max-h-[68vh] object-contain rounded-lg"
                  />
                )
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
