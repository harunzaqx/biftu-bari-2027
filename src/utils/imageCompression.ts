export type UploadImageKind =
  | 'receipt'
  | 'transcript'
  | 'portrait'
  | 'campusPhoto'
  | 'media';

export interface CompressImageOptions {
  kind: UploadImageKind;
  /** Preserve alpha transparency for stamps, logos, and signatures. Defaults to true for media PNG/WebP. */
  preserveAlpha?: boolean;
}

export interface CompressedImageResult {
  dataUrl: string;
  blob: Blob;
  fileName: string;
  mimeType: string;
  originalBytes: number;
  outputBytes: number;
  compressed: boolean;
  sizeDeltaLabel: string;
  summary: string;
  width?: number;
  height?: number;
}

export interface PreparedPdfResult {
  blob: Blob;
  fileName: string;
  mimeType: 'application/pdf';
  originalBytes: number;
  outputBytes: number;
  sizeDeltaLabel: string;
  summary: string;
}

export const ACCEPTED_IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
]);

export const MAX_TRANSCRIPT_PDF_BYTES = 2 * 1024 * 1024;

interface CompressionProfile {
  maxEdge: number;
  qualities: number[];
  targetBytes: number;
  hardCapBytes: number;
  preserveAlphaDefault: boolean;
}

const COMPRESSION_PROFILES: Record<UploadImageKind, CompressionProfile> = {
  receipt: {
    maxEdge: 1200,
    qualities: [0.76, 0.66, 0.56, 0.46],
    targetBytes: 120 * 1024,
    hardCapBytes: 350 * 1024,
    preserveAlphaDefault: false,
  },
  transcript: {
    maxEdge: 1400,
    qualities: [0.78, 0.68, 0.58, 0.48],
    targetBytes: 220 * 1024,
    hardCapBytes: 350 * 1024,
    preserveAlphaDefault: false,
  },
  portrait: {
    maxEdge: 640,
    qualities: [0.78, 0.68, 0.58, 0.48],
    targetBytes: 70 * 1024,
    hardCapBytes: 180 * 1024,
    preserveAlphaDefault: false,
  },
  campusPhoto: {
    maxEdge: 1400,
    qualities: [0.78, 0.68, 0.58, 0.48],
    targetBytes: 220 * 1024,
    hardCapBytes: 350 * 1024,
    preserveAlphaDefault: false,
  },
  media: {
    maxEdge: 800,
    qualities: [0.95, 0.85, 0.75, 0.65, 0.55],
    targetBytes: 180 * 1024,
    hardCapBytes: 350 * 1024,
    preserveAlphaDefault: true,
  },
};

export function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function deriveCompressedFileName(originalName: string, mimeType: string): string {
  const cleanName = (originalName || 'upload').trim();
  const baseName = cleanName.replace(/\.(png|jpe?g|webp|pdf)$/i, '') || 'upload';
  if (mimeType === 'image/webp') return `${baseName}.webp`;
  if (mimeType === 'image/png') return `${baseName}.png`;
  if (mimeType === 'image/jpeg') return `${baseName}.jpg`;
  if (mimeType === 'application/pdf') return `${baseName}.pdf`;
  return cleanName || 'upload.webp';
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

function detectCanvasTransparency(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
): boolean {
  try {
    const sampleW = Math.min(96, width);
    const sampleH = Math.min(96, height);
    const data = ctx.getImageData(0, 0, sampleW, sampleH).data;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] < 250) return true;
    }
  } catch {
    return false;
  }
  return false;
}

export function prepareTranscriptPdfForUpload(file: File): PreparedPdfResult {
  const isPdf =
    file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '');
  if (!isPdf) {
    throw new Error('Selected file is not a PDF document.');
  }
  if (file.size <= 0) {
    throw new Error('Selected PDF file is empty.');
  }
  if (file.size > MAX_TRANSCRIPT_PDF_BYTES) {
    throw new Error(
      `Transcript PDF is ${formatBytesCompact(file.size)} (max 2 MB). Compress the PDF or upload a clear photo/screenshot instead.`,
    );
  }
  const fileName = file.name || 'transcript.pdf';
  const sizeLabel = formatBytesCompact(file.size);
  const sizeDeltaLabel = `PDF untouched • ${sizeLabel} → ${sizeLabel}`;
  return {
    blob: file,
    fileName,
    mimeType: 'application/pdf',
    originalBytes: file.size,
    outputBytes: file.size,
    sizeDeltaLabel,
    summary: `${fileName} • ${sizeDeltaLabel}`,
  };
}

