export const TELEGRAM_CARD_SLOTS = [
  'welcome',
  'menu',
  'register_home',
  'register_step1_category',
  'register_step2_codes',
  'register_step3_personal',
  'register_step4_selfie',
  'register_step4_documents',
  'register_step4_payment',
  'register_preview',
  'status_tracker',
  'find_enr_id',
  'student_login',
  'student_marks',
  'student_tasks',
  'teacher_portal',
  'guide',
  'about',
] as const;

export type TelegramCardSlot = (typeof TELEGRAM_CARD_SLOTS)[number];

export const TELEGRAM_CARD_SLOT_SET = new Set<string>(TELEGRAM_CARD_SLOTS);

export function isValidTelegramCardSlot(raw: string): raw is TelegramCardSlot {
  return TELEGRAM_CARD_SLOT_SET.has(raw.trim());
}

export interface TelegramCardMetadata {
  slot: TelegramCardSlot;
  group: 'core' | 'registration' | 'portals' | 'guides';
  badge: string;
  title: string;
  subtitle: string;
  checklist: [string, string, string];
  icon:
    | 'shield'
    | 'dashboard'
    | 'fork'
    | 'layers'
    | 'code'
    | 'profile'
    | 'selfie'
    | 'document'
    | 'payment'
    | 'preview'
    | 'tracker'
    | 'finder'
    | 'lock'
    | 'chart'
    | 'tasks'
    | 'board'
    | 'guide'
    | 'campus';
  accent: 'gold' | 'emerald';
}

