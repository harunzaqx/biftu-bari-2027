import React, {Suspense, lazy, useCallback, useEffect, useMemo, useState} from 'react';
import {AppShell} from './components/AppShell';
import {GlobalSearchModal} from './components/GlobalSearchModal';
import {MasterPrivacyProvider} from './components/MasterPrivacyShield';
import {ModuleErrorBoundary} from './components/ModuleErrorBoundary';
import {SignInPage} from './components/SignInPage';
import {StudentTrackView} from './components/StudentTrackView';
import {WelcomeBanner} from './components/WelcomeBanner';
import {SchoolProvider, useSchool} from './context/SchoolContext';
import {RelaxPlayerProvider} from './context/RelaxPlayerContext';
import {readRelaxDeepLink} from './services/relaxService';
import {getEffectiveSchoolLogo} from './utils/schoolLogo';
import {DashboardView} from './views/DashboardView';

type FallbackLang = 'en' | 'om' | 'am';

const OFFLINE_FALLBACK_COPY: Record<
  FallbackLang,
  {title: string; body: string; backBtn: string; retryBtn: string; retrying: string}
> = {
  en: {
    title: 'This module needs a quick connection',
    body: 'You are currently offline and this view has not finished caching on this device yet. Return to Dashboard to keep working from local storage, or reconnect to load it automatically.',
    backBtn: 'Return to Dashboard',
    retryBtn: 'Retry Now',
    retrying: 'Loading...',
  },
  om: {
    title: 'Kutaan kun interneetii gabaabaa barbaada',
    body: 'Amma offline jirtu; fuulli kun meeshaa kana irratti guutummaatti hin kuufamne. Gara Daashboordiitti deebi’aa ykn yeroo interneetiin deebi’u ofumaan ni banama.',
    backBtn: 'Gara Daashboordiitti Deebi’i',
    retryBtn: 'Ammuma Yaali',
    retrying: 'Fe’aa jira...',
  },
  am: {
    title: 'ይህ ክፍል አጭር የኢንተርኔት ግንኙነት ይፈልጋል',
    body: 'አሁን ከመስመር ውጭ ነዎት እና ይህ ገጽ በዚህ መሣሪያ ላይ ገና አልተቀመጠም። በአካባቢያዊ ማከማቻ ለመቀጠል ወደ ዳሽቦርድ ይመለሱ ወይም ግንኙነት ሲመለስ በራስ-ሰር ይጫናል።',
    backBtn: 'ወደ ዳሽቦርድ ተመለስ',
    retryBtn: 'አሁን እንደገና ሞክር',
    retrying: 'በመጫን ላይ...',
  },
};

function isLikelyOfflineChunkError(error: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }
  const msg = String(error instanceof Error ? `${error.name} ${error.message}` : error ?? '');
  return /ChunkLoadError|Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|NetworkError|Failed to fetch|Load failed/i.test(
    msg,
  );
}

