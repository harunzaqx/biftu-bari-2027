import React, {Suspense, lazy, useCallback, useEffect, useMemo, useState} from 'react';
import {AppShell} from './components/AppShell';
import {GlobalSearchModal} from './components/GlobalSearchModal';
import {ModuleErrorBoundary} from './components/ModuleErrorBoundary';
import {SignInPage} from './components/SignInPage';
import {StudentTrackView} from './components/StudentTrackView';
import {WelcomeBanner} from './components/WelcomeBanner';
import {SchoolProvider, useSchool} from './context/SchoolContext';
import {RelaxPlayerProvider} from './context/RelaxPlayerContext';
import {readRelaxDeepLink} from './services/relaxService';
import {getEffectiveSchoolLogo} from './utils/schoolLogo';
import {DashboardView} from './views/DashboardView';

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
      if (typeof window !== 'undefined') {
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
      throw error;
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
  // Pure visual crest fade capped strictly at 250ms — never tied to async promises
  const [crestVisible, setCrestVisible] = useState(true);
  const [crestMounted, setCrestMounted] = useState(true);

  useEffect(() => {
    if (isHydrated && !session.isUnlocked) {
      setWelcomeCompleted(false);
    }
  }, [isHydrated, session.isUnlocked]);

  const handleFinishWelcome = useCallback(() => {
    setWelcomeCompleted(true);
  }, []);

  useEffect(() => {
    const fadeTimer = window.setTimeout(() => setCrestVisible(false), 120);
    const unmountTimer = window.setTimeout(() => setCrestMounted(false), 250);
    return () => {
      window.clearTimeout(fadeTimer);
      window.clearTimeout(unmountTimer);
    };
  }, []);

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
      return <RelaxPlayerProvider>{workspace}</RelaxPlayerProvider>;
    }
    return workspace;
  };

  return (
    <>
      {renderPrimaryScreen()}
      {crestMounted && (
        <div
          aria-hidden="true"
          className="fixed inset-0 z-[100] pointer-events-none flex items-center justify-center transition-opacity duration-150"
          style={{
            opacity: crestVisible ? 1 : 0,
            backgroundColor: 'var(--app-canvas)',
          }}
        >
          <div className="w-16 h-16 rounded-full p-[3px] bg-[#0B2545] shadow-md">
            <img
              src={effectiveLogo}
              alt=""
              className="w-full h-full rounded-full bg-white object-cover"
            />
          </div>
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
