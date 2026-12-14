/**
 * Synchronous + Persistent Audio & Video Playback Progress Engine for NEXUS #1
 * Remembers exact minutes & seconds across PC app restarts, reloads, and tab closes
 * for ALL songs, audiobooks, and videos.
 */

const PROGRESS_STORAGE_KEY = 'nexus_media_progress_v1';
const LAST_MEDIA_STORAGE_KEY = 'nexus_last_media_v1';
const MAX_STORED_ENTRIES = 2500;

export interface MediaProgressEntry {
  id: string;
  altKey?: string;
  kind: 'audio' | 'video';
  positionSec: number;
  durationSec: number;
  completed: boolean;
  updatedAt: number;
}

export interface LastMediaSnapshot {
  kind: 'audio' | 'video';
  id: string;
  altKey?: string;
  positionSec: number;
  updatedAt: number;
}

let cachedMap: Record<string, MediaProgressEntry> | null = null;
let cachedAltIndex: Record<string, string> = {};

function loadStore(): Record<string, MediaProgressEntry> {
  if (cachedMap) return cachedMap;
  const map: Record<string, MediaProgressEntry> = {};
  const altIdx: Record<string, string> = {};
  try {
    const raw = localStorage.getItem(PROGRESS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, Partial<MediaProgressEntry>>;
      if (parsed && typeof parsed === 'object') {
        for (const [key, val] of Object.entries(parsed)) {
          if (!val || typeof val !== 'object') continue;
          const pos = typeof val.positionSec === 'number' && Number.isFinite(val.positionSec) ? Math.max(0, val.positionSec) : 0;
          const dur = typeof val.durationSec === 'number' && Number.isFinite(val.durationSec) ? Math.max(0, val.durationSec) : 0;
          const entry: MediaProgressEntry = {
            id: String(val.id || key),
            altKey: val.altKey ? String(val.altKey) : undefined,
            kind: val.kind === 'video' ? 'video' : 'audio',
            positionSec: pos,
            durationSec: dur,
            completed: Boolean(val.completed),
            updatedAt: typeof val.updatedAt === 'number' && Number.isFinite(val.updatedAt) ? val.updatedAt : 0,
          };
          map[key] = entry;
          if (entry.altKey) {
            altIdx[entry.altKey] = key;
          }
        }
      }
    }
  } catch {
    // ignore corrupted storage
  }
  cachedMap = map;
  cachedAltIndex = altIdx;
  return cachedMap;
}

function persistStore(map: Record<string, MediaProgressEntry>): void {
  try {
    const keys = Object.keys(map);
    if (keys.length > MAX_STORED_ENTRIES) {
      keys.sort((a, b) => (map[b]?.updatedAt || 0) - (map[a]?.updatedAt || 0));
      const trimmed: Record<string, MediaProgressEntry> = {};
      const nextAlt: Record<string, string> = {};
      for (const k of keys.slice(0, MAX_STORED_ENTRIES)) {
        const entry = map[k];
        if (!entry) continue;
        trimmed[k] = entry;
        if (entry.altKey) nextAlt[entry.altKey] = k;
      }
      cachedMap = trimmed;
      cachedAltIndex = nextAlt;
      localStorage.setItem(PROGRESS_STORAGE_KEY, JSON.stringify(trimmed));
      return;
    }
    localStorage.setItem(PROGRESS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

export function getMediaProgressEntry(id: string, altKey?: string): MediaProgressEntry | null {
  if (!id && !altKey) return null;
  const map = loadStore();
  if (id && map[id]) return map[id];
  if (altKey) {
    const mappedId = cachedAltIndex[altKey];
    if (mappedId && map[mappedId]) return map[mappedId];
    for (const entry of Object.values(map)) {
      if (entry.altKey === altKey) {
        cachedAltIndex[altKey] = entry.id;
        return entry;
      }
    }
  }
  return null;
}

export function saveMediaProgress(
  id: string,
  kind: 'audio' | 'video',
  positionSec: number,
  durationSec = 0,
  completed = false,
  altKey?: string,
): MediaProgressEntry | null {
  if (!id || typeof window === 'undefined') return null;
  if (!Number.isFinite(positionSec) || positionSec < 0) return null;

  const map = loadStore();
  const prev = getMediaProgressEntry(id, altKey);
  const dur =
    typeof durationSec === 'number' && Number.isFinite(durationSec) && durationSec > 0
      ? durationSec
      : prev?.durationSec || 0;

  const isDone = Boolean(completed) || (dur > 6 && positionSec >= dur - 2.5);
  const clampedPos = isDone ? 0 : Math.max(0, Math.round(positionSec * 10) / 10);

  // Avoid overwriting an existing >2s resume position with 0 right before seek completes unless explicitly completed
  if (!isDone && clampedPos < 1 && prev && !prev.completed && prev.positionSec >= 2) {
    return prev;
  }

  const next: MediaProgressEntry = {
    id,
    altKey: altKey || prev?.altKey,
    kind,
    positionSec: clampedPos,
    durationSec: dur,
    completed: isDone,
    updatedAt: Date.now(),
  };

  map[id] = next;
  if (next.altKey) {
    cachedAltIndex[next.altKey] = id;
  }
  persistStore(map);

  try {
    const lastSnap: LastMediaSnapshot = {
      kind,
      id,
      altKey: next.altKey,
      positionSec: clampedPos,
      updatedAt: next.updatedAt,
    };
    localStorage.setItem(LAST_MEDIA_STORAGE_KEY, JSON.stringify(lastSnap));
  } catch {
    // ignore
  }

  return next;
}

export function getSavedResumeSec(id: string, durationSec = 0, altKey?: string): number {
  const entry = getMediaProgressEntry(id, altKey);
  if (!entry || entry.completed) return 0;
  const dur = durationSec > 0 ? durationSec : entry.durationSec;
  if (entry.positionSec < 2) return 0;
  if (dur > 6 && entry.positionSec >= dur - 2.5) return 0;
  return entry.positionSec;
}

export function clearMediaProgress(id: string, altKey?: string): void {
  const map = loadStore();
  const prev = getMediaProgressEntry(id, altKey);
  if (id && map[id]) {
    map[id] = { ...map[id], positionSec: 0, completed: false, updatedAt: Date.now() };
  }
  if (prev && prev.id !== id && map[prev.id]) {
    map[prev.id] = { ...map[prev.id], positionSec: 0, completed: false, updatedAt: Date.now() };
  }
  persistStore(map);
}

export function hydrateTrackMetaMap<
  T extends { id: string; resumePositionSec?: number; duration?: number; completed?: boolean; lastPlayedAt?: number },
>(metaMap: Record<string, T>): Record<string, T> {
  if (!metaMap || typeof metaMap !== 'object') return metaMap;
  const store = loadStore();
  for (const entry of Object.values(store)) {
    if (entry.kind !== 'audio') continue;
    const existing = metaMap[entry.id];
    if (!existing) continue;
    if (entry.updatedAt > (existing.lastPlayedAt || 0) || (entry.positionSec >= 2 && (existing.resumePositionSec || 0) < 2 && !existing.completed)) {
      metaMap[entry.id] = {
        ...existing,
        resumePositionSec: entry.completed ? 0 : entry.positionSec,
        completed: entry.completed,
        duration: existing.duration && existing.duration > 0 ? existing.duration : entry.durationSec,
      };
    }
  }
  return metaMap;
}

export function formatResumeTimestamp(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0:00';
  const whole = Math.floor(sec);
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = whole % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}
