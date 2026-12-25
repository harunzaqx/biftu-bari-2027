import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  ChevronDown,
  ChevronRight,
  Cloud,
  CloudUpload,
  GraduationCap,
  Image as ImageIcon,
  KeyRound,
  Loader2,
  Monitor,
  RefreshCw,
  RotateCcw,
  Smartphone,
  Stethoscope,
  Trash2,
  Upload,
} from 'lucide-react';
import {AccountsSecurityPanel} from '../components/AccountsSecurityPanel';
import {DataHealthCheckCard} from '../components/DataHealthCheckCard';
import {NumericInput} from '../components/NumericInput';
import {OnlineEnrollmentSettingsPanel} from '../components/OnlineEnrollmentSettingsPanel';
import {RolloverWizardModal} from '../components/RolloverWizardModal';
import {HighlightText, SearchBox} from '../components/SearchBox';
import {StampStudio} from '../components/StampStudio';
import {TelegramBotControlCard} from '../components/TelegramBotControlCard';
import {TreeDisclosure} from '../components/TreeDisclosure';
import {useSchool} from '../context/SchoolContext';
import {SCHOOL_CAMPUS_URL, SCHOOL_CREST_URL} from '../data/defaults';
import {subjectAppliesToFolder} from '../data/subjectPresets';
import type {CalendarDisplayMode, SyncProvider, ThemeMode} from '../types/school';
import {normalizeEndpoint, pushMediaAssetImmediately} from '../services/syncEngine';
import {clampScrimOpacity, getEffectiveCampusPhoto} from '../utils/campusPhoto';
import {stripTrailingSlash} from '../utils/cloudSyncConfig';
import {getEffectiveSchoolLogo} from '../utils/schoolLogo';
import {getMissingProfileFields, resolveDirectorSignatory} from '../utils/identity';
import {compressImageForUpload} from '../utils/imageCompression';
import {
  estimateOfflineStorageUsage,
  formatBytesReadable,
  type OfflineStorageEstimate,
} from '../utils/offlineStorage';
import {matchesUniversalQuery} from '../utils/universalSearch';

const SETTINGS_GROUP_IDS = [
  'settings-profile',
  'settings-doctor',
  'settings-appearance',
  'settings-grading',
  'settings-sync',
  'settings-online-enrollment',
  'settings-credentials',
  'settings-storage',
];

