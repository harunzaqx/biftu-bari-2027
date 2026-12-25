import {subjectAppliesToFolder} from '../data/subjectPresets';
import type {
  AssistantMemoryCategory,
  AssistantMemoryItem,
  SchoolDatabaseSnapshot,
  SchoolSettings,
} from '../types/school';
import {gcToEc, todayISO} from './ethiopianDate';

export const ASSISTANT_DEFAULT_LANG_LS_KEY = 'biftu_bari_assistant_default_lang_v1';
export const PENDING_LETTER_DRAFT_SS_KEY = 'biftu_bari_pending_letter_draft_v1';
export const OPEN_ASSISTANT_EVENT = 'biftu:open-assistant';
export const APPLY_LETTER_DRAFT_EVENT = 'biftu:apply-letter-draft';

export interface PendingLetterDraft {
  language: 'en' | 'om' | 'am' | 'bilingual';
  letterType: 'official' | 'summons' | 'transfer' | 'warning' | 'certificate' | 'cooperation';
  recipient: string;
  subject: string;
  body: string;
  cc?: string;
}

export interface PendingEnrollmentBreakdown {
  total: number;
  grade9: number;
  transferred: number;
  promoted: number;
  repeated: number;
}

/**
 * Checks whether a memory rule or note accidentally includes secrets,
 * passwords, PINs, sync keys, FIN/FAN identifiers, or phone numbers.
 */
export function containsSensitiveMemoryData(raw: string): string | null {
  const text = raw.trim();
  if (!text) return 'Memory text cannot be empty.';
  const lower = text.toLowerCase();
  if (
    /\b(password|passwd|pwd|pbkdf2|password_hash|password_salt|recovery\s*pin|pin\s*code|sync\s*key|x-school-sync-key|api\s*key|gemini_api_key|webhook\s*secret|bearer\s+)\b/i.test(
      lower,
    )
  ) {
    return 'For security, never save passwords, PINs, salts, hashes, or API/sync keys in Assistant Memory.';
  }
  if (/AIza[0-9A-Za-z_-]{20,}/.test(text)) {
    return 'Detected an API key pattern. Assistant Memory cannot store credentials.';
  }
  if (/\b(fin|fan|oeb\s*stu|stu\s*number|grade\s*8\s*code|enr-|tch-)\b/i.test(lower) && /\d{4,}/.test(text)) {
    return 'Do not store student or teacher IDs, FIN/FAN numbers, or OEB codes in Assistant Memory.';
  }
  if (/(\+?251[\s-]?[79]\d{8})|(\b0[79]\d{8}\b)|(\b\d{12}\b)|(\b\d{16}\b)/.test(text)) {
    return 'Do not store phone numbers or 12/16-digit FIN/FAN numbers in Assistant Memory.';
  }
  return null;
}

