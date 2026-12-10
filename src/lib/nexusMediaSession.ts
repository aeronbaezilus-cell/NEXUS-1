export interface MediaSessionSyncMeta {
  title: string;
  artist?: string;
  album?: string;
  artworkUrl?: string;
  duration?: number;
  currentTime?: number;
  paused?: boolean;
  playbackRate?: number;
  isFavorite?: boolean;
  isVideo?: boolean;
  onPlay?: () => void;
  onPause?: () => void;
  onPrevious?: () => void;
  onNext?: () => void;
  onFavorite?: () => void;
  onStop?: () => void;
  onSeek?: (time: number) => void;
}

interface MediaNotificationPluginLike {
  updateMedia?: (opts: Record<string, unknown>) => Promise<void>;
  updatePosition?: (opts: Record<string, unknown>) => Promise<void>;
  clearMedia?: () => Promise<void>;
  addListener?: (
    event: string,
    cb: (ev: { action?: string; positionMs?: number }) => void,
  ) => Promise<{ remove?: () => void }> | { remove?: () => void };
}

let cachedCoverDataUrl: string | null = null;
let coverLoadPromise: Promise<string | null> | null = null;

export function getNativeMediaPlugin(): MediaNotificationPluginLike | null {
  if (typeof window === 'undefined') return null;
  const cap = (window as unknown as {
    Capacitor?: {
      isNativePlatform?: () => boolean;
      Plugins?: { MediaNotification?: MediaNotificationPluginLike };
    };
  }).Capacitor;
  if (!cap?.Plugins?.MediaNotification) return null;
  if (typeof cap.isNativePlatform === 'function' && !cap.isNativePlatform()) return null;
  return cap.Plugins.MediaNotification;
}

export async function getDefaultBatmanCoverDataUrl(): Promise<string | null> {
  if (cachedCoverDataUrl) return cachedCoverDataUrl;
  if (typeof document === 'undefined') return null;
  if (coverLoadPromise) return coverLoadPromise;

  coverLoadPromise = (async () => {
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.crossOrigin = 'anonymous';
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Cover load failed'));
        el.src = './batman-cover.jpg';
      });
      const size = 512;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      const scale = Math.max(size / (img.naturalWidth || size), size / (img.naturalHeight || size));
      const drawW = (img.naturalWidth || size) * scale;
      const drawH = (img.naturalHeight || size) * scale;
      ctx.fillStyle = '#09090b';
      ctx.fillRect(0, 0, size, size);
      ctx.drawImage(img, (size - drawW) / 2, (size - drawH) / 2, drawW, drawH);
      cachedCoverDataUrl = canvas.toDataURL('image/jpeg', 0.9);
      return cachedCoverDataUrl;
    } catch {
      return null;
    } finally {
      coverLoadPromise = null;
    }
  })();

  return coverLoadPromise;
}

export function preloadDefaultBatmanCover(): void {
  void getDefaultBatmanCoverDataUrl();
}

