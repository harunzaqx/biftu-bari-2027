import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  Cloud,
  Download,
  GraduationCap,
  KeyRound,
  RefreshCw,
  Shield,
  Stethoscope,
  Trash2,
  Upload,
} from 'lucide-react';
import {RolloverWizardModal} from '../components/RolloverWizardModal';
import {HighlightText, SearchBox} from '../components/SearchBox';
import {StampStudio} from '../components/StampStudio';
import {TreeDisclosure} from '../components/TreeDisclosure';
import {useSchool} from '../context/SchoolContext';
import {subjectAppliesToFolder} from '../data/subjectPresets';
import type {CalendarDisplayMode, SyncProvider, ThemeMode} from '../types/school';
import {
  decryptCredentialBundle,
  encryptCredentialBundle,
  type EncryptedCredentialBundle,
} from '../utils/crypto';
import {getMissingProfileFields, resolveDirectorSignatory} from '../utils/identity';

export const SettingsView: React.FC = () => {
  const {
    settings,
    snapshot,
    isAdmin,
    setTheme,
    setCalendarDisplayMode,
    updateSettings,
    changeCurrentPassword,
    upsertCredential,
    importCredentialsList,
    clearDemoDataAndStartFresh,
    pullCredentialsNow,
    checkForUpdateAndSync,
    isSyncing,
    lastSyncMessage,
    updateCheck,
    resolveConflict,
    openDisclosures,
    toggleDisclosure,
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

  // Password change
  const [currPwd, setCurrPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [newPin, setNewPin] = useState('');
  const [pwdMsg, setPwdMsg] = useState('');

  // Add Teacher credential
  const [tUser, setTUser] = useState('');
  const [tName, setTName] = useState('');
  const [tTeacherId, setTTeacherId] = useState('');
  const [tPwd, setTPwd] = useState('');
  const [tPin, setTPin] = useState('');

  // Encrypted credential bundle
  const [bundlePass, setBundlePass] = useState('');

  // Cloud Sync fields
  const [provider, setProvider] = useState<SyncProvider>(settings.cloudSync.provider);
  const [endpointUrl, setEndpointUrl] = useState(settings.cloudSync.endpointUrl);
  const [publicKey, setPublicKey] = useState(settings.cloudSync.publicKey);

  // One-time demo purge
  const [purgePwd, setPurgePwd] = useState('');
  const [purgeMsg, setPurgeMsg] = useState('');
  const [purging, setPurging] = useState(false);
  const [rolloverOpen, setRolloverOpen] = useState(false);

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await changeCurrentPassword(currPwd, newPwd, newPin || undefined);
    setPwdMsg(res.message);
    if (res.ok) {
      setCurrPwd('');
      setNewPwd('');
      setNewPin('');
    }
  };

  const handleExportBundle = async () => {
    if (bundlePass.length < 6) {
      showToast('Enter a passphrase of at least 6 characters.');
      return;
    }
    const encrypted = await encryptCredentialBundle(snapshot.credentials, bundlePass);
    const blob = new Blob([JSON.stringify(encrypted, null, 2)], {type: 'application/json'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `BiftuBari_Credentials_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Exported passphrase-encrypted credential bundle');
  };

  const handleImportBundle = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (bundlePass.length < 6) {
      showToast('Enter the bundle passphrase before importing.');
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as EncryptedCredentialBundle;
        const creds = await decryptCredentialBundle(parsed, bundlePass);
        importCredentialsList(creds);
      } catch {
        showToast('Failed to decrypt bundle. Check passphrase.');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleSaveCloudSync = (e: React.FormEvent) => {
    e.preventDefault();
    updateSettings({
      cloudSync: {
        ...settings.cloudSync,
        provider,
        endpointUrl: endpointUrl.trim(),
        publicKey: publicKey.trim(),
        enabled: provider !== 'none' && Boolean(endpointUrl.trim()),
      },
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
        label: 'School Profile & Photo (Stamp & Signature Studio)',
        description: 'School name, location, office phone, director name & title, crest logo, circular school stamp, optional director stamp on card back, signature studio',
        keywords: 'school name phone office tel logo crest stamp director stamp card back title signature afaan oromo recolor eraser threshold opacity rotation photo portrait',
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
        disclosureId: 'settings-credentials',
        targetId: 'settings-credentials',
        label: 'Accounts & Encrypted Credential Bundle',
        description: 'Change Admin password, create Teacher accounts, recovery PIN, encrypted JSON credential bundle',
        keywords: 'password pin recovery teacher account rbac pbkdf2 credential bundle encrypt json',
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
    const tokens = normalizedQuery.split(' ').filter(Boolean);
    return index.filter((item) => {
      const haystack = `${item.label} ${item.description} ${item.keywords}`.toLowerCase();
      return tokens.every((tok) => haystack.includes(tok));
    });
  }, [normalizedQuery]);

  const searchMatchedGroupIds = useMemo(
    () => new Set(deepMatches.map((m) => m.disclosureId)),
    [deepMatches],
  );

  // Decoupled expansion: never mutates user's saved openDisclosures while searching
  const isGroupOpen = (id: string, defaultOpen = true): boolean => {
    if (normalizedQuery) {
      if (manualSearchOverrides[id] !== undefined) {
        return manualSearchOverrides[id];
      }
      return searchMatchedGroupIds.has(id);
    }
    return defaultOpen ? openDisclosures[id] !== false : Boolean(openDisclosures[id]);
  };

  const toggleGroup = (id: string, defaultOpen = true) => {
    if (normalizedQuery) {
      const current = isGroupOpen(id, defaultOpen);
      setManualSearchOverrides((prev) => ({...prev, [id]: !current}));
      return;
    }
    toggleDisclosure(id);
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

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      updateSettings({media: {...settings.media, schoolLogo: String(reader.result)}});
      showToast('Updated school crest logo');
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const sectionMatched = (id: string) =>
    !normalizedQuery || searchMatchedGroupIds.has(id);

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
      {/* Sticky Deep Settings Search Bar — always mounted outside filtered branches */}
      <div
        className="rounded-2xl p-3 space-y-2"
        style={{
          position: 'sticky',
          top: 'var(--app-header-height, 56px)',
          zIndex: 20,
          backgroundColor: 'var(--surface-card)',
          border: '1px solid var(--border-subtle)',
          borderBottom: '1px solid var(--border-subtle)',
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
        <div id="settings-profile" className="scroll-target">
          <TreeDisclosure
            id="settings-profile"
            title={<HighlightText text="School Profile & Photo (Stamp & Signature Studio)" query={normalizedQuery} />}
            subtitle={`${settings.schoolName} · Director: ${settings.directorName}`}
            icon={<Building2 className="w-4 h-4" style={{color: 'var(--brand-accent)'}} />}
            isOpen={isGroupOpen('settings-profile', true)}
            onToggle={() => toggleGroup('settings-profile', true)}
            className="bb-card"
          >
            <div className="p-4 pt-2 space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
                <div className="md:col-span-3 flex flex-col items-center gap-2">
                  <img
                    src={settings.media.schoolLogo}
                    alt="School Logo"
                    className="w-20 h-20 rounded-full object-cover bg-white border"
                    style={{borderColor: 'var(--border-subtle)'}}
                  />
                  <label className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    <span>Upload Logo</span>
                    <input type="file" accept="image/*" onChange={handleLogoUpload} className="hidden" />
                  </label>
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
                    <input
                      type="tel"
                      placeholder="e.g. 046-112-XXXX or 0911-XXXXXX"
                      value={settings.schoolPhone || ''}
                      onChange={(e) => updateSettings({schoolPhone: e.target.value})}
                      className="bb-input w-full tabular-data"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-semibold">Director Name</span>
                    <input
                      value={settings.directorName}
                      onChange={(e) => updateSettings({directorName: e.target.value})}
                      className="bb-input w-full"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-semibold">Director Role / Job Title</span>
                    <input
                      placeholder="School Director"
                      value={settings.directorTitle ?? 'School Director'}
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

              <div className="pt-4 border-t" style={{borderColor: 'var(--border-subtle)'}}>
                <StampStudio />
              </div>
            </div>
          </TreeDisclosure>
        </div>
      )}

      {/* System Self-Doctor & Data Fixer */}
      {sectionMatched('settings-doctor') && (
        <div id="settings-doctor" className="scroll-target">
          <TreeDisclosure
            id="settings-doctor"
            title={<HighlightText text="System Self-Doctor & Data Fixer" query={normalizedQuery} />}
            subtitle={
              doctorIssues.length === 0
                ? 'All records, stamps, and assignments look complete'
                : `${doctorIssues.length} item(s) need attention — click Fix Now`
            }
            icon={<Stethoscope className="w-4 h-4" style={{color: doctorIssues.length ? 'var(--status-warning-text)' : 'var(--status-success-text)'}} />}
            isOpen={isGroupOpen('settings-doctor', true)}
            onToggle={() => toggleGroup('settings-doctor', true)}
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
        <div id="settings-appearance" className="scroll-target">
          <TreeDisclosure
            id="settings-appearance"
            title={<HighlightText text="Appearance & Security Lock" query={normalizedQuery} />}
            subtitle={`Theme: ${settings.theme} · Auto-lock: ${settings.autoLockMinutes} min`}
            isOpen={isGroupOpen('settings-appearance', true)}
            onToggle={() => toggleGroup('settings-appearance', true)}
            className="bb-card"
          >
        <div className="p-4 pt-2 grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="space-y-2">
            <span className="text-xs font-semibold">Application Theme</span>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  {id: 'blue-white', label: 'Blue & White'},
                  {id: 'light', label: 'Light'},
                  {id: 'dark', label: 'Dark'},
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
            <label htmlFor="autolock-select" className="text-xs font-semibold block">
              Inactivity Auto-Lock Timeout
            </label>
            <select
              id="autolock-select"
              value={settings.autoLockMinutes}
              onChange={(e) =>
                updateSettings({
                  autoLockMinutes: Number(e.target.value) as 5 | 10 | 15 | 30 | 60,
                })
              }
              className="bb-input w-full"
            >
              {[5, 10, 15, 30, 60].map((m) => (
                <option key={m} value={m}>
                  {m} minutes
                </option>
              ))}
            </select>
          </div>
        </div>
      </TreeDisclosure>
        </div>
      )}

      {/* Grading, Calendar & Promotion */}
      {sectionMatched('settings-grading') && (
        <div id="settings-grading" className="scroll-target">
          <TreeDisclosure
            id="settings-grading"
            title={<HighlightText text="Grading & Promotion" query={normalizedQuery} />}
            subtitle={`Calendar: ${settings.calendarDisplayMode.toUpperCase()} · Pass mark: ${settings.passMark} · AY ${settings.academicYear} E.C.`}
            icon={<GraduationCap className="w-4 h-4" style={{color: 'var(--brand-accent)'}} />}
            isOpen={isGroupOpen('settings-grading', true)}
            onToggle={() => toggleGroup('settings-grading', true)}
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
                Promotion Pass Mark (0–100)
              </label>
              <input
                id="pass-mark-input"
                type="number"
                min={30}
                max={90}
                value={settings.passMark}
                onChange={(e) =>
                  updateSettings({
                    passMark: Math.max(30, Math.min(90, Number(e.target.value) || 50)),
                  })
                }
                className="bb-input w-full tabular-data"
              />
            </div>
          </div>

          <button
            type="button"
            onClick={() => setRolloverOpen(true)}
            className="bb-btn-primary inline-flex items-center gap-2 text-xs"
          >
            <GraduationCap className="w-4 h-4" />
            <span>Start New Academic Year (E.C.) & Rollover</span>
          </button>
        </div>
      </TreeDisclosure>
        </div>
      )}

      {/* Cloud & Device Sync */}
      {sectionMatched('settings-sync') && (
        <div id="settings-sync" className="scroll-target">
          <TreeDisclosure
            id="settings-sync"
            title={<HighlightText text="Cloud & Device Sync" query={normalizedQuery} />}
            subtitle={`Outbox: ${snapshot.syncOutbox.length} pending · Conflicts: ${snapshot.conflicts.length}`}
            icon={<Cloud className="w-4 h-4" style={{color: 'var(--brand-accent)'}} />}
            isOpen={isGroupOpen('settings-sync', true)}
            onToggle={() => toggleGroup('settings-sync', true)}
            className="bb-card"
          >
        <div className="p-4 pt-2 space-y-5">
          <form onSubmit={handleSaveCloudSync} className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">Provider</label>
              <select
                value={provider}
                onChange={(e) => setProvider(e.target.value as SyncProvider)}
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
                onChange={(e) => setEndpointUrl(e.target.value)}
                placeholder="https://..."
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
                onChange={(e) => setPublicKey(e.target.value)}
                placeholder="Client key"
                className="bb-input w-full"
              />
            </div>
            <div className="md:col-span-3 flex flex-wrap gap-2">
              <button type="submit" className="bb-btn-secondary text-xs">
                Save Sync Config
              </button>
              <button
                type="button"
                onClick={() => pullCredentialsNow()}
                disabled={isSyncing}
                className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                <span>Refresh Login Credentials</span>
              </button>
              <button
                type="button"
                onClick={() => checkForUpdateAndSync()}
                disabled={isSyncing}
                className="bb-btn-primary inline-flex items-center gap-1.5 text-xs"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                <span>Check for Update & Sync</span>
              </button>
            </div>
            {(updateCheck.message || lastSyncMessage) && (
              <p className="md:col-span-3 text-xs" style={{color: 'var(--text-muted)'}}>
                {updateCheck.message || lastSyncMessage}
              </p>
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
        </div>
      </TreeDisclosure>
        </div>
      )}

      {/* Accounts, PBKDF2 Credentials & Encrypted Sync Bundle */}
      {sectionMatched('settings-credentials') && (
        <div id="settings-credentials" className="scroll-target">
          <TreeDisclosure
            id="settings-credentials"
            title={<HighlightText text="Accounts & Encrypted Credential Bundle" query={normalizedQuery} />}
            subtitle={`${snapshot.credentials.length} local salted PBKDF2 account(s)`}
            icon={<KeyRound className="w-4 h-4" style={{color: 'var(--brand-accent)'}} />}
            isOpen={isGroupOpen('settings-credentials', false)}
            onToggle={() => toggleGroup('settings-credentials', false)}
            className="bb-card"
          >
        <div className="p-4 pt-2 space-y-6">
          <form onSubmit={handlePasswordChange} className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <h4 className="sm:col-span-3 text-sm font-bold flex items-center gap-2">
              <Shield className="w-4 h-4" />
              Change Active Admin Password
            </h4>
            <input type="password" required placeholder="Current password" value={currPwd} onChange={(e) => setCurrPwd(e.target.value)} className="bb-input" />
            <input type="password" required minLength={8} placeholder="New password (8+)" value={newPwd} onChange={(e) => setNewPwd(e.target.value)} className="bb-input" />
            <input type="password" placeholder="New Recovery PIN (opt)" value={newPin} onChange={(e) => setNewPin(e.target.value)} className="bb-input" />
            <div className="sm:col-span-3 flex items-center gap-3">
              <button type="submit" className="bb-btn-primary text-xs">Update Password</button>
              {pwdMsg && <span className="text-xs" style={{color: 'var(--text-secondary)'}}>{pwdMsg}</span>}
            </div>
          </form>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!tUser || !tName || tPwd.length < 8) return;
              await upsertCredential({
                username: tUser,
                displayName: tName,
                role: 'Teacher',
                teacherId: tTeacherId || undefined,
                password: tPwd,
                recoveryPin: tPin || '1234',
              });
              setTUser(''); setTName(''); setTTeacherId(''); setTPwd(''); setTPin('');
            }}
            className="pt-4 border-t grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3"
            style={{borderColor: 'var(--border-subtle)'}}
          >
            <h4 className="sm:col-span-2 lg:col-span-3 text-sm font-bold">Create Teacher Account (RBAC)</h4>
            <input required placeholder="Username" value={tUser} onChange={(e) => setTUser(e.target.value)} className="bb-input" />
            <input required placeholder="Display Name" value={tName} onChange={(e) => setTName(e.target.value)} className="bb-input" />
            <select value={tTeacherId} onChange={(e) => setTTeacherId(e.target.value)} className="bb-input">
              <option value="">Link Teacher Profile</option>
              {snapshot.teachers.filter((t) => !t.deletedAt).map((t) => (
                <option key={t.id} value={t.id}>{t.fullName} ({t.id})</option>
              ))}
            </select>
            <input required type="password" minLength={8} placeholder="Password (8+)" value={tPwd} onChange={(e) => setTPwd(e.target.value)} className="bb-input" />
            <input type="password" placeholder="Recovery PIN" value={tPin} onChange={(e) => setTPin(e.target.value)} className="bb-input" />
            <button type="submit" className="bb-btn-secondary text-xs">Add Teacher Account</button>
          </form>

          <div className="pt-4 border-t space-y-3" style={{borderColor: 'var(--border-subtle)'}}>
            <h4 className="text-sm font-bold">Passphrase-Encrypted Credential Sync Bundle (.json)</h4>
            <div className="flex flex-wrap gap-2">
              <input
                type="password"
                value={bundlePass}
                onChange={(e) => setBundlePass(e.target.value)}
                placeholder="Encryption passphrase (6+ chars)"
                className="bb-input flex-1 min-w-[220px]"
              />
              <button type="button" onClick={handleExportBundle} className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs">
                <Download className="w-4 h-4" />
                <span>Export Bundle</span>
              </button>
              <label className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs cursor-pointer">
                <Upload className="w-4 h-4" />
                <span>Import Bundle</span>
                <input type="file" accept=".json" onChange={handleImportBundle} className="hidden" />
              </label>
            </div>
          </div>
        </div>
      </TreeDisclosure>
        </div>
      )}

      {/* Storage & Backup — One-Time Demo Purge */}
      {sectionMatched('settings-storage') && (
        <div id="settings-storage" className="scroll-target">
          <TreeDisclosure
            id="settings-storage"
            title={<HighlightText text="Storage & Backup" query={normalizedQuery} />}
            subtitle={
              demoAlreadyPurged
                ? `Demo data cleared permanently (${new Date(settings.demoDataPurgedAt!).toLocaleDateString()})`
                : `Next IDs: ENR-${settings.academicYear}-${String(settings.nextStudentSeq).padStart(4, '0')} · TCH-${settings.academicYear}-${String(settings.nextTeacherSeq).padStart(4, '0')}`
            }
            isOpen={isGroupOpen('settings-storage', true)}
            onToggle={() => toggleGroup('settings-storage', true)}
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
                  Permanently clears test students, teachers, marks, homeroom and subject attendance, timetable, archives, history, transcripts, Director Office logs, ID snapshots, and Undo stack. Resets sequences to ENR-2026-0001 / TCH-2026-0001 while keeping class folders, subjects, crest logo, stamps, signature, theme, and credentials intact.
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

