export function setupMediaSessionSync(meta: {
  title: string;
  artist?: string;
  album?: string;
  artworkUrl?: string;
  duration?: number;
  currentTime?: number;
  paused?: boolean;
  onPlay?: () => void;
  onPause?: () => void;
  onSeek?: (time: number) => void;
}) {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;

  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: meta.title || 'NEXUS #1 Media',
      artist: meta.artist || 'NEXUS #1',
      album: meta.album || 'Library Stream',
      artwork: [
        { src: '/batman-cover.jpg', sizes: '512x512', type: 'image/jpeg' },
        { src: '/batman-cover.jpg', sizes: '192x192', type: 'image/jpeg' },
      ],
    });

    if (meta.onPlay) {
      navigator.mediaSession.setActionHandler('play', () => meta.onPlay?.());
    }
    if (meta.onPause) {
      navigator.mediaSession.setActionHandler('pause', () => meta.onPause?.());
    }
    if (meta.onSeek) {
      navigator.mediaSession.setActionHandler('seekto', (details) => {
        if (details.seekTime != null) {
          meta.onSeek?.(details.seekTime);
        }
      });
    }
  } catch {
    // MediaSession optional
  }
}

export function clearMediaSession() {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
  try {
    navigator.mediaSession.playbackState = 'none';
  } catch {
    // ignore
  }
}
