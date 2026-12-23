import {jsPDF} from 'jspdf';
import * as XLSX from 'xlsx';
import type {SchoolDatabaseSnapshot} from '../types/school';
import {
  compareStudentsByRollThenName,
  ETHIOPIAN_MONTHS,
  formatDualDate,
  gcToEc,
  getEthiopianHolidayForIso,
} from './ethiopianDate';

export interface MonthlyRegisterDayColumn {
  day: number;
  isoDate: string;
  ecShort: string;
  weekdayShort: string;
  isWeekend: boolean;
  holidayTitle: string | null;
}

export interface MonthlyRegisterStudentRow {
  rollNumber: number;
  studentId: string;
  fullName: string;
  gender: 'Male' | 'Female';
  dailyCodes: Record<string, string>; // isoDate -> P | A | L | E | H | ''
  presentCount: number;
  absentCount: number;
  lateCount: number;
  excusedCount: number;
  recordedDays: number;
  presencePercent: number | null;
}

export interface MonthlyAttendanceRegisterData {
  folderId: string;
  folderLabel: string;
  monthIso: string; // YYYY-MM
  monthLabelGc: string;
  monthLabelEc: string;
  days: MonthlyRegisterDayColumn[];
  rows: MonthlyRegisterStudentRow[];
}

export function buildMonthlyAttendanceRegister(
  snapshot: SchoolDatabaseSnapshot,
  folderId: string,
  monthIso: string, // YYYY-MM
): MonthlyAttendanceRegisterData {
  const folder = snapshot.classFolders.find((f) => f.id === folderId);
  const [yrStr, moStr] = monthIso.split('-');
  const gcYear = Math.max(2000, Math.min(2100, Number(yrStr) || new Date().getFullYear()));
  const gcMonth = Math.max(1, Math.min(12, Number(moStr) || new Date().getMonth() + 1));
  const totalDays = new Date(gcYear, gcMonth, 0).getDate();

  const days: MonthlyRegisterDayColumn[] = [];
  for (let d = 1; d <= totalDays; d += 1) {
    const dt = new Date(gcYear, gcMonth - 1, d);
    const isoDate = `${gcYear}-${String(gcMonth).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const ec = gcToEc(dt);
    const holiday = getEthiopianHolidayForIso(isoDate, snapshot.calendarEvents);
    const wd = dt.getDay();
    days.push({
      day: d,
      isoDate,
      ecShort: `${ETHIOPIAN_MONTHS[ec.month - 1].slice(0, 3)} ${ec.day}`,
      weekdayShort: ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'][wd],
      isWeekend: wd === 0 || wd === 6,
      holidayTitle: holiday ? holiday.shortLabel : null,
    });
  }

  const firstEc = gcToEc(new Date(gcYear, gcMonth - 1, 1));
  const lastEc = gcToEc(new Date(gcYear, gcMonth - 1, totalDays));
  const monthLabelGc = new Date(gcYear, gcMonth - 1, 1).toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
  });
  const monthLabelEc =
    firstEc.month === lastEc.month
      ? `${firstEc.monthName} ${firstEc.year} E.C.`
      : `${firstEc.monthName}–${lastEc.monthName} ${lastEc.year} E.C.`;

  const students = snapshot.students
    .filter((s) => !s.deletedAt && s.folderId === folderId && s.registrationStatus === 'Active')
    .sort(compareStudentsByRollThenName);

  const monthRecords = snapshot.attendance.filter(
    (a) =>
      !a.deletedAt &&
      a.folderId === folderId &&
      a.subjectId === 'homeroom' &&
      a.date.startsWith(`${gcYear}-${String(gcMonth).padStart(2, '0')}-`),
  );

  const statusMap = new Map<string, string>();
  monthRecords.forEach((rec) => {
    const code =
      rec.status === 'Present'
        ? 'P'
        : rec.status === 'Absent'
          ? 'A'
          : rec.status === 'Late'
            ? 'L'
            : 'E';
    statusMap.set(`${rec.studentId}__${rec.date}`, code);
  });

  const rows: MonthlyRegisterStudentRow[] = students.map((st, idx) => {
    const dailyCodes: Record<string, string> = {};
    let presentCount = 0;
    let absentCount = 0;
    let lateCount = 0;
    let excusedCount = 0;

    days.forEach((col) => {
      const code = statusMap.get(`${st.id}__${col.isoDate}`);
      if (code) {
        dailyCodes[col.isoDate] = code;
        if (code === 'P') presentCount += 1;
        else if (code === 'A') absentCount += 1;
        else if (code === 'L') lateCount += 1;
        else if (code === 'E') excusedCount += 1;
      } else if (col.holidayTitle) {
        dailyCodes[col.isoDate] = 'H';
      } else {
        dailyCodes[col.isoDate] = '';
      }
    });

    const recordedDays = presentCount + absentCount + lateCount + excusedCount;
    const presencePercent =
      recordedDays > 0
        ? Math.round(((presentCount + lateCount) / recordedDays) * 1000) / 10
        : null;

    return {
      rollNumber: st.rollNumber && st.rollNumber > 0 ? st.rollNumber : idx + 1,
      studentId: st.id,
      fullName: st.fullName,
      gender: st.gender,
      dailyCodes,
      presentCount,
      absentCount,
      lateCount,
      excusedCount,
      recordedDays,
      presencePercent,
    };
  });

  return {
    folderId,
    folderLabel: folder?.label || folderId,
    monthIso: `${gcYear}-${String(gcMonth).padStart(2, '0')}`,
    monthLabelGc,
    monthLabelEc,
    days,
    rows,
  };
}

export function buildMonthlyAttendanceRegisterPdfBlob(
  data: MonthlyAttendanceRegisterData,
  snapshot: SchoolDatabaseSnapshot,
): {blob: Blob; filename: string} {
  const doc = new jsPDF({orientation: 'landscape', unit: 'mm', format: 'a4'});
  const pageW = 297;
  const leftM = 10;
  const nameColW = 46;
  const rollColW = 9;
  const pctColW = 14;
  const dayColW = (pageW - leftM * 2 - rollColW - nameColW - pctColW) / data.days.length;

  const paintHeader = (pageNum: number) => {
    doc.setFillColor(11, 37, 69);
    doc.rect(0, 0, pageW, 20, 'F');
    doc.setFillColor(217, 155, 38);
    doc.rect(0, 20, pageW, 1, 'F');

    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.text(`${snapshot.settings.schoolName} — Monthly Homeroom Attendance Register`, leftM, 9);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(226, 232, 240);
    doc.text(
      `${data.folderLabel}  •  ${data.monthLabelEc} / ${data.monthLabelGc}  •  Page ${pageNum}`,
      leftM,
      15.5,
    );
    doc.text(`Printed: ${formatDualDate(new Date())}`, pageW - leftM, 15.5, {align: 'right'});

    // Column Headers
    const hy = 24;
    doc.setFillColor(239, 246, 255);
    doc.setDrawColor(191, 219, 254);
    doc.rect(leftM, hy, pageW - leftM * 2, 12, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.5);
    doc.setTextColor(11, 37, 69);
    doc.text('#', leftM + rollColW / 2, hy + 7.5, {align: 'center'});
    doc.text('Student Name', leftM + rollColW + 2, hy + 7.5);

    data.days.forEach((col, i) => {
      const cx = leftM + rollColW + nameColW + i * dayColW;
      if (col.holidayTitle) {
        doc.setFillColor(254, 243, 199);
        doc.rect(cx, hy, dayColW, 12, 'F');
      } else if (col.isWeekend) {
        doc.setFillColor(241, 245, 249);
        doc.rect(cx, hy, dayColW, 12, 'F');
      }
      doc.setDrawColor(203, 213, 225);
      doc.line(cx, hy, cx, hy + 12);
      doc.setTextColor(11, 37, 69);
      doc.setFontSize(6);
      doc.text(String(col.day), cx + dayColW / 2, hy + 4.5, {align: 'center'});
      doc.setFontSize(5);
      doc.setTextColor(100, 116, 139);
      doc.text(col.weekdayShort, cx + dayColW / 2, hy + 9.5, {align: 'center'});
    });

    const px = pageW - leftM - pctColW;
    doc.setDrawColor(203, 213, 225);
    doc.line(px, hy, px, hy + 12);
    doc.setFontSize(6.5);
    doc.setTextColor(11, 37, 69);
    doc.text('Pres %', px + pctColW / 2, hy + 7.5, {align: 'center'});
  };

  paintHeader(1);
  let y = 36;
  const rowH = 6.2;
  let pageNum = 1;

  data.rows.forEach((row, rIdx) => {
    if (y + rowH > 195) {
      doc.addPage('a4', 'landscape');
      pageNum += 1;
      paintHeader(pageNum);
      y = 36;
    }
    if (rIdx % 2 === 1) {
      doc.setFillColor(248, 250, 252);
      doc.rect(leftM, y, pageW - leftM * 2, rowH, 'F');
    }
    doc.setDrawColor(226, 232, 240);
    doc.rect(leftM, y, pageW - leftM * 2, rowH);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.5);
    doc.setTextColor(15, 23, 42);
    doc.text(String(row.rollNumber), leftM + rollColW / 2, y + 4.2, {align: 'center'});
    doc.setFont('helvetica', 'normal');
    doc.text(row.fullName.slice(0, 26), leftM + rollColW + 1.8, y + 4.2);

    data.days.forEach((col, i) => {
      const cx = leftM + rollColW + nameColW + i * dayColW;
      doc.setDrawColor(226, 232, 240);
      doc.line(cx, y, cx, y + rowH);
      const code = row.dailyCodes[col.isoDate] || '';
      if (code) {
        if (code === 'P') doc.setTextColor(6, 95, 70);
        else if (code === 'A') doc.setTextColor(185, 28, 28);
        else if (code === 'L') doc.setTextColor(146, 64, 14);
        else if (code === 'H') doc.setTextColor(180, 83, 9);
        else doc.setTextColor(29, 78, 216);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(6);
        doc.text(code, cx + dayColW / 2, y + 4.2, {align: 'center'});
      }
    });

    const px = pageW - leftM - pctColW;
    doc.setDrawColor(203, 213, 225);
    doc.line(px, y, px, y + rowH);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.5);
    doc.setTextColor(11, 37, 69);
    doc.text(
      row.presencePercent !== null ? `${row.presencePercent.toFixed(0)}%` : '—',
      px + pctColW / 2,
      y + 4.2,
      {align: 'center'},
    );
    y += rowH;
  });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.setTextColor(100, 116, 139);
  doc.text('Legend: P = Present  •  A = Absent  •  L = Late  •  E = Excused  •  H = Holiday / Non-School Day', leftM, 203);

  const safeFolder = data.folderLabel.replace(/[^A-Za-z0-9]+/g, '_');
  return {
    blob: doc.output('blob'),
    filename: `Attendance_Register_${safeFolder}_${data.monthIso}.pdf`,
  };
}

export function exportMonthlyAttendanceRegisterXlsx(
  data: MonthlyAttendanceRegisterData,
): string {
  const headerTop = [
    'Roll No.',
    'Student ID',
    'Student Name',
    'Gender',
    ...data.days.map((d) => `${d.day} (${d.ecShort}${d.holidayTitle ? ` - ${d.holidayTitle}` : ''})`),
    'Present',
    'Absent',
    'Late',
    'Excused',
    'Presence %',
  ];

  const rows: Array<Array<string | number>> = [headerTop];
  data.rows.forEach((r) => {
    rows.push([
      r.rollNumber,
      r.studentId,
      r.fullName,
      r.gender,
      ...data.days.map((d) => r.dailyCodes[d.isoDate] || ''),
      r.presentCount,
      r.absentCount,
      r.lateCount,
      r.excusedCount,
      r.presencePercent !== null ? `${r.presencePercent.toFixed(1)}%` : '—',
    ]);
  });

  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [
    {wch: 8},
    {wch: 15},
    {wch: 28},
    {wch: 9},
    ...data.days.map(() => ({wch: 10})),
    {wch: 9},
    {wch: 8},
    {wch: 8},
    {wch: 9},
    {wch: 12},
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Monthly Attendance');
  const safeFolder = data.folderLabel.replace(/[^A-Za-z0-9]+/g, '_');
  const filename = `Attendance_Register_${safeFolder}_${data.monthIso}.xlsx`;
  XLSX.writeFile(wb, filename);
  return filename;
}