export const TELEGRAM_CARD_META: Record<TelegramCardSlot, TelegramCardMetadata> = {
  welcome: {
    slot: 'welcome',
    group: 'core',
    badge: 'WELCOME',
    title: 'BIFTU BARI OS',
    subtitle: 'DIGITAL CAMPUS ASSISTANT',
    checklist: ['AFAAN OROMO READY', 'AMHARIC READY', 'ENGLISH READY'],
    icon: 'shield',
    accent: 'gold',
  },
  menu: {
    slot: 'menu',
    group: 'core',
    badge: 'MAIN MENU',
    title: 'CAMPUS HUB',
    subtitle: 'ONLINE SERVICES & PORTAL',
    checklist: ['SELF REGISTRATION', 'STATUS & ENR ID', 'MARKS & TASKS'],
    icon: 'dashboard',
    accent: 'gold',
  },
  register_home: {
    slot: 'register_home',
    group: 'registration',
    badge: 'STEP 0/4',
    title: 'ADMISSION GATE',
    subtitle: 'RETURNING VS NEW STUDENT',
    checklist: ['EXISTING: PROMOTED', 'EXISTING: REPEATED', 'FIRST TIME: NEW'],
    icon: 'fork',
    accent: 'gold',
  },
  register_step1_category: {
    slot: 'register_step1_category',
    group: 'registration',
    badge: 'STEP 1/4',
    title: 'STUDENT TYPE',
    subtitle: 'GRADE 9 OR TRANSFERRED',
    checklist: ['GRADE 9 ADMISSION', 'TRANSFERRED ENTRY', 'ENR ID VERIFICATION'],
    icon: 'layers',
    accent: 'gold',
  },
  register_step2_codes: {
    slot: 'register_step2_codes',
    group: 'registration',
    badge: 'STEP 2.1/4',
    title: 'SCHOOL CODES',
    subtitle: 'G8 & OEB VERIFICATION',
    checklist: ['7-DIGIT G8 CODE', 'DIGITS-ONLY OEB ID', 'PREVIOUS SCHOOL'],
    icon: 'code',
    accent: 'emerald',
  },
  register_step3_personal: {
    slot: 'register_step3_personal',
    group: 'registration',
    badge: 'STEP 3/4',
    title: 'STUDENT INFO',
    subtitle: 'PROFILE & CONTACT SETUP',
    checklist: ['NAME, SEX & EC DOB', 'ADDRESS & PHONE', 'OPTIONAL PASSWORD'],
    icon: 'profile',
    accent: 'gold',
  },
  register_step4_selfie: {
    slot: 'register_step4_selfie',
    group: 'registration',
    badge: 'STEP 4.1/4',
    title: 'PORTRAIT GUIDE',
    subtitle: 'FRONT-FACING PHOTO ONLY',
    checklist: ['TELEGRAM PHOTO ONLY', 'CLEAR BRIGHT FACE', 'MIN 240PX, MAX 3MB'],
    icon: 'selfie',
    accent: 'emerald',
  },
  register_step4_documents: {
    slot: 'register_step4_documents',
    group: 'registration',
    badge: 'STEP 4.2/4',
    title: 'SCHOOL DOCS',
    subtitle: 'CARD OR TRANSCRIPT UPLOAD',
    checklist: ['G8 MINISTRY CARD', 'OR FULL TRANSCRIPT', 'JPG, PNG OR PDF'],
    icon: 'document',
    accent: 'gold',
  },
  register_step4_payment: {
    slot: 'register_step4_payment',
    group: 'registration',
    badge: 'STEP 4.3/4',
    title: 'CBE PAYMENT',
    subtitle: 'BANK FEE & RECEIPT PROOF',
    checklist: ['MATCH SCHOOL FEE', 'OPTIONAL FT... REF', 'CLEAR CBE RECEIPT'],
    icon: 'payment',
    accent: 'emerald',
  },
  register_preview: {
    slot: 'register_preview',
    group: 'registration',
    badge: 'FINAL CHECK',
    title: 'LIVE PREVIEW',
    subtitle: 'VERIFY BEFORE SUBMITTING',
    checklist: ['CHECK ALL FIELDS', 'CONFIRM PORTRAIT', 'TAP CONFIRM & SEND'],
    icon: 'preview',
    accent: 'emerald',
  },
  status_tracker: {
    slot: 'status_tracker',
    group: 'guides',
    badge: 'TRACKER',
    title: 'APP STATUS',
    subtitle: 'CHECK APP-2019-... CODE',
    checklist: ['PENDING QUEUE', 'APPROVED ENR ID', 'LIVE DECISION ALERT'],
    icon: 'tracker',
    accent: 'gold',
  },
  find_enr_id: {
    slot: 'find_enr_id',
    group: 'guides',
    badge: 'ID FINDER',
    title: 'FIND ENR ID',
    subtitle: '3-FACTOR VERIFICATION',
    checklist: ['EXACT FULL NAME', 'BIRTH DATE (E.C.)', 'EMERGENCY PHONE'],
    icon: 'finder',
    accent: 'emerald',
  },
  student_login: {
    slot: 'student_login',
    group: 'portals',
    badge: 'STUDENT LINK',
    title: 'PORTAL SIGN-IN',
    subtitle: 'LINK YOUR ENR ACCOUNT',
    checklist: ['ENTER ENR-... ID', 'SECURE PASSWORD', 'AUTO-DELETE SECRET'],
    icon: 'lock',
    accent: 'gold',
  },
  student_marks: {
    slot: 'student_marks',
    group: 'portals',
    badge: 'ACADEMICS',
    title: 'TERM MARKS',
    subtitle: 'SEMESTER SCORE LEDGER',
    checklist: ['SUBJECT TOTALS', 'AVERAGE SUMMARY', 'PASS THRESHOLDS'],
    icon: 'chart',
    accent: 'emerald',
  },
  student_tasks: {
    slot: 'student_tasks',
    group: 'portals',
    badge: 'CLASS FEED',
    title: 'NOTES & TASKS',
    subtitle: 'SECTION ASSIGNMENTS',
    checklist: ['SHORT NOTES', 'WORKSHEETS & TASKS', 'E.C. DUE DATES'],
    icon: 'tasks',
    accent: 'gold',
  },
  teacher_portal: {
    slot: 'teacher_portal',
    group: 'portals',
    badge: 'STAFF PORTAL',
    title: 'TEACHER HUB',
    subtitle: 'HOMEROOM & SUBJECTS',
    checklist: ['ASSIGNED SECTIONS', 'SUBJECT SCHEDULE', 'STAFF NOTICES'],
    icon: 'board',
    accent: 'gold',
  },
  guide: {
    slot: 'guide',
    group: 'guides',
    badge: 'HOW TO APPLY',
    title: 'APPLY GUIDE',
    subtitle: '4-STEP QUICK WALKTHROUGH',
    checklist: ['CHOOSE CATEGORY', 'FILL PROFILE INFO', 'UPLOAD & SUBMIT'],
    icon: 'guide',
    accent: 'gold',
  },
  about: {
    slot: 'about',
    group: 'guides',
    badge: 'CAMPUS INFO',
    title: 'BIFTU BARI',
    subtitle: 'KORE - WEST ARSI - OROMIA',
    checklist: ['GRADES 9 TO 12', 'SCIENCE STREAMS', 'VERIFIED DIGITAL OS'],
    icon: 'campus',
    accent: 'emerald',
  },
};

