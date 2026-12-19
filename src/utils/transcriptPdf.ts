import {jsPDF} from 'jspdf';
import type {SchoolDatabaseSnapshot, StudentRecord} from '../types/school';

/**
 * Generates an Official Multi-Year A4 Transcript PDF merging:
 * previousTranscripts (outside-school) + schoolYearHistory (closed Biftu Bari years) + active completed terms
 * ordered Grade 9 -> Grade 12 with separated stream sections (General, Natural Science, Social Science).
 */
export function exportOfficialTranscriptPdf(
  student: StudentRecord,
  snapshot: SchoolDatabaseSnapshot,
) {
  const doc = new jsPDF({format: 'a4', unit: 'mm'});
  const {settings} = snapshot;

  // Header
  doc.setFillColor(11, 59, 140);
  doc.rect(0, 0, 210, 28, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(16);
  doc.text(settings.schoolName.toUpperCase(), 14, 12);
  doc.setFontSize(9.5);
  doc.text(
    `${settings.locationLine} | ${settings.regionLine}`,
    14,
    18,
  );
  doc.setFontSize(10.5);
  doc.text('OFFICIAL MULTI-YEAR ACADEMIC TRANSCRIPT (GRADES 9–12)', 14, 24);

  // Student summary box
  doc.setTextColor(15, 23, 42);
  doc.setFontSize(10);
  let y = 37;
  doc.setDrawColor(191, 219, 254);
  doc.rect(14, 32, 182, 22);
  doc.text(`Student Name: ${student.fullName}`, 18, y);
  doc.text(`Permanent ID: ${student.id}`, 120, y);
  y += 6;
  doc.text(`Gender: ${student.gender}`, 18, y);
  doc.text(`Current Grade/Stream: G${student.grade}${student.section} (${student.stream})`, 65, y);
  doc.text(`Status: ${student.registrationStatus}`, 150, y);
  y += 6;
  doc.text(`FIN: ${student.fin || '—'}`, 18, y);
  doc.text(`FAN: ${student.fan || '—'}`, 65, y);
  doc.text(`Issued: ${new Date().toLocaleDateString('en-GB')}`, 150, y);

  y = 63;

  // Combine sources into structured stream buckets ordered G9 -> G12
  type TranscriptRow = {
    grade: number;
    yearEc: string;
    source: string;
    average: number;
    decision: string;
  };
  const generalRows: TranscriptRow[] = [];
  const naturalRows: TranscriptRow[] = [];
  const socialRows: TranscriptRow[] = [];

  const pushBucket = (stream: string, row: TranscriptRow) => {
    if (stream === 'Natural Science') naturalRows.push(row);
    else if (stream === 'Social Science') socialRows.push(row);
    else generalRows.push(row);
  };

  // 1. Outside-school previousTranscripts
  student.previousTranscripts?.general?.forEach((e) =>
    pushBucket('General', {
      grade: e.grade,
      yearEc: e.academicYearEc,
      source: `External: ${e.schoolName}`,
      average: e.average,
      decision: 'Verified',
    }),
  );
  student.previousTranscripts?.naturalScience?.forEach((e) =>
    pushBucket('Natural Science', {
      grade: e.grade,
      yearEc: e.academicYearEc,
      source: `External: ${e.schoolName}`,
      average: e.average,
      decision: 'Verified',
    }),
  );
  student.previousTranscripts?.socialScience?.forEach((e) =>
    pushBucket('Social Science', {
      grade: e.grade,
      yearEc: e.academicYearEc,
      source: `External: ${e.schoolName}`,
      average: e.average,
      decision: 'Verified',
    }),
  );

  // 2. Closed internal Biftu Bari schoolYearHistory
  Object.values(student.schoolYearHistory || {}).forEach((h) =>
    pushBucket(h.stream, {
      grade: h.grade,
      yearEc: h.yearEc,
      source: 'Biftu Bari Secondary School',
      average: h.yearlyAverage,
      decision: h.decision,
    }),
  );

  // 3. Active completed terms
  const activeMarks = snapshot.marks.filter(
    (m) => m.studentId === student.id && !m.absentSkip && !m.deletedAt,
  );
  if (activeMarks.length > 0) {
    const avg = Number(
      (activeMarks.reduce((a, b) => a + b.total, 0) / activeMarks.length).toFixed(2),
    );
    pushBucket(student.stream, {
      grade: student.grade,
      yearEc: settings.academicYear,
      source: `Active Term (${settings.activeSemester})`,
      average: avg,
      decision: avg >= settings.passMark ? 'Passing' : 'Below Pass Mark',
    });
  }

  const renderSection = (title: string, rows: TranscriptRow[]) => {
    if (y > 250) {
      doc.addPage();
      y = 20;
    }
    doc.setFillColor(224, 236, 255);
    doc.rect(14, y, 182, 7.5, 'F');
    doc.setTextColor(11, 59, 140);
    doc.setFontSize(10);
    doc.text(title, 18, y + 5.2);
    y += 12;

    doc.setTextColor(15, 23, 42);
    doc.setFontSize(9);
    if (rows.length === 0) {
      doc.setTextColor(100, 116, 139);
      doc.text('No recorded transcript entries for this stream.', 18, y);
      y += 9;
      return;
    }

    rows.sort((a, b) => a.grade - b.grade);
    doc.text('Grade', 18, y);
    doc.text('Year (E.C.)', 38, y);
    doc.text('Institution / Term', 64, y);
    doc.text('Average', 142, y);
    doc.text('Decision', 166, y);
    y += 2;
    doc.line(14, y, 196, y);
    y += 5;

    rows.forEach((r) => {
      doc.setTextColor(15, 23, 42);
      doc.text(`Grade ${r.grade}`, 18, y);
      doc.text(r.yearEc, 38, y);
      doc.text(r.source.slice(0, 42), 64, y);
      doc.text(r.average.toFixed(2), 142, y);
      doc.text(r.decision, 166, y);
      y += 6;
    });
    y += 5;
  };

  renderSection('General Secondary Stream (Grades 9–10)', generalRows);
  renderSection('Natural Science Stream (Grades 11–12)', naturalRows);
  renderSection('Social Science Stream (Grades 11–12)', socialRows);

  // Active term subject breakdown if present
  if (activeMarks.length > 0 && y < 235) {
    y += 3;
    doc.setFontSize(9.5);
    doc.setTextColor(11, 59, 140);
    doc.text(`Current Subject Marks (${settings.academicYear} E.C. · ${settings.activeSemester})`, 14, y);
    y += 6;
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);
    activeMarks.forEach((m) => {
      if (y > 268) {
        doc.addPage();
        y = 20;
      }
      const subName =
        snapshot.subjects.find((s) => s.id === m.subjectId)?.name || m.subjectId;
      doc.text(subName, 18, y);
      doc.text(`CA ${m.continuous} / Mid ${m.midterm} / Final ${m.finalExam}`, 82, y);
      doc.text(`Total: ${m.total.toFixed(1)}`, 156, y);
      y += 5.5;
    });
  }

  // Signature block
  const sigY = Math.max(y + 18, 258);
  doc.setDrawColor(148, 163, 184);
  doc.line(20, sigY, 78, sigY);
  doc.line(130, sigY, 188, sigY);
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text('Registrar / Record Officer', 20, sigY + 4.5);
  doc.text(`Director: ${settings.directorName}`, 130, sigY + 4.5);

  const filename = `Transcript_${student.id}_${student.fullName.replace(/[^A-Za-z0-9]+/g, '_')}.pdf`;
  doc.save(filename);
  return filename;
}

export function formatOrdinalRank(rank?: number): string {
  if (!rank || rank <= 0) return '—';
  const mod100 = rank % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${rank}th`;
  switch (rank % 10) {
    case 1: return `${rank}st`;
    case 2: return `${rank}nd`;
    case 3: return `${rank}rd`;
    default: return `${rank}th`;
  }
}

export function computePeriodClock(
  startTime: string,
  durationMin: number,
  periodNum: number,
  breakAfter: number,
  breakMin: number,
): {start: string; end: string; breakRange?: {start: string; end: string}} {
  const [hStr, mStr] = (startTime || '08:00').split(':');
  const startBase = (parseInt(hStr, 10) || 8) * 60 + (parseInt(mStr, 10) || 0);
  const fmt = (total: number) => {
    const h = Math.floor(total / 60) % 24;
    const m = total % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  };
  let cursor = startBase + (periodNum - 1) * durationMin;
  if (periodNum > breakAfter) cursor += breakMin;
  const end = cursor + durationMin;
  const breakRange =
    periodNum === breakAfter
      ? {start: fmt(end), end: fmt(end + breakMin)}
      : undefined;
  return {start: fmt(cursor), end: fmt(end), breakRange};
}
