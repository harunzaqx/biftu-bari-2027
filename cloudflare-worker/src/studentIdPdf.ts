// Pure-TypeScript PDF 1.4 Student ID Card Builder (zero external dependencies)
// Renders a print-ready A6 landscape sheet containing an official CR80-proportioned
// Biftu Bari Secondary School Student ID Card with an optional embedded R2 JPEG
// portrait and a real vector ISO/IEC 18004 QR code (Byte mode, EC Level M).
//
// Strictly excludes sensitive personal fields (FIN, FAN, oebStuCode, phones, address).

export interface StudentIdPdfInput {
  enrollmentId: string;
  fullName: string;
  grade: string;
  section: string;
  stream: string;
  academicYear: string;
  verifyUrl: string;
  portraitJpegBytes?: Uint8Array | null;
}

// ---------------------------------------------------------------------------
// Minimal Pure-TS QR Code Generator (ISO/IEC 18004 Byte Mode, EC Level M)
// Supports Versions 1–6 (up to 106 UTF-8 bytes — plenty for verify URLs).
// ---------------------------------------------------------------------------

const QR_VERSION_CAPACITY_M = [0, 14, 26, 42, 62, 84, 106];

// Total codewords, EC codewords per block, group1 blocks/data, group2 blocks/data (EC Level M)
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

  // Mode indicator: Byte mode = 0100
  pushBits(0b0100, 4);
  // Character count indicator (8 bits for versions 1-9)
  pushBits(bytes.length, 8);
  for (let i = 0; i < bytes.length; i++) {
    pushBits(bytes[i], 8);
  }
  // Terminator (up to 4 zero bits)
  const maxBits = totalData * 8;
  for (let i = 0; i < 4 && bits.length < maxBits; i++) {
    bits.push(0);
  }
  // Pad to byte boundary
  while (bits.length % 8 !== 0) {
    bits.push(0);
  }
  const out: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
    out.push(b);
  }
  // Pad codewords 0xEC, 0x11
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

  // Finder patterns + separators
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

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    const dark = i % 2 === 0;
    if (!reserved[6][i]) setModule(6, i, dark, true);
    if (!reserved[i][6]) setModule(i, 6, dark, true);
  }

  // Alignment patterns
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

  // Reserve format info areas + dark module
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

  // Place data bits in zig-zag order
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
    // EC level M indicator = 00
    const format = computeFormatBits(0b00, mask);
    for (let i = 0; i <= 5; i++) {
      mat[8][i] = ((format >>> i) & 1) === 1;
    }
    mat[8][7] = ((format >>> 6) & 1) === 1;
    mat[8][8] = ((format >>> 7) & 1) === 1;
    mat[7][8] = ((format >>> 8) & 1) === 1;
    for (let i = 9; i < 15; i++) {
      mat[14 - i][8] = ((format >>> i) & 1) === 1;
    }
    for (let i = 0; i <= 7; i++) {
      mat[size - 1 - i][8] = ((format >>> i) & 1) === 1;
    }
    for (let i = 8; i < 15; i++) {
      mat[8][size - 15 + i] = ((format >>> i) & 1) === 1;
    }
  };

  const penaltyScore = (mat: boolean[][]): number => {
    let score = 0;
    // Rule 1: horizontal & vertical runs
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
    // Rule 2: 2x2 blocks
    for (let r = 0; r < size - 1; r++) {
      for (let c = 0; c < size - 1; c++) {
        const v = mat[r][c];
        if (v === mat[r][c + 1] && v === mat[r + 1][c] && v === mat[r + 1][c + 1]) {
          score += 3;
        }
      }
    }
    // Rule 4: dark ratio balance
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

  let bestMask = 0;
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
      bestMask = mask;
      bestMat = candidate;
    }
  }
  void bestMask;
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
  if (bytes.length < 16 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return null;
  }
  let offset = 2;
  while (offset + 4 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset++;
      continue;
    }
    while (offset < bytes.length && bytes[offset] === 0xff) offset++;
    if (offset >= bytes.length) break;
    const marker = bytes[offset++];
    if (marker === 0xd9 || marker === 0xda) break; // EOI / SOS
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue; // standalone
    if (offset + 2 > bytes.length) break;
    const len = (bytes[offset] << 8) | bytes[offset + 1];
    if (len < 2 || offset + len > bytes.length) break;
    // Baseline / Extended / Progressive SOF markers
    if (
      marker === 0xc0 ||
      marker === 0xc1 ||
      marker === 0xc2
    ) {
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
// PDF Helpers
// ---------------------------------------------------------------------------

function toPdfAscii(raw: string, maxLen = 64): string {
  const cleaned = raw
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

function asciiToBytes(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) {
    out[i] = s.charCodeAt(i) & 0xff;
  }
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

function getInitials(name: string): string {
  const parts = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9 ]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'BB';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

function wrapTextAscii(text: string, maxChars: number): string[] {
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
    }
    if (lines.length === 2) break;
  }
  if (current && lines.length < 2) lines.push(current);
  return lines.length > 0 ? lines : ['STUDENT'];
}

