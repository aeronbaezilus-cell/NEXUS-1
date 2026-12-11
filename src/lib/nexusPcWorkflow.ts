/**
 * PC Workflow & Desktop App Mode for NEXUS #1.
 * Provides global keyboard hotkeys, drag-and-drop file import, PC Desktop App installation,
 * offline HTML export, and desktop layout controls (zero window.alert).
 */

const PC_DESKTOP_MODE_KEY = 'nexus_pc_desktop_mode_v1';
const LAYOUT_MODE_KEY = 'symphony_device_layout_mode_v1';
const STYLE_ID = 'nexus-pcw-styles';

export interface PcWorkflowHandlers {
  togglePlayPause: () => void;
  seekDelta: (deltaSec: number) => void;
  adjustVolume: (delta: number) => void;
  toggleMute: () => void;
  toggleFullscreen: () => void;
  togglePiP: () => void;
  openSearch: () => void;
  openBrowser: () => void;
  openSettings: () => void;
  onImportFiles: (files: FileList | File[]) => void;
  showToast: (msg: string) => void;
}

export interface PcWorkflowModalOptions {
  onDownloadOfflineHtml?: () => void;
  onOpenFolderPicker?: () => void;
  onSetMainOpener?: () => void;
  onToast?: (msg: string) => void;
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferredPrompt: BeforeInstallPromptEvent | null = null;
let pwaInstalled = false;
let pcWorkflowInitDone = false;

export function isPcDesktopMode(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return (
      localStorage.getItem(PC_DESKTOP_MODE_KEY) === 'true' ||
      localStorage.getItem(LAYOUT_MODE_KEY) === 'pc'
    );
  } catch {
    return false;
  }
}

export function setPcDesktopMode(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(PC_DESKTOP_MODE_KEY, String(enabled));
    localStorage.setItem(LAYOUT_MODE_KEY, enabled ? 'pc' : 'auto');
    window.dispatchEvent(new CustomEvent('nexus-pc-mode-change', { detail: { enabled } }));
  } catch {
    // ignore
  }
}

export function canInstallPwa(): boolean {
  return Boolean(deferredPrompt) && !pwaInstalled;
}

export async function triggerPwaInstall(onToast?: (msg: string) => void): Promise<boolean> {
  if (deferredPrompt) {
    try {
      await deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      if (outcome === 'accepted') {
        pwaInstalled = true;
        deferredPrompt = null;
        onToast?.('NEXUS #1 PC Desktop App installed!');
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }
  return false;
}

export function initPcWorkflow(handlers: PcWorkflowHandlers): () => void {
  if (typeof window === 'undefined') return () => {};

  if (!pcWorkflowInitDone) {
    pcWorkflowInitDone = true;
    if (window.matchMedia?.('(display-mode: standalone)')?.matches) {
      pwaInstalled = true;
    }
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredPrompt = e as BeforeInstallPromptEvent;
    });
    window.addEventListener('appinstalled', () => {
      pwaInstalled = true;
      deferredPrompt = null;
    });
  }

  const handleKeyDown = (e: KeyboardEvent) => {
    const target = e.target as HTMLElement | null;
    const tag = target ? target.tagName.toLowerCase() : '';
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) {
      return;
    }
    if (document.querySelector('[data-nexus-modal="true"], #nexus-v2mp3-backdrop, .nh-overlay, .nbw-overlay')) {
      return;
    }

    const key = e.key.toLowerCase();
    if (key === ' ' || key === 'k') {
      e.preventDefault();
      handlers.togglePlayPause();
    } else if (key === 'arrowleft') {
      e.preventDefault();
      handlers.seekDelta(-5);
    } else if (key === 'arrowright') {
      e.preventDefault();
      handlers.seekDelta(5);
    } else if (key === 'arrowup') {
      e.preventDefault();
      handlers.adjustVolume(0.05);
    } else if (key === 'arrowdown') {
      e.preventDefault();
      handlers.adjustVolume(-0.05);
    } else if (key === 'm') {
      e.preventDefault();
      handlers.toggleMute();
    } else if (key === 'f') {
      e.preventDefault();
      handlers.toggleFullscreen();
    } else if (key === 'p') {
      e.preventDefault();
      handlers.togglePiP();
    } else if (key === 's') {
      e.preventDefault();
      handlers.openSearch();
    } else if (key === 'b') {
      e.preventDefault();
      handlers.openBrowser();
    }
  };

  window.addEventListener('keydown', handleKeyDown);

  const handleDragOver = (e: DragEvent) => {
    if (e.dataTransfer?.types?.includes('Files')) {
      e.preventDefault();
    }
  };

  const handleDrop = (e: DragEvent) => {
    if (!e.dataTransfer?.files || e.dataTransfer.files.length === 0) return;
    e.preventDefault();
    handlers.onImportFiles(e.dataTransfer.files);
    handlers.showToast(`Imported ${e.dataTransfer.files.length} file(s) via PC drop`);
  };

  window.addEventListener('dragover', handleDragOver);
  window.addEventListener('drop', handleDrop);

  return () => {
    window.removeEventListener('keydown', handleKeyDown);
    window.removeEventListener('dragover', handleDragOver);
    window.removeEventListener('drop', handleDrop);
  };
}

