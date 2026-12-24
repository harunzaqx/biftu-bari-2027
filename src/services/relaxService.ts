import type {CloudSyncConfig} from '../types/school';
import {resolveEnrollmentWorkerBaseUrl} from './onlineEnrollmentService';

export type RelaxMode = 'full' | 'radio' | 'preview';

export interface RelaxTrack {
  id: string;
  source: 'itunes' | 'deezer';
  title: string;
  artist: string;
  album: string;
  artworkUrl: string;
  durationSec: number;
  durationLabel: string;
  previewUrl: string;
  youtubeVideoId: string | null;
  youtubeEmbedUrl: string;
  youtubeMusicUrl: string;
}

export interface RelaxRadioStation {
  id: string;
  name: string;
  country: string;
  language: string;
  tags: string;
  codec: string;
  bitrate: number;
  streamUrl: string;
  faviconUrl: string;
  homepageUrl: string;
  clickCount: number;
}

export interface RelaxSearchResponse {
  ok: boolean;
  mode: RelaxMode;
  query: string;
  youtubeApiConfigured: boolean;
  tracks: RelaxTrack[];
  stations: RelaxRadioStation[];
  error?: string;
}

export interface RelaxFavoriteItem {
  key: string;
  kind: 'track' | 'radio';
  savedAt: string;
  track?: RelaxTrack;
  station?: RelaxRadioStation;
}

export interface RelaxQuickChip {
  label: string;
  trackQuery: string;
  radioQuery: string;
}

export const RELAX_QUICK_CHIPS: RelaxQuickChip[] = [
  {
    label: 'Ethiopian & Oromo Hits',
    trackQuery: 'Hachalu Hundessa Oromo Ethiopian music',
    radioQuery: 'Ethiopia',
  },
  {
    label: 'Addis & East Africa',
    trackQuery: 'Teddy Afro Aster Aweke Addis',
    radioQuery: 'Addis',
  },
  {
    label: 'Chill Lo-Fi',
    trackQuery: 'chill lofi study beats instrumental',
    radioQuery: 'lofi',
  },
  {
    label: 'Acoustic & Piano',
    trackQuery: 'relaxing acoustic guitar piano instrumental',
    radioQuery: 'piano',
  },
  {
    label: 'Global Pop & Classics',
    trackQuery: 'timeless soul classics global pop',
    radioQuery: 'jazz',
  },
];

const FAVORITES_STORAGE_KEY = 'bb_master_relax_favorites_v1';

function isBlockedHost(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local')) return true;
  if (h === '::1' || h === '0.0.0.0' || h.startsWith('fe80:') || h.startsWith('fc') || h.startsWith('fd')) {
    return true;
  }
  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a >= 224) return true;
  }
  return false;
}

export function sanitizeRelaxUrl(raw: unknown, allowHttp = false): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 900) return '';
  try {
    const parsed = new URL(trimmed);
    const schemeOk = allowHttp
      ? parsed.protocol === 'https:' || parsed.protocol === 'http:'
      : parsed.protocol === 'https:';
    if (!schemeOk || isBlockedHost(parsed.hostname)) return '';
    return parsed.toString();
  } catch {
    return '';
  }
}

export function sanitizeYoutubeEmbedUrl(raw: unknown): string {
  const safe = sanitizeRelaxUrl(raw, false);
  if (!safe) return '';
  try {
    const parsed = new URL(safe);
    const host = parsed.hostname.toLowerCase();
    if (host !== 'www.youtube-nocookie.com' && host !== 'youtube-nocookie.com') {
      return '';
    }
    if (!parsed.pathname.startsWith('/embed')) return '';
    return parsed.toString();
  } catch {
    return '';
  }
}

export function buildFavoriteKey(kind: 'track' | 'radio', id: string): string {
  return `${kind}:${id}`;
}

export function loadRelaxFavorites(): RelaxFavoriteItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(FAVORITES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const out: RelaxFavoriteItem[] = [];
    for (const entry of parsed) {
      if (!entry || typeof entry !== 'object') continue;
      const item = entry as Partial<RelaxFavoriteItem>;
      if (item.kind === 'track' && item.track?.id && item.track.title) {
        const embed = sanitizeYoutubeEmbedUrl(item.track.youtubeEmbedUrl);
        const music = sanitizeRelaxUrl(item.track.youtubeMusicUrl, false);
        if (!embed && !music) continue;
        out.push({
          key: buildFavoriteKey('track', item.track.id),
          kind: 'track',
          savedAt: typeof item.savedAt === 'string' ? item.savedAt : new Date().toISOString(),
          track: {
            ...item.track,
            artworkUrl: sanitizeRelaxUrl(item.track.artworkUrl, false),
            previewUrl: sanitizeRelaxUrl(item.track.previewUrl, false),
            youtubeEmbedUrl: embed,
            youtubeMusicUrl: music,
          },
        });
      } else if (item.kind === 'radio' && item.station?.id && item.station.name) {
        const stream = sanitizeRelaxUrl(item.station.streamUrl, true);
        if (!stream) continue;
        out.push({
          key: buildFavoriteKey('radio', item.station.id),
          kind: 'radio',
          savedAt: typeof item.savedAt === 'string' ? item.savedAt : new Date().toISOString(),
          station: {
            ...item.station,
            streamUrl: stream,
            faviconUrl: sanitizeRelaxUrl(item.station.faviconUrl, false),
            homepageUrl: sanitizeRelaxUrl(item.station.homepageUrl, false),
          },
        });
      }
    }
    return out.slice(0, 80);
  } catch {
    return [];
  }
}

