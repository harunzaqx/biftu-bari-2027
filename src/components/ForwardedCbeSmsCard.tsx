import React, {useCallback, useEffect, useRef, useState} from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Loader2,
  MessageSquareText,
  RefreshCw,
} from 'lucide-react';
import {useSchool} from '../context/SchoolContext';
import {
  fetchForwardedCbeSmsAlerts,
  type ForwardedCbeSmsItem,
} from '../services/adminToolsService';

interface ForwardedCbeSmsCardProps {
  className?: string;
}

function formatEtbAmount(amount: number): string {
  if (!Number.isFinite(amount)) return '—';
  const hasDecimals = Math.abs(amount - Math.round(amount)) > 0.001;
  return `${amount.toLocaleString(undefined, {
    minimumFractionDigits: hasDecimals ? 2 : 0,
    maximumFractionDigits: 2,
  })} ETB`;
}

function formatTimestampLabel(paidAt: string | null, receivedAt: string): string {
  const source = paidAt || receivedAt;
  if (!source) return '—';
  const parsed = Date.parse(source);
  if (Number.isNaN(parsed)) return source;
  return new Date(parsed).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const ForwardedCbeSmsCard: React.FC<ForwardedCbeSmsCardProps> = ({className = ''}) => {
  const {isAdmin, isMasterAdmin, isOnline, settings, session, activeRoute, showToast} = useSchool();
  const [expanded, setExpanded] = useState(false);
  const [items, setItems] = useState<ForwardedCbeSmsItem[]>([]);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [copiedTxRef, setCopiedTxRef] = useState<string | null>(null);

  const loadingRef = useRef(false);
  const mountedRef = useRef(true);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      setExpanded(false);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    setExpanded(false);
  }, [activeRoute]);

  const effectiveRole: 'Admin' | 'MASTER_ADMIN' =
    isMasterAdmin && session.role === 'MASTER_ADMIN' ? 'MASTER_ADMIN' : 'Admin';

  const loadSmsLog = useCallback(async () => {
    if (!isAdmin || loadingRef.current) return;
    loadingRef.current = true;
    setLoading(true);
    setError('');
    try {
      const res = await fetchForwardedCbeSmsAlerts(
        settings.cloudSync,
        settings.deviceId,
        effectiveRole,
      );
      if (!mountedRef.current) return;
      if (!res.ok) {
        setError(res.error || 'Could not load forwarded CBE SMS alerts.');
      } else {
        setItems(res.items);
        setHasLoaded(true);
      }
    } finally {
      loadingRef.current = false;
      if (mountedRef.current) {
        setLoading(false);
      }
    }
  }, [effectiveRole, isAdmin, settings.cloudSync, settings.deviceId]);

  const handleToggle = () => {
    const nextExpanded = !expanded;
    setExpanded(nextExpanded);
    if (nextExpanded && !hasLoaded && !loadingRef.current) {
      void loadSmsLog();
    }
  };

  const handleCopyRef = async (txRef: string) => {
    try {
      await navigator.clipboard.writeText(txRef);
      setCopiedTxRef(txRef);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        if (mountedRef.current) setCopiedTxRef(null);
      }, 1600);
      showToast(`Copied reference ${txRef}`);
    } catch {
      showToast('Copy not supported on this browser');
    }
  };

  if (!isAdmin) return null;

  return (
    <div
      className={`bb-card rounded-2xl overflow-hidden border ${className}`}
      style={{borderColor: 'var(--border-subtle)'}}
    >
      <button
        type="button"
        onClick={handleToggle}
        aria-expanded={expanded}
        className="w-full min-h-[44px] px-4 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-[var(--brand-soft)]/40 transition-colors"
      >
        <span className="min-w-0 flex items-center gap-2 text-sm font-bold" style={{color: 'var(--brand-primary)'}}>
          {expanded ? (
            <ChevronDown className="w-4 h-4 shrink-0" />
          ) : (
            <ChevronRight className="w-4 h-4 shrink-0" />
          )}
          <MessageSquareText className="w-4 h-4 shrink-0" />
          <span className="truncate">Forwarded CBE SMS Alerts</span>
          {hasLoaded && (
            <span
              className="px-2 py-0.5 rounded-full text-[11px] font-bold tabular-data shrink-0"
              style={{
                backgroundColor: 'var(--brand-soft)',
                color: 'var(--brand-primary)',
              }}
            >
              {items.length}
            </span>
          )}
        </span>
        <span className="text-xs font-semibold shrink-0" style={{color: 'var(--text-muted)'}}>
          {expanded ? 'Hide' : 'Show'}
        </span>
      </button>

      {expanded && (
        <div
          className="border-t p-3 sm:p-4 space-y-3"
          style={{borderColor: 'var(--border-subtle)', backgroundColor: 'var(--surface-elevated)'}}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] leading-snug" style={{color: 'var(--text-muted)'}}>
              Latest verified CBE credit notifications forwarded from the school phone.
            </p>
            <button
              type="button"
              disabled={loading || !isOnline}
              onClick={() => void loadSmsLog()}
              className="bb-btn-secondary min-h-[44px] px-3 text-xs font-semibold inline-flex items-center justify-center gap-1.5 shrink-0 disabled:opacity-60"
            >
              {loading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              <span>Refresh SMS Log</span>
            </button>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-xl p-2.5 border flex items-center gap-2 text-xs"
              style={{
                backgroundColor: 'var(--status-danger-bg)',
                borderColor: 'var(--status-danger-border)',
                color: 'var(--status-danger-text)',
              }}
            >
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span className="break-words">{error}</span>
            </div>
          )}

          {loading && !hasLoaded ? (
            <div className="py-5 text-center text-xs" style={{color: 'var(--text-muted)'}}>
              <Loader2 className="w-5 h-5 animate-spin mx-auto mb-1.5" />
              Loading forwarded CBE SMS alerts...
            </div>
          ) : items.length === 0 ? (
            <div
              className="rounded-xl p-4 border text-center text-xs"
              style={{
                backgroundColor: 'var(--surface-card)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-muted)',
              }}
            >
              No forwarded CBE SMS alerts recorded yet.
            </div>
          ) : (
            <div className="space-y-2 max-h-80 overflow-y-auto pr-0.5">
              {items.map((item) => {
                const matchedCode = item.matchedApplicationCode?.trim() || '';
                const copied = copiedTxRef === item.txRef;
                return (
                  <div
                    key={item.txRef}
                    className="rounded-xl p-3 border space-y-2 min-w-0"
                    style={{
                      backgroundColor: 'var(--surface-card)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                      <div className="min-w-0 flex items-center gap-1.5 flex-wrap">
                        <span
                          className="font-mono text-xs font-bold break-all"
                          style={{color: 'var(--text-primary)'}}
                        >
                          {item.txRef}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleCopyRef(item.txRef)}
                          aria-label={`Copy transaction reference ${item.txRef}`}
                          className="min-h-[44px] px-2.5 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 hover:bg-[var(--brand-soft)] shrink-0"
                          style={{
                            borderColor: 'var(--border-subtle)',
                            color: 'var(--brand-primary)',
                          }}
                        >
                          {copied ? (
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          <span>{copied ? 'Copied' : 'Copy'}</span>
                        </button>
                      </div>
                      <span
                        className="text-xs font-extrabold tabular-data shrink-0"
                        style={{color: '#0B2545'}}
                      >
                        {formatEtbAmount(item.amountEtb)}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span style={{color: 'var(--text-muted)'}}>
                        {formatTimestampLabel(item.paidAt, item.receivedAt)}
                        {item.rawSender ? ` • ${item.rawSender}` : ''}
                      </span>
                      {matchedCode ? (
                        <span className="px-2 py-0.5 rounded-md font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                          Matched • {matchedCode}
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-md font-bold bg-amber-50 text-amber-800 border border-amber-200">
                          Unmatched • Ready
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
