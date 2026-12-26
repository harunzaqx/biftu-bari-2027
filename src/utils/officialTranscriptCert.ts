import {jsPDF} from 'jspdf';
import QRCode from 'qrcode';
import type {
  SchoolDatabaseSnapshot,
  StudentConductEntry,
  StudentRecord,
} from '../types/school';
import {computeAgeFromDob, gcToEc} from './ethiopianDate';
import {resolveDirectorSignatory} from './identity';
import {buildStudentVerificationUrl} from './qrVerify';
import {getEffectiveSchoolLogo} from './schoolLogo';

export type OfficialDocMode = 'transcript' | 'leaving' | 'both';

/** Exact 16 institutional subject rows in required official transcript order. */
export const OFFICIAL_TRANSCRIPT_SUBJECTS = [
  'Afan Oromo',
  'English',
  'Amharic',
  'Maths',
  'Physics',
  'Chemistry',
  'Biology',
  'Geography',
  'History',
  'C/Ship',
  'Economics',
  'Agriculture',
  'ICT',
  'HPE',
  'Accounting & Finance',
  'Technical Drawing',
] as const;

export type OfficialTranscriptSubjectName = (typeof OFFICIAL_TRANSCRIPT_SUBJECTS)[number];

export interface TranscriptYearColumn {
  grade: number;
  yearEc: string;
  rank: string;
  /** Keyed by canonical subject name in OFFICIAL_TRANSCRIPT_SUBJECTS. */
  scores: Record<string, {s1: string; s2: string; ave: string}>;
}

export interface OfficialDocFormState {
  mode: OfficialDocMode;
  serialNo: string; // e.g. "006055"
  leavingRefNo: string; // e.g. "MBBR / 1 / 2019"
  issueDateEc: string; // e.g. "Sene 30, 2019"
  schoolPhone: string;
  studentName: string;
  sex: string;
  age: string;
  admissionDateEc: string;
  leavingDateEc: string;
  yearsFromEc: string;
  yearsToEc: string;
  attendedGrade: string;
  completedGrade: string;
  conduct: string;
  reasonForLeaving: string;
  comments: string;
  recordOfficerName: string;
  recordOfficerDate: string;
  principalName: string;
  principalDate: string;
  years: [TranscriptYearColumn, TranscriptYearColumn, TranscriptYearColumn, TranscriptYearColumn];
}

const SUBJECT_ALIASES: Record<OfficialTranscriptSubjectName, string[]> = {
  'Afan Oromo': ['afan oromo', 'afaan oromoo', 'afaan oromo', 'oromo', 'om', 'oro'],
  English: ['english', 'eng', 'en'],
  Amharic: ['amharic', 'amh', 'am', 'afan amhara'],
  Maths: ['maths', 'mathematics', 'math', 'mat'],
  Physics: ['physics', 'phy'],
  Chemistry: ['chemistry', 'chem', 'che'],
  Biology: ['biology', 'bio'],
  Geography: ['geography', 'geo'],
  History: ['history', 'his', 'hist'],
  'C/Ship': ['c/ship', 'citizenship', 'civics', 'civic', 'cit', 'citizenship education', 'cship', 'c.ship'],
  Economics: ['economics', 'econ', 'eco'],
  Agriculture: ['agriculture', 'agri', 'agr', 'general agriculture'],
  ICT: ['ict', 'it', 'information technology', 'information communication technology', 'computer'],
  HPE: ['hpe', 'physical education', 'health and physical education', 'pe', 'sport'],
  'Accounting & Finance': ['accounting & finance', 'accounting and finance', 'accounting', 'acc', 'finance'],
  'Technical Drawing': ['technical drawing', 'td', 'tech drawing', 'drawing'],
};

function matchOfficialSubject(rawNameOrCode: string): OfficialTranscriptSubjectName | null {
  const norm = rawNameOrCode.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!norm) return null;
  for (const canonical of OFFICIAL_TRANSCRIPT_SUBJECTS) {
    if (canonical.toLowerCase() === norm) return canonical;
    const aliases = SUBJECT_ALIASES[canonical];
    if (aliases.some((a) => norm === a || norm.includes(a) && a.length >= 4)) {
      return canonical;
    }
  }
  return null;
}

export function formatTranscriptSerial(seq: number): string {
  const safe = Math.max(6055, Math.floor(Number.isFinite(seq) ? seq : 6055));
  return String(safe).padStart(6, '0');
}

export function formatLeavingRefNo(seq: number, academicYearEc: string): string {
  const safe = Math.max(1, Math.floor(Number.isFinite(seq) ? seq : 1));
  const yr = (academicYearEc || String(gcToEc(new Date()).year)).trim();
  return `MBBR / ${safe} / ${yr}`;
}

export function summarizeConductForCertificate(logs?: StudentConductEntry[]): string {
  const active = (logs || []).filter((l) => !l.deletedAt);
  if (active.length === 0) return 'Very Good';
  const warnings = active.filter((l) => l.category === 'Conduct Warning').length;
  const commendations = active.filter((l) => l.category === 'Commendation').length;
  if (warnings >= 3) return 'Needs Improvement';
  if (warnings >= 1) return commendations >= 2 ? 'Good' : 'Satisfactory';
  if (commendations >= 2) return 'Excellent';
  return 'Very Good';
}

function emptyScoresMap(): Record<string, {s1: string; s2: string; ave: string}> {
  const out: Record<string, {s1: string; s2: string; ave: string}> = {};
  for (const name of OFFICIAL_TRANSCRIPT_SUBJECTS) {
    out[name] = {s1: '', s2: '', ave: ''};
  }
  return out;
}

function formatScore(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '';
  return Number.isInteger(val) ? String(val) : val.toFixed(1).replace(/\.0$/, '');
}

function parseScoreNum(raw: string): number | null {
  const cleaned = raw.trim();
  if (!cleaned) return null;
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num < 0 || num > 100) return null;
  return num;
}

export function resolveCellAve(cell: {s1: string; s2: string; ave: string}): number | null {
  const explicitAve = parseScoreNum(cell.ave);
  if (explicitAve !== null) return explicitAve;
  const n1 = parseScoreNum(cell.s1);
  const n2 = parseScoreNum(cell.s2);
  if (n1 !== null && n2 !== null) return Number(((n1 + n2) / 2).toFixed(1));
  if (n1 !== null) return n1;
  if (n2 !== null) return n2;
  return null;
}

