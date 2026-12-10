/**
 * Transparent Monochrome AI Player Analyst Window for NEXUS #1
 * Collects live audio, video/MKV/HEVC/EAC3, library, storage, and browser diagnostics
 * and streams analysis from the server-side Gemini endpoint (/api/ai/analyze).
 */

import {
  getConfiguredServerUrl,
  getLastServerProbeDiagnostic,
  isExternalAppContext,
  isNativeApk,
  probeWorkingServerUrl,
  setConfiguredServerUrl,
} from './apkBridge';

export interface AiSnapshotInput {
  allEntriesCount: number;
  audioCount: number;
  videoCount: number;
  pdfCount: number;
  foldersCount: number;
  playlistsCount: number;
  lockedFoldersCount: number;
  gestureLockEnabled: boolean;
  isSecurityUnlocked: boolean;
  activeWorkspace: string;
  activeTab: string;
  videoHistoryCount: number;
  videoFavoritesCount: number;
  lastVideoName?: string;
}

interface DiagnosticEvent {
  at: number;
  source: string;
  message: string;
}

interface ChatMessage {
  role: 'user' | 'model';
  text: string;
  isError?: boolean;
}

const diagnosticEvents: DiagnosticEvent[] = [];
let captureInstalled = false;
let chatMessages: ChatMessage[] = [];
let isStreaming = false;
let lastServerInfo: {
  configured: boolean;
  model: string;
  server?: {
    serverUptimeSec?: number;
    memoryMb?: { rss?: number; heapUsed?: number };
    ffmpegBinaryReady?: boolean;
    ffprobeBinaryReady?: boolean;
    browserEngine?: { chromiumAvailable?: boolean; activeSessions?: Array<Record<string, unknown>> };
  };
} | null = null;

export function installNexusDiagnosticsCapture(): void {
  if (captureInstalled || typeof window === 'undefined') return;
  captureInstalled = true;

  window.addEventListener('error', (ev) => {
    recordPlayerDiagnostic('runtime', ev.message || 'Unhandled window error');
  });
  window.addEventListener('unhandledrejection', (ev) => {
    const msg = ev.reason instanceof Error ? ev.reason.message : String(ev.reason || 'Promise rejection');
    recordPlayerDiagnostic('async', msg);
  });
}

export function recordPlayerDiagnostic(source: string, message: string): void {
  if (!message) return;
  diagnosticEvents.unshift({
    at: Date.now(),
    source: source.slice(0, 32),
    message: message.slice(0, 260),
  });
  if (diagnosticEvents.length > 20) diagnosticEvents.length = 20;
}

function testCodecSupport(mime: string): boolean {
  try {
    if (typeof document === 'undefined') return false;
    const v = document.createElement('video');
    const r = v.canPlayType(mime);
    return r === 'probably' || r === 'maybe';
  } catch {
    return false;
  }
}

