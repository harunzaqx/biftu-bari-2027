import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  Activity,
  Award,
  BarChart3,
  BookOpenCheck,
  CalendarClock,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Cloud,
  Crown,
  Database,
  GraduationCap,
  History,
  Lock,
  Megaphone,
  Monitor,
  QrCode,
  RefreshCw,
  Send,
  Shield,
  ShieldCheck,
  Sparkles,
  Terminal,
  Unlock,
  UserPlus,
  Users,
} from 'lucide-react';
import {useSchool} from '../context/SchoolContext';
import {useMasterPrivacy} from './MasterPrivacyShield';
import {SCHOOL_CAMPUS_URL} from '../data/defaults';
import type {WelcomeLang} from './WelcomeBanner';
import {
  formatDualDateWithWeekday,
  gcToEc,
  getEthiopianHolidaysForEcYear,
  todayISO,
} from '../utils/ethiopianDate';
import {getEffectiveSchoolLogo} from '../utils/schoolLogo';

function resolveMasterGreetingName(
  displayName?: string | null,
  username?: string | null,
): string {
  const cleanDisplay = (displayName || '').trim();
  if (cleanDisplay && !/^system$/i.test(cleanDisplay)) {
    return cleanDisplay;
  }
  const cleanUser = (username || '').trim();
  if (cleanUser && !/^system$/i.test(cleanUser)) {
    return cleanUser;
  }
  return 'Harun_ZaqX';
}

function getTimeOfDayGreetingOnly(): {word: string; clockText: string} {
  const now = new Date();
  let hour = now.getHours();
  let clockText = '';
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Africa/Addis_Ababa',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).formatToParts(now);
    const h24 = Number(
      new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Africa/Addis_Ababa',
        hour: '2-digit',
        hour12: false,
      }).format(now),
    );
    if (Number.isFinite(h24)) hour = h24;
    clockText = parts.map((p) => p.value).join('');
  } catch {
    clockText = now.toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'});
  }
  if (hour >= 5 && hour < 12) return {word: 'Good morning', clockText};
  if (hour >= 12 && hour < 18) return {word: 'Good afternoon', clockText};
  return {word: 'Good evening', clockText};
}

const GREETING_LANG_LS_KEY = 'bb_greeting_lang';

type GreetingLang = 'EN' | 'OM';

function getAddisAbabaGreeting(lang: GreetingLang, displayName?: string | null): {
  salutation: string;
  timeLabel: string;
  clockText: string;
} {
  const now = new Date();
  let hour = now.getHours();
  let clockText = '';
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Africa/Addis_Ababa',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).formatToParts(now);
    const h24 = Number(
      new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Africa/Addis_Ababa',
        hour: '2-digit',
        hour12: false,
      }).format(now),
    );
    if (Number.isFinite(h24)) hour = h24;
    clockText = parts.map((p) => p.value).join('');
  } catch {
    clockText = now.toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'});
  }

  const nameSuffix = displayName?.trim() ? `, ${displayName.trim().split(' ')[0]}` : '';
  if (hour >= 5 && hour < 12) {
    return {
      salutation:
        lang === 'OM' ? `Akkam bultan${nameSuffix}` : `Good morning${nameSuffix}`,
      timeLabel: lang === 'OM' ? 'Ganama • Kore' : 'Morning • Kore EAT',
      clockText,
    };
  }
  if (hour >= 12 && hour < 18) {
    return {
      salutation:
        lang === 'OM' ? `Akkam ooltan${nameSuffix}` : `Good afternoon${nameSuffix}`,
      timeLabel: lang === 'OM' ? 'Waaree booda • Kore' : 'Afternoon • Kore EAT',
      clockText,
    };
  }
  return {
    salutation:
      lang === 'OM' ? `Akkam galgaltan${nameSuffix}` : `Good evening${nameSuffix}`,
    timeLabel: lang === 'OM' ? 'Galgala • Kore' : 'Evening • Kore EAT',
    clockText,
  };
}

function getTeacherWelcomeHeading(lang: WelcomeLang, name: string): string {
  if (lang === 'om') return `Baga Nagaan Deebitan, ${name}`;
  if (lang === 'am') return `እንኳን በደህና ተመለሱ፣ ${name}`;
  return `Welcome back, ${name}`;
}

/**
 * Strictly personal Welcome hero for Teacher and Homeroom Teacher accounts.
 * Never reads, computes, or renders whole-school counts, faculty totals,
 * active ID card totals, or school-wide averages.
 */
