import type {
  CloudSyncConfig,
  SchoolCredential,
  SchoolDatabaseSnapshot,
  StudentRecord,
  SyncConflict,
  SyncOutboxItem,
  TeacherRecord,
} from '../types/school';

export interface SyncResult {
  ok: boolean;
  status: 'synced' | 'offline' | 'unconfigured' | 'error';
  message: string;
  pushedCount: number;
  pulledCount: number;
  newConflicts: SyncConflict[];
  mergedSnapshotPatch?: Partial<SchoolDatabaseSnapshot>;
  syncedAt?: string;
}

export function normalizeEndpoint(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

/**
 * Merges incoming remote person record with local record using updatedAt + field diff.
 * Returns either a cleanly merged record or a conflict pair for side-by-side resolution.
 */
export function upsertPersonRecord<T extends StudentRecord | TeacherRecord>(
  localList: T[],
  remoteRecord: T,
  collection: 'students' | 'teachers',
): {nextList: T[]; conflict?: SyncConflict} {
  const existingIdx = localList.findIndex((r) => r.id === remoteRecord.id);
  if (existingIdx === -1) {
    return {nextList: [...localList, remoteRecord]};
  }
  const localRecord = localList[existingIdx];
  const localTime = Date.parse(localRecord.updatedAt || '0');
  const remoteTime = Date.parse(remoteRecord.updatedAt || '0');

  // Identical timestamp or same device edit -> no conflict
  if (
    localRecord.updatedAt === remoteRecord.updatedAt &&
    localRecord.deviceId === remoteRecord.deviceId
  ) {
    return {nextList: localList};
  }

  // Different devices updated close together with divergent key fields -> surface conflict
  const keyFieldsDiffer =
    localRecord.fullName !== remoteRecord.fullName ||
    localRecord.registrationStatus !== remoteRecord.registrationStatus ||
    localRecord.cardStatus !== remoteRecord.cardStatus;

  if (
    keyFieldsDiffer &&
    localRecord.deviceId !== remoteRecord.deviceId &&
    Math.abs(localTime - remoteTime) < 1000 * 60 * 60 * 24
  ) {
    return {
      nextList: localList,
      conflict: {
        id: `CNF-${collection}-${remoteRecord.id}-${Date.now()}`,
        collection,
        recordId: remoteRecord.id,
        localRecord,
        remoteRecord,
        detectedAt: new Date().toISOString(),
      },
    };
  }

  // Last-write-wins for non-conflicting updates
  if (remoteTime >= localTime) {
    const next = [...localList];
    next[existingIdx] = remoteRecord;
    return {nextList: next};
  }
  return {nextList: localList};
}

function buildAuthHeaders(config: CloudSyncConfig): Record<string, string> {
  const headers: Record<string, string> = {'Content-Type': 'application/json'};
  if (config.provider === 'cloudflare-worker' && config.publicKey) {
    headers['X-School-Sync-Key'] = config.publicKey;
  } else if (config.provider === 'supabase' && config.publicKey) {
    headers['apikey'] = config.publicKey;
    headers['Authorization'] = `Bearer ${config.publicKey}`;
  }
  return headers;
}

export async function pullRemoteCredentials(
  config: CloudSyncConfig,
): Promise<{ok: boolean; credentials: SchoolCredential[]; message: string}> {
  if (!navigator.onLine) {
    return {ok: false, credentials: [], message: 'Offline — using local credentials.'};
  }
  const base = normalizeEndpoint(config.endpointUrl);
  if (!config.enabled || config.provider === 'none' || !base) {
    return {
      ok: false,
      credentials: [],
      message: 'Cloud sync is not configured yet.',
    };
  }

  try {
    const headers = buildAuthHeaders(config);
    let url = `${base}/credentials`;
    if (config.provider === 'supabase') {
      url = `${base}/rest/v1/school_credentials?select=*`;
    } else if (config.provider === 'firebase') {
      url = `${base}/school_credentials.json${config.publicKey ? `?auth=${encodeURIComponent(config.publicKey)}` : ''}`;
    }
    const res = await fetch(url, {method: 'GET', headers});
    if (!res.ok) {
      return {
        ok: false,
        credentials: [],
        message: `Credential pull returned HTTP ${res.status}.`,
      };
    }
    const data = await res.json();
    const list: SchoolCredential[] = Array.isArray(data)
      ? data
      : Array.isArray(data?.credentials)
        ? data.credentials
        : data && typeof data === 'object'
          ? (Object.values(data) as SchoolCredential[])
          : [];
    const valid = list.filter(
      (c) => c && c.accountId && c.username && c.passwordSalt && c.passwordHash,
    );
    return {
      ok: true,
      credentials: valid,
      message: `Pulled ${valid.length} credential record(s).`,
    };
  } catch (err) {
    return {
      ok: false,
      credentials: [],
      message: err instanceof Error ? err.message : 'Network error pulling credentials.',
    };
  }
}

export async function pushAndPullCloudSync(
  snapshot: SchoolDatabaseSnapshot,
  outbox: SyncOutboxItem[],
  includeCredentials = false,
): Promise<SyncResult> {
  const config = snapshot.settings.cloudSync;
  if (!navigator.onLine) {
    return {
      ok: false,
      status: 'offline',
      message: 'Offline — All changes saved locally',
      pushedCount: 0,
      pulledCount: 0,
      newConflicts: [],
    };
  }

  const base = normalizeEndpoint(config.endpointUrl);
  if (!config.enabled || config.provider === 'none' || !base) {
    return {
      ok: true,
      status: 'unconfigured',
      message: 'Local-only mode active — All changes saved offline',
      pushedCount: 0,
      pulledCount: 0,
      newConflicts: [],
    };
  }

  const headers = buildAuthHeaders(config);
  const now = new Date().toISOString();
  let pushedCount = 0;
  let pulledCount = 0;
  const newConflicts: SyncConflict[] = [];
  const patch: Partial<SchoolDatabaseSnapshot> = {};

  try {
    if (config.provider === 'cloudflare-worker') {
      const payload = {
        deviceId: snapshot.settings.deviceId,
        since: config.lastSyncedAt || null,
        outbox,
        media: snapshot.settings.media,
      };
      const res = await fetch(`${base}/sync`, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        return {
          ok: false,
          status: 'error',
          message: `Sync server returned HTTP ${res.status}.`,
          pushedCount: 0,
          pulledCount: 0,
          newConflicts: [],
        };
      }
      pushedCount = outbox.length;
      const remote = (await res.json()) as Partial<SchoolDatabaseSnapshot> & {
        students?: StudentRecord[];
        teachers?: TeacherRecord[];
      };

      if (Array.isArray(remote.students)) {
        let nextStudents = [...snapshot.students];
        for (const r of remote.students) {
          const merged = upsertPersonRecord(nextStudents, r, 'students');
          nextStudents = merged.nextList;
          if (merged.conflict) newConflicts.push(merged.conflict);
          pulledCount++;
        }
        patch.students = nextStudents;
      }

      if (Array.isArray(remote.teachers)) {
        let nextTeachers = [...snapshot.teachers];
        for (const r of remote.teachers) {
          const merged = upsertPersonRecord(nextTeachers, r, 'teachers');
          nextTeachers = merged.nextList;
          if (merged.conflict) newConflicts.push(merged.conflict);
          pulledCount++;
        }
        patch.teachers = nextTeachers;
      }

      // Optional media asset sync via /media/{assetKey}
      const mediaEntries = Object.entries(snapshot.settings.media) as Array<
        [keyof typeof snapshot.settings.media, string]
      >;
      for (const [assetKey, value] of mediaEntries) {
        if (value && value.startsWith('data:')) {
          await fetch(`${base}/media/${encodeURIComponent(assetKey)}`, {
            method: 'PUT',
            headers,
            body: JSON.stringify({assetKey, dataUrl: value, updatedAt: now}),
          }).catch(() => undefined);
        }
      }

      if (includeCredentials) {
        const credPull = await pullRemoteCredentials(config);
        if (credPull.ok && credPull.credentials.length > 0) {
          patch.credentials = mergeCredentials(
            snapshot.credentials,
            credPull.credentials,
          );
        }
      }
    } else if (config.provider === 'supabase') {
      const res = await fetch(`${base}/rest/v1/school_sync_events`, {
        method: 'POST',
        headers: {...headers, Prefer: 'resolution=merge-duplicates'},
        body: JSON.stringify(
          outbox.map((item) => ({
            id: item.id,
            collection: item.collection,
            record_id: item.recordId,
            op: item.op,
            payload: item.payload ?? null,
            updated_at: item.updatedAt,
            deleted_at: item.deletedAt ?? null,
            device_id: item.deviceId,
          })),
        ),
      });
      if (!res.ok && outbox.length > 0) {
        return {
          ok: false,
          status: 'error',
          message: `Supabase sync returned HTTP ${res.status}.`,
          pushedCount: 0,
          pulledCount: 0,
          newConflicts: [],
        };
      }
      pushedCount = outbox.length;
      if (includeCredentials) {
        const credPull = await pullRemoteCredentials(config);
        if (credPull.ok && credPull.credentials.length > 0) {
          patch.credentials = mergeCredentials(
            snapshot.credentials,
            credPull.credentials,
          );
        }
      }
    } else if (config.provider === 'firebase') {
      const keyQuery = config.publicKey
        ? `?auth=${encodeURIComponent(config.publicKey)}`
        : '';
      const res = await fetch(`${base}/sync_batches/${Date.now()}.json${keyQuery}`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          deviceId: snapshot.settings.deviceId,
          pushedAt: now,
          outbox,
        }),
      });
      if (!res.ok) {
        return {
          ok: false,
          status: 'error',
          message: `Firebase sync returned HTTP ${res.status}.`,
          pushedCount: 0,
          pulledCount: 0,
          newConflicts: [],
        };
      }
      pushedCount = outbox.length;
      if (includeCredentials) {
        const credPull = await pullRemoteCredentials(config);
        if (credPull.ok && credPull.credentials.length > 0) {
          patch.credentials = mergeCredentials(
            snapshot.credentials,
            credPull.credentials,
          );
        }
      }
    }

    return {
      ok: true,
      status: 'synced',
      message: `Up to date • Synced ${new Date(now).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'})}`,
      pushedCount,
      pulledCount,
      newConflicts,
      mergedSnapshotPatch: patch,
      syncedAt: now,
    };
  } catch (err) {
    return {
      ok: false,
      status: 'error',
      message: err instanceof Error ? err.message : 'Unable to reach sync endpoint.',
      pushedCount: 0,
      pulledCount: 0,
      newConflicts: [],
    };
  }
}

export function mergeCredentials(
  local: SchoolCredential[],
  remote: SchoolCredential[],
): SchoolCredential[] {
  const map = new Map<string, SchoolCredential>();
  for (const c of local) map.set(c.accountId, c);
  for (const r of remote) {
    const existing = map.get(r.accountId);
    if (!existing || Date.parse(r.passwordUpdatedAt) >= Date.parse(existing.passwordUpdatedAt)) {
      map.set(r.accountId, r);
    }
  }
  return Array.from(map.values());
}
