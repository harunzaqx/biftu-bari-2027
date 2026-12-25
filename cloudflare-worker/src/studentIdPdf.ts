// Pure-TypeScript PDF 1.4 Two-Sided ISO/IEC 7810 ID-1 Student ID Print Sheet Builder
// Zero external dependencies.
// Generates an A4 portrait print sheet (595.28 x 841.89 pt / 210 x 297 mm) matching
// the official web PrintCenterView ID card layout:
//   - Header & print scale instructions
//   - FRONT SIDE (85.60mm x 53.98mm / 242.65 x 153.01 pt) with dashed border + crop ticks
//   - BACK SIDE  (85.60mm x 53.98mm / 242.65 x 153.01 pt) with dashed border + crop ticks
//   - Bottom 50.0mm Verification Ruler (141.73 pt) with mm/cm tick marks
//   - Optional embedded R2 JPEG portrait & vector ISO/IEC 18004 QR code (EC Level M)
//
// Only call this for the authenticated linked student's own official ID PDF delivery
// (never expose private fields such as FIN, address, or phone on public verify routes).

export interface StudentIdAddressParts {
  region?: string;
  zone?: string;
  woreda?: string;
  town?: string;
  kebele?: string;
}

export interface StudentIdPdfInput {
  enrollmentId: string;
  fullName: string;
  grade: string;
  section: string;
  stream: string;
  academicYear: string;
  verifyUrl: string;
  portraitJpegBytes?: Uint8Array | null;
  gender?: string;
  dateOfBirth?: string;
  age?: number | string;
  fatherName?: string;
  guardianName?: string;
  fin?: string;
  motherName?: string;
  address?: string;
  addressParts?: StudentIdAddressParts | null;
  emergencyContactName?: string;
  emergencyContactNumber?: string;
  emergencyContact?: string;
  issuedAt?: string;
  validUntil?: string;
  cardStatus?: string;
  registrationStatus?: string;
  schoolName?: string;
  schoolNameOromo?: string;
  directorName?: string;
  directorTitle?: string;
}

// ---------------------------------------------------------------------------
// Minimal Pure-TS QR Code Generator (ISO/IEC 18004 Byte Mode, EC Level M)
// Supports Versions 1-6 (up to 106 UTF-8 bytes).
// ---------------------------------------------------------------------------

const QR_VERSION_CAPACITY_M = [0, 14, 26, 42, 62, 84, 106];

interface QrBlockSpec {
  ecPerBlock: number;
  g1Blocks: number;
  g1Data: number;
  g2Blocks: number;
  g2Data: number;
}

const QR_SPECS_M: Record<number, QrBlockSpec> = {
  1: {ecPerBlock: 10, g1Blocks: 1, g1Data: 16, g2Blocks: 0, g2Data: 0},
  2: {ecPerBlock: 16, g1Blocks: 1, g1Data: 28, g2Blocks: 0, g2Data: 0},
  3: {ecPerBlock: 26, g1Blocks: 1, g1Data: 44, g2Blocks: 0, g2Data: 0},
  4: {ecPerBlock: 18, g1Blocks: 2, g1Data: 32, g2Blocks: 0, g2Data: 0},
  5: {ecPerBlock: 24, g1Blocks: 2, g1Data: 43, g2Blocks: 0, g2Data: 0},
  6: {ecPerBlock: 16, g1Blocks: 4, g1Data: 27, g2Blocks: 0, g2Data: 0},
};

const QR_ALIGNMENT_CENTERS: Record<number, number[]> = {
  1: [],
  2: [6, 18],
  3: [6, 22],
  4: [6, 26],
  5: [6, 30],
  6: [6, 34],
};

// GF(256) exp/log tables with primitive polynomial 0x11d
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const root = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], root);
    }
    poly = next;
  }
  return poly;
}

function rsComputeRemainder(data: Uint8Array, ecLen: number): Uint8Array {
  const gen = rsGeneratorPoly(ecLen);
  const rem = new Uint8Array(ecLen);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ rem[0];
    rem.copyWithin(0, 1);
    rem[ecLen - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecLen; j++) {
        rem[j] ^= gfMul(gen[j + 1], factor);
      }
    }
  }
  return rem;
}

function encodeQrDataCodewords(bytes: Uint8Array, version: number): Uint8Array {
  const spec = QR_SPECS_M[version];
  const totalData = spec.g1Blocks * spec.g1Data + spec.g2Blocks * spec.g2Data;
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) {
      bits.push((val >>> i) & 1);
    }
  };

  pushBits(0b0100, 4);
  pushBits(bytes.length, 8);
  for (let i = 0; i < bytes.length; i++) {
    pushBits(bytes[i], 8);
  }
  const maxBits = totalData * 8;
  for (let i = 0; i < 4 && bits.length < maxBits; i++) {
    bits.push(0);
  }
  while (bits.length % 8 !== 0) {
    bits.push(0);
  }
  const out: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
    out.push(b);
  }
  let toggle = false;
  while (out.length < totalData) {
    out.push(toggle ? 0x11 : 0xec);
    toggle = !toggle;
  }
  return new Uint8Array(out);
}

function buildFinalCodewords(data: Uint8Array, version: number): Uint8Array {
  const spec = QR_SPECS_M[version];
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;

  for (let i = 0; i < spec.g1Blocks; i++) {
    const blk = data.slice(offset, offset + spec.g1Data);
    offset += spec.g1Data;
    dataBlocks.push(blk);
    ecBlocks.push(rsComputeRemainder(blk, spec.ecPerBlock));
  }
  for (let i = 0; i < spec.g2Blocks; i++) {
    const blk = data.slice(offset, offset + spec.g2Data);
    offset += spec.g2Data;
    dataBlocks.push(blk);
    ecBlocks.push(rsComputeRemainder(blk, spec.ecPerBlock));
  }

  const maxDataLen = Math.max(...dataBlocks.map((b) => b.length));
  const finalBytes: number[] = [];
  for (let i = 0; i < maxDataLen; i++) {
    for (const blk of dataBlocks) {
      if (i < blk.length) finalBytes.push(blk[i]);
    }
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (const ec of ecBlocks) {
      finalBytes.push(ec[i]);
    }
  }
  return new Uint8Array(finalBytes);
}

function computeFormatBits(ecLevelM: number, mask: number): number {
  const data = (ecLevelM << 3) | mask;
  let d = data << 10;
  const poly = 0b10100110111;
  for (let i = 14; i >= 10; i--) {
    if ((d >>> i) & 1) d ^= poly << (i - 10);
  }
  return ((data << 10) | d) ^ 0b101010000010010;
}