const TeacherWelcomeHero: React.FC = () => {
  const {
    settings,
    snapshot,
    session,
    isHomeroomTeacher,
    isSubjectOnlyTeacher,
    isSyncing,
    checkForUpdateAndSync,
    navigateAndScrollTo,
  } = useSchool();

  const [heroLang, setHeroLang] = useState<WelcomeLang>(() => settings.uiLanguage || 'en');

  useEffect(() => {
    setHeroLang(settings.uiLanguage || 'en');
  }, [settings.uiLanguage]);

  const effectiveLogo = getEffectiveSchoolLogo(settings);
  const dualDate = useMemo(() => formatDualDateWithWeekday(new Date()), []);

  const currentTeacher = useMemo(() => {
    if (session.role !== 'Teacher' || !session.teacherId) return null;
    return (
      snapshot.teachers.find((t) => t.id === session.teacherId && !t.deletedAt) || null
    );
  }, [session.role, session.teacherId, snapshot.teachers]);

  const teacherName = useMemo(() => {
    const raw = (currentTeacher?.fullName || session.displayName || 'Teacher').trim();
    return raw || 'Teacher';
  }, [currentTeacher?.fullName, session.displayName]);

  const homeroomSectionLabel = useMemo(() => {
    if (!isHomeroomTeacher || !currentTeacher?.homeroomFolderId) return '';
    const folder = snapshot.classFolders.find((f) => f.id === currentTeacher.homeroomFolderId);
    if (!folder) return '';
    return folder.label?.trim() || `Grade ${folder.grade} — Section ${folder.section}`;
  }, [isHomeroomTeacher, currentTeacher?.homeroomFolderId, snapshot.classFolders]);

  const roleBadgeLabel = isHomeroomTeacher
    ? homeroomSectionLabel
      ? `Homeroom Teacher • ${homeroomSectionLabel}`
      : 'Homeroom Teacher'
    : 'Subject Teacher';

  const showMyTimetable = isSubjectOnlyTeacher || session.impersonatingRole === 'Teacher';
  const ethiopicFont =
    heroLang === 'am' ? "'Noto Sans Ethiopic', 'Inter', system-ui, sans-serif" : undefined;

  return (
    <section
      aria-label="Personal welcome banner"
      className="relative rounded-2xl overflow-hidden border shadow-md select-none"
      style={{
        borderColor: 'rgba(217, 155, 38, 0.55)',
        background: 'linear-gradient(135deg, #0B2545 0%, #0F315B 62%, #163F73 100%)',
        color: '#FFFFFF',
      }}
    >
      {/* Top gold institutional trim */}
      <div
        aria-hidden="true"
        className="h-[3px] w-full"
        style={{
          background: 'linear-gradient(90deg, #D99B26 0%, #FDE68A 50%, #D99B26 100%)',
        }}
      />

      {/* Top metadata bar: compact school name, language pill, sync button */}
      <div className="px-4 sm:px-6 pt-3 pb-2 flex flex-wrap items-center justify-between gap-2 border-b border-white/15">
        <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#FDE68A] truncate">
          {settings.schoolName || 'Biftu Bari Secondary School'}
        </span>

        <div className="flex items-center gap-1.5 shrink-0">
          <div
            role="group"
            aria-label="Greeting language"
            className="inline-flex items-center rounded-lg border border-white/25 bg-white/10 p-0.5"
          >
            {(['en', 'om', 'am'] as const).map((code) => {
              const active = heroLang === code;
              return (
                <button
                  key={code}
                  type="button"
                  onClick={() => setHeroLang(code)}
                  aria-pressed={active}
                  className={`min-h-[32px] px-2 rounded-md text-[11px] font-bold tracking-wide transition-colors ${
                    active
                      ? 'bg-[#D99B26] text-[#0B2545]'
                      : 'text-white/85 hover:text-white hover:bg-white/10'
                  }`}
                >
                  {code.toUpperCase()}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => checkForUpdateAndSync()}
            disabled={isSyncing}
            className="min-h-[36px] px-3 rounded-lg bg-white text-[#0B2545] hover:bg-blue-50 text-xs font-bold inline-flex items-center gap-1.5 transition-transform active:scale-[0.98]"
          >
            <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${isSyncing ? 'animate-spin' : ''}`} />
            <span className="hidden xs:inline">{isSyncing ? 'Syncing...' : 'Sync'}</span>
          </button>
        </div>
      </div>

      {/* Personal Welcome Body */}
      <div className="px-4 sm:px-6 py-4 sm:py-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start sm:items-center gap-3.5 min-w-0">
          <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-full p-[2.5px] bg-[#D99B26] shrink-0 shadow-md">
            <img
              src={effectiveLogo}
              alt="Biftu Bari Secondary School Crest"
              className="w-full h-full rounded-full object-cover bg-white"
            />
          </div>

          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold tracking-wide border"
                style={{
                  backgroundColor: 'rgba(217, 155, 38, 0.16)',
                  borderColor: 'rgba(217, 155, 38, 0.65)',
                  color: '#FDE68A',
                }}
              >
                {roleBadgeLabel}
              </span>
            </div>

            <h2
              className="text-lg sm:text-2xl font-bold tracking-tight text-white break-words leading-snug"
              style={{fontFamily: ethiopicFont}}
            >
              {getTeacherWelcomeHeading(heroLang, teacherName)}
            </h2>

            <p className="inline-flex items-center gap-1.5 text-xs sm:text-sm text-blue-100/90 tabular-data break-words">
              <CalendarDays className="w-3.5 h-3.5 shrink-0 text-[#FDE68A]" aria-hidden="true" />
              <span>{dualDate.dualDate}</span>
            </p>
          </div>
        </div>

        {/* Scoped quick-jump buttons strictly for this teacher's workflow */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => navigateAndScrollTo({route: 'attendance'})}
            className="min-h-[44px] px-3.5 rounded-xl bg-[#D99B26] hover:bg-[#c58a1c] text-[#0B2545] text-xs font-bold inline-flex items-center gap-1.5 shadow-sm transition-transform active:scale-[0.985]"
          >
            <ClipboardCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Record Attendance</span>
          </button>

          <button
            type="button"
            onClick={() => navigateAndScrollTo({route: 'marks'})}
            className="min-h-[44px] px-3.5 rounded-xl bg-white/15 hover:bg-white/25 border border-white/25 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-transform active:scale-[0.985]"
          >
            <BookOpenCheck className="w-4 h-4 shrink-0 text-[#FDE68A]" aria-hidden="true" />
            <span>Enter Marks &amp; Ranks</span>
          </button>

          {showMyTimetable && (
            <button
              type="button"
              onClick={() => navigateAndScrollTo({route: 'timetable'})}
              className="min-h-[44px] px-3.5 rounded-xl bg-white/12 hover:bg-white/20 border border-[#D99B26]/55 text-[#FDE68A] text-xs font-semibold inline-flex items-center gap-1.5 transition-transform active:scale-[0.985]"
            >
              <CalendarClock className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>My Timetable</span>
            </button>
          )}
        </div>
      </div>
    </section>
  );
};

/**
 * Full 6-slide institutional operational carousel.
 * Mounted exclusively for Admin and MASTER_ADMIN dashboards (never when previewing
 * or signed in as Teacher, Homeroom Teacher, or Student).
 */
const AdminHeroCarousel: React.FC = () => {
  const {
    settings,
    snapshot,
    session,
    visibleStudents,
    visibleFolders,
    isSyncing,
    checkForUpdateAndSync,
    navigateAndScrollTo,
  } = useSchool();

  const [activeSlide, setActiveSlide] = useState(0);
  const [isPaused, setIsPaused] = useState(false);
  const [lang, setLang] = useState<GreetingLang>(() => {
    try {
      const saved = localStorage.getItem(GREETING_LANG_LS_KEY);
      return saved === 'OM' ? 'OM' : 'EN';
    } catch {
      return 'EN';
    }
  });
  const [reducedMotion, setReducedMotion] = useState(false);
  const swipeStartXRef = useRef<number | null>(null);

  const SLIDE_COUNT = 6;

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReducedMotion(mq.matches);
    const handler = (ev: MediaQueryListEvent) => setReducedMotion(ev.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);

  useEffect(() => {
    if (isPaused || reducedMotion) return;
    const timer = window.setInterval(() => {
      setActiveSlide((prev) => (prev + 1) % SLIDE_COUNT);
    }, 6000);
    return () => window.clearInterval(timer);
  }, [isPaused, reducedMotion]);

  const toggleLanguage = useCallback(() => {
    setLang((prev) => {
      const next: GreetingLang = prev === 'EN' ? 'OM' : 'EN';
      try {
        localStorage.setItem(GREETING_LANG_LS_KEY, next);
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  const nextSlide = useCallback(() => {
    setActiveSlide((prev) => (prev + 1) % SLIDE_COUNT);
  }, []);

  const prevSlide = useCallback(() => {
    setActiveSlide((prev) => (prev - 1 + SLIDE_COUNT) % SLIDE_COUNT);
  }, []);

  const effectiveLogo = getEffectiveSchoolLogo(settings);
  const safeGreetingName =
    session.role === 'MASTER_ADMIN' || session.username?.trim().toLowerCase() === 'harun_zaqx'
      ? resolveMasterGreetingName(session.displayName, session.username)
      : session.displayName && !/^system$/i.test(session.displayName.trim())
        ? session.displayName
        : session.username || 'Admin';
  const greeting = useMemo(
    () => getAddisAbabaGreeting(lang, safeGreetingName),
    [lang, safeGreetingName],
  );
  const dualDate = useMemo(() => formatDualDateWithWeekday(new Date()), []);

  const telemetry = useMemo(() => {
    const activeStudents = visibleStudents.filter((s) => s.registrationStatus === 'Active');
    const activeTeachers = snapshot.teachers.filter(
      (t) => !t.deletedAt && t.registrationStatus === 'Active',
    );
    const activeIds =
      activeStudents.filter((s) => s.cardStatus !== 'Revoked' && s.cardStatus !== 'Expired')
        .length +
      activeTeachers.filter((t) => t.cardStatus !== 'Revoked' && t.cardStatus !== 'Expired')
        .length;

    const today = todayISO();
    const todayAtt = snapshot.attendance.filter((a) => a.date === today);
    const presentToday = todayAtt.filter(
      (a) => a.status === 'Present' || a.status === 'Late',
    ).length;
    const attendancePct =
      todayAtt.length > 0 ? `${Math.round((presentToday / todayAtt.length) * 100)}%` : '—';

    const currentMarks = snapshot.marks.filter(
      (m) =>
        !m.deletedAt &&
        !m.absentSkip &&
        m.academicYear === settings.academicYear &&
        m.semester === settings.activeSemester,
    );
    const termAverage =
      currentMarks.length > 0
        ? `${(currentMarks.reduce((acc, m) => acc + m.total, 0) / currentMarks.length).toFixed(1)}%`
        : '—';

    const activeSubjects = snapshot.subjects.filter((s) => s.status !== 'archived');
    const activeSlots = snapshot.timetable.filter((t) => !t.deletedAt);
    const nextEvent = (snapshot.calendarEvents || [])
      .filter((ev) => ev.date >= today)
      .sort((a, b) => a.date.localeCompare(b.date))[0];
    const nextEventDays = nextEvent
      ? Math.max(
          0,
          Math.round(
            (new Date(`${nextEvent.date}T00:00:00`).getTime() -
              new Date(`${today}T00:00:00`).getTime()) /
              86400000,
          ),
        )
      : null;

    const todayEcYear = gcToEc(new Date()).year;
    const yearHolidays = [
      ...getEthiopianHolidaysForEcYear(todayEcYear, snapshot.calendarEvents),
      ...getEthiopianHolidaysForEcYear(todayEcYear + 1, snapshot.calendarEvents),
    ].sort((a, b) => a.isoDate.localeCompare(b.isoDate));
    const nextHoliday = yearHolidays.find((h) => h.isoDate >= today) || null;
    const nextHolidayDays = nextHoliday
      ? Math.max(
          0,
          Math.round(
            (new Date(`${nextHoliday.isoDate}T00:00:00`).getTime() -
              new Date(`${today}T00:00:00`).getTime()) /
              86400000,
          ),
        )
      : null;

    return {
      studentCount: activeStudents.length,
      teacherCount: activeTeachers.length,
      sectionCount: visibleFolders.length,
      subjectCount: activeSubjects.length,
      timetableCount: activeSlots.length,
      activeIds,
      attendancePct,
      termAverage,
      nextEvent,
      nextEventDays,
      nextHoliday,
      nextHolidayDays,
    };
  }, [
    visibleStudents,
    visibleFolders.length,
    snapshot.teachers,
    snapshot.attendance,
    snapshot.marks,
    snapshot.subjects,
    snapshot.timetable,
    snapshot.calendarEvents,
    settings.academicYear,
    settings.activeSemester,
  ]);

  const handlePointerDown = (e: React.PointerEvent<HTMLElement>) => {
    swipeStartXRef.current = e.clientX;
    setIsPaused(true);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLElement>) => {
    const startX = swipeStartXRef.current;
    swipeStartXRef.current = null;
    setIsPaused(false);
    if (startX === null) return;
    const dx = e.clientX - startX;
    if (Math.abs(dx) > 42) {
      if (dx < 0) nextSlide();
      else prevSlide();
    }
  };

  return (
    <section
      aria-label="School highlights carousel"
      onMouseEnter={() => setIsPaused(true)}
      onMouseLeave={() => setIsPaused(false)}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      onPointerCancel={() => {
        swipeStartXRef.current = null;
        setIsPaused(false);
      }}
      className="relative rounded-2xl overflow-hidden border shadow-md select-none"
      style={{
        borderColor: '#0B3B8C',
        background: 'linear-gradient(135deg, #0B2545 0%, #0B3B8C 62%, #1D4ED8 100%)',
        color: '#FFFFFF',
      }}
    >
      {/* Top gold institutional hairline */}
      <div
        aria-hidden="true"
        className="h-[3px] w-full"
        style={{
          background: 'linear-gradient(90deg, #D99B26 0%, #FDE68A 50%, #D99B26 100%)',
        }}
      />

      {/* Shared Top Greeting + Language Toggle + Sync Bar */}
      <div className="px-4 sm:px-6 pt-3.5 pb-2 flex flex-wrap items-center justify-between gap-2 border-b border-white/15">
        <div className="min-w-0 flex items-center gap-2 text-xs text-blue-100/95">
          <span className="font-semibold text-[#FDE68A] truncate">{greeting.salutation}</span>
          <span className="opacity-45 hidden sm:inline" aria-hidden="true">•</span>
          <span className="hidden sm:inline tabular-data opacity-90">{greeting.clockText} EAT</span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={toggleLanguage}
            aria-label={`Switch greeting language (current: ${lang})`}
            className="min-h-[36px] px-2.5 rounded-lg border border-white/25 bg-white/10 hover:bg-white/20 text-[11px] font-bold tracking-wide text-white transition-colors"
          >
            {lang === 'EN' ? 'EN / OM' : 'OM / EN'}
          </button>

          <button
            type="button"
            onClick={() => checkForUpdateAndSync()}
            disabled={isSyncing}
            className="min-h-[36px] px-3 rounded-lg bg-white text-[#0B3B8C] hover:bg-blue-50 text-xs font-bold inline-flex items-center gap-1.5 transition-transform active:scale-[0.98]"
          >
            <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${isSyncing ? 'animate-spin' : ''}`} />
            <span className="hidden xs:inline">{isSyncing ? 'Syncing...' : 'Sync'}</span>
          </button>
        </div>
      </div>

      {/* Carousel Viewport */}
      <div className="px-4 sm:px-6 py-4 sm:py-5 min-h-[156px] sm:min-h-[164px] flex items-center">
        {/* Slide 0: Royal Crest Institutional Card */}
        {activeSlide === 0 && (
          <div className="w-full flex flex-col sm:flex-row sm:items-center justify-between gap-4 bb-view-enter">
            <div className="flex items-start sm:items-center gap-3.5 min-w-0">
              <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-full p-[2px] bg-[#D99B26] shrink-0 shadow">
                <img
                  src={effectiveLogo}
                  alt="Biftu Bari Secondary School Crest"
                  className="w-full h-full rounded-full object-cover bg-white"
                />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#FDE68A]">
                  Oromia Education Bureau • West Arsi Zone
                </p>
                <h2 className="text-lg sm:text-2xl font-bold tracking-tight text-white break-words mt-0.5">
                  {settings.schoolName}
                </h2>
                <p className="text-xs sm:text-sm text-blue-100/90 mt-0.5 break-words">
                  M.B. Sad. 2ffaa Biiftuu Barii • {settings.locationLine}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2 shrink-0 text-xs tabular-data">
              <div className="px-3 py-2 rounded-xl bg-white/10 border border-white/20">
                <div className="text-[10px] uppercase tracking-wider text-blue-200">Academic Year</div>
                <div className="font-bold text-sm text-white">
                  {settings.academicYear} E.C. · {settings.activeSemester}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Slide 1: Live Academic Command Card */}
        {activeSlide === 1 && (
          <div className="w-full space-y-3 bb-view-enter">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <GraduationCap className="w-5 h-5 text-[#FDE68A] shrink-0" />
                <span className="text-sm sm:text-base font-bold truncate">
                  {lang === 'OM' ? 'Odeeffannoo Barnootaa Yeroo Ammaa' : 'Live Academic Snapshot'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => navigateAndScrollTo({route: 'analytics'})}
                className="text-xs font-semibold text-[#FDE68A] hover:underline shrink-0"
              >
                Analytics →
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 tabular-data">
              <div className="rounded-xl bg-white/10 border border-white/15 p-2.5">
                <div className="text-[11px] text-blue-100/80">Students</div>
                <div className="text-lg sm:text-xl font-bold">{telemetry.studentCount}</div>
              </div>
              <div className="rounded-xl bg-white/10 border border-white/15 p-2.5">
                <div className="text-[11px] text-blue-100/80">Teachers</div>
                <div className="text-lg sm:text-xl font-bold">{telemetry.teacherCount}</div>
              </div>
              <div className="rounded-xl bg-white/10 border border-white/15 p-2.5">
                <div className="text-[11px] text-blue-100/80">Attendance</div>
                <div className="text-lg sm:text-xl font-bold">{telemetry.attendancePct}</div>
              </div>
              <div className="rounded-xl bg-white/10 border border-white/15 p-2.5">
                <div className="text-[11px] text-blue-100/80">Term Avg</div>
                <div className="text-lg sm:text-xl font-bold">{telemetry.termAverage}</div>
              </div>
            </div>
          </div>
        )}

        {/* Slide 2: Ethiopian Calendar Dual Chronology Banner */}
        {activeSlide === 2 && (
          <div className="w-full flex flex-col sm:flex-row sm:items-center justify-between gap-4 bb-view-enter">
            <div className="space-y-1.5 min-w-0">
              <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#FDE68A]">
                <CalendarDays className="w-4 h-4 shrink-0" />
                <span>{lang === 'OM' ? 'Kalaandarii Itoophiyaafi Addunyaa' : 'Dual Academic Calendar'}</span>
              </div>
              <h3 className="text-base sm:text-xl font-bold text-white tabular-data break-words">
                {dualDate.weekday} · {dualDate.ecDate}
              </h3>
              <p className="text-xs sm:text-sm text-blue-100/90 tabular-data">
                Gregorian: {dualDate.gcDate} · {greeting.timeLabel}
              </p>
            </div>
            <div className="flex flex-wrap gap-2.5 shrink-0">
              {telemetry.nextHoliday && (
                <div className="rounded-xl bg-[#D99B26]/20 border border-[#D99B26]/50 p-3 min-w-[170px]">
                  <div className="text-[10px] uppercase tracking-wider text-[#FDE68A] font-semibold">
                    Public / School Holiday
                  </div>
                  <div className="text-sm font-bold truncate max-w-[200px]">
                    {telemetry.nextHoliday.title}
                  </div>
                  <div className="text-xs text-blue-100 tabular-data mt-0.5">
                    {telemetry.nextHoliday.ecLabel} ·{' '}
                    {telemetry.nextHolidayDays === 0
                      ? 'Today'
                      : `${telemetry.nextHolidayDays}d away`}
                  </div>
                </div>
              )}
              {telemetry.nextEvent && (
                <div className="rounded-xl bg-white/10 border border-white/20 p-3 min-w-[170px]">
                  <div className="text-[10px] uppercase tracking-wider text-[#FDE68A] font-semibold">
                    Next Scheduled Event
                  </div>
                  <div className="text-sm font-bold truncate max-w-[200px]">
                    {telemetry.nextEvent.title}
                  </div>
                  <div className="text-xs text-blue-100 tabular-data mt-0.5">
                    {telemetry.nextEventDays === 0 ? 'Today' : `${telemetry.nextEventDays} day(s) remaining`}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Slide 3: Curriculum & Timetable Coverage */}
        {activeSlide === 3 && (
          <div className="w-full flex flex-col sm:flex-row sm:items-center justify-between gap-4 bb-view-enter">
            <div className="space-y-1.5 min-w-0">
              <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#FDE68A]">
                <CalendarClock className="w-4 h-4 shrink-0" />
                <span>Curriculum & Conflict-Free Scheduling</span>
              </div>
              <h3 className="text-base sm:text-xl font-bold text-white">
                <span className="tabular-data">{telemetry.sectionCount}</span> Active Sections ·{' '}
                <span className="tabular-data">{telemetry.subjectCount}</span> Canonical Subjects
              </h3>
              <p className="text-xs sm:text-sm text-blue-100/90 tabular-data">
                {telemetry.timetableCount} periods scheduled across Mon–Fri (Zero teacher clashes)
              </p>
            </div>
            <div className="flex flex-wrap gap-2 shrink-0">
              <button
                type="button"
                onClick={() => navigateAndScrollTo({route: 'subjects'})}
                className="min-h-[40px] px-3 rounded-xl bg-white/15 hover:bg-white/25 border border-white/20 text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <BookOpenCheck className="w-4 h-4" />
                <span>Subjects</span>
              </button>
              <button
                type="button"
                onClick={() => navigateAndScrollTo({route: 'timetable'})}
                className="min-h-[40px] px-3 rounded-xl bg-[#D99B26] hover:bg-[#c58a1c] text-[#0B2545] text-xs font-bold inline-flex items-center gap-1.5"
              >
                <CalendarClock className="w-4 h-4" />
                <span>Timetable</span>
              </button>
            </div>
          </div>
        )}

        {/* Slide 4: Live Registry & Official Verification Shield */}
        {activeSlide === 4 && (
          <div className="w-full flex flex-col sm:flex-row sm:items-center justify-between gap-4 bb-view-enter">
            <div className="space-y-1.5 min-w-0">
              <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#FDE68A]">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>Live D1 ID Card Registry</span>
              </div>
              <h3 className="text-base sm:text-xl font-bold text-white">
                <span className="tabular-data">{telemetry.activeIds}</span> Active QR-Verified ID Cards
              </h3>
              <p className="text-xs sm:text-sm text-blue-100/90">
                Versioned tamper-evident QR tokens & real-time revocation verification.
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigateAndScrollTo({route: 'print'})}
              className="min-h-[40px] px-3.5 rounded-xl bg-white text-[#0B3B8C] hover:bg-blue-50 text-xs font-bold inline-flex items-center gap-2 shrink-0 self-start sm:self-center"
            >
              <QrCode className="w-4 h-4" />
              <span>Print & Manage IDs</span>
            </button>
          </div>
        )}

        {/* Slide 5: Kore Campus Vision & Honor Card */}
        {activeSlide === 5 && (
          <div className="w-full flex flex-col sm:flex-row sm:items-center justify-between gap-4 bb-view-enter">
            <div className="flex items-center gap-3.5 min-w-0">
              <img
                src={SCHOOL_CAMPUS_URL}
                alt="Biftu Bari Campus"
                className="w-16 h-14 sm:w-24 sm:h-16 rounded-xl object-cover border border-white/30 shrink-0 hidden xs:block"
              />
              <div className="min-w-0">
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#FDE68A]">
                  <Sparkles className="w-3.5 h-3.5 shrink-0" />
                  <span>Kore Woreda • West Arsi Zone</span>
                </div>
                <h3 className="text-base sm:text-lg font-bold text-white mt-0.5 break-words">
                  {lang === 'OM'
                    ? 'Beekumsa, Naamusaa fi Mulʼata Boriif!'
                    : 'Excellence, Discipline & Future Readiness'}
                </h3>
                <p className="text-xs text-blue-100/90 mt-0.5">
                  Serving Grades 9–12 General, Natural Science & Social Science streams.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2 shrink-0">
              <button
                type="button"
                onClick={() => navigateAndScrollTo({route: 'marks'})}
                className="min-h-[40px] px-3 rounded-xl bg-white/15 hover:bg-white/25 border border-white/20 text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Award className="w-4 h-4 text-[#FDE68A]" />
                <span>Marks</span>
              </button>
              <button
                type="button"
                onClick={() => navigateAndScrollTo({route: 'teachers'})}
                className="min-h-[40px] px-3 rounded-xl bg-white/15 hover:bg-white/25 border border-white/20 text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Users className="w-4 h-4 text-[#FDE68A]" />
                <span>Faculty</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Bottom Controls: Prev / Dots / Next */}
      <div className="px-3 sm:px-5 pb-2 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={prevSlide}
          aria-label="Previous highlight"
          className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-white/80 hover:text-white hover:bg-white/10 transition-colors"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>

        <div className="flex items-center gap-1" role="tablist" aria-label="Select slide">
          {Array.from({length: SLIDE_COUNT}).map((_, idx) => {
            const active = idx === activeSlide;
            return (
              <button
                key={idx}
                type="button"
                role="tab"
                aria-selected={active}
                aria-label={`Slide ${idx + 1} of ${SLIDE_COUNT}`}
                onClick={() => setActiveSlide(idx)}
                className="min-h-[44px] px-1.5 inline-flex items-center justify-center"
              >
                <span
                  className={`block h-1.5 rounded-full transition-all ${
                    active ? 'w-5 bg-[#FDE68A]' : 'w-1.5 bg-white/40 hover:bg-white/65'
                  }`}
                />
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={nextSlide}
          aria-label="Next highlight"
          className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-white/80 hover:text-white hover:bg-white/10 transition-colors"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>
    </section>
  );
};

interface MasterHeroProps {
  onOpenAnnouncements?: () => void;
}

/**
 * Imperial Sovereign Throne hero shown exclusively to MASTER_ADMIN when
 * settings.theme === 'sovereign-obsidian-gold'.
 */
const MasterObsidianHero: React.FC<MasterHeroProps> = ({onOpenAnnouncements}) => {
  const {
    settings,
    snapshot,
    session,
    visibleStudents,
    pendingEnrollmentCount,
    pendingSyncCount,
    isOnline,
    isSyncing,
    checkForUpdateAndSync,
    navigate,
    navigateAndScrollTo,
    setTheme,
  } = useSchool();

  const [clockTick, setClockTick] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setClockTick((n) => n + 1), 30000);
    return () => window.clearInterval(id);
  }, []);

  const masterName = resolveMasterGreetingName(session.displayName, session.username);
  const timeInfo = useMemo(() => getTimeOfDayGreetingOnly(), [clockTick]);
  const dualDate = useMemo(() => formatDualDateWithWeekday(new Date()), [clockTick]);
  const effectiveLogo = getEffectiveSchoolLogo(settings);

  const metrics = useMemo(() => {
    const activeStudents = visibleStudents.filter((s) => s.registrationStatus === 'Active').length;
    const activeTeachers = snapshot.teachers.filter(
      (t) => !t.deletedAt && t.registrationStatus === 'Active',
    ).length;
    const activeAdmins = snapshot.credentials.filter(
      (c) => !c.deletedAt && c.role === 'Admin' && !c.disabled,
    ).length;
    return {activeStudents, activeTeachers, activeAdmins};
  }, [visibleStudents, snapshot.teachers, snapshot.credentials]);

  const vaultStatusLabel = !isOnline
    ? pendingSyncCount > 0
      ? `Offline (${pendingSyncCount})`
      : 'Offline Ready'
    : pendingSyncCount > 0
      ? `${pendingSyncCount} Pending`
      : 'Vault Synced';

  return (
    <section
      aria-label="Imperial Sovereign Throne Command Center"
      className="relative rounded-2xl overflow-hidden shadow-2xl border"
      style={{
        background: 'linear-gradient(140deg, #060A14 0%, #0A1120 52%, #0D1526 100%)',
        borderColor: 'rgba(245, 158, 11, 0.72)',
        boxShadow: '0 20px 44px -18px rgba(0, 0, 0, 0.85), 0 0 0 1px rgba(245, 158, 11, 0.16) inset',
        color: '#F8FAFC',
      }}
    >
      {/* Liquid gold top crown hairline */}
      <div
        aria-hidden="true"
        className="h-[3px] w-full"
        style={{
          background: 'linear-gradient(90deg, #B45309 0%, #F59E0B 30%, #FDE68A 50%, #F59E0B 70%, #B45309 100%)',
        }}
      />

      {/* Ambient radial gold crown glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-20 -right-16 w-72 h-72 rounded-full opacity-20"
        style={{
          background: 'radial-gradient(circle, rgba(245, 158, 11, 0.55) 0%, rgba(245, 158, 11, 0) 70%)',
        }}
      />

      <div className="relative p-4 sm:p-6 space-y-5">
        {/* Top Authority Row + Dual Clock */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 pb-3 border-b border-amber-400/20">
          <span
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold tracking-[0.12em] uppercase border"
            style={{
              backgroundColor: 'rgba(245, 158, 11, 0.14)',
              borderColor: 'rgba(245, 158, 11, 0.6)',
              color: '#FDE68A',
            }}
          >
            <Crown className="w-3.5 h-3.5 shrink-0 text-[#F59E0B]" />
            <span>Sovereign Throne • Supreme Authority</span>
          </span>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <span
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-[11px] font-medium tabular-data"
              style={{
                backgroundColor: 'rgba(17, 25, 44, 0.88)',
                borderColor: 'rgba(245, 158, 11, 0.3)',
                color: '#E2E8F0',
              }}
            >
              <CalendarDays className="w-3.5 h-3.5 text-[#F59E0B] shrink-0" />
              <span className="hidden sm:inline">{dualDate.ecDate} • {dualDate.gcDate}</span>
              <span className="sm:hidden">{dualDate.ecDate}</span>
              <span className="text-amber-300 font-bold">· {timeInfo.clockText} EAT</span>
            </span>

            <button
              type="button"
              onClick={() => checkForUpdateAndSync()}
              disabled={isSyncing}
              className="min-h-[36px] px-3 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 border transition-colors"
              style={{
                backgroundColor: 'rgba(245, 158, 11, 0.16)',
                borderColor: 'rgba(245, 158, 11, 0.58)',
                color: '#FDE68A',
              }}
            >
              <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${isSyncing ? 'animate-spin' : ''}`} />
              <span>{isSyncing ? 'Syncing' : 'Sync'}</span>
            </button>
          </div>
        </div>

        {/* Executive Greeting Header */}
        <div className="flex flex-col sm:flex-row sm:items-center gap-4">
          <div
            className="w-16 h-16 sm:w-20 sm:h-20 rounded-full p-[3px] shrink-0"
            style={{
              background: 'linear-gradient(135deg, #FDE68A 0%, #F59E0B 50%, #B45309 100%)',
              boxShadow: '0 0 26px rgba(245, 158, 11, 0.32)',
            }}
          >
            <img
              src={effectiveLogo}
              alt="Biftu Bari Secondary School Crest"
              className="w-full h-full rounded-full object-cover bg-[#060A14]"
            />
          </div>

          <div className="min-w-0 space-y-1">
            <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-amber-300/90">
              {settings.schoolName || 'Biftu Bari Secondary School'} • Academic Year {settings.academicYear} E.C.
            </p>
            <h2
              className="text-xl sm:text-3xl font-bold tracking-tight text-white leading-tight break-words"
              style={{fontFamily: "'Georgia', 'Times New Roman', ui-serif, serif"}}
            >
              {timeInfo.word}, Sovereign Commander {masterName}
            </h2>
            <p className="text-xs sm:text-sm text-slate-300/90">
              Imperial Obsidian &amp; Liquid Gold • Full oversight of academic operations, governance, and encrypted cloud state.
            </p>
          </div>
        </div>

        {/* 4 Interactive Executive KPIs */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3 tabular-data">
          <button
            type="button"
            onClick={() => navigate('students')}
            className="text-left rounded-xl p-3 sm:p-3.5 border transition-colors hover:border-amber-400/70"
            style={{
              backgroundColor: 'rgba(17, 25, 44, 0.85)',
              borderColor: 'rgba(245, 158, 11, 0.25)',
            }}
          >
            <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-slate-300">
              <span>Total Active Students</span>
              <GraduationCap className="w-4 h-4 text-[#F59E0B] shrink-0" />
            </div>
            <div className="text-2xl font-extrabold text-white mt-1">
              {metrics.activeStudents}
            </div>
            <div className="text-[11px] text-amber-300/85 mt-0.5">Open registry →</div>
          </button>

          <button
            type="button"
            onClick={() => navigate('teachers')}
            className="text-left rounded-xl p-3 sm:p-3.5 border transition-colors hover:border-amber-400/70"
            style={{
              backgroundColor: 'rgba(17, 25, 44, 0.85)',
              borderColor: 'rgba(245, 158, 11, 0.25)',
            }}
          >
            <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-slate-300">
              <span>Faculty &amp; Admins</span>
              <Users className="w-4 h-4 text-[#F59E0B] shrink-0" />
            </div>
            <div className="text-2xl font-extrabold text-white mt-1">
              {metrics.activeTeachers} <span className="text-sm font-bold text-amber-300">/ {metrics.activeAdmins}</span>
            </div>
            <div className="text-[11px] text-amber-300/85 mt-0.5">Teachers / Admins →</div>
          </button>

          <button
            type="button"
            onClick={() =>
              navigateAndScrollTo({
                route: 'students',
                tab: 'pending-approvals',
                disclosureIds: ['nav-enroll'],
              })
            }
            className="text-left rounded-xl p-3 sm:p-3.5 border transition-colors hover:border-amber-400/80"
            style={{
              backgroundColor:
                pendingEnrollmentCount > 0
                  ? 'rgba(245, 158, 11, 0.14)'
                  : 'rgba(17, 25, 44, 0.85)',
              borderColor:
                pendingEnrollmentCount > 0
                  ? 'rgba(245, 158, 11, 0.7)'
                  : 'rgba(245, 158, 11, 0.25)',
            }}
          >
            <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-slate-300">
              <span>Pending Online Approvals</span>
              <ShieldCheck className="w-4 h-4 text-[#FDE68A] shrink-0" />
            </div>
            <div className="text-2xl font-extrabold text-[#FDE68A] mt-1">
              {pendingEnrollmentCount}
            </div>
            <div className="text-[11px] text-amber-200/90 mt-0.5">Review queue →</div>
          </button>

          <button
            type="button"
            onClick={() => navigate('database')}
            className="text-left rounded-xl p-3 sm:p-3.5 border transition-colors hover:border-amber-400/70"
            style={{
              backgroundColor: 'rgba(17, 25, 44, 0.85)',
              borderColor: 'rgba(245, 158, 11, 0.25)',
            }}
          >
            <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-slate-300">
              <span>Cloud Vault &amp; Outbox</span>
              <Cloud className="w-4 h-4 text-emerald-400 shrink-0" />
            </div>
            <div className="text-lg sm:text-xl font-extrabold text-white mt-1.5 truncate">
              {vaultStatusLabel}
            </div>
            <div className="text-[11px] text-emerald-300/90 mt-0.5">
              {isOnline ? 'Edge Connected' : 'Local Safe Mode'}
            </div>
          </button>
        </div>

        {/* Wide 1-Tap Sovereign Action Bar */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
          <button
            type="button"
            onClick={() => navigate('sovereign')}
            className="min-h-[44px] px-3 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-transform active:scale-[0.98]"
            style={{
              background: 'linear-gradient(135deg, #F59E0B 0%, #D97706 100%)',
              color: '#060A14',
            }}
          >
            <Crown className="w-4 h-4 shrink-0" />
            <span>Sovereign Command</span>
          </button>

          <button
            type="button"
            onClick={() => navigate('sovereign')}
            className="min-h-[44px] px-3 rounded-xl text-xs font-semibold border inline-flex items-center justify-center gap-1.5 hover:bg-white/10"
            style={{
              backgroundColor: 'rgba(17, 25, 44, 0.8)',
              borderColor: 'rgba(245, 158, 11, 0.42)',
              color: '#FDE68A',
            }}
          >
            <History className="w-4 h-4 shrink-0" />
            <span>Audit Ledger</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenAnnouncements?.()}
            className="min-h-[44px] px-3 rounded-xl text-xs font-semibold border inline-flex items-center justify-center gap-1.5 hover:bg-white/10"
            style={{
              backgroundColor: 'rgba(17, 25, 44, 0.8)',
              borderColor: 'rgba(245, 158, 11, 0.35)',
              color: '#F8FAFC',
            }}
          >
            <Megaphone className="w-4 h-4 shrink-0 text-[#F59E0B]" />
            <span>Announcements</span>
          </button>

          <button
            type="button"
            onClick={() =>
              navigateAndScrollTo({
                route: 'settings',
                disclosureIds: ['settings-credentials'],
                targetId: 'settings-credentials',
              })
            }
            className="min-h-[44px] px-3 rounded-xl text-xs font-semibold border inline-flex items-center justify-center gap-1.5 hover:bg-white/10"
            style={{
              backgroundColor: 'rgba(17, 25, 44, 0.8)',
              borderColor: 'rgba(245, 158, 11, 0.35)',
              color: '#F8FAFC',
            }}
          >
            <UserPlus className="w-4 h-4 shrink-0 text-[#F59E0B]" />
            <span>Create Admin</span>
          </button>

          <button
            type="button"
            onClick={() => setTheme('sovereign-cyber-matrix')}
            className="min-h-[44px] px-3 rounded-xl text-xs font-bold border inline-flex items-center justify-center gap-1.5 col-span-2 sm:col-span-1 hover:opacity-90"
            style={{
              backgroundColor: 'rgba(0, 255, 136, 0.1)',
              borderColor: 'rgba(0, 255, 136, 0.55)',
              color: '#00FF88',
            }}
          >
            <Terminal className="w-4 h-4 shrink-0" />
            <span>Hacker Terminal</span>
          </button>
        </div>
      </div>
    </section>
  );
};

/**
 * Hacker Command Terminal hero shown exclusively to MASTER_ADMIN when
 * settings.theme === 'sovereign-cyber-matrix'.
 */
const MasterCyberTerminalHero: React.FC = () => {
  const {
    session,
    deviceCounts,
    pendingSyncCount,
    isOnline,
    isSyncing,
    checkForUpdateAndSync,
    navigate,
    navigateAndScrollTo,
    setTheme,
  } = useSchool();
  const masterPrivacy = useMasterPrivacy();

  const [clockTick, setClockTick] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setClockTick((n) => n + 1), 30000);
    return () => window.clearInterval(id);
  }, []);

  const masterName = resolveMasterGreetingName(session.displayName, session.username);
  const timeInfo = useMemo(() => getTimeOfDayGreetingOnly(), [clockTick]);
  const dualDate = useMemo(() => formatDualDateWithWeekday(new Date()), [clockTick]);

  const d1SyncState = !isOnline
    ? pendingSyncCount > 0
      ? `OFFLINE // ${pendingSyncCount}_QUEUED`
      : 'OFFLINE_LOCAL'
    : pendingSyncCount > 0
      ? `SYNCING // ${pendingSyncCount}_OUTBOX`
      : 'ONLINE // EDGE_SYNCED';

  const shieldLabel = masterPrivacy.isCaptureAllowed
    ? `60s UNLOCKED (${masterPrivacy.captureRemainingSec}s)`
    : 'CAPTURE_LOCKED';

  return (
    <section
      aria-label="Cyber Matrix Hacker Command Terminal"
      className="relative rounded-2xl overflow-hidden border font-mono"
      style={{
        backgroundColor: '#020408',
        backgroundImage:
          'linear-gradient(to right, rgba(0, 255, 136, 0.04) 1px, transparent 1px), linear-gradient(to bottom, rgba(0, 255, 136, 0.04) 1px, transparent 1px)',
        backgroundSize: '24px 24px',
        borderColor: '#00FF88',
        boxShadow: '0 0 28px -8px rgba(0, 255, 136, 0.32), inset 0 0 24px rgba(0, 255, 136, 0.05)',
        color: '#E2E8F0',
        fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
      }}
    >
      {/* Top phosphor scanline */}
      <div
        aria-hidden="true"
        className="h-[2px] w-full"
        style={{
          background: 'linear-gradient(90deg, #00FF88 0%, #22D3EE 50%, #00FF88 100%)',
        }}
      />

      <div className="p-4 sm:p-5 space-y-4">
        {/* Terminal Prompt Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#00FF88]/25">
          <div className="min-w-0 flex items-center gap-2 text-[11px] sm:text-xs font-bold tracking-wide text-[#00FF88] break-all">
            <Terminal className="w-4 h-4 shrink-0 text-[#22D3EE]" />
            <span>
              [ROOT@BIFTU-BARI-OS ~]# SESSION: VERIFIED // AES-GCM-256 + PBKDF2-310K
            </span>
          </div>

          <button
            type="button"
            onClick={() => checkForUpdateAndSync()}
            disabled={isSyncing}
            className="min-h-[36px] px-3 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1.5 shrink-0"
            style={{
              backgroundColor: 'rgba(0, 255, 136, 0.1)',
              borderColor: 'rgba(0, 255, 136, 0.6)',
              color: '#00FF88',
            }}
          >
            <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${isSyncing ? 'animate-spin' : ''}`} />
            <span>{isSyncing ? 'SYNCING...' : '[SYNC_EDGE]'}</span>
          </button>
        </div>

        {/* Operator Greeting */}
        <div className="space-y-1">
          <h2 className="text-lg sm:text-2xl font-bold tracking-tight text-[#00FF88] break-words">
            &gt; {timeInfo.word}, {masterName}_
          </h2>
          <p className="text-[11px] sm:text-xs text-[#22D3EE] tabular-data">
            SYS_CLOCK: {dualDate.ecDate} // {dualDate.gcDate} // {timeInfo.clockText} EAT
          </p>
        </div>

        {/* Live System Telemetry Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 tabular-data">
          <div
            className="rounded-xl p-3 border space-y-1"
            style={{
              backgroundColor: 'rgba(4, 12, 18, 0.9)',
              borderColor: 'rgba(0, 255, 136, 0.35)',
            }}
          >
            <div className="flex items-center justify-between gap-1 text-[10px] uppercase tracking-wider text-[#22D3EE]">
              <span>D1_EDGE_SYNC</span>
              <Activity className="w-3.5 h-3.5 text-[#00FF88] shrink-0" />
            </div>
            <div className="text-xs sm:text-sm font-bold text-[#00FF88] truncate">
              {d1SyncState}
            </div>
          </div>

          <div
            className="rounded-xl p-3 border space-y-1"
            style={{
              backgroundColor: 'rgba(4, 12, 18, 0.9)',
              borderColor: 'rgba(34, 211, 238, 0.35)',
            }}
          >
            <div className="flex items-center justify-between gap-1 text-[10px] uppercase tracking-wider text-[#22D3EE]">
              <span>ACTIVE_DEVICES</span>
              <Monitor className="w-3.5 h-3.5 text-[#22D3EE] shrink-0" />
            </div>
            <div className="text-lg sm:text-xl font-bold text-white leading-none pt-0.5">
              {deviceCounts.active}{' '}
              <span className="text-[10px] font-semibold text-[#00FF88]">NODES</span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              if (masterPrivacy.isCaptureAllowed) {
                masterPrivacy.revokeCaptureImmediately();
              } else {
                masterPrivacy.openUnlockModal();
              }
            }}
            className="text-left rounded-xl p-3 border space-y-1 transition-colors hover:border-[#00FF88]"
            style={{
              backgroundColor: 'rgba(4, 12, 18, 0.9)',
              borderColor: masterPrivacy.isCaptureAllowed
                ? 'rgba(0, 255, 136, 0.7)'
                : 'rgba(245, 158, 11, 0.55)',
            }}
          >
            <div className="flex items-center justify-between gap-1 text-[10px] uppercase tracking-wider text-[#22D3EE]">
              <span>PRIVACY_SHIELD</span>
              {masterPrivacy.isCaptureAllowed ? (
                <Unlock className="w-3.5 h-3.5 text-[#00FF88] shrink-0" />
              ) : (
                <Shield className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              )}
            </div>
            <div
              className="text-xs sm:text-sm font-bold truncate"
              style={{color: masterPrivacy.isCaptureAllowed ? '#00FF88' : '#FDE68A'}}
            >
              {shieldLabel}
            </div>
          </button>

          <a
            href="https://t.me/BiftuBariSchoolBot"
            target="_blank"
            rel="noopener noreferrer"
            className="rounded-xl p-3 border space-y-1 transition-colors hover:border-[#22D3EE] block"
            style={{
              backgroundColor: 'rgba(4, 12, 18, 0.9)',
              borderColor: 'rgba(34, 211, 238, 0.35)',
            }}
          >
            <div className="flex items-center justify-between gap-1 text-[10px] uppercase tracking-wider text-[#22D3EE]">
              <span>TELEGRAM_BOT</span>
              <Send className="w-3.5 h-3.5 text-[#22D3EE] shrink-0" />
            </div>
            <div className="text-xs sm:text-sm font-bold text-[#00FF88] truncate">
              @BiftuBariSchoolBot
            </div>
          </a>
        </div>

        {/* Wide 1-Tap Terminal Action Pills */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
          <button
            type="button"
            onClick={() => navigate('sovereign')}
            className="min-h-[44px] px-2.5 rounded-lg border text-[11px] font-bold inline-flex items-center justify-center gap-1.5 hover:opacity-90"
            style={{
              backgroundColor: '#00FF88',
              borderColor: '#00FF88',
              color: '#020408',
            }}
          >
            <Crown className="w-3.5 h-3.5 shrink-0" />
            <span>[EXEC: SOVEREIGN]</span>
          </button>

          <button
            type="button"
            onClick={() =>
              navigateAndScrollTo({
                route: 'settings',
                disclosureIds: ['settings-credentials'],
                targetId: 'settings-credentials',
              })
            }
            className="min-h-[44px] px-2.5 rounded-lg border text-[11px] font-bold inline-flex items-center justify-center gap-1.5 hover:bg-[#00FF88]/10"
            style={{
              backgroundColor: 'rgba(4, 12, 18, 0.92)',
              borderColor: 'rgba(0, 255, 136, 0.5)',
              color: '#00FF88',
            }}
          >
            <Lock className="w-3.5 h-3.5 shrink-0" />
            <span>[SECURITY_VAULT]</span>
          </button>

          <button
            type="button"
            onClick={() => navigate('database')}
            className="min-h-[44px] px-2.5 rounded-lg border text-[11px] font-bold inline-flex items-center justify-center gap-1.5 hover:bg-[#22D3EE]/10"
            style={{
              backgroundColor: 'rgba(4, 12, 18, 0.92)',
              borderColor: 'rgba(34, 211, 238, 0.5)',
              color: '#22D3EE',
            }}
          >
            <Database className="w-3.5 h-3.5 shrink-0" />
            <span>[DB_SNAPSHOT]</span>
          </button>

          <button
            type="button"
            onClick={() => navigate('analytics')}
            className="min-h-[44px] px-2.5 rounded-lg border text-[11px] font-bold inline-flex items-center justify-center gap-1.5 hover:bg-[#22D3EE]/10"
            style={{
              backgroundColor: 'rgba(4, 12, 18, 0.92)',
              borderColor: 'rgba(34, 211, 238, 0.5)',
              color: '#22D3EE',
            }}
          >
            <BarChart3 className="w-3.5 h-3.5 shrink-0" />
            <span>[ANALYTICS_ENGINE]</span>
          </button>

          <button
            type="button"
            onClick={() => setTheme('sovereign-obsidian-gold')}
            className="min-h-[44px] px-2.5 rounded-lg border text-[11px] font-bold inline-flex items-center justify-center gap-1.5 col-span-2 sm:col-span-1 hover:opacity-90"
            style={{
              backgroundColor: 'rgba(245, 158, 11, 0.14)',
              borderColor: 'rgba(245, 158, 11, 0.65)',
              color: '#FDE68A',
            }}
          >
            <Crown className="w-3.5 h-3.5 shrink-0" />
            <span>[THEME: OBSIDIAN_GOLD]</span>
          </button>
        </div>
      </div>
    </section>
  );
};

export interface DashboardHeroCarouselProps {
  onOpenAnnouncements?: () => void;
}

export const DashboardHeroCarousel: React.FC<DashboardHeroCarouselProps> = ({
  onOpenAnnouncements,
}) => {
  const {session, settings, isMasterAdmin} = useSchool();
  const isImpersonatingNonAdmin =
    session.impersonatingRole === 'Teacher' || session.impersonatingRole === 'Student';
  const isMasterAccount =
    (isMasterAdmin ||
      session.role === 'MASTER_ADMIN' ||
      session.username?.trim().toLowerCase() === 'harun_zaqx') &&
    !session.impersonatingRole;

  if (isMasterAccount && settings.theme === 'sovereign-obsidian-gold') {
    return <MasterObsidianHero onOpenAnnouncements={onOpenAnnouncements} />;
  }
  if (isMasterAccount && settings.theme === 'sovereign-cyber-matrix') {
    return <MasterCyberTerminalHero />;
  }

  const isTrueAdminOrMaster =
    (session.role === 'Admin' || session.role === 'MASTER_ADMIN') &&
    !isImpersonatingNonAdmin;

  return isTrueAdminOrMaster ? <AdminHeroCarousel /> : <TeacherWelcomeHero />;
};
