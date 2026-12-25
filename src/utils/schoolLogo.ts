import {SCHOOL_CREST_URL} from '../data/defaults';
import type {SchoolSettings} from '../types/school';
import {DEFAULT_CLOUDFLARE_SYNC_URL} from './cloudSyncConfig';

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
    if (cached.logo === '/school-crest.png' || cached.logo.startsWith('/school-crest.png?')) {
      return SCHOOL_CREST_URL;
    }
    return cached.logo;
  }
  if (!settingsLogo || settingsLogo === '/school-crest.png' || settingsLogo.startsWith('/school-crest.png?')) {
    return SCHOOL_CREST_URL;
  }
  return settingsLogo;
}

export function getPublicSchoolLogoUrl(endpointUrl?: string): string {
  const base = (endpointUrl || DEFAULT_CLOUDFLARE_SYNC_URL || '').trim().replace(/\/+$/, '');
  return base ? `${base}/public/school-logo` : SCHOOL_CREST_URL;
}

function appendCacheVersion(url: string, version?: string): string {
  if (!url || url.startsWith('data:')) return url;
  const ver = (version || '').trim();
  if (!ver) return url;
  const cleaned = url.replace(/([?&])v=[^&]*&?/g, '$1').replace(/[?&]$/, '');
  const sep = cleaned.includes('?') ? '&' : '?';
  return `${cleaned}${sep}v=${encodeURIComponent(ver)}`;
}

export function applyFaviconFromLogo(logo: string, logoUpdatedAt?: string): void {
  if (typeof document === 'undefined' || !logo) return;
  try {
    const head = document.head;
    if (!head) return;

    const version = (logoUpdatedAt || String(Date.now())).trim();
    const isDataUrl = logo.startsWith('data:');
    const nextHref = isDataUrl ? logo : appendCacheVersion(logo, version);

    // Update every existing <link rel*="icon"> tag (including icon, shortcut icon, apple-touch-icon)
    // and replace each node so Chrome reliably invalidates its cached omnibox favicon.
    const existingIcons = Array.from(
      head.querySelectorAll<HTMLLinkElement>('link[rel*="icon"]'),
    );

    if (existingIcons.length === 0) {
      const icon = document.createElement('link');
      icon.rel = 'icon';
      icon.href = nextHref;
      head.appendChild(icon);

      const shortcut = document.createElement('link');
      shortcut.rel = 'shortcut icon';
      shortcut.href = nextHref;
      head.appendChild(shortcut);

      const apple = document.createElement('link');
      apple.rel = 'apple-touch-icon';
      apple.href = nextHref;
      head.appendChild(apple);
      return;
    }

    for (const oldLink of existingIcons) {
      const cloned = oldLink.cloneNode(false) as HTMLLinkElement;
      const rel = (cloned.getAttribute('rel') || '').toLowerCase();
      if (isDataUrl) {
        cloned.removeAttribute('sizes');
        const mimeMatch = logo.match(/^data:(image\/[a-zA-Z0-9+.-]+);/);
        if (mimeMatch) {
          cloned.type = mimeMatch[1];
        } else {
          cloned.removeAttribute('type');
        }
        cloned.href = nextHref;
      } else if (rel.includes('apple-touch-icon')) {
        cloned.href = nextHref;
      } else {
        cloned.href = appendCacheVersion(cloned.getAttribute('href') || nextHref, version);
      }
      oldLink.parentNode?.replaceChild(cloned, oldLink);
    }

    // Keep social preview tags aligned when a remote URL version changes
    if (!isDataUrl) {
      const ogImg = head.querySelector<HTMLMetaElement>('meta[property="og:image"]');
      if (ogImg?.content) {
        ogImg.content = appendCacheVersion(ogImg.content, version);
      }
    }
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
    const timer = window.setTimeout(() => controller.abort(), 2500);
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

    const imgRes = await fetchTimed(`${base}/public/school-logo`);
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
    applyFaviconFromLogo(dataUrl, nextUpdatedAt);
    return {updated: true, logo: dataUrl, logoUpdatedAt: nextUpdatedAt};
  } catch {
    return {updated: false};
  }
}
