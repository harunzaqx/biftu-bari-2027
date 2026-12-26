import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  Calendar,
  ChevronRight,
  Clock,
  Cloud,
  CloudDownload,
  ExternalLink,
  Eye,
  EyeOff,
  Info,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  MessageCircle,
  Phone,
  QrCode,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Upload,
  User,
  UserPlus,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {useSchool} from '../context/SchoolContext';
import {
  confirmCloudPasswordReset,
  normalizeEndpoint,
  requestCloudPasswordReset,
  type PasswordResetChannel,
} from '../services/syncEngine';
import type {CloudSyncConfig} from '../types/school';
import {
  clampScrimOpacity,
  getEffectiveCampusPhoto,
  readCampusPhotoMirror,
} from '../utils/campusPhoto';
import {
  DEFAULT_CLOUDFLARE_SYNC_URL,
  hasBuildTimeSyncKey,
  resolveCloudflareSyncUrl,
  saveCloudSyncMirror,
  stripTrailingSlash,
} from '../utils/cloudSyncConfig';
import {
  decryptCredentialBundle,
  type EncryptedCredentialBundle,
} from '../utils/crypto';
import {
  formatDualDateWithWeekday,
  msUntilNextLocalMidnight,
} from '../utils/ethiopianDate';
import {getEffectiveSchoolLogo} from '../utils/schoolLogo';
import {
  getTelegramBotDeepLink,
  OFFICIAL_TELEGRAM_BOT_HANDLE,
  OFFICIAL_TELEGRAM_BOT_URL,
} from '../utils/telegramLink';
import {
  useTelegramBackButton,
  useTelegramWebApp,
  verifyTelegramWebAppInitData,
  type TelegramWebAppAuthResult,
} from '../utils/telegramWebApp';
import {OfflineStatusBanner} from './OfflineStatusBanner';
import {TurnstileWidget} from './TurnstileWidget';

type SignInLang = 'en' | 'om' | 'am';

const RESET_NONCE_SS_KEY = 'biftu_bari_reset_nonce_v1';
const RESET_RESEND_UNTIL_SS_KEY = 'biftu_bari_reset_resend_until_v1';
const RESET_LINK_TTL_SEC = 120;

