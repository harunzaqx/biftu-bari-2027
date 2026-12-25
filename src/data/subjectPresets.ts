import type {CurriculumGroup, StreamType, Subject} from '../types/school';

export type SubjectGroupKey = CurriculumGroup;

export function getCurriculumGroupForFolder(
  grade: number,
  stream?: StreamType | string,
): CurriculumGroup {
  if (grade === 11 || grade === 12) {
    return stream === 'Social Science' ? 'G11_12_SOCIAL' : 'G11_12_NATURAL';
  }
  return 'G9_10';
}

export function getCurriculumGroupLabel(group: CurriculumGroup): string {
  if (group === 'G9_10') return 'General (Grades 9–10)';
  if (group === 'G11_12_NATURAL') return 'Natural Science (Grades 11–12)';
  return 'Social Science (Grades 11–12)';
}

export function curriculumGroupsToScopes(groups: CurriculumGroup[]): string[] {
  const scopes = new Set<string>();
  groups.forEach((g) => {
    if (g === 'G9_10') {
      scopes.add('Grade 9');
      scopes.add('Grade 10');
    } else if (g === 'G11_12_NATURAL') {
      scopes.add('Grade 11 Natural');
      scopes.add('Grade 12 Natural');
    } else if (g === 'G11_12_SOCIAL') {
      scopes.add('Grade 11 Social');
      scopes.add('Grade 12 Social');
    }
  });
  return Array.from(scopes);
}

export function scopesToCurriculumGroups(scopes: string[]): CurriculumGroup[] {
  const groups = new Set<CurriculumGroup>();
  scopes.forEach((s) => {
    if (s === 'Grade 9' || s === 'Grade 10') groups.add('G9_10');
    if (s === 'Grade 11 Natural' || s === 'Grade 12 Natural' || s === 'Natural Science') {
      groups.add('G11_12_NATURAL');
    }
    if (s === 'Grade 11 Social' || s === 'Grade 12 Social' || s === 'Social Science') {
      groups.add('G11_12_SOCIAL');
    }
    if (s === 'Grade 11' || s === 'Grade 12') {
      groups.add('G11_12_NATURAL');
      groups.add('G11_12_SOCIAL');
    }
  });
  return Array.from(groups);
}

export function deriveGradesAndStreamFromGroups(groups: CurriculumGroup[]): {
  grades: number[];
  stream: 'All' | 'Natural Science' | 'Social Science';
} {
  const grades = new Set<number>();
  if (groups.includes('G9_10')) {
    grades.add(9);
    grades.add(10);
  }
  if (groups.includes('G11_12_NATURAL') || groups.includes('G11_12_SOCIAL')) {
    grades.add(11);
    grades.add(12);
  }
  const hasNat = groups.includes('G11_12_NATURAL');
  const hasSoc = groups.includes('G11_12_SOCIAL');
  const stream: 'All' | 'Natural Science' | 'Social Science' =
    hasNat && !hasSoc && !groups.includes('G9_10')
      ? 'Natural Science'
      : hasSoc && !hasNat && !groups.includes('G9_10')
        ? 'Social Science'
        : 'All';

  return {
    grades: Array.from(grades).sort((a, b) => a - b),
    stream,
  };
}

export interface SubjectPresetSeed {
  id: string;
  code: string;
  name: string;
  curriculumGroups: CurriculumGroup[];
  applicableScopes: string[];
  grades: number[];
  stream: 'All' | 'Natural Science' | 'Social Science';
  weeklyPeriods: number;
  periodsPerWeekByGroup?: Partial<Record<CurriculumGroup, number>>;
}

