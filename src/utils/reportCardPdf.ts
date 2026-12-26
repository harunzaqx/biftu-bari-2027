import {jsPDF} from 'jspdf';
import QRCode from 'qrcode';
import {subjectAppliesToFolder} from '../data/subjectPresets';
import type {
  ClassFolder,
  SchoolDatabaseSnapshot,
  StudentConductEntry,
  StudentRecord,
} from '../types/school';
import {
  compareStudentsByRollThenName,
  formatDualDate,
} from './ethiopianDate';
import {DEFAULT_SCHOOL_STAMP_TRANSFORM} from './imagePipeline';
import {resolveDirectorSignatory} from './identity';
import {buildStudentVerificationUrl} from './qrVerify';
import {getEffectiveSchoolLogo} from './schoolLogo';
import {formatOrdinalRank} from './transcriptPdf';

export type ReportCardSemester = 'S1' | 'S2' | 'Annual';

export interface ReportCardSubjectRow {
  subjectId: string;
  subjectName: string;
  subjectCode: string;
  s1Continuous: number | null;
  s1Midterm: number | null;
  s1FinalExam: number | null;
  s1Total: number | null;
  s2Continuous: number | null;
  s2Midterm: number | null;
  s2FinalExam: number | null;
  s2Total: number | null;
  yearlyAverage: number | null;
  activeContinuous: number | null;
  activeMidterm: number | null;
  activeFinalExam: number | null;
  activeTotal: number | null;
  gradeLetter: string;
  passThreshold: number;
  passed: boolean;
}

export interface ComputedReportCard {
  student: StudentRecord;
  folder: ClassFolder | undefined;
  academicYear: string;
  semester: ReportCardSemester;
  rollNumber: number;
  subjects: ReportCardSubjectRow[];
  s1TotalScore: number | null;
  s2TotalScore: number | null;
  annualTotalScore: number | null;
  semesterTotal: number | null;
  s1Average: number | null;
  s2Average: number | null;
  yearlyAverage: number | null;
  activeAverage: number | null;
  s1Rank: number | null;
  s2Rank: number | null;
  yearlyRank: number | null;
  activeRank: number | null;
  sectionCount: number;
  s1Attendance: {present: number; absent: number; late: number; excused: number};
  s2Attendance: {present: number; absent: number; late: number; excused: number};
  totalAttendance: {present: number; absent: number; late: number; excused: number};
  activeAttendance: {present: number; absent: number; late: number; excused: number};
  conductGrade: string;
  latestConductNote: string;
  promotionStatus: 'Promoted' | 'Detained' | 'Pending';
  verifyUrl: string;
}

export function computeGradeLetter(score: number | null): string {
  if (score === null || !Number.isFinite(score)) return '—';
  if (score >= 90) return 'A+';
  if (score >= 85) return 'A';
  if (score >= 80) return 'A-';
  if (score >= 75) return 'B+';
  if (score >= 70) return 'B';
  if (score >= 65) return 'B-';
  if (score >= 60) return 'C+';
  if (score >= 50) return 'C';
  if (score >= 40) return 'D';
  return 'F';
}

function deriveConductGrade(logs: StudentConductEntry[] | undefined): string {
  const active = (logs || []).filter((l) => !l.deletedAt);
  if (active.length === 0) return 'A (Very Good)';
  const warnings = active.filter((l) => l.category === 'Conduct Warning').length;
  const commendations = active.filter((l) => l.category === 'Commendation').length;
  if (warnings >= 3) return 'D (Needs Improvement)';
  if (warnings === 2) return 'C (Fair)';
  if (warnings === 1) return commendations >= 2 ? 'B (Good)' : 'B- (Satisfactory)';
  if (commendations >= 2) return 'A+ (Exemplary)';
  return 'A (Very Good)';
}

function deriveLatestConductNote(logs: StudentConductEntry[] | undefined): string {
  const active = (logs || [])
    .filter((l) => !l.deletedAt && (l.note || '').trim().length > 0)
    .sort(
      (a, b) =>
        Date.parse(b.dateIso || b.updatedAt || b.createdAt || '') -
        Date.parse(a.dateIso || a.updatedAt || a.createdAt || ''),
    );
  if (active.length === 0) return 'No conduct incidents recorded.';
  const latest = active[0];
  const noteText = latest.note.trim().replace(/\s+/g, ' ');
  return `${latest.category}: ${noteText.slice(0, 96)}${noteText.length > 96 ? '…' : ''}`;
}

