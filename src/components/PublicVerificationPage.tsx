import React, {useEffect, useState} from 'react';
import {AlertTriangle, CheckCircle2, ShieldAlert, XCircle} from 'lucide-react';
import {SCHOOL_CREST_URL} from '../data/defaults';
import {lookupPersonReadOnlyById} from '../services/indexedDb';
import type {PublicVerificationPayload} from '../types/school';
import {computeVerificationBadge, parseVerificationToken} from '../utils/qrVerify';

/**
 * Standalone Public QR Verification Sandbox (?verify=1).
 * Zero sidebar, zero login links, zero scanner controls, zero keyboard shortcuts,
 * zero IndexedDB writes.
 */
export const PublicVerificationPage: React.FC = () => {
  const [payload, setPayload] = useState<PublicVerificationPayload | null>(null);
  const [schoolLogo, setSchoolLogo] = useState<string>(SCHOOL_CREST_URL);
  const [localMatchChecked, setLocalMatchChecked] = useState(false);
  const [localVerified, setLocalVerified] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const parsed = parseVerificationToken(params.get('t'));
    if (!parsed) {
      setPayload(null);
      setLocalMatchChecked(true);
      return;
    }
    setPayload(parsed);

    // Strictly read-only cross-check on the same device if DB exists
    let cancelled = false;
    lookupPersonReadOnlyById(parsed.id).then((found) => {
      if (cancelled) return;
      if (found) {
        if (found.logo) setSchoolLogo(found.logo);
        const rec = found.record;
        const detail =
          found.role === 'Student' && 'grade' in rec
            ? `Grade ${rec.grade}${rec.section} • ${rec.stream}`
            : 'assignedRole' in rec
              ? rec.assignedRole
              : parsed.detail;
        setPayload({
          ...parsed,
          name: rec.fullName,
          role: found.role,
          detail,
          year: rec.academicYear,
          reg: rec.registrationStatus,
          card: rec.cardStatus,
        });
        setLocalVerified(true);
      }
      setLocalMatchChecked(true);
    });

    return () => {
      cancelled = true;
    };
  }, []);

  const badge = payload
    ? computeVerificationBadge(payload.reg, payload.card)
    : {label: 'INVALID', tone: 'danger' as const, valid: false};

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
          {/* Verification badge */}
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

          {!payload ? (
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
          ) : (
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
                value={payload.reg}
              />
              <VerifyRow label="Card Status" value={payload.card} />
            </dl>
          )}

          {localMatchChecked && payload && (
            <p
              className="text-xs text-center pt-2 border-t"
              style={{
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-muted)',
              }}
            >
              {localVerified
                ? 'Status cross-checked against this device registry.'
                : 'Verified from signed QR card summary (no private data stored in QR).'}
            </p>
          )}
        </div>
      </section>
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
