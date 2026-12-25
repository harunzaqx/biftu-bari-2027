import type {
  AddressInfo,
  SchoolDatabaseSnapshot,
  StudentRecord,
  TeacherRecord,
} from '../types/school';

/**
 * Normalize phone numbers: digits + optional leading '+'.
 * Valid Ethiopian shapes: 10 digits starting with 09/07, or 13 chars starting with +251.
 */
export function normalizePhone(raw?: string): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  const hasPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/\D/g, '');
  if (!digits) return '';
  if (hasPlus) return `+${digits.slice(0, 12)}`;
  if (digits.startsWith('251') && digits.length >= 12) {
    return `+${digits.slice(0, 12)}`;
  }
  return digits.slice(0, 10);
}

export function isValidEthiopianPhone(raw?: string): boolean {
  if (!raw) return true; // optional
  const norm = normalizePhone(raw);
  if (!norm) return true;
  if (/^(09|07)\d{8}$/.test(norm)) return true;
  if (/^\+251(9|7)\d{8}$/.test(norm)) return true;
  return false;
}

/** FIN: digits only, max 12 */
export function normalizeFin(raw?: string): string {
  return (raw || '').replace(/\D/g, '').slice(0, 12);
}

/** FAN: digits only, max 16 */
export function normalizeFan(raw?: string): string {
  return (raw || '').replace(/\D/g, '').slice(0, 16);
}

export function formatFinGrouped(raw?: string): string {
  const digits = normalizeFin(raw);
  return digits.replace(/(.{4})/g, '$1 ').trim();
}

export function formatFanGrouped(raw?: string): string {
  const digits = normalizeFan(raw);
  return digits.replace(/(.{4})/g, '$1 ').trim();
}

/** OEB Student ID (STU Number): strictly digits only (4–20 digits), string preserving leading zeros */
export function normalizeOebStuCode(raw?: string): string {
  return (raw || '').replace(/\D/g, '').slice(0, 20);
}

export function isValidOebStuCode(raw?: string): boolean {
  const trimmed = (raw || '').trim();
  if (!trimmed) return false;
  return /^\d{4,20}$/.test(trimmed);
}

/** Grade 8 Admission Code: strictly exact 7 digits preserving leading zeros */
export function normalizeGrade8AdmissionCode(raw?: string): string {
  return (raw || '').replace(/\D/g, '').slice(0, 7);
}

export function isValidGrade8AdmissionCode(raw?: string): boolean {
  const trimmed = (raw || '').trim();
  if (!trimmed) return false;
  return /^\d{7}$/.test(trimmed);
}

export function findDuplicateOebStuCode(
  existingList: StudentRecord[],
  oebStuCode?: string,
  excludeId?: string,
): StudentRecord | null {
  const trimmed = (oebStuCode || '').trim();
  if (!trimmed || !/^\d{4,20}$/.test(trimmed)) return null;
  return (
    existingList.find(
      (s) =>
        !s.deletedAt &&
        s.registrationStatus !== 'Withdrawn' &&
        (!excludeId || s.id !== excludeId) &&
        (s.oebStuCode || '').trim() === trimmed,
    ) || null
  );
}

