import {SCHOOL_CREST_URL} from '../data/defaults';
import type {SchoolSettings} from '../types/school';

export const SCHOOL_LOGO_CACHE_KEY = 'bb_school_logo_cache_v1';

interface CachedLogoPayload {
  logo: string;
  updatedAt?: string;
}

export function readCachedSchoolLogo(): CachedLogoPayload | null {
  try {
    const raw = localStorage.getItem(SCHOOL_LOGO_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedLogoPayload;
    if (parsed && typeof parsed.logo === 'string' && parsed.logo.trim()) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function writeCachedSchoolLogo(logo: string, updatedAt?: string): void {
  const clean = (logo || '').trim();
  if (!clean) return;
  try {
    const payload: CachedLogoPayload = {
      logo: clean,
      updatedAt: updatedAt || new Date().toISOString(),
    };
    localStorage.setItem(SCHOOL_LOGO_CACHE_KEY, JSON.stringify(payload));
  } catch {
    // ignore storage quota errors on fallback
  }
}

export function getEffectiveSchoolLogo(settings?: SchoolSettings | null): string {
  const settingsLogo = settings?.media?.schoolLogo?.trim();
  if (settingsLogo && settingsLogo.startsWith('data:image/')) {
    return settingsLogo;
  }
  const cached = readCachedSchoolLogo();
  if (cached?.logo) {
    return cached.logo;
  }
  return settingsLogo || SCHOOL_CREST_URL;
}

export function applyFaviconFromLogo(logo: string): void {
  if (typeof document === 'undefined' || !logo) return;
  try {
    const head = document.head;
    if (!head) return;

    let icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (!icon) {
      icon = document.createElement('link');
      icon.rel = 'icon';
      head.appendChild(icon);
    }
    icon.href = logo;

    let appleIcon = document.querySelector<HTMLLinkElement>('link[rel="apple-touch-icon"]');
    if (!appleIcon) {
      appleIcon = document.createElement('link');
      appleIcon.rel = 'apple-touch-icon';
      head.appendChild(appleIcon);
    }
    appleIcon.href = logo;
  } catch {
    // ignore DOM favicon errors
  }
}

export async function refreshPublicLogoFromWorker(
  endpointUrl: string,
  currentUpdatedAt?: string,
): Promise<{updated: boolean; logo?: string; logoUpdatedAt?: string}> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {updated: false};
  }
  const base = (endpointUrl || '').trim().replace(/\/+$/, '');
  if (!base) return {updated: false};

  const fetchTimed = async (url: string) => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 12_000);
    try {
      return await fetch(url, {cache: 'no-store', signal: controller.signal});
    } finally {
      window.clearTimeout(timer);
    }
  };

  try {
    const metaRes = await fetchTimed(`${base}/public/logo-meta`);
    if (!metaRes.ok) return {updated: false};
    const meta = (await metaRes.json()) as {ok?: boolean; hasLogo?: boolean; logoUpdatedAt?: string};
    if (!meta.ok || !meta.hasLogo) return {updated: false};

    const cached = readCachedSchoolLogo();
    const knownTime = Date.parse(currentUpdatedAt || cached?.updatedAt || '');
    const remoteTime = Date.parse(meta.logoUpdatedAt || '');
    const hasCustomCached = Boolean(cached?.logo && cached.logo.startsWith('data:image/'));

    if (hasCustomCached && !Number.isNaN(knownTime) && !Number.isNaN(remoteTime) && remoteTime <= knownTime) {
      return {updated: false};
    }

    const imgRes = await fetchTimed(`${base}/public/logo`);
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

    const nextUpdatedAt = meta.logoUpdatedAt || new Date().toISOString();
    writeCachedSchoolLogo(dataUrl, nextUpdatedAt);
    applyFaviconFromLogo(dataUrl);
    return {updated: true, logo: dataUrl, logoUpdatedAt: nextUpdatedAt};
  } catch {
    return {updated: false};
  }
}
