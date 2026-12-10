/**
 * PC Workflow & Desktop Mode for NEXUS #1.
 * Provides global keyboard hotkeys, split-pane desktop layout, drag-and-drop file import,
 * Picture-in-Picture, and desktop window controls.
 */

const PC_DESKTOP_MODE_KEY = 'nexus_pc_desktop_mode_v1';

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

export function isPcDesktopMode(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return localStorage.getItem(PC_DESKTOP_MODE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setPcDesktopMode(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(PC_DESKTOP_MODE_KEY, String(enabled));
    window.dispatchEvent(new CustomEvent('nexus-pc-mode-change', { detail: { enabled } }));
  } catch {
    // ignore
  }
}

export function initPcWorkflow(handlers: PcWorkflowHandlers): () => void {
  if (typeof window === 'undefined') return () => {};

  const handleKeyDown = (e: KeyboardEvent) => {
    const target = e.target as HTMLElement | null;
    const tag = target ? target.tagName.toLowerCase() : '';
    if (tag === 'input' || tag === 'textarea' || target?.isContentEditable) {
      return; // Do not intercept typing in input fields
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

  // Drag and drop global file import
  const handleDragOver = (e: DragEvent) => {
    e.preventDefault();
  };

  const handleDrop = (e: DragEvent) => {
    e.preventDefault();
    if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
      handlers.onImportFiles(e.dataTransfer.files);
      handlers.showToast(`Imported ${e.dataTransfer.files.length} file(s) via PC drop`);
    }
  };

  window.addEventListener('dragover', handleDragOver);
  window.addEventListener('drop', handleDrop);

  return () => {
    window.removeEventListener('keydown', handleKeyDown);
    window.removeEventListener('dragover', handleDragOver);
    window.removeEventListener('drop', handleDrop);
  };
}