// Crisp 5x7 bitmap font (uppercase A-Z, digits 0-9, key symbols)
const FONT_5X7: Record<string, string[]> = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01111', '10000', '10000', '10000', '10000', '10000', '01111'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01111', '10000', '10000', '10111', '10001', '10001', '01111'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['11111', '00100', '00100', '00100', '00100', '00100', '11111'],
  J: ['00111', '00010', '00010', '00010', '10010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '10000', '11110', '00001', '00001', '11110'],
  '6': ['01110', '10000', '10000', '11110', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00001', '01110'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  '/': ['00001', '00010', '00010', '00100', '01000', '01000', '10000'],
  '.': ['00000', '00000', '00000', '00000', '00000', '01100', '01100'],
  ':': ['00000', '01100', '01100', '00000', '01100', '01100', '00000'],
  ',': ['00000', '00000', '00000', '00000', '00100', '00100', '01000'],
  '&': ['01100', '10010', '10100', '01000', '10101', '10010', '01101'],
  '(': ['00010', '00100', '01000', '01000', '01000', '00100', '00010'],
  ')': ['01000', '00100', '00010', '00010', '00010', '00100', '01000'],
  '+': ['00000', '00100', '00100', '11111', '00100', '00100', '00000'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
};

type RGB = [number, number, number];

const NAVY_DEEP: RGB = [7, 26, 48];
const NAVY_MAIN: RGB = [11, 37, 69]; // #0B2545
const NAVY_PANEL: RGB = [15, 48, 88];
const NAVY_LINE: RGB = [26, 65, 112];
const GOLD: RGB = [217, 155, 38]; // #D99B26
const GOLD_SOFT: RGB = [242, 201, 108];
const EMERALD: RGB = [6, 78, 59]; // #064E3B
const EMERALD_BRIGHT: RGB = [26, 179, 130];
const WHITE: RGB = [246, 249, 252];
const MUTED: RGB = [166, 190, 218];

class RgbCanvas {
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8Array;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.pixels = new Uint8Array(width * height * 3);
  }

  blendPixel(x: number, y: number, color: RGB, alpha = 1): void {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || iy < 0 || ix >= this.width || iy >= this.height || alpha <= 0) return;
    const idx = (iy * this.width + ix) * 3;
    if (alpha >= 1) {
      this.pixels[idx] = color[0];
      this.pixels[idx + 1] = color[1];
      this.pixels[idx + 2] = color[2];
    } else {
      const inv = 1 - alpha;
      this.pixels[idx] = Math.round(this.pixels[idx] * inv + color[0] * alpha);
      this.pixels[idx + 1] = Math.round(this.pixels[idx + 1] * inv + color[1] * alpha);
      this.pixels[idx + 2] = Math.round(this.pixels[idx + 2] * inv + color[2] * alpha);
    }
  }

  fillRect(x: number, y: number, w: number, h: number, color: RGB, alpha = 1): void {
    const x0 = Math.max(0, Math.floor(x));
    const y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(this.width, Math.ceil(x + w));
    const y1 = Math.min(this.height, Math.ceil(y + h));
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        this.blendPixel(px, py, color, alpha);
      }
    }
  }

  strokeRect(x: number, y: number, w: number, h: number, thickness: number, color: RGB, alpha = 1): void {
    this.fillRect(x, y, w, thickness, color, alpha);
    this.fillRect(x, y + h - thickness, w, thickness, color, alpha);
    this.fillRect(x, y, thickness, h, color, alpha);
    this.fillRect(x + w - thickness, y, thickness, h, color, alpha);
  }

  fillRoundedRect(
    x: number,
    y: number,
    w: number,
    h: number,
    radius: number,
    color: RGB,
    alpha = 1,
  ): void {
    const r = Math.min(radius, w / 2, h / 2);
    const x0 = Math.max(0, Math.floor(x));
    const y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(this.width, Math.ceil(x + w));
    const y1 = Math.min(this.height, Math.ceil(y + h));
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        const dx = px < x + r ? x + r - px : px > x + w - r - 1 ? px - (x + w - r - 1) : 0;
        const dy = py < y + r ? y + r - py : py > y + h - r - 1 ? py - (y + h - r - 1) : 0;
        if (dx * dx + dy * dy <= r * r + 0.5) {
          this.blendPixel(px, py, color, alpha);
        }
      }
    }
  }

  fillCircle(cx: number, cy: number, r: number, color: RGB, alpha = 1): void {
    const r2 = r * r;
    const x0 = Math.max(0, Math.floor(cx - r));
    const y0 = Math.max(0, Math.floor(cy - r));
    const x1 = Math.min(this.width, Math.ceil(cx + r));
    const y1 = Math.min(this.height, Math.ceil(cy + r));
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        const dx = px - cx;
        const dy = py - cy;
        if (dx * dx + dy * dy <= r2) {
          this.blendPixel(px, py, color, alpha);
        }
      }
    }
  }

  strokeCircle(cx: number, cy: number, r: number, thickness: number, color: RGB, alpha = 1): void {
    const rOuter = r + thickness / 2;
    const rInner = Math.max(0, r - thickness / 2);
    const rOut2 = rOuter * rOuter;
    const rIn2 = rInner * rInner;
    const x0 = Math.max(0, Math.floor(cx - rOuter));
    const y0 = Math.max(0, Math.floor(cy - rOuter));
    const x1 = Math.min(this.width, Math.ceil(cx + rOuter));
    const y1 = Math.min(this.height, Math.ceil(cy + rOuter));
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        const dx = px - cx;
        const dy = py - cy;
        const d2 = dx * dx + dy * dy;
        if (d2 <= rOut2 && d2 >= rIn2) {
          this.blendPixel(px, py, color, alpha);
        }
      }
    }
  }

  fillEllipse(cx: number, cy: number, rx: number, ry: number, color: RGB, alpha = 1): void {
    const x0 = Math.max(0, Math.floor(cx - rx));
    const y0 = Math.max(0, Math.floor(cy - ry));
    const x1 = Math.min(this.width, Math.ceil(cx + rx));
    const y1 = Math.min(this.height, Math.ceil(cy + ry));
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        const nx = (px - cx) / rx;
        const ny = (py - cy) / ry;
        if (nx * nx + ny * ny <= 1) {
          this.blendPixel(px, py, color, alpha);
        }
      }
    }
  }

  strokeEllipse(
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    thickness: number,
    color: RGB,
    alpha = 1,
  ): void {
    const x0 = Math.max(0, Math.floor(cx - rx - thickness));
    const y0 = Math.max(0, Math.floor(cy - ry - thickness));
    const x1 = Math.min(this.width, Math.ceil(cx + rx + thickness));
    const y1 = Math.min(this.height, Math.ceil(cy + ry + thickness));
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        const ox = (px - cx) / (rx + thickness / 2);
        const oy = (py - cy) / (ry + thickness / 2);
        const ix = (px - cx) / Math.max(1, rx - thickness / 2);
        const iy = (py - cy) / Math.max(1, ry - thickness / 2);
        if (ox * ox + oy * oy <= 1 && ix * ix + iy * iy >= 1) {
          this.blendPixel(px, py, color, alpha);
        }
      }
    }
  }

  drawLine(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    thickness: number,
    color: RGB,
    alpha = 1,
  ): void {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy)));
    const r = Math.max(0.5, thickness / 2);
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const px = x0 + dx * t;
      const py = y0 + dy * t;
      if (r <= 1) {
        this.blendPixel(px, py, color, alpha);
      } else {
        this.fillCircle(px, py, r, color, alpha);
      }
    }
  }

  drawCheckmark(cx: number, cy: number, size: number, color: RGB): void {
    this.drawLine(cx - size * 0.45, cy, cx - size * 0.1, cy + size * 0.35, 2.2, color);
    this.drawLine(cx - size * 0.1, cy + size * 0.35, cx + size * 0.5, cy - size * 0.35, 2.2, color);
  }

  drawStar(cx: number, cy: number, size: number, color: RGB): void {
    for (let py = Math.floor(cy - size); py <= Math.ceil(cy + size); py++) {
      for (let px = Math.floor(cx - size); px <= Math.ceil(cx + size); px++) {
        const dx = Math.abs(px - cx) / size;
        const dy = Math.abs(py - cy) / size;
        if (Math.pow(dx, 0.55) + Math.pow(dy, 0.55) <= 0.92) {
          this.blendPixel(px, py, color, 1);
        }
      }
    }
  }

  measureText(text: string, scale: number, letterSpacing = 1): number {
    if (!text) return 0;
    return text.length * (5 * scale + letterSpacing * scale) - letterSpacing * scale;
  }

  drawText(
    raw: string,
    x: number,
    y: number,
    scale: number,
    color: RGB,
    alpha = 1,
    letterSpacing = 1,
  ): void {
    const text = raw.toUpperCase();
    let cursor = Math.round(x);
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      const glyph = FONT_5X7[ch] || FONT_5X7[' '];
      for (let row = 0; row < 7; row++) {
        const line = glyph[row];
        for (let col = 0; col < 5; col++) {
          if (line[col] === '1') {
            this.fillRect(cursor + col * scale, y + row * scale, scale, scale, color, alpha);
          }
        }
      }
      cursor += (5 + letterSpacing) * scale;
    }
  }
}