export const CANONICAL_SHARED_PRESETS: SubjectPresetSeed[] = [
  {
    id: 'MATH',
    code: 'MTH',
    name: 'Mathematics',
    curriculumGroups: ['G9_10', 'G11_12_NATURAL', 'G11_12_SOCIAL'],
    applicableScopes: curriculumGroupsToScopes(['G9_10', 'G11_12_NATURAL', 'G11_12_SOCIAL']),
    grades: [9, 10, 11, 12],
    stream: 'All',
    weeklyPeriods: 5,
    periodsPerWeekByGroup: {G9_10: 5, G11_12_NATURAL: 5, G11_12_SOCIAL: 4},
  },
  {
    id: 'ENG',
    code: 'ENG',
    name: 'English',
    curriculumGroups: ['G9_10', 'G11_12_NATURAL', 'G11_12_SOCIAL'],
    applicableScopes: curriculumGroupsToScopes(['G9_10', 'G11_12_NATURAL', 'G11_12_SOCIAL']),
    grades: [9, 10, 11, 12],
    stream: 'All',
    weeklyPeriods: 5,
    periodsPerWeekByGroup: {G9_10: 5, G11_12_NATURAL: 5, G11_12_SOCIAL: 5},
  },
  {
    id: 'AFO',
    code: 'AFO',
    name: 'Afaan Oromo',
    curriculumGroups: ['G9_10', 'G11_12_NATURAL', 'G11_12_SOCIAL'],
    applicableScopes: curriculumGroupsToScopes(['G9_10', 'G11_12_NATURAL', 'G11_12_SOCIAL']),
    grades: [9, 10, 11, 12],
    stream: 'All',
    weeklyPeriods: 4,
    periodsPerWeekByGroup: {G9_10: 4, G11_12_NATURAL: 3, G11_12_SOCIAL: 4},
  },
  {
    id: 'AMH',
    code: 'AMH',
    name: 'Amharic',
    curriculumGroups: ['G9_10'],
    applicableScopes: curriculumGroupsToScopes(['G9_10']),
    grades: [9, 10],
    stream: 'All',
    weeklyPeriods: 3,
    periodsPerWeekByGroup: {G9_10: 3},
  },
  {
    id: 'PHY',
    code: 'PHY',
    name: 'Physics',
    curriculumGroups: ['G9_10', 'G11_12_NATURAL'],
    applicableScopes: curriculumGroupsToScopes(['G9_10', 'G11_12_NATURAL']),
    grades: [9, 10, 11, 12],
    stream: 'Natural Science',
    weeklyPeriods: 4,
    periodsPerWeekByGroup: {G9_10: 3, G11_12_NATURAL: 4},
  },
  {
    id: 'CHEM',
    code: 'CHM',
    name: 'Chemistry',
    curriculumGroups: ['G9_10', 'G11_12_NATURAL'],
    applicableScopes: curriculumGroupsToScopes(['G9_10', 'G11_12_NATURAL']),
    grades: [9, 10, 11, 12],
    stream: 'Natural Science',
    weeklyPeriods: 4,
    periodsPerWeekByGroup: {G9_10: 3, G11_12_NATURAL: 4},
  },
  {
    id: 'BIO',
    code: 'BIO',
    name: 'Biology',
    curriculumGroups: ['G9_10', 'G11_12_NATURAL'],
    applicableScopes: curriculumGroupsToScopes(['G9_10', 'G11_12_NATURAL']),
    grades: [9, 10, 11, 12],
    stream: 'Natural Science',
    weeklyPeriods: 4,
    periodsPerWeekByGroup: {G9_10: 3, G11_12_NATURAL: 4},
  },
  {
    id: 'AGR',
    code: 'AGR',
    name: 'Agriculture',
    curriculumGroups: ['G11_12_NATURAL'],
    applicableScopes: curriculumGroupsToScopes(['G11_12_NATURAL']),
    grades: [11, 12],
    stream: 'Natural Science',
    weeklyPeriods: 3,
    periodsPerWeekByGroup: {G11_12_NATURAL: 3},
  },
  {
    id: 'TD',
    code: 'TD',
    name: 'Technical Drawing',
    curriculumGroups: ['G11_12_NATURAL'],
    applicableScopes: curriculumGroupsToScopes(['G11_12_NATURAL']),
    grades: [11, 12],
    stream: 'Natural Science',
    weeklyPeriods: 2,
    periodsPerWeekByGroup: {G11_12_NATURAL: 2},
  },
  {
    id: 'HIST',
    code: 'HIS',
    name: 'History',
    curriculumGroups: ['G9_10', 'G11_12_SOCIAL'],
    applicableScopes: curriculumGroupsToScopes(['G9_10', 'G11_12_SOCIAL']),
    grades: [9, 10, 11, 12],
    stream: 'Social Science',
    weeklyPeriods: 3,
    periodsPerWeekByGroup: {G9_10: 2, G11_12_SOCIAL: 4},
  },
  {
    id: 'GEO',
    code: 'GEO',
    name: 'Geography',
    curriculumGroups: ['G9_10', 'G11_12_SOCIAL'],
    applicableScopes: curriculumGroupsToScopes(['G9_10', 'G11_12_SOCIAL']),
    grades: [9, 10, 11, 12],
    stream: 'Social Science',
    weeklyPeriods: 3,
    periodsPerWeekByGroup: {G9_10: 2, G11_12_SOCIAL: 4},
  },
  {
    id: 'ECON',
    code: 'ECO',
    name: 'Economics',
    curriculumGroups: ['G9_10', 'G11_12_SOCIAL'],
    applicableScopes: curriculumGroupsToScopes(['G9_10', 'G11_12_SOCIAL']),
    grades: [9, 10, 11, 12],
    stream: 'Social Science',
    weeklyPeriods: 3,
    periodsPerWeekByGroup: {G9_10: 2, G11_12_SOCIAL: 4},
  },
  {
    id: 'CIV',
    code: 'CIV',
    name: 'Citizenship Education',
    curriculumGroups: ['G9_10', 'G11_12_NATURAL', 'G11_12_SOCIAL'],
    applicableScopes: curriculumGroupsToScopes(['G9_10', 'G11_12_NATURAL', 'G11_12_SOCIAL']),
    grades: [9, 10, 11, 12],
    stream: 'All',
    weeklyPeriods: 2,
    periodsPerWeekByGroup: {G9_10: 2, G11_12_NATURAL: 2, G11_12_SOCIAL: 2},
  },
  {
    id: 'ICT',
    code: 'ICT',
    name: 'Information Technology',
    curriculumGroups: ['G9_10', 'G11_12_NATURAL', 'G11_12_SOCIAL'],
    applicableScopes: curriculumGroupsToScopes(['G9_10', 'G11_12_NATURAL', 'G11_12_SOCIAL']),
    grades: [9, 10, 11, 12],
    stream: 'All',
    weeklyPeriods: 2,
    periodsPerWeekByGroup: {G9_10: 2, G11_12_NATURAL: 2, G11_12_SOCIAL: 2},
  },
  {
    id: 'HPE',
    code: 'HPE',
    name: 'Health and Physical Education',
    curriculumGroups: ['G9_10'],
    applicableScopes: curriculumGroupsToScopes(['G9_10']),
    grades: [9, 10],
    stream: 'All',
    weeklyPeriods: 2,
    periodsPerWeekByGroup: {G9_10: 2},
  },
];