function createOfflineModuleFallback<T extends React.ComponentType<any>>(
  importFn: () => Promise<{default: T}>,
): T {
  const OfflineModuleFallback: React.FC<Record<string, unknown>> = (props) => {
    const {navigate, settings} = useSchool();
    const [retrying, setRetrying] = useState(false);
    const [LoadedComp, setLoadedComp] = useState<T | null>(null);

    const attemptLoad = useCallback(async () => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return;
      }
      setRetrying(true);
      try {
        const mod = await importFn();
        setLoadedComp(() => mod.default);
      } catch {
        // Stay gracefully on fallback while connection remains unavailable
      } finally {
        setRetrying(false);
      }
    }, []);

    useEffect(() => {
      if (typeof window === 'undefined') return;
      const onOnline = () => {
        void attemptLoad();
      };
      window.addEventListener('online', onOnline);
      return () => window.removeEventListener('online', onOnline);
    }, [attemptLoad]);

    if (LoadedComp) {
      return <LoadedComp {...(props as any)} />;
    }

    const lang: FallbackLang =
      settings?.uiLanguage === 'om'
        ? 'om'
        : settings?.uiLanguage === 'am'
          ? 'am'
          : 'en';
    const copy = OFFLINE_FALLBACK_COPY[lang];

    return (
      <div className="bb-card rounded-2xl p-6 sm:p-8 max-w-lg mx-auto text-center space-y-4">
        <div
          className="w-12 h-12 rounded-full mx-auto flex items-center justify-center border"
          style={{
            backgroundColor: 'var(--status-warning-bg)',
            borderColor: 'var(--status-warning-border)',
            color: 'var(--status-warning-text)',
          }}
          aria-hidden="true"
        >
          <svg
            className="w-6 h-6"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M12 20h.01" />
            <path d="M8.5 16.429a5 5 0 0 1 7 0" />
            <path d="M5 12.859a10 10 0 0 1 5.17-2.69" />
            <path d="M19 12.859a10 10 0 0 0-2.007-1.523" />
            <path d="M2 8.82a15 15 0 0 1 4.177-2.643" />
            <path d="M22 8.82a15 15 0 0 0-11.288-3.764" />
            <path d="m2 2 20 20" />
          </svg>
        </div>
        <div className="space-y-1.5">
          <h2 className="text-base sm:text-lg font-bold" style={{color: 'var(--text-primary)'}}>
            {copy.title}
          </h2>
          <p className="text-xs sm:text-sm leading-relaxed" style={{color: 'var(--text-muted)'}}>
            {copy.body}
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
          <button
            type="button"
            onClick={() => navigate('dashboard', {folderId: null, tab: null})}
            className="bb-btn-primary text-xs sm:text-sm"
          >
            {copy.backBtn}
          </button>
          <button
            type="button"
            onClick={() => void attemptLoad()}
            disabled={retrying}
            className="bb-btn-secondary text-xs sm:text-sm"
          >
            {retrying ? copy.retrying : copy.retryBtn}
          </button>
        </div>
      </div>
    );
  };
  return OfflineModuleFallback as unknown as T;
}

function lazyWithRetry<T extends React.ComponentType<any>>(
  importFn: () => Promise<{default: T}>,
): React.LazyExoticComponent<T> {
  return lazy(async () => {
    const sessionStorageKey = 'bb_chunk_reload_guard';
    try {
      const component = await importFn();
      if (typeof window !== 'undefined') {
        window.sessionStorage.removeItem(sessionStorageKey);
      }
      return component;
    } catch (error) {
      // Never unregister SW or reload while offline or on network ChunkLoadError
      if (typeof window === 'undefined' || !navigator.onLine || isLikelyOfflineChunkError(error)) {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          return {default: createOfflineModuleFallback(importFn)};
        }
        // Even if navigator.onLine reports true, avoid SW unregister loop on flaky links:
        // show the inline fallback with auto-retry on 'online' unless a genuine stale deployment hash happened.
        const hasReloaded =
          typeof window !== 'undefined' && window.sessionStorage.getItem(sessionStorageKey);
        if (hasReloaded || isLikelyOfflineChunkError(error)) {
          return {default: createOfflineModuleFallback(importFn)};
        }
      }
      if (typeof window !== 'undefined' && navigator.onLine) {
        const hasReloaded = window.sessionStorage.getItem(sessionStorageKey);
        if (!hasReloaded) {
          window.sessionStorage.setItem(sessionStorageKey, 'true');
          if ('serviceWorker' in navigator) {
            try {
              const regs = await navigator.serviceWorker.getRegistrations();
              for (const reg of regs) {
                await reg.unregister();
              }
            } catch {
              // ignore
            }
          }
          window.location.reload();
          return new Promise<{default: T}>(() => {});
        }
      }
      return {default: createOfflineModuleFallback(importFn)};
    }
  });
}

// Lazy-load secondary workspace views with automatic stale-chunk retry recovery
const AttendanceView = lazyWithRetry(() =>
  import('./views/AttendanceView').then((m) => ({default: m.AttendanceView})),
);
const StudentsView = lazyWithRetry(() =>
  import('./views/StudentsView').then((m) => ({default: m.StudentsView})),
);
const MarksView = lazyWithRetry(() =>
  import('./views/MarksView').then((m) => ({default: m.MarksView})),
);
const SettingsView = lazyWithRetry(() =>
  import('./views/SettingsView').then((m) => ({default: m.SettingsView})),
);
const SubjectsView = lazyWithRetry(() => import('./views/SubjectsView'));
const TeachersView = lazyWithRetry(() =>
  import('./views/TeachersView').then((m) => ({default: m.TeachersView})),
);
const DirectorOfficeView = lazyWithRetry(() => import('./views/DirectorOfficeView'));
const FinanceLedgerView = lazyWithRetry(() =>
  import('./views/FinanceLedgerView').then((m) => ({default: m.FinanceLedgerView})),
);
const PrintCenterView = lazyWithRetry(() => import('./views/PrintCenterView'));
const DatabaseView = lazyWithRetry(() => import('./views/DatabaseView'));
const RecycleBinView = lazyWithRetry(() => import('./views/RecycleBinView'));
const AnalyticsView = lazyWithRetry(() => import('./views/AnalyticsView'));
const TimetableView = lazyWithRetry(() => import('./views/TimetableView'));
const SovereignCommandView = lazyWithRetry(() => import('./views/SovereignCommandView'));
const RelaxView = lazyWithRetry(() => import('./views/RelaxView'));

