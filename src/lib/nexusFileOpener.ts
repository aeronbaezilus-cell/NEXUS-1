/**
 * Main System File Opener for NEXUS #1 (PDF, Songs, Video).
 * Handles Android intent files (zero-OOM path/URI dispatch) and Web PWA launchQueue / File System Access API.
 */

export interface ExternalFileOpenHandler {
  openPdf: (fileOrEntry: any) => void;
  openAudio: (fileOrEntry: any) => void;
  openVideo: (fileOrEntry: any) => void;
  showToast: (msg: string) => void;
}

interface NativeExternalPayload {
  name?: string;
  type?: string;
  size?: number;
  lastModified?: number;
  absolutePath?: string;
  nativeUrl?: string;
  base64?: string;
}

let openerInitialized = false;
let activeHandler: ExternalFileOpenHandler | null = null;
const pendingPayloads: Array<File | NativeExternalPayload> = [];

function detectCategory(name: string, mime: string): 'pdf' | 'audio' | 'video' {
  const m = (mime || '').toLowerCase();
  const ext = (name.split('.').pop() || '').toLowerCase();
  if (m.includes('pdf') || ext === 'pdf') return 'pdf';
  if (
    m.startsWith('audio/') ||
    ['mp3', 'm4a', 'aac', 'flac', 'wav', 'ogg', 'opus', 'wma', 'mka', 'alac', 'aiff', 'ac3', 'eac3'].includes(ext)
  ) {
    return 'audio';
  }
  return 'video';
}

function dispatchExternalPayload(item: File | NativeExternalPayload, handler: ExternalFileOpenHandler): void {
  if (item instanceof File) {
    const ext = (item.name.split('.').pop() || '').toLowerCase();
    const category = detectCategory(item.name, item.type);
    const entry = {
      id: `ext:${item.name}:${item.size}:${item.lastModified || Date.now()}`,
      name: item.name,
      relativePath: item.name,
      folderPath: 'Opened Externally',
      size: item.size,
      lastModified: item.lastModified || Date.now(),
      mimeType: item.type || 'application/octet-stream',
      category,
      extension: ext,
      file: item,
    };
    routeEntry(entry, handler);
    return;
  }

  const name = item.name || 'external_media';
  const mime = (item.type || '').toLowerCase();
  const ext = (name.split('.').pop() || '').toLowerCase();
  const category = detectCategory(name, mime);

  let file: File | undefined;
  if (!item.absolutePath && !item.nativeUrl && item.base64) {
    try {
      const bin = atob(item.base64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      file = new File([bytes], name, {
        type: mime || 'application/octet-stream',
        lastModified: item.lastModified || Date.now(),
      });
    } catch {
      file = undefined;
    }
  }

  let nativeUrl = item.nativeUrl || '';
  if (!nativeUrl && item.absolutePath) {
    try {
      const cap = (window as unknown as { Capacitor?: { convertFileSrc?: (p: string) => string } }).Capacitor;
      if (cap && typeof cap.convertFileSrc === 'function') {
        nativeUrl = cap.convertFileSrc(item.absolutePath);
      }
    } catch {
      // ignore
    }
  }

  const entry = {
    id: item.absolutePath ? `native_ext:${item.absolutePath}` : `ext:${name}:${item.size || 0}:${Date.now()}`,
    name,
    relativePath: name,
    folderPath: 'Opened Externally',
    size: Number(item.size) || file?.size || 0,
    lastModified: Number(item.lastModified) || Date.now(),
    mimeType: mime || 'application/octet-stream',
    category,
    extension: ext,
    nativePath: item.absolutePath,
    nativeUrl: nativeUrl || undefined,
    file,
  };
  routeEntry(entry, handler);
}

function routeEntry(entry: any, handler: ExternalFileOpenHandler): void {
  if (entry.category === 'pdf') {
    handler.openPdf(entry);
    handler.showToast(`Opened PDF: ${entry.name}`);
  } else if (entry.category === 'audio') {
    handler.openAudio(entry);
    handler.showToast(`Playing audio: ${entry.name}`);
  } else {
    handler.openVideo(entry);
    handler.showToast(`Opening video: ${entry.name}`);
  }
}

export function initNexusFileOpener(handler: ExternalFileOpenHandler): void {
  if (typeof window === 'undefined') return;
  activeHandler = handler;

  while (pendingPayloads.length > 0) {
    const next = pendingPayloads.shift();
    if (next) dispatchExternalPayload(next, handler);
  }

  if (openerInitialized) return;
  openerInitialized = true;

  // 1. Web PWA launchQueue file handler (Windows / macOS / ChromeOS / Android Chrome)
  try {
    const w = window as unknown as {
      launchQueue?: {
        setConsumer?: (cb: (params: { files?: Array<{ getFile: () => Promise<File> }> }) => void) => void;
      };
    };
    if (w.launchQueue && typeof w.launchQueue.setConsumer === 'function') {
      w.launchQueue.setConsumer(async (launchParams) => {
        if (!launchParams?.files || launchParams.files.length === 0) return;
        for (const fileHandle of launchParams.files) {
          try {
            const file = await fileHandle.getFile();
            if (activeHandler) dispatchExternalPayload(file, activeHandler);
            else pendingPayloads.push(file);
          } catch {
            // ignore
          }
        }
      });
    }
  } catch {
    // ignore
  }

  // 2. Android Capacitor & Windows Desktop cold-start intent check + warm onNewIntent event
  const consumeNativeIntent = () => {
    try {
      const cap = (
        window as unknown as {
          Capacitor?: { Plugins?: { InternalStorage?: { consumePendingExternalFile?: () => Promise<{ file?: NativeExternalPayload }> } } };
          __NEXUS_DESKTOP__?: { consumePendingExternalFile?: () => Promise<{ file?: NativeExternalPayload }> };
        }
      );
      const desktopBridge = cap.__NEXUS_DESKTOP__;
      if (desktopBridge && typeof desktopBridge.consumePendingExternalFile === 'function') {
        void desktopBridge
          .consumePendingExternalFile()
          .then((res) => {
            if (res?.file) {
              if (activeHandler) dispatchExternalPayload(res.file, activeHandler);
              else pendingPayloads.push(res.file);
            }
          })
          .catch(() => {});
      }
      const plugin = cap.Capacitor?.Plugins?.InternalStorage;
      if (plugin && typeof plugin.consumePendingExternalFile === 'function') {
        void plugin
          .consumePendingExternalFile()
          .then((res) => {
            if (res?.file) {
              if (activeHandler) dispatchExternalPayload(res.file, activeHandler);
              else pendingPayloads.push(res.file);
            }
          })
          .catch(() => {});
      }
    } catch {
      // ignore
    }
  };

  consumeNativeIntent();
  window.addEventListener('nexus-external-file', () => consumeNativeIntent());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') consumeNativeIntent();
  });
}

