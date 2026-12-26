import {
  compressImageForUpload,
  prepareTranscriptPdfForUpload,
  type CompressedImageResult,
  type PreparedPdfResult,
  type UploadImageKind,
} from './imageCompression';

export interface OfflineStorageEstimate {
  supported: boolean;
  usageBytes: number;
  quotaBytes: number;
  percentUsed: number;
  cachedEntryCount: number;
}

export function formatBytesReadable(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val >= 100 || idx === 0 ? Math.round(val) : val.toFixed(1)} ${units[idx]}`;
}

export async function estimateOfflineStorageUsage(): Promise<OfflineStorageEstimate> {
  let cachedEntryCount = 0;
  if (typeof caches !== 'undefined') {
    try {
      const names = await caches.keys();
      for (const name of names) {
        const cache = await caches.open(name);
        const keys = await cache.keys();
        for (const req of keys) {
          if (
            /media|thumb|image|avatar|photo/i.test(req.url) ||
            /media|thumb|image/i.test(name)
          ) {
            cachedEntryCount += 1;
          }
        }
      }
    } catch {
      // ignore CacheStorage enumeration failures
    }
  }

  if (
    typeof navigator === 'undefined' ||
    !navigator.storage ||
    typeof navigator.storage.estimate !== 'function'
  ) {
    return {
      supported: false,
      usageBytes: 0,
      quotaBytes: 0,
      percentUsed: 0,
      cachedEntryCount,
    };
  }

  try {
    const est = await navigator.storage.estimate();
    const usageBytes = Math.max(0, Number(est.usage || 0));
    const quotaBytes = Math.max(0, Number(est.quota || 0));
    const percentUsed =
      quotaBytes > 0 ? Math.min(100, Math.round((usageBytes / quotaBytes) * 1000) / 10) : 0;
    return {
      supported: true,
      usageBytes,
      quotaBytes,
      percentUsed,
      cachedEntryCount,
    };
  } catch {
    return {
      supported: false,
      usageBytes: 0,
      quotaBytes: 0,
      percentUsed: 0,
      cachedEntryCount,
    };
  }
}

/**
 * Safely clears cached remote media thumbnails and ephemeral rendered ID card caches
 * without touching IndexedDB records, credentials, or pending syncOutbox items.
 */
export async function clearCachedMediaThumbnails(): Promise<{
  clearedCacheEntries: number;
  clearedSnapshotBlobs: number;
}> {
  let clearedCacheEntries = 0;

  if (typeof caches !== 'undefined') {
    try {
      const cacheNames = await caches.keys();
      for (const name of cacheNames) {
        const cache = await caches.open(name);
        const requests = await cache.keys();
        for (const req of requests) {
          const isMediaThumb =
            /\/media\/|thumb|portrait|avatar|photo/i.test(req.url) ||
            /media|thumb|image/i.test(name);
          if (isMediaThumb) {
            const deleted = await cache.delete(req);
            if (deleted) clearedCacheEntries += 1;
          }
        }
      }
    } catch {
      // ignore CacheStorage cleanup errors
    }
  }

  // Clear non-essential ephemeral preview/PDF caches in localStorage if any (never mirror/session/syncOutbox)
  let clearedSnapshotBlobs = 0;
  try {
    if (typeof localStorage !== 'undefined') {
      const removableKeys: string[] = [];
      for (let i = 0; i < localStorage.length; i += 1) {
        const key = localStorage.key(i);
        if (key && /^biftu_bari_thumb_|^biftu_bari_preview_/i.test(key)) {
          removableKeys.push(key);
        }
      }
      removableKeys.forEach((k) => {
        localStorage.removeItem(k);
        clearedSnapshotBlobs += 1;
      });
    }
  } catch {
    // ignore storage access errors
  }

  return {clearedCacheEntries, clearedSnapshotBlobs};
}

/** Hard client-side cap for compressed portraits, receipts, transcripts-as-images, and branding images. */
export const MAX_UPLOAD_IMAGE_BYTES = 350 * 1024;

/** Hard client-side ceiling for PDF uploads before saving locally or uploading to Cloudflare R2. */
export const MAX_UPLOAD_PDF_BYTES = 2 * 1024 * 1024;

export async function compressImageUnderCap(
  file: File,
  kind: UploadImageKind,
  preserveAlpha?: boolean,
): Promise<CompressedImageResult> {
  const result = await compressImageForUpload(file, {kind, preserveAlpha});
  if (result.outputBytes > MAX_UPLOAD_IMAGE_BYTES) {
    throw new Error(
      `Compressed image is ${formatBytesReadable(result.outputBytes)} (max 350 KB). Please crop or choose a smaller image.`,
    );
  }
  return result;
}

export function validatePdfUnderCap(file: File): PreparedPdfResult {
  const prepared = prepareTranscriptPdfForUpload(file);
  if (prepared.outputBytes > MAX_UPLOAD_PDF_BYTES) {
    throw new Error(
      `PDF is ${formatBytesReadable(prepared.outputBytes)} (max 2 MB). Please compress it before uploading.`,
    );
  }
  return prepared;
}

