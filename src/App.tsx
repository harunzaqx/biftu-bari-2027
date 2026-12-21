import React, {Suspense, lazy, useEffect, useState} from 'react';
import {AppShell} from './components/AppShell';
import {GlobalSearchModal} from './components/GlobalSearchModal';
import {SignInPage} from './components/SignInPage';
import {StudentTrackView} from './components/StudentTrackView';
import {SchoolProvider, useSchool} from './context/SchoolContext';
import {getEffectiveSchoolLogo} from './utils/schoolLogo';
import {AttendanceView} from './views/AttendanceView';
import {DashboardView} from './views/DashboardView';
import {MarksView} from './views/MarksView';
import {SettingsView} from './views/SettingsView';
import {StudentsView} from './views/StudentsView';
import {SubjectsView} from './views/SubjectsView';
import {TeachersView} from './views/TeachersView';

// Lazy-load heavy views for crisp mobile performance
const DirectorOfficeView = lazy(() => import('./views/DirectorOfficeView'));
const PrintCenterView = lazy(() => import('./views/PrintCenterView'));
const DatabaseView = lazy(() => import('./views/DatabaseView'));
const RecycleBinView = lazy(() => import('./views/RecycleBinView'));
const AnalyticsView = lazy(() => import('./views/AnalyticsView'));
const TimetableView = lazy(() => import('./views/TimetableView'));

const ViewFallback: React.FC = () => (
  <div className="bb-card rounded-2xl p-8 text-center text-sm" style={{color: 'var(--text-muted)'}}>
    Loading module...
  </div>
);

const WorkspaceRouter: React.FC = () => {
  const {
    session,
    isAdmin,
    isStudent,
    isSubjectOnlyTeacher,
    studentTrackData,
    signOut,
    activeRoute,
    navigate,
    deepLinkStudentId,
    settings,
  } = useSchool();
  const [searchOpen, setSearchOpen] = useState(false);
  // Pure visual crest fade capped strictly at 250ms — never tied to async promises
  const [crestVisible, setCrestVisible] = useState(true);
  const [crestMounted, setCrestMounted] = useState(true);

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

  const effectiveLogo = getEffectiveSchoolLogo(settings);

  const renderPrimaryScreen = () => {
    if (!session.isUnlocked) {
      return <SignInPage />;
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

    if (isStudent) {
      return <SignInPage />;
    }

    const renderView = () => {
      switch (activeRoute) {
        case 'dashboard':
          return <DashboardView />;
        case 'students':
          return isSubjectOnlyTeacher ? <DashboardView /> : <StudentsView />;
        case 'teachers':
          return isAdmin ? <TeachersView /> : <DashboardView />;
        case 'subjects':
          return isAdmin ? <SubjectsView /> : <DashboardView />;
        case 'attendance':
          return <AttendanceView />;
        case 'marks':
          return <MarksView />;
        case 'settings':
          return isAdmin ? <SettingsView /> : <DashboardView />;
        case 'timetable':
          return (
            <Suspense fallback={<ViewFallback />}>
              <TimetableView />
            </Suspense>
          );
        case 'analytics':
          return isAdmin ? (
            <Suspense fallback={<ViewFallback />}>
              <AnalyticsView />
            </Suspense>
          ) : (
            <DashboardView />
          );
        case 'director':
          return isAdmin ? (
            <Suspense fallback={<ViewFallback />}>
              <DirectorOfficeView />
            </Suspense>
          ) : (
            <DashboardView />
          );
        case 'print':
          return isAdmin ? (
            <Suspense fallback={<ViewFallback />}>
              <PrintCenterView />
            </Suspense>
          ) : (
            <DashboardView />
          );
        case 'database':
          return isAdmin ? (
            <Suspense fallback={<ViewFallback />}>
              <DatabaseView />
            </Suspense>
          ) : (
            <DashboardView />
          );
        case 'recycle-bin':
          return isAdmin ? (
            <Suspense fallback={<ViewFallback />}>
              <RecycleBinView />
            </Suspense>
          ) : (
            <DashboardView />
          );
        default:
          return <DashboardView />;
      }
    };

    return (
      <>
        <AppShell onOpenSearch={() => setSearchOpen(true)}>{renderView()}</AppShell>
        {searchOpen && <GlobalSearchModal onClose={() => setSearchOpen(false)} />}
      </>
    );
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
