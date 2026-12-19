import type {CloudSyncConfig, SyncProvider} from '../types/school';

export const DEFAULT_CLOUDFLARE_SYNC_URL =
  'https://biftu-bari-2027.harunaman281.workers.dev';

export const DEFAULT_SYNC_PROVIDER_ALIAS = 'cloudflare-d1';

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
  return endpointUrl && endpointUrl.trim() ? 'cloudflare-worker' : 'none';
}

export function resolveCloudflareSyncUrl(): string {
  const rawEnvUrl =
    (import.meta.env.VITE_CLOUDFLARE_SYNC_URL as string | undefined) ??
    (import.meta.env.VITE_SYNC_ENDPOINT_URL as string | undefined);

  if (rawEnvUrl !== undefined) {
    const cleaned = stripTrailingSlash(rawEnvUrl);
    if (!cleaned) return '';
    try {
      const parsed = new URL(cleaned);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return stripTrailingSlash(`${parsed.origin}${parsed.pathname}`);
      }
    } catch {
      return DEFAULT_CLOUDFLARE_SYNC_URL;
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

export function getDefaultCloudSyncConfig(): CloudSyncConfig {
  const endpointUrl = resolveCloudflareSyncUrl();
  const provider = resolveSyncProvider(
    (import.meta.env.VITE_SYNC_PROVIDER as string | undefined) ||
      (endpointUrl ? DEFAULT_SYNC_PROVIDER_ALIAS : 'none'),
    endpointUrl,
  );
  const publicKey = resolveEnvSchoolSyncKey();
  const enabled = Boolean(
    endpointUrl &&
      provider !== 'none' &&
      (provider !== 'cloudflare-worker' || publicKey),
  );

  return {
    provider,
    endpointUrl,
    publicKey,
    enabled,
    configuredByUser: false,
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
 * Resolves saved device sync config vs build-time Vite/Vercel defaults.
 * Preserves manual Settings overrides unconditionally; only applies env defaults
 * when the device has no saved sync configuration yet (or injects VITE_SCHOOL_SYNC_KEY
 * when the same endpoint was saved without a key).
 */
export function resolveEffectiveCloudSyncConfig(
  saved?: Partial<CloudSyncConfig> | null,
): CloudSyncConfig {
  const envDefault = getDefaultCloudSyncConfig();
  if (!hasSavedCloudSyncConfig(saved)) {
    return envDefault;
  }

  const endpointUrl = stripTrailingSlash(saved?.endpointUrl || '');
  const provider = resolveSyncProvider(saved?.provider, endpointUrl);
  let publicKey = (saved?.publicKey || '').trim();

  if (
    !publicKey &&
    envDefault.publicKey &&
    provider === 'cloudflare-worker' &&
    (!endpointUrl || endpointUrl === envDefault.endpointUrl)
  ) {
    publicKey = envDefault.publicKey;
  }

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
    configuredByUser: Boolean(saved?.configuredByUser),
    lastSyncedAt: saved?.lastSyncedAt,
    lastCloudSyncAt: saved?.lastCloudSyncAt,
    lastSyncedEndpoint: saved?.lastSyncedEndpoint,
    lastCredentialPullAt: saved?.lastCredentialPullAt,
  };
}
