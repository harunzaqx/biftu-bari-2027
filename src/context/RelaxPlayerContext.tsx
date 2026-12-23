import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Heart,
  Music2,
  Pause,
  Play,
  Radio,
  Repeat,
  Timer,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  buildFavoriteKey,
  loadRelaxFavorites,
  sanitizeRelaxUrl,
  sanitizeYoutubeEmbedUrl,
  saveRelaxFavorites,
  type RelaxFavoriteItem,
  type RelaxRadioStation,
  type RelaxTrack,
} from '../services/relaxService';

export type ActiveRelaxItem =
  | {kind: 'track'; track: RelaxTrack}
  | {kind: 'radio'; station: RelaxRadioStation};

export type SleepTimerChoice = 0 | 15 | 30 | 60;
const SLEEP_CHOICES: SleepTimerChoice[] = [0, 15, 30, 60];

interface RelaxPlayerContextValue {
  activeItem: ActiveRelaxItem | null;
  isPlaying: boolean;
  isLooping: boolean;
  isMuted: boolean;
  sleepMinutes: SleepTimerChoice;
  sleepRemainingSec: number;
  dockExpanded: boolean;
  dockVisible: boolean;
  playbackError: string | null;
  favorites: RelaxFavoriteItem[];
  playTrack: (track: RelaxTrack) => void;
  playRadio: (station: RelaxRadioStation) => void;
  togglePlayPause: () => void;
  toggleLoop: () => void;
  toggleMute: () => void;
  cycleSleepTimer: () => void;
  setDockExpanded: (expanded: boolean) => void;
  toggleDockVisible: () => void;
  closePlayer: () => void;
  isFavorite: (kind: 'track' | 'radio', id: string) => boolean;
  toggleFavoriteTrack: (track: RelaxTrack) => void;
  toggleFavoriteRadio: (station: RelaxRadioStation) => void;
}

const RelaxPlayerContext = createContext<RelaxPlayerContextValue | null>(null);

