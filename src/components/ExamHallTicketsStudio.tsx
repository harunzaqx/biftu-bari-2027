import React, {useEffect, useMemo, useState} from 'react';
import {jsPDF} from 'jspdf';
import QRCode from 'qrcode';
import {
  ClipboardCheck,
  Download,
  FileSpreadsheet,
  IdCard,
  Printer,
  Ticket,
  Users,
} from 'lucide-react';
import {useSchool} from '../context/SchoolContext';
import type {
  ClassFolder,
  ExamScheduleSlot,
  ExamType,
  StudentRecord,
} from '../types/school';
import {
  compareStudentsByRollThenName,
  formatDualDate,
  gcToEc,
} from '../utils/ethiopianDate';
import {savePdfCrossPlatform} from '../utils/idCardPdf';
import {resolveDirectorSignatory} from '../utils/identity';
import {buildStudentVerificationUrl} from '../utils/qrVerify';
import {getEffectiveSchoolLogo} from '../utils/schoolLogo';

interface ExamHallTicketsStudioProps {
  scopedFolders: ClassFolder[];
}

interface SeatRow {
  student: StudentRecord;
  seatNo: number;
  rollNo: number;
  roomLabel: string;
  verifyUrl: string;
  schedule: ExamScheduleSlot[];
}

function fmtShortDual(dateIso: string): string {
  try {
    const ec = gcToEc(new Date(`${dateIso}T00:00:00Z`));
    return `${ec.day}/${ec.month}/${ec.year} E.C. (${dateIso})`;
  } catch {
    return dateIso;
  }
}

function formatImageDataUrlForPdf(
  raw: string | undefined,
): Promise<{dataUrl: string; format: 'PNG' | 'JPEG'} | null> {
  if (!raw) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        const maxSide = 480;
        const scale = Math.min(1, maxSide / Math.max(img.width || 1, img.height || 1));
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve({dataUrl: canvas.toDataURL('image/jpeg', 0.86), format: 'JPEG'});
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = raw;
  });
}

async function generateQrPng(url: string): Promise<string> {
  try {
    return await QRCode.toDataURL(url, {
      width: 180,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: {dark: '#0B2545', light: '#FFFFFF'},
    });
  } catch {
    return '';
  }
}

