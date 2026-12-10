import { openLineColorModal } from './nexusLineTheme';
import { openLetterColorModal } from './nexusTextTheme';

/**
 * Most Played Feature & Timestamped Play-Count Engine for NEXUS #1
 * Tracks exact play counts across Songs, Audiobooks, and Videos over:
 * - This week (last 7 days)
 * - Current calendar month (e.g., December)
 * - All time
 */

export type MostPlayedPeriod = 'week' | 'month' | 'all';
export type MostPlayedMediaFilter = 'all' | 'audio' | 'video';

export interface MostPlayedFileLike {
  id: string;
  name: string;
  folderPath?: string;
  size: number;
  lastModified: number;
  category?: string;
  extension?: string;
  durationSec?: number;
}

export interface MostPlayedTrackMetaLike {
  id: string;
  title?: string;
  artist?: string;
  album?: string;
  duration?: number;
  coverUrl?: string;
  playCount?: number;
  lastPlayedAt?: number;
  isAudiobook?: boolean;
}

export interface MostPlayedVideoMetaLike {
  id: string;
  duration?: number;
  coverUrl?: string;
}

export interface MostPlayedDeps {
  audioEntries: MostPlayedFileLike[];
  videoEntries: MostPlayedFileLike[];
  trackMetaMap: Record<string, MostPlayedTrackMetaLike>;
  videoMetaMap: Record<string, MostPlayedVideoMetaLike>;
  onPlayAudio: (id: string, queueIds: string[]) => void;
  onPlayVideo: (entry: MostPlayedFileLike) => void;
  onToast: (msg: string) => void;
}

interface StoredPlayEntry {
  timestamps: number[];
  syncedAudioCount: number;
  videoCount: number;
  lastVideoAt: number;
}

const PLAY_LOG_KEY = 'nexus_play_log_v1';
const PERIOD_KEY = 'nexus_most_played_period_v1';

let playLogCache: Record<string, StoredPlayEntry> | null = null;
let activePeriod: MostPlayedPeriod = (() => {
  try {
    const saved = localStorage.getItem(PERIOD_KEY);
    if (saved === 'week' || saved === 'month' || saved === 'all') return saved;
  } catch {
    // ignore
  }
  return 'all';
})();
let activeMediaFilter: MostPlayedMediaFilter = 'all';
let searchQuery = '';
let stylesInjected = false;

function loadPlayLog(): Record<string, StoredPlayEntry> {
  if (playLogCache) return playLogCache;
  try {
    const raw = localStorage.getItem(PLAY_LOG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        playLogCache = parsed as Record<string, StoredPlayEntry>;
        return playLogCache;
      }
    }
  } catch {
    // ignore
  }
  playLogCache = {};
  return playLogCache;
}

function savePlayLog(): void {
  if (!playLogCache) return;
  try {
    localStorage.setItem(PLAY_LOG_KEY, JSON.stringify(playLogCache));
  } catch {
    // ignore storage quota
  }
}

function ensureEntry(id: string): StoredPlayEntry {
  const log = loadPlayLog();
  if (!log[id]) {
    log[id] = { timestamps: [], syncedAudioCount: 0, videoCount: 0, lastVideoAt: 0 };
  }
  return log[id];
}

export function syncAudioPlayCounts(
  audioEntries: MostPlayedFileLike[],
  trackMetaMap: Record<string, MostPlayedTrackMetaLike>
): boolean {
  const log = loadPlayLog();
  let changed = false;
  const now = Date.now();

  const seenIds = new Set<string>();
  for (const a of audioEntries) seenIds.add(a.id);
  for (const id of Object.keys(trackMetaMap)) seenIds.add(id);

  for (const id of seenIds) {
    const meta = trackMetaMap[id];
    const metaCount = Math.max(0, Math.floor(meta?.playCount || 0));
    const lastPlayedAt = meta?.lastPlayedAt || 0;
    const rec = log[id];

    if (!rec) {
      if (metaCount > 0 || lastPlayedAt > 0) {
        const ts: number[] = [];
        if (lastPlayedAt > 0 && metaCount > 0) {
          ts.push(lastPlayedAt);
        }
        log[id] = {
          timestamps: ts,
          syncedAudioCount: metaCount,
          videoCount: 0,
          lastVideoAt: 0,
        };
        changed = true;
      }
      continue;
    }

    if (metaCount > rec.syncedAudioCount) {
      const delta = Math.min(20, metaCount - rec.syncedAudioCount);
      const stamp = lastPlayedAt > 0 ? lastPlayedAt : now;
      for (let i = 0; i < delta; i += 1) {
        rec.timestamps.push(stamp);
      }
      if (rec.timestamps.length > 500) {
        rec.timestamps = rec.timestamps.slice(-500);
      }
      rec.syncedAudioCount = metaCount;
      changed = true;
    } else if (metaCount === 0 && rec.syncedAudioCount > 0 && lastPlayedAt === 0) {
      // Cleared playback history
      rec.timestamps = [];
      rec.syncedAudioCount = 0;
      changed = true;
    }
  }

  if (changed) savePlayLog();
  return changed;
}

