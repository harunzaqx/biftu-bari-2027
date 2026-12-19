import React, {Suspense, lazy, useEffect, useState} from 'react';
import {AppShell} from './components/AppShell';
import {GlobalSearchModal} from './components/GlobalSearchModal';
import {SignInPage} from './components/SignInPage';
import {SchoolProvider, useSchool} from './context/SchoolContext';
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
  const {isHydrated, session, activeRoute, settings} = useSchool();
  const [searchOpen, setSearchOpen] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (session.isUnlocked) {
          setSearchOpen((open) => !open);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [session.isUnlocked]);

  if (!isHydrated) {
    return (
      <div
        className="min-h-[100dvh] flex flex-col items-center justify-center gap-3 p-6 text-center"
        style={{background: 'var(--app-canvas)'}}
      >
        <img
          src={settings.media.schoolLogo}
          alt="Biftu Bari Secondary School"
          className="w-14 h-14 rounded-full bg-white object-cover border"
          style={{borderColor: 'var(--border-subtle)'}}
        />
        <p className="text-sm font-semibold" style={{color: 'var(--brand-primary)'}}>
          Loading Biftu Bari Secondary School...
        </p>
      </div>
    );
  }

  if (!session.isUnlocked) {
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
        return <SettingsView />;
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
        return (
          <Suspense fallback={<ViewFallback />}>
            <DirectorOfficeView />
          </Suspense>
        );
      case 'print':
        return (
          <Suspense fallback={<ViewFallback />}>
            <PrintCenterView />
          </Suspense>
        );
      case 'database':
        return (
          <Suspense fallback={<ViewFallback />}>
            <DatabaseView />
          </Suspense>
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
