import React, {useEffect, useRef, useState} from 'react';
import {
  ArrowLeft,
  BarChart3,
  Bell,
  BookOpen,
  BookOpenCheck,
  Building2,
  CalendarClock,
  ClipboardCheck,
  CloudUpload,
  CreditCard,
  Database,
  Eye,
  FileDown,
  FolderOpen,
  GraduationCap,
  IdCard,
  LayoutDashboard,
  Loader2,
  Lock,
  LogOut,
  Menu,
  Moon,
  MoreVertical,
  PanelLeftClose,
  PanelLeftOpen,
  PenLine,
  Printer,
  RefreshCw,
  ScanLine,
  Search,
  Settings,
  ShieldCheck,
  Stamp,
  Sun,
  Undo2,
  UserPlus,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import {useSchool} from '../context/SchoolContext';
import type {RouteId, ThemeMode} from '../types/school';
import {formatDateByMode, formatShortTime} from '../utils/ethiopianDate';
import {getEffectiveSchoolLogo} from '../utils/schoolLogo';
import {PWAInstallButton} from './PWAInstallButton';
import {QrScannerModal} from './QrScannerModal';
import {TreeDisclosure} from './TreeDisclosure';

const ROUTE_TITLES: Record<RouteId, string> = {
  dashboard: 'Dashboard',
  students: 'Students',
  teachers: 'Teachers',
  subjects: 'Subjects',
  attendance: 'Attendance',
  marks: 'Marks & Grades',
  timetable: 'Create Timetable',
  analytics: 'Analytics',
  director: 'Director Office',
  print: 'Print Center',
  database: 'Database & Archives',
  settings: 'Settings',
};

interface AppShellProps {
  children: React.ReactNode;
  onOpenSearch?: () => void;
}

export const AppShell: React.FC<AppShellProps> = ({children, onOpenSearch}) => {
  const {
    snapshot,
    settings,
    session,
    isAdmin,
    isOnline,
    activeRoute,
    activeFolderId,
    activeTab,
    historyStack,
    openDisclosures,
    setDisclosureOpen,
    toggleDisclosure,
    toggleDisclosureExclusive,
    navigate,
    navigateAndScrollTo,
    goBack,
    visibleFolders,
    autoSaveStatus,
    undoStack,
    undoToast,
    dismissUndoToast,
    performUndo,
    setTheme,
    lockSession,
    pendingEnrollmentCount,
    enrollmentAlert,
    dismissEnrollmentAlert,
    signOut,
    isSyncing,
    isUploading,
    updateCheck,
    uploadAllLocalDataToCloud,
    checkForUpdateAndSync,
    applyPendingUpdate,
    toastMessage,
    showToast,
  } = useSchool();

  const pendingOutboxCount = snapshot.syncOutbox.length;
  const lastCloudSyncIso = settings.cloudSync.lastCloudSyncAt || settings.cloudSync.lastSyncedAt;
  const lastCloudSyncLabel = lastCloudSyncIso ? formatShortTime(lastCloudSyncIso) : 'Never synced';

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [overflowOpen, setOverflowOpen] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);

  const desktopNavScrollRef = useRef<HTMLElement | null>(null);
  const mobileNavScrollRef = useRef<HTMLElement | null>(null);
  const desktopActiveRef = useRef<HTMLButtonElement | null>(null);
  const mobileActiveRef = useRef<HTMLButtonElement | null>(null);
  const overflowRef = useRef<HTMLDivElement | null>(null);

  // Lock background page scroll while mobile slide-over drawer is open (zero layout shift)
  useEffect(() => {
    if (!mobileMenuOpen) return;
    const prevOverflow = document.body.style.overflow;
    const prevPaddingRight = document.body.style.paddingRight;
    const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;
    document.body.style.overflow = 'hidden';
    if (scrollbarWidth > 0) {
      document.body.style.paddingRight = `${scrollbarWidth}px`;
    }
    return () => {
      document.body.style.overflow = prevOverflow;
      document.body.style.paddingRight = prevPaddingRight;
    };
  }, [mobileMenuOpen]);

  // Escape closes scanner/drawers/menus or pops history
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (scannerOpen) {
          setScannerOpen(false);
        } else if (overflowOpen) {
          setOverflowOpen(false);
        } else if (mobileMenuOpen) {
          setMobileMenuOpen(false);
        } else if (activeRoute !== 'dashboard' && historyStack.length > 0) {
          goBack();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [scannerOpen, overflowOpen, mobileMenuOpen, activeRoute, historyStack.length, goBack]);

  // Close overflow menu on outside click
  useEffect(() => {
    if (!overflowOpen) return;
    const onClick = (e: MouseEvent) => {
      if (overflowRef.current && !overflowRef.current.contains(e.target as Node)) {
        setOverflowOpen(false);
      }
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, [overflowOpen]);

  // Reset sidebar disclosures when mobile drawer closes so accordions never remain stuck open
  const prevMobileMenuRef = useRef(false);
  useEffect(() => {
    if (prevMobileMenuRef.current && !mobileMenuOpen) {
      setDisclosureOpen('nav-folders', false);
      setDisclosureOpen('nav-enroll', false);
      setDisclosureOpen('nav-id', false);
      setDisclosureOpen('nav-id-studio', false);
      setDisclosureOpen('nav-academics', false);
    }
    prevMobileMenuRef.current = mobileMenuOpen;
  }, [mobileMenuOpen, setDisclosureOpen]);

  // Scroll active item strictly inside the sidebar's scrollable nav container (never outer window)
  useEffect(() => {
    const scrollContainerToButton = (
      container: HTMLElement | null,
      button: HTMLButtonElement | null,
    ) => {
      if (!container || !button) return;
      const cRect = container.getBoundingClientRect();
      const bRect = button.getBoundingClientRect();
      if (cRect.height === 0) return;
      const pad = 12;
      if (bRect.top < cRect.top + pad) {
        container.scrollTo({
          top: Math.max(0, container.scrollTop + (bRect.top - cRect.top) - pad),
          behavior: 'smooth',
        });
      } else if (bRect.bottom > cRect.bottom - pad) {
        container.scrollTo({
          top: container.scrollTop + (bRect.bottom - cRect.bottom) + pad,
          behavior: 'smooth',
        });
      }
    };

    const timer = window.setTimeout(() => {
      if (mobileMenuOpen) {
        scrollContainerToButton(mobileNavScrollRef.current, mobileActiveRef.current);
      } else {
        scrollContainerToButton(desktopNavScrollRef.current, desktopActiveRef.current);
      }
    }, 80);
    return () => window.clearTimeout(timer);
  }, [activeRoute, activeFolderId, activeTab, mobileMenuOpen]);

  const cycleTheme = () => {
    const order: ThemeMode[] = ['blue-white', 'light', 'dark'];
    const idx = order.indexOf(settings.theme);
    setTheme(order[(idx + 1) % order.length]);
  };

  const activeFolderLabel = activeFolderId
    ? visibleFolders.find((f) => f.id === activeFolderId)?.label
    : null;

  const pageTitle =
    activeFolderLabel && activeRoute === 'students'
      ? `${ROUTE_TITLES[activeRoute]} — ${activeFolderLabel}`
      : ROUTE_TITLES[activeRoute];

  const handleNav = (route: RouteId, folderId?: string | null) => {
    navigate(route, {folderId: folderId ?? null, tab: null});
    setMobileMenuOpen(false);
  };

  const primaryNav: Array<{id: RouteId; label: string; icon: React.ReactNode}> = [
    {id: 'dashboard', label: 'Dashboard', icon: <LayoutDashboard className="w-4 h-4" />},
    {id: 'students', label: 'Students', icon: <GraduationCap className="w-4 h-4" />},
    {id: 'teachers', label: 'Teachers', icon: <Users className="w-4 h-4" />},
    {id: 'subjects', label: 'Subjects', icon: <BookOpen className="w-4 h-4" />},
  ];

  const academicNav: Array<{id: RouteId; label: string; icon: React.ReactNode}> = [
    {id: 'attendance', label: 'Attendance', icon: <ClipboardCheck className="w-4 h-4" />},
    {id: 'marks', label: 'Marks & Grades', icon: <BookOpenCheck className="w-4 h-4" />},
    {id: 'timetable', label: 'Create Timetable', icon: <CalendarClock className="w-4 h-4" />},
    {id: 'analytics', label: 'Analytics', icon: <BarChart3 className="w-4 h-4" />},
  ];

  const officeNav: Array<{id: RouteId; label: string; icon: React.ReactNode; adminOnly?: boolean}> = [
    {id: 'director', label: 'Director Office', icon: <Building2 className="w-4 h-4" />, adminOnly: true},
    {id: 'print', label: 'Print Center', icon: <Printer className="w-4 h-4" />},
    {id: 'database', label: 'Database', icon: <Database className="w-4 h-4" />, adminOnly: true},
    {id: 'settings', label: 'Settings', icon: <Settings className="w-4 h-4" />, adminOnly: true},
  ];

  const isEnrollGroupActive =
    (activeRoute === 'students' || activeRoute === 'teachers') &&
    (activeTab === 'enroll' || activeTab === 'pending-approvals');

  const isIdStudioGroupActive =
    (activeRoute === 'settings' &&
      (activeTab === 'school-stamp' ||
        activeTab === 'director-stamp' ||
        activeTab === 'director-signature')) ||
    (activeRoute === 'print' && activeTab === 'batch-pdf');

  const isIdGroupActive =
    isIdStudioGroupActive ||
    (activeRoute === 'print' &&
      (activeTab === 'show-id' || activeTab === 'manage-id' || activeTab === 'edit-id'));

  const renderTreeChild = (
    key: string,
    label: string,
    icon: React.ReactNode,
    isActive: boolean,
    onClick: () => void,
    activeRef: React.RefObject<HTMLButtonElement | null>,
    small = false,
  ) => (
    <button
      key={key}
      ref={isActive ? activeRef : undefined}
      type="button"
      onClick={() => {
        onClick();
        setMobileMenuOpen(false);
      }}
      className={`w-full min-h-[44px] flex items-center gap-2.5 px-2.5 rounded-lg ${
        small ? 'text-xs' : 'text-[13px]'
      } text-left transition-colors ${
        isActive ? 'font-semibold' : 'font-medium hover:bg-[var(--brand-soft)]'
      }`}
      style={
        isActive
          ? {
              backgroundColor: 'var(--brand-primary)',
              color: 'var(--text-on-brand)',
            }
          : {color: 'var(--text-secondary)'}
      }
    >
      <span className="shrink-0">{icon}</span>
      <span className="truncate">{label}</span>
    </button>
  );

  const renderSidebarContent = (collapsed: boolean, isMobileDrawer: boolean) => {
    const scrollRef = isMobileDrawer ? mobileNavScrollRef : desktopNavScrollRef;
    const activeRef = isMobileDrawer ? mobileActiveRef : desktopActiveRef;

    return (
      <div
        className="flex flex-col h-full min-h-0 overflow-hidden"
        style={{
          paddingTop: 'env(safe-area-inset-top)',
          paddingBottom: 'env(safe-area-inset-bottom)',
          paddingLeft: 'env(safe-area-inset-left)',
        }}
      >
        {/* Zone 1: Pinned Top Brand Header */}
        <div
          className="flex items-center gap-2.5 px-3 py-3 border-b shrink-0"
          style={{borderColor: 'var(--border-subtle)'}}
        >
          <img
            src={getEffectiveSchoolLogo(settings)}
            alt="Biftu Bari Crest"
            referrerPolicy="no-referrer"
            className="w-9 h-9 rounded-full object-cover bg-white border shrink-0"
            style={{borderColor: 'var(--border-subtle)'}}
          />
          {!collapsed && (
            <div className="min-w-0 flex-1">
              <div
                className="text-sm font-bold leading-tight truncate"
                style={{color: 'var(--brand-primary)'}}
              >
                Biftu Bari Secondary School
              </div>
              <div className="text-[11px] truncate" style={{color: 'var(--text-muted)'}}>
                AY {settings.academicYear} · {settings.activeSemester}
              </div>
            </div>
          )}
          <button
            type="button"
            onClick={() =>
              isMobileDrawer ? setMobileMenuOpen(false) : setSidebarCollapsed((c) => !c)
            }
            aria-label={
              isMobileDrawer
                ? 'Close navigation menu'
                : collapsed
                  ? 'Expand sidebar'
                  : 'Collapse sidebar'
            }
            title={
              isMobileDrawer
                ? 'Close menu'
                : collapsed
                  ? 'Expand sidebar'
                  : 'Collapse sidebar'
            }
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg hover:bg-[var(--brand-soft)] shrink-0"
            style={{color: 'var(--text-secondary)'}}
          >
            {isMobileDrawer ? (
              <X className="w-5 h-5" />
            ) : collapsed ? (
              <PanelLeftOpen className="w-4 h-4" />
            ) : (
              <PanelLeftClose className="w-4 h-4" />
            )}
          </button>
        </div>

        {/* Zone 2: Dedicated Scrollable Middle Navigation Region */}
        <nav
          ref={scrollRef}
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-2.5 py-2.5 space-y-1.5"
          aria-label="Main navigation"
        >
          {primaryNav.map((item) => {
            const isActive =
              activeRoute === item.id && !activeFolderId && activeTab !== 'enroll';
            return (
              <button
                key={item.id}
                ref={isActive ? activeRef : undefined}
                type="button"
                onClick={() => handleNav(item.id, null)}
                className={`w-full min-h-[44px] flex items-center gap-3 px-3 rounded-xl text-sm transition-colors ${
                  collapsed ? 'justify-center px-0' : ''
                } ${isActive ? 'font-semibold' : 'font-medium hover:bg-[var(--brand-soft)]'}`}
                style={
                  isActive
                    ? {backgroundColor: 'var(--brand-primary)', color: 'var(--text-on-brand)'}
                    : {color: 'var(--text-primary)'}
                }
                title={collapsed ? item.label : undefined}
                aria-label={collapsed ? item.label : undefined}
              >
                <span className="shrink-0">{item.icon}</span>
                {!collapsed && <span className="truncate">{item.label}</span>}
              </button>
            );
          })}

          {!collapsed ? (
            <>
              {/* Quick Folders */}
              <TreeDisclosure
                id="nav-folders"
                title="Quick Folders"
                compact
                active={activeRoute === 'students' && Boolean(activeFolderId)}
                isOpen={Boolean(openDisclosures['nav-folders'])}
                onToggle={() =>
                  toggleDisclosureExclusive('nav-folders', [
                    'nav-folders',
                    'nav-enroll',
                    'nav-id',
                    'nav-academics',
                  ])
                }
                icon={<FolderOpen className="w-4 h-4" style={{color: 'var(--brand-accent)'}} />}
              >
                <div className="sidebar-tree-branch space-y-0.5 py-0.5">
                  {visibleFolders.map((folder) => {
                    const isActive =
                      activeRoute === 'students' &&
                      activeFolderId === folder.id &&
                      activeTab !== 'enroll';
                    return (
                      <button
                        key={folder.id}
                        ref={isActive ? activeRef : undefined}
                        type="button"
                        onClick={() => {
                          navigateAndScrollTo({
                            route: 'students',
                            folderId: folder.id,
                            tab: undefined,
                            disclosureIds: ['nav-folders'],
                            targetId: 'students-list-section',
                          });
                          setMobileMenuOpen(false);
                        }}
                        className={`w-full min-h-[44px] flex items-center justify-between gap-2 px-2.5 rounded-lg text-xs text-left transition-colors ${
                          isActive ? 'font-semibold' : 'hover:bg-[var(--brand-soft)]'
                        }`}
                        style={
                          isActive
                            ? {
                                backgroundColor: 'var(--brand-soft)',
                                color: 'var(--brand-primary)',
                              }
                            : {color: 'var(--text-secondary)'}
                        }
                      >
                        <span className="truncate">{folder.label}</span>
                      </button>
                    );
                  })}
                </div>
              </TreeDisclosure>

              {/* Hierarchical Enroll Group */}
              <TreeDisclosure
                id="nav-enroll"
                title={
                  <span className="inline-flex items-center gap-1.5">
                    <span>Enroll</span>
                    {isAdmin && pendingEnrollmentCount > 0 && (
                      <span
                        className="px-1.5 py-0.5 rounded-full text-[10px] font-bold leading-none tabular-data"
                        style={{backgroundColor: '#B91C1C', color: '#FFFFFF'}}
                      >
                        {pendingEnrollmentCount > 99 ? '99+' : pendingEnrollmentCount}
                      </span>
                    )}
                  </span>
                }
                compact
                active={isEnrollGroupActive}
                isOpen={Boolean(openDisclosures['nav-enroll'])}
                onToggle={() =>
                  toggleDisclosureExclusive('nav-enroll', [
                    'nav-folders',
                    'nav-enroll',
                    'nav-id',
                    'nav-academics',
                  ])
                }
                icon={<UserPlus className="w-4 h-4" style={{color: 'var(--brand-accent)'}} />}
              >
                <div className="sidebar-tree-branch space-y-0.5 py-0.5">
                  {renderTreeChild(
                    'enroll-students',
                    'Students Enroll',
                    <GraduationCap className="w-4 h-4" />,
                    activeRoute === 'students' && activeTab === 'enroll',
                    () =>
                      navigateAndScrollTo({
                        route: 'students',
                        folderId: activeFolderId ?? undefined,
                        tab: 'enroll',
                        disclosureIds: ['nav-enroll'],
                      }),
                    activeRef,
                  )}
                  {isAdmin &&
                    renderTreeChild(
                      'enroll-pending-approvals',
                      pendingEnrollmentCount > 0
                        ? `Pending Approvals (${pendingEnrollmentCount})`
                        : 'Pending Approvals',
                      <ClipboardCheck className="w-4 h-4" />,
                      activeRoute === 'students' && activeTab === 'pending-approvals',
                      () =>
                        navigateAndScrollTo({
                          route: 'students',
                          tab: 'pending-approvals',
                          disclosureIds: ['nav-enroll'],
                        }),
                      activeRef,
                    )}
                  {isAdmin &&
                    renderTreeChild(
                      'enroll-teachers',
                      'Teachers Enroll',
                      <Users className="w-4 h-4" />,
                      activeRoute === 'teachers' && activeTab === 'enroll',
                      () =>
                        navigateAndScrollTo({
                          route: 'teachers',
                          tab: 'enroll',
                          disclosureIds: ['nav-enroll'],
                        }),
                      activeRef,
                    )}
                </div>
              </TreeDisclosure>

              {/* Hierarchical ID Group with Nested ID Studio Sub-Tree */}
              <TreeDisclosure
                id="nav-id"
                title="ID"
                compact
                active={isIdGroupActive}
                isOpen={Boolean(openDisclosures['nav-id'])}
                onToggle={() =>
                  toggleDisclosureExclusive('nav-id', [
                    'nav-folders',
                    'nav-enroll',
                    'nav-id',
                    'nav-academics',
                  ])
                }
                icon={<IdCard className="w-4 h-4" style={{color: 'var(--brand-accent)'}} />}
              >
                <div className="sidebar-tree-branch space-y-0.5 py-0.5">
                  {renderTreeChild(
                    'id-show',
                    'Show ID',
                    <Eye className="w-4 h-4" />,
                    activeRoute === 'print' && activeTab === 'show-id',
                    () =>
                      navigateAndScrollTo({
                        route: 'print',
                        tab: 'show-id',
                        disclosureIds: ['nav-id'],
                        targetId: 'print-show-id',
                      }),
                    activeRef,
                  )}
                  {renderTreeChild(
                    'id-manage',
                    'Manage ID',
                    <ShieldCheck className="w-4 h-4" />,
                    activeRoute === 'print' && activeTab === 'manage-id',
                    () =>
                      navigateAndScrollTo({
                        route: 'print',
                        tab: 'manage-id',
                        disclosureIds: ['nav-id'],
                        targetId: 'print-manage-id',
                      }),
                    activeRef,
                  )}
                  {renderTreeChild(
                    'id-edit',
                    'Edit ID',
                    <CreditCard className="w-4 h-4" />,
                    activeRoute === 'print' && activeTab === 'edit-id',
                    () =>
                      navigateAndScrollTo({
                        route: 'print',
                        tab: 'edit-id',
                        disclosureIds: ['nav-id'],
                        targetId: 'print-edit-id',
                        focusInput: true,
                      }),
                    activeRef,
                  )}

                  {/* Nested ID Studio sub-group */}
                  <TreeDisclosure
                    id="nav-id-studio"
                    title="ID Studio"
                    compact
                    active={isIdStudioGroupActive}
                    isOpen={Boolean(openDisclosures['nav-id-studio'])}
                    onToggle={() => toggleDisclosure('nav-id-studio')}
                    icon={<Stamp className="w-4 h-4" style={{color: 'var(--brand-accent)'}} />}
                  >
                    <div className="sidebar-tree-branch space-y-0.5 py-0.5">
                      {isAdmin &&
                        renderTreeChild(
                          'studio-school-stamp',
                          'School Stamp Studio',
                          <Stamp className="w-3.5 h-3.5" />,
                          activeRoute === 'settings' && activeTab === 'school-stamp',
                          () =>
                            navigateAndScrollTo({
                              route: 'settings',
                              tab: 'school-stamp',
                              disclosureIds: ['nav-id', 'nav-id-studio', 'settings-profile'],
                              targetId: 'studio-school-stamp',
                            }),
                          activeRef,
                          true,
                        )}
                      {isAdmin &&
                        renderTreeChild(
                          'studio-director-stamp',
                          'Director Stamp Studio',
                          <Stamp className="w-3.5 h-3.5" />,
                          activeRoute === 'settings' && activeTab === 'director-stamp',
                          () =>
                            navigateAndScrollTo({
                              route: 'settings',
                              tab: 'director-stamp',
                              disclosureIds: ['nav-id', 'nav-id-studio', 'settings-profile'],
                              targetId: 'studio-director-stamp',
                            }),
                          activeRef,
                          true,
                        )}
                      {isAdmin &&
                        renderTreeChild(
                          'studio-director-signature',
                          'Director Signature Studio',
                          <PenLine className="w-3.5 h-3.5" />,
                          activeRoute === 'settings' && activeTab === 'director-signature',
                          () =>
                            navigateAndScrollTo({
                              route: 'settings',
                              tab: 'director-signature',
                              disclosureIds: ['nav-id', 'nav-id-studio', 'settings-profile'],
                              targetId: 'studio-director-signature',
                            }),
                          activeRef,
                          true,
                        )}
                      {renderTreeChild(
                        'studio-batch-pdf',
                        'Card Layout & Batch PDF Export',
                        <FileDown className="w-3.5 h-3.5" />,
                        activeRoute === 'print' && activeTab === 'batch-pdf',
                        () =>
                          navigateAndScrollTo({
                            route: 'print',
                            tab: 'batch-pdf',
                            disclosureIds: ['nav-id', 'nav-id-studio'],
                            targetId: 'print-batch-export',
                          }),
                        activeRef,
                        true,
                      )}
                    </div>
                  </TreeDisclosure>
                </div>
              </TreeDisclosure>

              {/* Academics Group */}
              <TreeDisclosure
                id="nav-academics"
                title="Academics"
                compact
                active={
                  activeRoute === 'attendance' ||
                  activeRoute === 'marks' ||
                  activeRoute === 'timetable' ||
                  activeRoute === 'analytics'
                }
                isOpen={Boolean(openDisclosures['nav-academics'])}
                onToggle={() =>
                  toggleDisclosureExclusive('nav-academics', [
                    'nav-folders',
                    'nav-enroll',
                    'nav-id',
                    'nav-academics',
                  ])
                }
                icon={<BookOpenCheck className="w-4 h-4" style={{color: 'var(--brand-accent)'}} />}
              >
                <div className="sidebar-tree-branch space-y-0.5 py-0.5">
                  {academicNav.map((item) => {
                    const isActive = activeRoute === item.id;
                    return renderTreeChild(
                      item.id,
                      item.label,
                      item.icon,
                      isActive,
                      () => handleNav(item.id),
                      activeRef,
                    );
                  })}
                </div>
              </TreeDisclosure>

              {/* Office & Administration Links */}
              <div
                className="pt-2 mt-2 border-t space-y-1"
                style={{borderColor: 'var(--border-subtle)'}}
              >
                {officeNav
                  .filter((item) => !item.adminOnly || isAdmin)
                  .map((item) => {
                    const isActive =
                      activeRoute === item.id &&
                      !(
                        (item.id === 'print' &&
                          (activeTab === 'show-id' ||
                            activeTab === 'manage-id' ||
                            activeTab === 'edit-id' ||
                            activeTab === 'batch-pdf')) ||
                        (item.id === 'settings' &&
                          (activeTab === 'school-stamp' ||
                            activeTab === 'director-stamp' ||
                            activeTab === 'director-signature'))
                      );
                    return (
                      <button
                        key={item.id}
                        ref={isActive ? activeRef : undefined}
                        type="button"
                        onClick={() => handleNav(item.id)}
                        className={`w-full min-h-[44px] flex items-center gap-3 px-3 rounded-xl text-sm transition-colors ${
                          isActive ? 'font-semibold' : 'font-medium hover:bg-[var(--brand-soft)]'
                        }`}
                        style={
                          isActive
                            ? {
                                backgroundColor: 'var(--brand-primary)',
                                color: 'var(--text-on-brand)',
                              }
                            : {color: 'var(--text-primary)'}
                        }
                      >
                        <span className="shrink-0">{item.icon}</span>
                        <span className="truncate">{item.label}</span>
                      </button>
                    );
                  })}
              </div>
            </>
          ) : (
            <div className="space-y-1 pt-2 border-t" style={{borderColor: 'var(--border-subtle)'}}>
              <button
                type="button"
                onClick={() =>
                  navigateAndScrollTo({
                    route: 'students',
                    folderId: activeFolderId ?? undefined,
                    tab: 'enroll',
                    disclosureIds: ['nav-enroll'],
                  })
                }
                title="Enroll"
                aria-label="Enroll"
                className="w-full min-h-[44px] flex items-center justify-center rounded-xl transition-colors hover:bg-[var(--brand-soft)]"
                style={
                  isEnrollGroupActive
                    ? {backgroundColor: 'var(--brand-primary)', color: 'var(--text-on-brand)'}
                    : {color: 'var(--text-primary)'}
                }
              >
                <UserPlus className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() =>
                  navigateAndScrollTo({
                    route: 'print',
                    tab: 'show-id',
                    disclosureIds: ['nav-id'],
                    targetId: 'print-show-id',
                  })
                }
                title="ID Cards & Studio"
                aria-label="ID Cards & Studio"
                className="w-full min-h-[44px] flex items-center justify-center rounded-xl transition-colors hover:bg-[var(--brand-soft)]"
                style={
                  isIdGroupActive
                    ? {backgroundColor: 'var(--brand-primary)', color: 'var(--text-on-brand)'}
                    : {color: 'var(--text-primary)'}
                }
              >
                <IdCard className="w-4 h-4" />
              </button>
              {[...academicNav, ...officeNav.filter((i) => !i.adminOnly || isAdmin)].map(
                (item) => {
                  const isActive = activeRoute === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleNav(item.id)}
                      title={item.label}
                      aria-label={item.label}
                      className="w-full min-h-[44px] flex items-center justify-center rounded-xl transition-colors hover:bg-[var(--brand-soft)]"
                      style={
                        isActive
                          ? {
                              backgroundColor: 'var(--brand-primary)',
                              color: 'var(--text-on-brand)',
                            }
                          : {color: 'var(--text-primary)'}
                      }
                    >
                      {item.icon}
                    </button>
                  );
                },
              )}
            </div>
          )}
        </nav>

        {/* Zone 3: Pinned Bottom Footer (always reachable on short landscape & split-screen) */}
        <div
          className="p-2 border-t space-y-1.5 shrink-0"
          style={{
            borderColor: 'var(--border-subtle)',
            backgroundColor: 'var(--surface-sidebar)',
          }}
        >
          {!collapsed ? (
            <>
              <button
                type="button"
                onClick={() => void checkForUpdateAndSync()}
                disabled={isSyncing}
                className="bb-btn-secondary w-full min-h-[44px] flex items-center justify-center gap-2 text-xs px-2.5"
              >
                <RefreshCw className={`w-4 h-4 shrink-0 ${isSyncing ? 'animate-spin' : ''}`} />
                <span className="truncate">
                  {isSyncing ? 'Syncing...' : 'Check for Update & Sync'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => void uploadAllLocalDataToCloud()}
                disabled={isUploading}
                className="bb-btn-secondary w-full min-h-[44px] flex items-center justify-between gap-2 text-xs px-2.5 py-1.5 text-left"
              >
                <span className="flex items-center gap-2 min-w-0">
                  {isUploading ? (
                    <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
                  ) : (
                    <CloudUpload className="w-4 h-4 shrink-0" />
                  )}
                  <span className="min-w-0">
                    <span className="block font-semibold truncate">
                      {isUploading ? 'Uploading to Cloud...' : 'Upload All Local Data to Cloud'}
                    </span>
                    <span
                      className="block text-[10px] truncate tabular-data"
                      style={{color: 'var(--text-muted)'}}
                    >
                      {pendingOutboxCount} pending · Last: {lastCloudSyncLabel}
                    </span>
                  </span>
                </span>
              </button>
              <div className="[@media(max-height:460px)]:hidden">
                <PWAInstallButton />
              </div>
              <div className="flex items-center justify-between gap-2 px-1.5 text-[11px]">
                <span className="truncate" style={{color: 'var(--text-muted)'}}>
                  {autoSaveStatus}
                </span>
                <span
                  className="shrink-0 font-semibold"
                  style={{
                    color: isOnline
                      ? 'var(--status-success-text)'
                      : 'var(--status-warning-text)',
                  }}
                >
                  {isOnline ? 'Online' : 'Offline'}
                </span>
              </div>
            </>
          ) : (
            <div className="space-y-1">
              <button
                type="button"
                onClick={() => void checkForUpdateAndSync()}
                disabled={isSyncing}
                title="Check for Update & Sync"
                aria-label="Check for Update & Sync"
                className="w-full min-h-[44px] flex items-center justify-center rounded-xl hover:bg-[var(--brand-soft)]"
                style={{color: 'var(--text-secondary)'}}
              >
                <RefreshCw className={`w-4 h-4 ${isSyncing ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={() => void uploadAllLocalDataToCloud()}
                disabled={isUploading}
                title={`Upload All Local Data to Cloud (${pendingOutboxCount} pending · Last: ${lastCloudSyncLabel})`}
                aria-label="Upload All Local Data to Cloud"
                className="relative w-full min-h-[44px] flex items-center justify-center rounded-xl hover:bg-[var(--brand-soft)]"
                style={{color: 'var(--brand-primary)'}}
              >
                {isUploading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <CloudUpload className="w-4 h-4" />
                )}
                {pendingOutboxCount > 0 && !isUploading && (
                  <span
                    className="absolute top-1.5 right-2 min-w-[16px] h-4 px-1 rounded-full text-[10px] font-bold flex items-center justify-center tabular-data"
                    style={{
                      backgroundColor: 'var(--brand-primary)',
                      color: '#FFFFFF',
                    }}
                  >
                    {pendingOutboxCount > 99 ? '99+' : pendingOutboxCount}
                  </span>
                )}
              </button>
            </div>
          )}

          <div className={`flex items-center gap-1 ${collapsed ? 'flex-col' : 'justify-between px-1'}`}>
            {!collapsed && (
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold truncate">{session.displayName}</div>
                <div className="text-[11px] truncate" style={{color: 'var(--text-muted)'}}>
                  {session.role}
                </div>
              </div>
            )}
            <div className={`flex items-center gap-0.5 shrink-0 ${collapsed ? 'flex-col' : ''}`}>
              <button
                type="button"
                onClick={() => lockSession()}
                aria-label="Lock workspace"
                title="Lock workspace"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg hover:bg-[var(--brand-soft)] shrink-0"
                style={{color: 'var(--text-secondary)'}}
              >
                <Lock className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => signOut()}
                aria-label="Sign out"
                title="Sign out"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg hover:bg-[var(--brand-soft)] shrink-0"
                style={{color: 'var(--status-danger-text)'}}
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-[100dvh] w-full flex overflow-x-clip">
      {/* Desktop docked collapsible Sidebar rail (lg: >= 1024px) */}
      <aside
        className={`no-print hidden lg:flex flex-col sticky top-0 self-start sidebar-viewport border-r shrink-0 transition-[width] duration-200 ${
          sidebarCollapsed ? 'w-[72px]' : 'w-[268px]'
        }`}
        style={{
          backgroundColor: 'var(--surface-sidebar)',
          borderColor: 'var(--border-subtle)',
        }}
        aria-label="Sidebar navigation"
      >
        {renderSidebarContent(sidebarCollapsed, false)}
      </aside>

      {/* Mobile/Tablet slide-over drawer Sidebar (< 1024px) with GPU-composited motion */}
      <div
        className={`no-print fixed inset-0 z-50 lg:hidden ${
          mobileMenuOpen ? 'pointer-events-auto' : 'pointer-events-none'
        }`}
        aria-hidden={!mobileMenuOpen}
      >
        <div
          className="sidebar-backdrop fixed inset-0 sidebar-viewport bg-black/45 backdrop-blur-[1px]"
          data-open={mobileMenuOpen ? 'true' : 'false'}
          onClick={() => setMobileMenuOpen(false)}
          aria-hidden="true"
        />
        <aside
          className="sidebar-drawer fixed inset-y-0 left-0 z-10 w-[288px] max-w-[86vw] sidebar-viewport border-r flex flex-col shadow-xl"
          data-open={mobileMenuOpen ? 'true' : 'false'}
          style={{
            backgroundColor: 'var(--surface-sidebar)',
            borderColor: 'var(--border-subtle)',
          }}
          aria-label="Sidebar menu"
        >
          {renderSidebarContent(false, true)}
        </aside>
      </div>

      {/* Main Content Shell */}
      <div className="flex-1 min-w-0 flex flex-col min-h-[100dvh]">
        {/* Sticky opaque top header — zero overlap at 320px–430px */}
        <header
          className="no-print sticky top-0 z-30 border-b pt-safe"
          style={{
            backgroundColor: 'var(--surface-header)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div className="h-[58px] px-2.5 sm:px-5 flex items-center justify-between gap-1.5 sm:gap-2 min-w-0">
            {/* Left cluster */}
            <div className="flex items-center gap-1 sm:gap-1.5 min-w-0 flex-1">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Open menu"
                className="lg:hidden min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl hover:bg-[var(--brand-soft)] shrink-0"
              >
                <Menu className="w-5 h-5" />
              </button>

              {activeRoute !== 'dashboard' && (
                <button
                  type="button"
                  onClick={goBack}
                  aria-label="Go back"
                  className="min-h-[44px] min-w-[44px] sm:px-2.5 flex items-center justify-center sm:justify-start gap-1.5 rounded-xl text-sm font-medium hover:bg-[var(--brand-soft)] shrink-0 whitespace-nowrap"
                  style={{color: 'var(--brand-primary)'}}
                >
                  <ArrowLeft className="w-4 h-4 shrink-0" />
                  <span className="hidden sm:inline">Back</span>
                </button>
              )}

              <span
                className="font-bold text-sm sm:text-base truncate min-w-0"
                style={{color: 'var(--brand-primary)'}}
              >
                {settings.schoolName}
              </span>
            </div>

            {/* Right cluster — Admin Alerts Bell + Cloud Upload + ID Scanner + compact responsive controls */}
            <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => {
                    dismissEnrollmentAlert();
                    navigateAndScrollTo({
                      route: 'students',
                      tab: 'pending-approvals',
                      disclosureIds: ['nav-enroll'],
                    });
                  }}
                  aria-label={
                    pendingEnrollmentCount > 0
                      ? `${pendingEnrollmentCount} pending online enrollment application(s)`
                      : 'Online enrollment notifications'
                  }
                  title={
                    pendingEnrollmentCount > 0
                      ? `${pendingEnrollmentCount} pending online application(s)`
                      : 'No pending online applications'
                  }
                  className="relative min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border transition-colors shrink-0"
                  style={{
                    backgroundColor:
                      pendingEnrollmentCount > 0
                        ? 'var(--status-warning-bg)'
                        : 'var(--surface-elevated)',
                    borderColor:
                      pendingEnrollmentCount > 0
                        ? 'var(--status-warning-border)'
                        : 'var(--border-subtle)',
                    color:
                      pendingEnrollmentCount > 0
                        ? 'var(--status-warning-text)'
                        : 'var(--brand-primary)',
                  }}
                >
                  <Bell className="w-4 h-4 shrink-0" />
                  {pendingEnrollmentCount > 0 && (
                    <span
                      className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-bold leading-none inline-flex items-center justify-center tabular-data"
                      style={{backgroundColor: '#B91C1C', color: '#FFFFFF'}}
                    >
                      {pendingEnrollmentCount > 99 ? '99+' : pendingEnrollmentCount}
                    </span>
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={() => void uploadAllLocalDataToCloud()}
                disabled={isUploading}
                aria-label="Upload All Local Data to Cloud"
                title={`Upload All Local Data to Cloud (${pendingOutboxCount} pending · Last: ${lastCloudSyncLabel})`}
                className="relative min-h-[44px] min-w-[44px] xl:px-3 inline-flex items-center justify-center gap-1.5 rounded-xl text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
                style={{
                  backgroundColor: 'var(--surface-elevated)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--brand-primary)',
                }}
              >
                {isUploading ? (
                  <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
                ) : (
                  <CloudUpload className="w-4 h-4 shrink-0" />
                )}
                <span className="hidden xl:inline">
                  {isUploading ? 'Uploading...' : 'Upload to Cloud'}
                </span>
                {pendingOutboxCount > 0 && (
                  <span
                    className="px-1.5 py-0.5 rounded-full text-[10px] font-bold leading-none tabular-data"
                    style={{
                      backgroundColor: 'var(--brand-primary)',
                      color: '#FFFFFF',
                    }}
                  >
                    {pendingOutboxCount > 99 ? '99+' : pendingOutboxCount}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => setScannerOpen(true)}
                aria-label="Open ID Scanner"
                title="ID Scanner"
                className="min-h-[44px] min-w-[44px] sm:px-3 inline-flex items-center justify-center gap-1.5 rounded-xl text-xs font-semibold border transition-colors whitespace-nowrap shrink-0"
                style={{
                  backgroundColor: 'var(--brand-soft)',
                  borderColor: 'var(--border-strong)',
                  color: 'var(--brand-primary)',
                }}
              >
                <ScanLine className="w-4 h-4 shrink-0" />
                <span className="hidden sm:inline">ID Scanner</span>
              </button>

              {onOpenSearch && (
                <button
                  type="button"
                  onClick={onOpenSearch}
                  aria-label="Global search (Ctrl+K)"
                  title="Search (Ctrl+K)"
                  className="min-h-[44px] min-w-[44px] md:px-3 inline-flex items-center justify-center gap-1.5 rounded-xl text-xs font-medium hover:bg-[var(--brand-soft)] border md:border-[var(--border-subtle)] border-transparent shrink-0"
                  style={{color: 'var(--text-secondary)'}}
                >
                  <Search className="w-4 h-4 shrink-0" />
                  <span className="hidden md:inline">Search</span>
                  <kbd
                    className="hidden xl:inline-block px-1.5 py-0.5 text-[10px] rounded border tabular-data"
                    style={{borderColor: 'var(--border-subtle)', color: 'var(--text-muted)'}}
                  >
                    Ctrl+K
                  </kbd>
                </button>
              )}

              {!isOnline && (
                <span
                  className="hidden sm:inline-flex items-center gap-1 text-xs font-medium px-2.5 py-1 rounded-lg border whitespace-nowrap"
                  style={{
                    backgroundColor: 'var(--status-warning-bg)',
                    color: 'var(--status-warning-text)',
                    borderColor: 'var(--status-warning-border)',
                  }}
                >
                  <WifiOff className="w-3.5 h-3.5" />
                  Offline
                </span>
              )}

              {undoStack.length > 0 && (
                <button
                  type="button"
                  onClick={performUndo}
                  aria-label="Undo last action"
                  title={`Undo: ${undoStack[0]?.label}`}
                  className="hidden sm:inline-flex min-h-[44px] px-2.5 items-center gap-1.5 rounded-xl text-xs font-medium hover:bg-[var(--brand-soft)] whitespace-nowrap"
                >
                  <Undo2 className="w-4 h-4" />
                  <span className="hidden md:inline">Undo</span>
                </button>
              )}

              <button
                type="button"
                onClick={cycleTheme}
                aria-label={`Switch theme (current: ${settings.theme})`}
                title={`Theme: ${settings.theme}`}
                className="hidden sm:inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl hover:bg-[var(--brand-soft)] shrink-0"
              >
                {settings.theme === 'dark' ? (
                  <Sun className="w-4 h-4" />
                ) : (
                  <Moon className="w-4 h-4" />
                )}
              </button>

              <button
                type="button"
                onClick={() => lockSession()}
                aria-label="Lock session"
                className="hidden md:inline-flex min-h-[44px] px-3 items-center gap-1.5 rounded-xl text-xs font-semibold hover:bg-[var(--brand-soft)] whitespace-nowrap shrink-0"
                style={{color: 'var(--brand-primary)'}}
              >
                <Lock className="w-4 h-4" />
                <span className="hidden lg:inline">Lock</span>
              </button>

              {/* Overflow menu (⋯) always accessible on mobile and contains Check for Update & Sync */}
              <div className="relative" ref={overflowRef}>
                <button
                  type="button"
                  onClick={() => setOverflowOpen((o) => !o)}
                  aria-label="More actions"
                  aria-expanded={overflowOpen}
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl hover:bg-[var(--brand-soft)] shrink-0"
                >
                  <MoreVertical className="w-5 h-5" />
                </button>

                {overflowOpen && (
                  <div
                    className="absolute right-0 mt-1.5 w-64 rounded-2xl p-1.5 z-50 border"
                    style={{
                      backgroundColor: 'var(--surface-card)',
                      borderColor: 'var(--border-subtle)',
                      boxShadow: 'var(--shadow-elevated)',
                    }}
                    role="menu"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setOverflowOpen(false);
                        setScannerOpen(true);
                      }}
                      className="w-full min-h-[44px] flex items-center gap-2.5 px-3 rounded-xl text-sm font-medium hover:bg-[var(--brand-soft)] text-left"
                    >
                      <ScanLine className="w-4 h-4 shrink-0" />
                      <span>ID Scanner</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setOverflowOpen(false);
                        void checkForUpdateAndSync();
                      }}
                      disabled={isSyncing}
                      className="w-full min-h-[44px] flex items-center gap-2.5 px-3 rounded-xl text-sm font-medium hover:bg-[var(--brand-soft)] text-left"
                    >
                      <RefreshCw className={`w-4 h-4 shrink-0 ${isSyncing ? 'animate-spin' : ''}`} />
                      <span>{isSyncing ? 'Syncing...' : 'Check for Update & Sync'}</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setOverflowOpen(false);
                        void uploadAllLocalDataToCloud();
                      }}
                      disabled={isUploading}
                      className="w-full min-h-[44px] flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl text-sm font-medium hover:bg-[var(--brand-soft)] text-left"
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        {isUploading ? (
                          <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
                        ) : (
                          <CloudUpload className="w-4 h-4 shrink-0" />
                        )}
                        <span className="min-w-0">
                          <span className="block truncate">Upload All Local Data to Cloud</span>
                          <span className="block text-[11px] truncate tabular-data" style={{color: 'var(--text-muted)'}}>
                            {pendingOutboxCount} pending · Last: {lastCloudSyncLabel}
                          </span>
                        </span>
                      </span>
                    </button>

                    {undoStack.length > 0 && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setOverflowOpen(false);
                          performUndo();
                        }}
                        className="w-full min-h-[44px] flex items-center gap-2.5 px-3 rounded-xl text-sm font-medium hover:bg-[var(--brand-soft)] text-left"
                      >
                        <Undo2 className="w-4 h-4 shrink-0" />
                        <span className="truncate">Undo: {undoStack[0]?.label}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        cycleTheme();
                        setOverflowOpen(false);
                      }}
                      className="w-full min-h-[44px] flex items-center gap-2.5 px-3 rounded-xl text-sm font-medium hover:bg-[var(--brand-soft)] text-left"
                    >
                      {settings.theme === 'dark' ? (
                        <Sun className="w-4 h-4 shrink-0" />
                      ) : (
                        <Moon className="w-4 h-4 shrink-0" />
                      )}
                      <span>
                        Theme:{' '}
                        {settings.theme === 'blue-white'
                          ? 'Blue & White'
                          : settings.theme === 'light'
                            ? 'Light'
                            : 'Dark'}
                      </span>
                    </button>

                    {isAdmin && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setOverflowOpen(false);
                          navigate('settings');
                        }}
                        className="w-full min-h-[44px] flex items-center gap-2.5 px-3 rounded-xl text-sm font-medium hover:bg-[var(--brand-soft)] text-left"
                      >
                        <Settings className="w-4 h-4 shrink-0" />
                        <span>Settings & Backup</span>
                      </button>
                    )}

                    <div className="my-1 border-t" style={{borderColor: 'var(--border-subtle)'}} />

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setOverflowOpen(false);
                        lockSession();
                      }}
                      className="w-full min-h-[44px] flex items-center gap-2.5 px-3 rounded-xl text-sm font-medium hover:bg-[var(--brand-soft)] text-left"
                    >
                      <Lock className="w-4 h-4 shrink-0" />
                      <span>Lock Workspace</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setOverflowOpen(false);
                        signOut();
                      }}
                      className="w-full min-h-[44px] flex items-center gap-2.5 px-3 rounded-xl text-sm font-medium hover:bg-[var(--brand-soft)] text-left"
                      style={{color: 'var(--status-danger-text)'}}
                    >
                      <LogOut className="w-4 h-4 shrink-0" />
                      <span>Sign Out</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </header>

        {/* Sub-header carrying full page/folder title and date */}
        <div className="no-print px-4 sm:px-6 lg:px-8 pt-5 pb-3 flex flex-col sm:flex-row sm:items-end sm:justify-between gap-2">
          <div className="min-w-0">
            <h1 className="fluid-title font-bold tracking-tight" style={{color: 'var(--text-primary)'}}>
              {pageTitle}
            </h1>
            <p className="text-xs mt-0.5 tabular-data" style={{color: 'var(--text-muted)'}}>
              {formatDateByMode(new Date(), settings.calendarDisplayMode)} · {autoSaveStatus}
            </p>
          </div>

          {updateCheck.status === 'update-ready' && (
            <button
              type="button"
              onClick={applyPendingUpdate}
              className="bb-btn-primary text-xs whitespace-nowrap self-start sm:self-auto"
            >
              New app version ready — Reload safely
            </button>
          )}
          {(updateCheck.status === 'error' || updateCheck.status === 'offline') && updateCheck.message && (
            <div className="flex items-center gap-2 self-start sm:self-auto flex-wrap">
              <span
                className="text-xs font-medium"
                style={{
                  color:
                    updateCheck.status === 'error'
                      ? 'var(--status-danger-text)'
                      : 'var(--status-warning-text)',
                }}
              >
                {updateCheck.message}
              </span>
              <button
                type="button"
                onClick={() => void checkForUpdateAndSync()}
                disabled={isSyncing}
                className="bb-btn-secondary text-xs px-2.5 py-1 min-h-[36px] whitespace-nowrap"
              >
                Retry
              </button>
            </div>
          )}
        </div>

        {/* Admin-only dismissible alert banner for new online applications (zero PII) */}
        {isAdmin && enrollmentAlert && (
          <div className="no-print px-4 sm:px-6 lg:px-8 pt-2">
            <div
              className="rounded-2xl border px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2"
              style={{
                backgroundColor: 'var(--status-warning-bg)',
                borderColor: 'var(--status-warning-border)',
                color: 'var(--status-warning-text)',
              }}
              role="status"
            >
              <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold min-w-0">
                <Bell className="w-4 h-4 shrink-0" />
                <span className="truncate">
                  {enrollmentAlert.addedCount === 1
                    ? `1 new online application awaiting review${enrollmentAlert.latestCode ? ` (${enrollmentAlert.latestCode})` : ''}`
                    : `${enrollmentAlert.addedCount} new online applications awaiting review`}
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    dismissEnrollmentAlert();
                    navigateAndScrollTo({
                      route: 'students',
                      tab: 'pending-approvals',
                      disclosureIds: ['nav-enroll'],
                    });
                  }}
                  className="min-h-[36px] px-3 rounded-xl text-xs font-bold text-white"
                  style={{backgroundColor: '#0B2545'}}
                >
                  Review
                </button>
                <button
                  type="button"
                  onClick={dismissEnrollmentAlert}
                  aria-label="Dismiss online enrollment alert"
                  className="min-h-[36px] min-w-[36px] rounded-xl inline-flex items-center justify-center hover:bg-black/10"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Main View Area */}
        <main className="flex-1 px-4 sm:px-6 lg:px-8 pb-24 sm:pb-12 pt-2 min-w-0 bb-view-enter">
          {children}
        </main>
      </div>

      {/* Offline ID QR Scanner Modal (never mounted in ?verify=1 public sandbox) */}
      {scannerOpen && (
        <QrScannerModal
          onClose={() => setScannerOpen(false)}
          onVerified={(p) => showToast(`Verified: ${p.name} (${p.id})`)}
        />
      )}

      {/* Floating 6-second Undo toast */}
      {undoToast && (
        <div
          className="no-print fixed bottom-4 left-4 right-4 sm:left-auto sm:right-5 sm:max-w-sm z-40 rounded-2xl p-3.5 border flex items-center justify-between gap-3"
          style={{
            backgroundColor: 'var(--surface-card)',
            borderColor: 'var(--border-strong)',
            boxShadow: 'var(--shadow-elevated)',
          }}
          role="status"
        >
          <span className="text-sm truncate">{undoToast.label}</span>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={performUndo}
              className="min-h-[44px] px-3 rounded-xl text-xs font-bold"
              style={{
                backgroundColor: 'var(--brand-soft)',
                color: 'var(--brand-primary)',
              }}
            >
              Undo
            </button>
            <button
              type="button"
              onClick={dismissUndoToast}
              aria-label="Dismiss undo notice"
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl hover:bg-[var(--brand-soft)]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* General status toast */}
      {toastMessage && !undoToast && (
        <div
          className="no-print fixed bottom-4 left-1/2 -translate-x-1/2 z-40 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-medium max-w-[92vw] text-center border"
          style={{
            backgroundColor: 'var(--brand-primary)',
            color: 'var(--text-on-brand)',
            borderColor: 'var(--brand-accent)',
            boxShadow: 'var(--shadow-elevated)',
          }}
          role="status"
        >
          {toastMessage}
        </div>
      )}
    </div>
  );
};