function generateQrMatrix(text: string): {size: number; modules: boolean[][]} | null {
  const bytes = new TextEncoder().encode(text);
  let version = 0;
  for (let v = 1; v <= 6; v++) {
    if (bytes.length <= QR_VERSION_CAPACITY_M[v]) {
      version = v;
      break;
    }
  }
  if (version === 0) return null;

  const size = version * 4 + 17;
  const baseModules: boolean[][] = Array.from({length: size}, () => Array<boolean>(size).fill(false));
  const reserved: boolean[][] = Array.from({length: size}, () => Array<boolean>(size).fill(false));

  const setModule = (r: number, c: number, dark: boolean, lock = true) => {
    if (r < 0 || r >= size || c < 0 || c >= size) return;
    baseModules[r][c] = dark;
    if (lock) reserved[r][c] = true;
  };

  const drawFinder = (top: number, left: number) => {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const rr = top + r;
        const cc = left + c;
        if (rr < 0 || rr >= size || cc < 0 || cc >= size) continue;
        const inBorder = r === 0 || r === 6 || c === 0 || c === 6;
        const inCenter = r >= 2 && r <= 4 && c >= 2 && c <= 4;
        const inSep = r === -1 || r === 7 || c === -1 || c === 7;
        setModule(rr, cc, !inSep && (inBorder || inCenter), true);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  for (let i = 8; i < size - 8; i++) {
    const dark = i % 2 === 0;
    if (!reserved[6][i]) setModule(6, i, dark, true);
    if (!reserved[i][6]) setModule(i, 6, dark, true);
  }

  const centers = QR_ALIGNMENT_CENTERS[version];
  for (const r of centers) {
    for (const c of centers) {
      if (reserved[r][c]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
          setModule(r + dr, c + dc, dark, true);
        }
      }
    }
  }

  for (let i = 0; i < 9; i++) {
    if (i < size) {
      reserved[8][i] = true;
      reserved[i][8] = true;
    }
  }
  for (let i = 0; i < 8; i++) {
    reserved[8][size - 1 - i] = true;
    reserved[size - 1 - i][8] = true;
  }
  setModule(size - 8, 8, true, true);

  const dataCodewords = encodeQrDataCodewords(bytes, version);
  const codewords = buildFinalCodewords(dataCodewords, version);
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  let goingUp = true;

  for (let col = size - 1; col >= 1; col -= 2) {
    if (col === 6) col--;
    for (let step = 0; step < size; step++) {
      const r = goingUp ? size - 1 - step : step;
      for (let dx = 0; dx < 2; dx++) {
        const c = col - dx;
        if (reserved[r][c]) continue;
        let bit = false;
        if (bitIdx < totalBits) {
          bit = ((codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1) === 1;
          bitIdx++;
        }
        baseModules[r][c] = bit;
      }
    }
    goingUp = !goingUp;
  }

  const maskFn = (mask: number, r: number, c: number): boolean => {
    switch (mask) {
      case 0: return (r + c) % 2 === 0;
      case 1: return r % 2 === 0;
      case 2: return c % 3 === 0;
      case 3: return (r + c) % 3 === 0;
      case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
      case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
      case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
      default: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    }
  };

  const applyFormatInfo = (mat: boolean[][], mask: number) => {
    const format = computeFormatBits(0b00, mask);
    for (let i = 0; i <= 5; i++) mat[8][i] = ((format >>> i) & 1) === 1;
    mat[8][7] = ((format >>> 6) & 1) === 1;
    mat[8][8] = ((format >>> 7) & 1) === 1;
    mat[7][8] = ((format >>> 8) & 1) === 1;
    for (let i = 9; i < 15; i++) mat[14 - i][8] = ((format >>> i) & 1) === 1;
    for (let i = 0; i <= 7; i++) mat[size - 1 - i][8] = ((format >>> i) & 1) === 1;
    for (let i = 8; i < 15; i++) mat[8][size - 15 + i] = ((format >>> i) & 1) === 1;
  };

  const penaltyScore = (mat: boolean[][]): number => {
    let score = 0;
    for (let r = 0; r < size; r++) {
      let run = 1;
      for (let c = 1; c < size; c++) {
        if (mat[r][c] === mat[r][c - 1]) {
          run++;
        } else {
          if (run >= 5) score += 3 + (run - 5);
          run = 1;
        }
      }
      if (run >= 5) score += 3 + (run - 5);
    }
    for (let c = 0; c < size; c++) {
      let run = 1;
      for (let r = 1; r < size; r++) {
        if (mat[r][c] === mat[r - 1][c]) {
          run++;
        } else {
          if (run >= 5) score += 3 + (run - 5);
          run = 1;
        }
      }
      if (run >= 5) score += 3 + (run - 5);
    }
    for (let r = 0; r < size - 1; r++) {
      for (let c = 0; c < size - 1; c++) {
        const v = mat[r][c];
        if (v === mat[r][c + 1] && v === mat[r + 1][c] && v === mat[r + 1][c + 1]) {
          score += 3;
        }
      }
    }
    let darkCount = 0;
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (mat[r][c]) darkCount++;
      }
    }
    const pct = (darkCount * 100) / (size * size);
    score += Math.floor(Math.abs(pct - 50) / 5) * 10;
    return score;
  };

  let bestScore = Infinity;
  let bestMat = baseModules;
  for (let mask = 0; mask < 8; mask++) {
    const candidate = baseModules.map((row) => row.slice());
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!reserved[r][c] && maskFn(mask, r, c)) {
          candidate[r][c] = !candidate[r][c];
        }
      }
    }
    applyFormatInfo(candidate, mask);
    const sc = penaltyScore(candidate);
    if (sc < bestScore) {
      bestScore = sc;
      bestMat = candidate;
    }
  }
  return {size, modules: bestMat};
}

// ---------------------------------------------------------------------------
// Minimal JPEG Dimension Parser for PDF /DCTDecode XObject
// ---------------------------------------------------------------------------

interface JpegMeta {
  width: number;
  height: number;
  components: number;
}

function parseJpegMeta(bytes: Uint8Array): JpegMeta | null {
  if (bytes.length < 16 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 4 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset++;
      continue;
    }
    while (offset < bytes.length && bytes[offset] === 0xff) offset++;
    if (offset >= bytes.length) break;
    const marker = bytes[offset++];
    if (marker === 0xd9 || marker === 0xda) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (offset + 2 > bytes.length) break;
    const len = (bytes[offset] << 8) | bytes[offset + 1];
    if (len < 2 || offset + len > bytes.length) break;
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      if (len < 8) return null;
      const height = (bytes[offset + 3] << 8) | bytes[offset + 4];
      const width = (bytes[offset + 5] << 8) | bytes[offset + 6];
      const components = bytes[offset + 7];
      if (width > 0 && height > 0 && (components === 1 || components === 3)) {
        return {width, height, components};
      }
      return null;
    }
    offset += len;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Ethiopian & Gregorian Date Helpers (offline, pure-TS)
// ---------------------------------------------------------------------------

const ETHIOPIAN_MONTHS = [
  'Meskerem',
  'Tikimt',
  'Hidar',
  'Tahsas',
  'Tir',
  'Yekatit',
  'Megabit',
  'Miazia',
  'Ginbot',
  'Sene',
  'Hamle',
  'Nehase',
  'Pagume',
];

const GC_MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const JDN_EPOCH_ETHIOPIAN = 1723856;

function gregorianToJDN(year: number, month: number, day: number): number {
  const a = Math.floor((14 - month) / 12);
  const y = year + 4800 - a;
  const m = month + 12 * a - 3;
  return (
    day +
    Math.floor((153 * m + 2) / 5) +
    365 * y +
    Math.floor(y / 4) -
    Math.floor(y / 100) +
    Math.floor(y / 400) -
    32045
  );
}

