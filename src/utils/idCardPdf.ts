import {jsPDF} from 'jspdf';
import QRCode from 'qrcode';
import type {
  SchoolDatabaseSnapshot,
  SchoolSettings,
  StudentRecord,
  TeacherRecord,
} from '../types/school';
import {computeAgeFromDob, formatDateByMode} from './ethiopianDate';
import {DEFAULT_SCHOOL_STAMP_TRANSFORM} from './imagePipeline';
import {
  buildStudentVerificationUrl,
  buildTeacherVerificationUrl,
} from './qrVerify';

// ISO/IEC 7810 ID-1 dimensions in mm and 300 DPI canvas pixels
const CARD_W_MM = 85.6;
const CARD_H_MM = 53.98;
const CANVAS_W = 1011; // ~85.60mm @ 300 DPI
const CANVAS_H = 638; // ~53.98mm @ 300 DPI

function loadImg(src?: string): Promise<HTMLImageElement | null> {
  if (!src) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function groupDigits(raw: string | undefined, groupSize: number, targetLen: number): string {
  const digits = (raw || '').replace(/\D/g, '').slice(0, targetLen);
  if (!digits) return '—';
  const parts: string[] = [];
  for (let i = 0; i < digits.length; i += groupSize) {
    parts.push(digits.slice(i, i + groupSize));
  }
  return parts.join(' ');
}

function drawGuilloche(ctx: CanvasRenderingContext2D, tint: string) {
  ctx.save();
  ctx.strokeStyle = tint;
  ctx.globalAlpha = 0.08;
  ctx.lineWidth = 1.4;
  for (let i = 0; i < 16; i++) {
    const baseY = 120 + i * 32;
    ctx.beginPath();
    for (let x = 0; x <= CANVAS_W; x += 12) {
      const y = baseY + Math.sin(x * 0.012 + i * 0.45) * 14;
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  ctx.restore();
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function buildMrz(id: string, name: string, yearEc: string): [string, string] {
  const cleanId = id.replace(/[^A-Z0-9]/gi, '').toUpperCase().padEnd(14, '<').slice(0, 14);
  const cleanName = name
    .toUpperCase()
    .replace(/[^A-Z\s]/g, '')
    .trim()
    .replace(/\s+/g, '<')
    .padEnd(28, '<')
    .slice(0, 28);
  const line1 = `IDETH${cleanId}<<<BIFTU<BARI<<<`.slice(0, 36);
  const line2 = `${yearEc.padEnd(4, '0')}ETH${cleanName}`.slice(0, 36);
  return [line1, line2];
}

export interface IdCardPersonInput {
  kind: 'Student' | 'Teacher';
  student?: StudentRecord;
  teacher?: TeacherRecord;
}

export async function renderIdCardFaces(
  input: IdCardPersonInput,
  snapshot: SchoolDatabaseSnapshot,
): Promise<{front: string; back: string; filenameBase: string}> {
  const {settings} = snapshot;
  const isStudent = input.kind === 'Student' && Boolean(input.student);
  const st = input.student;
  const tc = input.teacher;
  const id = isStudent ? st!.id : tc!.id;
  const fullName = isStudent ? st!.fullName : tc!.fullName;
  const regStatus = isStudent ? st!.registrationStatus : tc!.registrationStatus;
  const cardStatus = isStudent ? st!.cardStatus : tc!.cardStatus;
  const gender = isStudent ? st!.gender : tc!.gender;
  const photoRaw = isStudent ? st!.identityPhotoRaw : tc!.identityPhotoRaw;
  const issuedIso =
    (isStudent ? st!.cardIssuedAt || st!.enrolledAt : tc!.cardIssuedAt || tc!.createdAt) ||
    new Date().toISOString().slice(0, 10);
  const validDateObj = new Date(issuedIso);
  validDateObj.setFullYear(validDateObj.getFullYear() + 1);
  const validIso =
    (isStudent ? st!.cardValidUntil : tc!.cardValidUntil) || validDateObj.toISOString().slice(0, 10);

  const primaryHex = isStudent ? '#0B2545' : '#0B3D2E';
  const goldHex = '#D99B26';

  const [logoImg, photoImg, schoolStampImg, dirStampImg, dirSigImg] = await Promise.all([
    loadImg(settings.media.schoolLogo),
    loadImg(photoRaw),
    loadImg(settings.media.schoolStamp),
    loadImg(settings.media.directorStamp),
    loadImg(settings.media.directorSignature),
  ]);

  const verifyUrl = isStudent
    ? buildStudentVerificationUrl(st!)
    : buildTeacherVerificationUrl(tc!);
  const qrDataUrl = await QRCode.toDataURL(verifyUrl, {
    width: 300,
    margin: 1,
    color: {dark: primaryHex, light: '#FFFFFF'},
  });
  const qrImg = await loadImg(qrDataUrl);

  // ---------------- FRONT FACE ----------------
  const fCanvas = document.createElement('canvas');
  fCanvas.width = CANVAS_W;
  fCanvas.height = CANVAS_H;
  const fctx = fCanvas.getContext('2d')!;

  fctx.fillStyle = '#F8FAFF';
  fctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
  drawGuilloche(fctx, primaryHex);

  // Faint centered schoolLogo watermark (0.055)
  if (logoImg) {
    fctx.save();
    fctx.globalAlpha = 0.055;
    fctx.drawImage(logoImg, CANVAS_W / 2 - 170, CANVAS_H / 2 - 150, 340, 340);
    fctx.restore();
  }

  // Header band
  fctx.fillStyle = primaryHex;
  fctx.fillRect(0, 0, CANVAS_W, 128);
  fctx.fillStyle = goldHex;
  fctx.fillRect(0, 128, CANVAS_W, 6);

  if (logoImg) {
    fctx.save();
    fctx.beginPath();
    fctx.arc(68, 64, 44, 0, Math.PI * 2);
    fctx.closePath();
    fctx.fillStyle = '#FFFFFF';
    fctx.fill();
    fctx.clip();
    fctx.drawImage(logoImg, 24, 20, 88, 88);
    fctx.restore();
  }

  fctx.fillStyle = '#FFFFFF';
  fctx.font = 'bold 31px system-ui, -apple-system, sans-serif';
  fctx.fillText('BIFTU BARI SECONDARY SCHOOL', 128, 56);
  fctx.fillStyle = '#E2E8F0';
  fctx.font = '600 21px system-ui, -apple-system, sans-serif';
  fctx.fillText('M.B. Sad. 2ffaa Biiftuu Barii', 128, 90);

  // Top-right ID pill
  drawRoundedRect(fctx, CANVAS_W - 252, 26, 224, 46, 12);
  fctx.fillStyle = 'rgba(255,255,255,0.16)';
  fctx.fill();
  fctx.strokeStyle = goldHex;
  fctx.lineWidth = 2;
  fctx.stroke();
  fctx.fillStyle = '#FFFFFF';
  fctx.font = 'bold 20px ui-monospace, SFMono-Regular, Menlo, monospace';
  fctx.textAlign = 'center';
  fctx.fillText(id, CANVAS_W - 140, 56);
  fctx.textAlign = 'left';

  // Left column: 19mm x 23mm photo (~224x272px @ 300 DPI)
  const px = 38;
  const py = 166;
  const pw = 224;
  const ph = 272;
  fctx.fillStyle = '#FFFFFF';
  fctx.fillRect(px - 3, py - 3, pw + 6, ph + 6);
  fctx.strokeStyle = primaryHex;
  fctx.lineWidth = 3;
  fctx.strokeRect(px - 3, py - 3, pw + 6, ph + 6);
  if (photoImg) {
    fctx.drawImage(photoImg, px, py, pw, ph);
  } else {
    fctx.fillStyle = '#E2E8F0';
    fctx.fillRect(px, py, pw, ph);
    fctx.fillStyle = '#64748B';
    fctx.font = 'bold 34px system-ui, sans-serif';
    fctx.textAlign = 'center';
    fctx.fillText(fullName.slice(0, 2).toUpperCase(), px + pw / 2, py + ph / 2 + 10);
    fctx.textAlign = 'left';
  }

  // Overlapping rotated schoolStamp (multiply)
  if (schoolStampImg) {
    const t = settings.media.schoolStampTransform || DEFAULT_SCHOOL_STAMP_TRANSFORM;
    const sSize = 116 * t.scale;
    fctx.save();
    fctx.globalAlpha = Math.max(0.4, Math.min(0.95, t.opacity));
    fctx.globalCompositeOperation = 'multiply';
    fctx.translate(px + pw - 20 + t.offsetX, py + ph - 24 + t.offsetY);
    fctx.rotate((t.rotationDeg * Math.PI) / 180);
    fctx.drawImage(schoolStampImg, -sSize / 2, -sSize / 2, sSize, sSize);
    fctx.restore();
  }

  // Subtle gold chip below portrait
  drawRoundedRect(fctx, px + 56, py + ph + 18, 112, 42, 8);
  fctx.fillStyle = goldHex;
  fctx.fill();
  fctx.fillStyle = '#0B2545';
  fctx.font = 'bold 16px system-ui, sans-serif';
  fctx.textAlign = 'center';
  fctx.fillText(isStudent ? 'STUDENT ID' : 'STAFF ID', px + 112, py + ph + 45);
  fctx.textAlign = 'left';

  // Right column: metadata
  const rx = 304;
  fctx.fillStyle = '#64748B';
  fctx.font = 'bold 16px system-ui, sans-serif';
  fctx.fillText('FULL NAME', rx, 190);
  fctx.fillStyle = '#0F172A';
  fctx.font = 'bold 34px system-ui, sans-serif';
  fctx.fillText(fullName.slice(0, 28), rx, 232);

  // 2-column grid: Class/Section/Stream (or Role/Subject) + Gender/Age
  fctx.fillStyle = '#64748B';
  fctx.font = 'bold 15px system-ui, sans-serif';
  fctx.fillText(isStudent ? 'CLASS / SECTION / STREAM' : 'ROLE / SUBJECT', rx, 282);
  fctx.fillText('GENDER / AGE', rx + 430, 282);

  fctx.fillStyle = primaryHex;
  fctx.font = 'bold 23px system-ui, sans-serif';
  const roleOrClass = isStudent
    ? `Grade ${st!.grade}${st!.section} • ${st!.stream}`
    : `${tc!.assignedRole}`;
  fctx.fillText(roleOrClass.slice(0, 26), rx, 316);

  const age = isStudent ? computeAgeFromDob(st!.dateOfBirth) : null;
  fctx.fillText(`${gender}${age !== null ? ` / ${age} yrs` : ''}`, rx + 430, 316);

  // Centered monospace FIN (12 digits) & FAN (16 digits)
  drawRoundedRect(fctx, rx, 356, CANVAS_W - rx - 36, 70, 10);
  fctx.fillStyle = '#EEF2FF';
  fctx.fill();
  fctx.strokeStyle = '#CBD5E1';
  fctx.lineWidth = 1.5;
  fctx.stroke();

  fctx.textAlign = 'center';
  const midRight = rx + (CANVAS_W - rx - 36) / 2;
  fctx.fillStyle = '#475569';
  fctx.font = 'bold 14px system-ui, sans-serif';
  fctx.fillText('FIN (12 DIGITS)', midRight, 380);
  fctx.fillStyle = '#0F172A';
  fctx.font = 'bold 24px ui-monospace, SFMono-Regular, Menlo, monospace';
  fctx.fillText(groupDigits(isStudent ? st!.fin : undefined, 4, 12), midRight, 412);

  drawRoundedRect(fctx, rx, 440, CANVAS_W - rx - 36, 70, 10);
  fctx.fillStyle = '#EEF2FF';
  fctx.fill();
  fctx.strokeStyle = '#CBD5E1';
  fctx.stroke();
  fctx.fillStyle = '#475569';
  fctx.font = 'bold 14px system-ui, sans-serif';
  fctx.fillText('FAN (16 DIGITS)', midRight, 464);
  fctx.fillStyle = '#0F172A';
  fctx.font = 'bold 24px ui-monospace, SFMono-Regular, Menlo, monospace';
  fctx.fillText(groupDigits(isStudent ? st!.fan : undefined, 4, 16), midRight, 496);
  fctx.textAlign = 'left';

  // Bottom strip: Dual E.C. / G.C. ISSUED, VALID UNTIL, STATUS
  fctx.fillStyle = primaryHex;
  fctx.fillRect(0, 548, CANVAS_W, 90);
  fctx.fillStyle = goldHex;
  fctx.fillRect(0, 544, CANVAS_W, 4);

  fctx.fillStyle = '#CBD5E1';
  fctx.font = 'bold 14px system-ui, sans-serif';
  fctx.fillText('ISSUED (E.C. / G.C.)', 36, 578);
  fctx.fillText('VALID UNTIL', 380, 578);
  fctx.fillText('STATUS', 720, 578);

  fctx.fillStyle = '#FFFFFF';
  fctx.font = 'bold 19px ui-monospace, SFMono-Regular, Menlo, monospace';
  fctx.fillText(formatDateByMode(issuedIso, 'dual').slice(0, 26), 36, 610);
  fctx.fillText(formatDateByMode(validIso, 'dual').slice(0, 26), 380, 610);

  const statusText = cardStatus === 'Revoked' ? 'REVOKED' : regStatus.toUpperCase();
  fctx.fillStyle = statusText === 'ACTIVE' ? '#4ADE80' : statusText === 'TRANSFERRED' ? '#FBBF24' : '#F87171';
  fctx.font = 'bold 22px system-ui, sans-serif';
  fctx.fillText(statusText, 720, 610);

  // ---------------- BACK FACE ----------------
  const bCanvas = document.createElement('canvas');
  bCanvas.width = CANVAS_W;
  bCanvas.height = CANVAS_H;
  const bctx = bCanvas.getContext('2d')!;

  bctx.fillStyle = '#FFFFFF';
  bctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
  drawGuilloche(bctx, primaryHex);

  bctx.fillStyle = primaryHex;
  bctx.fillRect(0, 0, CANVAS_W, 74);
  bctx.fillStyle = goldHex;
  bctx.fillRect(0, 74, CANVAS_W, 4);
  bctx.fillStyle = '#FFFFFF';
  bctx.font = 'bold 22px system-ui, sans-serif';
  bctx.textAlign = 'center';
  bctx.fillText('OFFICIAL VERIFICATION • KORE WOREDA, WEST ARSI', CANVAS_W / 2, 46);
  bctx.textAlign = 'left';

  // Left column: square QR + short code
  if (qrImg) {
    bctx.drawImage(qrImg, 36, 108, 250, 250);
    bctx.strokeStyle = '#CBD5E1';
    bctx.lineWidth = 2;
    bctx.strokeRect(36, 108, 250, 250);
  }
  bctx.fillStyle = primaryHex;
  bctx.font = 'bold 17px ui-monospace, monospace';
  bctx.textAlign = 'center';
  bctx.fillText(id, 161, 390);
  bctx.fillStyle = '#64748B';
  bctx.font = '600 13px system-ui, sans-serif';
  bctx.fillText('Scan to verify authenticity', 161, 414);
  bctx.textAlign = 'left';

  // Right column: Mother's name / teacher subjects, stacked address, emergency contact
  const brx = 324;
  let by = 122;

  bctx.fillStyle = '#64748B';
  bctx.font = 'bold 15px system-ui, sans-serif';
  bctx.fillText(isStudent ? "MOTHER'S FULL NAME" : 'ASSIGNED SUBJECTS & SECTIONS', brx, by);
  by += 28;
  bctx.fillStyle = '#0F172A';
  bctx.font = 'bold 22px system-ui, sans-serif';
  if (isStudent) {
    bctx.fillText(st!.motherName || '—', brx, by);
  } else {
    const subs = tc!.subjects
      .map((sid) => snapshot.subjects.find((s) => s.id === sid)?.code || sid)
      .join(', ');
    bctx.fillText((subs || 'Assigned Faculty').slice(0, 38), brx, by);
  }
  by += 44;

  // Stacked hierarchical Residential Address (omitting empty rows)
  bctx.fillStyle = '#64748B';
  bctx.font = 'bold 15px system-ui, sans-serif';
  bctx.fillText('RESIDENTIAL ADDRESS', brx, by);
  by += 24;
  const addrRows: string[] = [];
  if (isStudent && st!.addressParts) {
    if (st!.addressParts.region) addrRows.push(`REGION: ${st!.addressParts.region}`);
    if (st!.addressParts.zone) addrRows.push(`ZONE: ${st!.addressParts.zone}`);
    if (st!.addressParts.woreda) addrRows.push(`WOREDA: ${st!.addressParts.woreda}`);
    if (st!.addressParts.town) addrRows.push(`TOWN: ${st!.addressParts.town}`);
    if (st!.addressParts.kebele) addrRows.push(`KEBELE: ${st!.addressParts.kebele}`);
  } else if (isStudent && st!.address) {
    addrRows.push(st!.address.slice(0, 48));
  } else {
    addrRows.push('Kore Woreda, West Arsi Zone, Oromia');
  }
  bctx.fillStyle = '#1E293B';
  bctx.font = '600 17px system-ui, sans-serif';
  addrRows.slice(0, 4).forEach((line) => {
    bctx.fillText(line, brx, by);
    by += 24;
  });
  by += 16;

  // Emergency Contact
  bctx.fillStyle = '#64748B';
  bctx.font = 'bold 15px system-ui, sans-serif';
  bctx.fillText('EMERGENCY CONTACT', brx, by);
  by += 26;
  bctx.fillStyle = '#0F172A';
  bctx.font = 'bold 19px system-ui, sans-serif';
  const emergencyText = isStudent
    ? `${st!.guardianName || 'Guardian'} • ${st!.emergencyPhone || st!.phone || '—'}`
    : `${tc!.phone || tc!.emergencyPhone || '—'}`;
  bctx.fillText(emergencyText.slice(0, 42), brx, by);

  // Lower verification box pairing directorStamp + directorSignature with zero text collision
  drawRoundedRect(bctx, 324, 376, 650, 146, 12);
  bctx.fillStyle = '#F8FAFC';
  bctx.fill();
  bctx.strokeStyle = '#CBD5E1';
  bctx.lineWidth = 1.8;
  bctx.stroke();

  if (dirStampImg) {
    bctx.save();
    bctx.globalAlpha = 0.9;
    bctx.globalCompositeOperation = 'multiply';
    bctx.drawImage(dirStampImg, 344, 392, 260, 96);
    bctx.restore();
  }
  if (dirSigImg) {
    bctx.drawImage(dirSigImg, 646, 390, 290, 92);
  }
  bctx.fillStyle = '#475569';
  bctx.font = '600 14px system-ui, sans-serif';
  bctx.textAlign = 'center';
  bctx.fillText(`Office of the Director • ${settings.directorName}`, 649, 506);
  bctx.textAlign = 'left';

  // Bottom 2-line monospace MRZ strip
  bctx.fillStyle = '#0F172A';
  bctx.fillRect(0, 548, CANVAS_W, 90);
  const [mrz1, mrz2] = buildMrz(id, fullName, settings.academicYear);
  bctx.fillStyle = '#E2E8F0';
  bctx.font = 'bold 26px ui-monospace, SFMono-Regular, Menlo, monospace';
  bctx.textAlign = 'center';
  bctx.fillText(mrz1, CANVAS_W / 2, 585);
  bctx.fillText(mrz2, CANVAS_W / 2, 620);
  bctx.textAlign = 'left';

  return {
    front: fCanvas.toDataURL('image/png'),
    back: bCanvas.toDataURL('image/png'),
    filenameBase: fullName.replace(/[^A-Za-z0-9\s_-]+/g, '').trim() || id,
  };
}

/**
 * Generates an A4 Portrait (210mm x 297mm) PDF placing FRONT above BACK at exact ISO ID-1 (85.60 x 53.98mm),
 * 18mm gap, 3.18mm crop ticks, dashed scissor borders, and 50.0mm scale ruler at the bottom.
 */
export async function buildIsoIdCardPdfBlob(
  input: IdCardPersonInput,
  snapshot: SchoolDatabaseSnapshot,
): Promise<{blob: Blob; filenameBase: string}> {
  const {front, back, filenameBase} = await renderIdCardFaces(input, snapshot);
  const doc = new jsPDF({orientation: 'portrait', unit: 'mm', format: 'a4'});

  const x = (210 - CARD_W_MM) / 2;
  const frontY = 64;
  const backY = frontY + CARD_H_MM + 18;

  // Title header
  doc.setFontSize(11);
  doc.setTextColor(11, 37, 69);
  doc.text(`${snapshot.settings.schoolName} — ISO/IEC 7810 ID-1 Print Sheet`, 105, 22, {align: 'center'});
  doc.setFontSize(8.5);
  doc.setTextColor(100, 116, 139);
  doc.text('Print at 100% / Actual Size (Do not scale to fit). Cut along dashed lines.', 105, 28, {align: 'center'});

  const drawFrameWithCropTicks = (label: string, yTop: number, dataUrl: string) => {
    doc.setFontSize(8);
    doc.setTextColor(71, 85, 105);
    doc.text(label, x, yTop - 4);
    doc.addImage(dataUrl, 'PNG', x, yTop, CARD_W_MM, CARD_H_MM);

    // Dashed scissor border
    doc.setDrawColor(100, 116, 139);
    doc.setLineWidth(0.25);
    doc.setLineDashPattern([1.6, 1.4], 0);
    doc.rect(x - 0.5, yTop - 0.5, CARD_W_MM + 1, CARD_H_MM + 1);
    doc.setLineDashPattern([], 0);

    // 3.18mm corner crop ticks
    const tick = 3.18;
    const gap = 2;
    doc.setDrawColor(15, 23, 42);
    doc.setLineWidth(0.3);
    // Top-left
    doc.line(x - gap - tick, yTop, x - gap, yTop);
    doc.line(x, yTop - gap - tick, x, yTop - gap);
    // Top-right
    doc.line(x + CARD_W_MM + gap, yTop, x + CARD_W_MM + gap + tick, yTop);
    doc.line(x + CARD_W_MM, yTop - gap - tick, x + CARD_W_MM, yTop - gap);
    // Bottom-left
    doc.line(x - gap - tick, yTop + CARD_H_MM, x - gap, yTop + CARD_H_MM);
    doc.line(x, yTop + CARD_H_MM + gap, x, yTop + CARD_H_MM + gap + tick);
    // Bottom-right
    doc.line(x + CARD_W_MM + gap, yTop + CARD_H_MM, x + CARD_W_MM + gap + tick, yTop + CARD_H_MM);
    doc.line(x + CARD_W_MM, yTop + CARD_H_MM + gap, x + CARD_W_MM, yTop + CARD_H_MM + gap + tick);
  };

  drawFrameWithCropTicks('FRONT SIDE (85.60mm × 53.98mm)', frontY, front);
  drawFrameWithCropTicks('BACK SIDE (85.60mm × 53.98mm)', backY, back);

  // Bottom 50.0mm Scale Ruler
  const ry = 262;
  const rx = 80;
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.4);
  doc.line(rx, ry, rx + 50, ry);
  for (let mm = 0; mm <= 50; mm += 5) {
    const h = mm % 10 === 0 ? 4 : 2.2;
    doc.line(rx + mm, ry, rx + mm, ry - h);
  }
  doc.setFontSize(7.5);
  doc.setTextColor(71, 85, 105);
  doc.text('50.0mm Verification Ruler (check with physical ruler after printing)', 105, ry + 5, {align: 'center'});

  return {blob: doc.output('blob'), filenameBase};
}

/**
 * Cross-platform file download/share helper:
 * Supports optional Chromium directory handle, navigator.share({files}), and standard <a download>.
 */
export async function savePdfCrossPlatform(
  blob: Blob,
  filename: string,
  dirHandle?: {
    getFileHandle: (name: string, opts: {create: boolean}) => Promise<{
      createWritable: () => Promise<{write: (b: Blob) => Promise<void>; close: () => Promise<void>}>;
    }>;
  } | null,
  preferShare = false,
): Promise<'folder' | 'share' | 'download'> {
  const safeName = filename.endsWith('.pdf') ? filename : `${filename}.pdf`;

  if (preferShare && navigator.canShare) {
    const file = new File([blob], safeName, {type: 'application/pdf'});
    if (navigator.canShare({files: [file]})) {
      try {
        await navigator.share({files: [file], title: safeName});
        return 'share';
      } catch {
        // user cancelled share, fallback to download
      }
    }
  }

  if (dirHandle) {
    const fh = await dirHandle.getFileHandle(safeName, {create: true});
    const writable = await fh.createWritable();
    await writable.write(blob);
    await writable.close();
    return 'folder';
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = safeName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return 'download';
}

export function exportDossierPdf(student: StudentRecord, snapshot: SchoolDatabaseSnapshot) {
  const doc = new jsPDF({format: 'a4', unit: 'mm'});
  const {settings} = snapshot;
  doc.setFillColor(11, 37, 69);
  doc.rect(0, 0, 210, 24, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(14);
  doc.text(`${settings.schoolName} — Student Dossier`, 14, 15);

  doc.setTextColor(15, 23, 42);
  doc.setFontSize(10);
  let y = 36;
  const rows = [
    ['Full Name', student.fullName],
    ['Permanent ID', student.id],
    ['Grade / Section / Stream', `Grade ${student.grade}${student.section} (${student.stream})`],
    ['Gender / DOB', `${student.gender} / ${formatDateByMode(student.dateOfBirth, settings.calendarDisplayMode)}`],
    ['FIN (12 digits)', groupDigits(student.fin, 4, 12)],
    ['FAN (16 digits)', groupDigits(student.fan, 4, 16)],
    ["Mother's Name", student.motherName || '—'],
    ['Guardian / Phone', `${student.guardianName || '—'} / ${student.phone || '—'}`],
    ['Emergency Phone', student.emergencyPhone || '—'],
    ['Registration Status', student.registrationStatus],
    ['Card Status', `${student.cardStatus} (${student.cardPrintStatus || 'Not Printed'})`],
  ];
  rows.forEach(([k, v]) => {
    doc.setFont('helvetica', 'bold');
    doc.text(k, 14, y);
    doc.setFont('helvetica', 'normal');
    doc.text(String(v), 74, y);
    y += 7;
  });
  doc.save(`Dossier_${student.fullName.replace(/[^A-Za-z0-9]+/g, '_')}.pdf`);
}

export function exportFailingStudentsPdf(
  snapshot: SchoolDatabaseSnapshot,
  folderId: string,
) {
  const {settings} = snapshot;
  const doc = new jsPDF({format: 'a4', unit: 'mm'});
  doc.setFillColor(153, 27, 27);
  doc.rect(0, 0, 210, 22, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(13);
  doc.text(`Below Pass Mark Report (${settings.passMark}%) — ${folderId}`, 14, 14);

  const failing = snapshot.marks.filter(
    (m) =>
      !m.deletedAt &&
      !m.absentSkip &&
      m.folderId === folderId &&
      m.academicYear === settings.academicYear &&
      m.semester === settings.activeSemester &&
      m.total < settings.passMark,
  );

  doc.setTextColor(15, 23, 42);
  doc.setFontSize(9.5);
  let y = 32;
  if (failing.length === 0) {
    doc.text('No students scoring below the pass mark in this section.', 14, y);
  } else {
    failing.forEach((m) => {
      if (y > 275) {
        doc.addPage();
        y = 20;
      }
      const st = snapshot.students.find((s) => s.id === m.studentId);
      const sub = snapshot.subjects.find((s) => s.id === m.subjectId);
      doc.text(`${st?.fullName || m.studentId} (${m.studentId})`, 14, y);
      doc.text(`${sub?.name || m.subjectId}`, 96, y);
      doc.text(`${m.total.toFixed(1)}`, 175, y);
      y += 6.5;
    });
  }
  doc.save(`Failing_Students_${folderId}_${settings.academicYear}_${settings.activeSemester}.pdf`);
}
