import type {Subject} from '../types/school';

export type PresetKey = 'general' | 'naturalScience' | 'socialScience';

export interface SubjectPresetDef {
  id: string;
  code: string;
  name: string;
  weeklyPeriods: number;
}

export const ETHIOPIAN_SUBJECT_PRESETS: Record<PresetKey, {
  label: string;
  grades: number[];
  stream: 'All' | 'Natural Science' | 'Social Science';
  items: SubjectPresetDef[];
}> = {
  general: {
    label: 'General Secondary (Grades 9–10)',
    grades: [9, 10],
    stream: 'All',
    items: [
      {id: 'AFO', code: 'AFO', name: 'Afaan Oromo', weeklyPeriods: 4},
      {id: 'AMH', code: 'AMH', name: 'Amharic', weeklyPeriods: 3},
      {id: 'ENG', code: 'ENG', name: 'English', weeklyPeriods: 5},
      {id: 'MATH', code: 'MTH', name: 'Mathematics', weeklyPeriods: 5},
      {id: 'PHY', code: 'PHY', name: 'Physics', weeklyPeriods: 3},
      {id: 'CHEM', code: 'CHM', name: 'Chemistry', weeklyPeriods: 3},
      {id: 'BIO', code: 'BIO', name: 'Biology', weeklyPeriods: 3},
      {id: 'GEO', code: 'GEO', name: 'Geography', weeklyPeriods: 2},
      {id: 'HIST', code: 'HIS', name: 'History', weeklyPeriods: 2},
      {id: 'CIV', code: 'CIV', name: 'Citizenship Education', weeklyPeriods: 2},
      {id: 'ECON', code: 'ECO', name: 'Economics', weeklyPeriods: 2},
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
      {id: 'MATH-NAT', code: 'MTHN', name: 'Mathematics (Natural Science)', weeklyPeriods: 5},
      {id: 'PHY', code: 'PHY', name: 'Physics', weeklyPeriods: 4},
      {id: 'CHEM', code: 'CHM', name: 'Chemistry', weeklyPeriods: 4},
      {id: 'BIO', code: 'BIO', name: 'Biology', weeklyPeriods: 4},
      {id: 'ICT', code: 'ICT', name: 'Information Technology', weeklyPeriods: 2},
      {id: 'TD-AGR', code: 'TDA', name: 'Technical Drawing / Agriculture', weeklyPeriods: 2},
    ],
  },
  socialScience: {
    label: 'Social Science (Grades 11–12)',
    grades: [11, 12],
    stream: 'Social Science',
    items: [
      {id: 'ENG', code: 'ENG', name: 'English', weeklyPeriods: 5},
      {id: 'AFO', code: 'AFO', name: 'Afaan Oromo', weeklyPeriods: 4},
      {id: 'MATH-SOC', code: 'MTHS', name: 'Mathematics (Social Science)', weeklyPeriods: 4},
      {id: 'GEO', code: 'GEO', name: 'Geography', weeklyPeriods: 4},
      {id: 'HIST', code: 'HIS', name: 'History', weeklyPeriods: 4},
      {id: 'ECON', code: 'ECO', name: 'Economics', weeklyPeriods: 4},
      {id: 'GBUS', code: 'GBS', name: 'General Business', weeklyPeriods: 3},
      {id: 'ICT', code: 'ICT', name: 'Information Technology', weeklyPeriods: 2},
    ],
  },
};

export function materializePresetSubjects(key: PresetKey): Subject[] {
  const preset = ETHIOPIAN_SUBJECT_PRESETS[key];
  const now = new Date().toISOString();
  return preset.items.map((item) => ({
    id: item.id,
    subjectId: item.id,
    code: item.code,
    name: item.name,
    grades: preset.grades,
    stream: preset.stream,
    targetScope: key,
    targetClasses: preset.grades,
    targetStreams:
      preset.stream === 'All' ? ['General', 'Natural Science', 'Social Science'] : [preset.stream],
    assessmentWeights: {continuous: 40, midterm: 20, finalExam: 40},
    weeklyPeriods: item.weeklyPeriods,
    passThreshold: 50,
    status: 'active',
    createdAt: now,
    updatedAt: now,
  }));
}

export function subjectAppliesToFolder(
  sub: Subject,
  grade: number,
  stream: string,
  folderId?: string,
): boolean {
  if (sub.status === 'archived') return false;
  if (sub.targetFolderIds && sub.targetFolderIds.length > 0 && folderId) {
    return sub.targetFolderIds.includes(folderId);
  }
  const grades = sub.targetClasses?.length ? sub.targetClasses : sub.grades;
  if (!grades.includes(grade)) return false;
  if (sub.stream === 'All') return true;
  if (grade <= 10) return sub.targetScope === 'general';
  return sub.stream === stream;
}