const HallTicketPreviewCard: React.FC<{
  row: SeatRow;
  folderLabel: string;
  examTypeLabel: string;
  schoolName: string;
  subjectMap: Map<string, string>;
  academicYear: string;
}> = ({row, folderLabel, examTypeLabel, schoolName, subjectMap, academicYear}) => {
  const [qrUrl, setQrUrl] = useState('');
  useEffect(() => {
    let active = true;
    generateQrPng(row.verifyUrl).then((u) => {
      if (active) setQrUrl(u);
    });
    return () => {
      active = false;
    };
  }, [row.verifyUrl]);

  const initials = row.student.fullName
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');

  return (
    <div
      className="rounded-xl border-2 bg-white text-[#0B2545] p-3 flex flex-col justify-between shadow-sm"
      style={{borderColor: '#0B2545', minHeight: '280px'}}
    >
      <div>
        <div
          className="flex items-center justify-between gap-2 pb-1.5 mb-2 border-b-2"
          style={{borderColor: '#0B2545'}}
        >
          <div className="min-w-0">
            <p className="text-[10px] font-extrabold uppercase tracking-wider truncate">
              {schoolName}
            </p>
            <p className="text-[9px] font-bold text-[#1E3A8A]">
              EXAM ADMISSION CARD · {examTypeLabel} ({academicYear})
            </p>
          </div>
          <span
            className="shrink-0 px-2 py-0.5 rounded text-[10px] font-black text-white"
            style={{backgroundColor: '#0B2545'}}
          >
            SEAT #{String(row.seatNo).padStart(2, '0')}
          </span>
        </div>

        <div className="flex items-start gap-2.5 mb-2">
          <div
            className="w-12 h-14 rounded-lg overflow-hidden border shrink-0 flex items-center justify-center bg-[#F1F5F9]"
            style={{borderColor: '#0B2545'}}
          >
            {row.student.identityPhotoStamped || row.student.identityPhotoRaw ? (
              <img
                src={row.student.identityPhotoStamped || row.student.identityPhotoRaw}
                alt={row.student.fullName}
                className="w-full h-full object-cover"
              />
            ) : (
              <span className="text-xs font-black text-[#0B2545]">{initials || 'ST'}</span>
            )}
          </div>
          <div className="min-w-0 flex-1 text-[10px] leading-tight space-y-0.5">
            <p className="font-extrabold text-[11px] truncate">{row.student.fullName}</p>
            <p>
              <span className="font-semibold text-[#475569]">ENR ID:</span>{' '}
              <span className="font-mono font-bold">{row.student.id}</span>
            </p>
            <p>
              <span className="font-semibold text-[#475569]">Section:</span>{' '}
              <strong>{folderLabel}</strong>
            </p>
            <p>
              <span className="font-semibold text-[#475569]">Roll #:</span>{' '}
              <strong>{row.rollNo}</strong> ·{' '}
              <span className="font-semibold text-[#475569]">Room:</span>{' '}
              <strong>{row.roomLabel || 'TBD'}</strong>
            </p>
          </div>
          <div className="shrink-0 text-center">
            {qrUrl ? (
              <img src={qrUrl} alt="QR Verify" className="w-12 h-12 rounded border border-slate-200" />
            ) : (
              <div className="w-12 h-12 rounded border border-slate-200 bg-slate-50" />
            )}
            <p className="text-[7px] font-bold text-slate-500 mt-0.5">SCAN TO VERIFY</p>
          </div>
        </div>

        <table className="w-full text-[9px] border-collapse border border-slate-300">
          <thead>
            <tr className="bg-[#0B2545] text-white">
              <th className="px-1 py-0.5 text-left border border-slate-400">Date (E.C. / G.C.)</th>
              <th className="px-1 py-0.5 text-left border border-slate-400">Session</th>
              <th className="px-1 py-0.5 text-left border border-slate-400">Subject</th>
              <th className="px-1 py-0.5 text-left border border-slate-400">Room</th>
            </tr>
          </thead>
          <tbody>
            {row.schedule.length === 0 ? (
              <tr>
                <td colSpan={4} className="px-1.5 py-2 text-center text-slate-500 italic">
                  No scheduled exams found for this section &amp; filter yet.
                </td>
              </tr>
            ) : (
              row.schedule.slice(0, 8).map((slot) => (
                <tr key={slot.id} className="odd:bg-slate-50">
                  <td className="px-1 py-0.5 border border-slate-300 whitespace-nowrap">
                    {fmtShortDual(slot.dateIso)}
                  </td>
                  <td className="px-1 py-0.5 border border-slate-300 whitespace-nowrap">
                    {slot.session}
                  </td>
                  <td className="px-1 py-0.5 border border-slate-300 font-semibold truncate max-w-[90px]">
                    {subjectMap.get(slot.subjectId) || slot.subjectId}
                  </td>
                  <td className="px-1 py-0.5 border border-slate-300 whitespace-nowrap">
                    {slot.room || row.roomLabel || 'TBD'}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="pt-1.5 mt-2 border-t border-dashed border-slate-400 flex items-center justify-between text-[8px] text-slate-600">
        <span>Present this card at the exam door.</span>
        <span className="font-bold">Invigilator Sign: ____________</span>
      </div>
    </div>
  );
};

export const ExamHallTicketsStudio: React.FC<ExamHallTicketsStudioProps> = ({
  scopedFolders,
}) => {
  const {snapshot, settings, showToast} = useSchool();
  const [selectedFolderId, setSelectedFolderId] = useState<string>(
    () => scopedFolders[0]?.id || '',
  );
  const [examTypeFilter, setExamTypeFilter] = useState<'ALL' | ExamType>('ALL');
  const [roomOverride, setRoomOverride] = useState('');
  const [startingSeatNo, setStartingSeatNo] = useState(1);
  const [previewMode, setPreviewMode] = useState<'tickets' | 'roster'>('tickets');
  const [isExporting, setIsExporting] = useState(false);

  useEffect(() => {
    if (!selectedFolderId && scopedFolders.length > 0) {
      setSelectedFolderId(scopedFolders[0].id);
    } else if (
      selectedFolderId &&
      scopedFolders.length > 0 &&
      !scopedFolders.some((f) => f.id === selectedFolderId)
    ) {
      setSelectedFolderId(scopedFolders[0].id);
    }
  }, [scopedFolders, selectedFolderId]);

  const activeFolder = useMemo(
    () => scopedFolders.find((f) => f.id === selectedFolderId) || null,
    [scopedFolders, selectedFolderId],
  );

  const subjectMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of snapshot.subjects) {
      m.set(s.id, s.name);
    }
    return m;
  }, [snapshot.subjects]);

  const sectionSchedule = useMemo(() => {
    if (!activeFolder) return [];
    return (snapshot.examSchedules || [])
      .filter((slot) => {
        if (slot.deletedAt) return false;
        if (examTypeFilter !== 'ALL' && slot.examType !== examTypeFilter) return false;
        return slot.folderId === activeFolder.id || (!slot.folderId && slot.grade === activeFolder.grade);
      })
      .sort((a, b) => {
        const d = a.dateIso.localeCompare(b.dateIso);
        if (d !== 0) return d;
        if (a.session !== b.session) return a.session === 'Morning' ? -1 : 1;
        return (a.startTime || '').localeCompare(b.startTime || '');
      });
  }, [snapshot.examSchedules, activeFolder, examTypeFilter]);

  const defaultRoom = useMemo(() => {
    if (roomOverride.trim()) return roomOverride.trim();
    const firstRoom = sectionSchedule.find((s) => s.room?.trim())?.room?.trim();
    return firstRoom || (activeFolder ? `Room ${activeFolder.grade}${activeFolder.section}` : 'Room 1');
  }, [roomOverride, sectionSchedule, activeFolder]);

  const seatRows = useMemo<SeatRow[]>(() => {
    if (!activeFolder) return [];
    const students = snapshot.students
      .filter(
        (st) =>
          !st.deletedAt &&
          st.registrationStatus === 'Active' &&
          st.folderId === activeFolder.id,
      )
      .sort(compareStudentsByRollThenName);
    const start = Math.max(1, Math.floor(Number(startingSeatNo) || 1));
    return students.map((student, idx) => ({
      student,
      seatNo: start + idx,
      rollNo: idx + 1,
      roomLabel: defaultRoom,
      verifyUrl: buildStudentVerificationUrl(student),
      schedule: sectionSchedule,
    }));
  }, [snapshot.students, activeFolder, startingSeatNo, defaultRoom, sectionSchedule]);

  const examTypeLabel =
    examTypeFilter === 'ALL'
      ? 'Midterm & Final'
      : examTypeFilter === 'Midterm'
        ? 'Midterm Exam'
        : 'Final Exam';

  const academicYear = settings.academicYear || '2026/27 (2019 E.C.)';
  const directorSignatory = resolveDirectorSignatory(snapshot);
  const logoUrl = getEffectiveSchoolLogo(settings);
  const issuedDate = formatDualDate(new Date());

  const exportHallTicketsPdf = async () => {
    if (!activeFolder || seatRows.length === 0) {
      showToast('Select a section with active students first.');
      return;
    }
    setIsExporting(true);
    try {
      const pdf = new jsPDF({orientation: 'portrait', unit: 'mm', format: 'a4'});
      // A4 = 210 x 297 mm; 2x2 grid per page
      const marginX = 8;
      const marginY = 8;
      const gapX = 5;
      const gapY = 5;
      const cardW = (210 - marginX * 2 - gapX) / 2; // 94.5mm
      const cardH = (297 - marginY * 2 - gapY) / 2; // 138mm

      for (let i = 0; i < seatRows.length; i += 1) {
        const pageIdx = Math.floor(i / 4);
        const slotIdx = i % 4;
        if (pageIdx > 0 && slotIdx === 0) pdf.addPage();
        const col = slotIdx % 2;
        const r = Math.floor(slotIdx / 2);
        const x = marginX + col * (cardW + gapX);
        const y = marginY + r * (cardH + gapY);
        const row = seatRows[i];

        // Outer card frame + cut guide
        pdf.setDrawColor(11, 37, 69);
        pdf.setLineWidth(0.5);
        pdf.roundedRect(x, y, cardW, cardH, 2, 2, 'S');

        // Header bar
        pdf.setFillColor(11, 37, 69);
        pdf.rect(x, y, cardW, 13, 'F');
        pdf.setTextColor(255, 255, 255);
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(8.2);
        pdf.text(settings.schoolName.toUpperCase(), x + 3, y + 5);
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(6.4);
        pdf.text(
          `EXAM ADMISSION CARD · ${examTypeLabel.toUpperCase()} (${academicYear})`,
          x + 3,
          y + 9.8,
        );

        // Seat badge
        pdf.setFillColor(212, 168, 67);
        pdf.roundedRect(x + cardW - 19, y + 2.5, 16, 8, 1.2, 1.2, 'F');
        pdf.setTextColor(11, 37, 69);
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(7.2);
        pdf.text(`SEAT ${String(row.seatNo).padStart(2, '0')}`, x + cardW - 11, y + 7.5, {
          align: 'center',
        });

        // Photo box
        const photoX = x + 3;
        const photoY = y + 16;
        pdf.setDrawColor(148, 163, 184);
        pdf.setLineWidth(0.25);
        pdf.rect(photoX, photoY, 17, 21, 'S');
        const photoImg = await formatImageDataUrlForPdf(
          row.student.identityPhotoStamped || row.student.identityPhotoRaw,
        );
        if (photoImg) {
          pdf.addImage(photoImg.dataUrl, photoImg.format, photoX + 0.3, photoY + 0.3, 16.4, 20.4);
        } else {
          pdf.setTextColor(11, 37, 69);
          pdf.setFont('helvetica', 'bold');
          pdf.setFontSize(9);
          const init = row.student.fullName
            .split(/\s+/)
            .slice(0, 2)
            .map((p) => p[0]?.toUpperCase() || '')
            .join('');
          pdf.text(init || 'ST', photoX + 8.5, photoY + 12, {align: 'center'});
        }

        // Student metadata
        pdf.setTextColor(11, 37, 69);
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(8.2);
        pdf.text(row.student.fullName.slice(0, 28), x + 22.5, y + 20);
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(6.8);
        pdf.text(`ENR ID: ${row.student.id}`, x + 22.5, y + 24.5);
        pdf.text(`Section: ${activeFolder.label}`, x + 22.5, y + 28.5);
        pdf.text(`Roll #: ${row.rollNo}   Room: ${row.roomLabel}`, x + 22.5, y + 32.5);
        pdf.text(`Sex: ${row.student.gender}   Issued: ${issuedDate.slice(0, 22)}`, x + 22.5, y + 36.5);

        // QR Code
        const qr = await generateQrPng(row.verifyUrl);
        if (qr) {
          pdf.addImage(qr, 'PNG', x + cardW - 19, y + 16, 16, 16);
          pdf.setFontSize(5);
          pdf.setTextColor(100, 116, 139);
          pdf.text('VERIFY', x + cardW - 11, y + 34.5, {align: 'center'});
        }

        // Schedule table
        let ty = y + 41;
        pdf.setFillColor(15, 23, 42);
        pdf.rect(x + 3, ty, cardW - 6, 5.5, 'F');
        pdf.setTextColor(255, 255, 255);
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(6.2);
        pdf.text('Date (E.C. / G.C.)', x + 4.5, ty + 3.8);
        pdf.text('Session', x + 36, ty + 3.8);
        pdf.text('Subject', x + 51, ty + 3.8);
        pdf.text('Room', x + 78, ty + 3.8);
        ty += 5.5;

        const slots = row.schedule.slice(0, 12);
        if (slots.length === 0) {
          pdf.setTextColor(100, 116, 139);
          pdf.setFont('helvetica', 'italic');
          pdf.setFontSize(6.2);
          pdf.rect(x + 3, ty, cardW - 6, 8, 'S');
          pdf.text('No scheduled exams recorded for this section yet.', x + cardW / 2, ty + 5, {
            align: 'center',
          });
        } else {
          for (let sIdx = 0; sIdx < slots.length; sIdx += 1) {
            const slot = slots[sIdx];
            if (sIdx % 2 === 1) {
              pdf.setFillColor(248, 250, 252);
              pdf.rect(x + 3, ty, cardW - 6, 5.4, 'F');
            }
            pdf.setDrawColor(203, 213, 225);
            pdf.rect(x + 3, ty, cardW - 6, 5.4, 'S');
            pdf.setTextColor(15, 23, 42);
            pdf.setFont('helvetica', 'normal');
            pdf.setFontSize(5.7);
            pdf.text(fmtShortDual(slot.dateIso).slice(0, 24), x + 4.2, ty + 3.6);
            pdf.text(`${slot.session} ${slot.startTime || ''}`.slice(0, 11), x + 35.8, ty + 3.6);
            pdf.setFont('helvetica', 'bold');
            pdf.text(
              (subjectMap.get(slot.subjectId) || slot.subjectId).slice(0, 18),
              x + 50.8,
              ty + 3.6,
            );
            pdf.setFont('helvetica', 'normal');
            pdf.text((slot.room || row.roomLabel || 'TBD').slice(0, 9), x + 78, ty + 3.6);
            ty += 5.4;
          }
        }

        // Card footer
        const fy = y + cardH - 12;
        pdf.setDrawColor(148, 163, 184);
        pdf.setLineWidth(0.2);
        pdf.line(x + 3, fy, x + cardW - 3, fy);
        pdf.setTextColor(71, 85, 105);
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(5.6);
        pdf.text('Bring this card to every exam session.', x + 3, fy + 4);
        pdf.text(`Principal: ${directorSignatory.fullName}`, x + 3, fy + 8.2);
        pdf.text('Invigilator Sign: ______________', x + cardW - 34, fy + 8.2);
      }

      const safeLabel = activeFolder.label.replace(/[^a-zA-Z0-9_-]/g, '_');
      const blob = pdf.output('blob');
      await savePdfCrossPlatform(blob, `BiftuBari_HallTickets_${safeLabel}.pdf`);
      showToast(`Exported ${seatRows.length} Exam Hall Tickets (4 per A4 page).`);
    } catch {
      showToast('Failed to generate Exam Hall Tickets PDF.');
    } finally {
      setIsExporting(false);
    }
  };

  const exportSeatingRosterPdf = async () => {
    if (!activeFolder || seatRows.length === 0) {
      showToast('Select a section with active students first.');
      return;
    }
    setIsExporting(true);
    try {
      const pdf = new jsPDF({orientation: 'portrait', unit: 'mm', format: 'a4'});
      const pageW = 210;
      const margin = 10;
      const logoImg = await formatImageDataUrlForPdf(logoUrl);

      const drawHeader = (pageNum: number) => {
        if (logoImg) {
          pdf.addImage(logoImg.dataUrl, logoImg.format, margin, 8, 14, 14);
        }
        pdf.setTextColor(11, 37, 69);
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(12);
        pdf.text(settings.schoolName.toUpperCase(), pageW / 2, 13, {align: 'center'});
        pdf.setFontSize(9.5);
        pdf.text('EXAM ROOM INVIGILATOR ATTENDANCE & SEATING SHEET', pageW / 2, 18.5, {
          align: 'center',
        });
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(7.5);
        pdf.text(
          `Section: ${activeFolder.label}   |   Room: ${defaultRoom}   |   Exam: ${examTypeLabel}   |   Year: ${academicYear}   |   Page ${pageNum}`,
          pageW / 2,
          24,
          {align: 'center'},
        );
        pdf.setDrawColor(11, 37, 69);
        pdf.setLineWidth(0.5);
        pdf.line(margin, 26.5, pageW - margin, 26.5);
      };

      const rowsPerPage = 28;
      const totalPages = Math.max(1, Math.ceil(seatRows.length / rowsPerPage));

      for (let p = 0; p < totalPages; p += 1) {
        if (p > 0) pdf.addPage();
        drawHeader(p + 1);

        let y = 30;
        const cols = [
          {label: 'Seat', w: 14},
          {label: 'Roll', w: 12},
          {label: 'ENR ID', w: 28},
          {label: 'Student Full Name', w: 62},
          {label: 'Sex', w: 10},
          {label: 'Signature', w: 40},
          {label: 'P / A', w: 24},
        ];

        pdf.setFillColor(11, 37, 69);
        pdf.rect(margin, y, pageW - margin * 2, 7, 'F');
        pdf.setTextColor(255, 255, 255);
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(7.5);
        let cx = margin;
        for (const c of cols) {
          pdf.text(c.label, cx + 2, y + 4.8);
          cx += c.w;
        }
        y += 7;

        const slice = seatRows.slice(p * rowsPerPage, (p + 1) * rowsPerPage);
        for (let rIdx = 0; rIdx < slice.length; rIdx += 1) {
          const row = slice[rIdx];
          if (rIdx % 2 === 1) {
            pdf.setFillColor(248, 250, 252);
            pdf.rect(margin, y, pageW - margin * 2, 7.6, 'F');
          }
          pdf.setDrawColor(203, 213, 225);
          pdf.setLineWidth(0.2);
          cx = margin;
          for (const c of cols) {
            pdf.rect(cx, y, c.w, 7.6, 'S');
            cx += c.w;
          }
          pdf.setTextColor(15, 23, 42);
          pdf.setFont('helvetica', 'bold');
          pdf.setFontSize(7.5);
          pdf.text(String(row.seatNo).padStart(2, '0'), margin + 3, y + 5.1);
          pdf.setFont('helvetica', 'normal');
          pdf.text(String(row.rollNo), margin + 17, y + 5.1);
          pdf.text(row.student.id, margin + 28, y + 5.1);
          pdf.setFont('helvetica', 'bold');
          pdf.text(row.student.fullName.slice(0, 34), margin + 56, y + 5.1);
          pdf.setFont('helvetica', 'normal');
          pdf.text(row.student.gender === 'Female' ? 'F' : 'M', margin + 120, y + 5.1);
          pdf.text('[ ] P   [ ] A', margin + 169, y + 5.1);
          y += 7.6;
        }

        // Invigilator sign-off footer
        const footY = Math.min(280, y + 8);
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(7.6);
        pdf.setTextColor(11, 37, 69);
        pdf.text(
          'Total Seated: _________   Present: _________   Absent: _________   Date: ___________________',
          margin,
          footY,
        );
        pdf.setFont('helvetica', 'normal');
        pdf.text(
          'Invigilator Name & Signature: _________________________________   Exam Controller: ________________________',
          margin,
          footY + 7,
        );
      }

      const safeLabel = activeFolder.label.replace(/[^a-zA-Z0-9_-]/g, '_');
      const blob = pdf.output('blob');
      await savePdfCrossPlatform(blob, `BiftuBari_SeatingRoster_${safeLabel}.pdf`);
      showToast(`Exported Room Invigilator Seating Sheet for ${activeFolder.label}.`);
    } catch {
      showToast('Failed to generate Room Seating Roster PDF.');
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="no-print bb-card rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2
              className="text-base sm:text-lg font-extrabold flex items-center gap-2"
              style={{color: 'var(--text-primary)'}}
            >
              <Ticket className="w-5 h-5" style={{color: 'var(--brand-primary)'}} />
              <span>Exam Admission Cards &amp; Room Seating Roster</span>
            </h2>
            <p className="text-xs mt-0.5" style={{color: 'var(--text-muted)'}}>
              Generates 4-per-A4 printable Hall Tickets powered by Exam Schedules with QR
              verification, plus a 1-click Invigilator Attendance &amp; Seating Sheet.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={isExporting || seatRows.length === 0}
              onClick={exportHallTicketsPdf}
              className="bb-btn-primary inline-flex items-center gap-1.5 text-xs disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export Hall Tickets PDF (4/A4)</span>
            </button>
            <button
              type="button"
              disabled={isExporting || seatRows.length === 0}
              onClick={exportSeatingRosterPdf}
              className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs disabled:opacity-50"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Room Seating Roster PDF</span>
            </button>
            <button
              type="button"
              disabled={seatRows.length === 0}
              onClick={() => window.print()}
              className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs disabled:opacity-50"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label
              className="block text-[11px] font-bold uppercase tracking-wider mb-1"
              style={{color: 'var(--text-muted)'}}
            >
              Section
            </label>
            <select
              value={selectedFolderId}
              onChange={(e) => setSelectedFolderId(e.target.value)}
              className="bb-input w-full text-xs"
            >
              {scopedFolders.map((folder) => (
                <option key={folder.id} value={folder.id}>
                  {folder.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label
              className="block text-[11px] font-bold uppercase tracking-wider mb-1"
              style={{color: 'var(--text-muted)'}}
            >
              Exam Type
            </label>
            <select
              value={examTypeFilter}
              onChange={(e) => setExamTypeFilter(e.target.value as 'ALL' | ExamType)}
              className="bb-input w-full text-xs"
            >
              <option value="ALL">All (Midterm &amp; Final)</option>
              <option value="Midterm">Midterm</option>
              <option value="Final">Final</option>
            </select>
          </div>
          <div>
            <label
              className="block text-[11px] font-bold uppercase tracking-wider mb-1"
              style={{color: 'var(--text-muted)'}}
            >
              Room Override (optional)
            </label>
            <input
              type="text"
              value={roomOverride}
              onChange={(e) => setRoomOverride(e.target.value)}
              placeholder={defaultRoom}
              className="bb-input w-full text-xs"
            />
          </div>
          <div>
            <label
              className="block text-[11px] font-bold uppercase tracking-wider mb-1"
              style={{color: 'var(--text-muted)'}}
            >
              Starting Seat #
            </label>
            <input
              type="number"
              min={1}
              value={startingSeatNo}
              onChange={(e) => setStartingSeatNo(Math.max(1, Number(e.target.value) || 1))}
              className="bb-input w-full text-xs"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-3 text-xs" style={{color: 'var(--text-muted)'}}>
            <span className="inline-flex items-center gap-1 font-semibold">
              <Users className="w-3.5 h-3.5" />
              {seatRows.length} student{seatRows.length === 1 ? '' : 's'}
            </span>
            <span className="inline-flex items-center gap-1 font-semibold">
              <ClipboardCheck className="w-3.5 h-3.5" />
              {sectionSchedule.length} exam slot{sectionSchedule.length === 1 ? '' : 's'}
            </span>
            <span>Room: <strong style={{color: 'var(--text-primary)'}}>{defaultRoom}</strong></span>
          </div>

          <div className="inline-flex rounded-xl border overflow-hidden" style={{borderColor: 'var(--border-subtle)'}}>
            <button
              type="button"
              onClick={() => setPreviewMode('tickets')}
              className="px-3 py-1.5 text-xs font-bold inline-flex items-center gap-1.5"
              style={
                previewMode === 'tickets'
                  ? {backgroundColor: 'var(--brand-primary)', color: '#FFFFFF'}
                  : {color: 'var(--text-primary)'}
              }
            >
              <IdCard className="w-3.5 h-3.5" />
              <span>Admission Cards</span>
            </button>
            <button
              type="button"
              onClick={() => setPreviewMode('roster')}
              className="px-3 py-1.5 text-xs font-bold inline-flex items-center gap-1.5"
              style={
                previewMode === 'roster'
                  ? {backgroundColor: 'var(--brand-primary)', color: '#FFFFFF'}
                  : {color: 'var(--text-primary)'}
              }
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Seating Roster</span>
            </button>
          </div>
        </div>
      </div>

      {seatRows.length === 0 ? (
        <div className="bb-card rounded-2xl p-8 text-center text-sm" style={{color: 'var(--text-muted)'}}>
          No active students found in the selected section.
        </div>
      ) : previewMode === 'tickets' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {seatRows.map((row) => (
            <HallTicketPreviewCard
              key={row.student.id}
              row={row}
              folderLabel={activeFolder?.label || ''}
              examTypeLabel={examTypeLabel}
              schoolName={settings.schoolName}
              subjectMap={subjectMap}
              academicYear={academicYear}
            />
          ))}
        </div>
      ) : (
        <div className="bb-card rounded-2xl overflow-hidden">
          <div className="p-4 border-b" style={{borderColor: 'var(--border-subtle)'}}>
            <h3 className="text-sm font-extrabold" style={{color: 'var(--text-primary)'}}>
              {settings.schoolName} — Room Invigilator Attendance &amp; Seating Sheet
            </h3>
            <p className="text-xs mt-0.5" style={{color: 'var(--text-muted)'}}>
              Section: {activeFolder?.label} · Room: {defaultRoom} · Exam: {examTypeLabel} · Issued: {issuedDate}
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr style={{backgroundColor: 'var(--surface-muted)', color: 'var(--text-muted)'}}>
                  <th className="px-3 py-2.5 text-left font-bold">Seat #</th>
                  <th className="px-3 py-2.5 text-left font-bold">Roll #</th>
                  <th className="px-3 py-2.5 text-left font-bold">ENR ID</th>
                  <th className="px-3 py-2.5 text-left font-bold">Student Full Name</th>
                  <th className="px-3 py-2.5 text-left font-bold">Gender</th>
                  <th className="px-3 py-2.5 text-left font-bold">Signature</th>
                  <th className="px-3 py-2.5 text-center font-bold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y" style={{borderColor: 'var(--border-subtle)'}}>
                {seatRows.map((row) => (
                  <tr key={row.student.id}>
                    <td className="px-3 py-2 font-mono font-extrabold" style={{color: 'var(--brand-primary)'}}>
                      #{String(row.seatNo).padStart(2, '0')}
                    </td>
                    <td className="px-3 py-2">{row.rollNo}</td>
                    <td className="px-3 py-2 font-mono">{row.student.id}</td>
                    <td className="px-3 py-2 font-semibold" style={{color: 'var(--text-primary)'}}>
                      {row.student.fullName}
                    </td>
                    <td className="px-3 py-2">{row.student.gender}</td>
                    <td className="px-3 py-2 text-slate-400">__________________</td>
                    <td className="px-3 py-2 text-center font-mono text-[11px]">☐ P &nbsp; ☐ A</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
