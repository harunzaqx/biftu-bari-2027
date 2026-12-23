export interface RelaxEnv {
  YOUTUBE_API_KEY?: string;
}

export interface RelaxTrackResult {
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

export interface RelaxRadioStationResult {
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

export interface RelaxSearchPayload {
  ok: boolean;
  mode: 'full' | 'radio' | 'preview';
  query: string;
  youtubeApiConfigured: boolean;
  tracks: RelaxTrackResult[];
  stations: RelaxRadioStationResult[];
}

const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{11}$/;

function isBlockedPrivateHost(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local')) return true;
  if (h === '::1' || h === '0.0.0.0' || h.startsWith('fe80:') || h.startsWith('fc') || h.startsWith('fd')) {
    return true;
  }
  const ipv4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a >= 224) return true;
  }
  return false;
}

export function sanitizeSafeHttpUrl(raw: unknown, allowHttp = false): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 900) return '';
  try {
    const parsed = new URL(trimmed);
    const okScheme = allowHttp
      ? parsed.protocol === 'https:' || parsed.protocol === 'http:'
      : parsed.protocol === 'https:';
    if (!okScheme) return '';
    if (isBlockedPrivateHost(parsed.hostname)) return '';
    return parsed.toString();
  } catch {
    return '';
  }
}

