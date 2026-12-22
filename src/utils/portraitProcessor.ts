/**
 * Smart client-side portrait auto-cropper, quality adjuster, and selfie/non-portrait guard.
 * Zero extra server cost — runs strictly in the browser via Canvas + optional FaceDetector API.
 */

export const INVALID_PORTRAIT_MESSAGE =
  'Please upload a clear front-facing portrait photo of the student—receipts, landscapes, or blank images are not accepted.';

export interface PortraitBoundingBox {
  /** Normalized center X (0..1) of detected face/head */
  cx: number;
  /** Normalized center Y (0..1) of detected face/head */
  cy: number;
  /** Normalized suggested crop box size relative to min(width, height) */
  width: number;
  height: number;
  source: 'face-detector' | 'skin-tone' | 'center-fallback';
}

export interface PortraitAnalysisResult {
  ok: boolean;
  error?: string;
  /** Clean full-size source data URL (for interactive crop/rotate adjuster) */
  sourceDataUrl?: string;
  /** Source natural width/height */
  sourceWidth?: number;
  sourceHeight?: number;
  /** Auto-detected face/head box */
  suggestedBox?: PortraitBoundingBox;
  /** Initial auto-cropped & compressed WebP/JPEG data URL */
  croppedDataUrl?: string;
  /** Initial compressed binary Blob */
  croppedBlob?: Blob;
  /** Summary text e.g. "Optimized 640px · 42 KB WebP" */
  summary?: string;
  /** Normalized brightness/contrast parameters applied */
  autoTone?: {brightness: number; contrast: number};
}

export interface PortraitAdjustOptions {
  /** Rotation in degrees (0, 90, 180, 270) */
  rotationDeg: number;
  /** Zoom multiplier (1.0 .. 2.4) */
  zoom: number;
  /** Offset X in -0.5 .. 0.5 of frame width */
  offsetX: number;
  /** Offset Y in -0.5 .. 0.5 of frame height */
  offsetY: number;
  /** Output aspect: '3:4' for ID cards (304x368..480x640) or '1:1' square */
  aspect?: '3:4' | '1:1';
  /** Auto brightness/contrast adjustments computed during analysis */
  autoTone?: {brightness: number; contrast: number};
  /** Output max dimension (default 640px) */
  maxEdgePx?: number;
  /** Target max bytes (default 70 KB) */
  targetMaxBytes?: number;
}

interface FaceDetectorResult {
  boundingBox: {x: number; y: number; width: number; height: number};
}

interface BrowserFaceDetector {
  detect(source: ImageBitmapSource): Promise<FaceDetectorResult[]>;
}

type FaceDetectorCtor = new (options?: {
  fastMode?: boolean;
  maxDetectedFaces?: number;
}) => BrowserFaceDetector;

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode image file.'));
    img.src = src;
  });
}

function readFileAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read image file.'));
    reader.readAsDataURL(file);
  });
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mimeType, quality);
  });
}

function formatBytesKb(bytes: number): string {
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function isSkinTonePixel(r: number, g: number, b: number): boolean {
  // Broad YCbCr human skin range calibrated to work cleanly across all skin tones & indoor lighting
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  if (y < 32 || y > 245) return false;
  const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
  const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
  return cb >= 72 && cb <= 132 && cr >= 129 && cr <= 180;
}

function computeToneAdjustment(
  data: Uint8ClampedArray,
  pixelCount: number,
): {brightness: number; contrast: number} {
  let sumLum = 0;
  let sumSq = 0;
  for (let i = 0; i < data.length; i += 4) {
    const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    sumLum += lum;
    sumSq += lum * lum;
  }
  const mean = sumLum / Math.max(1, pixelCount);
  const std = Math.sqrt(Math.max(0, sumSq / Math.max(1, pixelCount) - mean * mean));

  let brightness = 1.0;
  if (mean < 92) brightness = Math.min(1.24, 1 + (108 - mean) / 220);
  else if (mean > 195) brightness = Math.max(0.88, 1 - (mean - 180) / 360);

  let contrast = 1.0;
  if (std < 38) contrast = Math.min(1.22, 1 + (46 - std) / 150);

  return {
    brightness: Math.round(brightness * 100) / 100,
    contrast: Math.round(contrast * 100) / 100,
  };
}

/**
 * Compute average edge sharpness via discrete Laplacian variance on a grayscale downscale.
 * Very low values indicate blank images, heavy blur, or flat screenshots.
 */
function computeSharpnessVariance(data: Uint8ClampedArray, w: number, h: number): number {
  const gray = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const p = i * 4;
    gray[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
  }
  let sum = 0;
  let sumSq = 0;
  let count = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = y * w + x;
      const lap =
        4 * gray[idx] -
        gray[idx - 1] -
        gray[idx + 1] -
        gray[idx - w] -
        gray[idx + w];
      sum += lap;
      sumSq += lap * lap;
      count++;
    }
  }
  const mean = sum / Math.max(1, count);
  return Math.max(0, sumSq / Math.max(1, count) - mean * mean);
}