const ViewFallback: React.FC = () => (
  <div className="bb-card rounded-2xl p-8 text-center text-sm" style={{color: 'var(--text-muted)'}}>
    Loading module...
  </div>
);

const WorkspaceRouter: React.FC = () => {
  const {
    session,
    isHydrated,
    isAdmin,
    isMasterAdmin,
    isStudent,
    isHomeroomTeacher,
    isSubjectOnlyTeacher,
    currentTeacher,
    visibleFolders,
    visibleSubjects,
    visibleStudents,
    snapshot,
    studentTrackData,
    signOut,
    activeRoute,
    navigate,
    deepLinkStudentId,
    settings,
  } = useSchool();
  const [searchOpen, setSearchOpen] = useState(false);
  // Show WelcomeBanner only after an interactive Sign-In transition (never on initial session restore).
  // Primed to false while on the hydrated Sign-In screen so zero workspace frame flashes before the banner.
  const [welcomeCompleted, setWelcomeCompleted] = useState(true);
  const isStandalonePwa = useMemo(
    () =>
      typeof window !== 'undefined' &&
      (Boolean(window.matchMedia?.('(display-mode: standalone)')?.matches) ||
        (window.navigator as {standalone?: boolean}).standalone === true),
    [],
  );
  // Skip redundant second splash in installed standalone PWAs (Android already showed the native #0B2545 splash).
  // In regular browser tabs, keep the single crest entrance visible only while isHydrated === false (2500ms hard cap).
  const [forceDismiss, setForceDismiss] = useState(false);
  const [crestVisible, setCrestVisible] = useState(() => !isStandalonePwa);
  const [crestMounted, setCrestMounted] = useState(() => !isStandalonePwa);

  useEffect(() => {
    if (isHydrated && !session.isUnlocked) {
      setWelcomeCompleted(false);
    }
  }, [isHydrated, session.isUnlocked]);

  const handleFinishWelcome = useCallback(() => {
    setWelcomeCompleted(true);
  }, []);

  useEffect(() => {
    if (isStandalonePwa) return;
    const capTimer = window.setTimeout(() => setForceDismiss(true), 2500);
    return () => {
      window.clearTimeout(capTimer);
    };
  }, [isStandalonePwa]);

  useEffect(() => {
    if (isStandalonePwa) return;
    if (!(forceDismiss || isHydrated)) return;
    setCrestVisible(false);
    const unmountTimer = window.setTimeout(() => setCrestMounted(false), 200);
    return () => window.clearTimeout(unmountTimer);
  }, [isStandalonePwa, isHydrated, forceDismiss]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (session.isUnlocked && !isStudent) {
          setSearchOpen((open) => !open);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [session.isUnlocked, isStudent]);

  useEffect(() => {
    if (
      session.isUnlocked &&
      !isStudent &&
      !isSubjectOnlyTeacher &&
      deepLinkStudentId &&
      activeRoute !== 'students'
    ) {
      navigate('students', {tab: null});
    }
  }, [session.isUnlocked, isStudent, isSubjectOnlyTeacher, deepLinkStudentId, activeRoute, navigate]);

  const isMasterAccount = Boolean(
    (isMasterAdmin ||
      session.role === 'MASTER_ADMIN' ||
      session.username?.trim().toLowerCase() === 'harun_zaqx') &&
      !session.impersonatingRole,
  );

  useEffect(() => {
    if (
      session.isUnlocked &&
      isMasterAccount &&
      readRelaxDeepLink().active &&
      activeRoute !== 'relax'
    ) {
      navigate('relax', {tab: null});
    }
  }, [session.isUnlocked, isMasterAccount, activeRoute, navigate]);

  const effectiveLogo = getEffectiveSchoolLogo(settings);

  // Strictly non-sensitive, role-scoped single line built from in-memory session data only
  const welcomeRoleLine = useMemo(() => {
    if (!session.isUnlocked) return '';
    if (session.role === 'MASTER_ADMIN') {
      return 'Sovereign Master Command';
    }
    if (session.role === 'Admin') {
      return 'School Administrator';
    }
    if (session.role === 'Student') {
      const id = studentTrackData?.id || session.studentId || '';
      const gradeSec =
        studentTrackData?.grade && studentTrackData?.section
          ? `Grade ${studentTrackData.grade} — Section ${studentTrackData.section}`
          : studentTrackData?.folderLabel || '';
      return [id, gradeSec].filter(Boolean).join(' • ') || 'Student Portal';
    }
    const roleLabel = isHomeroomTeacher ? 'Homeroom Teacher' : 'Subject Teacher';
    if (isHomeroomTeacher && currentTeacher?.homeroomFolderId) {
      const homeroomFolder = visibleFolders.find(
        (f) => f.id === currentTeacher.homeroomFolderId,
      );
      if (homeroomFolder) {
        return `${roleLabel} • Grade ${homeroomFolder.grade} — Section ${homeroomFolder.section}`;
      }
    }
    const subjectNames = visibleSubjects
      .map((s) => s.name)
      .filter((name): name is string => Boolean(name));
    if (subjectNames.length > 0) {
      const shown = subjectNames.slice(0, 2).join(', ');
      const extra = subjectNames.length > 2 ? ` +${subjectNames.length - 2}` : '';
      return `${roleLabel} • ${shown}${extra}`;
    }
    if (visibleFolders.length > 0) {
      const first = visibleFolders[0];
      const extra = visibleFolders.length > 1 ? ` +${visibleFolders.length - 1}` : '';
      return `${roleLabel} • Grade ${first.grade} — Section ${first.section}${extra}`;
    }
    return roleLabel;
  }, [
    session.isUnlocked,
    session.role,
    session.studentId,
    studentTrackData,
    isHomeroomTeacher,
    currentTeacher,
    visibleFolders,
    visibleSubjects,
  ]);

  const renderPrimaryScreen = () => {
    if (!session.isUnlocked) {
      return <SignInPage />;
    }

    if (isStudent && !studentTrackData) {
      return <SignInPage />;
    }

    if (!welcomeCompleted) {
      return (
        <WelcomeBanner
          logoSrc={effectiveLogo}
          uiLang={settings.uiLanguage || 'en'}
          displayName={session.displayName || 'Account'}
          roleLine={welcomeRoleLine}
          onFinish={handleFinishWelcome}
        />
      );
    }

    if (isStudent && studentTrackData) {
      return (
        <StudentTrackView
          data={studentTrackData}
          endpointUrl={settings.cloudSync.endpointUrl || ''}
          onExit={() => void signOut()}
          exitLabel="Sign Out"
        />
      );
    }

    const renderView = () => {
      let content = <DashboardView />;
      switch (activeRoute) {
        case 'dashboard':
          content = <DashboardView />;
          break;
        case 'students':
          content = isSubjectOnlyTeacher ? (
            <DashboardView />
          ) : (
            <Suspense fallback={<ViewFallback />}>
              <StudentsView />
            </Suspense>
          );
          break;
        case 'teachers':
          content = isAdmin ? (
            <Suspense fallback={<ViewFallback />}>
              <TeachersView />
            </Suspense>
          ) : (
            <DashboardView />
          );
          break;
        case 'subjects':
          content = isAdmin ? (
            <Suspense fallback={<ViewFallback />}>
              <SubjectsView />
            </Suspense>
          ) : (
            <DashboardView />
          );
          break;
        case 'attendance':
          content = (
            <Suspense fallback={<ViewFallback />}>
              <AttendanceView />
            </Suspense>
          );
          break;
        case 'marks':
          content = (
            <Suspense fallback={<ViewFallback />}>
              <MarksView />
            </Suspense>
          );
          break;
        case 'settings':
          content = isAdmin ? (
            <Suspense fallback={<ViewFallback />}>
              <SettingsView />
            </Suspense>
          ) : (
            <DashboardView />
          );
          break;
        case 'timetable':
          content = (
            <Suspense fallback={<ViewFallback />}>
              <TimetableView />
            </Suspense>
          );
          break;
        case 'analytics':
          content = isAdmin ? (
            <Suspense fallback={<ViewFallback />}>
              <AnalyticsView
                students={visibleStudents ?? []}
                teachers={snapshot?.teachers ?? []}
                subjects={snapshot?.subjects ?? []}
                classFolders={snapshot?.classFolders ?? []}
                marks={snapshot?.marks ?? []}
                attendance={snapshot?.attendance ?? []}
                settings={settings ?? {}}
                role={session?.role ?? 'Admin'}
              />
            </Suspense>
          ) : (
            <DashboardView />
          );
          break;
        case 'director':
          content = isAdmin ? (
            <Suspense fallback={<ViewFallback />}>
              <DirectorOfficeView />
            </Suspense>
          ) : (
            <DashboardView />
          );
          break;
        case 'finance':
          content = isAdmin ? (
            <Suspense fallback={<ViewFallback />}>
              <FinanceLedgerView />
            </Suspense>
          ) : (
            <DashboardView />
          );
          break;
        case 'print':
          content = isAdmin || isHomeroomTeacher ? (
            <Suspense fallback={<ViewFallback />}>
              <PrintCenterView />
            </Suspense>
          ) : (
            <DashboardView />
          );
          break;
        case 'database':
          content = isAdmin ? (
            <Suspense fallback={<ViewFallback />}>
              <DatabaseView />
            </Suspense>
          ) : (
            <DashboardView />
          );
          break;
        case 'recycle-bin':
          content = isAdmin ? (
            <Suspense fallback={<ViewFallback />}>
              <RecycleBinView />
            </Suspense>
          ) : (
            <DashboardView />
          );
          break;
        case 'sovereign':
          content = isMasterAccount ? (
            <Suspense fallback={<ViewFallback />}>
              <SovereignCommandView />
            </Suspense>
          ) : (
            <DashboardView />
          );
          break;
        case 'relax':
          content = isMasterAccount ? (
            <Suspense fallback={<ViewFallback />}>
              <RelaxView />
            </Suspense>
          ) : (
            <DashboardView />
          );
          break;
        default:
          content = <DashboardView />;
          break;
      }
      return <ModuleErrorBoundary>{content}</ModuleErrorBoundary>;
    };

    const workspace = (
      <>
        <AppShell onOpenSearch={() => setSearchOpen(true)}>{renderView()}</AppShell>
        {searchOpen && <GlobalSearchModal onClose={() => setSearchOpen(false)} />}
      </>
    );

    if (isMasterAccount) {
      return (
        <MasterPrivacyProvider enabled={isMasterAccount}>
          <RelaxPlayerProvider>{workspace}</RelaxPlayerProvider>
        </MasterPrivacyProvider>
      );
    }
    return workspace;
  };

  return (
    <>
      {renderPrimaryScreen()}
      {crestMounted && (
        <div
          aria-hidden="true"
          className="bb-boot-splash fixed inset-0 z-[100] pointer-events-none flex flex-col items-center justify-center gap-3.5"
          style={{
            opacity: crestVisible ? 1 : 0,
            backgroundColor: '#0B2545',
          }}
        >
          <div className="relative w-[104px] h-[104px] flex items-center justify-center">
            <div className="bb-boot-ring absolute inset-0 rounded-full" />
            <img
              src={effectiveLogo}
              alt=""
              width={88}
              height={88}
              className="bb-boot-crest w-[88px] h-[88px] rounded-full object-cover border-2"
              style={{backgroundColor: '#0B2545', borderColor: '#D99B26'}}
            />
          </div>
          <p className="text-[15px] font-bold tracking-[0.02em] text-white m-0 opacity-95">
            Biftu Bari Secondary School
          </p>
          <p className="text-[11px] font-medium tracking-[0.08em] uppercase text-[#F6C453] m-0 opacity-90">
            Kore • West Arsi • Oromia
          </p>
        </div>
      )}
    </>
  );
};

export default function App() {
  return (
    <SchoolProvider>
      <WorkspaceRouter />
    </SchoolProvider>
  );
}