function isS1Date(isoDate: string): boolean {
  const month = Number((isoDate || '').slice(5, 7));
  if (!Number.isFinite(month) || month <= 0) return true;
  return month >= 9 || month <= 1;
}

function rankSectionAverages(entries: Array<{studentId: string; avg: number}>): Map<string, number> {
  const sorted = [...entries].sort((a, b) => b.avg - a.avg);
  const rankMap = new Map<string, number>();
  let lastAvg: number | null = null;
  let lastRank = 0;
  sorted.forEach((entry, idx) => {
    const rank = lastAvg !== null && Math.abs(entry.avg - lastAvg) < 0.005 ? lastRank : idx + 1;
    lastAvg = entry.avg;
    lastRank = rank;
    rankMap.set(entry.studentId, rank);
  });
  return rankMap;
}

export function computeSectionReportCards(
  snapshot: SchoolDatabaseSnapshot,
  folderId: string,
  academicYear?: string,
  semester: ReportCardSemester = 'Annual',
): ComputedReportCard[] {
  const targetYear = academicYear || snapshot.settings.academicYear;
  const folder = snapshot.classFolders.find((f) => f.id === folderId);
  const sectionStudents = snapshot.students
    .filter(
      (s) => !s.deletedAt && s.folderId === folderId && s.registrationStatus === 'Active',
    )
    .sort(compareStudentsByRollThenName);

  const defaultPass = snapshot.settings.passMark ?? 50;
  const folderSubjects = snapshot.subjects
    .filter(
      (sub) =>
        sub.status !== 'archived' &&
        (!folder || subjectAppliesToFolder(sub, folder.grade, folder.stream, folder.id)),
    )
    .sort((a, b) => a.name.localeCompare(b.name));

  const yearMarks = snapshot.marks.filter(
    (m) => !m.deletedAt && m.academicYear === targetYear && m.folderId === folderId,
  );
  const folderAttendance = snapshot.attendance.filter(
    (a) => !a.deletedAt && a.folderId === folderId && a.subjectId === 'homeroom',
  );

  const intermediate = sectionStudents.map((student, idx) => {
    const studentMarks = yearMarks.filter((m) => m.studentId === student.id && !m.absentSkip);
    const subjectIdsInMarks = new Set(studentMarks.map((m) => m.subjectId));
    const mergedSubjectList = [
      ...folderSubjects,
      ...snapshot.subjects.filter(
        (s) => subjectIdsInMarks.has(s.id) && !folderSubjects.some((fs) => fs.id === s.id),
      ),
    ];

    const subjects: ReportCardSubjectRow[] = mergedSubjectList.map((sub) => {
      const m1 = studentMarks.find((m) => m.subjectId === sub.id && m.semester === 'S1');
      const m2 = studentMarks.find((m) => m.subjectId === sub.id && m.semester === 'S2');

      const s1Continuous = m1 ? Number(m1.continuous.toFixed(1)) : null;
      const s1Midterm = m1 ? Number(m1.midterm.toFixed(1)) : null;
      const s1FinalExam = m1 ? Number(m1.finalExam.toFixed(1)) : null;
      const s1Total = m1 ? Number(m1.total.toFixed(1)) : null;

      const s2Continuous = m2 ? Number(m2.continuous.toFixed(1)) : null;
      const s2Midterm = m2 ? Number(m2.midterm.toFixed(1)) : null;
      const s2FinalExam = m2 ? Number(m2.finalExam.toFixed(1)) : null;
      const s2Total = m2 ? Number(m2.total.toFixed(1)) : null;

      const yearlyAverage =
        s1Total !== null && s2Total !== null
          ? Number(((s1Total + s2Total) / 2).toFixed(1))
          : s1Total !== null
            ? s1Total
            : s2Total;

      const activeContinuous =
        semester === 'S1'
          ? s1Continuous
          : semester === 'S2'
            ? s2Continuous
            : s1Continuous !== null && s2Continuous !== null
              ? Number(((s1Continuous + s2Continuous) / 2).toFixed(1))
              : s1Continuous ?? s2Continuous;
      const activeMidterm =
        semester === 'S1'
          ? s1Midterm
          : semester === 'S2'
            ? s2Midterm
            : s1Midterm !== null && s2Midterm !== null
              ? Number(((s1Midterm + s2Midterm) / 2).toFixed(1))
              : s1Midterm ?? s2Midterm;
      const activeFinalExam =
        semester === 'S1'
          ? s1FinalExam
          : semester === 'S2'
            ? s2FinalExam
            : s1FinalExam !== null && s2FinalExam !== null
              ? Number(((s1FinalExam + s2FinalExam) / 2).toFixed(1))
              : s1FinalExam ?? s2FinalExam;
      const activeTotal =
        semester === 'S1'
          ? s1Total
          : semester === 'S2'
            ? s2Total
            : yearlyAverage;

      const passThreshold = sub.passThreshold ?? defaultPass;
      return {
        subjectId: sub.id,
        subjectName: sub.name,
        subjectCode: sub.code,
        s1Continuous,
        s1Midterm,
        s1FinalExam,
        s1Total,
        s2Continuous,
        s2Midterm,
        s2FinalExam,
        s2Total,
        yearlyAverage,
        activeContinuous,
        activeMidterm,
        activeFinalExam,
        activeTotal,
        gradeLetter: computeGradeLetter(activeTotal),
        passThreshold,
        passed: activeTotal !== null ? activeTotal >= passThreshold : false,
      };
    });

    const s1Vals = subjects.map((s) => s.s1Total).filter((v): v is number => v !== null);
    const s2Vals = subjects.map((s) => s.s2Total).filter((v): v is number => v !== null);
    const yVals = subjects.map((s) => s.yearlyAverage).filter((v): v is number => v !== null);

    const s1TotalScore =
      s1Vals.length > 0 ? Number(s1Vals.reduce((a, b) => a + b, 0).toFixed(1)) : null;
    const s2TotalScore =
      s2Vals.length > 0 ? Number(s2Vals.reduce((a, b) => a + b, 0).toFixed(1)) : null;
    const annualTotalScore =
      yVals.length > 0 ? Number(yVals.reduce((a, b) => a + b, 0).toFixed(1)) : null;

    const s1Average =
      s1Vals.length > 0 ? Number((s1Vals.reduce((a, b) => a + b, 0) / s1Vals.length).toFixed(2)) : null;
    const s2Average =
      s2Vals.length > 0 ? Number((s2Vals.reduce((a, b) => a + b, 0) / s2Vals.length).toFixed(2)) : null;
    const yearlyAverage =
      yVals.length > 0 ? Number((yVals.reduce((a, b) => a + b, 0) / yVals.length).toFixed(2)) : null;

    const semesterTotal =
      semester === 'S1'
        ? s1TotalScore
        : semester === 'S2'
          ? s2TotalScore
          : annualTotalScore;
    const activeAverage =
      semester === 'S1'
        ? s1Average
        : semester === 'S2'
          ? s2Average
          : yearlyAverage;

    const s1Attendance = {present: 0, absent: 0, late: 0, excused: 0};
    const s2Attendance = {present: 0, absent: 0, late: 0, excused: 0};
    folderAttendance
      .filter((a) => a.studentId === student.id)
      .forEach((a) => {
        const bucket = isS1Date(a.date) ? s1Attendance : s2Attendance;
        if (a.status === 'Present') bucket.present += 1;
        else if (a.status === 'Absent') bucket.absent += 1;
        else if (a.status === 'Late') bucket.late += 1;
        else if (a.status === 'Excused') bucket.excused += 1;
      });

    const totalAttendance = {
      present: s1Attendance.present + s2Attendance.present,
      absent: s1Attendance.absent + s2Attendance.absent,
      late: s1Attendance.late + s2Attendance.late,
      excused: s1Attendance.excused + s2Attendance.excused,
    };
    const activeAttendance =
      semester === 'S1'
        ? s1Attendance
        : semester === 'S2'
          ? s2Attendance
          : totalAttendance;

    const activeVals = semester === 'S1' ? s1Vals : semester === 'S2' ? s2Vals : yVals;
    const hasAnyGrade = activeVals.length > 0;
    const failedCoreCount = subjects.filter((s) => s.activeTotal !== null && !s.passed).length;
    const promotionStatus: 'Promoted' | 'Detained' | 'Pending' = !hasAnyGrade
      ? 'Pending'
      : activeAverage !== null && activeAverage >= defaultPass && failedCoreCount <= 2
        ? 'Promoted'
        : 'Detained';

    return {
      student,
      folder,
      academicYear: targetYear,
      semester,
      rollNumber: student.rollNumber && student.rollNumber > 0 ? student.rollNumber : idx + 1,
      subjects,
      s1TotalScore,
      s2TotalScore,
      annualTotalScore,
      semesterTotal,
      s1Average,
      s2Average,
      yearlyAverage,
      activeAverage,
      s1Attendance,
      s2Attendance,
      totalAttendance,
      activeAttendance,
      conductGrade: deriveConductGrade(student.conductLogs),
      latestConductNote: deriveLatestConductNote(student.conductLogs),
      promotionStatus,
      verifyUrl: buildStudentVerificationUrl(student),
    };
  });

  const s1Ranks = rankSectionAverages(
    intermediate
      .filter((c) => c.s1Average !== null)
      .map((c) => ({studentId: c.student.id, avg: c.s1Average!})),
  );
  const s2Ranks = rankSectionAverages(
    intermediate
      .filter((c) => c.s2Average !== null)
      .map((c) => ({studentId: c.student.id, avg: c.s2Average!})),
  );
  const yRanks = rankSectionAverages(
    intermediate
      .filter((c) => c.yearlyAverage !== null)
      .map((c) => ({studentId: c.student.id, avg: c.yearlyAverage!})),
  );

  return intermediate.map((card) => {
    const s1Rank = s1Ranks.get(card.student.id) ?? null;
    const s2Rank = s2Ranks.get(card.student.id) ?? null;
    const yearlyRank = yRanks.get(card.student.id) ?? null;
    const activeRank =
      semester === 'S1' ? s1Rank : semester === 'S2' ? s2Rank : yearlyRank;
    return {
      ...card,
      s1Rank,
      s2Rank,
      yearlyRank,
      activeRank,
      sectionCount: intermediate.length,
    };
  });
}

