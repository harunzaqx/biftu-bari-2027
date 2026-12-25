import React, {useCallback, useEffect, useRef, useState} from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Film,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  RotateCcw,
  Save,
  Send,
  Sparkles,
  Trash2,
  Upload,
  Users,
  Webhook,
} from 'lucide-react';
import {useSchool} from '../context/SchoolContext';
import {
  callAdminTelegramSetup,
  deleteTelegramCelebrationSticker,
  deleteTelegramGuideMedia,
  deleteTelegramLogoAnimation,
  resetTelegramSectionCard,
  uploadTelegramCelebrationSticker,
  uploadTelegramGuideMedia,
  uploadTelegramLogoAnimation,
  uploadTelegramSectionCard,
  type TelegramBotStatusResult,
  type TelegramSectionCardEntry,
} from '../services/adminToolsService';
import {resolveEffectiveCloudSyncConfig} from '../utils/cloudSyncConfig';

interface CardSlotDef {
  slot: string;
  label: string;
  description: string;
  group: 'core' | 'registration' | 'portals' | 'guides';
}

const CARD_SLOT_GROUPS: Array<{
  key: 'core' | 'registration' | 'portals' | 'guides';
  title: string;
}> = [
  {key: 'core', title: 'Core Menus'},
  {key: 'registration', title: 'Registration Steps 1–4'},
  {key: 'portals', title: 'Student & Teacher Portals'},
  {key: 'guides', title: 'Public Guides & Lookups'},
];

const CARD_SLOTS: CardSlotDef[] = [
  {slot: 'welcome', label: '/start Welcome', description: 'Trilingual greeting (overrides animated logo when set)', group: 'core'},
  {slot: 'menu', label: 'Main Menu HUD', description: 'Biftu Bari Digital Campus OS dashboard', group: 'core'},
  {slot: 'register_home', label: 'Step 0/4 • Start', description: 'New vs Returning student gate', group: 'registration'},
  {slot: 'register_step1_category', label: 'Step 1/4 • Category', description: 'Grade 9 / Transferred / ENR ID', group: 'registration'},
  {slot: 'register_step2_codes', label: 'Step 2/4 • Codes', description: 'G8 code, OEB ID, grade & stream', group: 'registration'},
  {slot: 'register_step3_personal', label: 'Step 3/4 • Profile', description: 'Name, E.C. DOB, address & password', group: 'registration'},
  {slot: 'register_step4_selfie', label: 'Step 4.1/4 • Selfie', description: 'Front-facing portrait quality guide', group: 'registration'},
  {slot: 'register_step4_documents', label: 'Step 4.2/4 • Docs', description: 'Ministry card & school transcript', group: 'registration'},
  {slot: 'register_step4_payment', label: 'Step 4.3/4 • Payment', description: 'Bank fee receipt & FT reference', group: 'registration'},
  {slot: 'register_preview', label: 'Final Preview', description: 'Confirm & submit summary card', group: 'registration'},
  {slot: 'student_login', label: 'Student Login', description: 'Portal ID & password link step', group: 'portals'},
  {slot: 'student_marks', label: 'Student Marks', description: 'Semester academic ledger header', group: 'portals'},
  {slot: 'student_tasks', label: 'Student Tasks', description: 'Section notes & assignments header', group: 'portals'},
  {slot: 'teacher_portal', label: 'Teacher Portal', description: 'Staff link & assigned classes card', group: 'portals'},
  {slot: 'status_tracker', label: 'Status Tracker', description: 'APP-... application telemetry', group: 'guides'},
  {slot: 'find_enr_id', label: 'Find ENR ID', description: 'Returning student ID lookup', group: 'guides'},
  {slot: 'guide', label: 'Registration Guide', description: '/guide step-by-step banner', group: 'guides'},
  {slot: 'about', label: 'About School', description: '/about & /verify public banner', group: 'guides'},
];