function formatCountdownMmSs(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function generateResetChallengeNonceHex(): string {
  const bytes = new Uint8Array(16);
  window.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

const SIGNIN_COPY: Record<
  SignInLang,
  {
    tagline: string;
    subtitle: string;
    usernameLabel: string;
    passwordLabel: string;
    signInBtn: string;
    forgotBtn: string;
    offlineRecoveryMsg: string;
    recoveryPinNotSetMsg: string;
    recoveryPhoneNotSetMsg: string;
    refreshBtn: string;
    enrollBtn: string;
    enrollSub: string;
    tgTitle: string;
    tgSub: string;
    guideTitle: string;
    guideBody: string;
    aboutTitle: string;
    aboutBody: string;
    resetGuideTitle: string;
    resetGuideBody: string;
    resetGuideSteps: Array<{title: string; body: string}>;
    resetGuideHelpNote: string;
    footerLine: string;
  }
> = {
  en: {
    tagline: 'Learning • Leadership • Excellence',
    subtitle: 'M.B. Sad. 2ffaa Biiftuu Barii • Kore Woreda',
    usernameLabel: 'Username, Gmail, or Student ID',
    passwordLabel: 'Password',
    signInBtn: 'Sign In to Portal',
    forgotBtn: 'Forgot password?',
    offlineRecoveryMsg:
      'Password recovery requires an active internet connection so your Recovery PIN, registered Gmail or phone number, and single-use reset link can be verified securely with the school cloud.',
    recoveryPinNotSetMsg:
      'No Recovery PIN has been set on this account yet. Ask an Administrator to set your Recovery PIN first.',
    recoveryPhoneNotSetMsg:
      'No Recovery Phone Number is configured on this Admin account yet. Ask the Master Admin to add your Recovery Phone Number in Settings.',
    refreshBtn: 'Refresh Login Credentials',
    enrollBtn: 'Student Online Registration (New & Returning)',
    enrollSub: 'New Grade 9, Transferred, Promoted & Repeated students',
    tgTitle: `${OFFICIAL_TELEGRAM_BOT_HANDLE} — Telegram Assistant`,
    tgSub:
      'Register, track APP-... status, find ENR ID & get class notices in Afaan Oromo, Amharic & English',
    guideTitle: 'Online Self-Registration Guide',
    guideBody: 'Step-by-step instructions, required codes, portrait & receipt rules',
    aboutTitle: 'About Biftu Bari Secondary School',
    aboutBody: 'Kore Woreda, West Arsi Zone, Oromia • Grades 9–12 & Digital Campus',
    resetGuideTitle: 'How to Reset a Forgotten Password',
    resetGuideBody: 'Cloud-only recovery via Gmail, Telegram, or WhatsApp & 2-min link...',
    resetGuideSteps: [
      {
        title: 'Sign in with Username or Gmail',
        body: 'Use your Username, Student ID, or registered Gmail address with your password anytime.',
      },
      {
        title: 'Connect to the internet',
        body: 'Password recovery requires an active connection to verify your details securely with the school cloud.',
      },
      {
        title: 'Verify PIN & pick a delivery channel',
        body: `Enter your account identifier and Strong Recovery PIN (uppercase, lowercase, number & symbol), then choose Gmail, Telegram (${OFFICIAL_TELEGRAM_BOT_HANDLE}), or WhatsApp.`,
      },
      {
        title: 'Open the 2-minute link & set a new password',
        body: 'Tap the single-use link within 2 minutes, confirm your Strong Recovery PIN, and save your new password.',
      },
    ],
    resetGuideHelpNote: 'Need help? Visit the School Registrar or IT Office with your ID.',
    footerLine: 'Quality Education • Academic Excellence • Bright Future',
  },
  om: {
    tagline: 'Barnoota • Hoggansa • Caalmaa',
    subtitle: 'M.B. Sad. 2ffaa Biiftuu Barii • Aanaa Koree',
    usernameLabel: 'Maqaa Fayyadamaa, Gmail ykn ID Barataa',
    passwordLabel: 'Jecha Icciitii',
    signInBtn: 'Gara Poortaaliitti Seeni',
    forgotBtn: 'Jecha icciitii irraanfattee?',
    offlineRecoveryMsg:
      "Deebisaan jecha icciitii interneetii hojjetu barbaada; Koodiin Recovery PIN, Gmail ykn lakkoofsi bilbilaa galmaa'eefi liinkiin yeroo tokkoof qofa tajaajilu duumessa mana barumsaa waliin nageenyaan mirkanaa'uu qaba.",
    recoveryPinNotSetMsg:
      "Herrega kanaaf Recovery PIN hanga ammaatti hin qindeeffamne. Bulchaan Mana Barumsaa jalqaba Recovery PIN akka siif kaa'u gaafadhu.",
    recoveryPhoneNotSetMsg:
      "Herrega Bulchaa kanaaf Lakkoofsi Bilbilaa Deebisaa (Recovery Phone) hin galmaa'ne. Bulchaan Olaanaan Settings keessatti akka dabalu gaafadhu.",
    refreshBtn: 'Ragaa Seensaa Haaromsi',
    enrollBtn: 'Galmee Barattootaa Toora Interneetii (Haaraa & Kan Deebi\'an)',
    enrollSub: 'Barattoota Kutaa 9ffaa, Jijjiirraa, Kan Darban & Kan Irra Deebi\'an',
    tgTitle: `${OFFICIAL_TELEGRAM_BOT_HANDLE} — Gargaaraa Telegram`,
    tgSub:
      'Afaan Oromoo, Amaariffaa & Ingiliffaan galmaa\'i, haala APP-... hordofi, ID ENR barbaadi & beeksisa argadhu',
    guideTitle: 'Qajeelfama Galmee Toora Interneetii',
    guideBody: 'Tarkaanfiiwwan galmee, koodii barbaachisu, suuraa & nagahee',
    aboutTitle: 'Waa\'ee M.B. Sad. 2ffaa Biiftuu Barii',
    aboutBody: 'Aanaa Koree, Godina Arsii Lixaa, Oromiyaa • Kutaa 9–12 & Kaampaasii Dijitaalaa',
    resetGuideTitle: 'Akkaataa Jecha Icchitii Dagatame Deebisan',
    resetGuideBody: "Gmail, Telegram ykn WhatsApp fi geessituu daqiiqaa 2 tiin...",
    resetGuideSteps: [
      {
        title: 'Maqaa Fayyadamaa ykn Gmail tiin seeni',
        body: "Maqaa fayyadamaa, ID barataa, ykn Gmail galmaa'e jecha icciitii kee waliin fayyadamuu dandeessa.",
      },
      {
        title: 'Interneetii waliin walqabsiisi',
        body: 'Deebisaan jecha icciitii odeeffannoo kee duumessa mana barumsaa waliin mirkaneessuuf interneetii barbaada.',
      },
      {
        title: 'PIN mirkaneessii karaa ergaa filadhu',
        body: `Maqaa herregaa fi Strong Recovery PIN (qubee guddaa, qubee xiqqaa, lakkoofsa & mallattoo addaa) galchi, itti aansuun Gmail, Telegram (${OFFICIAL_TELEGRAM_BOT_HANDLE}), ykn WhatsApp filadhu.`,
      },
      {
        title: 'Geessituu daqiiqaa 2 baniitii haaraa kaa\'i',
        body: "Geessituu yeroo tokkoo daqiiqaa 2 keessatti bani, Strong Recovery PIN mirkaneessiitii jecha icciitii haaraa kuusi.",
      },
    ],
    resetGuideHelpNote: "Gargaarsa barbaadduu? Waraqaa eenyummaa (ID) keessan qabattanii Waajjira Galmeessaa ykn IT mana barumsaa daawwadhaa.",
    footerLine: 'Barnoota Qulqullina Qabu • Caalmaa Barnootaa • Egeree Ifa',
  },
  am: {
    tagline: 'ትምህርት • አመራር • ልህቀት',
    subtitle: 'ቢፍቱ ባሪ ሁለተኛ ደረጃ ት/ቤት • ኮሬ ወረዳ',
    usernameLabel: 'የተጠቃሚ ስም፣ Gmail ወይም የተማሪ መለያ',
    passwordLabel: 'የይለፍ ቃል',
    signInBtn: 'ወደ ፖርታል ይግቡ',
    forgotBtn: 'የይለፍ ቃል ረስተዋል?',
    offlineRecoveryMsg:
      'የይለፍ ቃል መመለስ የማገገሚያ ፒንዎ፣ የተመዘገበው Gmail ወይም ስልክ ቁጥርዎ እና አንድ ጊዜ ብቻ የሚያገለግለው ሊንክ ከት/ቤቱ ክላውድ ጋር በደህንነት እንዲረጋገጡ ንቁ የኢንተርኔት ግንኙነት ያስፈልገዋል።',
    recoveryPinNotSetMsg:
      'ለዚህ አካውንት ገና Recovery PIN አልተዘጋጀም። መጀመሪያ አስተዳዳሪው Recovery PIN እንዲያዘጋጅልዎ ይጠይቁ።',
    recoveryPhoneNotSetMsg:
      'ለዚህ የአስተዳዳሪ አካውንት የመመለሻ ስልክ ቁጥር (Recovery Phone) ገና አልተመዘገበም። Master Admin በSettings ውስጥ እንዲያክልዎ ይጠይቁ።',
    refreshBtn: 'የመግቢያ መረጃ አድስ',
    enrollBtn: 'የተማሪ የመስመር ላይ ምዝገባ (አዲስና ነባር)',
    enrollSub: 'አዲስ 9ኛ ክፍል፣ ዝውውር፣ የታለፉ እና የሚደግሙ ተማሪዎች',
    tgTitle: `${OFFICIAL_TELEGRAM_BOT_HANDLE} — የቴሌግራም ረዳት`,
    tgSub:
      'በአፋን ኦሮሞ፣ በአማርኛ እና በእንግሊዝኛ ይመዝገቡ፣ APP-... ይከታተሉ፣ ENR መለያ ይፈልጉ እና ማስታወቂያ ያግኙ',
    guideTitle: 'የመስመር ላይ ምዝገባ መመሪያ',
    guideBody: 'የደረጃ በደረጃ መመሪያ፣ የሚያስፈልጉ ኮዶች፣ ፎቶና ደረሰኝ',
    aboutTitle: 'ስለ ቢፍቱ ባሪ ሁለተኛ ደረጃ ትምህርት ቤት',
    aboutBody: 'ኮሬ ወረዳ፣ ምዕራብ አርሲ ዞን፣ ኦሮሚያ • ከ9ኛ–12ኛ ክፍል እና ዲጂታል ካምፓስ',
    resetGuideTitle: 'የተረሳ የይለፍ ቃል እንዴት መቀየር ይቻላል',
    resetGuideBody: 'በGmail፣ Telegram ወይም WhatsApp እና ባለ 2 ደቂቃ ሊንክ...',
    resetGuideSteps: [
      {
        title: 'በተጠቃሚ ስም ወይም Gmail ይግቡ',
        body: 'የተጠቃሚ ስምዎን፣ የተማሪ መለያዎን ወይም የተመዘገበውን Gmail አድራሻ ከይለፍ ቃልዎ ጋር ይጠቀሙ።',
      },
      {
        title: 'ከኢንተርኔት ጋር ይገናኙ',
        body: 'የይለፍ ቃል መመለስ መረጃዎን ከት/ቤቱ ክላውድ ጋር በደህንነት ለማረጋገጥ ንቁ ግንኙነት ያስፈልገዋል።',
      },
      {
        title: 'PIN ያረጋግጡ እና መላኪያ ይምረጡ',
        body: `መለያዎን እና Strong Recovery PIN (አቢይ ሆሄ፣ ንዑስ ሆሄ፣ ቁጥር እና ልዩ ምልክት) ያስገቡ፣ ከዚያ Gmail፣ Telegram (${OFFICIAL_TELEGRAM_BOT_HANDLE}) ወይም WhatsApp ይምረጡ።`,
      },
      {
        title: 'ባለ 2 ደቂቃ ሊንክ ይክፈቱ',
        body: 'አንድ ጊዜ የሚያገለግለውን ሊንክ በ2 ደቂቃ ውስጥ ይክፈቱ፣ Strong Recovery PIN ያረጋግጡ እና አዲስ የይለፍ ቃል ያስቀምጡ።',
      },
    ],
    resetGuideHelpNote: 'እርዳታ ይፈልጋሉ? መታወቂያዎን ይዘው የትምህርት ቤቱን ሬጅስትራር ወይም አይቲ ቢሮ ይጎብኙ።',
    footerLine: 'ጥራት ያለው ትምህርት • የትምህርት ልህቀት • ብሩህ ተስፋ',
  },
};

/**
 * Unified, compact single-card Portal Sign In for Biftu Bari Secondary School.
 * Fits cleanly above the fold at 320px-430px on #F8FAFC without a duplicate
 * secondary showcase card. Reconciles local cached Admin credentials against
 * Cloudflare D1 on mount and on "Refresh Login Credentials".
 */
export const SignInPage: React.FC = () => {
  const {
    isHydrated,
    hasLocalAdmin,
    settings,
    isOnline,
    signIn,
    pullCredentialsNow,
    reconcileRemoteAdminBootstrap,
    createOneTimeBootstrapAdmin,
    updateSettings,
    importCredentialsList,
    remoteAuthNotice,
    clearRemoteAuthNotice,
    isDeviceBanned,
    deviceBanReason,
    lastSyncMessage,
    isSyncing,
  } = useSchool();

  const [mode, setMode] = useState<'signin' | 'forgot'>('signin');
  const [recoveryPath, setRecoveryPath] = useState<'pin' | 'cloud' | 'bundle'>('pin');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [resetGuideOpen, setResetGuideOpen] = useState(false);
  const [uiLang, setUiLang] = useState<SignInLang>(() => settings.uiLanguage || 'en');

  const t = SIGNIN_COPY[uiLang];
  const mirror = useMemo(() => readCampusPhotoMirror(), [settings.campusPhotoUpdatedAt, settings.campusPhotoOnMobile, settings.campusPhotoScrimOpacity]);
  const campusPhotoOnMobile = Boolean(
    settings.campusPhotoOnMobile ?? mirror.campusPhotoOnMobile,
  );
  const campusScrimOpacity = clampScrimOpacity(
    settings.campusPhotoScrimOpacity ?? mirror.campusPhotoScrimOpacity ?? 60,
  );
  const campusPhotoSrc = useMemo(
    () =>
      getEffectiveCampusPhoto(
        settings,
        settings.cloudSync.endpointUrl || resolveCloudflareSyncUrl(),
      ),
    [settings],
  );
  const ethiopicFont =
    uiLang === 'am' ? "'Noto Sans Ethiopic', 'Inter', system-ui, sans-serif" : undefined;

  const handleLangChange = (next: SignInLang) => {
    setUiLang(next);
    updateSettings({uiLanguage: next});
  };

  // Telegram Mini App detection, chrome lock, and server-verified initData auto-recognition
  const {isTelegramMiniApp, initData: tgInitData, triggerHaptic} = useTelegramWebApp();
  const [tgAuth, setTgAuth] = useState<TelegramWebAppAuthResult | null>(null);
  const [tgAuthChecked, setTgAuthChecked] = useState(false);
  const tgLangAppliedRef = useRef(false);
  const tgAuthRequestedRef = useRef(false);

  useEffect(() => {
    if (!isTelegramMiniApp || !tgInitData || tgAuthRequestedRef.current) return;
    tgAuthRequestedRef.current = true;
    const workerUrl =
      settings.cloudSync.endpointUrl ||
      resolveCloudflareSyncUrl() ||
      DEFAULT_CLOUDFLARE_SYNC_URL;
    let cancelled = false;
    void verifyTelegramWebAppInitData(workerUrl, tgInitData).then((res) => {
      if (cancelled) return;
      setTgAuthChecked(true);
      if (res.ok) {
        setTgAuth(res);
        if (!tgLangAppliedRef.current && res.preferredLang) {
          tgLangAppliedRef.current = true;
          const mapped: SignInLang =
            res.preferredLang === 'AM' ? 'am' : res.preferredLang === 'EN' ? 'en' : 'om';
          setUiLang(mapped);
          updateSettings({uiLanguage: mapped});
        }
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isTelegramMiniApp, tgInitData, settings.cloudSync.endpointUrl, updateSettings]);

  const handleQuickFillStudent = () => {
    if (!tgAuth?.enrollmentId) return;
    triggerHaptic('success');
    setMode('signin');
    setError('');
    setUsername(tgAuth.enrollmentId);
    window.setTimeout(() => {
      document.getElementById('signin-password')?.focus();
    }, 60);
  };

  // Forgot / Restore password state (Cloud-only two-step reset wizard)
  const [resetStep, setResetStep] = useState<'request' | 'confirm'>('request');
  const [resetPhone, setResetPhone] = useState('');
  const [resetEmail, setResetEmail] = useState('');
  const [resetChannel, setResetChannel] = useState<PasswordResetChannel>('GMAIL');
  const [signInTurnstileToken, setSignInTurnstileToken] = useState('');
  const [signInTurnstileResetKey, setSignInTurnstileResetKey] = useState(0);
  const [resetTurnstileToken, setResetTurnstileToken] = useState('');
  const [resetTurnstileResetKey, setResetTurnstileResetKey] = useState(0);
  const [resetDeliveryResult, setResetDeliveryResult] = useState<{
    delivery: PasswordResetChannel;
    whatsappUrl?: string;
    maskedEmail?: string;
  } | null>(null);
  const [resetResendUntilMs, setResetResendUntilMs] = useState<number>(() => {
    try {
      const saved = Number(window.sessionStorage.getItem(RESET_RESEND_UNTIL_SS_KEY) || 0);
      return Number.isFinite(saved) && saved > Date.now() ? saved : 0;
    } catch {
      return 0;
    }
  });
  const [resetResendRemainingSec, setResetResendRemainingSec] = useState<number>(() => {
    try {
      const saved = Number(window.sessionStorage.getItem(RESET_RESEND_UNTIL_SS_KEY) || 0);
      return Number.isFinite(saved) && saved > Date.now()
        ? Math.max(0, Math.ceil((saved - Date.now()) / 1000))
        : 0;
    } catch {
      return 0;
    }
  });
  const [resetToken, setResetToken] = useState('');
  const [resetLinkExpiresAtMs, setResetLinkExpiresAtMs] = useState(0);
  const [resetLinkRemainingSec, setResetLinkRemainingSec] = useState(0);
  const [recoveryCode, setRecoveryCode] = useState('');
  const [showRecoveryCode, setShowRecoveryCode] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [showConfirmNewPassword, setShowConfirmNewPassword] = useState(false);
  const [bundlePassphrase, setBundlePassphrase] = useState('');
  const [showBundlePassphrase, setShowBundlePassphrase] = useState(false);
  const isResetLinkExpired =
    resetStep === 'confirm' && resetLinkExpiresAtMs > 0 && resetLinkRemainingSec <= 0;

  // Inline cloud connect setup on unconfigured fresh browsers
  const hasSyncKey =
    Boolean(settings.cloudSync.publicKey?.trim()) || hasBuildTimeSyncKey();
  const isCloudReady = Boolean(
    settings.cloudSync.enabled &&
      settings.cloudSync.provider === 'cloudflare-worker' &&
      normalizeEndpoint(settings.cloudSync.endpointUrl) &&
      hasSyncKey,
  );
  const [showCloudConnect, setShowCloudConnect] = useState(false);
  const [cloudUrlInput, setCloudUrlInput] = useState(() =>
    stripTrailingSlash(
      settings.cloudSync.endpointUrl ||
        resolveCloudflareSyncUrl() ||
        DEFAULT_CLOUDFLARE_SYNC_URL,
    ),
  );
  const [cloudKeyInput, setCloudKeyInput] = useState('');
  const [showCloudKeyInput, setShowCloudKeyInput] = useState(false);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // Strict one-time Admin bootstrap state (fail-closed until D1 confirms zero active Admins)
  const [remoteNeedsBootstrap, setRemoteNeedsBootstrap] = useState<boolean | null>(null);
  const [bootstrapEmail, setBootstrapEmail] = useState('');
  const [bootstrapPassword, setBootstrapPassword] = useState('');
  const [showBootstrapPassword, setShowBootstrapPassword] = useState(false);
  const [bootstrapConfirm, setBootstrapConfirm] = useState('');
  const [showBootstrapConfirm, setShowBootstrapConfirm] = useState(false);
  const [bootstrapSyncKey, setBootstrapSyncKey] = useState('');
  const [showBootstrapSyncKey, setShowBootstrapSyncKey] = useState(false);
  const [useStandardSignInDuringBootstrap, setUseStandardSignInDuringBootstrap] = useState(false);

  const showBootstrapAdminCard = Boolean(
    isOnline && remoteNeedsBootstrap === true && !useStandardSignInDuringBootstrap,
  );

  useTelegramBackButton(
    isTelegramMiniApp && (mode === 'forgot' || showCloudConnect),
    () => {
      if (showCloudConnect) {
        setShowCloudConnect(false);
      } else {
        setMode('signin');
        setError('');
      }
    },
  );


  // Reconcile local cached Admin credentials against D1 on mount (even if stale local Admin exists)
  useEffect(() => {
    if (!isHydrated || !isOnline || !navigator.onLine) {
      setRemoteNeedsBootstrap(false);
      return;
    }
    let cancelled = false;
    void reconcileRemoteAdminBootstrap(
      settings.cloudSync.endpointUrl ||
        resolveCloudflareSyncUrl() ||
        DEFAULT_CLOUDFLARE_SYNC_URL,
    ).then((res) => {
      if (cancelled) return;
      if (res.ok && res.needsAdminBootstrap) {
        setRemoteNeedsBootstrap(true);
        if (res.purgedStaleLocalAdmins) {
          setError('');
          setSuccess('');
        }
      } else {
        setRemoteNeedsBootstrap(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isHydrated, isOnline, settings.cloudSync.endpointUrl, reconcileRemoteAdminBootstrap]);

  // Auto-advancing live date synchronized at local midnight + wake/focus events
  const [now, setNow] = useState<Date>(() => new Date());

  const syncClock = useCallback(() => {
    setNow(new Date());
  }, []);

  useEffect(() => {
    let timerId: number | undefined;
    const scheduleNextMidnight = () => {
      const delay = msUntilNextLocalMidnight(new Date());
      timerId = window.setTimeout(() => {
        syncClock();
        scheduleNextMidnight();
      }, delay);
    };
    scheduleNextMidnight();
    const handleWake = () => {
      if (document.visibilityState !== 'hidden') {
        syncClock();
        if (timerId !== undefined) window.clearTimeout(timerId);
        scheduleNextMidnight();
      }
    };
    window.addEventListener('focus', handleWake);
    window.addEventListener('pageshow', handleWake);
    document.addEventListener('visibilitychange', handleWake);
    return () => {
      if (timerId !== undefined) window.clearTimeout(timerId);
      window.removeEventListener('focus', handleWake);
      window.removeEventListener('pageshow', handleWake);
      document.removeEventListener('visibilitychange', handleWake);
    };
  }, [syncClock]);

  const hideAllSensitive = useCallback(() => {
    setShowPassword(false);
    setShowRecoveryCode(false);
    setShowNewPassword(false);
    setShowConfirmNewPassword(false);
    setShowBundlePassphrase(false);
    setShowCloudKeyInput(false);
    setShowBootstrapPassword(false);
    setShowBootstrapConfirm(false);
    setShowBootstrapSyncKey(false);
  }, []);

  // Strictly reset password visibility on blur, tab hide, and unmount
  useEffect(() => {
    window.addEventListener('blur', hideAllSensitive);
    document.addEventListener('visibilitychange', hideAllSensitive);
    return () => {
      window.removeEventListener('blur', hideAllSensitive);
      document.removeEventListener('visibilitychange', hideAllSensitive);
      hideAllSensitive();
    };
  }, [hideAllSensitive]);

  const liveDate = useMemo(() => formatDualDateWithWeekday(now), [now]);

  const handleSignInSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    hideAllSensitive();
    clearRemoteAuthNotice();
    setError('');
    setSuccess('');
    setBusy(true);
    try {
      const effectiveEndpoint =
        normalizeEndpoint(settings.cloudSync.endpointUrl) ||
        normalizeEndpoint(resolveCloudflareSyncUrl()) ||
        normalizeEndpoint(cloudUrlInput);
      const result = await signIn(
        username,
        password,
        effectiveEndpoint || undefined,
        signInTurnstileToken || undefined,
      );
      if (!result.ok) {
        setError(result.message);
      } else {
        setPassword('');
      }
    } finally {
      setSignInTurnstileResetKey((k) => k + 1);
      setBusy(false);
    }
  };

  const handleBootstrapAdminSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    hideAllSensitive();
    setError('');
    setSuccess('');

    const submittedEmail = bootstrapEmail.trim().toLowerCase();
    const submittedPassword = bootstrapPassword;
    const submittedConfirm = bootstrapConfirm;
    const submittedSyncKey = bootstrapSyncKey.trim();

    // Immediately clear secret fields from React state
    setBootstrapPassword('');
    setBootstrapConfirm('');
    setBootstrapSyncKey('');

    if (submittedPassword !== submittedConfirm) {
      setError('New password and confirmation do not match.');
      return;
    }

    setBusy(true);
    try {
      const result = await createOneTimeBootstrapAdmin({
        username: submittedEmail,
        password: submittedPassword,
        cloudKeyOverride: submittedSyncKey || undefined,
      });
      if (!result.ok) {
        setError(result.message);
        if (result.alreadyExists) {
          setRemoteNeedsBootstrap(false);
        }
      } else {
        setRemoteNeedsBootstrap(false);
        setUsername(submittedEmail);
        setBootstrapEmail('');
        setMode('signin');
        setSuccess(result.message);
      }
    } finally {
      setBusy(false);
    }
  };

  // Capture ?resetToken=... on mount, strip it immediately from URL, and start 2-minute countdown
  useEffect(() => {
    try {
      const url = new URL(window.location.href);
      const token = url.searchParams.get('resetToken')?.trim() || '';
      if (!token) return;
      url.searchParams.delete('resetToken');
      const cleaned = `${url.pathname}${url.search ? url.search : ''}${url.hash}`;
      window.history.replaceState(window.history.state, '', cleaned);

      setResetToken(token);
      setResetLinkExpiresAtMs(Date.now() + RESET_LINK_TTL_SEC * 1000);
      setResetLinkRemainingSec(RESET_LINK_TTL_SEC);
      setRecoveryCode('');
      setNewPassword('');
      setConfirmNewPassword('');
      setError('');
      setSuccess('');
      hideAllSensitive();
      setRecoveryPath('pin');
      setResetStep('confirm');
      setMode('forgot');
    } catch {
      // Ignore malformed URL edge cases
    }
  }, [hideAllSensitive]);

  // Live 5-minute resend cooldown countdown
  useEffect(() => {
    if (resetResendUntilMs <= Date.now()) {
      setResetResendRemainingSec(0);
      return;
    }
    const tick = () => {
      const rem = Math.max(0, Math.ceil((resetResendUntilMs - Date.now()) / 1000));
      setResetResendRemainingSec(rem);
      if (rem <= 0) {
        setResetResendUntilMs(0);
        try {
          window.sessionStorage.removeItem(RESET_RESEND_UNTIL_SS_KEY);
        } catch {
          // ignore
        }
      }
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [resetResendUntilMs]);

  // Live 2-minute single-use link expiration countdown
  useEffect(() => {
    if (resetStep !== 'confirm' || resetLinkExpiresAtMs <= 0) return;
    const tick = () => {
      const rem = Math.max(0, Math.ceil((resetLinkExpiresAtMs - Date.now()) / 1000));
      setResetLinkRemainingSec(rem);
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [resetStep, resetLinkExpiresAtMs]);

  const handleRequestResetLink = async (channel: PasswordResetChannel) => {
    hideAllSensitive();
    setError('');
    setSuccess('');
    setResetChannel(channel);
    if (!isOnline || !navigator.onLine) {
      setError(t.offlineRecoveryMsg);
      return;
    }
    if (resetResendRemainingSec > 0) {
      setError(
        `Please wait ${formatCountdownMmSs(resetResendRemainingSec)} before requesting another reset link.`,
      );
      return;
    }
    const cleanUser = username.trim();
    const cleanPin = recoveryCode.trim();
    const cleanPhone = resetPhone.trim();
    const cleanEmail = (
      resetEmail.trim() || (cleanUser.includes('@') ? cleanUser : '')
    ).toLowerCase();

    if (!cleanUser || !cleanPin) {
      setError('Enter your username or Gmail address and your Recovery PIN first.');
      return;
    }
    if (channel === 'GMAIL') {
      if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
        setError('Enter your registered Gmail address to receive the reset link.');
        return;
      }
    } else if (!cleanPhone) {
      setError('Enter your registered phone number to receive the reset link.');
      return;
    }

    let challengeNonce = '';
    try {
      challengeNonce = window.sessionStorage.getItem(RESET_NONCE_SS_KEY) || '';
      if (!challengeNonce || challengeNonce.length < 16) {
        challengeNonce = generateResetChallengeNonceHex();
        window.sessionStorage.setItem(RESET_NONCE_SS_KEY, challengeNonce);
      }
    } catch {
      challengeNonce = generateResetChallengeNonceHex();
    }

    const endpoint =
      settings.cloudSync.endpointUrl ||
      resolveCloudflareSyncUrl() ||
      DEFAULT_CLOUDFLARE_SYNC_URL;

    setBusy(true);
    try {
      const res = await requestCloudPasswordReset(endpoint, {
        username: cleanUser,
        recoveryPin: cleanPin,
        ...(channel === 'GMAIL' ? {email: cleanEmail} : {phoneNumber: cleanPhone}),
        channel,
        challengeNonce,
        ...(resetTurnstileToken ? {turnstileToken: resetTurnstileToken} : {}),
      });
      if (!res.ok) {
        if (res.retryAfterSec && res.retryAfterSec > 0) {
          const until = Date.now() + res.retryAfterSec * 1000;
          setResetResendUntilMs(until);
          setResetResendRemainingSec(Math.ceil(res.retryAfterSec));
          try {
            window.sessionStorage.setItem(RESET_RESEND_UNTIL_SS_KEY, String(until));
          } catch {
            // ignore
          }
        }
        if (res.code === 'recovery_pin_not_set') {
          setError(t.recoveryPinNotSetMsg || res.error || 'Recovery PIN is not configured.');
          return;
        }
        if (res.code === 'recovery_phone_not_set') {
          setError(
            t.recoveryPhoneNotSetMsg || res.error || 'Recovery Phone Number is not configured.',
          );
          return;
        }
        if (res.code === 'recovery_email_not_set') {
          setError(
            res.error || 'No recovery Gmail address is registered on this account yet.',
          );
          return;
        }
        setError(res.error || 'Could not send password reset link.');
        return;
      }

      const cooldownSec = res.resendCooldownSec ?? 300;
      const until = Date.now() + cooldownSec * 1000;
      setResetResendUntilMs(until);
      setResetResendRemainingSec(cooldownSec);
      try {
        window.sessionStorage.setItem(RESET_RESEND_UNTIL_SS_KEY, String(until));
      } catch {
        // ignore
      }
      const delivery = res.delivery || channel;
      setResetDeliveryResult({
        delivery,
        whatsappUrl: res.whatsappUrl,
        maskedEmail: res.maskedEmail,
      });
      if (delivery === 'GMAIL') {
        setSuccess(
          `Single-use reset link sent to ${res.maskedEmail || cleanEmail}. Open it in this same browser tab within 2 minutes.`,
        );
      } else if (delivery === 'TELEGRAM') {
        setSuccess(
          `Single-use reset link sent via ${OFFICIAL_TELEGRAM_BOT_HANDLE}. Open it in this same browser tab within 2 minutes.`,
        );
      } else {
        setSuccess(
          'Verified! Tap the WhatsApp button below to open your 2-minute single-use reset link.',
        );
      }
    } finally {
      setResetTurnstileResetKey((k) => k + 1);
      setBusy(false);
    }
  };

  const handleConfirmResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    hideAllSensitive();
    setError('');
    setSuccess('');
    if (!isOnline || !navigator.onLine) {
      setError(t.offlineRecoveryMsg);
      return;
    }
    if (isResetLinkExpired || !resetToken) {
      setError('This reset link has expired (2-minute limit). Please request a new link.');
      return;
    }
    if (newPassword.trim().length < 8) {
      setError('New password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setError('New password and confirmation do not match.');
      return;
    }
    let challengeNonce = '';
    try {
      challengeNonce = window.sessionStorage.getItem(RESET_NONCE_SS_KEY) || '';
    } catch {
      challengeNonce = '';
    }
    if (!challengeNonce) {
      setError(
        'Open this reset link in the same browser tab where you requested it so the session check can complete.',
      );
      return;
    }

    const endpoint =
      settings.cloudSync.endpointUrl ||
      resolveCloudflareSyncUrl() ||
      DEFAULT_CLOUDFLARE_SYNC_URL;

    setBusy(true);
    try {
      const result = await confirmCloudPasswordReset(endpoint, {
        resetToken,
        recoveryPin: recoveryCode.trim(),
        newPassword,
        challengeNonce,
      });
      if (!result.ok) {
        setError(result.error || 'Could not reset password.');
        return;
      }

      try {
        window.sessionStorage.removeItem(RESET_NONCE_SS_KEY);
        window.sessionStorage.removeItem(RESET_RESEND_UNTIL_SS_KEY);
      } catch {
        // ignore
      }
      setResetToken('');
      setResetLinkExpiresAtMs(0);
      setResetLinkRemainingSec(0);
      setResetResendUntilMs(0);
      setResetResendRemainingSec(0);
      setResetDeliveryResult(null);
      setResetPhone('');
      setRecoveryCode('');
      setNewPassword('');
      setConfirmNewPassword('');
      setPassword('');
      setResetStep('request');
      setMode('signin');
      setSuccess(
        result.message ||
          'Password reset successfully. Sign in with your new password.',
      );
      if (isCloudReady) {
        void pullCredentialsNow();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleCloudCredentialRestore = async () => {
    hideAllSensitive();
    setError('');
    setSuccess('');
    if (!isOnline || !navigator.onLine) {
      setError('Connect to the internet to refresh login credentials.');
      return;
    }
    setBusy(true);
    try {
      // First reconcile remote Admin bootstrap state against D1 (drops stale local Admin cache if D1 has zero Admins)
      const check = await reconcileRemoteAdminBootstrap(
        settings.cloudSync.endpointUrl ||
          resolveCloudflareSyncUrl() ||
          DEFAULT_CLOUDFLARE_SYNC_URL,
      );
      if (check.ok && check.needsAdminBootstrap) {
        setRemoteNeedsBootstrap(true);
        setMode('signin');
        setSuccess('No Admin account exists in the cloud. Complete the one-time setup below.');
        return;
      }
      setRemoteNeedsBootstrap(false);

      if (!isCloudReady) {
        setShowCloudConnect(true);
        return;
      }

      const res = await pullCredentialsNow();
      if (!res.ok) {
        if (res.message.toLowerCase().includes('not configured')) {
          setShowCloudConnect(true);
        } else {
          setError('Unable to refresh credentials right now.');
        }
      } else if (res.count === 0) {
        setError('No active portal accounts found yet. Contact the School Administrator.');
      } else {
        setSuccess('Account records updated. Ready to sign in.');
        setMode('signin');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleInlineCloudConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    hideAllSensitive();
    setError('');
    setSuccess('');
    const cleanUrl = normalizeEndpoint(cloudUrlInput || DEFAULT_CLOUDFLARE_SYNC_URL);
    const cleanKey = cloudKeyInput.trim();
    if (!cleanUrl || !cleanKey) {
      setError('Enter both the Cloudflare Worker URL and school sync key to connect.');
      return;
    }
    const nextCfg: CloudSyncConfig = {
      ...settings.cloudSync,
      provider: 'cloudflare-worker',
      endpointUrl: cleanUrl,
      publicKey: cleanKey,
      enabled: true,
      configuredByUser: true,
    };
    setBusy(true);
    try {
      saveCloudSyncMirror(nextCfg);
      updateSettings({cloudSync: nextCfg});
      const check = await reconcileRemoteAdminBootstrap(cleanUrl);
      if (check.ok && check.needsAdminBootstrap) {
        setCloudKeyInput('');
        setShowCloudConnect(false);
        setRemoteNeedsBootstrap(true);
        setSuccess('Cloud connected. Complete one-time Admin setup below.');
        return;
      }
      const res = await pullCredentialsNow(nextCfg);
      if (!res.ok) {
        setError(res.message);
      } else {
        setCloudKeyInput('');
        setShowCloudConnect(false);
        setSuccess(
          res.count > 0
            ? 'Cloud connected. Account records updated. Ready to sign in.'
            : 'No active portal accounts found yet. Contact the School Administrator.',
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const visibleSyncNotice = useMemo(() => {
    if (!lastSyncMessage) return '';
    const lower = lastSyncMessage.toLowerCase();
    if (
      lower.includes('x-school-sync-key') ||
      lower.includes('not configured') ||
      lower.includes('enter x-school-sync-key') ||
      /pulled\s+\d+\s+credential/i.test(lastSyncMessage) ||
      /restored\s+\d+\s+account/i.test(lastSyncMessage) ||
      /merged\s+\d+\s+credential/i.test(lastSyncMessage) ||
      lower.includes('credential record') ||
      lower.includes('verifier')
    ) {
      return '';
    }
    return lastSyncMessage;
  }, [lastSyncMessage]);

  const handleBundleFileRestore = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    hideAllSensitive();
    setError('');
    setSuccess('');
    if (bundlePassphrase.length < 6) {
      setError('Enter the bundle encryption passphrase (6+ chars) before choosing a file.');
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      setBusy(true);
      try {
        const parsed = JSON.parse(String(reader.result)) as EncryptedCredentialBundle;
        const creds = await decryptCredentialBundle(parsed, bundlePassphrase);
        await importCredentialsList(creds);
        setBundlePassphrase('');
        setSuccess(`Restored ${creds.length} encrypted account credential(s). Sign in now.`);
        setMode('signin');
      } catch {
        setError('Failed to decrypt credential bundle. Check file and passphrase.');
      } finally {
        setBusy(false);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  return (
    <main
      className="relative min-h-[100dvh] w-full flex flex-col justify-between overflow-x-clip bg-[#F8FAFC]"
      style={{fontFamily: ethiopicFont}}
    >
      <div className="relative z-20 w-full">
        <OfflineStatusBanner />
      </div>
      {/* Optional Dynamic Campus Photo Backdrop (skipped below md: unless enabled) */}
      {campusPhotoSrc && (
        <div
          className={`fixed inset-0 z-0 pointer-events-none ${
            campusPhotoOnMobile ? 'block' : 'hidden md:block'
          }`}
          aria-hidden="true"
        >
          <img
            src={campusPhotoSrc}
            alt=""
            className="w-full h-full object-cover"
          />
          <div
            className="absolute inset-0"
            style={{backgroundColor: `rgba(11, 37, 69, ${campusScrimOpacity / 100})`}}
          />
        </div>
      )}

      {/* Curved Navy & Gold Institutional Top Header */}
      <header
        className="relative z-10 w-full bg-[#0B2545] text-white pt-4 pb-8 px-4 sm:px-6 text-center shadow-md"
        style={{
          paddingTop: 'max(1rem, env(safe-area-inset-top))',
          borderBottomLeftRadius: '50% 24px',
          borderBottomRightRadius: '50% 24px',
          borderBottom: '3px solid #D99B26',
        }}
      >
        <div className="max-w-[520px] mx-auto flex flex-col items-center">
          <div className="w-full flex items-center justify-end mb-1">
            <div
              className="inline-flex items-center p-0.5 rounded-lg bg-white/10 border border-white/15"
              role="group"
              aria-label="Language switcher"
            >
              {(
                [
                  {id: 'en', label: 'EN'},
                  {id: 'om', label: 'OM'},
                  {id: 'am', label: 'AM'},
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleLangChange(item.id)}
                  className="min-h-[30px] px-2.5 rounded-md text-[11px] font-bold transition-colors"
                  style={
                    uiLang === item.id
                      ? {backgroundColor: '#D99B26', color: '#0B2545'}
                      : {color: 'rgba(255,255,255,0.85)'}
                  }
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          <div className="w-[64px] h-[64px] rounded-full p-[2.5px] bg-[#D99B26] shadow-md mb-2">
            <img
              src={getEffectiveSchoolLogo(settings)}
              alt="Biftu Bari Secondary School Crest"
              className="w-full h-full rounded-full object-cover bg-white"
            />
          </div>
          <h1 className="text-[1.15rem] sm:text-[1.35rem] font-extrabold tracking-tight leading-snug text-white">
            Biftu Bari Secondary School
          </h1>
          <p className="text-[11.5px] italic font-medium text-[#F6C453] mt-0.5">
            {t.tagline}
          </p>
          <p className="text-[11px] text-white/80 mt-0.5">
            {t.subtitle}
          </p>
        </div>
      </header>

      {/* Centered White Sign-In Card */}
      <div
        className="relative z-10 flex-1 w-full flex flex-col items-center justify-center py-5 -mt-5"
        style={{
          paddingLeft: 'max(0.75rem, env(safe-area-inset-left))',
          paddingRight: 'max(0.75rem, env(safe-area-inset-right))',
        }}
      >
        <section
          className="w-full max-w-[440px] space-y-3"
          aria-label="Sign in to Biftu Bari Secondary School"
        >
          {/* Executive Navy-and-Gold Telegram Digital Campus Hub (strictly inside Telegram Mini App) */}
          {isTelegramMiniApp && (
            <div
              className="w-full rounded-2xl border p-3.5 text-white space-y-3 shadow-lg"
              style={{
                background: 'linear-gradient(135deg, #0B2545 0%, #102D54 65%, #071930 100%)',
                borderColor: 'rgba(217, 155, 38, 0.72)',
              }}
              aria-label="Telegram Digital Campus Hub"
            >
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-full p-[2px] bg-[#D99B26] shrink-0 shadow">
                  <img
                    src={getEffectiveSchoolLogo(settings)}
                    alt=""
                    className="w-full h-full rounded-full object-cover bg-white"
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-[#F6C453] shrink-0" aria-hidden="true" />
                    <p className="text-[11px] font-bold uppercase tracking-wider text-[#F6C453] truncate">
                      Digital Campus Mini App
                    </p>
                  </div>
                  <p className="text-[11px] text-slate-200/90 truncate">
                    Kore Woreda • West Arsi • Oromia
                  </p>
                </div>
                <div
                  className="inline-flex items-center p-0.5 rounded-lg bg-white/10 border border-white/15 shrink-0"
                  role="group"
                  aria-label="Mini App language"
                >
                  {(
                    [
                      {id: 'om', label: 'OM'},
                      {id: 'am', label: 'AM'},
                      {id: 'en', label: 'EN'},
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        triggerHaptic('light');
                        handleLangChange(item.id);
                      }}
                      className="min-h-[30px] px-2 rounded-md text-[10px] font-bold transition-colors"
                      style={
                        uiLang === item.id
                          ? {backgroundColor: '#D99B26', color: '#0B2545'}
                          : {color: 'rgba(255,255,255,0.85)'}
                      }
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              {tgAuth?.linkedRole === 'STUDENT' && tgAuth.enrollmentId && (
                <div
                  className="rounded-xl p-3 border space-y-2"
                  style={{
                    backgroundColor: 'rgba(217, 155, 38, 0.14)',
                    borderColor: 'rgba(217, 155, 38, 0.55)',
                  }}
                >
                  <div className="min-w-0">
                    <p className="text-xs font-extrabold text-white leading-snug">
                      Welcome back, {(tgAuth.fullName || 'Student').split(/\s+/)[0]} (
                      <span className="text-[#F6C453] font-mono">{tgAuth.enrollmentId}</span>)
                    </p>
                    {(tgAuth.grade || tgAuth.section) && (
                      <p className="text-[11px] text-slate-200">
                        {tgAuth.grade ? `Grade ${tgAuth.grade}` : ''}
                        {tgAuth.section ? ` • Section ${tgAuth.section}` : ''}
                        {tgAuth.stream ? ` • ${tgAuth.stream}` : ''}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={handleQuickFillStudent}
                    className="w-full min-h-[44px] px-3 rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-1.5 shadow-sm"
                    style={{backgroundColor: '#D99B26', color: '#0B2545'}}
                  >
                    <KeyRound className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>Open My Marks &amp; Tasks</span>
                  </button>
                </div>
              )}

              {tgAuth?.activeAppCode && (
                <a
                  href={`/?enroll=1&tab=track&code=${encodeURIComponent(tgAuth.activeAppCode)}`}
                  onClick={() => triggerHaptic('light')}
                  className="w-full min-h-[44px] px-3 rounded-xl border flex items-center justify-between gap-2 text-xs font-bold transition-colors hover:bg-white/10"
                  style={{
                    backgroundColor: 'rgba(16, 185, 129, 0.16)',
                    borderColor: 'rgba(52, 211, 153, 0.55)',
                    color: '#ECFDF5',
                  }}
                >
                  <span className="truncate">
                    Track Application • <span className="font-mono">{tgAuth.activeAppCode}</span>
                  </span>
                  <ChevronRight className="w-4 h-4 shrink-0 text-emerald-300" aria-hidden="true" />
                </a>
              )}

              {!tgAuthChecked && !tgAuth && (
                <div className="flex items-center justify-center gap-2 text-[11px] text-slate-300 py-0.5">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#F6C453]" aria-hidden="true" />
                  <span>Verifying Telegram profile...</span>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    {
                      href: '/?enroll=1',
                      label: uiLang === 'om' ? 'Galmee' : uiLang === 'am' ? 'ምዝገባ' : 'Online Registration',
                      icon: UserPlus,
                    },
                    {
                      href: '/?guide=1',
                      label: uiLang === 'om' ? 'Qajeelfama' : uiLang === 'am' ? 'መመሪያ' : 'Step-by-Step Guide',
                      icon: BookOpen,
                    },
                    {
                      href: '/?verify=1',
                      label: uiLang === 'om' ? 'ID Mirkaneessi' : uiLang === 'am' ? 'መለያ አረጋግጥ' : 'Verify ID Card',
                      icon: QrCode,
                    },
                    {
                      href: '/?about=1',
                      label: uiLang === 'om' ? "Waa'ee Keenya" : uiLang === 'am' ? 'ስለ ት/ቤቱ' : 'About Biftu Bari',
                      icon: Info,
                    },
                  ] as const
                ).map((action) => {
                  const Icon = action.icon;
                  return (
                    <a
                      key={action.href}
                      href={action.href}
                      onClick={() => triggerHaptic('light')}
                      className="min-h-[44px] px-2.5 py-2 rounded-xl border text-[11px] font-bold text-white flex items-center gap-2 transition-colors hover:bg-white/10"
                      style={{
                        backgroundColor: 'rgba(255,255,255,0.06)',
                        borderColor: 'rgba(217, 155, 38, 0.55)',
                      }}
                    >
                      <Icon className="w-4 h-4 shrink-0 text-[#F6C453]" aria-hidden="true" />
                      <span className="leading-tight min-w-0 truncate">{action.label}</span>
                    </a>
                  );
                })}
              </div>
            </div>
          )}

          <div
            className="w-full rounded-2xl overflow-hidden border bg-white"
            style={{
              borderColor: 'var(--border-subtle)',
              boxShadow: '0 14px 36px -14px rgba(11, 37, 69, 0.25)',
            }}
          >
            <div className="p-5 sm:p-6">
              {/* Live Addis Ababa Dual E.C./G.C. Weekday Pill */}
              <div className="flex justify-center mb-3.5">
                <div
                  className="inline-flex flex-wrap items-center justify-center gap-x-1.5 gap-y-0.5 px-3 py-1.5 rounded-lg border text-[11px] font-semibold tabular-data max-w-full bg-[#F8FAFC]"
                  style={{
                    borderColor: 'var(--border-subtle)',
                    color: '#0B2545',
                  }}
                  aria-live="polite"
                >
                  <Calendar className="w-3.5 h-3.5 shrink-0 text-[#D99B26]" aria-hidden="true" />
                  <span>{liveDate.weekday}</span>
                  <span className="opacity-40" aria-hidden="true">•</span>
                  <span>{liveDate.ecDate}</span>
                  <span className="opacity-40" aria-hidden="true">/</span>
                  <span>{liveDate.gcDate}</span>
                </div>
              </div>

            {showBootstrapAdminCard ? (
              <div className="pt-3 border-t border-slate-100">
                <div className="mb-4 text-center">
                  <h2 className="text-lg font-bold tracking-tight text-[#0B2545]">
                    Set Admin Email &amp; Password
                  </h2>
                  <p className="text-xs mt-1 text-slate-600">
                    One-time setup because no Admin account exists locally or in the cloud yet.
                    This card disappears permanently once saved.
                  </p>
                </div>

                {error && (
                  <div
                    role="alert"
                    className="bb-view-enter mb-3.5 px-3 py-2.5 rounded-xl border text-xs font-medium"
                    style={{
                      backgroundColor: 'var(--status-danger-bg)',
                      color: 'var(--status-danger-text)',
                      borderColor: 'var(--status-danger-border)',
                    }}
                  >
                    {error}
                  </div>
                )}

                {success && (
                  <div
                    role="status"
                    className="bb-view-enter mb-3.5 px-3 py-2.5 rounded-xl border text-xs font-medium"
                    style={{
                      backgroundColor: 'var(--status-success-bg)',
                      color: 'var(--status-success-text)',
                      borderColor: 'var(--status-success-border)',
                    }}
                  >
                    {success}
                  </div>
                )}

                <form
                  onSubmit={handleBootstrapAdminSubmit}
                  className="space-y-3.5"
                  autoComplete="off"
                >
                  <div>
                    <label
                      htmlFor="bootstrap-admin-email"
                      className="block text-xs font-semibold mb-1 text-slate-800"
                    >
                      Admin Email or Username
                    </label>
                    <div className="relative flex items-center min-h-[48px] w-full rounded-lg border border-slate-300 bg-[#F8FAFC] focus-within:ring-2 focus-within:ring-[#0B3B8C]/30 focus-within:border-[#0B3B8C]">
                      <User
                        className="w-4 h-4 shrink-0 pointer-events-none absolute left-3 text-slate-500"
                        aria-hidden="true"
                      />
                      <input
                        id="bootstrap-admin-email"
                        name="bootstrapAdminEmail"
                        type="text"
                        value={bootstrapEmail}
                        onChange={(e) => setBootstrapEmail(e.target.value)}
                        onBlur={hideAllSensitive}
                        className="w-full min-h-[46px] bg-transparent border-0 outline-none pl-9 pr-3 text-[16px] font-medium not-italic leading-normal text-slate-900 placeholder:italic placeholder:font-normal placeholder:text-slate-400"
                        placeholder="e.g., admin@biftubari.edu.et"
                        autoComplete="username"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        required
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="bootstrap-admin-password"
                      className="block text-xs font-semibold mb-1 text-slate-800"
                    >
                      New Admin Password
                    </label>
                    <div className="relative flex items-center min-h-[48px] w-full rounded-lg border border-slate-300 bg-[#F8FAFC] focus-within:ring-2 focus-within:ring-[#0B3B8C]/30 focus-within:border-[#0B3B8C]">
                      <Lock
                        className="w-4 h-4 shrink-0 pointer-events-none absolute left-3 text-slate-500"
                        aria-hidden="true"
                      />
                      <input
                        id="bootstrap-admin-password"
                        name="bootstrapAdminPassword"
                        type={showBootstrapPassword ? 'text' : 'password'}
                        value={bootstrapPassword}
                        onChange={(e) => setBootstrapPassword(e.target.value)}
                        onBlur={hideAllSensitive}
                        className="w-full min-h-[46px] bg-transparent border-0 outline-none pl-9 pr-12 text-[16px] font-medium not-italic leading-normal text-slate-900 placeholder:italic placeholder:font-normal placeholder:text-slate-400"
                        placeholder="e.g., 8+ characters"
                        autoComplete="new-password"
                        minLength={8}
                        required
                      />
                      <button
                        type="button"
                        onClick={() => setShowBootstrapPassword((prev) => !prev)}
                        aria-label={showBootstrapPassword ? 'Hide password' : 'Show password'}
                        aria-pressed={showBootstrapPassword}
                        className="absolute right-0.5 top-1/2 -translate-y-1/2 h-[44px] w-[44px] inline-flex items-center justify-center rounded-md text-slate-600 hover:bg-slate-200/70 transition-colors"
                      >
                        {showBootstrapPassword ? (
                          <EyeOff className="w-[18px] h-[18px]" aria-hidden="true" />
                        ) : (
                          <Eye className="w-[18px] h-[18px]" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="bootstrap-admin-confirm"
                      className="block text-xs font-semibold mb-1 text-slate-800"
                    >
                      Confirm Admin Password
                    </label>
                    <div className="relative flex items-center min-h-[48px] w-full rounded-lg border border-slate-300 bg-[#F8FAFC] focus-within:ring-2 focus-within:ring-[#0B3B8C]/30 focus-within:border-[#0B3B8C]">
                      <KeyRound
                        className="w-4 h-4 shrink-0 pointer-events-none absolute left-3 text-slate-500"
                        aria-hidden="true"
                      />
                      <input
                        id="bootstrap-admin-confirm"
                        name="bootstrapAdminConfirm"
                        type={showBootstrapConfirm ? 'text' : 'password'}
                        value={bootstrapConfirm}
                        onChange={(e) => setBootstrapConfirm(e.target.value)}
                        onBlur={hideAllSensitive}
                        className="w-full min-h-[46px] bg-transparent border-0 outline-none pl-9 pr-12 text-[16px] font-medium not-italic leading-normal text-slate-900 placeholder:italic placeholder:font-normal placeholder:text-slate-400"
                        placeholder="e.g., Re-enter password"
                        autoComplete="new-password"
                        minLength={8}
                        required
                      />
                      <button
                        type="button"
                        onClick={() => setShowBootstrapConfirm((prev) => !prev)}
                        aria-label={showBootstrapConfirm ? 'Hide confirm password' : 'Show confirm password'}
                        aria-pressed={showBootstrapConfirm}
                        className="absolute right-0.5 top-1/2 -translate-y-1/2 h-[44px] w-[44px] inline-flex items-center justify-center rounded-md text-slate-600 hover:bg-slate-200/70 transition-colors"
                      >
                        {showBootstrapConfirm ? (
                          <EyeOff className="w-[18px] h-[18px]" aria-hidden="true" />
                        ) : (
                          <Eye className="w-[18px] h-[18px]" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  </div>

                  {!hasSyncKey && (
                    <div>
                      <label
                        htmlFor="bootstrap-sync-key"
                        className="block text-xs font-semibold mb-1 text-slate-800"
                      >
                        School Sync Key
                      </label>
                      <div className="relative flex items-center min-h-[48px] w-full rounded-lg border border-slate-300 bg-[#F8FAFC] focus-within:ring-2 focus-within:ring-[#0B3B8C]/30 focus-within:border-[#0B3B8C]">
                        <ShieldCheck
                          className="w-4 h-4 shrink-0 pointer-events-none absolute left-3 text-slate-500"
                          aria-hidden="true"
                        />
                        <input
                          id="bootstrap-sync-key"
                          name="bootstrapSyncKey"
                          type={showBootstrapSyncKey ? 'text' : 'password'}
                          value={bootstrapSyncKey}
                          onChange={(e) => setBootstrapSyncKey(e.target.value)}
                          onBlur={hideAllSensitive}
                          className="w-full min-h-[46px] bg-transparent border-0 outline-none pl-9 pr-12 text-[16px] font-medium not-italic leading-normal text-slate-900 placeholder:italic placeholder:font-normal placeholder:text-slate-400"
                          placeholder="e.g., Required to save to cloud"
                          autoComplete="off"
                          required
                        />
                        <button
                          type="button"
                          onClick={() => setShowBootstrapSyncKey((prev) => !prev)}
                          aria-label={showBootstrapSyncKey ? 'Hide sync key' : 'Show sync key'}
                          aria-pressed={showBootstrapSyncKey}
                          className="absolute right-0.5 top-1/2 -translate-y-1/2 h-[44px] w-[44px] inline-flex items-center justify-center rounded-md text-slate-600 hover:bg-slate-200/70 transition-colors"
                        >
                          {showBootstrapSyncKey ? (
                            <EyeOff className="w-[18px] h-[18px]" aria-hidden="true" />
                          ) : (
                            <Eye className="w-[18px] h-[18px]" aria-hidden="true" />
                          )}
                        </button>
                      </div>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={busy || !isOnline}
                    className="w-full min-h-[48px] px-4 rounded-lg font-semibold text-sm text-white bg-[#0B3B8C] hover:bg-[#0B2545] active:scale-[0.99] disabled:opacity-60 disabled:cursor-not-allowed transition-[background-color,transform,opacity] inline-flex items-center justify-center gap-2"
                  >
                    {busy ? (
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                    )}
                    <span>Create Admin Account</span>
                  </button>
                  <div className="pt-1 text-center">
                    <button
                      type="button"
                      onClick={() => {
                        setError('');
                        setSuccess('');
                        setUseStandardSignInDuringBootstrap(true);
                      }}
                      className="min-h-[44px] px-2 text-xs font-medium text-slate-600 hover:text-[#0B3B8C] underline underline-offset-2"
                    >
                      Already have portal credentials? Use Sign-In Form
                    </button>
                  </div>
                </form>
              </div>
            ) : (
              <div className="pt-3 border-t border-slate-100">
                {(remoteAuthNotice || isDeviceBanned) && !error && (
                  <div
                    role="alert"
                    className="bb-view-enter mb-3.5 px-3 py-2.5 rounded-xl border text-xs font-medium flex items-start gap-2"
                    style={{
                      backgroundColor: 'var(--status-danger-bg)',
                      color: 'var(--status-danger-text)',
                      borderColor: 'var(--status-danger-border)',
                    }}
                  >
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <div className="space-y-0.5">
                      <div>
                        {remoteAuthNotice || 'This device has been banned by the school Admin.'}
                      </div>
                      {isDeviceBanned && deviceBanReason && (
                        <div className="opacity-90">Reason: {deviceBanReason}</div>
                      )}
                    </div>
                  </div>
                )}

                {error && (
                  <div
                    role="alert"
                    className="bb-view-enter mb-3.5 px-3 py-2.5 rounded-xl border text-xs font-medium"
                    style={{
                      backgroundColor: 'var(--status-danger-bg)',
                      color: 'var(--status-danger-text)',
                      borderColor: 'var(--status-danger-border)',
                    }}
                  >
                    {error}
                  </div>
                )}

                {success && (
                  <div
                    role="status"
                    className="bb-view-enter mb-3.5 px-3 py-2.5 rounded-xl border text-xs font-medium"
                    style={{
                      backgroundColor: 'var(--status-success-bg)',
                      color: 'var(--status-success-text)',
                      borderColor: 'var(--status-success-border)',
                    }}
                  >
                    {success}
                  </div>
                )}

                {mode === 'signin' ? (
                  <form onSubmit={handleSignInSubmit} className="space-y-3.5" autoComplete="on">
                    <div>
                      <label
                        htmlFor="signin-username"
                        className="block text-xs font-semibold mb-1 text-slate-800"
                      >
                        {t.usernameLabel}
                      </label>
                      <div className="relative flex items-center min-h-[48px] w-full rounded-lg border border-slate-300 bg-[#F8FAFC] focus-within:ring-2 focus-within:ring-[#0B3B8C]/30 focus-within:border-[#0B3B8C]">
                        <User
                          className="w-4 h-4 shrink-0 pointer-events-none absolute left-3 text-slate-500"
                          aria-hidden="true"
                        />
                        <input
                          id="signin-username"
                          name="username"
                          type="text"
                          value={username}
                          onChange={(e) => setUsername(e.target.value)}
                          onBlur={hideAllSensitive}
                          className="w-full min-h-[46px] bg-transparent border-0 outline-none pl-9 pr-3 text-[16px] font-medium not-italic leading-normal text-slate-900 placeholder:italic placeholder:font-normal placeholder:text-slate-400"
                          placeholder="e.g., username, name@gmail.com, or ENR-2019-0001"
                          autoComplete="username"
                          autoCapitalize="none"
                          autoCorrect="off"
                          spellCheck={false}
                          required
                        />
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="signin-password"
                        className="block text-xs font-semibold mb-1 text-slate-800"
                      >
                        {t.passwordLabel}
                      </label>
                      <div className="relative flex items-center min-h-[48px] w-full rounded-lg border border-slate-300 bg-[#F8FAFC] focus-within:ring-2 focus-within:ring-[#0B3B8C]/30 focus-within:border-[#0B3B8C]">
                        <Lock
                          className="w-4 h-4 shrink-0 pointer-events-none absolute left-3 text-slate-500"
                          aria-hidden="true"
                        />
                        <input
                          id="signin-password"
                          name="password"
                          type={showPassword ? 'text' : 'password'}
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          onBlur={hideAllSensitive}
                          className="w-full min-h-[46px] bg-transparent border-0 outline-none pl-9 pr-12 text-[16px] font-medium not-italic leading-normal text-slate-900 placeholder:italic placeholder:font-normal placeholder:text-slate-400"
                          placeholder="Enter password"
                          autoComplete="current-password"
                          required
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((prev) => !prev)}
                          aria-label={showPassword ? 'Hide password' : 'Show password'}
                          aria-pressed={showPassword}
                          className="absolute right-0.5 top-1/2 -translate-y-1/2 h-[44px] w-[44px] inline-flex items-center justify-center rounded-md text-slate-600 hover:bg-slate-200/70 transition-colors"
                        >
                          {showPassword ? (
                            <EyeOff className="w-[18px] h-[18px]" aria-hidden="true" />
                          ) : (
                            <Eye className="w-[18px] h-[18px]" aria-hidden="true" />
                          )}
                        </button>
                      </div>
                    </div>

                    <TurnstileWidget
                      isOnline={isOnline}
                      resetKey={signInTurnstileResetKey}
                      onToken={setSignInTurnstileToken}
                      theme="light"
                    />

                    <button
                      type="submit"
                      disabled={busy}
                      className="w-full min-h-[48px] px-4 rounded-lg font-semibold text-sm text-white bg-[#0B3B8C] hover:bg-[#0B2545] active:scale-[0.99] disabled:opacity-60 disabled:cursor-not-allowed transition-[background-color,transform,opacity] inline-flex items-center justify-center gap-2"
                    >
                      {busy ? (
                        <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                      ) : (
                        <Lock className="w-4 h-4" aria-hidden="true" />
                      )}
                      <span>{busy ? 'Verifying...' : t.signInBtn}</span>
                    </button>

                    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 pt-0.5">
                      <button
                        type="button"
                        disabled={!isOnline}
                        aria-disabled={!isOnline}
                        onClick={() => {
                          if (!isOnline) return;
                          setError('');
                          setSuccess('');
                          hideAllSensitive();
                          setRecoveryPath('pin');
                          setResetStep('request');
                          setMode('forgot');
                        }}
                        className="min-h-[44px] px-1 text-xs font-semibold hover:underline rounded-md text-[#0B3B8C] disabled:text-slate-400 disabled:no-underline disabled:cursor-not-allowed"
                      >
                        {t.forgotBtn}
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleCloudCredentialRestore()}
                        disabled={isSyncing || busy}
                        className="min-h-[44px] px-1 inline-flex items-center gap-1 text-xs font-medium hover:underline rounded-md text-slate-600 disabled:opacity-60"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 shrink-0 ${isSyncing || busy ? 'animate-spin' : ''}`}
                          aria-hidden="true"
                        />
                        <span>{t.refreshBtn}</span>
                      </button>
                    </div>

                    {!isOnline && (
                      <div
                        role="status"
                        className="rounded-lg border border-amber-200 bg-amber-50/90 px-3 py-2 text-[11px] leading-snug text-amber-900 flex items-start gap-2"
                        style={{fontFamily: ethiopicFont}}
                      >
                        <WifiOff className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-700" aria-hidden="true" />
                        <span>{t.offlineRecoveryMsg}</span>
                      </div>
                    )}

                    {visibleSyncNotice && (
                      <p role="status" className="text-[11px] text-center text-slate-500">
                        {visibleSyncNotice}
                      </p>
                    )}
                    {isOnline && remoteNeedsBootstrap === true && useStandardSignInDuringBootstrap && (
                      <div className="pt-1 text-center">
                        <button
                          type="button"
                          onClick={() => {
                            setError('');
                            setSuccess('');
                            setUseStandardSignInDuringBootstrap(false);
                          }}
                          className="min-h-[44px] px-2 text-xs font-medium text-slate-600 hover:text-[#0B3B8C] underline underline-offset-2"
                        >
                          Return to One-Time Admin Setup
                        </button>
                      </div>
                    )}
                  </form>
                ) : (
                  <div className="space-y-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="text-sm font-bold text-[#0B2545]">
                        Restore or Reset Password
                      </h2>
                      <button
                        type="button"
                        onClick={() => {
                          hideAllSensitive();
                          setError('');
                          setSuccess('');
                          setMode('signin');
                        }}
                        className="min-h-[36px] px-2 rounded-lg inline-flex items-center gap-1 text-xs font-semibold text-[#0B3B8C] hover:bg-slate-100"
                      >
                        <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Back</span>
                      </button>
                    </div>

                    <div
                      role="tablist"
                      aria-label="Password recovery options"
                      className="grid grid-cols-3 gap-1 p-1 rounded-xl border border-slate-200 bg-[#F8FAFC]"
                    >
                      {(
                        [
                          {id: 'pin', label: 'PIN'},
                          {id: 'cloud', label: 'Cloud'},
                          {id: 'bundle', label: 'File'},
                        ] as const
                      ).map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          role="tab"
                          aria-selected={recoveryPath === tab.id}
                          onClick={() => {
                            setError('');
                            setSuccess('');
                            hideAllSensitive();
                            setRecoveryPath(tab.id);
                          }}
                          className="min-h-[40px] px-2 rounded-lg text-xs font-semibold transition-colors"
                          style={
                            recoveryPath === tab.id
                              ? {backgroundColor: '#0B3B8C', color: '#FFFFFF'}
                              : {color: '#475569'}
                          }
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>

                    {recoveryPath === 'pin' && (
                      <div className="space-y-3">
                        {!isOnline && (
                          <div
                            role="alert"
                            className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs leading-snug text-amber-900 flex items-start gap-2"
                            style={{fontFamily: ethiopicFont}}
                          >
                            <WifiOff className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" aria-hidden="true" />
                            <span>{t.offlineRecoveryMsg}</span>
                          </div>
                        )}

                        {resetStep === 'request' ? (
                          <div className="space-y-3">
                            <div>
                              <label htmlFor="recover-username" className="block text-xs font-semibold mb-1 text-slate-800">
                                Username or Registered Gmail
                              </label>
                              <div className="relative">
                                <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
                                <input
                                  id="recover-username"
                                  type="text"
                                  value={username}
                                  onChange={(e) => setUsername(e.target.value)}
                                  disabled={!isOnline || busy}
                                  className="w-full min-h-[46px] pl-9 pr-3 rounded-lg border border-slate-300 bg-[#F8FAFC] text-[16px] text-slate-900 placeholder:italic placeholder:text-slate-400 outline-none focus:ring-2 focus:ring-[#0B3B8C]/30 focus:border-[#0B3B8C] disabled:opacity-60"
                                  placeholder="e.g., username or name@gmail.com"
                                  autoCapitalize="none"
                                  spellCheck={false}
                                  required
                                />
                              </div>
                            </div>

                            <div>
                              <label htmlFor="recover-code" className="block text-xs font-semibold mb-1 text-slate-800">
                                Recovery PIN
                              </label>
                              <div className="relative">
                                <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
                                <input
                                  id="recover-code"
                                  type={showRecoveryCode ? 'text' : 'password'}
                                  value={recoveryCode}
                                  onChange={(e) => setRecoveryCode(e.target.value)}
                                  onBlur={hideAllSensitive}
                                  disabled={!isOnline || busy}
                                  autoCapitalize="none"
                                  autoCorrect="off"
                                  spellCheck={false}
                                  className="w-full min-h-[46px] pl-9 pr-12 rounded-lg border border-slate-300 bg-[#F8FAFC] text-[16px] text-slate-900 placeholder:italic placeholder:text-slate-400 outline-none focus:ring-2 focus:ring-[#0B3B8C]/30 focus:border-[#0B3B8C] disabled:opacity-60"
                                  placeholder="e.g., Biftu@2019"
                                  required
                                />
                                <button
                                  type="button"
                                  onClick={() => setShowRecoveryCode((prev) => !prev)}
                                  aria-label={showRecoveryCode ? 'Hide recovery PIN' : 'Show recovery PIN'}
                                  className="absolute right-0.5 top-1/2 -translate-y-1/2 h-[44px] w-[44px] inline-flex items-center justify-center rounded-md text-slate-600 hover:bg-slate-200/70"
                                >
                                  {showRecoveryCode ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                                </button>
                              </div>
                            </div>

                            <div>
                              <span className="block text-xs font-semibold mb-1.5 text-slate-800">
                                Delivery Channel
                              </span>
                              <div
                                role="radiogroup"
                                aria-label="Reset link delivery channel"
                                className="grid grid-cols-3 gap-1 p-1 rounded-xl border border-slate-200 bg-[#F8FAFC]"
                              >
                                {(
                                  [
                                    {id: 'GMAIL', label: 'Gmail', icon: Mail},
                                    {id: 'TELEGRAM', label: 'Telegram', icon: Send},
                                    {id: 'WHATSAPP', label: 'WhatsApp', icon: MessageCircle},
                                  ] as const
                                ).map((opt) => {
                                  const Icon = opt.icon;
                                  const active = resetChannel === opt.id;
                                  return (
                                    <button
                                      key={opt.id}
                                      type="button"
                                      role="radio"
                                      aria-checked={active}
                                      onClick={() => {
                                        setResetChannel(opt.id);
                                        setError('');
                                      }}
                                      className={`min-h-[40px] px-2 rounded-lg text-xs font-semibold transition-all inline-flex items-center justify-center gap-1.5 ${
                                        active
                                          ? 'bg-[#0B2545] text-white shadow-sm ring-1 ring-[#D99B26]/60'
                                          : 'text-slate-600 hover:bg-slate-200/60'
                                      }`}
                                    >
                                      <Icon
                                        className={`w-3.5 h-3.5 shrink-0 ${
                                          active ? 'text-[#F6C453]' : 'text-slate-500'
                                        }`}
                                        aria-hidden="true"
                                      />
                                      <span>{opt.label}</span>
                                    </button>
                                  );
                                })}
                              </div>
                            </div>

                            {resetChannel === 'GMAIL' ? (
                              <div>
                                <label htmlFor="recover-email" className="block text-xs font-semibold mb-1 text-slate-800">
                                  Registered Gmail Address
                                </label>
                                <div className="relative">
                                  <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
                                  <input
                                    id="recover-email"
                                    type="email"
                                    value={resetEmail}
                                    onChange={(e) => setResetEmail(e.target.value.toLowerCase())}
                                    disabled={!isOnline || busy}
                                    className="w-full min-h-[46px] pl-9 pr-3 rounded-lg border border-slate-300 bg-[#F8FAFC] text-[16px] text-slate-900 placeholder:italic placeholder:text-slate-400 outline-none focus:ring-2 focus:ring-[#0B3B8C]/30 focus:border-[#0B3B8C] disabled:opacity-60"
                                    placeholder="e.g., name@gmail.com"
                                    autoCapitalize="none"
                                    spellCheck={false}
                                    required
                                  />
                                </div>
                              </div>
                            ) : (
                              <div>
                                <label htmlFor="recover-phone" className="block text-xs font-semibold mb-1 text-slate-800">
                                  Registered Phone Number
                                </label>
                                <div className="relative">
                                  <Phone className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
                                  <input
                                    id="recover-phone"
                                    type="tel"
                                    value={resetPhone}
                                    onChange={(e) => setResetPhone(e.target.value)}
                                    disabled={!isOnline || busy}
                                    className="w-full min-h-[46px] pl-9 pr-3 rounded-lg border border-slate-300 bg-[#F8FAFC] text-[16px] text-slate-900 placeholder:italic placeholder:text-slate-400 outline-none focus:ring-2 focus:ring-[#0B3B8C]/30 focus:border-[#0B3B8C] disabled:opacity-60"
                                    placeholder="e.g., 0912345678"
                                    inputMode="tel"
                                    required
                                  />
                                </div>
                              </div>
                            )}

                            <p className="text-[11px] leading-snug text-slate-600">
                              Your Recovery PIN and registered contact are verified securely before sending a 2-minute single-use reset link.
                            </p>

                            <TurnstileWidget
                              isOnline={isOnline}
                              resetKey={resetTurnstileResetKey}
                              onToken={setResetTurnstileToken}
                              theme="light"
                            />

                            <button
                              type="button"
                              disabled={!isOnline || busy || resetResendRemainingSec > 0}
                              onClick={() => void handleRequestResetLink(resetChannel)}
                              className="w-full min-h-[48px] px-4 rounded-lg text-sm font-semibold text-white bg-[#0B3B8C] hover:bg-[#0B2545] active:scale-[0.99] disabled:opacity-60 disabled:cursor-not-allowed transition-[background-color,transform,opacity] inline-flex items-center justify-center gap-2"
                            >
                              {busy ? (
                                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                              ) : resetChannel === 'GMAIL' ? (
                                <Mail className="w-4 h-4" aria-hidden="true" />
                              ) : resetChannel === 'TELEGRAM' ? (
                                <Send className="w-4 h-4" aria-hidden="true" />
                              ) : (
                                <MessageCircle className="w-4 h-4" aria-hidden="true" />
                              )}
                              <span>
                                {resetChannel === 'GMAIL'
                                  ? 'Send Reset Link to Gmail'
                                  : resetChannel === 'TELEGRAM'
                                    ? `Send Reset Link via ${OFFICIAL_TELEGRAM_BOT_HANDLE}`
                                    : 'Send Reset Link via WhatsApp'}
                              </span>
                            </button>

                            {resetResendRemainingSec > 0 && (
                              <div className="flex justify-center">
                                <span
                                  role="status"
                                  className="inline-flex items-center gap-1.5 rounded-full border border-[#D99B26]/50 bg-[#FFFBEB] px-3 py-1 text-[11px] font-semibold text-[#0B2545] tabular-nums"
                                >
                                  <Clock className="w-3.5 h-3.5 text-[#D99B26] shrink-0" aria-hidden="true" />
                                  <span>
                                    Resend in {formatCountdownMmSs(resetResendRemainingSec)}
                                  </span>
                                </span>
                              </div>
                            )}

                            {resetDeliveryResult?.delivery === 'GMAIL' && (
                              <div className="rounded-lg border border-blue-200 bg-blue-50/80 px-3 py-2 text-[11px] leading-snug text-blue-900">
                                Check <span className="font-semibold">{resetDeliveryResult.maskedEmail || 'your registered Gmail inbox'}</span> and open the single-use reset link within 2 minutes using this same browser tab.
                              </div>
                            )}

                            {resetDeliveryResult?.delivery === 'WHATSAPP' &&
                              resetDeliveryResult.whatsappUrl && (
                                <a
                                  href={resetDeliveryResult.whatsappUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="w-full min-h-[46px] px-4 rounded-lg text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 inline-flex items-center justify-center gap-2"
                                >
                                  <ExternalLink className="w-4 h-4" aria-hidden="true" />
                                  <span>Open WhatsApp Reset Link</span>
                                </a>
                              )}

                            {resetDeliveryResult?.delivery === 'TELEGRAM' && (
                              <div className="rounded-lg border border-blue-200 bg-blue-50/80 px-3 py-2 text-[11px] leading-snug text-blue-900">
                                Check <span className="font-semibold">{OFFICIAL_TELEGRAM_BOT_HANDLE}</span> and tap the reset button inside 2 minutes using this same browser tab.
                              </div>
                            )}
                          </div>
                        ) : (
                          <form onSubmit={handleConfirmResetSubmit} className="space-y-3" autoComplete="off">
                            <div className="flex justify-center">
                              <span
                                role="status"
                                className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1 text-xs font-semibold tabular-nums ${
                                  isResetLinkExpired
                                    ? 'border-red-300 bg-red-50 text-red-900'
                                    : resetLinkRemainingSec <= 30
                                      ? 'border-amber-300 bg-amber-50 text-amber-900'
                                      : 'border-[#0B3B8C]/25 bg-[#EFF6FF] text-[#0B2545]'
                                }`}
                              >
                                <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                <span>
                                  {isResetLinkExpired
                                    ? 'Link expired (00:00)'
                                    : `Link expires in ${formatCountdownMmSs(resetLinkRemainingSec)}`}
                                </span>
                              </span>
                            </div>

                            <div>
                              <label htmlFor="confirm-recover-code" className="block text-xs font-semibold mb-1 text-slate-800">
                                Re-enter Recovery PIN
                              </label>
                              <div className="relative">
                                <input
                                  id="confirm-recover-code"
                                  type={showRecoveryCode ? 'text' : 'password'}
                                  value={recoveryCode}
                                  onChange={(e) => setRecoveryCode(e.target.value)}
                                  onBlur={hideAllSensitive}
                                  disabled={busy || !isOnline || isResetLinkExpired}
                                  autoCapitalize="none"
                                  autoCorrect="off"
                                  spellCheck={false}
                                  className="w-full min-h-[46px] pl-3 pr-12 rounded-lg border border-slate-300 bg-[#F8FAFC] text-[16px] text-slate-900 placeholder:italic placeholder:text-slate-400 outline-none focus:ring-2 focus:ring-[#0B3B8C]/30 focus:border-[#0B3B8C] disabled:opacity-60"
                                  placeholder="e.g., Biftu@2019"
                                  required
                                />
                                <button
                                  type="button"
                                  onClick={() => setShowRecoveryCode((prev) => !prev)}
                                  aria-label={showRecoveryCode ? 'Hide recovery PIN' : 'Show recovery PIN'}
                                  disabled={isResetLinkExpired}
                                  className="absolute right-0.5 top-1/2 -translate-y-1/2 h-[44px] w-[44px] inline-flex items-center justify-center rounded-md text-slate-600 hover:bg-slate-200/70 disabled:opacity-50"
                                >
                                  {showRecoveryCode ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                                </button>
                              </div>
                            </div>

                            <div>
                              <label htmlFor="recover-new-password" className="block text-xs font-semibold mb-1 text-slate-800">
                                New Password
                              </label>
                              <div className="relative">
                                <input
                                  id="recover-new-password"
                                  type={showNewPassword ? 'text' : 'password'}
                                  value={newPassword}
                                  onChange={(e) => setNewPassword(e.target.value)}
                                  onBlur={hideAllSensitive}
                                  disabled={busy || !isOnline || isResetLinkExpired}
                                  className="w-full min-h-[46px] pl-3 pr-12 rounded-lg border border-slate-300 bg-[#F8FAFC] text-[16px] text-slate-900 placeholder:italic placeholder:text-slate-400 outline-none focus:ring-2 focus:ring-[#0B3B8C]/30 focus:border-[#0B3B8C] disabled:opacity-60"
                                  placeholder="e.g., 8+ characters"
                                  autoComplete="new-password"
                                  minLength={8}
                                  required
                                />
                                <button
                                  type="button"
                                  onClick={() => setShowNewPassword((prev) => !prev)}
                                  aria-label={showNewPassword ? 'Hide new password' : 'Show new password'}
                                  disabled={isResetLinkExpired}
                                  className="absolute right-0.5 top-1/2 -translate-y-1/2 h-[44px] w-[44px] inline-flex items-center justify-center rounded-md text-slate-600 hover:bg-slate-200/70 disabled:opacity-50"
                                >
                                  {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                                </button>
                              </div>
                            </div>

                            <div>
                              <label htmlFor="recover-confirm-password" className="block text-xs font-semibold mb-1 text-slate-800">
                                Confirm New Password
                              </label>
                              <div className="relative">
                                <input
                                  id="recover-confirm-password"
                                  type={showConfirmNewPassword ? 'text' : 'password'}
                                  value={confirmNewPassword}
                                  onChange={(e) => setConfirmNewPassword(e.target.value)}
                                  onBlur={hideAllSensitive}
                                  disabled={busy || !isOnline || isResetLinkExpired}
                                  className="w-full min-h-[46px] pl-3 pr-12 rounded-lg border border-slate-300 bg-[#F8FAFC] text-[16px] text-slate-900 placeholder:italic placeholder:text-slate-400 outline-none focus:ring-2 focus:ring-[#0B3B8C]/30 focus:border-[#0B3B8C] disabled:opacity-60"
                                  placeholder="e.g., Re-enter password"
                                  autoComplete="new-password"
                                  minLength={8}
                                  required
                                />
                                <button
                                  type="button"
                                  onClick={() => setShowConfirmNewPassword((prev) => !prev)}
                                  aria-label={showConfirmNewPassword ? 'Hide confirm password' : 'Show confirm password'}
                                  disabled={isResetLinkExpired}
                                  className="absolute right-0.5 top-1/2 -translate-y-1/2 h-[44px] w-[44px] inline-flex items-center justify-center rounded-md text-slate-600 hover:bg-slate-200/70 disabled:opacity-50"
                                >
                                  {showConfirmNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                                </button>
                              </div>
                            </div>

                            <button
                              type="submit"
                              disabled={busy || !isOnline || isResetLinkExpired}
                              className="w-full min-h-[46px] px-4 rounded-lg text-sm font-semibold text-white bg-[#0B3B8C] hover:bg-[#0B2545] disabled:opacity-60 disabled:cursor-not-allowed inline-flex items-center justify-center gap-2"
                            >
                              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <KeyRound className="w-4 h-4" />}
                              <span>Confirm Password Reset</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                hideAllSensitive();
                                setError('');
                                setSuccess('');
                                setResetToken('');
                                setResetLinkExpiresAtMs(0);
                                setResetLinkRemainingSec(0);
                                setResetStep('request');
                              }}
                              className="w-full min-h-[40px] px-3 rounded-lg text-xs font-semibold text-[#0B3B8C] hover:bg-slate-100"
                            >
                              Request a New Reset Link
                            </button>
                          </form>
                        )}
                      </div>
                    )}

                    {recoveryPath === 'cloud' && (
                      <div className="space-y-3 text-xs text-slate-600">
                        <p>
                          Pull the latest salted account verifiers from your school cloud database.
                        </p>
                        <button
                          type="button"
                          onClick={() => void handleCloudCredentialRestore()}
                          disabled={busy || isSyncing || !isOnline}
                          className="w-full min-h-[46px] px-4 rounded-lg text-sm font-semibold text-white bg-[#0B3B8C] hover:bg-[#0B2545] disabled:opacity-60 inline-flex items-center justify-center gap-2"
                        >
                          {busy || isSyncing ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <CloudDownload className="w-4 h-4" />
                          )}
                          <span>Restore from Cloud</span>
                        </button>
                      </div>
                    )}

                    {recoveryPath === 'bundle' && (
                      <div className="space-y-3">
                        <div>
                          <label htmlFor="bundle-passphrase" className="block text-xs font-semibold mb-1 text-slate-800">
                            Bundle Passphrase
                          </label>
                          <div className="relative">
                            <input
                              id="bundle-passphrase"
                              type={showBundlePassphrase ? 'text' : 'password'}
                              value={bundlePassphrase}
                              onChange={(e) => setBundlePassphrase(e.target.value)}
                              onBlur={hideAllSensitive}
                              className="w-full min-h-[46px] pl-3 pr-12 rounded-lg border border-slate-300 bg-[#F8FAFC] text-[16px] text-slate-900 placeholder:italic placeholder:text-slate-400 outline-none focus:ring-2 focus:ring-[#0B3B8C]/30 focus:border-[#0B3B8C]"
                              placeholder="e.g., Encryption passphrase"
                              autoComplete="off"
                            />
                            <button
                              type="button"
                              onClick={() => setShowBundlePassphrase((prev) => !prev)}
                              aria-label={showBundlePassphrase ? 'Hide passphrase' : 'Show passphrase'}
                              className="absolute right-0.5 top-1/2 -translate-y-1/2 h-[44px] w-[44px] inline-flex items-center justify-center rounded-md text-slate-600 hover:bg-slate-200/70"
                            >
                              {showBundlePassphrase ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                            </button>
                          </div>
                        </div>
                        <label className="w-full min-h-[46px] px-4 rounded-lg border border-dashed border-slate-400 bg-[#F8FAFC] text-xs font-semibold text-[#0B3B8C] flex items-center justify-center gap-2 cursor-pointer hover:bg-slate-100">
                          <Upload className="w-4 h-4" />
                          <span>Choose Encrypted Credential File</span>
                          <input
                            type="file"
                            accept=".json,application/json"
                            onChange={handleBundleFileRestore}
                            className="hidden"
                          />
                        </label>
                      </div>
                    )}
                  </div>
                )}

                {showCloudConnect && (
                  <form
                    onSubmit={handleInlineCloudConnect}
                    className="mt-4 pt-3.5 border-t border-slate-200 space-y-2.5"
                    autoComplete="off"
                  >
                    <p className="text-xs font-semibold text-[#0B2545]">
                      Connect School Cloud Sync
                    </p>
                    <input
                      type="url"
                      value={cloudUrlInput}
                      onChange={(e) => setCloudUrlInput(e.target.value)}
                      placeholder="e.g., https://your-worker.workers.dev"
                      className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 bg-[#F8FAFC] text-[16px] text-slate-900 placeholder:italic placeholder:text-slate-400 outline-none"
                      required
                    />
                    <div className="relative">
                      <input
                        type={showCloudKeyInput ? 'text' : 'password'}
                        value={cloudKeyInput}
                        onChange={(e) => setCloudKeyInput(e.target.value)}
                        onBlur={hideAllSensitive}
                        placeholder="e.g., School sync key"
                        className="w-full min-h-[44px] pl-3 pr-12 rounded-lg border border-slate-300 bg-[#F8FAFC] text-[16px] text-slate-900 placeholder:italic placeholder:text-slate-400 outline-none"
                        required
                      />
                      <button
                        type="button"
                        onClick={() => setShowCloudKeyInput((prev) => !prev)}
                        aria-label={showCloudKeyInput ? 'Hide sync key' : 'Show sync key'}
                        className="absolute right-0.5 top-1/2 -translate-y-1/2 h-[44px] w-[44px] inline-flex items-center justify-center rounded-md text-slate-600 hover:bg-slate-200/70"
                      >
                        {showCloudKeyInput ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                    <button
                      type="submit"
                      disabled={busy || isSyncing || !isOnline}
                      className="w-full min-h-[44px] px-3 rounded-lg text-xs font-semibold text-white bg-[#0B3B8C] hover:bg-[#0B2545] disabled:opacity-60 inline-flex items-center justify-center gap-1.5"
                    >
                      {busy || isSyncing ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <CloudDownload className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      <span>Connect &amp; Pull Accounts</span>
                    </button>
                  </form>
                )}
              </div>
            )}

            {/* Compact Card Footer */}
            <footer className="mt-4 pt-3.5 border-t border-slate-100 flex flex-col items-center gap-2.5">
              <a
                href="/?enroll=1"
                className="w-full min-h-[56px] px-4 py-2.5 rounded-xl border text-left transition-colors hover:opacity-95 flex items-center gap-3"
                style={{
                  backgroundColor: 'rgba(217, 155, 38, 0.14)',
                  borderColor: 'rgba(217, 155, 38, 0.6)',
                  color: '#0B2545',
                }}
              >
                <span className="w-9 h-9 rounded-lg bg-[#0B2545] text-[#F6C453] inline-flex items-center justify-center shrink-0">
                  <UserPlus className="w-4 h-4" aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-xs font-extrabold leading-tight">
                    {t.enrollBtn}
                  </span>
                  <span className="block text-[11px] font-medium text-slate-700 leading-snug mt-0.5">
                    {t.enrollSub}
                  </span>
                </span>
                <ChevronRight className="w-4 h-4 shrink-0 text-[#0B2545]" aria-hidden="true" />
              </a>

              <a
                href={getTelegramBotDeepLink('welcome')}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full min-h-[52px] px-4 py-2.5 rounded-xl border border-[#D99B26]/65 bg-[#0B2545] text-white text-left transition-colors hover:bg-[#13345e] flex items-center gap-3 shadow-sm"
              >
                <span className="w-9 h-9 rounded-lg bg-[#D99B26]/20 border border-[#D99B26]/55 text-[#F6C453] inline-flex items-center justify-center shrink-0">
                  <Send className="w-4 h-4" aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-xs font-extrabold leading-tight text-white">
                    {t.tgTitle}
                  </span>
                  <span className="block text-[11px] font-medium text-slate-200 leading-snug mt-0.5">
                    {t.tgSub}
                  </span>
                </span>
                <ChevronRight className="w-4 h-4 shrink-0 text-[#F6C453]" aria-hidden="true" />
              </a>

              <div className="flex flex-wrap items-center justify-center gap-2 text-[11px]">
                <span
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border font-medium"
                  style={
                    isOnline
                      ? {
                          backgroundColor: 'var(--status-success-bg)',
                          color: 'var(--status-success-text)',
                          borderColor: 'var(--status-success-border)',
                        }
                      : {
                          backgroundColor: '#F8FAFC',
                          color: '#475569',
                          borderColor: 'var(--border-subtle)',
                        }
                  }
                >
                  {isOnline ? (
                    <Wifi className="w-3 h-3 shrink-0" aria-hidden="true" />
                  ) : (
                    <WifiOff className="w-3 h-3 shrink-0" aria-hidden="true" />
                  )}
                  <span>{isOnline ? 'Online' : 'Offline Ready'}</span>
                </span>

                {mode === 'signin' && !showBootstrapAdminCard && !isCloudReady && (
                  <button
                    type="button"
                    onClick={() => {
                      setError('');
                      setShowCloudConnect((prev) => !prev);
                    }}
                    className="inline-flex items-center gap-1 font-semibold hover:underline px-1 text-[#0B3B8C]"
                  >
                    <Cloud className="w-3 h-3 shrink-0" aria-hidden="true" />
                    <span>Connect Cloud</span>
                  </button>
                )}
              </div>
            </footer>
          </div>
          </div>

          {/* Standalone Public Links (?guide=1 & ?about=1) */}
          <div className="space-y-2">
            <a
              href="/?guide=1"
              className="w-full min-h-[52px] px-4 py-2.5 rounded-xl border border-slate-200 bg-white/95 shadow-sm flex items-center justify-between gap-3 hover:bg-slate-50 transition-colors"
            >
              <span className="min-w-0">
                <span className="block text-xs font-bold text-[#0B2545]">{t.guideTitle}</span>
                <span className="block text-[11px] text-slate-600 truncate">{t.guideBody}</span>
              </span>
              <ChevronRight className="w-4 h-4 shrink-0 text-[#D99B26]" aria-hidden="true" />
            </a>

            <a
              href="/?about=1"
              className="w-full min-h-[52px] px-4 py-2.5 rounded-xl border border-slate-200 bg-white/95 shadow-sm flex items-center justify-between gap-3 hover:bg-slate-50 transition-colors"
            >
              <span className="min-w-0">
                <span className="block text-xs font-bold text-[#0B2545]">{t.aboutTitle}</span>
                <span className="block text-[11px] text-slate-600 leading-snug">{t.aboutBody}</span>
              </span>
              <ChevronRight className="w-4 h-4 shrink-0 text-[#D99B26]" aria-hidden="true" />
            </a>

            <div className="w-full rounded-2xl border border-slate-200 bg-white/95 shadow-sm overflow-hidden">
              <button
                type="button"
                aria-expanded={resetGuideOpen}
                aria-controls="signin-reset-password-guide"
                onClick={() => setResetGuideOpen((prev) => !prev)}
                className="w-full min-h-[52px] px-4 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-slate-50 transition-colors"
              >
                <span className="flex items-center gap-3 min-w-0 flex-1">
                  <span className="w-8 h-8 rounded-lg bg-[#0B3B8C]/10 text-[#0B3B8C] inline-flex items-center justify-center shrink-0">
                    <KeyRound className="w-4 h-4" aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span
                      className="block text-xs font-bold text-[#0B2545]"
                      style={{fontFamily: ethiopicFont}}
                    >
                      {t.resetGuideTitle}
                    </span>
                    <span
                      className="block text-[11px] text-slate-600 truncate"
                      style={{fontFamily: ethiopicFont}}
                    >
                      {t.resetGuideBody}
                    </span>
                  </span>
                </span>
                <ChevronRight
                  className={`w-4 h-4 shrink-0 text-[#D99B26] transition-transform duration-200 ${
                    resetGuideOpen ? 'rotate-90' : ''
                  }`}
                  aria-hidden="true"
                />
              </button>

              <div
                id="signin-reset-password-guide"
                className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${
                  resetGuideOpen ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
                }`}
              >
                <div className="overflow-hidden">
                  <div className="px-4 pb-4 pt-3 border-t border-slate-100 space-y-3">
                    <ol
                      className="space-y-3 text-[11.5px] leading-snug text-slate-700"
                      style={{fontFamily: ethiopicFont}}
                    >
                      {t.resetGuideSteps.map((step, idx) => (
                        <li key={step.title} className="flex items-start gap-2.5">
                          <span className="w-5 h-5 rounded-full bg-[#0B2545] text-white text-[10px] font-bold inline-flex items-center justify-center shrink-0 mt-0.5 tabular-nums shadow-sm">
                            {idx + 1}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block font-bold text-[#0B2545]">{step.title}</span>
                            <span className="block text-slate-600 mt-0.5">{step.body}</span>
                          </span>
                        </li>
                      ))}
                    </ol>
                    <p
                      className="pt-2.5 border-t border-slate-100 text-[11px] text-slate-500 flex items-start gap-1.5"
                      style={{fontFamily: ethiopicFont}}
                    >
                      <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#D99B26]" aria-hidden="true" />
                      <span>{t.resetGuideHelpNote}</span>
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* Matching Curved Navy & Gold Institutional Bottom Footer */}
      <footer
        className="relative z-10 w-full bg-[#0B2545] text-white/90 pt-5 pb-4 px-4 text-center"
        style={{
          paddingBottom: 'max(1rem, env(safe-area-inset-bottom))',
          borderTopLeftRadius: '50% 18px',
          borderTopRightRadius: '50% 18px',
          borderTop: '2.5px solid #D99B26',
        }}
      >
        <p className="text-[11px] font-semibold tracking-wide text-[#F6C453]">
          {t.footerLine}
        </p>
      </footer>
    </main>
  );
};
