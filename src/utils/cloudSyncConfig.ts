import type {CloudSyncConfig, SyncProvider} from '../types/school';

export const DEFAULT_CLOUDFLARE_SYNC_URL = '';

export const DEFAULT_SYNC_PROVIDER_ALIAS = 'cloudflare-d1';
export const CLOUD_SYNC_MIRROR_LS_KEY = 'biftu_bari_cloud_sync_v1';

interface CloudSyncMirrorPayload {
  provider: SyncProvider;
  endpointUrl: string;
  publicKey: string;
  autoSyncEnabled?: boolean;
  autoSyncUserEdited?: boolean;
  configuredByUser?: boolean;
}

function resolveMigratedAutoSyncEnabled(
  primary?: {autoSyncEnabled?: boolean; autoSyncUserEdited?: boolean} | null,
  fallback?: {autoSyncEnabled?: boolean; autoSyncUserEdited?: boolean} | null,
): boolean {
  if (primary?.autoSyncUserEdited) {
    return primary.autoSyncEnabled !== false;
  }
  if (fallback?.autoSyncUserEdited) {
    return fallback.autoSyncEnabled !== false;
  }
  return true;
}

export function stripTrailingSlash(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

export function resolveSyncProvider(
  rawProvider?: string | null,
  endpointUrl?: string,
): SyncProvider {
  const normalized = rawProvider?.trim().toLowerCase() || '';
  if (normalized === 'cloudflare-d1' || normalized === 'cloudflare-worker') {
    return 'cloudflare-worker';
  }
  if (normalized === 'supabase') return 'supabase';
  if (normalized === 'firebase') return 'firebase';
  if (normalized === 'none' || normalized === 'offline') return 'none';
  return endpointUrl && endpointUrl.trim() ? 'cloudflare-worker' : 'cloudflare-worker';
}

export function resolveCloudflareSyncUrl(): string {
  const rawEnvUrl =
    (import.meta.env.VITE_CLOUDFLARE_SYNC_URL as string | undefined) ??
    (import.meta.env.VITE_SYNC_ENDPOINT_URL as string | undefined);

  if (rawEnvUrl !== undefined) {
    const cleaned = stripTrailingSlash(rawEnvUrl);
    if (cleaned) {
      try {
        const parsed = new URL(cleaned);
        if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
          return stripTrailingSlash(`${parsed.origin}${parsed.pathname}`);
        }
      } catch {
        return DEFAULT_CLOUDFLARE_SYNC_URL;
      }
    }
  }

  return DEFAULT_CLOUDFLARE_SYNC_URL;
}

export function resolveEnvSchoolSyncKey(): string {
  const rawKey =
    (import.meta.env.VITE_SCHOOL_SYNC_KEY as string | undefined) ||
    (import.meta.env.VITE_SYNC_PUBLIC_KEY as string | undefined) ||
    '';
  return rawKey.trim();
}

export function hasBuildTimeSyncKey(): boolean {
  return Boolean(resolveEnvSchoolSyncKey());
}

export function readCloudSyncMirror(): Partial<CloudSyncMirrorPayload> | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(CLOUD_SYNC_MIRROR_LS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CloudSyncMirrorPayload>;
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      provider: parsed.provider,
      endpointUrl:
        typeof parsed.endpointUrl === 'string'
          ? stripTrailingSlash(parsed.endpointUrl)
          : undefined,
      publicKey: typeof parsed.publicKey === 'string' ? parsed.publicKey.trim() : '',
      autoSyncEnabled: resolveMigratedAutoSyncEnabled(parsed),
      autoSyncUserEdited: Boolean(parsed.autoSyncUserEdited),
      configuredByUser: Boolean(parsed.configuredByUser),
    };
  } catch {
    return null;
  }
}

export function saveCloudSyncMirror(config: CloudSyncConfig): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const payload: CloudSyncMirrorPayload = {
      provider: config.provider,
      endpointUrl: stripTrailingSlash(config.endpointUrl || DEFAULT_CLOUDFLARE_SYNC_URL),
      publicKey: (config.publicKey || '').trim(),
      autoSyncEnabled: resolveMigratedAutoSyncEnabled(config),
      autoSyncUserEdited: Boolean(config.autoSyncUserEdited),
      configuredByUser: Boolean(config.configuredByUser),
    };
    localStorage.setItem(CLOUD_SYNC_MIRROR_LS_KEY, JSON.stringify(payload));
  } catch {
    // ignore storage errors
  }
}

export function getDefaultCloudSyncConfig(): CloudSyncConfig {
  const endpointUrl = resolveCloudflareSyncUrl() || DEFAULT_CLOUDFLARE_SYNC_URL;
  const provider = resolveSyncProvider(
    (import.meta.env.VITE_SYNC_PROVIDER as string | undefined) ||
      DEFAULT_SYNC_PROVIDER_ALIAS,
    endpointUrl,
  );
  const mirror = readCloudSyncMirror();
  const mirrorKey =
    mirror?.publicKey?.trim() &&
    (!mirror.endpointUrl || mirror.endpointUrl === endpointUrl)
      ? mirror.publicKey.trim()
      : '';
  const publicKey = mirrorKey || resolveEnvSchoolSyncKey();
  const effectiveProvider =
    mirror?.configuredByUser && mirror.provider ? mirror.provider : provider;
  const effectiveEndpoint =
    mirror?.configuredByUser && mirror.endpointUrl !== undefined
      ? mirror.endpointUrl
      : endpointUrl;
  const finalKey =
    mirror?.configuredByUser && mirror.publicKey !== undefined
      ? mirror.publicKey.trim() || resolveEnvSchoolSyncKey()
      : publicKey;

  const enabled = Boolean(
    effectiveEndpoint &&
      effectiveProvider !== 'none' &&
      (effectiveProvider !== 'cloudflare-worker' || finalKey),
  );

  return {
    provider: effectiveProvider,
    endpointUrl: effectiveEndpoint,
    publicKey: finalKey,
    enabled,
    autoSyncEnabled: resolveMigratedAutoSyncEnabled(mirror),
    autoSyncUserEdited: Boolean(mirror?.autoSyncUserEdited),
    configuredByUser: Boolean(mirror?.configuredByUser),
  };
}

