import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  ArrowLeft,
  BarChart3,
  Bell,
  BookOpen,
  BookOpenCheck,
  Building2,
  CalendarClock,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  CloudUpload,
  CreditCard,
  Crown,
  Database,
  Eye,
  EyeOff,
  FileDown,
  FolderOpen,
  GraduationCap,
  Headphones,
  IdCard,
  KeyRound,
  Languages,
  LayoutDashboard,
  Link2,
  Loader2,
  Lock,
  LogOut,
  Menu,
  MessageSquare,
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
  Shield,
  ShieldCheck,
  Stamp,
  Wallet,
  Sun,
  Trash2,
  Undo2,
  Unlock,
  UserPlus,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import {useSchool} from '../context/SchoolContext';
import {RelaxPlayerDock, useRelaxPlayer} from '../context/RelaxPlayerContext';
import type {RouteId, ThemeMode} from '../types/school';
import {resolvePublicSiteOrigin} from '../utils/campusPhoto';
import {OPEN_ASSISTANT_EVENT} from '../utils/assistantContext';
import {formatDateByMode, formatShortTime} from '../utils/ethiopianDate';
import {buildClassFolderHierarchy} from '../utils/folderHierarchy';
import {getEffectiveSchoolLogo} from '../utils/schoolLogo';
import {useTelegramBackButton, useTelegramWebApp} from '../utils/telegramWebApp';
import {AdminChatSheet} from './AdminChatSheet';
import {ChangePasswordModal} from './ChangePasswordModal';
import {useMasterPrivacy} from './MasterPrivacyShield';
import {OfflineStatusBanner} from './OfflineStatusBanner';
import {PWAInstallBanner} from './PWAInstallBanner';
import {PWAInstallButton} from './PWAInstallButton';
import {QrScannerModal} from './QrScannerModal';
import {deduplicateOutboxItems, SelectiveUploadSheet} from './SelectiveUploadSheet';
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
  finance: 'Fee & Receipt Ledger',
  print: 'Print Center',
  database: 'Database & Archives',
  'recycle-bin': 'Recycle Bin',
  settings: 'Settings',
  sovereign: 'Sovereign Command',
  relax: 'Relax',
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
    isMasterAdmin,
    toggleMasterStealth,
    setImpersonatingRole,
    canEnrollStudents,
    isHomeroomTeacher,
    isSubjectOnlyTeacher,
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
    updateSettings,
    lockSession,
    pendingEnrollmentCount,
    enrollmentAlert,
    dismissEnrollmentAlert,
    signOut,
    signOutAndWipeDevice,
    isSyncing,
    isUploading,
    isAutoSyncRunning,
    updateCheck,
    uploadSelectedOutboxItems,
    discardOutboxItems,
    clearSyncOutbox,
    setOutboxItemsAutoSyncPaused,
    cloudSyncStatusLine,
    pendingSyncCount,
    triggerSync,
    checkForUpdateAndSync,
    applyPendingUpdate,
    toastMessage,
    showToast,
    autoLogoutWarningSeconds,
    staySignedIn,
  } = useSchool();
  const masterPrivacy = useMasterPrivacy();

  const dedupedOutbox = useMemo(
    () => deduplicateOutboxItems(snapshot.syncOutbox || []),
    [snapshot.syncOutbox],
  );
  const pendingOutboxCount = dedupedOutbox.length;
  const folderHierarchy = useMemo(
    () => buildClassFolderHierarchy(visibleFolders),
    [visibleFolders],
  );
  const lastCloudSyncIso = settings.cloudSync.lastCloudSyncAt || settings.cloudSync.lastSyncedAt;
  const lastCloudSyncLabel = lastCloudSyncIso ? formatShortTime(lastCloudSyncIso) : 'Never synced';
  const uiLang = settings.uiLanguage || 'en';

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [overflowOpen, setOverflowOpen] = useState(false);
  const [wipeConfirmOpen, setWipeConfirmOpen] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [changePasswordOpen, setChangePasswordOpen] = useState(false);
  const [uploadSheetOpen, setUploadSheetOpen] = useState(false);
  const [adminChatOpen, setAdminChatOpen] = useState(false);
  const [expandedGrade, setExpandedGrade] = useState<number | null>(null);
  const [expandedStream, setExpandedStream] = useState<string | null>(null);

  useEffect(() => {
    if (!isAdmin) {
      setAdminChatOpen(false);
      return;
    }
    const handleOpenAssistant = () => setAdminChatOpen(true);
    window.addEventListener(OPEN_ASSISTANT_EVENT, handleOpenAssistant);
    return () => window.removeEventListener(OPEN_ASSISTANT_EVENT, handleOpenAssistant);
  }, [isAdmin]);

  const copyShareableLink = async (
    kind: 'enroll' | 'verify' | 'guide' | 'about',
    share = false,
  ) => {
    const base = resolvePublicSiteOrigin(settings.publicSiteUrl);
    if (!base) {
      showToast('Site link unavailable.');
      return;
    }
    const pathMap = {
      enroll: '/?enroll=1',
      verify: '/?verify=1',
      guide: '/?guide=1',
      about: '/?about=1',
    };
    const labelMap = {
      enroll: 'Online Enrollment',
      verify: 'ID Verify',
      guide: 'Registration Guide',
      about: 'About School',
    };
    const url = `${base}${pathMap[kind]}`;
    if (share && typeof navigator !== 'undefined' && navigator.share) {
      try {
        await navigator.share({title: `${labelMap[kind]} — Biftu Bari Secondary School`, url});
        return;
      } catch {
        // user canceled or share unsupported — fall back to copy
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      showToast(`${labelMap[kind]} link copied!`);
    } catch {
      showToast(url);
    }
  };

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

  const {isTelegramMiniApp} = useTelegramWebApp();
  const hasInternalBack =
    scannerOpen ||
    changePasswordOpen ||
    uploadSheetOpen ||
    overflowOpen ||
    mobileMenuOpen ||
    (activeRoute !== 'dashboard' && historyStack.length > 0);
  useTelegramBackButton(isTelegramMiniApp && hasInternalBack, () => {
    if (scannerOpen) setScannerOpen(false);
    else if (changePasswordOpen) setChangePasswordOpen(false);
    else if (uploadSheetOpen) setUploadSheetOpen(false);
    else if (overflowOpen) setOverflowOpen(false);
    else if (mobileMenuOpen) setMobileMenuOpen(false);
    else if (activeRoute !== 'dashboard' && historyStack.length > 0) goBack();
  });

  // Close overflow menu on outside click
  useEffect(() => {
    if (!overflowOpen) {
      setWipeConfirmOpen(false);
      return;
    }
    const onClick = (e: MouseEvent) => {
      if (overflowRef.current && !overflowRef.current.contains(e.target as Node)) {
        setOverflowOpen(false);
      }
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, [overflowOpen]);

  // Close overflow menu on route change or drawer open
  useEffect(() => {
    setOverflowOpen(false);
    setExpandedGrade(null);
    setExpandedStream(null);
  }, [activeRoute, activeFolderId, activeTab]);

  useEffect(() => {
    if (mobileMenuOpen) setOverflowOpen(false);
  }, [mobileMenuOpen]);

  // Reset sidebar disclosures when mobile drawer closes so accordions never remain stuck open
  const prevMobileMenuRef = useRef(false);
  useEffect(() => {
    if (prevMobileMenuRef.current && !mobileMenuOpen) {
      setDisclosureOpen('nav-folders', false);
      setDisclosureOpen('nav-enroll', false);
      setDisclosureOpen('nav-id', false);
      setDisclosureOpen('nav-id-studio', false);
      setDisclosureOpen('nav-academics', false);
      setExpandedGrade(null);
      setExpandedStream(null);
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
    const order: ThemeMode[] = isMasterAdmin
      ? ['sovereign-obsidian-gold', 'sovereign-cyber-matrix', 'blue-white', 'light', 'dark']
      : ['blue-white', 'light', 'dark'];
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

  const primaryNav: Array<{id: RouteId; label: string; icon: React.ReactNode; adminOnly?: boolean; hideForSubjectOnly?: boolean}> = [
    {id: 'dashboard', label: 'Dashboard', icon: <LayoutDashboard className="w-4 h-4" />},
    {id: 'students', label: 'Students', icon: <GraduationCap className="w-4 h-4" />, hideForSubjectOnly: true},
    {id: 'teachers', label: 'Teachers', icon: <Users className="w-4 h-4" />, adminOnly: true},
    {id: 'subjects', label: 'Subjects', icon: <BookOpen className="w-4 h-4" />, adminOnly: true},
  ];

  const academicNav: Array<{id: RouteId; label: string; icon: React.ReactNode; adminOnly?: boolean}> = [
    {id: 'attendance', label: 'Attendance', icon: <ClipboardCheck className="w-4 h-4" />},
    {id: 'marks', label: 'Marks & Grades', icon: <BookOpenCheck className="w-4 h-4" />},
    {id: 'timetable', label: isSubjectOnlyTeacher ? 'My Timetable' : 'Create Timetable', icon: <CalendarClock className="w-4 h-4" />},
    {id: 'analytics', label: 'Analytics', icon: <BarChart3 className="w-4 h-4" />, adminOnly: true},
  ];

  const officeNav: Array<{
    id: RouteId;
    label: string;
    icon: React.ReactNode;
    adminOnly?: boolean;
    homeroomAllowed?: boolean;
  }> = [
    {id: 'director', label: 'Director Office', icon: <Building2 className="w-4 h-4" />, adminOnly: true},
    {id: 'finance', label: 'Fee Ledger', icon: <Wallet className="w-4 h-4" />, adminOnly: true},
    {id: 'print', label: 'Print Center', icon: <Printer className="w-4 h-4" />, adminOnly: true, homeroomAllowed: true},
    {id: 'database', label: 'Database', icon: <Database className="w-4 h-4" />, adminOnly: true},
    {id: 'recycle-bin', label: 'Recycle Bin', icon: <Trash2 className="w-4 h-4" />, adminOnly: true},
    {id: 'settings', label: 'Settings', icon: <Settings className="w-4 h-4" />, adminOnly: true},
  ];

  const visiblePrimaryNav = primaryNav.filter(
    (item) => (!item.adminOnly || isAdmin) && (!item.hideForSubjectOnly || !isSubjectOnlyTeacher),
  );
  const visibleAcademicNav = academicNav.filter((item) => !item.adminOnly || isAdmin);
  const showSovereignNav = Boolean(
    (isMasterAdmin ||
      session.role === 'MASTER_ADMIN' ||
      session.username?.trim().toLowerCase() === 'harun_zaqx') &&
      !session.impersonatingRole,
  );
  const relaxPlayer = useRelaxPlayer();
  const filteredOfficeNav = officeNav.filter(
    (item) => !item.adminOnly || isAdmin || (Boolean(item.homeroomAllowed) && isHomeroomTeacher),
  );
  const visibleOfficeNav = [
    ...(showSovereignNav
      ? [
          {
            id: 'sovereign' as RouteId,
            label: 'Sovereign Throne',
            icon: <Crown className="w-4 h-4 text-amber-400" />,
            adminOnly: true,
          },
        ]
      : []),
    ...filteredOfficeNav.flatMap((item) =>
      item.id === 'settings' && showSovereignNav
        ? [
            {
              id: 'relax' as RouteId,
              label: 'Relax',
              icon: <Headphones className="w-4 h-4 text-amber-400" />,
              adminOnly: true,
            },
            item,
          ]
        : [item],
    ),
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
        {/* Zone 1: Pinned Two-Line Brand Header */}
        <div
          className="flex items-center gap-2.5 px-3 py-3 border-b shrink-0"
          style={{borderColor: 'var(--border-subtle)'}}
        >
          <img
            src={getEffectiveSchoolLogo(settings)}
            alt="Biftu Bari Crest"
            referrerPolicy="no-referrer"
            className="w-10 h-10 rounded-full object-cover bg-white shrink-0"
            style={{border: '2px solid #D99B26'}}
          />
          {!collapsed && (
            <div className="min-w-0 flex-1">
              <div
                className="text-sm font-extrabold leading-tight truncate"
                style={{color: '#0B2545'}}
              >
                Biftu Bari
              </div>
              <div
                className="text-xs font-medium leading-tight truncate"
                style={{color: 'var(--text-secondary)'}}
              >
                Secondary School
              </div>
              <div className="text-[11px] truncate tabular-data mt-0.5" style={{color: 'var(--text-muted)'}}>
                AY {settings.academicYear} • {settings.activeSemester}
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
          {visiblePrimaryNav.map((item) => {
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
              {!isSubjectOnlyTeacher && (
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
                  {folderHierarchy.map((gradeNode) => {
                    const gradeOpen = expandedGrade === gradeNode.grade;
                    return (
                      <div key={gradeNode.grade} className="space-y-0.5">
                        <button
                          type="button"
                          onClick={() => {
                            setExpandedGrade((prev) => (prev === gradeNode.grade ? null : gradeNode.grade));
                            setExpandedStream(null);
                          }}
                          className="w-full min-h-[44px] flex items-center justify-between gap-2 px-2 rounded-lg text-xs font-bold text-left hover:bg-[var(--brand-soft)]"
                          style={{color: 'var(--text-primary)'}}
                        >
                          <span className="flex items-center gap-1.5 min-w-0">
                            {gradeOpen ? (
                              <ChevronDown className="w-3.5 h-3.5 shrink-0" style={{color: '#0B2545'}} />
                            ) : (
                              <ChevronRight className="w-3.5 h-3.5 shrink-0" style={{color: 'var(--text-muted)'}} />
                            )}
                            <span className="truncate">{gradeNode.label}</span>
                          </span>
                        </button>
                        {gradeOpen && (
                          <div className="pl-3 space-y-0.5">
                            {gradeNode.streams && gradeNode.streams.length > 0
                              ? gradeNode.streams.map((streamNode) => {
                                  const sKey = `${gradeNode.grade}:${streamNode.stream}`;
                                  const streamOpen = expandedStream === sKey;
                                  return (
                                    <div key={sKey} className="space-y-0.5">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setExpandedStream((prev) => (prev === sKey ? null : sKey))
                                        }
                                        className="w-full min-h-[44px] flex items-center gap-1.5 px-2 rounded-lg text-xs font-semibold text-left hover:bg-[var(--brand-soft)]"
                                        style={{color: 'var(--text-secondary)'}}
                                      >
                                        {streamOpen ? (
                                          <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                                        ) : (
                                          <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                                        )}
                                        <span className="truncate">{streamNode.stream}</span>
                                      </button>
                                      {streamOpen && (
                                        <div className="pl-4 space-y-0.5">
                                          {streamNode.folders.map((folder) => {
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
                                                    ? {backgroundColor: 'var(--brand-soft)', color: '#0B2545'}
                                                    : {color: 'var(--text-secondary)'}
                                                }
                                              >
                                                <span className="truncate">Section {folder.section}</span>
                                              </button>
                                            );
                                          })}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })
                              : gradeNode.folders.map((folder) => {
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
                                          ? {backgroundColor: 'var(--brand-soft)', color: '#0B2545'}
                                          : {color: 'var(--text-secondary)'}
                                      }
                                    >
                                      <span className="truncate">Section {folder.section}</span>
                                    </button>
                                  );
                                })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </TreeDisclosure>
              )}

              {/* Hierarchical Enroll Group */}
              {(isAdmin || (canEnrollStudents && !isSubjectOnlyTeacher)) && (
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
              )}

              {/* Hierarchical ID Group with Nested ID Studio Sub-Tree */}
              {isAdmin && (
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
              )}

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
                  {visibleAcademicNav.map((item) => {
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
              {visibleOfficeNav.length > 0 && (
              <div
                className="pt-2 mt-2 border-t space-y-1"
                style={{borderColor: 'var(--border-subtle)'}}
              >
                {visibleOfficeNav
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
              )}
            </>
          ) : (
            <div className="space-y-1 pt-2 border-t" style={{borderColor: 'var(--border-subtle)'}}>
              {(isAdmin || (canEnrollStudents && !isSubjectOnlyTeacher)) && (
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
              )}
              {isAdmin && (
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
              )}
              {[...visibleAcademicNav, ...visibleOfficeNav].map(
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

        {/* Zone 3: Pinned Bottom Sync Card & Session Footer */}
        <div
          className="p-2.5 border-t space-y-2 shrink-0"
          style={{
            borderColor: 'var(--border-subtle)',
            backgroundColor: 'var(--surface-sidebar)',
          }}
        >
          {!collapsed ? (
            <>
              <div
                className="rounded-2xl border p-2.5 space-y-2"
                style={{
                  backgroundColor: 'var(--surface-elevated)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <div className="flex items-center justify-between gap-2 px-1 text-[11px]">
                  <span className="inline-flex items-center gap-1.5 font-semibold shrink-0" style={{color: isOnline ? 'var(--status-success-text)' : 'var(--status-warning-text)'}}>
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{backgroundColor: isOnline ? '#16A34A' : '#D97706'}}
                    />
                    {isOnline ? 'Online' : 'Offline'}
                  </span>
                  <span
                    className="truncate tabular-data tabular-nums font-medium"
                    style={{color: isAutoSyncRunning || isSyncing || isUploading ? '#0B2545' : 'var(--text-muted)'}}
                  >
                    {cloudSyncStatusLine}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void checkForUpdateAndSync()}
                  disabled={isSyncing}
                  className="w-full min-h-[44px] flex items-center gap-2.5 px-3 py-1.5 rounded-xl border text-left transition-colors hover:bg-[var(--brand-soft)] disabled:opacity-60"
                  style={{
                    backgroundColor: 'var(--surface-card)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <RefreshCw className={`w-4 h-4 shrink-0 ${isSyncing ? 'animate-spin' : ''}`} style={{color: '#0B2545'}} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs font-bold truncate">
                      {isSyncing ? 'Syncing...' : 'Check for Update & Sync'}
                    </span>
                    <span className="block text-[10px] truncate" style={{color: 'var(--text-muted)'}}>
                      Pull cloud updates &amp; app build
                    </span>
                  </span>
                </button>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      setUploadSheetOpen(true);
                    }}
                    disabled={isUploading}
                    className="w-full min-h-[44px] flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl text-left text-white transition-opacity hover:opacity-95 disabled:opacity-60"
                    style={{backgroundColor: '#0B2545'}}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      {isUploading ? (
                        <Loader2 className="w-4 h-4 shrink-0 animate-spin" style={{color: '#D99B26'}} />
                      ) : (
                        <CloudUpload className="w-4 h-4 shrink-0" style={{color: '#D99B26'}} />
                      )}
                      <span className="min-w-0">
                        <span className="block text-xs font-bold truncate">
                          {isUploading ? 'Uploading...' : 'Upload All Local Data to Cloud'}
                        </span>
                        <span className="block text-[10px] text-slate-200 truncate">
                          Review &amp; push selected edits
                        </span>
                      </span>
                    </span>
                    <span
                      className="px-1.5 py-0.5 rounded-full text-[10px] font-bold shrink-0 tabular-data"
                      style={{backgroundColor: '#D99B26', color: '#0B2545'}}
                    >
                      {pendingOutboxCount > 99 ? '99+' : pendingOutboxCount}
                    </span>
                  </button>
                )}
              </div>
              <div className="[@media(max-height:460px)]:hidden">
                <PWAInstallButton />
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
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => setUploadSheetOpen(true)}
                  disabled={isUploading}
                  title={`Upload All Local Data to Cloud (${pendingOutboxCount} pending · Last: ${lastCloudSyncLabel})`}
                  aria-label="Upload All Local Data to Cloud"
                  className="relative w-full min-h-[44px] flex items-center justify-center rounded-xl text-white"
                  style={{backgroundColor: '#0B2545'}}
                >
                  {isUploading ? (
                    <Loader2 className="w-4 h-4 animate-spin" style={{color: '#D99B26'}} />
                  ) : (
                    <CloudUpload className="w-4 h-4" style={{color: '#D99B26'}} />
                  )}
                  {pendingOutboxCount > 0 && !isUploading && (
                    <span
                      className="absolute top-1 right-1 min-w-[16px] h-4 px-1 rounded-full text-[10px] font-bold flex items-center justify-center tabular-data"
                      style={{backgroundColor: '#D99B26', color: '#0B2545'}}
                    >
                      {pendingOutboxCount > 99 ? '99+' : pendingOutboxCount}
                    </span>
                  )}
                </button>
              )}
            </div>
          )}

          <div className={`flex items-center gap-1 ${collapsed ? 'flex-col' : 'justify-between px-1'}`}>
            {!collapsed && (
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold truncate">{session.displayName}</div>
                <div className="text-[11px] truncate" style={{color: 'var(--text-muted)'}}>
                  {session.role} · {autoSaveStatus}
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
                className="font-bold text-sm sm:text-base truncate min-w-0 flex-1"
                style={{color: 'var(--brand-primary)'}}
              >
                <span className="sm:hidden">{ROUTE_TITLES[activeRoute]}</span>
                <span className="hidden sm:inline">{settings.schoolName}</span>
              </span>
            </div>

            {/* Right cluster — Sovereign Badge/Stealth + Admin Alerts Bell + Cloud Upload + ID Scanner + compact responsive controls */}
            <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
              {isMasterAdmin && !session.impersonatingRole && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      if (masterPrivacy.isCaptureAllowed) {
                        masterPrivacy.revokeCaptureImmediately();
                      } else {
                        masterPrivacy.openUnlockModal();
                      }
                    }}
                    title={
                      masterPrivacy.isCaptureAllowed
                        ? 'Temporary 1-min capture access active — tap to re-lock immediately'
                        : 'Screen privacy & screenshot lock active — tap to unlock for 60s with password'
                    }
                    aria-label={
                      masterPrivacy.isCaptureAllowed
                        ? `Capture Allowed for ${masterPrivacy.captureRemainingSec} seconds`
                        : 'Capture Locked'
                    }
                    className="min-h-[44px] px-2.5 rounded-xl border text-[11px] font-bold inline-flex items-center gap-1 shrink-0 tabular-data"
                    style={
                      masterPrivacy.isCaptureAllowed
                        ? {
                            backgroundColor: 'rgba(16, 185, 129, 0.18)',
                            borderColor: '#10B981',
                            color: '#A7F3D0',
                          }
                        : {
                            backgroundColor: 'rgba(217, 155, 38, 0.14)',
                            borderColor: 'rgba(217, 155, 38, 0.72)',
                            color: '#FDE68A',
                          }
                    }
                  >
                    {masterPrivacy.isCaptureAllowed ? (
                      <Unlock className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <Shield className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span className="hidden lg:inline">
                      {masterPrivacy.isCaptureAllowed
                        ? `Capture Allowed (00:${String(masterPrivacy.captureRemainingSec).padStart(2, '0')})`
                        : 'Capture Locked'}
                    </span>
                    <span className="lg:hidden">
                      {masterPrivacy.isCaptureAllowed
                        ? `00:${String(masterPrivacy.captureRemainingSec).padStart(2, '0')}`
                        : 'Locked'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={toggleMasterStealth}
                    title={
                      session.isAnonymousMaster !== false
                        ? 'Stealth ON (appearing as System Registry to standard Admins)'
                        : 'Stealth OFF (visible in standard Admin views)'
                    }
                    className="min-h-[44px] px-2.5 rounded-xl border text-[11px] font-bold inline-flex items-center gap-1 shrink-0"
                    style={{
                      backgroundColor: 'rgba(15, 23, 42, 0.55)',
                      borderColor: 'rgba(217, 155, 38, 0.6)',
                      color: '#FDE68A',
                    }}
                  >
                    {session.isAnonymousMaster !== false ? (
                      <EyeOff className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <Eye className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span className="hidden md:inline">Sovereign</span>
                  </button>
                </>
              )}
              {showSovereignNav && (
                <button
                  type="button"
                  onClick={() => {
                    navigate('relax', {tab: null});
                    if (relaxPlayer?.activeItem && !relaxPlayer.dockVisible) {
                      relaxPlayer.toggleDockVisible();
                    }
                  }}
                  title="Private Relax Music & World Radio Lounge (MASTER_ADMIN only)"
                  aria-label="Open Relax Lounge"
                  className="min-h-[44px] min-w-[44px] px-2 rounded-xl border text-[11px] font-bold inline-flex items-center justify-center gap-1 shrink-0"
                  style={{
                    backgroundColor: relaxPlayer?.isPlaying
                      ? 'rgba(16, 185, 129, 0.22)'
                      : 'rgba(11, 37, 69, 0.72)',
                    borderColor: relaxPlayer?.isPlaying ? '#10B981' : 'rgba(217, 155, 38, 0.6)',
                    color: relaxPlayer?.isPlaying ? '#A7F3D0' : '#FDE68A',
                  }}
                >
                  <Headphones
                    className={`w-4 h-4 shrink-0 ${relaxPlayer?.isPlaying ? 'animate-pulse' : ''}`}
                  />
                </button>
              )}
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

              {isAdmin && (
                <button
                  type="button"
                  onClick={() => setUploadSheetOpen(true)}
                  disabled={isUploading}
                  aria-label="Upload All Local Data to Cloud"
                  title={`Upload All Local Data to Cloud (${pendingOutboxCount} pending · Last: ${lastCloudSyncLabel})`}
                  className="relative min-h-[44px] min-w-[44px] xl:px-3 inline-flex items-center justify-center gap-1.5 rounded-xl text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
                  style={{
                    backgroundColor: 'var(--surface-elevated)',
                    borderColor: 'var(--border-subtle)',
                    color: '#0B2545',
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
                        backgroundColor: '#D99B26',
                        color: '#0B2545',
                      }}
                    >
                      {pendingOutboxCount > 99 ? '99+' : pendingOutboxCount}
                    </span>
                  )}
                </button>
              )}

              {!isSubjectOnlyTeacher && (
                <button
                  type="button"
                  onClick={() => setScannerOpen(true)}
                  aria-label="Open ID Scanner"
                  title="ID Scanner"
                  className="hidden sm:inline-flex min-h-[44px] min-w-[44px] sm:px-3 items-center justify-center gap-1.5 rounded-xl text-xs font-semibold border transition-colors whitespace-nowrap shrink-0"
                  style={{
                    backgroundColor: 'var(--brand-soft)',
                    borderColor: 'var(--border-strong)',
                    color: 'var(--brand-primary)',
                  }}
                >
                  <ScanLine className="w-4 h-4 shrink-0" />
                  <span className="hidden sm:inline">ID Scanner</span>
                </button>
              )}

              {onOpenSearch && (
                <button
                  type="button"
                  onClick={onOpenSearch}
                  aria-label="Global search (Ctrl+K)"
                  title="Search (Ctrl+K)"
                  className="hidden sm:inline-flex min-h-[44px] min-w-[44px] md:px-3 items-center justify-center gap-1.5 rounded-xl text-xs font-medium hover:bg-[var(--brand-soft)] border md:border-[var(--border-subtle)] border-transparent shrink-0"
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

              {pendingSyncCount > 0 && !isOnline && (
                <span
                  role="status"
                  aria-live="polite"
                  title={`Offline • ${pendingSyncCount} change(s) saved locally`}
                  className="inline-flex items-center gap-1.5 text-[11px] sm:text-xs font-semibold px-2.5 py-1 rounded-full border whitespace-nowrap shrink-0 tabular-data"
                  style={{
                    backgroundColor: 'var(--status-warning-bg)',
                    color: 'var(--status-warning-text)',
                    borderColor: 'var(--status-warning-border)',
                  }}
                >
                  <WifiOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span className="hidden md:inline">
                    Offline • {pendingSyncCount} change(s) saved locally
                  </span>
                  <span className="md:hidden">Offline • {pendingSyncCount}</span>
                </span>
              )}

              {pendingSyncCount > 0 && isOnline && (
                <span
                  role="status"
                  aria-live="polite"
                  className="inline-flex items-center gap-1.5 text-[11px] sm:text-xs font-semibold pl-2.5 pr-1 py-0.5 rounded-full border whitespace-nowrap shrink-0 tabular-data"
                  style={{
                    backgroundColor: 'var(--brand-soft)',
                    color: 'var(--brand-primary)',
                    borderColor: 'var(--border-strong)',
                  }}
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 shrink-0 ${isSyncing || isUploading || isAutoSyncRunning ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  <span className="hidden sm:inline">
                    Syncing {pendingSyncCount} change(s)...
                  </span>
                  <span className="sm:hidden">{pendingSyncCount} pending</span>
                  <button
                    type="button"
                    disabled={isSyncing || isUploading || isAutoSyncRunning}
                    onClick={() => void triggerSync()}
                    className="min-h-[28px] px-2.5 rounded-full text-[11px] font-bold transition-opacity hover:opacity-90 disabled:opacity-60"
                    style={{
                      backgroundColor: 'var(--brand-primary)',
                      color: 'var(--text-on-brand)',
                    }}
                  >
                    Sync Now
                  </button>
                </span>
              )}

              {!isOnline && pendingSyncCount === 0 && (
                <span
                  role="status"
                  aria-live="polite"
                  title="Offline — Working from local device cache"
                  className="inline-flex items-center gap-1.5 text-[11px] sm:text-xs font-semibold px-2.5 py-1 rounded-full border whitespace-nowrap shrink-0"
                  style={{
                    backgroundColor: 'var(--status-warning-bg)',
                    color: 'var(--status-warning-text)',
                    borderColor: 'var(--status-warning-border)',
                  }}
                >
                  <WifiOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span className="hidden lg:inline">Offline — Working from local device cache</span>
                  <span className="lg:hidden">Offline</span>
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
                    className="absolute right-0 mt-1.5 w-72 max-w-[90vw] max-h-[80dvh] overflow-y-auto rounded-2xl p-1.5 z-50 border"
                    style={{
                      backgroundColor: 'var(--surface-card)',
                      borderColor: '#D99B26',
                      boxShadow: 'var(--shadow-elevated)',
                    }}
                    role="menu"
                  >
                    {/* Session Header */}
                    <div
                      className="rounded-xl px-3 py-2.5 mb-1.5 text-white flex items-center justify-between gap-2"
                      style={{backgroundColor: '#0B2545'}}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold truncate">{session.displayName}</div>
                        <div className="flex items-center gap-1.5 mt-0.5">
                          <span
                            className="px-1.5 py-0.5 rounded-full text-[10px] font-bold"
                            style={{backgroundColor: '#D99B26', color: '#0B2545'}}
                          >
                            {session.role}
                          </span>
                          <span className="inline-flex items-center gap-1 text-[10px] text-slate-200">
                            <span
                              className="w-2 h-2 rounded-full"
                              style={{backgroundColor: isOnline ? '#4ADE80' : '#FBBF24'}}
                            />
                            {isOnline ? 'Online' : 'Offline'}
                          </span>
                        </div>
                      </div>
                    </div>

                    {onOpenSearch && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setOverflowOpen(false);
                          onOpenSearch();
                        }}
                        className="w-full min-h-[44px] flex items-center gap-2.5 px-3 rounded-xl text-sm font-medium hover:bg-[var(--brand-soft)] text-left"
                      >
                        <Search className="w-4 h-4 shrink-0" style={{color: '#0B2545'}} />
                        <span>Quick Search</span>
                      </button>
                    )}

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        const nextLang = uiLang === 'en' ? 'om' : 'en';
                        updateSettings({uiLanguage: nextLang});
                        showToast(nextLang === 'om' ? 'Language set to Afaan Oromo (OM)' : 'Language set to English (EN)');
                        setOverflowOpen(false);
                      }}
                      className="w-full min-h-[44px] flex items-center justify-between gap-2 px-3 rounded-xl text-sm font-medium hover:bg-[var(--brand-soft)] text-left"
                    >
                      <span className="flex items-center gap-2.5">
                        <Languages className="w-4 h-4 shrink-0" style={{color: '#0B2545'}} />
                        <span>Language</span>
                      </span>
                      <span
                        className="px-2 py-0.5 rounded-full text-[11px] font-bold"
                        style={{backgroundColor: '#FEF3C7', color: '#92400E'}}
                      >
                        {uiLang === 'om' ? 'OM / EN' : uiLang === 'am' ? 'AM / EN' : 'EN / OM'}
                      </span>
                    </button>

                    {isAdmin && (
                      <>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setOverflowOpen(false);
                            dismissEnrollmentAlert();
                            navigateAndScrollTo({
                              route: 'students',
                              tab: 'pending-approvals',
                              disclosureIds: ['nav-enroll'],
                            });
                          }}
                          className="w-full min-h-[44px] flex items-center justify-between gap-2 px-3 rounded-xl text-sm font-medium hover:bg-[var(--brand-soft)] text-left"
                        >
                          <span className="flex items-center gap-2.5">
                            <ClipboardCheck className="w-4 h-4 shrink-0" style={{color: '#0B2545'}} />
                            <span>Pending Approvals</span>
                          </span>
                          {pendingEnrollmentCount > 0 && (
                            <span
                              className="px-1.5 py-0.5 rounded-full text-[10px] font-bold tabular-data"
                              style={{backgroundColor: '#B91C1C', color: '#FFFFFF'}}
                            >
                              {pendingEnrollmentCount}
                            </span>
                          )}
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setOverflowOpen(false);
                            navigateAndScrollTo({
                              route: 'students',
                              tab: 'pending-approvals',
                              disclosureIds: ['nav-enroll'],
                            });
                          }}
                          className="w-full min-h-[44px] flex items-center gap-2.5 px-3 rounded-xl text-sm font-medium hover:bg-[var(--brand-soft)] text-left"
                        >
                          <UserPlus className="w-4 h-4 shrink-0" style={{color: '#0B2545'}} />
                          <span>Online Enrolled</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setOverflowOpen(false);
                            setAdminChatOpen(true);
                          }}
                          className="w-full min-h-[44px] flex items-center gap-2.5 px-3 rounded-xl text-sm font-medium hover:bg-[var(--brand-soft)] text-left"
                        >
                          <MessageSquare className="w-4 h-4 shrink-0" style={{color: '#D99B26'}} />
                          <span className="flex flex-col leading-tight">
                            <span>Assistant</span>
                            <span className="text-[10px] font-normal" style={{color: 'var(--text-muted)'}}>
                              Admin Work Partner
                            </span>
                          </span>
                        </button>
                      </>
                    )}

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setOverflowOpen(false);
                        void copyShareableLink('enroll');
                      }}
                      className="w-full min-h-[44px] flex items-center gap-2.5 px-3 rounded-xl text-sm font-medium hover:bg-[var(--brand-soft)] text-left"
                    >
                      <Link2 className="w-4 h-4 shrink-0" style={{color: '#0B2545'}} />
                      <span>Copy Online Enrollment Link</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setOverflowOpen(false);
                        void copyShareableLink('verify');
                      }}
                      className="w-full min-h-[44px] flex items-center gap-2.5 px-3 rounded-xl text-sm font-medium hover:bg-[var(--brand-soft)] text-left"
                    >
                      <ShieldCheck className="w-4 h-4 shrink-0" style={{color: '#0B2545'}} />
                      <span>Copy ID Verify Link</span>
                    </button>

                    {isAdmin && (
                      <>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setOverflowOpen(false);
                            void copyShareableLink('guide', true);
                          }}
                          className="w-full min-h-[44px] flex items-center gap-2.5 px-3 rounded-xl text-sm font-medium hover:bg-[var(--brand-soft)] text-left"
                        >
                          <Link2 className="w-4 h-4 shrink-0" style={{color: '#0B2545'}} />
                          <span>Share Registration Guide (?guide=1)</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setOverflowOpen(false);
                            void copyShareableLink('about', true);
                          }}
                          className="w-full min-h-[44px] flex items-center gap-2.5 px-3 rounded-xl text-sm font-medium hover:bg-[var(--brand-soft)] text-left"
                        >
                          <Link2 className="w-4 h-4 shrink-0" style={{color: '#0B2545'}} />
                          <span>Share About School (?about=1)</span>
                        </button>
                      </>
                    )}

                    {!isSubjectOnlyTeacher && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setOverflowOpen(false);
                          setScannerOpen(true);
                        }}
                        className="w-full min-h-[44px] flex items-center gap-2.5 px-3 rounded-xl text-sm font-medium hover:bg-[var(--brand-soft)] text-left"
                      >
                        <ScanLine className="w-4 h-4 shrink-0" style={{color: '#0B2545'}} />
                        <span>ID Scanner</span>
                      </button>
                    )}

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
                      <RefreshCw className={`w-4 h-4 shrink-0 ${isSyncing ? 'animate-spin' : ''}`} style={{color: '#0B2545'}} />
                      <span>{isSyncing ? 'Syncing...' : 'Check for Update & Sync'}</span>
                    </button>

                    {isAdmin && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setOverflowOpen(false);
                          setUploadSheetOpen(true);
                        }}
                        disabled={isUploading}
                        className="w-full min-h-[44px] flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl text-sm font-medium hover:bg-[var(--brand-soft)] text-left"
                      >
                        <span className="flex items-center gap-2.5 min-w-0">
                          {isUploading ? (
                            <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
                          ) : (
                            <CloudUpload className="w-4 h-4 shrink-0" style={{color: '#0B2545'}} />
                          )}
                          <span className="min-w-0">
                            <span className="block truncate">Upload All Local Data to Cloud</span>
                            <span className="block text-[11px] truncate tabular-data" style={{color: 'var(--text-muted)'}}>
                              {pendingOutboxCount} pending · Last: {lastCloudSyncLabel}
                            </span>
                          </span>
                        </span>
                      </button>
                    )}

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
                        {settings.theme === 'sovereign-obsidian-gold'
                          ? 'Obsidian Gold'
                          : settings.theme === 'sovereign-cyber-matrix'
                            ? 'Cyber Matrix'
                            : settings.theme === 'blue-white'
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
                        <span>Settings &amp; Backup</span>
                      </button>
                    )}

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setOverflowOpen(false);
                        setChangePasswordOpen(true);
                      }}
                      className="w-full min-h-[44px] flex items-center gap-2.5 px-3 rounded-xl text-sm font-medium hover:bg-[var(--brand-soft)] text-left"
                    >
                      <KeyRound className="w-4 h-4 shrink-0" />
                      <span>Change Password</span>
                    </button>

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

                    {!wipeConfirmOpen ? (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => setWipeConfirmOpen(true)}
                        className="w-full min-h-[44px] flex items-start gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold hover:bg-[var(--status-danger-bg)] text-left leading-snug"
                        style={{color: 'var(--status-danger-text)'}}
                      >
                        <Trash2 className="w-4 h-4 shrink-0 mt-0.5" />
                        <span>Sign Out &amp; Wipe Local Device Cache (Shared PC)</span>
                      </button>
                    ) : (
                      <div
                        className="mx-1 mt-1 p-2.5 rounded-xl border space-y-2"
                        style={{
                          backgroundColor: 'var(--status-danger-bg)',
                          borderColor: 'var(--status-danger-border)',
                        }}
                      >
                        <p
                          className="text-[11px] font-semibold leading-snug"
                          style={{color: 'var(--status-danger-text)'}}
                        >
                          Clear all cached student records, keys, and tokens from this PC?
                        </p>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setWipeConfirmOpen(false);
                              setOverflowOpen(false);
                              void signOutAndWipeDevice();
                            }}
                            className="flex-1 min-h-[36px] px-2.5 rounded-lg text-[11px] font-bold text-white bg-red-600 hover:bg-red-700"
                          >
                            Wipe &amp; Sign Out
                          </button>
                          <button
                            type="button"
                            onClick={() => setWipeConfirmOpen(false)}
                            className="min-h-[36px] px-2.5 rounded-lg text-[11px] font-semibold border"
                            style={{
                              borderColor: 'var(--border-subtle)',
                              color: 'var(--text-primary)',
                            }}
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        </header>

        <OfflineStatusBanner />

        <PWAInstallBanner />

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

      {/* Selective Cloud Upload Preview Sheet (Admin only) */}
      {isAdmin && (
        <SelectiveUploadSheet
          open={uploadSheetOpen}
          outbox={snapshot.syncOutbox || []}
          isUploading={isUploading}
          onClose={() => setUploadSheetOpen(false)}
          onUploadSelected={(keys, onItemProgress) =>
            uploadSelectedOutboxItems(keys, onItemProgress)
          }
          onDiscardExcluded={async (keys) => {
            await discardOutboxItems(keys);
          }}
          onClearQueue={clearSyncOutbox}
          onSetAutoSyncPaused={async (keys, paused) => {
            await setOutboxItemsAutoSyncPaused(keys, paused);
          }}
        />
      )}

      {/* Assistant (Admin Work Partner) Chat Sheet (Admin only) */}
      {isAdmin && (
        <AdminChatSheet open={adminChatOpen} onClose={() => setAdminChatOpen(false)} />
      )}

      {/* Self-service Change Password Modal (Admin & Teacher) */}
      {changePasswordOpen && (
        <ChangePasswordModal onClose={() => setChangePasswordOpen(false)} />
      )}

      {/* Floating Sovereign Role Impersonation Return Pill */}
      {isMasterAdmin && session.impersonatingRole && (
        <div className="no-print fixed bottom-4 left-1/2 -translate-x-1/2 z-50">
          <button
            type="button"
            onClick={() => {
              setImpersonatingRole(null);
              showToast('Returned to Sovereign Command Center');
            }}
            className="min-h-[44px] px-4 rounded-full text-xs font-bold shadow-2xl border inline-flex items-center gap-2 whitespace-nowrap"
            style={{
              background: 'linear-gradient(90deg, #6E1419 0%, #064E3B 100%)',
              borderColor: '#D99B26',
              color: '#FEF3C7',
            }}
          >
            <Crown className="w-4 h-4 text-amber-300 shrink-0" />
            <span>Previewing {session.impersonatingRole} • Return to Sovereign Throne</span>
          </button>
        </div>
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

      {/* Active Auto-Logout 15-second countdown warning */}
      {autoLogoutWarningSeconds !== null && (
        <button
          type="button"
          onClick={staySignedIn}
          className="no-print fixed bottom-4 left-1/2 -translate-x-1/2 z-50 px-4 py-3 rounded-xl text-xs sm:text-sm font-semibold max-w-[92vw] text-center border cursor-pointer"
          style={{
            backgroundColor: 'var(--status-warning-bg, #FEF3C7)',
            color: 'var(--status-warning-text, #92400E)',
            borderColor: 'var(--status-warning-border, #F59E0B)',
            boxShadow: 'var(--shadow-elevated)',
          }}
          role="alert"
        >
          Auto-logout in {autoLogoutWarningSeconds}s due to inactivity — Tap to stay signed in
        </button>
      )}

      {/* General status toast */}
      {toastMessage && !undoToast && autoLogoutWarningSeconds === null && (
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
      {/* Private MASTER_ADMIN Relax Full-Track & 24/7 Radio Player Dock */}
      {showSovereignNav && <RelaxPlayerDock />}
    </div>
  );
};
