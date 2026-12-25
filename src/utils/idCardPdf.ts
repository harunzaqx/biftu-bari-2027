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
import {resolveDirectorSignatory} from './identity';
import {
  buildStudentVerificationUrl,
  buildTeacherVerificationUrl,
} from './qrVerify';
import {getEffectiveSchoolLogo} from './schoolLogo';
import {fetchAuthenticatedMediaDataUrl} from '../services/syncEngine';

// ISO/IEC 7810 ID-1 dimensions in mm and 300 DPI canvas pixels
const CARD_W_MM = 85.6;
const CARD_H_MM = 53.98;
const CANVAS_W = 1011; // ~85.60mm @ 300 DPI
const CANVAS_H = 638; // ~53.98mm @ 300 DPI

const portraitDataUrlCache = new Map<string, string>();

function loadImg(src?: string): Promise<HTMLImageElement | null> {
  if (!src) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    if (!/^(data:|blob:)/i.test(src)) {
      img.crossOrigin = 'anonymous';
    }
    const finish = (ok: boolean) => {
      if (ok && img.complete && img.naturalWidth > 0) {
        resolve(img);
      } else {
        resolve(null);
      }
    };
    img.onload = () => finish(true);
    img.onerror = () => finish(false);
    img.src = src;
    if (img.complete) {
      finish(img.naturalWidth > 0);
    }
  });
}

function drawVectorOfficialSeal(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  primaryHex: string,
  alpha = 0.56,
) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate((-12 * Math.PI) / 180);
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = primaryHex;
  ctx.fillStyle = primaryHex;
  ctx.lineWidth = Math.max(1.5, radius * 0.055);
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.stroke();

  ctx.lineWidth = Math.max(1, radius * 0.025);
  ctx.beginPath();
  ctx.arc(0, 0, radius * 0.86, 0, Math.PI * 2);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(0, 0, radius * 0.56, 0, Math.PI * 2);
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `800 ${Math.round(radius * 0.21)}px system-ui, sans-serif`;
  ctx.fillText('BIFTU BARI', 0, -radius * 0.22);
  ctx.font = `700 ${Math.round(radius * 0.16)}px system-ui, sans-serif`;
  ctx.fillText('OFFICIAL SEAL', 0, radius * 0.04);
  ctx.font = `700 ${Math.round(radius * 0.14)}px system-ui, sans-serif`;
  ctx.fillText('KORE • W. ARSI', 0, radius * 0.27);
  ctx.restore();
}