function drawBracketFrame(
  c: RgbCanvas,
  x: number,
  y: number,
  w: number,
  h: number,
  arm: number,
  color: RGB,
): void {
  const t = 2;
  c.fillRect(x, y, arm, t, color);
  c.fillRect(x, y, t, arm, color);
  c.fillRect(x + w - arm, y, arm, t, color);
  c.fillRect(x + w - t, y, t, arm, color);
  c.fillRect(x, y + h - t, arm, t, color);
  c.fillRect(x, y + h - arm, t, arm, color);
  c.fillRect(x + w - arm, y + h - t, arm, t, color);
  c.fillRect(x + w - t, y + h - arm, t, arm, color);
}

function drawCardIcon(
  c: RgbCanvas,
  meta: TelegramCardMetadata,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  const cx = x + w / 2;
  const cy = y + h / 2;
  const primary = meta.accent === 'emerald' ? EMERALD_BRIGHT : GOLD;

  c.fillRoundedRect(x, y, w, h, 14, NAVY_PANEL, 0.92);
  c.strokeRect(x, y, w, h, 1, NAVY_LINE, 0.9);
  drawBracketFrame(c, x + 8, y + 8, w - 16, h - 16, 14, primary);

  switch (meta.icon) {
    case 'shield': {
      c.strokeCircle(cx, cy, 56, 2, GOLD, 0.45);
      c.strokeCircle(cx, cy, 42, 3, GOLD, 0.9);
      c.fillCircle(cx, cy, 34, EMERALD, 0.9);
      c.drawStar(cx, cy, 19, GOLD_SOFT);
      break;
    }
    case 'dashboard': {
      const bw = 42;
      const bh = 32;
      c.fillRoundedRect(cx - bw - 6, cy - bh - 6, bw, bh, 6, GOLD, 0.92);
      c.fillRoundedRect(cx + 6, cy - bh - 6, bw, bh, 6, EMERALD_BRIGHT, 0.85);
      c.fillRoundedRect(cx - bw - 6, cy + 6, bw, bh, 6, NAVY_LINE, 0.95);
      c.fillRoundedRect(cx + 6, cy + 6, bw, bh, 6, GOLD_SOFT, 0.82);
      c.fillRect(cx - bw + 2, cy + 16, 26, 4, WHITE, 0.85);
      c.fillRect(cx - bw + 2, cy + 25, 18, 4, MUTED, 0.7);
      break;
    }
    case 'fork': {
      c.fillCircle(cx, cy - 36, 13, GOLD);
      c.drawLine(cx, cy - 23, cx, cy, 3, GOLD);
      c.drawLine(cx, cy, cx - 34, cy + 28, 3, EMERALD_BRIGHT);
      c.drawLine(cx, cy, cx + 34, cy + 28, 3, GOLD_SOFT);
      c.fillRoundedRect(cx - 56, cy + 26, 44, 24, 6, EMERALD);
      c.drawText('ENR', cx - 49, cy + 32, 2, WHITE, 1, 0);
      c.fillRoundedRect(cx + 12, cy + 26, 44, 24, 6, GOLD);
      c.drawText('NEW', cx + 19, cy + 32, 2, NAVY_DEEP, 1, 0);
      break;
    }
    case 'layers': {
      c.fillRoundedRect(cx - 46, cy - 38, 92, 22, 6, NAVY_LINE);
      c.fillRoundedRect(cx - 46, cy - 10, 92, 22, 6, GOLD);
      c.fillRoundedRect(cx - 46, cy + 18, 92, 22, 6, EMERALD);
      c.fillRect(cx - 34, cy - 30, 48, 5, WHITE, 0.8);
      c.fillRect(cx - 34, cy - 2, 56, 5, NAVY_DEEP, 0.9);
      c.fillRect(cx - 34, cy + 26, 42, 5, WHITE, 0.9);
      break;
    }
    case 'code': {
      c.fillRoundedRect(cx - 58, cy - 32, 116, 64, 8, NAVY_DEEP);
      c.strokeRect(cx - 58, cy - 32, 116, 64, 2, EMERALD_BRIGHT);
      c.drawText('0054391', cx - 48, cy - 14, 2, GOLD_SOFT, 1, 1);
      c.fillRect(cx - 46, cy + 12, 92, 5, EMERALD_BRIGHT, 0.75);
      break;
    }
    case 'profile': {
      c.fillRoundedRect(cx - 54, cy - 42, 108, 84, 8, NAVY_DEEP);
      c.strokeRect(cx - 54, cy - 42, 108, 84, 2, GOLD);
      c.fillCircle(cx - 26, cy - 12, 13, GOLD);
      c.fillEllipse(cx - 26, cy + 18, 20, 14, GOLD, 0.85);
      c.fillRect(cx + 2, cy - 22, 40, 6, WHITE, 0.9);
      c.fillRect(cx + 2, cy - 8, 34, 5, MUTED, 0.8);
      c.fillRect(cx + 2, cy + 6, 38, 5, EMERALD_BRIGHT, 0.85);
      c.fillRect(cx + 2, cy + 20, 28, 5, MUTED, 0.75);
      break;
    }
    case 'selfie': {
      // Framing guide oval + shoulders silhouette + corner ticks
      c.fillRoundedRect(cx - 52, cy - 52, 104, 104, 12, NAVY_DEEP);
      drawBracketFrame(c, cx - 44, cy - 44, 88, 88, 16, EMERALD_BRIGHT);
      c.strokeEllipse(cx, cy - 8, 24, 31, 2, GOLD);
      c.fillCircle(cx, cy - 12, 15, MUTED, 0.92);
      c.fillEllipse(cx, cy + 22, 26, 15, MUTED, 0.88);
      c.fillCircle(cx + 32, cy - 32, 7, EMERALD_BRIGHT);
      break;
    }
    case 'document': {
      c.fillRoundedRect(cx - 46, cy - 44, 72, 90, 6, MUTED, 0.35);
      c.fillRoundedRect(cx - 28, cy - 38, 72, 90, 6, WHITE, 0.95);
      c.fillRect(cx - 18, cy - 24, 50, 5, NAVY_MAIN);
      c.fillRect(cx - 18, cy - 12, 44, 4, NAVY_LINE, 0.75);
      c.fillRect(cx - 18, cy - 2, 48, 4, NAVY_LINE, 0.75);
      c.fillRect(cx - 18, cy + 8, 36, 4, NAVY_LINE, 0.75);
      c.fillCircle(cx + 24, cy + 30, 13, GOLD);
      c.drawCheckmark(cx + 24, cy + 30, 12, NAVY_DEEP);
      break;
    }
    case 'payment': {
      c.fillRoundedRect(cx - 56, cy - 44, 112, 88, 8, WHITE, 0.94);
      c.fillRect(cx - 56, cy - 44, 112, 22, EMERALD);
      c.drawText('CBE SLIP', cx - 44, cy - 38, 2, WHITE, 1, 0);
      c.fillRect(cx - 44, cy - 10, 88, 5, NAVY_MAIN);
      c.fillRect(cx - 44, cy + 2, 64, 4, NAVY_LINE, 0.75);
      c.fillRect(cx - 44, cy + 14, 76, 4, GOLD);
      c.fillCircle(cx + 34, cy + 26, 13, EMERALD_BRIGHT);
      c.drawCheckmark(cx + 34, cy + 26, 12, WHITE);
      break;
    }
    case 'preview': {
      c.fillRoundedRect(cx - 58, cy - 42, 116, 84, 8, NAVY_DEEP);
      c.strokeRect(cx - 58, cy - 42, 116, 84, 2, EMERALD_BRIGHT);
      c.fillRoundedRect(cx - 48, cy - 30, 34, 42, 4, NAVY_LINE);
      c.fillCircle(cx - 31, cy - 16, 7, MUTED);
      c.fillEllipse(cx - 31, cy + 1, 11, 7, MUTED);
      c.fillRect(cx - 6, cy - 26, 54, 5, WHITE);
      c.fillRect(cx - 6, cy - 14, 44, 4, GOLD_SOFT);
      c.fillRect(cx - 6, cy - 2, 50, 4, MUTED);
      c.fillRoundedRect(cx - 48, cy + 20, 96, 14, 4, EMERALD_BRIGHT);
      c.drawText('CONFIRM', cx - 28, cy + 23, 1, NAVY_DEEP, 1, 2);
      break;
    }
    case 'tracker': {
      c.strokeCircle(cx - 6, cy - 6, 30, 4, GOLD);
      c.fillCircle(cx - 6, cy - 6, 22, NAVY_DEEP, 0.9);
      c.drawLine(cx + 16, cy + 16, cx + 44, cy + 44, 7, GOLD);
      c.fillRect(cx - 20, cy - 10, 28, 5, EMERALD_BRIGHT);
      c.fillRect(cx - 20, cy - 1, 18, 4, WHITE);
      break;
    }
    case 'finder': {
      c.drawLine(cx - 34, cy - 30, cx - 34, cy + 30, 3, GOLD);
      for (let i = -1; i <= 1; i++) {
        c.fillCircle(cx - 34, cy + i * 28, 9, EMERALD_BRIGHT);
        c.fillRect(cx - 16, cy + i * 28 - 4, 62, 7, i === 0 ? GOLD_SOFT : WHITE, 0.9);
      }
      break;
    }
    case 'lock': {
      c.strokeCircle(cx, cy - 16, 18, 6, GOLD);
      c.fillRect(cx - 24, cy - 16, 48, 12, NAVY_PANEL);
      c.fillRoundedRect(cx - 34, cy - 10, 68, 52, 8, GOLD);
      c.fillCircle(cx, cy + 12, 8, NAVY_DEEP);
      c.fillRect(cx - 3, cy + 16, 6, 14, NAVY_DEEP);
      break;
    }
    case 'chart': {
      c.fillRect(cx - 52, cy + 38, 104, 3, MUTED);
      c.fillRect(cx - 44, cy + 4, 18, 34, NAVY_LINE);
      c.fillRect(cx - 18, cy - 18, 18, 56, GOLD);
      c.fillRect(cx + 8, cy - 36, 18, 74, EMERALD_BRIGHT);
      c.fillRect(cx + 34, cy - 8, 14, 46, GOLD_SOFT);
      break;
    }
    case 'tasks': {
      c.fillRoundedRect(cx - 44, cy - 44, 88, 88, 8, NAVY_DEEP);
      c.strokeRect(cx - 44, cy - 44, 88, 88, 2, GOLD);
      c.fillRoundedRect(cx - 22, cy - 52, 44, 14, 4, GOLD);
      for (let i = -1; i <= 1; i++) {
        c.fillCircle(cx - 26, cy + i * 22 + 2, 7, EMERALD_BRIGHT);
        c.drawCheckmark(cx - 26, cy + i * 22 + 2, 7, WHITE);
        c.fillRect(cx - 10, cy + i * 22 - 1, 44, 6, WHITE, 0.9);
      }
      break;
    }
    case 'board': {
      c.fillRoundedRect(cx - 56, cy - 36, 112, 68, 6, EMERALD);
      c.strokeRect(cx - 56, cy - 36, 112, 68, 4, GOLD);
      c.fillRect(cx - 42, cy - 20, 48, 5, WHITE);
      c.fillRect(cx - 42, cy - 8, 72, 4, GOLD_SOFT);
      c.fillRect(cx - 42, cy + 4, 60, 4, WHITE, 0.8);
      c.fillRect(cx - 42, cy + 16, 40, 4, MUTED);
      c.drawLine(cx - 24, cy + 32, cx - 36, cy + 48, 4, GOLD);
      c.drawLine(cx + 24, cy + 32, cx + 36, cy + 48, 4, GOLD);
      break;
    }
    case 'guide': {
      c.drawLine(cx - 42, cy, cx + 42, cy, 3, GOLD);
      for (let i = 0; i < 4; i++) {
        const nx = cx - 42 + i * 28;
        c.fillCircle(nx, cy, 12, i === 3 ? EMERALD_BRIGHT : GOLD);
        c.drawText(String(i + 1), nx - 4, cy - 5, 2, NAVY_DEEP, 1, 0);
      }
      c.fillRect(cx - 44, cy + 24, 88, 5, MUTED, 0.8);
      c.fillRect(cx - 28, cy - 28, 56, 5, GOLD_SOFT, 0.85);
      break;
    }
    case 'campus': {
      // Classical pediment + 4 pillars
      for (let i = 0; i < 18; i++) {
        const hw = i * 3.1;
        c.fillRect(cx - hw, cy - 42 + i, hw * 2, 1, GOLD);
      }
      c.fillRect(cx - 56, cy - 24, 112, 6, GOLD_SOFT);
      for (let i = 0; i < 4; i++) {
        c.fillRect(cx - 44 + i * 26, cy - 16, 10, 46, WHITE);
      }
      c.fillRect(cx - 58, cy + 30, 116, 8, GOLD);
      c.fillRect(cx - 64, cy + 38, 128, 6, EMERALD_BRIGHT);
      break;
    }
  }
}

