import type {AcademicCalendarEvent, CalendarDisplayMode} from '../types/school';

export const ETHIOPIAN_MONTHS = [
  'Meskerem',
  'Tikimt',
  'Hidar',
  'Tahsas',
  'Tir',
  'Yekatit',
  'Megabit',
  'Miazia',
  'Ginbot',
  'Sene',
  'Hamle',
  'Nehase',
  'Pagume',
];

const JDN_EPOCH_ETHIOPIAN = 1723856; // Meskerem 1, 1 E.C.

function gregorianToJDN(year: number, month: number, day: number): number {
  const a = Math.floor((14 - month) / 12);
  const y = year + 4800 - a;
  const m = month + 12 * a - 3;
  return (
    day +
    Math.floor((153 * m + 2) / 5) +
    365 * y +
    Math.floor(y / 4) -
    Math.floor(y / 100) +
    Math.floor(y / 400) -
    32045
  );
}

function jdnToGregorian(jdn: number): {year: number; month: number; day: number} {
  const f =
    jdn +
    1401 +
    Math.floor((Math.floor((4 * jdn + 274277) / 146097) * 3) / 4) -
    38;
  const e = 4 * f + 3;
  const g = Math.floor((e % 1461) / 4);
  const h = 5 * g + 2;
  const day = Math.floor((h % 153) / 5) + 1;
  const month = ((Math.floor(h / 153) + 2) % 12) + 1;
  const year = Math.floor(e / 1461) - 4716 + Math.floor((12 + 2 - month) / 12);
  return {year, month, day};
}

/**
 * Pure offline Gregorian -> Ethiopian Calendar conversion (Meskerem - Pagume).
 */
export function gcToEc(dateInput: Date | string = new Date()): {
  year: number;
  month: number;
  day: number;
  monthName: string;
  formatted: string;
  isoDate: string;
} {
  const date = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  const safe = Number.isNaN(date.getTime()) ? new Date() : date;
  const jdn = gregorianToJDN(
    safe.getFullYear(),
    safe.getMonth() + 1,
    safe.getDate(),
  );
  const r = (jdn - JDN_EPOCH_ETHIOPIAN) % 1461;
  const rNorm = r < 0 ? r + 1461 : r;
  const n = (rNorm % 365) + 365 * Math.floor(rNorm / 1460);
  const year =
    4 * Math.floor((jdn - JDN_EPOCH_ETHIOPIAN) / 1461) +
    Math.floor(rNorm / 365) -
    Math.floor(rNorm / 1460);
  const month = Math.floor(n / 30) + 1;
  const day = (n % 30) + 1;
  const monthName = ETHIOPIAN_MONTHS[Math.min(Math.max(month - 1, 0), 12)];
  return {
    year,
    month,
    day,
    monthName,
    formatted: `${monthName} ${day}, ${year} E.C.`,
    isoDate: `${safe.getFullYear()}-${String(safe.getMonth() + 1).padStart(2, '0')}-${String(safe.getDate()).padStart(2, '0')}`,
  };
}

/**
 * Pure offline Ethiopian Calendar -> Gregorian Calendar conversion.
 */
export function ecToGc(year: number, month: number, day: number): Date {
  const jdn =
    JDN_EPOCH_ETHIOPIAN +
    365 +
    365 * (year - 1) +
    Math.floor(year / 4) +
    30 * (month - 1) +
    (day - 1);
  const g = jdnToGregorian(jdn);
  return new Date(g.year, g.month - 1, g.day);
}

/** Backward-compatible alias */
export function toEthiopianDate(date: Date = new Date()) {
  return gcToEc(date);
}

export function formatDualDate(date: Date | string = new Date()): string {
  const d = typeof date === 'string' ? new Date(date) : date;
  const safe = Number.isNaN(d.getTime()) ? new Date() : d;
  const ec = gcToEc(safe);
  const gc = safe.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  return `${ec.formatted} / ${gc} G.C.`;
}

export const BILINGUAL_WEEKDAYS = [
  'Sunday / Dilbata',
  'Monday / Wiixata',
  'Tuesday / Kibxata',
  'Wednesday / Roobii',
  'Thursday / Kamisa',
  'Friday / Jimaata',
  'Saturday / Sanbata',
] as const;

export function getBilingualWeekday(dateInput: Date | string = new Date()): string {
  const d = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  const safe = Number.isNaN(d.getTime()) ? new Date() : d;
  return BILINGUAL_WEEKDAYS[safe.getDay()];
}

export function isEthiopianLeapYear(ecYear: number): boolean {
  return ((ecYear % 4) + 4) % 4 === 3;
}

export function getEthiopianMonthDays(ecYear: number, ecMonth: number): number {
  if (ecMonth >= 1 && ecMonth <= 12) return 30;
  return isEthiopianLeapYear(ecYear) ? 6 : 5;
}