export function recordVideoPlaySession(entryId: string): void {
  if (!entryId) return;
  const rec = ensureEntry(entryId);
  const now = Date.now();
  rec.videoCount = (rec.videoCount || 0) + 1;
  rec.lastVideoAt = now;
  rec.timestamps.push(now);
  if (rec.timestamps.length > 500) {
    rec.timestamps = rec.timestamps.slice(-500);
  }
  savePlayLog();
}

export function getVideoPlayCount(entryId: string): number {
  const rec = loadPlayLog()[entryId];
  return rec ? Math.max(rec.videoCount || 0, rec.timestamps.length) : 0;
}

export function clearVideoPlayLog(): void {
  const log = loadPlayLog();
  let changed = false;
  for (const id of Object.keys(log)) {
    if (log[id].videoCount > 0) {
      log[id].videoCount = 0;
      log[id].lastVideoAt = 0;
      log[id].timestamps = [];
      changed = true;
    }
  }
  if (changed) savePlayLog();
}

export function getPlayCountForPeriod(
  id: string,
  period: MostPlayedPeriod,
  metaPlayCount = 0,
  metaLastPlayedAt = 0
): number {
  const rec = loadPlayLog()[id];
  const allTime = Math.max(
    metaPlayCount || 0,
    rec?.syncedAudioCount || 0,
    rec?.videoCount || 0,
    rec?.timestamps.length || 0
  );
  if (period === 'all') return allTime;

  const now = new Date();
  const weekCutoff = now.getTime() - 7 * 86400_000;
  const curMonth = now.getMonth();
  const curYear = now.getFullYear();

  const stamps = rec?.timestamps || [];
  let count = 0;
  for (const ts of stamps) {
    if (period === 'week') {
      if (ts >= weekCutoff) count += 1;
    } else {
      const d = new Date(ts);
      if (d.getMonth() === curMonth && d.getFullYear() === curYear) count += 1;
    }
  }

  if (count === 0 && allTime > 0 && metaLastPlayedAt > 0) {
    if (period === 'week' && metaLastPlayedAt >= weekCutoff) {
      return 1;
    }
    if (period === 'month') {
      const d = new Date(metaLastPlayedAt);
      if (d.getMonth() === curMonth && d.getFullYear() === curYear) return 1;
    }
  }

  return count;
}

function getCurrentMonthLabel(): string {
  try {
    return new Intl.DateTimeFormat('en-US', { month: 'long' }).format(new Date());
  } catch {
    return 'This month';
  }
}

function formatTotalDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function stripExtension(name: string): string {
  return name.replace(/\.[^.]+$/, '');
}