export function saveRelaxFavorites(items: RelaxFavoriteItem[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(items.slice(0, 80)));
  } catch {
    // ignore storage quota errors
  }
}

export function readRelaxDeepLink(): {active: boolean; mode: 'full' | 'radio'; query: string} {
  if (typeof window === 'undefined') {
    return {active: false, mode: 'full', query: ''};
  }
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get('relax') !== '1') {
      return {active: false, mode: 'full', query: ''};
    }
    const rawMode = (params.get('mode') || 'full').trim().toLowerCase();
    const mode: 'full' | 'radio' = rawMode === 'radio' ? 'radio' : 'full';
    const query = (params.get('q') || '').trim().slice(0, 120);
    return {active: true, mode, query};
  } catch {
    return {active: false, mode: 'full', query: ''};
  }
}

export function clearRelaxDeepLinkParams(): void {
  if (typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    url.searchParams.delete('relax');
    url.searchParams.delete('mode');
    url.searchParams.delete('q');
    window.history.replaceState({}, '', url.pathname + url.search + url.hash);
  } catch {
    // ignore
  }
}

export async function searchRelaxMedia(
  cloudSync: CloudSyncConfig,
  deviceId: string,
  q: string,
  mode: RelaxMode = 'full',
): Promise<RelaxSearchResponse> {
  const base = resolveEnrollmentWorkerBaseUrl(cloudSync);
  const query = q.trim().slice(0, 120);
  if (!base || !cloudSync.publicKey?.trim()) {
    return {
      ok: false,
      mode,
      query,
      youtubeApiConfigured: false,
      tracks: [],
      stations: [],
      error: 'Cloud sync worker is not configured yet.',
    };
  }

  const headers: Record<string, string> = {
    'X-School-Device-Id': deviceId,
    'X-School-Role': 'MASTER_ADMIN',
    'X-Master-Admin': '1',
    'X-School-Sync-Key': cloudSync.publicKey.trim(),
  };

  const qs = new URLSearchParams({q: query, mode});
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 12_000);
  try {
    const res = await fetch(`${base}/admin/relax/search?${qs.toString()}`, {
      method: 'GET',
      headers,
      cache: 'no-store',
      signal: controller.signal,
    });
    const data = (await res.json().catch(() => null)) as Partial<RelaxSearchResponse> | null;
    if (!res.ok || !data?.ok) {
      return {
        ok: false,
        mode,
        query,
        youtubeApiConfigured: false,
        tracks: [],
        stations: [],
        error: data?.error || `Search failed (HTTP ${res.status})`,
      };
    }

    const tracks: RelaxTrack[] = Array.isArray(data.tracks)
      ? data.tracks
          .map((t) => ({
            ...t,
            artworkUrl: sanitizeRelaxUrl(t.artworkUrl, false),
            previewUrl: sanitizeRelaxUrl(t.previewUrl, false),
            youtubeEmbedUrl: sanitizeYoutubeEmbedUrl(t.youtubeEmbedUrl),
            youtubeMusicUrl: sanitizeRelaxUrl(t.youtubeMusicUrl, false),
          }))
          .filter((t) => Boolean(t.title && (t.youtubeEmbedUrl || t.youtubeMusicUrl)))
      : [];

    const stations: RelaxRadioStation[] = Array.isArray(data.stations)
      ? data.stations
          .map((s) => ({
            ...s,
            streamUrl: sanitizeRelaxUrl(s.streamUrl, true),
            faviconUrl: sanitizeRelaxUrl(s.faviconUrl, false),
            homepageUrl: sanitizeRelaxUrl(s.homepageUrl, false),
          }))
          .filter((s) => Boolean(s.name && s.streamUrl))
      : [];

    return {
      ok: true,
      mode: data.mode || mode,
      query: data.query ?? query,
      youtubeApiConfigured: Boolean(data.youtubeApiConfigured),
      tracks,
      stations,
    };
  } catch {
    return {
      ok: false,
      mode,
      query,
      youtubeApiConfigured: false,
      tracks: [],
      stations: [],
      error: 'Could not reach the music search service. Check your connection.',
    };
  } finally {
    window.clearTimeout(timer);
  }
}
