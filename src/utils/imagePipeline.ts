import type {StampTransform} from '../types/school';

export const DEFAULT_SCHOOL_STAMP_TRANSFORM: StampTransform = {
  threshold: 215,
  softness: 18,
  inkBoost: 1.35,
  inkColor: 'original',
  rotationDeg: -12,
  scale: 1,
  opacity: 0.8,
  offsetX: 0,
  offsetY: 0,
};

export const DEFAULT_DIRECTOR_STAMP_TRANSFORM: StampTransform = {
  threshold: 215,
  softness: 18,
  inkBoost: 1.35,
  inkColor: '#0B3B8C',
  rotationDeg: -3,
  scale: 1,
  opacity: 0.88,
  offsetX: 0,
  offsetY: 0,
};

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = (e) => reject(e);
    img.src = src;
  });
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  return [
    parseInt(clean.slice(0, 2), 16) || 11,
    parseInt(clean.slice(2, 4), 16) || 59,
    parseInt(clean.slice(4, 6), 16) || 140,
  ];
}

function trimTransparentCanvas(canvas: HTMLCanvasElement, maxEdge = 512): string {
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas.toDataURL('image/png');
  const {width, height} = canvas;
  const data = ctx.getImageData(0, 0, width, height).data;
  let minX = width;
  let minY = height;
  let maxX = 0;
  let maxY = 0;
  let found = false;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] > 10) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
        found = true;
      }
    }
  }

  if (!found) return canvas.toDataURL('image/png');
  const pad = 6;
  const sx = Math.max(0, minX - pad);
  const sy = Math.max(0, minY - pad);
  const sw = Math.min(width - sx, maxX - minX + 1 + pad * 2);
  const sh = Math.min(height - sy, maxY - minY + 1 + pad * 2);

  const scale = Math.min(1, maxEdge / Math.max(sw, sh));
  const dw = Math.max(1, Math.round(sw * scale));
  const dh = Math.max(1, Math.round(sh * scale));

  const out = document.createElement('canvas');
  out.width = dw;
  out.height = dh;
  const octx = out.getContext('2d');
  if (octx) {
    octx.drawImage(canvas, sx, sy, sw, sh, 0, 0, dw, dh);
  }
  return out.toDataURL('image/png');
}

/**
 * Removes light/white paper background sampled from corners, boosts ink contrast,
 * optionally recolors ink, and auto-trims transparent margins (512px max edge).
 */
export async function processStampImage(
  src: string,
  opts: Omit<Partial<StampTransform>, 'inkColor'> & {inkColor?: string},
  extraTiltDeg = 0,
): Promise<string> {
  const img = await loadImage(src);
  const maxDim = 640;
  const ratio = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
  const w = Math.max(1, Math.round((img.naturalWidth || 300) * ratio));
  const h = Math.max(1, Math.round((img.naturalHeight || 300) * ratio));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return src;

  if (extraTiltDeg !== 0) {
    ctx.save();
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, w, h);
    ctx.translate(w / 2, h / 2);
    ctx.rotate((extraTiltDeg * Math.PI) / 180);
    ctx.drawImage(img, -w / 2, -h / 2, w, h);
    ctx.restore();
  } else {
    ctx.drawImage(img, 0, 0, w, h);
  }

  const imageData = ctx.getImageData(0, 0, w, h);
  const d = imageData.data;

  // Sample average paper luminance from 4 corner patches
  const sampleCorners = [
    [2, 2],
    [w - 3, 2],
    [2, h - 3],
    [w - 3, h - 3],
  ];
  let sumLum = 0;
  let count = 0;
  for (const [cx, cy] of sampleCorners) {
    const idx = (Math.max(0, cy) * w + Math.max(0, cx)) * 4;
    if (d[idx + 3] > 200) {
      sumLum += 0.299 * d[idx] + 0.587 * d[idx + 1] + 0.114 * d[idx + 2];
      count += 1;
    }
  }
  const cornerLum = count > 0 ? sumLum / count : 245;
  const threshold = Math.min(245, Math.max(140, opts.threshold ?? 215));
  const softness = Math.max(2, opts.softness ?? 18);
  const inkBoost = Math.max(0.8, Math.min(2.2, opts.inkBoost ?? 1.35));
  const recolor = opts.inkColor && opts.inkColor !== 'original' ? hexToRgb(opts.inkColor) : null;

  // Adjust slightly if scanned paper is dimmer than pure white
  const effectiveThreshold = Math.min(threshold, cornerLum - 8);

  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 8) continue;
    const r = d[i];
    const g = d[i + 1];
    const b = d[i + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;

    if (lum >= effectiveThreshold + softness) {
      d[i + 3] = 0;
      continue;
    }

    let alphaFactor = 1;
    if (lum > effectiveThreshold - softness) {
      alphaFactor = 1 - (lum - (effectiveThreshold - softness)) / (softness * 2);
    }

    // Boost ink strength
    const boostedAlpha = Math.min(1, alphaFactor * inkBoost);
    d[i + 3] = Math.round(d[i + 3] * boostedAlpha);

    if (recolor) {
      d[i] = recolor[0];
      d[i + 1] = recolor[1];
      d[i + 2] = recolor[2];
    } else {
      // Gently deepen contrast while preserving original hue
      d[i] = Math.max(0, Math.min(255, Math.round((r - 128) * inkBoost + 128)));
      d[i + 1] = Math.max(0, Math.min(255, Math.round((g - 128) * inkBoost + 128)));
      d[i + 2] = Math.max(0, Math.min(255, Math.round((b - 128) * inkBoost + 128)));
    }
  }

  ctx.putImageData(imageData, 0, 0);
  return trimTransparentCanvas(canvas, 512);
}