function ensureStyles(): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const st = document.createElement('style');
  st.id = STYLE_ID;
  st.textContent = `
    .npw-overlay {
      position: fixed;
      inset: 0;
      z-index: 97;
      background: rgba(6, 7, 10, 0.85);
      backdrop-filter: blur(20px);
      -webkit-backdrop-filter: blur(20px);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 16px;
      color: #f4f4f5;
      font-family: Inter, system-ui, -apple-system, sans-serif;
    }
    .npw-panel {
      width: 100%;
      max-width: 540px;
      max-height: min(90dvh, 740px);
      display: flex;
      flex-direction: column;
      border-radius: 22px;
      border: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.16));
      background: rgba(12, 13, 17, 0.96);
      box-shadow: 0 24px 64px rgba(0, 0, 0, 0.72);
      overflow: hidden;
    }
    .npw-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 14px 16px;
      border-bottom: 1px solid var(--nexus-line-soft, rgba(255, 255, 255, 0.1));
    }
    .npw-title {
      margin: 0;
      font-size: 16px;
      font-weight: 700;
      color: #fafafa;
    }
    .npw-sub {
      margin: 2px 0 0;
      font-size: 12px;
      color: rgba(161, 161, 170, 0.9);
    }
    .npw-close {
      min-width: 38px;
      min-height: 38px;
      border-radius: 10px;
      border: 1px solid var(--nexus-line-soft, rgba(255, 255, 255, 0.12));
      background: rgba(255, 255, 255, 0.05);
      color: #e4e4e7;
      cursor: pointer;
    }
    .npw-body {
      flex: 1 1 auto;
      overflow-y: auto;
      padding: 14px 16px 18px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .npw-card {
      border-radius: 15px;
      border: 1px solid var(--nexus-line-soft, rgba(255, 255, 255, 0.12));
      background: rgba(255, 255, 255, 0.03);
      padding: 12px;
      display: flex;
      flex-direction: column;
      gap: 9px;
    }
    .npw-label {
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.05em;
      text-transform: uppercase;
      color: rgba(161, 161, 170, 0.9);
    }
    .npw-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 8px;
    }
    .npw-btn {
      min-height: 42px;
      padding: 8px 12px;
      border-radius: 12px;
      border: 1px solid var(--nexus-line-mid, rgba(255, 255, 255, 0.16));
      background: rgba(255, 255, 255, 0.06);
      color: #fafafa;
      font-size: 12.5px;
      font-weight: 600;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      text-align: center;
    }
    .npw-btn:hover {
      background: rgba(255, 255, 255, 0.12);
    }
    .npw-btn-primary {
      background: rgba(255, 255, 255, 0.95);
      color: #09090b;
      border-color: transparent;
    }
    .npw-btn-primary:hover {
      background: #ffffff;
    }
    .npw-keys {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 6px;
    }
    .npw-key-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 6px 9px;
      border-radius: 10px;
      border: 1px solid rgba(255, 255, 255, 0.08);
      background: rgba(0, 0, 0, 0.25);
      font-size: 11.5px;
    }
    .npw-kbd {
      padding: 2px 6px;
      border-radius: 6px;
      border: 1px solid rgba(255, 255, 255, 0.2);
      background: rgba(255, 255, 255, 0.08);
      font-family: ui-monospace, monospace;
      font-size: 11px;
      color: #fff;
      white-space: nowrap;
    }
    @media (max-width: 480px) {
      .npw-grid, .npw-keys { grid-template-columns: 1fr; }
    }
  `;
  document.head.appendChild(st);
}

