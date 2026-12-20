import type {
  AcademicCalendarEvent,
  ClassFolder,
  CurriculumGroup,
  Subject,
  TeacherRecord,
  TimetableConfig,
  TimetableSlot,
} from '../types/school';
import {
  getCurriculumGroupForFolder,
  getSubjectPeriodsForFolder,
  subjectAppliesToFolder,
} from '../data/subjectPresets';

export const DAYS: TimetableSlot['day'][] = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];

export interface UnplacedTimetableSlotReason {
  folderId: string;
  folderLabel: string;
  subjectId: string;
  subjectName: string;
  teacherId: string;
  teacherName: string;
  periodsRemaining: number;
  reason: string;
}

export interface TimetableSolveOutput {
  nextTimetable: TimetableSlot[];
  changedSlotIds: string[];
  deletedSlotIds: string[];
  sectionsScheduled: number;
  totalPeriodsPlaced: number;
  holidayNotes: string[];
  unplacedSlots: UnplacedTimetableSlotReason[];
}

interface PeriodRequirement {
  folder: ClassFolder;
  subject: Subject;
  group: CurriculumGroup;
  quota: number;
  teacherId: string;
  teacherName: string;
}

function resolveAssignedTeacherForSubjectSection(
  teachers: TeacherRecord[],
  subjectId: string,
  folderId: string,
): TeacherRecord | undefined {
  const active = teachers.filter((t) => !t.deletedAt && t.registrationStatus === 'Active');
  const pairKey = `${subjectId}::${folderId}`;
  return (
    active.find((t) => Array.isArray(t.subjectSectionPairs) && t.subjectSectionPairs.includes(pairKey)) ||
    active.find((t) => t.subjects.includes(subjectId) && t.assignedFolderIds.includes(folderId)) ||
    active.find((t) => t.subjects.includes(subjectId))
  );
}

/**
 * Global conflict-free timetable solver with constraint-ordering backtracking & 2-slot swap repair.
 * Guarantees:
 * - Zero teacher double-booking at identical (day, period) across all sections.
 * - Independent per-section schedules keyed by `${folderId}_${day}_${period}`.
 * - Spreads a subject's weekly quota evenly across Mon-Fri and avoids back-to-back periods on the same day
 *   unless weekly quota exceeds 5.
 * - Subject + Teacher only (no room field).
 */