export async function requestSetAsMainOpener(onToast?: (msg: string) => void): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    const cap = (
      window as unknown as {
        Capacitor?: {
          isNativePlatform?: () => boolean;
          Plugins?: { InternalStorage?: { openDefaultAppSettings?: () => Promise<{ opened?: boolean }> } };
        };
      }
    ).Capacitor;
    const plugin = cap?.Plugins?.InternalStorage;
    if (cap?.isNativePlatform?.() && plugin && typeof plugin.openDefaultAppSettings === 'function') {
      const r = await plugin.openDefaultAppSettings();
      if (r?.opened) {
        onToast?.('Select "Open by default" to set NEXUS #1 for PDF, Songs & Video');
        return;
      }
    }
  } catch {
    // ignore
  }

  // Web / Desktop guidance modal (never window.alert)
  const existing = document.getElementById('nexus-opener-guide');
  existing?.remove();

  const overlay = document.createElement('div');
  overlay.id = 'nexus-opener-guide';
  overlay.setAttribute('data-nexus-modal', 'true');
  overlay.style.cssText =
    'position:fixed;inset:0;z-index:98;background:rgba(6,7,10,0.85);backdrop-filter:blur(18px);display:flex;align-items:center;justify-content:center;padding:16px;color:#f4f4f5;font-family:Inter,system-ui,sans-serif;';

  const card = document.createElement('div');
  card.style.cssText =
    'width:100%;max-width:440px;border-radius:20px;border:1px solid var(--nexus-line-mid, rgba(255,255,255,0.18));background:rgba(12,13,17,0.96);padding:18px;box-shadow:0 24px 64px rgba(0,0,0,0.72);';

  card.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:10px;">
      <h3 style="margin:0;font-size:15.5px;font-weight:700;color:#fff;">Set NEXUS #1 as Main File Opener</h3>
      <button type="button" id="nx-og-close" style="width:34px;height:34px;border-radius:10px;border:1px solid rgba(255,255,255,0.15);background:rgba(255,255,255,0.06);color:#fff;cursor:pointer;">×</button>
    </div>
    <p style="margin:0 0 10px;font-size:12.5px;line-height:1.5;color:#a1a1aa;">
      NEXUS #1 registers system file handlers for <strong style="color:#fff;">PDF</strong>, <strong style="color:#fff;">Songs (MP3/FLAC/M4A/WAV)</strong>, and <strong style="color:#fff;">Videos (MKV/MP4/AVI/MOV)</strong>.
    </p>
    <div style="border-radius:14px;border:1px solid rgba(255,255,255,0.12);background:rgba(255,255,255,0.03);padding:12px;font-size:12px;line-height:1.55;color:#d4d4d8;">
      <div><strong style="color:#fff;">On PC (Windows / Mac / Linux):</strong> Run the Windows PC app from the <strong style="color:#fff;">Build PC &amp; Windows App</strong> workflow (or Chrome/Edge <strong style="color:#fff;">Install</strong> icon). Then right-click any PDF, song, or video → <em>Open with</em> → <em>Choose another app</em> → <strong style="color:#fff;">NEXUS #1 (Always)</strong>.</div>
      <div style="margin-top:8px;"><strong style="color:#fff;">On Android:</strong> Tap any PDF, song, or video in Files/Downloads and pick <strong style="color:#fff;">NEXUS #1 → Always</strong>.</div>
    </div>
    <button type="button" id="nx-og-ok" style="margin-top:14px;width:100%;min-height:42px;border-radius:12px;border:none;background:#fff;color:#09090b;font-size:13px;font-weight:700;cursor:pointer;">Got it</button>
  `;
  overlay.appendChild(card);

  const close = () => overlay.remove();
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) close();
  });
  card.querySelector('#nx-og-close')?.addEventListener('click', close);
  card.querySelector('#nx-og-ok')?.addEventListener('click', close);
  document.body.appendChild(overlay);
}
