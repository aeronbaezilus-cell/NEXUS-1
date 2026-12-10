/**
 * Main System File Opener for NEXUS #1 (PDF, Songs, Video).
 * Handles Android intent files and Web File System Access API / launchQueue file opening.
 */

export interface ExternalFileOpenHandler {
  openPdf: (fileOrEntry: any) => void;
  openAudio: (fileOrEntry: any) => void;
  openVideo: (fileOrEntry: any) => void;
  showToast: (msg: string) => void;
}

export function initNexusFileOpener(handler: ExternalFileOpenHandler): void {
  if (typeof window === 'undefined') return;

  // 1. Handle Web PWA launchQueue files
  try {
    if ('launchQueue' in window && typeof (window as any).launchQueue?.setConsumer === 'function') {
      (window as any).launchQueue.setConsumer(async (launchParams: { files?: FileSystemFileHandle[] }) => {
        if (!launchParams?.files || launchParams.files.length === 0) return;
        for (const fileHandle of launchParams.files) {
          try {
            const file = await fileHandle.getFile();
            dispatchFileToNexus(file, handler);
          } catch {
            // ignore
          }
        }
      });
    }
  } catch {
    // ignore
  }

  // 2. Handle Android Capacitor Intent / External File bridge
  try {
    const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean; Plugins?: { InternalStorage?: any } } }).Capacitor;
    const plugin = cap?.Plugins?.InternalStorage;
    if (plugin && typeof plugin.consumePendingExternalFile === 'function') {
      plugin.consumePendingExternalFile().then((res: { file?: { name: string; type: string; base64?: string; path?: string; size?: number } }) => {
        if (res && res.file) {
          const f = res.file;
          const mime = (f.type || '').toLowerCase();
          const name = f.name || 'external_file';
          let blob: Blob;
          if (f.base64) {
            try {
              const bin = atob(f.base64);
              const bytes = new Uint8Array(bin.length);
              for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
              blob = new Blob([bytes], { type: mime || 'application/octet-stream' });
            } catch {
              blob = new Blob([], { type: mime });
            }
          } else {
            blob = new Blob([], { type: mime });
          }
          const fileObj = new File([blob], name, { type: mime, lastModified: Date.now() });
          dispatchFileToNexus(fileObj, handler);
        }
      }).catch(() => {});
    }
  } catch {
    // ignore
  }
}

function dispatchFileToNexus(file: File, handler: ExternalFileOpenHandler): void {
  const mime = (file.type || '').toLowerCase();
  const name = file.name.toLowerCase();
  const ext = name.split('.').pop() || '';

  const entry = {
    id: `ext:${file.name}:${file.size}:${Date.now()}`,
    name: file.name,
    relativePath: file.name,
    folderPath: 'Downloads',
    size: file.size,
    lastModified: file.lastModified,
    mimeType: file.type || 'application/octet-stream',
    category: mime.includes('pdf') || ext === 'pdf' ? 'pdf' : mime.startsWith('audio/') || ['mp3', 'm4a', 'aac', 'flac', 'wav', 'ogg', 'opus', 'wma', 'mka'].includes(ext) ? 'audio' : 'video',
    extension: ext,
    file,
  };

  if (entry.category === 'pdf') {
    handler.openPdf(entry);
    handler.showToast(`Opened PDF: ${file.name}`);
  } else if (entry.category === 'audio') {
    handler.openAudio(entry);
    handler.showToast(`Added & playing song: ${file.name}`);
  } else {
    handler.openVideo(entry);
    handler.showToast(`Opening video: ${file.name}`);
  }
}