// CRC32 for PNG chunks
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function writeUint32BE(out: Uint8Array, offset: number, val: number): void {
  out[offset] = (val >>> 24) & 0xff;
  out[offset + 1] = (val >>> 16) & 0xff;
  out[offset + 2] = (val >>> 8) & 0xff;
  out[offset + 3] = val & 0xff;
}

function buildPngChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length);
  writeUint32BE(chunk, 0, data.length);
  for (let i = 0; i < 4; i++) chunk[4 + i] = type.charCodeAt(i);
  chunk.set(data, 8);
  const crc = crc32(chunk.subarray(4, 8 + data.length));
  writeUint32BE(chunk, 8 + data.length, crc);
  return chunk;
}

function adler32(data: Uint8Array): number {
  let s1 = 1;
  let s2 = 0;
  for (let i = 0; i < data.length; i++) {
    s1 = (s1 + data[i]) % 65521;
    s2 = (s2 + s1) % 65521;
  }
  return ((s2 << 16) | s1) >>> 0;
}

function storedZlibCompress(raw: Uint8Array): Uint8Array {
  const maxBlock = 65535;
  const numBlocks = Math.ceil(raw.length / maxBlock);
  const out = new Uint8Array(2 + raw.length + numBlocks * 5 + 4);
  out[0] = 0x78;
  out[1] = 0x01;
  let pos = 2;
  let offset = 0;
  while (offset < raw.length) {
    const len = Math.min(maxBlock, raw.length - offset);
    const isLast = offset + len >= raw.length ? 1 : 0;
    out[pos++] = isLast;
    out[pos++] = len & 0xff;
    out[pos++] = (len >>> 8) & 0xff;
    const nlen = ~len & 0xffff;
    out[pos++] = nlen & 0xff;
    out[pos++] = (nlen >>> 8) & 0xff;
    out.set(raw.subarray(offset, offset + len), pos);
    pos += len;
    offset += len;
  }
  writeUint32BE(out, pos, adler32(raw));
  return out;
}