export function buildStudentIdCardPdf(input: StudentIdPdfInput): Uint8Array {
  // A6 landscape print sheet (420 x 297 pt ≈ 148 x 105 mm)
  const pageW = 420;
  const pageH = 297;

  // CR80-proportioned ID card centered on sheet (340 x 214 pt)
  const cardX = 40;
  const cardY = 48;
  const cardW = 340;
  const cardH = 214;

  const headerH = 54;
  const footerH = 24;

  // Check optional R2 JPEG portrait
  const portraitBytes =
    input.portraitJpegBytes && input.portraitJpegBytes.length > 0
      ? input.portraitJpegBytes
      : null;
  const jpegMeta = portraitBytes ? parseJpegMeta(portraitBytes) : null;
  const hasJpeg = Boolean(portraitBytes && jpegMeta);

  // Build PDF content stream commands
  const cmds: string[] = [];

  // Subtle light sheet background & dashed cut guide
  cmds.push('0.965 0.973 0.984 rg');
  cmds.push(`0 0 ${pageW} ${pageH} re f`);

  cmds.push('q');
  cmds.push('0.70 0.75 0.82 RG 0.6 w [4 3] 0 d');
  cmds.push(`${cardX - 8} ${cardY - 8} ${cardW + 16} ${cardH + 16} re S`);
  cmds.push('Q');

  // Card drop border & pure white interior
  cmds.push('0.88 0.90 0.94 rg');
  cmds.push(`${cardX + 2} ${cardY - 2} ${cardW} ${cardH} re f`);
  cmds.push('1 1 1 rg');
  cmds.push(`${cardX} ${cardY} ${cardW} ${cardH} re f`);

  // Header bar (#0B2545 deep royal navy)
  const headerY = cardY + cardH - headerH;
  cmds.push('0.043 0.145 0.271 rg');
  cmds.push(`${cardX} ${headerY} ${cardW} ${headerH} re f`);

  // Metallic gold accent bar under header (#D99B26)
  cmds.push('0.851 0.608 0.149 rg');
  cmds.push(`${cardX} ${headerY - 4} ${cardW} 4 re f`);

  // Footer band (#F1F4F9) + gold hairline
  cmds.push('0.945 0.957 0.976 rg');
  cmds.push(`${cardX} ${cardY} ${cardW} ${footerH} re f`);
  cmds.push('0.851 0.608 0.149 rg');
  cmds.push(`${cardX} ${cardY + footerH} ${cardW} 1.5 re f`);

  // Gold crest circle badge inside header (left)
  const cx = cardX + 26;
  const cy = headerY + headerH / 2;
  const cr = 14;
  cmds.push('0.851 0.608 0.149 rg');
  cmds.push(
    `${fmt(cx)} ${fmt(cy - cr)} m ` +
      `${fmt(cx + cr * 0.55)} ${fmt(cy - cr)} ${fmt(cx + cr)} ${fmt(cy - cr * 0.55)} ${fmt(cx + cr)} ${fmt(cy)} c ` +
      `${fmt(cx + cr)} ${fmt(cy + cr * 0.55)} ${fmt(cx + cr * 0.55)} ${fmt(cy + cr)} ${fmt(cx)} ${fmt(cy + cr)} c ` +
      `${fmt(cx - cr * 0.55)} ${fmt(cy + cr)} ${fmt(cx - cr)} ${fmt(cy + cr * 0.55)} ${fmt(cx - cr)} ${fmt(cy)} c ` +
      `${fmt(cx - cr)} ${fmt(cy - cr * 0.55)} ${fmt(cx - cr * 0.55)} ${fmt(cy - cr)} ${fmt(cx)} ${fmt(cy - cr)} c f`,
  );
  cmds.push('BT /F2 10 Tf 0.043 0.145 0.271 rg');
  cmds.push(`${fmt(cx - 7.5)} ${fmt(cy - 3.5)} Td (BB) Tj ET`);

  // Header School Typography
  cmds.push('BT /F2 11.5 Tf 1 1 1 rg');
  cmds.push(`${cardX + 49} ${headerY + 30} Td (BIFTU BARI SECONDARY SCHOOL) Tj ET`);
  cmds.push('BT /F1 7.2 Tf 0.92 0.80 0.50 rg');
  cmds.push(`${cardX + 49} ${headerY + 18} Td (KORE, WEST ARSI \\267 OROMIA, ETHIOPIA) Tj ET`);
  cmds.push('BT /F2 6.5 Tf 0.84 0.89 0.96 rg');
  cmds.push(`${cardX + 49} ${headerY + 8} Td (OFFICIAL STUDENT IDENTITY CARD) Tj ET`);

  // Academic Year badge on right of header
  const badgeW = 54;
  const badgeH = 20;
  const badgeX = cardX + cardW - badgeW - 12;
  const badgeY = headerY + 17;
  cmds.push('0.851 0.608 0.149 RG 0.9 w 0.075 0.21 0.37 rg');
  cmds.push(`${badgeX} ${badgeY} ${badgeW} ${badgeH} re B`);
  const yearLabel = toPdfAscii(`${input.academicYear || '2019'} E.C.`, 12);
  cmds.push('BT /F2 7.5 Tf 1 1 1 rg');
  cmds.push(`${badgeX + 8} ${badgeY + 7} Td (${yearLabel}) Tj ET`);

  // Portrait Box (Left side)
  const photoX = cardX + 16;
  const photoY = cardY + footerH + 22;
  const photoW = 74;
  const photoH = 92;

  if (hasJpeg && jpegMeta) {
    // Draw clean border background then image scaled to fill box preserving aspect fit
    cmds.push('0.94 0.96 0.98 rg');
    cmds.push(`${photoX} ${photoY} ${photoW} ${photoH} re f`);
    const scale = Math.min(photoW / jpegMeta.width, photoH / jpegMeta.height);
    const drawW = jpegMeta.width * scale;
    const drawH = jpegMeta.height * scale;
    const drawX = photoX + (photoW - drawW) / 2;
    const drawY = photoY + (photoH - drawH) / 2;
    cmds.push('q');
    cmds.push(`${fmt(drawW)} 0 0 ${fmt(drawH)} ${fmt(drawX)} ${fmt(drawY)} cm /Im0 Do`);
    cmds.push('Q');
  } else {
    cmds.push('0.92 0.94 0.97 rg');
    cmds.push(`${photoX} ${photoY} ${photoW} ${photoH} re f`);
    const initials = getInitials(input.fullName);
    cmds.push('BT /F2 22 Tf 0.043 0.145 0.271 rg');
    cmds.push(`${photoX + 21} ${photoY + 42} Td (${toPdfAscii(initials, 3)}) Tj ET`);
    cmds.push('BT /F1 6 Tf 0.42 0.47 0.56 rg');
    cmds.push(`${photoX + 17} ${photoY + 14} Td (STUDENT PHOTO) Tj ET`);
  }
  cmds.push('0.851 0.608 0.149 RG 1.4 w');
  cmds.push(`${photoX} ${photoY} ${photoW} ${photoH} re S`);

  // Metallic gold outer border on card
  cmds.push('0.851 0.608 0.149 RG 2.2 w');
  cmds.push(`${cardX} ${cardY} ${cardW} ${cardH} re S`);

  // Student Details Column (Middle)
  const infoX = photoX + photoW + 14;
  let infoY = headerY - 22;

  const cleanName = toPdfAscii(input.fullName || input.enrollmentId, 44).toUpperCase();
  const nameLines = wrapTextAscii(cleanName, 22);
  cmds.push('BT /F1 6.5 Tf 0.42 0.48 0.56 rg');
  cmds.push(`${infoX} ${infoY} Td (FULL NAME) Tj ET`);
  infoY -= 12;
  for (const line of nameLines) {
    cmds.push('BT /F2 10.5 Tf 0.043 0.145 0.271 rg');
    cmds.push(`${infoX} ${infoY} Td (${line}) Tj ET`);
    infoY -= 12;
  }

  infoY -= 2;
  // Student ID badge
  cmds.push('BT /F1 6.5 Tf 0.42 0.48 0.56 rg');
  cmds.push(`${infoX} ${infoY} Td (OFFICIAL STUDENT ID) Tj ET`);
  infoY -= 14;
  const safeId = toPdfAscii(input.enrollmentId, 28);
  cmds.push('0.945 0.961 0.984 rg 0.043 0.145 0.271 RG 0.5 w');
  cmds.push(`${infoX} ${infoY - 2} 138 15 re B`);
  cmds.push('BT /F2 9 Tf 0.043 0.145 0.271 rg');
  cmds.push(`${infoX + 6} ${infoY + 2} Td (${safeId}) Tj ET`);

  infoY -= 18;
  // Grade & Section + Stream
  const safeGrade = toPdfAscii(input.grade || '—', 14);
  const safeSection = toPdfAscii(input.section || '—', 10);
  const gradeLine = safeGrade.toLowerCase().startsWith('grade')
    ? `${safeGrade} - ${safeSection}`
    : `Grade ${safeGrade} - ${safeSection}`;
  cmds.push('BT /F1 6.5 Tf 0.42 0.48 0.56 rg');
  cmds.push(`${infoX} ${infoY} Td (GRADE & SECTION) Tj ET`);
  infoY -= 11;
  cmds.push('BT /F2 9 Tf 0.10 0.16 0.26 rg');
  cmds.push(`${infoX} ${infoY} Td (${toPdfAscii(gradeLine, 26)}) Tj ET`);

  infoY -= 15;
  cmds.push('BT /F1 6.5 Tf 0.42 0.48 0.56 rg');
  cmds.push(`${infoX} ${infoY} Td (ACADEMIC STREAM) Tj ET`);
  infoY -= 11;
  cmds.push('BT /F2 8.5 Tf 0.10 0.16 0.26 rg');
  cmds.push(`${infoX} ${infoY} Td (${toPdfAscii(input.stream || 'General', 24)}) Tj ET`);

  // QR Verification Box (Right side)
  const qrBoxSize = 72;
  const qrBoxX = cardX + cardW - qrBoxSize - 14;
  const qrBoxY = cardY + footerH + 30;
  cmds.push('1 1 1 rg 0.043 0.145 0.271 RG 0.8 w');
  cmds.push(`${qrBoxX} ${qrBoxY} ${qrBoxSize} ${qrBoxSize} re B`);

  const qr = generateQrMatrix(input.verifyUrl);
  if (qr) {
    const quiet = 2;
    const totalModules = qr.size + quiet * 2;
    const modSize = qrBoxSize / totalModules;
    cmds.push('0.043 0.145 0.271 rg');
    for (let r = 0; r < qr.size; r++) {
      for (let c = 0; c < qr.size; c++) {
        if (!qr.modules[r][c]) continue;
        const x = qrBoxX + (c + quiet) * modSize;
        const y = qrBoxY + qrBoxSize - (r + quiet + 1) * modSize;
        cmds.push(`${fmt(x)} ${fmt(y)} ${fmt(modSize)} ${fmt(modSize)} re f`);
      }
    }
  } else {
    cmds.push('BT /F1 6 Tf 0.42 0.48 0.56 rg');
    cmds.push(`${qrBoxX + 18} ${qrBoxY + 34} Td (SCAN QR) Tj ET`);
  }
  cmds.push('BT /F2 6 Tf 0.043 0.145 0.271 rg');
  cmds.push(`${qrBoxX + 12} ${qrBoxY - 9} Td (SCAN TO VERIFY) Tj ET`);

  // Footer text
  cmds.push('BT /F1 6.5 Tf 0.30 0.37 0.47 rg');
  cmds.push(`${cardX + 14} ${cardY + 9} Td (Verify authenticity online \\267 Official Registrar Issue) Tj ET`);
  cmds.push('BT /F2 6.5 Tf 0.043 0.145 0.271 rg');
  cmds.push(`${cardX + cardW - 92} ${cardY + 9} Td (PROPERTY OF BBSS) Tj ET`);

  // Subtle print cut instructions beneath card
  cmds.push('BT /F1 7 Tf 0.45 0.50 0.58 rg');
  cmds.push(`${cardX} ${cardY - 22} Td (Print at 100% scale (A6 / CR80 cut guide) \\267 Biftu Bari Secondary School Digital Campus) Tj ET`);

  const streamStr = cmds.join('\n');
  const streamBytes = asciiToBytes(streamStr);

  // Assemble PDF 1.4 objects with exact byte offsets
  const objects: Uint8Array[] = [];
  const addObj = (body: Uint8Array): number => {
    const id = objects.length + 1;
    const header = asciiToBytes(`${id} 0 obj\n`);
    const footer = asciiToBytes('\nendobj\n');
    objects.push(concatBytes([header, body, footer]));
    return id;
  };

  // Reserve catalog/pages/page IDs cleanly
  // 1: Catalog, 2: Pages, 3: Page, 4: Font F1 (Helvetica), 5: Font F2 (Helvetica-Bold), 6: Content stream, 7 (optional): Image XObject
  const font1Id = 4;
  const font2Id = 5;
  const contentId = 6;
  const imgId = hasJpeg ? 7 : null;

  addObj(asciiToBytes('<< /Type /Catalog /Pages 2 0 R >>'));
  addObj(asciiToBytes('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'));
  const xObjEntry = imgId ? ` /XObject << /Im0 ${imgId} 0 R >>` : '';
  addObj(
    asciiToBytes(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] ` +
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
