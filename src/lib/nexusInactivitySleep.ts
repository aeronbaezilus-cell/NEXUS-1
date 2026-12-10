type SleepHandler = (reason: string) => void;

const sleepHandlers = new Set<SleepHandler>();
let initialized = false;
let lastUserActivityAt = typeof Date !== 'undefined' ? Date.now() : 0;
let lastNativePingAt = 0;

function isNativePlatform(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const cap = (window as unknown as {
      Capacitor?: { isNativePlatform?: () => boolean };
    }).Capacitor;
    if (cap?.isNativePlatform) return Boolean(cap.isNativePlatform());
  } catch {
    // ignore
  }
  const proto = window.location.protocol;
  return proto === 'capacitor:' || proto === 'file:' || proto === 'content:';
}

function pingNativeActivity() {
  const now = Date.now();
  if (now - lastNativePingAt < 1500) return;
  lastNativePingAt = now;
  try {
    const cap = (window as unknown as {
      Capacitor?: {
        Plugins?: { MediaNotification?: { noteUserInteraction?: () => Promise<void> } };
      };
    }).Capacitor;
    void cap?.Plugins?.MediaNotification?.noteUserInteraction?.()?.catch(() => {});
  } catch {
    // ignore
  }
}

export function registerSystemSleepHandler(handler: SleepHandler): () => void {
  sleepHandlers.add(handler);
  return () => {
    sleepHandlers.delete(handler);
  };
}

export function triggerSystemSleepTurnOff(reason = 'system-sleep'): void {
  for (const fn of Array.from(sleepHandlers)) {
    try {
      fn(reason);
    } catch {
      // keep executing remaining sleep handlers
    }
  }

  if (typeof document !== 'undefined') {
    try {
      const mediaEls = document.querySelectorAll('audio, video');
      mediaEls.forEach((node) => {
        const media = node as HTMLMediaElement;
        if (!media.paused) {
          try {
            media.pause();
          } catch {
            // ignore
          }
        }
      });
    } catch {
      // ignore
    }
  }
}

export function initInactivitySleep(): void {
  if (initialized || typeof window === 'undefined' || typeof document === 'undefined') return;
  initialized = true;
  lastUserActivityAt = Date.now();

  const onUserActivity = () => {
    lastUserActivityAt = Date.now();
    if (isNativePlatform()) {
      pingNativeActivity();
    }
  };

  for (const evt of ['pointerdown', 'touchstart', 'keydown', 'mousedown', 'wheel'] as const) {
    window.addEventListener(evt, onUserActivity, { passive: true, capture: true });
  }

  // Expose direct hook so Android native ACTION_SCREEN_OFF / SCREEN_OFF_TIMEOUT can invoke immediately
  (window as unknown as Record<string, unknown>).__NEXUS_SYSTEM_SLEEP__ = () => {
    triggerSystemSleepTurnOff('native-screen-off');
  };

  // Prevent any Web Screen Wake Lock from holding the phone screen awake past OS timeout
  try {
    const nav = navigator as unknown as {
      wakeLock?: {
        request?: (type?: string) => Promise<{ release?: () => Promise<void> }>;
      };
    };
    if (nav?.wakeLock && typeof nav.wakeLock.request === 'function') {
      nav.wakeLock.request = async () => ({
        release: async () => {},
      });
    }
  } catch {
    // ignore
  }

  // On non-native mobile browsers, detect screen-off following genuine inactivity (>= 15s untouched)
  // while leaving quick tab switches / instant locks untouched.
  document.addEventListener('visibilitychange', () => {
    if (isNativePlatform()) return;
    if (document.visibilityState === 'hidden') {
      const idleMs = Date.now() - lastUserActivityAt;
      if (idleMs >= 15000) {
        triggerSystemSleepTurnOff('browser-idle-hidden');
      }
    } else {
      lastUserActivityAt = Date.now();
    }
  });
}