/**
 * Shared client-side image compression helper used across Online Enrollment
 * receipts/transcripts/portraits, Student/Teacher ID photos, and Settings media uploads.
 *
 * - Re-encodes PNG, JPEG, and WebP automatically to compact WebP (falling back to JPEG
 *   if WebP encoding is unavailable, or WebP alpha / trimmed PNG when alpha preservation is requested).
 * - Enforces per-kind longest-edge caps, quality steps, target byte size, and hard byte caps.
 */
export async function compressImageForUpload(
  file: File,
  options: CompressImageOptions,
): Promise<CompressedImageResult> {
  const mime = normalizeAcceptedMime(file);
  if (!mime) {
    throw new Error(
      'Unsupported image format. Please choose a PNG, JPEG, or WebP file.',
    );
  }

  const originalBytes = file.size;
  if (originalBytes <= 0) {
    throw new Error('Selected image file is empty.');
  }

  const profile = COMPRESSION_PROFILES[options.kind];
  const decoded = await decodeImageFile(file);

  try {
    const longestEdge = Math.max(decoded.width || 1, decoded.height || 1);
    const baseScale = Math.min(1, profile.maxEdge / longestEdge);
    const wantsAlphaCandidate =
      options.preserveAlpha ?? profile.preserveAlphaDefault;

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas image processing is unavailable in this browser.');
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    // Run full maxEdge first; only downscale dimensions if even the lowest quality step exceeds hardCapBytes.
    const scalePasses = [1, 0.84, 0.7, 0.58];
    let bestBlob: Blob | null = null;
    let bestWidth = Math.max(1, Math.round(decoded.width * baseScale));
    let bestHeight = Math.max(1, Math.round(decoded.height * baseScale));

    for (let passIdx = 0; passIdx < scalePasses.length; passIdx += 1) {
      const passFactor = scalePasses[passIdx];
      const targetW = Math.max(
        1,
        Math.round(decoded.width * baseScale * passFactor),
      );
      const targetH = Math.max(
        1,
        Math.round(decoded.height * baseScale * passFactor),
      );
      canvas.width = targetW;
      canvas.height = targetH;

      ctx.clearRect(0, 0, targetW, targetH);
      if (!wantsAlphaCandidate) {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, targetW, targetH);
      }
      decoded.drawTo(ctx, targetW, targetH);

      const hasAlpha =
        wantsAlphaCandidate && (mime === 'image/png' || mime === 'image/webp')
          ? detectCanvasTransparency(ctx, targetW, targetH) ||
            options.preserveAlpha === true
          : false;

      if (!hasAlpha && wantsAlphaCandidate) {
        // Re-composite cleanly if opaque asset was uploaded for a media slot
        ctx.save();
        ctx.globalCompositeOperation = 'destination-over';
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, targetW, targetH);
        ctx.restore();
      }

      if (hasAlpha && passIdx === 0 && mime === 'image/png') {
        const pngCandidate = await canvasToBlob(canvas, 'image/png');
        if (pngCandidate && pngCandidate.size <= profile.targetBytes) {
          bestBlob = pngCandidate;
          bestWidth = targetW;
          bestHeight = targetH;
        }
      }

      let webpSupported = true;
      for (const quality of profile.qualities) {
        if (webpSupported) {
          const webpBlob = await canvasToBlob(canvas, 'image/webp', quality);
          if (webpBlob && webpBlob.type === 'image/webp') {
            if (!bestBlob || webpBlob.size < bestBlob.size) {
              bestBlob = webpBlob;
              bestWidth = targetW;
              bestHeight = targetH;
            }
            if (webpBlob.size <= profile.targetBytes) {
              // If already a compact WebP within maxEdge & smaller than re-encoded WebP, keep original WebP
              const finalBlob =
                mime === 'image/webp' &&
                passIdx === 0 &&
                longestEdge <= profile.maxEdge &&
                originalBytes <= profile.targetBytes &&
                originalBytes < webpBlob.size
                  ? file
                  : webpBlob;
              const finalMime = finalBlob.type || 'image/webp';
              const finalName = deriveCompressedFileName(file.name, finalMime);
              const dataUrl = await readBlobAsDataUrl(finalBlob);
              const sizeDeltaLabel = `${finalBlob === file ? 'Ready' : 'Compressed'} ${formatBytesCompact(originalBytes)} → ${formatBytesCompact(finalBlob.size)}`;
              return {
                dataUrl,
                blob: finalBlob,
                fileName: finalName,
                mimeType: finalMime,
                originalBytes,
                outputBytes: finalBlob.size,
                compressed: finalBlob !== file,
                sizeDeltaLabel,
                summary: `${finalName} • ${sizeDeltaLabel}`,
                width: targetW,
                height: targetH,
              };
            }
            continue;
          }
          webpSupported = false;
        }

        // Browser does not support WebP encoding — fall back to PNG (alpha) or JPEG (opaque)
        if (hasAlpha) {
          const pngBlob = await canvasToBlob(canvas, 'image/png');
          if (pngBlob) {
            if (!bestBlob || pngBlob.size < bestBlob.size) {
              bestBlob = pngBlob;
              bestWidth = targetW;
              bestHeight = targetH;
            }
            if (pngBlob.size <= profile.targetBytes) {
              const finalName = deriveCompressedFileName(file.name, 'image/png');
              const dataUrl = await readBlobAsDataUrl(pngBlob);
              const sizeDeltaLabel = `Compressed ${formatBytesCompact(originalBytes)} → ${formatBytesCompact(pngBlob.size)}`;
              return {
                dataUrl,
                blob: pngBlob,
                fileName: finalName,
                mimeType: 'image/png',
                originalBytes,
                outputBytes: pngBlob.size,
                compressed: true,
                sizeDeltaLabel,
                summary: `${finalName} • ${sizeDeltaLabel}`,
                width: targetW,
                height: targetH,
              };
            }
          }
          break; // PNG ignores quality; step down dimension pass
        }

        const jpegBlob = await canvasToBlob(canvas, 'image/jpeg', quality);
        if (jpegBlob) {
          if (!bestBlob || jpegBlob.size < bestBlob.size) {
            bestBlob = jpegBlob;
            bestWidth = targetW;
            bestHeight = targetH;
          }
          if (jpegBlob.size <= profile.targetBytes) {
            const finalName = deriveCompressedFileName(file.name, 'image/jpeg');
            const dataUrl = await readBlobAsDataUrl(jpegBlob);
            const sizeDeltaLabel = `Compressed ${formatBytesCompact(originalBytes)} → ${formatBytesCompact(jpegBlob.size)}`;
            return {
              dataUrl,
              blob: jpegBlob,
              fileName: finalName,
              mimeType: 'image/jpeg',
              originalBytes,
              outputBytes: jpegBlob.size,
              compressed: true,
              sizeDeltaLabel,
              summary: `${finalName} • ${sizeDeltaLabel}`,
              width: targetW,
              height: targetH,
            };
          }
        }
      }

      // If Pass 1 (full maxEdge) is already safely under hardCapBytes, stop here so crispness (e.g. receipt text / QR) is preserved
      if (bestBlob && bestBlob.size <= profile.hardCapBytes) {
        break;
      }
    }

    if (!bestBlob) {
      throw new Error(
        'Could not compress selected image. Please try another file.',
      );
    }

    if (bestBlob.size > profile.hardCapBytes) {
      throw new Error(
        `Image is ${formatBytesCompact(bestBlob.size)} after compression (max ${formatBytesCompact(profile.hardCapBytes)}). Crop tighter or choose a clearer file.`,
      );
    }

    // If original WebP was already within maxEdge and smaller than re-encoded result, keep original
    const keepOriginalWebp =
      mime === 'image/webp' &&
      longestEdge <= profile.maxEdge &&
      originalBytes <= profile.hardCapBytes &&
      originalBytes < bestBlob.size;

    const finalBlob = keepOriginalWebp ? file : bestBlob;
    const finalMime = finalBlob.type || bestBlob.type || 'image/webp';
    const finalName = deriveCompressedFileName(file.name, finalMime);
    const dataUrl = await readBlobAsDataUrl(finalBlob);
    const sizeDeltaLabel = `${keepOriginalWebp ? 'Ready' : 'Compressed'} ${formatBytesCompact(originalBytes)} → ${formatBytesCompact(finalBlob.size)}`;

    return {
      dataUrl,
      blob: finalBlob,
      fileName: finalName,
      mimeType: finalMime,
      originalBytes,
      outputBytes: finalBlob.size,
      compressed: !keepOriginalWebp,
      sizeDeltaLabel,
      summary: `${finalName} • ${sizeDeltaLabel}`,
      width: bestWidth,
      height: bestHeight,
    };
  } finally {
    decoded.close();
  }
}