/**
 * Generates built-in crisp rectangular Afaan Oromo directorStamp preset:
 * "I/G D/M/B SAD. 2FFAA BIIFTUU BARII"
 */
export function generateDefaultDirectorStamp(inkColor = '#0B3B8C'): string {
  const canvas = document.createElement('canvas');
  canvas.width = 460;
  canvas.height = 170;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = inkColor;
  ctx.fillStyle = inkColor;

  ctx.lineWidth = 5;
  ctx.strokeRect(10, 10, 440, 150);
  ctx.lineWidth = 2;
  ctx.strokeRect(18, 18, 424, 134);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 25px system-ui, -apple-system, sans-serif';
  ctx.fillText('I/G D/M/B SAD. 2FFAA', 230, 56);
  ctx.font = 'bold 30px system-ui, -apple-system, sans-serif';
  ctx.fillText('BIIFTUU BARII', 230, 96);
  ctx.font = '600 15px system-ui, -apple-system, sans-serif';
  ctx.fillText('OFFICE OF THE DIRECTOR • KORE WOREDA', 230, 132);

  return canvas.toDataURL('image/png');
}

/**
 * Generates built-in circular schoolStamp preset when none is uploaded yet.
 */
export function generateDefaultSchoolStamp(inkColor = '#0B3B8C'): string {
  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = 320;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.clearRect(0, 0, 320, 320);
  ctx.strokeStyle = inkColor;
  ctx.fillStyle = inkColor;

  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(160, 160, 146, 0, Math.PI * 2);
  ctx.stroke();

  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(160, 160, 134, 0, Math.PI * 2);
  ctx.stroke();

  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(160, 160, 92, 0, Math.PI * 2);
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 17px system-ui, sans-serif';
  ctx.fillText('BIFTU BARI', 160, 52);
  ctx.fillText('SECONDARY SCHOOL', 160, 268);
  ctx.font = 'bold 20px system-ui, sans-serif';
  ctx.fillText('OFFICIAL', 160, 146);
  ctx.font = 'bold 16px system-ui, sans-serif';
  ctx.fillText('SEAL', 160, 174);
  ctx.font = '600 11px system-ui, sans-serif';
  ctx.fillText('KORE • WEST ARSI', 160, 200);

  return canvas.toDataURL('image/png');
}

function encodeCanvasWebpOrJpeg(canvas: HTMLCanvasElement, quality = 0.82): string {
  const webp = canvas.toDataURL('image/webp', quality);
  if (webp.startsWith('data:image/webp')) {
    return webp;
  }
  return canvas.toDataURL('image/jpeg', quality);
}

/**
 * Automatic Identity Photo Pipeline:
 * Crops to 304×368px (19:23 aspect, 0.35 upper-center bias), applies brightness(1.04) contrast(1.06),
 * returns compact WebP (JPEG fallback) data URL.
 */
export async function cropIdentityPhoto(src: string): Promise<string> {
  const img = await loadImage(src);
  const targetW = 304;
  const targetH = 368;
  const targetAspect = targetW / targetH;
  const iw = img.naturalWidth || 1;
  const ih = img.naturalHeight || 1;
  const srcAspect = iw / ih;

  let sx = 0;
  let sy = 0;
  let sw = iw;
  let sh = ih;

  if (srcAspect > targetAspect) {
    sw = ih * targetAspect;
    sx = (iw - sw) / 2;
  } else {
    sh = iw / targetAspect;
    // 0.35 upper-center vertical bias to keep head/face well-framed
    sy = (ih - sh) * 0.35;
  }

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return src;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, targetW, targetH);
  ctx.filter = 'brightness(1.04) contrast(1.06)';
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, targetW, targetH);
  return encodeCanvasWebpOrJpeg(canvas, 0.82);
}

/**
 * Composites schoolStamp (rotated -12deg, multiply blend) onto portrait corner.
 */
export async function buildStampedIdentityPhoto(
  rawPhoto: string,
  schoolStamp?: string,
  transform?: StampTransform,
): Promise<string> {
  if (!rawPhoto) return '';
  if (!schoolStamp) return rawPhoto;
  try {
    const [photoImg, stampImg] = await Promise.all([loadImage(rawPhoto), loadImage(schoolStamp)]);
    const canvas = document.createElement('canvas');
    canvas.width = 304;
    canvas.height = 368;
    const ctx = canvas.getContext('2d');
    if (!ctx) return rawPhoto;

    ctx.drawImage(photoImg, 0, 0, 304, 368);

    const t = transform || DEFAULT_SCHOOL_STAMP_TRANSFORM;
    const size = 126 * t.scale;
    const cx = 238 + t.offsetX * 2;
    const cy = 300 + t.offsetY * 2;

    ctx.save();
    ctx.globalAlpha = Math.max(0.4, Math.min(0.95, t.opacity));
    ctx.globalCompositeOperation = 'multiply';
    ctx.translate(cx, cy);
    ctx.rotate((t.rotationDeg * Math.PI) / 180);
    ctx.drawImage(stampImg, -size / 2, -size / 2, size, size);
    ctx.restore();

    return encodeCanvasWebpOrJpeg(canvas, 0.82);
  } catch {
    return rawPhoto;
  }
}