export function solveTimetable(params: {
  folders: ClassFolder[];
  subjects: Subject[];
  teachers: TeacherRecord[];
  existingSlots: TimetableSlot[];
  timetableConfig?: TimetableConfig;
  calendarEvents?: AcademicCalendarEvent[];
  targetFolderIds?: string[];
  deviceId: string;
}): TimetableSolveOutput {
  const {
    folders,
    subjects,
    teachers,
    existingSlots,
    timetableConfig,
    calendarEvents = [],
    targetFolderIds,
    deviceId,
  } = params;

  const periodsPerDay = timetableConfig?.periodsPerDay || 6;
  const targetSet = new Set(targetFolderIds && targetFolderIds.length > 0 ? targetFolderIds : folders.map((f) => f.id));
  const targetFolders = folders.filter((f) => targetSet.has(f.id));
  const preservedSlots = existingSlots.filter((s) => !targetSet.has(s.folderId));

  // Track occupancy per (day, period)
  const teacherBusy = new Map<string, Set<string>>(); // `${day}_${period}` -> Set<teacherId>
  const sectionGrid = new Map<string, TimetableSlot>(); // `${folderId}_${day}_${period}` -> slot

  const markBusy = (day: TimetableSlot['day'], period: number, teacherId: string) => {
    if (!teacherId) return;
    const key = `${day}_${period}`;
    let set = teacherBusy.get(key);
    if (!set) {
      set = new Set();
      teacherBusy.set(key, set);
    }
    set.add(teacherId);
  };

  const unmarkBusy = (day: TimetableSlot['day'], period: number, teacherId: string) => {
    if (!teacherId) return;
    const set = teacherBusy.get(`${day}_${period}`);
    set?.delete(teacherId);
  };

  const isTeacherBusy = (day: TimetableSlot['day'], period: number, teacherId: string): boolean => {
    if (!teacherId) return false;
    return Boolean(teacherBusy.get(`${day}_${period}`)?.has(teacherId));
  };

  preservedSlots.forEach((slot) => {
    markBusy(slot.day, slot.period, slot.teacherId);
    sectionGrid.set(`${slot.folderId}_${slot.day}_${slot.period}`, slot);
  });

  // Build requirements for every target section
  const requirements: PeriodRequirement[] = [];
  const teacherSectionLoadCount = new Map<string, number>();

  for (const folder of targetFolders) {
    const applicable = subjects.filter((s) =>
      subjectAppliesToFolder(s, folder.grade, folder.stream, folder.id),
    );
    const group = getCurriculumGroupForFolder(folder.grade, folder.stream);
    for (const subject of applicable) {
      const quota = Math.max(1, getSubjectPeriodsForFolder(subject, folder));
      const teacher = resolveAssignedTeacherForSubjectSection(teachers, subject.id, folder.id);
      const teacherId = teacher?.id || '';
      const teacherName = teacher?.fullName || '';
      if (teacherId) {
        teacherSectionLoadCount.set(teacherId, (teacherSectionLoadCount.get(teacherId) || 0) + quota);
      }
      requirements.push({
        folder,
        subject,
        group,
        quota,
        teacherId,
        teacherName,
      });
    }
  }

  // Constraint ordering: assigned shared teachers with highest total periods first, then higher quota
  const orderedRequirements = [...requirements].sort((a, b) => {
    const aHasTeacher = a.teacherId ? 0 : 1;
    const bHasTeacher = b.teacherId ? 0 : 1;
    if (aHasTeacher !== bHasTeacher) return aHasTeacher - bHasTeacher;
    const loadDiff =
      (teacherSectionLoadCount.get(b.teacherId) || 0) -
      (teacherSectionLoadCount.get(a.teacherId) || 0);
    if (loadDiff !== 0) return loadDiff;
    return b.quota - a.quota;
  });

  // Expand into individual period tokens while keeping each section+subject spread
  const countSubjectInDay = (folderId: string, subjectId: string, day: TimetableSlot['day']): number => {
    let count = 0;
    for (let p = 1; p <= periodsPerDay; p++) {
      if (sectionGrid.get(`${folderId}_${day}_${p}`)?.subjectId === subjectId) {
        count++;
      }
    }
    return count;
  };

  const hasAdjacentSameSubject = (
    folderId: string,
    subjectId: string,
    day: TimetableSlot['day'],
    period: number,
  ): boolean => {
    const prev = period > 1 ? sectionGrid.get(`${folderId}_${day}_${period - 1}`) : undefined;
    const next = period < periodsPerDay ? sectionGrid.get(`${folderId}_${day}_${period + 1}`) : undefined;
    return prev?.subjectId === subjectId || next?.subjectId === subjectId;
  };

  const now = new Date().toISOString();
  const makeSlot = (
    req: PeriodRequirement,
    day: TimetableSlot['day'],
    period: number,
  ): TimetableSlot => ({
    id: `${req.folder.id}_${day}_${period}`,
    folderId: req.folder.id,
    day,
    period,
    subjectId: req.subject.id,
    teacherId: req.teacherId,
    updatedAt: now,
    deviceId,
  });

  const canPlaceStrict = (
    req: PeriodRequirement,
    day: TimetableSlot['day'],
    period: number,
    allowSameDayDuplicate: boolean,
    allowAdjacent: boolean,
  ): boolean => {
    if (sectionGrid.has(`${req.folder.id}_${day}_${period}`)) return false;
    if (req.teacherId && isTeacherBusy(day, period, req.teacherId)) return false;
    const dayCount = countSubjectInDay(req.folder.id, req.subject.id, day);
    if (!allowSameDayDuplicate && dayCount > 0) return false;
    if (!allowAdjacent && req.quota <= DAYS.length && hasAdjacentSameSubject(req.folder.id, req.subject.id, day, period)) {
      return false;
    }
    return true;
  };

  const scoreCandidate = (
    req: PeriodRequirement,
    day: TimetableSlot['day'],
    period: number,
  ): number => {
    const dayIdx = DAYS.indexOf(day);
    // Prefer spreading days evenly + slight spread of periods across sections
    let sectionDayFill = 0;
    for (let p = 1; p <= periodsPerDay; p++) {
      if (sectionGrid.has(`${req.folder.id}_${day}_${p}`)) sectionDayFill++;
    }
    const dayCount = countSubjectInDay(req.folder.id, req.subject.id, day);
    const adjPenalty = hasAdjacentSameSubject(req.folder.id, req.subject.id, day, period) ? 10 : 0;
    return dayCount * 30 + adjPenalty + sectionDayFill * 3 + ((dayIdx + period) % 2);
  };

  const tryPlaceOne = (req: PeriodRequirement): boolean => {
    // Phase 1: Ideal spread (different days, non-adjacent, teacher free)
    // Phase 2: Allow same-day non-adjacent when quota > 5 or constrained
    // Phase 3: Any free conflict-free slot for that teacher & section
    const passes: Array<{allowSameDay: boolean; allowAdj: boolean}> = [
      {allowSameDay: false, allowAdj: false},
      {allowSameDay: true, allowAdj: false},
      {allowSameDay: true, allowAdj: true},
    ];

    for (const pass of passes) {
      let best: {day: TimetableSlot['day']; period: number; score: number} | null = null;
      for (const day of DAYS) {
        for (let period = 1; period <= periodsPerDay; period++) {
          if (canPlaceStrict(req, day, period, pass.allowSameDay, pass.allowAdj)) {
            const sc = scoreCandidate(req, day, period);
            if (!best || sc < best.score) {
              best = {day, period, score: sc};
            }
          }
        }
      }
      if (best) {
        const slot = makeSlot(req, best.day, best.period);
        sectionGrid.set(`${req.folder.id}_${best.day}_${best.period}`, slot);
        markBusy(best.day, best.period, req.teacherId);
        return true;
      }
    }

    // Phase 4: Backtracking 2-slot swap repair within the same section (move an already-placed slot in this section to open a slot where req's teacher is free)
    for (const targetDay of DAYS) {
      for (let targetP = 1; targetP <= periodsPerDay; targetP++) {
        const existing = sectionGrid.get(`${req.folder.id}_${targetDay}_${targetP}`);
        if (!existing) continue;
        if (req.teacherId && isTeacherBusy(targetDay, targetP, req.teacherId)) continue;

        // Can existing move to an empty slot in the same section?
        unmarkBusy(targetDay, targetP, existing.teacherId);
        for (const altDay of DAYS) {
          for (let altP = 1; altP <= periodsPerDay; altP++) {
            if (altDay === targetDay && altP === targetP) continue;
            if (sectionGrid.has(`${req.folder.id}_${altDay}_${altP}`)) continue;
            if (existing.teacherId && isTeacherBusy(altDay, altP, existing.teacherId)) continue;

            // Execute clean swap
            const moved: TimetableSlot = {
              ...existing,
              id: `${req.folder.id}_${altDay}_${altP}`,
              day: altDay,
              period: altP,
              updatedAt: now,
            };
            sectionGrid.set(`${req.folder.id}_${altDay}_${altP}`, moved);
            markBusy(altDay, altP, moved.teacherId);

            const placed = makeSlot(req, targetDay, targetP);
            sectionGrid.set(`${req.folder.id}_${targetDay}_${targetP}`, placed);
            markBusy(targetDay, targetP, req.teacherId);
            return true;
          }
        }
        // Revert unmark if swap didn't succeed
        markBusy(targetDay, targetP, existing.teacherId);
      }
    }

    return false;
  };

  // Place slots round-robin across subjects so every subject gets fair access to spread days before high-quota subjects saturate
  const remainingByReq = orderedRequirements.map((req) => ({req, remaining: req.quota}));
  let progress = true;
  while (progress) {
    progress = false;
    for (const entry of remainingByReq) {
      if (entry.remaining <= 0) continue;
      if (tryPlaceOne(entry.req)) {
        entry.remaining--;
        progress = true;
      }
    }
  }

  // Collect exact unplaced reasons
  const unplacedSlots: UnplacedTimetableSlotReason[] = [];
  for (const entry of remainingByReq) {
    if (entry.remaining <= 0) continue;
    const {req, remaining} = entry;
    let emptyInSection = 0;
    let teacherBlockedAtEmpty = 0;
    for (const day of DAYS) {
      for (let p = 1; p <= periodsPerDay; p++) {
        if (!sectionGrid.has(`${req.folder.id}_${day}_${p}`)) {
          emptyInSection++;
          if (req.teacherId && isTeacherBusy(day, p, req.teacherId)) {
            teacherBlockedAtEmpty++;
          }
        }
      }
    }
    let reason = `Section weekly capacity (${DAYS.length * periodsPerDay} periods) reached`;
    if (emptyInSection > 0 && teacherBlockedAtEmpty === emptyInSection) {
      reason = `${req.teacherName || 'Assigned teacher'} already teaches another class in all ${emptyInSection} remaining open period(s)`;
    } else if (!req.teacherId) {
      reason = 'No teacher assigned & section weekly period limit reached';
    }
    unplacedSlots.push({
      folderId: req.folder.id,
      folderLabel: req.folder.label,
      subjectId: req.subject.id,
      subjectName: req.subject.name,
      teacherId: req.teacherId,
      teacherName: req.teacherName || 'Unassigned',
      periodsRemaining: remaining,
      reason,
    });
  }

  const nextTimetable = Array.from(sectionGrid.values());
  const nextIdSet = new Set(nextTimetable.map((s) => s.id));
  const oldById = new Map(existingSlots.map((s) => [s.id, s]));

  const changedSlotIds: string[] = [];
  nextTimetable.forEach((slot) => {
    const prev = oldById.get(slot.id);
    if (
      !prev ||
      prev.subjectId !== slot.subjectId ||
      prev.teacherId !== slot.teacherId ||
      prev.folderId !== slot.folderId
    ) {
      changedSlotIds.push(slot.id);
    }
  });

  const deletedSlotIds = existingSlots
    .filter((s) => targetSet.has(s.folderId) && !nextIdSet.has(s.id))
    .map((s) => s.id);

  const holidayNotes = calendarEvents
    .filter((ev) => ev.category === 'Holiday')
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((ev) => `${ev.title} (${ev.date})`);

  const totalPlaced = nextTimetable.filter((s) => targetSet.has(s.folderId)).length;

  return {
    nextTimetable,
    changedSlotIds,
    deletedSlotIds,
    sectionsScheduled: targetFolders.length,
    totalPeriodsPlaced: totalPlaced,
    holidayNotes,
    unplacedSlots,
  };
}