async function zlibDeflate(raw: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream === 'function') {
    try {
      const cs = new CompressionStream('deflate');
      const writer = cs.writable.getWriter();
      const copy = new Uint8Array(raw.byteLength);
      copy.set(raw);
      void writer.write(copy);
      void writer.close();
      const reader = cs.readable.getReader();
      const parts: Uint8Array[] = [];
      let total = 0;
      while (true) {
        const {done, value} = await reader.read();
        if (done) break;
        if (value) {
          parts.push(value);
          total += value.byteLength;
        }
      }
      const compressed = new Uint8Array(total);
      let cursor = 0;
      for (const p of parts) {
        compressed.set(p, cursor);
        cursor += p.byteLength;
      }
      return compressed;
    } catch {
      // Fallback to stored zlib block
    }
  }
  return storedZlibCompress(raw);
}

async function encodeRgbPng(width: number, height: number, pixels: Uint8Array): Promise<Uint8Array> {
  const stride = width * 3;
  const scanlines = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const srcStart = y * stride;
    const dstStart = y * (stride + 1);
    scanlines[dstStart] = 0; // filter: None
    scanlines.set(pixels.subarray(srcStart, srcStart + stride), dstStart + 1);
  }

  const ihdr = new Uint8Array(13);
  writeUint32BE(ihdr, 0, width);
  writeUint32BE(ihdr, 4, height);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type: RGB
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const idatData = await zlibDeflate(scanlines);

  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdrChunk = buildPngChunk('IHDR', ihdr);
  const idatChunk = buildPngChunk('IDAT', idatData);
  const iendChunk = buildPngChunk('IEND', new Uint8Array(0));

  const png = new Uint8Array(
    signature.length + ihdrChunk.length + idatChunk.length + iendChunk.length,
  );
  let pos = 0;
  png.set(signature, pos);
  pos += signature.length;
  png.set(ihdrChunk, pos);
  pos += ihdrChunk.length;
  png.set(idatChunk, pos);
  pos += idatChunk.length;
  png.set(iendChunk, pos);
  return png;
}

