/**
 * Native Android APK / Capacitor bridge for NEXUS #1.
 * Keeps all offline audio, video, MKV/WASM, PDF, and file manager features working inside the APK,
 * and optionally routes /api/* calls to a user-configured live server URL when running inside Capacitor.
 */

const SERVER_URL_KEY = 'nexus_server_url_v1';

interface CapacitorLike {
  isNativePlatform?: () => boolean;
}

export function isNativeApk(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const cap = (window as unknown as { Capacitor?: CapacitorLike }).Capacitor;
    if (cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform()) {
      return true;
    }
    if (window.location.protocol === 'capacitor:') {
      return true;
    }
  } catch {
    // ignore
  }
  return false;
}

export function normalizeServerUrl(raw: string): string {
  const trimmed = String(raw || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return '';
    }
    return parsed.origin;
  } catch {
    return '';
  }
}

export function getConfiguredServerUrl(): string {
  if (typeof window === 'undefined') return '';
  try {
    const stored = normalizeServerUrl(localStorage.getItem(SERVER_URL_KEY) || '');
    if (stored) return stored;
    const injected = normalizeServerUrl(
      String((window as unknown as { __NEXUS_SERVER_URL__?: string }).__NEXUS_SERVER_URL__ || ''),
    );
    return injected;
  } catch {
    return '';
  }
}

export function setConfiguredServerUrl(raw: string): string {
  const normalized = normalizeServerUrl(raw);
  try {
    if (normalized) {
      localStorage.setItem(SERVER_URL_KEY, normalized);
    } else {
      localStorage.removeItem(SERVER_URL_KEY);
    }
  } catch {
    // ignore
  }
  return normalized;
}

export function resolveApiUrl(urlOrPath: string): string {
  if (!urlOrPath || !urlOrPath.startsWith('/api/')) return urlOrPath;
  if (!isNativeApk()) return urlOrPath;
  const base = getConfiguredServerUrl();
  return base ? `${base}${urlOrPath}` : urlOrPath;
}

let fetchBridgeInstalled = false;

export function installApkFetchBridge(): void {
  if (fetchBridgeInstalled || typeof window === 'undefined') return;
  if (!isNativeApk()) return;
  fetchBridgeInstalled = true;

  const origFetch = window.fetch.bind(window);
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (typeof input === 'string' && input.startsWith('/api/')) {
      return origFetch(resolveApiUrl(input), init);
    }
    return origFetch(input, init);
  }) as typeof window.fetch;
}