export function findDuplicateAdmissionMatch(
  existingList: StudentRecord[],
  incoming: {
    oebStuCode?: string;
    grade8AdmissionCode?: string;
    fin?: string;
    fan?: string;
    fullName?: string;
    dateOfBirth?: string;
  },
  excludeId?: string,
): {record: StudentRecord; reason: string} | null {
  const pool = existingList.filter(
    (s) => !s.deletedAt && s.registrationStatus !== 'Withdrawn' && (!excludeId || s.id !== excludeId),
  );
  const oeb = (incoming.oebStuCode || '').trim();
  const g8 = (incoming.grade8AdmissionCode || '').trim();
  const fin = normalizeFin(incoming.fin);
  const fan = normalizeFan(incoming.fan);
  const nameN = (incoming.fullName || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const dob = (incoming.dateOfBirth || '').trim();

  if (oeb && /^\d{4,20}$/.test(oeb)) {
    const m = pool.find((s) => (s.oebStuCode || '').trim() === oeb);
    if (m) return {record: m, reason: 'OEB Student ID (STU Number)'};
  }
  if (g8 && /^\d{7}$/.test(g8)) {
    const m = pool.find((s) => (s.grade8AdmissionCode || '').trim() === g8);
    if (m) return {record: m, reason: 'Grade 8 Admission Code'};
  }
  if (fin.length >= 6) {
    const m = pool.find((s) => normalizeFin(s.fin) === fin);
    if (m) return {record: m, reason: 'FIN'};
  }
  if (fan.length >= 6) {
    const m = pool.find((s) => normalizeFan(s.fan) === fan);
    if (m) return {record: m, reason: 'FAN'};
  }
  if (nameN && dob) {
    const m = pool.find(
      (s) =>
        s.fullName.trim().toLowerCase().replace(/\s+/g, ' ') === nameN &&
        (s.dateOfBirth || '').trim() === dob,
    );
    if (m) return {record: m, reason: 'Full Name + Date of Birth'};
  }
  return null;
}

export function findMatchingStudent(
  existingList: StudentRecord[],
  incoming: {
    id?: string;
    oebStuCode?: string;
    grade8AdmissionCode?: string;
    fin?: string;
    fan?: string;
    fullName?: string;
    motherName?: string;
    grade?: number;
    stream?: string;
    phone?: string;
  },
  excludeId?: string,
): {record: StudentRecord; reason: string} | null {
  const pool = existingList.filter((s) => !s.deletedAt && (!excludeId || s.id !== excludeId));
  const oeb = (incoming.oebStuCode || '').trim();
  const g8 = (incoming.grade8AdmissionCode || '').trim();
  const fin = normalizeFin(incoming.fin);
  const fan = normalizeFan(incoming.fan);
  const phone = normalizePhone(incoming.phone);
  const nameN = (incoming.fullName || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const motherN = (incoming.motherName || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const streamN = (incoming.stream || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const idN = (incoming.id || '').trim().toUpperCase();

  if (oeb && /^\d{4,20}$/.test(oeb)) {
    const m = pool.find((s) => (s.oebStuCode || '').trim() === oeb);
    if (m) return {record: m, reason: 'Matched by OEB Student ID (STU Number)'};
  }
  if (g8 && /^\d{7}$/.test(g8)) {
    const m = pool.find((s) => (s.grade8AdmissionCode || '').trim() === g8);
    if (m) return {record: m, reason: 'Matched by Grade 8 Admission Code'};
  }
  if (fin && fin.length >= 6) {
    const m = pool.find((s) => normalizeFin(s.fin) === fin);
    if (m) return {record: m, reason: 'Matched by FIN'};
  }
  if (fan && fan.length >= 6) {
    const m = pool.find((s) => normalizeFan(s.fan) === fan);
    if (m) return {record: m, reason: 'Matched by FAN'};
  }
  if (idN && /^ENR-\d{4}-\d{4}$/.test(idN)) {
    const m = pool.find((s) => s.id.toUpperCase() === idN);
    if (m) return {record: m, reason: 'Matched by Student ID'};
  }
  if (nameN && motherN) {
    const m = pool.find(
      (s) =>
        s.fullName.trim().toLowerCase().replace(/\s+/g, ' ') === nameN &&
        (s.motherName || '').trim().toLowerCase().replace(/\s+/g, ' ') === motherN &&
        (!incoming.grade || s.grade === incoming.grade) &&
        (!streamN || s.stream.trim().toLowerCase().replace(/\s+/g, ' ') === streamN),
    );
    if (m) return {record: m, reason: 'Matched by Name, Mother & Class/Stream'};
  }
  if (nameN && phone) {
    const m = pool.find(
      (s) =>
        s.fullName.trim().toLowerCase().replace(/\s+/g, ' ') === nameN &&
        normalizePhone(s.phone) === phone,
    );
    if (m) return {record: m, reason: 'Matched by Name & Phone'};
  }
  return null;
}

export function findMatchingTeacher(
  existingList: TeacherRecord[],
  incoming: {id?: string; phone?: string; fullName?: string},
  excludeId?: string,
): {record: TeacherRecord; reason: string} | null {
  const pool = existingList.filter((t) => !t.deletedAt && (!excludeId || t.id !== excludeId));
  const phone = normalizePhone(incoming.phone);
  const nameN = (incoming.fullName || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const idN = (incoming.id || '').trim().toUpperCase();

  if (idN && /^TCH-\d{4}-\d{4}$/.test(idN)) {
    const m = pool.find((t) => t.id.toUpperCase() === idN);
    if (m) return {record: m, reason: 'Matched by Teacher ID'};
  }
  if (phone && phone.length >= 9) {
    const m = pool.find((t) => normalizePhone(t.phone) === phone);
    if (m) return {record: m, reason: 'Matched by Phone Number'};
  }
  if (nameN) {
    const m = pool.find(
      (t) => t.fullName.trim().toLowerCase().replace(/\s+/g, ' ') === nameN,
    );
    if (m) return {record: m, reason: 'Matched by Full Name'};
  }
  return null;
}

/** Parse comma- or slash-separated or keyword-tagged Ethiopian address accurately */
export function parsePastedAddress(raw: string): AddressInfo {
  const parts = raw
    .split(/[,/]+/)
    .map((p) => p.trim())
    .filter(Boolean);

  const result: AddressInfo = {
    region: '',
    zone: '',
    woreda: '',
    town: '',
    kebele: '',
  };
  const unmatched: string[] = [];

  for (const part of parts) {
    const low = part.toLowerCase();
    if (/\b(kebele|ganda|qebele)\b/.test(low)) {
      result.kebele = part.replace(/^(kebele|ganda|qebele)\s*[:\-]?\s*/i, '').trim() || part;
    } else if (/\b(woreda|aanaa|district)\b/.test(low)) {
      result.woreda = part.replace(/^(woreda|aanaa|district)\s*[:\-]?\s*/i, '').trim() || part;
    } else if (/\b(zone|godina)\b/.test(low)) {
      result.zone = part.replace(/^(zone|godina)\s*[:\-]?\s*/i, '').trim() || part;
    } else if (/\b(region|naannoo|oromia|amhara|sidama|somali|tigray|afar|harari|dire dawa|addis ababa|benishangul|gambela|central ethiopia|south ethiopia|south west)\b/.test(low)) {
      result.region = part.replace(/^(region|naannoo)\s*[:\-]?\s*/i, '').trim() || part;
    } else if (/\b(town|city|magaalaa|subcity|sub-city)\b/.test(low)) {
      result.town = part.replace(/^(town|city|magaalaa)\s*[:\-]?\s*/i, '').trim() || part;
    } else {
      unmatched.push(part);
    }
  }

  // Only fill remaining slots positionally when user pasted untagged segments
  if (unmatched.length > 0 && parts.length >= 3) {
    const order: Array<keyof AddressInfo> = ['region', 'zone', 'woreda', 'town', 'kebele'];
    let ui = 0;
    for (const key of order) {
      if (!result[key] && ui < unmatched.length) {
        result[key] = unmatched[ui++];
      }
    }
  } else if (unmatched.length > 0) {
    if (!result.town && !result.kebele && unmatched.length === 1) {
      result.kebele = unmatched[0];
    } else {
      const order: Array<keyof AddressInfo> = ['region', 'zone', 'woreda', 'town', 'kebele'];
      let ui = 0;
      for (const key of order) {
        if (!result[key] && ui < unmatched.length) {
          result[key] = unmatched[ui++];
        }
      }
    }
  }

  return result;
}

export function formatAddressParts(a?: AddressInfo): string {
  if (!a) return '';
  return [a.region, a.zone, a.woreda, a.town, a.kebele]
    .map((x) => (x || '').trim())
    .filter(Boolean)
    .join(', ');
}

function extractSuffix(id: string): number {
  const match = id.match(/(\d+)$/);
  return match ? parseInt(match[1], 10) : 0;
}

/**
 * Issues canonical ENR-[Year]-XXXX or TCH-[Year]-XXXX from
 * Math.max(...allExistingSuffixes, 0) + 1 across active, transferred, archived, and graduated records.
 */
export function resolvePersonId(
  role: 'Student' | 'Teacher',
  yearEc: string,
  allExistingIds: string[],
  preferredId?: string,
): string {
  const prefix = role === 'Student' ? 'ENR' : 'TCH';
  const cleanYear = yearEc.replace(/\D/g, '').slice(0, 4) || '2019';
  const pattern = new RegExp(`^${prefix}-\\d{4}-\\d{4}$`);

  if (preferredId && pattern.test(preferredId.trim().toUpperCase())) {
    return preferredId.trim().toUpperCase();
  }

  const maxSuffix = allExistingIds
    .filter((id) => id.toUpperCase().startsWith(`${prefix}-`))
    .reduce((max, id) => Math.max(max, extractSuffix(id)), 0);

  return `${prefix}-${cleanYear}-${String(maxSuffix + 1).padStart(4, '0')}`;
}

export function collectAllPersonIds(
  snapshot: SchoolDatabaseSnapshot,
  role: 'Student' | 'Teacher',
): string[] {
  const ids = new Set<string>();
  if (role === 'Student') {
    snapshot.students.forEach((s) => ids.add(s.id));
    snapshot.marks.forEach((m) => ids.add(m.studentId));
    snapshot.previousTranscripts.forEach((t) => ids.add(t.studentId));
    snapshot.academicArchives.forEach((a) => {
      a.studentSummaries?.forEach((s) => {
        // archive summaries reference student via folder snapshots too
        if (s.yearEc) {
          /* handled below */
        }
      });
      a.sections?.forEach((sec) => sec.studentIds.forEach((id) => ids.add(id)));
    });
  } else {
    snapshot.teachers.forEach((t) => ids.add(t.id));
    snapshot.classFolders.forEach((f) => {
      if (f.homeroomTeacherId) ids.add(f.homeroomTeacherId);
    });
    snapshot.academicArchives.forEach((a) => {
      a.sections?.forEach((sec) => {
        if (sec.homeroomTeacherId) ids.add(sec.homeroomTeacherId);
        sec.teacherIds.forEach((id) => ids.add(id));
      });
    });
  }
  return Array.from(ids);
}

/**
 * Auto-relinks any reassigned person ID references across marks, attendance,
 * timetable, monitors, homerooms, director logs, and cached PDFs.
 */
export function relinkPersonReferences(
  snapshot: SchoolDatabaseSnapshot,
  oldId: string,
  newId: string,
  role: 'Student' | 'Teacher',
): SchoolDatabaseSnapshot {
  if (!oldId || !newId || oldId === newId) return snapshot;

  const nextPdfs = {...snapshot.idCardPdfs};
  if (nextPdfs[oldId]) {
    nextPdfs[newId] = nextPdfs[oldId];
    delete nextPdfs[oldId];
  }
  const nextSnaps = {...snapshot.idCardSnaps};
  if (nextSnaps[oldId]) {
    nextSnaps[newId] = nextSnaps[oldId];
    delete nextSnaps[oldId];
  }

  return {
    ...snapshot,
    marks:
      role === 'Student'
        ? snapshot.marks.map((m) =>
            m.studentId === oldId
              ? {
                  ...m,
                  studentId: newId,
                  id: `${m.academicYear}_${m.semester}_${newId}_${m.subjectId}`,
                }
              : m,
          )
        : snapshot.marks,
    attendance:
      role === 'Student'
        ? snapshot.attendance.map((a) =>
            a.studentId === oldId
              ? {
                  ...a,
                  studentId: newId,
                  id: `${a.date}_${a.folderId}_${a.subjectId}_${newId}`,
                }
              : a,
          )
        : snapshot.attendance,
    timetable:
      role === 'Teacher'
        ? snapshot.timetable.map((t) =>
            t.teacherId === oldId ? {...t, teacherId: newId} : t,
          )
        : snapshot.timetable,
    classFolders: snapshot.classFolders.map((f) => ({
      ...f,
      monitorStudentId:
        role === 'Student' && f.monitorStudentId === oldId
          ? newId
          : f.monitorStudentId,
      homeroomTeacherId:
        role === 'Teacher' && f.homeroomTeacherId === oldId
          ? newId
          : f.homeroomTeacherId,
    })),
    directorLogs: snapshot.directorLogs.map((l) =>
      l.relatedPersonId === oldId ? {...l, relatedPersonId: newId} : l,
    ),
    previousTranscripts:
      role === 'Student'
        ? snapshot.previousTranscripts.map((t) =>
            t.studentId === oldId ? {...t, studentId: newId} : t,
          )
        : snapshot.previousTranscripts,
    idCardPdfs: nextPdfs,
    idCardSnaps: nextSnaps,
  };
}

function normText(s?: string): string {
  return (s || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Deduplicating upsert for Student records:
 * Match priority: FIN -> FAN -> ENR-... -> fullName + motherName + class/stream -> fullName + phone.
 */
export function deduplicatingUpsertStudent(
  existingList: StudentRecord[],
  incoming: Partial<StudentRecord> & {fullName: string},
  yearEc: string,
  deviceId: string,
  defaultFolderId: string,
): {list: StudentRecord[]; record: StudentRecord; matched: boolean; oldId?: string} {
  const oebStuCode = (incoming.oebStuCode || '').trim();
  const grade8AdmissionCode = (incoming.grade8AdmissionCode || '').trim();
  const fin = normalizeFin(incoming.fin);
  const fan = normalizeFan(incoming.fan);
  const phone = normalizePhone(incoming.phone);
  const emPhone = normalizePhone(incoming.emergencyContactNumber || incoming.emergencyPhone);
  const emName = (incoming.emergencyContactName || incoming.guardianName || '').trim();
  const nameN = normText(incoming.fullName);
  const motherN = normText(incoming.motherName);
  const streamN = normText(incoming.stream);
  const incomingId = (incoming.id || '').trim().toUpperCase();

  let matchIdx = -1;

  if (oebStuCode && /^\d{4,20}$/.test(oebStuCode)) {
    matchIdx = existingList.findIndex(
      (s) => !s.deletedAt && (s.oebStuCode || '').trim() === oebStuCode,
    );
  }
  if (matchIdx === -1 && fin && fin.length >= 6) {
    matchIdx = existingList.findIndex((s) => normalizeFin(s.fin) === fin);
  }
  if (matchIdx === -1 && fan && fan.length >= 6) {
    matchIdx = existingList.findIndex((s) => normalizeFan(s.fan) === fan);
  }
  if (matchIdx === -1 && incomingId && /^ENR-\d{4}-\d{4}$/.test(incomingId)) {
    matchIdx = existingList.findIndex((s) => s.id.toUpperCase() === incomingId);
  }
  if (matchIdx === -1 && nameN && motherN) {
    matchIdx = existingList.findIndex(
      (s) =>
        normText(s.fullName) === nameN &&
        normText(s.motherName) === motherN &&
        (!incoming.grade || s.grade === incoming.grade) &&
        (!streamN || normText(s.stream) === streamN),
    );
  }
  if (matchIdx === -1 && nameN && phone) {
    matchIdx = existingList.findIndex(
      (s) => normText(s.fullName) === nameN && normalizePhone(s.phone) === phone,
    );
  }

  const now = new Date().toISOString();
  if (matchIdx >= 0) {
    const prev = existingList[matchIdx];
    const upgraded: StudentRecord = {
      ...prev,
      ...incoming,
      id: prev.id, // keep canonical permanent ID
      oebStuCode: oebStuCode || prev.oebStuCode,
      grade8AdmissionCode: grade8AdmissionCode || prev.grade8AdmissionCode,
      fin: fin || prev.fin,
      fan: fan || prev.fan,
      phone: phone || prev.phone,
      emergencyContactName: emName || prev.emergencyContactName || prev.guardianName || '',
      emergencyContactNumber: emPhone || prev.emergencyContactNumber || prev.emergencyPhone || '',
      emergencyPhone: emPhone || prev.emergencyContactNumber || prev.emergencyPhone || '',
      guardianName: undefined,
      emergencyAddress: undefined,
      updatedAt: now,
      deviceId,
      deletedAt: undefined,
      purgeAt: undefined,
    };
    const nextList = [...existingList];
    nextList[matchIdx] = upgraded;
    return {
      list: nextList,
      record: upgraded,
      matched: true,
      oldId: incomingId && incomingId !== prev.id ? incomingId : undefined,
    };
  }

  const newId = resolvePersonId(
    'Student',
    yearEc,
    existingList.map((s) => s.id),
    incomingId || undefined,
  );
  const created: StudentRecord = {
    id: newId,
    fullName: incoming.fullName.trim(),
    gender: incoming.gender === 'Female' ? 'Female' : 'Male',
    dateOfBirth: incoming.dateOfBirth || '2010-01-01',
    grade: incoming.grade || 9,
    section: incoming.section || 'A',
    stream: incoming.stream || 'General',
    folderId: incoming.folderId || defaultFolderId,
    academicYear: incoming.academicYear || yearEc,
    registrationStatus: incoming.registrationStatus || 'Active',
    cardStatus: incoming.cardStatus || 'Active',
    repeating: incoming.repeating,
    isMonitor: incoming.isMonitor,
    isLegacyArchive: incoming.isLegacyArchive,
    motherName: incoming.motherName || '',
    emergencyContactName: emName,
    emergencyContactNumber: emPhone,
    phone,
    emergencyPhone: emPhone,
    address:
      incoming.address || formatAddressParts(incoming.addressParts) || '',
    addressParts: incoming.addressParts,
    origin: incoming.origin,
    fin,
    fan,
    ...(oebStuCode ? {oebStuCode} : {}),
    ...(grade8AdmissionCode ? {grade8AdmissionCode} : {}),
    ...(incoming.previousSchool ? {previousSchool: incoming.previousSchool} : {}),
    ...(incoming.lastGrade ? {lastGrade: incoming.lastGrade} : {}),
    ...(incoming.originAddress ? {originAddress: incoming.originAddress} : {}),
    ...(incoming.receiptR2Key ? {receiptR2Key: incoming.receiptR2Key} : {}),
    ...(incoming.transcriptR2Key ? {transcriptR2Key: incoming.transcriptR2Key} : {}),
    ...(incoming.ministryCardR2Key ? {ministryCardR2Key: incoming.ministryCardR2Key} : {}),
    ...(incoming.portraitR2Key ? {portraitR2Key: incoming.portraitR2Key} : {}),
    identityPhotoRaw: incoming.identityPhotoRaw,
    previousTranscripts: incoming.previousTranscripts || {
      general: [],
      naturalScience: [],
      socialScience: [],
    },
    schoolYearHistory: incoming.schoolYearHistory || {},
    enrolledAt: incoming.enrolledAt || now.slice(0, 10),
    createdAt: incoming.createdAt || now,
    updatedAt: now,
    deviceId,
  };
  return {
    list: [...existingList, created],
    record: created,
    matched: false,
  };
}

/**
 * Deduplicating upsert for Teacher records:
 * Match priority: TCH-... -> phone -> fullName.
 */
export function deduplicatingUpsertTeacher(
  existingList: TeacherRecord[],
  incoming: Partial<TeacherRecord> & {fullName: string},
  yearEc: string,
  deviceId: string,
): {list: TeacherRecord[]; record: TeacherRecord; matched: boolean} {
  const phone = normalizePhone(incoming.phone);
  const nameN = normText(incoming.fullName);
  const incomingId = (incoming.id || '').trim().toUpperCase();

  let matchIdx = -1;
  if (incomingId && /^TCH-\d{4}-\d{4}$/.test(incomingId)) {
    matchIdx = existingList.findIndex((t) => t.id.toUpperCase() === incomingId);
  }
  if (matchIdx === -1 && phone) {
    matchIdx = existingList.findIndex((t) => normalizePhone(t.phone) === phone);
  }
  if (matchIdx === -1 && nameN) {
    matchIdx = existingList.findIndex((t) => normText(t.fullName) === nameN);
  }

  const now = new Date().toISOString();
  if (matchIdx >= 0) {
    const prev = existingList[matchIdx];
    const upgraded: TeacherRecord = {
      ...prev,
      ...incoming,
      id: prev.id,
      phone: phone || prev.phone,
      updatedAt: now,
      deviceId,
      deletedAt: undefined,
    };
    const nextList = [...existingList];
    nextList[matchIdx] = upgraded;
    return {list: nextList, record: upgraded, matched: true};
  }

  const newId = resolvePersonId(
    'Teacher',
    yearEc,
    existingList.map((t) => t.id),
    incomingId || undefined,
  );
  const created: TeacherRecord = {
    id: newId,
    fullName: incoming.fullName.trim(),
    gender: incoming.gender === 'Female' ? 'Female' : 'Male',
    assignedRole: incoming.assignedRole || '',
    subjects: incoming.subjects || [],
    assignedFolderIds: incoming.assignedFolderIds || [],
    homeroomFolderId: incoming.homeroomFolderId,
    weeklyPeriods: incoming.weeklyPeriods ?? 0,
    academicYear: incoming.academicYear || yearEc,
    registrationStatus: incoming.registrationStatus || 'Active',
    cardStatus: incoming.cardStatus || 'Active',
    phone,
    emergencyContactName: (incoming.emergencyContactName || '').trim(),
    emergencyContactNumber: normalizePhone(incoming.emergencyContactNumber || incoming.emergencyPhone),
    emergencyPhone: normalizePhone(incoming.emergencyContactNumber || incoming.emergencyPhone),
    qualification: incoming.qualification || '',
    identityPhotoRaw: incoming.identityPhotoRaw,
    isLegacyArchive: incoming.isLegacyArchive,
    createdAt: incoming.createdAt || now,
    updatedAt: now,
    deviceId,
  };
  return {
    list: [...existingList, created],
    record: created,
    matched: false,
  };
}

/**
 * Checks strictly identity/profile completeness.
 * NEVER flags Incomplete for missing marks or legacy archives!
 */
export function getMissingProfileFields(
  person: StudentRecord | TeacherRecord,
  role: 'Student' | 'Teacher',
): string[] {
  if (person.isLegacyArchive) return [];
  const missing: string[] = [];
  if (!person.phone || !normalizePhone(person.phone)) missing.push('Phone');
  if (role === 'Student') {
    const s = person as StudentRecord;
    if (!s.motherName?.trim()) missing.push('Mother Name');
    if (!(s.emergencyContactName?.trim() || (s.guardianName?.trim() && s.guardianName !== 'Parent / Guardian'))) {
      missing.push('Emergency Contact Name');
    }
    if (!(s.emergencyContactNumber?.trim() || s.emergencyPhone?.trim())) {
      missing.push('Emergency Contact Number');
    }
    if (!s.fin || s.fin.length < 6) missing.push('FIN');
    if (!s.address && !formatAddressParts(s.addressParts)) missing.push('Address');
  } else {
    const t = person as TeacherRecord;
    if (!t.qualification?.trim()) missing.push('Qualification');
    if (!t.assignedFolderIds?.length) missing.push('Assigned Sections');
  }
  return missing;
}

/**
 * Resolves the live official signatory name & job title from the active
 * Director / Principal record in Teachers, falling back to School Profile settings.
 */
export function resolveDirectorSignatory(snapshot: SchoolDatabaseSnapshot): {
  fullName: string;
  roleTitle: string;
  caption: string;
  fromTeacherRecord: boolean;
} {
  const activeTeachers = snapshot.teachers.filter(
    (t) => !t.deletedAt && t.registrationStatus === 'Active',
  );
  const primaryDirector = activeTeachers.find((t) => {
    const role = (t.assignedRole || '').trim();
    return (
      /\b(director|principal|headmaster|headmistress|head of school)\b/i.test(role) &&
      !/\b(vice|deputy|assistant)\b/i.test(role)
    );
  });

  if (primaryDirector) {
    const fullName = primaryDirector.fullName.trim();
    const roleTitle =
      primaryDirector.assignedRole.trim() ||
      snapshot.settings.directorTitle?.trim() ||
      'School Director';
    return {
      fullName,
      roleTitle,
      caption: `${fullName} — ${roleTitle}`,
      fromTeacherRecord: true,
    };
  }

  const configuredName = (snapshot.settings.directorName || '').trim();
  const matchedByName = configuredName
    ? activeTeachers.find(
        (t) => t.fullName.trim().toLowerCase() === configuredName.toLowerCase(),
      )
    : undefined;

  const fullName =
    matchedByName?.fullName.trim() || configuredName || 'Gadisa Tadesse';
  const roleTitle =
    matchedByName?.assignedRole.trim() ||
    snapshot.settings.directorTitle?.trim() ||
    'School Director';

  return {
    fullName,
    roleTitle,
    caption: `${fullName} — ${roleTitle}`,
    fromTeacherRecord: Boolean(matchedByName),
  };
}

export type EnrollmentFirewallFieldKind =
  | 'personName'
  | 'schoolName'
  | 'addressField'
  | 'numericCode'
  | 'referenceId'
  | 'phone';

export interface EnrollmentFirewallResult {
  ok: boolean;
  error?: string;
}

export const ENROLLMENT_FIREWALL_BLOCK_MESSAGE =
  'Links, code, or special script characters are not allowed';

const DANGEROUS_URL_OR_SCHEME_RE =
  /(?:https?:\/\/|ftp:\/\/|file:\/\/|javascript:|vbscript:|data:|(?:^|[\s(])(?:www\.|t\.me\/|wa\.me\/)|\.(?:com|net|org|io|xyz)(?=$|[^a-zA-Z0-9]))/i;
const DANGEROUS_TAG_OR_HANDLER_RE =
  /<\/?\s*[a-zA-Z!?]|<|>|\bon(?:error|load|click|mouseover|focus|submit|change|input)\s*=/i;
const DANGEROUS_CODE_SYNTAX_RE =
  /[{}\[\];]|=>|\b(?:function|eval|alert|prompt|confirm)\s*\(/i;
const DANGEROUS_SQL_RE =
  /(?:\b(?:SELECT|INSERT|UPDATE|DELETE|DROP|UNION|ALTER|TRUNCATE)\b\s+|--|\/\*|\*\/)/i;

const NAME_AND_SCHOOL_WHITELIST_RE =
  /^[A-Za-z\u1200-\u137F\u1380-\u139F\u2D80-\u2DDF\uAB00-\uAB2F\s'.-]+$/;
const ADDRESS_FIELD_WHITELIST_RE =
  /^[A-Za-z0-9\u1200-\u137F\u1380-\u139F\u2D80-\u2DDF\uAB00-\uAB2F\s,/-]+$/;
const NUMERIC_CODE_WHITELIST_RE = /^[0-9]+$/;
const REFERENCE_ID_WHITELIST_RE = /^[A-Z0-9-]+$/;
const PHONE_WHITELIST_RE = /^[0-9+\s-]+$/;

export function hasDangerousEnrollmentPayload(rawValue: string): boolean {
  const val = rawValue || '';
  if (!val) return false;
  return (
    DANGEROUS_URL_OR_SCHEME_RE.test(val) ||
    DANGEROUS_TAG_OR_HANDLER_RE.test(val) ||
    DANGEROUS_CODE_SYNTAX_RE.test(val) ||
    DANGEROUS_SQL_RE.test(val)
  );
}

/**
 * Strict input firewall for public online enrollment fields.
 * Blocks URLs/links, HTML/XML/SVG tags, JS code syntax, SQL injection keywords,
 * and characters outside each field's strict character whitelist.
 */
export function validateSafeEnrollmentInput(
  fieldKind: EnrollmentFirewallFieldKind,
  rawValue: string,
): EnrollmentFirewallResult {
  const value = rawValue ?? '';
  if (!value.trim()) {
    return {ok: true};
  }

  if (hasDangerousEnrollmentPayload(value)) {
    return {ok: false, error: ENROLLMENT_FIREWALL_BLOCK_MESSAGE};
  }

  switch (fieldKind) {
    case 'personName':
    case 'schoolName':
      return NAME_AND_SCHOOL_WHITELIST_RE.test(value)
        ? {ok: true}
        : {ok: false, error: ENROLLMENT_FIREWALL_BLOCK_MESSAGE};
    case 'addressField':
      return ADDRESS_FIELD_WHITELIST_RE.test(value)
        ? {ok: true}
        : {ok: false, error: ENROLLMENT_FIREWALL_BLOCK_MESSAGE};
    case 'numericCode':
      return NUMERIC_CODE_WHITELIST_RE.test(value.trim())
        ? {ok: true}
        : {ok: false, error: ENROLLMENT_FIREWALL_BLOCK_MESSAGE};
    case 'referenceId':
      return REFERENCE_ID_WHITELIST_RE.test(value.trim())
        ? {ok: true}
        : {ok: false, error: ENROLLMENT_FIREWALL_BLOCK_MESSAGE};
    case 'phone':
      return PHONE_WHITELIST_RE.test(value.trim())
        ? {ok: true}
        : {ok: false, error: ENROLLMENT_FIREWALL_BLOCK_MESSAGE};
    default:
      return {ok: false, error: ENROLLMENT_FIREWALL_BLOCK_MESSAGE};
  }
}

export type EnrollmentAnomalyFieldKey =
  | 'fullName'
  | 'motherName'
  | 'phone'
  | 'fin'
  | 'fan'
  | 'oebStuCode'
  | 'returningOebStuCode'
  | 'grade8AdmissionCode'
  | 'previousSchool'
  | 'transferCertNo'
  | 'region'
  | 'zone'
  | 'woreda'
  | 'town'
  | 'kebele'
  | 'emergencyContactName'
  | 'emergencyContactNumber'
  | 'paymentReference';

export interface EnrollmentInputAnomaly {
  kind: 'returning_enr_id' | 'cleaned_stu_prefix' | 'cleaned_digits';
  tone: 'green' | 'amber';
  message: string;
  detectedEnrId?: string;
  cleanedValue?: string;
}

const RETURNING_ENR_ID_PATTERN = /\bENR-\d{4}-\d{3,5}\b/i;

/**
 * Smart real-time detector for common public-enrollment entry mistakes:
 * - ENR-2019-XXXX entered into a New Student field -> offers 1-tap switch to Returning Student
 * - STU- prefix pasted into OEB STU ID -> auto-cleans digits cleanly with green/amber format badge
 * - Spaces/dashes pasted into FIN/FAN/Grade 8 Admission Code -> auto-cleans digits cleanly
 */
export function detectEnrollmentInputAnomaly(
  fieldKey: EnrollmentAnomalyFieldKey,
  rawValue: string,
): EnrollmentInputAnomaly | null {
  const val = (rawValue || '').trim();
  if (!val) return null;

  if (hasDangerousEnrollmentPayload(val)) {
    return null;
  }

  const enrMatch = RETURNING_ENR_ID_PATTERN.exec(val);
  if (enrMatch && fieldKey !== 'returningOebStuCode') {
    const detectedEnrId = enrMatch[0].toUpperCase();
    return {
      kind: 'returning_enr_id',
      tone: 'amber',
      detectedEnrId,
      message: `Detected returning Student ID (${detectedEnrId}). Already a Biftu Bari student?`,
    };
  }

  if (fieldKey === 'oebStuCode' || fieldKey === 'returningOebStuCode') {
    if (/^\s*STU[-:\s_]*\d+/i.test(val)) {
      const cleanedValue = normalizeOebStuCode(val);
      return {
        kind: 'cleaned_stu_prefix',
        tone: isValidOebStuCode(cleanedValue) ? 'green' : 'amber',
        cleanedValue,
        message: isValidOebStuCode(cleanedValue)
          ? `Removed STU- prefix automatically — saved digits ${cleanedValue} cleanly.`
          : `Removed STU- prefix (${cleanedValue.length} digits). Enter 4–20 digits total.`,
      };
    }
    if (/[\s-]/.test(val) && /\d/.test(val) && /^[0-9\s-]+$/.test(val)) {
      const cleanedValue = normalizeOebStuCode(val);
      return {
        kind: 'cleaned_digits',
        tone: isValidOebStuCode(cleanedValue) ? 'green' : 'amber',
        cleanedValue,
        message: `Auto-cleaned spaces/dashes — ${cleanedValue.length} digits kept cleanly.`,
      };
    }
  }

  if (fieldKey === 'fin' || fieldKey === 'fan' || fieldKey === 'grade8AdmissionCode') {
    if (/[\s-]/.test(val) && /\d/.test(val) && /^[0-9\s-]+$/.test(val)) {
      const cleanedValue =
        fieldKey === 'fin'
          ? normalizeFin(val)
          : fieldKey === 'fan'
            ? normalizeFan(val)
            : normalizeGrade8AdmissionCode(val);
      const targetLen =
        fieldKey === 'fin' ? 12 : fieldKey === 'fan' ? 16 : 7;
      const isComplete = cleanedValue.length === targetLen;
      return {
        kind: 'cleaned_digits',
        tone: isComplete ? 'green' : 'amber',
        cleanedValue,
        message: isComplete
          ? `Auto-cleaned spaces/dashes — ${cleanedValue.length}/${targetLen} digits verified.`
          : `Auto-cleaned spaces/dashes — ${cleanedValue.length}/${targetLen} digits entered.`,
      };
    }
  }

  return null;
}

const BLOCKED_UPLOAD_EXT_RE =
  /\.(?:html?|xhtml|svg|js|mjs|cjs|json|exe|dll|bat|cmd|ps1|sh|bash|php|py|pl|rb|xml|swf|jar|apk|msi|vbs)$/i;
const BLOCKED_UPLOAD_MIME_RE =
  /^(?:text\/html|text\/javascript|application\/javascript|application\/x-javascript|image\/svg\+xml|application\/json|application\/x-msdownload|application\/x-sh|text\/xml|application\/xhtml\+xml)$/i;

export interface FileUploadFirewallResult {
  ok: boolean;
  detectedType?: 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';
  error?: string;
}

function readAsciiSlice(bytes: Uint8Array, start: number, end: number): string {
  let out = '';
  const limit = Math.min(bytes.length, end);
  for (let i = start; i < limit; i += 1) {
    out += String.fromCharCode(bytes[i]);
  }
  return out;
}

/**
 * Strict binary & extension firewall for public enrollment uploads.
 * Rejects executable/script/HTML/SVG/JSON extensions, mismatched MIME/headers,
 * unverified binary signatures, and PDFs containing /JavaScript, /JS, or /Launch.
 */
export async function inspectAndValidateUploadFile(
  file: File,
  options: {allowPdf: boolean; label: string},
): Promise<FileUploadFirewallResult> {
  const fileName = (file.name || '').trim();
  const mime = (file.type || '').trim().toLowerCase();

  if (BLOCKED_UPLOAD_EXT_RE.test(fileName) || BLOCKED_UPLOAD_MIME_RE.test(mime)) {
    return {
      ok: false,
      error: `Unsafe or unsupported file type blocked for ${options.label}. Only clean JPEG, PNG, WebP${options.allowPdf ? ', or PDF' : ''} files are allowed.`,
    };
  }

  if (file.size <= 0) {
    return {
      ok: false,
      error: `Selected ${options.label} file is empty.`,
    };
  }

  const maxScanBytes = options.allowPdf ? Math.min(file.size, 2.5 * 1024 * 1024 + 1024) : 512;
  let bytes: Uint8Array;
  try {
    const buffer = await file.slice(0, maxScanBytes).arrayBuffer();
    bytes = new Uint8Array(buffer);
  } catch {
    return {
      ok: false,
      error: `Could not read ${options.label} file header for security verification.`,
    };
  }

  if (bytes.length < 12) {
    return {
      ok: false,
      error: `Invalid or corrupted ${options.label} file header.`,
    };
  }

  const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const isPng =
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a;
  const isWebp =
    readAsciiSlice(bytes, 0, 4) === 'RIFF' &&
    readAsciiSlice(bytes, 8, 12) === 'WEBP';
  const isPdf = readAsciiSlice(bytes, 0, 5) === '%PDF-';

  const headSnippet = readAsciiSlice(bytes, 0, 256).toLowerCase();
  if (
    headSnippet.includes('<script') ||
    headSnippet.includes('<svg') ||
    headSnippet.includes('<html') ||
    headSnippet.includes('<!doctype html')
  ) {
    return {
      ok: false,
      error: `Links, code, or special script payloads are blocked in ${options.label}.`,
    };
  }

  if (isPdf) {
    if (!options.allowPdf) {
      return {
        ok: false,
        error: `${options.label} must be a verified JPEG, PNG, or WebP image (PDF not accepted here).`,
      };
    }
    const lowerName = fileName.toLowerCase();
    if (lowerName && /\.[a-z0-9]+$/.test(lowerName) && !lowerName.endsWith('.pdf')) {
      return {
        ok: false,
        error: `File extension does not match PDF binary signature for ${options.label}.`,
      };
    }
    let fullPdfText = '';
    try {
      const fullBuf =
        file.size <= maxScanBytes
          ? bytes
          : new Uint8Array(await file.slice(0, 2.5 * 1024 * 1024).arrayBuffer());
      const decoder = new TextDecoder('latin1');
      fullPdfText = decoder.decode(fullBuf);
    } catch {
      fullPdfText = readAsciiSlice(bytes, 0, bytes.length);
    }
    if (/\/(?:JavaScript|JS|Launch)(?=[\s<\[(\/>]|$)/.test(fullPdfText)) {
      return {
        ok: false,
        error: `Unsafe PDF blocked: ${options.label} contains active script or launch actions (/JavaScript, /JS, or /Launch). Upload a clean flat PDF or photo instead.`,
      };
    }
    return {ok: true, detectedType: 'application/pdf'};
  }

  if (isJpeg || isPng || isWebp) {
    const detectedType = isJpeg
      ? 'image/jpeg'
      : isPng
        ? 'image/png'
        : 'image/webp';
    const lowerName = fileName.toLowerCase();
    if (lowerName && !/\.(?:jpe?g|png|webp)$/.test(lowerName)) {
      return {
        ok: false,
        error: `Unsupported file extension for ${options.label}. Rename or export as JPEG, PNG, or WebP.`,
      };
    }
    return {ok: true, detectedType};
  }

  return {
    ok: false,
    error: `Blocked unverified file for ${options.label}: binary header does not match JPEG, PNG, WebP${options.allowPdf ? ', or PDF' : ''}.`,
  };
}


