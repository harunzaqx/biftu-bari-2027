import type {
  MarkRecord,
  AttendanceRecord,
  SchoolDatabaseSnapshot,
  Subject,
  TimetableSlot,
} from '../types/school';

export function canonicalizeSubjectName(name: string): string {
  const clean = name.trim().toLowerCase().replace(/\s+/g, ' ');
  if (clean === 'afaan oromo' || clean === 'afaan oromoo') {
    return 'Afaan Oromo';
  }
  if (
    clean === 'citizenship' ||
    clean === 'citizenship education' ||
    clean === 'civics' ||
    clean === 'civics and ethical education'
  ) {
    return 'Citizenship Education';
  }
  if (clean === 'information technology' || clean === 'ict') {
    return 'Information Technology';
  }
  if (clean === 'health & physical education' || clean === 'physical education' || clean === 'hpe') {
    return 'Health & Physical Education';
  }
  if (
    clean === 'mathematics' ||
    clean === 'math' ||
    clean === 'mathematics (natural science)' ||
    clean === 'mathematics (social science)'
  ) {
    return 'Mathematics';
  }
  if (clean === 'english') {
    return 'English';
  }
  if (clean === 'amharic') {
    return 'Amharic';
  }
  if (clean === 'physics') {
    return 'Physics';
  }
  if (clean === 'chemistry') {
    return 'Chemistry';
  }
  if (clean === 'biology') {
    return 'Biology';
  }
  if (clean === 'history') {
    return 'History';
  }
  if (clean === 'geography') {
    return 'Geography';
  }
  if (clean === 'economics') {
    return 'Economics';
  }
  return name.trim();
}

export function getCanonicalSubjectId(name: string): string {
  const canon = canonicalizeSubjectName(name);
  switch (canon) {
    case 'Mathematics':
      return 'MATH';
    case 'English':
      return 'ENG';
    case 'Afaan Oromo':
      return 'AFO';
    case 'Citizenship Education':
      return 'CIV';
    case 'Physics':
      return 'PHY';
    case 'Chemistry':
      return 'CHEM';
    case 'Biology':
      return 'BIO';
    case 'History':
      return 'HIST';
    case 'Geography':
      return 'GEO';
    case 'Economics':
      return 'ECON';
    case 'Information Technology':
      return 'ICT';
    case 'Amharic':
      return 'AMH';
    case 'Health & Physical Education':
      return 'HPE';
    default:
      return name.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'SUB';
  }
}

export function getScopesForSubjectDef(sub: Subject): string[] {
  if (sub.applicableScopes && sub.applicableScopes.length > 0) {
    return sub.applicableScopes;
  }
  const scopes: string[] = [];
  const grades = sub.targetClasses?.length ? sub.targetClasses : (sub.grades || [9, 10, 11, 12]);
  grades.forEach((g) => {
    if (g <= 10) {
      scopes.push(`Grade ${g}`);
    } else {
      if (sub.stream === 'All' || sub.stream === 'Natural Science') {
        scopes.push(`Grade ${g} Natural`);
      }
      if (sub.stream === 'All' || sub.stream === 'Social Science') {
        scopes.push(`Grade ${g} Social`);
      }
    }
  });
  return Array.from(new Set(scopes));
}

export function computeSubjectCanonicalKey(sub: Subject): string {
  const nameKey = canonicalizeSubjectName(sub.name).toLowerCase();
  const scopesKey = [...getScopesForSubjectDef(sub)].sort().join(',');
  return `${scopesKey}::${nameKey}`;
}

export function migrateAndDeduplicateSubjects(
  snapshot: SchoolDatabaseSnapshot,
): {subjects: Subject[]; changed: boolean} {
  const oldSubjects = snapshot.subjects || [];
  if (oldSubjects.length === 0) {
    return {subjects: oldSubjects, changed: false};
  }

  const idMap = new Map<string, string>(); // oldId -> survivingId
  const canonMap = new Map<string, Subject>(); // canonicalName -> survivingSubject

  oldSubjects.forEach((sub) => {
    const canonName = canonicalizeSubjectName(sub.name);
    const survId = getCanonicalSubjectId(canonName);
    const scopes = getScopesForSubjectDef(sub);

    if (canonMap.has(canonName)) {
      const existing = canonMap.get(canonName)!;
      idMap.set(sub.id, existing.id);
      if (sub.subjectId) idMap.set(sub.subjectId, existing.id);

      const unionScopes = Array.from(new Set([...(existing.applicableScopes || []), ...scopes]));
      const mergedPeriods = Math.max(existing.weeklyPeriods || 4, sub.weeklyPeriods || 4);

      canonMap.set(canonName, {
        ...existing,
        applicableScopes: unionScopes,
        weeklyPeriods: mergedPeriods,
        status: existing.status === 'archived' && sub.status === 'archived' ? 'archived' : 'active',
        updatedAt: new Date().toISOString(),
      });
    } else {
      const normalized: Subject = {
        id: survId,
        code: sub.code || survId.slice(0, 3).toUpperCase(),
        name: canonName,
        applicableScopes: scopes,
        grades: sub.grades || [9, 10, 11, 12],
        stream: sub.stream || 'All',
        weeklyPeriods: sub.weeklyPeriods || 4,
        assessmentWeights: sub.assessmentWeights || {continuous: 40, midterm: 20, finalExam: 40},
        passThreshold: sub.passThreshold || 50,
        status: sub.status || 'active',
        createdAt: sub.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      canonMap.set(canonName, normalized);
      idMap.set(sub.id, survId);
      if (sub.subjectId) idMap.set(sub.subjectId, survId);
    }
  });

  const survivingSubjects = Array.from(canonMap.values());
  const hasIdChanges = oldSubjects.some((s) => idMap.get(s.id) !== s.id);
  const hasCountChanges = survivingSubjects.length !== oldSubjects.length;
  const needsScopeCheck = oldSubjects.some((s) => !s.applicableScopes || s.applicableScopes.length === 0);

  if (!hasIdChanges && !hasCountChanges && !needsScopeCheck) {
    return {subjects: oldSubjects, changed: false};
  }

  // Remap references in marks
  const nextMarks: MarkRecord[] = (snapshot.marks || []).map((m) => {
    const remappedId = idMap.get(m.subjectId);
    if (remappedId && remappedId !== m.subjectId) {
      return {...m, subjectId: remappedId};
    }
    return m;
  });

  // Remap references in attendance
  const nextAttendance: AttendanceRecord[] = (snapshot.attendance || []).map((a) => {
    if (a.subjectId === 'homeroom') return a;
    const remappedId = idMap.get(a.subjectId);
    if (remappedId && remappedId !== a.subjectId) {
      return {...a, subjectId: remappedId};
    }
    return a;
  });

  // Remap references in timetable
  const nextTimetable: TimetableSlot[] = (snapshot.timetable || []).map((t) => {
    const remappedId = idMap.get(t.subjectId);
    if (remappedId && remappedId !== t.subjectId) {
      return {...t, subjectId: remappedId};
    }
    return t;
  });

  // Remap references in teacher subjects
  const nextTeachers = (snapshot.teachers || []).map((tch) => {
    const remappedSubs = (tch.subjects || []).map((sId) => idMap.get(sId) || sId);
    return {
      ...tch,
      subjects: Array.from(new Set(remappedSubs)),
    };
  });

  snapshot.marks = nextMarks;
  snapshot.attendance = nextAttendance;
  snapshot.timetable = nextTimetable;
  snapshot.teachers = nextTeachers;

  return {subjects: survivingSubjects, changed: true};
}