export function computeYearColumnTotals(col: TranscriptYearColumn): {
  s1Total: string;
  s2Total: string;
  aveTotal: string;
  s1Avg: string;
  s2Avg: string;
  aveAvg: string;
} {
  let s1Sum = 0;
  let s1Count = 0;
  let s2Sum = 0;
  let s2Count = 0;
  let aveSum = 0;
  let aveCount = 0;

  for (const name of OFFICIAL_TRANSCRIPT_SUBJECTS) {
    const cell = col.scores[name] || {s1: '', s2: '', ave: ''};
    const n1 = parseScoreNum(cell.s1);
    const n2 = parseScoreNum(cell.s2);
    const av = resolveCellAve(cell);
    if (n1 !== null) {
      s1Sum += n1;
      s1Count += 1;
    }
    if (n2 !== null) {
      s2Sum += n2;
      s2Count += 1;
    }
    if (av !== null) {
      aveSum += av;
      aveCount += 1;
    }
  }

  return {
    s1Total: s1Count > 0 ? formatScore(Number(s1Sum.toFixed(1))) : '',
    s2Total: s2Count > 0 ? formatScore(Number(s2Sum.toFixed(1))) : '',
    aveTotal: aveCount > 0 ? formatScore(Number(aveSum.toFixed(1))) : '',
    s1Avg: s1Count > 0 ? (s1Sum / s1Count).toFixed(1) : '',
    s2Avg: s2Count > 0 ? (s2Sum / s2Count).toFixed(1) : '',
    aveAvg: aveCount > 0 ? (aveSum / aveCount).toFixed(1) : '',
  };
}

export function buildInitialOfficialDocState(
  student: StudentRecord,
  snapshot: SchoolDatabaseSnapshot,
  mode: OfficialDocMode = 'both',
): OfficialDocFormState {
  const {settings} = snapshot;
  const director = resolveDirectorSignatory(snapshot);
  const currentEc = gcToEc(new Date());
  const currentAcYearNum = Number(settings.academicYear) || currentEc.year;
  const ageNum = computeAgeFromDob(student.dateOfBirth);
  const todayEcShort = `${currentEc.monthName} ${currentEc.day}, ${currentEc.year}`;

  const years: [
    TranscriptYearColumn,
    TranscriptYearColumn,
    TranscriptYearColumn,
    TranscriptYearColumn,
  ] = [
    {grade: 9, yearEc: '', rank: '', scores: emptyScoresMap()},
    {grade: 10, yearEc: '', rank: '', scores: emptyScoresMap()},
    {grade: 11, yearEc: '', rank: '', scores: emptyScoresMap()},
    {grade: 12, yearEc: '', rank: '', scores: emptyScoresMap()},
  ];

  const getColForGrade = (grade: number): TranscriptYearColumn | null => {
    const idx = Math.floor(grade) - 9;
    return idx >= 0 && idx < 4 ? years[idx] : null;
  };

  // 1. Pull external previousTranscripts
  const externalAll = [
    ...(student.previousTranscripts?.general || []),
    ...(student.previousTranscripts?.naturalScience || []),
    ...(student.previousTranscripts?.socialScience || []),
  ];
  for (const ext of externalAll) {
    const col = getColForGrade(ext.grade);
    if (!col) continue;
    if (!col.yearEc && ext.academicYearEc) col.yearEc = ext.academicYearEc;
    if (ext.subjects) {
      for (const [subKey, score] of Object.entries(ext.subjects)) {
        const matched = matchOfficialSubject(subKey);
        if (matched && Number.isFinite(score)) {
          col.scores[matched].ave = formatScore(score);
        }
      }
    }
  }

  // 2. Pull closed internal schoolYearHistory
  const historyEntries = Object.values(student.schoolYearHistory || {}).sort(
    (a, b) => Number(a.yearEc || 0) - Number(b.yearEc || 0),
  );
  for (const h of historyEntries) {
    const col = getColForGrade(h.grade);
    if (!col) continue;
    col.yearEc = h.yearEc || col.yearEc;
    if (h.rank > 0) col.rank = String(h.rank);
    if (h.subjectTotals) {
      for (const [subKey, score] of Object.entries(h.subjectTotals)) {
        const subMeta = snapshot.subjects.find((s) => s.id === subKey || s.code === subKey);
        const matched =
          (subMeta && (matchOfficialSubject(subMeta.name) || matchOfficialSubject(subMeta.code))) ||
          matchOfficialSubject(subKey);
        if (matched && Number.isFinite(score)) {
          col.scores[matched].ave = formatScore(score);
        }
      }
    }
  }

  // 3. Pull active/current-year marks from snapshot.marks
  const activeCol = getColForGrade(student.grade);
  if (activeCol) {
    activeCol.yearEc = settings.academicYear || String(currentEc.year);
    const subjectById = new Map(snapshot.subjects.map((s) => [s.id, s]));
    const studentMarks = snapshot.marks.filter(
      (m) =>
        m.studentId === student.id &&
        m.academicYear === settings.academicYear &&
        !m.absentSkip &&
        !m.deletedAt,
    );
    for (const m of studentMarks) {
      const sub = subjectById.get(m.subjectId);
      const matched =
        (sub && (matchOfficialSubject(sub.name) || matchOfficialSubject(sub.code))) ||
        matchOfficialSubject(m.subjectId);
      if (!matched) continue;
      if (m.semester === 'S1') {
        activeCol.scores[matched].s1 = formatScore(m.total);
      } else if (m.semester === 'S2') {
        activeCol.scores[matched].s2 = formatScore(m.total);
      }
      const n1 = parseScoreNum(activeCol.scores[matched].s1);
      const n2 = parseScoreNum(activeCol.scores[matched].s2);
      if (n1 !== null && n2 !== null) {
        activeCol.scores[matched].ave = formatScore(Number(((n1 + n2) / 2).toFixed(1)));
      }
    }

    // Estimate section rank for current year if marks exist
    const peers = snapshot.students.filter(
      (s) => s.folderId === student.folderId && !s.deletedAt,
    );
    const peerAvgs = peers
      .map((peer) => {
        const pm = snapshot.marks.filter(
          (m) =>
            m.studentId === peer.id &&
            m.academicYear === settings.academicYear &&
            !m.absentSkip &&
            !m.deletedAt,
        );
        if (pm.length === 0) return null;
        const avg = pm.reduce((sum, item) => sum + item.total, 0) / pm.length;
        return {id: peer.id, avg};
      })
      .filter((x): x is {id: string; avg: number} => x !== null)
      .sort((a, b) => b.avg - a.avg);
    const idx = peerAvgs.findIndex((x) => x.id === student.id);
    if (idx >= 0) {
      activeCol.rank = String(idx + 1);
    }
  }

  // Fill sensible default years for blank columns preceding current grade
  const filledYears = years
    .map((y) => Number(y.yearEc))
    .filter((n) => Number.isFinite(n) && n > 1990);
  const earliestYearEc =
    filledYears.length > 0
      ? Math.min(...filledYears)
      : Math.max(2000, currentAcYearNum - Math.max(0, student.grade - 9));
  const latestYearEc =
    filledYears.length > 0 ? Math.max(...filledYears) : currentAcYearNum;

  const enrolledEc = student.enrolledAt ? gcToEc(student.enrolledAt) : null;
  const admissionDateEc = enrolledEc
    ? `${enrolledEc.monthName} ${enrolledEc.day}, ${enrolledEc.year} E.C.`
    : `Meskerem 1, ${earliestYearEc} E.C.`;
  const leavingDateEc = `${todayEcShort} E.C.`;

  const defaultReason =
    student.registrationStatus === 'Graduated'
      ? 'Graduated'
      : student.registrationStatus === 'Transferred'
        ? 'Transferred'
        : 'Family Relocation';

  const completedGrade =
    student.registrationStatus === 'Graduated'
      ? String(student.grade)
      : String(Math.max(8, student.grade));

  return {
    mode,
    serialNo: formatTranscriptSerial(settings.nextTranscriptSeq ?? 6055),
    leavingRefNo: formatLeavingRefNo(settings.nextLeavingCertSeq ?? 1, settings.academicYear),
    issueDateEc: todayEcShort,
    schoolPhone: settings.schoolPhone || '046 211 00 00',
    studentName: student.fullName,
    sex: student.gender,
    age: ageNum !== null ? String(ageNum) : '',
    admissionDateEc,
    leavingDateEc,
    yearsFromEc: String(earliestYearEc),
    yearsToEc: String(latestYearEc),
    attendedGrade: String(student.grade),
    completedGrade,
    conduct: summarizeConductForCertificate(student.conductLogs),
    reasonForLeaving: defaultReason,
    comments: '',
    recordOfficerName: settings.recordOfficerName || '',
    recordOfficerDate: `${todayEcShort} E.C.`,
    principalName: director.fullName,
    principalDate: `${todayEcShort} E.C.`,
    years,
  };
}