function loadImgElement(src?: string): Promise<HTMLImageElement | null> {
  if (!src) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

async function renderCircularLogoDataUrl(src: string): Promise<string | null> {
  const img = await loadImgElement(src);
  if (!img) return null;
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size / 2 - 4, 0, Math.PI * 2);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.clip();
  ctx.drawImage(img, 0, 0, size, size);
  ctx.strokeStyle = '#D99B26';
  ctx.lineWidth = 8;
  ctx.stroke();
  return canvas.toDataURL('image/png');
}

async function renderPortraitDataUrl(src?: string): Promise<string | null> {
  const img = await loadImgElement(src);
  if (!img) return null;
  const w = 220;
  const h = 260;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(0, 0, w, h);
  const iw = img.naturalWidth || w;
  const ih = img.naturalHeight || h;
  const scale = Math.max(w / iw, h / ih);
  const sw = w / scale;
  const sh = h / scale;
  const sx = (iw - sw) / 2;
  const sy = Math.max(0, (ih - sh) * 0.2);
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, w, h);
  return canvas.toDataURL('image/jpeg', 0.92);
}

async function renderSolidSignatureDataUrl(src?: string): Promise<string | null> {
  const img = await loadImgElement(src);
  if (!img) return null;
  const w = 380;
  const h = 130;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, w, h);
  const imgData = ctx.getImageData(0, 0, w, h);
  const d = imgData.data;
  for (let i = 0; i < d.length; i += 4) {
    const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    if (d[i + 3] < 20 || lum > 228) {
      d[i + 3] = 0;
    } else {
      d[i] = 11;
      d[i + 1] = 37;
      d[i + 2] = 69;
      d[i + 3] = Math.min(255, Math.max(165, Math.round((240 - lum) * 1.65)));
    }
  }
  ctx.putImageData(imgData, 0, 0);
  return canvas.toDataURL('image/png');
}

