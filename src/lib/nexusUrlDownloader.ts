import { resolveApiUrl } from './apkBridge';
import { getPreferredDownloaderQuality } from './nexusDataSaver';

export type HdQualityPreference = 'best' | '1080' | '720' | '480' | '360';

export interface UrlVideoFormatOption {
  id: string;
  label: string;
  qualityTag: string;
  width: number;
  height: number;
  bandwidth: number;
  kind: 'mp4' | 'hls' | 'video';
  streamUrl: string;
  audioStreamUrl?: string;
  ext: string;
  estimatedSizeBytes?: number;
  durationSec?: number;
}

export interface UrlDownloaderDeps {
  saveToVideosFolder?: (files: FileList) => void;
  onPlayDownloadedFile?: (file: File) => void;
  onRecordDownload?: (record: { url: string; title: string; profile: 'brave' | 'google' }) => void;
  onToast?: (msg: string) => void;
}

export interface UrlDownloaderOptions {
  initialUrl?: string;
  profile?: 'brave' | 'google';
  autoInspect?: boolean;
}

interface InspectResponse {
  ok: boolean;
  title: string;
  pageUrl: string;
  thumbnail?: string;
  formats: UrlVideoFormatOption[];
  error?: string;
}

interface JobStatusResponse {
  ok: boolean;
  jobId: string;
  status: 'starting' | 'downloading' | 'remuxing' | 'ready' | 'error';
  pct: number;
  downloadedBytes: number;
  totalBytes: number;
  durationSec: number;
  width: number;
  height: number;
  qualityLabel: string;
  fileName: string;
  error?: string;
}

const STYLE_ID = 'nexus-url-dl-styles';