function formatDualEcGc(dateInput?: string): {ec: string; gc: string} {
  const parsed = dateInput ? new Date(dateInput) : new Date();
  const safe = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
  const jdn = gregorianToJDN(safe.getUTCFullYear(), safe.getUTCMonth() + 1, safe.getUTCDate());
  const r = (jdn - JDN_EPOCH_ETHIOPIAN) % 1461;
  const rNorm = r < 0 ? r + 1461 : r;
  const n = (rNorm % 365) + 365 * Math.floor(rNorm / 1460);
  const ecYear =
    4 * Math.floor((jdn - JDN_EPOCH_ETHIOPIAN) / 1461) +
    Math.floor(rNorm / 365) -
    Math.floor(rNorm / 1460);
  const ecMonth = Math.floor(n / 30) + 1;
  const ecDay = (n % 30) + 1;
  const ecMonthName = ETHIOPIAN_MONTHS[Math.min(Math.max(ecMonth - 1, 0), 12)];
  const gcDay = String(safe.getUTCDate()).padStart(2, '0');
  const gcMon = GC_MONTHS_SHORT[safe.getUTCMonth()];
  const gcYear = safe.getUTCFullYear();
  return {
    ec: `${ecMonthName} ${ecDay}, ${ecYear} E.C.`,
    gc: `${gcDay} ${gcMon} ${gcYear} G.C.`,
  };
}

function computeAgeLabel(dob?: string, explicitAge?: number | string): string {
  if (explicitAge !== undefined && explicitAge !== null && String(explicitAge).trim()) {
    const clean = String(explicitAge).trim().replace(/[^0-9]/g, '');
    if (clean) return `${clean} yrs`;
  }
  if (!dob || !dob.trim()) return '--';
  const d = new Date(dob);
  if (Number.isNaN(d.getTime())) return '--';
  const now = new Date();
  let age = now.getUTCFullYear() - d.getUTCFullYear();
  const mDiff = now.getUTCMonth() - d.getUTCMonth();
  if (mDiff < 0 || (mDiff === 0 && now.getUTCDate() < d.getUTCDate())) age--;
  if (age < 4 || age > 100) return '--';
  return `${age} yrs`;
}

function formatGroupedDigits(raw: string | undefined, groupSize: number, maxLen: number): string {
  const digits = (raw || '').replace(/\D+/g, '').slice(0, maxLen);
  if (!digits) return '';
  const groups: string[] = [];
  for (let i = 0; i < digits.length; i += groupSize) {
    groups.push(digits.slice(i, i + groupSize));
  }
  return groups.join(' ');
}

function buildSanitizedAddressRows(
  parts?: StudentIdAddressParts | null,
  fallback?: string,
): Array<[string, string]> {
  const sanitized = {
    region: (parts?.region || '').trim(),
    zone: (parts?.zone || '').trim(),
    woreda: (parts?.woreda || '').trim(),
    town: (parts?.town || '').trim(),
    kebele: (parts?.kebele || '').trim(),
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
  const rows: Array<[string, string]> = [];
  if (sanitized.region) rows.push(['REGION', sanitized.region]);
  if (sanitized.zone) rows.push(['ZONE', sanitized.zone]);
  if (sanitized.woreda) rows.push(['WOREDA', sanitized.woreda]);
  if (sanitized.town) rows.push(['TOWN', sanitized.town]);
  if (sanitized.kebele) rows.push(['KEBELE', sanitized.kebele]);

  if (rows.length === 0 && fallback && fallback.trim()) {
    return [];
  }
  if (rows.length === 0) {
    return [
      ['REGION', 'Oromia'],
      ['ZONE', 'West Arsi'],
      ['WOREDA', 'Kore'],
    ];
  }
  return rows.slice(0, 4);
}

// ---------------------------------------------------------------------------
// PDF Drawing Helpers
// ---------------------------------------------------------------------------

function toPdfAscii(raw: string, maxLen = 80): string {
  const cleaned = raw
    .replace(/\u2022/g, ' - ')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\u00d7/g, 'x')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7e]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
  return cleaned
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function rawCleanAscii(raw: string, maxLen = 80): string {
  return raw
    .replace(/\u2022/g, ' - ')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\u00d7/g, 'x')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7e]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function pdfEscape(ascii: string): string {
  return ascii.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function asciiToBytes(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
  return out;
}

function concatBytes(chunks: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

function fmt(n: number): string {
  return n.toFixed(2).replace(/\.00$/, '');
}

function estimateTextWidth(text: string, fontSize: number, bold = false): number {
  const avgFactor = bold ? 0.56 : 0.51;
  return text.length * fontSize * avgFactor;
}

function textCentered(
  cmds: string[],
  font: '/F1' | '/F2',
  fontSize: number,
  colorCmd: string,
  centerX: number,
  y: number,
  raw: string,
  maxLen = 80,
): void {
  const clean = rawCleanAscii(raw, maxLen);
  const w = estimateTextWidth(clean, fontSize, font === '/F2');
  cmds.push(`BT ${font} ${fmt(fontSize)} Tf ${colorCmd}`);
  cmds.push(`${fmt(centerX - w / 2)} ${fmt(y)} Td (${pdfEscape(clean)}) Tj ET`);
}

function circlePath(cx: number, cy: number, r: number): string {
  const k = 0.55228475 * r;
  return (
    `${fmt(cx)} ${fmt(cy - r)} m ` +
    `${fmt(cx + k)} ${fmt(cy - r)} ${fmt(cx + r)} ${fmt(cy - k)} ${fmt(cx + r)} ${fmt(cy)} c ` +
    `${fmt(cx + r)} ${fmt(cy + k)} ${fmt(cx + k)} ${fmt(cy + r)} ${fmt(cx)} ${fmt(cy + r)} c ` +
    `${fmt(cx - k)} ${fmt(cy + r)} ${fmt(cx - r)} ${fmt(cy + k)} ${fmt(cx - r)} ${fmt(cy)} c ` +
    `${fmt(cx - r)} ${fmt(cy - k)} ${fmt(cx - k)} ${fmt(cy - r)} ${fmt(cx)} ${fmt(cy - r)} c`
  );
}

function roundedRectPath(x: number, y: number, w: number, h: number, r: number): string {
  const rr = Math.min(r, w / 2, h / 2);
  const k = 0.55228475 * rr;
  return (
    `${fmt(x + rr)} ${fmt(y)} m ` +
    `${fmt(x + w - rr)} ${fmt(y)} l ` +
    `${fmt(x + w - rr + k)} ${fmt(y)} ${fmt(x + w)} ${fmt(y + rr - k)} ${fmt(x + w)} ${fmt(y + rr)} c ` +
    `${fmt(x + w)} ${fmt(y + h - rr)} l ` +
    `${fmt(x + w)} ${fmt(y + h - rr + k)} ${fmt(x + w - rr + k)} ${fmt(y + h)} ${fmt(x + w - rr)} ${fmt(y + h)} c ` +
    `${fmt(x + rr)} ${fmt(y + h)} l ` +
    `${fmt(x + rr - k)} ${fmt(y + h)} ${fmt(x)} ${fmt(y + h - rr + k)} ${fmt(x)} ${fmt(y + h - rr)} c ` +
    `${fmt(x)} ${fmt(y + rr)} l ` +
    `${fmt(x)} ${fmt(y + rr - k)} ${fmt(x + rr - k)} ${fmt(y)} ${fmt(x + rr)} ${fmt(y)} c`
  );
}

function wrapTextAscii(text: string, maxChars: number, maxLines = 2): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const w of words) {
    if (!current) {
      current = w;
    } else if (current.length + 1 + w.length <= maxChars) {
      current += ` ${w}`;
    } else {
      lines.push(current);
      current = w;
      if (lines.length >= maxLines) break;
    }
  }
  if (current && lines.length < maxLines) lines.push(current);
  return lines.length > 0 ? lines : [text.slice(0, maxChars)];
}