// ---------------------------------------------------------------------------
// High-DPI A4 Canvas Rasterizers (200 DPI: 1654 x 2339 px)
// Guarantees crisp Amharic/Ethiopic script, ornamental double frames,
// overlapping circular school seals, signatures, and QR verification badges.
// ---------------------------------------------------------------------------

const PAGE_W = 1654;
const PAGE_H = 2339;
const FONT_FAMILY = '"Noto Sans Ethiopic", "Segoe UI", Arial, Helvetica, sans-serif';

async function loadImgSafe(src?: string): Promise<HTMLImageElement | null> {
  if (!src) return null;
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function drawOrnamentalBorder(ctx: CanvasRenderingContext2D) {
  const m1 = 44;
  const m2 = 62;
  const m3 = 72;

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, PAGE_W, PAGE_H);

  // Outer institutional frame (#0B2545)
  ctx.strokeStyle = '#0B2545';
  ctx.lineWidth = 7;
  ctx.strokeRect(m1, m1, PAGE_W - m1 * 2, PAGE_H - m1 * 2);

  // Middle decorative geometric dash frame (#1E293B)
  ctx.save();
  ctx.strokeStyle = '#1E293B';
  ctx.lineWidth = 2.5;
  ctx.setLineDash([12, 6]);
  ctx.strokeRect(m2, m2, PAGE_W - m2 * 2, PAGE_H - m2 * 2);
  ctx.restore();

  // Inner crisp hairline frame (#0B2545)
  ctx.strokeStyle = '#0B2545';
  ctx.lineWidth = 2;
  ctx.strokeRect(m3, m3, PAGE_W - m3 * 2, PAGE_H - m3 * 2);

  // Corner ornamental medallions/scrolls
  const corners: Array<[number, number, number, number]> = [
    [m1, m1, 1, 1],
    [PAGE_W - m1, m1, -1, 1],
    [m1, PAGE_H - m1, 1, -1],
    [PAGE_W - m1, PAGE_H - m1, -1, -1],
  ];
  for (const [cx, cy, dx, dy] of corners) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(dx, dy);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(-4, -4, 62, 62);
    ctx.strokeStyle = '#0B2545';
    ctx.lineWidth = 5;
    ctx.strokeRect(0, 0, 56, 56);
    ctx.strokeStyle = '#1E293B';
    ctx.lineWidth = 2;
    ctx.strokeRect(10, 10, 36, 36);
    // Corner diamond emblem
    ctx.fillStyle = '#0B2545';
    ctx.beginPath();
    ctx.moveTo(28, 16);
    ctx.lineTo(40, 28);
    ctx.lineTo(28, 40);
    ctx.lineTo(16, 28);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(28, 28, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

function drawFallbackCircularSeal(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  labelTop: string,
  labelMid: string,
  color = '#1D4ED8',
) {
  ctx.save();
  ctx.globalAlpha = 0.72;
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 3.5;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.stroke();

  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(cx, cy, radius - 9, 0, Math.PI * 2);
  ctx.stroke();

  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.arc(cx, cy, radius - 34, 0, Math.PI * 2);
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `700 ${Math.round(radius * 0.14)}px ${FONT_FAMILY}`;
  ctx.fillText(labelTop, cx, cy - radius * 0.44);
  ctx.font = `700 ${Math.round(radius * 0.17)}px ${FONT_FAMILY}`;
  ctx.fillText(labelMid, cx, cy);
  ctx.font = `600 ${Math.round(radius * 0.13)}px ${FONT_FAMILY}`;
  ctx.fillText('KORE WOREDA', cx, cy + radius * 0.45);
  ctx.restore();
}

function drawWrappedCenteredText(
  ctx: CanvasRenderingContext2D,
  text: string,
  centerX: number,
  startY: number,
  maxWidth: number,
  lineHeight: number,
): number {
  const words = text.split(/\s+/);
  let line = '';
  let y = startY;
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && line) {
      ctx.fillText(line, centerX, y);
      line = word;
      y += lineHeight;
    } else {
      line = test;
    }
  }
  if (line) {
    ctx.fillText(line, centerX, y);
    y += lineHeight;
  }
  return y;
}