export function hasSavedCloudSyncConfig(
  saved?: Partial<CloudSyncConfig> | null,
): boolean {
  if (!saved) return false;
  if (saved.configuredByUser) return true;
  if (saved.endpointUrl && saved.endpointUrl.trim()) return true;
  if (saved.publicKey && saved.publicKey.trim()) return true;
  if (saved.enabled) return true;
  if (saved.provider && saved.provider !== 'none') return true;
  return false;
}

/**
 * Resolves cloud sync configuration in strict priority order:
 *   1. User-saved config in IndexedDB
 *   2. LocalStorage mirror (survives IndexedDB resets, sign-outs, updates & purges)
 *   3. Build-time Vite/Vercel defaults (VITE_CLOUDFLARE_SYNC_URL + VITE_SCHOOL_SYNC_KEY)
 */
export function resolveEffectiveCloudSyncConfig(
  saved?: Partial<CloudSyncConfig> | null,
): CloudSyncConfig {
  const mirror = readCloudSyncMirror();
  const envUrl = resolveCloudflareSyncUrl() || DEFAULT_CLOUDFLARE_SYNC_URL;
  const envKey = resolveEnvSchoolSyncKey();
  const envProvider = resolveSyncProvider(
    (import.meta.env.VITE_SYNC_PROVIDER as string | undefined) ||
      DEFAULT_SYNC_PROVIDER_ALIAS,
    envUrl,
  );

  const hasSaved = hasSavedCloudSyncConfig(saved);

  // If user explicitly chose 'none' in IndexedDB Settings, honor it
  if (saved?.configuredByUser && saved.provider === 'none') {
    return {
      provider: 'none',
      endpointUrl: stripTrailingSlash(saved.endpointUrl || mirror?.endpointUrl || envUrl),
      publicKey: (saved.publicKey || mirror?.publicKey || '').trim(),
      firebaseProjectId: saved.firebaseProjectId,
      enabled: false,
      autoSyncEnabled: resolveMigratedAutoSyncEnabled(saved, mirror),
      autoSyncUserEdited: Boolean(saved?.autoSyncUserEdited || mirror?.autoSyncUserEdited),
      configuredByUser: true,
      lastSyncedAt: saved.lastSyncedAt,
      lastCloudSyncAt: saved.lastCloudSyncAt,
      lastSyncedEndpoint: saved.lastSyncedEndpoint,
      lastCredentialPullAt: saved.lastCredentialPullAt,
    };
  }

  // If LocalStorage mirror has explicit 'none' and IndexedDB has no saved override
  if (!hasSaved && mirror?.configuredByUser && mirror.provider === 'none') {
    return {
      provider: 'none',
      endpointUrl: stripTrailingSlash(mirror.endpointUrl || envUrl),
      publicKey: (mirror.publicKey || '').trim(),
      enabled: false,
      autoSyncEnabled: resolveMigratedAutoSyncEnabled(mirror),
      autoSyncUserEdited: Boolean(mirror.autoSyncUserEdited),
      configuredByUser: true,
    };
  }

  const provider: SyncProvider = hasSaved
    ? resolveSyncProvider(
        saved?.provider || mirror?.provider || DEFAULT_SYNC_PROVIDER_ALIAS,
        saved?.endpointUrl || mirror?.endpointUrl || envUrl,
      )
    : mirror?.provider
      ? resolveSyncProvider(mirror.provider, mirror.endpointUrl || envUrl)
      : envProvider;

  const endpointUrl =
    stripTrailingSlash(saved?.endpointUrl || '') ||
    stripTrailingSlash(mirror?.endpointUrl || '') ||
    envUrl;

  const savedKey = (saved?.publicKey || '').trim();
  const mirrorKey =
    mirror?.publicKey?.trim() &&
    (!mirror.endpointUrl || stripTrailingSlash(mirror.endpointUrl) === endpointUrl)
      ? mirror.publicKey.trim()
      : '';
  const envKeyForEndpoint =
    provider === 'cloudflare-worker' && endpointUrl === envUrl ? envKey : '';

  const publicKey = savedKey || mirrorKey || envKeyForEndpoint;

  const enabled = Boolean(
    endpointUrl &&
      provider !== 'none' &&
      (provider !== 'cloudflare-worker' || publicKey),
  );

  return {
    provider,
    endpointUrl,
    publicKey,
    firebaseProjectId: saved?.firebaseProjectId,
    enabled,
    autoSyncEnabled: resolveMigratedAutoSyncEnabled(saved, mirror),
    autoSyncUserEdited: Boolean(saved?.autoSyncUserEdited || mirror?.autoSyncUserEdited),
    configuredByUser: Boolean(saved?.configuredByUser || mirror?.configuredByUser),
    lastSyncedAt: saved?.lastSyncedAt,
    lastCloudSyncAt: saved?.lastCloudSyncAt,
    lastSyncedEndpoint: saved?.lastSyncedEndpoint,
    lastCredentialPullAt: saved?.lastCredentialPullAt,
  };
}