function ensureStyles(): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .nud-backdrop {
      position: fixed;
      inset: 0;
      z-index: 96;
      background: rgba(6, 7, 10, 0.86);
      backdrop-filter: blur(22px) saturate(110%);
      -webkit-backdrop-filter: blur(22px) saturate(110%);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 14px;
      color: #f4f4f5;
      font-family: Inter, system-ui, -apple-system, sans-serif;
    }
    .nud-panel {
      width: 100%;
      max-width: 560px;
      max-height: min(90dvh, 780px);
      display: flex;
      flex-direction: column;
      border-radius: 22px;
      border: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.16));
      background: rgba(12, 13, 17, 0.95);
      box-shadow: 0 24px 64px rgba(0, 0, 0, 0.72);
      overflow: hidden;
    }
    .nud-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 14px 16px;
      border-bottom: 1px solid var(--nexus-line-soft, rgba(255, 255, 255, 0.1));
      flex-shrink: 0;
    }
    .nud-head-left {
      display: flex;
      align-items: center;
      gap: 11px;
      min-width: 0;
    }
    .nud-head-icon {
      width: 38px;
      height: 38px;
      border-radius: 11px;
      border: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.16));
      background: rgba(255, 255, 255, 0.05);
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      color: #f4f4f5;
    }
    .nud-title {
      font-size: 16px;
      font-weight: 700;
      letter-spacing: -0.015em;
      color: #fafafa;
      margin: 0;
    }
    .nud-sub {
      font-size: 12px;
      color: rgba(161, 161, 170, 0.92);
      margin: 2px 0 0;
    }
    .nud-close {
      min-width: 40px;
      min-height: 40px;
      border-radius: 12px;
      border: 1px solid var(--nexus-line-soft, rgba(255, 255, 255, 0.12));
      background: rgba(255, 255, 255, 0.04);
      color: #e4e4e7;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
    }
    .nud-close:hover {
      background: rgba(255, 255, 255, 0.1);
    }
    .nud-body {
      flex: 1 1 auto;
      overflow-y: auto;
      padding: 15px 16px 18px;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }
    .nud-label {
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.05em;
      text-transform: uppercase;
      color: rgba(161, 161, 170, 0.9);
      margin: 0 0 6px;
    }
    .nud-card {
      border-radius: 15px;
      border: 1px solid var(--nexus-line-soft, rgba(255, 255, 255, 0.12));
      background: rgba(255, 255, 255, 0.03);
      padding: 12px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .nud-row {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .nud-input {
      width: 100%;
      min-height: 42px;
      border-radius: 11px;
      border: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.15));
      background: rgba(0, 0, 0, 0.36);
      color: #fafafa;
      padding: 0 12px;
      font-size: 13px;
      outline: none;
      box-sizing: border-box;
    }
    .nud-input:focus {
      border-color: var(--nexus-line-active, rgba(255, 255, 255, 0.38));
    }
    .nud-btn {
      min-height: 42px;
      padding: 0 14px;
      border-radius: 12px;
      border: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.16));
      background: rgba(255, 255, 255, 0.06);
      color: #fafafa;
      font-size: 13px;
      font-weight: 600;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      cursor: pointer;
      transition: background 0.15s ease, border-color 0.15s ease, opacity 0.15s ease;
    }
    .nud-btn:hover:not(:disabled) {
      background: rgba(255, 255, 255, 0.12);
      border-color: var(--nexus-line-strong, rgba(255, 255, 255, 0.28));
    }
    .nud-btn:disabled {
      opacity: 0.45;
      cursor: not-allowed;
    }
    .nud-btn-primary {
      background: rgba(255, 255, 255, 0.94);
      color: #09090b;
      border-color: transparent;
    }
    .nud-btn-primary:hover:not(:disabled) {
      background: #ffffff;
    }
    .nud-chips {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }
    .nud-chip {
      min-height: 34px;
      padding: 0 11px;
      border-radius: 10px;
      border: 1px solid var(--nexus-line-soft, rgba(255, 255, 255, 0.14));
      background: rgba(255, 255, 255, 0.04);
      color: #e4e4e7;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    .nud-chip[data-active="true"] {
      background: rgba(255, 255, 255, 0.94);
      color: #09090b;
      border-color: transparent;
    }
    .nud-format-list {
      display: flex;
      flex-direction: column;
      gap: 6px;
      max-height: 175px;
      overflow-y: auto;
    }
    .nud-format-item {
      width: 100%;
      min-height: 44px;
      padding: 8px 11px;
      border-radius: 11px;
      border: 1px solid var(--nexus-line-soft, rgba(255, 255, 255, 0.1));
      background: rgba(255, 255, 255, 0.025);
      color: #f4f4f5;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      text-align: left;
      cursor: pointer;
    }
    .nud-format-item[data-selected="true"] {
      border-color: var(--nexus-line-active, rgba(255, 255, 255, 0.42));
      background: rgba(255, 255, 255, 0.1);
    }
    .nud-badge {
      font-size: 10.5px;
      font-weight: 700;
      padding: 2px 7px;
      border-radius: 7px;
      border: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.18));
      background: rgba(255, 255, 255, 0.06);
      color: #ffffff;
      flex-shrink: 0;
    }
    .nud-progress-track {
      width: 100%;
      height: 7px;
      border-radius: 99px;
      background: rgba(255, 255, 255, 0.1);
      overflow: hidden;
    }
    .nud-progress-fill {
      height: 100%;
      background: rgba(255, 255, 255, 0.94);
      transition: width 0.18s ease;
    }
    .nud-status {
      font-size: 12.5px;
      color: rgba(228, 228, 231, 0.92);
      line-height: 1.45;
    }
    .nud-error {
      font-size: 12.5px;
      color: #fca5a5;
      line-height: 1.45;
    }
    .nud-preview-head {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .nud-thumb {
      width: 74px;
      height: 46px;
      border-radius: 9px;
      object-fit: cover;
      border: 1px solid rgba(255, 255, 255, 0.14);
      background: rgba(255, 255, 255, 0.05);
      flex-shrink: 0;
    }
    .nud-check {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 12.5px;
      color: rgba(228, 228, 231, 0.9);
      cursor: pointer;
    }
  `;
  document.head.appendChild(style);
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function formatDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '';
  const total = Math.round(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${m}:${String(s).padStart(2, '0')}`;
}

