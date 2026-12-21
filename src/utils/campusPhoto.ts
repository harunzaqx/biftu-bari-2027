import {SCHOOL_CAMPUS_URL} from '../data/defaults';
import type {SchoolSettings} from '../types/school';

export const CAMPUS_PHOTO_CACHE_KEY = 'bb_campus_photo_cache_v1';
export const CAMPUS_PHOTO_UPDATED_AT_KEY = 'campusPhotoUpdatedAt';
export const CAMPUS_PHOTO_ON_MOBILE_KEY = 'campusPhotoOnMobile';
export const CAMPUS_PHOTO_SCRIM_OPACITY_KEY = 'campusPhotoScrimOpacity';

export interface CampusPhotoMirror {
  campusPhotoUpdatedAt?: string;
  campusPhotoOnMobile: boolean;
  campusPhotoScrimOpacity: number;
}

export function clampScrimOpacity(value: unknown): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return 60;
  return Math.max(35, Math.min(85, Math.round(num)));
}

export function readCampusPhotoMirror(): CampusPhotoMirror {
  try {
    if (typeof localStorage === 'undefined') {
      return {campusPhotoOnMobile: false, campusPhotoScrimOpacity: 60};
    }
    const updatedAt = localStorage.getItem(CAMPUS_PHOTO_UPDATED_AT_KEY) || undefined;
    const onMobileRaw = localStorage.getItem(CAMPUS_PHOTO_ON_MOBILE_KEY);
    const scrimRaw = localStorage.getItem(CAMPUS_PHOTO_SCRIM_OPACITY_KEY);
    return {
      campusPhotoUpdatedAt: updatedAt && updatedAt.trim() ? updatedAt.trim() : undefined,
      campusPhotoOnMobile: onMobileRaw === 'true' || onMobileRaw === '1',
      campusPhotoScrimOpacity: clampScrimOpacity(scrimRaw ?? 60),
    };
  } catch {
    return {campusPhotoOnMobile: false, campusPhotoScrimOpacity: 60};
  }
}

export function writeCampusPhotoMirror(patch: {
  campusPhotoUpdatedAt?: string | null;
  campusPhotoOnMobile?: boolean;
  campusPhotoScrimOpacity?: number;
}): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (patch.campusPhotoUpdatedAt !== undefined) {
      if (patch.campusPhotoUpdatedAt) {
        localStorage.setItem(CAMPUS_PHOTO_UPDATED_AT_KEY, patch.campusPhotoUpdatedAt);
      } else {
        localStorage.removeItem(CAMPUS_PHOTO_UPDATED_AT_KEY);
      }
    }
    if (patch.campusPhotoOnMobile !== undefined) {
      localStorage.setItem(CAMPUS_PHOTO_ON_MOBILE_KEY, String(Boolean(patch.campusPhotoOnMobile)));
    }
    if (patch.campusPhotoScrimOpacity !== undefined) {
      localStorage.setItem(
        CAMPUS_PHOTO_SCRIM_OPACITY_KEY,
        String(clampScrimOpacity(patch.campusPhotoScrimOpacity)),
      );
    }
  } catch {
    // ignore storage quota errors
  }
}

export function readCachedCampusPhoto(): {dataUrl: string; updatedAt?: string} | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(CAMPUS_PHOTO_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {dataUrl?: string; updatedAt?: string};
    if (parsed && typeof parsed.dataUrl === 'string' && parsed.dataUrl.startsWith('data:image/')) {
      return {dataUrl: parsed.dataUrl, updatedAt: parsed.updatedAt};
    }
    return null;
  } catch {
    return null;
  }
}

export function writeCachedCampusPhoto(dataUrl: string | null, updatedAt?: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (!dataUrl || !dataUrl.startsWith('data:image/')) {
      localStorage.removeItem(CAMPUS_PHOTO_CACHE_KEY);
      return;
    }
    localStorage.setItem(
      CAMPUS_PHOTO_CACHE_KEY,
      JSON.stringify({dataUrl, updatedAt: updatedAt || new Date().toISOString()}),
    );
  } catch {
    // ignore quota limits for large images
  }
}

