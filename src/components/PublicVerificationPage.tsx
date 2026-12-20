import React, {useEffect, useState} from 'react';
import {AlertTriangle, CheckCircle2, Loader2, ShieldAlert, XCircle} from 'lucide-react';
import {StudentTrackModal} from './StudentTrackModal';
import {SCHOOL_CREST_URL} from '../data/defaults';
import {lookupRegistryReadOnlyById} from '../services/indexedDb';
import type {PublicVerificationPayload} from '../types/school';
import {
  DEFAULT_CLOUDFLARE_SYNC_URL,
  resolveCloudflareSyncUrl,
  resolveEffectiveCloudSyncConfig,
} from '../utils/cloudSyncConfig';
import {
  computeVerificationBadge,
  isTokenBeforePurge,
  isTokenSupersededByReissue,
  parseVerificationToken,
  queryCloudPublicVerify,
  type VerificationBadge,
} from '../utils/qrVerify';
import {
  applyFaviconFromLogo,
  readCachedSchoolLogo,
  refreshPublicLogoFromWorker,
} from '../utils/schoolLogo';

/**
 * Standalone Public QR Verification Sandbox (?verify=1).
 * Zero sidebar, zero login links, zero scanner controls, zero keyboard shortcuts,
 * zero IndexedDB writes, and zero secret sync keys.
 */
