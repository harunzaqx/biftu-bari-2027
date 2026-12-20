import React, {useEffect, useState} from 'react';
import {
  Bell,
  BellOff,
  Check,
  Copy,
  ExternalLink,
  Save,
} from 'lucide-react';
import {useSchool} from '../context/SchoolContext';
import type {OnlineEnrollmentConfig, StudentAdmissionType} from '../types/school';
import {NumericInput} from './NumericInput';

const FEE_TYPES: Array<{type: StudentAdmissionType; label: string; hint: string}> = [
  {type: 'New', label: 'New Student Fee (ETB)', hint: 'First-time admission or transfer'},
  {type: 'Promoted', label: 'Promoted Student Fee (ETB)', hint: 'Advancing to the next grade'},
  {type: 'Repeated', label: 'Repeated Student Fee (ETB)', hint: 'Re-enrolling in the same grade'},
];

export const OnlineEnrollmentSettingsPanel: React.FC = () => {
  const {settings, isAdmin, updateSettings, showToast} = useSchool();
  const existing = settings.onlineEnrollment;

  const [bankName, setBankName] = useState(existing?.bankName || '');
  const [accountHolderName, setAccountHolderName] = useState(existing?.accountHolderName || '');
  const [accountNumber, setAccountNumber] = useState(existing?.accountNumber || '');
  const [paymentInstruction, setPaymentInstruction] = useState(existing?.paymentInstruction || '');
  const [feeNew, setFeeNew] = useState<number>(Number(existing?.fees?.New ?? 0));
  const [feePromoted, setFeePromoted] = useState<number>(Number(existing?.fees?.Promoted ?? 0));
  const [feeRepeated, setFeeRepeated] = useState<number>(Number(existing?.fees?.Repeated ?? 0));
  const [browserAlertsEnabled, setBrowserAlertsEnabled] = useState(
    Boolean(existing?.browserAlertsEnabled),
  );
  const [feeErrors, setFeeErrors] = useState<Partial<Record<StudentAdmissionType, string | null>>>({});
  const [copiedLink, setCopiedLink] = useState(false);

  const [notifPermission, setNotifPermission] = useState<NotificationPermission | 'unsupported'>(() => {
    if (typeof Notification === 'undefined') return 'unsupported';
    return Notification.permission;
  });

  useEffect(() => {
    setBankName(existing?.bankName || '');
    setAccountHolderName(existing?.accountHolderName || '');
    setAccountNumber(existing?.accountNumber || '');
    setPaymentInstruction(existing?.paymentInstruction || '');
    setFeeNew(Number(existing?.fees?.New ?? 0));
    setFeePromoted(Number(existing?.fees?.Promoted ?? 0));
    setFeeRepeated(Number(existing?.fees?.Repeated ?? 0));
    setBrowserAlertsEnabled(Boolean(existing?.browserAlertsEnabled));
  }, [
    existing?.bankName,
    existing?.accountHolderName,
    existing?.accountNumber,
    existing?.paymentInstruction,
    existing?.fees?.New,
    existing?.fees?.Promoted,
    existing?.fees?.Repeated,
    existing?.browserAlertsEnabled,
  ]);

  if (!isAdmin) return null;

  const publicUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/?enroll=1` : '/?enroll=1';

  const handleToggleBrowserAlerts = async () => {
    if (browserAlertsEnabled) {
      setBrowserAlertsEnabled(false);
      updateSettings({
        onlineEnrollment: {
          bankName: bankName.trim(),
          accountHolderName: accountHolderName.trim(),
          accountNumber: accountNumber.trim(),
          paymentInstruction: paymentInstruction.trim(),
          fees: {New: feeNew, Promoted: feePromoted, Repeated: feeRepeated},
          browserAlertsEnabled: false,
        },
      });
      showToast('Browser alerts turned off');
      return;
    }

    if (typeof Notification === 'undefined') {
      showToast('Browser notifications are not supported on this device.');
      return;
    }

    let perm = Notification.permission;
    if (perm === 'default') {
      try {
        perm = await Notification.requestPermission();
      } catch {
        perm = 'denied';
      }
    }
    setNotifPermission(perm);

    if (perm !== 'granted') {
      showToast('Allow notifications in your browser settings to receive alerts.');
      return;
    }

    setBrowserAlertsEnabled(true);
    updateSettings({
      onlineEnrollment: {
        bankName: bankName.trim(),
        accountHolderName: accountHolderName.trim(),
        accountNumber: accountNumber.trim(),
        paymentInstruction: paymentInstruction.trim(),
        fees: {New: feeNew, Promoted: feePromoted, Repeated: feeRepeated},
        browserAlertsEnabled: true,
      },
    });
    showToast('Browser alerts enabled for new online applications');
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const nextErrors: Partial<Record<StudentAdmissionType, string | null>> = {};
    if (!Number.isFinite(feeNew) || feeNew < 0) nextErrors.New = 'Enter 0 or a valid amount';
    if (!Number.isFinite(feePromoted) || feePromoted < 0) nextErrors.Promoted = 'Enter 0 or a valid amount';
    if (!Number.isFinite(feeRepeated) || feeRepeated < 0) nextErrors.Repeated = 'Enter 0 or a valid amount';
    setFeeErrors(nextErrors);
    if (Object.values(nextErrors).some(Boolean)) return;

    const nextConfig: OnlineEnrollmentConfig = {
      bankName: bankName.trim(),
      accountHolderName: accountHolderName.trim(),
      accountNumber: accountNumber.trim(),
      paymentInstruction: paymentInstruction.trim(),
      fees: {
        New: Math.round(Math.max(0, feeNew) * 100) / 100,
        Promoted: Math.round(Math.max(0, feePromoted) * 100) / 100,
        Repeated: Math.round(Math.max(0, feeRepeated) * 100) / 100,
      },
      browserAlertsEnabled,
    };

    updateSettings({onlineEnrollment: nextConfig});
    showToast('Online enrollment fees & account saved and queued for cloud sync');
  };

  const handleCopyPortalLink = async () => {
    try {
      await navigator.clipboard.writeText(publicUrl);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
      showToast('Public enrollment link copied');
    } catch {
      showToast('Could not copy link');
    }
  };

  const getFeeState = (type: StudentAdmissionType) => {
    if (type === 'New') return {value: feeNew, setter: setFeeNew};
    if (type === 'Promoted') return {value: feePromoted, setter: setFeePromoted};
    return {value: feeRepeated, setter: setFeeRepeated};
  };

  return (
    <form onSubmit={handleSave} className="p-4 pt-2 space-y-5">
      {/* Public Portal Share Bar */}
      <div
        className="rounded-xl p-3.5 border flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5"
        style={{
          backgroundColor: 'var(--surface-elevated)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className="min-w-0">
          <div className="text-xs font-bold" style={{color: 'var(--brand-primary)'}}>
            Public Student Enrollment Link
          </div>
          <div className="text-xs font-mono truncate" style={{color: 'var(--text-muted)'}}>
            {publicUrl}
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void handleCopyPortalLink()}
            className="bb-btn-secondary min-h-[44px] px-3 text-xs inline-flex items-center gap-1.5"
          >
            {copiedLink ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
            <span>{copiedLink ? 'Copied' : 'Copy Link'}</span>
          </button>
          <a
            href="/?enroll=1"
            target="_blank"
            rel="noreferrer"
            className="bb-btn-secondary min-h-[44px] px-3 text-xs inline-flex items-center gap-1.5"
          >
            <ExternalLink className="w-4 h-4" />
            <span>Open</span>
          </a>
        </div>
      </div>

      {/* Bank / Mobile Money Account Details */}
      <div className="space-y-3">
        <h4 className="text-xs font-bold uppercase tracking-wide" style={{color: 'var(--text-muted)'}}>
          School Payment Account (Shown Publicly to Applicants)
        </h4>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold mb-1">Bank / Mobile Money Name</label>
            <input
              type="text"
              value={bankName}
              onChange={(e) => setBankName(e.target.value)}
              placeholder="e.g., Commercial Bank of Ethiopia (CBE) / Telebirr"
              className="bb-input w-full text-[16px] placeholder:italic placeholder:text-[var(--text-muted)]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Account Holder Name</label>
            <input
              type="text"
              value={accountHolderName}
              onChange={(e) => setAccountHolderName(e.target.value)}
              placeholder="e.g., Biftu Bari Secondary School"
              className="bb-input w-full text-[16px] placeholder:italic placeholder:text-[var(--text-muted)]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Account Number</label>
            <input
              type="text"
              value={accountNumber}
              onChange={(e) => setAccountNumber(e.target.value)}
              placeholder="e.g., 1000123456789"
              className="bb-input w-full text-[16px] font-mono placeholder:italic placeholder:font-sans placeholder:text-[var(--text-muted)]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Payment Instruction (optional)</label>
            <input
              type="text"
              value={paymentInstruction}
              onChange={(e) => setPaymentInstruction(e.target.value)}
              placeholder="e.g., Write student full name as transfer reason"
              className="bb-input w-full text-[16px] placeholder:italic placeholder:text-[var(--text-muted)]"
            />
          </div>
        </div>
      </div>

      {/* Registration Fees in ETB */}
      <div className="space-y-3">
        <h4 className="text-xs font-bold uppercase tracking-wide" style={{color: 'var(--text-muted)'}}>
          Registration Fees (Ethiopian Birr — ETB)
        </h4>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {FEE_TYPES.map((fee) => {
            const {value, setter} = getFeeState(fee.type);
            return (
              <div key={fee.type}>
                <label className="block text-xs font-semibold mb-1">{fee.label}</label>
                <NumericInput
                  value={value}
                  inputMode="decimal"
                  min={0}
                  max={1000000}
                  defaultValue={0}
                  fieldLabel={fee.label}
                  onCommitNumber={(num) => {
                    setter(num);
                    setFeeErrors((prev) => ({...prev, [fee.type]: null}));
                  }}
                  onValidationError={(msg) => {
                    setFeeErrors((prev) => ({...prev, [fee.type]: msg}));
                  }}
                  placeholder="e.g., 500"
                  aria-label={fee.label}
                  className="bb-input w-full text-[16px] tabular-data placeholder:italic placeholder:text-[var(--text-muted)]"
                />
                {feeErrors[fee.type] ? (
                  <p className="text-[11px] text-red-600 mt-0.5">{feeErrors[fee.type]}</p>
                ) : (
                  <p className="text-[11px] mt-0.5" style={{color: 'var(--text-muted)'}}>
                    {fee.hint}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Optional Browser Alerts */}
      <div
        className="rounded-xl p-3.5 border flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
        style={{
          backgroundColor: 'var(--surface-elevated)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className="space-y-0.5">
          <div className="text-xs font-bold flex items-center gap-1.5">
            {browserAlertsEnabled && notifPermission === 'granted' ? (
              <Bell className="w-4 h-4 text-emerald-600" />
            ) : (
              <BellOff className="w-4 h-4" style={{color: 'var(--text-muted)'}} />
            )}
            <span>Browser Alerts for New Applications</span>
          </div>
          <p className="text-[11px]" style={{color: 'var(--text-muted)'}}>
            {notifPermission === 'unsupported'
              ? 'Browser notifications are unavailable on this browser.'
              : notifPermission === 'denied'
                ? 'Blocked by browser settings. Enable notifications in site permissions.'
                : 'Show a local alert on this device when pending online applications increase (never includes student personal details).'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleToggleBrowserAlerts()}
          disabled={notifPermission === 'unsupported'}
          className="bb-btn-secondary min-h-[44px] px-4 text-xs font-semibold shrink-0 disabled:opacity-50"
        >
          {browserAlertsEnabled && notifPermission === 'granted'
            ? 'Disable Browser Alerts'
            : 'Enable Browser Alerts'}
        </button>
      </div>

      <div className="flex items-center justify-end">
        <button
          type="submit"
          className="bb-btn-primary min-h-[44px] px-5 text-xs sm:text-sm font-semibold inline-flex items-center gap-2"
        >
          <Save className="w-4 h-4" />
          <span>Save Online Enrollment Settings</span>
        </button>
      </div>
    </form>
  );
};