export function getPresetSubjectsForGroup(
  group: CurriculumGroup,
  now = new Date().toISOString(),
): Subject[] {
  return CANONICAL_SHARED_PRESETS.filter((p) => p.curriculumGroups.includes(group)).map(
    (p) => ({
      ...p,
      curriculumGroups: [group],
      applicableScopes: curriculumGroupsToScopes([group]),
      ...deriveGradesAndStreamFromGroups([group]),
      weeklyPeriods: p.periodsPerWeekByGroup?.[group] ?? p.weeklyPeriods,
      status: 'active' as const,
      updatedAt: now,
    }),
  );
}

// Backwards-compatible named preset builders (idempotent when applied via SchoolContext)
export function getGrades9And10SubjectsPreset(now = new Date().toISOString()): Subject[] {
  return getPresetSubjectsForGroup('G9_10', now);
}

export function getNaturalSciencePreset(now = new Date().toISOString()): Subject[] {
  return getPresetSubjectsForGroup('G11_12_NATURAL', now);
}

export function getSocialSciencePreset(now = new Date().toISOString()): Subject[] {
  return getPresetSubjectsForGroup('G11_12_SOCIAL', now);
}

export function getSubjectPeriodsForFolder(
  sub: Subject,
  folder?: {id: string; grade: number; stream?: StreamType | string},
): number {
  if (!folder) return sub.weeklyPeriods || 0;
  const group = getCurriculumGroupForFolder(folder.grade, folder.stream);
  const byScope = sub.periodsPerWeekByScope;
  const scopeStr =
    folder.grade <= 10
      ? `Grade ${folder.grade}`
      : folder.stream === 'Social Science'
        ? `Grade ${folder.grade} Social`
        : `Grade ${folder.grade} Natural`;
  if (byScope && typeof byScope[scopeStr] === 'number' && byScope[scopeStr] > 0) {
    return byScope[scopeStr];
  }
  const byGroup = sub.periodsPerWeekByGroup?.[group];
  if (typeof byGroup === 'number' && byGroup > 0) {
    return byGroup;
  }
  return sub.weeklyPeriods || 0;
}

export function subjectAppliesToFolder(
  sub: Subject,
  grade: number,
  stream?: StreamType | string,
  folderId?: string,
): boolean {
  if (!sub || sub.status === 'archived') return false;

  if (folderId && Array.isArray(sub.excludedSectionIds) && sub.excludedSectionIds.includes(folderId)) {
    return false;
  }
  if (folderId && Array.isArray(sub.includedSectionIds) && sub.includedSectionIds.includes(folderId)) {
    return true;
  }

  const group = getCurriculumGroupForFolder(grade, stream);
  if (Array.isArray(sub.curriculumGroups) && sub.curriculumGroups.length > 0) {
    return sub.curriculumGroups.includes(group);
  }

  const scopeStr =
    grade <= 10
      ? `Grade ${grade}`
      : stream === 'Social Science'
        ? `Grade ${grade} Social`
        : `Grade ${grade} Natural`;

  if (Array.isArray(sub.applicableScopes) && sub.applicableScopes.length > 0) {
    return sub.applicableScopes.includes(scopeStr);
  }

  if (Array.isArray(sub.targetFolderIds) && sub.targetFolderIds.length > 0) {
    return folderId ? sub.targetFolderIds.includes(folderId) : false;
  }
  if (!Array.isArray(sub.grades) || !sub.grades.includes(grade)) return false;
  if (grade <= 10) return true;
  if (sub.stream === 'All') return true;
  if (!stream) return true;
  return sub.stream === stream;
}
