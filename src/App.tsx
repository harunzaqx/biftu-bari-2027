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
const AnalyticsView = lazy(() => import('./views/AnalyticsView'));
const TimetableView = lazy(() => import('./views/TimetableView'));

const ViewFallback: React.FC = () => (
  <div className="bb-card rounded-2xl p-8 text-center text-sm" style={{color: 'var(--text-muted)'}}>
    Loading module...
  </div>
);

const WorkspaceRouter: React.FC = () => {
  const {isHydrated, session, isAdmin, isStudent, studentTrackData, signOut, activeRoute, settings} = useSchool();
  const [searchOpen, setSearchOpen] = useState(false);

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

  if (!isHydrated) {
    const effectiveLogo = getEffectiveSchoolLogo(settings);
    return (
      <div
        className="min-h-[100dvh] w-full flex flex-col items-center justify-center p-6 text-center overflow-x-clip"
        style={{
          background:
            'radial-gradient(circle at top, rgba(11, 59, 140, 0.08) 0%, transparent 60%), var(--app-canvas)',
        }}
      >
        <div
          className="w-full max-w-sm rounded-2xl border p-7 flex flex-col items-center gap-4 shadow-md"
          style={{
            backgroundColor: 'var(--surface-card)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div className="relative w-24 h-24 flex items-center justify-center">
            <svg
              aria-hidden="true"
              viewBox="0 0 96 96"
              className="absolute inset-0 w-full h-full animate-spin"
              style={{animationDuration: '1.6s'}}
            >
              <circle
                cx="48"
                cy="48"
                r="44"
                fill="none"
                stroke="#E2E8F0"
                strokeWidth="3.5"
              />
              <circle
                cx="48"
                cy="48"
                r="44"
                fill="none"
                stroke="#D99B26"
                strokeWidth="3.5"
                strokeLinecap="round"
                strokeDasharray="96 184"
              />
            </svg>
            <div className="w-[74px] h-[74px] rounded-full p-[3px] bg-[#0B2545] shadow-inner">
              <img
                src={effectiveLogo}
                alt="Biftu Bari Secondary School Crest"
                className="w-full h-full rounded-full bg-white object-cover"
              />
            </div>
          </div>

          <div className="space-y-1">
            <p className="text-[11px] font-bold uppercase tracking-[0.14em]" style={{color: '#D99B26'}}>
              Oromia Education Bureau
            </p>
            <h1 className="text-lg font-bold tracking-tight" style={{color: '#0B2545'}}>
              Biftu Bari Secondary School
            </h1>
            <p className="text-xs font-medium" style={{color: 'var(--text-secondary)'}}>
              M.B. Sad. 2ffaa Biiftuu Barii • Kore Woreda
            </p>
          </div>

          <p className="text-xs font-medium" style={{color: 'var(--text-muted)'}}>
            Loading portal & syncing registry...
          </p>
        </div>
      </div>
    );
  }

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
        return <StudentsView />;
      case 'teachers':
        return <TeachersView />;
      case 'subjects':
        return <SubjectsView />;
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
        return (
          <Suspense fallback={<ViewFallback />}>
            <AnalyticsView />
          </Suspense>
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
        return (
          <Suspense fallback={<ViewFallback />}>
            <PrintCenterView />
          </Suspense>
        );
      case 'database':
        return isAdmin ? (
          <Suspense fallback={<ViewFallback />}>
            <DatabaseView />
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

export default function App() {
  return (
    <SchoolProvider>
      <WorkspaceRouter />
    </SchoolProvider>
  );
}
