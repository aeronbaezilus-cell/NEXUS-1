/**
 * Transparent Monochrome Web Browser & Stream Window for NEXUS #1
 * Supports persistent Brave Browser (Shields enabled) & Google Browser (Chrome profile)
 * with saved sign-in sessions, interactive live viewport, stream extraction, and HTTP/HTTPS URL streaming.
 */

import { resolveApiUrl } from './apkBridge';
import { getBrowserScreencastQuality, isDataSaverActive } from './nexusDataSaver';

export type BrowserProfileId = 'brave' | 'google';

interface DetectedMediaItem {
  url: string;
  kind: 'hls' | 'mp4' | 'video';
  contentType: string;
  title: string;
  pageUrl: string;
  detectedAt: number;
}

interface FocusedInputInfo {
  isInput: boolean;
  inputType: string;
  placeholder: string;
  value: string;
  label: string;
}

interface BrowserTabInfo {
  index: number;
  active: boolean;
  url: string;
  title: string;
}

interface BrowserStatePayload {
  ok: boolean;
  profile: BrowserProfileId;
  profileLabel: string;
  shieldsEnabled: boolean;
  blockedCount: number;
  url: string;
  title: string;
  canGoBack: boolean;
  canGoForward: boolean;
  viewport: { width: number; height: number; mode: 'desktop' | 'mobile' };
  tabs: BrowserTabInfo[];
  activeTabIndex: number;
  detectedMedia: DetectedMediaItem[];
  accountSites: string[];
  focusedInput?: FocusedInputInfo;
}

interface RecentUrlRecord {
  url: string;
  title: string;
  kind: 'site' | 'hls' | 'mp4' | 'video';
  profile: BrowserProfileId;
  addedAt: number;
}

interface DownloadRecord {
  url: string;
  title: string;
  profile: BrowserProfileId;
  addedAt: number;
}

export interface BrowserWindowDeps {
  onClose: () => void;
  onPlayStream: (opts: { url: string; title: string; profile: BrowserProfileId }) => void;
  onAddFile: () => void;
  onOpenUrlDownloader?: (opts: { url?: string; profile: BrowserProfileId; autoInspect?: boolean }) => void;
  onToast: (msg: string) => void;
  onOpenWindow?: () => void;
}

const PROFILE_KEY = 'nexus_browser_profile_v1';
const RECENT_URLS_KEY = 'nexus_recent_urls_v1';
const DOWNLOAD_URLS_KEY = 'nexus_stream_downloads_v1';
const BOOKMARKS_KEY = 'nexus_browser_bookmarks_v1';

const DEFAULT_BOOKMARKS: Array<{ label: string; url: string }> = [
  { label: 'Brave Search', url: 'https://search.brave.com' },
  { label: 'Google', url: 'https://www.google.com' },
  { label: 'YouTube', url: 'https://m.youtube.com' },
  { label: 'Tubi TV', url: 'https://tubitv.com' },
  { label: 'Pluto TV', url: 'https://pluto.tv' },
  { label: 'Plex Free', url: 'https://watch.plex.tv' },
  { label: 'Internet Archive', url: 'https://archive.org/details/movies' },
];

let activeProfile: BrowserProfileId = (() => {
  try {
    return localStorage.getItem(PROFILE_KEY) === 'google' ? 'google' : 'brave';
  } catch {
    return 'brave';
  }
})();

let viewMode: 'hub' | 'browser' = 'hub';
let hubTab: 'recent' | 'download' = 'recent';
let showAccountsPanel = false;
let showKeyboardBar = false;

export function prepareBrowserWindow(opts?: { profile?: BrowserProfileId; mode?: 'hub' | 'browser' }): void {
  if (opts?.profile) {
    activeProfile = opts.profile;
    try {
      localStorage.setItem(PROFILE_KEY, opts.profile);
    } catch {
      // ignore
    }
    lastBrowserState = null;
  }
  if (opts?.mode) {
    viewMode = opts.mode;
  }
}
let keyboardInputMeta: FocusedInputInfo = {
  isInput: false,
  inputType: 'text',
  placeholder: 'Type text for website...',
  value: '',
  label: 'Site Input',
};
let keyboardDraft = '';
let keyboardShowPass = false;

let lastBrowserState: BrowserStatePayload | null = null;
let statusPollTimer: number | null = null;
let isBusy = false;