async function collectFullPlayerSnapshot(base: AiSnapshotInput) {
  const bridge = (window as unknown as {
    __KURODECK_VIDEO_BRIDGE__?: {
      getUnlockedAudioContext?: () => AudioContext | null;
      canBrowserPlayHevc?: () => boolean;
      canBrowserPlayMkvNatively?: (e: { name: string }) => boolean;
    };
  }).__KURODECK_VIDEO_BRIDGE__;

  let audioCtxState = 'idle';
  try {
    const ctx = bridge?.getUnlockedAudioContext?.();
    if (ctx) audioCtxState = ctx.state;
  } catch {
    // ignore
  }

  let recentUrlsCount = 0;
  let downloadsCount = 0;
  let browserProfile = 'brave';
  try {
    const ru = JSON.parse(localStorage.getItem('nexus_recent_urls_v1') || '[]');
    if (Array.isArray(ru)) recentUrlsCount = ru.length;
    const dl = JSON.parse(localStorage.getItem('nexus_stream_downloads_v1') || '[]');
    if (Array.isArray(dl)) downloadsCount = dl.length;
    browserProfile = localStorage.getItem('nexus_browser_profile_v1') === 'google' ? 'google' : 'brave';
  } catch {
    // ignore
  }

  let storageUsageMb: number | null = null;
  let storageQuotaMb: number | null = null;
  try {
    if (navigator.storage && navigator.storage.estimate) {
      const est = await navigator.storage.estimate();
      if (typeof est.usage === 'number') storageUsageMb = Math.round(est.usage / 1048576);
      if (typeof est.quota === 'number') storageQuotaMb = Math.round(est.quota / 1048576);
    }
  } catch {
    // ignore
  }

  let videoElStatus: { srcType: string; paused: boolean; readyState: number; errorCode: number | null } | null = null;
  try {
    const vid = document.querySelector('video') as HTMLVideoElement | null;
    if (vid) {
      videoElStatus = {
        srcType: vid.currentSrc
          ? vid.currentSrc.startsWith('blob:')
            ? 'blob'
            : vid.currentSrc.includes('/api/browser/')
            ? 'browser-proxy-stream'
            : vid.currentSrc.includes('/api/video/')
            ? 'server-remux-stream'
            : 'direct-url'
          : 'none',
        paused: vid.paused,
        readyState: vid.readyState,
        errorCode: vid.error ? vid.error.code : null,
      };
    }
  } catch {
    // ignore
  }

  return {
    capturedAtIso: new Date().toISOString(),
    appBrand: 'NEXUS #1',
    runtimeMode: isNativeApk() ? 'android-apk' : isExternalAppContext() ? 'standalone-html' : 'live-web',
    library: {
      totalFiles: base.allEntriesCount,
      audioTracks: base.audioCount,
      videos: base.videoCount,
      pdfs: base.pdfCount,
      folders: base.foldersCount,
      playlists: base.playlistsCount,
      videoFavorites: base.videoFavoritesCount,
      videoHistoryCount: base.videoHistoryCount,
      lastVideoName: base.lastVideoName || null,
      activeWorkspace: base.activeWorkspace,
      activeTab: base.activeTab,
    },
    privacyVault: {
      gestureLockEnabled: base.gestureLockEnabled,
      isUnlocked: base.isSecurityUnlocked,
      protectedFoldersCount: base.lockedFoldersCount,
    },
    audioEngine: {
      webAudioState: audioCtxState,
      sampleRate: 48000,
    },
    videoEngine: {
      mediaSourceSupported: typeof MediaSource !== 'undefined',
      hevcSupported: bridge?.canBrowserPlayHevc ? bridge.canBrowserPlayHevc() : false,
      mkvNativeSupported: bridge?.canBrowserPlayMkvNatively
        ? bridge.canBrowserPlayMkvNatively({ name: 'test.mkv' })
        : false,
      h264Mp4Supported: testCodecSupport('video/mp4; codecs="avc1.42E01E, mp4a.40.2"'),
      activeVideoElement: videoElStatus,
    },
    linksAndBrowsers: {
      selectedProfile: browserProfile,
      recentUrlsCount,
      downloadsCount,
    },
    deviceAndStorage: {
      online: navigator.onLine,
      screen: `${window.innerWidth}x${window.innerHeight}`,
      storageUsageMb,
      storageQuotaMb,
    },
    recentCapturedEvents: diagnosticEvents.slice(0, 12),
  };
}