async function renderSchoolStampDataUrl(
  src?: string,
  opacity = 0.78,
): Promise<string | null> {
  const img = await loadImgElement(src);
  if (!img) return null;
  const size = 240;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.globalAlpha = Math.max(0.45, Math.min(0.88, opacity));
  ctx.drawImage(img, 0, 0, size, size);
  return canvas.toDataURL('image/png');
}

function semesterHeading(semester: ReportCardSemester): string {
  if (semester === 'S1') return 'SEMESTER 1 REPORT CARD';
  if (semester === 'S2') return 'SEMESTER 2 REPORT CARD';
  return 'ANNUAL REPORT CARD';
}

function wrapTextLines(doc: jsPDF, text: string, maxWidth: number, maxLines = 2): string[] {
  const lines = doc.splitTextToSize(text, maxWidth) as string[];
  return lines.slice(0, maxLines);
}

async function paintReportCardPage(
  doc: jsPDF,
  card: ComputedReportCard,
  snapshot: SchoolDatabaseSnapshot,
  sharedAssets: {
    logoDataUrl: string | null;
    stampDataUrl: string | null;
    sigDataUrl: string | null;
  },
) {
  const {settings} = snapshot;
  const {student} = card;
  const dualDateLabel = formatDualDate(new Date());
  const [portraitDataUrl, qrDataUrl] = await Promise.all([
    renderPortraitDataUrl(student.identityPhotoRaw),
    QRCode.toDataURL(card.verifyUrl, {
      width: 240,
      margin: 2,
      errorCorrectionLevel: 'L',
      color: {dark: '#0B2545', light: '#FFFFFF'},
    }).catch(() => null),
  ]);

  // Page frame border (#0B2545 & #D99B26)
  doc.setDrawColor(11, 37, 69);
  doc.setLineWidth(0.7);
  doc.rect(8, 8, 194, 281);
  doc.setDrawColor(217, 155, 38);
  doc.setLineWidth(0.35);
  doc.rect(10, 10, 190, 277);

  // Navy Header Band
  doc.setFillColor(11, 37, 69);
  doc.rect(10, 10, 190, 32, 'F');
  doc.setFillColor(217, 155, 38);
  doc.rect(10, 42, 190, 1.4, 'F');

  if (sharedAssets.logoDataUrl) {
    doc.addImage(sharedAssets.logoDataUrl, 'PNG', 14.5, 14, 23, 23);
  }

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.text(settings.schoolName.toUpperCase(), 42, 20.5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  doc.setTextColor(226, 232, 240);
  doc.text(`${settings.locationLine} • ${settings.regionLine}`, 42, 25.8);

  doc.setTextColor(246, 196, 83);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text(`OFFICIAL ${semesterHeading(card.semester)}`, 42, 32.5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  doc.setTextColor(203, 213, 225);
  doc.text(`Issued: ${dualDateLabel}`, 42, 37.8);

  // Right Term/Year Pill
  doc.setDrawColor(217, 155, 38);
  doc.setFillColor(18, 52, 94);
  doc.roundedRect(156, 14.5, 38, 22, 2, 2, 'FD');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.text('ACADEMIC YEAR', 175, 20, {align: 'center'});
  doc.setFontSize(10.5);
  doc.setTextColor(246, 196, 83);
  doc.text(`${card.academicYear} E.C.`, 175, 26, {align: 'center'});
  doc.setFontSize(7.5);
  doc.setTextColor(226, 232, 240);
  doc.text(
    card.semester === 'Annual' ? 'ANNUAL' : card.semester === 'S1' ? 'SEMESTER 1' : 'SEMESTER 2',
    175,
    32,
    {align: 'center'},
  );

  // Student Metadata Card
  const infoY = 47.5;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(14, infoY, 182, 32, 2, 2, 'FD');

  // Portrait right side
  const px = 170;
  const py = infoY + 3;
  doc.setFillColor(226, 232, 240);
  doc.rect(px, py, 22, 26, 'F');
  if (portraitDataUrl) {
    doc.addImage(portraitDataUrl, 'JPEG', px, py, 22, 26);
  } else {
    doc.setFontSize(11);
    doc.setTextColor(100, 116, 139);
    doc.text(student.fullName.slice(0, 2).toUpperCase(), px + 11, py + 14.5, {align: 'center'});
  }
  doc.setDrawColor(148, 163, 184);
  doc.rect(px, py, 22, 26);

  doc.setTextColor(100, 116, 139);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.2);
  doc.text('STUDENT FULL NAME', 18, infoY + 6.5);
  doc.text('ENR ID', 100, infoY + 6.5);
  doc.text('OEB STU ID', 135, infoY + 6.5);

  doc.setTextColor(11, 37, 69);
  doc.setFontSize(10.5);
  doc.text(student.fullName.slice(0, 38), 18, infoY + 12);
  doc.setFont('courier', 'bold');
  doc.setFontSize(9.5);
  doc.text(student.id, 100, infoY + 12);
  doc.text((student.oebStuCode || '—').slice(0, 16), 135, infoY + 12);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.2);
  doc.setTextColor(100, 116, 139);
  doc.text('GRADE / SECTION / STREAM', 18, infoY + 20);
  doc.text('ROLL #', 100, infoY + 20);
  doc.text('GENDER', 124, infoY + 20);
  doc.text('CONDUCT', 146, infoY + 20);

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.8);
  doc.text(
    `Grade ${student.grade} • Sec ${student.section} • ${student.stream}`,
    18,
    infoY + 25.5,
  );
  doc.text(`#${card.rollNumber}`, 100, infoY + 25.5);
  doc.text(student.gender, 124, infoY + 25.5);
  doc.text(card.conductGrade.split(' ')[0], 146, infoY + 25.5);

  // Subject Breakdown Table
  let y = 84;
  doc.setFillColor(11, 37, 69);
  doc.rect(14, y, 182, 8.2, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.text('SUBJECT', 17.5, y + 5.6);

  if (card.semester === 'Annual') {
    doc.text('SEM 1', 98, y + 5.6, {align: 'right'});
    doc.text('SEM 2', 120, y + 5.6, {align: 'right'});
    doc.text('AVG / 100', 147, y + 5.6, {align: 'right'});
    doc.text('GRADE', 168, y + 5.6, {align: 'center'});
    doc.text('STATUS', 192.5, y + 5.6, {align: 'right'});
  } else {
    doc.text('ASSESS.', 98, y + 5.6, {align: 'right'});
    doc.text('MID', 118, y + 5.6, {align: 'right'});
    doc.text('FINAL', 138, y + 5.6, {align: 'right'});
    doc.text('TOTAL / 100', 168, y + 5.6, {align: 'right'});
    doc.text('GRADE', 188, y + 5.6, {align: 'center'});
  }
  y += 8.2;

  const rowH = Math.min(7.2, Math.max(5.4, 102 / Math.max(card.subjects.length, 1)));
  doc.setFontSize(8.1);

  card.subjects.forEach((sub, idx) => {
    if (idx % 2 === 1) {
      doc.setFillColor(248, 250, 252);
      doc.rect(14, y, 182, rowH, 'F');
    }
    doc.setDrawColor(226, 232, 240);
    doc.line(14, y + rowH, 196, y + rowH);

    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    const nameLabel = sub.subjectCode
      ? `${sub.subjectName.slice(0, 30)} (${sub.subjectCode})`
      : sub.subjectName.slice(0, 34);
    doc.text(nameLabel, 17.5, y + rowH * 0.68);
    doc.setFont('helvetica', 'normal');

    if (card.semester === 'Annual') {
      doc.text(sub.s1Total !== null ? sub.s1Total.toFixed(1) : '—', 98, y + rowH * 0.68, {align: 'right'});
      doc.text(sub.s2Total !== null ? sub.s2Total.toFixed(1) : '—', 120, y + rowH * 0.68, {align: 'right'});
      doc.setFont('helvetica', 'bold');
      doc.text(
        sub.yearlyAverage !== null ? sub.yearlyAverage.toFixed(1) : '—',
        147,
        y + rowH * 0.68,
        {align: 'right'},
      );
      doc.text(sub.gradeLetter, 168, y + rowH * 0.68, {align: 'center'});
      if (sub.yearlyAverage === null) {
        doc.setTextColor(100, 116, 139);
        doc.text('Pending', 192.5, y + rowH * 0.68, {align: 'right'});
      } else if (sub.passed) {
        doc.setTextColor(6, 95, 70);
        doc.text('Pass', 192.5, y + rowH * 0.68, {align: 'right'});
      } else {
        doc.setTextColor(185, 28, 28);
        doc.text('Fail', 192.5, y + rowH * 0.68, {align: 'right'});
      }
    } else {
      doc.text(
        sub.activeContinuous !== null ? sub.activeContinuous.toFixed(1) : '—',
        98,
        y + rowH * 0.68,
        {align: 'right'},
      );
      doc.text(
        sub.activeMidterm !== null ? sub.activeMidterm.toFixed(1) : '—',
        118,
        y + rowH * 0.68,
        {align: 'right'},
      );
      doc.text(
        sub.activeFinalExam !== null ? sub.activeFinalExam.toFixed(1) : '—',
        138,
        y + rowH * 0.68,
        {align: 'right'},
      );
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(
        sub.activeTotal === null
          ? 100
          : sub.passed
            ? 11
            : 185,
        sub.activeTotal === null
          ? 116
          : sub.passed
            ? 37
            : 28,
        sub.activeTotal === null
          ? 139
          : sub.passed
            ? 69
            : 28,
      );
      doc.text(
        sub.activeTotal !== null ? sub.activeTotal.toFixed(1) : '—',
        168,
        y + rowH * 0.68,
        {align: 'right'},
      );
      doc.text(sub.gradeLetter, 188, y + rowH * 0.68, {align: 'center'});
    }
    y += rowH;
  });

  // Summary Totals, Average %, Section Rank & Promotion Status Band
  y += 2.5;
  doc.setFillColor(239, 246, 255);
  doc.setDrawColor(191, 219, 254);
  doc.rect(14, y, 182, 18, 'FD');

  const promoColor: [number, number, number] =
    card.promotionStatus === 'Promoted'
      ? [6, 95, 70]
      : card.promotionStatus === 'Detained'
        ? [153, 27, 27]
        : [146, 64, 14];

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.2);
  doc.setTextColor(71, 85, 105);
  doc.text(
    card.semester === 'Annual' ? 'ANNUAL TOTAL' : `${card.semester} TOTAL`,
    18,
    y + 5.5,
  );
  doc.text('AVERAGE %', 66, y + 5.5);
  doc.text('SECTION RANK', 112, y + 5.5);
  doc.text('PROMOTION STATUS', 192, y + 5.5, {align: 'right'});

  doc.setFontSize(10.5);
  doc.setTextColor(11, 37, 69);
  doc.text(
    card.semesterTotal !== null ? card.semesterTotal.toFixed(1) : '—',
    18,
    y + 13,
  );
  doc.text(
    card.activeAverage !== null ? `${card.activeAverage.toFixed(2)}%` : '—',
    66,
    y + 13,
  );
  doc.text(
    card.activeRank
      ? `${formatOrdinalRank(card.activeRank)} / ${card.sectionCount}`
      : `— / ${card.sectionCount}`,
    112,
    y + 13,
  );
  doc.setTextColor(...promoColor);
  doc.text(card.promotionStatus.toUpperCase(), 192, y + 13, {align: 'right'});

  // Attendance Summary & Latest Conduct Note
  y += 22.5;
  doc.setDrawColor(203, 213, 225);
  doc.setFillColor(255, 255, 255);
  doc.roundedRect(14, y, 88, 25, 2, 2, 'FD');
  doc.roundedRect(106, y, 90, 25, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.setTextColor(11, 37, 69);
  doc.text('ATTENDANCE SUMMARY (DAYS)', 18, y + 6);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  doc.setTextColor(51, 65, 85);
  const att = card.activeAttendance;
  doc.text(
    `Present: ${att.present}   •   Absent: ${att.absent}   •   Late: ${att.late}   •   Excused: ${att.excused}`,
    18,
    y + 13,
  );
  doc.setTextColor(100, 116, 139);
  doc.text(
    `Year Total: P ${card.totalAttendance.present} / A ${card.totalAttendance.absent} / L ${card.totalAttendance.late}`,
    18,
    y + 19.5,
  );

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.setTextColor(11, 37, 69);
  doc.text(`CONDUCT GRADE: ${card.conductGrade}`, 110, y + 6);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.4);
  doc.setTextColor(51, 65, 85);
  const noteLines = wrapTextLines(doc, card.latestConductNote, 82, 2);
  noteLines.forEach((line, i) => {
    doc.text(line, 110, y + 12.8 + i * 4.8);
  });

  // Footer: Homeroom Signature + Official Circular Seal + Director Signature + QR Code
  const footerY = 237;
  doc.setDrawColor(217, 155, 38);
  doc.line(14, footerY - 3, 196, footerY - 3);

  // Left: Homeroom Teacher Signature
  doc.setDrawColor(148, 163, 184);
  doc.line(16, footerY + 21, 64, footerY + 21);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.setTextColor(11, 37, 69);
  doc.text('Homeroom Teacher', 40, footerY + 26, {align: 'center'});
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.6);
  doc.setTextColor(100, 116, 139);
  doc.text(dualDateLabel, 40, footerY + 31, {align: 'center'});

  // Center-Left: Official Circular School Seal
  if (sharedAssets.stampDataUrl) {
    doc.addImage(sharedAssets.stampDataUrl, 'PNG', 73, footerY + 1, 27, 27);
  } else {
    doc.setDrawColor(203, 213, 225);
    doc.circle(86.5, footerY + 14.5, 12);
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.8);
  doc.setTextColor(100, 116, 139);
  doc.text('OFFICIAL SCHOOL SEAL', 86.5, footerY + 33, {align: 'center'});

  // Center-Right: Director Signature (Gadisa Tadesse)
  const dir = resolveDirectorSignatory(snapshot);
  if (sharedAssets.sigDataUrl) {
    doc.addImage(sharedAssets.sigDataUrl, 'PNG', 112, footerY + 2, 42, 16.5);
  }
  doc.setDrawColor(148, 163, 184);
  doc.line(109, footerY + 21, 157, footerY + 21);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.setTextColor(11, 37, 69);
  doc.text(dir.fullName, 133, footerY + 26, {align: 'center'});
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.8);
  doc.setTextColor(100, 116, 139);
  doc.text(dir.roleTitle, 133, footerY + 31, {align: 'center'});

  // Right: QR Verification Code
  if (qrDataUrl) {
    doc.setDrawColor(203, 213, 225);
    doc.roundedRect(166, footerY + 1, 26, 26, 1.5, 1.5, 'S');
    doc.addImage(qrDataUrl, 'PNG', 167.2, footerY + 2.2, 23.6, 23.6);
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.2);
  doc.setTextColor(11, 37, 69);
  doc.text('SCAN TO VERIFY', 179, footerY + 31.5, {align: 'center'});
  doc.setFont('courier', 'normal');
  doc.setFontSize(5.4);
  doc.setTextColor(100, 116, 139);
  doc.text(`?verify=1&id=${student.id}`, 179, footerY + 35.2, {align: 'center'});
}