function ensureMostPlayedStyles(): void {
  if (stylesInjected || typeof document === 'undefined') return;
  stylesInjected = true;
  const style = document.createElement('style');
  style.id = 'nexus-most-played-styles';
  style.textContent = `
    .nmp-wrap {
      display: flex;
      flex-direction: column;
      gap: 14px;
      padding: 14px 16px 28px;
      color: #f4f4f5;
      font-family: 'DM Sans', system-ui, -apple-system, sans-serif;
    }
    .nmp-head-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }
    .nmp-title {
      margin: 0;
      font-size: 20px;
      font-weight: 700;
      letter-spacing: -0.02em;
      color: #ffffff;
    }
    .nmp-period-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 10px;
    }
    .nmp-period-card {
      position: relative;
      min-height: 76px;
      border-radius: 16px;
      border: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.10));
      background: rgba(255, 255, 255, 0.035);
      color: rgba(212, 212, 216, 0.78);
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 4px;
      padding: 10px 8px 14px;
      cursor: pointer;
      transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease;
    }
    .nmp-period-card:hover {
      background: rgba(255, 255, 255, 0.07);
      border-color: var(--nexus-line-strong, rgba(255, 255, 255, 0.22));
    }
    .nmp-period-card[data-active="true"] {
      background: rgba(255, 255, 255, 0.09);
      border-color: var(--nexus-line-active, rgba(255, 255, 255, 0.34));
      color: #ffffff;
    }
    .nmp-period-card[data-active="true"]::after {
      content: "";
      position: absolute;
      left: 16px;
      right: 16px;
      bottom: 8px;
      height: 3px;
      border-radius: 999px;
      background: var(--nexus-line-hex, #ffffff);
    }
    .nmp-period-label {
      font-size: 13.5px;
      font-weight: 600;
      letter-spacing: -0.01em;
    }
    .nmp-period-sub {
      font-size: 11px;
      font-variant-numeric: tabular-nums;
      color: rgba(161, 161, 170, 0.85);
    }
    .nmp-stats-bar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 4px 2px;
    }
    .nmp-stats-text {
      display: inline-flex;
      align-items: center;
      gap: 10px;
      font-size: 13px;
      font-variant-numeric: tabular-nums;
      color: rgba(212, 212, 216, 0.85);
    }
    .nmp-stats-clock {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      color: rgba(161, 161, 170, 0.9);
    }
    .nmp-actions {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .nmp-chip-group {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 3px;
      border-radius: 12px;
      border: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.1));
      background: rgba(255, 255, 255, 0.03);
    }
    .nmp-chip-btn {
      min-height: 30px;
      padding: 0 10px;
      border-radius: 9px;
      border: none;
      background: transparent;
      color: rgba(212, 212, 216, 0.72);
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
    }
    .nmp-chip-btn[data-active="true"] {
      background: rgba(255, 255, 255, 0.14);
      color: #ffffff;
    }
    .nmp-shuffle-btn {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      min-height: 36px;
      padding: 0 14px;
      border-radius: 12px;
      border: 1px solid var(--nexus-line-strong, rgba(255, 255, 255, 0.16));
      background: rgba(255, 255, 255, 0.07);
      color: #ffffff;
      font-size: 12.5px;
      font-weight: 600;
      cursor: pointer;
      transition: background-color 140ms ease;
    }
    .nmp-shuffle-btn:hover {
      background: rgba(255, 255, 255, 0.14);
    }
    .nmp-search-box {
      display: flex;
      align-items: center;
      gap: 9px;
      min-height: 42px;
      padding: 0 12px;
      border-radius: 12px;
      border: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.1));
      background: rgba(255, 255, 255, 0.04);
      color: rgba(161, 161, 170, 0.9);
    }
    .nmp-search-input {
      flex: 1;
      min-width: 0;
      border: none;
      background: transparent;
      color: #ffffff;
      font-size: 13.5px;
      outline: none;
    }
    .nmp-list {
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .nmp-row {
      display: flex;
      align-items: center;
      gap: 12px;
      min-height: 64px;
      padding: 8px 10px;
      border-radius: 14px;
      border: 1px solid transparent;
      background: transparent;
      cursor: pointer;
      text-align: left;
      color: inherit;
      width: 100%;
      transition: background-color 140ms ease, border-color 140ms ease;
    }
    .nmp-row:hover {
      background: rgba(255, 255, 255, 0.055);
      border-color: var(--nexus-line-mid, rgba(255, 255, 255, 0.09));
    }
    .nmp-thumb {
      width: 46px;
      height: 46px;
      border-radius: 11px;
      border: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.12));
      background: rgba(255, 255, 255, 0.05);
      overflow: hidden;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      color: rgba(228, 228, 231, 0.9);
    }
    .nmp-thumb img {
      width: 100%;
      height: 100%;
      object-fit: cover;
    }
    .nmp-meta {
      flex: 1;
      min-width: 0;
    }
    .nmp-row-title {
      font-size: 15px;
      font-weight: 600;
      color: #ffffff;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .nmp-row-sub {
      margin-top: 2px;
      font-size: 12px;
      color: rgba(161, 161, 170, 0.9);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .nmp-right {
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      justify-content: center;
      gap: 4px;
      flex-shrink: 0;
    }
    .nmp-count-badge {
      min-width: 30px;
      height: 26px;
      padding: 0 8px;
      border-radius: 7px;
      border: 1px solid var(--nexus-line-strong, rgba(255, 255, 255, 0.24));
      background: rgba(255, 255, 255, 0.16);
      color: #ffffff;
      font-size: 12.5px;
      font-weight: 700;
      font-variant-numeric: tabular-nums;
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }
    .nmp-dur {
      font-size: 11.5px;
      font-variant-numeric: tabular-nums;
      color: rgba(161, 161, 170, 0.85);
    }
    .nmp-empty {
      margin-top: 12px;
      padding: 36px 20px;
      border-radius: 20px;
      border: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.09));
      background: rgba(255, 255, 255, 0.03);
      text-align: center;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 10px;
    }
    .nmp-empty-title {
      font-size: 15px;
      font-weight: 600;
      color: #f4f4f5;
    }
    .nmp-empty-sub {
      max-width: 280px;
      font-size: 13px;
      line-height: 1.45;
      color: rgba(161, 161, 170, 0.85);
    }
  `;
  document.head.appendChild(style);
}