async function resolvePortraitImage(
  person: StudentRecord | TeacherRecord | undefined,
  settings: SchoolSettings,
): Promise<HTMLImageElement | null> {
  if (!person) return null;
  const extended = person as (StudentRecord | TeacherRecord) & {
    photoDataUrl?: string;
    portraitR2Key?: string;
    photoR2Key?: string;
  };
  const localCandidates = [person.identityPhotoRaw, extended.photoDataUrl].filter(
    (v): v is string => typeof v === 'string' && v.trim().length > 0,
  );
  for (const candidate of localCandidates) {
    const img = await loadImg(candidate);
    if (img) return img;
  }

  const r2Candidates = [extended.portraitR2Key, extended.photoR2Key].filter(
    (v): v is string => typeof v === 'string' && v.trim().length > 0,
  );
  for (const rawKey of r2Candidates) {
    const cached = portraitDataUrlCache.get(rawKey);
    if (cached) {
      const img = await loadImg(cached);
      if (img) return img;
    }
    const fetched = await fetchAuthenticatedMediaDataUrl(
      settings.cloudSync,
      settings.deviceId,
      rawKey,
    );
    if (fetched) {
      portraitDataUrlCache.set(rawKey, fetched);
      const img = await loadImg(fetched);
      if (img) return img;
    }
  }
  return null;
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

function drawGuilloche(ctx: CanvasRenderingContext2D, tint: string, isBack = false) {
  ctx.save();
  // Engraved primary sinusoidal mesh
  ctx.strokeStyle = tint;
  ctx.lineWidth = 0.85;
  ctx.globalAlpha = isBack ? 0.042 : 0.052;
  const startY = isBack ? 86 : 138;
  const endY = isBack ? 542 : 532;
  for (let i = 0; i < 20; i++) {
    const baseY = startY + ((endY - startY) / 20) * i;
    ctx.beginPath();
    for (let x = 0; x <= CANVAS_W; x += 6) {
      const y =
        baseY +
        Math.sin(x * 0.0115 + i * 0.42) * 11 +
        Math.cos(x * 0.023 - i * 0.28) * 3.5;
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  // Secondary counter-phase wave for engraved crosshatch depth
  ctx.globalAlpha = isBack ? 0.026 : 0.032;
  ctx.lineWidth = 0.7;
  for (let i = 0; i < 16; i++) {
    const baseY = startY + 8 + ((endY - startY) / 16) * i;
    ctx.beginPath();
    for (let x = 0; x <= CANVAS_W; x += 6) {
      const y =
        baseY -
        Math.sin(x * 0.0095 - i * 0.5) * 13 +
        Math.sin(x * 0.027 + i * 0.35) * 2.5;
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  // Subtle concentric engraved rosette ring on right/center field
  ctx.globalAlpha = 0.032;
  ctx.lineWidth = 0.75;
  const cx = isBack ? CANVAS_W * 0.65 : CANVAS_W * 0.66;
  const cy = isBack ? 245 : 335;
  for (let r = 68; r <= 176; r += 18) {
    ctx.beginPath();
    for (let a = 0; a <= Math.PI * 2 + 0.05; a += 0.06) {
      const rr = r + Math.sin(a * 12) * 4.5;
      const px = cx + Math.cos(a) * rr;
      const py = cy + Math.sin(a) * rr;
      if (a === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
  }
  ctx.restore();
}

function fillSpacedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  tracking = 1.4,
  align: CanvasTextAlign = 'left',
) {
  const chars = Array.from(text);
  const widths = chars.map((ch) => ctx.measureText(ch).width);
  const totalWidth =
    widths.reduce((sum, w) => sum + w, 0) + Math.max(0, chars.length - 1) * tracking;
  let cursor = x;
  if (align === 'center') cursor = x - totalWidth / 2;
  else if (align === 'right') cursor = x - totalWidth;
  const prevAlign = ctx.textAlign;
  ctx.textAlign = 'left';
  for (let i = 0; i < chars.length; i++) {
    ctx.fillText(chars[i], cursor, y);
    cursor += widths[i] + tracking;
  }
  ctx.textAlign = prevAlign;
}

function fitFontSize(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  startSize: number,
  minSize: number,
  fontTemplate: (size: number) => string,
): number {
  let size = startSize;
  while (size > minSize) {
    ctx.font = fontTemplate(size);
    if (ctx.measureText(text).width <= maxWidth) return size;
    size -= 1;
  }
  ctx.font = fontTemplate(minSize);
  return minSize;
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
  const dob = isStudent ? st!.dateOfBirth : tc!.dateOfBirth;
  const issuedIso =
    (isStudent ? st!.cardIssuedAt || st!.enrolledAt : tc!.cardIssuedAt || tc!.createdAt) ||
    new Date().toISOString().slice(0, 10);
  const validDateObj = new Date(issuedIso);
  validDateObj.setFullYear(validDateObj.getFullYear() + 1);
  const validIso =
    (isStudent ? st!.cardValidUntil : tc!.cardValidUntil) || validDateObj.toISOString().slice(0, 10);

  const primaryHex = isStudent ? '#0B2545' : '#0B3D2E';
  const primaryLightHex = isStudent ? '#103561' : '#0F523E';
  const primaryDarkHex = isStudent ? '#071B33' : '#07291E';
  const stripAccentHex = isStudent ? '#0B3B8C' : '#0B3D2E';
  const goldHex = '#D99B26';

  const [logoImg, photoImg, schoolStampImg, dirStampImg, dirSigImg] = await Promise.all([
    loadImg(getEffectiveSchoolLogo(settings)),
    resolvePortraitImage(isStudent ? st : tc, settings),
    loadImg(settings.media.schoolStamp),
    loadImg(settings.media.directorStamp),
    loadImg(settings.media.directorSignature),
  ]);

  const verifyUrl = isStudent
    ? buildStudentVerificationUrl(st!)
    : buildTeacherVerificationUrl(tc!);
  // Low-density error correction ('L') minimizes module count for instant phone camera focus
  const qrDataUrl = await QRCode.toDataURL(verifyUrl, {
    width: 400,
    margin: 4,
    errorCorrectionLevel: 'L',
    color: {dark: '#0B172A', light: '#FFFFFF'},
  });
  const qrImg = await loadImg(qrDataUrl);

  // ---------------- FRONT FACE ----------------
  const fCanvas = document.createElement('canvas');
  fCanvas.width = CANVAS_W;
  fCanvas.height = CANVAS_H;
  const fctx = fCanvas.getContext('2d')!;

  // Subtle ivory-blue card body gradient for high-contrast engraved depth
  const bodyGrad = fctx.createLinearGradient(0, 128, CANVAS_W, 538);
  bodyGrad.addColorStop(0, '#FAFCFF');
  bodyGrad.addColorStop(0.55, '#F5F8FD');
  bodyGrad.addColorStop(1, '#EEF3FA');
  fctx.fillStyle = bodyGrad;
  fctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

  drawGuilloche(fctx, primaryHex, false);

  // Centered schoolLogo watermark strictly at 0.05 opacity
  if (logoImg) {
    fctx.save();
    fctx.globalAlpha = 0.05;
    fctx.drawImage(logoImg, CANVAS_W / 2 - 165, 333 - 165, 330, 330);
    fctx.restore();
  }

  // Header band with subtle vertical depth & crisp double hairline rule
  const hdrGrad = fctx.createLinearGradient(0, 0, 0, 128);
  hdrGrad.addColorStop(0, primaryLightHex);
  hdrGrad.addColorStop(1, primaryDarkHex);
  fctx.fillStyle = hdrGrad;
  fctx.fillRect(0, 0, CANVAS_W, 126);

  // Double hairline rule: #D99B26 gold over translucent white
  fctx.fillStyle = goldHex;
  fctx.fillRect(0, 126, CANVAS_W, 4);
  fctx.fillStyle = 'rgba(255, 255, 255, 0.52)';
  fctx.fillRect(0, 130, CANVAS_W, 2);
  fctx.fillStyle = 'rgba(15, 23, 42, 0.08)';
  fctx.fillRect(0, 132, CANVAS_W, 2);

  // Balanced vertically centered schoolLogo medallion
  const logoCx = 74;
  const logoCy = 63;
  const logoR = 40;
  fctx.save();
  fctx.beginPath();
  fctx.arc(logoCx, logoCy, logoR + 3, 0, Math.PI * 2);
  fctx.fillStyle = 'rgba(217, 155, 38, 0.45)';
  fctx.fill();
  fctx.beginPath();
  fctx.arc(logoCx, logoCy, logoR, 0, Math.PI * 2);
  fctx.fillStyle = '#FFFFFF';
  fctx.fill();
  if (logoImg) {
    fctx.clip();
    fctx.drawImage(logoImg, logoCx - logoR, logoCy - logoR, logoR * 2, logoR * 2);
  }
  fctx.restore();

  // School title stack
  fctx.fillStyle = '#FFFFFF';
  fctx.font = '800 29px system-ui, -apple-system, sans-serif';
  fillSpacedText(fctx, 'BIFTU BARI SECONDARY SCHOOL', 132, 57, 0.9, 'left');
  fctx.fillStyle = 'rgba(226, 232, 240, 0.94)';
  fctx.font = 'italic 500 20px Georgia, "Times New Roman", serif';
  fctx.fillText('M.B. Sad. 2ffaa Biiftuu Barii', 132, 89);

  // Top-right ID badge pill (sharper border, centered vertically)
  const pillW = 216;
  const pillH = 44;
  const pillX = CANVAS_W - pillW - 32;
  const pillY = 41;
  drawRoundedRect(fctx, pillX, pillY, pillW, pillH, 22);
  fctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
  fctx.fill();
  fctx.strokeStyle = goldHex;
  fctx.lineWidth = 1.6;
  fctx.stroke();
  drawRoundedRect(fctx, pillX + 2, pillY + 2, pillW - 4, pillH - 4, 20);
  fctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
  fctx.lineWidth = 0.8;
  fctx.stroke();
  fctx.fillStyle = '#FFFFFF';
  fctx.font = 'bold 19px ui-monospace, SFMono-Regular, Menlo, monospace';
  fctx.textAlign = 'center';
  fctx.fillText(id, pillX + pillW / 2, pillY + 29);
  fctx.textAlign = 'left';

  // Left column: 19mm x 23mm portrait inside crisp white inner mat + hairline slate frame
  const px = 44;
  const py = 168;
  const pw = 216;
  const ph = 262;
  const mat = 7;

  fctx.save();
  fctx.shadowColor = 'rgba(11, 37, 69, 0.14)';
  fctx.shadowBlur = 12;
  fctx.shadowOffsetY = 4;
  fctx.fillStyle = '#FFFFFF';
  fctx.fillRect(px - mat, py - mat, pw + mat * 2, ph + mat * 2);
  fctx.restore();

  fctx.strokeStyle = '#CBD5E1';
  fctx.lineWidth = 1.5;
  fctx.strokeRect(px - mat, py - mat, pw + mat * 2, ph + mat * 2);

  if (photoImg) {
    // Aspect-preserving cover crop so portraits never distort
    const iw = photoImg.naturalWidth || pw;
    const ih = photoImg.naturalHeight || ph;
    const scale = Math.max(pw / iw, ph / ih);
    const sw = pw / scale;
    const sh = ph / scale;
    const sx = (iw - sw) / 2;
    const sy = Math.max(0, (ih - sh) * 0.22);
    fctx.drawImage(photoImg, sx, sy, sw, sh, px, py, pw, ph);
  } else {
    fctx.fillStyle = '#E2E8F0';
    fctx.fillRect(px, py, pw, ph);
    fctx.fillStyle = '#64748B';
    fctx.font = 'bold 38px system-ui, sans-serif';
    fctx.textAlign = 'center';
    fctx.fillText(fullName.slice(0, 2).toUpperCase(), px + pw / 2, py + ph / 2 + 12);
    fctx.textAlign = 'left';
  }
  fctx.strokeStyle = 'rgba(15, 23, 42, 0.1)';
  fctx.lineWidth = 1;
  fctx.strokeRect(px, py, pw, ph);

  // Overlapping circular schoolStamp strictly over bottom-right corner of photo mat (never enters FIN/FAN)
  const frontStampT = settings.media.schoolStampTransform || DEFAULT_SCHOOL_STAMP_TRANSFORM;
  const frontStampSize = Math.min(104, Math.max(76, 98 * frontStampT.scale));
  const maxStampCenterX = 294 - frontStampSize / 2; // Strictly clear of right column starting at rx=312
  const frontStampCx = Math.min(px + pw - 22 + frontStampT.offsetX * 0.4, maxStampCenterX);
  const frontStampCy = Math.min(py + ph - 18 + frontStampT.offsetY * 0.4, py + ph + mat + 10);
  if (schoolStampImg) {
    fctx.save();
    fctx.globalAlpha = Math.max(0.36, Math.min(0.62, frontStampT.opacity * 0.72));
    fctx.globalCompositeOperation = 'multiply';
    fctx.translate(frontStampCx, frontStampCy);
    fctx.rotate(((-12 + (frontStampT.rotationDeg + 12) * 0.25) * Math.PI) / 180);
    fctx.drawImage(schoolStampImg, -frontStampSize / 2, -frontStampSize / 2, frontStampSize, frontStampSize);
    fctx.restore();
  } else {
    drawVectorOfficialSeal(fctx, frontStampCx, frontStampCy, frontStampSize * 0.46, primaryHex, 0.46);
  }

  // Sleek metallic-gold STUDENT / TEACHER badge below portrait
  const badgeW = 164;
  const badgeH = 38;
  const badgeX = px + (pw - badgeW) / 2;
  const badgeY = py + ph + mat + 22;
  const goldGrad = fctx.createLinearGradient(badgeX, badgeY, badgeX, badgeY + badgeH);
  goldGrad.addColorStop(0, '#F0C75E');
  goldGrad.addColorStop(0.5, '#DDA12D');
  goldGrad.addColorStop(1, '#BC7F16');
  fctx.save();
  fctx.shadowColor = 'rgba(11, 37, 69, 0.12)';
  fctx.shadowBlur = 6;
  fctx.shadowOffsetY = 2;
  drawRoundedRect(fctx, badgeX, badgeY, badgeW, badgeH, 19);
  fctx.fillStyle = goldGrad;
  fctx.fill();
  fctx.restore();
  drawRoundedRect(fctx, badgeX, badgeY, badgeW, badgeH, 19);
  fctx.strokeStyle = 'rgba(11, 37, 69, 0.22)';
  fctx.lineWidth = 1;
  fctx.stroke();
  fctx.fillStyle = primaryDarkHex;
  fctx.font = '800 15px system-ui, sans-serif';
  fillSpacedText(fctx, isStudent ? 'STUDENT' : 'TEACHER', badgeX + badgeW / 2, badgeY + 24.5, 2.2, 'center');

  // Right column: high-contrast typography & sleek FIN / FAN strips
  const rx = 312;
  const rw = CANVAS_W - rx - 36;

  // FULL NAME
  fctx.fillStyle = '#64748B';
  fctx.font = '700 13px system-ui, sans-serif';
  fillSpacedText(fctx, 'FULL NAME', rx, 186, 1.8, 'left');

  const nameDisplay = fullName.trim() || '—';
  fitFontSize(
    fctx,
    nameDisplay,
    rw,
    33,
    24,
    (sz) => `800 ${sz}px system-ui, -apple-system, sans-serif`,
  );
  fctx.fillStyle = '#0F172A';
  fctx.fillText(nameDisplay, rx, 224);

  // Fine horizontal divider under full name
  fctx.fillStyle = 'rgba(15, 23, 42, 0.08)';
  fctx.fillRect(rx, 240, rw, 1.5);

  // 2-column grid: CLASS / STREAM (or ROLE) & GENDER / AGE
  const col2X = rx + 420;
  fctx.fillStyle = '#64748B';
  fctx.font = '700 12.5px system-ui, sans-serif';
  fillSpacedText(fctx, isStudent ? 'CLASS / STREAM' : 'ROLE', rx, 270, 1.6, 'left');
  fillSpacedText(fctx, 'GENDER / AGE', col2X, 270, 1.6, 'left');

  const roleOrClass = isStudent
    ? `Grade ${st!.grade}${st!.section} • ${st!.stream}`
    : tc!.assignedRole || 'Faculty';
  fitFontSize(
    fctx,
    roleOrClass,
    400,
    22,
    17,
    (sz) => `700 ${sz}px system-ui, -apple-system, sans-serif`,
  );
  fctx.fillStyle = primaryHex;
  fctx.fillText(roleOrClass, rx, 302);

  const age = dob ? computeAgeFromDob(dob) : null;
  fctx.font = '700 22px system-ui, -apple-system, sans-serif';
  fctx.fillStyle = '#0F172A';
  fctx.fillText(`${gender}${age !== null ? ` / ${age} yrs` : ''}`, col2X, 302);

  // Sleek borderless-feel tinted strips for FIN and FAN (no digit-count hints)
  const drawIdentityStrip = (yTop: number, label: string, formattedValue: string) => {
    const h = 72;
    drawRoundedRect(fctx, rx, yTop, rw, h, 9);
    fctx.fillStyle = '#F1F5F9';
    fctx.fill();

    // Subtle bottom hairline to lift gently off card body
    fctx.fillStyle = 'rgba(15, 23, 42, 0.06)';
    fctx.fillRect(rx + 6, yTop + h - 1, rw - 10, 1);

    // Crisp left accent bar (clipped cleanly inside rounded left edge)
    fctx.save();
    drawRoundedRect(fctx, rx, yTop, rw, h, 9);
    fctx.clip();
    fctx.fillStyle = stripAccentHex;
    fctx.fillRect(rx, yTop, 5, h);
    fctx.restore();

    // Micro-uppercase spaced label
    fctx.fillStyle = '#475569';
    fctx.font = '700 11.5px system-ui, sans-serif';
    fillSpacedText(fctx, label, rx + 22, yTop + 22, 2.2, 'left');

    // Bold tabular monospace digits
    fctx.fillStyle = '#0F172A';
    fctx.font = 'bold 26px ui-monospace, SFMono-Regular, Menlo, monospace';
    fillSpacedText(fctx, formattedValue, rx + rw / 2 + 8, yTop + 53, 1.5, 'center');
  };

  drawIdentityStrip(338, 'FIN', groupDigits(isStudent ? st!.fin : tc!.fin, 4, 12));
  drawIdentityStrip(426, 'FAN', groupDigits(isStudent ? st!.fan : tc!.fan, 4, 16));

  // Bottom dark footer band: omit ACTIVE status badge so active cards stay uncluttered;
  // render exception badge ONLY when Transferred / Revoked / Withdrawn / Expired.
  const ftrTop = 536;
  const ftrGrad = fctx.createLinearGradient(0, ftrTop, 0, CANVAS_H);
  ftrGrad.addColorStop(0, primaryLightHex);
  ftrGrad.addColorStop(1, primaryDarkHex);
  fctx.fillStyle = ftrGrad;
  fctx.fillRect(0, ftrTop, CANVAS_W, CANVAS_H - ftrTop);

  // Matching top double hairline
  fctx.fillStyle = goldHex;
  fctx.fillRect(0, ftrTop - 4, CANVAS_W, 4);
  fctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
  fctx.fillRect(0, ftrTop, CANVAS_W, 1.5);

  const statusText =
    cardStatus === 'Revoked'
      ? 'REVOKED'
      : regStatus === 'Transferred'
        ? 'TRANSFERRED'
        : regStatus === 'Withdrawn'
          ? 'WITHDRAWN'
          : cardStatus === 'Expired'
            ? 'EXPIRED'
            : 'ACTIVE';
  const showExceptionBadge = statusText !== 'ACTIVE';

  const issuedX = showExceptionBadge ? 38 : 60;
  const validX = showExceptionBadge ? 376 : 552;

  fctx.fillStyle = 'rgba(226, 232, 240, 0.8)';
  fctx.font = '700 11.5px system-ui, sans-serif';
  fillSpacedText(fctx, 'ISSUED', issuedX, 563, 1.8, 'left');
  fillSpacedText(fctx, 'VALID UNTIL', validX, 563, 1.8, 'left');
  if (showExceptionBadge) {
    fillSpacedText(fctx, 'STATUS', 754, 563, 1.8, 'left');
  }

  // Baseline-aligned two-line E.C. / G.C. dates
  fctx.fillStyle = '#FFFFFF';
  fctx.font = 'bold 18px ui-monospace, SFMono-Regular, Menlo, monospace';
  fctx.fillText(formatDateByMode(issuedIso, 'ec'), issuedX, 591);
  fctx.fillText(formatDateByMode(validIso, 'ec'), validX, 591);

  fctx.fillStyle = 'rgba(226, 232, 240, 0.82)';
  fctx.font = '600 15px ui-monospace, SFMono-Regular, Menlo, monospace';
  fctx.fillText(formatDateByMode(issuedIso, 'gc'), issuedX, 616);
  fctx.fillText(formatDateByMode(validIso, 'gc'), validX, 616);

  if (showExceptionBadge) {
    const statusTheme =
      statusText === 'TRANSFERRED'
        ? {bg: 'rgba(245, 158, 11, 0.22)', edge: '#FBBF24', fg: '#FDE68A', glow: 'rgba(251, 191, 36, 0.52)'}
        : {bg: 'rgba(239, 68, 68, 0.24)', edge: '#F87171', fg: '#FECACA', glow: 'rgba(248, 113, 113, 0.55)'};

    const stX = 750;
    const stY = 576;
    const stW = 224;
    const stH = 42;
    fctx.save();
    fctx.shadowColor = statusTheme.glow;
    fctx.shadowBlur = 12;
    drawRoundedRect(fctx, stX, stY, stW, stH, 21);
    fctx.fillStyle = statusTheme.bg;
    fctx.fill();
    fctx.strokeStyle = statusTheme.edge;
    fctx.lineWidth = 1.8;
    fctx.stroke();
    fctx.restore();

    fctx.fillStyle = statusTheme.fg;
    fctx.font = '800 17px system-ui, sans-serif';
    fillSpacedText(fctx, statusText, stX + stW / 2, stY + 27, 2.0, 'center');
  }

  // ---------------- BACK FACE ----------------
  const bCanvas = document.createElement('canvas');
  bCanvas.width = CANVAS_W;
  bCanvas.height = CANVAS_H;
  const bctx = bCanvas.getContext('2d')!;

  const backGrad = bctx.createLinearGradient(0, 74, CANVAS_W, 548);
  backGrad.addColorStop(0, '#FFFFFF');
  backGrad.addColorStop(1, '#F8FAFC');
  bctx.fillStyle = backGrad;
  bctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
  drawGuilloche(bctx, primaryHex, true);

  // Back header band with matching #D99B26 gold bottom hairline
  const bHdrGrad = bctx.createLinearGradient(0, 0, 0, 72);
  bHdrGrad.addColorStop(0, primaryLightHex);
  bHdrGrad.addColorStop(1, primaryDarkHex);
  bctx.fillStyle = bHdrGrad;
  bctx.fillRect(0, 0, CANVAS_W, 72);
  bctx.fillStyle = goldHex;
  bctx.fillRect(0, 72, CANVAS_W, 4);
  bctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
  bctx.fillRect(0, 76, CANVAS_W, 1.5);

  bctx.fillStyle = '#FFFFFF';
  bctx.font = '700 19px system-ui, -apple-system, sans-serif';
  fillSpacedText(bctx, 'OFFICIAL VERIFICATION • KORE WOREDA, WEST ARSI', CANVAS_W / 2, 44, 1.6, 'center');

  // Left column: crisp rounded white QR frame with generous quiet zone (NO tiny URL caption)
  const qrCardX = 34;
  const qrCardY = 104;
  const qrCardS = 260;
  bctx.save();
  bctx.shadowColor = 'rgba(11, 37, 69, 0.08)';
  bctx.shadowBlur = 12;
  bctx.shadowOffsetY = 3;
  drawRoundedRect(bctx, qrCardX, qrCardY, qrCardS, qrCardS, 14);
  bctx.fillStyle = '#FFFFFF';
  bctx.fill();
  bctx.restore();
  drawRoundedRect(bctx, qrCardX, qrCardY, qrCardS, qrCardS, 14);
  bctx.strokeStyle = '#CBD5E1';
  bctx.lineWidth = 1.5;
  bctx.stroke();

  if (qrImg) {
    // Low-density QR with built-in margin=4 quiet zone inside generous white frame
    bctx.drawImage(qrImg, qrCardX + 10, qrCardY + 10, qrCardS - 20, qrCardS - 20);
  }

  // Crisp monospace ID and clean "Scan to verify" label directly underneath
  const qrMidX = qrCardX + qrCardS / 2;
  bctx.fillStyle = primaryHex;
  bctx.font = 'bold 19px ui-monospace, SFMono-Regular, Menlo, monospace';
  bctx.textAlign = 'center';
  bctx.fillText(id, qrMidX, 398);
  bctx.fillStyle = '#64748B';
  bctx.font = '600 13px system-ui, sans-serif';
  fillSpacedText(bctx, 'SCAN TO VERIFY', qrMidX, 422, 1.4, 'center');
  bctx.textAlign = 'left';

  // Right column: crisp hairline-divided info stack
  const brx = 328;
  const brw = CANVAS_W - brx - 36;
  let by = 112;

  const drawHairline = (yLine: number) => {
    bctx.fillStyle = '#E2E8F0';
    bctx.fillRect(brx, yLine, brw, 1.2);
  };

  // Block 1: Mother's Name or Teacher Assigned Subjects & Sections
  bctx.fillStyle = '#64748B';
  bctx.font = '700 12px system-ui, sans-serif';
  fillSpacedText(
    bctx,
    isStudent ? "MOTHER'S FULL NAME" : 'ASSIGNED SUBJECTS & SECTIONS',
    brx,
    by,
    1.6,
    'left',
  );
  by += 25;
  bctx.fillStyle = '#0F172A';
  if (isStudent) {
    const motherVal = (st!.motherName || '—').trim();
    fitFontSize(bctx, motherVal, brw, 20, 15, (sz) => `700 ${sz}px system-ui, sans-serif`);
    bctx.fillText(motherVal, brx, by);
  } else {
    const subjectLabel =
      tc!.subjectSectionPairs && tc!.subjectSectionPairs.length > 0
        ? tc!.subjectSectionPairs
            .map((pair) => {
              const [subId, fldId] = pair.split('::');
              const code = snapshot.subjects.find((s) => s.id === subId)?.code || subId;
              return `${code} (${fldId})`;
            })
            .join(', ')
        : tc!.subjects
            .map((sid) => snapshot.subjects.find((s) => s.id === sid)?.code || sid)
            .join(', ') || 'Assigned Faculty';
    fitFontSize(bctx, subjectLabel, brw, 18, 13.5, (sz) => `700 ${sz}px system-ui, sans-serif`);
    bctx.fillText(subjectLabel.slice(0, 56), brx, by);
  }
  by += 14;
  drawHairline(by);
  by += 22;

  // Block 2: Structured Residential Address with aligned micro-keys
  bctx.fillStyle = '#64748B';
  bctx.font = '700 12px system-ui, sans-serif';
  fillSpacedText(bctx, 'RESIDENTIAL ADDRESS', brx, by, 1.6, 'left');
  by += 20;

  const rawParts = isStudent ? st!.addressParts : tc!.addressParts;
  const sanitized: Record<'region' | 'zone' | 'woreda' | 'town' | 'kebele', string> = {
    region: (rawParts?.region || '').trim(),
    zone: (rawParts?.zone || '').trim(),
    woreda: (rawParts?.woreda || '').trim(),
    town: (rawParts?.town || '').trim(),
    kebele: (rawParts?.kebele || '').trim(),
  };
  if (sanitized.region && /\b(kebele|ganda|qebele)\b/i.test(sanitized.region)) {
    if (!sanitized.kebele) sanitized.kebele = sanitized.region;
    sanitized.region = '';
  }
  if (sanitized.region && /\b(woreda|aanaa)\b/i.test(sanitized.region)) {
    if (!sanitized.woreda) sanitized.woreda = sanitized.region;
    sanitized.region = '';
  }
  if (sanitized.region && /\b(zone|godina)\b/i.test(sanitized.region)) {
    if (!sanitized.zone) sanitized.zone = sanitized.region;
    sanitized.region = '';
  }
  const addrRows: Array<[string, string]> = [];
  if (sanitized.region) addrRows.push(['REGION', sanitized.region]);
  if (sanitized.zone) addrRows.push(['ZONE', sanitized.zone]);
  if (sanitized.woreda) addrRows.push(['WOREDA', sanitized.woreda]);
  if (sanitized.town) addrRows.push(['TOWN', sanitized.town]);
  if (sanitized.kebele) addrRows.push(['KEBELE', sanitized.kebele]);

  if (addrRows.length === 0) {
    const fallbackAddr = (isStudent ? st!.address : tc!.address)?.trim();
    bctx.fillStyle = '#0F172A';
    bctx.font = '600 15px system-ui, sans-serif';
    bctx.fillText(
      (fallbackAddr || 'Oromia, West Arsi Zone, Kore Woreda').slice(0, 52),
      brx,
      by,
    );
    by += 22;
  } else {
    addrRows.slice(0, 5).forEach(([label, val]) => {
      bctx.fillStyle = '#64748B';
      bctx.font = '700 11px system-ui, sans-serif';
      fillSpacedText(bctx, label, brx, by, 1.3, 'left');
      bctx.fillStyle = '#0F172A';
      bctx.font = '600 14.5px system-ui, sans-serif';
      bctx.fillText(val.slice(0, 42), brx + 92, by);
      by += 19;
    });
  }
  by = Math.max(by + 4, 286);
  drawHairline(by);
  by += 22;

  // Block 3: Emergency Contact
  bctx.fillStyle = '#64748B';
  bctx.font = '700 12px system-ui, sans-serif';
  fillSpacedText(bctx, 'EMERGENCY CONTACT', brx, by, 1.6, 'left');
  by += 23;
  const emergencyText = isStudent
    ? `${st!.emergencyContactName || st!.guardianName || 'Emergency Contact'} • ${st!.emergencyContactNumber || st!.emergencyPhone || st!.phone || '—'}`
    : `${tc!.emergencyContactName ? `${tc!.emergencyContactName} • ` : ''}${tc!.emergencyContactNumber || tc!.emergencyPhone || tc!.phone || '—'}`;
  fitFontSize(bctx, emergencyText, brw, 17, 13.5, (sz) => `700 ${sz}px system-ui, sans-serif`);
  bctx.fillStyle = '#0F172A';
  bctx.fillText(emergencyText, brx, by);

  // Aspect-preserving image containment helper
  const drawContained = (
    img: HTMLImageElement,
    bx: number,
    bTop: number,
    bw: number,
    bh: number,
    scaleBoost = 1,
  ) => {
    const iw = img.naturalWidth || bw;
    const ih = img.naturalHeight || bh;
    const ratio = Math.min(bw / iw, bh / ih) * scaleBoost;
    const dw = Math.min(bw, iw * ratio);
    const dh = Math.min(bh, ih * ratio);
    bctx.drawImage(img, bx + (bw - dw) / 2, bTop + (bh - dh) / 2, dw, dh);
  };

  // Lower Official Seal & Signature Endorsement Band (frameless over guilloche)
  const authX = brx;
  const authY = 364;
  const authW = brw;
  const authH = 162;

  // Whisper-light translucent tint blending onto the engraved guilloche security lines
  bctx.fillStyle = 'rgba(255, 255, 255, 0.50)';
  bctx.fillRect(authX, authY, authW, authH);

  // Delicate #D99B26 gold top & bottom hairlines (zero gray outer box or center divider)
  bctx.fillStyle = 'rgba(217, 155, 38, 0.72)';
  bctx.fillRect(authX, authY, authW, 1.2);
  bctx.fillRect(authX, authY + authH - 1.2, authW, 1.2);

  // Tiny 2.5mm (~29.5px @ 300 DPI) #D99B26 gold L-shaped corner ticks
  const tickLen = 29;
  const tickDrop = 18;
  bctx.save();
  bctx.strokeStyle = goldHex;
  bctx.lineWidth = 2.0;
  bctx.beginPath();
  // Top-left
  bctx.moveTo(authX, authY + tickDrop);
  bctx.lineTo(authX, authY);
  bctx.lineTo(authX + tickLen, authY);
  // Top-right
  bctx.moveTo(authX + authW - tickLen, authY);
  bctx.lineTo(authX + authW, authY);
  bctx.lineTo(authX + authW, authY + tickDrop);
  // Bottom-left
  bctx.moveTo(authX, authY + authH - tickDrop);
  bctx.lineTo(authX, authY + authH);
  bctx.lineTo(authX + tickLen, authY + authH);
  // Bottom-right
  bctx.moveTo(authX + authW - tickLen, authY + authH);
  bctx.lineTo(authX + authW, authY + authH);
  bctx.lineTo(authX + authW, authY + authH - tickDrop);
  bctx.stroke();
  bctx.restore();

  // Left: Engraved Concentric Double-Ring Security Rosette + Wet-Ink circular schoolStamp
  const showDirStamp = Boolean(settings.media.includeDirectorStampOnCardBack && dirStampImg);
  const sealCx = showDirStamp ? authX + 94 : authX + 132;
  const sealCy = authY + 72;

  bctx.save();
  // Outer rosette security ring (#D99B26 @ 0.15 opacity)
  bctx.strokeStyle = goldHex;
  bctx.globalAlpha = 0.15;
  bctx.lineWidth = 1.1;
  bctx.beginPath();
  for (let a = 0; a <= Math.PI * 2 + 0.04; a += 0.04) {
    const rr = 58 + Math.sin(a * 24) * 2.2;
    const rxPt = sealCx + Math.cos(a) * rr;
    const ryPt = sealCy + Math.sin(a) * rr;
    if (a === 0) bctx.moveTo(rxPt, ryPt);
    else bctx.lineTo(rxPt, ryPt);
  }
  bctx.stroke();

  // Inner concentric engraved ring (theme ink @ 0.14 opacity)
  bctx.strokeStyle = primaryHex;
  bctx.globalAlpha = 0.14;
  bctx.lineWidth = 1.1;
  bctx.beginPath();
  bctx.arc(sealCx, sealCy, 48, 0, Math.PI * 2);
  bctx.stroke();

  bctx.strokeStyle = goldHex;
  bctx.globalAlpha = 0.14;
  bctx.lineWidth = 0.85;
  bctx.beginPath();
  bctx.arc(sealCx, sealCy, 42, 0, Math.PI * 2);
  bctx.stroke();
  bctx.restore();

  // Subtle OFFICIAL SEAL micro-lettering seated neatly beneath the concentric ring
  bctx.save();
  bctx.fillStyle = primaryHex;
  bctx.globalAlpha = 0.68;
  bctx.font = '700 9.5px system-ui, -apple-system, sans-serif';
  fillSpacedText(bctx, 'OFFICIAL SEAL', sealCx, authY + 146, 2.2, 'center');
  bctx.restore();

  if (schoolStampImg) {
    const stT = settings.media.schoolStampTransform || DEFAULT_SCHOOL_STAMP_TRANSFORM;
    const stampSpan = showDirStamp ? 96 : 112;
    bctx.save();
    bctx.globalAlpha = Math.max(0.64, Math.min(0.84, stT.opacity * 0.92));
    bctx.globalCompositeOperation = 'multiply';
    bctx.filter = 'contrast(1.18)';
    bctx.translate(sealCx, sealCy);
    bctx.rotate(((-8 + (stT.rotationDeg + 12) * 0.2) * Math.PI) / 180);
    drawContained(schoolStampImg, -stampSpan / 2, -stampSpan / 2, stampSpan, stampSpan, 1.0);
    bctx.restore();
  } else {
    drawVectorOfficialSeal(bctx, sealCx, sealCy, showDirStamp ? 42 : 48, primaryHex, 0.52);
  }

  // Optional Director Stamp layered neatly adjacent inside the seal zone (no box border)
  if (showDirStamp && dirStampImg) {
    const dt = settings.media.directorStampTransform;
    bctx.save();
    bctx.globalAlpha = dt ? Math.max(0.66, Math.min(0.88, dt.opacity)) : 0.84;
    bctx.globalCompositeOperation = 'multiply';
    bctx.filter = 'contrast(1.15)';
    drawContained(dirStampImg, authX + 150, authY + 26, 126, 92, 0.96);
    bctx.restore();
  }

  // Right: Open tapered gold-slate signature baseline + floating continuous dark-ink signature
  const sigLeft = showDirStamp ? authX + 292 : authX + 268;
  const sigRight = authX + authW - 18;
  const sigW = sigRight - sigLeft;
  const sigMidX = sigLeft + sigW / 2;
  const baseLineY = authY + 114;

  // Tapered 0.4pt (~1.6px) gold-slate hairline rule
  const lineGrad = bctx.createLinearGradient(sigLeft, baseLineY, sigRight, baseLineY);
  lineGrad.addColorStop(0, 'rgba(217, 155, 38, 0.12)');
  lineGrad.addColorStop(0.18, 'rgba(100, 116, 139, 0.72)');
  lineGrad.addColorStop(0.5, 'rgba(71, 85, 105, 0.85)');
  lineGrad.addColorStop(0.82, 'rgba(100, 116, 139, 0.72)');
  lineGrad.addColorStop(1, 'rgba(217, 155, 38, 0.12)');
  bctx.fillStyle = lineGrad;
  bctx.fillRect(sigLeft, baseLineY, sigW, 1.5);

  if (dirSigImg) {
    bctx.save();
    bctx.globalCompositeOperation = 'multiply';
    bctx.filter = 'contrast(1.32) brightness(0.86)';
    // Positioned above and slightly crossing the baseline for an authentic hand-signed look
    drawContained(dirSigImg, sigLeft + 12, authY + 14, sigW - 24, 108, 1.0);
    bctx.restore();
  } else {
    bctx.save();
    bctx.strokeStyle = primaryHex;
    bctx.globalAlpha = 0.28;
    bctx.lineWidth = 2.2;
    bctx.lineCap = 'round';
    bctx.lineJoin = 'round';
    bctx.beginPath();
    bctx.moveTo(sigLeft + sigW * 0.14, baseLineY - 12);
    bctx.bezierCurveTo(
      sigLeft + sigW * 0.26,
      baseLineY - 46,
      sigLeft + sigW * 0.34,
      baseLineY - 4,
      sigLeft + sigW * 0.48,
      baseLineY - 26,
    );
    bctx.bezierCurveTo(
      sigLeft + sigW * 0.58,
      baseLineY - 42,
      sigLeft + sigW * 0.68,
      baseLineY - 10,
      sigLeft + sigW * 0.86,
      baseLineY - 18,
    );
    bctx.stroke();
    bctx.restore();
  }

  // Auto-populated "[Director Full Name] — [Role / Job Title]" centered beneath baseline in theme ink
  const signatory = resolveDirectorSignatory(snapshot);
  bctx.fillStyle = primaryHex;
  const capSize = fitFontSize(
    bctx,
    signatory.caption,
    sigW - 8,
    12.5,
    9.5,
    (sz) => `700 ${sz}px system-ui, -apple-system, sans-serif`,
  );
  bctx.font = `700 ${capSize}px system-ui, -apple-system, sans-serif`;
  fillSpacedText(bctx, signatory.caption, sigMidX, authY + 139, 0.65, 'center');

  // Bottom dark band: clean two-line Return Notice replacing MRZ bar
  const footerTop = 548;
  const backFtrGrad = bctx.createLinearGradient(0, footerTop, 0, CANVAS_H);
  backFtrGrad.addColorStop(0, primaryLightHex);
  backFtrGrad.addColorStop(1, primaryDarkHex);
  bctx.fillStyle = backFtrGrad;
  bctx.fillRect(0, footerTop, CANVAS_W, CANVAS_H - footerTop);
  bctx.fillStyle = goldHex;
  bctx.fillRect(0, footerTop - 3, CANVAS_W, 3);
  bctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
  bctx.fillRect(0, footerTop, CANVAS_W, 1.2);

  const returnLine1 = `If found, please return this card to ${settings.schoolName?.trim() || 'Biftu Bari Secondary School'}`;
  const phoneSuffix = settings.schoolPhone?.trim() ? ` • Tel: ${settings.schoolPhone.trim()}` : '';
  const returnLine2 = `Kore Woreda, West Arsi Zone, Oromia${phoneSuffix}`;

  bctx.textAlign = 'center';
  bctx.fillStyle = '#FFFFFF';
  fitFontSize(
    bctx,
    returnLine1,
    CANVAS_W - 88,
    19,
    14,
    (sz) => `700 ${sz}px system-ui, -apple-system, sans-serif`,
  );
  bctx.fillText(returnLine1, CANVAS_W / 2, 584);

  bctx.fillStyle = 'rgba(226, 232, 240, 0.9)';
  fitFontSize(
    bctx,
    returnLine2,
    CANVAS_W - 88,
    16,
    12.5,
    (sz) => `500 ${sz}px system-ui, -apple-system, sans-serif`,
  );
  bctx.fillText(returnLine2, CANVAS_W / 2, 615);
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

  // Title header — full A4 portrait (210mm × 297mm / 595.28 × 841.89 pt), safely centered with maxWidth
  const sheetTitle = `${(snapshot.settings.schoolName || 'Biftu Bari Secondary School').trim()} — ISO/IEC 7810 ID-1 Print Sheet`;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(11, 37, 69);
  doc.text(sheetTitle, 105, 22, {align: 'center', maxWidth: 184});
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(100, 116, 139);
  doc.text('Print at 100% / Actual Size (Do not scale to fit). Cut along dashed lines.', 105, 29, {
    align: 'center',
    maxWidth: 184,
  });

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

  // Bottom 50.0mm Scale Ruler with 1mm / 5mm / 10mm ticks and labels
  const ry = 262;
  const rx = 80;
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.35);
  doc.line(rx, ry, rx + 50, ry);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.5);
  doc.setTextColor(51, 65, 85);
  for (let mm = 0; mm <= 50; mm += 1) {
    const isMajor = mm % 10 === 0;
    const isMid = mm % 5 === 0;
    const h = isMajor ? 4.4 : isMid ? 2.8 : 1.4;
    doc.setLineWidth(isMajor ? 0.35 : 0.2);
    doc.line(rx + mm, ry, rx + mm, ry - h);
    if (isMajor) {
      doc.text(`${mm}${mm === 50 ? ' mm' : ''}`, rx + mm, ry - 5.6, {align: 'center'});
    }
  }
  doc.setFontSize(7.5);
  doc.setTextColor(71, 85, 105);
  doc.text('50.0mm Verification Ruler (check with physical ruler after printing)', 105, ry + 5.5, {
    align: 'center',
    maxWidth: 184,
  });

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
    ['Emergency Contact Name', student.emergencyContactName || student.guardianName || '—'],
    ['Emergency Contact Number', student.emergencyContactNumber || student.emergencyPhone || '—'],
    ['Student Phone', student.phone || '—'],
    ['Registration Status', student.registrationStatus],
    ['Card Status', student.cardStatus],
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

/**
 * Renders a strictly zero-PII official Student ISO/IEC 7810 ID-1 card (85.60mm x 53.98mm)
 * for the read-only Student Self-Tracking "My ID" tab.
 * Uses the exact same visual header, portrait mat, overlapping schoolStamp, metallic badge,
 * back-side scannable QR code, rosette seal, solid-ink directorSignature, and return notice,
 * while strictly omitting FIN, FAN, phone, address, mother's name, emergency contacts,
 * oebStuCode, and credentials.
 */
export async function renderSanitizedStudentIsoIdFaces(
  data: import('../types/school').StudentTrackData,
): Promise<{front: string; back: string; filename: string}> {
  const {SCHOOL_CREST_URL} = await import('../data/defaults');
  const {resolvePublicSiteOrigin} = await import('./campusPhoto');

  const primaryHex = '#0B2545';
  const primaryLightHex = '#103561';
  const primaryDarkHex = '#071B33';
  const goldHex = '#D99B26';

  const id = (data.id || '').trim();
  const fullName = (data.fullName || '').trim() || 'Student';
  const schoolName = (data.schoolName || '').trim() || 'Biftu Bari Secondary School';
  const photoSrc = data.identityPhotoStamped || data.identityPhotoRaw || '';
  const logoSrc = data.schoolLogo || SCHOOL_CREST_URL;

  const issuedIso = data.cardIssuedAt || new Date().toISOString().slice(0, 10);
  const validFallback = new Date(issuedIso);
  validFallback.setFullYear(validFallback.getFullYear() + 1);
  const validIso = data.cardValidUntil || validFallback.toISOString().slice(0, 10);

  const [logoImg, photoImg, schoolStampImg, dirStampImg, dirSigImg] = await Promise.all([
    loadImg(logoSrc),
    loadImg(photoSrc),
    loadImg(data.schoolStamp),
    loadImg(data.directorStamp),
    loadImg(data.directorSignature),
  ]);

  const regStatus =
    data.registrationStatus === 'Transferred' ||
    data.registrationStatus === 'Withdrawn' ||
    data.registrationStatus === 'Graduated'
      ? data.registrationStatus
      : 'Active';
  const cardStatus =
    data.cardStatus === 'Revoked' || data.cardStatus === 'Expired'
      ? data.cardStatus
      : 'Active';

  const verifyPayload = {
    v: 1,
    id,
    name: fullName,
    role: 'Student' as const,
    detail: `Grade ${data.grade}${data.section} • ${data.stream}`,
    year: data.academicYear,
    reg: regStatus,
    card: cardStatus,
    school: schoolName,
    iat: Date.now(),
    ver: data.cardVersion || 1,
  };
  const encodedBytes = new TextEncoder().encode(JSON.stringify(verifyPayload));
  let bin = '';
  encodedBytes.forEach((b) => {
    bin += String.fromCharCode(b);
  });
  const token = btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const baseOrigin = resolvePublicSiteOrigin().replace(/\/+$/, '');
  const verifyUrl = `${baseOrigin}/?verify=1&id=${encodeURIComponent(id)}&t=${encodeURIComponent(token)}`;

  const qrDataUrl = await QRCode.toDataURL(verifyUrl, {
    width: 400,
    margin: 4,
    errorCorrectionLevel: 'L',
    color: {dark: '#0B172A', light: '#FFFFFF'},
  });
  const qrImg = await loadImg(qrDataUrl);

  // ---------------- FRONT FACE ----------------
  const fCanvas = document.createElement('canvas');
  fCanvas.width = CANVAS_W;
  fCanvas.height = CANVAS_H;
  const fctx = fCanvas.getContext('2d')!;

  const bodyGrad = fctx.createLinearGradient(0, 128, CANVAS_W, 538);
  bodyGrad.addColorStop(0, '#FAFCFF');
  bodyGrad.addColorStop(0.55, '#F5F8FD');
  bodyGrad.addColorStop(1, '#EEF3FA');
  fctx.fillStyle = bodyGrad;
  fctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
  drawGuilloche(fctx, primaryHex, false);

  if (logoImg) {
    fctx.save();
    fctx.globalAlpha = 0.05;
    fctx.drawImage(logoImg, CANVAS_W / 2 - 165, 333 - 165, 330, 330);
    fctx.restore();
  }

  const hdrGrad = fctx.createLinearGradient(0, 0, 0, 128);
  hdrGrad.addColorStop(0, primaryLightHex);
  hdrGrad.addColorStop(1, primaryDarkHex);
  fctx.fillStyle = hdrGrad;
  fctx.fillRect(0, 0, CANVAS_W, 126);
  fctx.fillStyle = goldHex;
  fctx.fillRect(0, 126, CANVAS_W, 4);
  fctx.fillStyle = 'rgba(255, 255, 255, 0.52)';
  fctx.fillRect(0, 130, CANVAS_W, 2);

  // Circular schoolLogo medallion
  const logoCx = 74;
  const logoCy = 63;
  const logoR = 40;
  fctx.save();
  fctx.beginPath();
  fctx.arc(logoCx, logoCy, logoR + 3, 0, Math.PI * 2);
  fctx.fillStyle = 'rgba(217, 155, 38, 0.45)';
  fctx.fill();
  fctx.beginPath();
  fctx.arc(logoCx, logoCy, logoR, 0, Math.PI * 2);
  fctx.fillStyle = '#FFFFFF';
  fctx.fill();
  if (logoImg) {
    fctx.clip();
    fctx.drawImage(logoImg, logoCx - logoR, logoCy - logoR, logoR * 2, logoR * 2);
  }
  fctx.restore();

  fctx.fillStyle = '#FFFFFF';
  fctx.font = '800 28px system-ui, -apple-system, sans-serif';
  fillSpacedText(fctx, schoolName.toUpperCase().slice(0, 28), 132, 57, 0.85, 'left');
  fctx.fillStyle = 'rgba(226, 232, 240, 0.94)';
  fctx.font = 'italic 500 20px Georgia, "Times New Roman", serif';
  fctx.fillText('M.B. Sad. 2ffaa Biiftuu Barii', 132, 89);

  // ENR ID pill
  const pillW = 224;
  const pillH = 44;
  const pillX = CANVAS_W - pillW - 32;
  const pillY = 41;
  drawRoundedRect(fctx, pillX, pillY, pillW, pillH, 22);
  fctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
  fctx.fill();
  fctx.strokeStyle = goldHex;
  fctx.lineWidth = 1.6;
  fctx.stroke();
  fctx.fillStyle = '#FFFFFF';
  fctx.font = 'bold 19px ui-monospace, SFMono-Regular, Menlo, monospace';
  fctx.textAlign = 'center';
  fctx.fillText(id, pillX + pillW / 2, pillY + 29);
  fctx.textAlign = 'left';

  // Portrait mat
  const px = 44;
  const py = 168;
  const pw = 216;
  const ph = 262;
  const mat = 7;
  fctx.save();
  fctx.shadowColor = 'rgba(11, 37, 69, 0.14)';
  fctx.shadowBlur = 12;
  fctx.shadowOffsetY = 4;
  fctx.fillStyle = '#FFFFFF';
  fctx.fillRect(px - mat, py - mat, pw + mat * 2, ph + mat * 2);
  fctx.restore();
  fctx.strokeStyle = '#CBD5E1';
  fctx.lineWidth = 1.5;
  fctx.strokeRect(px - mat, py - mat, pw + mat * 2, ph + mat * 2);

  if (photoImg) {
    const iw = photoImg.naturalWidth || pw;
    const ih = photoImg.naturalHeight || ph;
    const scale = Math.max(pw / iw, ph / ih);
    const sw = pw / scale;
    const sh = ph / scale;
    const sx = (iw - sw) / 2;
    const sy = Math.max(0, (ih - sh) * 0.22);
    fctx.drawImage(photoImg, sx, sy, sw, sh, px, py, pw, ph);
  } else {
    fctx.fillStyle = '#E2E8F0';
    fctx.fillRect(px, py, pw, ph);
    fctx.fillStyle = '#64748B';
    fctx.font = 'bold 38px system-ui, sans-serif';
    fctx.textAlign = 'center';
    fctx.fillText(fullName.slice(0, 2).toUpperCase(), px + pw / 2, py + ph / 2 + 12);
    fctx.textAlign = 'left';
  }
  fctx.strokeStyle = 'rgba(15, 23, 42, 0.1)';
  fctx.lineWidth = 1;
  fctx.strokeRect(px, py, pw, ph);

  if (schoolStampImg) {
    const sSize = 94;
    fctx.save();
    fctx.globalAlpha = 0.56;
    fctx.globalCompositeOperation = 'multiply';
    fctx.translate(px + pw - 24, py + ph - 18);
    fctx.rotate((-12 * Math.PI) / 180);
    fctx.drawImage(schoolStampImg, -sSize / 2, -sSize / 2, sSize, sSize);
    fctx.restore();
  }

  // Metallic-gold STUDENT badge
  const badgeW = 164;
  const badgeH = 38;
  const badgeX = px + (pw - badgeW) / 2;
  const badgeY = py + ph + mat + 22;
  const goldGrad = fctx.createLinearGradient(badgeX, badgeY, badgeX, badgeY + badgeH);
  goldGrad.addColorStop(0, '#F0C75E');
  goldGrad.addColorStop(0.5, '#DDA12D');
  goldGrad.addColorStop(1, '#BC7F16');
  drawRoundedRect(fctx, badgeX, badgeY, badgeW, badgeH, 19);
  fctx.fillStyle = goldGrad;
  fctx.fill();
  fctx.fillStyle = primaryDarkHex;
  fctx.font = '800 15px system-ui, sans-serif';
  fillSpacedText(fctx, 'STUDENT', badgeX + badgeW / 2, badgeY + 24.5, 2.2, 'center');

  // Right column — strictly non-PII identity details
  const rx = 312;
  const rw = CANVAS_W - rx - 36;
  fctx.fillStyle = '#64748B';
  fctx.font = '700 13px system-ui, sans-serif';
  fillSpacedText(fctx, 'FULL NAME', rx, 194, 1.8, 'left');

  fitFontSize(
    fctx,
    fullName,
    rw,
    34,
    24,
    (sz) => `800 ${sz}px system-ui, -apple-system, sans-serif`,
  );
  fctx.fillStyle = '#0F172A';
  fctx.fillText(fullName, rx, 234);

  fctx.fillStyle = 'rgba(15, 23, 42, 0.08)';
  fctx.fillRect(rx, 254, rw, 1.5);

  fctx.fillStyle = '#64748B';
  fctx.font = '700 12.5px system-ui, sans-serif';
  fillSpacedText(fctx, 'GRADE / SECTION / STREAM', rx, 290, 1.6, 'left');
  const classText = `Grade ${data.grade}${data.section} • ${data.stream}`;
  fitFontSize(
    fctx,
    classText,
    rw,
    24,
    18,
    (sz) => `700 ${sz}px system-ui, -apple-system, sans-serif`,
  );
  fctx.fillStyle = primaryHex;
  fctx.fillText(classText, rx, 324);

  const infoY = 360;
  drawRoundedRect(fctx, rx, infoY, rw, 68, 10);
  fctx.fillStyle = '#F1F5F9';
  fctx.fill();
  fctx.fillStyle = primaryHex;
  fctx.fillRect(rx, infoY + 8, 5, 52);
  fctx.fillStyle = '#64748B';
  fctx.font = '700 11.5px system-ui, sans-serif';
  fillSpacedText(fctx, 'ENROLLMENT ID', rx + 22, infoY + 24, 1.8, 'left');
  fctx.fillStyle = '#0F172A';
  fctx.font = 'bold 25px ui-monospace, SFMono-Regular, Menlo, monospace';
  fctx.fillText(id, rx + 22, infoY + 54);

  const yearY = 444;
  drawRoundedRect(fctx, rx, yearY, rw, 64, 10);
  fctx.fillStyle = '#F1F5F9';
  fctx.fill();
  fctx.fillStyle = goldHex;
  fctx.fillRect(rx, yearY + 8, 5, 48);
  fctx.fillStyle = '#64748B';
  fctx.font = '700 11.5px system-ui, sans-serif';
  fillSpacedText(fctx, 'ACADEMIC YEAR', rx + 22, yearY + 22, 1.8, 'left');
  fctx.fillStyle = '#0F172A';
  fctx.font = 'bold 22px system-ui, sans-serif';
  fctx.fillText(`${data.academicYear} E.C. • ${regStatus}`, rx + 22, yearY + 49);

  // Footer band
  const ftrTop = 536;
  const ftrGrad = fctx.createLinearGradient(0, ftrTop, 0, CANVAS_H);
  ftrGrad.addColorStop(0, primaryLightHex);
  ftrGrad.addColorStop(1, primaryDarkHex);
  fctx.fillStyle = ftrGrad;
  fctx.fillRect(0, ftrTop, CANVAS_W, CANVAS_H - ftrTop);
  fctx.fillStyle = goldHex;
  fctx.fillRect(0, ftrTop - 4, CANVAS_W, 4);

  fctx.fillStyle = 'rgba(226, 232, 240, 0.8)';
  fctx.font = '700 11.5px system-ui, sans-serif';
  fillSpacedText(fctx, 'ISSUED', 60, 563, 1.8, 'left');
  fillSpacedText(fctx, 'VALID UNTIL', 420, 563, 1.8, 'left');
  fillSpacedText(fctx, 'CARD STATUS', 760, 563, 1.8, 'left');

  fctx.fillStyle = '#FFFFFF';
  fctx.font = 'bold 18px ui-monospace, SFMono-Regular, Menlo, monospace';
  fctx.fillText(formatDateByMode(issuedIso, 'ec'), 60, 591);
  fctx.fillText(formatDateByMode(validIso, 'ec'), 420, 591);
  fctx.fillStyle = cardStatus === 'Active' ? '#86EFAC' : '#FCA5A5';
  fctx.font = '800 19px system-ui, sans-serif';
  fctx.fillText(cardStatus.toUpperCase(), 760, 596);

  fctx.fillStyle = 'rgba(226, 232, 240, 0.82)';
  fctx.font = '600 15px ui-monospace, SFMono-Regular, Menlo, monospace';
  fctx.fillText(formatDateByMode(issuedIso, 'gc'), 60, 616);
  fctx.fillText(formatDateByMode(validIso, 'gc'), 420, 616);

  // ---------------- BACK FACE (Zero PII) ----------------
  const bCanvas = document.createElement('canvas');
  bCanvas.width = CANVAS_W;
  bCanvas.height = CANVAS_H;
  const bctx = bCanvas.getContext('2d')!;

  const backGrad = bctx.createLinearGradient(0, 74, CANVAS_W, 548);
  backGrad.addColorStop(0, '#FFFFFF');
  backGrad.addColorStop(1, '#F8FAFC');
  bctx.fillStyle = backGrad;
  bctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
  drawGuilloche(bctx, primaryHex, true);

  const bHdrGrad = bctx.createLinearGradient(0, 0, 0, 72);
  bHdrGrad.addColorStop(0, primaryLightHex);
  bHdrGrad.addColorStop(1, primaryDarkHex);
  bctx.fillStyle = bHdrGrad;
  bctx.fillRect(0, 0, CANVAS_W, 72);
  bctx.fillStyle = goldHex;
  bctx.fillRect(0, 72, CANVAS_W, 4);
  bctx.fillStyle = '#FFFFFF';
  bctx.font = '700 18.5px system-ui, -apple-system, sans-serif';
  fillSpacedText(
    bctx,
    `OFFICIAL VERIFICATION • ${(data.locationLine || 'KORE WOREDA, WEST ARSI').toUpperCase().slice(0, 32)}`,
    CANVAS_W / 2,
    44,
    1.5,
    'center',
  );

  // Scannable QR card
  const qrCardX = 44;
  const qrCardY = 122;
  const qrCardS = 278;
  bctx.save();
  bctx.shadowColor = 'rgba(11, 37, 69, 0.08)';
  bctx.shadowBlur = 12;
  bctx.shadowOffsetY = 3;
  drawRoundedRect(bctx, qrCardX, qrCardY, qrCardS, qrCardS, 16);
  bctx.fillStyle = '#FFFFFF';
  bctx.fill();
  bctx.restore();
  drawRoundedRect(bctx, qrCardX, qrCardY, qrCardS, qrCardS, 16);
  bctx.strokeStyle = '#CBD5E1';
  bctx.lineWidth = 1.5;
  bctx.stroke();

  if (qrImg) {
    bctx.drawImage(qrImg, qrCardX + 12, qrCardY + 12, qrCardS - 24, qrCardS - 24);
  }

  const qrMidX = qrCardX + qrCardS / 2;
  bctx.fillStyle = primaryHex;
  bctx.font = 'bold 20px ui-monospace, SFMono-Regular, Menlo, monospace';
  bctx.textAlign = 'center';
  bctx.fillText(id, qrMidX, 434);
  bctx.fillStyle = '#64748B';
  bctx.font = '700 13px system-ui, sans-serif';
  fillSpacedText(bctx, 'SCAN TO VERIFY', qrMidX, 460, 1.5, 'center');
  bctx.textAlign = 'left';

  // Right column — official verification notice + seal & signature
  const brx = 358;
  const brw = CANVAS_W - brx - 40;
  bctx.fillStyle = primaryHex;
  bctx.font = '700 14px system-ui, sans-serif';
  fillSpacedText(bctx, 'SCHOOL VERIFICATION NOTICE', brx, 152, 1.6, 'left');
  bctx.fillStyle = '#E2E8F0';
  bctx.fillRect(brx, 166, brw, 1.4);

  const lines = [
    `This official card identifies a registered student of`,
    `${schoolName}.`,
    `Scan the QR code to confirm live enrollment and`,
    `card validity with the school registry.`,
    `Private records are intentionally omitted from this copy.`,
  ];
  bctx.fillStyle = '#334155';
  bctx.font = '500 17px system-ui, -apple-system, sans-serif';
  let ty = 204;
  lines.forEach((line) => {
    bctx.fillText(line, brx, ty);
    ty += 29;
  });

  // Official seal & signature endorsement band
  const authX = brx;
  const authY = 358;
  const authW = brw;
  const authH = 158;
  bctx.fillStyle = 'rgba(255, 255, 255, 0.52)';
  bctx.fillRect(authX, authY, authW, authH);
  bctx.fillStyle = 'rgba(217, 155, 38, 0.72)';
  bctx.fillRect(authX, authY, authW, 1.2);
  bctx.fillRect(authX, authY + authH - 1.2, authW, 1.2);

  const showDirStamp = Boolean(dirStampImg);
  const sealCx = showDirStamp ? authX + 86 : authX + 118;
  const sealCy = authY + 72;
  bctx.save();
  bctx.strokeStyle = goldHex;
  bctx.globalAlpha = 0.2;
  bctx.lineWidth = 1.2;
  bctx.beginPath();
  bctx.arc(sealCx, sealCy, 48, 0, Math.PI * 2);
  bctx.stroke();
  bctx.restore();
  bctx.fillStyle = primaryHex;
  bctx.globalAlpha = 0.7;
  bctx.font = '700 9.5px system-ui, sans-serif';
  fillSpacedText(bctx, 'OFFICIAL SEAL', sealCx, authY + 142, 2.0, 'center');
  bctx.globalAlpha = 1;

  if (schoolStampImg) {
    const s = showDirStamp ? 92 : 108;
    bctx.save();
    bctx.globalAlpha = 0.76;
    bctx.globalCompositeOperation = 'multiply';
    bctx.filter = 'contrast(1.18)';
    bctx.translate(sealCx, sealCy);
    bctx.rotate((-8 * Math.PI) / 180);
    bctx.drawImage(schoolStampImg, -s / 2, -s / 2, s, s);
    bctx.restore();
  }

  if (dirStampImg) {
    bctx.save();
    bctx.globalAlpha = 0.78;
    bctx.globalCompositeOperation = 'multiply';
    bctx.drawImage(dirStampImg, authX + 144, authY + 30, 108, 80);
    bctx.restore();
  }

  const sigLeft = showDirStamp ? authX + 266 : authX + 240;
  const sigRight = authX + authW - 18;
  const sigW = sigRight - sigLeft;
  const baseLineY = authY + 112;
  bctx.fillStyle = 'rgba(71, 85, 105, 0.78)';
  bctx.fillRect(sigLeft, baseLineY, sigW, 1.5);

  if (dirSigImg) {
    bctx.save();
    bctx.globalCompositeOperation = 'multiply';
    bctx.filter = 'contrast(1.32) brightness(0.86)';
    const iw = dirSigImg.naturalWidth || sigW;
    const ih = dirSigImg.naturalHeight || 96;
    const ratio = Math.min((sigW - 18) / iw, 96 / ih);
    const dw = iw * ratio;
    const dh = ih * ratio;
    bctx.drawImage(dirSigImg, sigLeft + (sigW - dw) / 2, baseLineY - dh + 8, dw, dh);
    bctx.restore();
  }

  const caption = `${(data.directorName || 'School Director').trim()} — ${(data.directorTitle || 'Director').trim()}`;
  bctx.fillStyle = primaryHex;
  const capSize = fitFontSize(
    bctx,
    caption,
    sigW - 4,
    12,
    9,
    (sz) => `700 ${sz}px system-ui, sans-serif`,
  );
  bctx.font = `700 ${capSize}px system-ui, sans-serif`;
  fillSpacedText(bctx, caption, sigLeft + sigW / 2, authY + 138, 0.5, 'center');

  // Bottom dark return band
  const footerTop = 548;
  const backFtrGrad = bctx.createLinearGradient(0, footerTop, 0, CANVAS_H);
  backFtrGrad.addColorStop(0, primaryLightHex);
  backFtrGrad.addColorStop(1, primaryDarkHex);
  bctx.fillStyle = backFtrGrad;
  bctx.fillRect(0, footerTop, CANVAS_W, CANVAS_H - footerTop);
  bctx.fillStyle = goldHex;
  bctx.fillRect(0, footerTop - 3, CANVAS_W, 3);

  const phoneSuffix = data.schoolPhone?.trim() ? ` • Tel: ${data.schoolPhone.trim()}` : '';
  bctx.textAlign = 'center';
  bctx.fillStyle = '#FFFFFF';
  bctx.font = '700 18px system-ui, sans-serif';
  bctx.fillText(`If found, please return this card to ${schoolName}`, CANVAS_W / 2, 584);
  bctx.fillStyle = 'rgba(226, 232, 240, 0.9)';
  bctx.font = '500 15px system-ui, sans-serif';
  bctx.fillText(`${data.locationLine || 'Kore Woreda, West Arsi Zone, Oromia'}${phoneSuffix}`, CANVAS_W / 2, 614);
  bctx.textAlign = 'left';

  const safeId = id.replace(/[^A-Za-z0-9_-]+/g, '') || 'STUDENT';
  return {
    front: fCanvas.toDataURL('image/png'),
    back: bCanvas.toDataURL('image/png'),
    filename: `${safeId}-Biftu-Bari-ID.pdf`,
  };
}

/**
 * Exports exact 85.60mm x 53.98mm (ISO/IEC 7810 ID-1 / CR80) two-page PDF containing
 * both the front and back sides of the sanitized student ID card.
 */
export async function buildSanitizedStudentIsoIdPdfBlob(
  data: import('../types/school').StudentTrackData,
): Promise<{blob: Blob; filename: string}> {
  const {front, back, filename} = await renderSanitizedStudentIsoIdFaces(data);
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: [CARD_W_MM, CARD_H_MM],
  });
  doc.addImage(front, 'PNG', 0, 0, CARD_W_MM, CARD_H_MM);
  doc.addPage([CARD_W_MM, CARD_H_MM], 'landscape');
  doc.addImage(back, 'PNG', 0, 0, CARD_W_MM, CARD_H_MM);
  return {blob: doc.output('blob'), filename};
}

/**
 * Generates ONE multi-page A4 PDF containing front & back ISO/IEC 7810 ID-1 (85.60mm x 53.98mm)
 * cards for an entire section (one card pair per page) with crop marks and dashed scissor guides.
 */
export async function buildSectionBatchIdCardsPdfBlob(
  people: IdCardPersonInput[],
  snapshot: SchoolDatabaseSnapshot,
  sectionLabel: string,
  onProgress?: (done: number, total: number) => void,
): Promise<{blob: Blob; filename: string}> {
  const doc = new jsPDF({orientation: 'portrait', unit: 'mm', format: 'a4'});
  const x = (210 - CARD_W_MM) / 2;
  const frontY = 64;
  const backY = frontY + CARD_H_MM + 18;

  for (let i = 0; i < people.length; i++) {
    if (i > 0) doc.addPage('a4', 'portrait');
    const {front, back} = await renderIdCardFaces(people[i], snapshot);

    doc.setFontSize(11);
    doc.setTextColor(11, 37, 69);
    doc.text(
      `${snapshot.settings.schoolName} — ${sectionLabel} (${i + 1} / ${people.length})`,
      105,
      22,
      {align: 'center'},
    );
    doc.setFontSize(8.5);
    doc.setTextColor(100, 116, 139);
    doc.text('Print at 100% / Actual Size (Do not scale to fit). Cut along dashed lines.', 105, 28, {
      align: 'center',
    });

    const drawSide = (label: string, yTop: number, dataUrl: string) => {
      doc.setFontSize(8);
      doc.setTextColor(71, 85, 105);
      doc.text(label, x, yTop - 4);
      doc.addImage(dataUrl, 'PNG', x, yTop, CARD_W_MM, CARD_H_MM);
      doc.setDrawColor(100, 116, 139);
      doc.setLineWidth(0.25);
      doc.setLineDashPattern([1.6, 1.4], 0);
      doc.rect(x - 0.5, yTop - 0.5, CARD_W_MM + 1, CARD_H_MM + 1);
      doc.setLineDashPattern([], 0);
    };

    drawSide('FRONT SIDE (85.60mm × 53.98mm)', frontY, front);
    drawSide('BACK SIDE (85.60mm × 53.98mm)', backY, back);
    onProgress?.(i + 1, people.length);
  }

  const safeLabel = sectionLabel.replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_|_$/g, '') || 'Section';
  return {
    blob: doc.output('blob'),
    filename: `${safeLabel}_Batch_ID_Cards.pdf`,
  };
}


