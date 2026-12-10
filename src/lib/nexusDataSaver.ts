/**
 * Flexible Data Saver & Network Optimization for NEXUS #1.
 * Keeps all features intact while minimizing data usage on metered or mobile connections.
 */

const DATA_MODE_KEY = 'nexus_data_mode_v1';

export type DataMode = 'auto' | 'saver' | 'full';

export function getDataMode(): DataMode {
  if (typeof window === 'undefined') return 'auto';
  try {
    const saved = localStorage.getItem(DATA_MODE_KEY);
    if (saved === 'saver' || saved === 'full' || saved === 'auto') return saved;
  } catch {
    // ignore
  }
  return 'auto';
}

export function setDataMode(mode: DataMode): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(DATA_MODE_KEY, mode);
  } catch {
    // ignore
  }
}

export function isDataSaverActive(): boolean {
  const mode = getDataMode();
  if (mode === 'saver') return true;
  if (mode === 'full') return false;
  // 'auto': check navigator.connection if available
  try {
    const conn = (navigator as unknown as { connection?: { saveData?: boolean; effectiveType?: string; type?: string } }).connection;
    if (conn) {
      if (conn.saveData === true) return true;
      if (conn.effectiveType === 'slow-2g' || conn.effectiveType === '2g' || conn.effectiveType === '3g') return true;
      if (conn.type === 'cellular') return true;
    }
  } catch {
    // ignore
  }
  return false;
}

export function getPreferredMseLookahead(): number {
  return isDataSaverActive() ? 1 : 3;
}

export function shouldAvoidRemoteVideoUpload(): boolean {
  return isDataSaverActive();
}

export function getPreferredDownloaderQuality(): '360p' | '720p' | '1080p' | 'best' {
  return isDataSaverActive() ? '720p' : 'best';
}

export function getBrowserScreencastQuality(): { quality: number; everyNthFrame: number } {
  return isDataSaverActive() ? { quality: 42, everyNthFrame: 2 } : { quality: 65, everyNthFrame: 1 };
}