export const PublicVerificationPage: React.FC = () => {
  const [payload, setPayload] = useState<PublicVerificationPayload | null>(null);
  const [schoolLogo, setSchoolLogo] = useState<string>(SCHOOL_CREST_URL);
  const [registryChecked, setRegistryChecked] = useState(false);
  const [badgeOverride, setBadgeOverride] = useState<VerificationBadge | null>(null);
  const [statusCaption, setStatusCaption] = useState('');
  const [verifiedEndpoint, setVerifiedEndpoint] = useState(DEFAULT_CLOUDFLARE_SYNC_URL);
  const [trackOpen, setTrackOpen] = useState(false);

  useEffect(() => {
    let robotsMeta = document.querySelector('meta[name="robots"]');
    if (!robotsMeta) {
      robotsMeta = document.createElement('meta');
      robotsMeta.setAttribute('name', 'robots');
      document.head.appendChild(robotsMeta);
    }
    robotsMeta.setAttribute('content', 'noindex, nofollow');

    const params = new URLSearchParams(window.location.search);
    const idParam = params.get('id')?.trim();
    const parsed = parseVerificationToken(params.get('t'));

    if (!parsed || (idParam && idParam !== parsed.id)) {
      setPayload(null);
      setBadgeOverride({label: 'INVALID', tone: 'danger', valid: false});
      setStatusCaption('');
      setRegistryChecked(true);
      return;
    }

    setPayload(parsed);

    const cachedLogo = readCachedSchoolLogo();
    if (cachedLogo?.logo) {
      setSchoolLogo(cachedLogo.logo);
      applyFaviconFromLogo(cachedLogo.logo);
    }

    let cancelled = false;

    const runVerification = async () => {
      const cfg = resolveEffectiveCloudSyncConfig(null);
      const endpoint = (
        cfg.endpointUrl ||
        resolveCloudflareSyncUrl() ||
        DEFAULT_CLOUDFLARE_SYNC_URL
      ).replace(/\/+$/, '');
      if (!cancelled) setVerifiedEndpoint(endpoint);

      // Refresh public school logo quietly in parallel when online
      void refreshPublicLogoFromWorker(endpoint, cachedLogo?.updatedAt).then((res) => {
        if (!cancelled && res.updated && res.logo) {
          setSchoolLogo(res.logo);
        }
      });

      // 1. Read-only check against this browser's IndexedDB (if present)
      const localLookup = await lookupRegistryReadOnlyById(parsed.id);
      if (cancelled) return;

      if (localLookup.logo) {
        setSchoolLogo(localLookup.logo);
      }

      // 2. When online, query lightweight zero-PII Worker endpoint GET /public/verify?id=[ID]
      const cloudData = await queryCloudPublicVerify(parsed.id, endpoint);

      if (cancelled) return;

      // Reject immediately if demo purge predates token issue time
      const purgedBeforeToken =
        isTokenBeforePurge(parsed.iat, cloudData?.demoDataPurgedAt) ||
        isTokenBeforePurge(parsed.iat, localLookup.demoDataPurgedAt);

      if (purgedBeforeToken) {
        setPayload({
          ...parsed,
          card: 'Revoked',
        });
        setBadgeOverride({
          label: 'REVOKED / RECORD NOT FOUND',
          tone: 'danger',
          valid: false,
        });
        setStatusCaption('Record no longer exists in Biftu Bari Secondary School registry.');
        setRegistryChecked(true);
        return;
      }

      // Authoritative cloud check takes precedence when reachable
      if (cloudData) {
        if (!cloudData.exists) {
          setPayload({
            ...parsed,
            card: 'Revoked',
          });
          setBadgeOverride({
            label: 'REVOKED / RECORD NOT FOUND',
            tone: 'danger',
            valid: false,
          });
          setStatusCaption('Record no longer exists in Biftu Bari Secondary School registry.');
          setRegistryChecked(true);
          return;
        }

        const superseded = isTokenSupersededByReissue(
          parsed.iat,
          cloudData.cardIssuedEpoch ?? localLookup.record?.cardIssuedEpoch,
          parsed.ver,
          cloudData.cardVersion ?? localLookup.record?.cardVersion,
        );
        const liveReg =
          cloudData.status === 'Transferred' ||
          cloudData.status === 'Withdrawn' ||
          cloudData.status === 'Graduated'
            ? cloudData.status
            : 'Active';
        const liveCard = superseded
          ? 'Revoked'
          : cloudData.cardStatus === 'Revoked' || cloudData.cardStatus === 'Expired'
            ? cloudData.cardStatus
            : 'Active';

        const updatedDetail =
          cloudData.gradeOrTitle ||
          (localLookup.exists && localLookup.record
            ? localLookup.role === 'Student' && 'grade' in localLookup.record
              ? `Grade ${localLookup.record.grade}${localLookup.record.section} • ${localLookup.record.stream}`
              : 'assignedRole' in localLookup.record
                ? localLookup.record.assignedRole
                : parsed.detail
            : parsed.detail);

        setPayload({
          ...parsed,
          name: cloudData.fullName || localLookup.record?.fullName || parsed.name,
          role: cloudData.role || parsed.role,
          detail: updatedDetail,
          year: localLookup.record?.academicYear || parsed.year,
          reg: liveReg,
          card: liveCard,
        });
        setBadgeOverride(computeVerificationBadge(liveReg, liveCard));
        setStatusCaption(
          superseded
            ? 'A newer card was reissued for this holder. This older card is revoked.'
            : 'Status verified live against Biftu Bari Secondary School cloud registry.',
        );
        setRegistryChecked(true);
        return;
      }

      // When local IndexedDB exists on this device (even offline), trust local registry truth
      if (localLookup.hasLocalDb) {
        if (!localLookup.exists) {
          setPayload({
            ...parsed,
            card: 'Revoked',
          });
          setBadgeOverride({
            label: 'REVOKED / RECORD NOT FOUND',
            tone: 'danger',
            valid: false,
          });
          setStatusCaption('Record no longer exists in Biftu Bari Secondary School registry.');
          setRegistryChecked(true);
          return;
        }

        if (localLookup.record && localLookup.role) {
          const rec = localLookup.record;
          const superseded = isTokenSupersededByReissue(
            parsed.iat,
            rec.cardIssuedEpoch,
            parsed.ver,
            rec.cardVersion,
          );
          const liveReg =
            'employmentStatus' in rec && rec.employmentStatus === 'Transferred Out'
              ? 'Transferred'
              : rec.registrationStatus;
          const liveCard = superseded ? 'Revoked' : rec.cardStatus;
          const detail =
            localLookup.role === 'Student' && 'grade' in rec
              ? `Grade ${rec.grade}${rec.section} • ${rec.stream}`
              : 'assignedRole' in rec
                ? rec.assignedRole
                : parsed.detail;

          setPayload({
            ...parsed,
            name: rec.fullName,
            role: localLookup.role,
            detail,
            year: rec.academicYear,
            reg: liveReg,
            card: liveCard,
          });
          setBadgeOverride(computeVerificationBadge(liveReg, liveCard));
          setStatusCaption(
            superseded
              ? 'A newer card was reissued for this holder. This older card is revoked.'
              : 'Status cross-checked against this device registry.',
          );
          setRegistryChecked(true);
          return;
        }

        // Archived transcript match
        const liveReg =
          localLookup.archivedDecision === 'Graduated' ? 'Graduated' : parsed.reg;
        const liveCard = parsed.card === 'Revoked' ? 'Revoked' : 'Expired';
        setPayload({
          ...parsed,
          reg: liveReg,
          card: liveCard,
        });
        setBadgeOverride(computeVerificationBadge(liveReg, liveCard));
        setStatusCaption('Matched in archived school registry on this device.');
        setRegistryChecked(true);
        return;
      }

      // Offline fallback on external phone without local DB
      setBadgeOverride(computeVerificationBadge(parsed.reg, parsed.card));
      setStatusCaption(
        'Verified offline from signed QR card summary (connect online to confirm live status).',
      );
      setRegistryChecked(true);
    };

    void runVerification();

    return () => {
      cancelled = true;
    };
  }, []);

  const badge: VerificationBadge =
    badgeOverride ||
    (payload
      ? computeVerificationBadge(payload.reg, payload.card)
      : {label: 'INVALID', tone: 'danger', valid: false});

  const badgeStyles =
    badge.tone === 'success'
      ? {
          bg: 'var(--status-success-bg)',
          text: 'var(--status-success-text)',
          border: 'var(--status-success-border)',
        }
      : badge.tone === 'warning'
        ? {
            bg: 'var(--status-warning-bg)',
            text: 'var(--status-warning-text)',
            border: 'var(--status-warning-border)',
          }
        : {
            bg: 'var(--status-danger-bg)',
            text: 'var(--status-danger-text)',
            border: 'var(--status-danger-border)',
          };

  return (
    <main
      className="min-h-[100dvh] w-full flex items-center justify-center p-4 sm:p-6"
      style={{background: 'var(--app-canvas)'}}
    >
      <section
        className="bb-card w-full max-w-md rounded-2xl overflow-hidden"
        aria-label="Official ID Verification"
      >
        {/* Top institutional crest bar */}
        <div
          className="px-6 py-5 text-center border-b"
          style={{
            backgroundColor: 'var(--surface-elevated)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <img
            src={schoolLogo}
            alt="Biftu Bari Secondary School Crest"
            referrerPolicy="no-referrer"
            className="w-16 h-16 mx-auto rounded-full object-cover bg-white border mb-3"
            style={{borderColor: 'var(--border-subtle)'}}
          />
          <h1
            className="text-lg font-bold tracking-tight"
            style={{color: 'var(--brand-primary)'}}
          >
            Biftu Bari Secondary School
          </h1>
          <p
            className="text-xs mt-1"
            style={{color: 'var(--text-secondary)'}}
          >
            Official Read-Only ID Verification
          </p>
        </div>

        <div className="p-6 space-y-5">
          {!registryChecked ? (
            <div
              className="flex items-center justify-center gap-2.5 px-4 py-3 rounded-xl border text-sm font-semibold"
              style={{
                backgroundColor: 'var(--surface-elevated)',
                color: 'var(--text-secondary)',
                borderColor: 'var(--border-subtle)',
              }}
              role="status"
            >
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              <span>Checking school registry...</span>
            </div>
          ) : (
            <div
              className="flex items-center justify-center gap-2.5 px-4 py-3 rounded-xl border text-sm font-bold tracking-wide text-center"
              style={{
                backgroundColor: badgeStyles.bg,
                color: badgeStyles.text,
                borderColor: badgeStyles.border,
              }}
              role="status"
            >
              {badge.tone === 'success' && <CheckCircle2 className="w-5 h-5 shrink-0" />}
              {badge.tone === 'warning' && <AlertTriangle className="w-5 h-5 shrink-0" />}
              {badge.tone === 'danger' && <XCircle className="w-5 h-5 shrink-0" />}
              <span>{badge.label}</span>
            </div>
          )}

          {!payload && registryChecked ? (
            <div className="text-center space-y-2 py-4">
              <ShieldAlert
                className="w-10 h-10 mx-auto"
                style={{color: 'var(--status-danger-text)'}}
              />
              <p className="text-sm font-semibold">
                Verification Token Missing or Invalid
              </p>
              <p className="text-xs" style={{color: 'var(--text-muted)'}}>
                Please scan an official Biftu Bari Secondary School QR ID card.
              </p>
            </div>
          ) : payload ? (
            <dl className="divide-y text-sm" style={{borderColor: 'var(--border-subtle)'}}>
              <VerifyRow label="Full Name" value={payload.name} bold />
              <VerifyRow label="Role" value={payload.role} />
              <VerifyRow label="ID Number" value={payload.id} mono />
              <VerifyRow
                label={
                  payload.role === 'Student'
                    ? 'Class / Section / Stream'
                    : 'Assigned Role'
                }
                value={payload.detail}
              />
              <VerifyRow label="Academic Year" value={payload.year} mono />
              <VerifyRow
                label="Registration Status"
                value={
                  badge.label === 'REVOKED / RECORD NOT FOUND'
                    ? 'Not Found / Purged'
                    : payload.reg
                }
              />
              <VerifyRow label="Card Status" value={payload.card} />
            </dl>
          ) : null}

          {registryChecked && payload && payload.role === 'Student' && (
            <button
              type="button"
              onClick={() => setTrackOpen(true)}
              className="bb-btn-primary w-full min-h-[44px] text-sm font-semibold"
            >
              Track
            </button>
          )}

          {registryChecked && payload && statusCaption && (
            <p
              className="text-xs text-center pt-2 border-t"
              style={{
                borderColor: 'var(--border-subtle)',
                color:
                  badge.label === 'REVOKED / RECORD NOT FOUND'
                    ? 'var(--status-danger-text)'
                    : 'var(--text-muted)',
              }}
            >
              {statusCaption}
            </p>
          )}
        </div>
      </section>

      {trackOpen && payload && payload.role === 'Student' && (
        <StudentTrackModal
          initialEnrollmentCode={payload.id}
          endpointUrl={verifiedEndpoint}
          onClose={() => setTrackOpen(false)}
        />
      )}
    </main>
  );
};

const VerifyRow: React.FC<{
  label: string;
  value: string;
  bold?: boolean;
  mono?: boolean;
}> = ({label, value, bold, mono}) => (
  <div
    className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-0.5 py-2.5"
    style={{borderColor: 'var(--border-subtle)'}}
  >
    <dt className="text-xs" style={{color: 'var(--text-muted)'}}>
      {label}
    </dt>
    <dd
      className={`${bold ? 'font-bold text-base' : 'font-medium'} ${mono ? 'tabular-data' : ''} sm:text-right break-words`}
      style={{color: 'var(--text-primary)'}}
    >
      {value || '—'}
    </dd>
  </div>
);
