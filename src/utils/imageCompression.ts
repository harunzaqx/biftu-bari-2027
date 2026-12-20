export type UploadImageKind = 'receipt' | 'portrait' | 'media';

export interface CompressImageOptions {
  kind: UploadImageKind;
  /** Preserve alpha transparency for stamps, logos, and signatures. Defaults to true for media PNG/WebP. */
  preserveAlpha?: boolean;
}

export interface CompressedImageResult {
  dataUrl: string;
  blob: Blob;
  mimeType: string;
  originalBytes: number;
  outputBytes: number;
  compressed: boolean;
  summary: string;
  width?: number;
  height?: number;
}

export const ACCEPTED_IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
]);

const PASS_THROUGH_LIMIT_BYTES = 1.5 * 1024 * 1024;
const TARGET_MAX_BYTES = 4.5 * 1024 * 1024;
const HARD_SERVER_LIMIT_BYTES = 5 * 1024 * 1024;
const QUALITY_STEPS = [0.86, 0.78, 0.68, 0.58];

export function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function resolveMaxEdge(kind: UploadImageKind): number {
  return kind === 'receipt' ? 1600 : 1200;
}

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      if (!result) reject(new Error('Could not encode selected image.'));
      else resolve(result);
    };
    reader.onerror = () => reject(new Error('Could not read selected image.'));
    reader.readAsDataURL(blob);
  });
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality?: number,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mimeType, quality);
  });
}

function normalizeAcceptedMime(file: File): string | null {
  const rawType = (file.type || '').toLowerCase();
  if (rawType === 'image/jpg') return 'image/jpeg';
  if (ACCEPTED_IMAGE_MIME_TYPES.has(rawType)) return rawType;

  const lowerName = (file.name || '').toLowerCase();
  if (lowerName.endsWith('.png')) return 'image/png';
  if (lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg')) return 'image/jpeg';
  if (lowerName.endsWith('.webp')) return 'image/webp';
  return null;
}

interface DecodedSource {
  width: number;
  height: number;
  drawTo: (ctx: CanvasRenderingContext2D, width: number, height: number) => void;
  close: () => void;
}

async function decodeImageFile(file: File): Promise<DecodedSource> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        width: bitmap.width,
        height: bitmap.height,
        drawTo: (ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h),
        close: () => {
          try {
            bitmap.close();
          } catch {
            // ignore close errors
          }
        },
      };
    } catch {
      // Fallback to HTMLImageElement below
    }
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode selected image.'));
      el.src = objectUrl;
    });
    return {
      width: img.naturalWidth || img.width || 1,
      height: img.naturalHeight || img.height || 1,
      drawTo: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
      close: () => URL.revokeObjectURL(objectUrl),
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

function detectCanvasTransparency(ctx: CanvasRenderingContext2D, width: number, height: number): boolean {
  try {
    const sampleW = Math.min(64, width);
    const sampleH = Math.min(64, height);
    const data = ctx.getImageData(0, 0, sampleW, sampleH).data;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] < 250) return true;
    }
  } catch {
    return false;
  }
  return false;
}

/**
 * Shared client-side image compression helper used across Online Enrollment
 * receipts/portraits, Student/Teacher profile photos, and Settings media uploads.
 *
 * - Strictly accepts PNG, JPEG, and WebP (including files > 5 MB before compression).
 * - Passes through unchanged when already under 1.5 MB.
 * - Scales proportionally inside 1600px (receipts) or 1200px (portraits/media),
 *   exporting as WebP (JPEG fallback, or PNG when alpha transparency is required)
 *   stepping quality down (0.86 -> 0.78 -> 0.68 -> 0.58) to stay strictly under 4.5 MB.
 */