/**
 * Detect blank, extreme screenshot, blurry, document/receipt-like, or zero-face images.
 */
async function analyzePortraitImage(
  img: HTMLImageElement,
): Promise<{
  ok: boolean;
  error?: string;
  box: PortraitBoundingBox;
  autoTone: {brightness: number; contrast: number};
}> {
  const natW = img.naturalWidth || img.width;
  const natH = img.naturalHeight || img.height;
  if (!natW || !natH || natW < 80 || natH < 80) {
    return {
      ok: false,
      error: INVALID_PORTRAIT_MESSAGE,
      box: {cx: 0.5, cy: 0.42, width: 0.8, height: 0.8, source: 'center-fallback'},
      autoTone: {brightness: 1, contrast: 1},
    };
  }

  // Reject extreme tall/wide screenshots (e.g., long bank receipt screenshots or wide banners)
  const aspect = natW / natH;
  if (aspect < 0.42 || aspect > 2.2) {
    return {
      ok: false,
      error: INVALID_PORTRAIT_MESSAGE,
      box: {cx: 0.5, cy: 0.42, width: 0.8, height: 0.8, source: 'center-fallback'},
      autoTone: {brightness: 1, contrast: 1},
    };
  }

  // Downscale for fast pixel/variance/skin-tone analysis
  const sampleW = 160;
  const sampleH = Math.max(64, Math.min(240, Math.round((natH / natW) * sampleW)));
  const sampleCanvas = document.createElement('canvas');
  sampleCanvas.width = sampleW;
  sampleCanvas.height = sampleH;
  const sCtx = sampleCanvas.getContext('2d');
  if (!sCtx) {
    return {
      ok: true,
      box: {cx: 0.5, cy: 0.42, width: 0.85, height: 0.85, source: 'center-fallback'},
      autoTone: {brightness: 1, contrast: 1},
    };
  }
  sCtx.drawImage(img, 0, 0, sampleW, sampleH);
  const {data} = sCtx.getImageData(0, 0, sampleW, sampleH);
  const totalPixels = sampleW * sampleH;

  // Color variance & white/document background dominance check
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let sumLum = 0;
  let sumLumSq = 0;
  let nearWhiteCount = 0;
  let nearDarkCount = 0;
  let skinCount = 0;
  let skinWeightedX = 0;
  let skinWeightedY = 0;
  let skinCenterCount = 0;

  // Central head-and-shoulders region (excludes far corners where white receipt borders sit)
  const xMin = Math.floor(sampleW * 0.14);
  const xMax = Math.floor(sampleW * 0.86);
  const yMin = Math.floor(sampleH * 0.08);
  const yMax = Math.floor(sampleH * 0.84);

  for (let y = 0; y < sampleH; y++) {
    for (let x = 0; x < sampleW; x++) {
      const p = (y * sampleW + x) * 4;
      const r = data[p];
      const g = data[p + 1];
      const b = data[p + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      sumR += r;
      sumG += g;
      sumB += b;
      sumLum += lum;
      sumLumSq += lum * lum;
      if (r > 235 && g > 235 && b > 235) nearWhiteCount++;
      if (r < 22 && g < 22 && b < 22) nearDarkCount++;

      if (isSkinTonePixel(r, g, b)) {
        skinCount++;
        if (x >= xMin && x <= xMax && y >= yMin && y <= yMax) {
          skinCenterCount++;
          skinWeightedX += x;
          skinWeightedY += y;
        }
      }
    }
  }

  const meanLum = sumLum / totalPixels;
  const lumStd = Math.sqrt(Math.max(0, sumLumSq / totalPixels - meanLum * meanLum));
  const avgR = sumR / totalPixels;
  const avgG = sumG / totalPixels;
  const avgB = sumB / totalPixels;
  const channelSpread =
    Math.max(Math.abs(avgR - avgG), Math.abs(avgG - avgB), Math.abs(avgR - avgB));

  // Reject blank / solid-color / completely dark frames
  if (lumStd < 12 || nearDarkCount / totalPixels > 0.9 || nearWhiteCount / totalPixels > 0.86) {
    return {
      ok: false,
      error: INVALID_PORTRAIT_MESSAGE,
      box: {cx: 0.5, cy: 0.42, width: 0.8, height: 0.8, source: 'center-fallback'},
      autoTone: {brightness: 1, contrast: 1},
    };
  }

  // Compute sharpness — reject severely blurry or flat images
  const sharpness = computeSharpnessVariance(data, sampleW, sampleH);
  if (sharpness < 18) {
    return {
      ok: false,
      error: INVALID_PORTRAIT_MESSAGE,
      box: {cx: 0.5, cy: 0.42, width: 0.8, height: 0.8, source: 'center-fallback'},
      autoTone: {brightness: 1, contrast: 1},
    };
  }

  // Check for high-contrast receipt / white paper UI screenshot: mostly pure white with tiny skin %
  const whiteRatio = nearWhiteCount / totalPixels;
  const skinRatio = skinCount / totalPixels;
  const centerSkinRatio =
    skinCenterCount / Math.max(1, (xMax - xMin) * (yMax - yMin));
  if (whiteRatio > 0.62 && skinRatio < 0.08) {
    return {
      ok: false,
      error: INVALID_PORTRAIT_MESSAGE,
      box: {cx: 0.5, cy: 0.42, width: 0.8, height: 0.8, source: 'center-fallback'},
      autoTone: {brightness: 1, contrast: 1},
    };
  }

  const autoTone = computeToneAdjustment(data, totalPixels);

  // Try native browser FaceDetector API when available (Chrome Android / Chromium)
  let detectedBox: PortraitBoundingBox | null = null;
  if (typeof window !== 'undefined' && 'FaceDetector' in window) {
    try {
      const Detector = (window as unknown as {FaceDetector: FaceDetectorCtor}).FaceDetector;
      const detector = new Detector({fastMode: true, maxDetectedFaces: 3});
      const faces = await detector.detect(img);
      if (faces.length > 0) {
        // Choose largest detected face
        const primary = faces.reduce((best, cur) =>
          cur.boundingBox.width * cur.boundingBox.height >
          best.boundingBox.width * best.boundingBox.height
            ? cur
            : best,
        );
        const bb = primary.boundingBox;
        detectedBox = {
          cx: Math.max(0.15, Math.min(0.85, (bb.x + bb.width / 2) / natW)),
          // Bias slightly above center for natural top headroom
          cy: Math.max(0.15, Math.min(0.8, (bb.y + bb.height * 0.46) / natH)),
          width: Math.max(0.45, Math.min(1, (bb.width * 2.1) / natW)),
          height: Math.max(0.45, Math.min(1, (bb.height * 2.2) / natH)),
          source: 'face-detector',
        };
      }
    } catch {
      // FaceDetector threw (unsupported codec/policy) — seamlessly use skin-tone fallback
    }
  }

  if (detectedBox) {
    return {ok: true, box: detectedBox, autoTone};
  }

  // Fallback portrait detection: require meaningful human skin-tone concentration near center
  // (Rejects pure text screenshots, landscapes with sky/grass only, blank walls, or grayscale documents)
  const hasWarmPortraitPresence =
    centerSkinRatio >= 0.055 && (skinRatio >= 0.045 || channelSpread >= 6);
  if (!hasWarmPortraitPresence) {
    return {
      ok: false,
      error: INVALID_PORTRAIT_MESSAGE,
      box: {cx: 0.5, cy: 0.42, width: 0.8, height: 0.8, source: 'center-fallback'},
      autoTone: {brightness: 1, contrast: 1},
    };
  }

  const cx = Math.max(0.2, Math.min(0.8, skinWeightedX / skinCenterCount / sampleW));
  const cy = Math.max(0.18, Math.min(0.75, skinWeightedY / skinCenterCount / sampleH));

  return {
    ok: true,
    box: {
      cx,
      cy,
      width: 0.78,
      height: 0.84,
      source: 'skin-tone',
    },
    autoTone,
  };
}

/**
 * Render a portrait image with rotation, zoom, pan, aspect crop, and auto brightness/contrast.
 * Compresses cleanly to WebP (fallback JPEG) targeting <= 70 KB and max 640px edge.
 */
export async function renderAdjustedPortrait(
  sourceDataUrl: string,
  options: PortraitAdjustOptions,
): Promise<{blob: Blob; dataUrl: string; summary: string; mimeType: string}> {
  const img = await loadImage(sourceDataUrl);
  const natW = img.naturalWidth || img.width;
  const natH = img.naturalHeight || img.height;

  const rot = (((options.rotationDeg % 360) + 360) % 360) as 0 | 90 | 180 | 270;
  const isRotated = rot === 90 || rot === 270;
  const baseW = isRotated ? natH : natW;
  const baseH = isRotated ? natW : natH;

  // Draw rotated full frame onto intermediate canvas
  const rotCanvas = document.createElement('canvas');
  rotCanvas.width = baseW;
  rotCanvas.height = baseH;
  const rCtx = rotCanvas.getContext('2d');
  if (!rCtx) throw new Error('Canvas unavailable on this browser.');

  rCtx.save();
  if (options.autoTone) {
    const b = Math.max(0.82, Math.min(1.28, options.autoTone.brightness));
    const c = Math.max(0.88, Math.min(1.28, options.autoTone.contrast));
    if (b !== 1 || c !== 1) {
      rCtx.filter = `brightness(${b}) contrast(${c})`;
    }
  }
  rCtx.translate(baseW / 2, baseH / 2);
  rCtx.rotate((rot * Math.PI) / 180);
  rCtx.drawImage(img, -natW / 2, -natH / 2);
  rCtx.restore();

  const aspectRatio = options.aspect === '1:1' ? 1 : 3 / 4;
  const maxEdge = options.maxEdgePx ?? 640;
  const outH = options.aspect === '1:1' ? maxEdge : maxEdge;
  const outW = options.aspect === '1:1' ? maxEdge : Math.round(outH * aspectRatio);

  const outCanvas = document.createElement('canvas');
  outCanvas.width = outW;
  outCanvas.height = outH;
  const oCtx = outCanvas.getContext('2d');
  if (!oCtx) throw new Error('Canvas unavailable on this browser.');

  // Fill soft white background for transparent PNGs
  oCtx.fillStyle = '#FFFFFF';
  oCtx.fillRect(0, 0, outW, outH);

  // Compute cover source rect adjusted by zoom + offset
  const zoom = Math.max(1, Math.min(2.6, options.zoom || 1));
  const targetRatio = outW / outH;
  const srcRatio = baseW / baseH;

  let cropW = baseW;
  let cropH = baseH;
  if (srcRatio > targetRatio) {
    cropW = baseH * targetRatio;
  } else {
    cropH = baseW / targetRatio;
  }
  cropW = cropW / zoom;
  cropH = cropH / zoom;

  const maxShiftX = Math.max(0, (baseW - cropW) / 2);
  const maxShiftY = Math.max(0, (baseH - cropH) / 2);
  const centerX = baseW / 2 + options.offsetX * baseW * 0.5;
  const centerY = baseH / 2 + options.offsetY * baseH * 0.5;

  const sx = Math.max(0, Math.min(baseW - cropW, centerX - cropW / 2));
  const sy = Math.max(0, Math.min(baseH - cropH, centerY - cropH / 2));

  // Avoid unused var warnings in strict TS
  void maxShiftX;
  void maxShiftY;

  oCtx.imageSmoothingEnabled = true;
  oCtx.imageSmoothingQuality = 'high';
  oCtx.drawImage(rotCanvas, sx, sy, cropW, cropH, 0, 0, outW, outH);

  const targetMaxBytes = options.targetMaxBytes ?? 70 * 1024;
  const qualities = [0.78, 0.68, 0.58, 0.48];
  let bestBlob: Blob | null = null;
  let bestMime = 'image/webp';

  for (const mime of ['image/webp', 'image/jpeg'] as const) {
    for (const q of qualities) {
      const candidate = await canvasToBlob(outCanvas, mime, q);
      if (!candidate) continue;
      if (mime === 'image/webp' && candidate.type !== 'image/webp') {
        // Browser lacks WebP encoder; skip to JPEG fallback
        break;
      }
      bestBlob = candidate;
      bestMime = candidate.type || mime;
      if (candidate.size <= targetMaxBytes) break;
    }
    if (bestBlob && bestBlob.size <= targetMaxBytes) break;
  }

  if (!bestBlob) {
    throw new Error('Could not encode optimized portrait image.');
  }

  const dataUrl = await readFileAsDataUrl(bestBlob);
  const fmt = bestMime.includes('webp') ? 'WebP' : 'JPEG';
  const summary = `Portrait ready · ${outW}×${outH} ${fmt} · ${formatBytesKb(bestBlob.size)}`;
  return {blob: bestBlob, dataUrl, summary, mimeType: bestMime};
}

/**
 * Full pipeline: validate file -> detect/guard non-portrait -> compute auto crop & tone ->
 * return source URL + initial cropped WebP blob so caller can open the Interactive Adjuster.
 */
export async function processUploadedPortrait(
  file: Blob,
  aspect: '3:4' | '1:1' = '3:4',
): Promise<PortraitAnalysisResult> {
  if (!file || !file.type.startsWith('image/')) {
    return {ok: false, error: INVALID_PORTRAIT_MESSAGE};
  }
  const sourceDataUrl = await readFileAsDataUrl(file);
  const img = await loadImage(sourceDataUrl);
  const analysis = await analyzePortraitImage(img);
  if (!analysis.ok) {
    return {ok: false, error: analysis.error || INVALID_PORTRAIT_MESSAGE};
  }

  // Convert suggested normalized center (0..1) into adjuster offsets (-0.5..0.5 relative to center)
  const initialOffsetX = Math.max(-0.5, Math.min(0.5, (analysis.box.cx - 0.5) * 1.4));
  const initialOffsetY = Math.max(-0.5, Math.min(0.5, (analysis.box.cy - 0.48) * 1.4));
  const initialZoom = analysis.box.source === 'face-detector' ? 1.18 : 1.08;

  const rendered = await renderAdjustedPortrait(sourceDataUrl, {
    rotationDeg: 0,
    zoom: initialZoom,
    offsetX: initialOffsetX,
    offsetY: initialOffsetY,
    aspect,
    autoTone: analysis.autoTone,
    maxEdgePx: 640,
    targetMaxBytes: 70 * 1024,
  });

  return {
    ok: true,
    sourceDataUrl,
    sourceWidth: img.naturalWidth || img.width,
    sourceHeight: img.naturalHeight || img.height,
    suggestedBox: analysis.box,
    croppedDataUrl: rendered.dataUrl,
    croppedBlob: rendered.blob,
    summary: rendered.summary,
    autoTone: analysis.autoTone,
  };
}
