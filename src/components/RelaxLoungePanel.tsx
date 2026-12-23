import React, {useCallback, useEffect, useRef, useState} from 'react';
import {
  ExternalLink,
  Headphones,
  Heart,
  Loader2,
  Music2,
  Pause,
  Play,
  Radio,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {useSchool} from '../context/SchoolContext';
import {useRelaxPlayer} from '../context/RelaxPlayerContext';
import {
  RELAX_QUICK_CHIPS,
  searchRelaxMedia,
  type RelaxRadioStation,
  type RelaxTrack,
} from '../services/relaxService';

type RelaxTab = 'songs' | 'radio' | 'favorites';

interface RelaxLoungePanelProps {
  initialMode?: 'full' | 'radio' | null;
  initialQuery?: string;
}

export const RelaxLoungePanel: React.FC<RelaxLoungePanelProps> = ({
  initialMode = null,
  initialQuery = '',
}) => {
  const {settings} = useSchool();
  const player = useRelaxPlayer();
  const cloudSync = settings.cloudSync;
  const deviceId = settings.deviceId || 'master-device';

  const [activeTab, setActiveTab] = useState<RelaxTab>(
    initialMode === 'radio' ? 'radio' : 'songs',
  );
  const [query, setQuery] = useState(initialQuery);
  const [tracks, setTracks] = useState<RelaxTrack[]>([]);
  const [stations, setStations] = useState<RelaxRadioStation[]>([]);
  const [youtubeApiConfigured, setYoutubeApiConfigured] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastSearchedQuery, setLastSearchedQuery] = useState('');
  const didBootRef = useRef(false);

  const runSearch = useCallback(
    async (rawQuery: string, targetTab: 'songs' | 'radio') => {
      const cleaned = rawQuery.trim();
      if (!cleaned) return;
      setLoading(true);
      setError(null);
      setLastSearchedQuery(cleaned);
      const res = await searchRelaxMedia(
        cloudSync,
        deviceId,
        cleaned,
        targetTab === 'radio' ? 'radio' : 'full',
      );
      setLoading(false);
      if (!res.ok) {
        setError(res.error || 'Could not load results right now.');
        return;
      }
      if (targetTab === 'radio') {
        setStations(res.stations);
      } else {
        setTracks(res.tracks);
        setYoutubeApiConfigured(res.youtubeApiConfigured);
      }
    },
    [cloudSync, deviceId],
  );

  // Auto-run deep-linked query from Telegram (/relax or /radio) or a gentle initial welcome catalog
  useEffect(() => {
    if (didBootRef.current) return;
    didBootRef.current = true;
    if (initialQuery.trim()) {
      const targetTab: 'songs' | 'radio' = initialMode === 'radio' ? 'radio' : 'songs';
      setActiveTab(targetTab);
      setQuery(initialQuery.trim());
      void runSearch(initialQuery.trim(), targetTab);
    } else if (initialMode === 'radio') {
      setActiveTab('radio');
      setQuery('Ethiopia');
      void runSearch('Ethiopia', 'radio');
    } else {
      void runSearch(RELAX_QUICK_CHIPS[0].trackQuery, 'songs');
    }
  }, [initialMode, initialQuery, runSearch]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const targetTab: 'songs' | 'radio' = activeTab === 'radio' ? 'radio' : 'songs';
    if (activeTab === 'favorites') setActiveTab('songs');
    void runSearch(query || (targetTab === 'radio' ? 'Ethiopia' : RELAX_QUICK_CHIPS[0].trackQuery), targetTab);
  };

  const handleChipClick = (chip: (typeof RELAX_QUICK_CHIPS)[number]) => {
    const targetTab: 'songs' | 'radio' = activeTab === 'radio' ? 'radio' : 'songs';
    const q = targetTab === 'radio' ? chip.radioQuery : chip.trackQuery;
    if (activeTab === 'favorites') setActiveTab('songs');
    setQuery(q);
    void runSearch(q, targetTab);
  };

  const handleTabSwitch = (nextTab: RelaxTab) => {
    setActiveTab(nextTab);
    setError(null);
    if (nextTab === 'radio' && stations.length === 0) {
      const q = query.trim() || 'Ethiopia';
      void runSearch(q, 'radio');
    } else if (nextTab === 'songs' && tracks.length === 0) {
      const q = query.trim() || RELAX_QUICK_CHIPS[0].trackQuery;
      void runSearch(q, 'songs');
    }
  };

  const favorites = player?.favorites ?? [];

  return (
    <div className="space-y-4">
      {/* Executive Navy & Gold Lounge Banner */}
      <section
        className="rounded-2xl p-4 sm:p-5 border text-white shadow-lg"
        style={{
          background: 'linear-gradient(135deg, #0B2545 0%, #102D54 62%, #1D3557 100%)',
          borderColor: 'rgba(217, 155, 38, 0.5)',
        }}
      >
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span
                className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold tracking-wide uppercase border"
                style={{
                  backgroundColor: 'rgba(217, 155, 38, 0.18)',
                  borderColor: 'rgba(217, 155, 38, 0.65)',
                  color: '#FDE68A',
                }}
              >
                <Headphones className="w-3.5 h-3.5" />
                Private Lounge
              </span>
              <span className="text-[11px] text-amber-200/80">MASTER_ADMIN Only</span>
            </div>
            <h2 className="text-lg sm:text-xl font-bold text-white leading-tight">
              Relax Full-Length Music &amp; World Radio
            </h2>
            <p className="text-xs text-slate-200/90 max-w-2xl">
              Stream full-length songs via privacy-enhanced YouTube embeds and live 24/7 radio stations worldwide — never capped to 30-second previews.
            </p>
          </div>

          {player?.activeItem && (
            <button
              type="button"
              onClick={() => player.toggleDockVisible()}
              className="min-h-[44px] px-3.5 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-2 shrink-0"
              style={{
                backgroundColor: 'rgba(217, 155, 38, 0.2)',
                borderColor: '#D99B26',
                color: '#FDE68A',
              }}
            >
              <Sparkles className="w-4 h-4" />
              {player.dockVisible ? 'Hide Player Dock' : 'Show Player Dock'}
            </button>
          )}
        </div>

        {/* 3 Primary Tabs */}
        <div className="mt-4 flex flex-wrap gap-2">
          {[
            {id: 'songs' as const, label: 'Full Songs', icon: <Music2 className="w-4 h-4" />},
            {id: 'radio' as const, label: 'World Radio (24/7)', icon: <Radio className="w-4 h-4" />},
            {
              id: 'favorites' as const,
              label: `Favorites (${favorites.length})`,
              icon: <Heart className="w-4 h-4" />,
            },
          ].map((t) => {
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => handleTabSwitch(t.id)}
                className="min-h-[44px] px-3.5 rounded-xl text-xs font-bold border inline-flex items-center gap-1.5 transition"
                style={{
                  backgroundColor: active ? '#D99B26' : 'rgba(255,255,255,0.06)',
                  borderColor: active ? '#FDE68A' : 'rgba(255,255,255,0.18)',
                  color: active ? '#0B2545' : '#E2E8F0',
                }}
              >
                {t.icon}
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        {/* Search Bar */}
        <form onSubmit={handleSubmit} className="mt-3 flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-slate-300 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                activeTab === 'radio'
                  ? 'Search country, city, or genre (e.g., Ethiopia, Addis, Jazz)...'
                  : 'Search any song or artist (e.g., Hachalu Hundessa, Teddy Afro)...'
              }
              maxLength={120}
              className="w-full min-h-[44px] pl-9 pr-3 rounded-xl text-sm bg-white/10 border border-white/20 text-white placeholder:text-slate-300/80 focus:outline-none focus:border-amber-400"
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="min-h-[44px] px-5 rounded-xl text-xs font-bold border inline-flex items-center justify-center gap-2 shrink-0 disabled:opacity-60"
            style={{
              backgroundColor: '#D99B26',
              borderColor: '#FDE68A',
              color: '#0B2545',
            }}
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
            <span>{activeTab === 'radio' ? 'Find Stations' : 'Search Songs'}</span>
          </button>
        </form>

        {/* Quick-Filter Chips */}
        <div className="mt-3 flex flex-wrap gap-1.5">
          {RELAX_QUICK_CHIPS.map((chip) => (
            <button
              key={chip.label}
              type="button"
              onClick={() => handleChipClick(chip)}
              className="min-h-[36px] px-3 rounded-full text-[11px] font-semibold border border-amber-300/35 bg-white/5 text-amber-100 hover:bg-amber-400/20 transition"
            >
              {chip.label}
            </button>
          ))}
        </div>
      </section>

      {error && (
        <div
          className="rounded-xl p-3 border text-xs font-medium"
          style={{
            backgroundColor: 'rgba(185, 28, 28, 0.14)',
            borderColor: 'rgba(220, 38, 38, 0.45)',
            color: '#FCA5A5',
          }}
        >
          {error}
        </div>
      )}

      {/* Results Area */}
      {loading ? (
        <div className="bb-card rounded-2xl p-8 text-center text-sm flex flex-col items-center gap-2">
          <Loader2 className="w-6 h-6 animate-spin text-amber-500" />
          <span style={{color: 'var(--text-muted)'}}>
            {activeTab === 'radio'
              ? 'Finding live 24/7 radio stations...'
              : 'Searching full-length songs...'}
          </span>
        </div>
      ) : activeTab === 'songs' ? (
        <div className="space-y-3">
          {lastSearchedQuery && (
            <div className="flex items-center justify-between gap-2 flex-wrap px-1">
              <p className="text-xs font-medium" style={{color: 'var(--text-muted)'}}>
                Showing full-length results for{' '}
                <span className="font-bold" style={{color: 'var(--text-primary)'}}>
                  {lastSearchedQuery}
                </span>
              </p>
              <span className="text-[11px]" style={{color: 'var(--text-muted)'}}>
                {youtubeApiConfigured
                  ? 'Verified embeddable full tracks'
                  : 'Privacy-enhanced YouTube search playback'}
              </span>
            </div>
          )}

          {tracks.length === 0 ? (
            <div className="bb-card rounded-2xl p-8 text-center text-sm" style={{color: 'var(--text-muted)'}}>
              No tracks found yet. Try searching an artist name or tapping a mood chip above.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {tracks.map((track) => {
                const isActive =
                  player?.activeItem?.kind === 'track' && player.activeItem.track.id === track.id;
                const isPlayingNow = isActive && player?.isPlaying;
                const fav = player?.isFavorite('track', track.id) ?? false;
                return (
                  <article
                    key={track.id}
                    className="bb-card rounded-2xl p-3 border flex items-center gap-3 transition"
                    style={{
                      borderColor: isActive ? '#D99B26' : 'var(--border-subtle)',
                    }}
                  >
                    <div
                      className="w-16 h-16 rounded-xl shrink-0 overflow-hidden flex items-center justify-center border"
                      style={{
                        backgroundColor: '#0B2545',
                        borderColor: 'rgba(217, 155, 38, 0.35)',
                      }}
                    >
                      {track.artworkUrl ? (
                        <img
                          src={track.artworkUrl}
                          alt=""
                          className="w-full h-full object-cover"
                          loading="lazy"
                          referrerPolicy="no-referrer"
                        />
                      ) : (
                        <Music2 className="w-6 h-6 text-amber-300" />
                      )}
                    </div>

                    <div className="min-w-0 flex-1 space-y-1">
                      <h3 className="text-sm font-bold truncate" style={{color: 'var(--text-primary)'}}>
                        {track.title}
                      </h3>
                      <p className="text-xs truncate" style={{color: 'var(--text-muted)'}}>
                        {track.artist}
                        {track.album ? ` · ${track.album}` : ''}
                      </p>
                      <div className="flex items-center gap-2 text-[11px]" style={{color: 'var(--text-muted)'}}>
                        <span className="font-mono font-semibold text-amber-500">
                          {track.durationLabel}
                        </span>
                        <span>•</span>
                        <span>{track.youtubeVideoId ? 'Direct Full Embed' : 'Full-Track Embed'}</span>
                      </div>

                      <div className="pt-1 flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            isPlayingNow ? player?.togglePlayPause() : player?.playTrack(track)
                          }
                          className="min-h-[40px] px-3 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 border"
                          style={{
                            backgroundColor: '#0B2545',
                            borderColor: '#D99B26',
                            color: '#FDE68A',
                          }}
                        >
                          {isPlayingNow ? (
                            <>
                              <Pause className="w-3.5 h-3.5" />
                              <span>Pause</span>
                            </>
                          ) : (
                            <>
                              <Play className="w-3.5 h-3.5" />
                              <span>Play Full Song</span>
                            </>
                          )}
                        </button>

                        {track.youtubeMusicUrl && (
                          <a
                            href={track.youtubeMusicUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="min-h-[40px] px-2.5 rounded-xl text-[11px] font-semibold border inline-flex items-center gap-1"
                            style={{
                              borderColor: 'var(--border-subtle)',
                              color: 'var(--text-primary)',
                            }}
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            <span>YT Music</span>
                          </a>
                        )}

                        <button
                          type="button"
                          onClick={() => player?.toggleFavoriteTrack(track)}
                          aria-label={fav ? 'Remove from Favorites' : 'Save to Favorites'}
                          className="min-h-[40px] min-w-[40px] rounded-xl border inline-flex items-center justify-center"
                          style={{borderColor: 'var(--border-subtle)'}}
                        >
                          <Heart
                            className={`w-4 h-4 ${fav ? 'fill-amber-400 text-amber-400' : ''}`}
                            style={fav ? undefined : {color: 'var(--text-muted)'}}
                          />
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      ) : activeTab === 'radio' ? (
        <div className="space-y-3">
          {stations.length === 0 ? (
            <div className="bb-card rounded-2xl p-8 text-center text-sm" style={{color: 'var(--text-muted)'}}>
              No live stations found. Try searching Ethiopia, Addis, Jazz, Lo-Fi, or Piano.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {stations.map((station) => {
                const isActive =
                  player?.activeItem?.kind === 'radio' &&
                  player.activeItem.station.id === station.id;
                const isPlayingNow = isActive && player?.isPlaying;
                const fav = player?.isFavorite('radio', station.id) ?? false;
                return (
                  <article
                    key={station.id}
                    className="bb-card rounded-2xl p-3 border flex items-center gap-3 transition"
                    style={{
                      borderColor: isActive ? '#10B981' : 'var(--border-subtle)',
                    }}
                  >
                    <div
                      className="w-14 h-14 rounded-xl shrink-0 overflow-hidden flex items-center justify-center border"
                      style={{
                        backgroundColor: '#0B2545',
                        borderColor: 'rgba(16, 185, 129, 0.4)',
                      }}
                    >
                      {station.faviconUrl ? (
                        <img
                          src={station.faviconUrl}
                          alt=""
                          className="w-full h-full object-cover"
                          loading="lazy"
                          referrerPolicy="no-referrer"
                        />
                      ) : (
                        <Radio className={`w-6 h-6 text-emerald-300 ${isPlayingNow ? 'animate-pulse' : ''}`} />
                      )}
                    </div>

                    <div className="min-w-0 flex-1 space-y-1">
                      <h3 className="text-sm font-bold truncate" style={{color: 'var(--text-primary)'}}>
                        {station.name}
                      </h3>
                      <p className="text-xs truncate" style={{color: 'var(--text-muted)'}}>
                        {[station.country, station.language, station.bitrate ? `${station.bitrate}kbps` : station.codec]
                          .filter(Boolean)
                          .join(' • ')}
                      </p>
                      {station.tags && (
                        <p className="text-[11px] truncate" style={{color: 'var(--text-muted)'}}>
                          {station.tags}
                        </p>
                      )}

                      <div className="pt-1 flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            isPlayingNow ? player?.togglePlayPause() : player?.playRadio(station)
                          }
                          className="min-h-[40px] px-3 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 border"
                          style={{
                            backgroundColor: isPlayingNow ? '#064E3B' : '#0B2545',
                            borderColor: isPlayingNow ? '#10B981' : '#D99B26',
                            color: isPlayingNow ? '#A7F3D0' : '#FDE68A',
                          }}
                        >
                          {isPlayingNow ? (
                            <>
                              <Pause className="w-3.5 h-3.5" />
                              <span>Pause Live</span>
                            </>
                          ) : (
                            <>
                              <Play className="w-3.5 h-3.5" />
                              <span>Listen Live</span>
                            </>
                          )}
                        </button>

                        <a
                          href={station.streamUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[40px] px-2.5 rounded-xl text-[11px] font-semibold border inline-flex items-center gap-1"
                          style={{
                            borderColor: 'var(--border-subtle)',
                            color: 'var(--text-primary)',
                          }}
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>Open Stream</span>
                        </a>

                        <button
                          type="button"
                          onClick={() => player?.toggleFavoriteRadio(station)}
                          aria-label={fav ? 'Remove from Favorites' : 'Save to Favorites'}
                          className="min-h-[40px] min-w-[40px] rounded-xl border inline-flex items-center justify-center"
                          style={{borderColor: 'var(--border-subtle)'}}
                        >
                          <Heart
                            className={`w-4 h-4 ${fav ? 'fill-amber-400 text-amber-400' : ''}`}
                            style={fav ? undefined : {color: 'var(--text-muted)'}}
                          />
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {favorites.length === 0 ? (
            <div className="bb-card rounded-2xl p-8 text-center text-sm" style={{color: 'var(--text-muted)'}}>
              No favorites saved yet. Tap the heart icon on any full song or radio station to keep it here.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {favorites.map((item) => {
                if (item.kind === 'track' && item.track) {
                  const tr = item.track;
                  return (
                    <article
                      key={item.key}
                      className="bb-card rounded-2xl p-3 border flex items-center gap-3"
                      style={{borderColor: 'var(--border-subtle)'}}
                    >
                      <div className="w-12 h-12 rounded-xl bg-[#0B2545] flex items-center justify-center shrink-0 overflow-hidden">
                        {tr.artworkUrl ? (
                          <img src={tr.artworkUrl} alt="" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                        ) : (
                          <Music2 className="w-5 h-5 text-amber-300" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-bold truncate" style={{color: 'var(--text-primary)'}}>
                          {tr.title}
                        </p>
                        <p className="text-xs truncate" style={{color: 'var(--text-muted)'}}>
                          {tr.artist} · {tr.durationLabel}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => player?.playTrack(tr)}
                        className="min-h-[40px] px-3 rounded-xl text-xs font-bold border bg-[#0B2545] border-[#D99B26] text-amber-200 inline-flex items-center gap-1"
                      >
                        <Play className="w-3.5 h-3.5" />
                        <span>Play</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => player?.toggleFavoriteTrack(tr)}
                        aria-label="Remove favorite"
                        className="min-h-[40px] min-w-[40px] rounded-xl border inline-flex items-center justify-center"
                        style={{borderColor: 'var(--border-subtle)'}}
                      >
                        <Trash2 className="w-4 h-4 text-rose-400" />
                      </button>
                    </article>
                  );
                }
                if (item.kind === 'radio' && item.station) {
                  const st = item.station;
                  return (
                    <article
                      key={item.key}
                      className="bb-card rounded-2xl p-3 border flex items-center gap-3"
                      style={{borderColor: 'var(--border-subtle)'}}
                    >
                      <div className="w-12 h-12 rounded-xl bg-[#0B2545] flex items-center justify-center shrink-0">
                        <Radio className="w-5 h-5 text-emerald-300" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-bold truncate" style={{color: 'var(--text-primary)'}}>
                          {st.name}
                        </p>
                        <p className="text-xs truncate" style={{color: 'var(--text-muted)'}}>
                          {st.country} · Live 24/7
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => player?.playRadio(st)}
                        className="min-h-[40px] px-3 rounded-xl text-xs font-bold border bg-[#064E3B] border-emerald-400 text-emerald-100 inline-flex items-center gap-1"
                      >
                        <Play className="w-3.5 h-3.5" />
                        <span>Live</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => player?.toggleFavoriteRadio(st)}
                        aria-label="Remove favorite"
                        className="min-h-[40px] min-w-[40px] rounded-xl border inline-flex items-center justify-center"
                        style={{borderColor: 'var(--border-subtle)'}}
                      >
                        <Trash2 className="w-4 h-4 text-rose-400" />
                      </button>
                    </article>
                  );
                }
                return null;
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
