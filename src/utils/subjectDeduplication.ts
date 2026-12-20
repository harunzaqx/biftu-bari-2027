import type {
  AttendanceRecord,
  CurriculumGroup,
  MarkRecord,
  Subject,
  TeacherRecord,
  TimetableSlot,
} from '../types/school';
import {
  CANONICAL_SHARED_PRESETS,
  curriculumGroupsToScopes,
  deriveGradesAndStreamFromGroups,
  scopesToCurriculumGroups,
} from '../data/subjectPresets';

export interface SubjectDedupResult {
  changed: boolean;
  subjects: Subject[];
  marks: MarkRecord[];
  attendance: AttendanceRecord[];
  timetable: TimetableSlot[];
  teachers: TeacherRecord[];
  updatedSubjectIds: string[];
  deletedSubjectIds: string[];
  updatedMarkIds: string[];
  updatedAttendanceIds: string[];
  updatedTimetableIds: string[];
  updatedTeacherIds: string[];
  idMap: Record<string, string>;
}

const CANONICAL_BY_NORMALIZED: Record<
  string,
  {id: string; name: string; code: string; forcedExcludeGroups?: CurriculumGroup[]}
> = {
  mathematics: {id: 'MATH', name: 'Mathematics', code: 'MTH'},
  math: {id: 'MATH', name: 'Mathematics', code: 'MTH'},
  maths: {id: 'MATH', name: 'Mathematics', code: 'MTH'},

  english: {id: 'ENG', name: 'English', code: 'ENG'},
  eng: {id: 'ENG', name: 'English', code: 'ENG'},

  'afaan oromo': {id: 'AFO', name: 'Afaan Oromo', code: 'AFO'},
  'afaan oromoo': {id: 'AFO', name: 'Afaan Oromo', code: 'AFO'},
  'afan oromo': {id: 'AFO', name: 'Afaan Oromo', code: 'AFO'},
  oromoo: {id: 'AFO', name: 'Afaan Oromo', code: 'AFO'},
  oromo: {id: 'AFO', name: 'Afaan Oromo', code: 'AFO'},

  amharic: {id: 'AMH', name: 'Amharic', code: 'AMH'},
  amh: {id: 'AMH', name: 'Amharic', code: 'AMH'},

  physics: {id: 'PHY', name: 'Physics', code: 'PHY', forcedExcludeGroups: ['G11_12_SOCIAL']},
  phy: {id: 'PHY', name: 'Physics', code: 'PHY', forcedExcludeGroups: ['G11_12_SOCIAL']},

  chemistry: {id: 'CHEM', name: 'Chemistry', code: 'CHM', forcedExcludeGroups: ['G11_12_SOCIAL']},
  chem: {id: 'CHEM', name: 'Chemistry', code: 'CHM', forcedExcludeGroups: ['G11_12_SOCIAL']},
  chm: {id: 'CHEM', name: 'Chemistry', code: 'CHM', forcedExcludeGroups: ['G11_12_SOCIAL']},

  biology: {id: 'BIO', name: 'Biology', code: 'BIO', forcedExcludeGroups: ['G11_12_SOCIAL']},
  bio: {id: 'BIO', name: 'Biology', code: 'BIO', forcedExcludeGroups: ['G11_12_SOCIAL']},

  agriculture: {
    id: 'AGR',
    name: 'Agriculture',
    code: 'AGR',
    forcedExcludeGroups: ['G9_10', 'G11_12_SOCIAL'],
  },
  agr: {
    id: 'AGR',
    name: 'Agriculture',
    code: 'AGR',
    forcedExcludeGroups: ['G9_10', 'G11_12_SOCIAL'],
  },
  'general agriculture': {
    id: 'AGR',
    name: 'Agriculture',
    code: 'AGR',
    forcedExcludeGroups: ['G9_10', 'G11_12_SOCIAL'],
  },

  'technical drawing': {
    id: 'TD',
    name: 'Technical Drawing',
    code: 'TD',
    forcedExcludeGroups: ['G9_10', 'G11_12_SOCIAL'],
  },
  td: {
    id: 'TD',
    name: 'Technical Drawing',
    code: 'TD',
    forcedExcludeGroups: ['G9_10', 'G11_12_SOCIAL'],
  },

  history: {id: 'HIST', name: 'History', code: 'HIS', forcedExcludeGroups: ['G11_12_NATURAL']},
  hist: {id: 'HIST', name: 'History', code: 'HIS', forcedExcludeGroups: ['G11_12_NATURAL']},
  his: {id: 'HIST', name: 'History', code: 'HIS', forcedExcludeGroups: ['G11_12_NATURAL']},

  geography: {id: 'GEO', name: 'Geography', code: 'GEO', forcedExcludeGroups: ['G11_12_NATURAL']},
  geo: {id: 'GEO', name: 'Geography', code: 'GEO', forcedExcludeGroups: ['G11_12_NATURAL']},

  economics: {id: 'ECON', name: 'Economics', code: 'ECO', forcedExcludeGroups: ['G11_12_NATURAL']},
  econ: {id: 'ECON', name: 'Economics', code: 'ECO', forcedExcludeGroups: ['G11_12_NATURAL']},
  eco: {id: 'ECON', name: 'Economics', code: 'ECO', forcedExcludeGroups: ['G11_12_NATURAL']},

  citizenship: {id: 'CIV', name: 'Citizenship Education', code: 'CIV'},
  'citizenship education': {id: 'CIV', name: 'Citizenship Education', code: 'CIV'},
  civ: {id: 'CIV', name: 'Citizenship Education', code: 'CIV'},
  cit: {id: 'CIV', name: 'Citizenship Education', code: 'CIV'},
  civics: {id: 'CIV', name: 'Citizenship Education', code: 'CIV'},
  'civic and ethical education': {id: 'CIV', name: 'Citizenship Education', code: 'CIV'},
  'civics and ethical education': {id: 'CIV', name: 'Citizenship Education', code: 'CIV'},

  ict: {id: 'ICT', name: 'Information Technology', code: 'ICT'},
  it: {id: 'ICT', name: 'Information Technology', code: 'ICT'},
  'information technology': {id: 'ICT', name: 'Information Technology', code: 'ICT'},
  'information communication technology': {
    id: 'ICT',
    name: 'Information Technology',
    code: 'ICT',
  },

  hpe: {id: 'HPE', name: 'Health and Physical Education', code: 'HPE', forcedExcludeGroups: ['G11_12_NATURAL', 'G11_12_SOCIAL']},
  'health and physical education': {
    id: 'HPE',
    name: 'Health and Physical Education',
    code: 'HPE',
    forcedExcludeGroups: ['G11_12_NATURAL', 'G11_12_SOCIAL'],
  },
  'physical education': {
    id: 'HPE',
    name: 'Health and Physical Education',
    code: 'HPE',
    forcedExcludeGroups: ['G11_12_NATURAL', 'G11_12_SOCIAL'],
  },
};