export async function renderTelegramCardPng(slot: TelegramCardSlot): Promise<Uint8Array> {
  const meta = TELEGRAM_CARD_META[slot];
  const W = 720;
  const H = 288;
  const c = new RgbCanvas(W, H);

  // Smooth deep navy diagonal gradient background (#071A30 -> #0B2545 -> #10325A)
  for (let y = 0; y < H; y++) {
    const ty = y / H;
    for (let x = 0; x < W; x++) {
      const tx = x / W;
      const mix = ty * 0.55 + tx * 0.45;
      const idx = (y * W + x) * 3;
      c.pixels[idx] = Math.round(NAVY_DEEP[0] + (16 - NAVY_DEEP[0]) * mix);
      c.pixels[idx + 1] = Math.round(NAVY_DEEP[1] + (50 - NAVY_DEEP[1]) * mix);
      c.pixels[idx + 2] = Math.round(NAVY_DEEP[2] + (90 - NAVY_DEEP[2]) * mix);
    }
  }

  // Subtle architectural grid dots
  for (let gy = 28; gy < H - 32; gy += 28) {
    for (let gx = 28; gx < W - 20; gx += 28) {
      c.blendPixel(gx, gy, WHITE, 0.08);
    }
  }

  // Top & outer frame accents
  c.fillRect(0, 0, W, 6, GOLD);
  c.fillRect(0, H - 34, W, 34, NAVY_DEEP, 0.92);
  c.fillRect(0, H - 34, W, 2, meta.accent === 'emerald' ? EMERALD_BRIGHT : GOLD, 0.75);

  // Left bespoke HUD graphic module
  drawCardIcon(c, meta, 28, 30, 196, 196);

  // Right typography panel
  const tx = 256;
  const accentColor = meta.accent === 'emerald' ? EMERALD_BRIGHT : GOLD;

  // Badge pill bar
  const badgeW = Math.max(96, c.measureText(meta.badge, 2, 1) + 28);
  c.fillRoundedRect(tx, 34, badgeW, 28, 6, meta.accent === 'emerald' ? EMERALD : GOLD);
  c.drawText(
    meta.badge,
    tx + 14,
    41,
    2,
    meta.accent === 'emerald' ? WHITE : NAVY_DEEP,
    1,
    1,
  );

  // School monogram on top right
  c.drawText('BBSS', W - 78, 41, 2, MUTED, 0.55, 1);

  // Main title (bold 4x bitmap with crisp shadow)
  const titleScale = meta.title.length > 13 ? 3 : 4;
  c.drawText(meta.title, tx + 2, 82, titleScale, NAVY_DEEP, 0.95, 1);
  c.drawText(meta.title, tx, 80, titleScale, WHITE, 1, 1);

  // Gold accent bar
  c.fillRect(tx, 118, 120, 3, accentColor);

  // Subtitle
  c.drawText(meta.subtitle, tx, 130, 2, GOLD_SOFT, 0.96, 0.5);

  // 3 visual checklist callout rows
  for (let i = 0; i < 3; i++) {
    const ry = 160 + i * 24;
    c.fillCircle(tx + 8, ry + 7, 6, EMERALD_BRIGHT);
    c.drawCheckmark(tx + 8, ry + 7, 6, NAVY_DEEP);
    c.drawText(meta.checklist[i], tx + 24, ry, 2, WHITE, 0.92, 0);
  }

  // Bottom institutional strip
  c.drawText('BIFTU BARI SECONDARY SCHOOL', 28, H - 24, 2, GOLD_SOFT, 0.95, 0);
  c.drawText('OM / AM / EN', W - 166, H - 24, 2, EMERALD_BRIGHT, 0.95, 0);

  return await encodeRgbPng(W, H, c.pixels);
}
