/**
 * Native Android APK (Capacitor) & Standalone Downloaded HTML bridge for NEXUS #1.
 * Keeps all offline audio, video, MKV/WASM, PDF, and file manager features working locally,
 * and routes /api/* requests to the configured or live/published NEXUS #1 backend server.
 */

const SERVER_URL_KEY = 'nexus_server_url_v1';
const DEFAULT_PUBLIC_SERVER_URL = 'https://ais-pre-fk3ltiu2rsvzjmxfucyyis-771219631866.us-west2.run.app';

interface CapacitorLike {
  isNativePlatform?: () => boolean;
}

export interface ServerProbeDiagnostic {
  ok: boolean;
  url: string;
  reason: 'connected' | 'offline' | 'not-published' | 'auth-required' | 'no-server' | 'unreachable';
  detail: string;
}

const origWindowFetch: typeof window.fetch | null =
  typeof window !== 'undefined' && typeof window.fetch === 'function'
    ? window.fetch.bind(window)
    : null;

let activeResolvedServerUrl = '';
let lastProbeDiagnostic: ServerProbeDiagnostic | null = null;
let inflightProbe: Promise<ServerProbeDiagnostic> | null = null;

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

export function isStandaloneHtml(): boolean {
  if (typeof window === 'undefined' || isNativeApk()) return false;
  try {
    const proto = window.location.protocol;
    if (proto === 'file:' || proto === 'content:' || proto === 'blob:' || proto === 'data:') {
      return true;
    }
    if (window.location.origin === 'null' || !window.location.hostname) {
      return true;
    }
  } catch {
    // ignore
  }
  return false;
}