function drawPortraitWithSeal(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  photoImg: HTMLImageElement | null,
  stampImg: HTMLImageElement | null,
  studentName: string,
) {
  ctx.save();
  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = '#0B2545';
  ctx.lineWidth = 2.5;
  ctx.strokeRect(x, y, w, h);

  if (photoImg) {
    // Cover-crop portrait inside 3x4 frame
    const imgRatio = photoImg.width / Math.max(1, photoImg.height);
    const boxRatio = w / h;
    let sx = 0;
    let sy = 0;
    let sw = photoImg.width;
    let sh = photoImg.height;
    if (imgRatio > boxRatio) {
      sw = photoImg.height * boxRatio;
      sx = (photoImg.width - sw) / 2;
    } else {
      sh = photoImg.width / boxRatio;
      sy = (photoImg.height - sh) / 2;
    }
    ctx.drawImage(photoImg, sx, sy, sw, sh, x + 2, y + 2, w - 4, h - 4);
  } else {
    const initials = studentName
      .split(/\s+/)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() || '')
      .join('');
    ctx.fillStyle = '#0B2545';
    ctx.font = `700 42px ${FONT_FAMILY}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(initials || 'ST', x + w / 2, y + h / 2 - 12);
    ctx.fillStyle = '#64748B';
    ctx.font = `600 16px ${FONT_FAMILY}`;
    ctx.fillText('3 × 4 PHOTO', x + w / 2, y + h / 2 + 28);
  }
  ctx.restore();

  // Overlapping circular school seal on bottom-left corner of portrait
  const sealR = 54;
  const sealCx = x + 6;
  const sealCy = y + h - 8;
  if (stampImg) {
    ctx.save();
    ctx.globalAlpha = 0.82;
    ctx.drawImage(stampImg, sealCx - sealR, sealCy - sealR, sealR * 2, sealR * 2);
    ctx.restore();
  } else {
    drawFallbackCircularSeal(ctx, sealCx, sealCy, sealR, 'BIFTU BARI', 'S.S.', '#0B3B8C');
  }
}

export async function renderOfficialTranscriptCanvas(
  form: OfficialDocFormState,
  student: StudentRecord,
  snapshot: SchoolDatabaseSnapshot,
): Promise<HTMLCanvasElement> {
  if (document.fonts?.ready) {
    await document.fonts.ready.catch(() => {});
  }
  const logoSrc = getEffectiveSchoolLogo(snapshot.settings);
  const verifyUrl = buildStudentVerificationUrl(student);
  const [logoImg, photoImg, stampImg, sigImg, qrDataUrl] = await Promise.all([
    loadImgSafe(logoSrc),
    loadImgSafe(student.identityPhotoRaw),
    loadImgSafe(snapshot.settings.media.schoolStamp),
    loadImgSafe(snapshot.settings.media.directorSignature),
    QRCode.toDataURL(verifyUrl, {
      width: 240,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: {dark: '#0B2545', light: '#FFFFFF'},
    }).catch(() => ''),
  ]);
  const qrImg = await loadImgSafe(qrDataUrl);

  const canvas = document.createElement('canvas');
  canvas.width = PAGE_W;
  canvas.height = PAGE_H;
  const ctx = canvas.getContext('2d')!;

  drawOrnamentalBorder(ctx);

  const left = 104;
  const right = PAGE_W - 104;
  const contentW = right - left;

  // Red serial number top-right inside frame
  ctx.save();
  ctx.textAlign = 'right';
  ctx.fillStyle = '#B91C1C';
  ctx.font = `700 32px "Courier New", monospace`;
  ctx.fillText(`No. ${form.serialNo}`, right - 6, 128);
  ctx.restore();

  // Official circular school emblem top-left
  const logoCx = left + 78;
  const logoCy = 225;
  const logoR = 74;
  ctx.save();
  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath();
  ctx.arc(logoCx, logoCy, logoR, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#0B2545';
  ctx.stroke();
  if (logoImg) {
    ctx.beginPath();
    ctx.arc(logoCx, logoCy, logoR - 4, 0, Math.PI * 2);
    ctx.clip();
    ctx.drawImage(logoImg, logoCx - logoR + 4, logoCy - logoR + 4, (logoR - 4) * 2, (logoR - 4) * 2);
  }
  ctx.restore();

  // Centered Trilingual Header
  const headerCenterX = PAGE_W / 2 - 20;
  const headerMaxW = 940;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  let hy = 152;

  ctx.fillStyle = '#0B2545';
  ctx.font = `700 22px ${FONT_FAMILY}`;
  hy = drawWrappedCenteredText(
    ctx,
    'MOOTUMMAA NAANNOO OROMIYAA GODINA ARSII LIXAA WAAJJIRA BARNOOTAA AANAA QOREE',
    headerCenterX,
    hy,
    headerMaxW,
    27,
  );
  ctx.font = `700 24px ${FONT_FAMILY}`;
  hy = drawWrappedCenteredText(
    ctx,
    'MANA BARUMSA BIIFTUU BARII SAD. 2FFAA',
    headerCenterX,
    hy + 2,
    headerMaxW,
    29,
  );

  ctx.fillStyle = '#1E293B';
  ctx.font = `700 18px ${FONT_FAMILY}`;
  hy = drawWrappedCenteredText(
    ctx,
    'OROMIA REGIONAL STATE WEST ARSI ZONE KORE WOREDA EDUCATION OFFICE — BIFTU BARI SECONDARY SCHOOL',
    headerCenterX,
    hy + 8,
    headerMaxW,
    23,
  );

  ctx.fillStyle = '#0B2545';
  ctx.font = `600 19px ${FONT_FAMILY}`;
  hy = drawWrappedCenteredText(
    ctx,
    'በኦሮሚያ ብሔራዊ ክልላዊ መንግስት የምዕራብ አርሲ ዞን ኮሬ ወረዳ ትምህርት ጽ/ቤት ቢፍቱ ባሪ 2ኛ ደረጃ ት/ቤት',
    headerCenterX,
    hy + 8,
    headerMaxW,
    27,
  );

  // Title: Student Transcript
  const titleY = Math.max(hy + 24, 342);
  ctx.fillStyle = '#0B2545';
  ctx.font = `800 44px Georgia, "Times New Roman", serif`;
  ctx.fillText('Student Transcript', headerCenterX, titleY);
  const titleW = ctx.measureText('Student Transcript').width;
  ctx.strokeStyle = '#0B2545';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(headerCenterX - titleW / 2 - 12, titleY + 52);
  ctx.lineTo(headerCenterX + titleW / 2 + 12, titleY + 52);
  ctx.stroke();

  // 3x4 Passport Portrait Box + Overlapping Circular Seal (Top-Right)
  drawPortraitWithSeal(ctx, right - 186, 152, 180, 224, photoImg, stampImg, form.studentName);

  // Student Identity Strip
  let sy = Math.max(titleY + 84, 434);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  const drawField = (label: string, val: string, x: number, y: number, w: number) => {
    ctx.fillStyle = '#0B2545';
    ctx.font = `700 22px ${FONT_FAMILY}`;
    ctx.fillText(label, x, y);
    const lw = ctx.measureText(label).width + 10;
    ctx.fillStyle = '#0F172A';
    ctx.font = `600 22px ${FONT_FAMILY}`;
    ctx.fillText(val || '', x + lw + 6, y - 2);
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(x + lw, y + 4);
    ctx.lineTo(x + w, y + 4);
    ctx.stroke();
  };

  drawField('Name:', form.studentName, left, sy, 820);
  drawField('Sex:', form.sex, left + 846, sy, 230);
  drawField('Age:', form.age, left + 1100, sy, contentW - 1100);

  sy += 50;
  drawField('Date of Admission (E.C.):', form.admissionDateEc, left, sy, 700);
  drawField('Date of Leaving (E.C.):', form.leavingDateEc, left + 730, sy, contentW - 730);

  // 4-Year Cumulative Academic Table (16 Subject Rows + Total, Average, Rank)
  const tableTop = sy + 38;
  const subjectColW = 314;
  const yearBlockW = (contentW - subjectColW) / 4; // 4 blocks
  const subColW = yearBlockW / 3; // Sem I, Sem II, Ave

  const yearHeadH1 = 68;
  const yearHeadH2 = 44;
  const rowH = 48;
  const footerRows = 3; // Total, Average, Rank
  const totalRows = OFFICIAL_TRANSCRIPT_SUBJECTS.length + footerRows;
  const tableH = yearHeadH1 + yearHeadH2 + totalRows * rowH;

  // Table header background
  ctx.fillStyle = '#F1F5F9';
  ctx.fillRect(left, tableTop, contentW, yearHeadH1 + yearHeadH2);

  // Outer border
  ctx.strokeStyle = '#0B2545';
  ctx.lineWidth = 3;
  ctx.strokeRect(left, tableTop, contentW, tableH);

  // Subject header cell
  ctx.fillStyle = '#0B2545';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `800 24px ${FONT_FAMILY}`;
  ctx.fillText('Subject', left + subjectColW / 2, tableTop + (yearHeadH1 + yearHeadH2) / 2);

  // Vertical lines for subject col & year blocks
  ctx.strokeStyle = '#0B2545';
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(left + subjectColW, tableTop);
  ctx.lineTo(left + subjectColW, tableTop + tableH);
  ctx.stroke();

  form.years.forEach((yrCol, yi) => {
    const bx = left + subjectColW + yi * yearBlockW;
    // Block header line 1: Year ____ E.C / Grade __
    ctx.fillStyle = '#0B2545';
    ctx.font = `700 18px ${FONT_FAMILY}`;
    ctx.fillText(
      `Year ${yrCol.yearEc || '____'} E.C`,
      bx + yearBlockW / 2,
      tableTop + 21,
    );
    ctx.fillStyle = '#1E293B';
    ctx.font = `700 18px ${FONT_FAMILY}`;
    ctx.fillText(`Grade ${yrCol.grade}`, bx + yearBlockW / 2, tableTop + 47);

    // Block sub-headers: Sem I | Sem II | Ave
    const subLabels = ['Sem I', 'Sem II', 'Ave'];
    subLabels.forEach((lbl, si) => {
      const sx = bx + si * subColW;
      ctx.fillStyle = '#0B2545';
      ctx.font = `700 16px ${FONT_FAMILY}`;
      ctx.fillText(lbl, sx + subColW / 2, tableTop + yearHeadH1 + yearHeadH2 / 2);
      if (si > 0) {
        ctx.strokeStyle = '#475569';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(sx, tableTop + yearHeadH1);
        ctx.lineTo(sx, tableTop + tableH);
        ctx.stroke();
      }
    });

    // Heavy separator after each year block
    ctx.strokeStyle = '#0B2545';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(bx + yearBlockW, tableTop);
    ctx.lineTo(bx + yearBlockW, tableTop + tableH);
    ctx.stroke();
  });

  // Header horizontal lines
  ctx.strokeStyle = '#0B2545';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(left + subjectColW, tableTop + yearHeadH1);
  ctx.lineTo(right, tableTop + yearHeadH1);
  ctx.stroke();

  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(left, tableTop + yearHeadH1 + yearHeadH2);
  ctx.lineTo(right, tableTop + yearHeadH1 + yearHeadH2);
  ctx.stroke();

  // Draw 16 exact subject rows
  const bodyTop = tableTop + yearHeadH1 + yearHeadH2;
  OFFICIAL_TRANSCRIPT_SUBJECTS.forEach((subName, ri) => {
    const ry = bodyTop + ri * rowH;
    if (ri % 2 === 1) {
      ctx.fillStyle = '#F8FAFC';
      ctx.fillRect(left + 1, ry, contentW - 2, rowH);
    }

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#0F172A';
    ctx.font = `600 20px ${FONT_FAMILY}`;
    ctx.fillText(subName, left + 16, ry + rowH / 2);

    form.years.forEach((yrCol, yi) => {
      const bx = left + subjectColW + yi * yearBlockW;
      const cell = yrCol.scores[subName] || {s1: '', s2: '', ave: ''};
      const computedAve = cell.ave.trim() || (() => {
        const av = resolveCellAve(cell);
        return av !== null ? formatScore(av) : '';
      })();
      ctx.textAlign = 'center';
      ctx.font = `600 19px ${FONT_FAMILY}`;
      ctx.fillStyle = '#0F172A';
      ctx.fillText(cell.s1, bx + subColW * 0.5, ry + rowH / 2);
      ctx.fillText(cell.s2, bx + subColW * 1.5, ry + rowH / 2);
      ctx.font = `700 19px ${FONT_FAMILY}`;
      ctx.fillStyle = '#0B2545';
      ctx.fillText(computedAve, bx + subColW * 2.5, ry + rowH / 2);
    });

    ctx.strokeStyle = '#94A3B8';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(left, ry + rowH);
    ctx.lineTo(right, ry + rowH);
    ctx.stroke();
  });

  // Footer Summary Rows: Total, Average, Rank
  const summaryStart = bodyTop + OFFICIAL_TRANSCRIPT_SUBJECTS.length * rowH;
  const computedCols = form.years.map((col) => computeYearColumnTotals(col));
  const summaryRows: Array<{label: string; getVals: (i: number) => [string, string, string]}> = [
    {label: 'Total', getVals: (i) => [computedCols[i].s1Total, computedCols[i].s2Total, computedCols[i].aveTotal]},
    {label: 'Average', getVals: (i) => [computedCols[i].s1Avg, computedCols[i].s2Avg, computedCols[i].aveAvg]},
    {label: 'Rank', getVals: (i) => ['', '', form.years[i].rank]},
  ];
  summaryRows.forEach((sr, sri) => {
    const ry = summaryStart + sri * rowH;
    ctx.fillStyle = sri === 2 ? '#EEF2FF' : '#F1F5F9';
    ctx.fillRect(left + 1, ry, contentW - 2, rowH);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#0B2545';
    ctx.font = `800 21px ${FONT_FAMILY}`;
    ctx.fillText(sr.label, left + 16, ry + rowH / 2);

    form.years.forEach((_, yi) => {
      const bx = left + subjectColW + yi * yearBlockW;
      const [v1, v2, v3] = sr.getVals(yi);
      ctx.textAlign = 'center';
      ctx.fillStyle = '#0B2545';
      ctx.font = `700 19px ${FONT_FAMILY}`;
      if (sr.label === 'Rank') {
        ctx.fillText(v3 ? `#${v3}` : '', bx + yearBlockW / 2, ry + rowH / 2);
      } else {
        ctx.fillText(v1, bx + subColW * 0.5, ry + rowH / 2);
        ctx.fillText(v2, bx + subColW * 1.5, ry + rowH / 2);
        ctx.fillText(v3, bx + subColW * 2.5, ry + rowH / 2);
      }
    });

    ctx.strokeStyle = '#0B2545';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(left, ry + rowH);
    ctx.lineTo(right, ry + rowH);
    ctx.stroke();
  });

  // Re-draw crisp vertical block dividers over zebra rows
  ctx.strokeStyle = '#0B2545';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(left + subjectColW, tableTop);
  ctx.lineTo(left + subjectColW, tableTop + tableH);
  for (let yi = 0; yi < 4; yi++) {
    const bx = left + subjectColW + yi * yearBlockW;
    ctx.moveTo(bx + yearBlockW, tableTop);
    ctx.lineTo(bx + yearBlockW, tableTop + tableH);
  }
  ctx.stroke();

  // Comments field
  let fy = tableTop + tableH + 54;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#0B2545';
  ctx.font = `700 22px ${FONT_FAMILY}`;
  ctx.fillText('Comments:', left, fy);
  ctx.fillStyle = '#1E293B';
  ctx.font = `500 20px ${FONT_FAMILY}`;
  ctx.fillText(form.comments || '', left + 135, fy - 2);
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(left + 125, fy + 6);
  ctx.lineTo(right, fy + 6);
  ctx.stroke();

  fy += 46;
  ctx.beginPath();
  ctx.moveTo(left, fy + 6);
  ctx.lineTo(right, fy + 6);
  ctx.stroke();

  // Exact official invalidation note
  fy += 48;
  ctx.fillStyle = '#0B2545';
  ctx.font = `700 19px ${FONT_FAMILY}`;
  ctx.fillText(
    'Notes:- Erasure, Alteration, deletion or Absence of the school seal invalidate this transcripts.',
    left,
    fy,
  );

  // Dual sign-off footer
  const sigTop = fy + 82;
  const colLeftX = left + 10;
  const colRightX = left + contentW / 2 + 50;
  const lineLen = 460;

  // Left: Record office
  ctx.fillStyle = '#0B2545';
  ctx.font = `800 26px ${FONT_FAMILY}`;
  ctx.fillText('Record office', colLeftX, sigTop);
  ctx.strokeStyle = '#0B2545';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(colLeftX, sigTop + 8);
  ctx.lineTo(colLeftX + 180, sigTop + 8);
  ctx.stroke();

  drawField('Name:', form.recordOfficerName, colLeftX, sigTop + 66, lineLen);
  drawField('Signature:', '', colLeftX, sigTop + 136, lineLen);
  drawField('Date:', form.recordOfficerDate, colLeftX, sigTop + 206, lineLen);

  // Record Office circular seal
  drawFallbackCircularSeal(ctx, colLeftX + 365, sigTop + 168, 66, 'RECORD OFFICE', 'B.B.S.S.', '#1E40AF');

  // Right: Principal
  ctx.fillStyle = '#0B2545';
  ctx.font = `800 26px ${FONT_FAMILY}`;
  ctx.fillText('Principal', colRightX, sigTop);
  ctx.beginPath();
  ctx.moveTo(colRightX, sigTop + 8);
  ctx.lineTo(colRightX + 130, sigTop + 8);
  ctx.stroke();

  drawField('Name:', form.principalName, colRightX, sigTop + 66, lineLen);
  drawField('Signature:', '', colRightX, sigTop + 136, lineLen);
  if (sigImg) {
    ctx.drawImage(sigImg, colRightX + 135, sigTop + 84, 210, 62);
  }
  drawField('Date:', form.principalDate, colRightX, sigTop + 206, lineLen);

  // Circular School Seal
  if (stampImg) {
    ctx.save();
    ctx.globalAlpha = 0.8;
    ctx.drawImage(stampImg, colRightX + 312, sigTop + 102, 132, 132);
    ctx.restore();
  } else {
    drawFallbackCircularSeal(ctx, colRightX + 378, sigTop + 168, 66, 'BIFTU BARI', 'SCHOOL', '#0B2545');
  }

  // QR Verification Badge bottom-right
  if (qrImg) {
    const qSize = 112;
    const qx = right - qSize;
    const qy = PAGE_H - 110 - qSize;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(qx - 6, qy - 6, qSize + 12, qSize + 30);
    ctx.strokeStyle = '#0B2545';
    ctx.lineWidth = 1.6;
    ctx.strokeRect(qx - 6, qy - 6, qSize + 12, qSize + 30);
    ctx.drawImage(qrImg, qx, qy, qSize, qSize);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#0B2545';
    ctx.font = `700 13px ${FONT_FAMILY}`;
    ctx.fillText('SCAN TO VERIFY', qx + qSize / 2, qy + qSize + 14);
  }

  // Subtle bottom ID strip
  ctx.textAlign = 'left';
  ctx.fillStyle = '#64748B';
  ctx.font = `600 15px ${FONT_FAMILY}`;
  ctx.fillText(
    `Student ID: ${student.id}${student.oebStuCode ? `  •  OEB STU ID: ${student.oebStuCode}` : ''}  •  Biftu Bari Secondary School Official Archive`,
    left,
    PAGE_H - 102,
  );

  return canvas;
}