function formatDuration(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return '—';
  const secs = Math.floor(totalSeconds);
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function normalizeMatchKey(title: string, artist: string): string {
  const clean = (s: string) =>
    s
      .toLowerCase()
      .replace(/\(.*?\)|\[.*?\]/g, ' ')
      .replace(/[^a-z0-9\u1200-\u137f]+/g, ' ')
      .trim();
  return `${clean(title)}::${clean(artist)}`;
}

function buildYoutubeSearchUrls(query: string): {embedUrl: string; musicUrl: string} {
  const enc = encodeURIComponent(query.trim());
  return {
    embedUrl: `https://www.youtube-nocookie.com/embed?listType=search&list=${enc}&autoplay=1&rel=0&modestbranding=1`,
    musicUrl: `https://music.youtube.com/search?q=${enc}`,
  };
}

function buildYoutubeVideoUrls(videoId: string): {embedUrl: string; musicUrl: string} {
  const safeId = encodeURIComponent(videoId);
  return {
    embedUrl: `https://www.youtube-nocookie.com/embed/${safeId}?autoplay=1&rel=0&modestbranding=1`,
    musicUrl: `https://music.youtube.com/watch?v=${safeId}`,
  };
}

async function fetchItunesTracks(query: string): Promise<RelaxTrackResult[]> {
  try {
    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&media=music&entity=song&limit=10`;
    const res = await fetch(url, {
      headers: {Accept: 'application/json'},
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return [];
    const data = (await res.json().catch(() => null)) as {
      results?: Array<{
        trackId?: number;
        trackName?: string;
        artistName?: string;
        collectionName?: string;
        artworkUrl100?: string;
        trackTimeMillis?: number;
        previewUrl?: string;
      }>;
    } | null;
    if (!Array.isArray(data?.results)) return [];
    const out: RelaxTrackResult[] = [];
    for (const r of data.results) {
      const title = typeof r.trackName === 'string' ? r.trackName.trim().slice(0, 140) : '';
      const artist = typeof r.artistName === 'string' ? r.artistName.trim().slice(0, 120) : '';
      if (!title || !artist) continue;
      const durationSec = Math.round(Number(r.trackTimeMillis || 0) / 1000);
      const art =
        typeof r.artworkUrl100 === 'string'
          ? sanitizeSafeHttpUrl(r.artworkUrl100.replace(/100x100bb/i, '300x300bb'))
          : '';
      const previewUrl = sanitizeSafeHttpUrl(r.previewUrl);
      const fallbackYt = buildYoutubeSearchUrls(`${artist} ${title} official audio`);
      out.push({
        id: `itunes:${r.trackId ?? `${artist}-${title}`}`,
        source: 'itunes',
        title,
        artist,
        album: typeof r.collectionName === 'string' ? r.collectionName.trim().slice(0, 120) : '',
        artworkUrl: art,
        durationSec,
        durationLabel: formatDuration(durationSec),
        previewUrl,
        youtubeVideoId: null,
        youtubeEmbedUrl: fallbackYt.embedUrl,
        youtubeMusicUrl: fallbackYt.musicUrl,
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function fetchDeezerTracks(query: string): Promise<RelaxTrackResult[]> {
  try {
    const url = `https://api.deezer.com/search?q=${encodeURIComponent(query)}&limit=10`;
    const res = await fetch(url, {
      headers: {Accept: 'application/json'},
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return [];
    const data = (await res.json().catch(() => null)) as {
      data?: Array<{
        id?: number;
        title?: string;
        duration?: number;
        preview?: string;
        artist?: {name?: string};
        album?: {title?: string; cover_medium?: string; cover_big?: string};
      }>;
    } | null;
    if (!Array.isArray(data?.data)) return [];
    const out: RelaxTrackResult[] = [];
    for (const r of data.data) {
      const title = typeof r.title === 'string' ? r.title.trim().slice(0, 140) : '';
      const artist = typeof r.artist?.name === 'string' ? r.artist.name.trim().slice(0, 120) : '';
      if (!title || !artist) continue;
      const durationSec = Math.round(Number(r.duration || 0));
      const art = sanitizeSafeHttpUrl(r.album?.cover_big || r.album?.cover_medium);
      const previewUrl = sanitizeSafeHttpUrl(r.preview);
      const fallbackYt = buildYoutubeSearchUrls(`${artist} ${title} official audio`);
      out.push({
        id: `deezer:${r.id ?? `${artist}-${title}`}`,
        source: 'deezer',
        title,
        artist,
        album: typeof r.album?.title === 'string' ? r.album.title.trim().slice(0, 120) : '',
        artworkUrl: art,
        durationSec,
        durationLabel: formatDuration(durationSec),
        previewUrl,
        youtubeVideoId: null,
        youtubeEmbedUrl: fallbackYt.embedUrl,
        youtubeMusicUrl: fallbackYt.musicUrl,
      });
    }
    return out;
  } catch {
    return [];
  }
}

interface YoutubeSnippetItem {
  videoId: string;
  title: string;
  channelTitle: string;
  thumbnailUrl: string;
}

async function fetchYoutubeEmbedVideos(
  query: string,
  apiKey: string,
): Promise<YoutubeSnippetItem[]> {
  if (!apiKey.trim()) return [];
  try {
    const url =
      `https://www.googleapis.com/youtube/v3/search` +
      `?part=snippet&type=video&videoEmbeddable=true&videoCategoryId=10&maxResults=8` +
      `&q=${encodeURIComponent(query)}&key=${encodeURIComponent(apiKey.trim())}`;
    const res = await fetch(url, {
      headers: {Accept: 'application/json'},
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return [];
    const data = (await res.json().catch(() => null)) as {
      items?: Array<{
        id?: {videoId?: string};
        snippet?: {
          title?: string;
          channelTitle?: string;
          thumbnails?: {medium?: {url?: string}; high?: {url?: string}; default?: {url?: string}};
        };
      }>;
    } | null;
    if (!Array.isArray(data?.items)) return [];
    const out: YoutubeSnippetItem[] = [];
    for (const item of data.items) {
      const vid = typeof item.id?.videoId === 'string' ? item.id.videoId.trim() : '';
      if (!YOUTUBE_ID_RE.test(vid)) continue;
      const thumb = sanitizeSafeHttpUrl(
        item.snippet?.thumbnails?.high?.url ||
          item.snippet?.thumbnails?.medium?.url ||
          item.snippet?.thumbnails?.default?.url,
      );
      out.push({
        videoId: vid,
        title: typeof item.snippet?.title === 'string' ? item.snippet.title.trim().slice(0, 140) : '',
        channelTitle:
          typeof item.snippet?.channelTitle === 'string'
            ? item.snippet.channelTitle.trim().slice(0, 100)
            : '',
        thumbnailUrl: thumb,
      });
    }
    return out;
  } catch {
    return [];
  }
}

export async function searchRelaxFullTracks(
  rawQuery: string,
  env: RelaxEnv,
  mode: 'full' | 'preview' = 'full',
): Promise<RelaxSearchPayload> {
  const query = rawQuery.trim().slice(0, 120);
  const ytKey = env.YOUTUBE_API_KEY?.trim() || '';
  const youtubeApiConfigured = Boolean(ytKey);
  if (!query) {
    return {
      ok: true,
      mode,
      query: '',
      youtubeApiConfigured,
      tracks: [],
      stations: [],
    };
  }

  const [itunesTracks, deezerTracks, ytItems] = await Promise.all([
    fetchItunesTracks(query),
    fetchDeezerTracks(query),
    mode === 'full' && ytKey ? fetchYoutubeEmbedVideos(query, ytKey) : Promise.resolve([]),
  ]);

  const dedup = new Map<string, RelaxTrackResult>();
  for (const track of [...itunesTracks, ...deezerTracks]) {
    const key = normalizeMatchKey(track.title, track.artist);
    const existing = dedup.get(key);
    if (!existing) {
      dedup.set(key, track);
    } else {
      // Keep richest metadata and non-empty preview/artwork
      if (!existing.artworkUrl && track.artworkUrl) existing.artworkUrl = track.artworkUrl;
      if (!existing.previewUrl && track.previewUrl) existing.previewUrl = track.previewUrl;
      if (existing.durationSec <= 0 && track.durationSec > 0) {
        existing.durationSec = track.durationSec;
        existing.durationLabel = track.durationLabel;
      }
    }
  }

  const merged = Array.from(dedup.values()).slice(0, 16);

  // Pair metadata tracks with verified embeddable YouTube video IDs when YOUTUBE_API_KEY is set
  if (ytItems.length > 0) {
    const usedIds = new Set<string>();
    for (const track of merged) {
      const tLow = track.title.toLowerCase();
      const aLow = track.artist.toLowerCase();
      const match = ytItems.find((yt) => {
        if (usedIds.has(yt.videoId)) return false;
        const ytTitle = yt.title.toLowerCase();
        const ytChan = yt.channelTitle.toLowerCase();
        return ytTitle.includes(tLow.slice(0, 14)) && (ytTitle.includes(aLow.split(' ')[0]) || ytChan.includes(aLow.split(' ')[0]));
      });
      if (match) {
        usedIds.add(match.videoId);
        const urls = buildYoutubeVideoUrls(match.videoId);
        track.youtubeVideoId = match.videoId;
        track.youtubeEmbedUrl = urls.embedUrl;
        track.youtubeMusicUrl = urls.musicUrl;
        if (!track.artworkUrl && match.thumbnailUrl) {
          track.artworkUrl = match.thumbnailUrl;
        }
      }
    }

    // Also include remaining verified YouTube full-track matches (especially great for Oromo/Ethiopian tracks not indexed on iTunes/Deezer)
    for (const yt of ytItems) {
      if (usedIds.has(yt.videoId) || merged.length >= 16) continue;
      usedIds.add(yt.videoId);
      const urls = buildYoutubeVideoUrls(yt.videoId);
      merged.push({
        id: `yt:${yt.videoId}`,
        source: 'itunes',
        title: yt.title || query,
        artist: yt.channelTitle || 'YouTube Music',
        album: 'Full Track Video',
        artworkUrl: yt.thumbnailUrl,
        durationSec: 0,
        durationLabel: 'Full',
        previewUrl: '',
        youtubeVideoId: yt.videoId,
        youtubeEmbedUrl: urls.embedUrl,
        youtubeMusicUrl: urls.musicUrl,
      });
    }
  } else if (merged.length === 0 && mode === 'full') {
    // Graceful fallback card so rare regional Oromo/Ethiopian searches can still play directly via youtube-nocookie embed
    const fallback = buildYoutubeSearchUrls(query);
    merged.push({
      id: `yt-search:${query.toLowerCase()}`,
      source: 'itunes',
      title: query,
      artist: 'YouTube Full-Track Search',
      album: 'Privacy-Enhanced Player',
      artworkUrl: '',
      durationSec: 0,
      durationLabel: 'Full',
      previewUrl: '',
      youtubeVideoId: null,
      youtubeEmbedUrl: fallback.embedUrl,
      youtubeMusicUrl: fallback.musicUrl,
    });
  }

  return {
    ok: true,
    mode,
    query,
    youtubeApiConfigured,
    tracks: merged,
    stations: [],
  };
}

interface RawRadioBrowserStation {
  stationuuid?: string;
  name?: string;
  url_resolved?: string;
  url?: string;
  country?: string;
  language?: string;
  tags?: string;
  codec?: string;
  bitrate?: number;
  favicon?: string;
  homepage?: string;
  clickcount?: number;
  lastcheckok?: number;
}

function normalizeRadioStations(rawList: RawRadioBrowserStation[]): RelaxRadioStationResult[] {
  const seen = new Set<string>();
  const out: RelaxRadioStationResult[] = [];
  for (const r of rawList) {
    if (r.lastcheckok === 0) continue;
    const streamUrl = sanitizeSafeHttpUrl(r.url_resolved || r.url, true);
    if (!streamUrl || seen.has(streamUrl)) continue;
    const name = typeof r.name === 'string' ? r.name.trim().slice(0, 120) : '';
    if (!name) continue;
    seen.add(streamUrl);
    out.push({
      id: typeof r.stationuuid === 'string' && r.stationuuid.trim() ? r.stationuuid.trim() : streamUrl,
      name,
      country: typeof r.country === 'string' ? r.country.trim().slice(0, 80) : 'Global',
      language: typeof r.language === 'string' ? r.language.trim().slice(0, 60) : '',
      tags: typeof r.tags === 'string' ? r.tags.trim().slice(0, 140) : '',
      codec: typeof r.codec === 'string' ? r.codec.trim().toUpperCase().slice(0, 12) : 'MP3',
      bitrate: Number.isFinite(Number(r.bitrate)) ? Math.max(0, Math.round(Number(r.bitrate))) : 0,
      streamUrl,
      faviconUrl: sanitizeSafeHttpUrl(r.favicon, false),
      homepageUrl: sanitizeSafeHttpUrl(r.homepage, false),
      clickCount: Number.isFinite(Number(r.clickcount)) ? Math.max(0, Math.round(Number(r.clickcount))) : 0,
    });
  }
  return out;
}

async function queryRadioBrowser(params: string): Promise<RawRadioBrowserStation[]> {
  try {
    const url = `https://de1.api.radio-browser.info/json/stations/search?${params}&limit=15&hidebroken=true&order=clickcount&reverse=true`;
    const res = await fetch(url, {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'BiftuBariRelaxLounge/1.0',
      },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return [];
    const data = (await res.json().catch(() => null)) as RawRadioBrowserStation[] | null;
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

export async function searchRelaxRadioStations(rawQuery: string): Promise<RelaxSearchPayload> {
  const query = rawQuery.trim().slice(0, 120) || 'Ethiopia';
  const enc = encodeURIComponent(query);
  const byName = await queryRadioBrowser(`name=${enc}`);
  let stations = normalizeRadioStations(byName);

  // Supplement by tag/country so queries like "Ethiopia", "Oromo", "lofi", "piano", "jazz" return rich 24/7 results
  if (stations.length < 6) {
    const [byTag, byCountry] = await Promise.all([
      queryRadioBrowser(`tag=${enc}`),
      queryRadioBrowser(`country=${enc}`),
    ]);
    const extra = normalizeRadioStations([...byTag, ...byCountry]);
    const seen = new Set(stations.map((s) => s.streamUrl));
    for (const st of extra) {
      if (!seen.has(st.streamUrl)) {
        seen.add(st.streamUrl);
        stations.push(st);
      }
      if (stations.length >= 15) break;
    }
  }

  return {
    ok: true,
    mode: 'radio',
    query,
    youtubeApiConfigured: false,
    tracks: [],
    stations: stations.slice(0, 15),
  };
}