function loadRecentUrls(): RecentUrlRecord[] {
  try {
    const raw = localStorage.getItem(RECENT_URLS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveRecentUrls(items: RecentUrlRecord[]): void {
  try {
    localStorage.setItem(RECENT_URLS_KEY, JSON.stringify(items.slice(0, 50)));
  } catch {
    // ignore
  }
}

function addRecentUrl(rec: RecentUrlRecord): void {
  const cur = loadRecentUrls().filter((x) => x.url !== rec.url);
  cur.unshift(rec);
  saveRecentUrls(cur);
}

function removeRecentUrl(url: string): void {
  saveRecentUrls(loadRecentUrls().filter((x) => x.url !== url));
}

function loadDownloads(): DownloadRecord[] {
  try {
    const raw = localStorage.getItem(DOWNLOAD_URLS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function addDownloadRecord(rec: DownloadRecord): void {
  try {
    const cur = loadDownloads().filter((x) => x.url !== rec.url);
    cur.unshift(rec);
    localStorage.setItem(DOWNLOAD_URLS_KEY, JSON.stringify(cur.slice(0, 40)));
  } catch {
    // ignore
  }
}

export function recordExternalDownload(rec: { url: string; title: string; profile: BrowserProfileId }): void {
  addDownloadRecord({
    url: rec.url,
    title: rec.title,
    profile: rec.profile,
    addedAt: Date.now(),
  });
}

function loadBookmarks(): Array<{ label: string; url: string }> {
  try {
    const raw = localStorage.getItem(BOOKMARKS_KEY);
    if (!raw) return DEFAULT_BOOKMARKS;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : DEFAULT_BOOKMARKS;
  } catch {
    return DEFAULT_BOOKMARKS;
  }
}

function saveBookmark(label: string, url: string): void {
  try {
    const cur = loadBookmarks().filter((b) => b.url !== url);
    cur.unshift({ label: label.slice(0, 32) || url, url });
    localStorage.setItem(BOOKMARKS_KEY, JSON.stringify(cur.slice(0, 20)));
  } catch {
    // ignore
  }
}

function formatDateStamp(ts: number): string {
  try {
    const d = new Date(ts);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const mo = String(d.getMonth() + 1).padStart(2, '0');
    const yyyy = d.getFullYear();
    return `${hh}:${mm} - ${dd}/${mo}/${yyyy}`;
  } catch {
    return '';
  }
}

function iconSvg(
  name:
    | 'back'
    | 'forward'
    | 'reload'
    | 'link'
    | 'shield'
    | 'globe'
    | 'play'
    | 'download'
    | 'plus'
    | 'plus-circle'
    | 'trash'
    | 'close'
    | 'user'
    | 'keyboard'
    | 'star'
    | 'device',
  size = 18
): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  const add = (tag: string, attrs: Record<string, string>) => {
    const el = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    svg.appendChild(el);
  };

  switch (name) {
    case 'back':
      add('polyline', { points: '15 18 9 12 15 6' });
      break;
    case 'forward':
      add('polyline', { points: '9 18 15 12 9 6' });
      break;
    case 'reload':
      add('path', { d: 'M3 12a9 9 0 1 0 3-6.7L3 8' });
      add('path', { d: 'M3 3v5h5' });
      break;
    case 'link':
      add('path', { d: 'M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71' });
      add('path', { d: 'M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71' });
      break;
    case 'shield':
      add('path', { d: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z' });
      break;
    case 'globe':
      add('circle', { cx: '12', cy: '12', r: '9' });
      add('path', { d: 'M3.6 9h16.8' });
      add('path', { d: 'M3.6 15h16.8' });
      add('path', { d: 'M12 3a15 15 0 0 1 0 18' });
      add('path', { d: 'M12 3a15 15 0 0 0 0 18' });
      break;
    case 'play':
      add('polygon', { points: '6 4 20 12 6 20 6 4' });
      break;
    case 'download':
      add('path', { d: 'M12 3v12' });
      add('path', { d: 'M7 10l5 5 5-5' });
      add('path', { d: 'M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2' });
      break;
    case 'plus':
      add('line', { x1: '12', y1: '5', x2: '12', y2: '19' });
      add('line', { x1: '5', y1: '12', x2: '19', y2: '12' });
      break;
    case 'plus-circle':
      add('circle', { cx: '12', cy: '12', r: '9' });
      add('line', { x1: '12', y1: '8', x2: '12', y2: '16' });
      add('line', { x1: '8', y1: '12', x2: '16', y2: '12' });
      break;
    case 'trash':
      add('path', { d: 'M3 6h18' });
      add('path', { d: 'M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2' });
      add('path', { d: 'M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6' });
      break;
    case 'close':
      add('line', { x1: '18', y1: '6', x2: '6', y2: '18' });
      add('line', { x1: '6', y1: '6', x2: '18', y2: '18' });
      break;
    case 'user':
      add('path', { d: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2' });
      add('circle', { cx: '12', cy: '7', r: '4' });
      break;
    case 'keyboard':
      add('rect', { x: '2', y: '5', width: '20', height: '14', rx: '2' });
      add('path', { d: 'M6 9h.01M10 9h.01M14 9h.01M18 9h.01M8 13h.01M12 13h.01M16 13h.01M7 16h10' });
      break;
    case 'star':
      add('polygon', {
        points: '12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2',
      });
      break;
    case 'device':
      add('rect', { x: '6', y: '2', width: '12', height: '20', rx: '2' });
      add('line', { x1: '12', y1: '18', x2: '12.01', y2: '18' });
      break;
  }
  return svg;
}

function ensureBrowserStyles(): void {
  if (document.getElementById('nexus-browser-win-styles')) return;
  const st = document.createElement('style');
  st.id = 'nexus-browser-win-styles';
  st.textContent = `
    .nb-shell {
      display: flex;
      flex-direction: column;
      width: 100%;
      height: 100%;
      overflow: hidden;
    }
    .nb-top-switcher {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }
    .nb-hero-title {
      font-size: 26px;
      line-height: 1.15;
      font-weight: 700;
      letter-spacing: -0.02em;
      color: #ffffff;
    }
    @media (min-width: 640px) {
      .nb-hero-title {
        font-size: 30px;
      }
    }
    .nb-hero-sub {
      margin-top: 8px;
      font-size: 13.5px;
      line-height: 1.5;
      color: rgba(161, 161, 170, 0.9);
    }
    .nb-url-box {
      margin-top: 18px;
      display: flex;
      align-items: center;
      gap: 10px;
      min-height: 54px;
      padding: 6px 8px 6px 14px;
      border-radius: 16px;
      border: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.14));
      background: rgba(255, 255, 255, 0.04);
    }
    .nb-url-input {
      flex: 1;
      min-width: 0;
      background: transparent;
      border: none;
      color: #ffffff;
      font-size: 14px;
      outline: none;
    }
    .nb-url-input::placeholder {
      color: rgba(161, 161, 170, 0.72);
    }
    .nb-paste-btn {
      min-height: 38px;
      padding: 0 14px;
      border-radius: 9999px;
      border: 1px solid rgba(255, 255, 255, 0.18);
      background: rgba(255, 255, 255, 0.9);
      color: #09090b;
      font-size: 12.5px;
      font-weight: 600;
      cursor: pointer;
      flex-shrink: 0;
    }
    .nb-paste-btn:hover {
      background: #ffffff;
    }
    .nb-action-pair {
      margin-top: 12px;
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));
      gap: 10px;
    }
    .nb-btn-half {
      min-height: 48px;
      border-radius: 14px;
      font-size: 14px;
      font-weight: 600;
    }
    .nb-browser-cards {
      margin-top: 18px;
      display: grid;
      grid-template-columns: repeat(1, minmax(0, 1fr));
      gap: 10px;
    }
    @media (min-width: 640px) {
      .nb-browser-cards {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
    }
    .nb-profile-card {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 14px;
      border-radius: 16px;
      border: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.09));
      background: rgba(255, 255, 255, 0.03);
      text-align: left;
      cursor: pointer;
      transition: background-color 140ms, border-color 140ms;
    }
    .nb-profile-card[data-active="true"] {
      border-color: var(--nexus-line-active, rgba(255, 255, 255, 0.28));
      background: rgba(255, 255, 255, 0.075);
    }
    .nb-profile-card:hover {
      background: rgba(255, 255, 255, 0.065);
    }
    .nb-bookmarks-row {
      margin-top: 14px;
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }
    .nb-site-chip {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      min-height: 40px;
      padding: 0 13px;
      border-radius: 11px;
      border: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.1));
      background: rgba(255, 255, 255, 0.035);
      color: rgba(244, 244, 245, 0.92);
      font-size: 12.5px;
      font-weight: 500;
      cursor: pointer;
    }
    .nb-site-chip:hover {
      background: rgba(255, 255, 255, 0.09);
      border-color: var(--nexus-line-strong, rgba(255, 255, 255, 0.2));
    }
    .nb-tabs-bar {
      margin-top: 20px;
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      border-bottom: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.09));
    }
    .nb-tab-btn {
      min-height: 46px;
      background: transparent;
      border: none;
      border-bottom: 2px solid transparent;
      color: rgba(161, 161, 170, 0.85);
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
      transition: color 130ms, border-color 130ms, background-color 130ms;
    }
    .nb-tab-btn[data-active="true"] {
      color: #ffffff;
      border-bottom-color: var(--nexus-line-hex, rgba(255, 255, 255, 0.9));
      background: linear-gradient(to top, rgba(255, 255, 255, 0.06), transparent);
    }

    /* Live Browser Workspace */
    .nb-chrome-bar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
      padding: 8px 12px;
      border-bottom: 1px solid var(--nexus-line-soft, rgba(255, 255, 255, 0.07));
      background: rgba(255, 255, 255, 0.025);
      flex-shrink: 0;
    }
    .nb-addr-form {
      flex: 1;
      min-width: 180px;
      display: flex;
      align-items: center;
      gap: 6px;
      min-height: 42px;
      padding: 0 6px 0 12px;
      border-radius: 12px;
      border: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.12));
      background: rgba(0, 0, 0, 0.35);
    }
    .nb-addr-input {
      flex: 1;
      min-width: 0;
      background: transparent;
      border: none;
      color: #ffffff;
      font-size: 13px;
      outline: none;
    }
    .nb-tab-strip {
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 6px 12px;
      overflow-x: auto;
      border-bottom: 1px solid rgba(255, 255, 255, 0.06);
      background: rgba(255, 255, 255, 0.015);
      flex-shrink: 0;
    }
    .nb-tab-item {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      max-width: 190px;
      min-height: 36px;
      padding: 0 10px;
      border-radius: 10px;
      border: 1px solid rgba(255, 255, 255, 0.08);
      background: rgba(255, 255, 255, 0.02);
      color: rgba(212, 212, 216, 0.85);
      font-size: 12px;
      cursor: pointer;
      flex-shrink: 0;
    }
    .nb-tab-item[data-active="true"] {
      border-color: rgba(255, 255, 255, 0.22);
      background: rgba(255, 255, 255, 0.1);
      color: #ffffff;
    }
    .nb-stream-bar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 8px 14px;
      border-bottom: 1px solid rgba(255, 255, 255, 0.11);
      background: rgba(255, 255, 255, 0.065);
      flex-shrink: 0;
    }
    .nb-viewport-wrap {
      position: relative;
      flex: 1;
      min-height: 240px;
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: hidden;
      background: rgba(4, 4, 7, 0.92);
      padding: 8px;
      touch-action: none;
      outline: none;
    }
    .nb-viewport-frame {
      position: relative;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      max-width: 100%;
      max-height: 100%;
      border-radius: 14px;
      overflow: hidden;
      border: 1px solid rgba(255, 255, 255, 0.12);
      background: #09090b;
      box-shadow: 0 18px 44px rgba(0, 0, 0, 0.55);
    }
    .nb-viewport-img {
      display: block;
      max-width: 100%;
      max-height: calc(100dvh - 230px);
      width: auto;
      height: auto;
      object-fit: contain;
      user-select: none;
      -webkit-user-drag: none;
      cursor: pointer;
    }
    .nb-kbd-bar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
      padding: 10px 14px;
      border-top: 1px solid rgba(255, 255, 255, 0.1);
      background: rgba(12, 12, 16, 0.95);
      flex-shrink: 0;
    }
    .nb-accounts-drawer {
      padding: 12px 16px;
      border-bottom: 1px solid rgba(255, 255, 255, 0.09);
      background: rgba(255, 255, 255, 0.035);
      flex-shrink: 0;
    }
  `;
  document.head.appendChild(st);
}

async function apiJson<T>(url: string, method: 'GET' | 'POST' = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  }
  return data as T;
}

export function stopBrowserWindowPolling(): void {
  if (statusPollTimer !== null) {
    window.clearInterval(statusPollTimer);
    statusPollTimer = null;
  }
}

export function renderBrowserWindowPage(modalRootEl: HTMLElement, deps: BrowserWindowDeps): void {
  ensureBrowserStyles();
  stopBrowserWindowPolling();

  modalRootEl.innerHTML = '';
  modalRootEl.setAttribute('aria-label', 'Web & Stream Browser');
  modalRootEl.setAttribute('data-nh-browser-mounted', '1');

  const shell = document.createElement('div');
  shell.className = 'nb-shell';
  modalRootEl.appendChild(shell);

  // Top Header Bar
  const head = document.createElement('header');
  head.className = 'nh-page-head';

  const leftWrap = document.createElement('div');
  leftWrap.className = 'nh-page-title-wrap';

  const backBtn = document.createElement('button');
  backBtn.type = 'button';
  backBtn.className = 'nh-back-btn';
  backBtn.setAttribute('aria-label', 'Back from Web & Stream');
  backBtn.appendChild(iconSvg('back', 18));
  backBtn.addEventListener('click', () => {
    stopBrowserWindowPolling();
    deps.onClose();
  });
  leftWrap.appendChild(backBtn);

  const titleEl = document.createElement('h1');
  titleEl.className = 'nh-page-title';
  titleEl.textContent = viewMode === 'browser'
    ? activeProfile === 'brave'
      ? 'Brave Browser'
      : 'Google Browser'
    : 'Stream & Browser';
  leftWrap.appendChild(titleEl);
  head.appendChild(leftWrap);

  const rightWrap = document.createElement('div');
  rightWrap.className = 'nb-top-switcher';

  // Brave vs Google Browser Profile Toggle
  const profSeg = document.createElement('div');
  profSeg.className = 'nh-seg';
  for (const p of [
    { id: 'brave' as const, label: 'Brave' },
    { id: 'google' as const, label: 'Google' },
  ]) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'nh-seg-btn';
    b.setAttribute('data-active', String(activeProfile === p.id));
    b.textContent = p.label;
    b.addEventListener('click', () => {
      if (activeProfile === p.id) return;
      activeProfile = p.id;
      try {
        localStorage.setItem(PROFILE_KEY, p.id);
      } catch {
        // ignore
      }
      lastBrowserState = null;
      renderBrowserWindowPage(modalRootEl, deps);
    });
    profSeg.appendChild(b);
  }
  rightWrap.appendChild(profSeg);

  // Link Hub vs Live Browser Mode Toggle
  const modeSeg = document.createElement('div');
  modeSeg.className = 'nh-seg';
  for (const m of [
    { id: 'hub' as const, label: 'Links' },
    { id: 'browser' as const, label: 'Window' },
  ]) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'nh-seg-btn';
    b.setAttribute('data-active', String(viewMode === m.id));
    b.textContent = m.label;
    b.addEventListener('click', () => {
      if (viewMode === m.id) return;
      viewMode = m.id;
      renderBrowserWindowPage(modalRootEl, deps);
    });
    modeSeg.appendChild(b);
  }
  rightWrap.appendChild(modeSeg);

  head.appendChild(rightWrap);
  shell.appendChild(head);

  if (viewMode === 'hub') {
    renderLinkHubView(shell, modalRootEl, deps);
    return;
  }

  renderLiveBrowserView(shell, modalRootEl, deps);
}

export function renderLinksInlinePanel(host: HTMLElement, deps: BrowserWindowDeps): void {
  ensureBrowserStyles();
  host.innerHTML = '';
  const inner = document.createElement('div');
  inner.className = 'nh-page-inner';
  inner.style.padding = '16px 16px 32px';
  host.appendChild(inner);
  renderLinkHubContent(inner, () => {
    viewMode = 'browser';
    if (deps.onOpenWindow) {
      deps.onOpenWindow();
    } else {
      renderLinksInlinePanel(host, deps);
    }
  }, () => {
    renderLinksInlinePanel(host, deps);
  }, deps);
}

function renderLinkHubView(shell: HTMLElement, modalRootEl: HTMLElement, deps: BrowserWindowDeps): void {
  const scroll = document.createElement('div');
  scroll.className = 'nh-page-scroll';
  const inner = document.createElement('div');
  inner.className = 'nh-page-inner';
  scroll.appendChild(inner);
  shell.appendChild(scroll);

  renderLinkHubContent(
    inner,
    () => {
      viewMode = 'browser';
      renderBrowserWindowPage(modalRootEl, deps);
    },
    () => {
      renderBrowserWindowPage(modalRootEl, deps);
    },
    deps
  );
}

function renderLinkHubContent(
  inner: HTMLElement,
  openLiveBrowser: () => void,
  rerenderSelf: () => void,
  deps: BrowserWindowDeps
): void {
  const topHeaderRow = document.createElement('div');
  topHeaderRow.style.display = 'flex';
  topHeaderRow.style.flexWrap = 'wrap';
  topHeaderRow.style.alignItems = 'center';
  topHeaderRow.style.justifyContent = 'space-between';
  topHeaderRow.style.gap = '10px';

  const heroTitle = document.createElement('h2');
  heroTitle.className = 'nb-hero-title';
  heroTitle.textContent = 'Start Streaming with Your Link';
  topHeaderRow.appendChild(heroTitle);

  const profSeg = document.createElement('div');
  profSeg.className = 'nh-seg';
  for (const p of [
    { id: 'brave' as const, label: 'Brave' },
    { id: 'google' as const, label: 'Google' },
  ]) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'nh-seg-btn';
    b.setAttribute('data-active', String(activeProfile === p.id));
    b.textContent = p.label;
    b.addEventListener('click', () => {
      if (activeProfile === p.id) return;
      activeProfile = p.id;
      try {
        localStorage.setItem(PROFILE_KEY, p.id);
      } catch {
        // ignore
      }
      lastBrowserState = null;
      rerenderSelf();
    });
    profSeg.appendChild(b);
  }
  topHeaderRow.appendChild(profSeg);
  inner.appendChild(topHeaderRow);

  const heroSub = document.createElement('p');
  heroSub.className = 'nb-hero-sub';
  heroSub.textContent =
    'Stream videos, download series episodes, or open websites in Brave Browser or Google Browser with persistent account sign-in.';
  inner.appendChild(heroSub);

  // URL Paste Box
  const urlForm = document.createElement('form');
  urlForm.className = 'nb-url-box';
  urlForm.appendChild(iconSvg('link', 18));

  const urlInput = document.createElement('input');
  urlInput.type = 'text';
  urlInput.className = 'nb-url-input';
  urlInput.placeholder = 'Enter or Paste URL (site, MP4, or HLS m3u8)';
  urlForm.appendChild(urlInput);

  const pasteBtn = document.createElement('button');
  pasteBtn.type = 'button';
  pasteBtn.className = 'nb-paste-btn';
  pasteBtn.textContent = 'Paste';
  pasteBtn.addEventListener('click', async () => {
    try {
      if (navigator.clipboard && navigator.clipboard.readText) {
        const txt = await navigator.clipboard.readText();
        if (txt && txt.trim()) {
          urlInput.value = txt.trim();
          urlInput.focus();
          return;
        }
      }
      urlInput.focus();
      deps.onToast('Tap inside the URL box and paste your link');
    } catch {
      urlInput.focus();
      deps.onToast('Tap inside the URL box and paste your link');
    }
  });
  urlForm.appendChild(pasteBtn);
  inner.appendChild(urlForm);

  // Add File + Download HD + Submit Buttons
  const actionPair = document.createElement('div');
  actionPair.className = 'nb-action-pair';

  const addFileBtn = document.createElement('button');
  addFileBtn.type = 'button';
  addFileBtn.className = 'nh-btn nb-btn-half';
  addFileBtn.appendChild(iconSvg('plus-circle', 18));
  const addTxt = document.createElement('span');
  addTxt.textContent = 'Add File';
  addFileBtn.appendChild(addTxt);
  addFileBtn.addEventListener('click', deps.onAddFile);
  actionPair.appendChild(addFileBtn);

  if (deps.onOpenUrlDownloader) {
    const dlUrlBtn = document.createElement('button');
    dlUrlBtn.type = 'button';
    dlUrlBtn.className = 'nh-btn nb-btn-half';
    dlUrlBtn.appendChild(iconSvg('download', 17));
    const dlTxt = document.createElement('span');
    dlTxt.textContent = 'Download HD';
    dlUrlBtn.appendChild(dlTxt);
    dlUrlBtn.addEventListener('click', () => {
      const val = urlInput.value.trim();
      deps.onOpenUrlDownloader?.({
        url: val || undefined,
        profile: activeProfile,
        autoInspect: Boolean(val),
      });
    });
    actionPair.appendChild(dlUrlBtn);
  }

  const submitBtn = document.createElement('button');
  submitBtn.type = 'button';
  submitBtn.className = 'nh-btn nh-btn-primary nb-btn-half';
  submitBtn.textContent = 'Submit';
  actionPair.appendChild(submitBtn);
  inner.appendChild(actionPair);

  const handleSubmit = async (rawOverride?: string) => {
    const val = (rawOverride ?? urlInput.value).trim();
    if (!val) {
      openLiveBrowser();
      return;
    }
    if (isBusy) return;
    isBusy = true;
    submitBtn.textContent = 'Opening...';
    try {
      const info = await apiJson<{
        mode: 'stream' | 'site';
        kind: 'site' | 'hls' | 'mp4' | 'video';
        url: string;
        title: string;
      }>('/api/browser/resolve-link', 'POST', { url: val, profile: activeProfile });

      addRecentUrl({
        url: info.url,
        title: info.title,
        kind: info.kind,
        profile: activeProfile,
        addedAt: Date.now(),
      });

      if (info.mode === 'stream') {
        deps.onPlayStream({ url: info.url, title: info.title, profile: activeProfile });
        return;
      }

      // Open site directly inside active Brave or Google Browser window
      await apiJson<BrowserStatePayload>('/api/browser/session', 'POST', {
        profile: activeProfile,
        url: info.url,
      });
      openLiveBrowser();
    } catch (err) {
      deps.onToast(err instanceof Error ? err.message : 'Unable to open link');
    } finally {
      isBusy = false;
      submitBtn.textContent = 'Submit';
    }
  };

  urlForm.addEventListener('submit', (e) => {
    e.preventDefault();
    void handleSubmit();
  });
  submitBtn.addEventListener('click', () => {
    void handleSubmit();
  });

  // Brave Browser & Google Browser Profile Cards
  const cards = document.createElement('div');
  cards.className = 'nb-browser-cards';

  for (const prof of [
    {
      id: 'brave' as const,
      title: 'Brave Browser',
      sub: 'Ad & Popup Shields On · Saved Accounts & Cookies',
      icon: 'shield' as const,
    },
    {
      id: 'google' as const,
      title: 'Google Browser',
      sub: 'Chrome Profile · Saved Accounts & Sign-In Sessions',
      icon: 'globe' as const,
    },
  ]) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'nb-profile-card';
    card.setAttribute('data-active', String(activeProfile === prof.id));
    card.addEventListener('click', () => {
      activeProfile = prof.id;
      try {
        localStorage.setItem(PROFILE_KEY, prof.id);
      } catch {
        // ignore
      }
      openLiveBrowser();
    });

    const left = document.createElement('div');
    left.style.display = 'flex';
    left.style.alignItems = 'center';
    left.style.gap = '12px';
    left.style.minWidth = '0';

    const icBox = document.createElement('div');
    icBox.className = 'nh-row-thumb';
    icBox.appendChild(iconSvg(prof.icon, 20));
    left.appendChild(icBox);

    const txt = document.createElement('div');
    txt.style.minWidth = '0';
    const t = document.createElement('div');
    t.className = 'nh-row-title';
    t.textContent = prof.title;
    const s = document.createElement('div');
    s.className = 'nh-row-sub';
    s.textContent = prof.sub;
    txt.appendChild(t);
    txt.appendChild(s);
    left.appendChild(txt);
    card.appendChild(left);

    const openTag = document.createElement('span');
    openTag.className = 'nh-collapse-btn';
    openTag.textContent = 'Open';
    card.appendChild(openTag);
    cards.appendChild(card);
  }
  inner.appendChild(cards);

  // Quick Sites / Series Shortcuts
  const bmRow = document.createElement('div');
  bmRow.className = 'nb-bookmarks-row';
  for (const bm of loadBookmarks()) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'nb-site-chip';
    chip.textContent = bm.label;
    chip.addEventListener('click', () => {
      void handleSubmit(bm.url);
    });
    bmRow.appendChild(chip);
  }
  inner.appendChild(bmRow);

  // Recent URLs / Download Tabs
  const tabsBar = document.createElement('div');
  tabsBar.className = 'nb-tabs-bar';
  for (const t of [
    { id: 'recent' as const, label: 'Recent URLs' },
    { id: 'download' as const, label: 'Download' },
  ]) {
    const tb = document.createElement('button');
    tb.type = 'button';
    tb.className = 'nb-tab-btn';
    tb.setAttribute('data-active', String(hubTab === t.id));
    tb.textContent = t.label;
    tb.addEventListener('click', () => {
      if (hubTab === t.id) return;
      hubTab = t.id;
      rerenderSelf();
    });
    tabsBar.appendChild(tb);
  }
  inner.appendChild(tabsBar);

  const listWrap = document.createElement('div');
  listWrap.style.marginTop = '8px';
  inner.appendChild(listWrap);

  if (hubTab === 'recent') {
    const recents = loadRecentUrls();
    if (recents.length === 0) {
      const p = document.createElement('p');
      p.style.padding = '28px 8px';
      p.style.textAlign = 'center';
      p.style.fontSize = '13px';
      p.style.color = 'rgba(161, 161, 170, 0.8)';
      p.textContent = 'Recent links, streaming sites, and video URLs you open appear here.';
      listWrap.appendChild(p);
    } else {
      for (const item of recents) {
        const row = document.createElement('div');
        row.className = 'nh-row';

        const main = document.createElement('button');
        main.type = 'button';
        main.className = 'nh-row-main';
        main.addEventListener('click', () => {
          if (item.kind !== 'site') {
            deps.onPlayStream({ url: item.url, title: item.title, profile: item.profile });
          } else {
            activeProfile = item.profile || activeProfile;
            void handleSubmit(item.url);
          }
        });

        const thumb = document.createElement('div');
        thumb.className = 'nh-row-thumb';
        thumb.appendChild(iconSvg(item.kind === 'site' ? 'globe' : 'play', 18));
        main.appendChild(thumb);

        const text = document.createElement('div');
        text.className = 'nh-row-text';
        const tt = document.createElement('div');
        tt.className = 'nh-row-title';
        tt.textContent = item.title || item.url;
        const ss = document.createElement('div');
        ss.className = 'nh-row-sub';
        ss.textContent = `${item.url} · ${formatDateStamp(item.addedAt)} · ${item.profile === 'google' ? 'Google' : 'Brave'}`;
        text.appendChild(tt);
        text.appendChild(ss);
        main.appendChild(text);
        row.appendChild(main);

        if (item.kind !== 'site') {
          const dlBtn = document.createElement('button');
          dlBtn.type = 'button';
          dlBtn.className = 'nh-icon-btn';
          dlBtn.setAttribute('aria-label', 'Download video');
          dlBtn.appendChild(iconSvg('download', 17));
          dlBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            triggerStreamDownload(item.url, item.title, item.profile, deps);
          });
          row.appendChild(dlBtn);
        }

        const rmBtn = document.createElement('button');
        rmBtn.type = 'button';
        rmBtn.className = 'nh-icon-btn';
        rmBtn.setAttribute('aria-label', 'Remove URL');
        rmBtn.appendChild(iconSvg('trash', 16));
        rmBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          removeRecentUrl(item.url);
          rerenderSelf();
        });
        row.appendChild(rmBtn);

        listWrap.appendChild(row);
      }
    }
  } else {
    const dls = loadDownloads();
    if (dls.length === 0) {
      const p = document.createElement('p');
      p.style.padding = '28px 8px';
      p.style.textAlign = 'center';
      p.style.fontSize = '13px';
      p.style.color = 'rgba(161, 161, 170, 0.8)';
      p.textContent = 'Videos downloaded from sites or pasted HTTP/HTTPS links appear here.';
      listWrap.appendChild(p);
    } else {
      for (const dl of dls) {
        const row = document.createElement('div');
        row.className = 'nh-row';

        const main = document.createElement('button');
        main.type = 'button';
        main.className = 'nh-row-main';
        main.addEventListener('click', () => {
          deps.onPlayStream({ url: dl.url, title: dl.title, profile: dl.profile });
        });

        const thumb = document.createElement('div');
        thumb.className = 'nh-row-thumb';
        thumb.appendChild(iconSvg('download', 18));
        main.appendChild(thumb);

        const text = document.createElement('div');
        text.className = 'nh-row-text';
        const tt = document.createElement('div');
        tt.className = 'nh-row-title';
        tt.textContent = dl.title;
        const ss = document.createElement('div');
        ss.className = 'nh-row-sub';
        ss.textContent = `${dl.url} · ${formatDateStamp(dl.addedAt)}`;
        text.appendChild(tt);
        text.appendChild(ss);
        main.appendChild(text);
        row.appendChild(main);

        const saveAgain = document.createElement('button');
        saveAgain.type = 'button';
        saveAgain.className = 'nh-icon-btn';
        saveAgain.setAttribute('aria-label', 'Download again');
        saveAgain.appendChild(iconSvg('download', 17));
        saveAgain.addEventListener('click', (e) => {
          e.stopPropagation();
          triggerStreamDownload(dl.url, dl.title, dl.profile, deps);
        });
        row.appendChild(saveAgain);

        listWrap.appendChild(row);
      }
    }
  }
}