export async function renderOfficialLeavingCertCanvas(
  form: OfficialDocFormState,
  student: StudentRecord,
  snapshot: SchoolDatabaseSnapshot,
): Promise<HTMLCanvasElement> {
  if (document.fonts?.ready) {
    await document.fonts.ready.catch(() => {});
  }
  const logoSrc = getEffectiveSchoolLogo(snapshot.settings);
  const verifyUrl = buildStudentVerificationUrl(student);
  const [logoImg, photoImg, stampImg, sigImg, qrDataUrl] = await Promise.all([
    loadImgSafe(logoSrc),
    loadImgSafe(student.identityPhotoRaw),
    loadImgSafe(snapshot.settings.media.schoolStamp),
    loadImgSafe(snapshot.settings.media.directorSignature),
    QRCode.toDataURL(verifyUrl, {
      width: 240,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: {dark: '#0B2545', light: '#FFFFFF'},
    }).catch(() => ''),
  ]);
  const qrImg = await loadImgSafe(qrDataUrl);

  const canvas = document.createElement('canvas');
  canvas.width = PAGE_W;
  canvas.height = PAGE_H;
  const ctx = canvas.getContext('2d')!;

  drawOrnamentalBorder(ctx);

  const left = 116;
  const right = PAGE_W - 116;
  const contentW = right - left;

  // Top-right REF. NO. & DATE (E.C.)
  ctx.textAlign = 'right';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#0B2545';
  ctx.font = `700 22px ${FONT_FAMILY}`;
  ctx.fillText(`REF. NO. ${form.leavingRefNo}`, right, 118);
  ctx.fillStyle = '#1E293B';
  ctx.font = `700 21px ${FONT_FAMILY}`;
  ctx.fillText(`DATE: ${form.issueDateEc} (E.C.)`, right, 152);

  // School Emblem top-left
  const logoCx = left + 82;
  const logoCy = 248;
  const logoR = 78;
  ctx.save();
  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath();
  ctx.arc(logoCx, logoCy, logoR, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#0B2545';
  ctx.stroke();
  if (logoImg) {
    ctx.beginPath();
    ctx.arc(logoCx, logoCy, logoR - 4, 0, Math.PI * 2);
    ctx.clip();
    ctx.drawImage(logoImg, logoCx - logoR + 4, logoCy - logoR + 4, (logoR - 4) * 2, (logoR - 4) * 2);
  }
  ctx.restore();

  // Afaan Oromo & English School Header + TELEPHONE
  const headerCx = PAGE_W / 2 - 20;
  const maxHeaderW = 860;
  ctx.textAlign = 'center';
  let hy = 186;
  ctx.fillStyle = '#0B2545';
  ctx.font = `800 24px ${FONT_FAMILY}`;
  hy = drawWrappedCenteredText(
    ctx,
    'MANA BARUMSA BIIFTUU BARII SAD. 2FFAA',
    headerCx,
    hy,
    maxHeaderW,
    30,
  );
  ctx.fillStyle = '#1E293B';
  ctx.font = `700 22px ${FONT_FAMILY}`;
  hy = drawWrappedCenteredText(
    ctx,
    'BIFTU BARI SECONDARY SCHOOL',
    headerCx,
    hy + 4,
    maxHeaderW,
    28,
  );
  ctx.font = `600 18px ${FONT_FAMILY}`;
  hy = drawWrappedCenteredText(
    ctx,
    'Kore Woreda, West Arsi Zone, Oromia Regional State, Ethiopia',
    headerCx,
    hy + 4,
    maxHeaderW,
    24,
  );
  ctx.fillStyle = '#0B2545';
  ctx.font = `700 19px ${FONT_FAMILY}`;
  ctx.fillText(`TELEPHONE: ${form.schoolPhone || '046 211 00 00'}`, headerCx, hy + 10);

  // Portrait top-right below Ref/Date
  drawPortraitWithSeal(ctx, right - 190, 206, 186, 232, photoImg, stampImg, form.studentName);

  // Divider bar
  ctx.strokeStyle = '#0B2545';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(left, 466);
  ctx.lineTo(right, 466);
  ctx.stroke();
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(left, 474);
  ctx.lineTo(right, 474);
  ctx.stroke();

  // Prominent Certificate Title
  ctx.textAlign = 'center';
  ctx.fillStyle = '#0B2545';
  ctx.font = `800 46px Georgia, "Times New Roman", serif`;
  ctx.fillText('SCHOOL LEAVING CERTIFICATE', PAGE_W / 2, 536);

  ctx.fillStyle = '#1E293B';
  ctx.font = `700 28px Georgia, "Times New Roman", serif`;
  ctx.fillText('TO WHOM IT MAY CONCERN', PAGE_W / 2, 608);
  const subW = ctx.measureText('TO WHOM IT MAY CONCERN').width;
  ctx.strokeStyle = '#0B2545';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(PAGE_W / 2 - subW / 2, 646);
  ctx.lineTo(PAGE_W / 2 + subW / 2, 646);
  ctx.stroke();

  // Certificate Body Fields
  const drawBodyField = (label: string, val: string, x: number, y: number, w: number) => {
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#0B2545';
    ctx.font = `800 26px ${FONT_FAMILY}`;
    ctx.fillText(label, x, y);
    const lw = ctx.measureText(label).width + 18;
    ctx.fillStyle = '#0F172A';
    ctx.font = `700 28px ${FONT_FAMILY}`;
    ctx.fillText(val || '', x + lw + 10, y - 4);
    ctx.strokeStyle = '#0B2545';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x + lw, y + 8);
    ctx.lineTo(x + w, y + 8);
    ctx.stroke();
  };

  let by = 770;
  drawBodyField('NAME OF STUDENT:', form.studentName.toUpperCase(), left, by, contentW);

  by += 92;
  drawBodyField('SEX:', form.sex.toUpperCase(), left, by, 620);
  drawBodyField('AGE:', form.age ? `${form.age} YEARS` : '', left + 700, by, contentW - 700);

  // Formal Certification Paragraph
  by += 132;
  const pronoun = form.sex.toLowerCase() === 'female' ? 'SHE' : 'HE';
  const certText = `THIS IS TO CERTIFY THAT ABOVE MENTIONED WAS IN OUR SCHOOL FROM ${form.yearsFromEc || '____'} E.C TO ${form.yearsToEc || '____'} E.C IN GRADE ${form.attendedGrade || '__'}. ${pronoun} HAS COMPLETED GRADE ${form.completedGrade || '__'}.`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#0F172A';
  ctx.font = `600 28px Georgia, "Times New Roman", serif`;
  const words = certText.split(/\s+/);
  let line = '';
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width > contentW && line) {
      ctx.fillText(line, left, by);
      line = word;
      by += 56;
    } else {
      line = test;
    }
  }
  if (line) {
    ctx.fillText(line, left, by);
    by += 56;
  }

  // CONDUCT & REASON FOR LEAVING
  by += 88;
  drawBodyField('CONDUCT:', form.conduct.toUpperCase(), left, by, contentW);

  by += 96;
  drawBodyField('REASON FOR LEAVING:', form.reasonForLeaving.toUpperCase(), left, by, contentW);

  // Official invalidation notice
  by += 140;
  ctx.textAlign = 'center';
  ctx.fillStyle = '#0B2545';
  ctx.font = `700 20px ${FONT_FAMILY}`;
  ctx.fillText(
    'Notes:- Erasure, Alteration, deletion or Absence of the school seal invalidate this certificate.',
    PAGE_W / 2,
    by,
  );

  // Dual Official Sign-off Blocks
  const sigTop = by + 130;
  const colLeftX = left + 10;
  const colRightX = left + contentW / 2 + 50;
  const lineLen = 520;

  const drawSignField = (label: string, val: string, x: number, y: number) => {
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#0B2545';
    ctx.font = `700 23px ${FONT_FAMILY}`;
    ctx.fillText(label, x, y);
    const lw = ctx.measureText(label).width + 12;
    ctx.fillStyle = '#0F172A';
    ctx.font = `600 23px ${FONT_FAMILY}`;
    ctx.fillText(val || '', x + lw + 6, y - 2);
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(x + lw, y + 6);
    ctx.lineTo(x + lineLen, y + 6);
    ctx.stroke();
  };

  // Left: RECORD OFFICE
  ctx.textAlign = 'left';
  ctx.fillStyle = '#0B2545';
  ctx.font = `800 28px ${FONT_FAMILY}`;
  ctx.fillText('RECORD OFFICE', colLeftX, sigTop);
  ctx.strokeStyle = '#0B2545';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(colLeftX, sigTop + 10);
  ctx.lineTo(colLeftX + 235, sigTop + 10);
  ctx.stroke();

  drawSignField('NAME:', form.recordOfficerName, colLeftX, sigTop + 82);
  drawSignField('SIGNATURE:', '', colLeftX, sigTop + 168);
  drawSignField('DATE:', form.recordOfficerDate, colLeftX, sigTop + 254);
  drawFallbackCircularSeal(ctx, colLeftX + 390, sigTop + 216, 76, 'RECORD OFFICE', 'B.B.S.S.', '#1E40AF');

  // Right: PRINCIPAL
  ctx.textAlign = 'left';
  ctx.fillStyle = '#0B2545';
  ctx.font = `800 28px ${FONT_FAMILY}`;
  ctx.fillText('PRINCIPAL', colRightX, sigTop);
  ctx.strokeStyle = '#0B2545';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(colRightX, sigTop + 10);
  ctx.lineTo(colRightX + 165, sigTop + 10);
  ctx.stroke();

  drawSignField('NAME:', form.principalName, colRightX, sigTop + 82);
  drawSignField('SIGNATURE:', '', colRightX, sigTop + 168);
  if (sigImg) {
    ctx.drawImage(sigImg, colRightX + 150, sigTop + 112, 225, 68);
  }
  drawSignField('DATE:', form.principalDate, colRightX, sigTop + 254);
  if (stampImg) {
    ctx.save();
    ctx.globalAlpha = 0.82;
    ctx.drawImage(stampImg, colRightX + 332, sigTop + 140, 152, 152);
    ctx.restore();
  } else {
    drawFallbackCircularSeal(ctx, colRightX + 408, sigTop + 216, 76, 'BIFTU BARI', 'SCHOOL', '#0B2545');
  }

  // QR Verification badge bottom-right
  if (qrImg) {
    const qSize = 118;
    const qx = right - qSize;
    const qy = PAGE_H - 116 - qSize;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(qx - 6, qy - 6, qSize + 12, qSize + 30);
    ctx.strokeStyle = '#0B2545';
    ctx.lineWidth = 1.6;
    ctx.strokeRect(qx - 6, qy - 6, qSize + 12, qSize + 30);
    ctx.drawImage(qrImg, qx, qy, qSize, qSize);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#0B2545';
    ctx.font = `700 13px ${FONT_FAMILY}`;
    ctx.fillText('SCAN TO VERIFY', qx + qSize / 2, qy + qSize + 14);
  }

  // Footer student metadata line
  ctx.textAlign = 'left';
  ctx.fillStyle = '#64748B';
  ctx.font = `600 16px ${FONT_FAMILY}`;
  ctx.fillText(
    `Student ID: ${student.id}${student.oebStuCode ? `  •  OEB STU ID: ${student.oebStuCode}` : ''}  •  Biftu Bari Secondary School Official Certificate`,
    left,
    PAGE_H - 108,
  );

  return canvas;
}

export async function buildOfficialDocsPdfBlob(
  form: OfficialDocFormState,
  student: StudentRecord,
  snapshot: SchoolDatabaseSnapshot,
): Promise<Blob> {
  const doc = new jsPDF({orientation: 'portrait', unit: 'mm', format: 'a4'});
  const includeTranscript = form.mode === 'transcript' || form.mode === 'both';
  const includeLeaving = form.mode === 'leaving' || form.mode === 'both';

  let firstPage = true;
  if (includeTranscript) {
    const c1 = await renderOfficialTranscriptCanvas(form, student, snapshot);
    doc.addImage(c1.toDataURL('image/png'), 'PNG', 0, 0, 210, 297, undefined, 'FAST');
    firstPage = false;
  }
  if (includeLeaving) {
    if (!firstPage) doc.addPage('a4', 'portrait');
    const c2 = await renderOfficialLeavingCertCanvas(form, student, snapshot);
    doc.addImage(c2.toDataURL('image/png'), 'PNG', 0, 0, 210, 297, undefined, 'FAST');
  }

  return doc.output('blob');
}