function getInitials(name: string): string {
  const parts = rawCleanAscii(name, 60)
    .replace(/[^A-Za-z0-9 ]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'BB';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

function drawCrestEmblem(cmds: string[], cx: number, cy: number, r: number): void {
  // Outer gold ring
  cmds.push('0.851 0.608 0.149 rg');
  cmds.push(`${circlePath(cx, cy, r)} f`);
  // Deep navy inner disc
  cmds.push('0.043 0.145 0.271 rg');
  cmds.push(`${circlePath(cx, cy, r * 0.84)} f`);
  // Thin gold inner ring
  cmds.push('q 0.945 0.816 0.451 RG 0.45 w');
  cmds.push(`${circlePath(cx, cy, r * 0.72)} S Q`);
  // Rising sun arc + rays
  cmds.push('0.961 0.745 0.212 rg');
  cmds.push(`${circlePath(cx, cy + r * 0.05, r * 0.28)} f`);
  cmds.push('q 0.961 0.745 0.212 RG 0.65 w');
  for (let i = -2; i <= 2; i++) {
    const angle = Math.PI / 2 + i * 0.42;
    const x1 = cx + Math.cos(angle) * r * 0.34;
    const y1 = cy + r * 0.05 + Math.sin(angle) * r * 0.34;
    const x2 = cx + Math.cos(angle) * r * 0.56;
    const y2 = cy + r * 0.05 + Math.sin(angle) * r * 0.56;
    cmds.push(`${fmt(x1)} ${fmt(y1)} m ${fmt(x2)} ${fmt(y2)} l S`);
  }
  cmds.push('Q');
  // Open ivory book base
  cmds.push('0.98 0.97 0.93 rg');
  cmds.push(
    `${fmt(cx)} ${fmt(cy - r * 0.40)} m ` +
      `${fmt(cx - r * 0.46)} ${fmt(cy - r * 0.26)} l ` +
      `${fmt(cx - r * 0.46)} ${fmt(cy - r * 0.04)} l ` +
      `${fmt(cx)} ${fmt(cy - r * 0.16)} l f`,
  );
  cmds.push(
    `${fmt(cx)} ${fmt(cy - r * 0.40)} m ` +
      `${fmt(cx + r * 0.46)} ${fmt(cy - r * 0.26)} l ` +
      `${fmt(cx + r * 0.46)} ${fmt(cy - r * 0.04)} l ` +
      `${fmt(cx)} ${fmt(cy - r * 0.16)} l f`,
  );
  // Subtle torch flame dot
  cmds.push('0.851 0.608 0.149 rg');
  cmds.push(`${circlePath(cx, cy + r * 0.42, r * 0.10)} f`);
}

function drawSchoolStampSeal(cmds: string[], sx: number, sy: number, r: number): void {
  cmds.push('q');
  // Soft royal-ink official stamp
  cmds.push('0.094 0.220 0.490 RG 0.85 w');
  cmds.push(`${circlePath(sx, sy, r)} S`);
  cmds.push('0.45 w');
  cmds.push(`${circlePath(sx, sy, r - 2.0)} S`);
  cmds.push('[1.5 1.2] 0 d 0.35 w');
  cmds.push(`${circlePath(sx, sy, r - 4.2)} S`);
  cmds.push('[] 0 d');

  // Horizontal band ticks
  cmds.push('0.5 w');
  cmds.push(`${fmt(sx - r + 3)} ${fmt(sy + 3.2)} m ${fmt(sx + r - 3)} ${fmt(sy + 3.2)} l S`);
  cmds.push(`${fmt(sx - r + 3)} ${fmt(sy - 3.2)} m ${fmt(sx + r - 3)} ${fmt(sy - 3.2)} l S`);

  textCentered(cmds, '/F2', 3.0, '0.094 0.220 0.490 rg', sx, sy + 6.8, 'BIFTU BARI', 16);
  textCentered(cmds, '/F2', 3.3, '0.094 0.220 0.490 rg', sx, sy - 1.1, 'OFFICIAL', 12);
  textCentered(cmds, '/F1', 2.7, '0.094 0.220 0.490 rg', sx, sy - 8.4, 'KORE WOREDA', 16);
  cmds.push('Q');
}

function drawCardFrameAndCropMarks(
  cmds: string[],
  label: string,
  x: number,
  y: number,
  w: number,
  h: number,
  mmToPt: number,
): void {
  // Label above card
  cmds.push('BT /F2 7.5 Tf 0.278 0.333 0.412 rg');
  cmds.push(`${fmt(x)} ${fmt(y + h + 8.5)} Td (${toPdfAscii(label, 64)}) Tj ET`);

  // Dashed scissor border (0.5mm outside card)
  const pad = 0.5 * mmToPt;
  cmds.push('q 0.392 0.455 0.545 RG 0.65 w [4.5 4] 0 d');
  cmds.push(`${fmt(x - pad)} ${fmt(y - pad)} ${fmt(w + pad * 2)} ${fmt(h + pad * 2)} re S Q`);

  // 3.18mm corner crop ticks with 2mm gap
  const tick = 3.18 * mmToPt;
  const gap = 2.0 * mmToPt;
  cmds.push('q 0.059 0.090 0.165 RG 0.75 w');
  // Bottom-left
  cmds.push(`${fmt(x - gap - tick)} ${fmt(y)} m ${fmt(x - gap)} ${fmt(y)} l S`);
  cmds.push(`${fmt(x)} ${fmt(y - gap - tick)} m ${fmt(x)} ${fmt(y - gap)} l S`);
  // Bottom-right
  cmds.push(`${fmt(x + w + gap)} ${fmt(y)} m ${fmt(x + w + gap + tick)} ${fmt(y)} l S`);
  cmds.push(`${fmt(x + w)} ${fmt(y - gap - tick)} m ${fmt(x + w)} ${fmt(y - gap)} l S`);
  // Top-left
  cmds.push(`${fmt(x - gap - tick)} ${fmt(y + h)} m ${fmt(x - gap)} ${fmt(y + h)} l S`);
  cmds.push(`${fmt(x)} ${fmt(y + h + gap)} m ${fmt(x)} ${fmt(y + h + gap + tick)} l S`);
  // Top-right
  cmds.push(`${fmt(x + w + gap)} ${fmt(y + h)} m ${fmt(x + w + gap + tick)} ${fmt(y + h)} l S`);
  cmds.push(`${fmt(x + w)} ${fmt(y + h + gap)} m ${fmt(x + w)} ${fmt(y + h + gap + tick)} l S`);
  cmds.push('Q');
}

// ---------------------------------------------------------------------------
// Main Two-Sided ISO/IEC 7810 ID-1 Print Sheet Builder
// ---------------------------------------------------------------------------

export function buildStudentIdCardPdf(input: StudentIdPdfInput): Uint8Array {
  const MM = 72 / 25.4; // 2.83464567 pt/mm

  // A4 Portrait (210mm x 297mm = 595.28 x 841.89 pt)
  const pageW = 595.28;
  const pageH = 841.89;

  // Exact ISO/IEC 7810 ID-1 dimensions (85.60mm x 53.98mm)
  const cardW = 85.6 * MM; // 242.65 pt
  const cardH = 53.98 * MM; // 153.01 pt
  const cardX = (pageW - cardW) / 2;

  const frontTopFromTopMm = 64;
  const gapMm = 18;
  const frontY = pageH - frontTopFromTopMm * MM - cardH;
  const backY = frontY - gapMm * MM - cardH;

  const schoolName = (input.schoolName || 'Biftu Bari Secondary School').trim();
  const schoolNameUpper = schoolName.toUpperCase();
  const schoolNameOromo = (input.schoolNameOromo || 'M.B. Sad. 2ffaa Biiftuu Barii').trim();

  // Compute issued & valid dual dates
  const issuedIso = (input.issuedAt || '').trim() || new Date().toISOString().slice(0, 10);
  const baseIssuedDate = new Date(issuedIso);
  const safeBase = Number.isNaN(baseIssuedDate.getTime()) ? new Date() : baseIssuedDate;
  const defaultValidDate = new Date(safeBase.getTime());
  defaultValidDate.setUTCFullYear(defaultValidDate.getUTCFullYear() + 1);
  const validIso = (input.validUntil || '').trim() || defaultValidDate.toISOString().slice(0, 10);
  const issuedDual = formatDualEcGc(issuedIso);
  const validDual = formatDualEcGc(validIso);

  // Exception status pill only when non-active
  const cardSt = (input.cardStatus || 'Active').trim();
  const regSt = (input.registrationStatus || 'Active').trim();
  const statusText =
    cardSt === 'Revoked'
      ? 'REVOKED'
      : regSt === 'Transferred'
        ? 'TRANSFERRED'
        : regSt === 'Withdrawn'
          ? 'WITHDRAWN'
          : cardSt === 'Expired'
            ? 'EXPIRED'
            : 'ACTIVE';
  const showExceptionBadge = statusText !== 'ACTIVE';

  // Optional R2 JPEG portrait
  const portraitBytes =
    input.portraitJpegBytes && input.portraitJpegBytes.length > 0 ? input.portraitJpegBytes : null;
  const jpegMeta = portraitBytes ? parseJpegMeta(portraitBytes) : null;
  const hasJpeg = Boolean(portraitBytes && jpegMeta);

  // Colors (RGB 0..1)
  const NAVY = '0.043 0.145 0.271'; // #0B2545
  const NAVY_DEEP = '0.027 0.106 0.200'; // #071B33
  const NAVY_STRIP = '0.043 0.231 0.549'; // #0B3B8C
  const GOLD = '0.851 0.608 0.149'; // #D99B26
  const SLATE_LBL = '0.392 0.455 0.545'; // #64748B
  const INK = '0.059 0.090 0.165'; // #0F172A
  const GREEN = '0.082 0.502 0.239'; // #15803D

  const cmds: string[] = [];

  // Pure white sheet background
  cmds.push('1 1 1 rg');
  cmds.push(`0 0 ${fmt(pageW)} ${fmt(pageH)} re f`);

  // Sheet title header
  textCentered(
    cmds,
    '/F2',
    11.5,
    `${NAVY} rg`,
    pageW / 2,
    pageH - 22 * MM,
    `${schoolName} - ISO/IEC 7810 ID-1 Print Sheet`,
    96,
  );
  textCentered(
    cmds,
    '/F1',
    8.2,
    `${SLATE_LBL} rg`,
    pageW / 2,
    pageH - 28 * MM,
    'Print at 100% / Actual Size (Do not scale to fit). Cut along dashed lines.',
    100,
  );
  // Subtle header accent rule
  cmds.push(`q ${GOLD} RG 1.1 w`);
  cmds.push(`${fmt(cardX - 40)} ${fmt(pageH - 32.5 * MM)} m ${fmt(cardX + cardW + 40)} ${fmt(pageH - 32.5 * MM)} l S Q`);

  // -------------------------------------------------------------------------
  // FRONT SIDE (85.60mm x 53.98mm)
  // -------------------------------------------------------------------------
  drawCardFrameAndCropMarks(
    cmds,
    'FRONT SIDE (85.60mm x 53.98mm)',
    cardX,
    frontY,
    cardW,
    cardH,
    MM,
  );

  // Subtle card body fill & faint guilloche security lines
  cmds.push('0.969 0.980 0.996 rg');
  cmds.push(`${fmt(cardX)} ${fmt(frontY)} ${fmt(cardW)} ${fmt(cardH)} re f`);
  cmds.push('q 0.89 0.92 0.96 RG 0.25 w');
  for (let i = 1; i <= 11; i++) {
    const gy = frontY + 23 + i * 8.4;
    cmds.push(`${fmt(cardX + 2)} ${fmt(gy)} m ${fmt(cardX + cardW - 2)} ${fmt(gy)} l S`);
  }
  cmds.push('Q');

  // Front Header bar
  const fHeaderH = 31;
  const fHeaderY = frontY + cardH - fHeaderH;
  cmds.push(`${NAVY} rg`);
  cmds.push(`${fmt(cardX)} ${fmt(fHeaderY)} ${fmt(cardW)} ${fmt(fHeaderH)} re f`);
  // Gold double trim under header
  cmds.push(`${GOLD} rg`);
  cmds.push(`${fmt(cardX)} ${fmt(fHeaderY - 2.0)} ${fmt(cardW)} 2.0 re f`);
  cmds.push('0.98 0.95 0.86 rg');
  cmds.push(`${fmt(cardX)} ${fmt(fHeaderY - 2.6)} ${fmt(cardW)} 0.6 re f`);

  // Circular gold crest emblem on left of header
  drawCrestEmblem(cmds, cardX + 18, fHeaderY + fHeaderH / 2, 10.6);

  // School name & Oromo subtitle
  cmds.push(`BT /F2 6.6 Tf 1 1 1 rg ${fmt(cardX + 33)} ${fmt(fHeaderY + 19.2)} Td (${toPdfAscii(schoolNameUpper, 34)}) Tj ET`);
  cmds.push(`BT /F1 5.1 Tf 0.945 0.831 0.541 rg ${fmt(cardX + 33)} ${fmt(fHeaderY + 11.4)} Td (${toPdfAscii(schoolNameOromo, 38)}) Tj ET`);
  cmds.push(`BT /F1 3.9 Tf 0.80 0.85 0.92 rg ${fmt(cardX + 33)} ${fmt(fHeaderY + 4.8)} Td (KORE - WEST ARSI - OROMIA) Tj ET`);

  // Top-right rounded enrollmentId pill
  const idPillW = 63;
  const idPillH = 14.5;
  const idPillX = cardX + cardW - idPillW - 7.5;
  const idPillY = fHeaderY + (fHeaderH - idPillH) / 2;
  cmds.push(`${NAVY_DEEP} rg ${GOLD} RG 0.85 w`);
  cmds.push(`${roundedRectPath(idPillX, idPillY, idPillW, idPillH, 7.2)} B`);
  textCentered(
    cmds,
    '/F2',
    5.6,
    '1 1 1 rg',
    idPillX + idPillW / 2,
    idPillY + 5.1,
    input.enrollmentId,
    18,
  );

  // Left portrait box + STUDENT green badge underneath
  const photoW = 54;
  const photoH = 68;
  const photoX = cardX + 10;
  const photoY = frontY + 42.5;

  if (hasJpeg && jpegMeta) {
    cmds.push('0.94 0.96 0.99 rg');
    cmds.push(`${fmt(photoX)} ${fmt(photoY)} ${fmt(photoW)} ${fmt(photoH)} re f`);
    // Aspect-preserving cover-style fit centered cleanly inside portrait box
    const scale = Math.min(photoW / jpegMeta.width, photoH / jpegMeta.height);
    const drawW = jpegMeta.width * scale;
    const drawH = jpegMeta.height * scale;
    const drawX = photoX + (photoW - drawW) / 2;
    const drawY = photoY + (photoH - drawH) / 2;
    cmds.push('q');
    cmds.push(`${fmt(photoX)} ${fmt(photoY)} ${fmt(photoW)} ${fmt(photoH)} re W n`);
    cmds.push(`${fmt(drawW)} 0 0 ${fmt(drawH)} ${fmt(drawX)} ${fmt(drawY)} cm /Im0 Do`);
    cmds.push('Q');
  } else {
    cmds.push('0.886 0.910 0.941 rg');
    cmds.push(`${fmt(photoX)} ${fmt(photoY)} ${fmt(photoW)} ${fmt(photoH)} re f`);
    const initials = getInitials(input.fullName);
    textCentered(cmds, '/F2', 17, `${NAVY} rg`, photoX + photoW / 2, photoY + 30, initials, 3);
    textCentered(cmds, '/F1', 4.6, `${SLATE_LBL} rg`, photoX + photoW / 2, photoY + 12, 'STUDENT PHOTO', 15);
  }
  cmds.push(`${GOLD} RG 1.15 w`);
  cmds.push(`${fmt(photoX)} ${fmt(photoY)} ${fmt(photoW)} ${fmt(photoH)} re S`);

  // Green STUDENT role pill beneath portrait
  const roleY = frontY + 29.2;
  const roleH = 10.6;
  cmds.push(`${GREEN} rg`);
  cmds.push(`${roundedRectPath(photoX, roleY, photoW, roleH, 5.2)} f`);
  textCentered(cmds, '/F2', 5.4, '1 1 1 rg', photoX + photoW / 2, roleY + 3.4, 'STUDENT', 12);

  // Right details grid
  const infoX = cardX + 72;
  const infoW = cardW - 81;
  const cleanName = rawCleanAscii(input.fullName || input.enrollmentId, 48).toUpperCase();
  const nameLines = wrapTextAscii(cleanName, 24, 2);
  let curY = fHeaderY - 9.0;

  cmds.push(`BT /F1 3.9 Tf ${SLATE_LBL} rg ${fmt(infoX)} ${fmt(curY)} Td (FULL NAME) Tj ET`);
  curY -= nameLines.length > 1 ? 7.2 : 8.2;
  for (const ln of nameLines) {
    cmds.push(`BT /F2 ${nameLines.length > 1 ? '6.2' : '7.1'} Tf ${NAVY} rg ${fmt(infoX)} ${fmt(curY)} Td (${pdfEscape(ln)}) Tj ET`);
    curY -= nameLines.length > 1 ? 7.0 : 8.0;
  }
  curY += 1.5;
  cmds.push(`q 0.80 0.85 0.91 RG 0.45 w ${fmt(infoX)} ${fmt(curY)} m ${fmt(infoX + infoW)} ${fmt(curY)} l S Q`);

  // CLASS / STREAM
  const gradeClean = rawCleanAscii(input.grade || '--', 10).replace(/^grade\s*/i, '');
  const secClean = rawCleanAscii(input.section || '--', 6);
  const streamClean = rawCleanAscii(input.stream || 'General', 20);
  const classStreamLine = `Grade ${gradeClean}${secClean !== '--' ? secClean : ''} - ${streamClean}`;
  curY -= 6.8;
  cmds.push(`BT /F1 3.8 Tf ${SLATE_LBL} rg ${fmt(infoX)} ${fmt(curY)} Td (CLASS / STREAM) Tj ET`);
  curY -= 6.8;
  cmds.push(`BT /F2 5.9 Tf ${INK} rg ${fmt(infoX)} ${fmt(curY)} Td (${toPdfAscii(classStreamLine, 34)}) Tj ET`);

  // GENDER / AGE (compact 2-column row)
  const genderVal = rawCleanAscii(input.gender || '--', 10);
  const ageVal = computeAgeLabel(input.dateOfBirth, input.age);
  curY -= 9.5;
  cmds.push(`BT /F1 3.8 Tf ${SLATE_LBL} rg ${fmt(infoX)} ${fmt(curY)} Td (GENDER / AGE) Tj ET`);
  curY -= 6.8;
  cmds.push(`BT /F2 5.6 Tf ${INK} rg ${fmt(infoX)} ${fmt(curY)} Td (${toPdfAscii(`${genderVal}  |  ${ageVal}`, 26)}) Tj ET`);

  // FATHER / GUARDIAN
  const guardianVal = rawCleanAscii(input.guardianName || input.fatherName || '--', 36);
  curY -= 9.5;
  cmds.push(`BT /F1 3.8 Tf ${SLATE_LBL} rg ${fmt(infoX)} ${fmt(curY)} Td (FATHER / GUARDIAN) Tj ET`);
  curY -= 6.8;
  cmds.push(`BT /F2 5.6 Tf ${INK} rg ${fmt(infoX)} ${fmt(curY)} Td (${toPdfAscii(guardianVal, 32)}) Tj ET`);

  // FAYDA (FIN) strip — shown only if recorded on student record
  const groupedFin = formatGroupedDigits(input.fin, 4, 12);
  if (groupedFin) {
    const finY = frontY + 26.8;
    const finH = 11.4;
    cmds.push('0.918 0.945 0.988 rg');
    cmds.push(`${roundedRectPath(infoX, finY, infoW, finH, 2.2)} f`);
    cmds.push(`${NAVY_STRIP} rg`);
    cmds.push(`${fmt(infoX)} ${fmt(finY)} 2.5 ${fmt(finH)} re f`);
    cmds.push(`BT /F2 3.9 Tf ${SLATE_LBL} rg ${fmt(infoX + 6)} ${fmt(finY + 3.9)} Td (FAYDA \\(FIN\\)) Tj ET`);
    cmds.push(`BT /F2 5.8 Tf ${NAVY} rg ${fmt(infoX + 43)} ${fmt(finY + 3.6)} Td (${toPdfAscii(groupedFin, 18)}) Tj ET`);
  }

  // Front Bottom Navy Footer Bar
  const fFooterH = 22.5;
  cmds.push(`${NAVY} rg`);
  cmds.push(`${fmt(cardX)} ${fmt(frontY)} ${fmt(cardW)} ${fmt(fFooterH)} re f`);
  cmds.push(`${GOLD} rg`);
  cmds.push(`${fmt(cardX)} ${fmt(frontY + fFooterH)} ${fmt(cardW)} 1.6 re f`);

  const issuedColX = cardX + 10;
  const validColX = showExceptionBadge ? cardX + 94 : cardX + 126;
  cmds.push(`BT /F2 3.6 Tf 0.84 0.89 0.96 rg ${fmt(issuedColX)} ${fmt(frontY + 16.0)} Td (ISSUED DATE) Tj ET`);
  cmds.push(`BT /F2 5.2 Tf 1 1 1 rg ${fmt(issuedColX)} ${fmt(frontY + 9.8)} Td (${toPdfAscii(issuedDual.ec, 24)}) Tj ET`);
  cmds.push(`BT /F1 4.4 Tf 0.82 0.88 0.95 rg ${fmt(issuedColX)} ${fmt(frontY + 4.1)} Td (${toPdfAscii(issuedDual.gc, 20)}) Tj ET`);

  cmds.push(`BT /F2 3.6 Tf 0.84 0.89 0.96 rg ${fmt(validColX)} ${fmt(frontY + 16.0)} Td (VALID UNTIL) Tj ET`);
  cmds.push(`BT /F2 5.2 Tf 1 1 1 rg ${fmt(validColX)} ${fmt(frontY + 9.8)} Td (${toPdfAscii(validDual.ec, 24)}) Tj ET`);
  cmds.push(`BT /F1 4.4 Tf 0.82 0.88 0.95 rg ${fmt(validColX)} ${fmt(frontY + 4.1)} Td (${toPdfAscii(validDual.gc, 20)}) Tj ET`);

  if (showExceptionBadge) {
    const isWarn = statusText === 'TRANSFERRED';
    const badgeFill = isWarn ? '0.961 0.620 0.043' : '0.937 0.267 0.267';
    const bx = cardX + cardW - 60;
    const by = frontY + 5.2;
    cmds.push(`${badgeFill} rg`);
    cmds.push(`${roundedRectPath(bx, by, 52, 12, 6)} f`);
    textCentered(cmds, '/F2', 4.6, '1 1 1 rg', bx + 26, by + 4.2, statusText, 12);
  }

  // Front crisp outer border
  cmds.push(`${NAVY} RG 0.8 w`);
  cmds.push(`${fmt(cardX)} ${fmt(frontY)} ${fmt(cardW)} ${fmt(cardH)} re S`);

  // -------------------------------------------------------------------------
  // BACK SIDE (85.60mm x 53.98mm)
  // -------------------------------------------------------------------------
  drawCardFrameAndCropMarks(
    cmds,
    'BACK SIDE (85.60mm x 53.98mm)',
    cardX,
    backY,
    cardW,
    cardH,
    MM,
  );

  // Card body fill + faint security lines
  cmds.push('0.969 0.980 0.996 rg');
  cmds.push(`${fmt(cardX)} ${fmt(backY)} ${fmt(cardW)} ${fmt(cardH)} re f`);
  cmds.push('q 0.89 0.92 0.96 RG 0.25 w');
  for (let i = 1; i <= 11; i++) {
    const gy = backY + 20 + i * 9.5;
    cmds.push(`${fmt(cardX + 2)} ${fmt(gy)} m ${fmt(cardX + cardW - 2)} ${fmt(gy)} l S`);
  }
  cmds.push('Q');

  // Back Top Navy Bar
  const bHeaderH = 16.5;
  const bHeaderY = backY + cardH - bHeaderH;
  cmds.push(`${NAVY} rg`);
  cmds.push(`${fmt(cardX)} ${fmt(bHeaderY)} ${fmt(cardW)} ${fmt(bHeaderH)} re f`);
  cmds.push(`${GOLD} rg`);
  cmds.push(`${fmt(cardX)} ${fmt(bHeaderY - 1.5)} ${fmt(cardW)} 1.5 re f`);
  textCentered(
    cmds,
    '/F2',
    4.9,
    '1 1 1 rg',
    cardX + cardW / 2,
    bHeaderY + 6.0,
    'OFFICIAL VERIFICATION - KORE WOREDA, WEST ARSI',
    60,
  );

  // Left vector ISO/IEC 18004 QR box + enrollmentId + SCAN TO VERIFY
  const qrSize = 66;
  const qrX = cardX + 10;
  const qrY = backY + 58;
  cmds.push(`1 1 1 rg ${NAVY} RG 0.65 w`);
  cmds.push(`${roundedRectPath(qrX, qrY, qrSize, qrSize, 3.0)} B`);

  const qr = generateQrMatrix(input.verifyUrl);
  if (qr) {
    const quiet = 2;
    const modSize = qrSize / (qr.size + quiet * 2);
    cmds.push(`${INK} rg`);
    for (let r = 0; r < qr.size; r++) {
      for (let c = 0; c < qr.size; c++) {
        if (!qr.modules[r][c]) continue;
        const mx = qrX + (c + quiet) * modSize;
        const my = qrY + qrSize - (r + quiet + 1) * modSize;
        cmds.push(`${fmt(mx)} ${fmt(my)} ${fmt(modSize)} ${fmt(modSize)} re f`);
      }
    }
  } else {
    textCentered(cmds, '/F1', 5.0, `${SLATE_LBL} rg`, qrX + qrSize / 2, qrY + qrSize / 2 - 2, 'VERIFY QR', 12);
  }
  textCentered(cmds, '/F2', 5.1, `${NAVY} rg`, qrX + qrSize / 2, qrY - 8.5, input.enrollmentId, 18);
  textCentered(cmds, '/F2', 3.9, `${SLATE_LBL} rg`, qrX + qrSize / 2, qrY - 14.5, 'SCAN TO VERIFY', 16);

  // Subtle vertical divider between QR and details
  cmds.push(`q 0.80 0.85 0.91 RG 0.45 w ${fmt(cardX + 82)} ${fmt(backY + 26)} m ${fmt(cardX + 82)} ${fmt(bHeaderY - 7)} l S Q`);

  // Right Details Block
  const bx = cardX + 88;
  const bw = cardW - 96;
  let by = bHeaderY - 9.5;

  // MOTHER'S FULL NAME
  cmds.push(`BT /F2 3.8 Tf ${SLATE_LBL} rg ${fmt(bx)} ${fmt(by)} Td (MOTHER'S FULL NAME) Tj ET`);
  by -= 7.5;
  cmds.push(`BT /F2 5.9 Tf ${INK} rg ${fmt(bx)} ${fmt(by)} Td (${toPdfAscii(input.motherName || '--', 34)}) Tj ET`);
  by -= 3.6;
  cmds.push(`q 0.80 0.85 0.91 RG 0.4 w ${fmt(bx)} ${fmt(by)} m ${fmt(bx + bw)} ${fmt(by)} l S Q`);

  // RESIDENTIAL ADDRESS
  by -= 6.8;
  cmds.push(`BT /F2 3.8 Tf ${SLATE_LBL} rg ${fmt(bx)} ${fmt(by)} Td (RESIDENTIAL ADDRESS) Tj ET`);
  const addrRows = buildSanitizedAddressRows(input.addressParts, input.address);
  if (addrRows.length > 0) {
    by -= 6.2;
    for (const [k, v] of addrRows) {
      cmds.push(`BT /F2 3.5 Tf ${SLATE_LBL} rg ${fmt(bx)} ${fmt(by)} Td (${toPdfAscii(k, 10)}) Tj ET`);
      cmds.push(`BT /F1 4.6 Tf ${INK} rg ${fmt(bx + 29)} ${fmt(by)} Td (${toPdfAscii(v, 30)}) Tj ET`);
      by -= 6.0;
    }
    by += 2.0;
  } else {
    const addrLines = wrapTextAscii(rawCleanAscii(input.address || 'Oromia, West Arsi Zone, Kore Woreda', 76), 34, 2);
    by -= 6.5;
    for (const ln of addrLines) {
      cmds.push(`BT /F1 4.7 Tf ${INK} rg ${fmt(bx)} ${fmt(by)} Td (${pdfEscape(ln)}) Tj ET`);
      by -= 6.0;
    }
    by += 2.0;
  }
  by = Math.min(by, backY + 76);
  cmds.push(`q 0.80 0.85 0.91 RG 0.4 w ${fmt(bx)} ${fmt(by)} m ${fmt(bx + bw)} ${fmt(by)} l S Q`);

  // EMERGENCY CONTACT
  by -= 6.8;
  cmds.push(`BT /F2 3.8 Tf ${SLATE_LBL} rg ${fmt(bx)} ${fmt(by)} Td (EMERGENCY CONTACT) Tj ET`);
  by -= 7.2;
  const emCombined = input.emergencyContact?.trim()
    ? input.emergencyContact.trim()
    : [input.emergencyContactName || input.guardianName, input.emergencyContactNumber]
        .filter((s) => s && s.trim())
        .join(' - ') || '--';
  cmds.push(`BT /F2 5.2 Tf ${INK} rg ${fmt(bx)} ${fmt(by)} Td (${toPdfAscii(emCombined, 38)}) Tj ET`);

  // Lower Seal & Director Signature band
  drawSchoolStampSeal(cmds, cardX + 109, backY + 37.5, 14.5);

  const sigX1 = cardX + 135;
  const sigX2 = cardX + cardW - 10;
  const sigY = backY + 33.5;
  // Subtle stylized signature wave
  cmds.push('q 0.043 0.145 0.271 RG 0.65 w');
  cmds.push(
    `${fmt(sigX1 + 10)} ${fmt(sigY + 3.5)} m ` +
      `${fmt(sigX1 + 22)} ${fmt(sigY + 11.5)} ${fmt(sigX1 + 30)} ${fmt(sigY + 0.5)} ${fmt(sigX1 + 42)} ${fmt(sigY + 6.5)} c ` +
      `${fmt(sigX1 + 52)} ${fmt(sigY + 11)} ${fmt(sigX1 + 60)} ${fmt(sigY + 2)} ${fmt(sigX1 + 72)} ${fmt(sigY + 5)} c S Q`,
  );
  cmds.push(`q ${NAVY} RG 0.55 w ${fmt(sigX1)} ${fmt(sigY)} m ${fmt(sigX2)} ${fmt(sigY)} l S Q`);
  const directorLabel = (input.directorName || '').trim() || 'School Director';
  const directorRole = (input.directorTitle || '').trim() || 'Authorized School Director';
  textCentered(cmds, '/F2', 4.3, `${NAVY} rg`, (sigX1 + sigX2) / 2, sigY - 5.8, directorLabel, 28);
  textCentered(cmds, '/F1', 3.6, `${SLATE_LBL} rg`, (sigX1 + sigX2) / 2, sigY - 10.6, directorRole, 32);

  // Back Bottom Navy Return-Notice Footer
  const bFooterH = 19.0;
  cmds.push(`${NAVY} rg`);
  cmds.push(`${fmt(cardX)} ${fmt(backY)} ${fmt(cardW)} ${fmt(bFooterH)} re f`);
  cmds.push(`${GOLD} rg`);
  cmds.push(`${fmt(cardX)} ${fmt(backY + bFooterH)} ${fmt(cardW)} 1.4 re f`);
  textCentered(
    cmds,
    '/F2',
    4.3,
    '1 1 1 rg',
    cardX + cardW / 2,
    backY + 10.6,
    `If found, please return this card to ${schoolName}`,
    64,
  );
  textCentered(
    cmds,
    '/F1',
    3.9,
    '0.84 0.89 0.96 rg',
    cardX + cardW / 2,
    backY + 4.4,
    'Kore Woreda, West Arsi Zone, Oromia',
    64,
  );

  // Back crisp outer border
  cmds.push(`${NAVY} RG 0.8 w`);
  cmds.push(`${fmt(cardX)} ${fmt(backY)} ${fmt(cardW)} ${fmt(cardH)} re S`);

  // -------------------------------------------------------------------------
  // Bottom 50.0mm Verification Ruler (exact 141.73 pt)
  // -------------------------------------------------------------------------
  const rulerW = 50 * MM;
  const rx = (pageW - rulerW) / 2;
  const ry = pageH - 262 * MM; // 262mm from top, matching web PrintCenterView sheet
  cmds.push(`q ${INK} RG 0.9 w ${fmt(rx)} ${fmt(ry)} m ${fmt(rx + rulerW)} ${fmt(ry)} l S Q`);
  for (let mm = 0; mm <= 50; mm++) {
    const tx = rx + mm * MM;
    const isCm = mm % 10 === 0;
    const isHalf = mm % 5 === 0;
    const th = isCm ? 10.5 : isHalf ? 6.2 : 3.2;
    const lw = isCm ? 0.85 : isHalf ? 0.6 : 0.4;
    cmds.push(`q ${INK} RG ${fmt(lw)} w ${fmt(tx)} ${fmt(ry)} m ${fmt(tx)} ${fmt(ry + th)} l S Q`);
    if (isCm) {
      const lbl = mm === 50 ? '50 mm' : String(mm);
      textCentered(cmds, '/F2', 6.5, `${INK} rg`, tx, ry + th + 3.0, lbl, 8);
    }
  }
  textCentered(
    cmds,
    '/F1',
    7.4,
    `${SLATE_LBL} rg`,
    pageW / 2,
    ry - 14,
    '50.0mm Verification Ruler (check with physical ruler after printing)',
    80,
  );

  // Assemble PDF 1.4 objects with exact byte offsets
  const streamBytes = asciiToBytes(cmds.join('\n'));
  const objects: Uint8Array[] = [];
  const addObj = (body: Uint8Array): number => {
    const id = objects.length + 1;
    objects.push(concatBytes([asciiToBytes(`${id} 0 obj\n`), body, asciiToBytes('\nendobj\n')]));
    return id;
  };

  const font1Id = 4;
  const font2Id = 5;
  const contentId = 6;
  const imgId = hasJpeg ? 7 : null;

  addObj(asciiToBytes('<< /Type /Catalog /Pages 2 0 R >>'));
  addObj(asciiToBytes('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'));
  const xObjEntry = imgId ? ` /XObject << /Im0 ${imgId} 0 R >>` : '';
  addObj(
    asciiToBytes(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${fmt(pageW)} ${fmt(pageH)}] ` +
        `/Resources << /Font << /F1 ${font1Id} 0 R /F2 ${font2Id} 0 R >>${xObjEntry} >> ` +
        `/Contents ${contentId} 0 R >>`,
    ),
  );
  addObj(asciiToBytes('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'));
  addObj(asciiToBytes('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'));
  addObj(
    concatBytes([
      asciiToBytes(`<< /Length ${streamBytes.length} >>\nstream\n`),
      streamBytes,
      asciiToBytes('\nendstream'),
    ]),
  );

  if (hasJpeg && portraitBytes && jpegMeta) {
    const cs = jpegMeta.components === 1 ? '/DeviceGray' : '/DeviceRGB';
    addObj(
      concatBytes([
        asciiToBytes(
          `<< /Type /XObject /Subtype /Image /Width ${jpegMeta.width} /Height ${jpegMeta.height} ` +
            `/ColorSpace ${cs} /BitsPerComponent 8 /Filter /DCTDecode /Length ${portraitBytes.length} >>\nstream\n`,
        ),
        portraitBytes,
        asciiToBytes('\nendstream'),
      ]),
    );
  }

  const headerBytes = asciiToBytes('%PDF-1.4\n%\xff\xff\xff\xff\n');
  const offsets: number[] = [0];
  let cursor = headerBytes.length;
  for (const obj of objects) {
    offsets.push(cursor);
    cursor += obj.length;
  }

  const xrefOffset = cursor;
  const xrefLines = ['xref', `0 ${objects.length + 1}`, '0000000000 65535 f '];
  for (let i = 1; i <= objects.length; i++) {
    xrefLines.push(`${String(offsets[i]).padStart(10, '0')} 00000 n `);
  }
  const trailer =
    `${xrefLines.join('\n')}\n` +
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\n` +
    `startxref\n${xrefOffset}\n%%EOF\n`;

  return concatBytes([headerBytes, ...objects, asciiToBytes(trailer)]);
}