function ensureAiStyles(): void {
  if (document.getElementById('nexus-ai-analyst-styles')) return;
  const st = document.createElement('style');
  st.id = 'nexus-ai-analyst-styles';
  st.textContent = `
    .na-shell {
      display: flex;
      flex-direction: column;
      width: 100%;
      height: 100%;
      overflow: hidden;
    }
    .na-cards {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 8px;
    }
    @media (min-width: 768px) {
      .na-cards {
        grid-template-columns: repeat(4, minmax(0, 1fr));
      }
    }
    .na-stat {
      padding: 12px 14px;
      border-radius: 14px;
      border: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.085));
      background: rgba(255, 255, 255, 0.03);
    }
    .na-stat-k {
      font-size: 11px;
      font-weight: 500;
      letter-spacing: 0.02em;
      color: rgba(161, 161, 170, 0.85);
    }
    .na-stat-v {
      margin-top: 4px;
      font-size: 15px;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
      color: #ffffff;
    }
    .na-stat-s {
      margin-top: 2px;
      font-size: 11.5px;
      font-variant-numeric: tabular-nums;
      color: rgba(161, 161, 170, 0.78);
    }
    .na-prompts {
      margin-top: 12px;
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }
    .na-chip {
      min-height: 38px;
      padding: 0 13px;
      border-radius: 11px;
      border: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.1));
      background: rgba(255, 255, 255, 0.035);
      color: rgba(228, 228, 231, 0.92);
      font-size: 12.5px;
      cursor: pointer;
    }
    .na-chip:hover {
      background: rgba(255, 255, 255, 0.09);
      border-color: var(--nexus-line-strong, rgba(255, 255, 255, 0.2));
    }
    .na-feed {
      margin-top: 14px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .na-msg {
      padding: 14px 16px;
      border-radius: 16px;
      border: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.09));
      background: rgba(255, 255, 255, 0.035);
      font-size: 13.5px;
      line-height: 1.55;
      color: rgba(244, 244, 245, 0.94);
    }
    .na-msg[data-role="user"] {
      align-self: flex-end;
      max-width: 85%;
      background: rgba(255, 255, 255, 0.09);
      border-color: var(--nexus-line-strong, rgba(255, 255, 255, 0.18));
    }
    .na-msg[data-error="true"] {
      border-color: var(--nexus-line-strong, rgba(255, 255, 255, 0.22));
      background: rgba(255, 255, 255, 0.05);
    }
    .na-msg-h {
      margin-top: 10px;
      margin-bottom: 4px;
      font-size: 13.5px;
      font-weight: 600;
      color: #ffffff;
    }
    .na-msg-h:first-child {
      margin-top: 0;
    }
    .na-msg-li {
      padding-left: 12px;
      margin: 3px 0;
      position: relative;
    }
    .na-msg-p {
      margin: 4px 0;
    }
    .na-input-bar {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 10px 14px;
      border-top: 1px solid var(--nexus-line-soft, rgba(255, 255, 255, 0.08));
      background: rgba(10, 10, 14, 0.92);
      flex-shrink: 0;
    }
  `;
  document.head.appendChild(st);
}

function appendFormattedText(container: HTMLElement, text: string): void {
  container.innerHTML = '';
  const lines = text.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (/^#{1,3}\s+/.test(line) || (/^\*\*[^*]+\*\*:?$/.test(line))) {
      const h = document.createElement('div');
      h.className = 'na-msg-h';
      h.textContent = line.replace(/^#{1,3}\s+/, '').replace(/\*\*/g, '');
      container.appendChild(h);
      continue;
    }

    const isBullet = /^[-*•]\s+/.test(line);
    const p = document.createElement('div');
    p.className = isBullet ? 'na-msg-li' : 'na-msg-p';
    const clean = isBullet ? '• ' + line.replace(/^[-*•]\s+/, '') : line;

    // Safely render inline **bold** segments without innerHTML
    const parts = clean.split(/(\*\*[^*]+\*\*)/g);
    for (const part of parts) {
      if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
        const strong = document.createElement('strong');
        strong.style.color = '#ffffff';
        strong.textContent = part.slice(2, -2);
        p.appendChild(strong);
      } else if (part) {
        p.appendChild(document.createTextNode(part));
      }
    }
    container.appendChild(p);
  }
}

function aiSvg(name: 'back' | 'spark' | 'refresh', size = 18): SVGSVGElement {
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
  if (name === 'back') {
    add('polyline', { points: '15 18 9 12 15 6' });
  } else if (name === 'refresh') {
    add('path', { d: 'M3 12a9 9 0 1 0 3-6.7L3 8' });
    add('path', { d: 'M3 3v5h5' });
  } else {
    add('path', { d: 'M12 3l1.9 5.2L19 10l-5.1 1.8L12 17l-1.9-5.2L5 10l5.1-1.8L12 3z' });
    add('path', { d: 'M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16z' });
  }
  return svg;
}

