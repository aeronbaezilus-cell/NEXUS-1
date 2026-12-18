/**
 * Transparent 7-Feature Quick Hub for NEXUS #1
 * Features: Video, Folders, Favorites, Downloads, History, Playlist, Private
 * Visual language: Transparent monochrome frosted dark glass, crisp strokes, zero bright colors.
 */

import {
  clearVideoPlayLog,
  recordVideoPlaySession,
  renderMostPlayedView,
  syncAudioPlayCounts,
} from './nexusMostPlayed';
import { initLineTheme, openLineColorModal } from './nexusLineTheme';
import { initLetterTheme, openLetterColorModal } from './nexusTextTheme';
import {
  ACCENT_SWATCHES,
  applyDiyPreset,
  getDiyTheme,
  initDiyTheme,
  openDiyThemeModal,
  resetDefaultTheme,
  setDiyAccentColor,
} from './nexusDiyTheme';
import { openVideoToMp3Modal } from './nexusVideoToMp3';
import { openDataSaverModal } from './nexusDataSaver';
import { initNexusFileOpener, requestSetAsMainOpener } from './nexusFileOpener';
import { initPcWorkflow, openPcWorkflowModal } from './nexusPcWorkflow';
import {
  clearMediaProgress,
  formatResumeTimestamp,
  getMediaProgressEntry,
  getSavedResumeSec,
  hydrateTrackMetaMap,
  saveMediaProgress,
} from './nexusMediaProgress';
import {
  addSongsToClock,
  getClockSongsCount,
  initNexusClock,
  mountHeaderClock,
  openClockModal,
  openFullClockScreen,
} from './nexusClock';

export type HubSectionId =
  | 'video'
  | 'folders'
  | 'favorites'
  | 'downloads'
  | 'history'
  | 'playlist'
  | 'private'
  | 'clock';

export interface HubFileEntry {
  id: string;
  name: string;
  relativePath?: string;
  folderPath?: string;
  size: number;
  lastModified: number;
  mimeType?: string;
  category?: string;
  extension?: string;
  nativeUrl?: string;
  nativePath?: string;
  durationSec?: number;
  file?: File;
}

export interface HubTrackMeta {
  id: string;
  title?: string;
  artist?: string;
  album?: string;
  duration?: number;
  coverUrl?: string;
  isFavorite?: boolean;
  lastPlayedAt?: number;
  playCount?: number;
  isAudiobook?: boolean;
  addedAt?: number;
  importedAt?: number;
}

export interface HubVideoMeta {
  id: string;
  videoWidth?: number;
  videoHeight?: number;
  duration?: number;
  coverUrl?: string;
}

export interface HubPdfState {
  id: string;
  starred?: boolean;
  lastOpenedAt?: number;
  lastLeftAt?: number;
  currentPage?: number;
  totalPages?: number;
}

export interface HubPlaylist {
  id: string;
  name: string;
  trackIds: string[];
  createdAt?: number;
  isSmart?: boolean;
  smartRule?: { groupBy: string; value: string };
}

export interface HubAppSnapshot {
  allEntries: HubFileEntry[];
  audioEntries: HubFileEntry[];
  videoEntries: HubFileEntry[];
  pdfEntries: HubFileEntry[];
  folders: string[];
  trackMetaMap: Record<string, HubTrackMeta>;
  videoMetaMap: Record<string, HubVideoMeta>;
  pdfStates: Record<string, HubPdfState>;
  playlists: HubPlaylist[];
  gestureLockEnabled: boolean;
  lockSensitiveFolders: boolean;
  lockedFolderPaths: string[];
  isSecurityUnlocked: boolean;
  activeWorkspace: string;
  wallpaperActive?: boolean;
  setWorkspace: (ws: string) => void;
  playAudioTrack: (id: string, queueIds?: string[]) => void;
  toggleSongFavorite: (id: string) => void;
  openPdf: (entry: HubFileEntry) => void;
  togglePdfStar: (id: string) => void;
  createPlaylist: (name: string) => void;
  createPlaylistWithTracks: (name: string, trackIds: string[]) => void;
  addTrackToPlaylist: (playlistId: string, trackId: string) => void;
  removeTrackFromPlaylist: (playlistId: string, trackId: string) => void;
  deletePlaylist: (playlistId: string) => void;
  clearRecentlyPlayed: () => void;
  openGestureSecurity: () => void;
  requestUnlockFolder: (title: string, subtitle: string, onSuccess: () => void) => void;
  toggleFolderSensitive: (folderPath: string) => void;
  lockNow: () => void;
  openPermissions: () => void;
  uploadToFolder: (folderPath: string, files: FileList, opts?: { allowVideos?: boolean }) => void;
  createFolder: (parentPath: string, name: string) => void;
  getVideoFile?: (entry: HubFileEntry) => Promise<File | Blob | null>;
  injectAndOpenEntry?: (entry: HubFileEntry) => void;
  onExportStandaloneHtml?: () => void;
  onExportBackup?: () => void;
  onImportBackupFile?: (file: File) => void;
  openFolderPicker?: () => void;
  addAllVideos?: () => void;
  showToast: (msg: string) => void;
}

export interface HubDeControls {
  activeTab: string;
  setTab: (tab: string) => void;
  openVideo: (entry: HubFileEntry) => void;
  openFolder?: (folderPath: string) => void;
}

export interface HubEdControls {
  openFolder: (folderPath: string) => void;
  setFilter: (filter: string) => void;
  openVideo: (entry: HubFileEntry) => void;
}

interface VideoHistoryRecord {
  id: string;
  name: string;
  folderPath: string;
  relativePath: string;
  playedAt: number;
  positionSec: number;
  durationSec: number;
}

const VIDEO_FAVS_KEY = 'nexus_video_favorites_v1';
const VIDEO_HISTORY_KEY = 'nexus_video_history_v1';
const COLLAPSED_KEY = 'nexus_quick_hub_collapsed_v1';

const SECTIONS: Array<{ id: HubSectionId; label: string }> = [
  { id: 'video', label: 'Video' },
  { id: 'folders', label: 'Folders' },
  { id: 'favorites', label: 'Favorites' },
  { id: 'downloads', label: 'Downloads' },
  { id: 'history', label: 'History' },
  { id: 'playlist', label: 'Playlist' },
  { id: 'private', label: 'Private' },
  { id: 'clock', label: 'Clock' },
];

let appState: HubAppSnapshot | null = null;
let deControls: HubDeControls | null = null;
let edControls: HubEdControls | null = null;
let pendingVideoEntry: HubFileEntry | null = null;
let pendingAudioMatch: { id: string; name: string; size: number } | null = null;
let pendingEdFolder: { path: string; filter?: string } | null = null;

let activeModalSection: HubSectionId | null = null;
let modalSearchQuery = '';
let showPageSearch = false;
let modalSubFilter = 'all';
let expandedPlaylistId: string | null = null;
let showNewPlaylistForm = false;
let selectedNewPlaylistTracks = new Set<string>();
let showNewFolderForm = false;

let modalRootEl: HTMLDivElement | null = null;
const mountedTileHosts = new Set<HTMLElement>();
const favChangeListeners = new Set<() => void>();
let lastHistoryRecordAt = 0;
let lastHistoryId = '';
let lastHistoryPos = -1;
let lastVideoPlaySessionId = '';
let lastVideoPlayMaxPos = 0;
let historyPersistTimer: number | null = null;
let lastStateSignature = '';

