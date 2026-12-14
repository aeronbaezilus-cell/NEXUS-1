type SleepHandler = (reason: string) => void;

const sleepHandlers = new Set<SleepHandler>();
let initialized = false;

export function registerSystemSleepHandler(handler: SleepHandler): () => void {
  sleepHandlers.add(handler);
  return () => {
    sleepHandlers.delete(handler);
  };
}

export function triggerSystemSleepTurnOff(_reason = 'system-sleep'): void {
  // Background audio must keep playing continuously when the screen turns off.
}

export function initInactivitySleep(): void {
  if (initialized || typeof window === 'undefined' || typeof document === 'undefined') return;
  initialized = true;

  (window as unknown as Record<string, unknown>).__NEXUS_SYSTEM_SLEEP__ = () => {
    // Intentionally keep audio playing when screen locks or turns off.
  };

  // Prevent any Web Screen Wake Lock from holding the phone display lit past OS timeout
  // while audio playback continues in the background via native CPU wake lock.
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
}