export async function compressImageForUpload(
  file: File,
  options: CompressImageOptions,
): Promise<CompressedImageResult> {
  const mime = normalizeAcceptedMime(file);
  if (!mime) {
    throw new Error('Unsupported image format. Please choose a PNG, JPEG, or WebP file.');
  }

  const originalBytes = file.size;

  // Fast pass-through for already compact supported files (keeps alpha intact)
  if (originalBytes > 0 && originalBytes < PASS_THROUGH_LIMIT_BYTES) {
    const dataUrl = await readBlobAsDataUrl(file);
    return {
      dataUrl,
      blob: file,
      mimeType: mime,
      originalBytes,
      outputBytes: originalBytes,
      compressed: false,
      summary: `Ready (${formatBytesCompact(originalBytes)})`,
    };
  }

  const decoded = await decodeImageFile(file);
  try {
    const maxEdge = resolveMaxEdge(options.kind);
    const baseScale = Math.min(1, maxEdge / Math.max(decoded.width || 1, decoded.height || 1));
    const wantsAlphaCandidate =
      options.preserveAlpha ?? (options.kind === 'media' && (mime === 'image/png' || mime === 'image/webp'));

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas image processing is unavailable in this browser.');
    }

    const scalePasses = [1, 0.82, 0.66];
    let bestBlob: Blob | null = null;
    let bestWidth = Math.max(1, Math.round(decoded.width * baseScale));
    let bestHeight = Math.max(1, Math.round(decoded.height * baseScale));

    for (const passFactor of scalePasses) {
      const targetW = Math.max(1, Math.round(decoded.width * baseScale * passFactor));
      const targetH = Math.max(1, Math.round(decoded.height * baseScale * passFactor));
      canvas.width = targetW;
      canvas.height = targetH;
      ctx.clearRect(0, 0, targetW, targetH);
      decoded.drawTo(ctx, targetW, targetH);

      const hasAlpha =
        wantsAlphaCandidate && (mime === 'image/png' || mime === 'image/webp')
          ? detectCanvasTransparency(ctx, targetW, targetH) || options.preserveAlpha === true
          : false;

      // Try WebP first (supports alpha + compact), then JPEG (or PNG if alpha required)
      for (const quality of QUALITY_STEPS) {
        const webpBlob = await canvasToBlob(canvas, 'image/webp', quality);
        if (webpBlob && webpBlob.type === 'image/webp') {
          if (!bestBlob || webpBlob.size < bestBlob.size) {
            bestBlob = webpBlob;
            bestWidth = targetW;
            bestHeight = targetH;
          }
          if (webpBlob.size < TARGET_MAX_BYTES) {
            const dataUrl = await readBlobAsDataUrl(webpBlob);
            return {
              dataUrl,
              blob: webpBlob,
              mimeType: webpBlob.type,
              originalBytes,
              outputBytes: webpBlob.size,
              compressed: true,
              summary: `Compressed ${formatBytesCompact(originalBytes)} → ${formatBytesCompact(webpBlob.size)}`,
              width: targetW,
              height: targetH,
            };
          }
          continue;
        }

        // Browser does not support WebP encoding — fall back cleanly
        if (hasAlpha) {
          const pngBlob = await canvasToBlob(canvas, 'image/png');
          if (pngBlob) {
            if (!bestBlob || pngBlob.size < bestBlob.size) {
              bestBlob = pngBlob;
              bestWidth = targetW;
              bestHeight = targetH;
            }
            if (pngBlob.size < TARGET_MAX_BYTES) {
              const dataUrl = await readBlobAsDataUrl(pngBlob);
              return {
                dataUrl,
                blob: pngBlob,
                mimeType: pngBlob.type,
                originalBytes,
                outputBytes: pngBlob.size,
                compressed: true,
                summary: `Compressed ${formatBytesCompact(originalBytes)} → ${formatBytesCompact(pngBlob.size)}`,
                width: targetW,
                height: targetH,
              };
            }
          }
          break; // PNG ignores quality; proceed to smaller dimension pass
        }

        const jpegBlob = await canvasToBlob(canvas, 'image/jpeg', quality);
        if (jpegBlob) {
          if (!bestBlob || jpegBlob.size < bestBlob.size) {
            bestBlob = jpegBlob;
            bestWidth = targetW;
            bestHeight = targetH;
          }
          if (jpegBlob.size < TARGET_MAX_BYTES) {
            const dataUrl = await readBlobAsDataUrl(jpegBlob);
            return {
              dataUrl,
              blob: jpegBlob,
              mimeType: jpegBlob.type,
              originalBytes,
              outputBytes: jpegBlob.size,
              compressed: true,
              summary: `Compressed ${formatBytesCompact(originalBytes)} → ${formatBytesCompact(jpegBlob.size)}`,
              width: targetW,
              height: targetH,
            };
          }
        }
      }
    }

    if (!bestBlob) {
      throw new Error('Could not compress selected image. Please try another file.');
    }
    if (bestBlob.size > HARD_SERVER_LIMIT_BYTES) {
      throw new Error(
        `Image is still ${formatBytesCompact(bestBlob.size)} after compression (max 5 MB). Please crop or choose a smaller file.`,
      );
    }

    const dataUrl = await readBlobAsDataUrl(bestBlob);
    return {
      dataUrl,
      blob: bestBlob,
      mimeType: bestBlob.type,
      originalBytes,
      outputBytes: bestBlob.size,
      compressed: true,
      summary: `Compressed ${formatBytesCompact(originalBytes)} → ${formatBytesCompact(bestBlob.size)}`,
      width: bestWidth,
      height: bestHeight,
    };
  } finally {
    decoded.close();
  }
}