function triggerStreamDownload(
  url: string,
  title: string,
  profile: BrowserProfileId,
  deps: BrowserWindowDeps
): void {
  addDownloadRecord({
    url,
    title: title || 'Video Download',
    profile,
    addedAt: Date.now(),
  });
  const dlUrl = resolveApiUrl(
    `/api/browser/download?url=${encodeURIComponent(url)}&profile=${encodeURIComponent(profile)}`
  );
  const a = document.createElement('a');
  a.href = dlUrl;
  a.download = `${(title || 'nexus-video').replace(/[^a-z0-9._-]+/gi, '_')}.mp4`;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  deps.onToast('Starting download...');
}

function renderLiveBrowserView(shell: HTMLElement, modalRootEl: HTMLElement, deps: BrowserWindowDeps): void {
  // Chrome navigation bar
  const chromeBar = document.createElement('div');
  chromeBar.className = 'nb-chrome-bar';

  const makeNavBtn = (
    iconName: 'back' | 'forward' | 'reload' | 'plus' | 'star' | 'device' | 'user' | 'keyboard',
    label: string,
    onClick: () => void
  ) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'nh-icon-btn';
    b.setAttribute('aria-label', label);
    b.title = label;
    b.appendChild(iconSvg(iconName, 17));
    b.addEventListener('click', onClick);
    return b;
  };

  const backNavBtn = makeNavBtn('back', 'Back', () => void sendBrowserInput('back'));
  const fwdNavBtn = makeNavBtn('forward', 'Forward', () => void sendBrowserInput('forward'));
  const reloadBtn = makeNavBtn('reload', 'Reload', () => void sendBrowserInput('reload'));
  chromeBar.appendChild(backNavBtn);
  chromeBar.appendChild(fwdNavBtn);
  chromeBar.appendChild(reloadBtn);

  const addrForm = document.createElement('form');
  addrForm.className = 'nb-addr-form';
  const addrInput = document.createElement('input');
  addrInput.type = 'text';
  addrInput.className = 'nb-addr-input';
  addrInput.placeholder = activeProfile === 'brave' ? 'Search Brave or enter site URL...' : 'Search Google or enter site URL...';
  addrInput.value = lastBrowserState?.url || '';
  const goBtn = document.createElement('button');
  goBtn.type = 'submit';
  goBtn.className = 'nh-collapse-btn';
  goBtn.textContent = 'Go';
  addrForm.appendChild(addrInput);
  addrForm.appendChild(goBtn);
  chromeBar.appendChild(addrForm);

  const starBtn = makeNavBtn('star', 'Save bookmark', () => {
    if (lastBrowserState?.url) {
      saveBookmark(lastBrowserState.title || lastBrowserState.url, lastBrowserState.url);
      deps.onToast('Saved site bookmark');
    }
  });
  const kbdBtn = makeNavBtn('keyboard', 'Toggle Site Keyboard Input', () => {
    showKeyboardBar = !showKeyboardBar;
    updateKeyboardBar();
  });
  const vpBtn = makeNavBtn('device', 'Toggle Mobile / Desktop View', async () => {
    const nextMode = lastBrowserState?.viewport?.mode === 'mobile' ? 'desktop' : 'mobile';
    try {
      const next = await apiJson<BrowserStatePayload>('/api/browser/viewport', 'POST', {
        profile: activeProfile,
        mode: nextMode,
      });
      applyStateUpdate(next);
      deps.onToast(`Switched to ${nextMode === 'mobile' ? 'Mobile' : 'Desktop'} layout`);
    } catch (err) {
      deps.onToast(err instanceof Error ? err.message : 'Unable to switch view');
    }
  });
  const newTabBtn = makeNavBtn('plus', 'New Tab', () => void sendBrowserInput('new-tab'));
  const acctBtn = makeNavBtn('user', 'Saved Accounts & Profile', () => {
    showAccountsPanel = !showAccountsPanel;
    updateAccountsDrawer();
  });

  chromeBar.appendChild(starBtn);
  chromeBar.appendChild(kbdBtn);
  chromeBar.appendChild(vpBtn);
  chromeBar.appendChild(newTabBtn);
  chromeBar.appendChild(acctBtn);
  shell.appendChild(chromeBar);

  // Accounts / Shields / Session Info Drawer (collapsible)
  const accountsDrawer = document.createElement('div');
  accountsDrawer.className = 'nb-accounts-drawer';
  accountsDrawer.style.display = showAccountsPanel ? 'block' : 'none';
  shell.appendChild(accountsDrawer);

  // Multi-tab switcher bar (for auth popups & video tabs)
  const tabStrip = document.createElement('div');
  tabStrip.className = 'nb-tab-strip';
  shell.appendChild(tabStrip);

  // Detected Series / Video Stream Bar
  const streamBar = document.createElement('div');
  streamBar.className = 'nb-stream-bar';
  streamBar.style.display = 'none';
  shell.appendChild(streamBar);

  // Live Browser Viewport
  const vpWrap = document.createElement('div');
  vpWrap.className = 'nb-viewport-wrap';
  vpWrap.tabIndex = 0;

  const vpFrame = document.createElement('div');
  vpFrame.className = 'nb-viewport-frame';

  const getMjpegStreamUrl = () =>
    resolveApiUrl(
      `/api/browser/mjpeg/${activeProfile}?t=${Date.now()}${isDataSaverActive() ? '&saver=1' : ''}`,
    );
  const vpImg = document.createElement('img');
  vpImg.className = 'nb-viewport-img';
  vpImg.alt = `${activeProfile === 'brave' ? 'Brave Browser' : 'Google Browser'} live site window`;
  vpImg.src = getMjpegStreamUrl();
  vpFrame.appendChild(vpImg);
  vpWrap.appendChild(vpFrame);
  shell.appendChild(vpWrap);

  // Keyboard / Signup Form Bar (thumb-zone input for email/password/search on websites)
  const kbdBar = document.createElement('div');
  kbdBar.className = 'nb-kbd-bar';
  kbdBar.style.display = 'none';
  shell.appendChild(kbdBar);

  // Pointer & Touch Handling on Live Browser Image
  let pointerState: {
    active: boolean;
    startX: number;
    startY: number;
    lastY: number;
    moved: boolean;
    scrollAccum: number;
  } = { active: false, startX: 0, startY: 0, lastY: 0, moved: false, scrollAccum: 0 };

  let wheelFlushTimer: number | null = null;
  const flushWheel = () => {
    wheelFlushTimer = null;
    if (Math.abs(pointerState.scrollAccum) >= 2) {
      const dy = pointerState.scrollAccum;
      pointerState.scrollAccum = 0;
      void sendBrowserInput('wheel', { deltaX: 0, deltaY: dy });
    }
  };

  vpImg.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    vpWrap.focus();
    pointerState = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      lastY: e.clientY,
      moved: false,
      scrollAccum: 0,
    };
    try {
      vpImg.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  });

  vpImg.addEventListener('pointermove', (e) => {
    if (!pointerState.active) return;
    const totalDist = Math.hypot(e.clientX - pointerState.startX, e.clientY - pointerState.startY);
    if (totalDist > 8) pointerState.moved = true;
    if (pointerState.moved) {
      const dy = (pointerState.lastY - e.clientY) * 1.4;
      pointerState.lastY = e.clientY;
      pointerState.scrollAccum += dy;
      if (wheelFlushTimer === null) {
        wheelFlushTimer = window.setTimeout(flushWheel, 55);
      }
    }
  });

  vpImg.addEventListener('pointerup', (e) => {
    if (!pointerState.active) return;
    const wasMoved = pointerState.moved;
    pointerState.active = false;
    if (wasMoved) {
      flushWheel();
      return;
    }
    const rect = vpImg.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const xNorm = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const yNorm = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    void sendBrowserInput('click', { xNorm, yNorm });
  });

  vpWrap.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      void sendBrowserInput('wheel', { deltaX: e.deltaX, deltaY: e.deltaY });
    },
    { passive: false }
  );

  // Desktop keyboard typing directly when viewport container is focused
  vpWrap.addEventListener('keydown', (e) => {
    if (document.activeElement && ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;
    if (['Enter', 'Backspace', 'Tab', 'Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.key) || e.key === ' ') {
      e.preventDefault();
      void sendBrowserInput('key', { key: e.key === ' ' ? 'Space' : e.key });
      return;
    }
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      void sendBrowserInput('type', { text: e.key });
    }
  });

  addrForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const q = addrInput.value.trim();
    if (!q) return;
    goBtn.textContent = '...';
    try {
      const next = await apiJson<BrowserStatePayload>('/api/browser/navigate', 'POST', {
        profile: activeProfile,
        url: q,
      });
      addRecentUrl({
        url: next.url,
        title: next.title || q,
        kind: 'site',
        profile: activeProfile,
        addedAt: Date.now(),
      });
      applyStateUpdate(next);
    } catch (err) {
      deps.onToast(err instanceof Error ? err.message : 'Unable to load URL');
    } finally {
      goBtn.textContent = 'Go';
    }
  });

  function updateAccountsDrawer(): void {
    accountsDrawer.style.display = showAccountsPanel ? 'block' : 'none';
    if (!showAccountsPanel) return;
    accountsDrawer.innerHTML = '';

    const topRow = document.createElement('div');
    topRow.style.display = 'flex';
    topRow.style.flexWrap = 'wrap';
    topRow.style.alignItems = 'center';
    topRow.style.justifyContent = 'space-between';
    topRow.style.gap = '10px';

    const info = document.createElement('div');
    const h = document.createElement('div');
    h.style.fontSize = '13px';
    h.style.fontWeight = '600';
    h.style.color = '#ffffff';
    h.textContent =
      activeProfile === 'brave'
        ? `Brave Browser · Shields Blocked ${lastBrowserState?.blockedCount || 0} ads/trackers`
        : 'Google Browser · Standard Chrome Account Profile';

    const sub = document.createElement('div');
    sub.style.marginTop = '3px';
    sub.style.fontSize = '12px';
    sub.style.color = 'rgba(161, 161, 170, 0.9)';
    const sites = lastBrowserState?.accountSites || [];
    sub.textContent =
      sites.length > 0
        ? `Signed-in / active sessions saved for: ${sites.slice(0, 6).join(', ')}`
        : 'Sign up or log in on any website below — your account stays saved for this browser profile.';

    info.appendChild(h);
    info.appendChild(sub);
    topRow.appendChild(info);

    const clrBtn = document.createElement('button');
    clrBtn.type = 'button';
    clrBtn.className = 'nh-collapse-btn';
    clrBtn.textContent = 'Clear Saved Profile Data';
    clrBtn.addEventListener('click', async () => {
      try {
        const next = await apiJson<BrowserStatePayload>('/api/browser/clear-data', 'POST', {
          profile: activeProfile,
        });
        applyStateUpdate(next);
        deps.onToast(`Cleared saved accounts & cookies for ${activeProfile === 'brave' ? 'Brave' : 'Google'} Browser`);
      } catch (err) {
        deps.onToast(err instanceof Error ? err.message : 'Unable to clear profile');
      }
    });
    topRow.appendChild(clrBtn);
    accountsDrawer.appendChild(topRow);
  }

  function updateKeyboardBar(): void {
    const visible = showKeyboardBar || keyboardInputMeta.isInput;
    kbdBar.style.display = visible ? 'flex' : 'none';
    if (!visible) return;
    kbdBar.innerHTML = '';

    const inp = document.createElement('input');
    inp.type = keyboardInputMeta.inputType === 'password' && !keyboardShowPass ? 'password' : 'text';
    inp.className = 'nh-input';
    inp.style.flex = '1';
    inp.style.minWidth = '160px';
    inp.placeholder = keyboardInputMeta.placeholder || 'Type email, password, or search...';
    inp.value = keyboardDraft;
    inp.addEventListener('input', () => {
      keyboardDraft = inp.value;
    });

    const form = document.createElement('form');
    form.style.display = 'flex';
    form.style.flex = '1';
    form.style.flexWrap = 'wrap';
    form.style.alignItems = 'center';
    form.style.gap = '6px';
    form.appendChild(inp);

    if (keyboardInputMeta.inputType === 'password') {
      const eye = document.createElement('button');
      eye.type = 'button';
      eye.className = 'nh-collapse-btn';
      eye.textContent = keyboardShowPass ? 'Hide' : 'Show';
      eye.addEventListener('click', () => {
        keyboardShowPass = !keyboardShowPass;
        updateKeyboardBar();
      });
      form.appendChild(eye);
    }

    const sendBtn = document.createElement('button');
    sendBtn.type = 'button';
    sendBtn.className = 'nh-btn';
    sendBtn.style.minHeight = '40px';
    sendBtn.textContent = 'Fill';
    sendBtn.addEventListener('click', async () => {
      await sendBrowserInput('set-text', { value: inp.value, submit: false });
      deps.onToast('Typed into active site field');
    });

    const enterBtn = document.createElement('button');
    enterBtn.type = 'submit';
    enterBtn.className = 'nh-btn nh-btn-primary';
    enterBtn.style.minHeight = '40px';
    enterBtn.textContent = 'Enter';

    const tabBtn = document.createElement('button');
    tabBtn.type = 'button';
    tabBtn.className = 'nh-collapse-btn';
    tabBtn.style.minHeight = '40px';
    tabBtn.textContent = 'Next Field';
    tabBtn.addEventListener('click', () => void sendBrowserInput('key', { key: 'Tab' }));

    const hideBtn = document.createElement('button');
    hideBtn.type = 'button';
    hideBtn.className = 'nh-icon-btn';
    hideBtn.setAttribute('aria-label', 'Close keyboard bar');
    hideBtn.appendChild(iconSvg('close', 16));
    hideBtn.addEventListener('click', () => {
      showKeyboardBar = false;
      keyboardInputMeta = { ...keyboardInputMeta, isInput: false };
      updateKeyboardBar();
    });

    form.appendChild(sendBtn);
    form.appendChild(enterBtn);
    form.appendChild(tabBtn);
    form.appendChild(hideBtn);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      await sendBrowserInput('set-text', { value: inp.value, submit: true });
      keyboardDraft = '';
      showKeyboardBar = false;
      keyboardInputMeta = { ...keyboardInputMeta, isInput: false };
      updateKeyboardBar();
    });

    kbdBar.appendChild(form);
    if (keyboardInputMeta.isInput) {
      setTimeout(() => inp.focus(), 20);
    }
  }

  function applyStateUpdate(state: BrowserStatePayload): void {
    lastBrowserState = state;
    if (document.activeElement !== addrInput && state.url) {
      addrInput.value = state.url;
    }

    if (state.focusedInput) {
      const wasInput = keyboardInputMeta.isInput;
      keyboardInputMeta = state.focusedInput;
      if (state.focusedInput.isInput && !wasInput) {
        keyboardDraft = state.focusedInput.value || '';
        updateKeyboardBar();
      }
    }

    // Tabs strip
    tabStrip.innerHTML = '';
    for (const tb of state.tabs || []) {
      const tabEl = document.createElement('div');
      tabEl.className = 'nb-tab-item';
      tabEl.setAttribute('data-active', String(tb.active));
      const lbl = document.createElement('span');
      lbl.style.overflow = 'hidden';
      lbl.style.textOverflow = 'ellipsis';
      lbl.style.whiteSpace = 'nowrap';
      lbl.textContent = tb.title || 'Tab';
      tabEl.appendChild(lbl);
      tabEl.addEventListener('click', () => {
        if (!tb.active) void sendBrowserInput('switch-tab', { tabIndex: tb.index });
      });

      if ((state.tabs || []).length > 1) {
        const x = document.createElement('button');
        x.type = 'button';
        x.style.background = 'transparent';
        x.style.border = 'none';
        x.style.color = 'inherit';
        x.style.cursor = 'pointer';
        x.style.padding = '2px';
        x.setAttribute('aria-label', 'Close tab');
        x.appendChild(iconSvg('close', 13));
        x.addEventListener('click', (ev) => {
          ev.stopPropagation();
          void sendBrowserInput('close-tab', { tabIndex: tb.index });
        });
        tabEl.appendChild(x);
      }
      tabStrip.appendChild(tabEl);
    }

    const shieldInfo = document.createElement('span');
    shieldInfo.style.marginLeft = 'auto';
    shieldInfo.style.fontSize = '11.5px';
    shieldInfo.style.fontVariantNumeric = 'tabular-nums';
    shieldInfo.style.color = 'rgba(161, 161, 170, 0.85)';
    shieldInfo.style.whiteSpace = 'nowrap';
    shieldInfo.textContent = state.shieldsEnabled
      ? `Brave Shields · ${state.blockedCount} blocked`
      : `Google Profile · ${state.accountSites.length} saved sites`;
    tabStrip.appendChild(shieldInfo);

    // Detected Media Streams Banner
    const media = state.detectedMedia || [];
    if (media.length > 0) {
      streamBar.style.display = 'flex';
      streamBar.innerHTML = '';
      const topStream = media[0];
      const infoWrap = document.createElement('div');
      infoWrap.style.minWidth = '0';
      infoWrap.style.flex = '1';
      const mt = document.createElement('div');
      mt.style.fontSize = '12.5px';
      mt.style.fontWeight = '600';
      mt.style.color = '#ffffff';
      mt.style.overflow = 'hidden';
      mt.style.textOverflow = 'ellipsis';
      mt.style.whiteSpace = 'nowrap';
      mt.textContent = `Stream Ready (${topStream.kind.toUpperCase()}): ${topStream.title || topStream.url}`;
      infoWrap.appendChild(mt);
      streamBar.appendChild(infoWrap);

      const btns = document.createElement('div');
      btns.style.display = 'flex';
      btns.style.alignItems = 'center';
      btns.style.gap = '6px';

      const watchBtn = document.createElement('button');
      watchBtn.type = 'button';
      watchBtn.className = 'nh-btn nh-btn-primary';
      watchBtn.style.minHeight = '36px';
      watchBtn.style.padding = '0 12px';
      watchBtn.style.fontSize = '12px';
      watchBtn.appendChild(iconSvg('play', 14));
      const wt = document.createElement('span');
      wt.textContent = 'Watch in NEXUS Player';
      watchBtn.appendChild(wt);
      watchBtn.addEventListener('click', () => {
        stopBrowserWindowPolling();
        addRecentUrl({
          url: topStream.url,
          title: topStream.title || 'Series Stream',
          kind: topStream.kind,
          profile: activeProfile,
          addedAt: Date.now(),
        });
        deps.onPlayStream({
          url: topStream.url,
          title: topStream.title || state.title || 'Series Stream',
          profile: activeProfile,
        });
      });

      const dlBtn = document.createElement('button');
      dlBtn.type = 'button';
      dlBtn.className = 'nh-btn';
      dlBtn.style.minHeight = '36px';
      dlBtn.style.padding = '0 12px';
      dlBtn.style.fontSize = '12px';
      dlBtn.textContent = 'Save HD MP4';
      dlBtn.addEventListener('click', () => {
        if (deps.onOpenUrlDownloader) {
          deps.onOpenUrlDownloader({
            url: topStream.url,
            profile: activeProfile,
            autoInspect: true,
          });
          return;
        }
        triggerStreamDownload(topStream.url, topStream.title || state.title || 'Series', activeProfile, deps);
      });

      btns.appendChild(watchBtn);
      btns.appendChild(dlBtn);
      streamBar.appendChild(btns);
    } else {
      streamBar.style.display = 'none';
    }

    if (showAccountsPanel) updateAccountsDrawer();
  }

  async function sendBrowserInput(action: string, extra?: Record<string, unknown>): Promise<void> {
    try {
      const next = await apiJson<BrowserStatePayload>('/api/browser/input', 'POST', {
        profile: activeProfile,
        action,
        ...(extra || {}),
      });
      applyStateUpdate(next);
    } catch (err) {
      deps.onToast(err instanceof Error ? err.message : 'Browser action failed');
    }
  }

  // Bootstrap persistent browser profile & poll lightweight status for stream detection
  void (async () => {
    try {
      const init = await apiJson<BrowserStatePayload>('/api/browser/session', 'POST', {
        profile: activeProfile,
      });
      if (!modalRootEl.isConnected) return;
      applyStateUpdate(init);
    } catch (err) {
      deps.onToast(err instanceof Error ? err.message : 'Unable to start browser window');
    }
  })();

  const scheduleStatusPoll = () => {
    stopBrowserWindowPolling();
    const { pollMs } = getBrowserScreencastQuality();
    statusPollTimer = window.setInterval(async () => {
      if (!modalRootEl.isConnected || viewMode !== 'browser') {
        stopBrowserWindowPolling();
        window.removeEventListener('nexus-data-mode-change', onDataModeChange);
        return;
      }
      try {
        const st = await apiJson<BrowserStatePayload>(`/api/browser/state?profile=${encodeURIComponent(activeProfile)}`);
        if (modalRootEl.isConnected && viewMode === 'browser') {
          applyStateUpdate(st);
        }
      } catch {
        // ignore transient polls
      }
    }, pollMs);
  };

  const onDataModeChange = () => {
    if (!modalRootEl.isConnected || viewMode !== 'browser') {
      window.removeEventListener('nexus-data-mode-change', onDataModeChange);
      return;
    }
    vpImg.src = getMjpegStreamUrl();
    scheduleStatusPoll();
  };

  window.addEventListener('nexus-data-mode-change', onDataModeChange);
  scheduleStatusPoll();
}