export function formatEcDdMmYyyy(ec: {year: number; month: number; day: number}): string {
  return `${String(ec.day).padStart(2, '0')}/${String(ec.month).padStart(2, '0')}/${String(ec.year).padStart(4, '0')}`;
}

export function parseEcDdMmYyyy(raw: string): {
  valid: boolean;
  year?: number;
  month?: number;
  day?: number;
  isoDate?: string;
  error?: string;
} {
  const cleaned = raw.trim();
  if (!cleaned) return {valid: false, error: 'Enter a date in DD/MM/YYYY (E.C.) format.'};
  const m = /^(\d{1,2})\s*[/\-.]\s*(\d{1,2})\s*[/\-.]\s*(\d{4})$/.exec(cleaned);
  if (!m) return {valid: false, error: 'Use DD/MM/YYYY format (e.g., 15/01/2019).'};
  const day = parseInt(m[1], 10);
  const month = parseInt(m[2], 10);
  const year = parseInt(m[3], 10);
  if (year < 1900 || year > 2200) {
    return {valid: false, error: 'Ethiopian year must be between 1900 and 2200.'};
  }
  if (month < 1 || month > 13) {
    return {valid: false, error: 'Ethiopian month must be between 01 and 13.'};
  }
  const maxDays = getEthiopianMonthDays(year, month);
  if (day < 1 || day > maxDays) {
    return {
      valid: false,
      error: `${ETHIOPIAN_MONTHS[month - 1]} ${year} E.C. has ${maxDays} day(s).`,
    };
  }
  const gc = ecToGc(year, month, day);
  const isoDate = `${gc.getFullYear()}-${String(gc.getMonth() + 1).padStart(2, '0')}-${String(gc.getDate()).padStart(2, '0')}`;
  return {valid: true, year, month, day, isoDate};
}

export function getDatePartsInAddisAbaba(dateInput: Date | string = new Date()): Date {
  const d = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  const safe = Number.isNaN(d.getTime()) ? new Date() : d;
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Africa/Addis_Ababa',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(safe);
    const y = Number(parts.find((p) => p.type === 'year')?.value || safe.getFullYear());
    const mo = Number(parts.find((p) => p.type === 'month')?.value || safe.getMonth() + 1);
    const da = Number(parts.find((p) => p.type === 'day')?.value || safe.getDate());
    return new Date(y, mo - 1, da);
  } catch {
    return new Date(safe.getFullYear(), safe.getMonth(), safe.getDate());
  }
}

export function formatDualDateWithWeekday(dateInput: Date | string = new Date()): {
  weekday: string;
  ecDate: string;
  gcDate: string;
  dualDate: string;
  full: string;
} {
  const safe = getDatePartsInAddisAbaba(dateInput);
  const weekday = getBilingualWeekday(safe);
  const ecDate = gcToEc(safe).formatted;
  const gcDate = `${safe.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  })} G.C.`;
  const dualDate = `${ecDate} / ${gcDate}`;
  return {
    weekday,
    ecDate,
    gcDate,
    dualDate,
    full: `${weekday} • ${dualDate}`,
  };
}

export function msUntilNextLocalMidnight(now: Date = new Date()): number {
  const next = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + 1,
    0,
    0,
    0,
    250,
  );
  return Math.max(1000, next.getTime() - now.getTime());
}

export function formatDateByMode(
  dateInput: Date | string = new Date(),
  mode: CalendarDisplayMode = 'dual',
): string {
  const d = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  const safe = Number.isNaN(d.getTime()) ? new Date() : d;
  if (mode === 'ec') return gcToEc(safe).formatted;
  if (mode === 'gc') {
    return (
      safe.toLocaleDateString('en-GB', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      }) + ' G.C.'
    );
  }
  return formatDualDate(safe);
}

export function formatShortTime(iso?: string): string {
  if (!iso) return 'Just now';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Just now';
  return d.toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'});
}

