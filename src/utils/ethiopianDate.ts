import type {CalendarDisplayMode} from '../types/school';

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

export function formatDualDateWithWeekday(dateInput: Date | string = new Date()): {
  weekday: string;
  ecDate: string;
  gcDate: string;
  dualDate: string;
  full: string;
} {
  const d = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  const safe = Number.isNaN(d.getTime()) ? new Date() : d;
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