export function setupMediaSessionSync(meta: MediaSessionSyncMeta) {
  const artworkSrc = meta.artworkUrl || cachedCoverDataUrl || './batman-cover.jpg';
  const duration = Number.isFinite(meta.duration) && (meta.duration || 0) > 0 ? meta.duration! : 0;
  const position =
    duration > 0
      ? Math.max(0, Math.min(duration, Number.isFinite(meta.currentTime) ? meta.currentTime! : 0))
      : Math.max(0, Number.isFinite(meta.currentTime) ? meta.currentTime! : 0);
  const rate = meta.playbackRate && meta.playbackRate > 0 ? meta.playbackRate : 1;
  const isPlaying = meta.paused === false;

  if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: meta.title || 'NEXUS #1',
        artist: meta.artist || '<unknown>',
        album: meta.album || 'NEXUS #1',
        artwork: [
          {
            src: artworkSrc,
            sizes: '512x512',
            type: artworkSrc.startsWith('data:image/png') ? 'image/png' : 'image/jpeg',
          },
        ],
      });
      navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';

      if (typeof navigator.mediaSession.setPositionState === 'function' && duration > 0) {
        try {
          navigator.mediaSession.setPositionState({
            duration,
            playbackRate: isPlaying ? rate : 0,
            position,
          });
        } catch {
          // ignore invalid position state
        }
      }

      const bind = (action: MediaSessionAction, handler?: MediaSessionActionHandler) => {
        try {
          navigator.mediaSession.setActionHandler(action, handler || null);
        } catch {
          // unsupported action
        }
      };

      bind('play', meta.onPlay ? () => meta.onPlay?.() : undefined);
      bind('pause', meta.onPause ? () => meta.onPause?.() : undefined);
      bind('previoustrack', meta.onPrevious ? () => meta.onPrevious?.() : undefined);
      bind('nexttrack', meta.onNext ? () => meta.onNext?.() : undefined);
      bind('stop', meta.onStop ? () => meta.onStop?.() : undefined);
      bind(
        'seekto',
        meta.onSeek
          ? (details) => {
              if (typeof details.seekTime === 'number') meta.onSeek?.(details.seekTime);
            }
          : undefined,
      );
      bind(
        'seekbackward',
        meta.onSeek
          ? (details) => {
              const offset = details.seekOffset || 10;
              meta.onSeek?.(Math.max(0, position - offset));
            }
          : undefined,
      );
      bind(
        'seekforward',
        meta.onSeek
          ? (details) => {
              const offset = details.seekOffset || 10;
              meta.onSeek?.(duration > 0 ? Math.min(duration, position + offset) : position + offset);
            }
          : undefined,
      );
    } catch {
      // MediaSession optional
    }
  }

  const native = getNativeMediaPlugin();
  if (native?.updateMedia) {
    const pushNative = (artB64?: string | null) => {
      void native
        .updateMedia?.({
          title: meta.title || 'NEXUS #1',
          artist: meta.artist || '<unknown>',
          album: meta.album || 'NEXUS #1',
          isPlaying,
          isFavorite: Boolean(meta.isFavorite),
          durationMs: Math.round(duration * 1000),
          positionMs: Math.round(position * 1000),
          playbackRate: rate,
          artworkBase64: artB64 || undefined,
          preferHardwareDecoder: true,
          isVideo: Boolean(meta.isVideo),
        })
        .catch(() => {});
    };

    if (artworkSrc.startsWith('data:')) {
      pushNative(artworkSrc);
    } else {
      pushNative(cachedCoverDataUrl);
      if (!cachedCoverDataUrl) {
        void getDefaultBatmanCoverDataUrl().then((b64) => {
          if (b64) pushNative(b64);
        });
      }
    }
  }
}

export function updateMediaSessionPosition(opts: {
  duration?: number;
  currentTime?: number;
  paused?: boolean;
  playbackRate?: number;
}) {
  const duration = Number.isFinite(opts.duration) && (opts.duration || 0) > 0 ? opts.duration! : 0;
  const position =
    duration > 0
      ? Math.max(0, Math.min(duration, Number.isFinite(opts.currentTime) ? opts.currentTime! : 0))
      : Math.max(0, Number.isFinite(opts.currentTime) ? opts.currentTime! : 0);
  const isPlaying = opts.paused === false;
  const rate = opts.playbackRate && opts.playbackRate > 0 ? opts.playbackRate : 1;

  if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
    try {
      navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';
      if (typeof navigator.mediaSession.setPositionState === 'function' && duration > 0) {
        navigator.mediaSession.setPositionState({
          duration,
          playbackRate: isPlaying ? rate : 0,
          position,
        });
      }
    } catch {
      // ignore
    }
  }

  const native = getNativeMediaPlugin();
  if (native?.updatePosition) {
    void native
      .updatePosition({
        isPlaying,
        durationMs: Math.round(duration * 1000),
        positionMs: Math.round(position * 1000),
        playbackRate: rate,
      })
      .catch(() => {});
  }
}

export function clearMediaSession() {
  if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
    try {
      navigator.mediaSession.metadata = null;
      navigator.mediaSession.playbackState = 'none';
    } catch {
      // ignore
    }
  }
  const native = getNativeMediaPlugin();
  if (native?.clearMedia) {
    void native.clearMedia().catch(() => {});
  }
}