export function todayISO(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function computeAgeFromDob(dob?: string): number | null {
  if (!dob) return null;
  const d = new Date(dob);
  if (Number.isNaN(d.getTime())) return null;
  const now = new Date();
  let age = now.getFullYear() - d.getFullYear();
  const mDiff = now.getMonth() - d.getMonth();
  if (mDiff < 0 || (mDiff === 0 && now.getDate() < d.getDate())) age--;
  return age >= 0 && age < 120 ? age : null;
}

export interface EthiopianFixedHoliday {
  ecMonth: number;
  ecDay: number;
  title: string;
  shortLabel: string;
}

export const ETHIOPIAN_NATIONAL_HOLIDAYS: ReadonlyArray<EthiopianFixedHoliday> = [
  {ecMonth: 1, ecDay: 1, title: 'Enkutatash (Ethiopian New Year)', shortLabel: 'Enkutatash'},
  {ecMonth: 1, ecDay: 17, title: 'Meskel (Finding of the True Cross)', shortLabel: 'Meskel'},
  {ecMonth: 5, ecDay: 11, title: 'Timkat (Ethiopian Epiphany)', shortLabel: 'Timkat'},
  {ecMonth: 6, ecDay: 23, title: 'Adwa Victory Day', shortLabel: 'Adwa Victory'},
  {ecMonth: 8, ecDay: 27, title: "Patriots' Victory Day", shortLabel: "Patriots' Day"},
  {ecMonth: 9, ecDay: 20, title: 'Downfall of Derg (Ginbot 20)', shortLabel: 'Ginbot 20'},
];

export interface ResolvedHolidayMarker {
  isoDate: string;
  ecMonth: number;
  ecDay: number;
  ecYear: number;
  ecLabel: string;
  title: string;
  shortLabel: string;
  kind: 'national' | 'school';
}

function isoDateLocal(dt: Date): string {
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

export function getEthiopianHolidayForEc(
  ecYear: number,
  ecMonth: number,
  ecDay: number,
  calendarEvents?: AcademicCalendarEvent[],
): ResolvedHolidayMarker | null {
  const nat = ETHIOPIAN_NATIONAL_HOLIDAYS.find(
    (h) => h.ecMonth === ecMonth && h.ecDay === ecDay,
  );
  const gc = ecToGc(ecYear, ecMonth, ecDay);
  const isoDate = isoDateLocal(gc);
  const ecLabel = `${ETHIOPIAN_MONTHS[Math.min(Math.max(ecMonth - 1, 0), 12)]} ${ecDay}, ${ecYear} E.C.`;
  if (nat) {
    return {
      isoDate,
      ecMonth,
      ecDay,
      ecYear,
      ecLabel,
      title: nat.title,
      shortLabel: nat.shortLabel,
      kind: 'national',
    };
  }
  const schoolEv = (calendarEvents || []).find(
    (ev) => ev.category === 'Holiday' && ev.date === isoDate,
  );
  if (schoolEv) {
    return {
      isoDate,
      ecMonth,
      ecDay,
      ecYear,
      ecLabel,
      title: schoolEv.title,
      shortLabel: schoolEv.title,
      kind: 'school',
    };
  }
  return null;
}

export function getEthiopianHolidayForIso(
  isoDate?: string,
  calendarEvents?: AcademicCalendarEvent[],
): ResolvedHolidayMarker | null {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate.trim())) return null;
  const [y, m, d] = isoDate.trim().split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  if (Number.isNaN(dt.getTime())) return null;
  const ec = gcToEc(dt);
  return getEthiopianHolidayForEc(ec.year, ec.month, ec.day, calendarEvents);
}

export function getEthiopianHolidaysForEcYear(
  ecYear: number,
  calendarEvents?: AcademicCalendarEvent[],
): ResolvedHolidayMarker[] {
  const map = new Map<string, ResolvedHolidayMarker>();
  for (const h of ETHIOPIAN_NATIONAL_HOLIDAYS) {
    const gc = ecToGc(ecYear, h.ecMonth, h.ecDay);
    const isoDate = isoDateLocal(gc);
    map.set(isoDate, {
      isoDate,
      ecMonth: h.ecMonth,
      ecDay: h.ecDay,
      ecYear,
      ecLabel: `${ETHIOPIAN_MONTHS[h.ecMonth - 1]} ${h.ecDay}, ${ecYear} E.C.`,
      title: h.title,
      shortLabel: h.shortLabel,
      kind: 'national',
    });
  }
  for (const ev of calendarEvents || []) {
    if (ev.category !== 'Holiday' || !/^\d{4}-\d{2}-\d{2}$/.test(ev.date)) continue;
    const [y, m, d] = ev.date.split('-').map(Number);
    const ec = gcToEc(new Date(y, m - 1, d));
    if (ec.year !== ecYear) continue;
    if (!map.has(ev.date)) {
      map.set(ev.date, {
        isoDate: ev.date,
        ecMonth: ec.month,
        ecDay: ec.day,
        ecYear: ec.year,
        ecLabel: ec.formatted,
        title: ev.title,
        shortLabel: ev.title,
        kind: 'school',
      });
    }
  }
  return Array.from(map.values()).sort((a, b) => a.isoDate.localeCompare(b.isoDate));
}

export function compareStudentsByRollThenName<
  T extends {rollNumber?: number; fullName: string; id: string},
>(a: T, b: T): number {
  const ra = typeof a?.rollNumber === 'number' && a.rollNumber > 0 ? a.rollNumber : Number.MAX_SAFE_INTEGER;
  const rb = typeof b?.rollNumber === 'number' && b.rollNumber > 0 ? b.rollNumber : Number.MAX_SAFE_INTEGER;
  if (ra !== rb) return ra - rb;
  const cmp = String(a?.fullName ?? '').localeCompare(String(b?.fullName ?? ''), undefined, {sensitivity: 'base'});
  return cmp !== 0 ? cmp : String(a?.id ?? '').localeCompare(String(b?.id ?? ''));
}

