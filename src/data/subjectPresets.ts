import type {Subject} from '../types/school';
import {
  canonicalizeSubjectName,
  getCanonicalSubjectId,
} from '../utils/subjectDeduplication';

export type PresetKey = 'general' | 'naturalScience' | 'socialScience';

export interface SubjectPresetDef {
  id: string;
  code: string;
  name: string;
  weeklyPeriods: number;
}

export const ETHIOPIAN_SUBJECT_PRESETS: Record<
  PresetKey,
  {
    label: string;
    grades: number[];
    stream: 'All' | 'Natural Science' | 'Social Science';
    items: SubjectPresetDef[];
  }
> = {
  general: {
    label: 'General Secondary (Grades 9–10)',
    grades: [9, 10],
    stream: 'All',
    items: [
      {id: 'AFO', code: 'AFO', name: 'Afaan Oromo', weeklyPeriods: 4},
      {id: 'AMH', code: 'AMH', name: 'Amharic', weeklyPeriods: 3},
      {id: 'ENG', code: 'ENG', name: 'English', weeklyPeriods: 5},
      {id: 'MATH', code: 'MATH', name: 'Mathematics', weeklyPeriods: 5},
      {id: 'PHY', code: 'PHY', name: 'Physics', weeklyPeriods: 3},
      {id: 'CHEM', code: 'CHEM', name: 'Chemistry', weeklyPeriods: 3},
      {id: 'BIO', code: 'BIO', name: 'Biology', weeklyPeriods: 3},
      {id: 'GEO', code: 'GEO', name: 'Geography', weeklyPeriods: 2},
      {id: 'HIST', code: 'HIST', name: 'History', weeklyPeriods: 2},
      {id: 'CIV', code: 'CIV', name: 'Citizenship Education', weeklyPeriods: 2},
      {id: 'ECON', code: 'ECON', name: 'Economics', weeklyPeriods: 2},
      {id: 'ICT', code: 'ICT', name: 'Information Technology', weeklyPeriods: 2},
      {id: 'HPE', code: 'HPE', name: 'Health & Physical Education', weeklyPeriods: 2},
    ],
  },
  naturalScience: {
    label: 'Natural Science (Grades 11–12)',
    grades: [11, 12],
    stream: 'Natural Science',
    items: [
      {id: 'ENG', code: 'ENG', name: 'English', weeklyPeriods: 5},
      {id: 'AFO', code: 'AFO', name: 'Afaan Oromo', weeklyPeriods: 4},
      {id: 'MATH', code: 'MATH', name: 'Mathematics', weeklyPeriods: 5},
      {id: 'PHY', code: 'PHY', name: 'Physics', weeklyPeriods: 4},
      {id: 'CHEM', code: 'CHEM', name: 'Chemistry', weeklyPeriods: 4},
      {id: 'BIO', code: 'BIO', name: 'Biology', weeklyPeriods: 4},
      {id: 'ICT', code: 'ICT', name: 'Information Technology', weeklyPeriods: 2},
    ],
  },
  socialScience: {
    label: 'Social Science (Grades 11–12)',
    grades: [11, 12],
    stream: 'Social Science',
    items: [
      {id: 'ENG', code: 'ENG', name: 'English', weeklyPeriods: 5},
      {id: 'AFO', code: 'AFO', name: 'Afaan Oromo', weeklyPeriods: 4},
      {id: 'MATH', code: 'MATH', name: 'Mathematics', weeklyPeriods: 4},
      {id: 'GEO', code: 'GEO', name: 'Geography', weeklyPeriods: 4},
      {id: 'HIST', code: 'HIST', name: 'History', weeklyPeriods: 4},
      {id: 'ECON', code: 'ECON', name: 'Economics', weeklyPeriods: 4},
      {id: 'ICT', code: 'ICT', name: 'Information Technology', weeklyPeriods: 2},
    ],
  },
};

export function getFolderScope(grade: number, stream: string): string {
  if (grade <= 10) return `Grade ${grade}`;
  const s = stream === 'Natural Science' ? 'Natural' : 'Social';
  return `Grade ${grade} ${s}`;
}

export function materializePresetSubjects(key: PresetKey): Subject[] {
  const preset = ETHIOPIAN_SUBJECT_PRESETS[key];
  const now = new Date().toISOString();
  return preset.items.map((item) => {
    const canonName = canonicalizeSubjectName(item.name);
    const survId = getCanonicalSubjectId(canonName);
    const scopes: string[] = [];
    preset.grades.forEach((g) => {
      if (g <= 10) {
        scopes.push(`Grade ${g}`);
      } else {
        scopes.push(`Grade ${g} ${preset.stream === 'Natural Science' ? 'Natural' : 'Social'}`);
      }
    });
    return {
      id: survId,
      code: item.code || survId.slice(0, 3).toUpperCase(),
      name: canonName,
      applicableScopes: scopes,
      grades: preset.grades,
      stream: preset.stream,
      weeklyPeriods: item.weeklyPeriods,
      assessmentWeights: {continuous: 40, midterm: 20, finalExam: 40},
      passThreshold: 50,
      status: 'active',
      createdAt: now,
      updatedAt: now,
    };
  });
}

export function subjectAppliesToFolder(
  sub: Subject,
  grade: number,
  stream: string,
  folderId?: string,
): boolean {
  if (sub.status === 'archived') return false;
  if (sub.targetFolderIds && sub.targetFolderIds.length > 0 && folderId) {
    if (sub.targetFolderIds.includes(folderId)) return true;
  }
  const scopeStr = getFolderScope(grade, stream);
  if (sub.applicableScopes && sub.applicableScopes.length > 0) {
    return sub.applicableScopes.includes(scopeStr) || sub.applicableScopes.includes(`Grade ${grade}`);
  }
  const grades = sub.grades || [9, 10, 11, 12];
  if (!grades.includes(grade)) return false;
  if (sub.stream === 'All') return true;
  if (grade <= 10) return true;
  return sub.stream === stream;
}
