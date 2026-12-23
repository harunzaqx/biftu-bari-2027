import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  Award,
  BookOpenCheck,
  CalendarClock,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  GraduationCap,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Users,
} from 'lucide-react';
import {useSchool} from '../context/SchoolContext';
import {SCHOOL_CAMPUS_URL} from '../data/defaults';
import type {WelcomeLang} from './WelcomeBanner';
import {
  formatDualDateWithWeekday,
  gcToEc,
  getEthiopianHolidaysForEcYear,
  todayISO,
} from '../utils/ethiopianDate';
import {getEffectiveSchoolLogo} from '../utils/schoolLogo';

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
  const greeting = useMemo(
    () => getAddisAbabaGreeting(lang, session.displayName),
    [lang, session.displayName],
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

export const DashboardHeroCarousel: React.FC = () => {
  const {session} = useSchool();
  const isTrueAdminOrMaster =
    (session.role === 'Admin' || session.role === 'MASTER_ADMIN') &&
    session.impersonatingRole !== 'Teacher' &&
    session.impersonatingRole !== 'Student';

  return isTrueAdminOrMaster ? <AdminHeroCarousel /> : <TeacherWelcomeHero />;
};