export function isExternalAppContext(): boolean {
  return isNativeApk() || isStandaloneHtml();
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

export function getSavedUserServerUrl(): string {
  if (typeof window === 'undefined') return '';
  try {
    return normalizeServerUrl(localStorage.getItem(SERVER_URL_KEY) || '');
  } catch {
    return '';
  }
}

export function getServerCandidates(): string[] {
  if (typeof window === 'undefined') return [];
  const out: string[] = [];
  const add = (raw: unknown) => {
    const norm = normalizeServerUrl(String(raw || ''));
    if (!norm) return;
    if (!out.includes(norm)) out.push(norm);
    if (norm.startsWith('https://ais-dev-')) {
      const pre = norm.replace('https://ais-dev-', 'https://ais-pre-');
      if (!out.includes(pre)) out.push(pre);
    }
  };

  add(getSavedUserServerUrl());
  add(activeResolvedServerUrl);

  try {
    const w = window as unknown as {
      __NEXUS_SERVER_URL__?: string;
      __NEXUS_SERVER_CANDIDATES__?: string[];
    };
    if (Array.isArray(w.__NEXUS_SERVER_CANDIDATES__)) {
      for (const c of w.__NEXUS_SERVER_CANDIDATES__) add(c);
    }
    add(w.__NEXUS_SERVER_URL__);
  } catch {
    // ignore
  }

  add(DEFAULT_PUBLIC_SERVER_URL);

  // If user didn't explicitly save a dev URL, test public URLs (ais-pre / custom) before ais-dev
  const explicitSaved = getSavedUserServerUrl();
  const nonDev = out.filter((u) => u === explicitSaved || !u.includes('://ais-dev-'));
  const devOnly = out.filter((u) => u !== explicitSaved && u.includes('://ais-dev-'));
  return [...nonDev, ...devOnly];
}

export function getConfiguredServerUrl(): string {
  if (typeof window === 'undefined') return '';
  return getSavedUserServerUrl() || activeResolvedServerUrl || getServerCandidates()[0] || '';
}

export function setConfiguredServerUrl(raw: string): string {
  const normalized = normalizeServerUrl(raw);
  activeResolvedServerUrl = normalized;
  lastProbeDiagnostic = null;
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

export function getLastServerProbeDiagnostic(): ServerProbeDiagnostic | null {
  return lastProbeDiagnostic;
}

export async function probeWorkingServerUrl(forceReprobe = false): Promise<ServerProbeDiagnostic> {
  if (!isExternalAppContext()) {
    const ownOrigin = typeof window !== 'undefined' ? window.location.origin : '';
    const diag: ServerProbeDiagnostic = {
      ok: true,
      url: ownOrigin,
      reason: 'connected',
      detail: 'Connected to active NEXUS #1 server.',
    };
    lastProbeDiagnostic = diag;
    return diag;
  }

  if (!forceReprobe && activeResolvedServerUrl && lastProbeDiagnostic?.ok) {
    return lastProbeDiagnostic;
  }

  if (inflightProbe) return inflightProbe;

  inflightProbe = (async (): Promise<ServerProbeDiagnostic> => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      const diag: ServerProbeDiagnostic = {
        ok: false,
        url: '',
        reason: 'offline',
        detail:
          'This device is offline. Gemini AI requires an internet connection and a live NEXUS #1 backend server. All local music, video, MKV, PDF, and file tools still work offline.',
      };
      lastProbeDiagnostic = diag;
      return diag;
    }

    const candidates = getServerCandidates();
    if (candidates.length === 0 || !origWindowFetch) {
      const diag: ServerProbeDiagnostic = {
        ok: false,
        url: '',
        reason: 'no-server',
        detail:
          'No live NEXUS #1 backend URL is configured. Enter a live server URL in Server Connection above.',
      };
      lastProbeDiagnostic = diag;
      return diag;
    }

    let saw404Public = false;
    let sawAuthOrHtml = false;
    let lastErrText = '';

    for (const base of candidates) {
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = setTimeout(() => ctrl?.abort(), 4500);
      try {
        const res = await origWindowFetch(`${base}/api/ai/status`, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          cache: 'no-store',
          signal: ctrl?.signal,
        });
        const ct = (res.headers.get('content-type') || '').toLowerCase();
        if (res.ok && ct.includes('application/json')) {
          const data = (await res.json().catch(() => null)) as { configured?: unknown } | null;
          if (data && typeof data.configured === 'boolean') {
            activeResolvedServerUrl = base;
            const diag: ServerProbeDiagnostic = {
              ok: true,
              url: base,
              reason: 'connected',
              detail: `Connected to ${base}`,
            };
            lastProbeDiagnostic = diag;
            return diag;
          }
        }
        if (res.status === 404 && !base.includes('://ais-dev-')) {
          saw404Public = true;
        } else if (res.status === 401 || res.status === 403 || ct.includes('text/html')) {
          sawAuthOrHtml = true;
        } else {
          lastErrText = `HTTP ${res.status}`;
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err || '');
        if (/failed to fetch|cors|network|load failed/i.test(msg)) {
          if (base.includes('://ais-dev-')) sawAuthOrHtml = true;
        }
        lastErrText = msg;
      } finally {
        clearTimeout(timer);
      }
    }

    activeResolvedServerUrl = '';
    let diag: ServerProbeDiagnostic;
    if (saw404Public) {
      diag = {
        ok: false,
        url: '',
        reason: 'not-published',
        detail:
          'Cannot reach NEXUS AI from the downloaded app because the backend is not published to a public URL yet. Publish the app in AI Studio (so the public server goes live), or enter a running NEXUS #1 server URL in Server Connection above.',
      };
    } else if (sawAuthOrHtml) {
      diag = {
        ok: false,
        url: '',
        reason: 'auth-required',
        detail:
          'The preview server requires an active AI Studio browser sign-in and cannot be reached directly from downloaded HTML or the APK. Publish the app in AI Studio for a public backend URL, or enter a public NEXUS #1 server URL above.',
      };
    } else {
      diag = {
        ok: false,
        url: '',
        reason: 'unreachable',
        detail: `Unable to connect to a live NEXUS #1 AI backend${lastErrText ? ` (${lastErrText})` : ''}. Check your internet connection or enter a running server URL above.`,
      };
    }
    lastProbeDiagnostic = diag;
    return diag;
  })();

  try {
    return await inflightProbe;
  } finally {
    inflightProbe = null;
  }
}

export function resolveApiUrl(urlOrPath: string): string {
  if (!urlOrPath || !urlOrPath.startsWith('/api/')) return urlOrPath;
  if (!isExternalAppContext()) return urlOrPath;
  const base = getConfiguredServerUrl();
  return base ? `${base}${urlOrPath}` : urlOrPath;
}

let fetchBridgeInstalled = false;

export function installApkFetchBridge(): void {
  if (fetchBridgeInstalled || typeof window === 'undefined') return;
  if (!isExternalAppContext() || !origWindowFetch) return;
  fetchBridgeInstalled = true;

  window.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (typeof input === 'string' && input.startsWith('/api/')) {
      let base = activeResolvedServerUrl || getSavedUserServerUrl();
      if (!base) {
        const probe = await probeWorkingServerUrl();
        if (probe.ok && probe.url) {
          base = probe.url;
        }
      }
      if (!base) {
        const diag = lastProbeDiagnostic || {
          reason: 'unreachable',
          detail:
            'No live NEXUS #1 backend server is reachable from this downloaded/offline build.',
        };
        return new Response(
          JSON.stringify({
            error: diag.detail,
            code: diag.reason,
          }),
          {
            status: 503,
            headers: { 'Content-Type': 'application/json' },
          },
        );
      }
      return origWindowFetch(`${base}${input}`, init);
    }
    return origWindowFetch(input, init);
  }) as typeof window.fetch;
}