function scrubFreeTextForExternalAi(raw: unknown, maxLen = 120): string {
  const str = typeof raw === 'string' ? raw : raw == null ? '' : String(raw);
  if (!str) return '';
  return str
    .replace(/(\+?251[\s-]?[79]\d{8})|(\b0[79]\d{8}\b)/g, '[redacted-phone]')
    .replace(/\b(ENR|TCH)-\d{4}-\d+\b/gi, '[redacted-id]')
    .replace(/\b\d{12,16}\b/g, '[redacted-num]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

/**
 * Strips any trailing ```assistant-actions ... ``` JSON block from streaming prose
 * so the Admin sees only clean natural-language guidance inside the chat bubble.
 */
export function stripAssistantActionBlock(rawText: string): string {
  const safeText = typeof rawText === 'string' ? rawText : '';
  const markerIdx = safeText.indexOf('```assistant-actions');
  if (markerIdx !== -1) {
    return safeText.slice(0, markerIdx).trimEnd();
  }
  // Handle partial fence near end of stream like "```ass"
  const tailFence = safeText.lastIndexOf('```');
  if (tailFence !== -1 && safeText.length - tailFence < 24) {
    const tail = safeText.slice(tailFence + 3).trimStart().toLowerCase();
    if ('assistant-actions'.startsWith(tail)) {
      return safeText.slice(0, tailFence).trimEnd();
    }
  }
  return safeText;
}

export function extractAssistantActionBlock(rawText: string): Array<Record<string, unknown>> {
  const match = rawText.match(/```assistant-actions\s*([\s\S]*?)```/i);
  if (!match) return [];
  try {
    const parsed = JSON.parse(match[1].trim());
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function parseNaturalMemoryCommand(raw: string):
  | {kind: 'remember'; category: AssistantMemoryCategory; content: string}
  | {kind: 'forget'; query: string}
  | null {
  const trimmed = raw.trim();
  const rememberMatch = trimmed.match(/^(?:please\s+)?remember(?:\s+that)?[:\s]+(.+)$/i);
  if (rememberMatch && rememberMatch[1].trim().length >= 4) {
    const content = rememberMatch[1].trim();
    const lower = content.toLowerCase();
    let category: AssistantMemoryCategory = 'RULE';
    if (/\b(goal|target|aim|improve|priority|prioritize|focus)\b/.test(lower)) {
      category = 'GOAL';
    } else if (/\b(prefer|always draft|default|tone|language|format)\b/.test(lower)) {
      category = 'PREFERENCE';
    }
    return {kind: 'remember', category, content};
  }
  const forgetMatch = trimmed.match(/^(?:please\s+)?forget(?:\s+about|\s+that|\s+the\s+rule)?[:\s]+(.+)$/i);
  if (forgetMatch && forgetMatch[1].trim().length >= 2) {
    return {kind: 'forget', query: forgetMatch[1].trim()};
  }
  return null;
}

export function findMatchingMemory(
  memories: AssistantMemoryItem[],
  query: string,
): AssistantMemoryItem | null {
  const q = query.trim().toLowerCase();
  if (!q) return null;
  const exact = memories.find((m) => m.memoryId.toLowerCase() === q || m.content.toLowerCase() === q);
  if (exact) return exact;
  return (
    memories.find((m) => m.content.toLowerCase().includes(q)) ||
    memories.find((m) => q.split(/\s+/).filter((w) => w.length >= 4).some((w) => m.content.toLowerCase().includes(w))) ||
    null
  );
}

/**
 * Computes strictly PII-free Term Readiness metrics locally on the Admin device.
 */
export function computeLocalTermReadiness(
  snapshot: SchoolDatabaseSnapshot,
  settings: SchoolSettings,
) {
  const safeStudents = Array.isArray(snapshot?.students) ? snapshot.students : [];
  const safeSubjects = Array.isArray(snapshot?.subjects) ? snapshot.subjects : [];
  const safeMarks = Array.isArray(snapshot?.marks) ? snapshot.marks : [];
  const safeFolders = Array.isArray(snapshot?.classFolders) ? snapshot.classFolders : [];
  const safeTimetable = Array.isArray(snapshot?.timetable) ? snapshot.timetable : [];
  const activeStudents = safeStudents.filter(
    (s) => s && !s.deletedAt && s.registrationStatus === 'Active',
  );
  const activeSubjects = safeSubjects.filter((s) => s && s.status !== 'archived');
  const markIndex = new Set<string>();
  for (const m of safeMarks) {
    if (
      m &&
      !m.deletedAt &&
      m.academicYear === settings?.academicYear &&
      m.semester === settings?.activeSemester
    ) {
      markIndex.add(`${m.folderId}::${m.subjectId}::${m.studentId}`);
    }
  }

  let expectedSlots = 0;
  let recordedSlots = 0;
  const sectionGaps: Array<{
    folderId: string;
    sectionCode: string;
    missingMarkSlots: number;
    expectedSlots: number;
    unstaffedSubjects: number;
  }> = [];

  for (const folder of safeFolders) {
    if (!folder) continue;
    const stList = activeStudents.filter((s) => s.folderId === folder.id);
    const applicableSubs = activeSubjects.filter((sub) =>
      subjectAppliesToFolder(sub, folder.grade, folder.stream, folder.id),
    );
    let folderMissing = 0;
    let folderExpected = 0;
    for (const sub of applicableSubs) {
      for (const st of stList) {
        expectedSlots += 1;
        folderExpected += 1;
        if (markIndex.has(`${folder.id}::${sub.id}::${st.id}`)) {
          recordedSlots += 1;
        } else {
          folderMissing += 1;
        }
      }
    }

    const assignedSubIds = new Set<string>();
    for (const slot of safeTimetable) {
      if (slot && slot.folderId === folder.id && slot.teacherId && slot.subjectId) {
        assignedSubIds.add(slot.subjectId);
      }
    }
    const unstaffedSubjects = applicableSubs.filter((sub) => !assignedSubIds.has(sub.id)).length;

    const sectionCode = `G${folder.grade}${folder.section}${
      folder.stream === 'Natural Science' ? '-N' : folder.stream === 'Social Science' ? '-S' : ''
    }`;
    if (folderMissing > 0 || unstaffedSubjects > 0) {
      sectionGaps.push({
        folderId: folder.id,
        sectionCode,
        missingMarkSlots: folderMissing,
        expectedSlots: folderExpected,
        unstaffedSubjects,
      });
    }
  }

  sectionGaps.sort((a, b) => b.missingMarkSlots - a.missingMarkSlots);
  const completionPct = expectedSlots > 0 ? Math.round((recordedSlots / expectedSlots) * 100) : 100;

  return {
    expectedSlots,
    recordedSlots,
    missingSlots: Math.max(0, expectedSlots - recordedSlots),
    completionPct,
    sectionGaps: sectionGaps.slice(0, 12),
  };
}

/**
 * Builds the real-time, strictly ZERO-PII Live School Context Snapshot sent to POST /admin/ai-chat.
 * Never includes student/teacher full names, ENR/TCH IDs, oebStuCode, grade8AdmissionCode,
 * FIN, FAN, phone numbers, addresses, mother names, emergency contacts, or credentials.
 */
export function buildLiveSchoolContext(
  snapshot: SchoolDatabaseSnapshot,
  settings: SchoolSettings,
  pendingBreakdown: PendingEnrollmentBreakdown,
  activeAnnouncementCount: number,
  autoSyncEnabled: boolean,
): {
  context: Record<string, unknown>;
  privacyChips: string[];
} {
  const safeStudents = Array.isArray(snapshot?.students) ? snapshot.students : [];
  const safeTeachers = Array.isArray(snapshot?.teachers) ? snapshot.teachers : [];
  const safeSubjects = Array.isArray(snapshot?.subjects) ? snapshot.subjects : [];
  const safeFolders = Array.isArray(snapshot?.classFolders) ? snapshot.classFolders : [];
  const safeTimetable = Array.isArray(snapshot?.timetable) ? snapshot.timetable : [];
  const safeAttendance = Array.isArray(snapshot?.attendance) ? snapshot.attendance : [];
  const safeMarks = Array.isArray(snapshot?.marks) ? snapshot.marks : [];

  const activeStudents = safeStudents.filter(
    (s) => s && !s.deletedAt && s.registrationStatus === 'Active',
  );
  const activeTeachers = safeTeachers.filter(
    (t) => t && !t.deletedAt && t.registrationStatus === 'Active',
  );
  const activeSubjects = safeSubjects.filter((s) => s && s.status !== 'archived');
  const todayGc = todayISO();
  const todayEc = gcToEc(todayGc);
  const passMark = Number(settings?.passMark || 50);

  // Anonymized section code lookup map
  const folderCodeMap = new Map<string, string>();
  const sectionTree = safeFolders
    .filter((f): f is NonNullable<typeof f> => Boolean(f))
    .slice()
    .sort((a, b) => Number(a?.grade ?? 0) - Number(b?.grade ?? 0) || String(a?.section ?? '').localeCompare(String(b?.section ?? '')))
    .slice(0, 40)
    .map((f) => {
      const code = `G${f.grade}${f.section}${
        f.stream === 'Natural Science' ? '-N' : f.stream === 'Social Science' ? '-S' : ''
      }`;
      folderCodeMap.set(f.id, code);
      const inFolder = activeStudents.filter((s) => s.folderId === f.id);
      const female = inFolder.filter((s) => s.gender === 'Female').length;
      return {
        sectionCode: code,
        folderId: f.id,
        grade: f.grade,
        stream: f.stream,
        capacity: Number(f.capacity || 50),
        activeCount: inFolder.length,
        male: inFolder.length - female,
        female,
        hasHomeroom: Boolean(f.homeroomTeacherId),
      };
    });

  // Grade summary
  const byGradeMap = new Map<number, {total: number; male: number; female: number}>();
  for (const s of activeStudents) {
    const cur = byGradeMap.get(s.grade) || {total: 0, male: 0, female: 0};
    cur.total += 1;
    if (s.gender === 'Female') cur.female += 1;
    else cur.male += 1;
    byGradeMap.set(s.grade, cur);
  }
  const byGrade = Array.from(byGradeMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([grade, st]) => ({
      grade: `Grade ${grade}`,
      total: st.total,
      male: st.male,
      female: st.female,
    }));

  // Teacher roster summary (strictly anonymized T-01, T-02... codes)
  const subjectCodeMap = new Map<string, string>();
  for (const sub of activeSubjects) {
    subjectCodeMap.set(sub.id, sub.code || String(sub.name ?? '').slice(0, 12));
  }
  const periodCounts = new Map<string, number>();
  for (const slot of safeTimetable) {
    if (slot && slot.teacherId) {
      periodCounts.set(slot.teacherId, (periodCounts.get(slot.teacherId) || 0) + 1);
    }
  }
  const teacherSummary = activeTeachers.slice(0, 50).map((t, idx) => {
    const assignedCodes = (Array.isArray(t.subjects) ? t.subjects : [])
      .map((sid) => subjectCodeMap.get(sid))
      .filter((c): c is string => Boolean(c))
      .slice(0, 6);
    const homeroomSections = safeFolders
      .filter((f) => f && f.homeroomTeacherId === t.id)
      .map((f) => folderCodeMap.get(f.id) || `G${f.grade}${f.section}`);
    return {
      code: `T-${String(idx + 1).padStart(2, '0')}`,
      subjectCodes: assignedCodes,
      homeroomSections,
      weeklyPeriods: periodCounts.get(t.id) || 0,
    };
  });

  // Attendance rates
  let totalAttRecords = 0;
  let presentAttRecords = 0;
  const attByFolder = new Map<string, {present: number; total: number}>();
  for (const a of safeAttendance) {
    if (!a || a.deletedAt) continue;
    totalAttRecords += 1;
    const isPresent = a.status === 'Present' || a.status === 'Late';
    if (isPresent) presentAttRecords += 1;
    const cur = attByFolder.get(a.folderId) || {present: 0, total: 0};
    cur.total += 1;
    if (isPresent) cur.present += 1;
    attByFolder.set(a.folderId, cur);
  }
  const overallAttendanceRate =
    totalAttRecords > 0 ? Number(((presentAttRecords / totalAttRecords) * 100).toFixed(1)) : null;
  const sectionAttendanceRates = Array.from(attByFolder.entries())
    .map(([folderId, st]) => ({
      sectionCode: folderCodeMap.get(folderId) || 'Section',
      ratePct: st.total > 0 ? Number(((st.present / st.total) * 100).toFixed(1)) : 0,
      records: st.total,
    }))
    .sort((a, b) => a.ratePct - b.ratePct)
    .slice(0, 12);

  // Subject pass/fail averages for active year & semester
  const subStatsMap = new Map<string, {name: string; code: string; sum: number; passed: number; count: number}>();
  let allMarksSum = 0;
  let allMarksPassed = 0;
  let allMarksCount = 0;
  for (const m of safeMarks) {
    if (
      !m ||
      m.deletedAt ||
      m.academicYear !== settings?.academicYear ||
      m.semester !== settings?.activeSemester
    ) {
      continue;
    }
    const sub = activeSubjects.find((s) => s.id === m.subjectId);
    const total = Number(m.total || 0);
    if (!Number.isFinite(total)) continue;
    allMarksSum += total;
    allMarksCount += 1;
    if (total >= passMark) allMarksPassed += 1;
    const cur = subStatsMap.get(m.subjectId) || {
      name: scrubFreeTextForExternalAi(sub?.name || 'Subject', 40),
      code: scrubFreeTextForExternalAi(sub?.code || '', 12),
      sum: 0,
      passed: 0,
      count: 0,
    };
    cur.sum += total;
    cur.count += 1;
    if (total >= passMark) cur.passed += 1;
    subStatsMap.set(m.subjectId, cur);
  }
  const subjectStats = Array.from(subStatsMap.values())
    .filter((s) => s.count > 0)
    .map((s) => ({
      name: s.name,
      code: s.code,
      avg: Number((s.sum / s.count).toFixed(1)),
      passRate: Number(((s.passed / s.count) * 100).toFixed(1)),
      count: s.count,
    }))
    .sort((a, b) => a.passRate - b.passRate)
    .slice(0, 24);

  const readiness = computeLocalTermReadiness(snapshot, settings);
  const femaleCount = activeStudents.filter((s) => s.gender === 'Female').length;
  const oe = settings.onlineEnrollment;
  const feesEtb = {
    newGrade9: Number(oe?.newGrade9FeeEtb ?? oe?.fees?.New ?? 0),
    newTransferred: Number(oe?.newTransferredFeeEtb ?? oe?.fees?.New ?? 0),
    promoted: Number(oe?.promotedFeeEtb ?? oe?.fees?.Promoted ?? 0),
    repeated: Number(oe?.repeatedFeeEtb ?? oe?.fees?.Repeated ?? 0),
  };

  const context: Record<string, unknown> = {
    academicYearEc: settings.academicYear,
    activeSemester: settings.activeSemester,
    todayEc: `${todayEc.year}-${String(todayEc.month).padStart(2, '0')}-${String(todayEc.day).padStart(2, '0')}`,
    todayGc,
    totalActive: activeStudents.length,
    femalePct:
      activeStudents.length > 0
        ? Number(((femaleCount / activeStudents.length) * 100).toFixed(1))
        : 0,
    totalTeachers: activeTeachers.length,
    totalFolders: safeFolders.length,
    overallAttendanceRate,
    overallPassRate:
      allMarksCount > 0 ? Number(((allMarksPassed / allMarksCount) * 100).toFixed(1)) : null,
    totalMarksAvg:
      allMarksCount > 0 ? Number((allMarksSum / allMarksCount).toFixed(1)) : null,
    byGrade,
    sectionTree,
    teacherSummary,
    pendingOnlineEnrollments: pendingBreakdown,
    sectionAttendanceRates,
    subjectStats,
    readinessGaps: readiness,
    activeAnnouncementCount,
    schoolSettings: {
      passMark,
      showDetailedStudentMarks: Boolean(settings.showDetailedStudentMarks),
      assistantDefaultLang: settings.assistantDefaultLang || 'om',
      autoSyncEnabled,
      feesEtb,
    },
  };

  return {
    context,
    privacyChips: [
      `Year ${settings.academicYear} (${settings.activeSemester})`,
      `${sectionTree.length} sections`,
      `${teacherSummary.length} anonymous staff loads`,
      `${subjectStats.length} subject averages`,
      `${pendingBreakdown.total} pending applications`,
      `Zero names, IDs, FIN/FAN, phones, or passwords`,
    ],
  };
}
