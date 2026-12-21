import React, {useCallback, useEffect, useRef, useState} from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Eye,
  FileImage,
  Loader2,
  RefreshCw,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import {useSchool} from '../context/SchoolContext';
import {
  blobToDataUrl,
  decideAdminEnrollment,
  fetchAdminEnrollments,
  fetchPrivateEnrollmentMediaBlob,
} from '../services/onlineEnrollmentService';
import type {OnlineEnrollmentApplication} from '../types/school';

function formatEtb(amount: number): string {
  const safe = Number.isFinite(amount) && amount >= 0 ? amount : 0;
  return `${safe.toLocaleString(undefined, {
    minimumFractionDigits: safe % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })} ETB`;
}

export const PendingApprovalsPanel: React.FC = () => {
  const {
    snapshot,
    settings,
    visibleFolders,
    isAdmin,
    upsertStudent,
    deleteStudent,
    applyEnrollmentSummary,
    showToast,
  } = useSchool();

  const [applications, setApplications] = useState<OnlineEnrollmentApplication[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyCode, setBusyCode] = useState<string | null>(null);
  const [targetFolderMap, setTargetFolderMap] = useState<Record<string, string>>({});
  const [feedbackMap, setFeedbackMap] = useState<Record<string, string>>({});
  const [showDecided, setShowDecided] = useState(false);

  // Authenticated receipt modal preview (ephemeral blob URL revoked on close/unmount)
  const [previewModal, setPreviewModal] = useState<{
    applicationCode: string;
    label: string;
    url: string | null;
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

  const handleOpenReceipt = async (app: OnlineEnrollmentApplication) => {
    revokePreviewUrl();
    setPreviewModal({
      applicationCode: app.applicationCode,
      label: `Payment Receipt — ${app.applicationCode}`,
      url: null,
      loading: true,
      error: '',
    });
    const res = await fetchPrivateEnrollmentMediaBlob(
      settings.cloudSync,
      settings.deviceId,
      app.receiptKey,
    );
    if (!res.ok || !res.blob) {
      setPreviewModal({
        applicationCode: app.applicationCode,
        label: `Payment Receipt — ${app.applicationCode}`,
        url: null,
        loading: false,
        error: res.error || 'Could not load receipt image.',
      });
      return;
    }
    const blobUrl = URL.createObjectURL(res.blob);
    previewUrlRef.current = blobUrl;
    setPreviewModal({
      applicationCode: app.applicationCode,
      label: `Payment Receipt — ${app.applicationCode}`,
      url: blobUrl,
      loading: false,
      error: '',
    });
  };

  const handleClosePreview = () => {
    revokePreviewUrl();
    setPreviewModal(null);
  };

  const handleApprove = async (app: OnlineEnrollmentApplication) => {
    if (!isAdmin) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      showToast('Internet connection is required to approve online applications.');
      return;
    }
    const chosenFolderId = targetFolderMap[app.applicationCode] || visibleFolders[0]?.id || 'G9-A';
    const folder = visibleFolders.find((f) => f.id === chosenFolderId);
    const assignedGrade = folder?.grade ?? app.applicant.grade;
    const assignedSection = folder?.section ?? (app.applicant.section || 'A');
    const assignedStream =
      assignedGrade <= 10
        ? 'General'
        : folder?.stream || app.applicant.stream || 'Natural Science';
    const adminFeedback = (feedbackMap[app.applicationCode] || '').trim();

    setBusyCode(app.applicationCode);
    try {
      const nowIso = new Date().toISOString();
      const isReturning =
        app.studentType === 'Promoted' || app.studentType === 'Repeated';
      const linkedEnrId = (
        app.enrollmentNumber ||
        app.applicant.enrollmentNumber ||
        ''
      )
        .trim()
        .toUpperCase();

      if (isReturning) {
        const existingStudent = snapshot.students.find(
          (s) => s.id.toUpperCase() === linkedEnrId,
        );
        if (!existingStudent) {
          showToast(
            `Student record ${linkedEnrId || '(missing ID)'} was not found in local records. Sync records and retry.`,
          );
          return;
        }

        const previousSnapshot = {...existingStudent};
        const updatedStudent = upsertStudent({
          ...existingStudent,
          id: existingStudent.id,
          grade: assignedGrade,
          section: assignedSection,
          stream: assignedStream,
          folderId: folder?.id || chosenFolderId,
          academicYear: settings.academicYear,
          registrationStatus: 'Active',
          cardStatus: 'Active',
        });

        const decisionRes = await decideAdminEnrollment(settings.cloudSync, settings.deviceId, {
          applicationCode: app.applicationCode,
          decision: 'APPROVED',
          adminFeedback,
          assignedEnrollmentId: updatedStudent.id,
          assignedGrade,
          assignedSection,
        });

        if (!decisionRes.ok) {
          // Restore the existing returning student cleanly if server rejected the decision
          upsertStudent(previousSnapshot);
          showToast(decisionRes.error || 'Approval failed on server; please retry.');
          return;
        }

        if (decisionRes.summary) {
          applyEnrollmentSummary(decisionRes.summary);
        }

        setApplications((prev) =>
          prev.map((item) =>
            item.applicationCode === app.applicationCode
              ? {
                  ...item,
                  decisionStatus: 'APPROVED',
                  adminFeedback,
                  assignedEnrollmentId: updatedStudent.id,
                  assignedGrade,
                  assignedSection,
                  decidedAt: decisionRes.decidedAt || nowIso,
                }
              : item,
          ),
        );

        showToast(
          `Updated ${updatedStudent.fullName} (${updatedStudent.id}) to Grade ${assignedGrade}-${assignedSection} (${app.studentType})`,
        );
        return;
      }

      // New student canonical creation flow
      let portraitDataUrl = '';
      if (app.portraitKey) {
        const photoRes = await fetchPrivateEnrollmentMediaBlob(
          settings.cloudSync,
          settings.deviceId,
          app.portraitKey,
          8000,
        );
        if (photoRes.ok && photoRes.blob) {
          portraitDataUrl = await blobToDataUrl(photoRes.blob).catch(() => '');
        }
      }

      const savedStudent = upsertStudent({
        fullName: app.applicant.fullName,
        gender: app.applicant.gender,
        dateOfBirth: app.applicant.dateOfBirth,
        grade: assignedGrade,
        section: assignedSection,
        stream: assignedStream,
        folderId: folder?.id || chosenFolderId,
        academicYear: settings.academicYear,
        registrationStatus: 'Active',
        cardStatus: 'Active',
        cardVersion: 1,
        cardIssuedAt: nowIso,
        cardIssuedEpoch: Math.floor(Date.now() / 1000),
        motherName: app.applicant.motherName || '',
        guardianName: app.applicant.guardianName || '',
        phone: app.applicant.phone || '',
        emergencyContactName: app.applicant.emergencyContactName || '',
        emergencyPhone: app.applicant.emergencyPhone || '',
        emergencyAddress: app.applicant.emergencyAddress,
        fin: app.applicant.fin || '',
        fan: app.applicant.fan || '',
        address: app.applicant.address || '',
        addressParts: app.applicant.addressParts,
        ...(app.applicant.previousSchool
          ? {
              origin: {
                previousSchoolName: app.applicant.previousSchool,
                lastGradeCompleted: app.applicant.lastGradeCompleted || '',
                previousStream: app.applicant.previousStream || 'General',
                transferCertNo: app.applicant.transferCertNo || '',
                region: app.applicant.addressParts?.region || '',
                zone: app.applicant.addressParts?.zone || '',
                woreda: app.applicant.addressParts?.woreda || '',
                town: app.applicant.addressParts?.town || '',
                kebele: app.applicant.addressParts?.kebele || '',
              },
            }
          : {}),
        ...(portraitDataUrl
          ? {photoUrl: portraitDataUrl, identityPhotoRaw: portraitDataUrl}
          : {}),
        enrolledAt: nowIso,
      });

      const decisionRes = await decideAdminEnrollment(settings.cloudSync, settings.deviceId, {
        applicationCode: app.applicationCode,
        decision: 'APPROVED',
        adminFeedback,
        assignedEnrollmentId: savedStudent.id,
        assignedGrade,
        assignedSection,
      });

      if (!decisionRes.ok) {
        // Roll back local draft student record so approval remains atomic
        deleteStudent(savedStudent.id);
        showToast(decisionRes.error || 'Approval failed on server; please retry.');
        return;
      }

      if (decisionRes.summary) {
        applyEnrollmentSummary(decisionRes.summary);
      }

      setApplications((prev) =>
        prev.map((item) =>
          item.applicationCode === app.applicationCode
            ? {
                ...item,
                decisionStatus: 'APPROVED',
                adminFeedback,
                assignedEnrollmentId: savedStudent.id,
                assignedGrade,
                assignedSection,
                decidedAt: decisionRes.decidedAt || nowIso,
              }
            : item,
        ),
      );

      showToast(
        `Approved ${app.applicant.fullName} as ${savedStudent.id} (Grade ${assignedGrade}-${assignedSection})${
          decisionRes.portalCredentialProvisioned ? ' • Portal login activated' : ''
        }`,
      );
    } finally {
      setBusyCode(null);
    }
  };

  const handleReject = async (app: OnlineEnrollmentApplication) => {
    if (!isAdmin) return;
    const adminFeedback = (feedbackMap[app.applicationCode] || '').trim();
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
            return (
              <div
                key={app.applicationCode}
                className="bb-card rounded-2xl p-4 sm:p-5 border space-y-4"
                style={{borderColor: 'var(--border-strong)'}}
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
                        {app.studentType}
                      </span>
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
                      {app.applicant.paymentReference || '—'}
                    </span>
                  </div>
                  {app.applicant.guardianName && (
                    <div>
                      <span className="block text-[11px]" style={{color: 'var(--text-muted)'}}>
                        Guardian
                      </span>
                      <span className="font-semibold">{app.applicant.guardianName}</span>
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
                  {app.applicant.address && (
                    <div>
                      <span className="block text-[11px]" style={{color: 'var(--text-muted)'}}>
                        Address
                      </span>
                      <span className="font-semibold">{app.applicant.address}</span>
                    </div>
                  )}
                </div>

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
                </div>

                {/* Action Row */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => void handleOpenReceipt(app)}
                    className="bb-btn-secondary min-h-[44px] px-3.5 text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <Eye className="w-4 h-4" />
                    <span>View Receipt</span>
                  </button>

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
              </div>
            );
          })}
        </div>
      )}

      {/* Collapsible Recent Decisions */}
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
                <img
                  src={previewModal.url}
                  alt={previewModal.label}
                  className="max-w-full max-h-[68vh] object-contain rounded-lg"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