export function getEffectiveCampusPhoto(
  settings?: SchoolSettings | null,
  endpointUrl?: string,
): string {
  const settingsPhoto = settings?.media?.campusPhoto?.trim();
  if (settingsPhoto && settingsPhoto.startsWith('data:image/')) {
    return settingsPhoto;
  }
  const cached = readCachedCampusPhoto();
  if (cached?.dataUrl) {
    return cached.dataUrl;
  }
  const base = (endpointUrl || settings?.cloudSync?.endpointUrl || '').trim().replace(/\/+$/, '');
  const updatedAt = settings?.campusPhotoUpdatedAt || readCampusPhotoMirror().campusPhotoUpdatedAt;
  if (base && updatedAt) {
    return `${base}/public/campus-photo?v=${encodeURIComponent(updatedAt)}`;
  }
  return SCHOOL_CAMPUS_URL;
}

export async function refreshPublicCampusPhotoFromWorker(
  endpointUrl: string,
  currentUpdatedAt?: string,
): Promise<{
  updated: boolean;
  dataUrl?: string;
  campusPhotoUpdatedAt?: string;
  campusPhotoOnMobile?: boolean;
  campusPhotoScrimOpacity?: number;
}> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {updated: false};
  }
  const base = (endpointUrl || '').trim().replace(/\/+$/, '');
  if (!base || !/^https?:\/\//i.test(base)) return {updated: false};

  const fetchTimed = async (url: string) => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 3500);
    try {
      return await fetch(url, {cache: 'no-store', signal: controller.signal});
    } finally {
      window.clearTimeout(timer);
    }
  };

  try {
    const metaRes = await fetchTimed(`${base}/public/campus-photo-meta`);
    if (!metaRes.ok) return {updated: false};
    const meta = (await metaRes.json()) as {
      ok?: boolean;
      hasCampusPhoto?: boolean;
      campusPhotoUpdatedAt?: string | null;
      campusPhotoOnMobile?: boolean;
      campusPhotoScrimOpacity?: number;
    };
    if (!meta.ok) return {updated: false};

    const nextScrim = clampScrimOpacity(meta.campusPhotoScrimOpacity ?? 60);
    const nextMobile = Boolean(meta.campusPhotoOnMobile);
    writeCampusPhotoMirror({
      campusPhotoOnMobile: nextMobile,
      campusPhotoScrimOpacity: nextScrim,
      ...(meta.hasCampusPhoto && meta.campusPhotoUpdatedAt
        ? {campusPhotoUpdatedAt: meta.campusPhotoUpdatedAt}
        : {}),
    });

    if (!meta.hasCampusPhoto) {
      return {
        updated: false,
        campusPhotoOnMobile: nextMobile,
        campusPhotoScrimOpacity: nextScrim,
      };
    }

    const cached = readCachedCampusPhoto();
    const knownTime = Date.parse(currentUpdatedAt || cached?.updatedAt || '');
    const remoteTime = Date.parse(meta.campusPhotoUpdatedAt || '');
    if (
      cached?.dataUrl &&
      !Number.isNaN(knownTime) &&
      !Number.isNaN(remoteTime) &&
      remoteTime <= knownTime
    ) {
      return {
        updated: false,
        campusPhotoUpdatedAt: meta.campusPhotoUpdatedAt || undefined,
        campusPhotoOnMobile: nextMobile,
        campusPhotoScrimOpacity: nextScrim,
      };
    }

    const version = meta.campusPhotoUpdatedAt || String(Date.now());
    const imgRes = await fetchTimed(`${base}/public/campus-photo?v=${encodeURIComponent(version)}`);
    if (!imgRes.ok) return {updated: false};
    const blob = await imgRes.blob();
    if (!blob || blob.size === 0) return {updated: false};

    const dataUrl = await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
    if (!dataUrl) return {updated: false};

    writeCachedCampusPhoto(dataUrl, version);
    return {
      updated: true,
      dataUrl,
      campusPhotoUpdatedAt: version,
      campusPhotoOnMobile: nextMobile,
      campusPhotoScrimOpacity: nextScrim,
    };
  } catch {
    return {updated: false};
  }
}

export function resolvePublicSiteOrigin(publicSiteUrl?: string): string {
  const configured = (publicSiteUrl || '').trim().replace(/\/+$/, '');
  if (configured && /^https?:\/\//i.test(configured)) {
    try {
      const parsed = new URL(configured);
      return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
    } catch {
      // fall back to window origin
    }
  }
  const envOrigin = (
    (import.meta.env.VITE_VERIFY_BASE_URL as string | undefined) ||
    (import.meta.env.VITE_PUBLIC_SITE_URL as string | undefined) ||
    ''
  )
    .trim()
    .replace(/\/+$/, '');
  if (envOrigin && /^https?:\/\//i.test(envOrigin)) {
    return envOrigin;
  }
  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin.replace(/\/+$/, '');
  }
  return '';
}
