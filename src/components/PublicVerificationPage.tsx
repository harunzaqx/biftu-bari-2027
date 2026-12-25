import React, {useEffect, useState} from 'react';
import {AlertTriangle, CheckCircle2, Cloud, HardDrive, Loader2, Search, ShieldAlert, XCircle} from 'lucide-react';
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
import {useTelegramBackButton, useTelegramWebApp} from '../utils/telegramWebApp';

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
  const [sourceMode, setSourceMode] = useState<'cloud' | 'local' | 'token' | null>(null);
  const [checkedAt, setCheckedAt] = useState<string>('');
  const [trackOpen, setTrackOpen] = useState(false);
  const [trackAuthenticated, setTrackAuthenticated] = useState(false);
  const {isTelegramMiniApp} = useTelegramWebApp();
  useTelegramBackButton(isTelegramMiniApp, () => {
    if (trackOpen) {
      setTrackOpen(false);
    } else if (window.history.length > 1) {
      window.history.back();
    } else {
      window.location.href = '/';
    }
  });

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

    const isValidEnrStructure = (val: string | undefined): boolean =>
      Boolean(val && /^ENR-\d{4}-[A-Z0-9]{3,8}$/i.test(val.trim()));

    if (!parsed || (idParam && idParam !== parsed.id)) {
      const isOfflineGate = typeof navigator !== 'undefined' && navigator.onLine === false;
      if (idParam && isValidEnrStructure(idParam) && (isOfflineGate || !params.get('t'))) {
        const normalizedId = idParam.toUpperCase();
        const yearMatch = normalizedId.match(/^ENR-(\d{4})-/);
        setPayload({
          v: 1,
          id: normalizedId,
          name: 'Offline Gate Check',
          role: 'Student',
          detail: 'Structural ID format verified offline',
          year: yearMatch ? yearMatch[1] : '',
          reg: 'Active',
          card: 'Active',
          school: 'Biftu Bari Secondary School',
        });
        setBadgeOverride({
          label: 'OFFLINE GATE MODE',
          tone: 'warning',
          valid: true,
        });
        setStatusCaption(
          'Offline Gate Mode — Structural ID Verified (Connect to internet for live D1 status)',
        );
        setSourceMode('token');
        setCheckedAt(new Date().toLocaleString());
        setRegistryChecked(true);
        return;
      }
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
        setSourceMode(cloudData ? 'cloud' : 'local');
        setCheckedAt(new Date().toLocaleString());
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
          setSourceMode('cloud');
          setCheckedAt(new Date().toLocaleString());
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
        setSourceMode('cloud');
        setCheckedAt(new Date().toLocaleString());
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
          setSourceMode('local');
          setCheckedAt(new Date().toLocaleString());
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
          setSourceMode('local');
          setCheckedAt(new Date().toLocaleString());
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
        setSourceMode('local');
        setCheckedAt(new Date().toLocaleString());
        setRegistryChecked(true);
        return;
      }

      // Offline fallback on external phone / school gate guard without local DB or weak cellular data
      const matchesEnrStructure = /^ENR-\d{4}-[A-Z0-9]{3,8}$/i.test(parsed.id.trim());
      if (matchesEnrStructure) {
        setBadgeOverride({
          label: 'OFFLINE GATE MODE',
          tone: 'warning',
          valid: true,
        });
        setStatusCaption(
          'Offline Gate Mode — Structural ID Verified (Connect to internet for live D1 status)',
        );
      } else {
        setBadgeOverride(computeVerificationBadge(parsed.reg, parsed.card));
        setStatusCaption(
          'Verified offline from signed QR card summary (connect online to confirm live status).',
        );
      }
      setSourceMode('token');
      setCheckedAt(new Date().toLocaleString());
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

  const isTeacher = payload?.role === 'Teacher';
  const passHeaderBg = isTeacher ? '#0B3D2E' : '#0B2545';
  const passRoleLabel = isTeacher
    ? 'OFFICIAL TEACHER CREDENTIAL'
    : payload?.role === 'Student'
      ? 'OFFICIAL STUDENT PASS'
      : 'OFFICIAL ID VERIFICATION';

  return (
    <main
      className="min-h-[100dvh] w-full flex items-center justify-center p-4 sm:p-6 bg-[#F1F5F9]"
    >
      {!trackAuthenticated && (
      <section
        className="w-full max-w-[440px] rounded-3xl overflow-hidden bg-white border border-slate-200 shadow-xl"
        aria-label="Official ID Verification"
      >
        {/* Navy (Student) / Emerald (Teacher) institutional credential header */}
        <div
          className="px-6 pt-6 pb-5 text-center text-white relative"
          style={{backgroundColor: passHeaderBg}}
        >
          <div className="w-[72px] h-[72px] mx-auto rounded-full p-[3px] bg-[#D99B26] shadow-md mb-3">
            <img
              src={schoolLogo}
              alt="Biftu Bari Secondary School Crest"
              referrerPolicy="no-referrer"
              className="w-full h-full rounded-full object-cover bg-white"
            />
          </div>
          <p className="text-[10px] font-bold tracking-[0.18em] text-[#F6C453] uppercase">
            {passRoleLabel}
          </p>
          <h1 className="text-lg font-extrabold tracking-tight mt-1 text-white">
            Biftu Bari Secondary School
          </h1>
          <p className="text-[11px] mt-0.5 text-white/75">
            M.B. Sad. 2ffaa Biiftuu Barii • Read-Only Verification
          </p>
          <div className="absolute bottom-0 inset-x-0 h-[3px] bg-[#D99B26]" aria-hidden="true" />
        </div>

        <div className="p-5 sm:p-6 space-y-4">
          {!registryChecked ? (
            <div
              className="flex items-center justify-center gap-2.5 px-4 py-3 rounded-xl border text-sm font-semibold bg-slate-50 text-slate-600 border-slate-200"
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
              <ShieldAlert className="w-10 h-10 mx-auto text-red-600" />
              <p className="text-sm font-semibold text-slate-900">
                Verification Token Missing or Invalid
              </p>
              <p className="text-xs text-slate-500">
                Please scan an official Biftu Bari Secondary School QR ID card.
              </p>
            </div>
          ) : payload ? (
            <div className="space-y-3">
              {/* Primary Holder Card */}
              <div className="rounded-2xl p-3.5 bg-slate-50 border border-slate-200 text-center">
                <p className="text-[11px] font-medium text-slate-500 uppercase tracking-wide">
                  Holder Full Name
                </p>
                <p className="text-lg font-extrabold text-[#0B2545] mt-0.5 break-words">
                  {payload.name || '—'}
                </p>
              </div>

              {/* Compact 2-Column Metadata Grid (zero private fields) */}
              <dl className="grid grid-cols-2 gap-2.5 text-xs">
                <VerifyTile label="ID Number" value={payload.id} mono />
                <VerifyTile label="Role" value={payload.role} />
                <VerifyTile
                  label={payload.role === 'Student' ? 'Class / Stream' : 'Assigned Role'}
                  value={payload.detail}
                  spanTwo
                />
                <VerifyTile label="Academic Year" value={payload.year} mono />
                <VerifyTile
                  label="Card Status"
                  value={payload.card}
                />
                <VerifyTile
                  label="Registration Status"
                  value={
                    badge.label === 'REVOKED / RECORD NOT FOUND'
                      ? 'Not Found / Purged'
                      : payload.reg
                  }
                  spanTwo
                />
              </dl>
            </div>
          ) : null}

          {registryChecked && payload && payload.role === 'Student' && (
            <button
              type="button"
              onClick={() => setTrackOpen(true)}
              className="w-full min-h-[46px] px-4 rounded-xl text-sm font-bold text-white bg-[#0B2545] hover:bg-[#12355F] inline-flex items-center justify-center gap-2 transition-colors"
            >
              <Search className="w-4 h-4 text-[#F6C453]" />
              <span>Track</span>
            </button>
          )}

          {registryChecked && payload && (
            <footer className="pt-3 border-t border-slate-200 space-y-1.5 text-center">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-semibold"
                style={
                  sourceMode === 'cloud'
                    ? {backgroundColor: '#ECFDF5', color: '#065F46', borderColor: '#A7F3D0'}
                    : {backgroundColor: '#F8FAFC', color: '#475569', borderColor: '#CBD5E1'}
                }
              >
                {sourceMode === 'cloud' ? (
                  <Cloud className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <HardDrive className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>
                  {sourceMode === 'cloud'
                    ? 'Live Cloud Registry'
                    : badge.label === 'OFFLINE GATE MODE'
                      ? 'Offline Gate Mode'
                      : 'Offline Local Cache'}
                </span>
              </div>
              {statusCaption && (
                <p
                  className="text-[11px] leading-snug"
                  style={{
                    color:
                      badge.label === 'REVOKED / RECORD NOT FOUND'
                        ? '#B91C1C'
                        : '#64748B',
                  }}
                >
                  {statusCaption}
                </p>
              )}
              {checkedAt && (
                <p className="text-[10px] text-slate-400 tabular-data">
                  Checked: {checkedAt}
                </p>
              )}
            </footer>
          )}
        </div>
      </section>
      )}

      {trackOpen && payload && payload.role === 'Student' && (
        <StudentTrackModal
          initialEnrollmentCode={payload.id}
          endpointUrl={verifiedEndpoint}
          onAuthenticatedChange={setTrackAuthenticated}
          onClose={() => {
            setTrackAuthenticated(false);
            setTrackOpen(false);
          }}
        />
      )}
    </main>
  );
};

const VerifyTile: React.FC<{
  label: string;
  value: string;
  mono?: boolean;
  spanTwo?: boolean;
}> = ({label, value, mono, spanTwo}) => (
  <div
    className={`rounded-xl p-2.5 bg-slate-50 border border-slate-200 ${spanTwo ? 'col-span-2' : ''}`}
  >
    <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
      {label}
    </dt>
    <dd
      className={`text-xs font-bold text-slate-900 mt-0.5 break-words ${mono ? 'tabular-data' : ''}`}
    >
      {value || '—'}
    </dd>
  </div>
);
