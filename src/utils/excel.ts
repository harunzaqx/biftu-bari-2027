import * as XLSX from 'xlsx';
import type {StudentRecord, TeacherRecord} from '../types/school';
import {formatAddressParts} from './identity';

/** Force every exported cell to text format (t: 's', z: '@') so Excel never strips leading zeros or turns FIN/FAN into scientific notation. */
function writeTextSheet(
  wb: XLSX.WorkBook,
  sheetName: string,
  rows: Array<Record<string, string>>,
) {
  const headers = rows.length > 0 ? Object.keys(rows[0]) : [];
  const aoa: string[][] = [
    headers,
    ...rows.map((r) => headers.map((h) => String(r[h] ?? ''))),
  ];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  const range = XLSX.utils.decode_range(ws['!ref'] || 'A1');
  for (let R = range.s.r; R <= range.e.r; R++) {
    for (let C = range.s.c; C <= range.e.c; C++) {
      const addr = XLSX.utils.encode_cell({r: R, c: C});
      const cell = ws[addr];
      if (cell) {
        cell.t = 's';
        cell.v = String(cell.v ?? '');
        cell.z = '@';
      }
    }
  }
  ws['!cols'] = headers.map((h) => ({wch: Math.max(14, h.length + 4)}));
  XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31));
}

export function exportStudentsSectionExcel(
  students: StudentRecord[],
  classLabel: string,
  streamLabel: string,
  sectionLabel: string,
) {
  const wb = XLSX.utils.book_new();
  const rows = students.map((s, idx) => ({
    '#': String(idx + 1),
    'Student ID': s.id,
    'OEB Student ID (STU Number)': s.oebStuCode || '',
    'Grade 8 Admission Code': s.grade8AdmissionCode || '',
    'Full Name': s.fullName,
    Gender: s.gender,
    'Date of Birth': s.dateOfBirth,
    Grade: String(s.grade),
    Section: s.section,
    Stream: s.stream,
    'Academic Year (E.C.)': s.academicYear,
    Status: s.registrationStatus,
    'Card Status': s.cardStatus,
    'Mother Name': s.motherName || '',
    'Emergency Contact Name': s.emergencyContactName || s.guardianName || '',
    Phone: s.phone || '',
    'Emergency Contact Number': s.emergencyContactNumber || s.emergencyPhone || '',
    FIN: s.fin || '',
    FAN: s.fan || '',
    Address: s.address || formatAddressParts(s.addressParts),
    'Previous School': s.previousSchool || s.origin?.previousSchoolName || '',
    'Last Grade': s.lastGrade || s.origin?.lastGradeCompleted || '',
    'Transfer Cert No': s.origin?.transferCertNo || '',
    Monitor: s.isMonitor ? 'Yes' : 'No',
    Repeating: s.repeating ? 'Yes' : 'No',
  }));
  writeTextSheet(wb, 'Students', rows);
  const safe = (v: string) => v.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '');
  const filename = `${safe(classLabel)}_${safe(streamLabel)}_${safe(sectionLabel)}_All_Students.xlsx`;
  XLSX.writeFile(wb, filename);
  return filename;
}

export function exportTeachersFullExcel(
  teachers: TeacherRecord[],
  subjectNameById: (id: string) => string,
  folderLabelById: (id: string) => string,
) {
  const wb = XLSX.utils.book_new();
  const rows = teachers.map((t, idx) => ({
    '#': String(idx + 1),
    'Teacher ID': t.id,
    'Full Name': t.fullName,
    Gender: t.gender,
    'Assigned Role': t.assignedRole,
    Qualification: t.qualification,
    Phone: t.phone || '',
    'Emergency Contact Name': t.emergencyContactName || '',
    'Emergency Contact Number': t.emergencyContactNumber || t.emergencyPhone || '',
    Subjects: t.subjects.map(subjectNameById).join(', '),
    'Assigned Sections': t.assignedFolderIds.map(folderLabelById).join(', '),
    Homeroom: t.homeroomFolderId ? folderLabelById(t.homeroomFolderId) : '',
    'Weekly Periods': String(t.weeklyPeriods ?? 0),
    Status: t.registrationStatus,
    'Card Status': t.cardStatus,
  }));
  writeTextSheet(wb, 'Teachers', rows);
  const filename = 'BiftuBari_Teachers_Full_Data.xlsx';
  XLSX.writeFile(wb, filename);
  return filename;
}

export function pickColumn(
  row: Record<string, unknown>,
  candidates: string[],
): string {
  const keys = Object.keys(row);
  for (const cand of candidates) {
    const exact = keys.find(
      (k) => k.trim().toLowerCase() === cand.toLowerCase(),
    );
    if (exact && row[exact] !== undefined && row[exact] !== null) {
      return String(row[exact]).trim();
    }
  }
  for (const cand of candidates) {
    const partial = keys.find((k) =>
      k.trim().toLowerCase().includes(cand.toLowerCase()),
    );
    if (partial && row[partial] !== undefined && row[partial] !== null) {
      return String(row[partial]).trim();
    }
  }
  return '';
}

export function detectHistoryLayout(
  rows: Array<Record<string, unknown>>,
): 'wide' | 'long' {
  if (rows.length === 0) return 'long';
  const keys = Object.keys(rows[0]).map((k) => k.toLowerCase());
  const hasSubjectCol = keys.some(
    (k) => k.includes('subject') || k.includes('course'),
  );
  const hasScoreCol = keys.some(
    (k) => k === 'score' || k === 'mark' || k === 'total',
  );
  if (hasSubjectCol && hasScoreCol) return 'long';
  return 'wide';
}