function toSafeHttpImageUrl(raw: string | undefined): string {
  if (!raw) return '';
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : '';
  } catch {
    return '';
  }
}

function buildFileListFromFile(file: File): FileList {
  if (typeof DataTransfer !== 'undefined') {
    try {
      const dt = new DataTransfer();
      dt.items.add(file);
      return dt.files;
    } catch {
      // fall through
    }
  }
  return {
    0: file,
    length: 1,
    item: (idx: number) => (idx === 0 ? file : null),
    [Symbol.iterator]: function* () {
      yield file;
    },
  } as unknown as FileList;
}

function makeSvg(kind: 'download' | 'close' | 'link' | 'play', size = 18): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const add = (tag: string, attrs: Record<string, string>) => {
    const el = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    svg.appendChild(el);
  };
  if (kind === 'download') {
    add('path', { d: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4' });
    add('polyline', { points: '7 10 12 15 17 10' });
    add('line', { x1: '12', y1: '15', x2: '12', y2: '3' });
  } else if (kind === 'close') {
    add('line', { x1: '18', y1: '6', x2: '6', y2: '18' });
    add('line', { x1: '6', y1: '6', x2: '18', y2: '18' });
  } else if (kind === 'play') {
    add('polygon', { points: '6 4 20 12 6 20 6 4' });
  } else {
    add('path', { d: 'M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71' });
    add('path', { d: 'M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71' });
  }
  return svg;
}

let activeBackdrop: HTMLElement | null = null;

export function closeUrlDownloaderModal(): void {
  if (activeBackdrop) {
    activeBackdrop.remove();
    activeBackdrop = null;
  }
}

export function openUrlDownloaderModal(
  deps: UrlDownloaderDeps,
  opts: UrlDownloaderOptions = {},
): void {
  if (typeof document === 'undefined') return;
  ensureStyles();
  closeUrlDownloaderModal();

  const profile: 'brave' | 'google' = opts.profile === 'google' ? 'google' : 'brave';
  let inspected: InspectResponse | null = null;
  let selectedFormatId = '';
  let qualityPref: HdQualityPreference = getPreferredDownloaderQuality();
  let saveToPlayer = true;
  let customTitle = '';
  let isInspecting = false;
  let isDownloading = false;
  let activeJobId: string | null = null;
  let pollTimer: number | null = null;
  let errorMsg = '';
  let statusText = '';
  let progressPct = 0;
  let completedFile: File | null = null;
  let completedObjectUrl = '';
  let completedFileUrl = '';
  let completedLabel = '';

  const backdrop = document.createElement('div');
  backdrop.className = 'nud-backdrop';
  backdrop.setAttribute('data-nexus-modal', 'true');
  activeBackdrop = backdrop;

  const panel = document.createElement('div');
  panel.className = 'nud-panel';
  backdrop.appendChild(panel);

  const head = document.createElement('div');
  head.className = 'nud-head';

  const hLeft = document.createElement('div');
  hLeft.className = 'nud-head-left';
  const hIcon = document.createElement('div');
  hIcon.className = 'nud-head-icon';
  hIcon.appendChild(makeSvg('download', 18));
  hLeft.appendChild(hIcon);

  const hTxt = document.createElement('div');
  const hTitle = document.createElement('h2');
  hTitle.className = 'nud-title';
  hTitle.textContent = 'Download Video via URL';
  const hSub = document.createElement('p');
  hSub.className = 'nud-sub';
  hSub.textContent = 'Save HD videos (4K / 1080p / 720p) directly into NEXUS #1 Player';
  hTxt.appendChild(hTitle);
  hTxt.appendChild(hSub);
  hLeft.appendChild(hTxt);
  head.appendChild(hLeft);

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'nud-close';
  closeBtn.setAttribute('aria-label', 'Close URL Downloader');
  closeBtn.appendChild(makeSvg('close', 18));
  head.appendChild(closeBtn);
  panel.appendChild(head);

  const body = document.createElement('div');
  body.className = 'nud-body';
  panel.appendChild(body);

  // URL Input Card
  const urlCard = document.createElement('form');
  urlCard.className = 'nud-card';
  const urlLbl = document.createElement('div');
  urlLbl.className = 'nud-label';
  urlLbl.textContent = 'Video URL (MP4, MKV, HLS m3u8, or Webpage)';
  urlCard.appendChild(urlLbl);

  const urlRow = document.createElement('div');
  urlRow.className = 'nud-row';
  const urlInput = document.createElement('input');
  urlInput.type = 'url';
  urlInput.className = 'nud-input';
  urlInput.style.flex = '1';
  urlInput.placeholder = 'Paste video URL here...';
  urlInput.value = opts.initialUrl || '';

  const pasteBtn = document.createElement('button');
  pasteBtn.type = 'button';
  pasteBtn.className = 'nud-btn';
  pasteBtn.style.minHeight = '42px';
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
      deps.onToast?.('Tap inside the URL box and paste your video link');
    } catch {
      urlInput.focus();
      deps.onToast?.('Tap inside the URL box and paste your video link');
    }
  });

  urlRow.appendChild(urlInput);
  urlRow.appendChild(pasteBtn);
  urlCard.appendChild(urlRow);

  const findBtn = document.createElement('button');
  findBtn.type = 'submit';
  findBtn.className = 'nud-btn nud-btn-primary';
  findBtn.textContent = 'Find HD Video';
  urlCard.appendChild(findBtn);
  body.appendChild(urlCard);

  // Dynamic results / quality / progress area
  const dynamicHost = document.createElement('div');
  dynamicHost.style.display = 'flex';
  dynamicHost.style.flexDirection = 'column';
  dynamicHost.style.gap = '12px';
  body.appendChild(dynamicHost);

  const cleanup = () => {
    if (pollTimer !== null) {
      window.clearInterval(pollTimer);
      pollTimer = null;
    }
    if (activeJobId && isDownloading) {
      void fetch(resolveApiUrl(`/api/video-url/job/${encodeURIComponent(activeJobId)}`), { method: 'DELETE' }).catch(() => {});
    }
    if (completedObjectUrl) {
      URL.revokeObjectURL(completedObjectUrl);
      completedObjectUrl = '';
    }
    window.removeEventListener('keydown', onKeyDown);
    closeUrlDownloaderModal();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') cleanup();
  };
  window.addEventListener('keydown', onKeyDown);
  closeBtn.addEventListener('click', cleanup);
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop && !isDownloading) cleanup();
  });

  function pickDefaultFormatForPref(formats: UrlVideoFormatOption[], pref: HdQualityPreference): UrlVideoFormatOption | undefined {
    if (formats.length === 0) return undefined;
    if (pref === 'best') return formats[0];
    const target = Number(pref);
    const matching = formats.filter((f) => f.height > 0 && f.height <= target);
    if (matching.length > 0) return matching[0];
    return formats[0];
  }

  function renderDynamic(): void {
    dynamicHost.innerHTML = '';
    findBtn.disabled = isInspecting || isDownloading;
    findBtn.textContent = isInspecting ? 'Inspecting URL for HD Video...' : 'Find HD Video';

    if (errorMsg) {
      const errCard = document.createElement('div');
      errCard.className = 'nud-card';
      const errEl = document.createElement('div');
      errEl.className = 'nud-error';
      errEl.textContent = errorMsg;
      errCard.appendChild(errEl);
      dynamicHost.appendChild(errCard);
    }

    if (!inspected) {
      return;
    }

    // Video Info & Title Card
    const infoCard = document.createElement('div');
    infoCard.className = 'nud-card';

    const pHead = document.createElement('div');
    pHead.className = 'nud-preview-head';
    const safeThumb = toSafeHttpImageUrl(inspected.thumbnail);
    if (safeThumb) {
      const img = document.createElement('img');
      img.className = 'nud-thumb';
      img.src = safeThumb;
      img.alt = '';
      pHead.appendChild(img);
    }
    const pText = document.createElement('div');
    pText.style.minWidth = '0';
    pText.style.flex = '1';
    const pLbl = document.createElement('div');
    pLbl.className = 'nud-label';
    pLbl.textContent = 'Detected Video';
    const pSub = document.createElement('div');
    pSub.className = 'nud-sub';
    pSub.textContent = inspected.pageUrl;
    pSub.style.whiteSpace = 'nowrap';
    pSub.style.overflow = 'hidden';
    pSub.style.textOverflow = 'ellipsis';
    pText.appendChild(pLbl);
    pText.appendChild(pSub);
    pHead.appendChild(pText);
    infoCard.appendChild(pHead);

    const nameInput = document.createElement('input');
    nameInput.type = 'text';
    nameInput.className = 'nud-input';
    nameInput.value = customTitle;
    nameInput.placeholder = 'Video title in player';
    nameInput.disabled = isDownloading;
    nameInput.addEventListener('input', () => {
      customTitle = nameInput.value;
    });
    infoCard.appendChild(nameInput);

    // HD Quality Preference Pills
    const qLbl = document.createElement('div');
    qLbl.className = 'nud-label';
    qLbl.style.marginTop = '4px';
    qLbl.textContent = 'HD Quality Target';
    infoCard.appendChild(qLbl);

    const chips = document.createElement('div');
    chips.className = 'nud-chips';
    for (const q of [
      { id: 'best' as const, label: 'Best HD (Auto Max)' },
      { id: '1080' as const, label: '1080p Full HD' },
      { id: '720' as const, label: '720p HD' },
      { id: '480' as const, label: '480p SD' },
      { id: '360' as const, label: '360p Low Data' },
    ]) {
      const c = document.createElement('button');
      c.type = 'button';
      c.className = 'nud-chip';
      c.setAttribute('data-active', String(qualityPref === q.id));
      c.textContent = q.label;
      c.disabled = isDownloading;
      c.addEventListener('click', () => {
        qualityPref = q.id;
        const picked = pickDefaultFormatForPref(inspected!.formats, q.id);
        if (picked) selectedFormatId = picked.id;
        renderDynamic();
      });
      chips.appendChild(c);
    }
    infoCard.appendChild(chips);

    // Detected Stream Variants
    if (inspected.formats.length > 0) {
      const vLbl = document.createElement('div');
      vLbl.className = 'nud-label';
      vLbl.style.marginTop = '4px';
      vLbl.textContent = 'Available Source Streams';
      infoCard.appendChild(vLbl);

      const list = document.createElement('div');
      list.className = 'nud-format-list';
      for (const fmt of inspected.formats) {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'nud-format-item';
        item.setAttribute('data-selected', String(selectedFormatId === fmt.id));
        item.disabled = isDownloading;
        item.addEventListener('click', () => {
          selectedFormatId = fmt.id;
          renderDynamic();
        });

        const left = document.createElement('div');
        left.style.minWidth = '0';
        const l1 = document.createElement('div');
        l1.style.fontSize = '13px';
        l1.style.fontWeight = '600';
        l1.textContent = fmt.label;
        const details = [
          fmt.durationSec ? formatDuration(fmt.durationSec) : '',
          fmt.estimatedSizeBytes ? formatBytes(fmt.estimatedSizeBytes) : '',
        ]
          .filter(Boolean)
          .join(' · ');
        left.appendChild(l1);
        if (details) {
          const l2 = document.createElement('div');
          l2.style.fontSize = '11px';
          l2.style.color = 'rgba(161, 161, 170, 0.88)';
          l2.textContent = details;
          left.appendChild(l2);
        }
        item.appendChild(left);

        const badge = document.createElement('span');
        badge.className = 'nud-badge';
        badge.textContent = fmt.qualityTag;
        item.appendChild(badge);
        list.appendChild(item);
      }
      infoCard.appendChild(list);
    }

    // Save into Player Library toggle
    const saveCheckLabel = document.createElement('label');
    saveCheckLabel.className = 'nud-check';
    const saveCheck = document.createElement('input');
    saveCheck.type = 'checkbox';
    saveCheck.checked = saveToPlayer;
    saveCheck.disabled = isDownloading;
    saveCheck.addEventListener('change', () => {
      saveToPlayer = saveCheck.checked;
    });
    const saveSpan = document.createElement('span');
    saveSpan.textContent = 'Save directly into Player Videos library (offline playback)';
    saveCheckLabel.appendChild(saveCheck);
    saveCheckLabel.appendChild(saveSpan);
    infoCard.appendChild(saveCheckLabel);

    // Download CTA or Progress
    if (isDownloading) {
      const pWrap = document.createElement('div');
      pWrap.style.display = 'flex';
      pWrap.style.flexDirection = 'column';
      pWrap.style.gap = '8px';

      const track = document.createElement('div');
      track.className = 'nud-progress-track';
      const fill = document.createElement('div');
      fill.className = 'nud-progress-fill';
      fill.style.width = `${Math.max(4, progressPct)}%`;
      track.appendChild(fill);
      pWrap.appendChild(track);

      const st = document.createElement('div');
      st.className = 'nud-status';
      st.textContent = statusText || `Downloading HD video (${progressPct}%)...`;
      pWrap.appendChild(st);

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'nud-btn';
      cancelBtn.textContent = 'Cancel Download';
      cancelBtn.addEventListener('click', () => {
        if (pollTimer !== null) {
          window.clearInterval(pollTimer);
          pollTimer = null;
        }
        if (activeJobId) {
          void fetch(resolveApiUrl(`/api/video-url/job/${encodeURIComponent(activeJobId)}`), { method: 'DELETE' }).catch(() => {});
          activeJobId = null;
        }
        isDownloading = false;
        statusText = 'Download cancelled.';
        renderDynamic();
      });
      pWrap.appendChild(cancelBtn);
      infoCard.appendChild(pWrap);
    } else {
      const dlBtn = document.createElement('button');
      dlBtn.type = 'button';
      dlBtn.className = 'nud-btn nud-btn-primary';
      dlBtn.appendChild(makeSvg('download', 17));
      const dlTxt = document.createElement('span');
      dlTxt.textContent = 'Download HD Video';
      dlBtn.appendChild(dlTxt);
      dlBtn.addEventListener('click', () => void startDownload());
      infoCard.appendChild(dlBtn);
    }

    dynamicHost.appendChild(infoCard);

    // Completed Download Card
    if ((completedFile || completedFileUrl) && !isDownloading) {
      const doneCard = document.createElement('div');
      doneCard.className = 'nud-card';
      const doneLbl = document.createElement('div');
      doneLbl.className = 'nud-label';
      doneLbl.textContent = 'HD Video Ready';
      doneCard.appendChild(doneLbl);

      const doneInfo = document.createElement('div');
      doneInfo.className = 'nud-status';
      doneInfo.textContent = `${completedFile?.name || customTitle || 'video.mp4'} · ${completedLabel}`;
      doneCard.appendChild(doneInfo);

      const btnRow = document.createElement('div');
      btnRow.className = 'nud-row';
      btnRow.style.flexWrap = 'wrap';

      if (completedFile && deps.onPlayDownloadedFile) {
        const playNowBtn = document.createElement('button');
        playNowBtn.type = 'button';
        playNowBtn.className = 'nud-btn nud-btn-primary';
        playNowBtn.style.flex = '1';
        playNowBtn.appendChild(makeSvg('play', 16));
        const pt = document.createElement('span');
        pt.textContent = 'Play in Player';
        playNowBtn.appendChild(pt);
        playNowBtn.addEventListener('click', () => {
          const f = completedFile!;
          cleanup();
          deps.onPlayDownloadedFile?.(f);
        });
        btnRow.appendChild(playNowBtn);
      }

      const saveDevBtn = document.createElement('button');
      saveDevBtn.type = 'button';
      saveDevBtn.className = 'nud-btn';
      saveDevBtn.style.flex = '1';
      saveDevBtn.appendChild(makeSvg('download', 16));
      const st = document.createElement('span');
      st.textContent = 'Save Copy to Device';
      saveDevBtn.appendChild(st);
      saveDevBtn.addEventListener('click', () => {
        const href = completedObjectUrl || `${completedFileUrl}?download=1`;
        const a = document.createElement('a');
        a.href = href;
        a.download = completedFile?.name || `${customTitle || 'nexus-hd-video'}.mp4`;
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        a.remove();
        deps.onToast?.('Saving HD MP4 to device downloads...');
      });
      btnRow.appendChild(saveDevBtn);

      doneCard.appendChild(btnRow);
      dynamicHost.appendChild(doneCard);
    }
  }

  async function inspectUrl(raw: string): Promise<void> {
    const clean = raw.trim();
    if (!clean || isInspecting || isDownloading) return;
    isInspecting = true;
    errorMsg = '';
    inspected = null;
    completedFile = null;
    completedFileUrl = '';
    if (completedObjectUrl) {
      URL.revokeObjectURL(completedObjectUrl);
      completedObjectUrl = '';
    }
    renderDynamic();

    try {
      const res = await fetch(resolveApiUrl('/api/video-url/inspect'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: clean, profile }),
      });
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (!ct.includes('application/json')) {
        throw new Error('Server unreachable or returned an unexpected page. Check your backend connection.');
      }
      const data = (await res.json()) as InspectResponse;
      if (!res.ok || !data.ok || !Array.isArray(data.formats) || data.formats.length === 0) {
        throw new Error(data.error || 'No downloadable HD video stream found for that URL.');
      }
      inspected = data;
      customTitle = data.title || 'Downloaded Video';
      const chosen = pickDefaultFormatForPref(data.formats, qualityPref) || data.formats[0];
      selectedFormatId = chosen.id;
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : 'Unable to inspect video URL.';
    } finally {
      isInspecting = false;
      renderDynamic();
    }
  }

  async function startDownload(): Promise<void> {
    if (!inspected || isDownloading) return;
    const fmt = inspected.formats.find((f) => f.id === selectedFormatId) || inspected.formats[0];
    if (!fmt) return;

    errorMsg = '';
    isDownloading = true;
    progressPct = 4;
    statusText = `Preparing ${fmt.qualityTag} HD download...`;
    completedFile = null;
    completedFileUrl = '';
    if (completedObjectUrl) {
      URL.revokeObjectURL(completedObjectUrl);
      completedObjectUrl = '';
    }
    renderDynamic();

    try {
      const maxTargetHeight = qualityPref === 'best' ? 0 : Number(qualityPref) || 0;
      const startRes = await fetch(resolveApiUrl('/api/video-url/job'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          streamUrl: fmt.streamUrl,
          audioStreamUrl: fmt.audioStreamUrl,
          refererUrl: inspected.pageUrl,
          profile,
          kind: fmt.kind,
          title: customTitle || inspected.title,
          width: fmt.width,
          height: fmt.height,
          durationSec: fmt.durationSec || 0,
          maxTargetHeight,
        }),
      });
      const startData = (await startRes.json().catch(() => ({}))) as {
        ok?: boolean;
        jobId?: string;
        error?: string;
      };
      if (!startRes.ok || !startData.ok || !startData.jobId) {
        throw new Error(startData.error || 'Unable to start HD download job.');
      }

      const jobId = startData.jobId;
      activeJobId = jobId;

      const finalJob = await new Promise<JobStatusResponse>((resolve, reject) => {
        const poll = async () => {
          try {
            const jRes = await fetch(resolveApiUrl(`/api/video-url/job/${encodeURIComponent(jobId)}`));
            const jData = (await jRes.json().catch(() => ({}))) as JobStatusResponse;
            if (!jRes.ok) {
              throw new Error(jData.error || 'Download job lost.');
            }
            progressPct = jData.pct || 0;
            const dlMb = formatBytes(jData.downloadedBytes);
            const totMb = jData.totalBytes ? ` / ${formatBytes(jData.totalBytes)}` : '';
            statusText =
              jData.status === 'ready'
                ? 'Finalizing HD MP4...'
                : `${jData.qualityLabel || 'HD Video'} · ${jData.pct}%${dlMb ? ` (${dlMb}${totMb})` : ''}`;
            renderDynamic();

            if (jData.status === 'ready') {
              if (pollTimer !== null) {
                window.clearInterval(pollTimer);
                pollTimer = null;
              }
              resolve(jData);
            } else if (jData.status === 'error') {
              if (pollTimer !== null) {
                window.clearInterval(pollTimer);
                pollTimer = null;
              }
              reject(new Error(jData.error || 'Download failed.'));
            }
          } catch (err) {
            if (pollTimer !== null) {
              window.clearInterval(pollTimer);
              pollTimer = null;
            }
            reject(err);
          }
        };
        pollTimer = window.setInterval(() => void poll(), 600);
        void poll();
      });

      const fileEndpoint = resolveApiUrl(`/api/video-url/job/${encodeURIComponent(jobId)}/file`);
      completedFileUrl = fileEndpoint;
      completedLabel = [
        finalJob.height > 0 ? `${finalJob.height}p HD` : 'HD MP4',
        formatBytes(finalJob.totalBytes),
        formatDuration(finalJob.durationSec),
      ]
        .filter(Boolean)
        .join(' · ');

      if (saveToPlayer) {
        statusText = 'Saving HD video into NEXUS #1 Player...';
        progressPct = 98;
        renderDynamic();

        const blobRes = await fetch(resolveApiUrl(`/api/video-url/job/${encodeURIComponent(jobId)}/file`));
        if (!blobRes.ok) {
          throw new Error('Could not transfer downloaded HD MP4 into player.');
        }
        const blob = await blobRes.blob();
        const file = new File([blob], finalJob.fileName || 'nexus-hd-video.mp4', {
          type: 'video/mp4',
          lastModified: Date.now(),
        });
        completedFile = file;
        completedObjectUrl = URL.createObjectURL(file);

        deps.saveToVideosFolder?.(buildFileListFromFile(file));
        deps.onRecordDownload?.({
          url: fmt.streamUrl,
          title: finalJob.fileName,
          profile,
        });
        deps.onToast?.(`Saved ${finalJob.height > 0 ? `${finalJob.height}p HD` : 'HD'} video to Player!`);
      } else {
        const a = document.createElement('a');
        a.href = `${fileEndpoint}?download=1`;
        a.download = finalJob.fileName || 'nexus-hd-video.mp4';
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        a.remove();
        deps.onRecordDownload?.({
          url: fmt.streamUrl,
          title: finalJob.fileName,
          profile,
        });
        deps.onToast?.('Saving HD MP4 to device downloads...');
      }

      progressPct = 100;
      isDownloading = false;
      activeJobId = null;
      renderDynamic();
    } catch (err) {
      isDownloading = false;
      activeJobId = null;
      errorMsg = err instanceof Error ? err.message : 'Download failed.';
      renderDynamic();
    }
  }

  urlCard.addEventListener('submit', (e) => {
    e.preventDefault();
    void inspectUrl(urlInput.value);
  });

  document.body.appendChild(backdrop);
  renderDynamic();

  if (opts.autoInspect && urlInput.value.trim()) {
    void inspectUrl(urlInput.value);
  } else {
    setTimeout(() => urlInput.focus(), 30);
  }
}