export function renderAiAnalystPage(
  modalRootEl: HTMLElement,
  opts: {
    getSnapshot: () => AiSnapshotInput;
    onClose: () => void;
    onToast: (msg: string) => void;
  }
): void {
  ensureAiStyles();
  modalRootEl.innerHTML = '';
  modalRootEl.setAttribute('aria-label', 'NEXUS AI Player Analyst');
  modalRootEl.setAttribute('data-nh-ai-mounted', '1');

  const shell = document.createElement('div');
  shell.className = 'na-shell';
  modalRootEl.appendChild(shell);

  // Header
  const head = document.createElement('header');
  head.className = 'nh-page-head';

  const left = document.createElement('div');
  left.className = 'nh-page-title-wrap';
  const backBtn = document.createElement('button');
  backBtn.type = 'button';
  backBtn.className = 'nh-back-btn';
  backBtn.setAttribute('aria-label', 'Back from NEXUS AI');
  backBtn.appendChild(aiSvg('back', 18));
  backBtn.addEventListener('click', opts.onClose);
  left.appendChild(backBtn);

  const title = document.createElement('h1');
  title.className = 'nh-page-title';
  title.textContent = 'NEXUS AI';
  left.appendChild(title);
  head.appendChild(left);

  const right = document.createElement('div');
  right.className = 'nh-head-actions';
  const refreshBtn = document.createElement('button');
  refreshBtn.type = 'button';
  refreshBtn.className = 'nh-btn';
  refreshBtn.style.minHeight = '38px';
  refreshBtn.style.padding = '0 12px';
  refreshBtn.appendChild(aiSvg('refresh', 15));
  const rfTxt = document.createElement('span');
  rfTxt.textContent = 'Refresh';
  refreshBtn.appendChild(rfTxt);
  right.appendChild(refreshBtn);
  head.appendChild(right);
  shell.appendChild(head);

  // Scroll Area
  const scroll = document.createElement('div');
  scroll.className = 'nh-page-scroll';
  const inner = document.createElement('div');
  inner.className = 'nh-page-inner';
  scroll.appendChild(inner);
  shell.appendChild(scroll);

  // Optional Server Connection bar for downloaded HTML & Android APK
  let srvStatusEl: HTMLElement | null = null;
  let srvInputEl: HTMLInputElement | null = null;
  if (isExternalAppContext()) {
    const srvCard = document.createElement('div');
    srvCard.className = 'na-stat';
    srvCard.style.marginBottom = '12px';
    const srvLabel = document.createElement('div');
    srvLabel.className = 'na-stat-k';
    srvLabel.textContent = isNativeApk()
      ? 'APK Backend Connection (For AI & Cloud Browser)'
      : 'Downloaded App Backend Connection (For AI & Cloud Browser)';
    const srvRow = document.createElement('form');
    srvRow.style.display = 'flex';
    srvRow.style.gap = '8px';
    srvRow.style.marginTop = '8px';
    const srvInput = document.createElement('input');
    srvInput.type = 'url';
    srvInput.className = 'nh-input';
    srvInput.style.flex = '1';
    srvInput.style.minHeight = '38px';
    srvInput.style.padding = '0 10px';
    srvInput.placeholder = 'https://your-nexus-server.run.app';
    srvInput.value = getConfiguredServerUrl();
    srvInputEl = srvInput;
    const srvSave = document.createElement('button');
    srvSave.type = 'submit';
    srvSave.className = 'nh-btn nh-btn-primary';
    srvSave.style.minHeight = '38px';
    srvSave.style.padding = '0 12px';
    srvSave.textContent = 'Connect';
    srvRow.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const saved = setConfiguredServerUrl(srvInput.value);
      srvInput.value = saved;
      opts.onToast(saved ? `Testing server: ${saved}` : 'Cleared custom URL — probing defaults');
      void refreshSnapshotCards(true);
    });
    srvRow.appendChild(srvInput);
    srvRow.appendChild(srvSave);

    const srvStatus = document.createElement('div');
    srvStatus.className = 'na-stat-s';
    srvStatus.style.marginTop = '6px';
    srvStatus.textContent = 'Checking backend connection...';
    srvStatusEl = srvStatus;

    srvCard.appendChild(srvLabel);
    srvCard.appendChild(srvRow);
    srvCard.appendChild(srvStatus);
    inner.appendChild(srvCard);
  }

  // Live Stat Summary Row
  const cardsGrid = document.createElement('div');
  cardsGrid.className = 'na-cards';
  inner.appendChild(cardsGrid);

  // Primary Full-System Checkup CTA
  const ctaWrap = document.createElement('div');
  ctaWrap.style.marginTop = '14px';
  ctaWrap.style.display = 'flex';
  ctaWrap.style.flexWrap = 'wrap';
  ctaWrap.style.alignItems = 'center';
  ctaWrap.style.justifyContent = 'space-between';
  ctaWrap.style.gap = '10px';

  const analyzeBtn = document.createElement('button');
  analyzeBtn.type = 'button';
  analyzeBtn.className = 'nh-btn nh-btn-primary';
  analyzeBtn.style.minHeight = '46px';
  analyzeBtn.style.flex = '1';
  analyzeBtn.appendChild(aiSvg('spark', 17));
  const analyzeLabel = document.createElement('span');
  analyzeLabel.textContent = "Analyze Everything — What's Up?";
  analyzeBtn.appendChild(analyzeLabel);
  ctaWrap.appendChild(analyzeBtn);

  if (chatMessages.length > 0) {
    const clrBtn = document.createElement('button');
    clrBtn.type = 'button';
    clrBtn.className = 'nh-btn';
    clrBtn.style.minHeight = '46px';
    clrBtn.textContent = 'Clear Chat';
    clrBtn.addEventListener('click', () => {
      chatMessages = [];
      renderAiAnalystPage(modalRootEl, opts);
    });
    ctaWrap.appendChild(clrBtn);
  }
  inner.appendChild(ctaWrap);

  // Quick Prompt Chips
  const chipsRow = document.createElement('div');
  chipsRow.className = 'na-prompts';
  for (const q of [
    'Check audio & MKV / EAC3 status',
    'Inspect Brave & Google Browser',
    'Any errors, warnings, or lag?',
    'Summarize storage & library',
  ]) {
    const c = document.createElement('button');
    c.type = 'button';
    c.className = 'na-chip';
    c.textContent = q;
    c.addEventListener('click', () => {
      void sendAnalysisPrompt(q);
    });
    chipsRow.appendChild(c);
  }
  inner.appendChild(chipsRow);

  // AI Output Feed
  const feed = document.createElement('div');
  feed.className = 'na-feed';
  inner.appendChild(feed);

  // Bottom Input Bar
  const inputForm = document.createElement('form');
  inputForm.className = 'na-input-bar';
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'nh-input';
  input.style.flex = '1';
  input.placeholder = 'Ask NEXUS AI about audio, MKV video, browser, or library...';
  const sendBtn = document.createElement('button');
  sendBtn.type = 'submit';
  sendBtn.className = 'nh-btn nh-btn-primary';
  sendBtn.style.minHeight = '44px';
  sendBtn.textContent = 'Ask';
  inputForm.appendChild(input);
  inputForm.appendChild(sendBtn);
  shell.appendChild(inputForm);

  function renderCards(snap: Awaited<ReturnType<typeof collectFullPlayerSnapshot>>): void {
    cardsGrid.innerHTML = '';
    const srv = lastServerInfo?.server;
    const probeDiag = getLastServerProbeDiagnostic();
    const ffmpegOk = srv
      ? srv.ffmpegBinaryReady
        ? 'FFmpeg Ready'
        : 'FFmpeg Missing'
      : probeDiag && !probeDiag.ok
      ? 'Local WASM Only'
      : 'Checking...';
    const items = [
      {
        k: 'Audio Player',
        v: `${snap.library.audioTracks} Tracks`,
        s: `WebAudio: ${snap.audioEngine.webAudioState} · ${snap.library.playlists} playlists`,
      },
      {
        k: 'Video Engine',
        v: `${snap.library.videos} Videos`,
        s: `${snap.videoEngine.hevcSupported ? 'HEVC HW' : 'Server Remux'} · ${ffmpegOk}`,
      },
      {
        k: 'Library & Vault',
        v: `${snap.library.totalFiles} Files`,
        s: `${snap.library.folders} folders · ${snap.privacyVault.gestureLockEnabled ? 'Lock On' : 'Unlocked'}`,
      },
      {
        k: 'Links & Browsers',
        v: `${snap.linksAndBrowsers.recentUrlsCount} Links`,
        s: `${snap.linksAndBrowsers.selectedProfile === 'brave' ? 'Brave' : 'Google'} · ${snap.recentCapturedEvents.length} alerts`,
      },
    ];
    for (const it of items) {
      const box = document.createElement('div');
      box.className = 'na-stat';
      const k = document.createElement('div');
      k.className = 'na-stat-k';
      k.textContent = it.k;
      const v = document.createElement('div');
      v.className = 'na-stat-v';
      v.textContent = it.v;
      const s = document.createElement('div');
      s.className = 'na-stat-s';
      s.textContent = it.s;
      box.appendChild(k);
      box.appendChild(v);
      box.appendChild(s);
      cardsGrid.appendChild(box);
    }
  }

  function renderFeed(): void {
    feed.innerHTML = '';
    if (chatMessages.length === 0) {
      const probeDiag = getLastServerProbeDiagnostic();
      const card = document.createElement('div');
      card.className = 'na-msg';
      const h = document.createElement('div');
      h.className = 'na-msg-h';
      h.textContent = probeDiag && !probeDiag.ok ? 'Backend Connection Needed for Cloud AI' : 'Ready to inspect NEXUS #1';
      const p = document.createElement('div');
      p.className = 'na-msg-p';
      if (probeDiag && !probeDiag.ok) {
        p.textContent = probeDiag.detail;
      } else if (lastServerInfo && !lastServerInfo.configured) {
        p.textContent =
          'Tap "Analyze Everything" once your free Gemini API key is saved in Settings > Secrets, and NEXUS AI will inspect your audio engine, MKV/EAC3 pipeline, library, Brave/Google browsers, and recent events.';
      } else {
        p.textContent =
          'Tap "Analyze Everything — What\'s Up?" or ask a question below to inspect your live player health, codecs, browser sessions, storage, and any warnings.';
      }
      card.appendChild(h);
      card.appendChild(p);
      feed.appendChild(card);
      return;
    }

    for (const msg of chatMessages) {
      const box = document.createElement('div');
      box.className = 'na-msg';
      box.setAttribute('data-role', msg.role);
      if (msg.isError) box.setAttribute('data-error', 'true');
      if (msg.role === 'user') {
        box.textContent = msg.text;
      } else {
        appendFormattedText(box, msg.text || 'Analyzing...');
      }
      feed.appendChild(box);
    }
    scroll.scrollTop = scroll.scrollHeight;
  }

  async function refreshSnapshotCards(forceReprobe = false): Promise<Awaited<ReturnType<typeof collectFullPlayerSnapshot>>> {
    lastServerInfo = null;
    if (isExternalAppContext()) {
      const diag = await probeWorkingServerUrl(forceReprobe);
      if (srvStatusEl && modalRootEl.isConnected) {
        srvStatusEl.textContent = diag.ok ? diag.detail : `Disconnected · ${diag.detail}`;
      }
      if (srvInputEl && diag.ok && diag.url) {
        srvInputEl.value = diag.url;
      }
    }
    try {
      const statusRes = await fetch('/api/ai/status', {
        headers: { Accept: 'application/json' },
      });
      const ct = (statusRes.headers.get('content-type') || '').toLowerCase();
      if (statusRes.ok && ct.includes('application/json')) {
        lastServerInfo = await statusRes.json();
      }
    } catch {
      // ignore offline
    }
    const snap = await collectFullPlayerSnapshot(opts.getSnapshot());
    if (modalRootEl.isConnected) {
      renderCards(snap);
      if (chatMessages.length === 0) renderFeed();
    }
    return snap;
  }

  async function sendAnalysisPrompt(promptText: string): Promise<void> {
    if (isStreaming) return;
    const clean = promptText.trim();
    if (!clean) return;
    isStreaming = true;
    analyzeBtn.disabled = true;
    sendBtn.disabled = true;
    analyzeLabel.textContent = 'Analyzing...';

    const priorHistory = chatMessages.filter((m) => !m.isError).slice(-8);
    chatMessages.push({ role: 'user', text: clean });
    const modelMsg: ChatMessage = { role: 'model', text: 'Inspecting player...' };
    chatMessages.push(modelMsg);
    renderFeed();

    try {
      if (isExternalAppContext()) {
        const probe = await probeWorkingServerUrl(false);
        if (srvStatusEl && modalRootEl.isConnected) {
          srvStatusEl.textContent = probe.ok ? probe.detail : `Disconnected · ${probe.detail}`;
        }
        if (!probe.ok) {
          throw new Error(probe.detail);
        }
      }

      const snap = await collectFullPlayerSnapshot(opts.getSnapshot());
      renderCards(snap);

      const res = await fetch('/api/ai/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: clean,
          messages: priorHistory,
          snapshot: snap,
          stream: true,
        }),
      });

      const contentType = (res.headers.get('content-type') || '').toLowerCase();

      if (!res.ok) {
        let errMessage = '';
        if (contentType.includes('application/json')) {
          const errData = (await res.json().catch(() => ({}))) as { error?: string };
          errMessage = errData.error || '';
        }
        throw new Error(errMessage || `Request failed (${res.status})`);
      }

      if (contentType.includes('text/html')) {
        throw new Error(
          'Received a webpage instead of the NEXUS AI server response. Make sure the app is Published in AI Studio or check the Server Connection URL above.',
        );
      }

      if (!contentType.includes('text/event-stream') || !res.body) {
        const data = (await res.json().catch(() => ({}))) as { text?: string; error?: string };
        if (data.error) throw new Error(data.error);
        if (!data.text) throw new Error('No response received from the AI server.');
        modelMsg.text = data.text;
        renderFeed();
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let acc = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split('\n\n');
        buffer = events.pop() || '';
        for (const ev of events) {
          for (const line of ev.split('\n')) {
            if (!line.startsWith('data: ')) continue;
            const jsonStr = line.slice(6).trim();
            if (!jsonStr) continue;
            try {
              const payload = JSON.parse(jsonStr) as { delta?: string; error?: string; done?: boolean };
              if (payload.error) {
                throw new Error(payload.error);
              }
              if (payload.delta) {
                acc += payload.delta;
                modelMsg.text = acc;
                if (modalRootEl.isConnected) renderFeed();
              }
            } catch (parseErr) {
              if (parseErr instanceof Error && !parseErr.message.includes('JSON')) {
                throw parseErr;
              }
            }
          }
        }
      }

      if (!acc) {
        modelMsg.text = 'Analysis completed with empty output.';
        if (modalRootEl.isConnected) renderFeed();
      }
    } catch (err) {
      const probe = getLastServerProbeDiagnostic();
      const rawMsg = err instanceof Error ? err.message : 'Unable to reach NEXUS AI.';
      modelMsg.text =
        /failed to fetch|load failed|networkerror/i.test(rawMsg) && probe && !probe.ok
          ? probe.detail
          : rawMsg;
      modelMsg.isError = true;
      if (modalRootEl.isConnected) renderFeed();
    } finally {
      isStreaming = false;
      analyzeBtn.disabled = false;
      sendBtn.disabled = false;
      analyzeLabel.textContent = "Analyze Everything — What's Up?";
    }
  }

  analyzeBtn.addEventListener('click', () => {
    void sendAnalysisPrompt(
      "Analyze the entire NEXUS #1 player right now and tell me what's up with audio, video/MKV, Brave & Google browsers, links, library, storage, and any warnings."
    );
  });

  refreshBtn.addEventListener('click', () => {
    void refreshSnapshotCards(true).then(() => opts.onToast('Diagnostics refreshed'));
  });

  inputForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const val = input.value.trim();
    if (!val) return;
    input.value = '';
    void sendAnalysisPrompt(val);
  });

  renderFeed();
  void refreshSnapshotCards(false);
}