export async function buildReportCardsPdfBlob(
  cards: ComputedReportCard[],
  snapshot: SchoolDatabaseSnapshot,
  onProgress?: (done: number, total: number) => void,
): Promise<{blob: Blob; filename: string}> {
  const {settings} = snapshot;
  const stampTransform =
    settings.media.schoolStampTransform || DEFAULT_SCHOOL_STAMP_TRANSFORM;
  const [logoDataUrl, stampDataUrl, sigDataUrl] = await Promise.all([
    renderCircularLogoDataUrl(getEffectiveSchoolLogo(settings)),
    renderSchoolStampDataUrl(settings.media.schoolStamp, stampTransform.opacity),
    renderSolidSignatureDataUrl(settings.media.directorSignature),
  ]);

  const doc = new jsPDF({orientation: 'portrait', unit: 'mm', format: 'a4'});
  for (let i = 0; i < cards.length; i += 1) {
    if (i > 0) doc.addPage('a4', 'portrait');
    await paintReportCardPage(doc, cards[i], snapshot, {
      logoDataUrl,
      stampDataUrl,
      sigDataUrl,
    });
    onProgress?.(i + 1, cards.length);
  }

  const termTag = cards[0]?.semester || 'Annual';
  const filename =
    cards.length === 1
      ? `ReportCard_${cards[0].student.id}_${cards[0].academicYear}_${termTag}.pdf`
      : `ReportCards_${cards[0]?.folder?.label.replace(/[^A-Za-z0-9]+/g, '_') || 'Section'}_${cards[0]?.academicYear || settings.academicYear}_${termTag}.pdf`;
  return {blob: doc.output('blob'), filename};
}
