import {jsPDF} from 'jspdf';
import {subjectAppliesToFolder} from '../data/subjectPresets';
import type {
  ClassFolder,
  SchoolDatabaseSnapshot,
  StudentConductEntry,
  StudentRecord,
} from '../types/school';
import {compareStudentsByRollThenName, formatDateByMode} from './ethiopianDate';
import {DEFAULT_SCHOOL_STAMP_TRANSFORM} from './imagePipeline';
import {resolveDirectorSignatory} from './identity';
import {getEffectiveSchoolLogo} from './schoolLogo';
import {formatOrdinalRank} from './transcriptPdf';

export interface ReportCardSubjectRow {
  subjectId: string;
  subjectName: string;
  subjectCode: string;
  s1Total: number | null;
  s2Total: number | null;
  yearlyAverage: number | null;
  passThreshold: number;
  passed: boolean;
}

export interface ComputedReportCard {
  student: StudentRecord;
  folder: ClassFolder | undefined;
  academicYear: string;
  rollNumber: number;
  subjects: ReportCardSubjectRow[];
  s1Average: number | null;
  s2Average: number | null;
  yearlyAverage: number | null;
  s1Rank: number | null;
  s2Rank: number | null;
  yearlyRank: number | null;
  sectionCount: number;
  s1Attendance: {present: number; absent: number; late: number; excused: number};
  s2Attendance: {present: number; absent: number; late: number; excused: number};
  totalAttendance: {present: number; absent: number; late: number; excused: number};
  conductGrade: string;
  promotionStatus: 'Promoted' | 'Detained' | 'Pending';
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

function isS1Date(isoDate: string): boolean {
  // Ethiopian school year S1 typically runs Meskerem–Tir (Sept–Jan/early Feb); S2 runs Yekatit–Sene (Feb–July)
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

  // First pass: compute per-student averages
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
      const s1Total = m1 ? Number(m1.total.toFixed(1)) : null;
      const s2Total = m2 ? Number(m2.total.toFixed(1)) : null;
      const yearlyAverage =
        s1Total !== null && s2Total !== null
          ? Number(((s1Total + s2Total) / 2).toFixed(1))
          : s1Total !== null
            ? s1Total
            : s2Total;
      const passThreshold = sub.passThreshold ?? defaultPass;
      return {
        subjectId: sub.id,
        subjectName: sub.name,
        subjectCode: sub.code,
        s1Total,
        s2Total,
        yearlyAverage,
        passThreshold,
        passed: yearlyAverage !== null ? yearlyAverage >= passThreshold : false,
      };
    });

    const s1Vals = subjects.map((s) => s.s1Total).filter((v): v is number => v !== null);
    const s2Vals = subjects.map((s) => s.s2Total).filter((v): v is number => v !== null);
    const yVals = subjects.map((s) => s.yearlyAverage).filter((v): v is number => v !== null);

    const s1Average =
      s1Vals.length > 0 ? Number((s1Vals.reduce((a, b) => a + b, 0) / s1Vals.length).toFixed(2)) : null;
    const s2Average =
      s2Vals.length > 0 ? Number((s2Vals.reduce((a, b) => a + b, 0) / s2Vals.length).toFixed(2)) : null;
    const yearlyAverage =
      yVals.length > 0 ? Number((yVals.reduce((a, b) => a + b, 0) / yVals.length).toFixed(2)) : null;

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

    const hasAnyGrade = yVals.length > 0;
    const failedCoreCount = subjects.filter((s) => s.yearlyAverage !== null && !s.passed).length;
    const promotionStatus: 'Promoted' | 'Detained' | 'Pending' = !hasAnyGrade
      ? 'Pending'
      : yearlyAverage !== null && yearlyAverage >= defaultPass && failedCoreCount <= 2
        ? 'Promoted'
        : 'Detained';

    return {
      student,
      folder,
      academicYear: targetYear,
      rollNumber: student.rollNumber && student.rollNumber > 0 ? student.rollNumber : idx + 1,
      subjects,
      s1Average,
      s2Average,
      yearlyAverage,
      s1Attendance,
      s2Attendance,
      totalAttendance,
      conductGrade: deriveConductGrade(student.conductLogs),
      promotionStatus,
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

  return intermediate.map((card) => ({
    ...card,
    s1Rank: s1Ranks.get(card.student.id) ?? null,
    s2Rank: s2Ranks.get(card.student.id) ?? null,
    yearlyRank: yRanks.get(card.student.id) ?? null,
    sectionCount: intermediate.length,
  }));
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
      // Solid deep navy-slate ink stroke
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
  const portraitDataUrl = await renderPortraitDataUrl(student.identityPhotoRaw);

  // Page frame border (#0B2545 & #D99B26)
  doc.setDrawColor(11, 37, 69);
  doc.setLineWidth(0.7);
  doc.rect(8, 8, 194, 281);
  doc.setDrawColor(217, 155, 38);
  doc.setLineWidth(0.35);
  doc.rect(10, 10, 190, 277);

  // Navy Header Band
  doc.setFillColor(11, 37, 69);
  doc.rect(10, 10, 190, 31, 'F');
  doc.setFillColor(217, 155, 38);
  doc.rect(10, 41, 190, 1.4, 'F');

  if (sharedAssets.logoDataUrl) {
    doc.addImage(sharedAssets.logoDataUrl, 'PNG', 15, 13.5, 22, 22);
  }

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.text(settings.schoolName.toUpperCase(), 42, 20.5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(226, 232, 240);
  doc.text(`${settings.locationLine} • ${settings.regionLine}`, 42, 26);

  doc.setTextColor(246, 196, 83);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('OFFICIAL STUDENT ACADEMIC REPORT CARD', 42, 34);

  // Right Year Pill
  doc.setDrawColor(217, 155, 38);
  doc.setFillColor(18, 52, 94);
  doc.roundedRect(160, 15, 34, 14, 2, 2, 'FD');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(8);
  doc.text('ACADEMIC YEAR', 177, 20.2, {align: 'center'});
  doc.setFontSize(10.5);
  doc.setTextColor(246, 196, 83);
  doc.text(`${card.academicYear} E.C.`, 177, 26, {align: 'center'});

  // Student Identity Summary Card (Zero FIN / FAN / phone / address / oebStuCode)
  const infoY = 47;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(14, infoY, 182, 30, 2, 2, 'FD');

  // Portrait right side
  const px = 169;
  const py = infoY + 2.5;
  doc.setFillColor(226, 232, 240);
  doc.rect(px, py, 22, 25, 'F');
  if (portraitDataUrl) {
    doc.addImage(portraitDataUrl, 'JPEG', px, py, 22, 25);
  } else {
    doc.setFontSize(11);
    doc.setTextColor(100, 116, 139);
    doc.text(student.fullName.slice(0, 2).toUpperCase(), px + 11, py + 14, {align: 'center'});
  }
  doc.setDrawColor(148, 163, 184);
  doc.rect(px, py, 22, 25);

  // Student metadata fields (strictly academic + public ID only)
  doc.setTextColor(100, 116, 139);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.text('STUDENT FULL NAME', 18, infoY + 6.5);
  doc.text('ENROLLMENT ID', 112, infoY + 6.5);

  doc.setTextColor(11, 37, 69);
  doc.setFontSize(11);
  doc.text(student.fullName, 18, infoY + 12);
  doc.setFont('courier', 'bold');
  doc.text(student.id, 112, infoY + 12);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text('GRADE / SECTION / STREAM', 18, infoY + 19.5);
  doc.text('ROLL NUMBER', 112, infoY + 19.5);
  doc.text('GENDER', 140, infoY + 19.5);

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text(
    `Grade ${student.grade} — Section ${student.section} (${student.stream})`,
    18,
    infoY + 25,
  );
  doc.text(`#${card.rollNumber}`, 112, infoY + 25);
  doc.text(student.gender, 140, infoY + 25);

  // Marks Table
  let y = 83;
  doc.setFillColor(11, 37, 69);
  doc.rect(14, y, 182, 8, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text('SUBJECT', 18, y + 5.5);
  doc.text('SEMESTER 1 (100%)', 102, y + 5.5, {align: 'right'});
  doc.text('SEMESTER 2 (100%)', 135, y + 5.5, {align: 'right'});
  doc.text('YEARLY AVG', 165, y + 5.5, {align: 'right'});
  doc.text('STATUS', 192, y + 5.5, {align: 'right'});
  y += 8;

  const rowH = Math.min(7.2, Math.max(5.5, 112 / Math.max(card.subjects.length, 1)));
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);

  card.subjects.forEach((sub, idx) => {
    if (idx % 2 === 1) {
      doc.setFillColor(248, 250, 252);
      doc.rect(14, y, 182, rowH, 'F');
    }
    doc.setDrawColor(226, 232, 240);
    doc.line(14, y + rowH, 196, y + rowH);

    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.text(sub.subjectName.slice(0, 36), 18, y + rowH * 0.68);
    doc.setFont('helvetica', 'normal');
    doc.text(sub.s1Total !== null ? sub.s1Total.toFixed(1) : '—', 102, y + rowH * 0.68, {align: 'right'});
    doc.text(sub.s2Total !== null ? sub.s2Total.toFixed(1) : '—', 135, y + rowH * 0.68, {align: 'right'});
    doc.setFont('helvetica', 'bold');
    doc.text(
      sub.yearlyAverage !== null ? sub.yearlyAverage.toFixed(1) : '—',
      165,
      y + rowH * 0.68,
      {align: 'right'},
    );

    if (sub.yearlyAverage === null) {
      doc.setTextColor(100, 116, 139);
      doc.text('Pending', 192, y + rowH * 0.68, {align: 'right'});
    } else if (sub.passed) {
      doc.setTextColor(6, 95, 70);
      doc.text('Pass', 192, y + rowH * 0.68, {align: 'right'});
    } else {
      doc.setTextColor(185, 28, 28);
      doc.text('Below Pass', 192, y + rowH * 0.68, {align: 'right'});
    }
    y += rowH;
  });

  // Summary Totals & Rank Band
  y += 2;
  doc.setFillColor(239, 246, 255);
  doc.setDrawColor(191, 219, 254);
  doc.rect(14, y, 182, 16, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(11, 37, 69);
  doc.text('OVERALL AVERAGE', 18, y + 6);
  doc.text(card.s1Average !== null ? card.s1Average.toFixed(2) : '—', 102, y + 6, {align: 'right'});
  doc.text(card.s2Average !== null ? card.s2Average.toFixed(2) : '—', 135, y + 6, {align: 'right'});
  doc.text(card.yearlyAverage !== null ? card.yearlyAverage.toFixed(2) : '—', 165, y + 6, {align: 'right'});

  doc.setTextColor(71, 85, 105);
  doc.text(`CLASS RANK (OUT OF ${card.sectionCount})`, 18, y + 12.5);
  doc.setTextColor(11, 37, 69);
  doc.text(card.s1Rank ? formatOrdinalRank(card.s1Rank) : '—', 102, y + 12.5, {align: 'right'});
  doc.text(card.s2Rank ? formatOrdinalRank(card.s2Rank) : '—', 135, y + 12.5, {align: 'right'});
  doc.text(card.yearlyRank ? formatOrdinalRank(card.yearlyRank) : '—', 165, y + 12.5, {align: 'right'});

  // Decision Badge on right
  const promoColor: [number, number, number] =
    card.promotionStatus === 'Promoted'
      ? [6, 95, 70]
      : card.promotionStatus === 'Detained'
        ? [153, 27, 27]
        : [146, 64, 14];
  doc.setTextColor(...promoColor);
  doc.setFontSize(9.5);
  doc.text(card.promotionStatus.toUpperCase(), 192, y + 9.5, {align: 'right'});

  // Attendance & Conduct Grid
  y += 21;
  doc.setDrawColor(203, 213, 225);
  doc.setFillColor(255, 255, 255);
  doc.roundedRect(14, y, 112, 24, 2, 2, 'FD');
  doc.roundedRect(130, y, 66, 24, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(11, 37, 69);
  doc.text('ATTENDANCE SUMMARY (DAYS)', 18, y + 6);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(51, 65, 85);
  doc.text(
    `Semester 1:  Present ${card.s1Attendance.present}  •  Absent ${card.s1Attendance.absent}  •  Late ${card.s1Attendance.late}`,
    18,
    y + 12.5,
  );
  doc.text(
    `Semester 2:  Present ${card.s2Attendance.present}  •  Absent ${card.s2Attendance.absent}  •  Late ${card.s2Attendance.late}`,
    18,
    y + 18.5,
  );

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(11, 37, 69);
  doc.text('CONDUCT & DECISION', 134, y + 6);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(51, 65, 85);
  doc.text(`Conduct Grade: ${card.conductGrade}`, 134, y + 12.5);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...promoColor);
  doc.text(`Final Status: ${card.promotionStatus}`, 134, y + 18.5);

  // Official Seal & Director Signature Footer Block
  const footerY = 236;
  doc.setDrawColor(217, 155, 38);
  doc.line(14, footerY - 3, 196, footerY - 3);

  // Left: Homeroom Teacher Signature line
  doc.setDrawColor(148, 163, 184);
  doc.line(18, footerY + 22, 72, footerY + 22);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(11, 37, 69);
  doc.text('Homeroom Teacher', 45, footerY + 27, {align: 'center'});
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `Issued: ${formatDateByMode(new Date(), settings.calendarDisplayMode)}`,
    45,
    footerY + 32,
    {align: 'center'},
  );

  // Center: School Stamp
  if (sharedAssets.stampDataUrl) {
    doc.addImage(sharedAssets.stampDataUrl, 'PNG', 89, footerY + 1, 30, 30);
  } else {
    doc.setDrawColor(203, 213, 225);
    doc.circle(104, footerY + 16, 13);
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.setTextColor(100, 116, 139);
  doc.text('OFFICIAL SCHOOL SEAL', 104, footerY + 34, {align: 'center'});

  // Right: Solid-Ink Director Signature
  const dir = resolveDirectorSignatory(snapshot);
  if (sharedAssets.sigDataUrl) {
    doc.addImage(sharedAssets.sigDataUrl, 'PNG', 139, footerY + 2, 46, 18);
  }
  doc.setDrawColor(148, 163, 184);
  doc.line(134, footerY + 22, 190, footerY + 22);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(11, 37, 69);
  doc.text(dir.fullName, 162, footerY + 27, {align: 'center'});
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text(dir.roleTitle, 162, footerY + 32, {align: 'center'});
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

  const filename =
    cards.length === 1
      ? `ReportCard_${cards[0].student.id}_${cards[0].academicYear}.pdf`
      : `ReportCards_${cards[0]?.folder?.label.replace(/[^A-Za-z0-9]+/g, '_') || 'Section'}_${cards[0]?.academicYear || settings.academicYear}.pdf`;
  return {blob: doc.output('blob'), filename};
}