export const TelegramBotControlCard: React.FC = () => {
  const {isAdmin, session, settings, updateSettings, isOnline, showToast} = useSchool();
  const [status, setStatus] = useState<TelegramBotStatusResult | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [syncingWebhook, setSyncingWebhook] = useState(false);
  const [sendingTest, setSendingTest] = useState(false);
  const [savingMedia, setSavingMedia] = useState(false);
  const [uploadingGuide, setUploadingGuide] = useState(false);
  const [removingGuide, setRemovingGuide] = useState(false);
  const [uploadingLogoAnim, setUploadingLogoAnim] = useState(false);
  const [removingLogoAnim, setRemovingLogoAnim] = useState(false);
  const [uploadingCelebrationSticker, setUploadingCelebrationSticker] = useState(false);
  const [removingCelebrationSticker, setRemovingCelebrationSticker] = useState(false);
  const [busyCardSlot, setBusyCardSlot] = useState<string | null>(null);
  const [sectionMedia, setSectionMedia] = useState<Record<string, TelegramSectionCardEntry>>(
    settings.telegramSectionMedia || {},
  );
  const [feedback, setFeedback] = useState<{ok: boolean; text: string} | null>(null);

  const [welcomeStickerId, setWelcomeStickerId] = useState(
    settings.telegramWelcomeStickerId || '',
  );
  const [successAnimationId, setSuccessAnimationId] = useState(
    settings.telegramSuccessAnimationId || '',
  );
  const [celebrationStickerId, setCelebrationStickerId] = useState(
    settings.telegramCelebrationStickerId || '',
  );
  const [guideVideoFileId, setGuideVideoFileId] = useState(
    settings.telegramGuideVideoFileId || '',
  );
  const [logoAnimationFileId, setLogoAnimationFileId] = useState(
    settings.telegramLogoAnimationFileId || '',
  );
  const guideFileInputRef = useRef<HTMLInputElement | null>(null);
  const logoAnimInputRef = useRef<HTMLInputElement | null>(null);
  const celebrationStickerInputRef = useRef<HTMLInputElement | null>(null);
  const cardInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const [slotPreviews, setSlotPreviews] = useState<
    Record<string, {url: string; isVideo: boolean}>
  >({});
  const slotPreviewUrlsRef = useRef<Record<string, string>>({});

  useEffect(() => {
    const urlMap = slotPreviewUrlsRef.current;
    return () => {
      Object.values(urlMap).forEach((u) => URL.revokeObjectURL(u));
    };
  }, []);

  const effectiveSync = resolveEffectiveCloudSyncConfig(settings.cloudSync);
  const syncReady =
    effectiveSync.provider === 'cloudflare-worker' &&
    Boolean(effectiveSync.endpointUrl?.trim()) &&
    Boolean(effectiveSync.publicKey?.trim());
  const roleHeader: 'Admin' | 'MASTER_ADMIN' =
    session.role === 'MASTER_ADMIN' ? 'MASTER_ADMIN' : 'Admin';

  const applyServerMediaConfig = useCallback(
    (res: TelegramBotStatusResult) => {
      if (res.mediaConfig) {
        setWelcomeStickerId(res.mediaConfig.welcomeStickerId || '');
        setSuccessAnimationId(res.mediaConfig.successAnimationId || '');
        setCelebrationStickerId(res.mediaConfig.celebrationStickerId || '');
        setGuideVideoFileId(res.mediaConfig.guideVideoFileId || '');
        setLogoAnimationFileId(res.mediaConfig.logoAnimationFileId || '');
      }
      if (res.sectionMedia) {
        setSectionMedia(res.sectionMedia);
      }
    },
    [],
  );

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
      applyServerMediaConfig(res);
    } finally {
      setLoadingStatus(false);
    }
  }, [
    applyServerMediaConfig,
    effectiveSync,
    isAdmin,
    isOnline,
    roleHeader,
    settings.deviceId,
    syncReady,
  ]);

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
      applyServerMediaConfig(res);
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

  const handleSaveMediaConfig = async () => {
    setSavingMedia(true);
    setFeedback(null);
    try {
      const cleanWelcome = welcomeStickerId.trim();
      const cleanSuccess = successAnimationId.trim();
      const cleanCelebrationSticker = celebrationStickerId.trim();
      const cleanGuideFileId = guideVideoFileId.trim();
      const cleanLogoFileId = logoAnimationFileId.trim();
      const currentR2Key =
        status?.mediaConfig?.guideVideoR2Key || settings.telegramGuideVideoR2Key || '';
      const currentLogoR2Key =
        status?.mediaConfig?.logoAnimationR2Key || settings.telegramLogoAnimationR2Key || '';
      const currentCelebrationR2Key = status?.mediaConfig?.celebrationStickerR2Key || '';

      const res = await callAdminTelegramSetup(
        effectiveSync,
        settings.deviceId,
        'save_media',
        roleHeader,
        {
          welcomeStickerId: cleanWelcome,
          successAnimationId: cleanSuccess,
          celebrationStickerId: cleanCelebrationSticker,
          celebrationStickerR2Key: currentCelebrationR2Key,
          guideVideoFileId: cleanGuideFileId,
          guideVideoR2Key: currentR2Key,
          logoAnimationFileId: cleanLogoFileId,
          logoAnimationR2Key: currentLogoR2Key,
        },
      );
      if (res.ok && res.mediaSaved) {
        if (res.mediaConfig) {
          setStatus((prev) => (prev ? {...prev, mediaConfig: res.mediaConfig} : prev));
        }
        updateSettings({
          telegramWelcomeStickerId: cleanWelcome,
          telegramSuccessAnimationId: cleanSuccess,
          telegramCelebrationStickerId: cleanCelebrationSticker,
          telegramGuideVideoFileId: cleanGuideFileId,
          telegramGuideVideoR2Key: res.mediaConfig?.guideVideoR2Key ?? currentR2Key,
          telegramLogoAnimationFileId: cleanLogoFileId,
          telegramLogoAnimationR2Key: res.mediaConfig?.logoAnimationR2Key ?? currentLogoR2Key,
        });
        const msg = 'Telegram rich media & animated logo settings saved.';
        setFeedback({ok: true, text: msg});
        showToast(msg);
      } else {
        const msg = res.error || 'Could not save Telegram rich media settings.';
        setFeedback({ok: false, text: msg});
        showToast(msg);
      }
    } finally {
      setSavingMedia(false);
    }
  };

  const handleLogoAnimFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      const msg = 'Animated /start logo must be 5 MB or smaller (.mp4 or .gif).';
      setFeedback({ok: false, text: msg});
      showToast(msg);
      return;
    }
    setUploadingLogoAnim(true);
    setFeedback(null);
    try {
      const res = await uploadTelegramLogoAnimation(
        effectiveSync,
        settings.deviceId,
        file,
        roleHeader,
      );
      if (res.ok) {
        updateSettings({
          telegramLogoAnimationR2Key: 'branding/biftu-bari-logo.mp4',
          ...(res.fileId ? {telegramLogoAnimationFileId: res.fileId} : {}),
        });
        if (res.fileId) {
          setLogoAnimationFileId(res.fileId);
        }
        await loadStatus();
        const msg = res.primedOnTelegram
          ? 'Animated /start logo uploaded and cached on Telegram CDN.'
          : 'Animated /start logo uploaded to private R2 (will cache file_id on first /start).';
        setFeedback({ok: true, text: msg});
        showToast(msg);
      } else {
        const msg = res.error || 'Could not upload animated /start logo.';
        setFeedback({ok: false, text: msg});
        showToast(msg);
      }
    } finally {
      setUploadingLogoAnim(false);
    }
  };

  const handleRemoveLogoAnim = async () => {
    setRemovingLogoAnim(true);
    setFeedback(null);
    try {
      const res = await deleteTelegramLogoAnimation(
        effectiveSync,
        settings.deviceId,
        roleHeader,
      );
      if (res.ok) {
        setLogoAnimationFileId('');
        updateSettings({
          telegramLogoAnimationR2Key: '',
          telegramLogoAnimationFileId: '',
        });
        setStatus((prev) =>
          prev
            ? {
                ...prev,
                mediaConfig: {
                  ...prev.mediaConfig,
                  logoAnimationR2Key: undefined,
                  logoAnimationFileId: undefined,
                  logoAnimationSize: undefined,
                  logoAnimationContentType: undefined,
                },
              }
            : prev,
        );
        const msg = 'Animated /start logo removed. /start will show standard text welcome.';
        setFeedback({ok: true, text: msg});
        showToast(msg);
      } else {
        const msg = res.error || 'Could not remove animated /start logo.';
        setFeedback({ok: false, text: msg});
        showToast(msg);
      }
    } finally {
      setRemovingLogoAnim(false);
    }
  };

  const handleGuideFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 12 * 1024 * 1024) {
      const msg = 'Guide video or GIF must be 12 MB or smaller.';
      setFeedback({ok: false, text: msg});
      showToast(msg);
      return;
    }
    setUploadingGuide(true);
    setFeedback(null);
    try {
      const res = await uploadTelegramGuideMedia(
        effectiveSync,
        settings.deviceId,
        file,
        roleHeader,
      );
      if (res.ok) {
        updateSettings({telegramGuideVideoR2Key: 'branding/telegramGuideMedia'});
        await loadStatus();
        const msg = 'Guide video / GIF uploaded for /guide command.';
        setFeedback({ok: true, text: msg});
        showToast(msg);
      } else {
        const msg = res.error || 'Could not upload guide media.';
        setFeedback({ok: false, text: msg});
        showToast(msg);
      }
    } finally {
      setUploadingGuide(false);
    }
  };

  const handleRemoveGuideClip = async () => {
    setRemovingGuide(true);
    setFeedback(null);
    try {
      const res = await deleteTelegramGuideMedia(effectiveSync, settings.deviceId, roleHeader);
      if (res.ok) {
        updateSettings({telegramGuideVideoR2Key: ''});
        setStatus((prev) =>
          prev
            ? {
                ...prev,
                mediaConfig: {
                  ...prev.mediaConfig,
                  guideVideoR2Key: undefined,
                  guideMediaSize: undefined,
                  guideMediaContentType: undefined,
                },
              }
            : prev,
        );
        const msg = 'Guide video / GIF removed from R2 storage.';
        setFeedback({ok: true, text: msg});
        showToast(msg);
      } else {
        const msg = res.error || 'Could not remove guide clip.';
        setFeedback({ok: false, text: msg});
        showToast(msg);
      }
    } finally {
      setRemovingGuide(false);
    }
  };

  const handleCelebrationStickerFileSelected = async (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      const msg = 'Celebration sticker must be 2 MB or smaller (.webp or .tgs).';
      setFeedback({ok: false, text: msg});
      showToast(msg);
      return;
    }
    setUploadingCelebrationSticker(true);
    setFeedback(null);
    try {
      const res = await uploadTelegramCelebrationSticker(
        effectiveSync,
        settings.deviceId,
        file,
        roleHeader,
      );
      if (res.ok) {
        if (res.fileId) {
          setCelebrationStickerId(res.fileId);
          updateSettings({telegramCelebrationStickerId: res.fileId});
        }
        await loadStatus();
        const msg = res.primedOnTelegram
          ? 'Celebration sticker uploaded and cached on Telegram CDN.'
          : 'Celebration sticker stored in private R2 (will cache file_id on first send).';
        setFeedback({ok: true, text: msg});
        showToast(msg);
      } else {
        const msg = res.error || 'Could not upload celebration sticker.';
        setFeedback({ok: false, text: msg});
        showToast(msg);
      }
    } finally {
      setUploadingCelebrationSticker(false);
    }
  };

  const handleRemoveCelebrationSticker = async () => {
    setRemovingCelebrationSticker(true);
    setFeedback(null);
    try {
      const res = await deleteTelegramCelebrationSticker(
        effectiveSync,
        settings.deviceId,
        roleHeader,
      );
      if (res.ok) {
        setCelebrationStickerId('');
        updateSettings({telegramCelebrationStickerId: ''});
        setStatus((prev) =>
          prev
            ? {
                ...prev,
                mediaConfig: {
                  ...prev.mediaConfig,
                  celebrationStickerId: undefined,
                  celebrationStickerR2Key: undefined,
                  celebrationStickerSize: undefined,
                  celebrationStickerContentType: undefined,
                },
              }
            : prev,
        );
        const msg = 'Celebration sticker removed.';
        setFeedback({ok: true, text: msg});
        showToast(msg);
      } else {
        const msg = res.error || 'Could not remove celebration sticker.';
        setFeedback({ok: false, text: msg});
        showToast(msg);
      }
    } finally {
      setRemovingCelebrationSticker(false);
    }
  };

  const handleCardFileSelected = async (
    slot: string,
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      const msg = 'Card banner must be 5 MB or smaller (.png, .jpg, .webp, .gif, or .mp4).';
      setFeedback({ok: false, text: msg});
      showToast(msg);
      return;
    }
    setBusyCardSlot(slot);
    setFeedback(null);
    try {
      const res = await uploadTelegramSectionCard(
        effectiveSync,
        settings.deviceId,
        slot,
        file,
        roleHeader,
      );
      if (res.ok) {
        if (res.sectionMedia) {
          setSectionMedia(res.sectionMedia);
          updateSettings({telegramSectionMedia: res.sectionMedia});
        }
        const prevUrl = slotPreviewUrlsRef.current[slot];
        if (prevUrl) URL.revokeObjectURL(prevUrl);
        const nextUrl = URL.createObjectURL(file);
        slotPreviewUrlsRef.current[slot] = nextUrl;
        setSlotPreviews((prev) => ({
          ...prev,
          [slot]: {url: nextUrl, isVideo: file.type === 'video/mp4'},
        }));
        const msg = `Custom banner saved for ${slot}${res.primedOnTelegram ? ' & cached on Telegram CDN.' : '.'}`;
        setFeedback({ok: true, text: msg});
        showToast(msg);
      } else {
        const msg = res.error || `Could not upload custom banner for ${slot}.`;
        setFeedback({ok: false, text: msg});
        showToast(msg);
      }
    } finally {
      setBusyCardSlot(null);
    }
  };

  const handleResetCardSlot = async (slot: string) => {
    setBusyCardSlot(slot);
    setFeedback(null);
    try {
      const res = await resetTelegramSectionCard(
        effectiveSync,
        settings.deviceId,
        slot,
        roleHeader,
      );
      if (res.ok) {
        if (res.sectionMedia) {
          setSectionMedia(res.sectionMedia);
          updateSettings({telegramSectionMedia: res.sectionMedia});
        }
        const prevUrl = slotPreviewUrlsRef.current[slot];
        if (prevUrl) {
          URL.revokeObjectURL(prevUrl);
          delete slotPreviewUrlsRef.current[slot];
        }
        setSlotPreviews((prev) => {
          const next = {...prev};
          delete next[slot];
          return next;
        });
        const msg = `Restored automatic navy-and-gold banner for ${slot}.`;
        setFeedback({ok: true, text: msg});
        showToast(msg);
      } else {
        const msg = res.error || `Could not reset banner for ${slot}.`;
        setFeedback({ok: false, text: msg});
        showToast(msg);
      }
    } finally {
      setBusyCardSlot(null);
    }
  };

  const connected = Boolean(status?.ok && status.configured && status.botUsername);
  const secretsNotSet =
    status !== null && (!status.botTokenConfigured || !status.webhookSecretConfigured);
  const linkedStudents = status?.linkedCounts?.students ?? 0;
  const linkedStaff =
    (status?.linkedCounts?.teachers ?? 0) + (status?.linkedCounts?.admins ?? 0);
  const hasGuideR2Clip = Boolean(
    status?.mediaConfig?.guideVideoR2Key || status?.mediaConfig?.guideMediaSize,
  );
  const guideSizeLabel = status?.mediaConfig?.guideMediaSize
    ? `${(status.mediaConfig.guideMediaSize / (1024 * 1024)).toFixed(2)} MB`
    : 'Uploaded';
  const hasLogoAnimation = Boolean(
    status?.mediaConfig?.logoAnimationR2Key ||
      status?.mediaConfig?.logoAnimationSize ||
      status?.mediaConfig?.logoAnimationFileId ||
      logoAnimationFileId.trim(),
  );
  const logoSizeLabel = status?.mediaConfig?.logoAnimationSize
    ? `${(status.mediaConfig.logoAnimationSize / (1024 * 1024)).toFixed(2)} MB`
    : 'Ready';
  const hasCelebrationSticker = Boolean(
    status?.mediaConfig?.celebrationStickerId ||
      status?.mediaConfig?.celebrationStickerR2Key ||
      status?.mediaConfig?.celebrationStickerSize ||
      celebrationStickerId.trim(),
  );
  const celebrationStickerSizeLabel = status?.mediaConfig?.celebrationStickerSize
    ? `${Math.max(1, Math.round(status.mediaConfig.celebrationStickerSize / 1024))} KB`
    : 'Ready';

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

      {/* Bot Rich Media & Stickers (Admin & MASTER_ADMIN only) */}
      <div
        className="rounded-xl border p-3.5 space-y-3"
        style={{
          backgroundColor: 'var(--surface-card)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className="flex items-start gap-2 min-w-0">
          <Sparkles
            className="w-4 h-4 shrink-0 mt-0.5"
            style={{color: 'var(--brand-accent)'}}
          />
          <div className="min-w-0">
            <h5 className="text-xs font-bold leading-tight">Bot Rich Media &amp; Stickers</h5>
            <p className="text-[11px] mt-0.5 break-words" style={{color: 'var(--text-muted)'}}>
              Configure optional greeting stickers, approval/submission celebrations, and the short /guide walkthrough clip. Leave blank to send text-only replies.
            </p>
          </div>
        </div>

        {/* R2 Animated /start Logo (.mp4 or .gif, max 5 MB) */}
        <div
          className="rounded-lg border p-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
          style={{borderColor: 'var(--border-subtle)', backgroundColor: 'var(--surface-elevated)'}}
        >
          <div className="flex items-center gap-2 min-w-0">
            <Film className="w-4 h-4 shrink-0" style={{color: 'var(--brand-accent)'}} />
            <div className="min-w-0 text-xs">
              <div className="font-semibold break-words">
                Animated /start Logo (.mp4 or .gif)
              </div>
              <div className="text-[11px] break-words" style={{color: 'var(--text-muted)'}}>
                {hasLogoAnimation
                  ? `Active (${logoSizeLabel} · ${logoAnimationFileId.trim() ? 'Telegram CDN cached' : 'R2 stream ready'})`
                  : 'Not uploaded (max 5 MB) · or send biftu-bari-logo.mp4 (≤ 20 MB) with /setlogo'}
              </div>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-2 shrink-0">
            <input
              ref={logoAnimInputRef}
              type="file"
              accept="video/mp4,image/gif"
              className="hidden"
              onChange={(e) => void handleLogoAnimFileSelected(e)}
            />
            <button
              type="button"
              onClick={() => logoAnimInputRef.current?.click()}
              disabled={uploadingLogoAnim || !syncReady || !isOnline}
              className="bb-btn-secondary min-h-[44px] px-3 text-xs font-semibold inline-flex items-center justify-center gap-1.5"
            >
              {uploadingLogoAnim ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Upload className="w-3.5 h-3.5" />
              )}
              <span>{hasLogoAnimation ? 'Replace Logo' : 'Upload Logo'}</span>
            </button>
            {hasLogoAnimation && (
              <button
                type="button"
                onClick={() => void handleRemoveLogoAnim()}
                disabled={removingLogoAnim || !syncReady || !isOnline}
                className="bb-btn-secondary min-h-[44px] px-3 text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                style={{color: 'var(--status-danger-text)'}}
              >
                {removingLogoAnim ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
                <span>Remove</span>
              </button>
            )}
          </div>
        </div>

        {/* R2 Guide Video / GIF Upload */}
        <div
          className="rounded-lg border p-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
          style={{borderColor: 'var(--border-subtle)', backgroundColor: 'var(--surface-elevated)'}}
        >
          <div className="flex items-center gap-2 min-w-0">
            <Film className="w-4 h-4 shrink-0" style={{color: 'var(--brand-primary)'}} />
            <div className="min-w-0 text-xs">
              <div className="font-semibold break-words">
                /guide Tutorial Clip (.mp4 or .gif)
              </div>
              <div className="text-[11px] break-words" style={{color: 'var(--text-muted)'}}>
                {hasGuideR2Clip
                  ? `Stored in private R2 (${guideSizeLabel} · ${status?.mediaConfig?.guideMediaContentType || 'video/mp4'})`
                  : 'No clip uploaded (max 12 MB)'}
              </div>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-2 shrink-0">
            <input
              ref={guideFileInputRef}
              type="file"
              accept="video/mp4,image/gif,image/webp"
              className="hidden"
              onChange={(e) => void handleGuideFileSelected(e)}
            />
            <button
              type="button"
              onClick={() => guideFileInputRef.current?.click()}
              disabled={uploadingGuide || !syncReady || !isOnline}
              className="bb-btn-secondary min-h-[44px] px-3 text-xs font-semibold inline-flex items-center justify-center gap-1.5"
            >
              {uploadingGuide ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Upload className="w-3.5 h-3.5" />
              )}
              <span>{hasGuideR2Clip ? 'Replace Clip' : 'Upload Clip'}</span>
            </button>
            {hasGuideR2Clip && (
              <button
                type="button"
                onClick={() => void handleRemoveGuideClip()}
                disabled={removingGuide || !syncReady || !isOnline}
                className="bb-btn-secondary min-h-[44px] px-3 text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                style={{color: 'var(--status-danger-text)'}}
              >
                {removingGuide ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
                <span>Remove</span>
              </button>
            )}
          </div>
        </div>

        {/* Optional Celebration Sticker (.webp / .tgs) */}
        <div
          className="rounded-lg border p-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
          style={{borderColor: 'var(--border-subtle)', backgroundColor: 'var(--surface-elevated)'}}
        >
          <div className="flex items-center gap-2 min-w-0">
            <Sparkles className="w-4 h-4 shrink-0" style={{color: 'var(--brand-accent)'}} />
            <div className="min-w-0 text-xs">
              <div className="font-semibold break-words">
                Celebration Sticker (.webp or .tgs)
              </div>
              <div className="text-[11px] break-words" style={{color: 'var(--text-muted)'}}>
                {hasCelebrationSticker
                  ? `Active (${celebrationStickerSizeLabel} · ${celebrationStickerId.trim() ? 'Telegram CDN cached' : 'R2 stream ready'})`
                  : 'Not set (max 2 MB) · or send any sticker in Admin chat with /setsticker'}
              </div>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-2 shrink-0">
            <input
              ref={celebrationStickerInputRef}
              type="file"
              accept="image/webp,.webp,.tgs,application/x-tgsticker"
              className="hidden"
              onChange={(e) => void handleCelebrationStickerFileSelected(e)}
            />
            <button
              type="button"
              onClick={() => celebrationStickerInputRef.current?.click()}
              disabled={uploadingCelebrationSticker || !syncReady || !isOnline}
              className="bb-btn-secondary min-h-[44px] px-3 text-xs font-semibold inline-flex items-center justify-center gap-1.5"
            >
              {uploadingCelebrationSticker ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Upload className="w-3.5 h-3.5" />
              )}
              <span>{hasCelebrationSticker ? 'Replace Sticker' : 'Upload Sticker'}</span>
            </button>
            {hasCelebrationSticker && (
              <button
                type="button"
                onClick={() => void handleRemoveCelebrationSticker()}
                disabled={removingCelebrationSticker || !syncReady || !isOnline}
                className="bb-btn-secondary min-h-[44px] px-3 text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                style={{color: 'var(--status-danger-text)'}}
              >
                {removingCelebrationSticker ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
                <span>Remove</span>
              </button>
            )}
          </div>
        </div>

        {/* Optional Telegram file_ids */}
        <div className="grid grid-cols-1 gap-2.5">
          <label className="block space-y-1">
            <span className="text-[11px] font-semibold block">
              /start Animated Logo Telegram file_id (Auto-cached or paste manually)
            </span>
            <input
              type="text"
              value={logoAnimationFileId}
              onChange={(e) => setLogoAnimationFileId(e.target.value)}
              placeholder="Cached automatically after upload or /setlogo"
              className="bb-input w-full min-h-[44px] text-xs font-mono"
              maxLength={220}
            />
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] font-semibold block">
              Celebration Sticker Telegram file_id (Auto-cached via /setsticker or upload)
            </span>
            <input
              type="text"
              value={celebrationStickerId}
              onChange={(e) => setCelebrationStickerId(e.target.value)}
              placeholder="Plays on registration, portal link & approval (CAACAg...)"
              className="bb-input w-full min-h-[44px] text-xs font-mono"
              maxLength={220}
            />
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] font-semibold block">
              /start Welcome Sticker file_id (.webp / .tgs)
            </span>
            <input
              type="text"
              value={welcomeStickerId}
              onChange={(e) => setWelcomeStickerId(e.target.value)}
              placeholder="Optional Telegram sticker file_id (CAACAg...)"
              className="bb-input w-full min-h-[44px] text-xs font-mono"
              maxLength={220}
            />
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] font-semibold block">
              Submission &amp; Approval Celebration GIF / Sticker file_id (Fallback)
            </span>
            <input
              type="text"
              value={successAnimationId}
              onChange={(e) => setSuccessAnimationId(e.target.value)}
              placeholder="Optional GIF, MP4, or animated sticker file_id"
              className="bb-input w-full min-h-[44px] text-xs font-mono"
              maxLength={220}
            />
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] font-semibold block">
              /guide Video Telegram file_id (Overrides R2 upload if set)
            </span>
            <input
              type="text"
              value={guideVideoFileId}
              onChange={(e) => setGuideVideoFileId(e.target.value)}
              placeholder="Optional Telegram video or animation file_id"
              className="bb-input w-full min-h-[44px] text-xs font-mono"
              maxLength={220}
            />
          </label>
        </div>

        <button
          type="button"
          onClick={() => void handleSaveMediaConfig()}
          disabled={savingMedia || !syncReady || !isOnline}
          className="bb-btn-primary min-h-[44px] w-full sm:w-auto px-3.5 text-xs font-semibold inline-flex items-center justify-center gap-2"
        >
          {savingMedia ? (
            <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
          ) : (
            <Save className="w-4 h-4 shrink-0" />
          )}
          <span>Save Media Settings</span>
        </button>
      </div>

      {/* All 18 Visual Card Banners (Auto-Generated + Custom Override) */}
      <div
        className="rounded-xl border p-3.5 space-y-3"
        style={{
          backgroundColor: 'var(--surface-card)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className="flex items-start gap-2 min-w-0">
          <ImageIcon
            className="w-4 h-4 shrink-0 mt-0.5"
            style={{color: 'var(--brand-accent)'}}
          />
          <div className="min-w-0">
            <h5 className="text-xs font-bold leading-tight">
              Visual Card Banners (All 18 Bot Screens)
            </h5>
            <p className="text-[11px] mt-0.5 break-words" style={{color: 'var(--text-muted)'}}>
              Every bot screen automatically displays its navy-and-gold banner with zero setup. Upload a custom photo, GIF, or MP4 (≤ 5 MB) to override any slot, or use <code>/cards</code> and <code>/setcard &lt;slot&gt;</code> in Admin Telegram chat.
            </p>
          </div>
        </div>

        <div className="space-y-3">
          {CARD_SLOT_GROUPS.map((group) => {
            const items = CARD_SLOTS.filter((c) => c.group === group.key);
            return (
              <div key={group.key} className="space-y-1.5">
                <div
                  className="text-[11px] font-bold uppercase tracking-wide"
                  style={{color: 'var(--text-muted)'}}
                >
                  {group.title}
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {items.map((item) => {
                    const entry = sectionMedia[item.slot];
                    const isCustom = entry?.source === 'custom';
                    const isBusy = busyCardSlot === item.slot;
                    const badgeLabel = isCustom
                      ? entry?.mediaType === 'animation'
                        ? 'Custom Animation ✓'
                        : 'Custom Photo ✓'
                      : 'Auto Banner Active';
                    return (
                      <div
                        key={item.slot}
                        className="rounded-lg border p-2.5 flex flex-col gap-2 min-w-0"
                        style={{
                          borderColor: isCustom
                            ? 'var(--status-success-border)'
                            : 'var(--border-subtle)',
                          backgroundColor: 'var(--surface-elevated)',
                        }}
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <span className="text-xs font-semibold break-words">
                              {item.label}
                            </span>
                            <span
                              className="text-[10px] font-semibold"
                              style={{
                                color: isCustom
                                  ? 'var(--status-success-text)'
                                  : 'var(--brand-accent)',
                              }}
                            >
                              {badgeLabel}
                            </span>
                          </div>
                          <div
                            className="text-[11px] mt-0.5 break-words"
                            style={{color: 'var(--text-muted)'}}
                          >
                            {item.description} · <code>{item.slot}</code>
                          </div>
                        </div>

                        {slotPreviews[item.slot] && (
                          <div
                            className="rounded-md overflow-hidden border"
                            style={{borderColor: 'var(--border-subtle)'}}
                          >
                            {slotPreviews[item.slot].isVideo ? (
                              <video
                                src={slotPreviews[item.slot].url}
                                className="w-full h-24 object-cover"
                                muted
                                loop
                                playsInline
                                autoPlay
                              />
                            ) : (
                              <img
                                src={slotPreviews[item.slot].url}
                                alt={`${item.label} preview`}
                                className="w-full h-24 object-cover"
                              />
                            )}
                          </div>
                        )}

                        <div className="flex flex-wrap gap-2">
                          <input
                            ref={(el) => {
                              cardInputRefs.current[item.slot] = el;
                            }}
                            type="file"
                            accept="image/png,image/jpeg,image/webp,image/gif,video/mp4"
                            className="hidden"
                            onChange={(e) => void handleCardFileSelected(item.slot, e)}
                          />
                          <button
                            type="button"
                            onClick={() => cardInputRefs.current[item.slot]?.click()}
                            disabled={isBusy || !syncReady || !isOnline}
                            className="bb-btn-secondary min-h-[44px] flex-1 px-2.5 text-[11px] font-semibold inline-flex items-center justify-center gap-1.5"
                          >
                            {isBusy ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                            ) : (
                              <Upload className="w-3.5 h-3.5 shrink-0" />
                            )}
                            <span>{isCustom ? 'Replace' : 'Upload'}</span>
                          </button>
                          {isCustom && (
                            <button
                              type="button"
                              onClick={() => void handleResetCardSlot(item.slot)}
                              disabled={isBusy || !syncReady || !isOnline}
                              className="bb-btn-secondary min-h-[44px] px-2.5 text-[11px] font-semibold inline-flex items-center justify-center gap-1.5"
                              style={{color: 'var(--status-warning-text)'}}
                            >
                              <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                              <span>Reset to Auto</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