function formatCountdown(seconds: number): string {
  if (seconds <= 0) return '';
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export const RelaxPlayerProvider: React.FC<{children: React.ReactNode}> = ({children}) => {
  const [activeItem, setActiveItem] = useState<ActiveRelaxItem | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isLooping, setIsLooping] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [sleepMinutes, setSleepMinutes] = useState<SleepTimerChoice>(0);
  const [sleepRemainingSec, setSleepRemainingSec] = useState(0);
  const [dockExpanded, setDockExpanded] = useState(false);
  const [dockVisible, setDockVisible] = useState(false);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [favorites, setFavorites] = useState<RelaxFavoriteItem[]>(() => loadRelaxFavorites());
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    saveRelaxFavorites(favorites);
  }, [favorites]);

  // Countdown sleep timer
  useEffect(() => {
    if (sleepMinutes === 0 || !isPlaying || sleepRemainingSec <= 0) return;
    const id = window.setInterval(() => {
      setSleepRemainingSec((prev) => {
        if (prev <= 1) {
          setIsPlaying(false);
          setIsLooping(false);
          setSleepMinutes(0);
          if (audioRef.current) {
            audioRef.current.pause();
          }
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [sleepMinutes, isPlaying, sleepRemainingSec]);

  // Sync HTML5 <audio> element strictly for 24/7 radio streams
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.muted = isMuted;
    audio.loop = isLooping;

    if (!activeItem || activeItem.kind !== 'radio') {
      audio.pause();
      if (audio.src) {
        audio.removeAttribute('src');
        audio.load();
      }
      return;
    }

    const safeStream = sanitizeRelaxUrl(activeItem.station.streamUrl, true);
    if (!safeStream) {
      setPlaybackError('Invalid station stream URL.');
      setIsPlaying(false);
      return;
    }

    if (audio.src !== safeStream) {
      setPlaybackError(null);
      audio.src = safeStream;
      audio.load();
    }

    if (isPlaying) {
      audio.play().catch(() => {
        const isMixed =
          typeof window !== 'undefined' &&
          window.location.protocol === 'https:' &&
          safeStream.startsWith('http://');
        setPlaybackError(
          isMixed
            ? 'Browser blocked this HTTP radio stream on HTTPS. Tap Open Stream below or pick an HTTPS station.'
            : 'Could not start this live stream right now. Try another station or Open Stream.',
        );
        setIsPlaying(false);
      });
    } else {
      audio.pause();
    }
  }, [activeItem, isPlaying, isLooping, isMuted]);

  const playTrack = useCallback((track: RelaxTrack) => {
    setPlaybackError(null);
    setActiveItem({kind: 'track', track});
    setIsPlaying(true);
    setDockVisible(true);
    setDockExpanded(true);
  }, []);

  const playRadio = useCallback((station: RelaxRadioStation) => {
    setPlaybackError(null);
    setActiveItem({kind: 'radio', station});
    setIsPlaying(true);
    setDockVisible(true);
    setDockExpanded(false);
  }, []);

  const togglePlayPause = useCallback(() => {
    if (!activeItem) return;
    setPlaybackError(null);
    setIsPlaying((prev) => !prev);
  }, [activeItem]);

  const toggleLoop = useCallback(() => {
    setIsLooping((prev) => !prev);
  }, []);

  const toggleMute = useCallback(() => {
    setIsMuted((prev) => !prev);
  }, []);

  const cycleSleepTimer = useCallback(() => {
    setSleepMinutes((prev) => {
      const idx = SLEEP_CHOICES.indexOf(prev);
      const next = SLEEP_CHOICES[(idx + 1) % SLEEP_CHOICES.length];
      setSleepRemainingSec(next * 60);
      return next;
    });
  }, []);

  const toggleDockVisible = useCallback(() => {
    setDockVisible((prev) => !prev);
  }, []);

  const closePlayer = useCallback(() => {
    setIsPlaying(false);
    setActiveItem(null);
    setDockVisible(false);
    setDockExpanded(false);
    setPlaybackError(null);
    setSleepMinutes(0);
    setSleepRemainingSec(0);
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.removeAttribute('src');
      audioRef.current.load();
    }
  }, []);

  const isFavorite = useCallback(
    (kind: 'track' | 'radio', id: string) => {
      const key = buildFavoriteKey(kind, id);
      return favorites.some((f) => f.key === key);
    },
    [favorites],
  );

  const toggleFavoriteTrack = useCallback((track: RelaxTrack) => {
    const key = buildFavoriteKey('track', track.id);
    setFavorites((prev) => {
      if (prev.some((f) => f.key === key)) {
        return prev.filter((f) => f.key !== key);
      }
      const nextItem: RelaxFavoriteItem = {
        key,
        kind: 'track',
        savedAt: new Date().toISOString(),
        track,
      };
      return [nextItem, ...prev].slice(0, 80);
    });
  }, []);

  const toggleFavoriteRadio = useCallback((station: RelaxRadioStation) => {
    const key = buildFavoriteKey('radio', station.id);
    setFavorites((prev) => {
      if (prev.some((f) => f.key === key)) {
        return prev.filter((f) => f.key !== key);
      }
      const nextItem: RelaxFavoriteItem = {
        key,
        kind: 'radio',
        savedAt: new Date().toISOString(),
        station,
      };
      return [nextItem, ...prev].slice(0, 80);
    });
  }, []);

  const value = useMemo<RelaxPlayerContextValue>(
    () => ({
      activeItem,
      isPlaying,
      isLooping,
      isMuted,
      sleepMinutes,
      sleepRemainingSec,
      dockExpanded,
      dockVisible,
      playbackError,
      favorites,
      playTrack,
      playRadio,
      togglePlayPause,
      toggleLoop,
      toggleMute,
      cycleSleepTimer,
      setDockExpanded,
      toggleDockVisible,
      closePlayer,
      isFavorite,
      toggleFavoriteTrack,
      toggleFavoriteRadio,
    }),
    [
      activeItem,
      isPlaying,
      isLooping,
      isMuted,
      sleepMinutes,
      sleepRemainingSec,
      dockExpanded,
      dockVisible,
      playbackError,
      favorites,
      playTrack,
      playRadio,
      togglePlayPause,
      toggleLoop,
      toggleMute,
      cycleSleepTimer,
      toggleDockVisible,
      closePlayer,
      isFavorite,
      toggleFavoriteTrack,
      toggleFavoriteRadio,
    ],
  );

  return (
    <RelaxPlayerContext.Provider value={value}>
      {children}
      {/* Persistent background audio element for 24/7 World Radio streams */}
      <audio
        ref={audioRef}
        preload="none"
        className="hidden"
        onError={() => {
          if (activeItem?.kind === 'radio' && isPlaying) {
            setPlaybackError('Live stream disconnected or unavailable. Try Open Stream or another station.');
            setIsPlaying(false);
          }
        }}
      />
    </RelaxPlayerContext.Provider>
  );
};

export function useRelaxPlayer(): RelaxPlayerContextValue | null {
  return useContext(RelaxPlayerContext);
}

export const RelaxPlayerDock: React.FC = () => {
  const player = useRelaxPlayer();
  if (!player || !player.activeItem || !player.dockVisible) return null;

  const {
    activeItem,
    isPlaying,
    isLooping,
    isMuted,
    sleepMinutes,
    sleepRemainingSec,
    dockExpanded,
    playbackError,
    togglePlayPause,
    toggleLoop,
    toggleMute,
    cycleSleepTimer,
    setDockExpanded,
    closePlayer,
    isFavorite,
    toggleFavoriteTrack,
    toggleFavoriteRadio,
  } = player;

  const isTrack = activeItem.kind === 'track';
  const title = isTrack ? activeItem.track.title : activeItem.station.name;
  const subtitle = isTrack
    ? `${activeItem.track.artist}${activeItem.track.durationLabel ? ` • ${activeItem.track.durationLabel}` : ''}`
    : `${activeItem.station.country}${activeItem.station.bitrate ? ` • ${activeItem.station.bitrate}kbps` : ' • Live 24/7'}`;
  const fav = isFavorite(activeItem.kind, isTrack ? activeItem.track.id : activeItem.station.id);

  const safeExternalUrl = isTrack
    ? sanitizeRelaxUrl(activeItem.track.youtubeMusicUrl, false)
    : sanitizeRelaxUrl(activeItem.station.streamUrl, true);

  let safeEmbedUrl = '';
  if (isTrack && isPlaying) {
    const baseEmbed = sanitizeYoutubeEmbedUrl(activeItem.track.youtubeEmbedUrl);
    if (baseEmbed) {
      try {
        const u = new URL(baseEmbed);
        u.searchParams.set('autoplay', '1');
        u.searchParams.set('rel', '0');
        u.searchParams.set('modestbranding', '1');
        if (isLooping && activeItem.track.youtubeVideoId) {
          u.searchParams.set('loop', '1');
          u.searchParams.set('playlist', activeItem.track.youtubeVideoId);
        }
        safeEmbedUrl = u.toString();
      } catch {
        safeEmbedUrl = baseEmbed;
      }
    }
  }

  return (
    <div
      className="no-print fixed bottom-3 left-2 right-2 sm:left-auto sm:right-4 sm:w-[400px] z-50 rounded-2xl border overflow-hidden shadow-2xl"
      style={{
        backgroundColor: '#0B2545',
        borderColor: 'rgba(217, 155, 38, 0.72)',
        color: '#F8FAFC',
      }}
      role="region"
      aria-label="Private Relax Audio Player"
    >
      {/* Expanded full-length privacy-enhanced YouTube embed */}
      {isTrack && isPlaying && safeEmbedUrl && (
        <div
          className={
            dockExpanded
              ? 'w-full aspect-video bg-black border-b'
              : 'w-full h-16 bg-black border-b'
          }
          style={{borderColor: 'rgba(217, 155, 38, 0.35)'}}
        >
          <iframe
            key={`${activeItem.track.id}:${isLooping ? 'loop' : 'once'}`}
            src={safeEmbedUrl}
            title={`Full-length player: ${title}`}
            className="w-full h-full border-0"
            allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
          />
        </div>
      )}

      {playbackError && (
        <div
          className="px-3 py-2 text-[11px] leading-snug border-b flex items-center justify-between gap-2"
          style={{
            backgroundColor: 'rgba(185, 28, 28, 0.25)',
            borderColor: 'rgba(248, 113, 113, 0.4)',
            color: '#FECACA',
          }}
        >
          <span className="min-w-0">{playbackError}</span>
          {safeExternalUrl && (
            <a
              href={safeExternalUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="shrink-0 underline font-semibold text-amber-200 whitespace-nowrap"
            >
              Open Stream
            </a>
          )}
        </div>
      )}

      {/* Compact Control Strip (320px–430px mobile-safe) */}
      <div className="p-2.5 flex items-center gap-2">
        <div
          className="w-10 h-10 rounded-xl shrink-0 flex items-center justify-center border overflow-hidden"
          style={{
            backgroundColor: 'rgba(217, 155, 38, 0.14)',
            borderColor: 'rgba(217, 155, 38, 0.45)',
          }}
        >
          {isTrack && activeItem.track.artworkUrl ? (
            <img
              src={activeItem.track.artworkUrl}
              alt=""
              className="w-full h-full object-cover"
              referrerPolicy="no-referrer"
            />
          ) : isTrack ? (
            <Music2 className="w-5 h-5 text-amber-300" />
          ) : (
            <Radio className={`w-5 h-5 text-emerald-300 ${isPlaying ? 'animate-pulse' : ''}`} />
          )}
        </div>

        <div className="min-w-0 flex-1">
          <p className="text-xs font-bold truncate text-white">{title}</p>
          <p className="text-[11px] truncate text-slate-300">{subtitle}</p>
        </div>

        <button
          type="button"
          onClick={togglePlayPause}
          aria-label={isPlaying ? 'Pause' : 'Play'}
          className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center border shrink-0 transition"
          style={{
            backgroundColor: '#D99B26',
            borderColor: '#FDE68A',
            color: '#0B2545',
          }}
        >
          {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
        </button>

        {isTrack && (
          <button
            type="button"
            onClick={() => setDockExpanded(!dockExpanded)}
            aria-label={dockExpanded ? 'Collapse player' : 'Expand player'}
            className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center border border-white/15 hover:bg-white/10 shrink-0"
          >
            {dockExpanded ? (
              <ChevronDown className="w-4 h-4 text-amber-200" />
            ) : (
              <ChevronUp className="w-4 h-4 text-amber-200" />
            )}
          </button>
        )}

        <button
          type="button"
          onClick={closePlayer}
          aria-label="Close player"
          className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center border border-white/15 hover:bg-white/10 shrink-0"
        >
          <X className="w-4 h-4 text-slate-200" />
        </button>
      </div>

      {/* Secondary Utility Bar */}
      <div
        className="px-2.5 pb-2 pt-1 border-t flex items-center justify-between gap-1 text-[11px]"
        style={{borderColor: 'rgba(255,255,255,0.1)'}}
      >
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={toggleLoop}
            className="min-h-[36px] px-2.5 rounded-lg inline-flex items-center gap-1 border transition"
            style={{
              backgroundColor: isLooping ? 'rgba(217, 155, 38, 0.25)' : 'transparent',
              borderColor: isLooping ? '#D99B26' : 'rgba(255,255,255,0.14)',
              color: isLooping ? '#FDE68A' : '#CBD5E1',
            }}
            title="Toggle loop"
          >
            <Repeat className="w-3.5 h-3.5" />
            <span>{isLooping ? 'Loop' : 'Once'}</span>
          </button>

          <button
            type="button"
            onClick={cycleSleepTimer}
            className="min-h-[36px] px-2.5 rounded-lg inline-flex items-center gap-1 border transition"
            style={{
              backgroundColor: sleepMinutes > 0 ? 'rgba(16, 185, 129, 0.2)' : 'transparent',
              borderColor: sleepMinutes > 0 ? '#10B981' : 'rgba(255,255,255,0.14)',
              color: sleepMinutes > 0 ? '#A7F3D0' : '#CBD5E1',
            }}
            title="Cycle sleep timer"
          >
            <Timer className="w-3.5 h-3.5" />
            <span>{sleepMinutes > 0 ? formatCountdown(sleepRemainingSec) : 'Timer'}</span>
          </button>

          {!isTrack && (
            <button
              type="button"
              onClick={toggleMute}
              aria-label={isMuted ? 'Unmute' : 'Mute'}
              className="min-h-[36px] px-2 rounded-lg inline-flex items-center border border-white/15 text-slate-200 hover:bg-white/10"
            >
              {isMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
            </button>
          )}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() =>
              isTrack
                ? toggleFavoriteTrack(activeItem.track)
                : toggleFavoriteRadio(activeItem.station)
            }
            aria-label={fav ? 'Remove from Favorites' : 'Save to Favorites'}
            className="min-h-[36px] px-2 rounded-lg inline-flex items-center gap-1 border border-white/15 hover:bg-white/10"
          >
            <Heart
              className={`w-3.5 h-3.5 ${fav ? 'fill-amber-400 text-amber-400' : 'text-slate-300'}`}
            />
          </button>

          {safeExternalUrl && (
            <a
              href={safeExternalUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[36px] px-2.5 rounded-lg inline-flex items-center gap-1 border border-amber-400/40 text-amber-200 hover:bg-amber-500/15"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span className="hidden xs:inline">{isTrack ? 'YT Music' : 'Stream'}</span>
            </a>
          )}
        </div>
      </div>
    </div>
  );
};