export const SettingsView: React.FC = () => {
  const {
    settings,
    snapshot,
    session,
    isAdmin,
    isMasterAdmin,
    setTheme,
    setCalendarDisplayMode,
    updateSettings,
    clearDemoDataAndStartFresh,
    pullCredentialsNow,
    uploadAllLocalDataToCloud,
    checkForUpdateAndSync,
    compactCachedThumbnails,
    isSyncing,
    isUploading,
    syncProgress,
    lastSyncMessage,
    updateCheck,
    resolveConflict,
    openDisclosures,
    toggleDisclosureExclusive,
    setDisclosureOpen,
    navigateAndScrollTo,
    activeTab,
    showToast,
  } = useSchool();

  const [settingsQuery, setSettingsQuery] = useState('');
  const [manualSearchOverrides, setManualSearchOverrides] = useState<Record<string, boolean>>({});
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (
      activeTab === 'school-stamp' ||
      activeTab === 'director-stamp' ||
      activeTab === 'director-signature'
    ) {
      setSettingsQuery('');
      setManualSearchOverrides({});
      setDisclosureOpen('settings-profile', true);
    }
  }, [activeTab, setDisclosureOpen]);

  // Cloud Sync fields
  const [provider, setProvider] = useState<SyncProvider>(settings.cloudSync.provider);
  const [endpointUrl, setEndpointUrl] = useState(settings.cloudSync.endpointUrl);
  const [publicKey, setPublicKey] = useState(settings.cloudSync.publicKey);
  const syncFormDirtyRef = useRef(false);

  useEffect(() => {
    if (!syncFormDirtyRef.current) {
      setProvider(settings.cloudSync.provider);
      setEndpointUrl(settings.cloudSync.endpointUrl);
      setPublicKey(settings.cloudSync.publicKey);
    }
  }, [
    settings.cloudSync.provider,
    settings.cloudSync.endpointUrl,
    settings.cloudSync.publicKey,
  ]);

  // One-time demo purge
  const [purgePwd, setPurgePwd] = useState('');
  const [purgeMsg, setPurgeMsg] = useState('');
  const [purging, setPurging] = useState(false);
  const [rolloverOpen, setRolloverOpen] = useState(false);
  const [autoLockError, setAutoLockError] = useState<string | null>(null);
  const [passMarkError, setPassMarkError] = useState<string | null>(null);
  const [logoSizeNote, setLogoSizeNote] = useState('');
  const [logoUploadError, setLogoUploadError] = useState('');
  const [campusSizeNote, setCampusSizeNote] = useState('');
  const [campusUploadError, setCampusUploadError] = useState('');
  const [campusPreviewOpen, setCampusPreviewOpen] = useState(false);
  const [campusPreviewMode, setCampusPreviewMode] = useState<'desktop' | 'phone'>('desktop');
  const [scrimError, setScrimError] = useState<string | null>(null);
  const [storageEstimate, setStorageEstimate] = useState<OfflineStorageEstimate | null>(null);
  const [storageLoading, setStorageLoading] = useState(false);
  const [compactingCache, setCompactingCache] = useState(false);

  const refreshStorageEstimate = async () => {
    setStorageLoading(true);
    try {
      const est = await estimateOfflineStorageUsage();
      setStorageEstimate(est);
    } finally {
      setStorageLoading(false);
    }
  };

  useEffect(() => {
    if (isAdmin) {
      void refreshStorageEstimate();
    }
  }, [isAdmin]);

  // Reset search overrides and collapsed-by-default preview when leaving Settings
  useEffect(() => {
    return () => {
      setCampusPreviewOpen(false);
    };
  }, []);

  const buildCloudSyncFromForm = () => {
    const trimmedUrl = stripTrailingSlash(endpointUrl);
    const cleanKey = publicKey.trim();
    const endpointChanged =
      normalizeEndpoint(trimmedUrl) !== normalizeEndpoint(settings.cloudSync.endpointUrl) ||
      provider !== settings.cloudSync.provider;
    return {
      ...settings.cloudSync,
      provider,
      endpointUrl: trimmedUrl,
      publicKey: cleanKey,
      configuredByUser: true,
      enabled: Boolean(
        trimmedUrl &&
          provider !== 'none' &&
          (provider !== 'cloudflare-worker' || cleanKey),
      ),
      autoSyncEnabled: settings.cloudSync.autoSyncEnabled !== false,
      ...(endpointChanged
        ? {
            lastSyncedAt: undefined,
            lastCloudSyncAt: undefined,
            lastSyncedEndpoint: undefined,
          }
        : {}),
    };
  };

  const handleSaveCloudSync = (e: React.FormEvent) => {
    e.preventDefault();
    syncFormDirtyRef.current = false;
    updateSettings({
      cloudSync: buildCloudSyncFromForm(),
    });
    showToast('Cloud sync settings saved offline');
  };

  const handleDemoPurge = async (e: React.FormEvent) => {
    e.preventDefault();
    setPurging(true);
    setPurgeMsg('');
    try {
      const res = await clearDemoDataAndStartFresh(purgePwd);
      setPurgeMsg(res.message);
      if (res.ok) setPurgePwd('');
    } finally {
      setPurging(false);
    }
  };

  const demoAlreadyPurged = Boolean(settings.demoDataPurgedAt);

  const normalizedQuery = settingsQuery.trim().toLowerCase().replace(/\s+/g, ' ');

  // Settings deep search index with comprehensive synonym keywords
  const deepMatches = useMemo(() => {
    const index: Array<{
      disclosureId: string;
      targetId: string;
      label: string;
      description: string;
      keywords: string;
    }> = [
      {
        disclosureId: 'settings-profile',
        targetId: 'settings-profile',
        label: 'School Profile & Photo (Stamp, Signature & Campus Background)',
        description:
          'School name, location, office phone, director name & title, crest logo, reset default crest, campus photo sign-in background, mobile toggle, dim level, circular school stamp, director stamp, signature studio',
        keywords:
          'school name phone office tel logo crest reset default app crest campus photo sign in background wallpaper mobile dim scrim opacity preview stamp director stamp card back title signature afaan oromo recolor eraser threshold opacity rotation photo portrait',
      },
      {
        disclosureId: 'settings-doctor',
        targetId: 'settings-doctor',
        label: 'System Self-Doctor & Data Fixer',
        description: 'Audit missing FIN, FAN, photos, unstaffed subjects, homeroom teachers, and official seals',
        keywords: 'doctor fixer missing fin fan photo unstaffed audit incomplete printer qr health check',
      },
      {
        disclosureId: 'settings-appearance',
        targetId: 'settings-appearance',
        label: 'Appearance & Security Lock',
        description: 'Blue & White, Light, and Dark themes plus inactivity auto-lock timeout',
        keywords: 'theme blue white light dark auto lock 15 minutes timeout security inactivity',
      },
      {
        disclosureId: 'settings-grading',
        targetId: 'settings-grading',
        label: 'Grading & Promotion',
        description: 'Ethiopian/Gregorian calendar mode, promotion pass mark, weights, semester rollover, new Grade 9 intake',
        keywords: 'calendar dual ethiopian gregorian ec gc pass mark weight semester promotion grade 9 rollover academic year',
      },
      {
        disclosureId: 'settings-sync',
        targetId: 'conflict-resolver-section',
        label: 'Cloud & Device Sync',
        description: 'Cloudflare Worker (D1), Supabase, Firebase sync, outbox, and side-by-side conflict resolver',
        keywords: 'sync cloudflare supabase firebase endpoint conflict outbox update printer qr excel',
      },
      {
        disclosureId: 'settings-online-enrollment',
        targetId: 'settings-online-enrollment',
        label: 'Online Enrollment & Fees',
        description:
          'Public self-enrollment bank/mobile money account, payment instruction, ETB fees for New, Promoted, and Repeated students, browser alerts, and CBE SMS Forwarder setup',
        keywords:
          'online enrollment fees etb bank telebirr cbe account number instruction new promoted repeated registration payment receipt alerts sms forwarder webhook regex',
      },
      {
        disclosureId: 'settings-credentials',
        targetId: 'settings-credentials',
        label: 'Accounts & Security',
        description:
          'Connected devices & login activity, remote logout, ban/unban devices, change password, restore/reset password, teacher RBAC accounts, and encrypted JSON credential bundle',
        keywords:
          'connected devices login activity remote logout ban unban remove rename password change restore reset pin recovery teacher account rbac pbkdf2 credential bundle encrypt json',
      },
      {
        disclosureId: 'settings-storage',
        targetId: 'settings-storage',
        label: 'Storage & Backup',
        description: 'Backup, Excel IDs, sequence counters, and one-time Clear Demo / Test Data purge',
        keywords: 'storage backup excel demo test data purge reset fresh printer qr',
      },
    ];
    if (!normalizedQuery) return index;
    return index.filter((item) =>
      matchesUniversalQuery(settingsQuery, [item.label, item.description, item.keywords]),
    );
  }, [normalizedQuery, settingsQuery]);

  const searchMatchedGroupIds = useMemo(
    () => new Set(deepMatches.map((m) => m.disclosureId)),
    [deepMatches],
  );

  // Decoupled expansion: collapsed by default & mutually exclusive when not searching
  const isGroupOpen = (id: string, defaultOpen = false): boolean => {
    if (normalizedQuery) {
      if (manualSearchOverrides[id] !== undefined) {
        return manualSearchOverrides[id];
      }
      return searchMatchedGroupIds.has(id);
    }
    return defaultOpen ? openDisclosures[id] !== false : Boolean(openDisclosures[id]);
  };

  const toggleGroup = (id: string, defaultOpen = false) => {
    if (normalizedQuery) {
      const current = isGroupOpen(id, defaultOpen);
      setManualSearchOverrides((prev) => ({...prev, [id]: !current}));
      return;
    }
    toggleDisclosureExclusive(id, SETTINGS_GROUP_IDS);
  };

  const clearSearch = () => {
    setSettingsQuery('');
    setManualSearchOverrides({});
    searchInputRef.current?.focus();
  };

  const jumpToMatch = (disclosureId: string, targetId: string) => {
    if (normalizedQuery) {
      setManualSearchOverrides((prev) => ({...prev, [disclosureId]: true}));
    } else {
      setDisclosureOpen(disclosureId, true);
    }
    requestAnimationFrame(() => {
      document.getElementById(targetId)?.scrollIntoView({behavior: 'smooth', block: 'start'});
    });
  };

  // System Self-Doctor diagnostics
  const doctorIssues = useMemo(() => {
    const issues: Array<{
      id: string;
      severity: 'warn' | 'danger';
      source: string;
      detail: string;
      onFix: () => void;
    }> = [];

    snapshot.students
      .filter((s) => !s.deletedAt && s.registrationStatus === 'Active')
      .forEach((s) => {
        const missing = getMissingProfileFields(s, 'Student');
        if (missing.length > 0) {
          const fLabel = snapshot.classFolders.find((f) => f.id === s.folderId)?.label || s.folderId;
          issues.push({
            id: `st-${s.id}`,
            severity: missing.includes('FIN') || missing.includes('FAN') ? 'danger' : 'warn',
            source: `${fLabel} → ${s.fullName} (${s.id})`,
            detail: `Missing: ${missing.join(', ')}`,
            onFix: () =>
              navigateAndScrollTo({
                route: 'students',
                folderId: s.folderId,
                targetId: 'students-list-section',
              }),
          });
        }
      });

    snapshot.teachers
      .filter((t) => !t.deletedAt && t.registrationStatus === 'Active')
      .forEach((t) => {
        const missing = getMissingProfileFields(t, 'Teacher');
        if (missing.length > 0) {
          issues.push({
            id: `tc-${t.id}`,
            severity: 'warn',
            source: `Teachers → ${t.fullName} (${t.id})`,
            detail: `Missing: ${missing.join(', ')}`,
            onFix: () => navigateAndScrollTo({route: 'teachers'}),
          });
        }
      });

    snapshot.classFolders.forEach((folder) => {
      if (!folder.homeroomTeacherId) {
        issues.push({
          id: `hr-${folder.id}`,
          severity: 'warn',
          source: `${folder.label} → Homeroom`,
          detail: 'No homeroom teacher assigned',
          onFix: () => navigateAndScrollTo({route: 'teachers'}),
        });
      }
      snapshot.subjects
        .filter((sub) => sub.status !== 'archived' && subjectAppliesToFolder(sub, folder.grade, folder.stream, folder.id))
        .forEach((sub) => {
          const staffed = snapshot.teachers.some(
            (t) =>
              !t.deletedAt &&
              t.registrationStatus === 'Active' &&
              t.subjects.includes(sub.id) &&
              (t.assignedFolderIds.length === 0 || t.assignedFolderIds.includes(folder.id)),
          );
          if (!staffed) {
            issues.push({
              id: `sub-${folder.id}-${sub.id}`,
              severity: 'danger',
              source: `${folder.label} → ${sub.name} (${sub.code})`,
              detail: 'Unstaffed section-subject slot',
              onFix: () => navigateAndScrollTo({route: 'subjects'}),
            });
          }
        });
    });

    if (!settings.media.schoolStamp) {
      issues.push({
        id: 'media-stamp',
        severity: 'warn',
        source: 'School Profile → Official School Stamp',
        detail: 'No circular school stamp uploaded yet',
        onFix: () => jumpToMatch('settings-profile', 'settings-profile'),
      });
    }

    if (!settings.media.directorSignature) {
      issues.push({
        id: 'media-sig',
        severity: 'warn',
        source: 'School Profile → Director Signature',
        detail: 'No director signature saved yet',
        onFix: () => jumpToMatch('settings-profile', 'settings-profile'),
      });
    }

    return issues;
  }, [snapshot, settings.media, navigateAndScrollTo]);

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setLogoSizeNote('');
    setLogoUploadError('');
    try {
      const result = await compressImageForUpload(file, {
        kind: 'media',
        preserveAlpha: true,
      });
      updateSettings({media: {...settings.media, schoolLogo: result.dataUrl}});
      setLogoSizeNote(result.summary);
      showToast(`Updated school crest logo (${result.summary})`);
      if (settings.cloudSync?.enabled && (typeof navigator === 'undefined' || navigator.onLine)) {
        void pushMediaAssetImmediately(
          settings.cloudSync,
          'schoolLogo',
          result.dataUrl,
          settings.deviceId,
        ).then((res) => {
          if (res.ok && res.uploaded) {
            showToast('School crest logo synced to Cloud');
          } else if (res.error) {
            showToast(`Logo saved locally (cloud sync queued: ${res.error})`);
          }
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not process school logo image.';
      setLogoUploadError(msg);
      showToast(msg);
    }
  };

  const handleResetLogo = () => {
    setLogoSizeNote('');
    setLogoUploadError('');
    updateSettings({media: {...settings.media, schoolLogo: SCHOOL_CREST_URL}});
    showToast('Reset logo to default app crest');
  };

  const handleCampusPhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setCampusSizeNote('');
    setCampusUploadError('');
    try {
      // 'campusPhoto' scales longest edge to max 1400px, targeting <= 250 KB WebP
      const result = await compressImageForUpload(file, {
        kind: 'campusPhoto',
        preserveAlpha: false,
      });
      updateSettings({
        media: {...settings.media, campusPhoto: result.dataUrl},
        campusPhotoUpdatedAt: new Date().toISOString(),
      });
      setCampusSizeNote(result.summary);
      showToast(`Updated campus background photo (${result.summary})`);
      if (settings.cloudSync?.enabled && (typeof navigator === 'undefined' || navigator.onLine)) {
        void pushMediaAssetImmediately(
          settings.cloudSync,
          'campusPhoto',
          result.dataUrl,
          settings.deviceId,
        ).then((res) => {
          if (res.ok && res.uploaded) {
            showToast('Campus photo synced to Cloud');
          } else if (res.error) {
            showToast(`Campus photo saved locally (cloud sync queued: ${res.error})`);
          }
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not process campus photo.';
      setCampusUploadError(msg);
      showToast(msg);
    }
  };

  const handleResetCampusPhoto = () => {
    setCampusSizeNote('');
    setCampusUploadError('');
    updateSettings({
      media: {...settings.media, campusPhoto: ''},
      campusPhotoUpdatedAt: new Date().toISOString(),
    });
    showToast('Reset Sign-In background to default campus photo');
  };

  const effectiveCampusPreviewUrl = getEffectiveCampusPhoto(settings);
  const currentScrimOpacity = clampScrimOpacity(settings.campusPhotoScrimOpacity ?? 60);
  const showCampusOnMobile = Boolean(settings.campusPhotoOnMobile);

  const sectionMatched = (id: string) =>
    !normalizedQuery || searchMatchedGroupIds.has(id);

  const signedInCredential = useMemo(() => {
    if (!session?.accountId) return null;
    return (
      snapshot.credentials.find(
        (c) => c.accountId === session.accountId && !c.deletedAt,
      ) || null
    );
  }, [session?.accountId, snapshot.credentials]);

  const needsRecoveryPinSetup =
    (session?.role === 'Admin' || session?.role === 'Teacher') &&
    Boolean(signedInCredential) &&
    (!signedInCredential?.recoveryPinHash || signedInCredential.recoveryPinHash === 'NONE');

  if (!isAdmin) {
    return (
      <div className="bb-card rounded-2xl p-8 text-center max-w-lg mx-auto">
        <p className="font-semibold">Admin Access Required</p>
        <p className="text-sm mt-1" style={{color: 'var(--text-muted)'}}>
          System settings, credentials, and backups are restricted to Admin accounts.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4 max-w-5xl mx-auto">
      {/* Security Health Banner for Admin / Teacher without a Recovery PIN */}
      {needsRecoveryPinSetup && (
        <div
          className="rounded-2xl border p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          style={{
            backgroundColor: 'var(--status-warning-bg, #FFFBEB)',
            borderColor: 'var(--status-warning-border, #F59E0B)',
            color: 'var(--status-warning-text, #92400E)',
          }}
          role="note"
        >
          <div className="flex items-start gap-2.5">
            <KeyRound className="w-4 h-4 shrink-0 mt-0.5" />
            <div className="text-xs leading-relaxed">
              <p className="font-semibold">Security Health Tip: Set Your Recovery PIN</p>
              <p className="opacity-90">
                Your account does not have a Recovery PIN configured yet. Add a Recovery PIN and verify your registered phone number so you can securely recover access offline.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setSettingsQuery('');
              setManualSearchOverrides({});
              setDisclosureOpen('settings-credentials', true);
              window.setTimeout(() => {
                document
                  .getElementById('settings-credentials')
                  ?.scrollIntoView({behavior: 'smooth', block: 'start'});
              }, 80);
            }}
            className="min-h-[36px] px-3 rounded-lg border text-xs font-semibold shrink-0 self-start sm:self-center"
            style={{
              backgroundColor: 'var(--surface-card)',
              borderColor: 'var(--status-warning-border, #F59E0B)',
              color: 'var(--status-warning-text, #92400E)',
            }}
          >
            Configure Recovery PIN
          </button>
        </div>
      )}

      {/* Sticky Deep Settings Search Bar — always mounted outside filtered branches */}
      <div
        className="rounded-2xl p-3 space-y-2 border"
        style={{
          position: 'sticky',
          top: 'var(--app-header-height, 56px)',
          zIndex: 25,
          backgroundColor: 'var(--surface-card)',
          opacity: 1,
          borderColor: 'var(--border-subtle)',
          boxShadow: 'var(--shadow-card)',
        }}
      >
        <SearchBox
          stableKey="settings-search-input"
          inputRef={searchInputRef}
          value={settingsQuery}
          onChange={(next) => {
            setSettingsQuery(next);
            if (!next.trim()) {
              setManualSearchOverrides({});
            }
          }}
          onClear={() => setManualSearchOverrides({})}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && normalizedQuery && deepMatches[0]) {
              e.preventDefault();
              jumpToMatch(deepMatches[0].disclosureId, deepMatches[0].targetId);
            } else if (e.key === 'Escape' && settingsQuery) {
              e.preventDefault();
              clearSearch();
            }
          }}
          placeholder="Deep search settings (stamp, signature, theme, password, sync, rollover)..."
          ariaLabel="Deep search settings"
        />

        {normalizedQuery && deepMatches.length > 0 && (
          <div className="flex flex-wrap gap-1.5" role="list" aria-label="Matching settings">
            {deepMatches.map((m) => (
              <button
                key={m.targetId}
                type="button"
                onClick={() => jumpToMatch(m.disclosureId, m.targetId)}
                className="min-h-[36px] px-2.5 rounded-lg text-xs font-semibold border hover:bg-[var(--brand-soft)]"
                style={{
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--brand-primary)',
                  backgroundColor: 'var(--surface-elevated)',
                }}
              >
                <HighlightText text={m.label} query={normalizedQuery} />
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Empty Search Result Card */}
      {normalizedQuery && deepMatches.length === 0 && (
        <div className="bb-card rounded-2xl p-8 text-center space-y-3">
          <p className="text-sm font-semibold">No matching settings found</p>
          <p className="text-xs" style={{color: 'var(--text-muted)'}}>
            No setting sections matched &ldquo;{settingsQuery.trim()}&rdquo;.
          </p>
          <button
            type="button"
            onClick={clearSearch}
            className="bb-btn-primary text-xs"
          >
            Reset Search
          </button>
        </div>
      )}

      {/* School Profile & Photo + Smart Stamp Studio + Signature Studio */}
      {sectionMatched('settings-profile') && (
        <div id="settings-profile" className="scroll-mt-28">
          <TreeDisclosure
            id="settings-profile"
            title={<HighlightText text="School Profile & Photo (Stamp & Signature Studio)" query={normalizedQuery} />}
            subtitle={`${settings.schoolName} · Director: ${settings.directorName}`}
            icon={<Building2 className="w-4 h-4" style={{color: 'var(--brand-accent)'}} />}
            isOpen={isGroupOpen('settings-profile')}
            onToggle={() => toggleGroup('settings-profile')}
            className="bb-card"
          >
            <div className="p-4 pt-2 space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
                <div className="md:col-span-3 flex flex-col items-center gap-2">
                  <img
                    src={getEffectiveSchoolLogo(settings)}
                    alt="School Logo"
                    className="w-20 h-20 rounded-full object-cover bg-white border"
                    style={{borderColor: 'var(--border-subtle)'}}
                  />
                  {logoSizeNote && (
                    <span className="text-[11px] font-semibold text-emerald-700 text-center break-all">
                      {logoSizeNote}
                    </span>
                  )}
                  {logoUploadError && (
                    <span className="text-[11px] font-semibold text-red-600 text-center">
                      {logoUploadError}
                    </span>
                  )}
                  <label className="bb-btn-secondary w-full max-w-[180px] justify-center inline-flex items-center gap-1.5 text-xs cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    <span>Upload Logo</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={(e) => void handleLogoUpload(e)}
                      className="hidden"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={handleResetLogo}
                    className="w-full max-w-[180px] min-h-[38px] px-2.5 rounded-lg border text-[11px] font-semibold inline-flex items-center justify-center gap-1.5 hover:bg-[var(--brand-soft)]"
                    style={{
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Reset to Default App Crest</span>
                  </button>
                </div>
                <div className="md:col-span-9 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <label className="space-y-1">
                    <span className="font-semibold">School Name</span>
                    <input
                      value={settings.schoolName}
                      onChange={(e) => updateSettings({schoolName: e.target.value})}
                      className="bb-input w-full"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-semibold">School Office Phone (ID Back Notice)</span>
                    <NumericInput
                      inputMode="tel"
                      allowEmpty
                      placeholder="e.g., 046-112-XXXX or 0911-XXXXXX"
                      value={settings.schoolPhone || ''}
                      onRawChange={(raw) => updateSettings({schoolPhone: raw})}
                      onCommitString={(val) => updateSettings({schoolPhone: val})}
                      className="bb-input w-full tabular-data"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-semibold">Director Name</span>
                    <input
                      value={settings.directorName}
                      onChange={(e) => updateSettings({directorName: e.target.value})}
                      placeholder="e.g., Biftu Bari Director"
                      className="bb-input w-full"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-semibold">Director Role / Job Title</span>
                    <input
                      placeholder="e.g., School Director"
                      value={settings.directorTitle ?? ''}
                      onChange={(e) => updateSettings({directorTitle: e.target.value})}
                      className="bb-input w-full"
                    />
                  </label>
                  <label className="space-y-1 sm:col-span-2">
                    <span className="font-semibold">Location Line</span>
                    <input
                      value={settings.locationLine}
                      onChange={(e) => updateSettings({locationLine: e.target.value})}
                      className="bb-input w-full"
                    />
                  </label>
                  <div
                    className="sm:col-span-2 rounded-xl border px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3"
                    style={{
                      backgroundColor: 'var(--surface-elevated)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    <div className="min-w-0">
                      <div className="font-semibold">Include Director Stamp on Card Back</div>
                      <div className="text-[11px]" style={{color: 'var(--text-muted)'}}>
                        Off by default (circular school stamp + signature used). Caption:{' '}
                        <span className="font-semibold" style={{color: 'var(--text-primary)'}}>
                          {resolveDirectorSignatory(snapshot).caption}
                        </span>
                      </div>
                    </div>
                    <label className="inline-flex items-center gap-2 cursor-pointer min-h-[44px] px-1">
                      <input
                        type="checkbox"
                        aria-label="Include Director Stamp on Card Back"
                        checked={Boolean(settings.media.includeDirectorStampOnCardBack)}
                        onChange={(e) =>
                          updateSettings({
                            media: {
                              ...settings.media,
                              includeDirectorStampOnCardBack: e.target.checked,
                            },
                          })
                        }
                        className="w-5 h-5 rounded accent-[#0B3B8C]"
                      />
                    </label>
                  </div>
                </div>
              </div>

              {/* Admin-Only Campus Photo (Sign-In Background) */}
              {isAdmin && (
                <div
                  id="settings-campus-photo-section"
                  className="scroll-mt-28 pt-5 border-t space-y-4"
                  style={{borderColor: 'var(--border-subtle)'}}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-bold flex items-center gap-2">
                        <ImageIcon className="w-4 h-4" style={{color: 'var(--brand-accent)'}} />
                        <span>Campus Photo (Sign-In Background)</span>
                      </h4>
                      <p className="text-xs mt-0.5" style={{color: 'var(--text-muted)'}}>
                        Displayed behind the Sign-In card on tablets & desktops (optional on phones). Compressed automatically to WebP up to 1400px (≤ 250 KB target).
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
                    <div className="md:col-span-5 space-y-2">
                      <div
                        className="relative aspect-video w-full rounded-xl overflow-hidden border bg-slate-900"
                        style={{borderColor: 'var(--border-subtle)'}}
                      >
                        <img
                          src={effectiveCampusPreviewUrl || SCHOOL_CAMPUS_URL}
                          alt="Sign-In Campus Background"
                          className="w-full h-full object-cover"
                        />
                        <div
                          className="absolute inset-0 pointer-events-none"
                          style={{
                            backgroundColor: `rgba(11, 37, 69, ${currentScrimOpacity / 100})`,
                          }}
                        />
                        <span className="absolute bottom-2 right-2 px-2 py-0.5 rounded-md text-[10px] font-bold text-white bg-black/50 tabular-data">
                          Dim {currentScrimOpacity}%
                        </span>
                      </div>
                      {campusSizeNote && (
                        <p className="text-[11px] font-semibold text-emerald-700 break-all">{campusSizeNote}</p>
                      )}
                      {campusUploadError && (
                        <p className="text-[11px] font-semibold text-red-600">{campusUploadError}</p>
                      )}
                      <div className="flex flex-wrap gap-2">
                        <label className="bb-btn-secondary flex-1 min-w-[140px] justify-center inline-flex items-center gap-1.5 text-xs cursor-pointer">
                          <Upload className="w-3.5 h-3.5" />
                          <span>Upload Campus Photo</span>
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            onChange={(e) => void handleCampusPhotoUpload(e)}
                            className="hidden"
                          />
                        </label>
                        <button
                          type="button"
                          onClick={handleResetCampusPhoto}
                          className="bb-btn-secondary min-h-[44px] px-3 text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Reset to Default</span>
                        </button>
                      </div>
                    </div>

                    <div className="md:col-span-7 space-y-3 text-xs">
                      <label
                        className="flex items-center justify-between gap-3 p-3 rounded-xl border cursor-pointer"
                        style={{
                          backgroundColor: 'var(--surface-elevated)',
                          borderColor: 'var(--border-subtle)',
                        }}
                      >
                        <div>
                          <div className="font-semibold">Show Dimmed Campus Photo on Phones</div>
                          <div className="text-[11px]" style={{color: 'var(--text-muted)'}}>
                            Off by default so small phones stay fast and lightweight over mobile data.
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={showCampusOnMobile}
                          onChange={(e) =>
                            updateSettings({campusPhotoOnMobile: e.target.checked})
                          }
                          className="w-5 h-5 rounded accent-[#0B2545] shrink-0"
                        />
                      </label>

                      <div
                        className="p-3 rounded-xl border space-y-2.5"
                        style={{
                          backgroundColor: 'var(--surface-elevated)',
                          borderColor: 'var(--border-subtle)',
                        }}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <label htmlFor="campus-scrim-range" className="font-semibold">
                            Backdrop Dim Level (35%–85%)
                          </label>
                          <div className="w-20">
                            <NumericInput
                              id="campus-scrim-num"
                              inputMode="numeric"
                              min={35}
                              max={85}
                              defaultValue={60}
                              fieldLabel="Backdrop Dim Level"
                              value={currentScrimOpacity}
                              onCommitNumber={(val) => {
                                setScrimError(null);
                                updateSettings({campusPhotoScrimOpacity: clampScrimOpacity(val)});
                              }}
                              onValidationError={setScrimError}
                              className="bb-input w-full text-center text-[16px] py-1 min-h-[36px] tabular-data"
                            />
                          </div>
                        </div>
                        <input
                          id="campus-scrim-range"
                          type="range"
                          min={35}
                          max={85}
                          step={1}
                          value={currentScrimOpacity}
                          onChange={(e) => {
                            setScrimError(null);
                            updateSettings({campusPhotoScrimOpacity: clampScrimOpacity(Number(e.target.value))});
                          }}
                          className="w-full accent-[#0B2545]"
                        />
                        {scrimError && (
                          <p className="text-[11px] font-medium" style={{color: 'var(--status-warning-text)'}}>
                            {scrimError}
                          </p>
                        )}
                      </div>

                      {/* Collapsed-by-default Live Preview */}
                      <div
                        className="rounded-xl border overflow-hidden"
                        style={{borderColor: 'var(--border-subtle)'}}
                      >
                        <button
                          type="button"
                          onClick={() => setCampusPreviewOpen((prev) => !prev)}
                          aria-expanded={campusPreviewOpen}
                          className="w-full min-h-[44px] px-3.5 py-2 flex items-center justify-between text-xs font-semibold hover:bg-[var(--brand-soft)] transition-colors"
                          style={{backgroundColor: 'var(--surface-elevated)'}}
                        >
                          <span>Live Preview</span>
                          {campusPreviewOpen ? (
                            <ChevronDown className="w-4 h-4 shrink-0" />
                          ) : (
                            <ChevronRight className="w-4 h-4 shrink-0" />
                          )}
                        </button>
                        {campusPreviewOpen && (
                          <div className="p-3 space-y-3 bg-[var(--surface-card)]">
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => setCampusPreviewMode('phone')}
                                className="min-h-[36px] px-3 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5"
                                style={
                                  campusPreviewMode === 'phone'
                                    ? {backgroundColor: '#0B2545', color: '#FFFFFF', borderColor: '#0B2545'}
                                    : {borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)'}
                                }
                              >
                                <Smartphone className="w-3.5 h-3.5" />
                                <span>Phone (360px)</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setCampusPreviewMode('desktop')}
                                className="min-h-[36px] px-3 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5"
                                style={
                                  campusPreviewMode === 'desktop'
                                    ? {backgroundColor: '#0B2545', color: '#FFFFFF', borderColor: '#0B2545'}
                                    : {borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)'}
                                }
                              >
                                <Monitor className="w-3.5 h-3.5" />
                                <span>Desktop (16:9)</span>
                              </button>
                            </div>

                            <div className="flex justify-center">
                              <div
                                className={`relative rounded-xl overflow-hidden border flex items-center justify-center p-4 ${
                                  campusPreviewMode === 'phone'
                                    ? 'w-full max-w-[360px] min-h-[260px]'
                                    : 'w-full aspect-video'
                                }`}
                                style={{
                                  backgroundColor: '#F8FAFC',
                                  borderColor: 'var(--border-subtle)',
                                }}
                              >
                                {(campusPreviewMode === 'desktop' || showCampusOnMobile) && (
                                  <>
                                    <img
                                      src={effectiveCampusPreviewUrl || SCHOOL_CAMPUS_URL}
                                      alt=""
                                      className="absolute inset-0 w-full h-full object-cover"
                                    />
                                    <div
                                      className="absolute inset-0"
                                      style={{
                                        backgroundColor: `rgba(11, 37, 69, ${currentScrimOpacity / 100})`,
                                      }}
                                    />
                                  </>
                                )}
                                <div className="relative z-10 w-full max-w-[240px] rounded-xl bg-white p-3 shadow-lg border border-slate-200 text-center space-y-2">
                                  <img
                                    src={getEffectiveSchoolLogo(settings)}
                                    alt=""
                                    className="w-9 h-9 mx-auto rounded-full object-cover border border-[#D99B26]"
                                  />
                                  <div className="text-[11px] font-bold text-[#0B2545]">
                                    Biftu Bari Secondary School
                                  </div>
                                  <div className="h-6 rounded bg-slate-100 border border-slate-200" />
                                  <div className="h-6 rounded bg-slate-100 border border-slate-200" />
                                  <div className="h-7 rounded bg-[#0B2545] text-white text-[10px] font-semibold flex items-center justify-center">
                                    Sign In to Portal
                                  </div>
                                </div>
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              <div className="pt-4 border-t" style={{borderColor: 'var(--border-subtle)'}}>
                <StampStudio />
              </div>
            </div>
          </TreeDisclosure>
        </div>
      )}

      {/* System Self-Doctor & Data Fixer */}
      {sectionMatched('settings-doctor') && (
        <div id="settings-doctor" className="scroll-mt-28">
          <TreeDisclosure
            id="settings-doctor"
            title={<HighlightText text="System Self-Doctor & Data Fixer" query={normalizedQuery} />}
            subtitle={
              doctorIssues.length === 0
                ? 'All records, stamps, and assignments look complete'
                : `${doctorIssues.length} item(s) need attention — click Fix Now`
            }
            icon={<Stethoscope className="w-4 h-4" style={{color: doctorIssues.length ? 'var(--status-warning-text)' : 'var(--status-success-text)'}} />}
            isOpen={isGroupOpen('settings-doctor')}
            onToggle={() => toggleGroup('settings-doctor')}
            className="bb-card"
          >
            <div className="p-4 pt-2 space-y-2">
              {doctorIssues.length === 0 ? (
                <p className="text-xs py-3" style={{color: 'var(--status-success-text)'}}>
                  No missing profiles, unstaffed subjects, or missing official seals detected.
                </p>
              ) : (
                <div className="divide-y max-h-[380px] overflow-y-auto" style={{borderColor: 'var(--border-subtle)'}}>
                  {doctorIssues.slice(0, 60).map((issue) => (
                    <div key={issue.id} className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <div className="font-semibold truncate">{issue.source}</div>
                        <div
                          style={{
                            color:
                              issue.severity === 'danger'
                                ? 'var(--status-danger-text)'
                                : 'var(--status-warning-text)',
                          }}
                        >
                          {issue.detail}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={issue.onFix}
                        className="bb-btn-secondary inline-flex items-center gap-1 text-xs min-h-[38px] px-3 shrink-0"
                      >
                        <span>Fix Now</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </TreeDisclosure>
        </div>
      )}
      {/* Appearance & Auto-Lock */}
      {sectionMatched('settings-appearance') && (
        <div id="settings-appearance" className="scroll-mt-28">
          <TreeDisclosure
            id="settings-appearance"
            title={<HighlightText text="Appearance & Security Lock" query={normalizedQuery} />}
            subtitle={`Theme: ${settings.theme} · Auto-lock: ${settings.autoLockMinutes} min`}
            isOpen={isGroupOpen('settings-appearance')}
            onToggle={() => toggleGroup('settings-appearance')}
            className="bb-card"
          >
        <div className="p-4 pt-2 grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="space-y-2">
            <span className="text-xs font-semibold">Application Theme</span>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {(
                [
                  ...(isMasterAdmin
                    ? [
                        {id: 'sovereign-obsidian-gold' as ThemeMode, label: 'Obsidian Gold'},
                        {id: 'sovereign-cyber-matrix' as ThemeMode, label: 'Cyber Matrix'},
                      ]
                    : []),
                  {id: 'blue-white' as ThemeMode, label: 'Blue & White'},
                  {id: 'light' as ThemeMode, label: 'Light'},
                  {id: 'dark' as ThemeMode, label: 'Dark'},
                ] as Array<{id: ThemeMode; label: string}>
              ).map((t) => {
                const active = settings.theme === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTheme(t.id)}
                    className="min-h-[44px] rounded-xl text-xs font-semibold border px-2"
                    style={
                      active
                        ? {
                            backgroundColor: 'var(--brand-primary)',
                            color: 'var(--text-on-brand)',
                            borderColor: 'var(--brand-primary)',
                          }
                        : {
                            backgroundColor: 'var(--surface-elevated)',
                            borderColor: 'var(--border-subtle)',
                          }
                    }
                  >
                    {t.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2">
            <label htmlFor="autolock-input" className="text-xs font-semibold block">
              Inactivity Auto-Lock Timeout (1–240 min)
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <NumericInput
                id="autolock-input"
                inputMode="numeric"
                min={1}
                max={240}
                defaultValue={3}
                fieldLabel="Auto-Lock Timeout"
                value={settings.autoLockMinutes}
                onCommitNumber={(val) => updateSettings({autoLockMinutes: val})}
                onValidationError={setAutoLockError}
                placeholder="e.g., 3"
                className="bb-input w-28 tabular-data"
              />
              <div className="flex flex-wrap gap-1.5">
                {[3, 5, 10, 15, 30].map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => {
                      setAutoLockError(null);
                      updateSettings({autoLockMinutes: m});
                    }}
                    className="min-h-[38px] px-2.5 rounded-lg border text-xs font-semibold tabular-data"
                    style={
                      settings.autoLockMinutes === m
                        ? {
                            backgroundColor: 'var(--brand-primary)',
                            color: 'var(--text-on-brand)',
                            borderColor: 'var(--brand-primary)',
                          }
                        : {
                            backgroundColor: 'var(--surface-elevated)',
                            borderColor: 'var(--border-subtle)',
                          }
                    }
                  >
                    {m}m
                  </button>
                ))}
              </div>
            </div>
            {autoLockError && (
              <p className="text-[11px] font-medium" role="status" style={{color: 'var(--status-warning-text)'}}>
                {autoLockError}
              </p>
            )}
          </div>
        </div>
      </TreeDisclosure>
        </div>
      )}

      {/* Grading, Calendar & Promotion */}
      {sectionMatched('settings-grading') && (
        <div id="settings-grading" className="scroll-mt-28">
          <TreeDisclosure
            id="settings-grading"
            title={<HighlightText text="Grading & Promotion" query={normalizedQuery} />}
            subtitle={`Calendar: ${settings.calendarDisplayMode.toUpperCase()} · Pass mark: ${settings.passMark} · AY ${settings.academicYear} E.C.`}
            icon={<GraduationCap className="w-4 h-4" style={{color: 'var(--brand-accent)'}} />}
            isOpen={isGroupOpen('settings-grading')}
            onToggle={() => toggleGroup('settings-grading')}
            className="bb-card"
          >
        <div className="p-4 pt-2 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <span className="text-xs font-semibold block">Calendar Display Mode</span>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    {id: 'dual', label: 'Dual E.C. / G.C.'},
                    {id: 'ec', label: 'E.C. Only'},
                    {id: 'gc', label: 'G.C. Only'},
                  ] as Array<{id: CalendarDisplayMode; label: string}>
                ).map((mode) => {
                  const active = settings.calendarDisplayMode === mode.id;
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => setCalendarDisplayMode(mode.id)}
                      className="min-h-[44px] rounded-xl text-[11px] font-semibold border px-2"
                      style={
                        active
                          ? {backgroundColor: 'var(--brand-primary)', color: 'var(--text-on-brand)', borderColor: 'var(--brand-primary)'}
                          : {backgroundColor: 'var(--surface-elevated)', borderColor: 'var(--border-subtle)'}
                      }
                    >
                      {mode.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <label htmlFor="pass-mark-input" className="text-xs font-semibold block">
                Promotion Pass Mark (30–90)
              </label>
              <NumericInput
                id="pass-mark-input"
                inputMode="numeric"
                min={30}
                max={90}
                defaultValue={50}
                fieldLabel="Promotion Pass Mark"
                value={settings.passMark}
                onCommitNumber={(val) => updateSettings({passMark: val})}
                onValidationError={setPassMarkError}
                placeholder="e.g., 50"
                className="bb-input w-full tabular-data"
              />
              {passMarkError && (
                <p className="text-[11px] font-medium" role="status" style={{color: 'var(--status-warning-text)'}}>
                  {passMarkError}
                </p>
              )}
            </div>
          </div>

          {isAdmin && (
            <div
              className="rounded-2xl border p-3.5 sm:p-4 flex items-start justify-between gap-4"
              style={{
                backgroundColor: 'var(--surface-elevated)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <div className="space-y-1 min-w-0">
                <label
                  htmlFor="toggle-detailed-student-marks"
                  className="text-xs sm:text-sm font-bold block"
                >
                  Show Detailed Assessment Marks to All Students
                </label>
                <p className="text-[11px] leading-snug" style={{color: 'var(--text-muted)'}}>
                  Off by default. When turned off, Student Self-Tracking displays only subject name,
                  final total, and pass/fail status without individual quiz, test, midterm, or final
                  exam breakdowns.
                </p>
              </div>
              <button
                id="toggle-detailed-student-marks"
                type="button"
                role="switch"
                aria-checked={Boolean(settings.showDetailedStudentMarks)}
                onClick={() => {
                  const next = !Boolean(settings.showDetailedStudentMarks);
                  updateSettings({showDetailedStudentMarks: next});
                  try {
                    localStorage.setItem('biftu_bari_show_detailed_marks_v1', next ? '1' : '0');
                  } catch {
                    // ignore storage quota errors
                  }
                }}
                className="relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors"
                style={{
                  backgroundColor: settings.showDetailedStudentMarks
                    ? 'var(--brand-primary)'
                    : 'var(--border-subtle)',
                  borderColor: settings.showDetailedStudentMarks
                    ? 'var(--brand-primary)'
                    : 'var(--border-subtle)',
                }}
              >
                <span
                  className="inline-block h-5 w-5 rounded-full bg-white shadow transition-transform"
                  style={{
                    transform: settings.showDetailedStudentMarks
                      ? 'translateX(22px)'
                      : 'translateX(2px)',
                  }}
                />
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => setRolloverOpen(true)}
            className="bb-btn-primary inline-flex items-center gap-2 text-xs"
          >
            <GraduationCap className="w-4 h-4" />
            <span>Academic Year Promotion &amp; Rollover Wizard (E.C.)</span>
          </button>
        </div>
      </TreeDisclosure>
        </div>
      )}

      {/* Cloud & Device Sync */}
      {sectionMatched('settings-sync') && (
        <div id="settings-sync" className="scroll-mt-28">
          <TreeDisclosure
            id="settings-sync"
            title={<HighlightText text="Cloud & Device Sync" query={normalizedQuery} />}
            subtitle={`Outbox: ${snapshot.syncOutbox.length} pending · Conflicts: ${snapshot.conflicts.length}`}
            icon={<Cloud className="w-4 h-4" style={{color: 'var(--brand-accent)'}} />}
            isOpen={isGroupOpen('settings-sync')}
            onToggle={() => toggleGroup('settings-sync')}
            className="bb-card"
          >
        <div className="p-4 pt-2 space-y-5">
          {isAdmin && <DataHealthCheckCard />}
          <form onSubmit={handleSaveCloudSync} className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">Provider</label>
              <select
                value={provider}
                onChange={(e) => {
                  syncFormDirtyRef.current = true;
                  setProvider(e.target.value as SyncProvider);
                }}
                className="bb-input w-full"
              >
                <option value="none">Offline Only</option>
                <option value="cloudflare-worker">Cloudflare Worker (D1)</option>
                <option value="supabase">Supabase REST</option>
                <option value="firebase">Firebase RTDB</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Endpoint URL</label>
              <input
                type="url"
                value={endpointUrl}
                onChange={(e) => {
                  syncFormDirtyRef.current = true;
                  setEndpointUrl(e.target.value);
                }}
                placeholder="e.g., https://your-worker.workers.dev"
                className="bb-input w-full"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">
                {provider === 'cloudflare-worker' ? 'X-School-Sync-Key' : 'Public Key / Auth'}
              </label>
              <input
                type="password"
                value={publicKey}
                onChange={(e) => {
                  syncFormDirtyRef.current = true;
                  setPublicKey(e.target.value);
                }}
                placeholder="e.g., Your school sync key"
                className="bb-input w-full"
              />
            </div>
            {provider === 'cloudflare-worker' &&
              Boolean(stripTrailingSlash(endpointUrl)) &&
              !publicKey.trim() && (
                <div
                  className="md:col-span-3 flex items-start gap-2.5 p-3 rounded-xl border text-xs"
                  style={{
                    backgroundColor: 'var(--status-warning-bg)',
                    borderColor: 'var(--status-warning-border)',
                    color: 'var(--status-warning-text)',
                  }}
                >
                  <KeyRound className="w-4 h-4 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-semibold">Sync key required to connect:</span>{' '}
                    Cloudflare Worker (D1) is pre-selected with your school endpoint URL. Enter
                    your <span className="font-semibold">X-School-Sync-Key</span> once above and
                    click <span className="font-semibold">Save Sync Config</span> to enable
                    automatic cloud sync on this device.
                  </div>
                </div>
              )}
            <div className="md:col-span-3">
              <label
                className="flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer text-xs"
                style={{
                  backgroundColor: 'var(--surface-elevated)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <input
                  type="checkbox"
                  checked={settings.cloudSync.autoSyncEnabled !== false}
                  onChange={(e) => {
                    updateSettings({
                      cloudSync: {
                        ...settings.cloudSync,
                        autoSyncEnabled: e.target.checked,
                        autoSyncUserEdited: true,
                      },
                    });
                  }}
                  className="mt-0.5 rounded"
                />
                <span>
                  <span className="font-semibold block">
                    Automatic 1-minute background check &amp; upload
                  </span>
                  <span style={{color: 'var(--text-muted)'}}>
                    Enabled by default. Automatically uploads queued changes and checks for cloud updates every 60 seconds while online.
                  </span>
                </span>
              </label>
            </div>
            <div className="md:col-span-3 space-y-2.5">
              <div className="flex flex-wrap gap-2">
                <button type="submit" className="bb-btn-secondary text-xs min-h-[44px]">
                  Save Sync Config
                </button>
                <button
                  type="button"
                  onClick={() => pullCredentialsNow()}
                  disabled={isSyncing}
                  className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs min-h-[44px]"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                  <span>Refresh Login Credentials</span>
                </button>
                <button
                  type="button"
                  onClick={() => checkForUpdateAndSync()}
                  disabled={isSyncing}
                  className="bb-btn-primary inline-flex items-center gap-1.5 text-xs min-h-[44px]"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                  <span>Check for Update & Sync</span>
                </button>
              </div>
              <div>
                <button
                  type="button"
                  onClick={() => {
                    syncFormDirtyRef.current = false;
                    void uploadAllLocalDataToCloud(buildCloudSyncFromForm());
                  }}
                  disabled={isUploading}
                  className="bb-btn-secondary w-full sm:w-auto inline-flex items-center justify-center gap-2 text-xs min-h-[44px] font-semibold whitespace-nowrap"
                >
                  {isUploading ? (
                    <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
                  ) : (
                    <CloudUpload className="w-4 h-4 shrink-0" />
                  )}
                  <span>{isUploading ? 'Uploading to Cloud...' : 'Upload All Local Data to Cloud'}</span>
                </button>
              </div>
            </div>
            {syncProgress && (
              <div className="md:col-span-3 space-y-1.5 p-3 rounded-xl border" style={{borderColor: 'var(--border-subtle)', backgroundColor: 'var(--surface-elevated)'}}>
                <div className="flex items-center justify-between gap-2 text-xs font-medium tabular-data">
                  <span>{syncProgress.detail}</span>
                  <span>
                    {syncProgress.total > 0
                      ? `${Math.min(syncProgress.completed, syncProgress.total)} / ${syncProgress.total}`
                      : ''}
                  </span>
                </div>
                <div className="w-full h-1.5 rounded-full overflow-hidden" style={{backgroundColor: 'var(--border-subtle)'}}>
                  <div
                    className="h-full transition-all"
                    style={{
                      backgroundColor: 'var(--brand-primary)',
                      width: `${
                        syncProgress.total > 0
                          ? Math.min(100, Math.round((syncProgress.completed / syncProgress.total) * 100))
                          : 35
                      }%`,
                    }}
                  />
                </div>
              </div>
            )}
            {(updateCheck.message || lastSyncMessage) && !syncProgress && (
              <div className="md:col-span-3 flex flex-wrap items-center justify-between gap-2">
                <p
                  className="text-xs font-medium"
                  style={{
                    color:
                      updateCheck.status === 'error'
                        ? 'var(--status-danger-text)'
                        : updateCheck.status === 'offline'
                          ? 'var(--status-warning-text)'
                          : updateCheck.status === 'up-to-date'
                            ? 'var(--status-success-text)'
                            : 'var(--text-muted)',
                  }}
                >
                  {updateCheck.message || lastSyncMessage}
                </p>
                {(updateCheck.status === 'error' || updateCheck.status === 'offline') && (
                  <button
                    type="button"
                    onClick={() => void checkForUpdateAndSync()}
                    disabled={isSyncing}
                    className="bb-btn-secondary text-xs px-3 py-1.5 min-h-[36px] inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${isSyncing && !isUploading ? 'animate-spin' : ''}`} />
                    <span>Retry</span>
                  </button>
                )}
              </div>
            )}
          </form>

          {/* Side-by-side Conflict Resolver */}
          <div id="conflict-resolver-section" className="scroll-target pt-4 border-t space-y-3" style={{borderColor: 'var(--border-subtle)'}}>
            <h4 className="text-sm font-bold">Conflict Resolver ({snapshot.conflicts.length})</h4>
            {snapshot.conflicts.length === 0 ? (
              <p className="text-xs" style={{color: 'var(--text-muted)'}}>
                No divergent device edits detected.
              </p>
            ) : (
              snapshot.conflicts.map((c) => (
                <div
                  key={c.id}
                  className="p-4 rounded-xl border grid grid-cols-1 md:grid-cols-2 gap-3"
                  style={{borderColor: 'var(--status-warning-border)', backgroundColor: 'var(--status-warning-bg)'}}
                >
                  <div className="space-y-1 text-xs">
                    <div className="font-bold">Local ({c.localRecord.deviceId})</div>
                    <div>{c.localRecord.fullName}</div>
                    <div>{c.localRecord.registrationStatus} · Card {c.localRecord.cardStatus}</div>
                    <button
                      type="button"
                      onClick={() => resolveConflict(c.id, 'local')}
                      className="bb-btn-secondary text-xs mt-2"
                    >
                      Keep Local
                    </button>
                  </div>
                  <div className="space-y-1 text-xs">
                    <div className="font-bold">Remote ({c.remoteRecord.deviceId})</div>
                    <div>{c.remoteRecord.fullName}</div>
                    <div>{c.remoteRecord.registrationStatus} · Card {c.remoteRecord.cardStatus}</div>
                    <button
                      type="button"
                      onClick={() => resolveConflict(c.id, 'remote')}
                      className="bb-btn-primary text-xs mt-2"
                    >
                      Keep Remote
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          {isAdmin && (
            <div className="pt-4 border-t space-y-3" style={{borderColor: 'var(--border-subtle)'}}>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm font-bold">Browser Offline Storage</h4>
                  <p className="text-xs" style={{color: 'var(--text-muted)'}}>
                    Safe cache compactor removes only cached portrait/receipt thumbnails and rendered card caches — IndexedDB records and pending sync outbox items stay intact.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={storageLoading}
                    onClick={() => void refreshStorageEstimate()}
                    className="bb-btn-secondary min-h-[44px] px-3 text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${storageLoading ? 'animate-spin' : ''}`} />
                    <span>Refresh</span>
                  </button>
                  <button
                    type="button"
                    disabled={compactingCache}
                    onClick={async () => {
                      setCompactingCache(true);
                      try {
                        await compactCachedThumbnails();
                        await refreshStorageEstimate();
                      } finally {
                        setCompactingCache(false);
                      }
                    }}
                    className="bb-btn-secondary min-h-[44px] px-3 text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    {compactingCache ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Trash2 className="w-3.5 h-3.5" />
                    )}
                    <span>Clear Cached Thumbnails</span>
                  </button>
                </div>
              </div>

              {storageEstimate && (
                <div
                  className="p-3.5 rounded-xl border space-y-2 text-xs"
                  style={{
                    backgroundColor: 'var(--surface-elevated)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 tabular-data">
                    <span className="font-semibold">
                      {storageEstimate.supported
                        ? `${formatBytesReadable(storageEstimate.usageBytes)} used of ${formatBytesReadable(storageEstimate.quotaBytes)} (${storageEstimate.percentUsed}%)`
                        : 'Storage quota estimator unavailable in this browser'}
                    </span>
                    <span style={{color: 'var(--text-muted)'}}>
                      Cached thumbnails: {storageEstimate.cachedEntryCount} · Rendered ID caches:{' '}
                      {Object.keys(snapshot.idCardSnaps || {}).length + Object.keys(snapshot.idCardPdfs || {}).length}
                    </span>
                  </div>
                  {storageEstimate.supported && (
                    <div
                      className="w-full h-2 rounded-full overflow-hidden"
                      style={{backgroundColor: 'var(--border-subtle)'}}
                    >
                      <div
                        className="h-full transition-all"
                        style={{
                          width: `${Math.max(2, Math.min(100, storageEstimate.percentUsed))}%`,
                          backgroundColor:
                            storageEstimate.percentUsed >= 85
                              ? 'var(--status-danger-text)'
                              : 'var(--brand-primary)',
                        }}
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
          {isAdmin && (
            <div className="pt-4 border-t" style={{borderColor: 'var(--border-subtle)'}}>
              <TelegramBotControlCard />
            </div>
          )}
        </div>
      </TreeDisclosure>
        </div>
      )}

      {/* Online Enrollment & Fees (Admin only) */}
      {isAdmin && sectionMatched('settings-online-enrollment') && (
        <div id="settings-online-enrollment" className="scroll-mt-28">
          <TreeDisclosure
            id="settings-online-enrollment"
            title={<HighlightText text="Online Enrollment & Fees" query={normalizedQuery} />}
            subtitle={
              settings.onlineEnrollment?.bankName && settings.onlineEnrollment?.accountNumber
                ? `${settings.onlineEnrollment.bankName} · New ${settings.onlineEnrollment.fees?.New ?? 0} / Promoted ${settings.onlineEnrollment.fees?.Promoted ?? 0} / Repeated ${settings.onlineEnrollment.fees?.Repeated ?? 0} ETB`
                : 'Set bank/mobile money account & ETB fees for public applicants'
            }
            icon={<GraduationCap className="w-4 h-4" style={{color: 'var(--brand-accent)'}} />}
            isOpen={isGroupOpen('settings-online-enrollment')}
            onToggle={() => toggleGroup('settings-online-enrollment')}
            className="bb-card"
          >
            <OnlineEnrollmentSettingsPanel />
          </TreeDisclosure>
        </div>
      )}

      {/* Accounts & Security — Connected Devices, Password Change & Restore */}
      {sectionMatched('settings-credentials') && (
        <div id="settings-credentials" className="scroll-mt-28">
          <TreeDisclosure
            id="settings-credentials"
            title={<HighlightText text="Accounts & Security" query={normalizedQuery} />}
            subtitle={`${snapshot.credentials.filter((c) => !c.deletedAt && c.role !== 'MASTER_ADMIN').length} local salted PBKDF2 account(s)`}
            icon={<KeyRound className="w-4 h-4" style={{color: 'var(--brand-accent)'}} />}
            isOpen={isGroupOpen('settings-credentials')}
            onToggle={() => toggleGroup('settings-credentials')}
            className="bb-card"
          >
            <AccountsSecurityPanel />
          </TreeDisclosure>
        </div>
      )}

      {/* Storage & Backup — One-Time Demo Purge */}
      {sectionMatched('settings-storage') && (
        <div id="settings-storage" className="scroll-mt-28">
          <TreeDisclosure
            id="settings-storage"
            title={<HighlightText text="Storage & Backup" query={normalizedQuery} />}
            subtitle={
              demoAlreadyPurged
                ? `Demo data cleared permanently (${new Date(settings.demoDataPurgedAt!).toLocaleDateString()})`
                : `Next IDs: ENR-${settings.academicYear}-${String(settings.nextStudentSeq).padStart(4, '0')} · TCH-${settings.academicYear}-${String(settings.nextTeacherSeq).padStart(4, '0')}`
            }
            isOpen={isGroupOpen('settings-storage')}
            onToggle={() => toggleGroup('settings-storage')}
            className="bb-card"
          >
        <div className="p-4 pt-2 space-y-4">
          <div
            className="p-4 rounded-xl border space-y-3"
            style={{
              backgroundColor: demoAlreadyPurged
                ? 'var(--surface-elevated)'
                : 'var(--status-danger-bg)',
              borderColor: demoAlreadyPurged
                ? 'var(--border-subtle)'
                : 'var(--status-danger-border)',
            }}
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle
                className="w-5 h-5 shrink-0 mt-0.5"
                style={{
                  color: demoAlreadyPurged
                    ? 'var(--text-muted)'
                    : 'var(--status-danger-text)',
                }}
              />
              <div className="space-y-1">
                <h4 className="text-sm font-bold">
                  Clear Demo / Test Data & Start Fresh (One-Time)
                </h4>
                <p className="text-xs" style={{color: 'var(--text-secondary)'}}>
                  Permanently clears local IndexedDB and Cloudflare D1/R2 test records (students, teachers, marks, homeroom and subject attendance, timetable, archives, history, transcripts, Director Office logs, person photos, ID snapshots, and Undo stack). Resets sequences to ENR-2026-0001 / TCH-2026-0001 while keeping class folders, subjects, crest logo, stamps, signature, theme, sync settings, and login credentials intact.
                </p>
              </div>
            </div>

            {demoAlreadyPurged ? (
              <button type="button" disabled className="bb-btn-secondary w-full sm:w-auto opacity-60 cursor-not-allowed text-xs">
                Already Purged Permanently ({new Date(settings.demoDataPurgedAt!).toLocaleString()})
              </button>
            ) : (
              <form onSubmit={handleDemoPurge} className="flex flex-col sm:flex-row gap-2">
                <input
                  type="password"
                  required
                  value={purgePwd}
                  onChange={(e) => setPurgePwd(e.target.value)}
                  placeholder="Enter Admin password to confirm"
                  className="bb-input flex-1"
                />
                <button
                  type="submit"
                  disabled={purging}
                  className="min-h-[44px] px-4 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-2 text-white"
                  style={{backgroundColor: '#B91C1C'}}
                >
                  <Trash2 className="w-4 h-4" />
                  <span>{purging ? 'Clearing...' : 'Clear Demo / Test Data & Start Fresh'}</span>
                </button>
              </form>
            )}

            {purgeMsg && (
              <p className="text-xs font-medium" style={{color: 'var(--text-primary)'}}>
                {purgeMsg}
              </p>
            )}
          </div>
        </div>
      </TreeDisclosure>
        </div>
      )}
      {rolloverOpen && <RolloverWizardModal onClose={() => setRolloverOpen(false)} />}
    </div>
  );
};