function loadJsonSet(key: string): Set<string> {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

function saveJsonSet(key: string, set: Set<string>): void {
  try {
    localStorage.setItem(key, JSON.stringify(Array.from(set)));
  } catch {
    // ignore storage errors
  }
}

function loadVideoHistory(): VideoHistoryRecord[] {
  try {
    const raw = localStorage.getItem(VIDEO_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveVideoHistory(items: VideoHistoryRecord[], defer = false): void {
  const flush = () => {
    try {
      localStorage.setItem(VIDEO_HISTORY_KEY, JSON.stringify(items.slice(0, 200)));
    } catch {
      // ignore storage errors
    }
  };
  if (!defer) {
    if (historyPersistTimer !== null) {
      window.clearTimeout(historyPersistTimer);
      historyPersistTimer = null;
    }
    flush();
    return;
  }
  if (historyPersistTimer !== null) {
    window.clearTimeout(historyPersistTimer);
  }
  historyPersistTimer = window.setTimeout(() => {
    historyPersistTimer = null;
    flush();
  }, 600);
}

function isHubCollapsed(): boolean {
  try {
    return localStorage.getItem(COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

function setHubCollapsed(val: boolean): void {
  try {
    localStorage.setItem(COLLAPSED_KEY, val ? '1' : '0');
  } catch {
    // ignore
  }
}

let videoFavorites = loadJsonSet(VIDEO_FAVS_KEY);
let videoHistory = loadVideoHistory();

function normalizeFolderPath(p?: string): string {
  const clean = (p || '').replace(/^\/+|\/+$/g, '');
  if (!clean || clean === 'Internal Storage') return '';
  if (clean.startsWith('Internal Storage/')) return clean.slice(17);
  return clean;
}

function isEntryInLockedFolders(entry: HubFileEntry, lockedPaths: string[]): boolean {
  if (!lockedPaths.length) return false;
  const fp = normalizeFolderPath(entry.folderPath);
  const rp = normalizeFolderPath(entry.relativePath);
  for (const locked of lockedPaths) {
    const norm = normalizeFolderPath(locked);
    if (!norm) continue;
    if (fp === norm || fp.startsWith(norm + '/') || rp.startsWith(norm + '/')) {
      return true;
    }
  }
  return false;
}

function isFolderLocked(folderPath: string, lockedPaths: string[]): boolean {
  const normFolder = normalizeFolderPath(folderPath);
  if (!normFolder) return false;
  for (const locked of lockedPaths) {
    const norm = normalizeFolderPath(locked);
    if (!norm) continue;
    if (normFolder === norm || normFolder.startsWith(norm + '/')) return true;
  }
  return false;
}

function getAllUniqueFiles(): HubFileEntry[] {
  if (!appState) return [];
  const map = new Map<string, HubFileEntry>();
  for (const e of appState.allEntries) map.set(e.id, e);
  for (const e of appState.videoEntries) if (!map.has(e.id)) map.set(e.id, e);
  for (const e of appState.audioEntries) if (!map.has(e.id)) map.set(e.id, e);
  for (const e of appState.pdfEntries) if (!map.has(e.id)) map.set(e.id, e);
  return Array.from(map.values());
}

function getVisibleFiles(): HubFileEntry[] {
  const all = getAllUniqueFiles();
  if (!appState) return all;
  const shouldHide =
    appState.gestureLockEnabled &&
    appState.lockSensitiveFolders &&
    !appState.isSecurityUnlocked &&
    appState.lockedFolderPaths.length > 0;
  if (!shouldHide) return all;
  return all.filter((e) => !isEntryInLockedFolders(e, appState!.lockedFolderPaths));
}

function isDownloadFile(entry: HubFileEntry): boolean {
  const target = `${entry.folderPath || ''}/${entry.relativePath || ''}`;
  return /(^|\/)downloads?(\/|$)/i.test(target);
}

function getVideoEntriesVisible(): HubFileEntry[] {
  if (!appState) return [];
  const map = new Map<string, HubFileEntry>();
  const shouldHide =
    appState.gestureLockEnabled &&
    appState.lockSensitiveFolders &&
    !appState.isSecurityUnlocked &&
    appState.lockedFolderPaths.length > 0;
  for (const e of appState.videoEntries) {
    if (!shouldHide || !isEntryInLockedFolders(e, appState.lockedFolderPaths)) {
      map.set(e.id, e);
    }
  }
  for (const e of appState.allEntries) {
    if (e.category === 'video' && !map.has(e.id)) {
      if (!shouldHide || !isEntryInLockedFolders(e, appState.lockedFolderPaths)) {
        map.set(e.id, e);
      }
    }
  }
  return Array.from(map.values());
}

function getUniqueFolderList(): Array<{
  path: string;
  name: string;
  count: number;
  videoCount: number;
  audioCount: number;
  locked: boolean;
}> {
  if (!appState) return [];
  const visible = getVisibleFiles();
  const counts = new Map<string, { total: number; video: number; audio: number }>();
  const addFolder = (rawPath: string) => {
    const p = normalizeFolderPath(rawPath);
    if (!p) return;
    if (!counts.has(p)) counts.set(p, { total: 0, video: 0, audio: 0 });
  };
  for (const f of appState.folders) addFolder(f);
  for (const e of visible) {
    const p = normalizeFolderPath(e.folderPath);
    if (!p) continue;
    addFolder(p);
    const cur = counts.get(p)!;
    cur.total += 1;
    if (e.category === 'video') cur.video += 1;
    if (e.category === 'audio') cur.audio += 1;
  }
  const lockedPaths = appState.lockedFolderPaths || [];
  const hideLockedFolders =
    appState.gestureLockEnabled && appState.lockSensitiveFolders && !appState.isSecurityUnlocked;

  const out: Array<{
    path: string;
    name: string;
    count: number;
    videoCount: number;
    audioCount: number;
    locked: boolean;
  }> = [];

  for (const [p, stat] of counts.entries()) {
    const locked = isFolderLocked(p, lockedPaths);
    if (locked && hideLockedFolders && stat.total === 0) {
      // still show locked folder entry as locked so user can unlock or see count
    }
    const parts = p.split('/');
    out.push({
      path: p,
      name: parts[parts.length - 1] || p,
      count: stat.total,
      videoCount: stat.video,
      audioCount: stat.audio,
      locked,
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

function getFavoriteItems(): Array<{
  kind: 'audio' | 'video' | 'pdf';
  entry: HubFileEntry;
  title: string;
  subtitle: string;
}> {
  if (!appState) return [];
  const visible = getVisibleFiles();
  const items: Array<{
    kind: 'audio' | 'video' | 'pdf';
    entry: HubFileEntry;
    title: string;
    subtitle: string;
  }> = [];
  const seen = new Set<string>();

  for (const e of visible) {
    if (seen.has(e.id)) continue;
    if (e.category === 'video' && videoFavorites.has(e.id)) {
      seen.add(e.id);
      const vm = appState.videoMetaMap[e.id];
      const dur = vm?.duration ? formatDuration(vm.duration) : '';
      items.push({
        kind: 'video',
        entry: e,
        title: stripExt(e.name),
        subtitle: ['Video', dur, formatBytes(e.size)].filter(Boolean).join(' · '),
      });
    } else if (e.category === 'audio' && appState.trackMetaMap[e.id]?.isFavorite) {
      seen.add(e.id);
      const tm = appState.trackMetaMap[e.id];
      items.push({
        kind: 'audio',
        entry: e,
        title: tm?.title || stripExt(e.name),
        subtitle: ['Audio', tm?.artist && tm.artist !== '<unknown>' ? tm.artist : '', tm?.duration ? formatDuration(tm.duration) : '']
          .filter(Boolean)
          .join(' · '),
      });
    } else if (e.category === 'pdf' && appState.pdfStates[e.id]?.starred) {
      seen.add(e.id);
      items.push({
        kind: 'pdf',
        entry: e,
        title: stripExt(e.name),
        subtitle: ['PDF', formatBytes(e.size)].filter(Boolean).join(' · '),
      });
    }
  }
  return items;
}

function getHistoryItems(): Array<{
  kind: 'video' | 'audio' | 'pdf';
  id: string;
  entry: HubFileEntry | null;
  title: string;
  subtitle: string;
  playedAt: number;
}> {
  if (!appState) return [];
  const visible = getVisibleFiles();
  const byId = new Map<string, HubFileEntry>(visible.map((e) => [e.id, e]));
  const shouldHide =
    appState.gestureLockEnabled &&
    appState.lockSensitiveFolders &&
    !appState.isSecurityUnlocked &&
    appState.lockedFolderPaths.length > 0;

  const list: Array<{
    kind: 'video' | 'audio' | 'pdf';
    id: string;
    entry: HubFileEntry | null;
    title: string;
    subtitle: string;
    playedAt: number;
  }> = [];
  const seen = new Set<string>();

  for (const vh of videoHistory) {
    if (seen.has(vh.id)) continue;
    const entry = byId.get(vh.id) || null;
    if (!entry) continue;
    if (shouldHide && isEntryInLockedFolders(entry, appState.lockedFolderPaths)) continue;
    seen.add(vh.id);
    const pos = vh.positionSec > 1 ? formatDuration(vh.positionSec) : '';
    const dur = vh.durationSec > 1 ? formatDuration(vh.durationSec) : '';
    const prog = pos && dur ? `${pos} / ${dur}` : dur || pos;
    list.push({
      kind: 'video',
      id: vh.id,
      entry,
      title: stripExt(entry.name),
      subtitle: ['Video', prog, formatRelTime(vh.playedAt)].filter(Boolean).join(' · '),
      playedAt: vh.playedAt,
    });
  }

  for (const e of visible) {
    if (seen.has(e.id)) continue;
    if (e.category === 'audio') {
      const tm = appState.trackMetaMap[e.id];
      const ts = tm?.lastPlayedAt || 0;
      if (ts > 0) {
        seen.add(e.id);
        list.push({
          kind: 'audio',
          id: e.id,
          entry: e,
          title: tm?.title || stripExt(e.name),
          subtitle: ['Audio', tm?.artist && tm.artist !== '<unknown>' ? tm.artist : '', formatRelTime(ts)]
            .filter(Boolean)
            .join(' · '),
          playedAt: ts,
        });
      }
    } else if (e.category === 'pdf') {
      const ps = appState.pdfStates[e.id];
      const ts = Math.max(ps?.lastLeftAt || 0, ps?.lastOpenedAt || 0);
      if (ts > 0) {
        seen.add(e.id);
        const page = ps?.currentPage && ps.currentPage > 0 ? `p.${ps.currentPage}` : '';
        list.push({
          kind: 'pdf',
          id: e.id,
          entry: e,
          title: stripExt(e.name),
          subtitle: ['PDF', page, formatRelTime(ts)].filter(Boolean).join(' · '),
          playedAt: ts,
        });
      }
    }
  }

  return list.sort((a, b) => b.playedAt - a.playedAt);
}

function getPrivateFiles(): HubFileEntry[] {
  if (!appState || !appState.lockedFolderPaths.length) return [];
  return getAllUniqueFiles().filter((e) => isEntryInLockedFolders(e, appState!.lockedFolderPaths));
}

function computeCounts(): Record<HubSectionId, number> {
  const videos = getVideoEntriesVisible();
  const folders = getUniqueFolderList();
  const favs = getFavoriteItems();
  const downloads = getVisibleFiles().filter(isDownloadFile);
  const history = getHistoryItems();
  const playlists = appState?.playlists || [];
  const privFiles = getPrivateFiles();
  const privCount = privFiles.length > 0 ? privFiles.length : (appState?.lockedFolderPaths?.length || 0);

  return {
    video: videos.length,
    folders: folders.length,
    favorites: favs.length,
    downloads: downloads.length,
    history: history.length,
    playlist: playlists.length,
    private: privCount,
    clock: getClockSongsCount(),
  };
}

function stripExt(name: string): string {
  return name.replace(/\.[^.]+$/, '');
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1073741824) return `${(bytes / 1048576).toFixed(1)} MB`;
  return `${(bytes / 1073741824).toFixed(2)} GB`;
}

function formatDuration(sec?: number): string {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return '';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatRelTime(ts: number): string {
  if (!ts || ts <= 0) return '';
  const diff = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diff < 60) return 'Just now';
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  if (diff < 604800) return `${Math.floor(diff / 86400)}d ago`;
  try {
    return new Date(ts).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  } catch {
    return '';
  }
}

function svgIcon(id: HubSectionId | 'heart' | 'heart-filled' | 'close' | 'back' | 'plus' | 'plus-circle' | 'trash' | 'play' | 'lock' | 'unlock' | 'search' | 'upload' | 'chevron-down' | 'chevron-up' | 'file' | 'audio' | 'pdf', size = 20): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', id === 'heart-filled' ? 'currentColor' : 'none');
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

  switch (id) {
    case 'video':
    case 'play':
      add('polygon', { points: '6 4 20 12 6 20 6 4' });
      break;
    case 'folders':
      add('path', { d: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z' });
      break;
    case 'favorites':
    case 'heart':
    case 'heart-filled':
      add('path', { d: 'M19.5 12.572l-7.5 7.428l-7.5 -7.428a5 5 0 1 1 7.5 -6.566a5 5 0 1 1 7.5 6.572' });
      break;
    case 'downloads':
    case 'upload':
      add('path', { d: 'M12 3v12' });
      add('path', { d: id === 'upload' ? 'M17 8l-5-5-5 5' : 'M7 10l5 5 5-5' });
      add('path', { d: 'M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2' });
      break;
    case 'history':
      add('path', { d: 'M3 12a9 9 0 1 0 3-6.7L3 8' });
      add('path', { d: 'M3 3v5h5' });
      add('path', { d: 'M12 7v5l3 2' });
      break;
    case 'playlist':
      add('path', { d: 'M3 6h13' });
      add('path', { d: 'M3 12h13' });
      add('path', { d: 'M3 18h9' });
      add('polygon', { points: '17 15 22 18 17 21 17 15' });
      break;
    case 'private':
      add('path', { d: 'M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94' });
      add('path', { d: 'M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19' });
      add('path', { d: 'M14.12 14.12a3 3 0 1 1-4.24-4.24' });
      add('line', { x1: '2', y1: '2', x2: '22', y2: '22' });
      break;
    case 'clock':
      add('circle', { cx: '12', cy: '12', r: '9' });
      add('polyline', { points: '12 7 12 12 15.5 14' });
      break;
    case 'close':
      add('line', { x1: '18', y1: '6', x2: '6', y2: '18' });
      add('line', { x1: '6', y1: '6', x2: '18', y2: '18' });
      break;
    case 'back':
      add('polyline', { points: '15 18 9 12 15 6' });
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
    case 'lock':
      add('rect', { x: '4', y: '11', width: '16', height: '10', rx: '2' });
      add('path', { d: 'M8 11V7a4 4 0 0 1 8 0v4' });
      break;
    case 'unlock':
      add('rect', { x: '4', y: '11', width: '16', height: '10', rx: '2' });
      add('path', { d: 'M8 11V7a4 4 0 0 1 7.6-1.7' });
      break;
    case 'search':
      add('circle', { cx: '11', cy: '11', r: '7' });
      add('line', { x1: '21', y1: '21', x2: '16.65', y2: '16.65' });
      break;
    case 'chevron-down':
      add('polyline', { points: '6 9 12 15 18 9' });
      break;
    case 'chevron-up':
      add('polyline', { points: '18 15 12 9 6 15' });
      break;
    case 'audio':
      add('path', { d: 'M9 18V5l12-2v13' });
      add('circle', { cx: '6', cy: '18', r: '3' });
      add('circle', { cx: '18', cy: '16', r: '3' });
      break;
    case 'pdf':
    case 'file':
      add('path', { d: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z' });
      add('polyline', { points: '14 2 14 8 20 8' });
      break;
  }
  return svg;
}

function ensureStyles(): void {
  if (document.getElementById('nexus-quick-hub-styles')) return;
  const style = document.createElement('style');
  style.id = 'nexus-quick-hub-styles';
  style.textContent = `
    .nh-section {
      width: 100%;
    }
    .nh-header-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 8px;
      padding: 0 2px;
    }
    .nh-header-title {
      font-size: 12px;
      font-weight: 500;
      letter-spacing: 0.01em;
      color: rgba(212, 212, 216, 0.78);
    }
    .nh-collapse-btn {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      min-height: 36px;
      padding: 0 10px;
      border-radius: 10px;
      border: 1px solid var(--nexus-line-soft, rgba(34, 211, 238, 0.28));
      background: rgba(8, 22, 34, 0.72);
      color: var(--nexus-text-soft, rgba(165, 243, 252, 0.9));
      font-size: 11px;
      font-weight: 500;
      white-space: nowrap;
      flex-shrink: 0;
      cursor: pointer;
      touch-action: manipulation;
      -webkit-tap-highlight-color: transparent;
      transition: background-color 90ms cubic-bezier(0.16, 1, 0.3, 1), border-color 90ms, transform 75ms;
    }
    .nh-collapse-btn:hover {
      background: rgba(14, 36, 54, 0.88);
      border-color: var(--nexus-line-strong, rgba(250, 204, 21, 0.65));
      color: #fde047;
    }
    .nh-collapse-btn:active {
      transform: scale(0.95);
    }
    .nh-grid {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 8px;
    }
    @media (min-width: 640px) {
      .nh-grid {
        grid-template-columns: repeat(8, minmax(0, 1fr));
        gap: 10px;
      }
    }
    .nh-tile {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      min-height: 92px;
      padding: 10px 4px;
      clip-path: polygon(9px 0, 100% 0, 100% calc(100% - 9px), calc(100% - 9px) 100%, 0 100%, 0 9px);
      border: 1px solid var(--nexus-line-mid, rgba(34, 211, 238, 0.32));
      background: linear-gradient(145deg, rgba(9, 22, 34, 0.84), rgba(5, 12, 20, 0.9));
      color: rgba(248, 250, 252, 0.95);
      cursor: pointer;
      user-select: none;
      touch-action: manipulation;
      -webkit-tap-highlight-color: transparent;
      contain: layout style;
      transition: background-color 90ms cubic-bezier(0.16, 1, 0.3, 1),
        border-color 90ms cubic-bezier(0.16, 1, 0.3, 1),
        transform 75ms cubic-bezier(0.16, 1, 0.3, 1);
    }
    .nh-tile:hover {
      background: linear-gradient(145deg, rgba(16, 36, 52, 0.92), rgba(8, 18, 28, 0.95));
      border-color: var(--nexus-line-strong, rgba(250, 204, 21, 0.68));
    }
    .nh-tile:active {
      transform: scale(0.95);
    }
    .nh-tile:focus-visible, .nh-btn:focus-visible, .nh-icon-btn:focus-visible, .nh-back-btn:focus-visible, .nh-empty-cta:focus-visible, .nh-seg-btn:focus-visible {
      outline: 2px solid rgba(250, 204, 21, 0.72);
      outline-offset: 2px;
    }
    .nh-icon-box {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 40px;
      height: 40px;
      clip-path: polygon(6px 0, 100% 0, 100% calc(100% - 6px), calc(100% - 6px) 100%, 0 100%, 0 6px);
      border: 1px solid var(--nexus-line-mid, rgba(34, 211, 238, 0.55));
      background: rgba(34, 211, 238, 0.08);
      color: #67e8f9;
    }
    .nh-tile-label {
      margin-top: 8px;
      max-width: 100%;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-size: 11.5px;
      font-weight: 600;
      letter-spacing: -0.01em;
      color: rgba(248, 250, 252, 0.94);
    }
    .nh-tile-count {
      margin-top: 2px;
      font-size: 11px;
      font-variant-numeric: tabular-nums;
      color: rgba(253, 224, 71, 0.88);
    }

    /* Full-Screen Transparent Frosted Page */
    .nh-page {
      position: fixed;
      inset: 0;
      z-index: 35;
      display: flex;
      flex-direction: column;
      width: 100%;
      height: 100dvh;
      background: rgba(5, 11, 18, 0.96);
      color: #f8fafc;
      overflow: hidden;
      contain: layout style;
      transform: translateZ(0);
    }
    .nh-page-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      min-height: 58px;
      padding: 8px 14px;
      border-bottom: 1px solid var(--nexus-line-soft, rgba(255, 255, 255, 0.07));
      background: rgba(255, 255, 255, 0.02);
      flex-shrink: 0;
    }
    @media (min-width: 640px) {
      .nh-page-head {
        padding: 10px 24px;
      }
    }
    .nh-page-title-wrap {
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
    }
    .nh-back-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 44px;
      height: 44px;
      border-radius: 9999px;
      border: 1px solid var(--nexus-line-soft, rgba(255, 255, 255, 0.08));
      background: rgba(255, 255, 255, 0.05);
      color: #f4f4f5;
      cursor: pointer;
      flex-shrink: 0;
      touch-action: manipulation;
      -webkit-tap-highlight-color: transparent;
      transition: background-color 90ms, border-color 90ms, transform 75ms;
    }
    .nh-back-btn:hover {
      background: rgba(255, 255, 255, 0.11);
      border-color: var(--nexus-line-strong, rgba(255, 255, 255, 0.18));
    }
    .nh-back-btn:active {
      transform: scale(0.94);
    }
    .nh-page-title {
      font-size: 18px;
      font-weight: 600;
      letter-spacing: -0.01em;
      color: #ffffff;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .nh-head-actions {
      display: flex;
      align-items: center;
      gap: 2px;
      flex-shrink: 0;
    }
    .nh-search-bar-wrap {
      padding: 10px 16px;
      border-bottom: 1px solid var(--nexus-line-soft, rgba(255, 255, 255, 0.06));
      background: rgba(255, 255, 255, 0.015);
      flex-shrink: 0;
    }
    .nh-search-box {
      display: flex;
      align-items: center;
      gap: 8px;
      max-width: 960px;
      margin: 0 auto;
      min-height: 42px;
      padding: 0 14px;
      border-radius: 12px;
      border: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.1));
      background: rgba(255, 255, 255, 0.04);
    }
    .nh-search-input {
      width: 100%;
      background: transparent;
      border: none;
      color: #f4f4f5;
      font-size: 13.5px;
      outline: none;
    }
    .nh-search-input::placeholder {
      color: rgba(161, 161, 170, 0.72);
    }
    .nh-page-scroll {
      flex: 1;
      overflow-y: auto;
      overscroll-behavior: contain;
      -webkit-overflow-scrolling: touch;
      width: 100%;
    }
    .nh-page-inner {
      display: flex;
      flex-direction: column;
      width: 100%;
      max-width: 960px;
      min-height: 100%;
      margin: 0 auto;
      padding: 14px 16px 40px;
    }
    .nh-subheader-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 2px 4px 12px;
    }
    .nh-subheader-label {
      font-size: 13px;
      font-weight: 500;
      color: rgba(161, 161, 170, 0.92);
      font-variant-numeric: tabular-nums;
    }
    .nh-seg {
      display: inline-flex;
      align-items: center;
      gap: 2px;
      padding: 3px;
      border-radius: 11px;
      border: 1px solid var(--nexus-line-soft, rgba(255, 255, 255, 0.08));
      background: rgba(255, 255, 255, 0.025);
    }
    .nh-seg-btn {
      min-height: 32px;
      padding: 0 11px;
      border-radius: 8px;
      border: none;
      background: transparent;
      color: rgba(161, 161, 170, 0.9);
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
      white-space: nowrap;
      touch-action: manipulation;
      -webkit-tap-highlight-color: transparent;
    }
    .nh-seg-btn[data-active="true"] {
      background: rgba(255, 255, 255, 0.14);
      color: #ffffff;
    }
    .nh-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      min-height: 44px;
      padding: 0 16px;
      border-radius: 12px;
      border: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.13));
      background: rgba(255, 255, 255, 0.055);
      color: #f4f4f5;
      font-size: 13px;
      font-weight: 500;
      white-space: nowrap;
      cursor: pointer;
      touch-action: manipulation;
      -webkit-tap-highlight-color: transparent;
      transition: background-color 90ms, border-color 90ms, transform 75ms;
    }
    .nh-btn:hover {
      background: rgba(255, 255, 255, 0.11);
      border-color: var(--nexus-line-strong, rgba(255, 255, 255, 0.24));
    }
    .nh-btn:active {
      transform: scale(0.96);
    }
    .nh-btn-primary {
      background: rgba(255, 255, 255, 0.12);
      border-color: var(--nexus-line-strong, rgba(255, 255, 255, 0.22));
      color: #ffffff;
    }
    .nh-icon-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 44px;
      min-height: 44px;
      border-radius: 9999px;
      border: 1px solid transparent;
      background: transparent;
      color: rgba(228, 228, 231, 0.88);
      cursor: pointer;
      flex-shrink: 0;
      touch-action: manipulation;
      -webkit-tap-highlight-color: transparent;
      transition: background-color 90ms, color 90ms, transform 75ms;
    }
    .nh-icon-btn:hover {
      background: rgba(255, 255, 255, 0.08);
      color: #ffffff;
    }
    .nh-icon-btn:active {
      transform: scale(0.93);
    }
    .nh-body {
      display: flex;
      flex-direction: column;
      flex: 1;
    }
    .nh-row {
      display: flex;
      align-items: center;
      gap: 10px;
      min-height: 60px;
      padding: 6px 8px;
      border-bottom: 1px solid var(--nexus-line-soft, rgba(255, 255, 255, 0.06));
      border-radius: 12px;
      touch-action: manipulation;
      -webkit-tap-highlight-color: transparent;
      contain: layout style;
    }
    .nh-row:hover {
      background: rgba(255, 255, 255, 0.05);
    }
    .nh-row-main {
      display: flex;
      align-items: center;
      gap: 12px;
      flex: 1;
      min-width: 0;
      text-align: left;
      background: transparent;
      border: none;
      color: inherit;
      cursor: pointer;
      padding: 4px 0;
      min-height: 44px;
      touch-action: manipulation;
      -webkit-tap-highlight-color: transparent;
    }
    .nh-row-main:active {
      opacity: 0.78;
    }
    .nh-row-thumb {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 44px;
      height: 44px;
      border-radius: 12px;
      border: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.1));
      background: rgba(255, 255, 255, 0.04);
      color: rgba(228, 228, 231, 0.9);
      flex-shrink: 0;
    }
    .nh-row-text {
      min-width: 0;
      flex: 1;
    }
    .nh-row-title {
      font-size: 14.5px;
      font-weight: 500;
      color: #f4f4f5;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .nh-row-sub {
      margin-top: 2px;
      font-size: 12px;
      font-variant-numeric: tabular-nums;
      color: rgba(161, 161, 170, 0.85);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .nh-empty-stage {
      flex: 1;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px 8px 48px;
    }
    .nh-empty-card {
      width: 100%;
      max-width: 360px;
      border-radius: 24px;
      border: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.09));
      background: rgba(255, 255, 255, 0.035);
      padding: 40px 24px;
      display: flex;
      flex-direction: column;
      align-items: center;
      text-align: center;
      gap: 12px;
    }
    .nh-empty-icon {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 48px;
      height: 48px;
      border-radius: 14px;
      border: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.12));
      background: rgba(255, 255, 255, 0.055);
      color: rgba(244, 244, 245, 0.92);
      margin-bottom: 4px;
    }
    .nh-empty-title {
      font-size: 15px;
      font-weight: 500;
      color: #e4e4e7;
    }
    .nh-empty-sub {
      max-width: 260px;
      font-size: 13px;
      line-height: 1.5;
      color: rgba(161, 161, 170, 0.85);
    }
    .nh-empty-cta {
      margin-top: 8px;
      min-width: 180px;
      min-height: 44px;
      padding: 0 24px;
      border-radius: 9999px;
      border: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.14));
      background: rgba(255, 255, 255, 0.06);
      color: #f4f4f5;
      font-size: 13.5px;
      font-weight: 500;
      cursor: pointer;
      transition: background-color 140ms, border-color 140ms;
    }
    .nh-empty-cta:hover {
      background: rgba(255, 255, 255, 0.12);
      border-color: var(--nexus-line-strong, rgba(255, 255, 255, 0.25));
    }
    .nh-form-box {
      margin: 4px 0 16px;
      padding: 14px;
      border-radius: 16px;
      border: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.11));
      background: rgba(255, 255, 255, 0.035);
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .nh-input {
      min-height: 44px;
      padding: 0 12px;
      border-radius: 11px;
      border: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.12));
      background: rgba(0, 0, 0, 0.25);
      color: #ffffff;
      font-size: 13.5px;
      outline: none;
    }
    .nh-input:focus {
      border-color: var(--nexus-line-active, rgba(255, 255, 255, 0.35));
    }
    @media (prefers-reduced-motion: reduce) {
      .nh-tile, .nh-collapse-btn, .nh-back-btn, .nh-btn, .nh-icon-btn, .nh-row, .nh-empty-cta {
        transition: none !important;
      }
    }

    /* High-Contrast OLED Black & Custom Accent Support */
    html[data-nx-accent="custom"] .nh-collapse-btn:hover,
    html[data-nx-accent="custom"] .nh-tile:hover {
      border-color: rgba(var(--nx-c1-rgb, 249, 115, 22), 0.78);
    }
    html[data-nx-accent="custom"] .nh-collapse-btn:hover,
    html[data-nx-accent="custom"] .nh-tile-count {
      color: var(--nx-c1-hi, #fb923c);
    }
    html[data-nx-accent="custom"] .nh-icon-box {
      border-color: rgba(var(--nx-c1-rgb, 249, 115, 22), 0.52);
      background: rgba(var(--nx-c1-rgb, 249, 115, 22), 0.14);
      color: var(--nx-c1-hi, #fb923c);
    }
    html[data-nx-accent="custom"] .nh-tile:focus-visible,
    html[data-nx-accent="custom"] .nh-btn:focus-visible,
    html[data-nx-accent="custom"] .nh-icon-btn:focus-visible,
    html[data-nx-accent="custom"] .nh-back-btn:focus-visible,
    html[data-nx-accent="custom"] .nh-empty-cta:focus-visible,
    html[data-nx-accent="custom"] .nh-seg-btn:focus-visible {
      outline-color: var(--nx-c1, #f97316);
    }
    html[data-nx-accent="custom"] .nh-seg-btn[data-active="true"],
    html[data-nx-accent="custom"] .nh-btn-primary {
      background: var(--nx-c1, #f97316);
      border-color: var(--nx-c1-hi, #fb923c);
      color: var(--nx-c1-contrast, #09090b);
      font-weight: 700;
    }

    html[data-nx-bg="oled"] .nh-tile,
    html[data-nx-bg="oled-hc"] .nh-tile {
      background: #000000 !important;
      border-color: var(--nexus-line-mid, rgba(255, 255, 255, 0.24));
      border-radius: 14px;
      clip-path: none;
    }
    html[data-nx-bg="oled-hc"] .nh-tile {
      border-width: 1.5px;
      border-color: rgba(255, 255, 255, 0.42);
    }
    html[data-nx-bg="oled"][data-nx-hud="on"] .nh-tile,
    html[data-nx-bg="oled-hc"][data-nx-hud="on"] .nh-tile {
      clip-path: polygon(9px 0, 100% 0, 100% calc(100% - 9px), calc(100% - 9px) 100%, 0 100%, 0 9px);
      border-radius: 0;
    }
    html[data-nx-bg="oled"] .nh-icon-box,
    html[data-nx-bg="oled-hc"] .nh-icon-box {
      border-radius: 10px;
      clip-path: none;
    }
    html[data-nx-bg="oled"][data-nx-hud="on"] .nh-icon-box,
    html[data-nx-bg="oled-hc"][data-nx-hud="on"] .nh-icon-box {
      clip-path: polygon(6px 0, 100% 0, 100% calc(100% - 6px), calc(100% - 6px) 100%, 0 100%, 0 6px);
      border-radius: 0;
    }
    html[data-nx-bg="oled"] .nh-collapse-btn,
    html[data-nx-bg="oled-hc"] .nh-collapse-btn,
    html[data-nx-bg="oled"] .nh-page,
    html[data-nx-bg="oled-hc"] .nh-page,
    html[data-nx-bg="oled"] .nh-empty-card,
    html[data-nx-bg="oled-hc"] .nh-empty-card,
    html[data-nx-bg="oled"] .nh-form-box,
    html[data-nx-bg="oled-hc"] .nh-form-box,
    html[data-nx-bg="oled"] .nh-search-box,
    html[data-nx-bg="oled-hc"] .nh-search-box,
    html[data-nx-bg="oled"] .nh-input,
    html[data-nx-bg="oled-hc"] .nh-input {
      background: #000000 !important;
      backdrop-filter: none !important;
      -webkit-backdrop-filter: none !important;
    }
    html[data-nx-bg="oled"] .nh-page-head,
    html[data-nx-bg="oled-hc"] .nh-page-head,
    html[data-nx-bg="oled"] .nh-search-bar-wrap,
    html[data-nx-bg="oled-hc"] .nh-search-bar-wrap {
      background: #000000 !important;
    }
    html[data-nx-bg="oled-hc"] .nh-page-head,
    html[data-nx-bg="oled-hc"] .nh-search-bar-wrap,
    html[data-nx-bg="oled-hc"] .nh-search-box,
    html[data-nx-bg="oled-hc"] .nh-row,
    html[data-nx-bg="oled-hc"] .nh-empty-card,
    html[data-nx-bg="oled-hc"] .nh-form-box,
    html[data-nx-bg="oled-hc"] .nh-input,
    html[data-nx-bg="oled-hc"] .nh-btn,
    html[data-nx-bg="oled-hc"] .nh-back-btn,
    html[data-nx-bg="oled-hc"] .nh-seg,
    html[data-nx-bg="oled-hc"] .nh-collapse-btn {
      border-color: rgba(255, 255, 255, 0.36);
    }
    html[data-nx-bg="oled-hc"] .nh-header-title,
    html[data-nx-bg="oled-hc"] .nh-subheader-label,
    html[data-nx-bg="oled-hc"] .nh-row-sub,
    html[data-nx-bg="oled-hc"] .nh-empty-sub,
    html[data-nx-bg="oled-hc"] .nh-seg-btn {
      color: #e4e4e7;
    }
    html[data-nx-bg="oled-hc"] .nh-tile-label,
    html[data-nx-bg="oled-hc"] .nh-row-title {
      color: #ffffff;
    }
  `;
  document.head.appendChild(style);
}

function playOrOpenEntry(entry: HubFileEntry): void {
  if (!appState) return;
  if (entry.category === 'video') {
    closeModal();
    if (deControls && appState.activeWorkspace === 'audio') {
      deControls.openVideo(entry);
    } else if (edControls && appState.activeWorkspace === 'files') {
      edControls.openVideo(entry);
    } else {
      pendingVideoEntry = entry;
      appState.setWorkspace('audio');
    }
    return;
  }
  if (entry.category === 'audio') {
    closeModal();
    const queue = appState.audioEntries.map((a) => a.id);
    appState.playAudioTrack(entry.id, queue.length ? queue : [entry.id]);
    appState.setWorkspace('audio');
    return;
  }
  if (entry.category === 'pdf') {
    closeModal();
    appState.openPdf(entry);
    return;
  }
  // Images / other files -> open in Files manager at folder
  const folder = normalizeFolderPath(entry.folderPath);
  closeModal();
  if (edControls && appState.activeWorkspace === 'files') {
    edControls.openFolder(folder);
  } else {
    pendingEdFolder = { path: folder };
    appState.setWorkspace('files');
  }
}

function jumpToFilesFolder(folderPath: string, filter?: string): void {
  if (!appState) return;
  const norm = normalizeFolderPath(folderPath);
  const proceed = () => {
    closeModal();
    if (edControls && appState!.activeWorkspace === 'files') {
      edControls.openFolder(norm);
      if (filter) edControls.setFilter(filter);
    } else {
      pendingEdFolder = { path: norm, filter };
      appState!.setWorkspace('files');
    }
  };
  if (
    appState.gestureLockEnabled &&
    appState.lockSensitiveFolders &&
    !appState.isSecurityUnlocked &&
    isFolderLocked(norm, appState.lockedFolderPaths)
  ) {
    appState.requestUnlockFolder('Sensitive Folder Locked', `Draw your finger gesture to access "${norm}"`, proceed);
    return;
  }
  proceed();
}

function toggleVideoFavorite(entryOrId: string | HubFileEntry): boolean {
  const id = typeof entryOrId === 'string' ? entryOrId : entryOrId.id;
  if (!id) return false;
  const next = !videoFavorites.has(id);
  if (next) videoFavorites.add(id);
  else videoFavorites.delete(id);
  saveJsonSet(VIDEO_FAVS_KEY, videoFavorites);
  for (const fn of favChangeListeners) {
    try {
      fn();
    } catch {
      // ignore
    }
  }
  refreshAllUI();
  try {
    window.dispatchEvent(new CustomEvent('nexus:video-favs-updated'));
  } catch {}
  return next;
}

function recordVideoHistory(entry: HubFileEntry | null | undefined, positionSec = 0, durationSec = 0): void {
  if (!entry || !entry.id) return;
  const now = Date.now();
  const isNewSession =
    lastVideoPlaySessionId !== entry.id ||
    (positionSec < 5 && lastVideoPlayMaxPos > 20);
  if (isNewSession) {
    lastVideoPlaySessionId = entry.id;
    lastVideoPlayMaxPos = positionSec;
    recordVideoPlaySession(entry.id);
    refreshMostPlayedPanels();
  } else if (positionSec > lastVideoPlayMaxPos) {
    lastVideoPlayMaxPos = positionSec;
  }

  const sameVideo = lastHistoryId === entry.id;
  if (sameVideo && now - lastHistoryRecordAt < 8000 && Math.abs(positionSec - lastHistoryPos) < 10) {
    return;
  }
  const firstSwitch = !sameVideo || videoHistory[0]?.id !== entry.id;
  lastHistoryId = entry.id;
  lastHistoryRecordAt = now;
  lastHistoryPos = positionSec;

  const existing = videoHistory.find((v) => v.id === entry.id);
  const nextRec: VideoHistoryRecord = {
    id: entry.id,
    name: entry.name,
    folderPath: normalizeFolderPath(entry.folderPath),
    relativePath: entry.relativePath || entry.name,
    playedAt: now,
    positionSec: Number.isFinite(positionSec) && positionSec > 0 ? positionSec : existing?.positionSec || 0,
    durationSec: Number.isFinite(durationSec) && durationSec > 0 ? durationSec : existing?.durationSec || entry.durationSec || 0,
  };
  videoHistory = [nextRec, ...videoHistory.filter((v) => v.id !== entry.id)].slice(0, 200);
  saveVideoHistory(videoHistory, true);
  if (firstSwitch || activeModalSection === 'history') {
    refreshAllUI();
  }
}

function openSection(section: HubSectionId): void {
  ensureStyles();
  if (section === 'clock') {
    openClockModal();
    return;
  }
  if (section === 'private' && appState) {
    if (appState.gestureLockEnabled && !appState.isSecurityUnlocked) {
      appState.requestUnlockFolder('Private Vault', 'Draw your finger gesture to access private folders & media', () => {
        activeModalSection = 'private';
        modalSearchQuery = '';
        showPageSearch = false;
        modalSubFilter = 'all';
        renderModal();
      });
      return;
    }
  }
  activeModalSection = section;
  modalSearchQuery = '';
  showPageSearch = false;
  modalSubFilter = 'all';
  expandedPlaylistId = null;
  showNewPlaylistForm = false;
  showNewFolderForm = false;
  selectedNewPlaylistTracks.clear();
  renderModal();
}

function closeModal(): void {
  activeModalSection = null;
  showPageSearch = false;
  if (modalRootEl) {
    modalRootEl.remove();
    modalRootEl = null;
  }
}

function triggerHiddenUpload(folderPath: string, accept: string, allowVideos: boolean): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.multiple = true;
  if (accept) input.accept = accept;
  input.style.display = 'none';
  input.addEventListener('change', () => {
    if (input.files && input.files.length > 0 && appState) {
      appState.uploadToFolder(folderPath, input.files, { allowVideos });
    }
    input.remove();
  });
  document.body.appendChild(input);
  input.click();
}

function renderTileGridInto(host: HTMLElement): void {
  ensureStyles();
  const counts = computeCounts();
  const collapsed = isHubCollapsed();

  // Fast path: if the grid structure already exists in the same collapsed state, update counts in-place
  const existingCollapsed = host.dataset.nhCollapsed;
  if (existingCollapsed === String(collapsed)) {
    if (!collapsed) {
      for (const sec of SECTIONS) {
        const countEl = host.querySelector(`[data-nh-count="${sec.id}"]`);
        const tileEl = host.querySelector(`[data-nh-tile="${sec.id}"]`);
        const nextCount = String(counts[sec.id]);
        if (countEl && countEl.textContent !== nextCount) {
          countEl.textContent = nextCount;
        }
        if (tileEl) {
          const nextAria = `${sec.label} (${nextCount})`;
          if (tileEl.getAttribute('aria-label') !== nextAria) {
            tileEl.setAttribute('aria-label', nextAria);
          }
        }
      }
    }
    return;
  }

  host.dataset.nhCollapsed = String(collapsed);
  host.innerHTML = '';

  const wrapper = document.createElement('div');
  wrapper.className = 'nh-section';

  const header = document.createElement('div');
  header.className = 'nh-header-row';

  const title = document.createElement('span');
  title.className = 'nh-header-title';
  title.textContent = 'Library Hub';
  header.appendChild(title);

  const rightGroup = document.createElement('div');
  rightGroup.style.display = 'flex';
  rightGroup.style.alignItems = 'center';
  rightGroup.style.flexWrap = 'wrap';
  rightGroup.style.justifyContent = 'flex-end';
  rightGroup.style.gap = '6px';

  const toggleBtn = document.createElement('button');
  toggleBtn.type = 'button';
  toggleBtn.className = 'nh-collapse-btn';
  toggleBtn.setAttribute('aria-expanded', String(!collapsed));
  toggleBtn.appendChild(svgIcon(collapsed ? 'chevron-down' : 'chevron-up', 14));
  const toggleText = document.createElement('span');
  toggleText.textContent = collapsed ? 'Show Hub' : 'Hide';
  toggleBtn.appendChild(toggleText);
  toggleBtn.addEventListener('click', () => {
    setHubCollapsed(!collapsed);
    refreshAllUI();
  });
  rightGroup.appendChild(toggleBtn);
  header.appendChild(rightGroup);
  wrapper.appendChild(header);

  if (!collapsed) {
    const grid = document.createElement('div');
    grid.className = 'nh-grid';

    for (const sec of SECTIONS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'nh-tile';
      btn.setAttribute('data-nh-tile', sec.id);
      btn.setAttribute('aria-label', `${sec.label} (${counts[sec.id]})`);
      btn.addEventListener('click', () => openSection(sec.id));

      const iconBox = document.createElement('div');
      iconBox.className = 'nh-icon-box';
      iconBox.appendChild(svgIcon(sec.id, 20));
      btn.appendChild(iconBox);

      const labelEl = document.createElement('span');
      labelEl.className = 'nh-tile-label';
      labelEl.textContent = sec.label;
      btn.appendChild(labelEl);

      const countEl = document.createElement('span');
      countEl.className = 'nh-tile-count';
      countEl.setAttribute('data-nh-count', sec.id);
      countEl.textContent = String(counts[sec.id]);
      btn.appendChild(countEl);

      grid.appendChild(btn);
    }
    wrapper.appendChild(grid);
  }

  host.appendChild(wrapper);
}

function getSectionSubheader(section: HubSectionId, count: number): string {
  switch (section) {
    case 'video':
      return count > 0 ? `Saved Videos · ${count}` : 'Saved Videos';
    case 'folders':
      return count > 0 ? `Device Folders · ${count}` : 'Device Folders';
    case 'favorites':
      return count > 0 ? `Saved Favorites · ${count}` : 'Saved Favorites';
    case 'downloads':
      return count > 0 ? `Downloads · ${count}` : 'Downloads';
    case 'history':
      return count > 0 ? `Playback History · ${count}` : 'Playback History';
    case 'playlist':
      return count > 0 ? `Created Playlists · ${count}` : 'Created Playlists';
    case 'private':
      return count > 0 ? `Private Vault · ${count}` : 'Private Vault';
    case 'clock':
      return count > 0 ? `Clock Songs · ${count}` : 'Clock & Music Alarms';
  }
}

function renderModal(): void {
  if (!activeModalSection) {
    if (modalRootEl) {
      modalRootEl.remove();
      modalRootEl = null;
    }
    return;
  }
  ensureStyles();

  if (!modalRootEl) {
    modalRootEl = document.createElement('div');
    modalRootEl.className = 'nh-page';
    modalRootEl.setAttribute('role', 'region');
    document.body.appendChild(modalRootEl);
  }

  const scrollBody = modalRootEl.querySelector('.nh-page-scroll') as HTMLElement | null;
  const prevScrollTop = scrollBody ? scrollBody.scrollTop : 0;

  modalRootEl.innerHTML = '';

  const counts = computeCounts();
  const secInfo = SECTIONS.find((s) => s.id === activeModalSection)!;
  modalRootEl.setAttribute('aria-label', secInfo.label);

  // Full-Page Top App Bar (Back arrow + Title on left, Search + Add/Action icons on right)
  const head = document.createElement('header');
  head.className = 'nh-page-head';

  const titleWrap = document.createElement('div');
  titleWrap.className = 'nh-page-title-wrap';

  const backBtn = document.createElement('button');
  backBtn.type = 'button';
  backBtn.className = 'nh-back-btn';
  backBtn.setAttribute('aria-label', `Back from ${secInfo.label}`);
  backBtn.appendChild(svgIcon('back', 18));
  backBtn.addEventListener('click', closeModal);
  titleWrap.appendChild(backBtn);

  const titleEl = document.createElement('h1');
  titleEl.className = 'nh-page-title';
  titleEl.textContent = secInfo.label;
  titleWrap.appendChild(titleEl);

  head.appendChild(titleWrap);

  const headActions = document.createElement('div');
  headActions.className = 'nh-head-actions';

  if (activeModalSection !== 'private' || (appState?.gestureLockEnabled && appState?.isSecurityUnlocked)) {
    const searchBtn = document.createElement('button');
    searchBtn.type = 'button';
    searchBtn.className = 'nh-icon-btn';
    searchBtn.setAttribute('aria-label', `Search ${secInfo.label}`);
    searchBtn.setAttribute('aria-pressed', String(showPageSearch));
    searchBtn.appendChild(svgIcon('search', 20));
    searchBtn.addEventListener('click', () => {
      showPageSearch = !showPageSearch;
      if (!showPageSearch) modalSearchQuery = '';
      renderModal();
      if (showPageSearch) {
        setTimeout(() => {
          const inp = modalRootEl?.querySelector('.nh-search-input') as HTMLInputElement | null;
          inp?.focus();
        }, 0);
      }
    });
    headActions.appendChild(searchBtn);
  }

  if (activeModalSection === 'video') {
    const addAllBtn = document.createElement('button');
    addAllBtn.type = 'button';
    addAllBtn.className = 'nh-collapse-btn';
    addAllBtn.setAttribute('aria-label', 'Add All Videos');
    addAllBtn.title = 'Add All Videos from Phone or Folder';
    addAllBtn.style.minHeight = '36px';
    addAllBtn.style.padding = '0 10px';
    addAllBtn.style.borderColor = 'rgba(250, 204, 21, 0.45)';
    addAllBtn.style.color = '#fde047';
    addAllBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z"/><path d="M12 10v6"/><path d="m9 13 3-3 3 3"/></svg><span>Add All</span>`;
    addAllBtn.addEventListener('click', () => {
      if (appState?.addAllVideos) {
        appState.addAllVideos();
      } else {
        triggerHiddenUpload('', 'video/*,.mkv,.avi,.mov,.wmv,.flv,.webm,.srt,.vtt,.ass,.ssa', true);
      }
    });
    headActions.appendChild(addAllBtn);

    const mp3HdrBtn = document.createElement('button');
    mp3HdrBtn.type = 'button';
    mp3HdrBtn.className = 'nh-collapse-btn';
    mp3HdrBtn.setAttribute('aria-label', 'Convert Video to MP3');
    mp3HdrBtn.title = 'Video to MP3 Converter';
    mp3HdrBtn.style.minHeight = '36px';
    mp3HdrBtn.style.padding = '0 10px';
    mp3HdrBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg><span>Video to MP3</span>`;
    mp3HdrBtn.addEventListener('click', () => openVideoToMp3());
    headActions.appendChild(mp3HdrBtn);

    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'nh-icon-btn';
    addBtn.setAttribute('aria-label', 'Add Video');
    addBtn.title = 'Pick Individual Videos';
    addBtn.appendChild(svgIcon('plus-circle', 21));
    addBtn.addEventListener('click', () =>
      triggerHiddenUpload('', 'video/*,.mkv,.avi,.mov,.wmv,.flv,.webm,.srt,.vtt,.ass,.ssa', true)
    );
    headActions.appendChild(addBtn);
  } else if (activeModalSection === 'folders') {
    const newBtn = document.createElement('button');
    newBtn.type = 'button';
    newBtn.className = 'nh-icon-btn';
    newBtn.setAttribute('aria-label', 'New Folder');
    newBtn.title = 'New Folder';
    newBtn.appendChild(svgIcon('plus-circle', 21));
    newBtn.addEventListener('click', () => {
      showNewFolderForm = !showNewFolderForm;
      renderModal();
    });
    headActions.appendChild(newBtn);
  } else if (activeModalSection === 'downloads') {
    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'nh-icon-btn';
    addBtn.setAttribute('aria-label', 'Add to Downloads');
    addBtn.title = 'Add to Downloads';
    addBtn.appendChild(svgIcon('plus-circle', 21));
    addBtn.addEventListener('click', () => triggerHiddenUpload('Downloads', '', true));
    headActions.appendChild(addBtn);
  } else if (activeModalSection === 'history') {
    if (counts.history > 0) {
      const clrBtn = document.createElement('button');
      clrBtn.type = 'button';
      clrBtn.className = 'nh-icon-btn';
      clrBtn.setAttribute('aria-label', 'Clear History');
      clrBtn.title = 'Clear History';
      clrBtn.appendChild(svgIcon('trash', 19));
      clrBtn.addEventListener('click', () => {
        videoHistory = [];
        saveVideoHistory([]);
        clearVideoPlayLog();
        appState?.clearRecentlyPlayed();
        renderModal();
        refreshMostPlayedPanels();
      });
      headActions.appendChild(clrBtn);
    }
  } else if (activeModalSection === 'playlist') {
    const newPlBtn = document.createElement('button');
    newPlBtn.type = 'button';
    newPlBtn.className = 'nh-icon-btn';
    newPlBtn.setAttribute('aria-label', 'New Playlist');
    newPlBtn.title = 'New Playlist';
    newPlBtn.appendChild(svgIcon('plus-circle', 21));
    newPlBtn.addEventListener('click', () => {
      showNewPlaylistForm = !showNewPlaylistForm;
      renderModal();
    });
    headActions.appendChild(newPlBtn);
  } else if (activeModalSection === 'private' && appState) {
    if (appState.gestureLockEnabled && appState.isSecurityUnlocked) {
      const lockBtn = document.createElement('button');
      lockBtn.type = 'button';
      lockBtn.className = 'nh-icon-btn';
      lockBtn.setAttribute('aria-label', 'Lock Now');
      lockBtn.title = 'Lock Now';
      lockBtn.appendChild(svgIcon('lock', 19));
      lockBtn.addEventListener('click', () => {
        appState?.lockNow();
        closeModal();
      });
      headActions.appendChild(lockBtn);
    }
  }

  head.appendChild(headActions);
  modalRootEl.appendChild(head);

  // Expandable search bar
  if (showPageSearch && (activeModalSection !== 'private' || (appState?.gestureLockEnabled && appState?.isSecurityUnlocked))) {
    const searchWrap = document.createElement('div');
    searchWrap.className = 'nh-search-bar-wrap';
    const searchBox = document.createElement('div');
    searchBox.className = 'nh-search-box';
    searchBox.appendChild(svgIcon('search', 16));
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'nh-search-input';
    input.value = modalSearchQuery;
    input.placeholder = `Search ${secInfo.label.toLowerCase()}...`;
    input.addEventListener('input', () => {
      modalSearchQuery = input.value;
      const bodyEl = modalRootEl?.querySelector('.nh-body') as HTMLElement | null;
      if (bodyEl) renderModalBodyInto(bodyEl);
    });
    searchBox.appendChild(input);
    if (modalSearchQuery) {
      const clr = document.createElement('button');
      clr.type = 'button';
      clr.className = 'nh-icon-btn';
      clr.style.minWidth = '34px';
      clr.style.minHeight = '34px';
      clr.appendChild(svgIcon('close', 15));
      clr.addEventListener('click', () => {
        modalSearchQuery = '';
        renderModal();
      });
      searchBox.appendChild(clr);
    }
    searchWrap.appendChild(searchBox);
    modalRootEl.appendChild(searchWrap);
  }

  // Full-Page Scroll Content
  const scrollArea = document.createElement('div');
  scrollArea.className = 'nh-page-scroll';

  const inner = document.createElement('div');
  inner.className = 'nh-page-inner';

  const subRow = document.createElement('div');
  subRow.className = 'nh-subheader-row';

  const subLabel = document.createElement('span');
  subLabel.className = 'nh-subheader-label';
  subLabel.textContent = getSectionSubheader(activeModalSection, counts[activeModalSection]);
  subRow.appendChild(subLabel);

  if (activeModalSection === 'video') {
    subRow.appendChild(
      createSegmentedControl(
        [
          { id: 'all', label: 'All' },
          { id: 'favorites', label: 'Favorites' },
        ],
        modalSubFilter === 'favorites' ? 'favorites' : 'all',
        (id) => {
          modalSubFilter = id;
          renderModal();
        }
      )
    );
  } else if (activeModalSection === 'favorites') {
    subRow.appendChild(
      createSegmentedControl(
        [
          { id: 'all', label: 'All' },
          { id: 'audio', label: 'Audio' },
          { id: 'video', label: 'Video' },
          { id: 'pdf', label: 'PDF' },
        ],
        modalSubFilter,
        (id) => {
          modalSubFilter = id;
          renderModal();
        }
      )
    );
  } else if (activeModalSection === 'history') {
    subRow.appendChild(
      createSegmentedControl(
        [
          { id: 'all', label: 'Recent' },
          { id: 'most-played', label: 'Most Played' },
        ],
        modalSubFilter === 'most-played' ? 'most-played' : 'all',
        (id) => {
          modalSubFilter = id;
          renderModal();
        }
      )
    );
  }

  inner.appendChild(subRow);

  const body = document.createElement('div');
  body.className = 'nh-body';
  renderModalBodyInto(body);
  inner.appendChild(body);

  scrollArea.appendChild(inner);
  modalRootEl.appendChild(scrollArea);

  if (prevScrollTop > 0) {
    scrollArea.scrollTop = prevScrollTop;
  }
}

function createSegmentedControl(
  items: Array<{ id: string; label: string }>,
  activeId: string,
  onSelect: (id: string) => void
): HTMLElement {
  const seg = document.createElement('div');
  seg.className = 'nh-seg';
  for (const it of items) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'nh-seg-btn';
    b.setAttribute('data-active', String(it.id === activeId));
    b.textContent = it.label;
    b.addEventListener('click', () => onSelect(it.id));
    seg.appendChild(b);
  }
  return seg;
}

function renderModalBodyInto(body: HTMLElement): void {
  body.innerHTML = '';
  if (!appState || !activeModalSection) return;
  const q = modalSearchQuery.trim().toLowerCase();

  if (activeModalSection === 'video') {
    let videos = getVideoEntriesVisible();
    if (modalSubFilter === 'favorites') {
      videos = videos.filter((v) => videoFavorites.has(v.id));
    }
    if (q) {
      videos = videos.filter(
        (v) =>
          v.name.toLowerCase().includes(q) ||
          (v.folderPath || '').toLowerCase().includes(q)
      );
    }
    if (videos.length === 0) {
      const isFavFilter = modalSubFilter === 'favorites';
      const emptyEl = createEmptyState(
        'video',
        isFavFilter ? 'No favorite videos yet' : 'No videos found',
        isFavFilter
          ? 'Tap the heart on any video to keep it in your Favorites.'
          : 'Import every video from your phone or folder in one tap, or pick specific video files.',
        isFavFilter ? 'Add Video' : 'Add All Videos',
        () => {
          if (!isFavFilter && appState?.addAllVideos) {
            appState.addAllVideos();
          } else {
            triggerHiddenUpload('', 'video/*,.mkv,.avi,.mov,.wmv,.flv,.webm,.srt,.vtt,.ass,.ssa', true);
          }
        }
      );
      if (!isFavFilter) {
        const card = emptyEl.querySelector('.nh-empty-card');
        if (card) {
          const pickBtn = document.createElement('button');
          pickBtn.type = 'button';
          pickBtn.className = 'nh-collapse-btn';
          pickBtn.style.minHeight = '36px';
          pickBtn.style.padding = '0 14px';
          pickBtn.textContent = 'Pick Individual Videos';
          pickBtn.addEventListener('click', () =>
            triggerHiddenUpload('', 'video/*,.mkv,.avi,.mov,.wmv,.flv,.webm,.srt,.vtt,.ass,.ssa', true)
          );
          card.appendChild(pickBtn);
        }
      }
      body.appendChild(emptyEl);
      return;
    }

    for (const v of videos) {
      const vm = appState.videoMetaMap[v.id];
      const res = vm?.videoHeight ? `${Math.min(vm.videoWidth || vm.videoHeight, vm.videoHeight)}p` : '';
      const dur = vm?.duration ? formatDuration(vm.duration) : '';
      const ext = (v.extension || v.name.split('.').pop() || '').toUpperCase();
      const sub = [res, dur, ext, formatBytes(v.size)].filter(Boolean).join(' · ');
      const isFav = videoFavorites.has(v.id);

      const mp3Btn = document.createElement('button');
      mp3Btn.type = 'button';
      mp3Btn.className = 'nh-icon-btn';
      mp3Btn.setAttribute('aria-label', 'Convert to MP3');
      mp3Btn.title = 'Convert to MP3';
      mp3Btn.style.fontSize = '11px';
      mp3Btn.style.fontWeight = '700';
      mp3Btn.style.letterSpacing = '0.03em';
      mp3Btn.textContent = 'MP3';
      mp3Btn.addEventListener('click', (e) => {
        e.stopPropagation();
        openVideoToMp3(v);
      });

      const favBtn = document.createElement('button');
      favBtn.type = 'button';
      favBtn.className = 'nh-icon-btn';
      favBtn.setAttribute('aria-label', isFav ? 'Remove from favorites' : 'Add to favorites');
      favBtn.setAttribute('aria-pressed', String(isFav));
      favBtn.appendChild(svgIcon(isFav ? 'heart-filled' : 'heart', 18));
      favBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleVideoFavorite(v);
      });

      body.appendChild(
        createMediaRow('video', stripExt(v.name), sub, () => playOrOpenEntry(v), [mp3Btn, favBtn])
      );
    }
    return;
  }

  if (activeModalSection === 'folders') {
    if (showNewFolderForm) {
      const form = document.createElement('form');
      form.className = 'nh-form-box';
      const inp = document.createElement('input');
      inp.type = 'text';
      inp.className = 'nh-input';
      inp.placeholder = 'New folder name...';
      inp.required = true;
      const row = document.createElement('div');
      row.style.display = 'flex';
      row.style.justifyContent = 'flex-end';
      row.style.gap = '8px';
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.className = 'nh-btn';
      cancel.textContent = 'Cancel';
      cancel.addEventListener('click', () => {
        showNewFolderForm = false;
        renderModal();
      });
      const submit = document.createElement('button');
      submit.type = 'submit';
      submit.className = 'nh-btn nh-btn-primary';
      submit.textContent = 'Create Folder';
      row.appendChild(cancel);
      row.appendChild(submit);
      form.appendChild(inp);
      form.appendChild(row);
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const name = inp.value.trim();
        if (name && appState) {
          appState.createFolder('', name);
          showNewFolderForm = false;
          renderModal();
        }
      });
      body.appendChild(form);
    }

    let folders = getUniqueFolderList();
    if (q) {
      folders = folders.filter(
        (f) => f.name.toLowerCase().includes(q) || f.path.toLowerCase().includes(q)
      );
    }
    if (folders.length === 0 && !showNewFolderForm) {
      body.appendChild(
        createEmptyState(
          'folders',
          'No folders yet',
          'Scan internal storage, upload a folder, or create a new folder to organize media.',
          'New Folder',
          () => {
            showNewFolderForm = true;
            renderModal();
          }
        )
      );
      return;
    }

    for (const f of folders) {
      const parts = [
        `${f.count} ${f.count === 1 ? 'file' : 'files'}`,
        f.videoCount > 0 ? `${f.videoCount} video` : '',
        f.audioCount > 0 ? `${f.audioCount} audio` : '',
        f.locked ? 'Protected' : '',
        f.path !== f.name ? f.path : '',
      ].filter(Boolean);
      const lockIconBtn = f.locked
        ? (() => {
            const b = document.createElement('span');
            b.className = 'nh-icon-btn';
            b.style.pointerEvents = 'none';
            b.appendChild(svgIcon('lock', 16));
            return b;
          })()
        : null;
      body.appendChild(
        createMediaRow(
          'folders',
          f.name,
          parts.join(' · '),
          () => jumpToFilesFolder(f.path),
          lockIconBtn ? [lockIconBtn] : []
        )
      );
    }
    return;
  }

  if (activeModalSection === 'favorites') {
    let items = getFavoriteItems();
    if (modalSubFilter !== 'all') {
      items = items.filter((it) => it.kind === modalSubFilter);
    }
    if (q) {
      items = items.filter(
        (it) =>
          it.title.toLowerCase().includes(q) || it.subtitle.toLowerCase().includes(q)
      );
    }
    if (items.length === 0) {
      body.appendChild(
        createEmptyState(
          'favorites',
          'No favorites yet',
          'Heart songs, videos, or star PDFs to collect them here in one place.'
        )
      );
      return;
    }
    for (const it of items) {
      const unfav = document.createElement('button');
      unfav.type = 'button';
      unfav.className = 'nh-icon-btn';
      unfav.setAttribute('aria-label', 'Remove from favorites');
      unfav.appendChild(svgIcon('heart-filled', 18));
      unfav.addEventListener('click', (e) => {
        e.stopPropagation();
        if (it.kind === 'video') toggleVideoFavorite(it.entry);
        else if (it.kind === 'audio') appState?.toggleSongFavorite(it.entry.id);
        else appState?.togglePdfStar(it.entry.id);
      });
      body.appendChild(
        createMediaRow(
          it.kind === 'video' ? 'video' : it.kind === 'audio' ? 'audio' : 'pdf',
          it.title,
          it.subtitle,
          () => playOrOpenEntry(it.entry),
          [unfav]
        )
      );
    }
    return;
  }

  if (activeModalSection === 'downloads') {
    let dls = getVisibleFiles().filter(isDownloadFile);
    if (q) {
      dls = dls.filter(
        (d) =>
          d.name.toLowerCase().includes(q) ||
          (d.folderPath || '').toLowerCase().includes(q)
      );
    }
    if (dls.length === 0) {
      body.appendChild(
        createEmptyState(
          'downloads',
          'No files in Downloads yet',
          'Files inside Download / Downloads folders appear here automatically, or add files directly to Downloads.',
          'Add to Downloads',
          () => triggerHiddenUpload('Downloads', '', true)
        )
      );
      return;
    }
    for (const d of dls) {
      const iconKind: 'video' | 'audio' | 'pdf' | 'file' =
        d.category === 'video'
          ? 'video'
          : d.category === 'audio'
          ? 'audio'
          : d.category === 'pdf'
          ? 'pdf'
          : 'file';
      const sub = [
        (d.category || 'file').toUpperCase(),
        formatBytes(d.size),
        normalizeFolderPath(d.folderPath),
      ]
        .filter(Boolean)
        .join(' · ');
      body.appendChild(
        createMediaRow(iconKind, stripExt(d.name), sub, () => playOrOpenEntry(d), [])
      );
    }
    return;
  }

  if (activeModalSection === 'history') {
    if (modalSubFilter === 'most-played') {
      renderMostPlayedView(body, getMostPlayedDeps(), { hideHeading: true });
      return;
    }
    let hist = getHistoryItems();
    if (q) {
      hist = hist.filter(
        (h) =>
          h.title.toLowerCase().includes(q) || h.subtitle.toLowerCase().includes(q)
      );
    }
    if (hist.length === 0) {
      body.appendChild(
        createEmptyState(
          'history',
          'No playback history yet',
          'Any video, song, or PDF you open appears here in chronological order.'
        )
      );
      return;
    }
    for (const h of hist) {
      body.appendChild(
        createMediaRow(
          h.kind === 'video' ? 'video' : h.kind === 'audio' ? 'audio' : 'pdf',
          h.title,
          h.subtitle,
          () => {
            if (h.entry) playOrOpenEntry(h.entry);
          },
          []
        )
      );
    }
    return;
  }

  if (activeModalSection === 'playlist') {
    if (showNewPlaylistForm) {
      const form = document.createElement('form');
      form.className = 'nh-form-box';
      const inp = document.createElement('input');
      inp.type = 'text';
      inp.className = 'nh-input';
      inp.placeholder = 'Playlist name...';
      inp.required = true;
      form.appendChild(inp);

      if (appState.audioEntries.length > 0) {
        const pickNote = document.createElement('div');
        pickNote.style.fontSize = '12px';
        pickNote.style.color = 'rgba(161, 161, 170, 0.9)';
        pickNote.textContent = `Optional: select songs to include (${selectedNewPlaylistTracks.size} selected)`;
        form.appendChild(pickNote);

        const listBox = document.createElement('div');
        listBox.style.maxHeight = '160px';
        listBox.style.overflowY = 'auto';
        listBox.style.display = 'flex';
        listBox.style.flexDirection = 'column';
        listBox.style.gap = '4px';

        for (const tr of appState.audioEntries.slice(0, 50)) {
          const lbl = document.createElement('label');
          lbl.style.display = 'flex';
          lbl.style.alignItems = 'center';
          lbl.style.gap = '8px';
          lbl.style.minHeight = '36px';
          lbl.style.padding = '2px 6px';
          lbl.style.fontSize = '12.5px';
          lbl.style.cursor = 'pointer';
          const cb = document.createElement('input');
          cb.type = 'checkbox';
          cb.checked = selectedNewPlaylistTracks.has(tr.id);
          cb.addEventListener('change', () => {
            if (cb.checked) selectedNewPlaylistTracks.add(tr.id);
            else selectedNewPlaylistTracks.delete(tr.id);
            pickNote.textContent = `Optional: select songs to include (${selectedNewPlaylistTracks.size} selected)`;
          });
          const sp = document.createElement('span');
          sp.style.overflow = 'hidden';
          sp.style.textOverflow = 'ellipsis';
          sp.style.whiteSpace = 'nowrap';
          sp.textContent = appState.trackMetaMap[tr.id]?.title || stripExt(tr.name);
          lbl.appendChild(cb);
          lbl.appendChild(sp);
          listBox.appendChild(lbl);
        }
        form.appendChild(listBox);
      }

      const row = document.createElement('div');
      row.style.display = 'flex';
      row.style.justifyContent = 'flex-end';
      row.style.gap = '8px';
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.className = 'nh-btn';
      cancel.textContent = 'Cancel';
      cancel.addEventListener('click', () => {
        showNewPlaylistForm = false;
        selectedNewPlaylistTracks.clear();
        renderModal();
      });
      const submit = document.createElement('button');
      submit.type = 'submit';
      submit.className = 'nh-btn nh-btn-primary';
      submit.textContent = 'Create Playlist';
      row.appendChild(cancel);
      row.appendChild(submit);
      form.appendChild(row);
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const name = inp.value.trim();
        if (!name || !appState) return;
        const picked = Array.from(selectedNewPlaylistTracks);
        if (picked.length > 0) {
          appState.createPlaylistWithTracks(name, picked);
        } else {
          appState.createPlaylist(name);
        }
        showNewPlaylistForm = false;
        selectedNewPlaylistTracks.clear();
        renderModal();
      });
      body.appendChild(form);
    }

    let pls = appState.playlists || [];
    if (q) {
      pls = pls.filter((p) => p.name.toLowerCase().includes(q));
    }
    if (pls.length === 0 && !showNewPlaylistForm) {
      body.appendChild(
        createEmptyState(
          'playlist',
          'No playlists yet.',
          'Create your first one!',
          'Add',
          () => {
            showNewPlaylistForm = true;
            renderModal();
          }
        )
      );
      return;
    }

    const audioById = new Map(appState.audioEntries.map((a) => [a.id, a]));
    for (const pl of pls) {
      const validTracks = pl.trackIds.map((id) => audioById.get(id)).filter((x): x is HubFileEntry => !!x);
      const totalDur = validTracks.reduce((acc, t) => acc + (appState!.trackMetaMap[t.id]?.duration || 0), 0);
      const sub = [
        `${validTracks.length} ${validTracks.length === 1 ? 'track' : 'tracks'}`,
        totalDur > 0 ? formatDuration(totalDur) : '',
        pl.isSmart ? 'Smart' : '',
      ]
        .filter(Boolean)
        .join(' · ');

      const playBtn = document.createElement('button');
      playBtn.type = 'button';
      playBtn.className = 'nh-icon-btn';
      playBtn.setAttribute('aria-label', `Play ${pl.name}`);
      playBtn.appendChild(svgIcon('play', 17));
      playBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (validTracks.length > 0 && appState) {
          closeModal();
          appState.playAudioTrack(
            validTracks[0].id,
            validTracks.map((t) => t.id)
          );
          appState.setWorkspace('audio');
        } else {
          appState?.showToast('Playlist has no playable tracks yet');
        }
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'nh-icon-btn';
      delBtn.setAttribute('aria-label', `Delete ${pl.name}`);
      delBtn.appendChild(svgIcon('trash', 16));
      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        appState?.deletePlaylist(pl.id);
      });

      body.appendChild(
        createMediaRow(
          'playlist',
          pl.name,
          sub,
          () => {
            expandedPlaylistId = expandedPlaylistId === pl.id ? null : pl.id;
            renderModal();
          },
          [playBtn, delBtn]
        )
      );

      if (expandedPlaylistId === pl.id) {
        const subBox = document.createElement('div');
        subBox.style.paddingLeft = '20px';
        subBox.style.marginBottom = '8px';
        if (validTracks.length === 0) {
          const empty = document.createElement('p');
          empty.style.padding = '8px 12px';
          empty.style.fontSize = '12px';
          empty.style.color = 'rgba(161, 161, 170, 0.8)';
          empty.textContent = 'No songs in this playlist yet.';
          subBox.appendChild(empty);
        } else {
          for (const tr of validTracks) {
            const tm = appState.trackMetaMap[tr.id];
            const remBtn = document.createElement('button');
            remBtn.type = 'button';
            remBtn.className = 'nh-icon-btn';
            remBtn.setAttribute('aria-label', 'Remove from playlist');
            remBtn.appendChild(svgIcon('close', 15));
            remBtn.addEventListener('click', (e) => {
              e.stopPropagation();
              appState?.removeTrackFromPlaylist(pl.id, tr.id);
            });
            subBox.appendChild(
              createMediaRow(
                'audio',
                tm?.title || stripExt(tr.name),
                [tm?.artist && tm.artist !== '<unknown>' ? tm.artist : '', tm?.duration ? formatDuration(tm.duration) : '']
                  .filter(Boolean)
                  .join(' · '),
                () => {
                  closeModal();
                  appState?.playAudioTrack(
                    tr.id,
                    validTracks.map((x) => x.id)
                  );
                  appState?.setWorkspace('audio');
                },
                [remBtn]
              )
            );
          }
        }
        body.appendChild(subBox);
      }
    }
    return;
  }

  if (activeModalSection === 'private') {
    if (!appState.gestureLockEnabled) {
      body.appendChild(
        createEmptyState(
          'lock',
          'Private Vault is off',
          'Enable Gesture Lock to protect sensitive folders, videos, and files behind a finger pattern.',
          'Set Up Gesture Lock',
          () => {
            closeModal();
            appState?.openGestureSecurity();
          }
        )
      );
      return;
    }

    if (!appState.isSecurityUnlocked) {
      body.appendChild(
        createEmptyState(
          'lock',
          'Private Vault is locked',
          'Draw your finger gesture pattern to view hidden folders and protected files.',
          'Unlock with Gesture',
          () => {
            appState?.requestUnlockFolder('Private Vault', 'Draw your finger gesture to unlock private files', () => {
              renderModal();
            });
          }
        )
      );
      return;
    }

    // Unlocked Private Vault view
    let privFiles = getPrivateFiles();
    if (q) {
      privFiles = privFiles.filter(
        (f) => f.name.toLowerCase().includes(q) || (f.folderPath || '').toLowerCase().includes(q)
      );
    }

    const secHeading = document.createElement('div');
    secHeading.style.display = 'flex';
    secHeading.style.alignItems = 'center';
    secHeading.style.justifyContent = 'space-between';
    secHeading.style.padding = '8px 6px 4px';
    const secLbl = document.createElement('span');
    secLbl.style.fontSize = '12px';
    secLbl.style.fontWeight = '600';
    secLbl.style.color = 'rgba(212, 212, 216, 0.85)';
    secLbl.textContent = `Protected Files (${privFiles.length})`;
    secHeading.appendChild(secLbl);

    const cfgBtn = document.createElement('button');
    cfgBtn.type = 'button';
    cfgBtn.className = 'nh-collapse-btn';
    cfgBtn.textContent = 'Security Settings';
    cfgBtn.addEventListener('click', () => {
      closeModal();
      appState?.openGestureSecurity();
    });
    secHeading.appendChild(cfgBtn);
    body.appendChild(secHeading);

    if (privFiles.length === 0) {
      const hint = document.createElement('p');
      hint.style.padding = '12px 8px 18px';
      hint.style.fontSize = '12.5px';
      hint.style.color = 'rgba(161, 161, 170, 0.85)';
      hint.textContent = 'No files inside protected folders yet. Toggle protection on any folder below.';
      body.appendChild(hint);
    } else {
      for (const f of privFiles) {
        const iconKind: 'video' | 'audio' | 'pdf' | 'file' =
          f.category === 'video' ? 'video' : f.category === 'audio' ? 'audio' : f.category === 'pdf' ? 'pdf' : 'file';
        body.appendChild(
          createMediaRow(
            iconKind,
            stripExt(f.name),
            [normalizeFolderPath(f.folderPath), formatBytes(f.size)].filter(Boolean).join(' · '),
            () => playOrOpenEntry(f),
            []
          )
        );
      }
    }

    // Folder privacy controls
    const allFolders = getUniqueFolderList();
    if (allFolders.length > 0) {
      const fldHeading = document.createElement('div');
      fldHeading.style.padding = '14px 6px 4px';
      fldHeading.style.fontSize = '12px';
      fldHeading.style.fontWeight = '600';
      fldHeading.style.color = 'rgba(212, 212, 216, 0.85)';
      fldHeading.textContent = 'Folder Privacy Controls';
      body.appendChild(fldHeading);

      for (const f of allFolders) {
        if (q && !f.name.toLowerCase().includes(q) && !f.path.toLowerCase().includes(q)) continue;
        const isLocked = isFolderLocked(f.path, appState.lockedFolderPaths);
        const toggleBtn = document.createElement('button');
        toggleBtn.type = 'button';
        toggleBtn.className = isLocked ? 'nh-btn nh-btn-primary' : 'nh-btn';
        toggleBtn.style.minHeight = '36px';
        toggleBtn.style.padding = '0 10px';
        toggleBtn.textContent = isLocked ? 'Protected' : 'Protect';
        toggleBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          appState?.toggleFolderSensitive(f.path);
        });
        body.appendChild(
          createMediaRow(
            'folders',
            f.name,
            `${f.count} ${f.count === 1 ? 'file' : 'files'}${f.path !== f.name ? ` · ${f.path}` : ''}`,
            () => jumpToFilesFolder(f.path),
            [toggleBtn]
          )
        );
      }
    }
  }
}

function createMediaRow(
  icon: 'video' | 'audio' | 'pdf' | 'folders' | 'playlist' | 'file',
  titleText: string,
  subText: string,
  onOpen: () => void,
  trailingButtons: HTMLElement[]
): HTMLElement {
  const row = document.createElement('div');
  row.className = 'nh-row';

  const mainBtn = document.createElement('button');
  mainBtn.type = 'button';
  mainBtn.className = 'nh-row-main';
  mainBtn.addEventListener('click', onOpen);

  const thumb = document.createElement('div');
  thumb.className = 'nh-row-thumb';
  thumb.appendChild(svgIcon(icon, 18));
  mainBtn.appendChild(thumb);

  const textWrap = document.createElement('div');
  textWrap.className = 'nh-row-text';

  const t = document.createElement('div');
  t.className = 'nh-row-title';
  t.textContent = titleText;
  textWrap.appendChild(t);

  if (subText) {
    const s = document.createElement('div');
    s.className = 'nh-row-sub';
    s.textContent = subText;
    textWrap.appendChild(s);
  }

  mainBtn.appendChild(textWrap);
  row.appendChild(mainBtn);

  for (const btn of trailingButtons) {
    row.appendChild(btn);
  }
  return row;
}

function createEmptyState(
  icon: HubSectionId | 'lock',
  titleText: string,
  subText: string,
  ctaLabel?: string,
  onCta?: () => void
): HTMLElement {
  const stage = document.createElement('div');
  stage.className = 'nh-empty-stage';

  const card = document.createElement('div');
  card.className = 'nh-empty-card';

  const box = document.createElement('div');
  box.className = 'nh-empty-icon';
  box.appendChild(svgIcon(icon, 22));
  card.appendChild(box);

  const textGroup = document.createElement('div');
  const t = document.createElement('p');
  t.className = 'nh-empty-title';
  t.textContent = titleText;
  textGroup.appendChild(t);

  const s = document.createElement('p');
  s.className = 'nh-empty-sub';
  s.style.marginTop = '4px';
  s.textContent = subText;
  textGroup.appendChild(s);
  card.appendChild(textGroup);

  if (ctaLabel && onCta) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'nh-empty-cta';
    btn.textContent = ctaLabel;
    btn.addEventListener('click', onCta);
    card.appendChild(btn);
  }

  stage.appendChild(card);
  return stage;
}

function refreshAllUI(): void {
  for (const host of Array.from(mountedTileHosts)) {
    if (!host.isConnected) {
      mountedTileHosts.delete(host);
      continue;
    }
    renderTileGridInto(host);
  }
  refreshMostPlayedPanels();
  if (activeModalSection) {
    renderModal();
  }
}

function computeSnapshotSignature(s: HubAppSnapshot): string {
  const plSig = s.playlists.map((p) => `${p.id}:${p.trackIds.length}`).join(',');
  let totalPlays = 0;
  let maxLastPlayed = 0;
  for (const m of Object.values(s.trackMetaMap)) {
    totalPlays += m.playCount || 0;
    if ((m.lastPlayedAt || 0) > maxLastPlayed) maxLastPlayed = m.lastPlayedAt || 0;
  }
  return [
    s.allEntries.length,
    s.audioEntries.length,
    s.videoEntries.length,
    s.pdfEntries.length,
    s.folders.length,
    Object.keys(s.trackMetaMap).length,
    totalPlays,
    maxLastPlayed,
    Object.keys(s.videoMetaMap).length,
    Object.keys(s.pdfStates).length,
    plSig,
    s.gestureLockEnabled ? 1 : 0,
    s.lockSensitiveFolders ? 1 : 0,
    s.lockedFolderPaths.join(','),
    s.isSecurityUnlocked ? 1 : 0,
    s.activeWorkspace,
  ].join('|');
}

function syncAppState(snapshot: HubAppSnapshot): void {
  appState = snapshot;
  syncAudioPlayCounts(snapshot.audioEntries, snapshot.trackMetaMap);

  initNexusFileOpener({
    openPdf: (entry: HubFileEntry) => {
      closeModal();
      const existing = snapshot.pdfEntries.find(
        (p) => (entry.nativePath && p.nativePath === entry.nativePath) || (p.name === entry.name && p.size === entry.size)
      );
      if (existing) {
        snapshot.openPdf(existing);
        snapshot.setWorkspace('pdf');
        return;
      }
      if (entry.file) {
        try {
          const dt = new DataTransfer();
          dt.items.add(entry.file);
          snapshot.uploadToFolder('Opened Externally', dt.files, { allowVideos: true });
        } catch {
          // ignore DataTransfer fallback
        }
      }
      if (snapshot.injectAndOpenEntry) {
        snapshot.injectAndOpenEntry(entry);
      } else {
        snapshot.openPdf(entry);
        snapshot.setWorkspace('pdf');
      }
    },
    openAudio: (entry: HubFileEntry) => {
      closeModal();
      const existing = snapshot.audioEntries.find(
        (a) => (entry.nativePath && a.nativePath === entry.nativePath) || (a.name === entry.name && a.size === entry.size)
      );
      if (existing) {
        const queue = snapshot.audioEntries.map((a) => a.id);
        snapshot.playAudioTrack(existing.id, queue.length ? queue : [existing.id]);
        snapshot.setWorkspace('audio');
        return;
      }
      if (entry.file) {
        try {
          const dt = new DataTransfer();
          dt.items.add(entry.file);
          pendingAudioMatch = { id: entry.id, name: entry.name, size: entry.size };
          snapshot.uploadToFolder('Opened Externally', dt.files, { allowVideos: true });
          snapshot.setWorkspace('audio');
          return;
        } catch {
          // ignore
        }
      }
      if (snapshot.injectAndOpenEntry) {
        snapshot.injectAndOpenEntry(entry);
      } else {
        snapshot.playAudioTrack(entry.id, [entry.id]);
        snapshot.setWorkspace('audio');
      }
    },
    openVideo: (entry: HubFileEntry) => {
      playOrOpenEntry({ ...entry, category: 'video' });
    },
    showToast: (msg: string) => snapshot.showToast(msg),
  });

  if (pendingAudioMatch) {
    const matchTarget = pendingAudioMatch;
    const found = snapshot.audioEntries.find(
      (a) => a.id === matchTarget.id || (a.name === matchTarget.name && a.size === matchTarget.size)
    );
    if (found) {
      pendingAudioMatch = null;
      const queue = snapshot.audioEntries.map((a) => a.id);
      setTimeout(() => {
        appState?.playAudioTrack(found.id, queue.length ? queue : [found.id]);
        appState?.setWorkspace('audio');
      }, 0);
    }
  }

  const sig = computeSnapshotSignature(snapshot);
  if (sig === lastStateSignature) return;
  lastStateSignature = sig;
  refreshAllUI();
}

function syncDeControls(controls: HubDeControls): void {
  deControls = controls;
  if (pendingVideoEntry) {
    const v = pendingVideoEntry;
    pendingVideoEntry = null;
    setTimeout(() => controls.openVideo(v), 0);
  }
}

function syncEdControls(controls: HubEdControls): void {
  edControls = controls;
  if (pendingEdFolder) {
    const target = pendingEdFolder;
    pendingEdFolder = null;
    setTimeout(() => {
      controls.openFolder(target.path);
      if (target.filter) controls.setFilter(target.filter);
    }, 0);
  }
}

function mountTileGrid(el: HTMLElement | null): void {
  if (!el) return;
  mountedTileHosts.add(el);
  renderTileGridInto(el);
}

function isVideoFavorite(id?: string): boolean {
  return !!id && videoFavorites.has(id);
}

const mountedFavButtons = new Map<HTMLElement, HubFileEntry>();

function updateSingleFavButton(el: HTMLElement, entry: HubFileEntry): void {
  const fav = isVideoFavorite(entry.id);
  el.innerHTML = '';
  el.setAttribute('aria-label', fav ? 'Remove video from favorites' : 'Add video to favorites');
  el.setAttribute('aria-pressed', String(fav));
  el.setAttribute('title', fav ? 'Favorited' : 'Add to Favorites');
  el.appendChild(svgIcon(fav ? 'heart-filled' : 'heart', 18));
  el.style.color = fav ? '#ffffff' : 'rgba(212, 212, 216, 0.85)';
}

function mountVideoFavButton(el: HTMLElement | null, entry: HubFileEntry | null | undefined): void {
  if (!el || !entry) return;
  mountedFavButtons.set(el, entry);
  if (el.dataset.nhBoundId !== entry.id) {
    el.dataset.nhBoundId = entry.id;
    el.onclick = (e: MouseEvent) => {
      e.stopPropagation();
      toggleVideoFavorite(entry);
    };
  }
  updateSingleFavButton(el, entry);
}

const origFavListener = () => {
  for (const [el, entry] of Array.from(mountedFavButtons.entries())) {
    if (!el.isConnected) {
      mountedFavButtons.delete(el);
      continue;
    }
    updateSingleFavButton(el, entry);
  }
};
favChangeListeners.add(origFavListener);

const mountedMostPlayedHosts = new Set<HTMLElement>();

function getMostPlayedDeps() {
  return {
    audioEntries: appState?.audioEntries || [],
    videoEntries: getVideoEntriesVisible(),
    trackMetaMap: appState?.trackMetaMap || {},
    videoMetaMap: appState?.videoMetaMap || {},
    onPlayAudio: (id: string, queueIds: string[]) => {
      if (!appState) return;
      closeModal();
      appState.playAudioTrack(id, queueIds);
      appState.setWorkspace('audio');
    },
    onPlayVideo: (entry: HubFileEntry) => {
      playOrOpenEntry(entry);
    },
    onToast: (msg: string) => appState?.showToast(msg),
  };
}

function refreshMostPlayedPanels(): void {
  for (const el of Array.from(mountedMostPlayedHosts)) {
    if (!el.isConnected) {
      mountedMostPlayedHosts.delete(el);
      continue;
    }
    renderMostPlayedView(el, getMostPlayedDeps());
  }
}

function mountMostPlayedPanel(el: HTMLElement | null): void {
  if (!el) return;
  mountedMostPlayedHosts.add(el);
  if (el.dataset.nhMostPlayedMounted === '1') return;
  el.dataset.nhMostPlayedMounted = '1';
  renderMostPlayedView(el, getMostPlayedDeps());
}

function openVideoToMp3(initialEntry?: HubFileEntry | null): void {
  openVideoToMp3Modal(
    {
      getVideoEntries: () => getVideoEntriesVisible(),
      getVideoDuration: (id: string) => appState?.videoMetaMap[id]?.duration || 0,
      getVideoFile: appState?.getVideoFile
        ? (en) => appState!.getVideoFile!(en as HubFileEntry)
        : undefined,
      saveToSongsFolder: appState
        ? (folderName, files) => {
            appState?.uploadToFolder(folderName, files, { allowVideos: true });
          }
        : undefined,
      onToast: (msg: string) => appState?.showToast(msg),
    },
    initialEntry || null
  );
}

function mountVideoMp3Button(el: HTMLElement | null, entry: HubFileEntry | null | undefined): void {
  if (!el || !entry) return;
  if (el.dataset.nhMp3Mounted !== '1') {
    el.dataset.nhMp3Mounted = '1';
    el.setAttribute('aria-label', 'Convert video to MP3');
    el.title = 'Convert to MP3';
    el.innerHTML = `<span style="font-size:10px;font-weight:700;letter-spacing:0.04em;padding:3px 6px;border-radius:7px;border:1px solid var(--nexus-line-mid, rgba(255,255,255,0.22));background:rgba(255,255,255,0.06);color:#f4f4f5;">MP3</span>`;
  }
  el.onclick = (e: MouseEvent) => {
    e.stopPropagation();
    openVideoToMp3(entry);
  };
}

export function initNexusQuickHub(): void {
  if (typeof window === 'undefined') return;
  initLineTheme();
  initLetterTheme();
  initDiyTheme();
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && activeModalSection) {
      closeModal();
    }
  });

  function hasOpenModal(): boolean {
    if (activeModalSection) return true;
    if (typeof document !== 'undefined') {
      return !!document.querySelector('.nh-overlay, [data-nexus-modal="true"]');
    }
    return false;
  }

  initPcWorkflow({
    togglePlayPause: () => {
      const vc = (window as any).__NEXUS_VIDEO_PLAYER_CONTROLS__;
      const ac = (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__;
      if (vc?.togglePlayPause) vc.togglePlayPause();
      else ac?.togglePlayPause?.();
    },
    seekDelta: (deltaSec: number) => {
      const vc = (window as any).__NEXUS_VIDEO_PLAYER_CONTROLS__;
      const ac = (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__;
      if (vc?.seekDelta) vc.seekDelta(deltaSec);
      else ac?.seekDelta?.(deltaSec);
    },
    adjustVolume: (delta: number) => {
      const vc = (window as any).__NEXUS_VIDEO_PLAYER_CONTROLS__;
      const ac = (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__;
      if (vc?.adjustVolume) vc.adjustVolume(delta);
      else ac?.adjustVolume?.(delta);
    },
    toggleMute: () => {
      const vc = (window as any).__NEXUS_VIDEO_PLAYER_CONTROLS__;
      const ac = (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__;
      if (vc?.toggleMute) vc.toggleMute();
      else ac?.toggleMute?.();
    },
    toggleFullscreen: () => {
      const vc = (window as any).__NEXUS_VIDEO_PLAYER_CONTROLS__;
      if (vc?.toggleFullscreen) {
        vc.toggleFullscreen();
        return;
      }
      try {
        if (document.fullscreenElement) {
          void document.exitFullscreen();
        } else {
          void document.documentElement.requestFullscreen?.();
        }
      } catch {
        // ignore
      }
    },
    togglePiP: () => {
      const vc = (window as any).__NEXUS_VIDEO_PLAYER_CONTROLS__;
      vc?.togglePiP?.();
    },
    openSearch: () => {
      const ac = (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__;
      if (ac?.openSearch) ac.openSearch();
      else openSection('history');
    },
    openSettings: () => appState?.openPermissions?.(),
    onImportFiles: (files: FileList | File[]) => {
      const list = Array.from(files || []);
      if (list.length === 0) return;
      try {
        const dt = new DataTransfer();
        for (const f of list) dt.items.add(f);
        appState?.uploadToFolder('', dt.files, { allowVideos: true });
      } catch {
        // ignore
      }
      if (list.length === 1) {
        const f = list[0];
        const ext = (f.name.split('.').pop() || '').toLowerCase();
        const mime = (f.type || '').toLowerCase();
        if (mime.includes('pdf') || ext === 'pdf') {
          const entry: HubFileEntry = {
            id: `local:${f.name}:${f.size}`,
            name: f.name,
            size: f.size,
            lastModified: f.lastModified || Date.now(),
            mimeType: f.type || 'application/pdf',
            category: 'pdf',
            extension: 'pdf',
            file: f,
          };
          appState?.injectAndOpenEntry ? appState.injectAndOpenEntry(entry) : appState?.openPdf(entry);
        } else if (
          mime.startsWith('video/') ||
          ['mkv', 'mp4', 'webm', 'mov', 'avi', 'm4v', 'ts'].includes(ext)
        ) {
          playOrOpenEntry({
            id: `local:${f.name}:${f.size}`,
            name: f.name,
            size: f.size,
            lastModified: f.lastModified || Date.now(),
            mimeType: f.type || 'video/mp4',
            category: 'video',
            extension: ext,
            file: f,
          });
        } else if (
          mime.startsWith('audio/') ||
          [
            'mp3', 'm4a', 'aac', 'flac', 'wav', 'ogg', 'opus', 'mka',
            'wma', 'alac', 'aiff', 'aif', 'aifc', 'amr', 'ac3', 'eac3',
            'ec3', 'dts', 'wv', 'ape', 'tta', 'weba', 'm4b', 'caf',
            'mpc', 'mid', 'midi',
          ].includes(ext)
        ) {
          pendingAudioMatch = { id: `local:${f.name}:${f.size}`, name: f.name, size: f.size };
        }
      }
    },
    showToast: (msg: string) => appState?.showToast(msg),
  });

  initNexusClock({
    getAudioEntries: () => appState?.audioEntries || [],
    getTrackMetaMap: () => appState?.trackMetaMap || {},
    getPlaybackInfo: () => {
      const ac = (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__;
      if (ac?.getPlaybackInfo) return ac.getPlaybackInfo();
      return { currentTrackId: null, isPlaying: false, title: '', artist: '' };
    },
    playAudioTrack: (id: string, queueIds?: string[]) => {
      appState?.playAudioTrack(id, queueIds);
    },
    togglePlayPause: () => {
      const ac = (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__;
      ac?.togglePlayPause?.();
    },
    pauseAudio: () => {
      const ac = (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__;
      ac?.pauseAudio?.();
    },
    prevTrack: () => {
      const ac = (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__;
      ac?.prevTrack?.();
    },
    nextTrack: () => {
      const ac = (window as any).__NEXUS_AUDIO_PLAYER_CONTROLS__;
      ac?.nextTrack?.();
    },
    setWorkspace: (ws: string) => appState?.setWorkspace(ws),
    showToast: (msg: string) => appState?.showToast(msg),
    onClockStateChange: () => refreshAllUI(),
  });

  (window as any).__NEXUS_HUB__ = {
    syncAppState,
    syncDeControls,
    syncEdControls,
    mountTileGrid,
    mountMostPlayedPanel,
    mountHeaderClock,
    openClockModal,
    openFullClockScreen,
    addSongsToClock,
    openLineColorModal,
    openLetterColorModal,
    openDiyThemeModal: () => openDiyThemeModal({ onToast: (msg) => appState?.showToast(msg) }),
    applyDiyPreset: (id: string) => {
      const cfg = applyDiyPreset(id);
      appState?.showToast(`Theme: ${cfg.label}`);
      return cfg;
    },
    setDiyAccentColor: (hex: string) => {
      const cfg = setDiyAccentColor(hex);
      appState?.showToast(`Accent: ${cfg.primaryHex.toUpperCase()}`);
      return cfg;
    },
    getAccentSwatches: () => ACCENT_SWATCHES,
    resetDefaultTheme: () => {
      const cfg = resetDefaultTheme();
      appState?.showToast('Restored Original Default player theme');
      return cfg;
    },
    getDiyTheme,
    mountDiyThemeLabel: (el: HTMLElement | null) => {
      if (el) el.textContent = getDiyTheme().label;
    },
    openDataSaverModal: () => openDataSaverModal((msg) => appState?.showToast(msg)),
    openPcWorkflowModal: (opts?: any) =>
      openPcWorkflowModal({
        onDownloadOfflineHtml: opts?.onDownloadOfflineHtml || appState?.onExportStandaloneHtml,
        onOpenFolderPicker: opts?.onOpenFolderPicker || appState?.openFolderPicker,
        onSetMainOpener:
          opts?.onSetMainOpener ||
          (() => void requestSetAsMainOpener((m) => appState?.showToast(m))),
        onToast: opts?.onToast || ((m: string) => appState?.showToast(m)),
      }),
    requestSetAsMainOpener: (cb?: (m: string) => void) =>
      void requestSetAsMainOpener(cb || ((m) => appState?.showToast(m))),
    initNexusFileOpener,
    initPcWorkflow,
    openVideoToMp3,
    openSection,
    closeModal,
    hasOpenModal,
    recordVideoHistory,
    toggleVideoFavorite,
    isVideoFavorite,
    mountVideoFavButton,
    mountVideoMp3Button,
    saveMediaProgress,
    getSavedResumeSec,
    getMediaProgressEntry,
    clearMediaProgress,
    hydrateTrackMetaMap,
    formatResumeTimestamp,
    triggerExportBackup: () => appState?.onExportBackup?.(),
    triggerImportBackup: (file: File) => appState?.onImportBackupFile?.(file),
    refreshAfterBackupRestore: () => {
      initLineTheme();
      initLetterTheme();
      initDiyTheme();
      refreshAllUI();
      try {
        window.dispatchEvent(new CustomEvent('nexus:video-favs-updated'));
        window.dispatchEvent(new CustomEvent('nexus-pc-mode-change'));
      } catch {
        // ignore
      }
    },
  };
}
