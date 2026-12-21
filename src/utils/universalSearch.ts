export function normalizeSearchText(raw: string): string {
  return (raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[-/._,:;()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokenizeSearchQuery(raw: string): string[] {
  const norm = normalizeSearchText(raw);
  if (!norm) return [];
  return norm.split(' ').filter(Boolean);
}

/**
 * Any-word order-independent match: every query token must appear somewhere
 * in the normalized haystack. Never pass secrets, salts, hashes, session epochs,
 * device sessions, or binary payloads into haystacks.
 */
export function matchesUniversalQuery(query: string, fields: Array<string | number | undefined | null>): boolean {
  const tokens = tokenizeSearchQuery(query);
  if (tokens.length === 0) return true;
  const haystack = normalizeSearchText(
    fields
      .filter((v) => v !== undefined && v !== null && String(v).trim() !== '')
      .map((v) => String(v))
      .join(' '),
  );
  if (!haystack) return false;
  return tokens.every((tok) => haystack.includes(tok));
}

export interface SettingsSearchEntry {
  id: string;
  sectionKey: string;
  title: string;
  subtitle: string;
  targetId: string;
  keywords: string;
}

export const SETTINGS_SEARCH_INDEX: SettingsSearchEntry[] = [
  {
    id: 'set-school-profile',
    sectionKey: 'settings-profile',
    title: 'School Profile & Photo',
    subtitle: 'Name, location, crest logo, campus photo, director name',
    targetId: 'settings-profile-section',
    keywords: 'school profile name location crest logo reset default app crest director photo campus background sign in',
  },
  {
    id: 'set-campus-photo',
    sectionKey: 'settings-profile',
    title: 'Campus Photo (Sign-In Background)',
    subtitle: 'Upload 16:9 campus photo, mobile toggle, dim level, live preview',
    targetId: 'settings-campus-photo-section',
    keywords: 'campus photo sign in background wallpaper mobile dim scrim opacity preview reset default upload',
  },
  {
    id: 'set-stamps',
    sectionKey: 'settings-profile',
    title: 'Stamps & Signature Studio',
    subtitle: 'School stamp, director stamp, director signature ink processing',
    targetId: 'studio-school-stamp',
    keywords: 'stamp seal signature ink studio logo director official',
  },
  {
    id: 'set-academic',
    sectionKey: 'settings-academic',
    title: 'Academic Year & Calendar',
    subtitle: 'Active E.C. year, semester S1/S2, pass mark, dual calendar mode',
    targetId: 'settings-academic-section',
    keywords: 'academic year semester s1 s2 pass mark calendar ethiopian gregorian dual grading',
  },
  {
    id: 'set-online-enrollment',
    sectionKey: 'settings-enrollment',
    title: 'Online Enrollment & Fees',
    subtitle: 'Bank account, New/Promoted/Repeated ETB fees, payment instruction, SMS forwarder',
    targetId: 'settings-enrollment-section',
    keywords: 'online enrollment fees etb bank cbe account number holder instruction sms forwarder webhook regex new promoted repeated',
  },
  {
    id: 'set-accounts',
    sectionKey: 'settings-accounts',
    title: 'Accounts & Security',
    subtitle: 'Create Teacher/Student logins, can enroll students toggle, password reset, devices',
    targetId: 'settings-accounts-section',
    keywords: 'accounts security teacher student login password reset enroll permission devices revoke',
  },
  {
    id: 'set-sync',
    sectionKey: 'settings-sync',
    title: 'Cloud Sync & Endpoint',
    subtitle: 'Worker URL, sync provider, public site URL, conflict resolver',
    targetId: 'settings-sync-section',
    keywords: 'cloud sync endpoint worker url d1 r2 conflict backup public site url origin',
  },
  {
    id: 'set-appearance',
    sectionKey: 'settings-appearance',
    title: 'Appearance & Theme',
    subtitle: 'Blue & White, Light, Dark theme, auto-lock timer',
    targetId: 'settings-appearance-section',
    keywords: 'theme dark light blue white auto lock idle timeout',
  },
  {
    id: 'set-backup',
    sectionKey: 'settings-backup',
    title: 'Backup, Export & Maintenance',
    subtitle: 'JSON export/import, purge demo records, reset local cache',
    targetId: 'settings-backup-section',
    keywords: 'backup export import json restore demo purge maintenance',
  },
];