function makeSvg(kind: 'clock' | 'shuffle' | 'search' | 'music' | 'video' | 'chart', size = 16): SVGSVGElement {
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

  const add = (tag: string, attrs: Record<string, string>) => {
    const el = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    svg.appendChild(el);
  };

  if (kind === 'clock') {
    add('circle', { cx: '12', cy: '12', r: '9' });
    add('polyline', { points: '12 7 12 12 15.5 14' });
  } else if (kind === 'shuffle') {
    add('polyline', { points: '16 3 21 3 21 8' });
    add('line', { x1: '4', y1: '20', x2: '21', y2: '3' });
    add('polyline', { points: '21 16 21 21 16 21' });
    add('line', { x1: '15', y1: '15', x2: '21', y2: '21' });
    add('line', { x1: '4', y1: '4', x2: '9', y2: '9' });
  } else if (kind === 'search') {
    add('circle', { cx: '11', cy: '11', r: '8' });
    add('line', { x1: '21', y1: '21', x2: '16.65', y2: '16.65' });
  } else if (kind === 'music') {
    add('path', { d: 'M9 18V5l12-2v13' });
    add('circle', { cx: '6', cy: '18', r: '3' });
    add('circle', { cx: '18', cy: '16', r: '3' });
  } else if (kind === 'video') {
    add('rect', { x: '2', y: '5', width: '15', height: '14', rx: '2' });
    add('path', { d: 'm17 10 5-3v10l-5-3Z' });
  } else if (kind === 'chart') {
    add('line', { x1: '6', y1: '20', x2: '6', y2: '12' });
    add('line', { x1: '12', y1: '20', x2: '12', y2: '4' });
    add('line', { x1: '18', y1: '20', x2: '18', y2: '9' });
  }
  return svg;
}

interface RankedPlayItem {
  kind: 'audio' | 'video';
  entry: MostPlayedFileLike;
  title: string;
  subtitle: string;
  coverUrl?: string;
  durationSec: number;
  count: number;
  allTimeCount: number;
  lastPlayedAt: number;
}