export function stripSubjectCodeSuffix(rawCode: string): string {
  return (rawCode || '')
    .trim()
    .replace(/[-_]\d+\b/g, '')
    .replace(/[-_](?:nat|soc|ns|ss|g\d+)\b/gi, '')
    .trim()
    .toUpperCase();
}

export function normalizeSubjectBaseKey(rawNameOrCode: string): string {
  return (rawNameOrCode || '')
    .replace(/&/g, ' and ')
    .replace(/\((grade|g)\s*\d+(?:\s*[-–]\s*\d+)?[^)]*\)/gi, ' ')
    .replace(/[-_]\d+\b/gi, ' ')
    .replace(/[-_](nat|soc|ns|ss|g\d+)\b/gi, ' ')
    .replace(/\b(grade|g)\s*\d+\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function canonicalizeSubjectName(rawName: string): string {
  const key = normalizeSubjectBaseKey(rawName);
  const matched = CANONICAL_BY_NORMALIZED[key];
  if (matched) return matched.name;
  return rawName
    .replace(/&/g, ' and ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function inferCanonicalSubjectMeta(sub: Pick<Subject, 'id' | 'code' | 'name'>): {
  canonicalId?: string;
  canonicalName: string;
  canonicalCode: string;
  forcedExcludeGroups: CurriculumGroup[];
} {
  const byName = CANONICAL_BY_NORMALIZED[normalizeSubjectBaseKey(sub.name)];
  const byId = CANONICAL_BY_NORMALIZED[normalizeSubjectBaseKey(sub.id)];
  const byCode = CANONICAL_BY_NORMALIZED[normalizeSubjectBaseKey(sub.code)];
  const matched = byName || byId || byCode;
  if (matched) {
    return {
      canonicalId: matched.id,
      canonicalName: matched.name,
      canonicalCode: matched.code,
      forcedExcludeGroups: matched.forcedExcludeGroups || [],
    };
  }
  return {
    canonicalId: undefined,
    canonicalName: canonicalizeSubjectName(sub.name),
    canonicalCode: stripSubjectCodeSuffix(sub.code) || sub.code,
    forcedExcludeGroups: [],
  };
}

export function inferCurriculumGroups(
  sub: Subject,
  forcedExcludeGroups: CurriculumGroup[] = [],
): CurriculumGroup[] {
  const set = new Set<CurriculumGroup>();

  if (Array.isArray(sub.curriculumGroups) && sub.curriculumGroups.length > 0) {
    sub.curriculumGroups.forEach((g) => set.add(g));
  } else if (Array.isArray(sub.applicableScopes) && sub.applicableScopes.length > 0) {
    scopesToCurriculumGroups(sub.applicableScopes).forEach((g) => set.add(g));
  } else {
    const grades = Array.isArray(sub.grades) ? sub.grades : [];
    if (grades.includes(9) || grades.includes(10)) {
      set.add('G9_10');
    }
    if (grades.includes(11) || grades.includes(12)) {
      if (sub.stream === 'Natural Science') set.add('G11_12_NATURAL');
      else if (sub.stream === 'Social Science') set.add('G11_12_SOCIAL');
      else {
        set.add('G11_12_NATURAL');
        set.add('G11_12_SOCIAL');
      }
    }
  }

  // Ensure canonical rules strip forbidden groups (e.g., no AGR in Grades 9–10, no HIST/GEO/ECON in Natural, no PHY/CHEM/BIO/TD in Social)
  forcedExcludeGroups.forEach((ex) => set.delete(ex));

  // If canonical preset exists and record ended up with zero groups after stripping, use preset default groups
  const meta = inferCanonicalSubjectMeta(sub);
  if (meta.canonicalId && set.size === 0) {
    const preset = CANONICAL_SHARED_PRESETS.find((p) => p.id === meta.canonicalId);
    preset?.curriculumGroups.forEach((g) => set.add(g));
  }

  return Array.from(set);
}

export function deduplicateAndMigrateSubjects(input: {
  subjects: Subject[];
  marks: MarkRecord[];
  attendance: AttendanceRecord[];
  timetable: TimetableSlot[];
  teachers: TeacherRecord[];
}): SubjectDedupResult {
  const oldSubjects = input.subjects || [];
  if (oldSubjects.length === 0) {
    return {
      changed: false,
      subjects: [],
      marks: input.marks || [],
      attendance: input.attendance || [],
      timetable: input.timetable || [],
      teachers: input.teachers || [],
      updatedSubjectIds: [],
      deletedSubjectIds: [],
      updatedMarkIds: [],
      updatedAttendanceIds: [],
      updatedTimetableIds: [],
      updatedTeacherIds: [],
      idMap: {},
    };
  }

  const survivingByKey = new Map<string, Subject>();
  const idMap: Record<string, string> = {};
  const updatedSubjectIds = new Set<string>();
  const deletedSubjectIds = new Set<string>();
  let changed = false;

  const markIdSet = new Set((input.marks || []).map((m) => m.subjectId));

  // First pass: prefer official canonical ID record (e.g. MATH, ENG, AFO, AGR, HPE, CIV, ICT, ECON)
  const sorted = [...oldSubjects].sort((a, b) => {
    const aMeta = inferCanonicalSubjectMeta(a);
    const bMeta = inferCanonicalSubjectMeta(b);
    const aIsCanonId = aMeta.canonicalId === a.id ? 0 : 1;
    const bIsCanonId = bMeta.canonicalId === b.id ? 0 : 1;
    if (aIsCanonId !== bIsCanonId) return aIsCanonId - bIsCanonId;
    const aHasMarks = markIdSet.has(a.id) ? 0 : 1;
    const bHasMarks = markIdSet.has(b.id) ? 0 : 1;
    return aHasMarks - bHasMarks;
  });

  const now = new Date().toISOString();

  for (const sub of sorted) {
    const meta = inferCanonicalSubjectMeta(sub);
    const canonKey = meta.canonicalId || `custom:${normalizeSubjectBaseKey(sub.name)}`;
    const strippedId = stripSubjectCodeSuffix(sub.id) || sub.id;
    const targetId = meta.canonicalId || strippedId;
    const rawGroups = inferCurriculumGroups(sub, meta.forcedExcludeGroups);

    // Special canonical repair: seed G9_10 on ECON if missing (curriculum mandates ECON in G9_10 too)
    const preset = meta.canonicalId
      ? CANONICAL_SHARED_PRESETS.find((p) => p.id === meta.canonicalId)
      : undefined;
    if (meta.canonicalId === 'ECON' && !rawGroups.includes('G9_10')) {
      rawGroups.push('G9_10');
    }

    const existing = survivingByKey.get(canonKey);
    if (!existing) {
      const mergedByGroup: Partial<Record<CurriculumGroup, number>> = {
        ...(preset?.periodsPerWeekByGroup || {}),
        ...(sub.periodsPerWeekByGroup || {}),
      };
      const groups = rawGroups.length > 0 ? rawGroups : preset?.curriculumGroups || [];
      const scopes = curriculumGroupsToScopes(groups);
      const {grades, stream} = deriveGradesAndStreamFromGroups(groups);

      const normalizedSub: Subject = {
        ...sub,
        id: targetId,
        subjectId: targetId,
        name: meta.canonicalName,
        code: meta.canonicalCode || sub.code,
        curriculumGroups: groups,
        applicableScopes: scopes,
        periodsPerWeekByGroup: mergedByGroup,
        includedSectionIds: sub.includedSectionIds ? Array.from(new Set(sub.includedSectionIds)) : [],
        excludedSectionIds: sub.excludedSectionIds ? Array.from(new Set(sub.excludedSectionIds)) : [],
        grades,
        stream,
        weeklyPeriods: sub.weeklyPeriods || preset?.weeklyPeriods || 3,
      };

      const recordMutated =
        sub.id !== normalizedSub.id ||
        sub.name !== normalizedSub.name ||
        sub.code !== normalizedSub.code ||
        JSON.stringify(sub.curriculumGroups || []) !== JSON.stringify(normalizedSub.curriculumGroups) ||
        JSON.stringify(sub.applicableScopes || []) !== JSON.stringify(normalizedSub.applicableScopes);

      if (recordMutated) {
        normalizedSub.updatedAt = now;
        changed = true;
        updatedSubjectIds.add(normalizedSub.id);
      }

      survivingByKey.set(canonKey, normalizedSub);
      idMap[sub.id] = normalizedSub.id;
      if (sub.id !== normalizedSub.id) {
        deletedSubjectIds.add(sub.id);
        changed = true;
      }
    } else {
      changed = true;
      const unionGroups = Array.from(
        new Set([...(existing.curriculumGroups || []), ...rawGroups]),
      ).filter((g) => !meta.forcedExcludeGroups.includes(g));
      const unionScopes = curriculumGroupsToScopes(unionGroups);
      const {grades, stream} = deriveGradesAndStreamFromGroups(unionGroups);
      const mergedPeriodsByGroup: Partial<Record<CurriculumGroup, number>> = {
        ...(existing.periodsPerWeekByGroup || {}),
        ...(sub.periodsPerWeekByGroup || {}),
      };
      const mergedIncluded = Array.from(
        new Set([...(existing.includedSectionIds || []), ...(sub.includedSectionIds || [])]),
      );
      const mergedExcluded = Array.from(
        new Set([...(existing.excludedSectionIds || []), ...(sub.excludedSectionIds || [])]),
      ).filter((id) => !mergedIncluded.includes(id));

      const mergedSub: Subject = {
        ...existing,
        curriculumGroups: unionGroups,
        applicableScopes: unionScopes,
        periodsPerWeekByGroup: mergedPeriodsByGroup,
        periodsPerWeekByScope: {
          ...(existing.periodsPerWeekByScope || {}),
          ...(sub.periodsPerWeekByScope || {}),
        },
        includedSectionIds: mergedIncluded,
        excludedSectionIds: mergedExcluded,
        grades,
        stream,
        weeklyPeriods: Math.max(existing.weeklyPeriods || 0, sub.weeklyPeriods || 0) || existing.weeklyPeriods,
        updatedAt: now,
      };
      survivingByKey.set(canonKey, mergedSub);
      updatedSubjectIds.add(existing.id);
      idMap[sub.id] = existing.id;
      if (sub.id !== existing.id) {
        deletedSubjectIds.add(sub.id);
      }
    }
  }

  let dedupedSubjects = Array.from(survivingByKey.values());

  // Ensure all 13 canonical G9_10 General Secondary subjects exist when G9_10 catalog exists
  const hasG910Subjects = dedupedSubjects.some((s) => s.curriculumGroups?.includes('G9_10'));
  if (hasG910Subjects) {
    const requiredG910 = CANONICAL_SHARED_PRESETS.filter((p) =>
      p.curriculumGroups.includes('G9_10'),
    );
    for (const preset of requiredG910) {
      const existing = dedupedSubjects.find((s) => s.id === preset.id);
      if (!existing) {
        const seeded: Subject = {
          ...preset,
          subjectId: preset.id,
          includedSectionIds: [],
          excludedSectionIds: [],
          status: 'active',
          updatedAt: now,
        };
        dedupedSubjects.push(seeded);
        updatedSubjectIds.add(preset.id);
        changed = true;
      } else if (!existing.curriculumGroups?.includes('G9_10')) {
        const nextGroups = Array.from(
          new Set<CurriculumGroup>([...(existing.curriculumGroups || []), 'G9_10']),
        );
        const {grades, stream} = deriveGradesAndStreamFromGroups(nextGroups);
        existing.curriculumGroups = nextGroups;
        existing.applicableScopes = curriculumGroupsToScopes(nextGroups);
        existing.grades = grades;
        existing.stream = stream;
        existing.updatedAt = now;
        updatedSubjectIds.add(existing.id);
        changed = true;
      }
    }
  }

  // Ensure no orphan IDs in deletedSubjectIds collide with surviving IDs
  const survivingIdSet = new Set(dedupedSubjects.map((s) => s.id));
  for (const id of Array.from(deletedSubjectIds)) {
    if (survivingIdSet.has(id)) {
      deletedSubjectIds.delete(id);
    }
  }

  // Remap foreign keys only when needed
  let marks = input.marks || [];
  let attendance = input.attendance || [];
  let timetable = input.timetable || [];
  let teachers = input.teachers || [];

  const updatedMarkIds: string[] = [];
  const updatedAttendanceIds: string[] = [];
  const updatedTimetableIds: string[] = [];
  const updatedTeacherIds: string[] = [];

  const hasIdRemaps = Object.entries(idMap).some(([k, v]) => k !== v);
  if (hasIdRemaps) {
    const remapId = (sid: string) => idMap[sid] || sid;
    marks = marks.map((m) => {
      if (idMap[m.subjectId] && idMap[m.subjectId] !== m.subjectId) {
        updatedMarkIds.push(m.id);
        return {...m, subjectId: remapId(m.subjectId), updatedAt: now};
      }
      return m;
    });
    attendance = attendance.map((a) => {
      if (a.subjectId && idMap[a.subjectId] && idMap[a.subjectId] !== a.subjectId) {
        updatedAttendanceIds.push(a.id);
        return {...a, subjectId: remapId(a.subjectId), updatedAt: now};
      }
      return a;
    });
    timetable = timetable.map((t) => {
      if (idMap[t.subjectId] && idMap[t.subjectId] !== t.subjectId) {
        updatedTimetableIds.push(t.id);
        return {...t, subjectId: remapId(t.subjectId), updatedAt: now};
      }
      return t;
    });
    teachers = teachers.map((tc) => {
      const nextSubjects = Array.from(new Set(tc.subjects.map(remapId)));
      const nextPairs = tc.subjectSectionPairs
        ? Array.from(
            new Set(
              tc.subjectSectionPairs.map((p) => {
                const [sid, fld] = p.split('::');
                return `${remapId(sid)}::${fld}`;
              }),
            ),
          )
        : tc.subjectSectionPairs;
      const teacherChanged =
        JSON.stringify(nextSubjects) !== JSON.stringify(tc.subjects) ||
        JSON.stringify(nextPairs || []) !== JSON.stringify(tc.subjectSectionPairs || []);
      if (teacherChanged) {
        updatedTeacherIds.push(tc.id);
        return {...tc, subjects: nextSubjects, subjectSectionPairs: nextPairs, updatedAt: now};
      }
      return tc;
    });
  }

  return {
    changed,
    subjects: dedupedSubjects,
    marks,
    attendance,
    timetable,
    teachers,
    updatedSubjectIds: Array.from(updatedSubjectIds),
    deletedSubjectIds: Array.from(deletedSubjectIds),
    updatedMarkIds,
    updatedAttendanceIds,
    updatedTimetableIds,
    updatedTeacherIds,
    idMap,
  };
}
