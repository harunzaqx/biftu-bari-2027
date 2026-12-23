import React, {useCallback, useEffect, useState} from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Loader2,
  RefreshCw,
  Send,
  Users,
  Webhook,
} from 'lucide-react';
import {useSchool} from '../context/SchoolContext';
import {
  callAdminTelegramSetup,
  type TelegramBotStatusResult,
} from '../services/adminToolsService';
import {resolveEffectiveCloudSyncConfig} from '../utils/cloudSyncConfig';

export const TelegramBotControlCard: React.FC = () => {
  const {isAdmin, session, settings, isOnline, showToast} = useSchool();
  const [status, setStatus] = useState<TelegramBotStatusResult | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [syncingWebhook, setSyncingWebhook] = useState(false);
  const [sendingTest, setSendingTest] = useState(false);
  const [feedback, setFeedback] = useState<{ok: boolean; text: string} | null>(null);

  const effectiveSync = resolveEffectiveCloudSyncConfig(settings.cloudSync);
  const syncReady =
    effectiveSync.provider === 'cloudflare-worker' &&
    Boolean(effectiveSync.endpointUrl?.trim()) &&
    Boolean(effectiveSync.publicKey?.trim());
  const roleHeader: 'Admin' | 'MASTER_ADMIN' =
    session.role === 'MASTER_ADMIN' ? 'MASTER_ADMIN' : 'Admin';

  const loadStatus = useCallback(async () => {
    if (!isAdmin || !syncReady || !isOnline) return;
    setLoadingStatus(true);
    try {
      const res = await callAdminTelegramSetup(
        effectiveSync,
        settings.deviceId,
        'status',
        roleHeader,
      );
      setStatus(res);
    } finally {
      setLoadingStatus(false);
    }
  }, [effectiveSync, isAdmin, isOnline, roleHeader, settings.deviceId, syncReady]);

  useEffect(() => {
    if (isAdmin && syncReady && isOnline) {
      void loadStatus();
    }
  }, [isAdmin, syncReady, isOnline]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!isAdmin) return null;

  const handleSyncWebhook = async () => {
    setSyncingWebhook(true);
    setFeedback(null);
    try {
      const res = await callAdminTelegramSetup(
        effectiveSync,
        settings.deviceId,
        'setup',
        roleHeader,
      );
      setStatus(res);
      if (res.ok && res.configured && res.webhookSynced) {
        const msg = res.botUsername
          ? `Webhook synced for @${res.botUsername}.`
          : 'Telegram bot webhook registered and synced.';
        setFeedback({ok: true, text: msg});
        showToast(msg);
      } else {
        const msg =
          res.error ||
          res.message ||
          'Check Worker Telegram secrets before registering the webhook.';
        setFeedback({ok: false, text: msg});
        showToast(msg);
      }
    } finally {
      setSyncingWebhook(false);
    }
  };

  const handleTestAlert = async () => {
    setSendingTest(true);
    setFeedback(null);
    try {
      const res = await callAdminTelegramSetup(
        effectiveSync,
        settings.deviceId,
        'test_alert',
        roleHeader,
      );
      if (res.ok && res.testAlertSent) {
        const msg = 'Test alert delivered to Admin Telegram chat.';
        setFeedback({ok: true, text: msg});
        showToast(msg);
      } else {
        const msg =
          res.error ||
          'Failed to send test alert. Verify TELEGRAM_ADMIN_CHAT_ID secret on the Worker.';
        setFeedback({ok: false, text: msg});
        showToast(msg);
      }
    } finally {
      setSendingTest(false);
    }
  };

  const connected = Boolean(status?.ok && status.configured && status.botUsername);
  const secretsNotSet =
    status !== null && (!status.botTokenConfigured || !status.webhookSecretConfigured);
  const linkedStudents = status?.linkedCounts?.students ?? 0;
  const linkedStaff =
    (status?.linkedCounts?.teachers ?? 0) + (status?.linkedCounts?.admins ?? 0);

  return (
    <div
      className="rounded-2xl border p-4 space-y-3"
      style={{
        backgroundColor: 'var(--surface-elevated)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      <div className="flex flex-wrap items-start justify-between gap-2.5">
        <div className="flex items-start gap-2.5 min-w-0">
          <div
            className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
            style={{backgroundColor: 'var(--brand-tint)', color: 'var(--brand-primary)'}}
          >
            <Bot className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h4 className="text-sm font-bold leading-tight">Telegram Companion Bot</h4>
            <p className="text-xs mt-0.5 break-words" style={{color: 'var(--text-muted)'}}>
              Trilingual bot (Afaan Oromo, Amharic, English) for application status, ENR ID lookup, marks, tasks, and instant Admin alerts.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void loadStatus()}
          disabled={loadingStatus || !syncReady || !isOnline}
          className="bb-btn-secondary min-h-[44px] px-3 text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loadingStatus ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {/* Live Status Summary */}
      <div
        className="rounded-xl border p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs"
        style={{
          backgroundColor: 'var(--surface-card)',
          borderColor: connected
            ? 'var(--status-success-border)'
            : secretsNotSet
              ? 'var(--status-warning-border)'
              : 'var(--border-subtle)',
        }}
      >
        <div className="flex items-center gap-2 min-w-0">
          {connected ? (
            <CheckCircle2
              className="w-4 h-4 shrink-0"
              style={{color: 'var(--status-success-text)'}}
            />
          ) : (
            <AlertTriangle
              className="w-4 h-4 shrink-0"
              style={{
                color: secretsNotSet ? 'var(--status-warning-text)' : 'var(--text-muted)',
              }}
            />
          )}
          <div className="min-w-0">
            <div className="font-semibold break-words">
              {!syncReady
                ? 'Cloud Worker Not Configured'
                : loadingStatus && !status
                  ? 'Checking Telegram Bot status…'
                  : connected
                    ? `Connected • @${status?.botUsername}`
                    : secretsNotSet
                      ? 'Secrets Not Set'
                      : status?.error || 'Status unavailable'}
            </div>
            <div className="text-[11px] mt-0.5 break-words" style={{color: 'var(--text-muted)'}}>
              {connected
                ? status?.webhookSynced
                  ? 'Webhook synced and verified'
                  : 'Bot reachable — click Register / Sync Webhook to attach route'
                : secretsNotSet
                  ? 'Set TELEGRAM_BOT_TOKEN & TELEGRAM_WEBHOOK_SECRET via Wrangler secrets'
                  : 'Check online Worker connection and tap Refresh'}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 tabular-data shrink-0">
          <span className="inline-flex items-center gap-1.5 font-medium">
            <Users className="w-3.5 h-3.5" style={{color: 'var(--brand-accent)'}} />
            <span>Students: {linkedStudents}</span>
          </span>
          <span className="inline-flex items-center gap-1.5 font-medium">
            <Users className="w-3.5 h-3.5" style={{color: 'var(--brand-primary)'}} />
            <span>Staff: {linkedStaff}</span>
          </span>
        </div>
      </div>

      {feedback && (
        <div
          className="rounded-xl border px-3 py-2 text-xs font-medium break-words"
          style={{
            backgroundColor: feedback.ok
              ? 'var(--status-success-bg)'
              : 'var(--status-warning-bg)',
            borderColor: feedback.ok
              ? 'var(--status-success-border)'
              : 'var(--status-warning-border)',
            color: feedback.ok
              ? 'var(--status-success-text)'
              : 'var(--status-warning-text)',
          }}
        >
          {feedback.text}
        </div>
      )}

      <div className="flex flex-col sm:flex-row flex-wrap gap-2">
        <button
          type="button"
          onClick={() => void handleSyncWebhook()}
          disabled={syncingWebhook || !syncReady || !isOnline}
          className="bb-btn-primary min-h-[44px] w-full sm:w-auto px-3.5 text-xs font-semibold inline-flex items-center justify-center gap-2"
        >
          {syncingWebhook ? (
            <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
          ) : (
            <Webhook className="w-4 h-4 shrink-0" />
          )}
          <span>Register / Sync Webhook</span>
        </button>

        <button
          type="button"
          onClick={() => void handleTestAlert()}
          disabled={sendingTest || !syncReady || !isOnline}
          className="bb-btn-secondary min-h-[44px] w-full sm:w-auto px-3.5 text-xs font-semibold inline-flex items-center justify-center gap-2"
        >
          {sendingTest ? (
            <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
          ) : (
            <Send className="w-4 h-4 shrink-0" />
          )}
          <span>Send Test Alert to Admin Chat</span>
        </button>
      </div>
    </div>
  );
};