export function renderMostPlayedView(
  container: HTMLElement,
  deps: MostPlayedDeps,
  opts?: { hideHeading?: boolean }
): void {
  ensureMostPlayedStyles();
  syncAudioPlayCounts(deps.audioEntries, deps.trackMetaMap);

  const buildItemsForPeriod = (period: MostPlayedPeriod, mediaFilter: MostPlayedMediaFilter): RankedPlayItem[] => {
    const items: RankedPlayItem[] = [];

    if (mediaFilter !== 'video') {
      for (const audio of deps.audioEntries) {
        const meta = deps.trackMetaMap[audio.id];
        const allCount = getPlayCountForPeriod(audio.id, 'all', meta?.playCount || 0, meta?.lastPlayedAt || 0);
        const count = getPlayCountForPeriod(audio.id, period, meta?.playCount || 0, meta?.lastPlayedAt || 0);
        if (count <= 0) continue;
        const folderName = audio.folderPath ? audio.folderPath.split('/').pop() || 'Internal Storage' : 'Internal Storage';
        const artist = meta?.artist || '<unknown>';
        const album = meta?.album || folderName;
        items.push({
          kind: 'audio',
          entry: audio,
          title: meta?.title || stripExtension(audio.name),
          subtitle: [artist, album].filter(Boolean).join(' · '),
          coverUrl: meta?.coverUrl,
          durationSec: meta?.duration || audio.durationSec || 0,
          count,
          allTimeCount: allCount,
          lastPlayedAt: meta?.lastPlayedAt || 0,
        });
      }
    }

    if (mediaFilter !== 'audio') {
      for (const vid of deps.videoEntries) {
        const meta = deps.videoMetaMap[vid.id];
        const logRec = loadPlayLog()[vid.id];
        const allCount = getPlayCountForPeriod(vid.id, 'all', 0, logRec?.lastVideoAt || 0);
        const count = getPlayCountForPeriod(vid.id, period, 0, logRec?.lastVideoAt || 0);
        if (count <= 0) continue;
        const folderName = vid.folderPath ? vid.folderPath.split('/').pop() || 'Videos' : 'Videos';
        items.push({
          kind: 'video',
          entry: vid,
          title: stripExtension(vid.name),
          subtitle: `Video · ${folderName}`,
          coverUrl: meta?.coverUrl,
          durationSec: meta?.duration || vid.durationSec || 0,
          count,
          allTimeCount: allCount,
          lastPlayedAt: logRec?.lastVideoAt || 0,
        });
      }
    }

    items.sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      if (b.allTimeCount !== a.allTimeCount) return b.allTimeCount - a.allTimeCount;
      return b.lastPlayedAt - a.lastPlayedAt;
    });

    return items;
  };

  container.innerHTML = '';
  const wrap = document.createElement('div');
  wrap.className = 'nmp-wrap';
  container.appendChild(wrap);

  if (!opts?.hideHeading) {
    const headRow = document.createElement('div');
    headRow.className = 'nmp-head-row';
    const title = document.createElement('h2');
    title.className = 'nmp-title';
    title.textContent = 'Most played';
    headRow.appendChild(title);

    const btnGroup = document.createElement('div');
    btnGroup.style.cssText = 'display:flex;align-items:center;gap:6px;flex-wrap:wrap;';

    const letterBtn = document.createElement('button');
    letterBtn.type = 'button';
    letterBtn.className = 'nmp-shuffle-btn';
    letterBtn.style.minHeight = '32px';
    letterBtn.style.padding = '0 10px';
    letterBtn.style.whiteSpace = 'nowrap';
    const letterDot = document.createElement('span');
    letterDot.style.cssText =
      'width:14px;height:14px;border-radius:9999px;background:rgba(255,255,255,0.08);border:1px solid var(--nexus-text-hex, #ffffff);color:var(--nexus-text-hex, #ffffff);display:inline-flex;align-items:center;justify-content:center;font-size:9px;font-weight:700;line-height:1;';
    letterDot.setAttribute('data-nexus-letter-keep', 'true');
    letterDot.textContent = 'A';
    const llbl = document.createElement('span');
    llbl.textContent = 'Letter Color';
    letterBtn.appendChild(letterDot);
    letterBtn.appendChild(llbl);
    letterBtn.addEventListener('click', () => openLetterColorModal());
    btnGroup.appendChild(letterBtn);

    const colorBtn = document.createElement('button');
    colorBtn.type = 'button';
    colorBtn.className = 'nmp-shuffle-btn';
    colorBtn.style.minHeight = '32px';
    colorBtn.style.padding = '0 10px';
    colorBtn.style.whiteSpace = 'nowrap';
    const dot = document.createElement('span');
    dot.style.cssText =
      'width:10px;height:10px;border-radius:9999px;background:var(--nexus-line-hex, #ffffff);border:1px solid rgba(255,255,255,0.45);';
    const clbl = document.createElement('span');
    clbl.textContent = 'Line Color';
    colorBtn.appendChild(dot);
    colorBtn.appendChild(clbl);
    colorBtn.addEventListener('click', () => openLineColorModal());
    btnGroup.appendChild(colorBtn);

    headRow.appendChild(btnGroup);

    wrap.appendChild(headRow);
  }

  // 3 Time Period Cards: This week · Current Month · All time
  const periodGrid = document.createElement('div');
  periodGrid.className = 'nmp-period-grid';

  const weekCount = buildItemsForPeriod('week', activeMediaFilter).length;
  const monthCount = buildItemsForPeriod('month', activeMediaFilter).length;
  const allCount = buildItemsForPeriod('all', activeMediaFilter).length;

  const periodDefs: Array<{ id: MostPlayedPeriod; label: string; sub: string }> = [
    { id: 'week', label: 'This week', sub: `${weekCount} played` },
    { id: 'month', label: getCurrentMonthLabel(), sub: `${monthCount} played` },
    { id: 'all', label: 'All time', sub: `${allCount} played` },
  ];

  for (const p of periodDefs) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'nmp-period-card';
    card.setAttribute('data-active', String(activePeriod === p.id));

    const lbl = document.createElement('span');
    lbl.className = 'nmp-period-label';
    lbl.textContent = p.label;

    const sub = document.createElement('span');
    sub.className = 'nmp-period-sub';
    sub.textContent = p.sub;

    card.appendChild(lbl);
    card.appendChild(sub);
    card.addEventListener('click', () => {
      activePeriod = p.id;
      try {
        localStorage.setItem(PERIOD_KEY, p.id);
      } catch {
        // ignore
      }
      renderMostPlayedView(container, deps, opts);
    });
    periodGrid.appendChild(card);
  }
  wrap.appendChild(periodGrid);

  const ranked = buildItemsForPeriod(activePeriod, activeMediaFilter);
  const q = searchQuery.trim().toLowerCase();
  const visible = q
    ? ranked.filter(
        (it) => it.title.toLowerCase().includes(q) || it.subtitle.toLowerCase().includes(q)
      )
    : ranked;

  const totalSec = visible.reduce((sum, it) => sum + (it.durationSec || 0), 0);
  const totalPlays = visible.reduce((sum, it) => sum + it.count, 0);

  // Stats & Shuffle Bar
  const statsBar = document.createElement('div');
  statsBar.className = 'nmp-stats-bar';

  const statsText = document.createElement('div');
  statsText.className = 'nmp-stats-text';
  const countSpan = document.createElement('span');
  const itemUnit = activeMediaFilter === 'video' ? (visible.length === 1 ? 'video' : 'videos') : visible.length === 1 ? 'song' : 'songs';
  countSpan.textContent = `${visible.length} ${itemUnit} · ${totalPlays} plays`;
  statsText.appendChild(countSpan);

  if (totalSec > 0) {
    const clockSpan = document.createElement('span');
    clockSpan.className = 'nmp-stats-clock';
    clockSpan.appendChild(makeSvg('clock', 14));
    const durTxt = document.createElement('span');
    durTxt.textContent = formatTotalDuration(totalSec);
    clockSpan.appendChild(durTxt);
    statsText.appendChild(clockSpan);
  }
  statsBar.appendChild(statsText);

  const actions = document.createElement('div');
  actions.className = 'nmp-actions';

  if (deps.videoEntries.length > 0) {
    const chips = document.createElement('div');
    chips.className = 'nmp-chip-group';
    for (const f of [
      { id: 'all', label: 'All' },
      { id: 'audio', label: 'Songs' },
      { id: 'video', label: 'Videos' },
    ] as const) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'nmp-chip-btn';
      btn.setAttribute('data-active', String(activeMediaFilter === f.id));
      btn.textContent = f.label;
      btn.addEventListener('click', () => {
        activeMediaFilter = f.id;
        renderMostPlayedView(container, deps, opts);
      });
      chips.appendChild(btn);
    }
    actions.appendChild(chips);
  }

  const audioIds = visible.filter((x) => x.kind === 'audio').map((x) => x.entry.id);
  if (audioIds.length > 0) {
    const shufBtn = document.createElement('button');
    shufBtn.type = 'button';
    shufBtn.className = 'nmp-shuffle-btn';
    shufBtn.appendChild(makeSvg('shuffle', 15));
    const shufTxt = document.createElement('span');
    shufTxt.textContent = 'Shuffle';
    shufBtn.appendChild(shufTxt);
    shufBtn.addEventListener('click', () => {
      const shuffled = [...audioIds];
      for (let i = shuffled.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
      }
      deps.onPlayAudio(shuffled[0], shuffled);
    });
    actions.appendChild(shufBtn);
  }

  statsBar.appendChild(actions);
  wrap.appendChild(statsBar);

  // Search box
  const searchBox = document.createElement('div');
  searchBox.className = 'nmp-search-box';
  searchBox.appendChild(makeSvg('search', 16));
  const searchInp = document.createElement('input');
  searchInp.type = 'text';
  searchInp.className = 'nmp-search-input';
  searchInp.placeholder = 'Search in this list...';
  searchInp.value = searchQuery;
  searchBox.appendChild(searchInp);
  wrap.appendChild(searchBox);

  const listWrap = document.createElement('div');
  listWrap.className = 'nmp-list';
  wrap.appendChild(listWrap);

  const renderRows = () => {
    listWrap.innerHTML = '';
    const filterQ = searchQuery.trim().toLowerCase();
    const rows = filterQ
      ? ranked.filter(
          (it) => it.title.toLowerCase().includes(filterQ) || it.subtitle.toLowerCase().includes(filterQ)
        )
      : ranked;

    if (rows.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'nmp-empty';
      const ico = document.createElement('div');
      ico.style.opacity = '0.75';
      ico.appendChild(makeSvg('chart', 28));
      const et = document.createElement('div');
      et.className = 'nmp-empty-title';
      et.textContent = filterQ
        ? 'No matching played tracks'
        : `No plays recorded for ${periodDefs.find((p) => p.id === activePeriod)?.label || 'this period'} yet`;
      const es = document.createElement('div');
      es.className = 'nmp-empty-sub';
      es.textContent = filterQ
        ? 'Try a different song, artist, or video name.'
        : 'Play any song, audiobook, or video and your exact play counts will appear here automatically.';
      empty.appendChild(ico);
      empty.appendChild(et);
      empty.appendChild(es);

      if (!filterQ && activePeriod !== 'all' && allCount > 0) {
        const sw = document.createElement('button');
        sw.type = 'button';
        sw.className = 'nmp-shuffle-btn';
        sw.textContent = `Show All time (${allCount})`;
        sw.addEventListener('click', () => {
          activePeriod = 'all';
          renderMostPlayedView(container, deps, opts);
        });
        empty.appendChild(sw);
      }

      listWrap.appendChild(empty);
      return;
    }

    const rowAudioQueue = rows.filter((r) => r.kind === 'audio').map((r) => r.entry.id);

    for (const item of rows) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'nmp-row';

      const thumb = document.createElement('div');
      thumb.className = 'nmp-thumb';
      if (item.coverUrl) {
        const img = document.createElement('img');
        img.src = item.coverUrl;
        img.alt = item.title;
        img.loading = 'lazy';
        thumb.appendChild(img);
      } else {
        thumb.appendChild(makeSvg(item.kind === 'video' ? 'video' : 'music', 20));
      }
      row.appendChild(thumb);

      const meta = document.createElement('div');
      meta.className = 'nmp-meta';
      const rt = document.createElement('div');
      rt.className = 'nmp-row-title';
      rt.textContent = item.title;
      const rs = document.createElement('div');
      rs.className = 'nmp-row-sub';
      rs.textContent = item.subtitle;
      meta.appendChild(rt);
      meta.appendChild(rs);
      row.appendChild(meta);

      const right = document.createElement('div');
      right.className = 'nmp-right';

      const badge = document.createElement('span');
      badge.className = 'nmp-count-badge';
      badge.title = `Played ${item.count} ${item.count === 1 ? 'time' : 'times'}`;
      badge.textContent = String(item.count);
      right.appendChild(badge);

      if (item.durationSec > 0) {
        const dur = document.createElement('span');
        dur.className = 'nmp-dur';
        dur.textContent = formatTotalDuration(item.durationSec);
        right.appendChild(dur);
      }
      row.appendChild(right);

      row.addEventListener('click', () => {
        if (item.kind === 'audio') {
          deps.onPlayAudio(item.entry.id, rowAudioQueue.length ? rowAudioQueue : [item.entry.id]);
        } else {
          deps.onPlayVideo(item.entry);
        }
      });

      listWrap.appendChild(row);
    }
  };

  searchInp.addEventListener('input', () => {
    searchQuery = searchInp.value;
    renderRows();
  });

  renderRows();
}
