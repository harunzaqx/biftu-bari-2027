import type {ClassFolder, StreamType} from '../types/school';

export interface FolderStreamGroup {
  stream: StreamType;
  key: string;
  label: string;
  folders: ClassFolder[];
}

export interface FolderGradeGroup {
  grade: number;
  key: string;
  label: string;
  streams?: FolderStreamGroup[];
  folders: ClassFolder[];
}

const naturalCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
});

export function compareSectionsNatural(a: ClassFolder, b: ClassFolder): number {
  const secCmp = naturalCollator.compare(a.section || '', b.section || '');
  if (secCmp !== 0) return secCmp;
  return naturalCollator.compare(a.label || a.id, b.label || b.id);
}

/**
 * Shared dynamic hierarchy builder for Quick Folders and all class-folder trees.
 *   - Grades 9–10: Grade -> naturally sorted Sections (A, B, ...)
 *   - Grades 11–12: Grade -> Natural Science / Social Science -> naturally sorted Sections
 * Strictly handles future grades/sections added dynamically without hardcoded section lists.
 */
export function buildClassFolderHierarchy(folders: ClassFolder[]): FolderGradeGroup[] {
  const byGrade = new Map<number, ClassFolder[]>();
  for (const folder of folders) {
    const g = Number(folder.grade) || 9;
    const list = byGrade.get(g) || [];
    list.push(folder);
    byGrade.set(g, list);
  }

  return Array.from(byGrade.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([grade, list]) => {
      const sorted = [...list].sort(compareSectionsNatural);
      if (grade >= 11) {
        const streamOrder: StreamType[] = ['Natural Science', 'Social Science', 'General'];
        const byStream = new Map<StreamType, ClassFolder[]>();
        for (const f of sorted) {
          const st: StreamType =
            f.stream === 'Natural Science' || f.stream === 'Social Science'
              ? f.stream
              : 'General';
          const sList = byStream.get(st) || [];
          sList.push(f);
          byStream.set(st, sList);
        }
        const streams: FolderStreamGroup[] = streamOrder
          .filter((st) => (byStream.get(st)?.length || 0) > 0)
          .map((st) => ({
            stream: st,
            key: `grade-${grade}-${st.toLowerCase().replace(/\s+/g, '-')}`,
            label: st,
            folders: (byStream.get(st) || []).sort(compareSectionsNatural),
          }));

        return {
          grade,
          key: `grade-${grade}`,
          label: `Grade ${grade}`,
          streams,
          folders: sorted,
        };
      }

      return {
        grade,
        key: `grade-${grade}`,
        label: `Grade ${grade}`,
        folders: sorted,
      };
    });
}