export function openPcWorkflowModal(opts: PcWorkflowModalOptions = {}): void {
  if (typeof document === 'undefined') return;
  ensureStyles();
  document.getElementById('nexus-pcw-overlay')?.remove();

  const overlay = document.createElement('div');
  overlay.id = 'nexus-pcw-overlay';
  overlay.className = 'npw-overlay';
  overlay.setAttribute('data-nexus-modal', 'true');

  const panel = document.createElement('div');
  panel.className = 'npw-panel';
  overlay.appendChild(panel);

  const head = document.createElement('div');
  head.className = 'npw-head';
  const titles = document.createElement('div');
  const h2 = document.createElement('h2');
  h2.className = 'npw-title';
  h2.textContent = 'PC Desktop App & Workflow';
  const sub = document.createElement('p');
  sub.className = 'npw-sub';
  sub.textContent = 'Install PC App, open standalone offline HTML, drag & drop files, and keyboard controls';
  titles.appendChild(h2);
  titles.appendChild(sub);

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'npw-close';
  closeBtn.setAttribute('aria-label', 'Close PC Workflow');
  closeBtn.textContent = '×';
  head.appendChild(titles);
  head.appendChild(closeBtn);
  panel.appendChild(head);

  const body = document.createElement('div');
  body.className = 'npw-body';
  panel.appendChild(body);

  const close = () => {
    window.removeEventListener('keydown', onKey);
    overlay.remove();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') close();
  };
  window.addEventListener('keydown', onKey);
  closeBtn.addEventListener('click', close);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) close();
  });

  // 1. PC App Install & Offline Export Card
  const appCard = document.createElement('div');
  appCard.className = 'npw-card';
  const lbl1 = document.createElement('div');
  lbl1.className = 'npw-label';
  lbl1.textContent = 'PC Desktop App & Portable Offline Build';
  appCard.appendChild(lbl1);

  const grid1 = document.createElement('div');
  grid1.className = 'npw-grid';

  const installBtn = document.createElement('button');
  installBtn.type = 'button';
  installBtn.className = 'npw-btn npw-btn-primary';
  installBtn.textContent = pwaInstalled
    ? 'PC App Installed'
    : deferredPrompt
      ? 'Install PC Desktop App'
      : 'Install / Open Standalone PC';
  installBtn.addEventListener('click', async () => {
    if (await triggerPwaInstall(opts.onToast)) {
      close();
      return;
    }
    const hint = appCard.querySelector('[data-npw-hint]') as HTMLElement | null;
    if (hint) {
      hint.style.display = 'block';
    }
    opts.onToast?.('Click the Install icon in browser address bar or download nexus-1.html below');
  });
  grid1.appendChild(installBtn);

  const htmlBtn = document.createElement('button');
  htmlBtn.type = 'button';
  htmlBtn.className = 'npw-btn';
  htmlBtn.textContent = 'Download nexus-1.html (PC Offline)';
  htmlBtn.addEventListener('click', () => {
    if (opts.onDownloadOfflineHtml) {
      opts.onDownloadOfflineHtml();
    } else {
      const a = document.createElement('a');
      a.href = '/api/download-html';
      a.download = 'nexus-1.html';
      document.body.appendChild(a);
      a.click();
      a.remove();
    }
    opts.onToast?.('Downloading standalone PC/Offline nexus-1.html');
  });
  grid1.appendChild(htmlBtn);

  if (opts.onOpenFolderPicker) {
    const folderBtn = document.createElement('button');
    folderBtn.type = 'button';
    folderBtn.className = 'npw-btn';
    folderBtn.textContent = 'Open PC Folder';
    folderBtn.addEventListener('click', () => {
      close();
      opts.onOpenFolderPicker?.();
    });
    grid1.appendChild(folderBtn);
  }

  if (opts.onSetMainOpener) {
    const openerBtn = document.createElement('button');
    openerBtn.type = 'button';
    openerBtn.className = 'npw-btn';
    openerBtn.textContent = 'Set as Main PDF/Audio/Video Opener';
    openerBtn.addEventListener('click', () => {
      close();
      opts.onSetMainOpener?.();
    });
    grid1.appendChild(openerBtn);
  }

  appCard.appendChild(grid1);

  const hintBox = document.createElement('div');
  hintBox.setAttribute('data-npw-hint', '1');
  hintBox.style.cssText =
    'display:none;border-radius:11px;border:1px solid rgba(255,255,255,0.14);background:rgba(255,255,255,0.04);padding:10px;font-size:12px;line-height:1.5;color:#d4d4d8;';
  hintBox.innerHTML =
    'In Chrome or Edge on PC, open this app URL directly in its own tab (outside the preview frame) and click the <strong style="color:#fff;">Install NEXUS #1</strong> icon in the address bar — or download <strong style="color:#fff;">nexus-1.html</strong> to run 100% offline as a local desktop file.';
  appCard.appendChild(hintBox);
  body.appendChild(appCard);

  // 2. Keyboard Shortcuts & Drop Zone Card
  const keyCard = document.createElement('div');
  keyCard.className = 'npw-card';
  const lbl2 = document.createElement('div');
  lbl2.className = 'npw-label';
  lbl2.textContent = 'PC Keyboard Shortcuts & Drag-and-Drop';
  keyCard.appendChild(lbl2);

  const dropNote = document.createElement('p');
  dropNote.style.cssText = 'margin:0;font-size:12px;color:#a1a1aa;line-height:1.45;';
  dropNote.textContent =
    'Drop any PDF, audio track, or MKV/MP4 video file anywhere on the window to import and play instantly.';
  keyCard.appendChild(dropNote);

  const keysGrid = document.createElement('div');
  keysGrid.className = 'npw-keys';
  const shortcuts: Array<[string, string]> = [
    ['Play / Pause', 'Space / K'],
    ['Seek ±5s', '← / →'],
    ['Volume ±5%', '↑ / ↓'],
    ['Mute', 'M'],
    ['Fullscreen', 'F'],
    ['Picture-in-Pic', 'P'],
    ['Search Tracks', 'S'],
    ['Web Browser', 'B'],
  ];
  for (const [desc, kbd] of shortcuts) {
    const row = document.createElement('div');
    row.className = 'npw-key-row';
    const d = document.createElement('span');
    d.textContent = desc;
    const k = document.createElement('span');
    k.className = 'npw-kbd';
    k.textContent = kbd;
    row.appendChild(d);
    row.appendChild(k);
    keysGrid.appendChild(row);
  }
  keyCard.appendChild(keysGrid);
  body.appendChild(keyCard);

  document.body.appendChild(overlay);
}
